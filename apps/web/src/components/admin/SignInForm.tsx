"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Viewer } from "@/lib/auth/types";
import { adminFetch, setSignedIn, useViewer } from "@/lib/auth/useViewer";
import { Button, Field, Notice, TextInput } from "./ui";

export function SignInForm({ next }: { next: string }) {
  const router = useRouter();
  const { viewer } = useViewer();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (viewer) {
    return (
      <div className="space-y-3">
        <Notice tone="ok">You&apos;re signed in as {viewer.name}.</Notice>
        <Button tone="primary" onClick={() => router.push(next)}>
          Continue
        </Button>
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const result = await adminFetch<{ viewer: Viewer }>("/api/auth/sign-in", { method: "POST", body: { name, password } });
        setBusy(false);
        if (!result.ok) {
          setError(result.error);
          setPassword("");
          return;
        }
        setSignedIn(result.data.viewer);
        router.push(next);
        router.refresh();
      }}
    >
      <Field label="Name">
        <TextInput value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" required maxLength={60} className="w-full" autoFocus />
      </Field>
      <Field label="Password">
        <TextInput
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
          maxLength={200}
          className="w-full"
        />
      </Field>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Button tone="primary" type="submit" disabled={busy || !name.trim() || !password}>
        {busy ? "Signing in..." : "Sign in"}
      </Button>
    </form>
  );
}
