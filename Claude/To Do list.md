To Do list

A number of tasks outlined in either the supporting documents, or tasks that the user has given to claude code that aren't to be resolved right away due to their size or the fact that they aren't currently relevant to the task on hand

(Cleaned up 2026-11-30 at the user's request. Finished and dropped items are kept in brief under DONE / DROPPED at the bottom as a record; their full original wording is in this file's git history and the Prompt Journal. Known bugs and security gaps live in `Bug list.md`, not here.)



**ACTIVE**

1\. **Go live on Vercel (private build).** Work through the "Before going live" checklist in `TECH STACK AND ARCHITECTURE/deployment-and-security.md`. Still open: rotate the scanner secret; set up rate limiting (Vercel Firewall, see the rate-limits report); set `OWNER_PASSCODE`, `MDBLIST_API_KEY`, `LETTERBOXD_USERNAME` (private only) and the other keys in Vercel. Deployed without a domain, link-only, not indexed by search engines (Claude.md).

2\. **Installable scanner app.** The scanner still runs only through Expo Go on the home Wi-Fi (there is no `eas.json` yet). Build a real Android app (EAS build/APK) pointed at the deployed API, so it works away from home. Do this together with or right after item 1: the scanner secret must be rotated first (Bug list).

3\. **Seed the public demo project.** The public Supabase project's titles table is still empty. Fill it with the demo set from Claude.md: all of Friends (TV features), all X-Men and Star Wars titles, and the Film Noir box set (franchises, collections, connected people). Give its taste profiles made-up names. No Letterboxd data in the public build.

4\. **Scanner: big bug-fix / efficiency / security sweep** (step 8 of the SCANNER APP ROADMAP below), then move on to the next project phase.

5\. **Port the website to the mobile app** (after item 1, per the web app build plan's build order).

6\. **Finish rolling out the website's admin tools (built 2026-12-01).** ~~Apply migrations 0057 (both Supabase projects) and 0058 (private only)~~ (applied and verified 2026-12-01). ~~Test the Disc Condition control live~~ (done 2026-12-01: 12 Angry Men changed and changed back, database, Sheet and change log all correct). Still to test against live data, when the user OKs it: account creation, admin promotion, an account sign-in, one Direct Database Access edit, and logging + returning a rental from a disc page / the Rental Dashboard. Add `OWNER_NAME` (optional) and `SESSION_SECRET` (recommended) to Vercel with the other keys (item 1).



**BACKLOG** (not scheduled; some need the user's input first)

More settings in the web app: the first four are built (2026-12-01: Reduce motion, Poster size, Default search sort, Home rows - see WEB APP DESIGN.md). Add more whenever the user thinks of them.

Intergrate Danfl1x 4.0 titles from server into web app and database somehow, ask me specifically about this if we get up to it, as I might end up writing out a whole other document to explain this

Letterboxd: option to integrate other chosen Letterboxd profiles besides 'heygoogoo' (the 'heygoogoo' integration itself is built: title pages show its rating/review via `LetterboxdTake.tsx`).

Listing alternate physical editions/releases of a film once it's been identified during barcode scanning (e.g. "this is Paper Planes (2014) - here are its other known DVD/Blu-ray releases") - explicitly moved to the backlog rather than built, since no database of DVD/Blu-ray edition data appears to exist anywhere online that this project can actually reach (Blu-ray.com has the closest thing but no API, and OMDB/UPCitemdb only track one entry per film, never per physical release). The user's plan instead: invent new spreadsheet categories/columns and manual workarounds to cover this later, to be revisited and specified when we get to it.

**Miss Marple revisit (2026-09-18)**: "Miss Marple: The Blue Geranium" and "Miss Marples: The Pale Horse" were reclassified from `movie_or_tv="Movie"` to `"TV Movie"` (with the stray `season_no="Unknown"` cleared) as part of the TV-scanning normalization pass - see `TECH STACK AND ARCHITECTURE/barcode-review-screen-fields.md`'s TV Scanning section. The user flagged that these might really be better modeled as a 2-disc collection of 2 TV movies rather than two independent TV Movie rows. Collection support now exists, so this can be decided whenever the user wants.

Design the logo for the web app (2026-10-07: the user is happy with the text logo "DANFLIX 5.0" for now - keep as is).



**SCANNER APP ROADMAP (given by the user 2026-09-19; status as of 2026-11-30)**

1. ~~User bug-fixes and critiques the single-title SLIDES design~~ Done.
2. ~~Move the slides format to COLLECTIONS~~ Done 2026-09-22.
3. ~~User bug-fixes, tests and critiques the collection slides~~ Done.
4. ~~User stress-tests the system with a very complex Doctor Who title~~ Done (confirmed by the user 2026-11-30).
5. ~~Integrate the FRONT-of-case cover scan~~ Done (staged cover photos, Gemini cover read, content-aware crop; see `barcode-scanning-pipeline.md`).
6. ~~User bug-fixes, tests and critiques the cover scan design~~ Done.
7. ~~"Metalheart" design pass~~ Done on the scanner app (confirmed by the user 2026-11-30).
8. **Big bug-fix / efficiency / security scan of the scanner app.** <- next (ACTIVE item 4)
9. Move on to the next project phase.



**DONE / DROPPED** (kept as a record)

- Public-repo sanitization script - done in Phase 0 (`scripts/src/sanitize-public-repo.ts`).
- Rotten Tomatoes links missing for titles with an RT score - done 2026-10-07 (`scripts/src/backfill-rotten-tomatoes-links.ts`, via MDBList; re-run it after big imports). 463 films with an RT page but no critics score stay unlinked per RESOURCES.md.
- Public project Studio dedup - nothing to fix (checked 2026-10-07: the public titles table is empty; data will arrive normalized when seeded).
- Collection-wide misspelling audit - done (198 corrections to Sheet + Supabase; "Devilship Pirates" and "The Compelete Claymation Minifigger Collection" left as-is on request).
- Scan-the-cover feature (deferred 2026-09-18) - built as roadmap step 5.
- Letterboxd 'heygoogoo' integration on the web app - built (title pages, RSS feed sync).
- TMDb attribution on the web UI - built 2026-10-09 (TMDb logo + notice, `TmdbAttribution` in `TitlePageShell.tsx`).
- 143 unresolved Letterboxd review items - dealt with (confirmed by the user 2026-11-30).
- ~~Test the Price Analytics provider for Estimated Value~~ - dropped by the user 2026-10-07.
- ~~Paying for one month of UPCitemdb's $99/mo DEV tier to clear the barcode backlog~~ - dropped by the user 2026-11-30: not needed now that the scanner can read covers.
- Direct Letterboxd import on the website (added 2026-10-07) - built 2026-12-01: Settings > Letterboxd import. The user chose: upload the ZIP or the CSVs; also a "Check feed now" button for the RSS feed; unclear matches answered by picking from candidates; admins only. Answers are remembered between imports.
- Edit Disc Condition from a DVD Page (added 2026-10-22) - built 2026-12-01: the admin-only Admin panel on DVD and Collection pages.
- Rental Dashboard + DVD Page rental controls - built 2026-12-01. Changed on the way, the user's call: visitors see no rental information at all (the public "Rented out" badges were removed).
- Owner sign-in and Direct Database Access (Phase 4) - built 2026-12-01, with a change from the original plan: the owner signs in with the owner passcode, creates named accounts and chooses which are admins (only the owner can). Direct Database Access can also add and delete rows (the user's choice). See web-app-and-auth.md's "AUTH AS BUILT".
