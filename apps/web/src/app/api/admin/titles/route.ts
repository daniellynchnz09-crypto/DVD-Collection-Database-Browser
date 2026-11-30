import { NextResponse } from "next/server";
import { AUTO_CREATE_COLUMNS, HEADER_ALIASES, normalizeHeader } from "@danflix/shared";
import { createTitle, deleteTitles, EDITABLE_FIELDS, editorText, MAX_DELETE, parseCell, writeTitleFields } from "@/lib/admin/titleWrites";
import { actorName, requireViewer } from "@/lib/auth/session";
import { getSheetHeaderAndColumns } from "@/lib/googleSheets";
import { getSupabaseServerClient } from "@/lib/supabaseServer";

/**
 * Direct Database Access (WEB APP DESIGN.md; admins only, 2026-12-01).
 *
 * GET    - every row, as the Sheet shows it: { columns: [{ field, label }], rows: [[unique_id, ...cells]] }
 * PATCH  { ids, field, value } - set one column on one or many rows (a cell edit or a bulk edit)
 * POST   { title } - add a new row
 * DELETE { ids } - delete rows (at most MAX_DELETE at a time)
 *
 * Every change goes to Supabase and the Google Sheet (lib/admin/titleWrites.ts).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BULK = 1000;
const MAX_VALUE_LENGTH = 4000;
const NO_STORE = { "Cache-Control": "private, no-store" };

function titleCase(text: string): string {
  return text.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** A readable column label for a field when the Sheet's own header text isn't available. */
function fallbackLabel(field: string): string {
  const auto = AUTO_CREATE_COLUMNS.find((c) => c.field === field);
  if (auto) return auto.headerText;
  const alias = Object.entries(HEADER_ALIASES).find(([, f]) => f === field)?.[0];
  return titleCase(alias ?? field.replace(/_/g, " "));
}

/** Columns in the Sheet's own order with its header text; fields the Sheet lacks go last. */
async function editorColumns(): Promise<{ field: string; label: string }[]> {
  const columns: { field: string; label: string }[] = [];
  try {
    const { header } = await getSheetHeaderAndColumns();
    for (const text of header) {
      const field = HEADER_ALIASES[normalizeHeader(text)];
      if (field && EDITABLE_FIELDS.includes(field) && !columns.some((c) => c.field === field)) columns.push({ field, label: text.trim() });
    }
  } catch (err) {
    console.error("[admin/titles] Couldn't read the Sheet header; using the default column order:", (err as Error).message);
  }
  for (const field of EDITABLE_FIELDS) if (!columns.some((c) => c.field === field)) columns.push({ field, label: fallbackLabel(field) });
  return columns;
}

const toCells = (row: Record<string, unknown>, fields: string[]) => [row.unique_id as string, ...fields.map((f) => editorText(f, row))];

function readIds(value: unknown, max: number): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) return null;
  const ids = [...new Set(value.filter((id): id is string => typeof id === "string" && UUID_RE.test(id)))];
  return ids.length === value.length ? ids : null;
}

export async function GET(request: Request) {
  const auth = await requireViewer(request, "admin");
  if ("response" in auth) return auth.response;

  const columns = await editorColumns();
  const fields = columns.map((c) => c.field);
  const supabase = getSupabaseServerClient();
  const rows: string[][] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("titles").select("*").order("title").order("unique_id").range(from, from + 999);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const row of (data ?? []) as Record<string, unknown>[]) rows.push(toCells(row, fields));
    if (!data || data.length < 1000) break;
  }
  return NextResponse.json({ columns, rows }, { headers: NO_STORE });
}

export async function PATCH(request: Request) {
  const auth = await requireViewer(request, "admin");
  if ("response" in auth) return auth.response;

  const body = (await request.json().catch(() => null)) as { ids?: unknown; field?: unknown; value?: unknown } | null;
  const ids = readIds(body?.ids, MAX_BULK);
  const field = typeof body?.field === "string" ? body.field : "";
  const value = typeof body?.value === "string" ? body.value : null;
  if (!ids) return NextResponse.json({ error: `Pick between 1 and ${MAX_BULK} rows.` }, { status: 400 });
  if (!EDITABLE_FIELDS.includes(field)) return NextResponse.json({ error: "That column can't be edited." }, { status: 400 });
  if (value == null || value.length > MAX_VALUE_LENGTH) return NextResponse.json({ error: "That value is too long." }, { status: 400 });

  const patch = parseCell(field, value);
  if (field === "title" && !patch.title) return NextResponse.json({ error: "Title can't be empty." }, { status: 400 });

  try {
    const { rows, sheet } = await writeTitleFields(ids, patch, {
      actor: actorName(auth.viewer),
      action: ids.length > 1 ? "bulk-edit" : "cell-edit",
      field,
    });
    const cells = Object.fromEntries(rows.map((row) => [row.unique_id as string, editorText(field, row)]));
    return NextResponse.json({ cells, sheet }, { headers: NO_STORE });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await requireViewer(request, "admin");
  if ("response" in auth) return auth.response;
  const body = (await request.json().catch(() => null)) as { title?: unknown } | null;
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  if (!title || title.length > 300) return NextResponse.json({ error: "Give the new row a title." }, { status: 400 });

  try {
    const { row, sheet } = await createTitle(title, actorName(auth.viewer));
    const columns = await editorColumns();
    return NextResponse.json({ row: toCells(row, columns.map((c) => c.field)), sheet }, { headers: NO_STORE });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const auth = await requireViewer(request, "admin");
  if ("response" in auth) return auth.response;
  const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = readIds(body?.ids, MAX_DELETE);
  if (!ids) return NextResponse.json({ error: `Pick between 1 and ${MAX_DELETE} rows to delete.` }, { status: 400 });
  try {
    const result = await deleteTitles(ids, actorName(auth.viewer));
    return NextResponse.json(result, { headers: NO_STORE });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
