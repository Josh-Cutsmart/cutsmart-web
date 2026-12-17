import { database } from "@/lib/admin-server";
import type { Directory } from "@/lib/admin-directory-server";
import { EVENT_KINDS, type AdminEventKind, type AdminEventRow, type AdminPaymentRow } from "@/lib/admin-types";
import { listCompanyPayments, listPayments, type BillingPayment } from "@/lib/billing-server";
import { billingMoney } from "@/lib/billing";

// The back end's Activity: what's happened to companies (companyEvents), each one joining (its own record), and their payments
// (from Stripe), all in one list, newest first.

const str = (value: unknown): string => String(value ?? "").trim();
const MOST_EVENTS = 500;
export const PAYMENT_MONTHS = 6;

// The first moment of the month that many months ago, in New Zealand (near enough: the day before, so none's missed).
export function paymentsSince(now: number, months = PAYMENT_MONTHS): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - months + 1, 1) - 24 * 60 * 60 * 1000;
}

export function paymentRows(payments: BillingPayment[], directory: Directory): AdminPaymentRow[] {
  const companyOf = new Map<string, string>();
  for (const [companyId, record] of directory.billing) for (const customerId of [...record.customerIds, record.customerId]) if (customerId) companyOf.set(customerId, companyId);
  const latestFailed = new Set<string>();
  return payments
    .filter((payment) => companyOf.has(payment.customerId))
    .sort((a, b) => b.atMs - a.atMs)
    .map((payment) => {
      const companyId = companyOf.get(payment.customerId)!;
      // (Only its last one that didn't go through, while it's still owed.)
      const canRetry = payment.result === "failed" && directory.billing.get(companyId)?.status?.state === "overdue" && !latestFailed.has(companyId);
      if (payment.result === "failed") latestFailed.add(companyId);
      return {
        id: payment.id,
        atIso: new Date(payment.atMs).toISOString(),
        companyId,
        companyName: directory.companies.get(companyId)?.name ?? "A company",
        price: payment.price,
        refunded: payment.refunded,
        result: payment.result,
        what: payment.what,
        canRefund: payment.result === "paid",
        canRetry,
      };
    });
}

const asEvent = (payment: AdminPaymentRow): AdminEventRow => ({
  id: payment.id,
  atIso: payment.atIso,
  kind: "Payment",
  companyId: payment.companyId,
  companyName: payment.companyName,
  text: payment.result === "failed" ? `had a ${billingMoney(payment.price)} payment fail` : `paid ${billingMoney(payment.price)}`,
  detail: payment.what,
  by: "Stripe",
  bad: payment.result === "failed",
});

const newestFirst = (rows: AdminEventRow[]) => rows.sort((a, b) => b.atIso.localeCompare(a.atIso));

// Everything lately, or one company's.
export async function loadActivity(directory: Directory, companyId = ""): Promise<{ events: AdminEventRow[]; payments: AdminPaymentRow[] }> {
  const db = database();
  const saved = db.collection("companyEvents");
  const customerId = companyId ? directory.billing.get(companyId)?.customerId ?? "" : "";
  const fromStripe = (companyId ? listCompanyPayments(customerId) : listPayments(paymentsSince(directory.now))).catch((error) => {
    console.error("[admin] couldn't read payments from Stripe:", error);
    return [];
  });
  const [snap, charges] = await Promise.all([
    (companyId ? saved.where("companyId", "==", companyId) : saved.orderBy("atIso", "desc")).limit(MOST_EVENTS).get(),
    fromStripe,
  ]);
  const payments = paymentRows(charges, directory);
  const events = snap.docs.map((doc): AdminEventRow => {
    const data = doc.data();
    const id = str(data.companyId);
    return {
      id: doc.id,
      atIso: str(data.atIso),
      kind: EVENT_KINDS.includes(data.kind as AdminEventKind) ? (data.kind as AdminEventKind) : "Company",
      companyId: id,
      companyName: directory.companies.get(id)?.name ?? "A company",
      text: str(data.text),
      detail: str(data.detail),
      by: str(data.by),
      bad: data.bad === true,
    };
  });
  // (Said when a company's made, from this version on: worked out for those before it.)
  const saidJoined = new Set(events.map((event) => event.id));
  for (const company of directory.companies.values()) {
    if (saidJoined.has(`joined_${company.id}`) || !company.createdAtIso || (companyId && company.id !== companyId)) continue;
    const owner = (directory.members.get(company.id) ?? []).find((member) => member.uid === company.ownerUid);
    events.push({
      id: `joined_${company.id}`,
      atIso: company.createdAtIso,
      kind: "Company",
      companyId: company.id,
      companyName: company.name,
      text: "joined CutSmart",
      detail: "",
      by: owner?.name ?? "",
      bad: false,
    });
  }
  return { events: newestFirst([...events, ...payments.map(asEvent)]).slice(0, MOST_EVENTS), payments };
}
