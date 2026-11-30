import { NextResponse } from "next/server";
import { requireViewer } from "@/lib/auth/session";
import { getSupabaseServerClient } from "@/lib/supabaseServer";

/**
 * GET - a compact list of every title row ([unique_id, title, year, format]), for admin pickers
 * that need to point at an owned title (e.g. linking an unmatched import entry). Admins only.
 */
export async function GET(request: Request) {
  const auth = await requireViewer(request, "admin");
  if ("response" in auth) return auth.response;
  const supabase = getSupabaseServerClient();
  const titles: [string, string, string, string][] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("titles")
      .select("unique_id, title, release_name, release_date, format")
      .order("title")
      .order("unique_id")
      .range(from, from + 999);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const r of data ?? []) {
      titles.push([r.unique_id, (r.release_name as string | null)?.trim() || (r.title as string), ((r.release_date as string | null) ?? "").slice(0, 4), r.format as string]);
    }
    if (!data || data.length < 1000) break;
  }
  return NextResponse.json({ titles }, { headers: { "Cache-Control": "private, no-store" } });
}
