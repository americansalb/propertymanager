import { NextResponse } from "next/server";
import { getSession } from "@/lib/authz";

/** API-route guard for tenants (JSON, no redirects). */
export async function requireTenantApi(): Promise<
  { ok: true; userId: string } | { ok: false; res: NextResponse }
> {
  const session = await getSession();
  if (!session) {
    return { ok: false, res: NextResponse.json({ error: "Sign in to continue." }, { status: 401 }) };
  }
  if (!session.roles.includes("TENANT")) {
    return { ok: false, res: NextResponse.json({ error: "Tenants only." }, { status: 403 }) };
  }
  return { ok: true, userId: session.userId };
}
