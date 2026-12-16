import { NextResponse, type NextRequest } from "next/server";
import { verifyBearerUser } from "@/lib/api-auth";
import { requireCompanyMember } from "@/lib/api-company-access";
import type { BillingOverview } from "@/lib/billing";
import { billingOverview, BillingError, openPortal, startCheckout, stripeMode, syncCompanyBilling } from "@/lib/billing-server";
import { adminDb, hasFirebaseAdminConfig } from "@/lib/firebase-admin";

// A company's subscription (Company Settings › Billing).
// GET  ?companyId= — where it's up to and what it costs, for anyone in the company.
// POST { companyId, action: "checkout", interval } — its owner: Stripe's page to pay on ({ url }).
//      { companyId, action: "portal" }             — its owner: Stripe's page for its card, invoices, plan and cancelling ({ url }).
//      { companyId, action: "sync" }               — back from one of those: what Stripe says now, without waiting for it to tell us.

export const maxDuration = 30;

const str = (value: unknown): string => String(value ?? "").trim();

async function memberCaller(request: NextRequest, companyId: string) {
  if (!adminDb || !hasFirebaseAdminConfig) return { error: NextResponse.json({ ok: false, error: "missing-firebase-admin-config" }, { status: 500 }) };
  if (!companyId || companyId.includes("/")) return { error: NextResponse.json({ ok: false, error: "missing-company-id" }, { status: 400 }) };
  const access = await requireCompanyMember(request, companyId);
  if (!access) return { error: NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 }) };
  return { access };
}

function failed(error: unknown, where: string) {
  if (error instanceof BillingError) return NextResponse.json({ ok: false, error: error.code, message: error.message }, { status: error.httpStatus });
  console.error(`[billing] ${where} failed:`, error);
  return NextResponse.json({ ok: false, error: "billing-failed", message: "Couldn't reach Stripe. Try again in a moment." }, { status: 502 });
}

async function overviewFor(companyId: string, role: string): Promise<BillingOverview> {
  const { status, prices, hasPortal } = await billingOverview(companyId);
  return {
    status,
    prices: Object.fromEntries(Object.entries(prices).map(([interval, price]) => [interval, { amount: price.amount, currency: price.currency }])),
    canSubscribe: Boolean(stripeMode() && prices.month && prices.year),
    isOwner: role === "owner",
    hasPortal,
  };
}

export async function GET(request: NextRequest) {
  const companyId = str(new URL(request.url).searchParams.get("companyId"));
  const caller = await memberCaller(request, companyId);
  if (caller.error) return caller.error;
  try {
    return NextResponse.json({ ok: true, ...(await overviewFor(companyId, caller.access.role)) });
  } catch (error) {
    return failed(error, "reading");
  }
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const companyId = str(body.companyId);
  const caller = await memberCaller(request, companyId);
  if (caller.error) return caller.error;
  const action = str(body.action);
  const origin = new URL(request.url).origin;
  try {
    if (action === "sync") {
      await syncCompanyBilling(companyId);
      return NextResponse.json({ ok: true, ...(await overviewFor(companyId, caller.access.role)) });
    }
    if (caller.access.role !== "owner") return NextResponse.json({ ok: false, error: "not-owner", message: "Only the company's owner can do that." }, { status: 403 });
    if (action === "portal") return NextResponse.json({ ok: true, url: await openPortal(companyId, origin) });
    if (action === "checkout") {
      const interval = body.interval === "year" ? "year" : body.interval === "month" ? "month" : null;
      if (!interval) return NextResponse.json({ ok: false, error: "bad-interval" }, { status: 400 });
      const [user, companySnap] = await Promise.all([verifyBearerUser(request), adminDb!.collection("companies").doc(companyId).get()]);
      const company = (companySnap.data() ?? {}) as Record<string, unknown>;
      const name = str(company.name) || str(company.companyName) || "CutSmart company";
      return NextResponse.json({ ok: true, url: await startCheckout(companyId, name, user?.email ?? "", interval, origin) });
    }
    return NextResponse.json({ ok: false, error: "bad-action" }, { status: 400 });
  } catch (error) {
    return failed(error, action);
  }
}
