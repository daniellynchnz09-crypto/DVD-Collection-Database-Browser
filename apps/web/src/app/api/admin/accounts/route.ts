import { NextResponse } from "next/server";
import { logAdminAction } from "@/lib/admin/auditLog";
import { generatePassword, hashPassword } from "@/lib/auth/passwords";
import { actorName, ownerSignInName, requireViewer } from "@/lib/auth/session";
import { getSupabaseServerClient } from "@/lib/supabaseServer";

const ACCOUNT_COLUMNS = "id, name, role, created_at, last_sign_in_at";

/** GET - every account (owner only). Password hashes are never selected. */
export async function GET(request: Request) {
  const auth = await requireViewer(request, "owner");
  if ("response" in auth) return auth.response;
  const { data, error } = await getSupabaseServerClient()
    .from("site_accounts")
    .select(ACCOUNT_COLUMNS)
    .order("name");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ accounts: data ?? [] }, { headers: { "Cache-Control": "private, no-store" } });
}

/**
 * POST { name, admin } - creates an account (owner only) with a generated password, returned
 * once in this response for the owner to pass on. It's stored only as a hash.
 */
export async function POST(request: Request) {
  const auth = await requireViewer(request, "owner");
  if ("response" in auth) return auth.response;

  const body = (await request.json().catch(() => null)) as { name?: unknown; admin?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  if (name.length < 1 || name.length > 40) {
    return NextResponse.json({ error: "Give the account a name (up to 40 characters)." }, { status: 400 });
  }
  if (name.toLowerCase() === ownerSignInName()) {
    return NextResponse.json({ error: "That name is the owner's sign-in name. Pick another." }, { status: 400 });
  }
  const role = body?.admin === true ? "admin" : "user";
  const password = generatePassword();

  const { data, error } = await getSupabaseServerClient()
    .from("site_accounts")
    .insert({ name, role, password_hash: await hashPassword(password) })
    .select(ACCOUNT_COLUMNS)
    .single();
  if (error) {
    const duplicate = error.code === "23505";
    return NextResponse.json(
      { error: duplicate ? "There's already an account with that name." : error.message },
      { status: duplicate ? 409 : 500 }
    );
  }
  await logAdminAction({ actor: actorName(auth.viewer), action: "account-created", after: { name, role } });
  return NextResponse.json({ account: data, password }, { headers: { "Cache-Control": "private, no-store" } });
}
