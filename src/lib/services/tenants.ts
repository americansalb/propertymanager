/**
 * The owner's tenants and their rent, read across every lease: who lives
 * where, who is paid up, who is behind, and what money is on its way.
 * A "tenant" here is a lease with people on it (or invited to it): the
 * people on one lease pay one rent together.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { NotFoundError, type OrgCtx } from "@/lib/authz/api";
import { daysLate, isOverdue, summarizeBilling, type ChargeView } from "@/lib/charges";
import { paymentWayLabel } from "@/lib/services/rent";
import { placeLabel } from "@/lib/units";

export type TenantRow = {
  leaseId: string;
  leaseStatus: string;
  /** People on the lease. Empty while the only tenant is still invited. */
  names: string[];
  invitedEmails: string[];
  unitId: string;
  propertyId: string;
  place: string;
  monthlyRentCents: number;
  balanceCents: number;
  pastDueCents: number;
  /** Days the oldest open charge is past due (0 when nothing is late). */
  daysLate: number;
  nextDueDate: Date | null;
  /** Money on its way toward the balance. */
  pendingCents: number;
  /** The tenant wrote last: a message is waiting for the owner. */
  messageWaiting: boolean;
};

/** "Maria Lopez", "Maria Lopez and Sam Lee", or the invited email. */
export function tenantTitle(row: Pick<TenantRow, "names" | "invitedEmails">): string {
  const n = row.names;
  if (n.length === 0) return row.invitedEmails[0] ?? "No tenant yet";
  return n.length === 1 ? n[0]! : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;
}

const LEASE_SELECT = {
  id: true,
  status: true,
  monthlyRentCents: true,
  unit: {
    select: { id: true, unitNumber: true, propertyId: true, property: { select: { name: true } } },
  },
  tenants: {
    orderBy: { isPrimary: "desc" },
    select: {
      tenantProfile: {
        select: { userId: true, user: { select: { firstName: true, lastName: true } } },
      },
    },
  },
  charges: {
    where: { status: { in: ["PENDING", "PARTIALLY_PAID"] } },
    select: { type: true, status: true, amountCents: true, amountPaidCents: true, dueDate: true },
  },
  messages: {
    orderBy: { createdAt: "desc" },
    take: 1,
    select: { senderUserId: true },
  },
} satisfies Prisma.LeaseSelect;

export async function listTenants(
  ctx: OrgCtx,
  asOf: Date = new Date(),
): Promise<{ current: TenantRow[]; past: TenantRow[] }> {
  const leases = await prisma.lease.findMany({
    where: { orgId: ctx.orgId },
    orderBy: { createdAt: "asc" },
    select: LEASE_SELECT,
  });
  const ids = leases.map((l) => l.id);
  const [invites, pending] = await Promise.all([
    prisma.invitation.findMany({
      where: { orgId: ctx.orgId, leaseId: { in: ids }, acceptedAt: null },
      orderBy: { createdAt: "desc" },
      select: { leaseId: true, email: true },
    }),
    prisma.payment.groupBy({
      by: ["leaseId"],
      where: { orgId: ctx.orgId, leaseId: { in: ids }, status: "PROCESSING" },
      _sum: { amountCents: true },
    }),
  ]);
  const pendingByLease = new Map(pending.map((p) => [p.leaseId, p._sum.amountCents ?? 0]));

  const rows: TenantRow[] = leases.map((l) => {
    const summary = summarizeBilling(l.charges as ChargeView[], asOf);
    const oldestLate = l.charges
      .filter((c) => isOverdue(c as ChargeView, asOf))
      .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())[0];
    const tenantIds = new Set(l.tenants.map((t) => t.tenantProfile.userId));
    const last = l.messages[0];
    return {
      leaseId: l.id,
      leaseStatus: l.status,
      names: l.tenants.map(
        (t) => `${t.tenantProfile.user.firstName} ${t.tenantProfile.user.lastName}`,
      ),
      invitedEmails: invites.filter((i) => i.leaseId === l.id).map((i) => i.email),
      unitId: l.unit.id,
      propertyId: l.unit.propertyId,
      place: placeLabel(l.unit.unitNumber, l.unit.property.name),
      monthlyRentCents: l.monthlyRentCents,
      balanceCents: summary.balanceCents,
      pastDueCents: summary.pastDueCents,
      daysLate: oldestLate ? daysLate(oldestLate.dueDate, asOf) : 0,
      nextDueDate: summary.nextDueDate,
      pendingCents: pendingByLease.get(l.id) ?? 0,
      messageWaiting: last != null && tenantIds.has(last.senderUserId),
    };
  });

  const hasPeople = (r: TenantRow) => r.names.length > 0 || r.invitedEmails.length > 0;
  const isCurrent = (r: TenantRow) => r.leaseStatus === "ACTIVE" || r.leaseStatus === "DRAFT";
  // The ones who need the owner come first: furthest behind on top.
  const byNeed = (a: TenantRow, b: TenantRow) =>
    b.pastDueCents - a.pastDueCents ||
    Number(b.messageWaiting) - Number(a.messageWaiting) ||
    tenantTitle(a).localeCompare(tenantTitle(b));
  return {
    current: rows.filter((r) => isCurrent(r) && hasPeople(r)).sort(byNeed),
    // Someone who moved out is worth listing only while they still owe.
    past: rows.filter((r) => !isCurrent(r) && r.balanceCents > 0).sort(byNeed),
  };
}

// ── The Rent page ──────────────────────────────────────────────────────────

export type MoneyLine = {
  paymentId: string;
  leaseId: string;
  who: string;
  place: string;
  amountCents: number;
  method: string;
  /** The day it was sent, started or received. */
  on: Date;
};

export type RentOverview = {
  /** Money tenants say they sent: the owner confirms it arrived. */
  toConfirm: MoneyLine[];
  /** Bank payments that have not cleared yet. */
  clearing: MoneyLine[];
  late: TenantRow[];
  /** Owed but not late yet. */
  due: TenantRow[];
  /** Money that came in, newest first. */
  received: MoneyLine[];
  lateCents: number;
  dueCents: number;
  /** Received this calendar month. */
  monthInCents: number;
  /** Tenants with an active lease. */
  payingTenants: number;
};

const DAY = 86_400_000;

export async function getRentOverview(ctx: OrgCtx, asOf: Date = new Date()): Promise<RentOverview> {
  const { current, past } = await listTenants(ctx, asOf);
  const all = [...current, ...past];
  const byLease = new Map(all.map((r) => [r.leaseId, r]));
  const monthStart = new Date(Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), 1));

  const [processing, received, month] = await Promise.all([
    prisma.payment.findMany({
      where: { orgId: ctx.orgId, status: "PROCESSING", leaseId: { not: null } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.payment.findMany({
      where: {
        orgId: ctx.orgId,
        status: "SUCCEEDED",
        voidedAt: null,
        leaseId: { not: null },
        paidAt: { gte: new Date(asOf.getTime() - 62 * DAY) },
      },
      orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
      take: 30,
    }),
    prisma.payment.aggregate({
      where: {
        orgId: ctx.orgId,
        status: "SUCCEEDED",
        voidedAt: null,
        paidAt: { gte: monthStart },
      },
      _sum: { amountCents: true },
    }),
  ]);

  // A lease not in the list (a draft with nobody on it) cannot have payments,
  // but a payment row is never dropped for want of a name.
  const line = (p: (typeof processing)[number]): MoneyLine => {
    const row = byLease.get(p.leaseId!);
    return {
      paymentId: p.id,
      leaseId: p.leaseId!,
      who: row ? tenantTitle(row) : "A tenant",
      place: row?.place ?? "",
      amountCents: p.amountCents,
      method: paymentWayLabel(p),
      on: p.paidAt ?? p.createdAt,
    };
  };

  const owing = all.filter((r) => r.balanceCents > 0);
  const late = owing.filter((r) => r.pastDueCents > 0);
  const due = owing.filter((r) => r.pastDueCents === 0);
  return {
    toConfirm: processing.filter((p) => p.provider === "OFFLINE").map(line),
    clearing: processing.filter((p) => p.provider !== "OFFLINE").map(line),
    late,
    due,
    received: received.map(line),
    lateCents: late.reduce((s, r) => s + r.pastDueCents, 0),
    dueCents: owing.reduce((s, r) => s + r.balanceCents - r.pastDueCents, 0),
    monthInCents: month._sum.amountCents ?? 0,
    payingTenants: current.filter((r) => r.leaseStatus === "ACTIVE").length,
  };
}

// ── One tenant ─────────────────────────────────────────────────────────────

export type TenantDetail = {
  row: TenantRow;
  people: Array<{ name: string; email: string; phone: string | null; isPrimary: boolean }>;
  lease: {
    id: string;
    status: string;
    startDate: Date;
    endDate: Date | null;
    monthlyRentCents: number;
    rentDueDay: number;
    lateFeeCents: number;
    lateFeeGraceDays: number;
    securityDepositCents: number;
  };
  lastMessage: { body: string; at: Date; fromTenant: boolean } | null;
};

export async function getTenantDetail(
  ctx: OrgCtx,
  leaseId: string,
  asOf: Date = new Date(),
): Promise<TenantDetail> {
  const lease = await prisma.lease.findFirst({
    where: { id: leaseId, orgId: ctx.orgId },
    select: {
      ...LEASE_SELECT,
      startDate: true,
      endDate: true,
      rentDueDay: true,
      lateFeeCents: true,
      lateFeeGraceDays: true,
      securityDepositCents: true,
      tenants: {
        orderBy: { isPrimary: "desc" },
        select: {
          isPrimary: true,
          tenantProfile: {
            select: {
              userId: true,
              user: { select: { firstName: true, lastName: true, email: true, phone: true } },
            },
          },
        },
      },
      messages: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { senderUserId: true, body: true, createdAt: true },
      },
    },
  });
  if (!lease) throw new NotFoundError("Tenant not found.");

  const [invites, pending] = await Promise.all([
    prisma.invitation.findMany({
      where: { orgId: ctx.orgId, leaseId, acceptedAt: null },
      orderBy: { createdAt: "desc" },
      select: { email: true },
    }),
    prisma.payment.aggregate({
      where: { orgId: ctx.orgId, leaseId, status: "PROCESSING" },
      _sum: { amountCents: true },
    }),
  ]);

  const summary = summarizeBilling(lease.charges as ChargeView[], asOf);
  const oldestLate = lease.charges
    .filter((c) => isOverdue(c as ChargeView, asOf))
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())[0];
  const tenantIds = new Set(lease.tenants.map((t) => t.tenantProfile.userId));
  const last = lease.messages[0] ?? null;

  return {
    row: {
      leaseId: lease.id,
      leaseStatus: lease.status,
      names: lease.tenants.map(
        (t) => `${t.tenantProfile.user.firstName} ${t.tenantProfile.user.lastName}`,
      ),
      invitedEmails: invites.map((i) => i.email),
      unitId: lease.unit.id,
      propertyId: lease.unit.propertyId,
      place: placeLabel(lease.unit.unitNumber, lease.unit.property.name),
      monthlyRentCents: lease.monthlyRentCents,
      balanceCents: summary.balanceCents,
      pastDueCents: summary.pastDueCents,
      daysLate: oldestLate ? daysLate(oldestLate.dueDate, asOf) : 0,
      nextDueDate: summary.nextDueDate,
      pendingCents: pending._sum.amountCents ?? 0,
      messageWaiting: last != null && tenantIds.has(last.senderUserId),
    },
    people: lease.tenants.map((t) => ({
      name: `${t.tenantProfile.user.firstName} ${t.tenantProfile.user.lastName}`,
      email: t.tenantProfile.user.email,
      phone: t.tenantProfile.user.phone,
      isPrimary: t.isPrimary,
    })),
    lease: {
      id: lease.id,
      status: lease.status,
      startDate: lease.startDate,
      endDate: lease.endDate,
      monthlyRentCents: lease.monthlyRentCents,
      rentDueDay: lease.rentDueDay,
      lateFeeCents: lease.lateFeeCents,
      lateFeeGraceDays: lease.lateFeeGraceDays,
      securityDepositCents: lease.securityDepositCents,
    },
    lastMessage: last
      ? { body: last.body, at: last.createdAt, fromTenant: tenantIds.has(last.senderUserId) }
      : null,
  };
}

/** Units with nobody on a current lease: where a new tenant can go. */
export async function listOpenUnits(ctx: OrgCtx) {
  const units = await prisma.unit.findMany({
    where: {
      orgId: ctx.orgId,
      leases: { none: { status: { in: ["DRAFT", "ACTIVE"] }, tenants: { some: {} } } },
    },
    orderBy: [{ property: { name: "asc" } }, { unitNumber: "asc" }],
    select: {
      id: true,
      unitNumber: true,
      marketRentCents: true,
      propertyId: true,
      property: { select: { name: true } },
    },
  });
  return units.map((u) => ({
    unitId: u.id,
    propertyId: u.propertyId,
    place: placeLabel(u.unitNumber, u.property.name),
    marketRentCents: u.marketRentCents,
  }));
}
