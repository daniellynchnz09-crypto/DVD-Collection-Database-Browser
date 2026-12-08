import { NextResponse } from "next/server";
import { requireScanSecret } from "@/lib/scanAuth";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import { ALL_JOBS, kickBackgroundJobs } from "@/lib/backgroundJobs";

// Opening the list also starts any background job that is due (lib/backgroundJobs.ts) - a scan
// waiting on quota, the TMDb refresh, Estimated Value pricing - in after().
export const maxDuration = 300;

/**
 * The scanner app's Pending Scans list (added 2026-10-06). The app used to read
 * `pending_scans` directly with the database's public (anon) key, but each row's
 * `resolved_candidates.existingMatch` holds a full copy of an already-catalogued title - private
 * columns included - and that key is embedded in the app bundle and the public website.
 * Migration 0044 removes the anon key's read access to `pending_scans`, so the list is served
 * here instead, behind the scan secret, using the service-role client.
 *
 * Body `{ idsOnly: true }` returns just the ids (SuccessScreen's "how many are left" count).
 */
export async function POST(request: Request) {
  const authError = requireScanSecret(request);
  if (authError) return authError;

  const body = await request.json().catch(() => null);
  const idsOnly = body?.idsOnly === true;

  const supabase = getSupabaseServerClient();
  const { data, error } = await supabase
    .from("pending_scans")
    .select(idsOnly ? "id" : "*")
    .in("status", ["resolved", "needs_manual"])
    .order("scanned_at", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  kickBackgroundJobs(ALL_JOBS);
  if (idsOnly) return NextResponse.json({ scans: data ?? [] });

  // Scans not read yet (2026-12-08): the list shows "N still being read" and re-checks every
  // few seconds while any are left, so a disc appears without a pull-to-refresh, and each
  // re-check kicks the resolver again.
  const { count: stillReading } = await supabase
    .from("pending_scans")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending");
  return NextResponse.json({ scans: data ?? [], stillReading: stillReading ?? 0 });
}
