import { FieldValue, type Transaction } from "firebase-admin/firestore";
import type { AdminEventKind } from "@/lib/admin-types";
import { adminDb } from "@/lib/firebase-admin";

// What's happened to companies as customers of CutSmart — subscribed, cancelled, trial ended, new owner, made read-only — for the
// back end's Activity (lib/admin-activity-server.ts). Never what anyone does inside one. Server-only: firestore.rules has no rule
// for companyEvents. Payments aren't kept here; they're read from Stripe, as they were.

export type CompanyEvent = { kind: AdminEventKind; text: string; detail?: string; by?: string; bad?: boolean; atIso?: string };

const eventFields = (companyId: string, event: CompanyEvent) => ({
  companyId,
  kind: event.kind,
  text: event.text,
  detail: event.detail ?? "",
  by: event.by || "CutSmart",
  bad: event.bad === true,
  at: FieldValue.serverTimestamp(),
  atIso: event.atIso || new Date().toISOString(),
});

// `id`: the same event again (a job run twice) writes over itself instead of being listed twice.
export async function addCompanyEvent(companyId: string, event: CompanyEvent, id = ""): Promise<void> {
  if (!adminDb || !companyId) return;
  const events = adminDb.collection("companyEvents");
  await (id ? events.doc(id) : events.doc())
    .set(eventFields(companyId, event))
    .catch((error) => console.error("[company-events] couldn't save:", event.text, error));
}

// As part of the change it's about, so one isn't saved without the other.
export function addCompanyEventIn(tx: Transaction, companyId: string, event: CompanyEvent): void {
  if (adminDb) tx.set(adminDb.collection("companyEvents").doc(), eventFields(companyId, event));
}
