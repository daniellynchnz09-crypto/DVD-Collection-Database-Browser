import "server-only";
import { createHash } from "node:crypto";
import { getSupabaseServerClient } from "@/lib/supabaseServer";

/**
 * Lockout after repeated wrong passwords: 8 failures from one address in 15 minutes blocks
 * that address until the window ends. Counted in the database (sign_in_failures, 0057) so every
 * server copy shares the count; the address is stored only as a hash. If the database can't be
 * reached (or 0057 isn't applied yet) it falls back to counting in this server's memory.
 */

const MAX_FAILURES = 8;
const WINDOW_SECONDS = 15 * 60;
const memory = new Map<string, { count: number; since: number }>();

export function clientKey(request: Request): string {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "local";
  return createHash("sha256").update(`sign-in|${ip}`).digest("hex").slice(0, 32);
}

export async function signInAllowed(key: string): Promise<boolean> {
  const { data, error } = await getSupabaseServerClient().rpc("sign_in_allowed", {
    p_client_key: key,
    p_max: MAX_FAILURES,
    p_window_seconds: WINDOW_SECONDS,
  });
  if (!error) return data !== false;
  const record = memory.get(key);
  if (!record || Date.now() - record.since > WINDOW_SECONDS * 1000) return true;
  return record.count < MAX_FAILURES;
}

export async function recordSignInFailure(key: string): Promise<void> {
  const { error } = await getSupabaseServerClient().rpc("record_sign_in_failure", {
    p_client_key: key,
    p_window_seconds: WINDOW_SECONDS,
  });
  if (!error) return;
  const now = Date.now();
  const record = memory.get(key);
  if (!record || now - record.since > WINDOW_SECONDS * 1000) memory.set(key, { count: 1, since: now });
  else record.count++;
  if (memory.size > 5_000) memory.clear();
}

export async function clearSignInFailures(key: string): Promise<void> {
  memory.delete(key);
  await getSupabaseServerClient().from("sign_in_failures").delete().eq("client_key", key);
}
