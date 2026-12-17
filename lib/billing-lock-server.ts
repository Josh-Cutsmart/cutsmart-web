import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { billingStandingOf, readBillingStatus } from "@/lib/billing";

// For server routes that add or change a company's work: the answer to give if it's read-only (its trial ran out or a payment
// didn't go through, and the days after it have gone — lib/billing.ts), or null to carry on. firestore.rules does the same for
// what the app saves itself. Leads coming in and clients answering still go through, so nothing a company's customers send is
// lost while it sorts its subscription out.
export async function billingLockedResponse(companyId: string): Promise<NextResponse | null> {
  if (!adminDb || !companyId) return null;
  const snap = await adminDb.collection("companies").doc(companyId).collection("billing").doc("status").get().catch(() => null);
  const status = readBillingStatus(snap?.data());
  if (billingStandingOf(status).kind !== "locked") return null;
  const message = status?.lockedByAdmin ? "CutSmart has made your company read-only." : "CutSmart is read-only until your company subscribes.";
  return NextResponse.json({ ok: false, error: "billing-locked", message }, { status: 402 });
}
