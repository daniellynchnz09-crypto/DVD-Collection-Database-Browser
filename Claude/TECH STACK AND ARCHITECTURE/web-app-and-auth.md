**WEB APP UI**

Directly follows WEB APP DESIGN.md — Next.js implementing the Home/Browse page (header with logo/search/settings, Netflix-style scrolling rows that each terminate rather than looping forever), the four title-page templates (Movie/TV, DVD, DVD Collection, Cast/Crew/Franchise), and Advanced Search with filter chips, range sliders, and saved taste profiles. Design system: dark gradient background, rigid non-rounded icons/triangles, light blue accents, per the concept-design references in Claude/concept design/. Tailwind CSS is a natural fit for implementing that design language quickly and consistently across both apps (Tailwind/NativeWind on the Expo side).

Taste-profile "middle ground" matching (Aim Four) lives in packages/shared as a pure function so both apps call the same logic: each profile is a set of filter constraints, and matching two profiles means intersecting their constraint ranges rather than merging two separate search results.



**DIRECT DATABASE ACCESS**

The settings page's "Direct Database Access" entry (WEB APP DESIGN.md) is a spreadsheet-like admin UI: global + per-column search, multi-row selection that pins matches to the top of the list, and bulk-edit (editing one selected cell propagates to all selected rows). Because this writes directly to Supabase, it's gated behind the owner's Supabase Auth session — it should not be reachable, even by URL, without authentication. Edits made here flow through the same Sheet-sync path as any other write (see `google-sheet-sync.md`).



**AUTH**

**[SUPERSEDED 2026-12-01 - see "AUTH AS BUILT" below. Original plan kept for reference:]** Single owner account via Supabase Auth, used only to gate write access (barcode-scan submissions, Direct Database Access, any future settings). Taste profiles (Aim Four) do not need real user accounts — they're closer to named presets a household member fills out for a movie night — so they can be stored as simple named rows rather than requiring login, unless the user later wants profiles to persist per person across devices.



**AUTH AS BUILT (2026-12-01)**

Decided with the user before building (2026-12-01):
- Sign-in is **the owner passcode, staying signed in** - not a Supabase Auth email/password account (the original plan above). The owner types the sign-in name (`OWNER_NAME`, default "owner") and `OWNER_PASSCODE` on `/sign-in`.
- **The owner creates accounts and hands them out** ("anyone who I make and give an account to"), and **only the owner can make an account an admin** or take that away; admins can't. There's no public sign-up (Supabase sign-ups stay switched off, as done 2026-10-09).
- Admins get every editing tool: Direct Database Access (edit, bulk edit, **add and delete rows**), the Rental Dashboard and rental controls, Disc Condition editing, the Letterboxd import, and taste-profile editing (which used the owner passcode box until now). Only the owner sees Settings > Accounts.
- **Visitors see no rental information at all** (not even a "Rented out" badge).

How it works (`apps/web/src/lib/auth/`):
- **Accounts** live in `site_accounts` (migration 0057): name (unique ignoring case), scrypt password hash, role `user`/`admin`, and a `session_version`. New accounts and password resets get a generated password (4 groups of 4 characters, no look-alike letters) shown to the owner once; an account can change its own password under Site settings. A plain (non-admin) account can sign in but has nothing extra yet.
- **Sessions** are one httpOnly, SameSite=Lax cookie (`danflix_session`, Secure over HTTPS) holding an HMAC-signed token: who (owner or account id), the version it was issued at, and a 30-day expiry. The signing key is `SESSION_SECRET` if set, otherwise derived from `SUPABASE_SERVICE_ROLE_KEY`. Every check re-reads the account, so removing it, changing its role or resetting its password signs it out everywhere at once (the version no longer matches). The owner's token is tied to the passcode: changing `OWNER_PASSCODE` signs the owner out.
- **Wrong passwords**: 8 failures from one address in 15 minutes locks that address out until the window ends. Counted in the database (`sign_in_failures`, 0057, address stored only as a hash) so every server copy on Vercel shares the count; falls back to server memory if the database can't be reached. A wrong name takes as long as a wrong password, so response times don't reveal which names exist.
- **Checks**: every admin API route calls `requireViewer(request, "admin" | "owner")`, which also refuses state-changing requests whose Origin isn't the site itself. Admin pages call `guardPage()`: signed-out visitors are redirected to sign in and back; signed-in people without the role see a short "not available" note. Hiding menu entries is only cosmetic - the server checks every time.
- **Caching**: public pages stay cached and identical for everyone - they never read the cookie. The signed-in extras on them (the Settings menu, the Admin panel on DVD pages, taste-profile editing) are client components that ask `/api/auth/me`, then load private data from admin-only routes.
- **Change log**: every admin write is recorded in `admin_audit_log` (who, what, which rows, before/after; deleted rows are kept in full).
- **Migrations**: 0057 (both projects) - accounts, change log, sign-in lockout, hides `is_currently_rented_out` from the public key, and makes `pending_scans.resolved_title_id` clear itself when its title is deleted. 0058 (private only) - remembered Letterboxd import answers.

