/**
 * How a tenant can pay (pure). An owner offers a way by filling in its
 * details: a Zelle email or phone, who a check is made out to, or another
 * way they name themselves. A bank payment is offered when the owner's
 * payout account can take one.
 *
 * Zelle, check and the owner's own way never cost the tenant anything. A
 * bank payment costs the processor's fee; the owner decides who covers it.
 */

export const PAY_WAYS = ["bank", "zelle", "check", "other"] as const;
export type PayWay = (typeof PAY_WAYS)[number];
/** The ways where the tenant sends money themselves, then says so. */
export type SendWay = Exclude<PayWay, "bank">;

export type FeePayer = "OWNER" | "TENANT";

export type PaySettings = {
  zelleContact: string | null;
  zelleName: string | null;
  checkPayableTo: string | null;
  checkDeliverTo: string | null;
  otherPayLabel: string | null;
  otherPayDetails: string | null;
  bankFeePaidBy: FeePayer;
};

const filled = (s: string | null | undefined) => Boolean(s && s.trim() !== "");

/** The ways on offer, in the order a tenant sees them. */
export function offeredWays(s: PaySettings, bankReady: boolean): PayWay[] {
  const ways: PayWay[] = [];
  if (bankReady) ways.push("bank");
  if (filled(s.zelleContact)) ways.push("zelle");
  if (filled(s.checkPayableTo)) ways.push("check");
  if (filled(s.otherPayLabel) && filled(s.otherPayDetails)) ways.push("other");
  return ways;
}

/** What a tenant calls each way. The owner names their own. */
export function wayLabel(way: PayWay, s: Pick<PaySettings, "otherPayLabel">): string {
  if (way === "bank") return "Bank payment";
  if (way === "zelle") return "Zelle";
  if (way === "check") return "Check";
  return s.otherPayLabel?.trim() || "Another way";
}

/**
 * Who really pays the bank payment fee. A tenant is only ever asked to pay
 * it while they also have a way to pay that costs them nothing (Zelle, a
 * check, the owner's own way). Without one, the owner covers it.
 */
export function feePayerFor(s: PaySettings): FeePayer {
  return s.bankFeePaidBy === "TENANT" && offeredWays(s, false).length > 0 ? "TENANT" : "OWNER";
}

/** The same name in the middle of a sentence: "by Zelle, check or bank payment". */
export function wayInSentence(way: PayWay, s: Pick<PaySettings, "otherPayLabel">): string {
  if (way === "bank") return "bank payment";
  if (way === "check") return "check";
  return wayLabel(way, s);
}

/** "Zelle", "Zelle or check", "bank payment, Zelle or check". */
export function listWays(ways: PayWay[], s: Pick<PaySettings, "otherPayLabel">): string {
  const names = ways.map((w) => wayInSentence(w, s));
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}

// ── The bank payment fee ────────────────────────────────────────────────────

/** The processor's cut of an ACH bank payment: 0.8%, never more than $5. */
export const BANK_FEE_BPS = 80;
export const BANK_FEE_CAP_CENTS = 500;

/** The processor's cut of a bank payment of this size. */
export function bankFeeWithin(totalCents: number): number {
  if (!Number.isInteger(totalCents) || totalCents <= 0) return 0;
  return Math.min(BANK_FEE_CAP_CENTS, Math.round((totalCents * BANK_FEE_BPS) / 10_000));
}

/**
 * The fee to add on top so the owner still receives the whole amount once
 * the processor takes its cut of the total. Never short: rounds up.
 */
export function bankFeeOnTop(amountCents: number): number {
  if (!Number.isInteger(amountCents) || amountCents <= 0) return 0;
  return Math.min(
    BANK_FEE_CAP_CENTS,
    Math.ceil((amountCents * BANK_FEE_BPS) / (10_000 - BANK_FEE_BPS)),
  );
}

export type BankCharge = {
  /** What goes toward rent. */
  amountCents: number;
  /** What the tenant pays on top (0 when the owner covers the fee). */
  tenantFeeCents: number;
  /** What leaves the tenant's bank account. */
  totalCents: number;
  /** About what the owner gives up to the processor (0 when the tenant pays). */
  ownerFeeCents: number;
};

/** One bank payment, split the way the owner chose. */
export function bankCharge(amountCents: number, feePaidBy: FeePayer): BankCharge {
  if (feePaidBy === "TENANT") {
    const fee = bankFeeOnTop(amountCents);
    return { amountCents, tenantFeeCents: fee, totalCents: amountCents + fee, ownerFeeCents: 0 };
  }
  return {
    amountCents,
    tenantFeeCents: 0,
    totalCents: amountCents,
    ownerFeeCents: bankFeeWithin(amountCents),
  };
}

// ── What a tenant can still pay ─────────────────────────────────────────────

/**
 * What a tenant can start paying right now: what they owe, less anything
 * already on its way (a bank payment that has not cleared, or money they
 * said they sent that the owner has not confirmed yet).
 */
export function payableCents(owedCents: number, onItsWayCents: number): number {
  return Math.max(0, owedCents - Math.max(0, onItsWayCents));
}
