import { NextResponse } from "next/server";
import { handleServiceError } from "@/lib/authz/api";
import { requireTenantApi } from "@/lib/authz/tenant-api";
import { cancelReportedPayment } from "@/lib/services/rent";

type Params = { params: Promise<{ id: string }> };

/** A tenant takes back an "I sent it" their landlord has not answered. */
export async function POST(_req: Request, { params }: Params) {
  const auth = await requireTenantApi();
  if (!auth.ok) return auth.res;
  try {
    return NextResponse.json(await cancelReportedPayment(auth.userId, (await params).id));
  } catch (e) {
    return handleServiceError(e);
  }
}
