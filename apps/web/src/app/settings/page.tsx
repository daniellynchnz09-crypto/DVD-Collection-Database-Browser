import type { Metadata } from "next";
import { PageHeader } from "@/components/PageHeader";
import { ChangePassword } from "@/components/admin/ChangePassword";
import { SiteSettings } from "@/components/admin/SiteSettings";

export const metadata: Metadata = { title: "Site settings" };

/** Per-device display settings, and (when signed in with an account) a password change. */
export default function SettingsPage() {
  return (
    <>
      <PageHeader eyebrow="Settings" title="Site settings" />
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
        <SiteSettings />
        <ChangePassword />
      </div>
    </>
  );
}
