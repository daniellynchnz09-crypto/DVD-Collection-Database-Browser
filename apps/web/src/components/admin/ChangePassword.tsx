"use client";

import { useState } from "react";
import { adminFetch, useViewer } from "@/lib/auth/useViewer";
import { Panel } from "../Panel";
import { Button, Field, Notice, TextInput } from "./ui";

const MIN_LENGTH = 10;

/** An account changes its own password (not shown to the owner, whose passcode is a server setting). */
export function ChangePassword() {
  const { viewer } = useViewer();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "error" | "ok" } | null>(null);

  if (!viewer?.accountId) return null;

  const mismatch = again.length > 0 && again !== next;

  return (
    <Panel title="Your password" aside={viewer.name}>
      <form
        className="grid max-w-sm gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setMessage(null);
          const result = await adminFetch("/api/auth/password", { method: "POST", body: { current, next } });
          setBusy(false);
          if (!result.ok) return setMessage({ text: result.error, tone: "error" });
          setCurrent("");
          setNext("");
          setAgain("");
          setMessage({ text: "Password changed. Other devices signed in with this account have been signed out.", tone: "ok" });
        }}
      >
        <Field label="Current password">
          <TextInput type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className="w-full" required />
        </Field>
        <Field label="New password" hint={`At least ${MIN_LENGTH} characters.`}>
          <TextInput type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className="w-full" minLength={MIN_LENGTH} maxLength={200} required />
        </Field>
        <Field label="New password again">
          <TextInput type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className="w-full" required />
        </Field>
        {mismatch ? <Notice tone="error">The two new passwords don&apos;t match.</Notice> : null}
        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
        <div>
          <Button tone="primary" type="submit" disabled={busy || !current || next.length < MIN_LENGTH || next !== again}>
            {busy ? "Saving..." : "Change password"}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
