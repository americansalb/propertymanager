"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { formatCents } from "@/lib/money";
import { bankCharge, wayLabel, type FeePayer, type PayWay } from "@/lib/pay-ways";
import { inputCls } from "@/components/ui";
import { useToast } from "@/components/ui-feedback";
import { IconChevronLeft, IconChevronRight } from "@/components/icons";
import { PayWayMark } from "@/components/pay-way-mark";

export type PayFlowProps = {
  orgName: string;
  /** What they can pay right now: owed, less anything already on its way. */
  payableCents: number;
  /** A few words that tell the owner whose money it is: "Rent, Unit 1F". */
  memo: string;
  ways: PayWay[];
  zelleContact: string | null;
  zelleName: string | null;
  checkPayableTo: string | null;
  checkDeliverTo: string | null;
  otherPayLabel: string | null;
  otherPayDetails: string | null;
  bankFeePaidBy: FeePayer;
};

/** Today on the tenant's own calendar, as YYYY-MM-DD. */
function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function toCents(dollars: string): number | null {
  const n = Number(dollars.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

const quietLink =
  "inline-flex min-h-9 items-center rounded-lg px-1 text-sm font-medium text-patina underline underline-offset-4 hover:text-stone-900";
const bigButton =
  "inline-flex min-h-14 w-full items-center justify-center rounded-2xl bg-keep-deep px-6 text-lg font-semibold text-white transition hover:bg-patina active:translate-y-px disabled:pointer-events-none disabled:opacity-50";

/** One line of what to do: a soft label, the thing itself, a way to copy it. */
function Detail({ label, value, copy }: { label: string; value: string; copy?: boolean }) {
  const { push: toast } = useToast();
  return (
    <div className="flex items-center justify-between gap-3 py-3.5">
      <div className="min-w-0">
        <p className="text-sm text-stone-500">{label}</p>
        <p className="mt-0.5 whitespace-pre-line break-words text-lg font-semibold text-stone-900">
          {value}
        </p>
      </div>
      {copy && (
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(
              () => toast("Copied."),
              () => toast("Could not copy. Press and hold to copy it.", "bad"),
            );
          }}
          className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-patina-tint px-4 text-sm font-semibold text-patina transition hover:bg-patina hover:text-white"
        >
          Copy
        </button>
      )}
    </div>
  );
}

/**
 * Paying rent in two taps: pick how, then do it. The amount is the hero of
 * every screen. Zelle, a check and the owner's own way end with "I sent
 * it", which tells the owner to look for the money; a bank payment hands
 * over to the bank step.
 */
export function PayRentFlow(p: PayFlowProps) {
  const router = useRouter();
  const id = useId();
  const only = p.ways.length === 1 ? p.ways[0]! : null;
  const [way, setWay] = useState<PayWay | null>(only);
  const [amount, setAmount] = useState((p.payableCents / 100).toFixed(2));
  const [editing, setEditing] = useState(false);
  const [sentOn, setSentOn] = useState(todayLocal());
  const [otherDay, setOtherDay] = useState(false);
  const [busy, setBusy] = useState(false);
  // What they sent, kept apart from the page's numbers, which move once it is on its way.
  const [sentCents, setSentCents] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cents = toCents(amount);
  const tooMuch = cents != null && cents > p.payableCents;
  const valid = cents != null && !tooMuch;
  const shown = formatCents(valid ? cents : p.payableCents);
  const settings = { otherPayLabel: p.otherPayLabel };

  async function sent() {
    if (!valid || !way || way === "bank") return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/v1/tenant/payments/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ way, amountCents: cents, sentOn }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? "Something went wrong. Nothing was sent to your landlord.");
      return;
    }
    setSentCents(cents);
    router.refresh();
  }

  async function payFromBank() {
    if (!valid) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/v1/tenant/payments/bank", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amountCents: cents }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; url?: string };
    if (!res.ok || !data.url) {
      setBusy(false);
      setError(data.error ?? "Something went wrong. Your bank was not charged.");
      return;
    }
    // Off to the bank step; it brings them back to the Rent page.
    window.location.assign(data.url);
  }

  // ── Done ─────────────────────────────────────────────────────────────────
  if (sentCents != null) {
    return (
      <div className="animate-step flex flex-col items-center px-2 py-8 text-center">
        <span
          aria-hidden="true"
          className="flex h-20 w-20 items-center justify-center rounded-full bg-patina text-4xl font-bold text-white"
        >
          ✓
        </span>
        <h1 className="mt-6 text-3xl font-semibold tracking-tight text-stone-900">
          {p.orgName} has been told
        </h1>
        <p className="mt-2 max-w-sm text-lg text-stone-600">
          Your {formatCents(sentCents)} shows as on its way until they see it arrive. Nothing else to do.
        </p>
        <Link href="/tenant/payments" className={`${bigButton} mt-8 sm:w-auto sm:min-w-64`}>
          Done
        </Link>
      </div>
    );
  }

  // ── How do you want to pay? ──────────────────────────────────────────────
  if (!way) {
    const fee = bankCharge(p.payableCents, p.bankFeePaidBy).tenantFeeCents;
    const line: Record<PayWay, string> = {
      bank: "Straight from your bank account",
      zelle: "From your bank's app, in minutes",
      check: "By mail or dropped off",
      other: "The way you and your landlord agreed",
    };
    return (
      <div className="animate-step">
        <p className="text-center text-[15px] text-stone-500">You are paying</p>
        <p className="mt-1 text-center text-5xl font-semibold tabular-nums tracking-tight text-stone-900">
          {formatCents(p.payableCents)}
        </p>
        <h1 className="mt-8 text-xl font-semibold tracking-tight text-stone-900">
          How do you want to pay?
        </h1>
        <div className="mt-3 grid gap-3">
          {p.ways.map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => {
                setError(null);
                setWay(w);
              }}
              className="group flex min-h-20 items-center gap-4 rounded-2xl border border-stone-200 bg-white p-4 text-left transition hover:border-patina hover:bg-patina-tint/40 active:translate-y-px"
            >
              <PayWayMark way={w} />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="text-lg font-semibold text-stone-900">
                    {wayLabel(w, settings)}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[13px] font-medium ${
                      w === "bank" && fee > 0
                        ? "bg-stone-100 text-stone-600"
                        : "bg-patina-tint text-patina"
                    }`}
                  >
                    {w === "bank" && fee > 0 ? `${formatCents(fee)} fee` : "No fee"}
                  </span>
                </span>
                <span className="mt-0.5 block text-sm text-stone-500">{line[w]}</span>
              </span>
              <IconChevronRight className="h-4 w-4 shrink-0 text-stone-300 transition group-hover:translate-x-0.5 group-hover:text-patina" />
            </button>
          ))}
        </div>
      </div>
    );
  }

  // ── The amount: big, and changeable only if they ask ─────────────────────
  const verb =
    way === "bank"
      ? "Pay from your bank"
      : way === "zelle"
        ? "Send with Zelle"
        : way === "check"
          ? "Write a check for"
          : `Pay by ${wayLabel("other", settings)}`;

  const header = (
    <>
      {!only && (
        <button
          type="button"
          onClick={() => {
            setWay(null);
            setError(null);
          }}
          className="-ml-2 inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-stone-500 transition hover:bg-stone-100 hover:text-stone-800"
        >
          <IconChevronLeft className="h-3 w-3" /> Another way
        </button>
      )}
      <div className="mt-2 flex flex-col items-center text-center">
        <PayWayMark way={way} />
        <h1 className="mt-4 text-[15px] font-medium text-stone-500">{verb}</h1>
        {editing ? (
          <div className="mt-2 w-full max-w-60">
            <label htmlFor={`${id}-amt`} className="sr-only">
              Amount
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-2xl text-stone-400">
                $
              </span>
              <input
                id={`${id}-amt`}
                autoFocus
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setError(null);
                }}
                inputMode="decimal"
                className={`${inputCls} pl-10 text-center text-3xl font-semibold tabular-nums`}
              />
            </div>
            {(tooMuch || cents == null) && (
              <p role="alert" className="mt-2 text-sm font-medium text-red-700">
                {tooMuch
                  ? `The most you can pay now is ${formatCents(p.payableCents)}.`
                  : "Enter the amount."}
              </p>
            )}
          </div>
        ) : (
          <>
            <p className="mt-1 text-5xl font-semibold tabular-nums tracking-tight text-stone-900">
              {shown}
            </p>
            <button type="button" onClick={() => setEditing(true)} className={`${quietLink} mt-1`}>
              Pay a different amount
            </button>
          </>
        )}
      </div>
    </>
  );

  const problem = error && (
    <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
      {error}
    </p>
  );

  // ── From your bank ───────────────────────────────────────────────────────
  if (way === "bank") {
    const charge = bankCharge(valid ? cents : p.payableCents, p.bankFeePaidBy);
    return (
      <div className="animate-step">
        {header}
        {charge.tenantFeeCents > 0 && (
          <dl className="mt-6 rounded-2xl bg-stone-50 px-4 py-1 text-[15px]">
            <div className="flex justify-between gap-4 py-2.5">
              <dt className="text-stone-600">Bank payment fee</dt>
              <dd className="font-medium tabular-nums text-stone-900">
                {formatCents(charge.tenantFeeCents)}
              </dd>
            </div>
            <div className="flex justify-between gap-4 border-t border-stone-200 py-2.5">
              <dt className="text-stone-600">Leaves your account</dt>
              <dd className="font-semibold tabular-nums text-stone-900">
                {formatCents(charge.totalCents)}
              </dd>
            </div>
          </dl>
        )}
        {problem}
        <button onClick={() => void payFromBank()} disabled={busy || !valid} className={`${bigButton} mt-6`}>
          {busy ? "One moment…" : "Continue to your bank"}
        </button>
        <p className="mt-3 text-center text-sm text-stone-500">
          You pick your bank on the next page. It takes about four business days to arrive.
          {charge.tenantFeeCents > 0 && p.ways.length > 1
            ? " The other ways to pay have no fee."
            : ""}
        </p>
      </div>
    );
  }

  // ── You send it, then say so ─────────────────────────────────────────────
  return (
    <div className="animate-step">
      {header}
      <div className="mt-6 divide-y divide-stone-200 rounded-2xl bg-stone-50 px-4">
        {way === "zelle" && (
          <>
            <Detail label="Send it to" value={p.zelleContact ?? ""} copy />
            {p.zelleName && <Detail label="You should see this name" value={p.zelleName} />}
          </>
        )}
        {way === "check" && (
          <>
            <Detail label="Make it out to" value={p.checkPayableTo ?? ""} />
            {p.checkDeliverTo && <Detail label="Mail or bring it to" value={p.checkDeliverTo} />}
          </>
        )}
        {way === "other" && <Detail label="How" value={p.otherPayDetails ?? ""} />}
        <Detail label={way === "check" ? "On the memo line" : "In the note"} value={p.memo} copy={way !== "check"} />
      </div>
      {problem}
      <button onClick={() => void sent()} disabled={busy || !valid} className={`${bigButton} mt-6`}>
        {busy ? "One moment…" : "I sent it"}
      </button>
      <div className="mt-3 text-center text-sm text-stone-500">
        {otherDay ? (
          <span className="inline-flex flex-wrap items-center justify-center gap-2">
            <label htmlFor={`${id}-day`}>Sent on</label>
            <input
              id={`${id}-day`}
              type="date"
              value={sentOn}
              max={todayLocal()}
              onChange={(e) => {
                setSentOn(e.target.value);
                setError(null);
              }}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-base text-stone-900 focus:border-patina focus:outline-none focus:ring-2 focus:ring-patina/25"
            />
          </span>
        ) : (
          <>
            Tap after you have sent it. {p.orgName} is told right away.{" "}
            <button type="button" onClick={() => setOtherDay(true)} className={quietLink}>
              Sent it on another day?
            </button>
          </>
        )}
      </div>
    </div>
  );
}
