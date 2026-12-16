import { NextResponse, type NextRequest } from "next/server";
import { verifyBearerUser } from "@/lib/api-auth";
import { BILLING_INTERVALS } from "@/lib/billing";
import {
  BillingError,
  billingPrices,
  listBillingCompanies,
  setFreeAccess,
  setPrices,
  startSubscriptions,
  startTrialFor,
  stripeMode,
  subscriptionsStartedAt,
  webhookIsSetUp,
} from "@/lib/billing-server";
import { isDevEmailOnServer } from "@/lib/dev-emails-server";
import { adminDb, hasFirebaseAdminConfig } from "@/lib/firebase-admin";

// Dev users only (public/dev-emails.txt, on an account whose email's been confirmed): everyone's subscriptions, from Company
// Settings › Billing.
// GET  — every company and where it's up to, the prices, and whether Stripe's set up and subscriptions have started.
// POST { action: "free", companyId, on }  — free access for a company, on or off.
//      { action: "prices", month, year }  — what new subscriptions cost.
//      { action: "trial", companyId }     — one company's trial started on its own, to try paying out before the rest.
//      { action: "start" }                — subscriptions started, for everyone.
// Each answers with the same as GET, after it.

export const maxDuration = 60;

const str = (value: unknown): string => String(value ?? "").trim();

async function devCaller(request: NextRequest) {
  if (!adminDb || !hasFirebaseAdminConfig) return { error: NextResponse.json({ ok: false, error: "missing-firebase-admin-config" }, { status: 500 }) };
  const user = await verifyBearerUser(request);
  if (!user) return { error: NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 }) };
  // (Who they are has to be sure here: the list of Dev users' emails can be read by anyone.)
  const [isDev, account] = await Promise.all([
    isDevEmailOnServer(user.email, new URL(request.url).origin),
    adminDb.collection("users").doc(user.uid).get(),
  ]);
  if (!isDev || account.data()?.verified !== true) return { error: NextResponse.json({ ok: false, error: "not-dev" }, { status: 403 }) };
  return { user };
}

async function everything() {
  const [companies, prices, startedAtIso] = await Promise.all([listBillingCompanies(), billingPrices(), subscriptionsStartedAt()]);
  return { ok: true, companies, prices, startedAtIso, stripe: { mode: stripeMode(), webhook: webhookIsSetUp() } };
}

function failed(error: unknown) {
  if (error instanceof BillingError) return NextResponse.json({ ok: false, error: error.code, message: error.message }, { status: error.httpStatus });
  console.error("[billing/admin] failed:", error);
  return NextResponse.json({ ok: false, error: "billing-failed", message: "That didn't work. Check Stripe's key is right, then try again." }, { status: 502 });
}

export async function GET(request: NextRequest) {
  const caller = await devCaller(request);
  if (caller.error) return caller.error;
  try {
    return NextResponse.json(await everything());
  } catch (error) {
    return failed(error);
  }
}

export async function POST(request: NextRequest) {
  const caller = await devCaller(request);
  if (caller.error) return caller.error;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = str(body.action);
  const companyId = str(body.companyId);
  if ((action === "free" || action === "trial") && (!companyId || companyId.includes("/"))) {
    return NextResponse.json({ ok: false, error: "missing-company-id" }, { status: 400 });
  }
  try {
    if (action === "free") await setFreeAccess(companyId, body.on === true, caller.user.email);
    else if (action === "trial") await startTrialFor(companyId);
    else if (action === "prices") {
      const [month, year] = BILLING_INTERVALS.map((interval) => Number(body[interval]));
      await setPrices({ month, year });
    } else if (action === "start") await startSubscriptions(caller.user.email);
    else return NextResponse.json({ ok: false, error: "bad-action" }, { status: 400 });
    return NextResponse.json(await everything());
  } catch (error) {
    return failed(error);
  }
}
