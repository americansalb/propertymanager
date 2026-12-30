import Link from "next/link";
import { requireOrg } from "@/lib/authz";
import { keepChargesCurrent } from "@/lib/services/charges";
import { listTenants, tenantTitle, type TenantRow } from "@/lib/services/tenants";
import { formatCents } from "@/lib/money";
import { formatShortDate } from "@/lib/leases";
import { Button, ListCard, ListHeading, PersonRow } from "@/components/ui";

export const metadata = { title: "Tenants" };

/** The one thing to know about a tenant, in a few words. */
function standing(r: TenantRow): { note: string; tone: "copper" | "patina" | "stone"; value?: string } {
  if (r.names.length === 0) return { note: "Invited", tone: "stone" };
  if (r.leaseStatus === "DRAFT") return { note: "Lease not finished", tone: "copper" };
  if (r.balanceCents > 0 && r.pendingCents >= r.balanceCents) {
    return { value: formatCents(r.balanceCents), note: "On its way", tone: "stone" };
  }
  if (r.pastDueCents > 0) {
    return {
      value: formatCents(r.pastDueCents),
      note: `${r.daysLate} ${r.daysLate === 1 ? "day" : "days"} late`,
      tone: "copper",
    };
  }
  if (r.balanceCents > 0) {
    return {
      value: formatCents(r.balanceCents),
      note: r.nextDueDate ? `Due ${formatShortDate(r.nextDueDate)}` : "Due",
      tone: "stone",
    };
  }
  return { note: "Paid up", tone: "patina" };
}

function TenantRowLink({ r }: { r: TenantRow }) {
  const s = standing(r);
  return (
    <PersonRow
      href={`/landlord/tenants/${r.leaseId}`}
      name={tenantTitle(r)}
      sub={r.messageWaiting ? `${r.place} · wrote to you` : r.place}
      value={s.value}
      pill={s.note}
      tone={s.tone}
    />
  );
}

export default async function LandlordTenants() {
  const session = await requireOrg("/landlord/tenants");
  const ctx = { userId: session.userId, orgId: session.orgId };
  await keepChargesCurrent({ orgId: session.orgId });
  const { current, past } = await listTenants(ctx);

  const living = current.filter((r) => r.names.length > 0);
  const behind = current.filter((r) => r.pastDueCents > 0 && r.pendingCents < r.balanceCents).length;
  const owing = current.some((r) => r.balanceCents > 0);
  // The title is the answer to "is everyone paid up?".
  const headline =
    current.length === 0
      ? "No tenants yet"
      : behind > 0
        ? `${behind} of ${living.length} ${living.length === 1 ? "tenant is" : "tenants are"} behind`
        : living.length === 0
          ? "Waiting on your invite"
          : owing
            ? "Nobody is behind"
            : living.length === 1
            ? "Your tenant is paid up"
            : `All ${living.length} tenants are paid up`;

  return (
    <div className="mx-auto max-w-3xl">
      <p className="text-sm text-stone-500">Tenants</p>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight text-stone-900">{headline}</h1>
        {current.length > 0 && (
          <Button href="/landlord/tenants/new" variant="secondary" size="sm">
            Add a tenant
          </Button>
        )}
      </div>

      {current.length === 0 ? (
        <section className="mt-5 rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
          <p className="text-stone-700">
            Add the person who lives in one of your homes. They get a link to see their lease, pay
            rent and report problems.
          </p>
          <div className="mt-4">
            <Button href="/landlord/tenants/new" variant="accent">
              Add a tenant
            </Button>
          </div>
        </section>
      ) : (
        <div className="mt-5">
          <ListCard>
            {current.map((r) => (
              <li key={r.leaseId}>
                <TenantRowLink r={r} />
              </li>
            ))}
          </ListCard>
        </div>
      )}

      {past.length > 0 && (
        <>
          <ListHeading>Moved out, still owe</ListHeading>
          <ListCard>
            {past.map((r) => (
              <li key={r.leaseId}>
                <TenantRowLink r={r} />
              </li>
            ))}
          </ListCard>
        </>
      )}

      {living.length > 0 && (
        <p className="mt-5 text-sm text-stone-600">
          <Link href="/landlord/messages" className="font-medium text-patina underline">
            See all messages
          </Link>
        </p>
      )}
    </div>
  );
}
