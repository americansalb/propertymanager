import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { getStripe, webhookSecrets } from "@/lib/stripe";
import { bankPaymentsAvailable } from "@/lib/services/bank-status";
import { handleStripeEvent } from "@/lib/services/bank-pay";

export const dynamic = "force-dynamic";

/**
 * Signed messages from the payment processor: a bank payment started,
 * arrived or failed, or an owner's payout account changed. Nothing is
 * believed without a valid signature. A failure answers 500 so the
 * processor sends the message again.
 */
export async function POST(req: Request) {
  const secrets = webhookSecrets();
  if (!bankPaymentsAvailable() || secrets.length === 0) {
    return NextResponse.json({ error: "Not set up." }, { status: 503 });
  }
  const body = await req.text();
  const signature = req.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Not signed." }, { status: 400 });

  const stripe = getStripe();
  let event: Stripe.Event | null = null;
  for (const secret of secrets) {
    try {
      event = stripe.webhooks.constructEvent(body, signature, secret);
      break;
    } catch {
      // Try the next secret.
    }
  }
  if (!event) return NextResponse.json({ error: "Bad signature." }, { status: 400 });

  try {
    const outcome = await handleStripeEvent(event);
    return NextResponse.json({ received: true, outcome });
  } catch (e) {
    console.error("processor message failed", event.id, event.type, e);
    return NextResponse.json({ error: "Could not handle it yet." }, { status: 500 });
  }
}
