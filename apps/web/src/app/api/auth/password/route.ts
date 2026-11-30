import { NextResponse } from "next/server";
import { hashPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, verifyPassword } from "@/lib/auth/passwords";
import { createSessionToken, requireViewer, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/session";
import { clientKey, recordSignInFailure, signInAllowed } from "@/lib/auth/signInLimit";
import { getSupabaseServerClient } from "@/lib/supabaseServer";

/**
 * POST { current, next } - an account changes its own password. Signs that account out on
 * every other device (session_version goes up) and re-issues this browser's cookie. The owner's
 * password is OWNER_PASSCODE in the server's environment, so it isn't changed here.
 */
export async function POST(request: Request) {
  const auth = await requireViewer(request, "signed-in");
  if ("response" in auth) return auth.response;
  const { viewer } = auth;
  if (!viewer.accountId) {
    return NextResponse.json({ error: "The owner's passcode is set in the server's settings (OWNER_PASSCODE)." }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as { current?: unknown; next?: unknown } | null;
  const current = typeof body?.current === "string" ? body.current : "";
  const next = typeof body?.next === "string" ? body.next : "";
  if (next.length < MIN_PASSWORD_LENGTH || next.length > MAX_PASSWORD_LENGTH) {
    return NextResponse.json({ error: `The new password needs at least ${MIN_PASSWORD_LENGTH} characters.` }, { status: 400 });
  }

  const key = clientKey(request);
  if (!(await signInAllowed(key))) {
    return NextResponse.json({ error: "Too many wrong attempts. Try again in 15 minutes." }, { status: 429 });
  }

  const supabase = getSupabaseServerClient();
  const { data: account } = await supabase
    .from("site_accounts")
    .select("password_hash, session_version")
    .eq("id", viewer.accountId)
    .maybeSingle();
  if (!account || !(await verifyPassword(current, account.password_hash as string))) {
    await recordSignInFailure(key);
    return NextResponse.json({ error: "Your current password isn't right." }, { status: 401 });
  }

  const version = (account.session_version as number) + 1;
  const { error } = await supabase
    .from("site_accounts")
    .update({ password_hash: await hashPassword(next), session_version: version })
    .eq("id", viewer.accountId);
  if (error) return NextResponse.json({ error: "Couldn't save the new password." }, { status: 500 });

  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, createSessionToken(viewer.accountId, version), sessionCookieOptions(request));
  return response;
}
