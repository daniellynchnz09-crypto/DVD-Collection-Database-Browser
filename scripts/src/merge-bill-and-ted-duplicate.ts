/**
 * ONE-TIME fix (2026-11-27): scanning the physical "Bill and Ted's Excellent Adventure" DVD
 * matched the wrong OMDb entry (tt29212424, not the real film's tt0096928), creating a
 * duplicate row (KEEP_UNIQUE_ID) instead of updating the pre-existing one (DELETE_UNIQUE_ID,
 * which had no barcode/case photo - likely from before this collection had a scanner at all).
 * The wrong OMDb entry also had "N/A" for Genre/Director, which a pre-existing bug split into
 * garbage (["N","A"]) - see 0001's stripTrailingYear/genre fix in confirm/route.ts for the
 * underlying bug fixes. This script keeps the newer row (it has the real barcode/case photo/
 * shelf location/watched status) but overwrites its broken OMDb-derived fields with the older
 * row's correct ones, strips the year the wrong OMDb entry had baked into its own Title field,
 * then deletes the older duplicate from both Supabase and the Sheet.
 *
 * Dry run by default - only writes with `--apply`.
 * Usage: npx tsx src/merge-bill-and-ted-duplicate.ts [--apply], from scripts/.
 */

import "dotenv/config";
import { google } from "googleapis";
import { createClient } from "@supabase/supabase-js";
import { buildColumnIndexes, cleanCell, columnLetter, formatFieldForSheet } from "@danflix/shared";

const KEEP_UNIQUE_ID = "30b37521-9fdd-414d-a9ca-df82737fad02";
const DELETE_UNIQUE_ID = "b707b97b-f267-4a4b-9497-3b86e60f914d";

const CORRECTED_FIELDS = {
  title: "Bill and Ted's Excellent Adventure",
  genre: ["Comedy", "Fantasy", "Sci-Fi"],
  director: ["Stephen Herek"],
  imdb_page: "https://www.imdb.com/title/tt0096928/",
  rotten_tomatoes_page: "https://www.rottentomatoes.com/m/bill_and_teds_excellent_adventure",
  running_time_mins: 90,
  release_date: "1989-02-17",
  studio: "De laurentiis Entertainment Group",
};

async function main() {
  const apply = process.argv.includes("--apply");
  const {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY,
    GOOGLE_SERVICE_ACCOUNT_EMAIL,
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
    GOOGLE_SHEET_ID,
    GOOGLE_SHEET_RANGE,
  } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error("Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY. Copy .env.example to .env and fill them in.");
    process.exit(1);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const { data: keepRow, error: keepError } = await supabase
    .from("titles")
    .select("unique_id, title, genre, director, imdb_page, rotten_tomatoes_page, running_time_mins, release_date, studio")
    .eq("unique_id", KEEP_UNIQUE_ID)
    .maybeSingle();
  if (keepError) {
    console.error("Failed to query the row to keep:", keepError.message);
    process.exit(1);
  }
  if (!keepRow) {
    console.error(`No row with unique_id ${KEEP_UNIQUE_ID} - nothing to do.`);
    process.exit(1);
  }
  const { data: deleteRow, error: deleteRowError } = await supabase
    .from("titles")
    .select("unique_id, title")
    .eq("unique_id", DELETE_UNIQUE_ID)
    .maybeSingle();
  if (deleteRowError) {
    console.error("Failed to query the row to delete:", deleteRowError.message);
    process.exit(1);
  }
  if (!deleteRow) {
    console.error(`No row with unique_id ${DELETE_UNIQUE_ID} - nothing to do.`);
    process.exit(1);
  }

  console.log(`Keep:   "${keepRow.title}" (${KEEP_UNIQUE_ID})`);
  console.log(`Delete: "${deleteRow.title}" (${DELETE_UNIQUE_ID})`);
  console.log("\nFields to correct on the kept row:");
  for (const [field, value] of Object.entries(CORRECTED_FIELDS)) {
    console.log(`  ${field}: ${JSON.stringify((keepRow as Record<string, unknown>)[field])} -> ${JSON.stringify(value)}`);
  }

  if (!apply) {
    console.log("\nDry run only - re-run with --apply to write this change.");
    return;
  }

  const { error: updateError } = await supabase.from("titles").update(CORRECTED_FIELDS).eq("unique_id", KEEP_UNIQUE_ID);
  if (updateError) {
    console.error("Failed to update the kept row:", updateError.message);
    process.exit(1);
  }
  console.log("Updated the kept row in Supabase.");

  const { error: deleteError } = await supabase.from("titles").delete().eq("unique_id", DELETE_UNIQUE_ID);
  if (deleteError) {
    console.error("Failed to delete the duplicate row:", deleteError.message);
    process.exit(1);
  }
  console.log("Deleted the duplicate row from Supabase.");

  if (GOOGLE_SERVICE_ACCOUNT_EMAIL && GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY && GOOGLE_SHEET_ID && GOOGLE_SHEET_RANGE) {
    console.log("Mirroring the change to the Sheet...");
    const sheetTabName = GOOGLE_SHEET_RANGE.split("!")[0];
    const auth = new google.auth.JWT({
      email: GOOGLE_SERVICE_ACCOUNT_EMAIL,
      key: GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g, "\n"),
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    const sheets = google.sheets({ version: "v4", auth });
    const { data: sheetData } = await sheets.spreadsheets.values.get({
      spreadsheetId: GOOGLE_SHEET_ID,
      range: GOOGLE_SHEET_RANGE,
    });
    const rowsData = sheetData.values ?? [];
    const header = rowsData[0] ?? [];
    const columnIndexes = buildColumnIndexes(header);
    const uniqueIdColIndex = columnIndexes["unique_id"];

    if (uniqueIdColIndex === undefined) {
      console.warn('No "unique_id" column found in the Sheet - skipped Sheet mirroring.');
    } else {
      const rowNumberByUniqueId = new Map<string, number>();
      rowsData.slice(1).forEach((r, i) => {
        const uid = cleanCell(r[uniqueIdColIndex]);
        if (uid) rowNumberByUniqueId.set(uid, i + 2);
      });

      const keepRowNumber = rowNumberByUniqueId.get(KEEP_UNIQUE_ID);
      if (!keepRowNumber) {
        console.warn("Kept row has no matching Sheet row - skipped correcting it on the Sheet.");
      } else {
        for (const [field, value] of Object.entries(CORRECTED_FIELDS)) {
          const colIndex = columnIndexes[field];
          if (colIndex === undefined) continue;
          await sheets.spreadsheets.values.update({
            spreadsheetId: GOOGLE_SHEET_ID,
            range: `${sheetTabName}!${columnLetter(colIndex)}${keepRowNumber}`,
            valueInputOption: "RAW",
            requestBody: { values: [[formatFieldForSheet(field, value)]] },
          });
        }
        console.log(`Corrected Sheet row ${keepRowNumber}.`);
      }

      const deleteRowNumber = rowNumberByUniqueId.get(DELETE_UNIQUE_ID);
      if (!deleteRowNumber) {
        console.warn("Duplicate row has no matching Sheet row - nothing to delete there.");
      } else {
        const { data: meta } = await sheets.spreadsheets.get({
          spreadsheetId: GOOGLE_SHEET_ID,
          fields: "sheets.properties(sheetId,title)",
        });
        const tabId = meta.sheets?.find((s) => s.properties?.title === sheetTabName)?.properties?.sheetId;
        if (tabId == null) {
          console.warn(`Sheet tab "${sheetTabName}" not found - skipped deleting its Sheet row.`);
        } else {
          const zeroIndexedRow = deleteRowNumber - 1;
          await sheets.spreadsheets.batchUpdate({
            spreadsheetId: GOOGLE_SHEET_ID,
            requestBody: {
              requests: [
                { deleteDimension: { range: { sheetId: tabId, dimension: "ROWS", startIndex: zeroIndexedRow, endIndex: zeroIndexedRow + 1 } } },
              ],
            },
          });
          console.log(`Deleted Sheet row ${deleteRowNumber}.`);
        }
      }
    }
  } else {
    console.log("Google Sheet env vars not set - skipped mirroring to the Sheet.");
  }

  console.log("\nDone.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
