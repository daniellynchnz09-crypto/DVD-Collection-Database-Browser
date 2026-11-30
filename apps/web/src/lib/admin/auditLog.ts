import "server-only";
import { getSupabaseServerClient } from "@/lib/supabaseServer";

/**
 * Records one admin action in admin_audit_log (0057). Never throws: a failed log write is
 * reported in the server log but doesn't undo or block the edit itself.
 */
export async function logAdminAction(entry: {
  actor: string;
  action: string;
  uniqueIds?: string[];
  field?: string | null;
  before?: unknown;
  after?: unknown;
}): Promise<void> {
  const { error } = await getSupabaseServerClient()
    .from("admin_audit_log")
    .insert({
      actor: entry.actor,
      action: entry.action,
      unique_ids: entry.uniqueIds ?? [],
      field: entry.field ?? null,
      before: entry.before ?? null,
      after: entry.after ?? null,
    });
  if (error) console.error(`[audit] Couldn't record "${entry.action}":`, error.message);
}
