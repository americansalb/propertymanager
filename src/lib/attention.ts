import { formatCents } from "@/lib/money";
import { unitTitle } from "@/lib/units";

/**
 * The attention engine (pure logic, no DB).
 *
 * The dashboard is one engine from first login to the thousandth: a
 * prioritized queue of "things needing the landlord". Day 0 renders setup
 * gaps; year 3 renders operations exceptions. Each milestone adds item
 * builders here; the surface never changes shape.
 */

export type AttentionClass =
  | "EMERGENCY"
  | "MONEY_ON_YOU" // money waiting on the landlord (confirm a payment, compare prices)
  | "MONEY_TO_YOU" // money owed to the landlord (late rent)
  | "PEOPLE" // someone is waiting for an answer
  | "EXPIRING" // leases, credentials
  | "OPTIMIZATION" // vacancy, pricing
  | "SETUP"; // onboarding gaps, housekeeping

export const CLASS_ORDER: Record<AttentionClass, number> = {
  EMERGENCY: 0,
  MONEY_ON_YOU: 1,
  MONEY_TO_YOU: 2,
  PEOPLE: 3,
  EXPIRING: 4,
  OPTIMIZATION: 5,
  SETUP: 6,
};

export type AttentionItem = {
  id: string;
  kind: "vacancy" | "sample" | "late-rent" | "quotes" | "confirm-payment" | "message" | "pay-setup";
  cls: AttentionClass;
  title: string;
  meta?: string;
  /** Dollars at stake, used for ordering within a class. */
  stakeCents?: number;
  action: { label: string; href: string };
  /** Optional entity reference (e.g. propertyId) for kind-specific UI. */
  refId?: string;
};

/** Class first, then biggest dollars, then stable by id. */
export function sortAttention(items: AttentionItem[]): AttentionItem[] {
  return [...items].sort(
    (a, b) =>
      CLASS_ORDER[a.cls] - CLASS_ORDER[b.cls] ||
      (b.stakeCents ?? 0) - (a.stakeCents ?? 0) ||
      a.id.localeCompare(b.id),
  );
}

export type VacantUnitInput = {
  unitId: string;
  unitNumber: string;
  propertyId: string;
  propertyName: string;
  marketRentCents: number | null;
};

export function buildVacancyItems(vacant: VacantUnitInput[]): AttentionItem[] {
  return vacant.map((u) => ({
    id: `vacancy:${u.unitId}`,
    kind: "vacancy" as const,
    cls: "OPTIMIZATION" as const,
    title: `${unitTitle(u.unitNumber)} at ${u.propertyName} is vacant`,
    meta:
      u.marketRentCents != null
        ? `Asking ${formatCents(u.marketRentCents)} a month`
        : "No asking rent set yet",
    stakeCents: u.marketRentCents ?? 0,
    // Straight to the unit: that is where a tenant gets added.
    action: {
      label: "Open",
      href: `/landlord/properties/${u.propertyId}/units/${u.unitId}`,
    },
    refId: u.propertyId,
  }));
}

export type LateRentInput = {
  leaseId: string;
  tenantName: string | null;
  /** "Unit 2F at Oakdale Duplex". */
  place: string;
  openCents: number;
  daysLate: number;
};

/** Overdue rent: the "money owed to you" rows on the home page. */
export function buildLateRentItems(late: LateRentInput[]): AttentionItem[] {
  return late.map((l) => ({
    id: `late-rent:${l.leaseId}`,
    kind: "late-rent" as const,
    cls: "MONEY_TO_YOU" as const,
    title: `${l.tenantName ?? "Rent"} is ${l.daysLate} day${l.daysLate === 1 ? "" : "s"} late`,
    meta: `${formatCents(l.openCents)} owed, ${l.place}`,
    stakeCents: l.openCents,
    // Straight to the tenant, where the payment gets written down.
    action: { label: "Open", href: `/landlord/tenants/${l.leaseId}` },
    refId: l.leaseId,
  }));
}

export type PaymentToConfirmInput = {
  paymentId: string;
  who: string;
  amountCents: number;
  /** "Zelle", "Check", or the owner's own way. */
  method: string;
};

/** A tenant says they sent money: it counts once the owner sees it arrive. */
export function buildConfirmItems(sent: PaymentToConfirmInput[]): AttentionItem[] {
  return sent.map((p) => ({
    id: `confirm-payment:${p.paymentId}`,
    kind: "confirm-payment" as const,
    cls: "MONEY_ON_YOU" as const,
    title: `${p.who} says they sent ${formatCents(p.amountCents)}`,
    meta: `By ${p.method}. Confirm it once you see it arrive.`,
    stakeCents: p.amountCents,
    action: { label: "Open", href: "/landlord/rent#confirm" },
    refId: p.paymentId,
  }));
}

export type MessageWaitingInput = { leaseId: string; who: string; place: string };

/** The tenant wrote last: they are waiting on the owner. */
export function buildMessageItems(waiting: MessageWaitingInput[]): AttentionItem[] {
  return waiting.map((m) => ({
    id: `message:${m.leaseId}`,
    kind: "message" as const,
    cls: "PEOPLE" as const,
    title: `${m.who} wrote to you`,
    meta: m.place,
    action: { label: "Open", href: `/landlord/messages/${m.leaseId}` },
    refId: m.leaseId,
  }));
}

/** Tenants are on a lease but have no way to pay from their Rent page. */
export function buildPaySetupItem(): AttentionItem {
  return {
    id: "pay-setup",
    kind: "pay-setup",
    cls: "SETUP",
    title: "Say how your tenants pay you",
    meta: "Add your Zelle or where a check goes. Then they can pay from their Rent page.",
    action: { label: "Open", href: "/landlord/rent/ways" },
  };
}

export type QuotesWaitingInput = {
  requestId: string;
  title: string;
  unitNumber: string | null;
  propertyName: string;
  /** How many prices are in. */
  count: number;
  /** The lowest "at most" among them, in cents. */
  lowestCents: number;
};

/** Prices in from repair people, waiting for the owner's yes. */
export function buildQuoteItems(waiting: QuotesWaitingInput[]): AttentionItem[] {
  return waiting.map((w) => ({
    id: `quotes:${w.requestId}`,
    kind: "quotes" as const,
    cls: "MONEY_ON_YOU" as const,
    title:
      w.count === 1
        ? `1 price is in for: ${w.title}`
        : `${w.count} prices to compare for: ${w.title}`,
    meta: `${w.count === 1 ? "" : "From "}${formatCents(w.lowestCents)}, ${
      w.unitNumber ? `${unitTitle(w.unitNumber)} at ` : ""
    }${w.propertyName}`,
    stakeCents: w.lowestCents,
    action: { label: "Open", href: `/landlord/maintenance/${w.requestId}` },
    refId: w.requestId,
  }));
}

export function buildSampleItem(sample: { id: string; name: string }): AttentionItem {
  return {
    id: `sample:${sample.id}`,
    kind: "sample",
    cls: "SETUP",
    title: "This is a sample property",
    meta: "It is here to look around in. Remove it whenever you like.",
    action: { label: "Open", href: `/landlord/properties/${sample.id}` },
    refId: sample.id,
  };
}

// ── Setup chain (the day-0 instance of attention) ──────────────────────────

export type SetupStep = {
  key: "property" | "rents" | "invite" | "bank";
  label: string;
  done: boolean;
  /** Built in a later milestone; shown greyed with a "soon" tag. */
  soon?: boolean;
  href?: string;
};

export type SetupState = { steps: SetupStep[]; complete: boolean };

export function computeSetup(input: {
  propertyCount: number;
  unitsWithRent: number;
  /** TENANT invitations ever sent (accepted ones included). */
  tenantInvites: number;
  /** Tenants actually linked to a lease. */
  tenantsJoined: number;
}): SetupState {
  const steps: SetupStep[] = [
    {
      key: "property",
      label: "Add your first property",
      done: input.propertyCount > 0,
      href: "/landlord/properties/new",
    },
    {
      key: "rents",
      label: "Set the rent",
      done: input.unitsWithRent > 0,
      href: "/landlord/properties",
    },
    {
      key: "invite",
      label: "Invite your tenant",
      done: input.tenantInvites > 0 || input.tenantsJoined > 0,
      href: "/landlord/properties",
    },
    { key: "bank", label: "Connect your bank", done: false, soon: true },
  ];
  // Complete = everything buildable today is done; "soon" steps re-open the
  // chain when their milestones ship.
  const complete = steps.filter((s) => !s.soon).every((s) => s.done);
  return { steps, complete };
}
