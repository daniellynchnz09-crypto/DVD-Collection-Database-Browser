"use client";

import { useEffect, useState } from "react";
import { adminFetch } from "@/lib/auth/useViewer";
import { Panel } from "../Panel";
import { Button, Field, Notice, TextInput } from "./ui";

interface Account {
  id: string;
  name: string;
  role: "user" | "admin";
  created_at: string;
  last_sign_in_at: string | null;
}

const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Never");

/**
 * The owner's account list. A new account (or a password reset) gets a generated password that
 * is shown here once - the site only stores a hash of it, so it can't be shown again later.
 */
export function AccountsManager() {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [makeAdmin, setMakeAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState<{ name: string; password: string } | null>(null);

  // Bumped to re-read the list after a change.
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void adminFetch<{ accounts: Account[] }>("/api/admin/accounts").then((result) => {
      if (cancelled) return;
      if (result.ok) setAccounts(result.data.accounts);
      else setError(result.error);
    });
    return () => {
      cancelled = true;
    };
  }, [version]);

  async function act(run: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>) {
    setBusy(true);
    setError(null);
    const result = await run();
    setBusy(false);
    if (!result.ok) setError(result.error);
    setVersion((v) => v + 1);
    return result;
  }

  return (
    <div className="flex flex-col gap-6">
      <Panel title="New account">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const result = await act(() => adminFetch<{ password: string }>("/api/admin/accounts", { method: "POST", body: { name, admin: makeAdmin } }));
            if (result.ok) {
              setRevealed({ name: name.trim(), password: (result.data as { password: string }).password });
              setName("");
              setMakeAdmin(false);
            }
          }}
        >
          <Field label="Name">
            <TextInput value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="e.g. Alex" required className="w-56" />
          </Field>
          <label className="flex h-9 items-center gap-2 text-sm text-chrome">
            <input type="checkbox" checked={makeAdmin} onChange={(e) => setMakeAdmin(e.target.checked)} className="accent-[var(--color-accent)]" />
            Admin
          </label>
          <Button tone="primary" type="submit" disabled={busy || !name.trim()}>
            Create account
          </Button>
        </form>
        <p className="mt-3 text-sm text-mist">
          Admins can edit the collection (Direct Database Access, rentals, disc condition, imports and taste profiles). Only you can manage
          accounts.
        </p>
      </Panel>

      {revealed ? (
        <Panel title="Password to pass on" aside={revealed.name}>
          <p className="text-sm text-chrome">
            Give <strong className="text-chrome-hi">{revealed.name}</strong> this password. It won&apos;t be shown again (they can change it under
            Settings &gt; Site settings once signed in).
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <code className="well clip-corner-sm border border-accent-dim bg-void px-3 py-2 font-mono text-lg tracking-wider text-accent-hi select-all">
              {revealed.password}
            </code>
            <Button onClick={() => void navigator.clipboard?.writeText(revealed.password)}>Copy</Button>
            <Button onClick={() => setRevealed(null)}>Done</Button>
          </div>
        </Panel>
      ) : null}

      {error ? <Notice tone="error">{error}</Notice> : null}

      <Panel title="Accounts" aside={accounts ? `${accounts.length}` : undefined} bodyClassName="p-0">
        {!accounts ? (
          <p className="p-4 text-mist">Loading...</p>
        ) : accounts.length === 0 ? (
          <p className="p-4 text-mist">No accounts yet. You sign in as the owner with your passcode.</p>
        ) : (
          <ul className="divide-y divide-rule">
            {accounts.map((account) => (
              <li key={account.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-chrome-hi">
                    {account.name}
                    <span className={`label-tech ml-2 ${account.role === "admin" ? "text-accent" : "text-mist-dim"}`}>{account.role === "admin" ? "Admin" : "Account"}</span>
                  </p>
                  <p className="label-tech normal-case tracking-normal text-mist-dim">
                    {`Created ${formatDate(account.created_at)} // Last signed in ${formatDate(account.last_sign_in_at)}`}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={busy}
                    onClick={() => act(() => adminFetch(`/api/admin/accounts/${account.id}`, { method: "PATCH", body: { admin: account.role !== "admin" } }))}
                  >
                    {account.role === "admin" ? "Remove admin" : "Make admin"}
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={async () => {
                      if (!window.confirm(`Give ${account.name} a new password? Their old one stops working straight away.`)) return;
                      const result = await act(() => adminFetch<{ password: string }>(`/api/admin/accounts/${account.id}`, { method: "PATCH", body: { resetPassword: true } }));
                      if (result.ok) setRevealed({ name: account.name, password: (result.data as { password: string }).password });
                    }}
                  >
                    New password
                  </Button>
                  <Button
                    tone="danger"
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(`Remove the account "${account.name}"? They'll be signed out everywhere.`)) return;
                      void act(() => adminFetch(`/api/admin/accounts/${account.id}`, { method: "DELETE" }));
                    }}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
