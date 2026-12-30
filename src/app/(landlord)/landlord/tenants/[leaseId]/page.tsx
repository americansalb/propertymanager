import { notFound } from "next/navigation";
import { requireOrg } from "@/lib/authz";
import { NotFoundError } from "@/lib/authz/api";
import { keepChargesCurrent } from "@/lib/services/charges";
import { getLeaseRent } from "@/lib/services/rent";
import { getTenantDetail, tenantTitle } from "@/lib/services/tenants";
import { formatCents } from "@/lib/money";
import { formatLeaseDate, ordinal } from "@/lib/leases";
import {
  Avatar,
  BackLink,
  FactLine,
  Facts,
  ListCard,
  ListHeading,
  Pill,
  RowLink,
} from "@/components/ui";
import { RentPanel, type RentView } from "@/components/landlord/rent-panel";

export const metadata = { title: "Tenant" };

export default async function TenantPage({ params }: { params: Promise<{ leaseId: string }> }) {
  const session = await requireOrg("/landlord/tenants");
  const ctx = { userId: session.userId, orgId: session.orgId };
  const { leaseId } = await params;

  let detail;
  try {
    await keepChargesCurrent({ leaseId });
    detail = await getTenantDetail(ctx, leaseId);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  const { row, people, lease, lastMessage } = detail;
  const unitHref = `/landlord/properties/${row.propertyId}/units/${row.unitId}`;
  const joined = people.length > 0;
  const billed = lease.status === "ACTIVE" || row.balanceCents > 0;

  const rent = billed ? await getLeaseRent(ctx, leaseId) : null;
  const rentView: RentView | null = rent
    ? {
        leaseId: rent.leaseId,
        balanceCents: rent.balanceCents,
        pastDueCents: rent.pastDueCents,
        charges: rent.charges.map((c) => ({ ...c, dueDate: c.dueDate.toISOString() })),
        pending: rent.pending.map((p) => ({ ...p, startedOn: p.startedOn.toISOString() })),
        payments: rent.payments.map((p) => ({ ...p, paidAt: p.paidAt?.toISOString() ?? null })),
      }
    : null;

  const moved = lease.status === "ENDED" || lease.status === "TERMINATED";

  return (
    <div className="mx-auto max-w-3xl">
      <BackLink href="/landlord/tenants">Tenants</BackLink>
      <div className="mt-3 flex items-center gap-4">
        <Avatar name={tenantTitle(row)} size="lg" />
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold tracking-tight text-stone-900">
            {tenantTitle(row)}
          </h1>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-stone-600">
            {row.place}
            {moved && <Pill>Moved out</Pill>}
          </p>
        </div>
      </div>

      {/* The answer first: what they owe, and the way to write a payment down. */}
      {rentView ? (
        <section id="rent" className="mt-5 scroll-mt-20 rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
          <RentPanel rent={rentView} tenantFirstName={people[0]?.name.split(" ")[0] ?? null} />
        </section>
      ) : (
        <section className="mt-5 rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
          <p className="flex items-center gap-2 text-sm font-semibold text-copper-deep">
            <span className="h-2 w-2 rounded-full bg-copper" />
            {joined ? "The lease is not finished" : "Waiting for them to join"}
          </p>
          <p className="mt-1 text-stone-700">
            {joined
              ? "Rent starts counting once the lease is active."
              : `We sent a link to ${row.invitedEmails.join(" and ")}. Rent starts counting the moment they accept.`}
          </p>
        </section>
      )}

      <div className="mt-5">
        <ListCard>
          {joined && (
            <li>
              <RowLink
                href={`/landlord/messages/${leaseId}`}
                title="Messages"
                sub={
                  lastMessage
                    ? `${lastMessage.fromTenant ? "" : "You: "}${lastMessage.body}`
                    : "Nothing yet. Say hello."
                }
                note={row.messageWaiting ? "Wrote to you" : undefined}
                tone={row.messageWaiting ? "copper" : "stone"}
              />
            </li>
          )}
          <li>
            <RowLink
              href={unitHref}
              title="Lease and home"
              sub={
                joined
                  ? "Change the rent, the dates, or what they can see."
                  : "Send the invite again, or change the terms."
              }
            />
          </li>
        </ListCard>
      </div>

      {joined && (
        <>
          <ListHeading>Reach them</ListHeading>
          <section className="rounded-2xl border border-stone-200 bg-white px-5 py-1 sm:px-6">
            <Facts>
              {people.map((p) => (
                <div key={p.email} className="divide-y divide-stone-100">
                  {people.length > 1 && <FactLine label="Name">{p.name}</FactLine>}
                  <FactLine label="Email">
                    <a href={`mailto:${p.email}`} className="text-patina underline underline-offset-4">
                      {p.email}
                    </a>
                  </FactLine>
                  {p.phone && (
                    <FactLine label="Phone">
                      <a href={`tel:${p.phone}`} className="text-patina underline underline-offset-4">
                        {p.phone}
                      </a>
                    </FactLine>
                  )}
                </div>
              ))}
            </Facts>
          </section>
        </>
      )}

      <ListHeading>Lease</ListHeading>
      <section className="rounded-2xl border border-stone-200 bg-white px-5 py-1 sm:px-6">
        <Facts>
          <FactLine label="Rent">{formatCents(lease.monthlyRentCents)} a month</FactLine>
          <FactLine label="Due">The {ordinal(lease.rentDueDay)} of each month</FactLine>
          {lease.lateFeeCents > 0 && (
            <FactLine label="Late fee">
              {formatCents(lease.lateFeeCents)}, after {lease.lateFeeGraceDays}{" "}
              {lease.lateFeeGraceDays === 1 ? "day" : "days"}
            </FactLine>
          )}
          <FactLine label="Started">{formatLeaseDate(lease.startDate)}</FactLine>
          <FactLine label="Ends">
            {lease.endDate ? formatLeaseDate(lease.endDate) : "Month to month"}
          </FactLine>
          {lease.securityDepositCents > 0 && (
            <FactLine label="Deposit held">{formatCents(lease.securityDepositCents)}</FactLine>
          )}
        </Facts>
      </section>
    </div>
  );
}
