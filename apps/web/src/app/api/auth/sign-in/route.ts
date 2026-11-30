import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { hashPassword, MAX_PASSWORD_LENGTH, verifyPassword } from "@/lib/auth/passwords";
import { checkSameOrigin, createSessionToken, ownerSessionToken, ownerSignInName, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/session";
import { clearSignInFailures, clientKey, recordSignInFailure, signInAllowed } from "@/lib/auth/signInLimit";
import type { Viewer } from "@/lib/auth/types";
import { getSupabaseServerClient } from "@/lib/supabaseServer";

const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

// Checked against when the name matches no account, so a wrong name takes as long as a wrong
// password (the response time doesn't reveal which names exist).
let dummyHash: Promise<string> | null = null;

/** POST { name, password } - signs in as the owner or an account; sets the session cookie. */
export async function POST(request: Request) {
  const originError = checkSameOrigin(request);
  if (originError) return originError;

  const body = (await request.json().catch(() => null)) as { name?: unknown; password?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!name || !password || password.length > MAX_PASSWORD_LENGTH || name.length > 60) {
    return NextResponse.json({ error: "Enter your name and password." }, { status: 400 });
  }

  const key = clientKey(request);
  if (!(await signInAllowed(key))) {
    return NextResponse.json({ error: "Too many wrong attempts. Try again in 15 minutes." }, { status: 429 });
  }

  let viewer: Viewer | null = null;
  let token: string | null = null;

  if (name.toLowerCase() === ownerSignInName()) {
    const passcode = process.env.OWNER_PASSCODE;
    if (passcode && timingSafeEqual(digest(password), digest(passcode))) {
      token = ownerSessionToken();
      viewer = { role: "owner", name: "Owner", accountId: null };
    }
  } else {
    const supabase = getSupabaseServerClient();
    const { data: account, error } = await supabase
      .from("site_accounts")
      .select("id, name, role, password_hash, session_version")
      .ilike("name", name.replace(/[%_\\]/g, "\\$&"))
      .maybeSingle();
    if (error) {
      console.error("[auth] Account lookup failed:", error.message);
      return NextResponse.json({ error: "Sign-in isn't available right now." }, { status: 503 });
    }
    if (account && (await verifyPassword(password, account.password_hash as string))) {
      token = createSessionToken(account.id as string, account.session_version as number);
      viewer = { role: account.role as Viewer["role"], name: account.name as string, accountId: account.id as string };
      await supabase.from("site_accounts").update({ last_sign_in_at: new Date().toISOString() }).eq("id", account.id);
    } else if (!account) {
      dummyHash ??= hashPassword("not-a-real-account");
      await verifyPassword(password, await dummyHash);
    }
  }

  if (!viewer || !token) {
    await recordSignInFailure(key);
    return NextResponse.json({ error: "That name and password don't match." }, { status: 401 });
  }

  await clearSignInFailures(key);
  const response = NextResponse.json({ viewer });
  response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(request));
  return response;
}
