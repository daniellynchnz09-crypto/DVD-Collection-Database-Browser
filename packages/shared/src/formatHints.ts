/**
 * Best-effort hints pulled from a UPC product's title/description text, used to narrow
 * down which of several existing collection entries a scanned disc actually is (Claude/
 * TECH STACK AND ARCHITECTURE.md's backfill-matching design: "if the barcode says Blu-ray,
 * narrow by Blu-ray; if it says 2-disc, narrow by 2-disc; only ask the user when more than
 * one candidate remains"). Both are deliberately conservative - return null rather than
 * guess when the text doesn't clearly say.
 */

// Canonical spellings match packages/shared/src/titleParsing.ts's FORMAT_ALIASES, so a
// scan-time guess and a manually-typed Sheet value never disagree on how to spell the
// same format.
const FORMAT_PATTERNS: { pattern: RegExp; format: string }[] = [
  { pattern: /\b4k|ultra ?hd|uhd\b/i, format: "4K UHD Blu-Ray" },
  // "Minions (3d Blu-ray/blu-ray/uv)" - a 3D listing (2026-12-11, the user's Minions scan).
  { pattern: /\b3d[\s-]*blu-?ray\b|\bblu-?ray[\s-]*3d\b/i, format: "Blu-Ray 3D" },
  { pattern: /\bblu-?ray\b/i, format: "Blu-Ray" },
  { pattern: /\bvhs\b/i, format: "VHS" },
  { pattern: /\bdvd\b/i, format: "DVD" },
];

export function extractFormatHint(text: string): string | null {
  for (const { pattern, format } of FORMAT_PATTERNS) {
    if (pattern.test(text)) return format;
  }
  return null;
}

const WORD_DISC_COUNTS: Record<string, number> = {
  single: 1,
  double: 2,
  triple: 3,
  quadruple: 4,
};

export function extractDiscCountHint(text: string): number | null {
  const digitMatch = text.match(/\b(\d+)[- ]?disc/i);
  if (digitMatch) return parseInt(digitMatch[1], 10);
  const wordMatch = text.match(/\b(single|double|triple|quadruple)[- ]?disc/i);
  if (wordMatch) return WORD_DISC_COUNTS[wordMatch[1].toLowerCase()];
  return null;
}

/**
 * The year a reseller listing annotates (e.g. "Paper Planes Dvd (2015)") is the disc's own
 * home-video release year, not necessarily the film's theatrical year - home video always
 * follows theatrical release, never precedes it. So this is a useful upper bound: any OMDB
 * candidate whose Year is *after* this can be eliminated outright, since a disc can't exist
 * for a film that hadn't been released yet (see filterCandidatesByMaxYear in omdb.ts).
 */
export function extractProductYear(text: string): number | null {
  const match = text.match(/\b(19[0-9]{2}|20[0-9]{2})\b/);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  return year <= new Date().getFullYear() + 1 ? year : null;
}

// Official region-coding schemes, verified against current region-code references
// (September 2026) rather than assumed - DVD uses numeric regions 1-6 (7 is reserved/
// unused and 8 is airline/cruise-only, both excluded here as never realistic for a
// physical collection) plus region-free; Blu-ray uses three letter regions (A/B/C) plus
// region-free; Ultra HD Blu-ray carries no region coding at all, so "All" is the only
// real option, though the rare documented exception means the field stays free-text-
// capable regardless of this suggested list.
const DVD_REGIONS = ["1", "2", "3", "4", "5", "6", "All"];
const BLURAY_REGIONS = ["A", "B", "C", "All"];
const UHD_REGIONS = ["All"];

// Distinct from "All" - "All" means the packaging affirmatively states the disc is
// region-free (or the format's own scheme has no regions at all, like UHD); "Not Listed"
// means the packaging simply doesn't print any region information anywhere, so the region
// is genuinely unknown rather than assumed to be region-free. Appended to every recognized
// format's option list (per the user's own request after finding a disc with no region
// info printed at all) - mutually exclusive with every other option, "All" included, the
// same way "All" itself already is (see MultiSelectChips's exclusiveOptions).
export const NOT_LISTED_REGION = "Not Listed";

/** Which disc-region options make sense for a given format string, or null when the
 * format isn't a recognized disc type (VHS, CD, ...) and no narrower list applies. Checks
 * 4K/UHD before Blu-ray for the same reason extractFormatHint does - a "4K UHD Blu-ray"
 * combo format is UHD's region-free scheme, not Blu-ray's A/B/C one. */
export function getDiskRegionOptions(format: string): string[] | null {
  const normalized = format.toLowerCase();
  if (/4k|ultra ?hd|uhd/.test(normalized)) return [...UHD_REGIONS, NOT_LISTED_REGION];
  if (/blu-?ray/.test(normalized)) return [...BLURAY_REGIONS, NOT_LISTED_REGION];
  if (/dvd/.test(normalized)) return [...DVD_REGIONS, NOT_LISTED_REGION];
  return null;
}

/** True for a format whose own region-coding scheme has no regions at all (Ultra HD
 * Blu-ray) - used to auto-default Disk Region to "All" the moment the format looks like 4K,
 * distinct from getDiskRegionOptions's returned list length (which no longer reliably
 * signals this now that "Not Listed" is appended to every format's options). */
export function isRegionFreeFormat(format: string): boolean {
  return /4k|ultra ?hd|uhd/.test(format.toLowerCase());
}

// "Region 0" / "R0" added 2026-10-03 - a DVD marked Region 0 has every region flag set, the
// same thing as "ALL"/region-free (Wikipedia, "DVD region code"). "No regional coding" (read
// verbatim off a real "Elvis At The Movies" back cover the same day) means the same.
const REGION_FREE_WORDS = /\bregion[- ]?free\b|\ball regions?\b|\bregion\s*0\b|\bR0\b|\bno region(al)? cod(e|ing)\b/i;

/**
 * A region field that, once video-standard and "region"/"code" filler words are stripped, is
 * nothing but "ALL" or "0" - the DVD region-free badge (a globe/disc logo with "ALL" or "0" in
 * it). Added 2026-10-06: a real "Anne of the Thousand Days" cover read came back as just "ALL",
 * and "0 PAL"/"PAL 0" (Apollo 13, Death on the Amazon) fell through to PAL's 2+4 guess. Only
 * for an already-isolated region field (cover read / listing extraction), never free listing
 * text, where a bare "all" or "0" means nothing.
 */
function isBareRegionFreeBadge(regionText: string): boolean {
  const stripped = regionText.replace(/\b(pal|ntsc|secam|regions?|code|zones?|dvd|video)\b/gi, " ");
  return /^\W*(all|0)\W*$/i.test(stripped);
}

/**
 * DVD regions implied by an analog video-standard mark printed instead of a region number
 * (added 2026-10-03, per the user's own request: "find out what regions are included in these
 * ... and auto select the numbers"). PAL/NTSC are TV standards, not region codes, so this is
 * only ever a fallback when no region number/country is legible at all. Mapping chosen by the
 * user from research (Wikipedia: DVD region code, PAL, NTSC): PAL is the main standard in
 * Region 2 (UK/Europe) and Region 4 (NZ/AU) -> "2", "4"; NTSC is Region 1 (US/Canada) -> "1".
 * DVD only - Blu-ray is digital HD where PAL/NTSC doesn't define a region, so nothing is
 * inferred for it.
 */
function regionsFromVideoStandard(text: string, isBluRay: boolean): string[] | null {
  if (isBluRay) return null;
  if (/\bPAL\b/i.test(text)) return ["2", "4"];
  if (/\bNTSC\b/i.test(text)) return ["1"];
  return null;
}

/**
 * Best-effort disc-region code(s) mentioned directly in a UPC listing's own text (e.g.
 * "[regions 2,5]", "(Region A)", "Region Free") - added 2026-09-19 after a real listing
 * ("Resident Evil: Extinction [regions 2,5] - Dvd...") showed this is often sitting right
 * there in the raw UPC text, just never extracted into the Disk Region field, which the user
 * had to fill in by hand every time even when the listing already said it. Returns a
 * comma-joined string matching what ConfirmScreen's own MultiSelectChips submits (see
 * disk_region there), or "All" for a region-free listing, or null when nothing usable is
 * found - never a guess dressed up as a confirmed answer, same as every other hint in this
 * file.
 *
 * Deliberately narrow rather than a single greedy capture, to avoid a real false-positive
 * risk: an early draft captured every alnum token in a comma/space-separated run after
 * "region(s)", which would wrongly pull a nearby year digit into the match (e.g. "region 4,
 * 2015 edition" capturing "4" and "2" as if both were region codes). Instead, only looks for
 * genuinely standalone single-character codes (`\b[1-6]\b` for DVD, `\b[A-C]\b` for Blu-ray -
 * word-bounded on both sides, so "2" inside "2015" can never match) within a short window
 * right after the word "region"/"regions", and only for the codes that are actually valid
 * for the given `format` (DVD's 1-6, Blu-ray's A/B/C) - restricted to whichever scheme
 * `getDiskRegionOptions` already says applies, so a stray unrelated character near the word
 * "region" never becomes a wrong guess. Always still editable, same as every other auto-
 * filled hint on this screen; returns null outright for UHD, which carries no per-title
 * region coding of its own to extract (isRegionFreeFormat already handles that case).
 */
// Real country/market -> official region code, by scheme - added 2026-09-22 after the LLM
// listing-text fallback (listingTextExtract.ts) returned "UK" as a disc's region, which isn't
// a real region-code value at all (DVD/Blu-ray region schemes are numbers/letters, never
// country names), so it silently didn't match anything in getDiskRegionOptions' list. A
// country name doesn't map to one universal code either - DVD and Blu-ray group countries
// into their regions differently (e.g. Australia is DVD Region 4 but Blu-ray Region B), so
// this is two separate tables, same as DVD_REGIONS/BLURAY_REGIONS above. Verified against the
// real, decades-old DVD Forum / Blu-ray Disc Association regional breakdowns (September
// 2026) rather than assumed, same standard this file already documents itself against -
// deliberately kept as plain, editable, human-auditable data here rather than asking the LLM
// itself to know/encode this, for the same "keep factual domain knowledge as plain app code,
// not opaque model reasoning" reason formatVision.ts's own comment gives for
// deriveDiscConfigFromExtraDiscs. Covers common real-world markets, not every country on
// Earth - add more as a future listing surfaces one this doesn't recognize (same "ongoing,
// iterative" note as the rest of this file's UPC listing text parsing work).
const DVD_REGION_BY_COUNTRY: Record<string, string> = {
  // Region 1: US/Canada/Bermuda
  "us": "1", "usa": "1", "united states": "1", "america": "1",
  "canada": "1", "bermuda": "1",
  // Region 2: Japan, Europe (incl. UK), South Africa, Middle East, Greenland
  "uk": "2", "united kingdom": "2", "great britain": "2", "britain": "2",
  "england": "2", "scotland": "2", "wales": "2", "northern ireland": "2",
  "japan": "2", "europe": "2", "france": "2", "germany": "2", "italy": "2", "spain": "2",
  "south africa": "2", "middle east": "2", "egypt": "2", "greenland": "2",
  // Region 3: South Korea, Taiwan, Hong Kong, Macau, Southeast Asia
  "south korea": "3", "korea": "3", "taiwan": "3", "hong kong": "3", "macau": "3",
  "thailand": "3", "philippines": "3", "indonesia": "3", "vietnam": "3", "singapore": "3", "malaysia": "3",
  // Region 4: Australia, NZ, Central/South America, Caribbean
  "australia": "4", "new zealand": "4", "mexico": "4", "central america": "4",
  "south america": "4", "caribbean": "4", "brazil": "4", "argentina": "4",
  // Region 5: Russia/former Soviet Union, Indian subcontinent, Africa, North Korea, Mongolia
  "russia": "5", "eastern europe": "5", "india": "5", "pakistan": "5", "africa": "5",
  "north korea": "5", "mongolia": "5",
  // Region 6: China
  "china": "6",
};

const BLURAY_REGION_BY_COUNTRY: Record<string, string> = {
  // Region A: The Americas, East/Southeast Asia
  "us": "A", "usa": "A", "united states": "A", "america": "A",
  "canada": "A", "japan": "A", "south korea": "A", "korea": "A", "taiwan": "A", "hong kong": "A",
  "central america": "A", "south america": "A", "brazil": "A", "philippines": "A",
  "thailand": "A", "indonesia": "A", "singapore": "A",
  // Region B: Europe (incl. UK), Africa, Middle East, Oceania
  "uk": "B", "united kingdom": "B", "great britain": "B", "britain": "B",
  "england": "B", "scotland": "B", "wales": "B", "northern ireland": "B",
  "europe": "B", "france": "B", "germany": "B", "italy": "B", "spain": "B",
  "africa": "B", "south africa": "B", "middle east": "B", "egypt": "B",
  "australia": "B", "new zealand": "B", "oceania": "B",
  // Region C: China, Russia, India, Central/South Asia, Mongolia
  "china": "C", "russia": "C", "india": "C", "pakistan": "C", "mongolia": "C",
};

function normalizeCountryKey(value: string): string {
  return value.toLowerCase().trim().replace(/[.]/g, "").replace(/\s+/g, " ");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Maps a country/market name mentioned in a listing (e.g. "UK", "China", "US import") to
 * the real numeric/letter region code that market actually uses for the given disc format -
 * see DVD_REGION_BY_COUNTRY/BLURAY_REGION_BY_COUNTRY above. Matches a known country/market
 * name as a whole word/phrase anywhere in the text (not just an exact full-string match) -
 * e.g. "us import" still finds "us" - checking longer entries first ("united states" before
 * "us") so a longer name is never shadowed by a shorter one that happens to also be a
 * substring of it. Returns null for UHD (no region scheme of its own) and for any text this
 * table doesn't recognize as a known country/market name - never a guess, same convention as
 * every other hint in this file. */
export function mapRegionCountryToCode(regionText: string, format: string): string | null {
  const normalized = format.toLowerCase();
  if (isRegionFreeFormat(normalized)) return null;
  const isBluRay = /blu-?ray/.test(normalized);
  const table = isBluRay ? BLURAY_REGION_BY_COUNTRY : DVD_REGION_BY_COUNTRY;

  const text = normalizeCountryKey(regionText);
  const directHit = table[text];
  if (directHit) return directHit;

  const keysByLengthDesc = Object.keys(table).sort((a, b) => b.length - a.length);
  for (const key of keysByLengthDesc) {
    if (new RegExp(`\\b${escapeRegExp(key)}\\b`).test(text)) return table[key];
  }
  return null;
}

/** True when `regionText` names EVERY code in the given scheme (Blu-ray's A/B/C, DVD's 1-6) -
 * a disc genuinely coded for every region is region-free in substance even when the text
 * enumerates the codes individually rather than using free-region wording (e.g. a real
 * Blu-ray back cover's combined region badge - three joined hexagons each showing one of
 * "A"/"B"/"C" together - describes itself this way; found live 2026-09-29 against a real
 * "Madame Web" disc whose vision-read text only reported the single most legible letter,
 * "B", out of that three-hexagon cluster, wrongly implying region-B-only). Checked ahead of
 * the single-literal-code match below so a genuine enumeration of every code doesn't get
 * truncated down to just the first one found. */
function listsEveryRegionCode(regionText: string, isBluRay: boolean): boolean {
  const codes = isBluRay ? ["A", "B", "C"] : ["1", "2", "3", "4", "5", "6"];
  const pattern = isBluRay ? /\b[A-Ca-c]\b/g : /\b[1-6]\b/g;
  const found = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(regionText))) found.add(match[0].toUpperCase());
  return codes.every((code) => found.has(code));
}

/** Resolves arbitrary region text (a listing's own wording, or an LLM extraction's "region"
 * field - see listingTextExtract.ts) down to real region code(s)/"All" for the given format,
 * whether that text is already a literal code ("Region 2", "B"), region-free wording, every
 * code in the scheme enumerated individually ("A, B, C"), or a country/market name ("UK",
 * "China") - trying each in that order. A disc is very often coded for more than one region
 * at once (e.g. a combined "Region 2/4" release) - found live 2026-10-02: a real scan whose
 * region icon plainly showed both 2 and 4 only ever got "4" added, because the old version of
 * this function matched the literal-code pattern WITHOUT the `g` flag, so `.match()` returned
 * only the first (or in this case, apparently only) capture the regex engine reported before
 * stopping - every literal code actually present is now collected, not just one. Returns null
 * when nothing usable can be found at all, same "never a guess" convention as the rest of this
 * file - otherwise always an array (even a single code comes back as a one-element array), so
 * every caller treats "one region" and "several regions" the same way. */
export function resolveDiskRegionText(regionText: string, format: string): string[] | null {
  if (REGION_FREE_WORDS.test(regionText) || isBareRegionFreeBadge(regionText)) return ["All"];
  const normalized = format.toLowerCase();
  if (isRegionFreeFormat(normalized)) return null;

  const isBluRay = /blu-?ray/.test(normalized);
  if (listsEveryRegionCode(regionText, isBluRay)) return ["All"];

  const literalCodePattern = isBluRay ? /\b[A-Ca-c]\b/g : /\b[1-6]\b/g;
  const literalCodes = new Set<string>();
  let literalMatch: RegExpExecArray | null;
  while ((literalMatch = literalCodePattern.exec(regionText))) literalCodes.add(literalMatch[0].toUpperCase());
  if (literalCodes.size > 0) return [...literalCodes];

  const countryCode = mapRegionCountryToCode(regionText, format);
  if (countryCode) return [countryCode];
  return regionsFromVideoStandard(regionText, isBluRay);
}

/**
 * Which region-coding scheme an explicit region mark belongs to: DVD's numbers or Blu-ray's
 * letters. "mixed" means the same text names both (a Blu-ray + DVD combo pack prints "Region B"
 * and "Region 2" side by side), so it says nothing about which one format the case is.
 */
type RegionScheme = "dvd" | "bluray" | "mixed";

function schemeOf(hasNumber: boolean, hasLetter: boolean): RegionScheme | null {
  if (hasNumber && hasLetter) return "mixed";
  if (hasNumber) return "dvd";
  if (hasLetter) return "bluray";
  return null;
}

/** An already-isolated region field (a cover-photo read, or the listing extraction's own
 * "region" field): "Region 1", "R1", "1", "Region B", "B", "2/4". Region-free wording, ALL and 0
 * say nothing about the scheme (both formats have a region-free badge), and PAL/NTSC are TV
 * standards, not region codes, so none of those count. A letter only counts as a capital
 * A/B/C, or any case straight after the word "region". */
function regionSchemeOfField(regionText: string): RegionScheme | null {
  if (REGION_FREE_WORDS.test(regionText) || isBareRegionFreeBadge(regionText)) return null;
  const hasNumber = /\b(?:R)?[1-6]\b/.test(regionText);
  const hasLetter = /\b[A-C]\b/.test(regionText) || /\bregions?\s*[:-]?\s*[a-c]\b/i.test(regionText);
  return schemeOf(hasNumber, hasLetter);
}

/** Free listing text (a UPC product's title/description): only codes sitting right after the
 * word "region"/"regions" count - same window extractDiskRegionHint uses - since a bare "1" or
 * "B" anywhere else in a listing means nothing ("Disc 1", "Plan B", "R2-D2"). */
function regionSchemeOfListingText(text: string): RegionScheme | null {
  let hasNumber = false;
  let hasLetter = false;
  const pattern = /\bregions?\b\s*[:-]?\s*((?:[1-6a-c]\b[\s,/&+]*(?:and\s+)?)+)/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (/[1-6]/.test(match[1])) hasNumber = true;
    if (/[a-c]/i.test(match[1])) hasLetter = true;
  }
  return schemeOf(hasNumber, hasLetter);
}

/**
 * The scanner's region-code check on its format guess (added 2026-12-02, at the user's
 * request). A region code only exists on the format whose scheme it belongs to, so:
 * - a numbered region (1-6) can't be on a VHS, which has no region codes at all, so a "VHS"
 *   guess with one is really a DVD;
 * - a lettered region (A/B/C) is Blu-ray's own scheme, which neither a DVD nor a VHS can carry,
 *   so a "DVD" (or "VHS") guess with one is really a Blu-ray.
 * Nothing else is changed: a Blu-ray with a numbered region is usually a Blu-ray + DVD combo
 * pack, and 4K UHD discs come with a Blu-ray copy, so neither proves the guess wrong.
 *
 * `sources` are region evidence in order of trust, e.g. the user's own cover photo reads first,
 * then the listing. The first source that names a scheme decides; a source naming both (a combo
 * pack) means no change. Returns the corrected format, or null when the guess stands.
 */
export function formatImpliedByRegionCode(
  format: string,
  sources: { text: string | null | undefined; kind: "field" | "listing" }[]
): "DVD" | "Blu-Ray" | null {
  const normalized = format.trim().toLowerCase();
  const isVhs = normalized === "vhs";
  const isDvd = normalized === "dvd";
  if (!isVhs && !isDvd) return null;
  for (const source of sources) {
    if (!source.text?.trim()) continue;
    const scheme = source.kind === "field" ? regionSchemeOfField(source.text) : regionSchemeOfListingText(source.text);
    if (!scheme) continue;
    if (scheme === "mixed") return null;
    if (scheme === "bluray") return "Blu-Ray";
    return isVhs ? "DVD" : null;
  }
  return null;
}

export function extractDiskRegionHint(text: string, format: string): string | null {
  if (REGION_FREE_WORDS.test(text)) return "All";

  const normalized = format.toLowerCase();
  if (isRegionFreeFormat(normalized)) return null;

  const isBluRay = /blu-?ray/.test(normalized);
  const regionMatch = text.match(/\bregions?\b\s*[:-]?\s*/i);
  if (!regionMatch) return regionsFromVideoStandard(text, isBluRay)?.join(", ") ?? null;
  const windowStart = (regionMatch.index ?? 0) + regionMatch[0].length;
  const window = text.slice(windowStart, windowStart + 20);
  // "Region: ALL" - the word right after "Region" is the code itself, so this is safe here.
  if (/^all\b/i.test(window)) return "All";

  const tokenPattern = isBluRay ? /\b[A-Ca-c]\b/g : /\b[1-6]\b/g;

  const codes: string[] = [];
  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = tokenPattern.exec(window))) {
    const code = match[0].toUpperCase();
    if (!seen.has(code)) {
      seen.add(code);
      codes.push(code);
    }
  }
  if (codes.length > 0) return codes.join(", ");
  return regionsFromVideoStandard(text, isBluRay)?.join(", ") ?? null;
}

// ---------------------------------------------------------------------------------------------
// Format banner text -> format + disc count (2026-12-11)
// ---------------------------------------------------------------------------------------------

export type BannerDiscFormat = "DVD" | "Blu-Ray" | "Blu-Ray 3D" | "4K UHD Blu-Ray";

export interface BannerDiscConfig {
  /** The first disc format the banner names - the case's main format. */
  format: BannerDiscFormat;
  /** Every physical disc the banner names, the main one included ("4K ULTRA HD + 2 DISC
   * BLU-RAY" is 3). Digital copies are never counted. */
  totalDiscs: number;
  extraDiscs: "NONE" | "ONE_EXTRA" | "TWO_EXTRA";
}

const DIGITAL_PART = /\bDIGITAL\b|\bULTRAVIOLET\b|\bMOVIES ANYWHERE\b|\bE-?COPY\b|\bDOWNLOAD\b|\bSTREAM/;
const WORD_COUNTS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SINGLE: 1, DOUBLE: 2 };

/**
 * Reads the format banner's own words ("BLU-RAY + DIGITAL HD", "INCLUDES DVD + DIGITAL COPY",
 * "4K ULTRA HD + 2 DISC BLU-RAY", "BLU-RAY 3D + BLU-RAY") into a format and disc count, so the
 * scanner doesn't depend on the vision model's own judgement of them. Added after real scans
 * (the user, 2026-12-11) where the model counted a "+ DIGITAL" copy as a second disc, and called
 * a blue "DVD + DIGITAL COPY" banner Blu-ray from its colour.
 *
 * Splits on "+" / "&" / "AND" / "PLUS"; a part naming a digital copy is skipped; each other part
 * counts as its stated number of discs ("2 DISC BLU-RAY", "TWO-DISC DVD") or one. "3D" in a
 * Blu-ray part makes it Blu-ray 3D. A "BONUS DISC" part is one extra disc of unknown format.
 * Null when no physical disc format is named at all (unreadable or a non-banner text).
 */
export function discConfigFromBannerText(text: string | null | undefined): BannerDiscConfig | null {
  if (!text) return null;
  const upper = text.toUpperCase().replace(/[™®]/g, " ");
  const parts = upper.split(/\s*(?:\+|&|\bAND\b|\bPLUS\b)\s*/).filter((p) => p.trim());
  let format: BannerDiscFormat | null = null;
  let total = 0;
  for (const part of parts) {
    if (DIGITAL_PART.test(part)) continue;
    const isBluRay = /\bBLU[\s-]?RAY\b|\bBLURAY\b|\bBD\b/.test(part);
    const is4k = /\b4K\b|\bULTRA\s*HD\b|\bUHD\b/.test(part);
    const isDvd = /\bDVD\b/.test(part);
    const isBonusDisc = /\bBONUS\b.*\bDIS[CK]\b|\bDIS[CK]\b.*\bBONUS\b/.test(part);
    const partFormat: BannerDiscFormat | null = is4k
      ? "4K UHD Blu-Ray"
      : isBluRay
        ? /\b3D\b/.test(part)
          ? "Blu-Ray 3D"
          : "Blu-Ray"
        : isDvd
          ? "DVD"
          : null;
    if (!partFormat && !isBonusDisc) continue;
    const countMatch = part.match(/\b(\d{1,2}|ONE|TWO|THREE|FOUR|FIVE|SINGLE|DOUBLE)[\s-]*DIS[CK]S?\b/);
    const count = countMatch ? (/^\d+$/.test(countMatch[1]) ? parseInt(countMatch[1], 10) : WORD_COUNTS[countMatch[1]]) : 1;
    total += count > 0 && count < 20 ? count : 1;
    if (!format && partFormat) format = partFormat;
  }
  if (!format) return null;
  const extra = Math.max(0, total - 1);
  return { format, totalDiscs: Math.max(1, total), extraDiscs: extra === 0 ? "NONE" : extra === 1 ? "ONE_EXTRA" : "TWO_EXTRA" };
}

/** How specific a disc-format read is, for combining a front and a back cover read: a "4K" or
 * "3D" read is printed deliberately, while the other side of the same case often only shows a
 * plain Blu-ray logo (a 4K combo's Blu-ray disc, a 3D case's 2D disc). */
function formatSpecificity(format: string): number {
  return format === "4K UHD Blu-Ray" ? 2 : format === "Blu-Ray 3D" ? 1 : 0;
}

/**
 * Picks one format from several cover reads (front first). The first read wins, as before -
 * except that a plain "Blu-Ray" read gives way to a "Blu-Ray 3D" or "4K UHD Blu-Ray" read from
 * another photo (2026-12-11, the user: a Blu-ray 3D scanned as plain Blu-ray).
 */
export function combineCoverFormatReads<T extends string>(reads: (T | null | undefined)[]): T | null {
  const known = reads.filter((f): f is T => !!f);
  if (known.length === 0) return null;
  const first = known[0];
  if (first !== "Blu-Ray") return first;
  return known.reduce((best, f) => (formatSpecificity(f) > formatSpecificity(best) ? f : best), first);
}
