import { describe, expect, it } from "vitest";
import { accountFacts, bankStep, refId } from "@/lib/bank-pay";

describe("accountFacts", () => {
  it("is all off for an account that has only been started", () => {
    expect(accountFacts({})).toEqual({
      chargesEnabled: false,
      payoutsEnabled: false,
      detailsSubmitted: false,
      bankPaymentsEnabled: false,
      requirementsDue: [],
    });
  });
  it("takes bank payments only when that ability is active", () => {
    const base = { charges_enabled: true, payouts_enabled: true, details_submitted: true };
    expect(
      accountFacts({ ...base, capabilities: { us_bank_account_ach_payments: "active" } }).bankPaymentsEnabled,
    ).toBe(true);
    expect(
      accountFacts({ ...base, capabilities: { us_bank_account_ach_payments: "pending" } }).bankPaymentsEnabled,
    ).toBe(false);
    expect(accountFacts({ ...base, capabilities: null }).bankPaymentsEnabled).toBe(false);
  });
  it("keeps what the processor still wants from the owner", () => {
    expect(accountFacts({ requirements: { currently_due: ["external_account"] } }).requirementsDue).toEqual([
      "external_account",
    ]);
  });
});

describe("bankStep", () => {
  it("treats a finished bank step as started, not arrived", () => {
    expect(bankStep("checkout.session.completed", "unpaid")).toBe("started");
  });
  it("counts money only when the processor says it arrived", () => {
    expect(bankStep("checkout.session.completed", "paid")).toBe("arrived");
    expect(bankStep("checkout.session.async_payment_succeeded", "paid")).toBe("arrived");
  });
  it("knows a decline and a try nobody finished", () => {
    expect(bankStep("checkout.session.async_payment_failed", "unpaid")).toBe("failed");
    expect(bankStep("checkout.session.expired", "unpaid")).toBe("abandoned");
  });
  it("ignores everything else", () => {
    expect(bankStep("checkout.session.completed", "no_payment_required")).toBeNull();
    expect(bankStep("payment_intent.created", "paid")).toBeNull();
  });
});

describe("refId", () => {
  it("reads an id bare or from a whole object", () => {
    expect(refId("pi_1")).toBe("pi_1");
    expect(refId({ id: "pi_2" })).toBe("pi_2");
    expect(refId(null)).toBeNull();
  });
});
