import type { Metadata } from "next";
import { PageHeader } from "@/components/PageHeader";
import { AccountsManager } from "@/components/admin/AccountsManager";
import { NotAllowed } from "@/components/admin/ui";
import { guardPage } from "@/lib/auth/pageGuard";

export const metadata: Metadata = { title: "Accounts" };

/** Owner only: create accounts, make some of them admins, reset passwords, remove accounts. */
export default async function AccountsPage() {
  const { allowed } = await guardPage("owner", "/admin/accounts");
  return (
    <>
      <PageHeader eyebrow="Settings // Owner" title="Accounts" />
      {allowed ? (
        <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
          <AccountsManager />
        </div>
      ) : (
        <NotAllowed who="the owner" />
      )}
    </>
  );
}
