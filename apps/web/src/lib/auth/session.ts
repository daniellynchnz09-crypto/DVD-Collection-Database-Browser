import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { cache } from "react";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import { isAdminRole, type Role, type Viewer } from "./types";

/**
 * Website sign-in (2026-12-01; replaces the owner-passcode header that only taste profiles used).
 *
 * A signed-in browser holds one cookie: an HMAC-signed token naming the owner or an account,
 * the version it was issued at, and when it expires (30 days). Nothing secret is inside it, and
 * it's httpOnly, so page scripts can't read it. Every check re-reads the account from the
 * database, so removing an account or changing its role or password takes effect at once.
 * The owner's token is tied to OWNER_PASSCODE: changing the passcode signs the owner out.
 *
 * Pages stay cached for everyone (no cookie reads in public pages); the signed-in extras on
 * public pages are client components that ask /api/auth/me. Admin pages and routes check here.
 */

export const SESSION_COOKIE = "danflix_session";
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 3600;

function sessionSecret(): string {
  // SESSION_SECRET when set; otherwise derived from the service-role key, which every server
  // that can sign anyone in already has (and which never leaves the server).
  const explicit = process.env.SESSION_SECRET;
  if (explicit && explicit.length >= 32) return explicit;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY isn't set, so sessions can't be signed.");
  return createHash("sha256").update(`danflix-session|${serviceKey}`).digest("hex");
}

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString("base64url");
const hmac = (data: string) => createHmac("sha256", sessionSecret()).update(data).digest();

/** A fingerprint of the current owner passcode, so a passcode change ends owner sessions. */
function ownerVersion(): string | null {
  const passcode = process.env.OWNER_PASSCODE;
  if (!passcode) return null;
  return hmac(`owner-version|${passcode}`).subarray(0, 12).toString("base64url");
}

interface TokenPayload {
  /** "owner" or a site_accounts.id. */
  s: string;
  /** Owner: ownerVersion(). Account: its session_version. */
  v: string | number;
  /** Expiry, ms since epoch. */
  e: number;
}

export function createSessionToken(subject: string, version: string | number): string {
  const payload: TokenPayload = { s: subject, v: version, e: Date.now() + SESSION_MAX_AGE_SECONDS * 1000 };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${b64url(hmac(body))}`;
}

export function ownerSessionToken(): string | null {
  const version = ownerVersion();
  return version ? createSessionToken("owner", version) : null;
}

function readToken(token: string | undefined): TokenPayload | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = hmac(body);
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as TokenPayload;
    if (typeof payload.s !== "string" || typeof payload.e !== "number" || payload.e < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function viewerFromToken(token: string | undefined): Promise<Viewer | null> {
  const payload = readToken(token);
  if (!payload) return null;
  if (payload.s === "owner") {
    const version = ownerVersion();
    return version && payload.v === version ? { role: "owner", name: "Owner", accountId: null } : null;
  }
  if (!UUID_RE.test(payload.s)) return null;
  const { data, error } = await getSupabaseServerClient()
    .from("site_accounts")
    .select("id, name, role, session_version")
    .eq("id", payload.s)
    .maybeSingle();
  if (error || !data || data.session_version !== payload.v) return null;
  return { role: data.role as Role, name: data.name as string, accountId: data.id as string };
}

/** The signed-in viewer for a server component or route handler; null when signed out. */
export const getViewer = cache(async (): Promise<Viewer | null> => {
  const store = await cookies();
  return viewerFromToken(store.get(SESSION_COOKIE)?.value);
});

/** Cookie options for the session cookie on this request (Secure whenever served over HTTPS). */
export function sessionCookieOptions(request: Request) {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  const secure = (forwardedProto ?? new URL(request.url).protocol.replace(":", "")) === "https";
  return { httpOnly: true, sameSite: "lax" as const, secure, path: "/", maxAge: SESSION_MAX_AGE_SECONDS };
}

/**
 * Rejects a state-changing request that didn't come from this site's own pages. The cookie is
 * SameSite=Lax already; this is the second lock (a request with no Origin, or another site's,
 * is refused).
 */
export function checkSameOrigin(request: Request): NextResponse | null {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  try {
    if (origin && host && new URL(origin).host === host) return null;
  } catch {
    // fall through
  }
  return NextResponse.json({ error: "This request has to come from the site itself." }, { status: 403 });
}

type Need = "signed-in" | "admin" | "owner";

function allowed(viewer: Viewer, need: Need): boolean {
  if (need === "owner") return viewer.role === "owner";
  if (need === "admin") return isAdminRole(viewer.role);
  return true;
}

/**
 * For route handlers: the viewer when they may do this, otherwise the error response to return.
 * Non-GET requests must also come from the site itself (checkSameOrigin).
 */
export async function requireViewer(request: Request, need: Need): Promise<{ viewer: Viewer } | { response: NextResponse }> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    const originError = checkSameOrigin(request);
    if (originError) return { response: originError };
  }
  const viewer = await getViewer();
  if (!viewer) return { response: NextResponse.json({ error: "Sign in first." }, { status: 401 }) };
  if (!allowed(viewer, need)) {
    const who = need === "owner" ? "the owner" : "admins";
    return { response: NextResponse.json({ error: `Only ${who} can do this.` }, { status: 403 }) };
  }
  return { viewer };
}

/** The name the owner signs in with (OWNER_NAME, default "owner"), alongside OWNER_PASSCODE.
 * No account may take this name. */
export function ownerSignInName(): string {
  return (process.env.OWNER_NAME || "owner").trim().toLowerCase();
}

/** Name recorded in the change log for this viewer. */
export const actorName = (viewer: Viewer) => (viewer.role === "owner" ? "owner" : viewer.name);
