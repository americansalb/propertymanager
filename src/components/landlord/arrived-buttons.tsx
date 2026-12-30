"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { buttonCls } from "@/components/ui";
import { ConfirmButton, useToast } from "@/components/ui-feedback";

/**
 * A tenant said they sent money. The owner answers once: it arrived (it
 * counts toward the rent) or it did not (nothing is counted, and the tenant
 * is told).
 */
export function ArrivedButtons({ paymentId }: { paymentId: string }) {
  const router = useRouter();
  const { push: toast } = useToast();
  const [busy, setBusy] = useState(false);

  async function answer(what: "confirm" | "dismiss") {
    setBusy(true);
    const res = await fetch(`/api/v1/landlord/payments/${paymentId}/${what}`, { method: "POST" });
    const data = (await res.json().catch(() => ({}))) as { error?: string; lateFeesWaived?: number };
    setBusy(false);
    if (!res.ok) {
      toast(data.error ?? "Something went wrong. Nothing changed.", "bad");
      return;
    }
    toast(
      what === "dismiss"
        ? "Cleared. They have been told it was not found."
        : data.lateFeesWaived
          ? "Counted. The late fee is gone, since it was sent on time."
          : "Counted toward their rent.",
    );
    router.refresh();
  }

  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <button
        onClick={() => void answer("confirm")}
        disabled={busy}
        className={`${buttonCls("accent", "sm")} px-5`}
      >
        It arrived
      </button>
      <ConfirmButton
        onConfirm={() => answer("dismiss")}
        confirmLabel="Yes, not found"
        className="min-h-9 rounded-lg px-3 text-sm font-medium text-stone-500 transition hover:bg-red-50 hover:text-red-700"
      >
        It did not
      </ConfirmButton>
    </span>
  );
}
