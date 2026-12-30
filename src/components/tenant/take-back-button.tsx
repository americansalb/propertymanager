"use client";

import { useRouter } from "next/navigation";
import { ConfirmButton, useToast } from "@/components/ui-feedback";

/** "I sent it" tapped by mistake: take it back before the owner answers. */
export function TakeBackButton({ paymentId }: { paymentId: string }) {
  const router = useRouter();
  const { push: toast } = useToast();

  async function takeBack() {
    const res = await fetch(`/api/v1/tenant/payments/${paymentId}/cancel`, { method: "POST" });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      toast(data.error ?? "Could not take it back. Try again.", "bad");
    } else {
      toast("Taken back. Your landlord is no longer waiting for it.");
    }
    router.refresh();
  }

  return (
    <ConfirmButton
      onConfirm={takeBack}
      confirmLabel="Yes, I did not send it"
      className="min-h-9 rounded-lg px-3 text-sm font-medium text-stone-500 transition hover:bg-stone-100 hover:text-stone-800"
    >
      I did not send this
    </ConfirmButton>
  );
}
