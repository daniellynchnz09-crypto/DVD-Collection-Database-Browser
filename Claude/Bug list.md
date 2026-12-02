Bug list
This will list all the current bugs/security flaws or issues that have been found in the program that might not be relevant at the moment but will need to be or should be resolved in the future

(First populated 2026-11-30. When an item is fixed, strike it through and add the date and the fix rather than deleting it, so later sessions can see what happened. Planned features live in `To Do list.md`, not here.)



**SECURITY**

1\. **Vulnerable dependencies - 2 critical, 17 high, 8 moderate (`npm audit --omit=dev`, 2026-11-30).** Fix these before the Vercel deploy (To Do item 1). The ones that matter most:
   - **`next` 16.3.3 (critical).** Advisories: remote code execution in `next/og`'s `ImageResponse` (the website doesn't use `next/og`, so not reachable today), and a pending `use cache` fill that can leak Draft Mode content into a regular response. Fixed in 16.4.6 (no major-version bump). The website itself, so the most important.
   - **`shell-quote` 1.10.0 (critical).** Command injection in `quote()`. It only comes in through `react-native` -> `react-devtools-core` (dev tooling on the scanner side, not shipped to the website), so it's lower real risk. `npm audit fix` can update it.
   - **`@jimp/*` packages and their `zod` (high).** `packages/backend/src/imageCrop.ts` uses jimp to crop uploaded cover photos on the server, so they handle files coming from the scanner. The pinned `zod` can run out of memory on oversized input.
   - **`sharp` (high).** libheif/librsvg advisories. Comes with Next.js image optimization, which runs on Vercel.
   - Also: `undici` (denial of service / integrity bypass), `js-yaml`, `source-map-js`, `qs`, `uuid` (via `googleapis`), `minimatch` (via `expo`).
   - Suggested fix: bump `next` to 16.4.6, run `npm audit fix` (non-breaking only), re-run `npm audit`, then type-check every workspace and smoke-test the website and scanner. Push both builds afterwards.

2\. **The scanner secret is built into the app bundle.** `EXPO_PUBLIC_` values are readable by anyone who has the app (Expo Go serves the bundle to anyone on the LAN today; an APK can be unpacked). Rotating it before release (deployment checklist, To Do item 1) closes the current exposure, but whoever gets a copy of the installable app (To Do item 2) can read the new secret too. Longer term, the scanner's API calls need a credential that isn't shipped inside the app, e.g. owner sign-in on the phone (ties in with To Do item 8).

3\. **No rate limiting yet.** The website has no middleware, and the `/api/scan/*` routes are guarded only by the scanner secret (compared in constant time). The plan is the Vercel Firewall (deployment checklist step 3, rate-limits report). Until that's on, nothing stops someone hammering the public pages or the scan routes, which would also burn through the OMDb/TMDb/Gemini/eBay quotas and Supabase's 5 GB/month download allowance. (Since 2026-12-01 the website's sign-in does lock an address out after 8 wrong passwords in 15 minutes, counted in the database - but that only covers sign-in.)



**BUGS / KNOWN GAPS**

4\. **An unfinished collection member can be lost if the app closes.** In the Collection flow, a member being searched or typed in `TitleSearchPicker` (before "Add to set" is pressed) is kept only in that modal's own state, not in `ConfirmDraft`. If the app is closed or killed mid-entry, that one member's entry is lost (members already added and the rest of the scan are kept). Not reported by the user; recorded as a known limitation in `barcode-scanning-pipeline.md`.

5\. **Older Sheet-era rows count a features-on-the-film's-own-disc as a separate special features disc.** Since 2026-10-29, special features on the film's own disc no longer count as a "special features disc". Older rows from the original Sheet still have 1 disc plus a special-features-disc count of 1 (e.g. "A Shot in the Dark", "The Pink Panther Strikes Again"), so they read as having a separate features disc. A cleanup was offered but not done. It needs a dry-run audit first, because some of those rows may really be 1-disc films with a separate bonus disc that was recorded wrong.



**MAINTENANCE**

6\. **Expo patch updates waiting.** Last seen 2026-11-06: `expo` 58.0.21 -> ~58.0.23 plus one other package. Not installed. Run `npx expo install --check`, then type-check and export the Android bundle.

7\. **Old agent worktrees with broken links.** `.claude/worktrees/` holds 4 leftover worktree folders (from September and October) that git no longer tracks. Their `node_modules` links point at the old `Downloads` project folder, which no longer exists. They're unused and local-only (gitignored), but they clutter project-wide searches. Safe to delete once the user OKs it.



**ADMIN TOOLS (built 2026-12-01) - known gaps**

8\. **Direct Database Access doesn't keep a box set's rows in step.** Renaming a box set's `Name of Collection` on its header row doesn't rename it on the member rows (or the reverse), and the website links members to their set by that name - so a rename in one place breaks the link until the others are changed too (tick them all and bulk-edit). Same for deleting a header row: its members stay, pointing at a set that no longer exists. The Sheet has always behaved this way; the editor just makes it quicker to do.

9\. **The editor's copy of the data can go stale.** Direct Database Access loads every row once when the page opens. A Sheet edit, a scan, or another admin's change made while it's open won't show until a reload, and saving a cell writes over whatever is there (last write wins).

10\. **"Open" in Direct Database Access 404s for rows that were never scanned.** The website only builds pages for scanned rows (`scanned = true`), so rows from the original Sheet have no page yet. (The Rental Dashboard already only links scanned rows.)

11\. **No "sign out everywhere" for the owner.** An account is signed out everywhere by a password reset or removal, but the owner's sessions only end when `OWNER_PASSCODE` (or `SESSION_SECRET`) changes, or after 30 days.

12\. ~~**The public build was blocked by four one-off scripts.**~~ Fixed 2026-12-01: `backfill-goodbye-mr-chips-barcode-fix.ts`, `backfill-remove-flip7-candidate.ts`, `backfill-remove-ornament-candidate.ts` and `backfill-requeue-bullfighters-value.ts` (added 2026-11-26/27) mention Estimated Value and real rows, so the sanitizer refused to build the public copy. The public repo was last updated 2026-10-30 (checked 2026-12-01), so it missed the 6, 26 and 27 November changes too. They're now in its exclusion list.

13\. ~~**The scanner secret shows up in the website's request log.**~~ The scanner loads staged cover previews with `GET /api/scan/staged-cover-preview?path=...&secret=<scanner secret>` (an image URL can't carry a header), so the secret is written to the dev server's log on every preview - and on Vercel it would land in the request logs too. Found 2026-12-02 while reading the log for a scan problem. Fix before release alongside item 2: e.g. have the app fetch the preview with the header and show it from memory, or mint a short-lived signed URL per preview instead of passing the secret. **Fixed 2026-12-02:** the app now signs each preview link itself (`apps/mobile/src/lib/signedPreview.ts`, `@noble/hashes`): `exp` + `sig` = hex HMAC-SHA256 of `<route>|<image path or url>|<exp>` keyed with the secret, expiring 10-15 minutes ahead. The server (`scanAuth.ts`'s `requireScanSecretOrSignedLink`) accepts the header or a valid signature, refuses links set to expire more than an hour ahead, and no longer accepts `?secret=` at all. Tested against the running server: a signed link returned the photo, and the old `?secret=` form, a link for a different image or the other route, an expired link, a 2-hour link and no auth were all refused (401). A logged link now only opens that one image until it expires. (Note: the dev server's old logs from before the fix still contain the secret - one more reason to rotate it before release, item 2.)
