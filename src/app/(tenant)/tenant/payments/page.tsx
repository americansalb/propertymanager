import Link from "next/link";
import { requireRole } from "@/lib/authz";
import { getTenantHome } from "@/lib/services/tenant";
import { getTenantBilling, keepChargesCurrent } from "@/lib/services/charges";
import { getTenantPayments, getTenantPending } from "@/lib/services/rent";
import { getTenantPayOptions } from "@/lib/services/pay-settings";
import { noteBankReturn } from "@/lib/services/bank-pay";
import { listWays, payableCents } from "@/lib/pay-ways";
import { formatCents } from "@/lib/money";
import { formatLeaseDate, formatShortDate } from "@/lib/leases";
import { Hero, HeroNote, ListCard, ListHeading, Pill, heroButtonCls } from "@/components/ui";
import { PayWayMark } from "@/components/pay-way-mark";
import { TakeBackButton } from "@/components/tenant/take-back-button";

export const metadata = { title: "Rent" };

type Props = { searchParams: Promise<{ bank?: string }> };

export default async function TenantPayments({ searchParams }: Props) {
  const session = await requireRole("TENANT", "/tenant/payments");
  // Back from the bank step: show the payment on its way straight away.
  const { bank } = await searchParams;
  if (bank) await noteBankReturn(session.userId, bank);
  const home = await getTenantHome(session.userId);
  const ended = home ? home.leaseStatus === "ENDED" || home.leaseStatus === "TERMINATED" : false;
  const active = home?.leaseStatus === "ACTIVE";
  if (home && active) await keepChargesCurrent({ leaseId: home.leaseId });

  const billing = home && !ended ? await getTenantBilling(home.leaseId) : null;
  const [paid, pending, options] = home
    ? await Promise.all([
        getTenantPayments(home.leaseId),
        getTenantPending(home.leaseId),
        getTenantPayOptions(home.orgId),
      ])
    : [[], [], null];

  const balance = billing?.summary.balanceCents ?? 0;
  const pastDue = billing?.summary.pastDueCents ?? 0;
  const onItsWay = pending.reduce((s, p) => s + p.amountCents, 0);
  const left = payableCents(balance, onItsWay);
  const canPay = active && left > 0 && (options?.ways.length ?? 0) > 0;

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-3xl font-semibold tracking-tight text-stone-900">Rent</h1>

      {!home ? (
        <section className="mt-5 rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
          <p className="text-stone-700">
            Your home is not connected yet. Open the invite link your landlord sent you.
          </p>
        </section>
      ) : !billing ? (
        <section className="mt-5 rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
          <p className="text-xl font-semibold tracking-tight text-stone-900">Nothing is due</p>
          <p className="mt-1 text-stone-600">
            When {home.orgName} adds rent or another charge, it shows up here with its due date.
          </p>
        </section>
      ) : (
        <>
          {/* The answer first: what they owe, and the one way forward. */}
          <Hero
            label={balance > 0 ? "You owe" : "You owe nothing right now"}
            value={formatCents(balance)}
          >
            {balance > 0 && left === 0 ? (
              <HeroNote>All of it is on its way</HeroNote>
            ) : pastDue > 0 ? (
              <HeroNote tone="needs">{formatCents(pastDue)} of it is past due</HeroNote>
            ) : balance === 0 ? (
              <HeroNote>All paid up</HeroNote>
            ) : billing.summary.nextDueDate ? (
              <HeroNote>Due {formatLeaseDate(billing.summary.nextDueDate)}</HeroNote>
            ) : null}

            {canPay ? (
              <div className="mt-6">
                <Link href="/tenant/payments/pay" className={heroButtonCls}>
                  {left < balance ? `Pay the other ${formatCents(left)}` : "Pay rent"}
                </Link>
                <p className="mt-3 text-sm text-white/70">
                  {home.orgName} takes {options ? listWays(options.ways, options) : ""}.
                </p>
              </div>
            ) : (
              balance > 0 &&
              left > 0 && (
                <p className="mt-5 text-sm text-white/70">
                  Pay {home.orgName} the way you do today. This page keeps track of what is due.
                </p>
              )
            )}
          </Hero>

          {pending.length > 0 && (
            <>
              <ListHeading>On its way</ListHeading>
              <ListCard>
                {pending.map((p) => (
                  <li key={p.id} className="py-4">
                    <div className="flex items-center gap-4">
                      <PayWayMark way={p.kind === "bank" ? "bank" : "other"} tone="plain" />
                      <div className="min-w-0 flex-1">
                        <p className="text-base font-semibold text-stone-900">
                          <span className="tabular-nums">{formatCents(p.amountCents)}</span> by{" "}
                          {p.kind === "bank" ? "bank payment" : p.method}
                        </p>
                        <p className="text-sm text-stone-500">
                          {p.kind === "reported"
                            ? `Sent ${formatShortDate(p.startedOn)}. Waiting for ${home.orgName} to see it.`
                            : `Started ${formatShortDate(p.startedOn)}. About four business days.`}
                        </p>
                      </div>
                    </div>
                    {p.kind === "reported" && (
                      <div className="mt-1 pl-16">
                        <TakeBackButton paymentId={p.id} />
                      </div>
                    )}
                  </li>
                ))}
              </ListCard>
            </>
          )}

          {billing.charges.length > 0 && (
            <>
              <ListHeading>What is due</ListHeading>
              <ListCard>
                {billing.charges.map((c) => (
                  <li key={c.id} className="flex min-h-16 items-center justify-between gap-4 py-3">
                    <span className="min-w-0">
                      <span className="block text-base font-medium text-stone-900">
                        {c.description}
                      </span>
                      <span className="mt-0.5 block text-sm text-stone-500">
                        {c.overdue ? "Was due " : "Due "}
                        {formatLeaseDate(c.dueDate)}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-base font-semibold tabular-nums text-stone-900">
                        {formatCents(c.openCents)}
                      </span>
                      {c.overdue && <Pill tone="copper">Past due</Pill>}
                    </span>
                  </li>
                ))}
              </ListCard>
            </>
          )}

          {paid.length > 0 && (
            <>
              <ListHeading>Paid</ListHeading>
              <ListCard>
                {paid.map((x) => (
                  <li key={x.id} className="flex min-h-14 items-center gap-3 py-3">
                    <span
                      aria-hidden="true"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-patina-tint text-xs font-bold text-patina"
                    >
                      ✓
                    </span>
                    <span className="min-w-0 flex-1 text-[15px] text-stone-700">
                      {x.paidAt ? formatLeaseDate(x.paidAt) : "Recorded"}
                      <span className="text-stone-400"> · </span>
                      {x.method}
                    </span>
                    <span className="shrink-0 font-semibold tabular-nums text-stone-900">
                      {formatCents(x.amountCents)}
                    </span>
                  </li>
                ))}
              </ListCard>
            </>
          )}
        </>
      )}
    </div>
  );
}
