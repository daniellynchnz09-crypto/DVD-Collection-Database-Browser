"use client";

import { useSyncExternalStore } from "react";
import type { Viewer } from "./types";

/**
 * Who is signed in, for client components on cached public pages (the header menu, the admin
 * controls on DVD pages, taste profiles). One /api/auth/me request per page load, shared by every
 * component; signIn/signOut update all of them at once.
 *
 * This only decides what to SHOW. Every admin action is checked again on the server.
 */

type State = { loading: boolean; viewer: Viewer | null };

const INITIAL: State = { loading: true, viewer: null };
let current: State = INITIAL;
let request: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(next: State) {
  current = next;
  for (const listener of listeners) listener();
}

function load(): Promise<void> {
  request ??= fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" })
    .then((res) => (res.ok ? res.json() : { viewer: null }))
    .then((json: { viewer: Viewer | null }) => publish({ loading: false, viewer: json.viewer ?? null }))
    .catch(() => publish({ loading: false, viewer: null }));
  return request;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  void load();
  return () => {
    listeners.delete(listener);
  };
}

export function useViewer(): State {
  // The server render (and first client render) always says "loading", so cached pages match.
  return useSyncExternalStore(subscribe, () => current, () => INITIAL);
}

/** Called after a successful sign-in with the viewer the server returned. */
export function setSignedIn(viewer: Viewer) {
  request = Promise.resolve();
  publish({ loading: false, viewer });
}

export async function signOut(): Promise<void> {
  await fetch("/api/auth/sign-out", { method: "POST", credentials: "same-origin" }).catch(() => undefined);
  request = Promise.resolve();
  publish({ loading: false, viewer: null });
}

/** JSON request helper for the admin tools: sends cookies, parses the reply, turns errors into text. */
export async function adminFetch<T = unknown>(url: string, init: { method?: string; body?: unknown } = {}): Promise<{ ok: true; data: T } | { ok: false; error: string; status: number }> {
  try {
    const res = await fetch(url, {
      method: init.method ?? "GET",
      credentials: "same-origin",
      cache: "no-store",
      headers: init.body !== undefined ? { "content-type": "application/json" } : undefined,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) return { ok: false, error: json.error ?? `That didn't work (${res.status}).`, status: res.status };
    return { ok: true, data: json as T };
  } catch {
    return { ok: false, error: "Couldn't reach the server.", status: 0 };
  }
}
