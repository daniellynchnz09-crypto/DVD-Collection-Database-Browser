import type { SupabaseClient } from "@supabase/supabase-js";
import { detectCoverBoundingBox } from "./coverVision";
import { autocropImageBuffer, cropImageBufferToBox, shrinkForStorage } from "./imageCrop";
import { fetchRemoteImage } from "./remoteImageFetch";

/**
 * Storage helper for `titles.case_image_path` (0026_add_case_image_path.sql) - the physical
 * product/case photo shown on the future web app's DVD Pages, kept in its own `case-images`
 * bucket rather than the private-only pricing feature's `retail-product-images` (see that
 * migration's own comment for why: this needs to work in both the public and private repo
 * builds, and `retail-product-images` and its own storage helper live entirely inside that
 * private-collection-only directory). Same shape as that module deliberately - fetch-and-
 * upload, signed URLs minted on demand, private bucket, service-role key only - just pointed
 * at a different bucket that both builds can reach.
 */

const BUCKET = "case-images";

/** A detected case box covering at least this much of the frame is already tight - same
 * threshold as scripts/src/backfill-recrop-case-images.ts. */
const MAX_UNCROPPED_AREA_FRACTION = 0.85;

/** Fetches a remote image, auto-crops a uniform-color border off it (see imageCrop.ts - added
 * 2026-09-22 after a real UPCitemdb/reseller listing photo turned out to have a wide white
 * border baked into the image itself), and uploads the result to the private bucket at the
 * given path. Returns the path on success, or null on any failure - same "a cache miss is
 * fine, a bad write isn't" convention as every other image-caching helper in this codebase.
 * Cropping happens here (once, at the point the image becomes a permanent stored asset) not
 * at scan-resolve time - the live review-screen preview still fetches the UPC listing's raw
 * image directly, so it can still show its own white border until the scan is actually
 * confirmed; only the asset that persists into the collection (and everywhere it's shown
 * from then on) is cropped.
 *
 * Since 2026-10-06 the result is also cropped to the case itself (detectCoverBoundingBox, the
 * same crop the user's own cover photos get) - the user asked for the Estimated Value
 * feature's listing photos, which often show the case on a table or at an angle, to match their
 * own. Best-effort: no box (or a Gemini failure) keeps the border-trimmed image. */
export async function uploadCaseImage(supabase: SupabaseClient, path: string, imageUrl: string): Promise<string | null> {
  try {
    // imageUrl arrives in the confirm request body, so it goes through the same public-host /
    // image-only / size-capped fetch as case-image-preview (remoteImageFetch.ts, 2026-10-07).
    const fetched = await fetchRemoteImage(imageUrl);
    if (!fetched.ok) return null;
    const { contentType } = fetched;
    let bytes = await autocropImageBuffer(fetched.bytes, contentType);
    const box = await detectCoverBoundingBox(bytes, contentType);
    if (box && ((box.xMax - box.xMin) / 100) * ((box.yMax - box.yMin) / 100) < MAX_UNCROPPED_AREA_FRACTION) {
      bytes = await cropImageBufferToBox(bytes, contentType, box);
    }
    bytes = await shrinkForStorage(bytes, contentType);

    const { error } = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType, upsert: true });
    return error ? null : path;
  } catch {
    return null;
  }
}

/** Mints a short-lived signed URL for a path already in the bucket - generated server-side,
 * on demand, never stored long-term. */
export async function getSignedCaseImageUrl(supabase: SupabaseClient, path: string, expiresInSeconds = 3600): Promise<string | null> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, expiresInSeconds);
  return error ? null : (data?.signedUrl ?? null);
}

/** Signs many paths in one Storage request (2026-12-14: Pending Value's list signed every poster
 * and candidate photo one request at a time, ~2.2s a load). Unsignable paths are left out. */
export async function getSignedCaseImageUrls(supabase: SupabaseClient, paths: string[], expiresInSeconds = 3600): Promise<Map<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))];
  const out = new Map<string, string>();
  if (unique.length === 0) return out;
  // Storage refuses more than 1000 paths a request, so big lists go in chunks, side by side.
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += 500) chunks.push(unique.slice(i, i + 500));
  const results = await Promise.all(chunks.map((chunk) => supabase.storage.from(BUCKET).createSignedUrls(chunk, expiresInSeconds)));
  for (const { data } of results) for (const item of data ?? []) if (item.path && item.signedUrl && !item.error) out.set(item.path, item.signedUrl);
  return out;
}
