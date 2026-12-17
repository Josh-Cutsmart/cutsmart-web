import { activeWithin, QUIET_AFTER_DAYS, type AdminReportKind } from "@/lib/admin-types";
import type { ReportStatus } from "@/lib/app-reports";
import { billingStandingOf, billingTerms, type BillingStatus } from "@/lib/billing";
import { shortDay } from "@/lib/billing-days";

// How the back end says things.

export type Tone = "blue" | "green" | "orange" | "red" | "purple" | "";

const MINUTE = 60_000;
export const longDay = (iso: string | number) => new Date(iso).toLocaleDateString("en-NZ", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const dayOf = (iso: string) => (iso ? new Date(iso).toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "numeric" }) : "Not known");
export const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-NZ", { hour: "numeric", minute: "2-digit" });

export function ago(iso: string, now: number, never = "Never"): string {
  if (!iso) return never;
  const minutes = Math.floor((now - Date.parse(iso)) / MINUTE);
  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return days < 10 ? `${days} ${days === 1 ? "day" : "days"} ago` : dayOf(iso);
}

const dateKey = (ms: number) => new Date(ms).toDateString();
// "Today", "Yesterday", "Tue, 14 Dec" (with its year, another year's).
export function dayHeading(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (dateKey(at) === dateKey(now)) return "Today";
  if (dateKey(at) === dateKey(now - 24 * 60 * MINUTE)) return "Yesterday";
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString("en-NZ", { weekday: "short", day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

export const count = (number: number, one: string, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;
export const activeThisWeek = (iso: string, now: number) => activeWithin(iso, QUIET_AFTER_DAYS, now);

// Where a company's subscription is up to. `group`: which of Companies' and Billing's filters it's under.
export type StandingGroup = "subscribed" | "trial" | "attention" | "free" | "none";
export function standingWords(status: BillingStatus | null, now: number): { label: string; tone: Tone; detail: string; group: StandingGroup } {
  const { kind, trialDaysLeft } = billingStandingOf(status, now);
  if (!status || kind === "none") return { label: "Not started", tone: "", detail: "Subscriptions haven't started for it, so nothing is limited", group: "none" };
  if (kind === "locked") {
    const since = `read-only since ${shortDay(status.lockAtIso)}`;
    if (status.lockedByAdmin) return { label: "Read-only", tone: "red", detail: `Made read-only by an admin on ${shortDay(status.lockAtIso)}`, group: "attention" };
    if (status.state === "overdue") return { label: "Read-only", tone: "red", detail: `Its payment wasn't sorted out, ${since}`, group: "attention" };
    const trialRanOut = status.trialEndsAtIso && Date.parse(status.lockAtIso) >= Date.parse(status.trialEndsAtIso);
    return { label: "Read-only", tone: "red", detail: `${trialRanOut ? "Its trial ran out" : "Its subscription ended"}, ${since}`, group: "attention" };
  }
  if (kind === "free") return { label: "Free", tone: "purple", detail: "Full access, nothing to pay", group: "free" };
  if (kind === "trial") return { label: "Free trial", tone: "blue", detail: `${count(trialDaysLeft, "day")} left, ends ${shortDay(status.trialEndsAtIso)}`, group: "trial" };
  if (kind === "trial-over") return { label: "Trial ended", tone: "orange", detail: `Read-only on ${shortDay(status.lockAtIso)} if they don't subscribe`, group: "attention" };
  if (kind === "overdue") return { label: "Payment failed", tone: "orange", detail: `Read-only on ${shortDay(status.lockAtIso)} if it isn't sorted`, group: "attention" };
  if (status.cancelsAtIso) return { label: "Cancelled", tone: "orange", detail: `Can use it until ${shortDay(status.cancelsAtIso)}, then read-only`, group: "attention" };
  const plan = status.plan ? [status.plan.name, billingTerms(status.plan)].filter(Boolean).join(", ") : "";
  const next = status.renewsAtIso ? `${status.firstPaymentPending ? "first" : "next"} payment ${shortDay(status.renewsAtIso)}` : "";
  return { label: "Subscribed", tone: "green", detail: [plan, next].filter(Boolean).join(", "), group: "subscribed" };
}

export const REPORT_KINDS: Record<AdminReportKind, { label: string; tone: Tone }> = {
  problem: { label: "Problem", tone: "red" },
  idea: { label: "Idea", tone: "blue" },
  crash: { label: "Crash", tone: "orange" },
};
export const REPORT_STATUSES: Record<ReportStatus, { label: string; tone: Tone; action: string }> = {
  new: { label: "New", tone: "blue", action: "Mark as new" },
  progress: { label: "In progress", tone: "orange", action: "Start on it" },
  done: { label: "Done", tone: "green", action: "Mark as done" },
};

export const matches = (query: string, ...words: string[]) => {
  const text = words.join(" ").toLowerCase();
  return query.trim().toLowerCase().split(/\s+/).every((word) => text.includes(word));
};
