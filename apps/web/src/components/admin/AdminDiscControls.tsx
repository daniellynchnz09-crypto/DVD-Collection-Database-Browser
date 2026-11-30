"use client";

import { useEffect, useId, useState } from "react";
import { isAdminRole } from "@/lib/auth/types";
import { adminFetch, useViewer } from "@/lib/auth/useViewer";
import { Panel } from "../Panel";
import { Button, Field, Notice, Select, TextInput } from "./ui";

interface DiscState {
  is_currently_rented_out: boolean;
  rented_by_who: string | null;
  date_rented: string | null;
  disc_condition: string | null;
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const formatDate = (iso: string | null) => {
  if (!iso) return "an unknown date";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
};

/**
 * Admin-only controls on a DVD or Collection page (2026-12-01): rental status (WEB APP
 * DESIGN.md's "Rental status control") and Disc Condition. The page itself is cached and the
 * same for everyone; this panel only appears for a signed-in admin, and loads the private
 * values from an admin-only route. Visitors see no rental information at all.
 */
export function AdminDiscControls({ uniqueId }: { uniqueId: string }) {
  const { viewer } = useViewer();
  const isAdmin = isAdminRole(viewer?.role);
  const [disc, setDisc] = useState<DiscState | null>(null);
  const [names, setNames] = useState<string[]>([]);
  const [conditions, setConditions] = useState<string[]>([]);
  const [logging, setLogging] = useState(false);
  const [rentedTo, setRentedTo] = useState("");
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const listId = useId();

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    void adminFetch<{ disc: DiscState; rentedByOptions: string[]; conditions: string[] }>(`/api/admin/discs/${uniqueId}`).then((result) => {
      if (cancelled) return;
      if (!result.ok) return setMessage({ text: result.error, tone: "error" });
      setDisc(result.data.disc);
      setNames(result.data.rentedByOptions);
      setConditions(result.data.conditions);
    });
    return () => {
      cancelled = true;
    };
  }, [isAdmin, uniqueId]);

  if (!isAdmin) return null;

  async function patch(body: object, done: string) {
    setBusy(true);
    setMessage(null);
    const result = await adminFetch<{ disc: DiscState; sheet: { ok: boolean; error?: string } }>(`/api/admin/discs/${uniqueId}`, { method: "PATCH", body });
    setBusy(false);
    if (!result.ok) return setMessage({ text: result.error, tone: "error" });
    setDisc(result.data.disc);
    setMessage(result.data.sheet.ok ? { text: done, tone: "ok" } : { text: `${done} Note: ${result.data.sheet.error}`, tone: "error" });
    return true;
  }

  return (
    // Its own page-width wrapper, so visitors (who get nothing) don't get an empty gap either.
    <div className="mx-auto w-full max-w-screen-2xl px-4 sm:px-6">
    <Panel title="Admin" aside={viewer?.name}>
      {!disc ? (
        message ? <Notice tone="error">{message.text}</Notice> : <p className="text-sm text-mist">Loading...</p>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          <div>
            <h3 className="label-tech mb-2 text-accent">Rental</h3>
            {disc.is_currently_rented_out ? (
              <div className="space-y-3">
                <p className="text-chrome">
                  Rented to <strong className="text-signal">{disc.rented_by_who ?? "someone"}</strong> since {formatDate(disc.date_rented)}.
                </p>
                <Button tone="primary" disabled={busy} onClick={() => patch({ rental: null }, "Marked as returned.")}>
                  Mark as returned
                </Button>
              </div>
            ) : logging ? (
              <form
                className="space-y-3"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (await patch({ rental: { rentedTo, date } }, "Logged as rented out.")) {
                    setLogging(false);
                    setRentedTo("");
                  }
                }}
              >
                <Field label="Rented to">
                  <TextInput value={rentedTo} onChange={(e) => setRentedTo(e.target.value)} list={listId} maxLength={80} required className="w-full" autoFocus />
                  <datalist id={listId}>
                    {names.map((n) => (
                      <option key={n} value={n} />
                    ))}
                  </datalist>
                </Field>
                <Field label="Date rented">
                  <TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} max={today()} required />
                </Field>
                <div className="flex gap-2">
                  <Button tone="primary" type="submit" disabled={busy || !rentedTo.trim() || !date}>
                    Save
                  </Button>
                  <Button disabled={busy} onClick={() => setLogging(false)}>
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-mist">In the collection (not rented out).</p>
                <Button onClick={() => setLogging(true)}>Log as rented out</Button>
              </div>
            )}
          </div>

          <div>
            <h3 className="label-tech mb-2 text-accent">Disc condition</h3>
            <Select
              value={disc.disc_condition ?? "None"}
              disabled={busy}
              onChange={(e) => void patch({ discCondition: e.target.value }, "Disc condition saved.")}
              aria-label="Disc condition"
            >
              {conditions.map((c) => (
                <option key={c} value={c}>
                  {c === "None" ? "None (no known issues)" : c}
                </option>
              ))}
            </Select>
            <p className="mt-2 text-sm text-mist">Changes save to the database and the Google Sheet straight away.</p>
          </div>

          {message ? (
            <div className="md:col-span-2">
              <Notice tone={message.tone}>{message.text}</Notice>
            </div>
          ) : null}
        </div>
      )}
    </Panel>
    </div>
  );
}
