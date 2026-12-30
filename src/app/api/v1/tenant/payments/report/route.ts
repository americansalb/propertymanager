import { NextResponse } from "next/server";
import { handleServiceError } from "@/lib/authz/api";
import { requireTenantApi } from "@/lib/authz/tenant-api";
import { reportPaymentSchema } from "@/lib/validation/pay-settings";
import { reportTenantPayment } from "@/lib/services/rent";

/** "I sent it": a tenant paid by Zelle, check or the owner's own way. */
export async function POST(req: Request) {
  const auth = await requireTenantApi();
  if (!auth.ok) return auth.res;
  const parsed = reportPaymentSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Check what you entered." },
      { status: 400 },
    );
  }
  try {
    return NextResponse.json(await reportTenantPayment(auth.userId, parsed.data), { status: 201 });
  } catch (e) {
    return handleServiceError(e);
  }
}
