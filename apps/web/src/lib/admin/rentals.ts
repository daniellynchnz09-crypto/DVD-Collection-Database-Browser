import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Rental helpers (WEB APP DESIGN.md's "Rental status control" and "RENTAL DASHBOARD"). Who a
 * disc is lent to is a real person's name, so none of this is ever readable with the public key
 * (0044/0057) - only through admin routes using the service-role client.
 */

const PAGE_SIZE = 1000;

/** Every distinct "rented to" name in the collection, for autocomplete. */
export async function rentedByNames(supabase: SupabaseClient): Promise<string[]> {
  const names = new Set<string>();
  // PostgREST caps a response at 1000 rows, so page through.
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("titles")
      .select("rented_by_who")
      .not("rented_by_who", "is", null)
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      const name = (row.rented_by_who as string | null)?.trim();
      if (name) names.add(name);
    }
    if (!data || data.length < PAGE_SIZE) break;
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** The three rental columns for "rented out to X since Y", or all cleared for a return. */
export function rentalPatch(rental: { rentedTo: string; date: string } | null): Record<string, unknown> {
  if (!rental) return { is_currently_rented_out: false, rented_by_who: null, date_rented: null };
  return { is_currently_rented_out: true, rented_by_who: rental.rentedTo, date_rented: rental.date };
}

export interface RentedDisc {
  unique_id: string;
  title: string;
  release_name: string | null;
  format: string;
  is_collection: boolean;
  /** Only scanned rows have a page on the website. */
  scanned: boolean;
  rented_by_who: string | null;
  date_rented: string | null;
}

/** Every disc currently out on loan, longest out first. */
export async function listRentedDiscs(supabase: SupabaseClient): Promise<RentedDisc[]> {
  const { data, error } = await supabase
    .from("titles")
    .select("unique_id, title, release_name, format, is_collection, scanned, rented_by_who, date_rented")
    .eq("is_currently_rented_out", true)
    .order("date_rented", { ascending: true, nullsFirst: false })
    .limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []) as RentedDisc[];
}
