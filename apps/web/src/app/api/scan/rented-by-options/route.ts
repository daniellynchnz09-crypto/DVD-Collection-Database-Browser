import { NextResponse } from "next/server";
import { rentedByNames } from "@/lib/admin/rentals";
import { requireScanSecret } from "@/lib/scanAuth";
import { getSupabaseServerClient } from "@/lib/supabaseServer";

/**
 * Every distinct "rented to" name already in the collection, for the scanner app's Rented By
 * autocomplete (apps/mobile/src/lib/fieldOptions.ts). Added 2026-10-06 when the database's
 * public (anon) key lost read access to `rented_by_who` (migration 0044) - those are real third
 * parties' names, and the anon key is embedded in the app bundle and the public website, so it
 * must not be able to read them. Served here instead, behind the same scan secret as every
 * other /api/scan route, using the service-role client.
 */
export async function POST(request: Request) {
  const authError = requireScanSecret(request);
  if (authError) return authError;
  try {
    return NextResponse.json({ names: await rentedByNames(getSupabaseServerClient()) });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
