import { NextResponse } from "next/server";
import { handleServiceError } from "@/lib/authz/api";
import { requireTenantApi } from "@/lib/authz/tenant-api";
import { bankPaymentSchema } from "@/lib/validation/pay-settings";
import { startBankPayment } from "@/lib/services/bank-pay";

/** A tenant starts a bank payment: returns the bank step to send them to. */
export async function POST(req: Request) {
  const auth = await requireTenantApi();
  if (!auth.ok) return auth.res;
  const parsed = bankPaymentSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Check what you entered." },
      { status: 400 },
    );
  }
  try {
    return NextResponse.json(await startBankPayment(auth.userId, parsed.data), { status: 201 });
  } catch (e) {
    return handleServiceError(e);
  }
}
