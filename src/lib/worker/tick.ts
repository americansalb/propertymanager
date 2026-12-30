/**
 * The background tick: one pass of work that cannot happen inside a web
 * request. A Render Cron job pokes the secured endpoint that calls this; it
 * runs in the web service and reuses its Prisma pool, so it adds no new
 * connections to the shared Postgres.
 *
 * Safe to run on overlapping schedules: every unit is claimed atomically, so
 * two ticks never double-process a row and no instance-global lock is needed.
 * It creates rent and late fees, catches up bank payments whose message
 * never arrived, and flushes pending EMAIL notifications.
 */
import { prisma } from "@/lib/db";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail, shouldRetryEmail } from "@/lib/notifications";
import { generateRentCharges, applyLateFees } from "@/lib/services/charges";
import { applyCredits } from "@/lib/services/rent";
import { catchUpBankPayments } from "@/lib/services/bank-pay";

export type TickSummary = {
  rentChargesCreated: number;
  lateFeesCreated: number;
  bankPaymentsMoved: number;
  emailsSent: number;
  emailsFailed: number;
};

const DEFAULT_EMAIL_BATCH = 25;

export async function runTick(opts?: { emailBatch?: number }): Promise<TickSummary> {
  // Idempotent generators, safe to run every tick: each charge is created at
  // most once by its (lease, type, period) unique.
  const rentChargesCreated = await generateRentCharges();
  // Bank payments whose message never reached us, then money already here
  // onto the new rent, all before anything is called late.
  const bankPaymentsMoved = await catchUpBankPayments().catch((e) => {
    console.error("bank catch-up failed", e);
    return 0;
  });
  await applyCredits({});
  const lateFeesCreated = await applyLateFees();
  const emails = await flushPendingEmails(opts?.emailBatch ?? DEFAULT_EMAIL_BATCH);
  return { rentChargesCreated, lateFeesCreated, bankPaymentsMoved, ...emails };
}

async function flushPendingEmails(
  limit: number,
): Promise<{ emailsSent: number; emailsFailed: number }> {
  const pending = await prisma.notification.findMany({
    where: { channel: "EMAIL", emailedAt: null },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  });

  let emailsSent = 0;
  let emailsFailed = 0;
  for (const { id } of pending) {
    // Atomic claim: stamp emailedAt only while still null. count 0 means
    // another tick already owns this one, so skip it.
    const claim = await prisma.notification.updateMany({
      where: { id, emailedAt: null },
      data: { emailedAt: new Date() },
    });
    if (claim.count !== 1) continue;

    const n = await prisma.notification.findUnique({
      where: { id },
      select: { title: true, body: true, linkUrl: true, user: { select: { email: true } } },
    });
    if (!n) continue;

    const result = await sendEmail({ to: n.user.email, ...notificationEmail(n) });
    if (shouldRetryEmail(result)) {
      // Transient failure: release the claim so a later tick retries.
      await prisma.notification.updateMany({ where: { id }, data: { emailedAt: null } });
      emailsFailed++;
    } else {
      emailsSent++;
    }
  }
  return { emailsSent, emailsFailed };
}
