import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

/**
 * Gates the barcode-scanning + sheet-webhook routes behind a shared-secret header.
 * Not real per-user auth - a proportionate guard for a single-owner app against
 * someone stumbling on the deployed URL (Claude.md's "prevent outside actors from
 * spamming links" concern). See Claude/TECH STACK AND ARCHITECTURE.md.
 *
 * Compared in constant time (2026-10-07 security pass): a plain `!==` returns as soon as one
 * character differs, which leaks how much of a guess was right. Both sides are hashed first so
 * the lengths always match, the same approach the website sign-in uses for the owner passcode.
 */
const digest = (s: string) => createHash("sha256").update(s, "utf8").digest();

function checkScanSecret(provided: string | null): NextResponse | null {
  const expected = process.env.SCAN_API_SECRET;
  if (!expected) {
    return NextResponse.json(
      { error: "SCAN_API_SECRET is not configured on the server." },
      { status: 500 }
    );
  }
  if (!provided || !timingSafeEqual(digest(provided), digest(expected))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

export function requireScanSecret(request: Request): NextResponse | null {
  return checkScanSecret(request.headers.get("x-scan-secret"));
}

/** The two GET image routes a React Native `<Image>` loads directly. */
export type SignedPreviewRoute = "case-image-preview" | "staged-cover-preview";

// The furthest ahead a signed link may expire. The app signs ~10-15 minutes ahead; anything
// further is refused, so a leaked link can never be made long-lived.
const MAX_SIGNED_LINK_SECONDS = 60 * 60;

/**
 * Header OR a signed link - only for the two GET image routes a React Native `<Image>` loads
 * directly (case-image-preview, staged-cover-preview), since a native image fetch on Android
 * doesn't reliably send custom headers (see case-image-preview/route.ts).
 *
 * Until 2026-12-02 these took the scanner secret itself as a `secret` query param, which wrote
 * the secret into every request log line for a preview (Bug list #13). Now the app signs each
 * link instead (apps/mobile/src/lib/signedPreview.ts): `exp` (unix seconds) and `sig`, the hex
 * HMAC-SHA256 of `<route>|<value>|<exp>` keyed with the secret, where value is the image's own
 * `url`/`path` param. A logged link only opens that one image, and only until it expires.
 */
export function requireScanSecretOrSignedLink(request: Request, route: SignedPreviewRoute, value: string): NextResponse | null {
  const header = request.headers.get("x-scan-secret");
  if (header) return checkScanSecret(header);

  const expected = process.env.SCAN_API_SECRET;
  if (!expected) return checkScanSecret(null);
  const params = new URL(request.url).searchParams;
  const exp = params.get("exp") ?? "";
  const sig = params.get("sig") ?? "";
  const now = Math.floor(Date.now() / 1000);
  const expSeconds = /^\d{1,12}$/.test(exp) ? Number(exp) : NaN;
  const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!Number.isFinite(expSeconds) || expSeconds < now || expSeconds > now + MAX_SIGNED_LINK_SECONDS) return unauthorized();
  if (!/^[0-9a-f]{64}$/.test(sig)) return unauthorized();
  const good = createHmac("sha256", expected).update(`${route}|${value}|${exp}`, "utf8").digest();
  return timingSafeEqual(good, Buffer.from(sig, "hex")) ? null : unauthorized();
}

/**
 * Extra headers for the two routes above that hand back image bytes (2026-10-07): browsers
 * mustn't sniff them into HTML, and if one is ever opened directly as a page it runs sandboxed
 * with no script, so a bad upload can't act on the site's origin.
 */
export const IMAGE_RESPONSE_SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox",
} as const;
