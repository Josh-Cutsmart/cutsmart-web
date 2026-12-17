import { NextResponse, type NextRequest } from "next/server";
import { handleStripeEvent, readStripeEvent } from "@/lib/billing-server";
import { BillingError } from "@/lib/billing-stripe-server";

// Where Stripe says something's happened to a subscription: someone subscribed, a payment went through or didn't, it was
// cancelled. Set up in Stripe (Developers › Webhooks) as https://www.cutsmart.nz/api/billing/webhook — with the www, as Stripe
// doesn't follow a redirect — sending customer.subscription.created, .updated and .deleted. Its signing secret is
// STRIPE_WEBHOOK_SECRET. Anything not signed with it is turned away.
//
// An answer that isn't a 2xx and Stripe tries again later, for up to three days.

export const maxDuration = 30;

export async function POST(request: NextRequest) {
  // (The body exactly as sent: that's what's signed.)
  const payload = await request.text();
  try {
    await handleStripeEvent(readStripeEvent(payload, request.headers.get("stripe-signature") || ""));
    return NextResponse.json({ received: true });
  } catch (error) {
    if (error instanceof BillingError) return NextResponse.json({ ok: false, error: error.code }, { status: error.httpStatus });
    console.error("[billing/webhook] failed:", error);
    return NextResponse.json({ ok: false, error: "failed" }, { status: 500 });
  }
}
