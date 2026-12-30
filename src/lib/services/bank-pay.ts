/**
 * Bank payments: a tenant pays rent straight from their bank account.
 *
 * The owner sets up a payout account with the processor once. The tenant is
 * then sent to the processor's own page to pick their bank; we never see an
 * account number. The money goes to the owner's payout account directly,
 * not through ours, and the processor's fee comes out there.
 *
 * A bank payment takes about four business days. Until it clears it is
 * "on its way" (a PROCESSING payment), exactly like money a tenant says
 * they sent. The processor tells us each step with a signed message
 * (api/v1/webhooks/stripe); every step is safe to hear twice.
 */
import type Stripe from "stripe";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { audit } from "@/lib/audit";
import { formatCents } from "@/lib/money";
import { ConflictError, type OrgCtx } from "@/lib/authz/api";
import { getStripe } from "@/lib/stripe";
import { notify } from "@/lib/services/notification";
import { bankPaymentsAvailable } from "@/lib/services/bank-status";
import {
  accountFacts,
  bankStep,
  refId,
  BANK_MIN_CENTS,
  BANK_STEP_MINUTES,
  type BankStep,
} from "@/lib/bank-pay";
import { bankCharge, feePayerFor } from "@/lib/pay-ways";
import { placeLabel } from "@/lib/units";
import {
  assertPayable,
  lockLease,
  ownersOf,
  settleOnCharges,
  takeOffCharges,
  tenantLeaseForRent,
  tenantPayable,
} from "@/lib/services/rent";

const UNIQUE_VIOLATION = "P2002";

// ── The owner's payout account ─────────────────────────────────────────────

async function saveAccountFacts(stripeAccountId: string, account: Parameters<typeof accountFacts>[0]) {
  const facts = accountFacts(account);
  const saved = await prisma.connectAccount.updateMany({
    where: { stripeAccountId },
    data: { ...facts, lastSyncedAt: new Date() },
  });
  return saved.count > 0;
}

/**
 * Start (or carry on) setting up the owner's payout account. Returns the
 * processor's page to send them to; it brings them back to "How tenants
 * pay you".
 */
async function bankSetupLink(ctx: OrgCtx): Promise<{ url: string }> {
  const stripe = getStripe();
  let account = await prisma.connectAccount.findUnique({ where: { orgId: ctx.orgId } });
  if (!account) {
    const created = await stripe.accounts.create(
      { type: "standard", country: "US", metadata: { orgId: ctx.orgId } },
      { idempotencyKey: `payout-account-${ctx.orgId}` },
    );
    account = await prisma.connectAccount.upsert({
      where: { orgId: ctx.orgId },
      create: {
        ownerType: "LANDLORD_ORG",
        orgId: ctx.orgId,
        stripeAccountId: created.id,
        ...accountFacts(created),
        lastSyncedAt: new Date(),
      },
      update: {},
    });
    void audit({
      actorUserId: ctx.userId,
      orgId: ctx.orgId,
      action: "bank.setup_started",
      entityType: "ConnectAccount",
      entityId: account.id,
    });
  }
  const back = `${env.APP_URL}/landlord/rent/ways`;
  const link = await stripe.accountLinks.create({
    account: account.stripeAccountId,
    type: "account_onboarding",
    return_url: `${back}?bank=back`,
    refresh_url: `${back}?bank=again`,
  });
  return { url: link.url };
}

export async function startBankSetup(ctx: OrgCtx): Promise<{ url: string }> {
  try {
    return await bankSetupLink(ctx);
  } catch (e) {
    if (e instanceof ConflictError) throw e;
    console.error("bank setup could not start", e);
    throw new ConflictError("We could not open the payout setup. Nothing changed. Try again in a minute.");
  }
}

/** Ask the processor where the owner's payout account stands right now. */
export async function refreshBankAccount(orgId: string): Promise<void> {
  if (!bankPaymentsAvailable()) return;
  const account = await prisma.connectAccount.findUnique({
    where: { orgId },
    select: { stripeAccountId: true },
  });
  if (!account) return;
  try {
    const fresh = await getStripe().accounts.retrieve(account.stripeAccountId);
    await saveAccountFacts(account.stripeAccountId, fresh);
  } catch (e) {
    // The page still renders with what we knew; the next message fixes it.
    console.error("bank account refresh failed", e);
  }
}

// ── A tenant starts a bank payment ─────────────────────────────────────────

/**
 * Start a bank payment for part or all of what a tenant owes. Returns the
 * processor's page where they pick their bank and say yes. Nothing counts
 * until they finish there.
 */
export async function startBankPayment(
  userId: string,
  input: { amountCents: number },
): Promise<{ url: string }> {
  const { lease, tenant } = await tenantLeaseForRent(userId);
  const stripe = getStripe();
  const [account, org] = await Promise.all([
    prisma.connectAccount.findUnique({ where: { orgId: lease.orgId } }),
    prisma.organization.findUniqueOrThrow({
      where: { id: lease.orgId },
      select: {
        zelleContact: true,
        zelleName: true,
        checkPayableTo: true,
        checkDeliverTo: true,
        otherPayLabel: true,
        otherPayDetails: true,
        bankFeePaidBy: true,
      },
    }),
  ]);
  if (!account?.chargesEnabled || !account.bankPaymentsEnabled) {
    throw new ConflictError("Your landlord does not take bank payments.");
  }
  if (input.amountCents < BANK_MIN_CENTS) {
    throw new ConflictError(`A bank payment has to be at least ${formatCents(BANK_MIN_CENTS)}.`);
  }
  const onAccount = { stripeAccount: account.stripeAccountId };

  // An earlier try they never finished: close it so it cannot be paid too.
  const unfinished = await prisma.payment.findMany({
    where: { leaseId: lease.id, provider: "STRIPE", status: "REQUIRES_ACTION" },
    select: { id: true, providerRef: true },
  });
  for (const old of unfinished) {
    try {
      if (old.providerRef) await stripe.checkout.sessions.expire(old.providerRef, {}, onAccount);
      await prisma.payment.updateMany({
        where: { id: old.id, status: "REQUIRES_ACTION" },
        data: { status: "FAILED", failureCode: "abandoned" },
      });
    } catch {
      // It could not be closed, so it may have just been finished. The
      // processor's message settles which; anything extra carries over.
    }
  }

  const charge = bankCharge(input.amountCents, feePayerFor(org));
  const payment = await prisma.$transaction(async (tx) => {
    await lockLease(tx, lease.id);
    assertPayable(input.amountCents, await tenantPayable(lease.id, tx));
    return tx.payment.create({
      data: {
        orgId: lease.orgId,
        leaseId: lease.id,
        payerUserId: userId,
        provider: "STRIPE",
        method: "ach",
        status: "REQUIRES_ACTION",
        amountCents: charge.amountCents,
        feeCents: charge.tenantFeeCents,
      },
    });
  });

  const place = placeLabel(lease.unit.unitNumber, lease.unit.property.name);
  const line = (name: string, cents: number) => ({
    quantity: 1,
    price_data: { currency: "usd", unit_amount: cents, product_data: { name } },
  });
  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        allowed_payment_method_types: ["us_bank_account"],
        // Their bank confirms the account on the spot, so there is no
        // waiting on small test deposits.
        payment_method_options: { us_bank_account: { verification_method: "instant" } },
        line_items: [
          line(`Rent, ${place}`, charge.amountCents),
          ...(charge.tenantFeeCents > 0 ? [line("Bank payment fee", charge.tenantFeeCents)] : []),
        ],
        client_reference_id: payment.id,
        metadata: { paymentId: payment.id },
        payment_intent_data: {
          description: `Rent, ${place}`,
          metadata: { paymentId: payment.id },
        },
        customer_email: tenant.email,
        submit_type: "pay",
        success_url: `${env.APP_URL}/tenant/payments?bank={CHECKOUT_SESSION_ID}`,
        cancel_url: `${env.APP_URL}/tenant/payments/pay`,
        expires_at: Math.floor(Date.now() / 1000) + BANK_STEP_MINUTES * 60,
      },
      { ...onAccount, idempotencyKey: `bank-pay-${payment.id}` },
    );
  } catch (e) {
    console.error("bank payment could not start", e);
    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: "FAILED", failureCode: "not_started" },
    });
    throw new ConflictError(
      "We could not reach the bank step. Nothing was taken from your account. Try again in a minute, or pay another way.",
    );
  }
  await prisma.payment.update({ where: { id: payment.id }, data: { providerRef: session.id } });
  if (!session.url) throw new ConflictError("We could not reach the bank step. Try again in a minute.");

  void audit({
    actorUserId: userId,
    orgId: lease.orgId,
    action: "payment.bank_started",
    entityType: "Payment",
    entityId: payment.id,
    meta: { amountCents: charge.amountCents, feeCents: charge.tenantFeeCents },
  });
  return { url: session.url };
}

// ── What the processor tells us ────────────────────────────────────────────

type SessionFacts = Pick<
  Stripe.Checkout.Session,
  "id" | "client_reference_id" | "metadata" | "amount_total" | "payment_intent"
>;

async function nameOf(userId: string | null): Promise<string> {
  if (!userId) return "Your tenant";
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { firstName: true, lastName: true },
  });
  return u ? `${u.firstName} ${u.lastName}`.trim() : "Your tenant";
}

/** The payment a processor message is about, only if it is really ours. */
async function ourPayment(where: Prisma.PaymentWhereInput, stripeAccountId: string | null) {
  const payment = await prisma.payment.findFirst({ where: { ...where, provider: "STRIPE" } });
  if (!payment?.leaseId || !stripeAccountId) return null;
  const account = await prisma.connectAccount.findUnique({
    where: { orgId: payment.orgId },
    select: { stripeAccountId: true },
  });
  // A message from some other account never touches this owner's money.
  if (account?.stripeAccountId !== stripeAccountId) return null;
  return { ...payment, leaseId: payment.leaseId };
}

/** Move one bank payment a step along. Safe to hear the same step twice. */
async function applyBankStep(args: {
  session: SessionFacts;
  stripeAccountId: string | null;
  step: BankStep;
  at: Date;
}): Promise<"processed" | "skipped"> {
  const { session, step, at } = args;
  const paymentId = session.client_reference_id ?? session.metadata?.paymentId;
  if (!paymentId) return "skipped";
  const payment = await ourPayment({ id: paymentId, providerRef: session.id }, args.stripeAccountId);
  if (!payment) return "skipped";
  const intent = refId(session.payment_intent) ?? undefined;
  const amount = formatCents(payment.amountCents);

  if (step === "abandoned") {
    await prisma.payment.updateMany({
      where: { id: payment.id, status: "REQUIRES_ACTION" },
      data: { status: "FAILED", failureCode: "abandoned" },
    });
    return "processed";
  }

  if (session.amount_total !== payment.amountCents + payment.feeCents) {
    throw new Error(
      `bank payment ${payment.id}: the processor says ${session.amount_total}, we expected ${payment.amountCents + payment.feeCents}`,
    );
  }

  if (step === "started") {
    const claimed = await prisma.payment.updateMany({
      where: { id: payment.id, status: "REQUIRES_ACTION" },
      data: { status: "PROCESSING", paidAt: at, providerChargeRef: intent },
    });
    if (claimed.count === 0) return "processed";
    const who = await nameOf(payment.payerUserId);
    for (const ownerId of await ownersOf(payment.orgId)) {
      await notify({
        userId: ownerId,
        type: "rent.bank_started",
        title: `${who} started a bank payment of ${amount}`,
        body: "It takes about four business days to arrive. Nothing for you to do.",
        linkUrl: "/landlord/rent",
        refType: "Payment",
        refId: payment.id,
      });
    }
    return "processed";
  }

  if (step === "failed") {
    const claimed = await prisma.payment.updateMany({
      where: { id: payment.id, status: { in: ["REQUIRES_ACTION", "PROCESSING"] } },
      data: { status: "FAILED", failureCode: "bank_declined" },
    });
    if (claimed.count === 0) return "processed";
    if (payment.payerUserId) {
      await notify({
        userId: payment.payerUserId,
        channel: "EMAIL",
        type: "rent.bank_failed",
        title: `Your bank payment of ${amount} did not go through`,
        body: "Your bank turned it down, so it has not been counted toward your rent. You can pay again, or pay another way.",
        linkUrl: "/tenant/payments",
        refType: "Payment",
        refId: payment.id,
      });
    }
    const who = await nameOf(payment.payerUserId);
    for (const ownerId of await ownersOf(payment.orgId)) {
      await notify({
        userId: ownerId,
        channel: "EMAIL",
        type: "rent.bank_failed",
        title: `${who}'s bank payment of ${amount} did not go through`,
        body: "Their bank turned it down. It was never counted, and they have been told.",
        linkUrl: "/landlord/rent",
        refType: "Payment",
        refId: payment.id,
      });
    }
    return "processed";
  }

  // The money arrived. The day they started it is the day it counts from,
  // so rent paid on time is never called late for the days a bank takes.
  const startedOn = payment.paidAt ?? at;
  const settled = await prisma.$transaction(async (tx) => {
    await lockLease(tx, payment.leaseId);
    const claimed = await tx.payment.updateMany({
      where: { id: payment.id, status: { in: ["REQUIRES_ACTION", "PROCESSING"] } },
      data: { status: "SUCCEEDED", paidAt: startedOn, providerChargeRef: intent },
    });
    if (claimed.count === 0) return null;
    const lease = await tx.lease.findUniqueOrThrow({
      where: { id: payment.leaseId },
      select: { lateFeeGraceDays: true },
    });
    // Anything beyond what is owed stays with the payment and goes on the
    // next charge (applyCredits in services/rent.ts).
    return settleOnCharges(tx, {
      paymentId: payment.id,
      leaseId: payment.leaseId,
      amountCents: payment.amountCents,
      receivedOn: startedOn,
      graceDays: lease.lateFeeGraceDays,
    });
  });
  if (!settled) return "processed";

  void audit({
    orgId: payment.orgId,
    action: "payment.bank_arrived",
    entityType: "Payment",
    entityId: payment.id,
    meta: { amountCents: payment.amountCents, lateFeesWaived: settled.waived },
  });
  if (payment.payerUserId) {
    await notify({
      userId: payment.payerUserId,
      type: "rent.recorded",
      title: `Payment received: ${amount}`,
      body: `Your bank payment of ${amount} arrived and counts toward your rent.`,
      linkUrl: "/tenant/payments",
      refType: "Payment",
      refId: payment.id,
    });
  }
  const who = await nameOf(payment.payerUserId);
  for (const ownerId of await ownersOf(payment.orgId)) {
    await notify({
      userId: ownerId,
      type: "rent.bank_arrived",
      title: `${amount} from ${who} arrived`,
      body: "Their bank payment cleared and counts toward their rent.",
      linkUrl: "/landlord/rent",
      refType: "Payment",
      refId: payment.id,
    });
  }
  return "processed";
}

/**
 * A bank payment that had arrived was taken back: the tenant's bank
 * reversed it, or the owner refunded it. It stops counting and the rent it
 * paid is owed again.
 */
async function bankTookBack(
  intentId: string | null,
  stripeAccountId: string | null,
  how: "DISPUTED" | "REFUNDED",
): Promise<"processed" | "skipped"> {
  if (!intentId) return "skipped";
  const payment = await ourPayment({ providerChargeRef: intentId }, stripeAccountId);
  if (!payment) return "skipped";
  const undone = await prisma.$transaction(async (tx) => {
    await lockLease(tx, payment.leaseId);
    const claimed = await tx.payment.updateMany({
      where: { id: payment.id, status: "SUCCEEDED" },
      data: { status: how },
    });
    if (claimed.count === 0) return false;
    await takeOffCharges(tx, payment.id);
    return true;
  });
  if (!undone) return "processed";

  const amount = formatCents(payment.amountCents);
  void audit({
    orgId: payment.orgId,
    action: how === "DISPUTED" ? "payment.bank_reversed" : "payment.bank_refunded",
    entityType: "Payment",
    entityId: payment.id,
    meta: { amountCents: payment.amountCents },
  });
  if (payment.payerUserId) {
    await notify({
      userId: payment.payerUserId,
      channel: "EMAIL",
      type: "rent.bank_taken_back",
      title:
        how === "DISPUTED"
          ? `Your bank took back your ${amount} payment`
          : `Your ${amount} bank payment was refunded`,
      body: "It no longer counts toward your rent, so that rent is owed again.",
      linkUrl: "/tenant/payments",
      refType: "Payment",
      refId: payment.id,
    });
  }
  if (how === "DISPUTED") {
    const who = await nameOf(payment.payerUserId);
    for (const ownerId of await ownersOf(payment.orgId)) {
      await notify({
        userId: ownerId,
        channel: "EMAIL",
        type: "rent.bank_taken_back",
        title: `${who}'s bank took back their ${amount} payment`,
        body: "Their bank reversed it, so it no longer counts and that rent is owed again. Your payout account has the details.",
        linkUrl: "/landlord/rent",
        refType: "Payment",
        refId: payment.id,
      });
    }
  }
  return "processed";
}

async function route(event: Stripe.Event): Promise<"processed" | "skipped"> {
  const stripeAccountId = event.account ?? null;
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired": {
      const session = event.data.object;
      const step = bankStep(event.type, session.payment_status);
      if (!step) return "skipped";
      return applyBankStep({ session, stripeAccountId, step, at: new Date(event.created * 1000) });
    }
    case "account.updated":
      return (await saveAccountFacts(event.data.object.id, event.data.object)) ? "processed" : "skipped";
    case "charge.dispute.created":
      return bankTookBack(refId(event.data.object.payment_intent), stripeAccountId, "DISPUTED");
    case "charge.refunded":
      // Only a whole refund undoes the payment; a partial one is the owner's to note.
      if (!event.data.object.refunded) return "skipped";
      return bankTookBack(refId(event.data.object.payment_intent), stripeAccountId, "REFUNDED");
    default:
      return "skipped";
  }
}

/**
 * Take in one signed message from the processor. Each message is written
 * down once (WebhookEvent) and handled once; a repeat is answered without
 * doing anything again. A failure is kept with its reason and thrown, so
 * the processor sends it again.
 */
export async function handleStripeEvent(
  event: Stripe.Event,
): Promise<"processed" | "skipped" | "duplicate"> {
  try {
    await prisma.webhookEvent.create({
      data: {
        eventId: event.id,
        type: event.type,
        apiVersion: event.api_version,
        // Just enough to find it again; never the tenant's bank details.
        payload: { account: event.account ?? null, created: event.created },
      },
    });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === UNIQUE_VIOLATION)) throw e;
    const seen = await prisma.webhookEvent.findUnique({
      where: { eventId: event.id },
      select: { status: true },
    });
    if (seen?.status === "PROCESSED" || seen?.status === "SKIPPED") return "duplicate";
  }
  try {
    const outcome = await route(event);
    await prisma.webhookEvent.update({
      where: { eventId: event.id },
      data: {
        status: outcome === "skipped" ? "SKIPPED" : "PROCESSED",
        processedAt: new Date(),
        error: null,
      },
    });
    return outcome;
  } catch (e) {
    await prisma.webhookEvent.update({
      where: { eventId: event.id },
      data: { status: "FAILED", error: String(e).slice(0, 500) },
    });
    throw e;
  }
}

/**
 * The tenant just came back from the bank step. The processor's message is
 * usually a second or two behind them, so ask it directly: their Rent page
 * then shows the payment on its way straight away.
 */
export async function noteBankReturn(userId: string, sessionId: string): Promise<void> {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId) || !bankPaymentsAvailable()) return;
  try {
    const payment = await prisma.payment.findFirst({
      where: { providerRef: sessionId, payerUserId: userId, provider: "STRIPE", status: "REQUIRES_ACTION" },
      select: { orgId: true },
    });
    if (!payment) return;
    const account = await prisma.connectAccount.findUnique({
      where: { orgId: payment.orgId },
      select: { stripeAccountId: true },
    });
    if (!account) return;
    const session = await getStripe().checkout.sessions.retrieve(
      sessionId,
      {},
      { stripeAccount: account.stripeAccountId },
    );
    if (session.status !== "complete") return;
    const step = bankStep("checkout.session.completed", session.payment_status);
    if (!step) return;
    await applyBankStep({ session, stripeAccountId: account.stripeAccountId, step, at: new Date() });
  } catch (e) {
    // The page still loads; the processor's own message will catch it up.
    console.error("bank return check failed", e);
  }
}

/** A bank payment is left alone this long before we go and ask about it. */
const CATCH_UP_AFTER_MS = 6 * 60 * 60 * 1000;

/**
 * The safety net, run by the background tick: if one of the processor's
 * messages never reached us, a bank payment would sit "on its way" for
 * good. So for any that has been quiet for a while, ask the processor
 * where it stands and move it along.
 */
export async function catchUpBankPayments(limit = 20): Promise<number> {
  if (!bankPaymentsAvailable()) return 0;
  const quiet = await prisma.payment.findMany({
    where: {
      provider: "STRIPE",
      status: { in: ["REQUIRES_ACTION", "PROCESSING"] },
      providerRef: { not: null },
      updatedAt: { lt: new Date(Date.now() - CATCH_UP_AFTER_MS) },
    },
    orderBy: { updatedAt: "asc" },
    take: limit,
    select: { id: true, orgId: true, providerRef: true, status: true },
  });
  let moved = 0;
  for (const p of quiet) {
    try {
      const account = await prisma.connectAccount.findUnique({
        where: { orgId: p.orgId },
        select: { stripeAccountId: true },
      });
      if (!account || !p.providerRef) continue;
      const session = await getStripe().checkout.sessions.retrieve(
        p.providerRef,
        { expand: ["payment_intent"] },
        { stripeAccount: account.stripeAccountId },
      );
      const intent = typeof session.payment_intent === "object" ? session.payment_intent : null;
      let step: BankStep | null = null;
      if (session.status === "expired") step = "abandoned";
      else if (session.status === "complete") {
        if (session.payment_status === "paid") step = "arrived";
        else if (intent?.status === "requires_payment_method" || intent?.status === "canceled") step = "failed";
        else if (p.status === "REQUIRES_ACTION") step = "started";
      }
      if (step) {
        await applyBankStep({ session, stripeAccountId: account.stripeAccountId, step, at: new Date() });
        moved++;
      }
      // Still waiting: go to the back of the line until the next look.
      await prisma.payment.updateMany({
        where: { id: p.id, status: { in: ["REQUIRES_ACTION", "PROCESSING"] } },
        data: { updatedAt: new Date() },
      });
    } catch (e) {
      console.error("bank payment catch-up failed", p.id, e);
    }
  }
  return moved;
}
