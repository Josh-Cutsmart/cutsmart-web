import { loadActivity, PAYMENT_MONTHS } from "@/lib/admin-activity-server";
import { companyRows, loadDirectory } from "@/lib/admin-directory-server";
import { listReports } from "@/lib/admin-reports-server";
import { activeWithin, QUIET_AFTER_DAYS, type AdminCompanyRow, type AdminNeed, type AdminOverview, type AdminPaymentRow } from "@/lib/admin-types";
import { BILLING_CURRENCY, billingStandingOf } from "@/lib/billing";

// The back end's first page: how many, what's waiting on an admin, and what's happened lately.

const NEWEST_USERS = 5;
const LATEST_EVENTS = 12;

const monthKeyOf = (() => {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland", year: "numeric", month: "2-digit" });
  return (ms: number): string => format.format(new Date(ms)).slice(0, 7);
})();

// What was paid (less what was refunded) each month, the last few, oldest first — by New Zealand's months.
export function paidByMonth(payments: AdminPaymentRow[], now: number): Array<{ key: string; label: string; amount: number }> {
  const [year, month] = monthKeyOf(now).split("-").map(Number);
  return Array.from({ length: PAYMENT_MONTHS }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1 - (PAYMENT_MONTHS - 1 - index), 1));
    const key = date.toISOString().slice(0, 7);
    const paid = payments.filter((row) => row.result !== "failed" && monthKeyOf(Date.parse(row.atIso)) === key);
    return {
      key,
      label: new Intl.DateTimeFormat("en-NZ", { timeZone: "UTC", month: "short" }).format(date),
      amount: Math.round(paid.reduce((sum, row) => sum + row.price.amount - row.refunded, 0) * 100) / 100,
    };
  });
}

const shortDay = (iso: string) =>
  iso ? new Intl.DateTimeFormat("en-NZ", { timeZone: "Pacific/Auckland", day: "numeric", month: "short" }).format(new Date(iso)) : "";
const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;

function needOf(company: AdminCompanyRow, now: number): AdminNeed | null {
  const { kind, trialDaysLeft, lockDaysLeft } = billingStandingOf(company.status, now);
  const href = `/admin/companies/${encodeURIComponent(company.id)}`;
  const status = company.status;
  if (kind === "overdue") return { tone: "orange", icon: "payment", title: `${company.name}: payment failed`, detail: `Read-only in ${days(lockDaysLeft)} if it isn't sorted`, href };
  if (kind === "trial" && trialDaysLeft <= 7) return { tone: "blue", icon: "trial", title: `${company.name}: trial ends in ${days(trialDaysLeft)}`, detail: "They haven't subscribed yet", href };
  if (kind === "trial-over") return { tone: "orange", icon: "trial", title: `${company.name}: trial has ended`, detail: `Read-only in ${days(lockDaysLeft)} if they don't subscribe`, href };
  if (kind === "paid" && status?.cancelsAtIso) return { tone: "orange", icon: "cancelled", title: `${company.name} cancelled`, detail: `Can use it until ${shortDay(status.cancelsAtIso)}, then read-only`, href };
  if (kind === "locked") {
    let detail = "They didn't subscribe after their trial";
    if (status?.lockedByAdmin) detail = "An admin made it read-only";
    else if (status?.state === "overdue") detail = "Their payment wasn't sorted out";
    else if (!status?.trialEndsAtIso || Date.parse(status.lockAtIso) < Date.parse(status.trialEndsAtIso)) detail = "Their subscription ended";
    return { tone: "red", icon: "locked", title: `${company.name} is read-only`, detail, href };
  }
  return null;
}

export async function loadOverview(): Promise<AdminOverview> {
  const directory = await loadDirectory();
  const now = directory.now;
  const [companies, activity, reports] = await Promise.all([companyRows(directory), loadActivity(directory), listReports(directory)]);
  const thisMonth = monthKeyOf(now);
  const months = paidByMonth(activity.payments, now);
  const reportsToAnswer = reports.filter((report) => report.status === "new" || report.newReply).length;
  const needs = companies.map((company) => needOf(company, now)).filter((need): need is AdminNeed => need !== null);
  if (reportsToAnswer) {
    needs.unshift({ tone: "red", icon: "report", title: `${reportsToAnswer} ${reportsToAnswer === 1 ? "report" : "reports"} to answer`, detail: "New ones, or they've written back", href: "/admin/reports" });
  }
  return {
    companies: companies.length,
    newCompanies: companies.filter((company) => company.createdAtIso && monthKeyOf(Date.parse(company.createdAtIso)) === thisMonth).length,
    users: directory.users.length,
    activeUsers: directory.users.filter((user) => activeWithin(user.lastActiveIso, QUIET_AFTER_DAYS, now)).length,
    openReports: reports.filter((report) => report.status !== "done").length,
    reportsToAnswer,
    paidThisMonth: { amount: months[months.length - 1].amount, currency: activity.payments[0]?.price.currency ?? BILLING_CURRENCY },
    paying: companies.filter((company) => company.status?.state === "paid").length,
    needs,
    newestUsers: [...directory.users].sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso)).slice(0, NEWEST_USERS),
    events: activity.events.slice(0, LATEST_EVENTS),
  };
}
