/**
 * Charges service: generate recurring rent and late fees (idempotently, run by
 * the worker tick or a rent page) and read a tenant's balance. The money math lives in the pure core (src/lib/charges.ts).
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { applyCredits } from "@/lib/services/rent";
import {
  rentChargeForPeriod,
  upcomingRentCharge,
  coveredByPending,
  shownBeforeLate,
  lateFeeForRent,
  summarizeBilling,
  chargeOpenCents,
  isOverdue,
  type LeaseForBilling,
  type ChargeView,
  type ChargeSpec,
  type PendingMoney,
} from "@/lib/charges";

/** Narrow a generator to one owner or one lease (a page load); empty = everyone (the tick). */
export type BillingScope = { orgId?: string; leaseId?: string };

const UNIQUE_VIOLATION = "P2002";

const LEASE_BILLING_SELECT = {
  id: true,
  orgId: true,
  status: true,
  startDate: true,
  endDate: true,
  monthlyRentCents: true,
  rentDueDay: true,
  lateFeeCents: true,
  lateFeeGraceDays: true,
} as const;

async function createChargeIfNew(args: {
  leaseId: string;
  orgId: string;
  type: "RENT" | "LATE_FEE";
  spec: ChargeSpec;
}): Promise<boolean> {
  // Check first so the common "already generated this period" path on every
  // tick does not log a unique-violation; the catch stays as a race backstop.
  const existing = await prisma.charge.findFirst({
    where: { leaseId: args.leaseId, type: args.type, periodKey: args.spec.periodKey },
    select: { id: true },
  });
  if (existing) return false;
  try {
    await prisma.charge.create({
      data: {
        leaseId: args.leaseId,
        orgId: args.orgId,
        type: args.type,
        periodKey: args.spec.periodKey,
        amountCents: args.spec.amountCents,
        description: args.spec.description,
        dueDate: args.spec.dueDate,
      },
    });
    return true;
  } catch (e) {
    // The (leaseId, type, periodKey) unique means the charge already exists.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === UNIQUE_VIOLATION) return false;
    throw e;
  }
}

/**
 * Generate RENT charges for every active lease: this month's, and next
 * month's once it is close enough to pay early. Idempotent.
 */
export async function generateRentCharges(
  asOf: Date = new Date(),
  scope: BillingScope = {},
): Promise<number> {
  const leases = await prisma.lease.findMany({
    where: {
      status: "ACTIVE",
      ...(scope.orgId ? { orgId: scope.orgId } : {}),
      ...(scope.leaseId ? { id: scope.leaseId } : {}),
    },
    select: LEASE_BILLING_SELECT,
  });
  let created = 0;
  for (const lease of leases) {
    const specs = [
      rentChargeForPeriod(lease as LeaseForBilling, asOf),
      upcomingRentCharge(lease as LeaseForBilling, asOf),
    ];
    for (const spec of specs) {
      if (!spec) continue;
      if (await createChargeIfNew({ leaseId: lease.id, orgId: lease.orgId, type: "RENT", spec })) {
        created++;
      }
    }
  }
  return created;
}

/**
 * Add a LATE_FEE for each still-open overdue RENT charge past its grace.
 * Rent covered by money already on its way (a bank payment clearing, or a
 * payment the tenant said they sent) is left alone. Idempotent.
 */
export async function applyLateFees(
  asOf: Date = new Date(),
  scope: BillingScope = {},
): Promise<number> {
  const rents = await prisma.charge.findMany({
    where: {
      type: "RENT",
      status: { not: "VOID" },
      dueDate: { lt: asOf },
      ...(scope.orgId ? { orgId: scope.orgId } : {}),
      ...(scope.leaseId ? { leaseId: scope.leaseId } : {}),
    },
    select: {
      leaseId: true,
      orgId: true,
      periodKey: true,
      status: true,
      amountCents: true,
      amountPaidCents: true,
      dueDate: true,
      createdAt: true,
      lease: { select: { lateFeeCents: true, lateFeeGraceDays: true } },
    },
  });
  const due = rents
    .filter((rent) => shownBeforeLate(rent, rent.lease.lateFeeGraceDays))
    .map((rent) => ({ rent, fee: lateFeeForRent(rent as ChargeView, rent.lease, asOf) }))
    .filter((x): x is { rent: (typeof rents)[number]; fee: ChargeSpec } => x.fee != null);
  if (due.length === 0) return 0;

  const onItsWay = await prisma.payment.findMany({
    where: { leaseId: { in: [...new Set(due.map((x) => x.rent.leaseId))] }, status: "PROCESSING" },
    select: { leaseId: true, amountCents: true, paidAt: true, createdAt: true },
  });
  const pendingByLease = new Map<string, PendingMoney[]>();
  for (const p of onItsWay) {
    if (!p.leaseId) continue;
    const list = pendingByLease.get(p.leaseId) ?? [];
    list.push({ amountCents: p.amountCents, startedOn: p.paidAt ?? p.createdAt });
    pendingByLease.set(p.leaseId, list);
  }

  let created = 0;
  for (const { rent, fee } of due) {
    const pending = pendingByLease.get(rent.leaseId) ?? [];
    if (coveredByPending(rent as ChargeView, rent.lease.lateFeeGraceDays, pending)) continue;
    if (await createChargeIfNew({ leaseId: rent.leaseId, orgId: rent.orgId, type: "LATE_FEE", spec: fee })) {
      created++;
    }
  }
  return created;
}

/**
 * Bring charges up to date for one owner or one lease. The tick does this
 * for everyone; rent pages call it too, so what is owed is right even when
 * the tick has not run yet.
 */
export async function keepChargesCurrent(scope: BillingScope, asOf: Date = new Date()): Promise<void> {
  await generateRentCharges(asOf, scope);
  // Money already here goes on the new rent before anything is called late.
  await applyCredits(scope);
  await applyLateFees(asOf, scope);
}

export type TenantBilling = {
  summary: ReturnType<typeof summarizeBilling>;
  charges: Array<{
    id: string;
    type: string;
    description: string;
    openCents: number;
    dueDate: Date;
    overdue: boolean;
  }>;
};

/**
 * A tenant's open charges for the portal. leaseId comes from the authed
 * tenant's own home, so it is already theirs.
 */
export async function getTenantBilling(leaseId: string, asOf: Date = new Date()): Promise<TenantBilling> {
  const rows = await prisma.charge.findMany({
    where: { leaseId, status: { not: "VOID" } },
    orderBy: { dueDate: "asc" },
    select: {
      id: true,
      type: true,
      status: true,
      description: true,
      amountCents: true,
      amountPaidCents: true,
      dueDate: true,
      periodKey: true,
    },
  });
  const summary = summarizeBilling(rows as ChargeView[], asOf);
  const charges = rows
    .filter((c) => chargeOpenCents(c) > 0)
    .map((c) => ({
      id: c.id,
      type: c.type,
      description: c.description,
      openCents: chargeOpenCents(c),
      dueDate: c.dueDate,
      overdue: isOverdue(c as ChargeView, asOf),
    }));
  return { summary, charges };
}
