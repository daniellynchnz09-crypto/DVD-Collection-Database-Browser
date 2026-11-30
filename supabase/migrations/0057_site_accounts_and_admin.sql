-- Website accounts, admin change log, and sign-in lockout (2026-12-01). Both projects.
--
-- The owner signs in with OWNER_PASSCODE (server environment). Everyone else signs in with an
-- account the owner creates on the website (Settings > Accounts); the owner marks some of them
-- as admins. Admins get the website's editing tools (Direct Database Access, the Rental
-- Dashboard and rental controls, Disc Condition editing, the watch-history import); only the
-- owner can create, promote or remove accounts. See
-- Claude/TECH STACK AND ARCHITECTURE/web-app-and-auth.md.
--
-- Every table here is server-only: RLS on, no policies, and no grants to anon/authenticated,
-- so only the service-role key (the website's server code) can read or write them.

-- ---- Accounts ----
create table if not exists public.site_accounts (
  id uuid primary key default gen_random_uuid(),
  -- Shown in the header menu and the change log. Unique ignoring case (see the index below).
  name text not null check (char_length(name) between 1 and 40),
  -- "scrypt$<salt b64>$<hash b64>" (apps/web/src/lib/auth/passwords.ts). Never sent to a page.
  password_hash text not null,
  role text not null default 'user' check (role in ('user', 'admin')),
  -- Bumped when the password is reset or the role changes, which signs that account out
  -- everywhere (a session cookie carries the version it was issued at).
  session_version integer not null default 1,
  created_at timestamptz not null default now(),
  last_sign_in_at timestamptz
);

create unique index if not exists site_accounts_name_ci_idx on public.site_accounts (lower(name));

alter table public.site_accounts enable row level security;
revoke all privileges on public.site_accounts from anon, authenticated;

-- ---- Change log for website edits ----
-- One row per admin action (cell edit, bulk edit, added/deleted rows, rental, disc condition,
-- import). Deleted rows keep their full contents in `before`, so a mistaken delete can be put
-- back by hand.
create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  -- 'owner' or the account's name at the time.
  actor text not null,
  action text not null,
  unique_ids uuid[] not null default '{}',
  field text,
  before jsonb,
  after jsonb
);

create index if not exists admin_audit_log_at_idx on public.admin_audit_log (at desc);

alter table public.admin_audit_log enable row level security;
revoke all privileges on public.admin_audit_log from anon, authenticated;

-- ---- Sign-in lockout ----
-- Wrong passwords are counted per (hashed) client address in the database rather than in
-- server memory: on Vercel several copies of the server run at once and forget memory between
-- requests, so an in-memory counter could be bypassed.
create table if not exists public.sign_in_failures (
  client_key text primary key,
  failures integer not null default 0,
  window_started_at timestamptz not null default now()
);

alter table public.sign_in_failures enable row level security;
revoke all privileges on public.sign_in_failures from anon, authenticated;

-- True while the address has fewer than p_max failures in the current window.
create or replace function public.sign_in_allowed(p_client_key text, p_max integer, p_window_seconds integer)
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce(
    (select failures < p_max or window_started_at < now() - make_interval(secs => p_window_seconds)
       from public.sign_in_failures
      where client_key = p_client_key),
    true
  );
$$;

-- Counts one failure, starting a fresh window when the old one has run out.
create or replace function public.record_sign_in_failure(p_client_key text, p_window_seconds integer)
returns void
language sql
set search_path = public
as $$
  insert into public.sign_in_failures as f (client_key, failures, window_started_at)
  values (p_client_key, 1, now())
  on conflict (client_key) do update
     set failures = case when f.window_started_at < now() - make_interval(secs => p_window_seconds) then 1 else f.failures + 1 end,
         window_started_at = case when f.window_started_at < now() - make_interval(secs => p_window_seconds) then now() else f.window_started_at end;
$$;

revoke all on function public.sign_in_allowed(text, integer, integer) from public, anon, authenticated;
revoke all on function public.record_sign_in_failure(text, integer) from public, anon, authenticated;

-- ---- Rental status is admin-only now ----
-- The user (2026-12-01): visitors who aren't signed in see no rental information at all, not
-- even a "Rented out" badge. Who has a disc and since when were already hidden (0044); this
-- hides the flag itself from the public key too. (Never re-run 0044's grant block to do this
-- kind of thing - see the warning there.)
revoke select (is_currently_rented_out) on public.titles from anon;

-- ---- Deleting rows from Direct Database Access ----
-- pending_scans.resolved_title_id pointed at titles with no ON DELETE rule, so deleting a
-- title that a past scan resolved to would fail. The scan row stays; its link is cleared.
alter table public.pending_scans drop constraint if exists pending_scans_resolved_title_id_fkey;
alter table public.pending_scans
  add constraint pending_scans_resolved_title_id_fkey
  foreign key (resolved_title_id) references public.titles (unique_id) on delete set null;
