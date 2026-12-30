import { NextResponse } from "next/server";
import { handleServiceError, requireOrgApi } from "@/lib/authz/api";
import { dismissReportedPayment } from "@/lib/services/rent";

type Params = { params: Promise<{ id: string }> };

/** The money a tenant said they sent cannot be found: it never counted. */
export async function POST(_req: Request, { params }: Params) {
  const auth = await requireOrgApi();
  if (!auth.ok) return auth.res;
  try {
    return NextResponse.json(await dismissReportedPayment(auth.ctx, (await params).id));
  } catch (e) {
    return handleServiceError(e);
  }
}
