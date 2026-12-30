import { requireOrg } from "@/lib/authz";
import { getPaySettings } from "@/lib/services/pay-settings";
import { wayLabel } from "@/lib/pay-ways";
import { BackLink } from "@/components/ui";
import { PayWaysEditor } from "@/components/landlord/pay-ways-editor";

export const metadata = { title: "How tenants pay you" };

export default async function PayWaysPage() {
  const session = await requireOrg("/landlord/rent/ways");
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
  const names = settings.ways.map((w) => wayLabel(w, fields));

  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/landlord/rent">Rent</BackLink>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight text-stone-900">
        How tenants pay you
      </h1>
      <p className="mt-1 text-stone-600">
        {names.length === 0
          ? "Your tenants cannot pay from their Rent page yet. Set up one way and they can."
          : `Your tenants can pay by ${
              names.length === 1
                ? names[0]
                : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`
            }. They tell you when they have sent it, and you confirm it arrived.`}
      </p>
      <PayWaysEditor settings={fields} />
    </div>
  );
}
