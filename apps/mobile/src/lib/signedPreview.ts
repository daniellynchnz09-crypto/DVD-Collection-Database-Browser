import { hmac } from "@noble/hashes/hmac";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

/**
 * Signed links for the two image routes a React Native `<Image>` loads directly
 * (/api/scan/case-image-preview and /api/scan/staged-cover-preview) - added 2026-12-02 (Bug
 * list #13). Android's native image fetch doesn't reliably send the `x-scan-secret` header, so
 * these links used to carry the secret itself as `?secret=`, which put it in every request log
 * line. Now the link carries `exp` and `sig` instead: the hex HMAC-SHA256 of
 * `<route>|<value>|<exp>` keyed with the secret (checked by apps/web/src/lib/scanAuth.ts's
 * requireScanSecretOrSignedLink). A logged link only opens that one image, and only until it
 * expires.
 *
 * Expiry is 10-15 minutes ahead, rounded up to a 5-minute step so the link (and so the image
 * cache key) stays the same across re-renders instead of changing every second.
 */

export type SignedPreviewRoute = "case-image-preview" | "staged-cover-preview";

const MIN_LIFETIME_SECONDS = 10 * 60;
const STEP_SECONDS = 5 * 60;

export function signedPreviewParams(route: SignedPreviewRoute, value: string, secret: string): { exp: string; sig: string } {
  const now = Math.floor(Date.now() / 1000);
  const exp = String(Math.ceil((now + MIN_LIFETIME_SECONDS) / STEP_SECONDS) * STEP_SECONDS);
  const sig = bytesToHex(hmac(sha256, utf8ToBytes(secret), utf8ToBytes(`${route}|${value}|${exp}`)));
  return { exp, sig };
}
