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
  if (!stripeMode()) return null;
  if (cachedStripe?.key !== key) cachedStripe = { key, client: new Stripe(key, { maxNetworkRetries: 2, timeout: 20_000 }) };
  return cachedStripe.client;
}
export function stripe(): Stripe {
  const client = stripeOrNull();
  if (!client) throw new BillingError("not-set-up", "Payments aren't set up yet.", 503);
  return client;
}
export type StripeMode = "test" | "live";
// (Only a secret key says which: anything else pasted in its place, like the publishable key beside it in Stripe, is no key.)
export function stripeMode(): StripeMode | "" {
  return (/^(?:sk|rk)_(live|test)_/.exec(secretKey())?.[1] ?? "") as StripeMode | "";
}

// What Stripe said no to, in words for the back end: never Stripe's own about a key, which has some of it in. "" when it isn't
// one of Stripe's errors.
export function stripeErrorWords(error: unknown): string {
  const { type, raw } = (error && typeof error === "object" ? error : {}) as { type?: unknown; raw?: { message?: unknown } };
  if (typeof type !== "string" || !type.startsWith("Stripe")) return "";
  if (type === "StripeAuthenticationError") return "Stripe doesn't accept the key in Vercel. Copy the secret key from Stripe again.";
  if (type === "StripePermissionError") return "The key in Vercel isn't allowed to do that. Use Stripe's full secret key.";
  if (type === "StripeConnectionError" || type === "StripeAPIError" || type === "StripeRateLimitError") return "Couldn't reach Stripe. Try again in a moment.";
  const said = typeof raw?.message === "string" ? raw.message.trim() : "";
  return said ? `Stripe said: ${said}` : "Stripe said no to that.";
}

// What's wrong with the key in Vercel, for the back end's settings: "" when it works (or there's none yet). Stripe's asked, as a
// key can look right and still be one it's ended. (Not being able to ask doesn't make the key wrong.)
let workingKey = { key: "", untilMs: 0 };
export async function stripeKeyProblem(): Promise<string> {
  const key = secretKey();
  if (!key) return "";
  const client = stripeOrNull();
  if (!client) return "The key in Vercel isn't Stripe's secret key. That one starts with sk_live_.";
  if (workingKey.key === key && Date.now() < workingKey.untilMs) return "";
  try {
    await client.prices.list({ limit: 1 }, { timeout: 6_000, maxNetworkRetries: 0 });
    workingKey = { key, untilMs: Date.now() + 60_000 };
    return "";
  } catch (error) {
    const type = (error as { type?: unknown } | null)?.type;
    return type === "StripeAuthenticationError" || type === "StripePermissionError" ? stripeErrorWords(error) : "";
  }
}

export function billingDatabase(): Firestore {
  if (!adminDb) throw new BillingError("missing-firebase-admin-config", "The server isn't set up.", 500);
  return adminDb;
}
export const billingSettingsRef = (): DocumentReference => billingDatabase().collection("Application").doc("billing");
