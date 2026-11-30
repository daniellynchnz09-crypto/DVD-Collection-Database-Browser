/**
 * ONE-TIME backfill (2026-11-22): during the 2026-11-21 scanning session, three consecutive
 * scans - Gran Torino, Good Morning Vietnam, The Fugitive (barcodes confirmed 23:44:09-
 * 23:44:50) - were accidentally confirmed with genre_location "Biography" instead of "Drama"
 * (the shelf category these actually belong on). The mistake was caught and fixed starting
 * with the very next scan (Dinner at Eight, 23:45:55, confirmed "Drama" correctly) - see
 * apps/web/scan-log/2026-11-21.jsonl. Scoped to these exact unique_ids rather than a blanket
 * "Biography" -> "Drama" rename since "Biography" is a real, separately-used shelf category
 * for actual biographical films elsewhere in the collection.
 *
 * Dry run by default - only writes with `--apply`.
 * Usage: npx tsx src/backfill-gran-torino-drama-genre-location.ts [--apply], from scripts/.
 */

import "dotenv/config";
import { google } from "googleapis";
import { createClient } from "@supabase/supabase-js";
import { buildColumnIndexes, cleanCell, columnLetter, formatFieldForSheet } from "@danflix/shared";

const OLD_VALUE = "Biography";
const NEW_VALUE = "Drama";
const UNIQUE_IDS = [
  "36688d14-c576-4a12-8f23-c3471894a48c", // Gran Torino
  "826b0a31-9c58-4b42-b7b6-1dd262c49bed", // Good Morning, Vietnam
  "f7b43751-9701-4c7e-bc40-4cdeba88f18f", // The Fugitive
];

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

  const { data: rows, error } = await supabase
    .from("titles")
    .select("unique_id, title, genre_location")
    .in("unique_id", UNIQUE_IDS);
  if (error) {
    console.error("Failed to query titles:", error.message);
    process.exit(1);
  }
  if (!rows || rows.length !== UNIQUE_IDS.length) {
    console.error(`Expected ${UNIQUE_IDS.length} rows, found ${rows?.length ?? 0} - check the unique_ids.`);
    process.exit(1);
  }

  const toFix = rows.filter((r) => r.genre_location === OLD_VALUE);
  const unexpected = rows.filter((r) => r.genre_location !== OLD_VALUE);
  for (const r of unexpected) {
    console.warn(`Skipping "${r.title}" - genre_location is "${r.genre_location}", not the expected "${OLD_VALUE}".`);
  }
  if (toFix.length === 0) {
    console.log("Nothing to fix.");
    return;
  }

  for (const r of toFix) {
    console.log(`${apply ? "Setting" : "Would set"} "${r.title}": "${OLD_VALUE}" -> "${NEW_VALUE}"`);
  }
  if (!apply) {
    console.log("\nDry run only - re-run with --apply to write this change.");
    return;
  }

  for (const r of toFix) {
    const { error: updateError } = await supabase.from("titles").update({ genre_location: NEW_VALUE }).eq("unique_id", r.unique_id);
    if (updateError) {
      console.error(`Failed to update "${r.title}":`, updateError.message);
      process.exit(1);
    }
  }
  console.log("Updated Supabase.");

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
    const genreLocationColIndex = columnIndexes["genre_location"];

    if (genreLocationColIndex === undefined) {
      console.warn('No "genre_location" column found in the Sheet - skipped Sheet mirroring.');
    } else {
      const rowNumberByUniqueId = new Map<string, number>();
      rowsData.slice(1).forEach((r, i) => {
        const uid = cleanCell(r[uniqueIdColIndex]);
        if (uid) rowNumberByUniqueId.set(uid, i + 2);
      });

      for (const r of toFix) {
        const rowNumber = rowNumberByUniqueId.get(r.unique_id);
        if (!rowNumber) {
          console.warn(`"${r.title}" has no matching Sheet row (unique_id not found there) - skipped Sheet mirroring.`);
          continue;
        }
        await sheets.spreadsheets.values.update({
          spreadsheetId: GOOGLE_SHEET_ID,
          range: `${sheetTabName}!${columnLetter(genreLocationColIndex)}${rowNumber}`,
          valueInputOption: "RAW",
          requestBody: { values: [[formatFieldForSheet("genre_location", NEW_VALUE)]] },
        });
        console.log(`Wrote genre_location to Sheet row ${rowNumber} ("${r.title}").`);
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
