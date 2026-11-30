"use client";

import Link from "next/link";
import { useState } from "react";
import type { RentedDisc } from "@/lib/admin/rentals";
import { adminFetch } from "@/lib/auth/useViewer";
import { Panel } from "../Panel";
import { Button, Notice } from "./ui";

function daysOut(iso: string | null): string {
  if (!iso) return "Date not recorded";
  const [y, m, d] = iso.split("-").map(Number);
  const days = Math.floor((Date.now() - new Date(y, m - 1, d).getTime()) / 86_400_000);
  const since = new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  return `${since} // ${days <= 0 ? "today" : `${days} day${days === 1 ? "" : "s"} out`}`;
}

/** The dashboard's list: each row links to the disc's page and can be marked returned in one click. */
export function RentalList({ initial }: { initial: RentedDisc[] }) {
  const [discs, setDiscs] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  async function markReturned(disc: RentedDisc) {
    setBusy(disc.unique_id);
    setMessage(null);
    const result = await adminFetch<{ sheet: { ok: boolean; error?: string } }>(`/api/admin/discs/${disc.unique_id}`, {
      method: "PATCH",
      body: { rental: null },
    });
    setBusy(null);
    if (!result.ok) return setMessage({ text: result.error, tone: "error" });
    setDiscs((prev) => prev.filter((d) => d.unique_id !== disc.unique_id));
    const done = `"${disc.release_name || disc.title}" marked as returned.`;
    setMessage(result.data.sheet.ok ? { text: done, tone: "ok" } : { text: `${done} Note: ${result.data.sheet.error}`, tone: "error" });
  }

  return (
    <div className="flex flex-col gap-4">
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      <Panel title="Out on loan" aside={`${discs.length}`} bodyClassName="p-0">
        {discs.length === 0 ? (
          <p className="p-4 text-mist">Nothing is rented out right now. Log a rental from a disc&apos;s own page.</p>
        ) : (
          <ul className="divide-y divide-rule">
            {discs.map((disc) => (
              <li key={disc.unique_id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  {disc.scanned ? (
                    <Link
                      href={disc.is_collection ? `/collection/${disc.unique_id}` : `/disc/${disc.unique_id}`}
                      className="font-medium text-chrome-hi hover:text-accent-hi"
                    >
                      {disc.release_name || disc.title}
                    </Link>
                  ) : (
                    // Rows from the original Sheet that were never scanned have no page yet.
                    <span className="font-medium text-chrome-hi">{disc.release_name || disc.title}</span>
                  )}
                  <span className="label-tech ml-2 text-accent">{disc.format}</span>
                  <p className="text-sm text-chrome">
                    Rented to <strong className="text-signal">{disc.rented_by_who ?? "someone (name not recorded)"}</strong>
                  </p>
                  <p className="label-tech normal-case tracking-normal text-mist-dim">{daysOut(disc.date_rented)}</p>
                </div>
                <Button tone="primary" disabled={busy !== null} onClick={() => markReturned(disc)}>
                  {busy === disc.unique_id ? "Saving..." : "Mark as returned"}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <p className="text-sm text-mist">
        To log a new rental, open the disc&apos;s page and use the Admin panel there. (Discs that haven&apos;t been scanned yet have no page; set
        their rental columns in Direct Database Access.)
      </p>
    </div>
  );
}
