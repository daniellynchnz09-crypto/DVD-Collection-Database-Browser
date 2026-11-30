/**
 * Who is looking at the site (2026-12-01). Shared by server and client code.
 *
 * - owner: signed in with OWNER_PASSCODE. Everything admins can do, plus managing accounts.
 * - admin: an account the owner made an admin. The editing tools (Direct Database Access,
 *   rentals, Disc Condition, the watch-history import, taste profiles).
 * - user: an account the owner created without admin rights. Can sign in; nothing extra yet.
 */
export type Role = "owner" | "admin" | "user";

export interface Viewer {
  role: Role;
  name: string;
  /** site_accounts.id; null for the owner. */
  accountId: string | null;
}

export const isAdminRole = (role: Role | null | undefined): boolean => role === "owner" || role === "admin";
