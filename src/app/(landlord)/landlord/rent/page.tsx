import { requireOrg } from "@/lib/authz";
import { keepChargesCurrent } from "@/lib/services/charges";
import { getRentOverview, tenantTitle, type MoneyLine } from "@/lib/services/tenants";
import { getPaySettings } from "@/lib/services/pay-settings";
import { wayLabel } from "@/lib/pay-ways";
import { formatCents } from "@/lib/money";
import { formatShortDate } from "@/lib/leases";
import {
  Avatar,
  Button,
  Hero,
  HeroNote,
  HeroProgress,
  ListCard,
  ListHeading,
  PersonRow,
  RowLink,
} from "@/components/ui";
import { ArrivedButtons } from "@/components/landlord/arrived-buttons";

export const metadata = { title: "Rent" };

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

function MoneyRow({ line, note }: { line: MoneyLine; note: string }) {
  return (
    <li>
      <PersonRow
        href={`/landlord/tenants/${line.leaseId}`}
        name={line.who}
        sub={`${line.method} · ${note} ${formatShortDate(line.on)}`}
        value={formatCents(line.amountCents)}
      />
    </li>
  );
}

export default async function LandlordRent() {
  const session = await requireOrg("/landlord/rent");
  const ctx = { userId: session.userId, orgId: session.orgId };
  // What is owed has to be right even if the background tick has not run.
  await keepChargesCurrent({ orgId: session.orgId });
  const [rent, settings] = await Promise.all([getRentOverview(ctx), getPaySettings(ctx)]);

  const nobody = rent.payingTenants === 0 && rent.late.length === 0 && rent.due.length === 0;
  const confirmCount = rent.toConfirm.length;

  const owedCents = rent.lateCents + rent.dueCents;
  // Late, and nothing on its way to cover it: the ones worth chasing.
  const behind = rent.late.filter((r) => r.pendingCents < r.balanceCents).length;
  // The title is the answer to "has everyone paid?".
  const headline = nobody
    ? "No rent to collect yet"
    : confirmCount > 0
      ? `${confirmCount} ${plural(confirmCount, "payment", "payments")} to confirm`
      : behind > 0
        ? `${behind} ${plural(behind, "tenant is", "tenants are")} behind`
        : rent.lateCents > 0
          ? "Late rent is on its way"
          : owedCents > 0
          ? "Nothing is late"
          : "All rent is in";

  const wayNames = settings.ways.map((w) => wayLabel(w, settings));

  return (
    <div className="mx-auto max-w-3xl">
      <p className="text-sm text-stone-500">Rent</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight text-stone-900">{headline}</h1>

      {nobody ? (
        <section className="mt-5 rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
          <p className="text-stone-700">
            Once a tenant is on a lease, their rent shows up here each month.
          </p>
          <div className="mt-4">
            <Button href="/landlord/tenants/new" variant="accent">
              Add a tenant
            </Button>
          </div>
        </section>
      ) : (
        <Hero label="In this month" value={formatCents(rent.monthInCents)}>
          {rent.lateCents > 0 ? (
            <HeroNote tone="needs">{formatCents(rent.lateCents)} is late</HeroNote>
          ) : owedCents > 0 ? (
            <HeroNote>{formatCents(owedCents)} is due, none of it late</HeroNote>
          ) : (
            <HeroNote>Everyone is paid up</HeroNote>
          )}
          <HeroProgress
            inCents={rent.monthInCents}
            owedCents={owedCents}
            inLabel="Came in"
            owedLabel="Still owed"
          />
        </Hero>
      )}

      {confirmCount > 0 && (
        <div id="confirm" className="scroll-mt-20">
          <ListHeading>Did these arrive?</ListHeading>
          <ListCard>
            {rent.toConfirm.map((p) => (
              <li key={p.paymentId} className="py-4">
                <div className="flex items-center gap-3">
                  <Avatar name={p.who} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-semibold text-stone-900">{p.who}</p>
                    <p className="text-sm text-stone-500">
                      {p.method}, sent {formatShortDate(p.on)}
                    </p>
                  </div>
                  <p className="shrink-0 text-lg font-semibold tabular-nums text-stone-900">
                    {formatCents(p.amountCents)}
                  </p>
                </div>
                <div className="mt-3 sm:pl-14">
                  <ArrivedButtons paymentId={p.paymentId} />
                </div>
              </li>
            ))}
          </ListCard>
        </div>
      )}

      {rent.late.length > 0 && (
        <>
          <ListHeading>Late</ListHeading>
          <ListCard>
            {rent.late.map((r) => {
              const covered = r.pendingCents >= r.balanceCents;
              return (
                <li key={r.leaseId}>
                  <PersonRow
                    href={`/landlord/tenants/${r.leaseId}`}
                    name={tenantTitle(r)}
                    sub={r.place}
                    value={formatCents(r.pastDueCents)}
                    pill={covered ? "On its way" : `${r.daysLate} ${plural(r.daysLate, "day", "days")} late`}
                    tone={covered ? "stone" : "copper"}
                  />
                </li>
              );
            })}
          </ListCard>
        </>
      )}

      {rent.due.length > 0 && (
        <>
          <ListHeading>Due</ListHeading>
          <ListCard>
            {rent.due.map((r) => (
              <li key={r.leaseId}>
                <PersonRow
                  href={`/landlord/tenants/${r.leaseId}`}
                  name={tenantTitle(r)}
                  sub={r.place}
                  value={formatCents(r.balanceCents)}
                  pill={
                    r.pendingCents >= r.balanceCents
                      ? "On its way"
                      : r.nextDueDate
                        ? `Due ${formatShortDate(r.nextDueDate)}`
                        : undefined
                  }
                />
              </li>
            ))}
          </ListCard>
        </>
      )}

      {rent.clearing.length > 0 && (
        <>
          <ListHeading>On its way from their bank</ListHeading>
          <ListCard>
            {rent.clearing.map((p) => (
              <MoneyRow key={p.paymentId} line={p} note="started" />
            ))}
          </ListCard>
          <p className="mt-2 px-1 text-sm text-stone-500">
            Bank payments take about four business days to reach your account.
          </p>
        </>
      )}

      {rent.received.length > 0 && (
        <>
          <ListHeading>Came in</ListHeading>
          <ListCard>
            {rent.received.map((p) => (
              <MoneyRow key={p.paymentId} line={p} note="received" />
            ))}
          </ListCard>
        </>
      )}

      {!nobody && (
        <>
          <ListHeading>Getting paid</ListHeading>
          <ListCard>
            <li>
              <RowLink
                href="/landlord/rent/ways"
                title="How tenants pay you"
                sub={
                  wayNames.length > 0
                    ? wayNames.join(", ")
                    : "Add your Zelle or where a check goes, and they can pay from their Rent page."
                }
                note={wayNames.length === 0 ? "Not set up" : undefined}
                tone={wayNames.length === 0 ? "copper" : "stone"}
              />
            </li>
          </ListCard>
        </>
      )}
    </div>
  );
}
