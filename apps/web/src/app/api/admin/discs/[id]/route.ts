import { NextResponse } from "next/server";
import { DISC_CONDITION_VALUES } from "@danflix/shared";
import { rentalPatch, rentedByNames } from "@/lib/admin/rentals";
import { writeTitleFields } from "@/lib/admin/titleWrites";
import { actorName, requireViewer } from "@/lib/auth/session";
import { getSupabaseServerClient } from "@/lib/supabaseServer";

/**
 * Admin controls on a DVD / Collection page (2026-12-01; admins only).
 *
 * GET   - the disc's rental status and Disc Condition, plus every "rented to" name for autocomplete
 * PATCH { rental: { rentedTo, date } }  - log it as rented out
 * PATCH { rental: null }                - mark it returned (clears all three rental fields)
 * PATCH { discCondition }               - one of DISC_CONDITION_VALUES
 *
 * Saved to Supabase and the Google Sheet, and logged (lib/admin/titleWrites.ts).
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const NO_STORE = { "Cache-Control": "private, no-store" };

const DISC_COLUMNS = "unique_id, title, is_collection, is_currently_rented_out, rented_by_who, date_rented, disc_condition";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireViewer(request, "admin");
  if ("response" in auth) return auth.response;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Unknown disc." }, { status: 404 });

  const supabase = getSupabaseServerClient();
  const [{ data: disc, error }, names] = await Promise.all([
    supabase.from("titles").select(DISC_COLUMNS).eq("unique_id", id).maybeSingle(),
    rentedByNames(supabase).catch(() => [] as string[]),
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!disc) return NextResponse.json({ error: "Unknown disc." }, { status: 404 });
  return NextResponse.json({ disc, rentedByOptions: names, conditions: DISC_CONDITION_VALUES }, { headers: NO_STORE });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireViewer(request, "admin");
  if ("response" in auth) return auth.response;
  const { id } = await params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Unknown disc." }, { status: 404 });

  const body = (await request.json().catch(() => null)) as { rental?: unknown; discCondition?: unknown } | null;
  let patch: Record<string, unknown>;
  let action: string;

  if (body && "rental" in body) {
    if (body.rental === null) {
      patch = rentalPatch(null);
      action = "rental-returned";
    } else {
      const rental = body.rental as { rentedTo?: unknown; date?: unknown };
      const rentedTo = typeof rental?.rentedTo === "string" ? rental.rentedTo.trim().replace(/\s+/g, " ") : "";
      const date = typeof rental?.date === "string" ? rental.date : "";
      if (!rentedTo || rentedTo.length > 80) return NextResponse.json({ error: "Who is it rented to?" }, { status: 400 });
      if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date))) return NextResponse.json({ error: "Pick the date it was rented." }, { status: 400 });
      patch = rentalPatch({ rentedTo, date });
      action = "rental-logged";
    }
  } else if (typeof body?.discCondition === "string") {
    if (!(DISC_CONDITION_VALUES as readonly string[]).includes(body.discCondition)) {
      return NextResponse.json({ error: "Unknown disc condition." }, { status: 400 });
    }
    patch = { disc_condition: body.discCondition };
    action = "disc-condition";
  } else {
    return NextResponse.json({ error: "Nothing to change." }, { status: 400 });
  }

  try {
    const { rows, sheet } = await writeTitleFields([id], patch, { actor: actorName(auth.viewer), action });
    if (rows.length === 0) return NextResponse.json({ error: "Unknown disc." }, { status: 404 });
    const row = rows[0];
    const disc = Object.fromEntries(DISC_COLUMNS.split(", ").map((k) => [k, row[k]]));
    return NextResponse.json({ disc, sheet }, { headers: NO_STORE });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
