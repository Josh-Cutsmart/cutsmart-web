import Stripe from "stripe";
import type { DocumentReference, Firestore } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";

// What lib/billing-server.ts and lib/billing-plans-server.ts share: Stripe, with the key in Vercel's environment variables, and
// where billing's own settings are kept.

export class BillingError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly httpStatus = 400,
  ) {
    super(message);
  }
}

function secretKey(): string {
  return String(process.env.STRIPE_SECRET_KEY ?? "").trim().replace(/^["']|["']$/g, "");
}

let cachedStripe: { key: string; client: Stripe } | null = null;
export function stripeOrNull(): Stripe | null {
  const key = secretKey();
  if (!key) return null;
  if (cachedStripe?.key !== key) cachedStripe = { key, client: new Stripe(key, { maxNetworkRetries: 2, timeout: 20_000 }) };
  return cachedStripe.client;
}
export function stripe(): Stripe {
  const client = stripeOrNull();
  if (!client) throw new BillingError("not-set-up", "Payments aren't set up yet.", 503);
  return client;
}
export type StripeMode = "test" | "live";
export function stripeMode(): StripeMode | "" {
  const key = secretKey();
  return !key ? "" : /^(sk|rk)_live_/.test(key) ? "live" : "test";
}

export function billingDatabase(): Firestore {
  if (!adminDb) throw new BillingError("missing-firebase-admin-config", "The server isn't set up.", 500);
  return adminDb;
}
export const billingSettingsRef = (): DocumentReference => billingDatabase().collection("Application").doc("billing");
