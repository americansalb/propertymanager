/**
 * Bank payments (pure). A tenant pays straight from their bank account on
 * the processor's own page; the money goes to the owner's payout account,
 * never through ours. It takes about four business days, and the processor
 * tells us each step with a signed message.
 */

/** What we keep about an owner's payout account. */
export type AccountFacts = {
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  /** The account can take a payment from a US bank account. */
  bankPaymentsEnabled: boolean;
  requirementsDue: string[];
};

export function accountFacts(a: {
  charges_enabled?: boolean | null;
  payouts_enabled?: boolean | null;
  details_submitted?: boolean | null;
  capabilities?: { us_bank_account_ach_payments?: string | null } | null;
  requirements?: { currently_due?: string[] | null } | null;
}): AccountFacts {
  return {
    chargesEnabled: a.charges_enabled === true,
    payoutsEnabled: a.payouts_enabled === true,
    detailsSubmitted: a.details_submitted === true,
    bankPaymentsEnabled: a.capabilities?.us_bank_account_ach_payments === "active",
    requirementsDue: a.requirements?.currently_due ?? [],
  };
}

/** Where a bank payment stands after one of the processor's messages. */
export type BankStep =
  /** The tenant said yes at their bank. The money has not moved yet. */
  | "started"
  /** The money arrived. */
  | "arrived"
  /** The bank said no. */
  | "failed"
  /** The tenant never finished. */
  | "abandoned";

export function bankStep(eventType: string, paymentStatus: string | null | undefined): BankStep | null {
  switch (eventType) {
    case "checkout.session.completed":
      if (paymentStatus === "paid") return "arrived";
      if (paymentStatus === "unpaid") return "started";
      return null;
    case "checkout.session.async_payment_succeeded":
      return "arrived";
    case "checkout.session.async_payment_failed":
      return "failed";
    case "checkout.session.expired":
      return "abandoned";
    default:
      return null;
  }
}

/** The smallest bank payment the processor takes. */
export const BANK_MIN_CENTS = 100;

/** How long a tenant has to finish at their bank before the try is dropped. */
export const BANK_STEP_MINUTES = 60;

/** A processor id as a string, whether it came bare or as a whole object. */
export function refId(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id;
}
