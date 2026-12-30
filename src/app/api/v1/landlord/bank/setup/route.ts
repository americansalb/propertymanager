import { NextResponse } from "next/server";
import { handleServiceError, requireOrgApi } from "@/lib/authz/api";
import { startBankSetup } from "@/lib/services/bank-pay";

/** Start or carry on setting up the owner's payout account. */
export async function POST() {
  const auth = await requireOrgApi();
  if (!auth.ok) return auth.res;
  try {
    return NextResponse.json(await startBankSetup(auth.ctx));
  } catch (e) {
    return handleServiceError(e);
  }
}
