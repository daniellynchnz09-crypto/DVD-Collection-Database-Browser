import "server-only";
import { randomUUID } from "node:crypto";
import { buildColumnIndexes, buildSheetRowFromTitle, formatFieldForSheet, HEADER_ALIASES, parseSheetRowToTitle } from "@danflix/shared";
import { refreshWebsiteCaches } from "@/lib/catalog/cacheRefresh";
import {
  appendRowsToSheet,
  deleteSheetRowsByUniqueIds,
  getSheetHeaderAndColumns,
  updateSheetCellsByUniqueIds,
} from "@/lib/googleSheets";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import { logAdminAction } from "./auditLog";

/**
 * Every write the website's admin tools make to `titles` (2026-12-01): Direct Database Access
 * edits, bulk edits, added and deleted rows, rentals and Disc Condition. Database first, then
 * the same cells in the Google Sheet (the Sheet's own edit trigger doesn't fire for API
 * writes, so nothing loops back), then the change log, then the website caches.
 *
 * Values typed into Direct Database Access are read exactly the way a hand edit in the Sheet
 * is (parseSheetRowToTitle): "y"/"Yes", "dd/mm/yyyy" dates, "154mins", comma lists, "n/a" for
 * empty, and the same Format/Studio/Franchise/Genre clean-up. So typing in the editor and
 * typing in the Sheet always give the same stored value.
 */

/** Every Sheet-backed field, in HEADER_ALIASES order (the Unique Identifier is never edited). */
export const EDITABLE_FIELDS: string[] = [...new Set(Object.values(HEADER_ALIASES))].filter((f) => f !== "unique_id");

/** Sheet fields stored as more than one database column. */
const FIELD_DB_KEYS: Record<string, string[]> = {
};

const dbKeysFor = (field: string) => FIELD_DB_KEYS[field] ?? [field];

/** The Sheet field a database column belongs to. */
function sheetFieldFor(dbKey: string): string {
  for (const [field, keys] of Object.entries(FIELD_DB_KEYS)) if (keys.includes(dbKey)) return field;
  return dbKey;
}

/** Reads one typed cell the way a Sheet edit is read; returns the database columns it sets. */
export function parseCell(field: string, text: string): Record<string, unknown> {
  const parsed = parseSheetRowToTitle([text], { [field]: 0 }, "00000000-0000-0000-0000-000000000000");
  return Object.fromEntries(dbKeysFor(field).map((key) => [key, parsed[key]]));
}

/** A field's text as the Sheet shows it, for a database row. */
export function sheetText(field: string, row: Record<string, unknown>): string {
  return formatFieldForSheet(field, row[field]);
}

/** The editor shows an empty cell where the Sheet says "n/a". */
export const editorText = (field: string, row: Record<string, unknown>) => {
  const text = sheetText(field, row);
  return text === "n/a" ? "" : text;
};

export interface SheetOutcome {
  ok: boolean;
  /** Set when the database changed but the Sheet couldn't be updated. */
  error?: string;
}

const CHUNK = 200;
const chunks = <T,>(list: T[], size = CHUNK) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

/**
 * Sets the same database columns on every given row, mirrors the affected Sheet cells, and logs
 * the change. Returns the updated rows' new values (all selected columns).
 */
export async function writeTitleFields(
  uniqueIds: string[],
  patch: Record<string, unknown>,
  log: { actor: string; action: string; field?: string }
): Promise<{ rows: Record<string, unknown>[]; sheet: SheetOutcome }> {
  const supabase = getSupabaseServerClient();
  const keys = Object.keys(patch);
  const before: Record<string, unknown>[] = [];
  const after: Record<string, unknown>[] = [];

  for (const ids of chunks(uniqueIds)) {
    const { data: old, error: readError } = await supabase.from("titles").select(["unique_id", ...keys].join(",")).in("unique_id", ids);
    if (readError) throw new Error(readError.message);
    before.push(...((old ?? []) as unknown as Record<string, unknown>[]));
    const { data: updated, error } = await supabase.from("titles").update(patch).in("unique_id", ids).select("*");
    if (error) throw new Error(error.message);
    after.push(...((updated ?? []) as Record<string, unknown>[]));
  }

  const sheetFields = [...new Set(keys.map(sheetFieldFor))];
  let sheet: SheetOutcome = { ok: true };
  try {
    const result = await updateSheetCellsByUniqueIds(
      after.map((row) => ({
        uniqueId: row.unique_id as string,
        values: Object.fromEntries(sheetFields.map((field) => [field, sheetText(field, row)])),
      }))
    );
    if (result.missingRows.length) sheet = { ok: false, error: `${result.missingRows.length} row(s) weren't found in the Sheet.` };
    else if (result.missingColumns.length) sheet = { ok: false, error: `The Sheet has no column for: ${result.missingColumns.join(", ")}.` };
  } catch (err) {
    sheet = { ok: false, error: `The Sheet couldn't be updated: ${(err as Error).message}` };
  }

  await logAdminAction({
    actor: log.actor,
    action: log.action,
    uniqueIds: after.map((r) => r.unique_id as string),
    field: log.field ?? keys.join(","),
    before,
    after: patch,
  });
  refreshWebsiteCaches();
  return { rows: after, sheet };
}

/** Adds a new row (title only; everything else at its default) to the database and the Sheet. */
export async function createTitle(title: string, actor: string): Promise<{ row: Record<string, unknown>; sheet: SheetOutcome }> {
  const supabase = getSupabaseServerClient();
  const draft = parseSheetRowToTitle([title], { title: 0 }, randomUUID());
  if (!draft.title) throw new Error("A new row needs a title.");
  const { data: row, error } = await supabase.from("titles").insert(draft).select("*").single();
  if (error) throw new Error(error.message);

  let sheet: SheetOutcome = { ok: true };
  try {
    const { header } = await getSheetHeaderAndColumns();
    await appendRowsToSheet([buildSheetRowFromTitle(row as Record<string, unknown>, buildColumnIndexes(header), header.length)]);
  } catch (err) {
    sheet = { ok: false, error: `Added to the database, but the Sheet row couldn't be added: ${(err as Error).message}` };
  }
  await logAdminAction({ actor, action: "row-added", uniqueIds: [row.unique_id as string], after: row });
  refreshWebsiteCaches();
  return { row: row as Record<string, unknown>, sheet };
}

export const MAX_DELETE = 200;

/**
 * Deletes rows from the database and the Sheet. Their full contents go into the change log
 * first, so a mistaken delete can be put back by hand.
 */
export async function deleteTitles(uniqueIds: string[], actor: string): Promise<{ deleted: number; sheet: SheetOutcome }> {
  if (uniqueIds.length > MAX_DELETE) throw new Error(`Delete at most ${MAX_DELETE} rows at a time.`);
  const supabase = getSupabaseServerClient();
  const { data: rows, error: readError } = await supabase.from("titles").select("*").in("unique_id", uniqueIds);
  if (readError) throw new Error(readError.message);
  const found = (rows ?? []) as Record<string, unknown>[];
  if (found.length === 0) return { deleted: 0, sheet: { ok: true } };

  await logAdminAction({ actor, action: "rows-deleted", uniqueIds: found.map((r) => r.unique_id as string), before: found });
  const { error } = await supabase.from("titles").delete().in("unique_id", found.map((r) => r.unique_id as string));
  if (error) throw new Error(error.message);

  let sheet: SheetOutcome = { ok: true };
  try {
    const { header } = await getSheetHeaderAndColumns();
    const removed = await deleteSheetRowsByUniqueIds(found.map((r) => r.unique_id as string), buildColumnIndexes(header));
    if (removed < found.length) sheet = { ok: false, error: `${found.length - removed} row(s) weren't in the Sheet.` };
  } catch (err) {
    sheet = { ok: false, error: `Deleted from the database, but the Sheet rows couldn't be removed: ${(err as Error).message}` };
  }
  refreshWebsiteCaches();
  return { deleted: found.length, sheet };
}
