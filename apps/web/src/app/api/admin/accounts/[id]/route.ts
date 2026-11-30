import { NextResponse } from "next/server";
import { logAdminAction } from "@/lib/admin/auditLog";
import { generatePassword, hashPassword } from "@/lib/auth/passwords";
import { actorName, requireViewer } from "@/lib/auth/session";
import { getSupabaseServerClient } from "@/lib/supabaseServer";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * PATCH { admin: boolean } - make an account an admin or take it away.
 * PATCH { resetPassword: true } - give it a new generated password (returned once).
 * Either one signs that account out everywhere. Owner only.
 */
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireViewer(request, "owner");
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Unknown account." }, { status: 404 });

  const body = (await request.json().catch(() => null)) as { admin?: unknown; resetPassword?: unknown } | null;
  const supabase = getSupabaseServerClient();
  const { data: account } = await supabase.from("site_accounts").select("name, role, session_version").eq("id", id).maybeSingle();
  if (!account) return NextResponse.json({ error: "Unknown account." }, { status: 404 });

  const patch: Record<string, unknown> = { session_version: (account.session_version as number) + 1 };
  let password: string | null = null;
  if (typeof body?.admin === "boolean") patch.role = body.admin ? "admin" : "user";
  if (body?.resetPassword === true) {
    password = generatePassword();
    patch.password_hash = await hashPassword(password);
  }
  if (!("role" in patch) && !password) return NextResponse.json({ error: "Nothing to change." }, { status: 400 });

  const { error } = await supabase.from("site_accounts").update(patch).eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  await logAdminAction({
    actor: actorName(auth.viewer),
    action: password ? "account-password-reset" : "account-role-changed",
    before: { name: account.name, role: account.role },
    after: { name: account.name, role: patch.role ?? account.role },
  });
  return NextResponse.json({ ok: true, role: patch.role ?? account.role, password }, { headers: { "Cache-Control": "private, no-store" } });
}

/** DELETE - removes the account; anyone signed in with it is signed out. Owner only. */
export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireViewer(request, "owner");
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "Unknown account." }, { status: 404 });

  const { data, error } = await getSupabaseServerClient().from("site_accounts").delete().eq("id", id).select("name, role");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: "Unknown account." }, { status: 404 });
  await logAdminAction({ actor: actorName(auth.viewer), action: "account-deleted", before: data[0] });
  return NextResponse.json({ ok: true });
}
