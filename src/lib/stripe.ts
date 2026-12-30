/**
 * The payment processor client. Bank payments stay off until the platform
 * has a key: nothing here runs without one.
 */
import Stripe from "stripe";
import { env } from "@/lib/env";
import { ConflictError } from "@/lib/authz/api";

let client: Stripe | null = null;

/**
 * Local development only: point the client at a stand-in for the processor
 * (STRIPE_API_HOST="127.0.0.1:12111") to try the whole flow without it.
 * Never read in production.
 */
function standIn(): { host: string; port: number; protocol: "http" } | Record<string, never> {
  const at = process.env.NODE_ENV === "production" ? undefined : process.env.STRIPE_API_HOST;
  if (!at) return {};
  const [host, port] = at.split(":");
  return { host: host ?? "127.0.0.1", port: Number(port ?? 12111), protocol: "http" };
}

export function getStripe(): Stripe {
  if (!env.STRIPE_SECRET_KEY) throw new ConflictError("Bank payments are not switched on yet.");
  client ??= new Stripe(env.STRIPE_SECRET_KEY, {
    maxNetworkRetries: 2,
    timeout: 20_000,
    ...standIn(),
  });
  return client;
}

/** The secrets a processor message may be signed with. */
export function webhookSecrets(): string[] {
  return [env.STRIPE_CONNECT_WEBHOOK_SECRET, env.STRIPE_WEBHOOK_SECRET].filter(
    (s): s is string => Boolean(s),
  );
}
