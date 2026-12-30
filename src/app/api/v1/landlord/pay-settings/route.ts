import { NextResponse } from "next/server";
import { handleServiceError, requireOrgApi } from "@/lib/authz/api";
import { paySettingsSchema } from "@/lib/validation/pay-settings";
import { updatePaySettings } from "@/lib/services/pay-settings";

/** Change how tenants pay this owner, one field at a time. */
export async function PATCH(req: Request) {
  const auth = await requireOrgApi();
  if (!auth.ok) return auth.res;
  const parsed = paySettingsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Check what you entered." },
      { status: 400 },
    );
  }
  try {
    await updatePaySettings(auth.ctx, parsed.data);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return handleServiceError(e);
  }
}
