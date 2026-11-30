/**
 * ONE-TIME backfill (2026-11-27): "Ali G Indahouse" was marked `watched` (seen the film at
 * some point) but not `watched_disc` (watched this specific physical disc) - the user's own
 * correction, both should be true.
 *
 * Dry run by default - only writes with `--apply`.
 * Usage: npx tsx src/backfill-ali-g-indahouse-watched-disc.ts [--apply], from scripts/.
 */

import "dotenv/config";
import { google } from "googleapis";
import { createClient } from "@supabase/supabase-js";
import { buildColumnIndexes, cleanCell, columnLetter, formatFieldForSheet } from "@danflix/shared";

const UNIQUE_ID = "92d80a51-5814-4a2a-81c0-c2f49726d75f";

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
    .select("unique_id, title, watched, watched_disc")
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
  console.log(`Found: "${row.title}", watched=${row.watched}, watched_disc=${row.watched_disc}`);

  if (row.watched && row.watched_disc) {
    console.log("Already set - nothing to do.");
    return;
  }

  console.log("Would set: watched=true, watched_disc=true");
  if (!apply) {
    console.log("\nDry run only - re-run with --apply to write this change.");
    return;
  }

  const { error: updateError } = await supabase.from("titles").update({ watched: true, watched_disc: true }).eq("unique_id", UNIQUE_ID);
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
    const watchedColIndex = columnIndexes["watched"];
    const watchedDiscColIndex = columnIndexes["watched_disc"];

    if (watchedColIndex === undefined || watchedDiscColIndex === undefined) {
      console.warn('No "watched"/"watched_disc" column found in the Sheet - skipped Sheet mirroring.');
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
          range: `${sheetTabName}!${columnLetter(watchedColIndex)}${rowNumber}`,
          valueInputOption: "RAW",
          requestBody: { values: [[formatFieldForSheet("watched", true)]] },
        });
        await sheets.spreadsheets.values.update({
          spreadsheetId: GOOGLE_SHEET_ID,
          range: `${sheetTabName}!${columnLetter(watchedDiscColIndex)}${rowNumber}`,
          valueInputOption: "RAW",
          requestBody: { values: [[formatFieldForSheet("watched_disc", true)]] },
        });
        console.log(`Set watched/watched_disc on Sheet row ${rowNumber}.`);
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
