/**
 * Rent coming in. Three ways money reaches a lease, and they all land the
 * same way (oldest charge first, a late fee wiped when the money was on
 * time):
 *
 *  - the owner writes down money they received (Zelle, cash, a check);
 *  - a tenant says "I sent it" and the owner confirms it arrived;
 *  - a bank payment clears (services/bank-pay.ts).
 *
 * Money that is on its way (said to be sent, or a bank payment not cleared
 * yet) is a Payment with status PROCESSING: it counts toward nothing until
 * it is confirmed, but nobody is asked to pay it twice.
 *
 * Nothing is deleted. Undoing a payment adds negative allocations and marks
 * it voided, so both what happened and the correction stay on record.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { formatCents } from "@/lib/money";
import { formatLeaseDate } from "@/lib/leases";
import { ConflictError, NotFoundError, type OrgCtx } from "@/lib/authz/api";
import { notify } from "@/lib/services/notification";
import { summarizeBilling, chargeOpenCents, isOverdue, type ChargeView } from "@/lib/charges";
import { methodLabel, planOfflinePayment, statusAfter } from "@/lib/payments";
import { payableCents } from "@/lib/pay-ways";
import type { RecordPaymentInput } from "@/lib/validation/payment";

export { methodLabel };

type Tx = Prisma.TransactionClient;

/** Payments recorded more than this far ahead are mistakes, not prepayments. */
const FUTURE_SLACK_MS = 36 * 60 * 60 * 1000;

export type RentPaymentLine = {
  id: string;
  amountCents: number;
  method: string;
  paidAt: Date | null;
  note: string | null;
  voided: boolean;
  recordedOffline: boolean;
};

/** Money on its way: not counted yet, not owed twice. */
export type PendingLine = {
  id: string;
  amountCents: number;
  /** What the tenant pays on top (bank payments only). */
  feeCents: number;
  method: string;
  startedOn: Date;
  /** "reported": the tenant said they sent it. "bank": a bank payment clearing. */
  kind: "reported" | "bank";
};

export type LeaseRent = {
  leaseId: string;
  balanceCents: number;
  pastDueCents: number;
  nextDueDate: Date | null;
  /** Money on its way toward that balance. */
  pendingCents: number;
  charges: Array<{ id: string; description: string; openCents: number; dueDate: Date; overdue: boolean }>;
  pending: PendingLine[];
  payments: RentPaymentLine[];
};

type PendingRow = {
  id: string;
  amountCents: number;
  feeCents: number;
  method: string | null;
  provider: string;
  note: string | null;
  reportedByUserId: string | null;
  paidAt: Date | null;
  createdAt: Date;
};

/**
 * How a payment reads. The owner's own way ("Venmo") has no fixed name, so
 * a payment a tenant reported that way carries the name in its note.
 */
export function paymentWayLabel(p: {
  method: string | null;
  note: string | null;
  reportedByUserId: string | null;
}): string {
  return p.method === "other" && p.reportedByUserId && p.note ? p.note : methodLabel(p.method);
}

function pendingLine(p: PendingRow): PendingLine {
  return {
    id: p.id,
    amountCents: p.amountCents,
    feeCents: p.feeCents,
    method: paymentWayLabel(p),
    startedOn: p.paidAt ?? p.createdAt,
    kind: p.provider === "OFFLINE" ? "reported" : "bank",
  };
}

async function ownLease(ctx: OrgCtx, leaseId: string) {
  const lease = await prisma.lease.findFirst({
    where: { id: leaseId, orgId: ctx.orgId },
    select: {
      id: true,
      orgId: true,
      lateFeeGraceDays: true,
      tenants: {
        orderBy: { isPrimary: "desc" },
        select: { tenantProfile: { select: { user: { select: { id: true, firstName: true } } } } },
      },
    },
  });
  if (!lease) throw new NotFoundError("Lease not found.");
  return lease;
}

/**
 * One writer at a time per lease: a payment being confirmed and a bank
 * payment clearing must not both pay the same charge.
 */
export async function lockLease(tx: Tx, leaseId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Lease" WHERE id = ${leaseId} FOR UPDATE`;
}

/**
 * Put a payment's money on the lease's open charges, oldest first, and wipe
 * a late fee when the rent it was for turns out to have arrived on time.
 * Returns what was left over (more than they owed).
 */
export async function settleOnCharges(
  tx: Tx,
  args: { paymentId: string; leaseId: string; amountCents: number; receivedOn: Date; graceDays: number },
): Promise<{ waived: number; remainderCents: number; owedCents: number }> {
  const charges = await tx.charge.findMany({
    where: { leaseId: args.leaseId, status: { not: "VOID" } },
    orderBy: { dueDate: "asc" },
  });
  const plan = planOfflinePayment({
    amountCents: args.amountCents,
    receivedOn: args.receivedOn,
    graceDays: args.graceDays,
    charges,
  });
  const byId = new Map(charges.map((c) => [c.id, c]));
  for (const a of plan.allocations) {
    const c = byId.get(a.chargeId)!;
    const paid = c.amountPaidCents + a.amountCents;
    await tx.paymentAllocation.create({
      data: { paymentId: args.paymentId, chargeId: c.id, amountCents: a.amountCents },
    });
    await tx.charge.update({
      where: { id: c.id },
      data: { amountPaidCents: paid, status: statusAfter(c.amountCents, paid) },
    });
  }
  if (plan.voidChargeIds.length > 0) {
    await tx.charge.updateMany({
      where: { id: { in: plan.voidChargeIds }, amountPaidCents: 0 },
      data: { status: "VOID" },
    });
  }
  return {
    waived: plan.voidChargeIds.length,
    remainderCents: plan.remainderCents,
    owedCents: plan.owedCents,
  };
}

/**
 * Take a payment's money back off the charges it paid: a matching negative
 * row per charge, and the charges owe again. Used when a payment is undone
 * or a bank takes one back.
 */
export async function takeOffCharges(tx: Tx, paymentId: string): Promise<void> {
  const rows = await tx.paymentAllocation.findMany({ where: { paymentId } });
  // Net out per charge, in case a charge ever got more than one row.
  const perCharge = new Map<string, number>();
  for (const a of rows) {
    perCharge.set(a.chargeId, (perCharge.get(a.chargeId) ?? 0) + a.amountCents);
  }
  for (const [chargeId, net] of perCharge) {
    if (net <= 0) continue;
    await tx.paymentAllocation.create({ data: { paymentId, chargeId, amountCents: -net } });
    const c = await tx.charge.findUniqueOrThrow({ where: { id: chargeId } });
    const paid = Math.max(0, c.amountPaidCents - net);
    await tx.charge.update({
      where: { id: chargeId },
      data: {
        amountPaidCents: paid,
        status: c.status === "VOID" ? "VOID" : statusAfter(c.amountCents, paid),
      },
    });
  }
}

/**
 * A bank payment can clear for more than is still owed (the owner wrote the
 * same rent down by hand while it was clearing). The extra stays with the
 * payment and goes on the next charge as soon as there is one.
 */
export async function applyCredits(scope: { orgId?: string; leaseId?: string }): Promise<number> {
  const payments = await prisma.payment.findMany({
    where: {
      provider: "STRIPE",
      status: "SUCCEEDED",
      voidedAt: null,
      leaseId: scope.leaseId ?? { not: null },
      ...(scope.orgId ? { orgId: scope.orgId } : {}),
    },
    select: {
      id: true,
      leaseId: true,
      amountCents: true,
      paidAt: true,
      createdAt: true,
      allocations: { select: { amountCents: true } },
    },
  });
  let applied = 0;
  for (const p of payments) {
    const spare = p.amountCents - p.allocations.reduce((sum, a) => sum + a.amountCents, 0);
    if (spare <= 0 || !p.leaseId) continue;
    const leaseId = p.leaseId;
    await prisma.$transaction(async (tx) => {
      await lockLease(tx, leaseId);
      // Read again under the lock: another page load may have used it.
      const rows = await tx.paymentAllocation.aggregate({
        where: { paymentId: p.id },
        _sum: { amountCents: true },
      });
      const left = p.amountCents - (rows._sum.amountCents ?? 0);
      if (left <= 0) return;
      const lease = await tx.lease.findUniqueOrThrow({
        where: { id: leaseId },
        select: { lateFeeGraceDays: true },
      });
      const settled = await settleOnCharges(tx, {
        paymentId: p.id,
        leaseId,
        amountCents: left,
        receivedOn: p.paidAt ?? p.createdAt,
        graceDays: lease.lateFeeGraceDays,
      });
      if (settled.remainderCents < left) applied++;
    });
  }
  return applied;
}

/** The owner cannot take in more than is owed: there is nowhere to put it. */
function refuseExtra(settled: { remainderCents: number; owedCents: number }) {
  if (settled.owedCents === 0) {
    throw new ConflictError("Nothing is owed on this lease right now.");
  }
  if (settled.remainderCents > 0) {
    throw new ConflictError(
      `That is more than they owe right now (${formatCents(settled.owedCents)}). Record the rest once the next rent shows up.`,
    );
  }
}

/** Who owes what on a lease, what is on its way, and what has come in. */
export async function getLeaseRent(ctx: OrgCtx, leaseId: string, asOf = new Date()): Promise<LeaseRent> {
  await ownLease(ctx, leaseId);
  const [charges, payments, pending] = await Promise.all([
    prisma.charge.findMany({
      where: { leaseId, status: { not: "VOID" } },
      orderBy: { dueDate: "asc" },
    }),
    prisma.payment.findMany({
      where: { leaseId, orgId: ctx.orgId, status: "SUCCEEDED" },
      orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
      take: 12,
    }),
    prisma.payment.findMany({
      where: { leaseId, orgId: ctx.orgId, status: "PROCESSING" },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const summary = summarizeBilling(charges as ChargeView[], asOf);
  return {
    leaseId,
    balanceCents: summary.balanceCents,
    pastDueCents: summary.pastDueCents,
    nextDueDate: summary.nextDueDate,
    pendingCents: pending.reduce((s, p) => s + p.amountCents, 0),
    charges: charges
      .filter((c) => chargeOpenCents(c) > 0)
      .map((c) => ({
        id: c.id,
        description: c.description,
        openCents: chargeOpenCents(c),
        dueDate: c.dueDate,
        overdue: isOverdue(c as ChargeView, asOf),
      })),
    pending: pending.map(pendingLine),
    payments: payments.map((p) => ({
      id: p.id,
      amountCents: p.amountCents,
      method: paymentWayLabel(p),
      paidAt: p.paidAt,
      // The name of the owner's own way is already the method.
      note: p.method === "other" && p.reportedByUserId ? null : p.note,
      voided: p.voidedAt != null,
      recordedOffline: p.provider === "OFFLINE",
    })),
  };
}

async function tellTenantReceived(
  userId: string,
  args: { paymentId: string; amountCents: number; method: string | null; receivedOn: Date },
) {
  await notify({
    userId,
    channel: "IN_APP",
    type: "rent.recorded",
    title: `Payment received: ${formatCents(args.amountCents)}`,
    body: `Your landlord recorded ${formatCents(args.amountCents)} by ${methodLabel(args.method)}, received ${formatLeaseDate(args.receivedOn)}.`,
    linkUrl: "/tenant/payments",
    refType: "Payment",
    refId: args.paymentId,
  });
}

export async function recordOfflinePayment(ctx: OrgCtx, leaseId: string, input: RecordPaymentInput) {
  const lease = await ownLease(ctx, leaseId);
  const amountCents = Math.round(input.amountDollars * 100);
  const receivedOn = new Date(`${input.receivedOn}T00:00:00Z`);
  if (receivedOn.getTime() > Date.now() + FUTURE_SLACK_MS) {
    throw new ConflictError("That day has not happened yet. Pick the day the money arrived.");
  }

  const result = await prisma.$transaction(async (tx) => {
    await lockLease(tx, leaseId);

    // The tenant already said they sent exactly this: writing it down IS
    // confirming it, not a second payment.
    const reported = await tx.payment.findFirst({
      where: { leaseId, provider: "OFFLINE", status: "PROCESSING", amountCents },
      orderBy: { createdAt: "asc" },
      select: { id: true, payerUserId: true },
    });
    const payment = reported
      ? await tx.payment.update({
          where: { id: reported.id },
          data: {
            status: "SUCCEEDED",
            method: input.method,
            paidAt: receivedOn,
            note: input.note ?? null,
            recordedByUserId: ctx.userId,
          },
        })
      : await tx.payment.create({
          data: {
            orgId: lease.orgId,
            leaseId,
            payerUserId: lease.tenants[0]?.tenantProfile.user.id ?? null,
            provider: "OFFLINE",
            method: input.method,
            status: "SUCCEEDED",
            amountCents,
            paidAt: receivedOn,
            note: input.note ?? null,
            recordedByUserId: ctx.userId,
          },
        });
    const settled = await settleOnCharges(tx, {
      paymentId: payment.id,
      leaseId,
      amountCents,
      receivedOn,
      graceDays: lease.lateFeeGraceDays,
    });
    refuseExtra(settled);
    return { paymentId: payment.id, waived: settled.waived, confirmedReport: reported != null };
  });

  void audit({
    actorUserId: ctx.userId,
    orgId: ctx.orgId,
    action: "payment.record_offline",
    entityType: "Payment",
    entityId: result.paymentId,
    meta: {
      amountCents,
      method: input.method,
      lateFeesWaived: result.waived,
      confirmedReport: result.confirmedReport,
    },
  });

  const tenant = lease.tenants[0]?.tenantProfile.user;
  if (tenant) {
    await tellTenantReceived(tenant.id, {
      paymentId: result.paymentId,
      amountCents,
      method: input.method,
      receivedOn,
    });
  }
  return { id: result.paymentId, lateFeesWaived: result.waived };
}

/**
 * Undo a payment written down by mistake. Adds a matching negative row for
 * every allocation and reopens the charges. A late fee wiped by that
 * payment stays wiped: the owner can add a charge if they want it back.
 */
export async function voidOfflinePayment(ctx: OrgCtx, paymentId: string) {
  const payment = await prisma.payment.findFirst({
    where: { id: paymentId, orgId: ctx.orgId },
  });
  if (!payment) throw new NotFoundError("Payment not found.");
  if (payment.provider !== "OFFLINE") {
    throw new ConflictError("Only payments you recorded yourself can be undone here.");
  }
  if (payment.status !== "SUCCEEDED") {
    throw new ConflictError("This payment was never counted, so there is nothing to undo.");
  }
  if (payment.voidedAt) throw new ConflictError("This payment was already undone.");

  await prisma.$transaction(async (tx) => {
    if (payment.leaseId) await lockLease(tx, payment.leaseId);
    const claimed = await tx.payment.updateMany({
      where: { id: payment.id, voidedAt: null },
      data: { voidedAt: new Date(), voidedByUserId: ctx.userId },
    });
    if (claimed.count === 0) throw new ConflictError("This payment was already undone.");
    await takeOffCharges(tx, payment.id);
  });

  void audit({
    actorUserId: ctx.userId,
    orgId: ctx.orgId,
    action: "payment.void_offline",
    entityType: "Payment",
    entityId: payment.id,
    meta: { amountCents: payment.amountCents },
  });
  return { id: payment.id };
}

// ── "I sent it": a tenant says they paid, the owner confirms ───────────────

/** What a tenant owes and can still start paying on their own lease. */
export async function tenantPayable(
  leaseId: string,
  db: Pick<Tx, "charge" | "payment"> = prisma,
): Promise<{ owedCents: number; onItsWayCents: number; payableCents: number }> {
  const [charges, pending] = await Promise.all([
    db.charge.findMany({
      where: { leaseId, status: { not: "VOID" } },
      select: { status: true, amountCents: true, amountPaidCents: true },
    }),
    db.payment.aggregate({
      where: { leaseId, status: "PROCESSING" },
      _sum: { amountCents: true },
    }),
  ]);
  const owedCents = charges.reduce((s, c) => s + chargeOpenCents(c), 0);
  const onItsWayCents = pending._sum.amountCents ?? 0;
  return { owedCents, onItsWayCents, payableCents: payableCents(owedCents, onItsWayCents) };
}

/** Refuse an amount that is not something this tenant can pay right now. */
export function assertPayable(
  amountCents: number,
  p: { owedCents: number; onItsWayCents: number; payableCents: number },
) {
  if (p.owedCents === 0) throw new ConflictError("You owe nothing right now.");
  if (p.payableCents === 0) {
    throw new ConflictError("A payment for everything you owe is already on its way.");
  }
  if (amountCents > p.payableCents) {
    throw new ConflictError(`That is more than is left to pay (${formatCents(p.payableCents)}).`);
  }
}

/** The tenant's own current lease, for anything they do about rent. */
export async function tenantLeaseForRent(userId: string) {
  const profile = await prisma.tenantProfile.findUnique({
    where: { userId },
    select: {
      user: { select: { firstName: true, lastName: true, email: true } },
      leaseTenants: {
        select: {
          lease: {
            select: {
              id: true,
              orgId: true,
              status: true,
              startDate: true,
              lateFeeGraceDays: true,
              unit: { select: { unitNumber: true, property: { select: { name: true } } } },
            },
          },
        },
      },
    },
  });
  const lease = profile?.leaseTenants
    .map((lt) => lt.lease)
    .filter((l) => l.status === "ACTIVE")
    .sort((a, b) => b.startDate.getTime() - a.startDate.getTime())[0];
  if (!profile || !lease) throw new NotFoundError("You have no active lease to pay rent on.");
  return { lease, tenant: profile.user };
}

export async function ownersOf(orgId: string): Promise<string[]> {
  const members = await prisma.membership.findMany({
    where: { orgId, role: { in: ["OWNER", "MANAGER"] } },
    select: { userId: true },
  });
  return members.map((m) => m.userId);
}

/**
 * A tenant sent money themselves (Zelle, a check, the owner's own way) and
 * says so. Nothing is counted yet: the owner is asked to confirm it arrived.
 */
export async function reportTenantPayment(
  userId: string,
  input: { way: "zelle" | "check" | "other"; amountCents: number; sentOn: Date },
) {
  const { lease, tenant } = await tenantLeaseForRent(userId);
  if (input.sentOn.getTime() > Date.now() + FUTURE_SLACK_MS) {
    throw new ConflictError("That day has not happened yet. Pick the day you sent it.");
  }
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: lease.orgId },
    select: { zelleContact: true, checkPayableTo: true, otherPayLabel: true, otherPayDetails: true },
  });
  const offered =
    input.way === "zelle"
      ? Boolean(org.zelleContact)
      : input.way === "check"
        ? Boolean(org.checkPayableTo)
        : Boolean(org.otherPayLabel && org.otherPayDetails);
  if (!offered) throw new ConflictError("Your landlord does not take rent that way.");

  const payment = await prisma.$transaction(async (tx) => {
    await lockLease(tx, lease.id);
    assertPayable(input.amountCents, await tenantPayable(lease.id, tx));
    return tx.payment.create({
      data: {
        orgId: lease.orgId,
        leaseId: lease.id,
        payerUserId: userId,
        reportedByUserId: userId,
        provider: "OFFLINE",
        method: input.way,
        status: "PROCESSING",
        amountCents: input.amountCents,
        paidAt: input.sentOn,
        // The owner's own way has a name ("Venmo"); keep it with the payment.
        note: input.way === "other" ? org.otherPayLabel : null,
      },
    });
  });

  void audit({
    actorUserId: userId,
    orgId: lease.orgId,
    action: "payment.report_sent",
    entityType: "Payment",
    entityId: payment.id,
    meta: { amountCents: input.amountCents, way: input.way },
  });

  const who = `${tenant.firstName} ${tenant.lastName}`;
  const by = input.way === "other" ? (org.otherPayLabel ?? "another way") : methodLabel(input.way);
  for (const ownerId of await ownersOf(lease.orgId)) {
    await notify({
      userId: ownerId,
      channel: "EMAIL",
      type: "rent.reported",
      title: `${who} says they sent ${formatCents(input.amountCents)} by ${by}`,
      body: `Sent ${formatLeaseDate(input.sentOn)}. When you see it arrive, confirm it so it counts toward their rent.`,
      linkUrl: "/landlord/rent",
      refType: "Payment",
      refId: payment.id,
    });
  }
  return { id: payment.id };
}

/** A tenant takes back an "I sent it" the owner has not answered yet. */
export async function cancelReportedPayment(userId: string, paymentId: string) {
  const claimed = await prisma.payment.updateMany({
    where: { id: paymentId, reportedByUserId: userId, provider: "OFFLINE", status: "PROCESSING" },
    data: { status: "FAILED", failureCode: "taken_back" },
  });
  if (claimed.count === 0) {
    throw new ConflictError("Your landlord already answered this one.");
  }
  void audit({
    actorUserId: userId,
    action: "payment.report_taken_back",
    entityType: "Payment",
    entityId: paymentId,
  });
  return { id: paymentId };
}

async function reportedPayment(ctx: OrgCtx, paymentId: string) {
  const payment = await prisma.payment.findFirst({
    where: { id: paymentId, orgId: ctx.orgId, provider: "OFFLINE", reportedByUserId: { not: null } },
    select: {
      id: true,
      leaseId: true,
      status: true,
      amountCents: true,
      method: true,
      note: true,
      paidAt: true,
      createdAt: true,
      reportedByUserId: true,
    },
  });
  if (!payment || !payment.leaseId) throw new NotFoundError("Payment not found.");
  if (payment.status !== "PROCESSING") {
    throw new ConflictError("This one was already answered.");
  }
  return { ...payment, leaseId: payment.leaseId };
}

/** The money a tenant said they sent did arrive: count it. */
export async function confirmReportedPayment(ctx: OrgCtx, paymentId: string) {
  const payment = await reportedPayment(ctx, paymentId);
  const lease = await ownLease(ctx, payment.leaseId);
  const receivedOn = payment.paidAt ?? payment.createdAt;

  const settled = await prisma.$transaction(async (tx) => {
    await lockLease(tx, payment.leaseId);
    const claimed = await tx.payment.updateMany({
      where: { id: payment.id, status: "PROCESSING" },
      data: { status: "SUCCEEDED", recordedByUserId: ctx.userId },
    });
    if (claimed.count === 0) throw new ConflictError("This one was already answered.");
    const result = await settleOnCharges(tx, {
      paymentId: payment.id,
      leaseId: payment.leaseId,
      amountCents: payment.amountCents,
      receivedOn,
      graceDays: lease.lateFeeGraceDays,
    });
    if (result.owedCents === 0 || result.remainderCents > 0) {
      throw new ConflictError(
        `They owe ${formatCents(result.owedCents)} now, less than this payment. If you already wrote it down, say it did not arrive to clear it.`,
      );
    }
    return result;
  });

  void audit({
    actorUserId: ctx.userId,
    orgId: ctx.orgId,
    action: "payment.confirm_reported",
    entityType: "Payment",
    entityId: payment.id,
    meta: { amountCents: payment.amountCents, lateFeesWaived: settled.waived },
  });
  if (payment.reportedByUserId) {
    await notify({
      userId: payment.reportedByUserId,
      channel: "IN_APP",
      type: "rent.recorded",
      title: `Payment received: ${formatCents(payment.amountCents)}`,
      body: `Your landlord confirmed the ${formatCents(payment.amountCents)} you sent on ${formatLeaseDate(receivedOn)}.`,
      linkUrl: "/tenant/payments",
      refType: "Payment",
      refId: payment.id,
    });
  }
  return { id: payment.id, lateFeesWaived: settled.waived };
}

/** The money a tenant said they sent cannot be found: it never counted. */
export async function dismissReportedPayment(ctx: OrgCtx, paymentId: string) {
  const payment = await reportedPayment(ctx, paymentId);
  const claimed = await prisma.payment.updateMany({
    where: { id: payment.id, status: "PROCESSING" },
    data: { status: "FAILED", failureCode: "not_received" },
  });
  if (claimed.count === 0) throw new ConflictError("This one was already answered.");

  void audit({
    actorUserId: ctx.userId,
    orgId: ctx.orgId,
    action: "payment.dismiss_reported",
    entityType: "Payment",
    entityId: payment.id,
    meta: { amountCents: payment.amountCents },
  });
  if (payment.reportedByUserId) {
    const org = await prisma.organization.findUnique({
      where: { id: ctx.orgId },
      select: { name: true },
    });
    await notify({
      userId: payment.reportedByUserId,
      channel: "EMAIL",
      type: "rent.not_found",
      title: `${org?.name ?? "Your landlord"} could not find your ${formatCents(payment.amountCents)} payment`,
      body: `You said you sent it on ${formatLeaseDate(payment.paidAt ?? payment.createdAt)}. It has not been counted. Send them a message to sort it out.`,
      linkUrl: "/tenant/messages",
      refType: "Payment",
      refId: payment.id,
    });
  }
  return { id: payment.id };
}

// ── What the tenant sees ───────────────────────────────────────────────────

/** Payments a tenant can see on their own rent page. */
export async function getTenantPayments(leaseId: string): Promise<RentPaymentLine[]> {
  const rows = await prisma.payment.findMany({
    where: { leaseId, status: "SUCCEEDED", voidedAt: null },
    orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
    take: 12,
  });
  return rows.map((p) => ({
    id: p.id,
    amountCents: p.amountCents,
    method: paymentWayLabel(p),
    paidAt: p.paidAt,
    note: null, // the owner's note is for the owner
    voided: false,
    recordedOffline: p.provider === "OFFLINE",
  }));
}

/** A tenant's money on its way. */
export async function getTenantPending(leaseId: string): Promise<PendingLine[]> {
  const rows = await prisma.payment.findMany({
    where: { leaseId, status: "PROCESSING" },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(pendingLine);
}
