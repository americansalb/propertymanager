"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Pill, buttonCls } from "@/components/ui";
import { useToast } from "@/components/ui-feedback";
import { PayWayMark } from "@/components/pay-way-mark";
import { formatCents } from "@/lib/money";
import { bankCharge, type FeePayer } from "@/lib/pay-ways";

/**
 * Bank payments on "How tenants pay you". Three states, one thing to do in
 * each: set up a payout account, finish setting it up, or (once it is on)
 * choose who pays the fee.
 */
export function BankCard({
  started,
  ready,
  feePaidBy,
  hasFreeWay,
  exampleCents,
}: {
  /** The owner began setting up a payout account. */
  started: boolean;
  /** Tenants can pay from their bank right now. */
  ready: boolean;
  feePaidBy: FeePayer;
  /** A way that costs the tenant nothing is on (Zelle, check, their own). */
  hasFreeWay: boolean;
  /** A real rent of theirs, to show the fee on. */
  exampleCents: number;
}) {
  const router = useRouter();
  const { push: toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function setUp() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/v1/landlord/bank/setup", { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as { error?: string; url?: string };
    if (!res.ok || !data.url) {
      setBusy(false);
      setError(data.error ?? "Something went wrong. Nothing changed.");
      return;
    }
    window.location.assign(data.url);
  }

  async function choose(payer: FeePayer) {
    if (payer === feePaidBy || busy) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/v1/landlord/pay-settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bankFeePaidBy: payer }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? "Something went wrong. Nothing changed.");
      return;
    }
    toast(payer === "TENANT" ? "Saved. Your tenant pays the fee." : "Saved. You pay the fee.");
    router.refresh();
  }

  const owner = bankCharge(exampleCents, "OWNER");
  const tenant = bankCharge(exampleCents, "TENANT");
  const rent = formatCents(exampleCents);
  const choices: Array<{ payer: FeePayer; title: string; line: string }> = [
    {
      payer: "OWNER",
      title: "I pay it",
      line: `On ${rent} they pay ${rent} and you get ${formatCents(exampleCents - owner.ownerFeeCents)}.`,
    },
    {
      payer: "TENANT",
      title: "My tenant pays it",
      line: `On ${rent} they pay ${formatCents(tenant.totalCents)} and you get ${rent}.`,
    },
  ];

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 sm:p-6">
      <div className="flex items-center gap-4">
        <PayWayMark way="bank" tone={ready ? "tint" : "plain"} />
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold tracking-tight text-stone-900">Bank payment</h2>
          <p className="mt-0.5 text-sm text-stone-500">
            {ready
              ? "Straight from their bank account to yours. About four business days."
              : started
                ? "Your payout account is not finished yet. It takes a few more minutes."
                : "They pay straight from their bank account. It lands in yours in about four business days."}
          </p>
        </div>
        {ready ? (
          <Pill tone="patina">On</Pill>
        ) : (
          <button onClick={() => void setUp()} disabled={busy} className={`${buttonCls("secondary", "sm")} shrink-0`}>
            {busy ? "One moment…" : started ? "Finish" : "Set up"}
          </button>
        )}
      </div>

      {ready && (
        <div className="mt-5 border-t border-stone-100 pt-5">
          <p className="text-sm font-medium text-stone-700">
            Who pays the bank payment fee? It is 0.8%, never more than $5.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Who pays the fee">
            {choices.map((c) => {
              const on = c.payer === feePaidBy;
              return (
                <button
                  key={c.payer}
                  role="radio"
                  aria-checked={on}
                  disabled={busy}
                  onClick={() => void choose(c.payer)}
                  className={`rounded-2xl border p-4 text-left transition ${
                    on
                      ? "border-patina bg-patina-tint/40 ring-1 ring-patina"
                      : "border-stone-200 hover:border-stone-300 hover:bg-stone-50"
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-base font-semibold text-stone-900">{c.title}</span>
                    {on && <Pill tone="patina">Chosen</Pill>}
                  </span>
                  <span className="mt-1 block text-sm text-stone-600">{c.line}</span>
                </button>
              );
            })}
          </div>
          {feePaidBy === "TENANT" && (
            <p className="mt-3 text-sm text-stone-500">
              {hasFreeWay
                ? "Your tenants can still pay with no fee by the other ways below."
                : "Your tenants have no way to pay without a fee yet, so you are covering it for now. Set up Zelle or a check below and the fee moves to them."}
            </p>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm font-medium text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
