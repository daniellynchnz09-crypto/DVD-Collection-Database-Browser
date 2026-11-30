import type { Metadata } from "next";
import { PageHeader } from "@/components/PageHeader";
import { DatabaseEditor } from "@/components/admin/DatabaseEditor";
import { NotAllowed } from "@/components/admin/ui";
import { guardPage } from "@/lib/auth/pageGuard";

export const metadata: Metadata = { title: "Direct Database Access" };

/**
 * Direct Database Access (WEB APP DESIGN.md; Phase 4, built 2026-12-01). Admins only: signed-out
 * visitors are sent to sign in, and the data itself comes from /api/admin/titles, which checks
 * the role again.
 */
export default async function AdminPage() {
  const { allowed } = await guardPage("admin", "/admin");
  return (
    <>
      <PageHeader eyebrow="Settings // Admin" title="Direct Database Access" />
      {allowed ? (
        <div className="mx-auto max-w-screen-2xl px-4 py-6 sm:px-6">
          <DatabaseEditor />
        </div>
      ) : (
        <NotAllowed who="admins" />
      )}
    </>
  );
}
