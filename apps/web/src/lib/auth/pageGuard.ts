import "server-only";
import { redirect } from "next/navigation";
import { getViewer } from "./session";
import { isAdminRole, type Viewer } from "./types";

/**
 * For admin pages (server components): signed-out visitors go to /sign-in and come back
 * afterwards; signed-in people without the role get `allowed: false` (the page shows a short
 * "admins only" note instead of its content). Reading the cookie makes the page render per
 * request, so these pages are never cached or shared between visitors.
 */
export async function guardPage(need: "admin" | "owner", path: string): Promise<{ viewer: Viewer; allowed: boolean }> {
  const viewer = await getViewer();
  if (!viewer) redirect(`/sign-in?next=${encodeURIComponent(path)}`);
  const allowed = need === "owner" ? viewer.role === "owner" : isAdminRole(viewer.role);
  return { viewer, allowed };
}
