import { NextResponse } from "next/server";
import { getViewer } from "@/lib/auth/session";

/** GET - who this browser is signed in as ({ viewer: null } when signed out). Never cached. */
export async function GET() {
  const viewer = await getViewer();
  return NextResponse.json({ viewer }, { headers: { "Cache-Control": "private, no-store" } });
}
