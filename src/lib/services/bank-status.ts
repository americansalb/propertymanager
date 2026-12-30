/**
 * Can this owner take bank payments? Derived, never stored as a switch:
 * the platform has a processor key, and the owner's payout account has
 * finished setting up and can take ACH.
 */
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";

export type BankStatus = {
  /** The platform itself can process bank payments at all. */
  available: boolean;
  /** The owner started setting up a payout account. */
  started: boolean;
  /** Tenants can pay from their bank right now. */
  ready: boolean;
};

export function bankPaymentsAvailable(): boolean {
  return Boolean(env.STRIPE_SECRET_KEY);
}

export async function getBankStatus(orgId: string): Promise<BankStatus> {
  const available = bankPaymentsAvailable();
  if (!available) return { available, started: false, ready: false };
  const account = await prisma.connectAccount.findUnique({
    where: { orgId },
    select: { chargesEnabled: true, bankPaymentsEnabled: true },
  });
  return {
    available,
    started: account != null,
    ready: Boolean(account?.chargesEnabled && account.bankPaymentsEnabled),
  };
}
