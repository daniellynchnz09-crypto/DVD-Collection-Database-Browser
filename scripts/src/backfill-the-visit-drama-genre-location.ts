/**
 * ONE-TIME backfill (2026-11-22): "The Visit" (2015) was confirmed with genre_location
 * "Romance" - see apps/web/scan-log/2026-11-22.jsonl, 01:11:49.133Z. The user's own correction:
 * it belongs on "Drama" instead.
 *
 * Dry run by default - only writes with `--apply`.
 * Usage: npx tsx src/backfill-the-visit-drama-genre-location.ts [--apply], from scripts/.
 */

import "dotenv/config";
import { google } from "googleapis";
import { createClient } from "@supabase/supabase-js";
import { buildColumnIndexes, cleanCell, columnLetter, formatFieldForSheet } from "@danflix/shared";

const UNIQUE_ID = "5c6d873b-6247-4184-ba8a-7286860e487e";
const OLD_VALUE = "Romance";
const NEW_VALUE = "Drama";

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

  const { data: row, error } = await supabase
    .from("titles")
    .select("unique_id, title, genre_location")
    .eq("unique_id", UNIQUE_ID)
    .maybeSingle();
  if (error) {
    console.error("Failed to query titles:", error.message);
    process.exit(1);
  }
  if (!row) {
    console.error(`No row with unique_id ${UNIQUE_ID} - nothing to do.`);
    process.exit(1);
  }
  console.log(`Found: "${row.title}", genre_location currently "${row.genre_location}"`);

  if (row.genre_location === NEW_VALUE) {
    console.log("Already set to the target value - nothing to do.");
    return;
  }
  if (row.genre_location !== OLD_VALUE) {
    console.error(`genre_location is "${row.genre_location}", not the expected "${OLD_VALUE}" - refusing to overwrite an unexpected value. Check the row directly.`);
    process.exit(1);
  }

  console.log(`Would set genre_location: "${OLD_VALUE}" -> "${NEW_VALUE}"`);
  if (!apply) {
    console.log("\nDry run only - re-run with --apply to write this change.");
    return;
  }

  const { error: updateError } = await supabase.from("titles").update({ genre_location: NEW_VALUE }).eq("unique_id", UNIQUE_ID);
  if (updateError) {
    console.error("Failed to update:", updateError.message);
    process.exit(1);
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
      const rowNumber = rowNumberByUniqueId.get(UNIQUE_ID);
      if (!rowNumber) {
        console.warn("This row has no matching Sheet row (unique_id not found there) - skipped Sheet mirroring.");
      } else {
        await sheets.spreadsheets.values.update({
          spreadsheetId: GOOGLE_SHEET_ID,
          range: `${sheetTabName}!${columnLetter(genreLocationColIndex)}${rowNumber}`,
          valueInputOption: "RAW",
          requestBody: { values: [[formatFieldForSheet("genre_location", NEW_VALUE)]] },
        });
        console.log(`Wrote genre_location to Sheet row ${rowNumber}.`);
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
