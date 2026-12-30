import { requireOrg } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { getPaySettings } from "@/lib/services/pay-settings";
import { refreshBankAccount } from "@/lib/services/bank-pay";
import { listWays, offeredWays } from "@/lib/pay-ways";
import { BackLink } from "@/components/ui";
import { PayWaysEditor } from "@/components/landlord/pay-ways-editor";
import { BankCard } from "@/components/landlord/bank-card";

export const metadata = { title: "How tenants pay you" };

type Props = { searchParams: Promise<{ bank?: string }> };

export default async function PayWaysPage({ searchParams }: Props) {
  const session = await requireOrg("/landlord/rent/ways");
  // Back from the payout setup: ask how it went before drawing the page.
  if ((await searchParams).bank) await refreshBankAccount(session.orgId);
  const settings = await getPaySettings({ userId: session.userId, orgId: session.orgId });
  const fields = {
    zelleContact: settings.zelleContact,
    zelleName: settings.zelleName,
    checkPayableTo: settings.checkPayableTo,
    checkDeliverTo: settings.checkDeliverTo,
    otherPayLabel: settings.otherPayLabel,
    otherPayDetails: settings.otherPayDetails,
    bankFeePaidBy: settings.bankFeePaidBy,
  };
  const sendWays = settings.ways.some((w) => w !== "bank");
  // A real rent of theirs makes the fee easy to picture.
  const lease = settings.bank.available
    ? await prisma.lease.findFirst({
        where: { orgId: session.orgId, status: "ACTIVE" },
        orderBy: { startDate: "desc" },
        select: { monthlyRentCents: true },
      })
    : null;

  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/landlord/rent">Rent</BackLink>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight text-stone-900">
        How tenants pay you
      </h1>
      <p className="mt-1 text-stone-600">
        {settings.ways.length === 0
          ? "Your tenants cannot pay from their Rent page yet. Set up one way and they can."
          : `Your tenants can pay by ${listWays(settings.ways, fields)}.${
              sendWays ? " When they send money themselves, they tell you and you confirm it arrived." : ""
            }`}
      </p>
      <PayWaysEditor settings={fields}>
        {settings.bank.available && (
          <BankCard
            started={settings.bank.started}
            ready={settings.bank.ready}
            feePaidBy={settings.bankFeePaidBy}
            hasFreeWay={offeredWays(fields, false).length > 0}
            exampleCents={lease?.monthlyRentCents ?? 150_000}
          />
        )}
      </PayWaysEditor>
    </div>
  );
}
