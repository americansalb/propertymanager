import { redirect } from "next/navigation";
import { requireRole } from "@/lib/authz";
import { getTenantHome } from "@/lib/services/tenant";
import { keepChargesCurrent } from "@/lib/services/charges";
import { tenantPayable } from "@/lib/services/rent";
import { getTenantPayOptions } from "@/lib/services/pay-settings";
import { unitTitle } from "@/lib/units";
import { BackLink } from "@/components/ui";
import { PayRentFlow } from "@/components/tenant/pay-rent-flow";

export const metadata = { title: "Pay rent" };

export default async function PayRentPage() {
  const session = await requireRole("TENANT", "/tenant/payments/pay");
  const home = await getTenantHome(session.userId);
  if (!home || home.leaseStatus !== "ACTIVE") redirect("/tenant/payments");

  await keepChargesCurrent({ leaseId: home.leaseId });
  const [payable, options] = await Promise.all([
    tenantPayable(home.leaseId),
    getTenantPayOptions(home.orgId),
  ]);
  // Nothing to pay, or no way to pay it here: the Rent page says so.
  if (payable.payableCents === 0 || options.ways.length === 0) redirect("/tenant/payments");

  const where = home.unitNumber.toLowerCase() === "main" ? home.property.address1 : unitTitle(home.unitNumber);

  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/tenant/payments">Rent</BackLink>
      <section className="mx-auto mt-3 max-w-xl rounded-3xl border border-stone-200 bg-white p-5 sm:p-8">
        <PayRentFlow
          orgName={options.orgName}
          payableCents={payable.payableCents}
          memo={`Rent, ${where}`}
          ways={options.ways}
          zelleContact={options.zelleContact}
          zelleName={options.zelleName}
          checkPayableTo={options.checkPayableTo}
          checkDeliverTo={options.checkDeliverTo}
          otherPayLabel={options.otherPayLabel}
          otherPayDetails={options.otherPayDetails}
          bankFeePaidBy={options.bankFeePaidBy}
        />
      </section>
    </div>
  );
}
