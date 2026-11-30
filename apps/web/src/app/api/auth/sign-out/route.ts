import { NextResponse } from "next/server";
import { checkSameOrigin, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/session";

/** POST - signs this browser out (clears the session cookie). */
export async function POST(request: Request) {
  const originError = checkSameOrigin(request);
  if (originError) return originError;
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions(request), maxAge: 0 });
  return response;
}
