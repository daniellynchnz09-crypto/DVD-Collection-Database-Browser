import type { Metadata } from "next";
import { PageHeader } from "@/components/PageHeader";
import { RentalList } from "@/components/admin/RentalList";
import { NotAllowed } from "@/components/admin/ui";
import { listRentedDiscs } from "@/lib/admin/rentals";
import { guardPage } from "@/lib/auth/pageGuard";
import { getSupabaseServerClient } from "@/lib/supabaseServer";

export const metadata: Metadata = { title: "Rental Dashboard" };

/**
 * Rental Dashboard (WEB APP DESIGN.md "RENTAL DASHBOARD", built 2026-12-01; admins only): every
 * disc currently out on loan, with a one-click "Mark as returned". New rentals are logged from
 * a disc's own page.
 */
export default async function RentalsPage() {
  const { allowed } = await guardPage("admin", "/admin/rentals");
  if (!allowed) {
    return (
      <>
        <PageHeader eyebrow="Settings // Admin" title="Rental Dashboard" />
        <NotAllowed who="admins" />
      </>
    );
  }
  const discs = await listRentedDiscs(getSupabaseServerClient());
  return (
    <>
      <PageHeader eyebrow="Settings // Admin" title="Rental Dashboard" />
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        <RentalList initial={discs} />
      </div>
    </>
  );
}
