import { describe, expect, it } from "vitest";
import {
  bankCharge,
  bankFeeOnTop,
  bankFeeWithin,
  feePayerFor,
  listWays,
  offeredWays,
  payableCents,
  wayLabel,
  type PaySettings,
} from "@/lib/pay-ways";

const none: PaySettings = {
  zelleContact: null,
  zelleName: null,
  checkPayableTo: null,
  checkDeliverTo: null,
  otherPayLabel: null,
  otherPayDetails: null,
  bankFeePaidBy: "OWNER",
};

describe("offeredWays", () => {
  it("offers nothing until the owner fills something in", () => {
    expect(offeredWays(none, false)).toEqual([]);
  });

  it("offers a way once its details are there, bank first", () => {
    const s = { ...none, zelleContact: "dana@example.com", checkPayableTo: "Dana LLC" };
    expect(offeredWays(s, false)).toEqual(["zelle", "check"]);
    expect(offeredWays(s, true)).toEqual(["bank", "zelle", "check"]);
  });

  it("needs both the name and the how for the owner's own way", () => {
    expect(offeredWays({ ...none, otherPayLabel: "Venmo" }, false)).toEqual([]);
    expect(
      offeredWays({ ...none, otherPayLabel: "Venmo", otherPayDetails: "@dana" }, false),
    ).toEqual(["other"]);
  });

  it("calls the owner's own way by the owner's name for it", () => {
    expect(wayLabel("other", { otherPayLabel: "Venmo" })).toBe("Venmo");
    expect(wayLabel("other", { otherPayLabel: null })).toBe("Another way");
    expect(wayLabel("bank", none)).toBe("Bank payment");
  });
});

describe("the bank payment fee", () => {
  it("is 0.8% and never more than $5", () => {
    expect(bankFeeWithin(50_000)).toBe(400);
    expect(bankFeeWithin(62_500)).toBe(500);
    expect(bankFeeWithin(185_000)).toBe(500);
  });

  it("on top, leaves the owner whole after the processor's cut", () => {
    for (const rent of [1, 999, 50_000, 61_999, 62_000, 62_500, 185_000, 999_999]) {
      const fee = bankFeeOnTop(rent);
      const total = rent + fee;
      expect(total - bankFeeWithin(total)).toBeGreaterThanOrEqual(rent);
      expect(fee).toBeLessThanOrEqual(500);
    }
  });

  it("adds the fee for the tenant only when the owner passes it on", () => {
    expect(bankCharge(185_000, "TENANT")).toEqual({
      amountCents: 185_000,
      tenantFeeCents: 500,
      totalCents: 185_500,
      ownerFeeCents: 0,
    });
    expect(bankCharge(185_000, "OWNER")).toEqual({
      amountCents: 185_000,
      tenantFeeCents: 0,
      totalCents: 185_000,
      ownerFeeCents: 500,
    });
  });
});

describe("payableCents", () => {
  it("is what they owe less what is already on its way, never below zero", () => {
    expect(payableCents(185_000, 0)).toBe(185_000);
    expect(payableCents(185_000, 100_000)).toBe(85_000);
    expect(payableCents(185_000, 200_000)).toBe(0);
  });
});

describe("feePayerFor and listWays", () => {
  const asked: PaySettings = { ...none, bankFeePaidBy: "TENANT" };
  it("only asks a tenant for the fee while a free way is on", () => {
    expect(feePayerFor(asked)).toBe("OWNER");
    expect(feePayerFor({ ...asked, zelleContact: "a@b.co" })).toBe("TENANT");
    expect(feePayerFor({ ...asked, zelleContact: "a@b.co", bankFeePaidBy: "OWNER" })).toBe("OWNER");
  });
  it("names the ways the way a sentence would", () => {
    expect(listWays(["zelle"], none)).toBe("Zelle");
    expect(listWays(["bank", "zelle", "check"], none)).toBe("bank payment, Zelle or check");
    expect(listWays(["check", "other"], { otherPayLabel: "Venmo" })).toBe("check or Venmo");
    expect(listWays([], none)).toBe("");
  });
});
