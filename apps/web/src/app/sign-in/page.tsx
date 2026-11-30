import type { Metadata } from "next";
import { PageHeader } from "@/components/PageHeader";
import { Panel } from "@/components/Panel";
import { SignInForm } from "@/components/admin/SignInForm";

export const metadata: Metadata = { title: "Sign in" };

/** Only same-site paths are followed after signing in (never another site's URL). */
function safeNext(raw: string | string[] | undefined): string {
  const next = Array.isArray(raw) ? raw[0] : raw;
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}

export default async function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const next = safeNext((await searchParams).next);
  return (
    <>
      <PageHeader eyebrow="Account" title="Sign in" />
      <div className="mx-auto max-w-md px-4 py-10 sm:px-6">
        <Panel title="Sign in">
          <SignInForm next={next} />
          <p className="label-tech mt-4 normal-case tracking-normal text-mist-dim">
            Accounts are made by the owner. Browsing the collection doesn&apos;t need one.
          </p>
        </Panel>
      </div>
    </>
  );
}
