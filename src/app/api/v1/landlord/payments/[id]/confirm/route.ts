import { NextResponse } from "next/server";
import { handleServiceError, requireOrgApi } from "@/lib/authz/api";
import { confirmReportedPayment } from "@/lib/services/rent";

type Params = { params: Promise<{ id: string }> };

/** The money a tenant said they sent arrived: count it. */
export async function POST(_req: Request, { params }: Params) {
  const auth = await requireOrgApi();
  if (!auth.ok) return auth.res;
  try {
    return NextResponse.json(await confirmReportedPayment(auth.ctx, (await params).id));
  } catch (e) {
    return handleServiceError(e);
  }
}
