import type { SupabaseClient } from "@supabase/supabase-js";
import {
  cleanProductTitleForSearch,
  extractFormatHint,
  extractImdbIdFromPage,
  extractListingMetaText,
  extractProductYear,
  filterCandidatesByMaxYear,
  findDuplicateTitleYearIds,
  inferDepictedEraStart,
  looksLikeCollection,
  omdbGetById,
  omdbSearch,
  scoreCandidateByCastHint,
  splitCutVariantTitle,
  upcLookup,
  type OmdbSearchCandidate,
} from "@danflix/shared";
import { matchPosterToCandidates } from "./posterMatch";
import { detectFormatFromImage } from "./formatVision";
import { extractListingTextFields, type ListingTextExtraction } from "./listingTextExtract";
import { getUpcQuotaStatus, recordUpcRateLimit } from "./upcQuota";
import { geminiUnavailableUntil } from "./geminiRequest";
import { getSignedPosterImageUrl } from "./posterImageStorage";
import { downloadStagedCoverPhoto, replaceStagedCoverPhoto } from "./coverStagingStorage";
import { findTmdbSeasonByTitle } from "./tmdb";
import { detectCoverFromImage, detectCoverOrientationAndBoxFromPreviews, type StagedCoverAnalysis } from "./coverVision";
import { straightenAndCropCoverPhoto } from "./imageCrop";
import { searchTitleCandidates } from "./titleTextSearch";
import { matchClassicWhoSerial } from "./classicWhoSerials";

/**
 * One combined pass over an already year-filtered OMDB candidate list that (a) narrows it
 * down to one when the listing's own "|"-delimited metadata text (extractListingMetaText -
 * cast names, in practice) clearly points at a single candidate by cast overlap
 * (scoreCandidateByCastHint) - e.g. "Brie Larson" picking the real 2019 Captain Marvel out
 * from among any other same-titled OMDB entries - and (b) attaches each candidate's Runtime
 * when it shares an identical title+year with another candidate in the list
 * (findDuplicateTitleYearIds) - e.g. two same-year "Captain Marvel" entries with identical
 * posters that cast overlap can't tell apart at all, since a genuine alternate cut shares
 * its cast with the original. Runtime is purely a display aid for the user to check against
 * the disc's own case - never used to auto-narrow, since nothing in the listing text says
 * which cut is actually in hand.
 *
 * Both fetch the same OMDB detail record per candidate, so they're combined into one pass
 * (one `omdbGetById` per candidate that needs it for either reason, never two) rather than
 * two separate narrowing functions each re-fetching the same data. Runs silently, per the
 * user's own request: narrowing only ever narrows, never blocks, and only when there's a
 * genuine, unambiguous single best-scoring candidate (score > 0 and strictly ahead of every
 * runner-up) - a tie or an all-zero-score result leaves the list untouched for the user to
 * pick from as before. Caps how many detail fetches it's willing to make (10 total
 * candidates) so an unusually generic title search can't quietly burn through OMDB's quota
 * just to disambiguate.
 */
async function enrichAndNarrowCandidates(
  candidates: OmdbSearchCandidate[],
  listingTitle: string,
  // Cast names the LLM fallback pulled out of a listing with no "|" delimiter (e.g. names
  // glued straight onto the title with a bare hyphen) - extractListingMetaText can't find
  // these at all, since it only knows how to split on "|". Only ever set when the LLM
  // fallback actually ran (see resolvePendingScansBatch below), so the common case (regex
  // cleanup already found candidates) is unaffected.
  llmActors?: string[]
): Promise<OmdbSearchCandidate[]> {
  if (candidates.length <= 1 || candidates.length > 10) return candidates;

  const metaText = extractListingMetaText(listingTitle) ?? (llmActors && llmActors.length > 0 ? llmActors.join(" ") : null);
  const duplicateIds = findDuplicateTitleYearIds(candidates);
  const idsNeedingDetail = metaText
    ? new Set(candidates.map((c) => c.imdbID))
    : duplicateIds;
  if (idsNeedingDetail.size === 0) return candidates;

  const detailById = new Map<string, Awaited<ReturnType<typeof omdbGetById>>>();
  await Promise.all(
    [...idsNeedingDetail].map(async (id) => {
      detailById.set(id, await omdbGetById(id));
    })
  );

  const enriched = candidates.map((c) => {
    const detail = detailById.get(c.imdbID);
    return duplicateIds.has(c.imdbID) && detail?.Runtime ? { ...c, Runtime: detail.Runtime } : c;
  });

  if (!metaText) return enriched;

  const scored = enriched.map((candidate) => ({
    candidate,
    score: scoreCandidateByCastHint(detailById.get(candidate.imdbID)?.Actors ?? "", metaText),
  }));
  const [best, runnerUp] = [...scored].sort((a, b) => b.score - a.score);
  if (best.score > 0 && best.score > (runnerUp?.score ?? 0)) {
    return [best.candidate];
  }
  return enriched;
}

/**
 * Works through `pending_scans` at a safe rate (UPCitemdb's free tier is 100 req/day -
 * see Claude/TECH STACK AND ARCHITECTURE.md's "BARCODE SCANNING PIPELINE"). Shared
 * between apps/web/src/app/api/scan/resolve/route.ts (callable on demand / by a future
 * Vercel Cron job) and scripts/src/resolve-pending-scans.ts (runnable by hand) so the
 * two never drift.
 *
 * Lives in packages/backend rather than packages/shared because matchPosterToCandidates
 * pulls in Jimp for image decoding - fine for Node (this API route / this script), but
 * Metro (the mobile app's bundler) can't resolve the Node-core polyfills real image
 * decoders need (util/stream for PNG's zlib inflate). packages/shared is the one package
 * the mobile app also depends on, so anything Node-only that isn't safe for Metro to even
 * *see* belongs here instead, not there - see posterMatch.ts's own comment for the exact
 * failure this avoids.
 */
/** An `existing` (barcode-matched `titles` row) with `case_image_url` unset has no image
 * ConfirmScreen.tsx's synthesized candidate can show at all - found live 2026-09-25, a real
 * rescan of an already-cataloged title whose own case photo was never captured showed no
 * poster on the "best match" step, even though the title genuinely does have a real OMDB
 * poster (it was found via a manual title search when first catalogued, well before any
 * `existingMatch` fast path existed to skip that search on a later rescan).
 *
 * Three-tier fallback, cheapest/most-authoritative first: `case_image_url` (the user's own
 * physical case photo, when captured) - else `movie_poster_path` (0036_add_movie_poster_path.
 * sql, a signed URL minted from the already-cached poster - added 2026-09-25 per the user's
 * own follow-up question: "why doesn't the app just save time and use the poster from the
 * database... instead of searching the internet again", once it was clear every confirm now
 * caches one) - else a live OMDB lookup by the imdb_id recovered from imdb_page, purely as a
 * last resort for a title confirmed before movie_poster_path existed, or where that upload
 * happened to fail. This still mirrors find-existing/route.ts's own `posterUrl` fallback (so
 * the two "already have this" surfaces never disagree about whether a poster exists), just
 * with the cached-poster tier inserted ahead of the live lookup. Returns `existing` unchanged
 * when there's nothing to add - the extra `resolvedPosterUrl` key is additive, never
 * required. */
async function withResolvedPoster<
  T extends { case_image_url: string | null; imdb_page: string | null; movie_poster_path?: string | null } | null
>(supabase: SupabaseClient, existing: T): Promise<(T & { resolvedPosterUrl?: string }) | undefined> {
  if (!existing) return undefined;
  if (existing.case_image_url) return existing;
  if (existing.movie_poster_path) {
    const signedUrl = await getSignedPosterImageUrl(supabase, existing.movie_poster_path);
    if (signedUrl) return { ...existing, resolvedPosterUrl: signedUrl };
  }
  const imdbId = extractImdbIdFromPage(existing.imdb_page);
  if (!imdbId) return existing;
  // A failed poster lookup just means no fallback poster, not a failed scan (2026-10-07).
  const detail = await omdbGetById(imdbId).catch(() => null);
  if (detail?.Poster && detail.Poster !== "N/A") {
    return { ...existing, resolvedPosterUrl: detail.Poster };
  }
  return existing;
}

/** Downloads and reads every staged cover photo on a scan (cover-photo scanning, added
 * 2026-09-28 - see Claude/TECH STACK AND ARCHITECTURE/barcode-scanning-pipeline.md), front
 * and/or back, in whatever order they were captured. A photo that fails to download or that
 * the model can't read anything from is simply skipped - one bad read never blocks the rest
 * of this scan's resolution, same "a cache miss is fine, a bad write isn't" posture as every
 * other vision/lookup call in this pipeline.
 *
 * Rotate-then-crop-then-analyze, added 2026-09-29: each staged photo is first checked for
 * whether it needs straightening (detectCoverRotation - the phone was held sideways/upside
 * down, so the case came out landscape instead of upright portrait) and rotated if so, THEN
 * checked for where the actual disc case is (detectCoverBoundingBox) against the now-upright
 * image - the bounding box's percentages only mean anything measured against the orientation
 * the photo will actually be stored/analyzed in. A separate, earlier pair of Gemini calls from
 * the text-extraction one below, specifically so the crop is what gets analyzed for
 * title/format/rating, not the full uncropped photo (the user's own explicit reasoning: other
 * documents/objects in frame could otherwise confuse the read). Replaces the old client-side
 * fixed-guide-rectangle crop entirely - ScannerScreen.tsx now uploads the raw, uncropped,
 * unrotated photo. When either step changes the bytes, the staged file is overwritten in place
 * with the result (replaceStagedCoverPhoto) so promoteStagedCoverToCaseImage's own, much-later
 * download of this same path at confirm time gets the rotated/cropped version for free. When
 * neither step succeeds (no key, network failure, model couldn't tell), the original bytes are
 * analyzed and staged as-is - a missed rotation/crop degrades to "the old raw-photo behavior",
 * never a blocked scan. */
async function analyzeStagedCoverPhotos(
  supabase: SupabaseClient,
  stagedPaths: string[]
): Promise<StagedCoverAnalysis[]> {
  const analyses: StagedCoverAnalysis[] = [];
  for (const stagedPath of stagedPaths) {
    const staged = await downloadStagedCoverPhoto(supabase, stagedPath);
    if (!staged) continue;

    // EXIF orientation baked into the pixels first (see normalizeImageOrientation) - without
    // this, Gemini's rotation read and Jimp's own rotate disagreed about which way was up.
    // Then one request for both: which way is up, and where the case is once it's upright
    // (2026-10-06 - was two separate requests; see detectCoverOrientationAndBox). Since
    // 2026-10-07 all of it runs on one decoded copy of the photo, encoded once at the end
    // (straightenAndCropCoverPhoto) instead of a full decode/encode per step.
    const { bytes, changed } = await straightenAndCropCoverPhoto(staged.bytes, staged.contentType, async (previews) => {
      const located = await detectCoverOrientationAndBoxFromPreviews(previews);
      // Logged since 2026-12-02 so an uncropped cover can be traced (see geminiRequest.ts's
      // own skip log for the usual cause).
      if (!located?.box) {
        console.warn(`[cover-crop] ${stagedPath} kept uncropped: ${located ? "no case box in the answer" : "no usable answer"}.`);
      }
      return located;
    });

    if (changed) await replaceStagedCoverPhoto(supabase, stagedPath, bytes, staged.contentType);

    const analysis = await detectCoverFromImage(bytes, staged.contentType);
    if (analysis) analyses.push({ stagedPath, analysis });
  }
  return analyses;
}

/** The title to drive a cover-derived candidate search with, when one exists: the
 * front-classified photo's title takes priority (it's the one actually meant to carry the
 * release's own title treatment), falling back to any other legible title an "unclear" or
 * back-classified photo happened to also carry (a back cover's spec block often repeats the
 * title too). Null when no staged photo yielded a legible title at all. */
function pickCoverDerivedTitle(analyses: StagedCoverAnalysis[]): string | null {
  return (
    analyses.find((a) => a.analysis.side === "front" && a.analysis.title)?.analysis.title ??
    analyses.find((a) => a.analysis.title)?.analysis.title ??
    null
  );
}

const normalizeTitle = (t: string) => t.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The film's own title when the cover is ONE film sold under a series banner, else null
 * (2026-12-02). Found on a real batch: Universal's "The Carry On Collection" prints that banner
 * across the top of each single film's case, so the front read came back titled "The Carry On
 * Collection" (listing just the one film) while the back read "Carry on Cowboy". The front title
 * won (pickCoverDerivedTitle), "Collection" made it a box set, and 9 of 10 such discs fell to
 * "needs manual" with no film search at all. A real box set lists 2+ films somewhere, or its
 * other side repeats the set's name, so this only fires when:
 *   - some photo's title reads like a collection name, and
 *   - no photo lists 2+ member titles, and
 *   - every other titled photo (and the lone listed member, if any) names the same one film.
 */
function pickSeriesBannerSingleTitle(analyses: StagedCoverAnalysis[]): string | null {
  const titles = analyses.map((a) => a.analysis.title).filter((t): t is string => Boolean(t?.trim()));
  if (!titles.some((t) => looksLikeCollection(t))) return null;
  const members = pickCoverDerivedMemberTitles(analyses) ?? [];
  if (members.length >= 2) return null;
  const specific = [...titles.filter((t) => !looksLikeCollection(t)), ...members.filter((t) => !looksLikeCollection(t))];
  if (specific.length === 0) return null;
  if (new Set(specific.map(normalizeTitle)).size !== 1) return null;
  // Prefer a photo's own title (the back's) over the member list's copy of it.
  return titles.find((t) => !looksLikeCollection(t)) ?? specific[0];
}

/** A box set's own member-title list (added 2026-09-30) - originally took just the first
 * non-null list found (front preferred), on the theory that reconciling two partial lists risked
 * more harm (spelling mismatches) than picking one complete source. **Corrected the same day**,
 * found live on a real "Gidget Film Collection" scan: the front cover's own printed list
 * actually named all 4 titles, but a physical rating/retailer sticker stuck on the case was
 * covering the 4th one ("Gidget Gets Married") in the photo, so the front analysis only ever
 * had 3 legible - the back cover, with no sticker over that same spot, read all 4 cleanly.
 * Taking "front, if present" outright silently dropped the 4th title even though a different
 * staged photo's analysis already had it. This isn't a one-off fix for this single case - a
 * sticker (or glare, a crease, a thumb in frame) can obscure a different, unpredictable part of
 * either side on any given scan, so trusting one side outright is never safe in general. Now
 * merges every analysis's own list into one, deduping case/whitespace-insensitively (keeping
 * whichever spelling was seen first) rather than trusting a single side - a genuine duplicate
 * reads as the same title either way, and a title only one side happened to catch is no longer
 * lost. Null when no staged photo's analysis carries a member-title list at all. */
function pickCoverDerivedMemberTitles(analyses: StagedCoverAnalysis[]): string[] | null {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const a of analyses) {
    for (const t of a.analysis.collectionMemberTitles ?? []) {
      const key = t.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(t);
    }
  }
  return merged.length > 0 ? merged : null;
}

// A scan whose resolve attempt threw is tried again after this long. See the catch in
// resolvePendingScansBatch.
const FAILED_SCAN_RETRY_MS = 5 * 60 * 1000;
// How long a resolver holds a scan it is working on (pending_scans.claimed_until, 0055). Far
// longer than one scan takes, so another resolver never picks it up mid-way; a crashed run's
// scan simply becomes available again once this passes.
const SCAN_CLAIM_MS = 10 * 60 * 1000;
// UPCitemdb's trial allows 6 lookups a minute; one every 12s stays at 5 (2026-10-09).
const UPC_MIN_GAP_MS = 12_000;
// When UPCitemdb refuses a lookup without saying when its quota resets.
const UPC_RETRY_MS = 2 * 60 * 1000;
let lastUpcLookupAt = 0;

/** Raised inside the per-scan work when it has to wait for a provider's quota: the scan is left
 * "pending" until `retryAt` instead of being resolved with that lookup missing. */
class DeferScan extends Error {
  constructor(readonly retryAt: number, reason: string) {
    super(reason);
  }
}

/** Takes one scan for this run - succeeds only while it's still pending and nobody else holds it.
 * A single conditional UPDATE, so two resolvers racing for the same row can't both get it. */
async function claimPendingScan(supabase: SupabaseClient, id: string): Promise<boolean> {
  const now = new Date();
  const { data } = await supabase
    .from("pending_scans")
    .update({ claimed_until: new Date(now.getTime() + SCAN_CLAIM_MS).toISOString() })
    .eq("id", id)
    .eq("status", "pending")
    .or(`claimed_until.is.null,claimed_until.lt.${now.toISOString()}`)
    .select("id");
  return (data?.length ?? 0) > 0;
}

async function releasePendingScan(supabase: SupabaseClient, id: string, retryAt: number): Promise<void> {
  await supabase.from("pending_scans").update({ claimed_until: new Date(retryAt).toISOString() }).eq("id", id);
}

export async function resolvePendingScansBatch(
  supabase: SupabaseClient,
  limit: number
): Promise<{ processed: number; resolved: number; needsManual: number; nextRetryAt: number | null }> {
  const { data: pending, error: fetchError } = await supabase
    .from("pending_scans")
    .select("id, barcode, staged_cover_photos")
    .eq("status", "pending")
    .or(`claimed_until.is.null,claimed_until.lt.${new Date().toISOString()}`)
    .order("scanned_at", { ascending: true })
    .limit(limit);

  if (fetchError) throw new Error(fetchError.message);

  let resolved = 0;
  let needsManual = 0;
  let attempted = 0;
  for (const scan of pending ?? []) {
    if (!(await claimPendingScan(supabase, scan.id))) continue;
    attempted++;
    try {
      const stagedCoverPaths: string[] = (scan.staged_cover_photos as string[] | null) ?? [];
      // Cover photos are read by Gemini; with every model out of quota (429) or overloaded (503)
      // the read would come back empty and the scan would resolve as if the photos showed
      // nothing. Wait for a model instead.
      const geminiBackAt = stagedCoverPaths.length > 0 ? geminiUnavailableUntil() : null;
      if (geminiBackAt) throw new DeferScan(geminiBackAt, "every Gemini model is out of quota or overloaded");
      const coverAnalysis = await analyzeStagedCoverPhotos(supabase, stagedCoverPaths);
      // Only when a photo actually went unread (2026-12-08). This used to defer whenever every
      // model happened to be benched at the moment the read finished, even when every photo had
      // already been read - during a run of Gemini 503s that threw away finished reads and made
      // each scan do them all over again later.
      const geminiRanOutAt =
        coverAnalysis.length < stagedCoverPaths.length ? geminiUnavailableUntil() : null;
      if (geminiRanOutAt) throw new DeferScan(geminiRanOutAt, "Gemini was out of quota or overloaded while reading the cover photos");
      // One film sold under a series banner ("The Carry On Collection" across the top of a
      // single film's own case) - see pickSeriesBannerSingleTitle. When found, that film's title
      // drives the search and the disc is NOT treated as a box set.
      const seriesBannerTitle = pickSeriesBannerSingleTitle(coverAnalysis);
      const coverDerivedTitle = seriesBannerTitle ?? pickCoverDerivedTitle(coverAnalysis);
      // The box set's own member titles, when the cover actually lists them (see
      // pickCoverDerivedMemberTitles's own comment) - ConfirmScreen.tsx's Collection flow shows
      // these as tappable suggestion chips, never auto-added.
      const coverDerivedMemberTitles = seriesBannerTitle ? null : pickCoverDerivedMemberTitles(coverAnalysis);
      // Added 2026-09-30, per the user's own explicit request: a cover photo's own printed title
      // ("The Alfred Hitchcock Classics Collection") is just as real a collection signal as a UPC
      // listing's title text, but nothing checked it before now - `isCollection` below only ever
      // looked at `upcProduct.title`, so a collection scanned by cover photo alone (or alongside a
      // barcode whose OWN listing text doesn't happen to say "Collection") never defaulted
      // ConfirmScreen into its Collection flow. A cover actually listing 2+ member titles is
      // itself unambiguous proof this is a collection, even when the box's own printed name uses
      // none of looksLikeCollection's trigger words (e.g. "Universal Monsters Essentials" naming
      // Dracula/Frankenstein/The Mummy) - folded in as a second, independent signal alongside the
      // keyword check. Computed once here so every branch below (cover-only, barcode-with-failed-
      // UPC-lookup, and the full barcode+UPC path) can fold it in.
      const coverLooksLikeCollection =
        (coverDerivedTitle ? looksLikeCollection(coverDerivedTitle) : false) ||
        (coverDerivedMemberTitles?.length ?? 0) >= 2;
      // A TV release whose cover names its season by subtitle rather than number ("Power
      // Rangers Dino Thunder Vol. 3" is season 12 of Power Rangers, 2026-10-29) - looked up on
      // TMDb's TV index so ConfirmScreen.tsx can pre-fill Season No. It's preferred over the
      // cover read's own seasonNumber when found: it only ever matches a season by its name, and
      // the vision read once reported "season 1" for a cover that prints no season at all.
      const coverSaysTv = coverAnalysis.some((a) => a.analysis.mediaType === "TV Series");
      const tmdbSeasonGuess =
        coverSaysTv && coverDerivedTitle && !coverLooksLikeCollection
          ? await findTmdbSeasonByTitle(coverDerivedTitle).catch(() => null)
          : null;

      // Cover-only session (no barcode at all - decision 6 in the plan this implements): none
      // of the UPC/existing-title lookup below applies, since there's no barcode to look either
      // up by. The cover-derived title (when the vision read found one) drives the exact same
      // best-match search a typed title would, via searchTitleCandidates - this is the direct
      // "cover photo replaces typing a title" path the feature exists for.
      if (!scan.barcode) {
        // Never search OMDB by a collection's own title text (2026-09-20 design decision, see
        // barcode-scanning-pipeline.md's Collections section) - a box set's own name almost never
        // matches a real OMDB film entry, and a multi-word query with no real match can come back
        // with junk results OMDB's fuzzy search partially matched on a single generic word (found
        // live 2026-09-30: "Gidget Film Collection" returned "Collection"/"The Collection"/"La
        // Collection" - real films, just entirely unrelated ones). Applies here the same way it
        // already applied to the full barcode+UPC path below - this branch just never checked
        // isCollection at all before today, since it didn't exist here yet.
        const omdbCandidates =
          coverDerivedTitle && !coverLooksLikeCollection ? await searchTitleCandidates(supabase, coverDerivedTitle) : [];
        // A real collection stays "needs_manual" (same as the full barcode+UPC path below,
        // per barcode-scanning-pipeline.md's Collections section) - ConfirmScreen drives the
        // whole Collection flow from its own UI state, not resolved candidates.
        const status = omdbCandidates.length > 0 ? "resolved" : "needs_manual";
        await supabase
          .from("pending_scans")
          .update({
            status,
            resolved_candidates: {
              coverAnalysis,
              tmdbSeasonGuess,
              omdbCandidates,
              existingMatch: null,
              isCollection: coverLooksLikeCollection,
              coverMemberTitles: coverDerivedMemberTitles,
            },
          })
          .eq("id", scan.id);
        if (status === "resolved") resolved++;
        else needsManual++;
        continue;
      }

      // Re-scan case: this exact disc was already logged (STEP BY STEP PROCESS AND
      // AUTOMATION.md's reason for having a barcode identifier at all). Per the user's own
      // "Overwrite" design (Claude/TECH STACK AND ARCHITECTURE.md's "Backfill Rescan"
      // section - Overwrite replaces every field of the existing row with the new scan's
      // data, in place), this no longer short-circuits the whole resolution - the rest of
      // the pipeline still runs below so ConfirmScreen has real candidate/poster data to
      // pre-fill from, and `existingMatch` rides along on resolved_candidates so
      // ConfirmScreen can pre-fill every field from the current entry and route straight to
      // the same Overwrite/Is-a-new-entry/Reject choice the ordinary similar-entry check
      // uses, instead of a dead-end "Dismiss only" screen.
      // `barcode_id` has no uniqueness constraint (e.g. choosing "Is a new entry" for a
      // genuine second identical copy on this very screen would give two rows the same
      // barcode) - `.limit(1)` keeps that from ever making `.maybeSingle()` throw on more
      // than one match.
      const { data: existing } = await supabase
        .from("titles")
        .select("*")
        .eq("barcode_id", scan.barcode)
        .limit(1)
        .maybeSingle();

      // Identifies the disc from its cover photos alone, the same way a cover-only session does,
      // while the scan keeps its barcode (ConfirmScreen still saves it to the title's barcode_id).
      // Same never-search-OMDB-for-a-collection's-own-title rule as the cover-only branch above.
      // `upcLookupFailed`: UPCitemdb has no listing for this barcode. `upcLookupSkipped`: today's
      // lookups were used up, so none was made.
      const resolveFromCovers = async (flag: "upcLookupFailed" | "upcLookupSkipped") => {
        const omdbCandidates =
          coverDerivedTitle && !coverLooksLikeCollection ? await searchTitleCandidates(supabase, coverDerivedTitle) : [];
        const status = omdbCandidates.length > 0 ? "resolved" : "needs_manual";
        await supabase
          .from("pending_scans")
          .update({
            status,
            resolved_candidates: {
              [flag]: true,
              coverAnalysis,
              tmdbSeasonGuess,
              omdbCandidates,
              isCollection: coverLooksLikeCollection,
              coverMemberTitles: coverDerivedMemberTitles,
              existingMatch: await withResolvedPoster(supabase, existing),
            },
          })
          .eq("id", scan.id);
        if (status === "resolved") resolved++;
        else needsManual++;
      };
      const hasCoverPhotos = stagedCoverPaths.length > 0;

      // Out of today's UPCitemdb lookups (2026-12-06, the user: keep the barcode, let the covers
      // find the rest): a scan with cover photos is identified from them now, with no lookup at
      // all - it is never looked up later either. A barcode-only scan has nothing else to go on,
      // so it still waits for the reset rather than spending a refused call.
      const upcQuota = await getUpcQuotaStatus(supabase).catch(() => null);
      if (upcQuota && upcQuota.remaining <= 0 && upcQuota.resetAt) {
        if (hasCoverPhotos) {
          await resolveFromCovers("upcLookupSkipped");
          continue;
        }
        throw new DeferScan(Date.parse(upcQuota.resetAt), "UPCitemdb's daily lookups are used up");
      }
      const upcWait = lastUpcLookupAt + UPC_MIN_GAP_MS - Date.now();
      if (upcWait > 0) await new Promise((resolve) => setTimeout(resolve, upcWait));
      lastUpcLookupAt = Date.now();
      const { product: upcProduct, rateLimit: upcRateLimit, tryLater: upcTryLater } = await upcLookup(scan.barcode);
      // Mirrors UPCitemdb's own real rate-limit headers from this call - see upcQuota.ts's own
      // comment on why this reads the provider's authoritative number rather than counting
      // calls itself. Never blocks/awaits-critically on failure - a quota-tracking write
      // failing must never stop the actual scan resolution below it.
      await recordUpcRateLimit(supabase, upcRateLimit).catch(() => {});
      if (upcTryLater) {
        const resetAt = upcRateLimit?.remaining === 0 && upcRateLimit.resetAt ? Date.parse(upcRateLimit.resetAt) : NaN;
        // The day's lookups ran out on this very call: same as above. Anything else (the
        // per-minute limit, UPCitemdb down) is short, so the scan just tries again soon.
        if (Number.isFinite(resetAt) && hasCoverPhotos) {
          await resolveFromCovers("upcLookupSkipped");
          continue;
        }
        throw new DeferScan(Number.isFinite(resetAt) ? resetAt : Date.now() + UPC_RETRY_MS, "UPCitemdb refused the lookup or was down");
      }
      if (!upcProduct) {
        // No barcode listing at all, but a cover photo was also captured this session (any
        // combination of barcode/front/back is valid - decision 6) - fall back to the same
        // cover-derived search a cover-only session would use, rather than dead-ending straight
        // into needs_manual when the resolver actually has a usable title in hand.
        await resolveFromCovers("upcLookupFailed");
        continue;
      }

      // Search OMDB by the film's own base title, not the barcode's full cut/edition text
      // ("Blade Runner the Final Cut" -> "Blade Runner") - OMDB indexes one entry per film, not
      // one per re-release cut, so searching the full text can miss the real entry entirely and
      // fall through to whatever unrelated title OMDB's fuzzy `s=` search happens to surface
      // instead (candidate list, poster, everything downstream - see splitCutVariantTitle's own
      // comment in titleParsing.ts for the real case this was found from). The full cleaned
      // title (base + cut, when a cut was found) is what ConfirmScreen separately offers as the
      // release_name pre-fill - not threaded through here, since that's purely a UI concern.
      // A series-banner single film can carry the banner in its listing text too ("The Carry On
      // Collection - Carry On Cowboy"), so the cover's single-film reading wins over the keyword.
      const isCollection = (!seriesBannerTitle && looksLikeCollection(upcProduct.title)) || coverLooksLikeCollection;
      // A listing's year is the disc's own home-video release year, not necessarily the
      // film's - but home video always follows theatrical release, so it's a valid upper
      // bound: no film released after this year could already have a disc for it. Computed
      // unconditionally (still useful context for a collection's own depicted-era/format
      // guessing below), but the OMDB search itself is skipped entirely for a collection - see
      // the isCollection branch immediately below.
      const productYear = extractProductYear(`${upcProduct.title} ${upcProduct.description ?? ""}`);
      // A collection scan never searches OMDB by the box set's own listing title (2026-09-20,
      // per the user's explicit decision to drop the "extract a franchise/director/actor name
      // and search OMDB for it" idea in favor of a manual per-title entry loop on the Confirm
      // screen instead - see Claude/TECH STACK AND ARCHITECTURE/barcode-scanning-pipeline.md).
      // Searching a box set's own title text ("Alfred Hitchcock Collection") almost never
      // matches a real OMDB film entry anyway, so this both saves a wasted OMDB call and avoids
      // populating a candidate list ConfirmScreen's collection flow no longer reads from.
      let omdbCandidates: OmdbSearchCandidate[] = [];
      // Only ever populated when the plain regex-cleaned search below finds nothing at all -
      // see listingTextExtract.ts's own doc comment for why an LLM call is deliberately the
      // fallback, not the first attempt.
      let listingTextExtraction: ListingTextExtraction | null = null;
      if (!isCollection) {
        const { baseTitle: searchQuery } = splitCutVariantTitle(cleanProductTitleForSearch(upcProduct.title));
        // Same classic-Doctor-Who-serial short-circuit searchTitleCandidates applies for a
        // cover-derived title (see classicWhoSerials.ts) - a UPC listing's own title text can
        // just as easily be "Doctor Who The Underwater Menace" and hit the exact same false-
        // match problem via the plain omdbSearch call below.
        let rawCandidates = await matchClassicWhoSerial(supabase, upcProduct.title).catch(() => []);
        if (rawCandidates.length === 0) rawCandidates = searchQuery ? await omdbSearch(searchQuery) : [];
        if (rawCandidates.length === 0) {
          listingTextExtraction = await extractListingTextFields(upcProduct.title, upcProduct.description);
          if (listingTextExtraction?.title) {
            rawCandidates = await omdbSearch(listingTextExtraction.title);
          }
        }
        const yearFilteredCandidates = filterCandidatesByMaxYear(rawCandidates, productYear);
        omdbCandidates = await enrichAndNarrowCandidates(yearFilteredCandidates, upcProduct.title, listingTextExtraction?.actors);
      }
      const depictedEraStart = inferDepictedEraStart(upcProduct.title, upcProduct.description);

      // Box-set covers don't correspond to any single film's poster, and the checklist flow
      // already handles picking multiple titles - auto-matching only makes sense for a
      // single-title scan with its own listing photo to compare against.
      const posterMatch =
        !isCollection && upcProduct.imageUrl && omdbCandidates.length > 0
          ? await matchPosterToCandidates(upcProduct.imageUrl, omdbCandidates)
          : null;

      // Vision-based format detection (added 2026-09-17) - deliberately the LAST resort, only
      // ever attempted when the barcode listing's own text doesn't already give a SPECIFIC
      // format, per the user's own explicit instruction: text is always more reliable than a
      // model guessing from a photo, so it's tried first and free (no API call) before this
      // ever runs. "DVD" is treated as not-specific rather than skipped outright (found
      // 2026-09-17 against a real "Blade Runner: The Final Cut" listing whose own title text
      // said "...Dvd" despite the actual disc being 4K UHD) - extractFormatHint only ever
      // returns "DVD" once its own 4K/Blu-ray/VHS patterns have all already failed to match, so
      // it's really this function's generic fallback rather than a confirmed signal the way
      // "Blu-Ray"/"4K UHD Blu-Ray"/"VHS" are; a real product photo is worth cross-checking
      // against it. Text still always wins outright for every other, more specific hint - see
      // formatVision.ts's own header comment for the full reasoning (model choice, prompt
      // design, why no training data was collected), and ConfirmScreen.tsx's own comment for
      // how the two are reconciled once both are available.
      const textFormatHint = extractFormatHint(`${upcProduct.title} ${upcProduct.description ?? ""}`);
      const visionFormatGuess =
        (!textFormatHint || textFormatHint === "DVD") && upcProduct.imageUrl
          ? await detectFormatFromImage(upcProduct.imageUrl)
          : null;

      // Merge strategy for a session that captured both a barcode AND a cover photo (decision 6):
      // the barcode/UPC path stays authoritative whenever it already found real candidates - the
      // cover analysis rides along in resolved_candidates.coverAnalysis purely as a secondary
      // cross-reference and format/disc-count pre-fill signal, the same way visionFormatGuess
      // already works today, without touching omdbCandidates. It only takes over as the actual
      // search when the barcode path itself found nothing, and never for a collection scan
      // (isCollection deliberately never searches OMDB by title text at all - see that branch
      // above).
      if (omdbCandidates.length === 0 && !isCollection && coverDerivedTitle) {
        omdbCandidates = await searchTitleCandidates(supabase, coverDerivedTitle);
      }

      const status = omdbCandidates.length > 0 ? "resolved" : "needs_manual";
      await supabase
        .from("pending_scans")
        .update({
          status,
          resolved_candidates: {
            upcProduct,
            omdbCandidates,
            isCollection,
            coverMemberTitles: coverDerivedMemberTitles,
            depictedEraStart,
            productYear,
            posterMatch,
            visionFormatGuess,
            listingTextExtraction,
            coverAnalysis,
            tmdbSeasonGuess,
            existingMatch: await withResolvedPoster(supabase, existing),
          },
        })
        .eq("id", scan.id);

      if (status === "resolved") resolved++;
      else needsManual++;
    } catch (err) {
      if (err instanceof DeferScan) {
        // Waiting on a provider's quota isn't a failure: the scan stays pending until then.
        attempted--;
        await releasePendingScan(supabase, scan.id, err.retryAt).catch(() => {});
        console.log(`[scan-resolver] Pending scan ${scan.id} waits until ${new Date(err.retryAt).toISOString()}: ${err.message}.`);
        continue;
      }
      // One scan whose lookups throw (OMDb or UPCitemdb unreachable, an unreadable response)
      // used to abort the whole batch (2026-10-07). The row stays "pending" and is oldest
      // first, so every later scan sat behind it, and each retry spent another UPCitemdb
      // lookup on it. Now it waits a while (claimed_until) and the rest of the batch carries on.
      await releasePendingScan(supabase, scan.id, Date.now() + FAILED_SCAN_RETRY_MS).catch(() => {});
      console.error(`[scan-resolver] Failed to resolve pending scan ${scan.id}:`, err);
    }
  }

  return { processed: attempted, resolved, needsManual, nextRetryAt: attempted > 0 ? null : await nextPendingScanDue(supabase) };
}

/** When nothing was due: the soonest a still-pending scan that is put off (claimed_until, set by
 * a DeferScan or a failed attempt) can be tried again, or null when none is waiting. The caller
 * waits for it instead of stopping (backgroundJobs.ts's resolveScans, 2026-12-08). */
async function nextPendingScanDue(supabase: SupabaseClient): Promise<number | null> {
  const { data } = await supabase
    .from("pending_scans")
    .select("claimed_until")
    .eq("status", "pending")
    .gt("claimed_until", new Date().toISOString())
    .order("claimed_until", { ascending: true })
    .limit(1)
    .maybeSingle();
  return data?.claimed_until ? Date.parse(data.claimed_until as string) : null;
}
