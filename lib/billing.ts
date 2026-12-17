// A company's CutSmart subscription, worked out the same way by the app, the server and (its lock) firestore.rules.
//
// Each company has a small record of where it's up to at companies/{companyId}/billing/status — members can read it, only
// the server writes it (lib/billing-server.ts):
// - "free"    — full access, nothing to pay (a master's switch in the back end: CutSmart's own company, and whoever else they choose)
// - "trial"   — its first days (BILLING_RULES.trialDays)
// - "paid"    — subscribed through Stripe
// - "overdue" — a payment didn't go through; Stripe tries the card again
// - "ended"   — cancelled, or never paid
// No record: subscriptions haven't been started for it, so nothing is limited.
//
// `lockAt` is the one thing that limits anything: from then on the company is read-only — everything can still be opened and
// backed up, nothing added or changed. Null never locks. It's set BILLING_RULES.graceDays after a trial runs out or a payment
// fails — or an admin makes a company read-only themselves (`lockedByAdmin`), whatever it's paid, until they unlock it.

// How it works for everyone, until a master changes it in the back end (Billing › Settings — kept in Application/billing).
export type BillingRules = {
  trialDays: number;
  // How long after a trial runs out or a payment fails it becomes read-only.
  graceDays: number;
  // Which reminders owners get. (Always told when a trial's run out, and when it's become read-only.)
  remindWeekBefore: boolean;
  remindLastDay: boolean;
  remindOverdue: boolean;
};
export const BILLING_RULES: BillingRules = { trialDays: 30, graceDays: 7, remindWeekBefore: true, remindLastDay: true, remindOverdue: true };
export function readBillingRules(raw: unknown): BillingRules {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const days = (key: "trialDays" | "graceDays", least: number) => {
    const count = value[key];
    return typeof count === "number" && Number.isInteger(count) && count >= least && count <= 365 ? count : BILLING_RULES[key];
  };
  const on = (key: "remindWeekBefore" | "remindLastDay" | "remindOverdue") => (typeof value[key] === "boolean" ? (value[key] as boolean) : BILLING_RULES[key]);
  return {
    trialDays: days("trialDays", 1),
    graceDays: days("graceDays", 0),
    remindWeekBefore: on("remindWeekBefore"),
    remindLastDay: on("remindLastDay"),
    remindOverdue: on("remindOverdue"),
  };
}

// The payment options a company can pick from: each a name, what it costs and how often that's paid. As many as a master makes in
// the back end (Billing › Settings — lib/billing-plans-server.ts).
export type BillingPrice = { amount: number; currency: string };
export type BillingUnit = "week" | "month" | "year";
export const BILLING_UNITS: readonly BillingUnit[] = ["week", "month", "year"];
// The longest Stripe goes between payments: three years, whichever way it's counted.
export const BILLING_MOST_OF_UNIT: Record<BillingUnit, number> = { week: 156, month: 36, year: 3 };
export type BillingPlanTerms = BillingPrice & { name: string; unit: BillingUnit; count: number };
// `note`: a few words under its price, if it has any.
// `change`: the day its price changes to something else, and what to.
export type BillingPlan = BillingPlanTerms & { id: string; note: string; change: { amount: number; fromIso: string } | null };
export const BILLING_CURRENCY = "NZD";
// How long owners are told before what they pay changes, and what's suggested.
export const BILLING_LEAST_NOTICE_DAYS = 7;
export const BILLING_USUAL_NOTICE_DAYS = 30;
// What that email ends with, after what's changing and anything a master's added.
export const BILLING_PRICE_CHANGE_ENDING = "You don't need to do anything. To change your plan or cancel, open Billing in CutSmart.";
// What the first ones are suggested as.
export const BILLING_FIRST_PLANS: ReadonlyArray<Pick<BillingPlan, "name" | "amount" | "unit" | "count" | "note">> = [
  { name: "Monthly", amount: 25, unit: "month", count: 1, note: "" },
  { name: "Yearly", amount: 260, unit: "year", count: 1, note: "" },
];

export const billingMoney = (price: BillingPrice): string =>
  new Intl.NumberFormat("en-NZ", {
    style: "currency",
    currency: price.currency,
    minimumFractionDigits: Number.isInteger(price.amount) ? 0 : 2,
  }).format(price.amount);
// "a month", "every 3 months".
export const billingEvery = ({ unit, count }: Pick<BillingPlanTerms, "unit" | "count">): string => (count === 1 ? `a ${unit}` : `every ${count} ${unit}s`);
// "$25 a month".
export const billingTerms = (plan: BillingPlanTerms): string => `${billingMoney(plan)} ${billingEvery(plan)}`;

const MONTHS_IN: Record<BillingUnit, number> = { week: 12 / 52, month: 1, year: 12 };
const monthsOf = (plan: Pick<BillingPlanTerms, "unit" | "count">): number => MONTHS_IN[plan.unit] * plan.count;
export const sortBillingPlans = <T extends BillingPlanTerms>(plans: readonly T[]): T[] =>
  [...plans].sort((a, b) => monthsOf(a) - monthsOf(b) || a.amount - b.amount || a.name.localeCompare(b.name));

// What's said under a payment option: its own words, or — with none — what it saves on paying by the month for as long.
export function billingPlanNote(plan: BillingPlan, plans: readonly BillingPlan[]): string {
  if (plan.note) return plan.note;
  const monthly = sortBillingPlans(plans).find((other) => other.unit === "month" && other.count === 1 && other.currency === plan.currency);
  const saves = monthly && monthsOf(plan) > 1 ? Math.round((monthly.amount * monthsOf(plan) - plan.amount) * 100) / 100 : 0;
  if (saves > 0) return `Saves ${billingMoney({ amount: saves, currency: plan.currency })} ${billingEvery(plan)}`;
  return monthsOf(plan) <= 1 ? "Cancel any time" : `Paid once ${billingEvery(plan)}`;
}

export function readBillingTerms(raw: unknown): BillingPlanTerms | null {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const unit = BILLING_UNITS.find((one) => one === value.unit);
  const amount = Number(value.amount);
  const count = Number(value.count);
  if (!unit || !(amount > 0) || !Number.isInteger(count) || count < 1) return null;
  const currency = /^[A-Z]{3}$/.test(String(value.currency)) ? String(value.currency) : BILLING_CURRENCY;
  return { name: String(value.name ?? "").trim(), amount, currency, unit, count };
}

export type BillingState = "free" | "trial" | "paid" | "overdue" | "ended";

export type BillingStatus = {
  state: BillingState;
  // When its trial runs out (or ran out).
  trialEndsAtIso: string;
  // What it's subscribed to, at what it signed up for (which can be different from what that option costs now).
  plan: BillingPlanTerms | null;
  // Paid: when it next renews — or, subscribed before the trial ran out, when the first payment is.
  renewsAtIso: string;
  firstPaymentPending: boolean;
  // Cancelled, but paid up to then.
  cancelsAtIso: string;
  // When it becomes read-only ("": it doesn't).
  lockAtIso: string;
  // An admin made it read-only, so paying doesn't undo it.
  lockedByAdmin: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const STATES: readonly string[] = ["free", "trial", "paid", "overdue", "ended"];

const isoOr = (value: unknown): string => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : "");

export function readBillingStatus(raw: unknown): BillingStatus | null {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!STATES.includes(String(value.state))) return null;
  return {
    state: value.state as BillingState,
    trialEndsAtIso: isoOr(value.trialEndsAtIso),
    plan: readBillingTerms(value.plan),
    renewsAtIso: isoOr(value.renewsAtIso),
    firstPaymentPending: value.firstPaymentPending === true,
    cancelsAtIso: isoOr(value.cancelsAtIso),
    lockAtIso: isoOr(value.lockAtIso),
    lockedByAdmin: value.lockedByAdmin === true,
  };
}

// The same, as its members see it: with an admin's own lock (since when, "" for none) over whatever else is so.
export function withAdminLock(status: BillingStatus | null, lockedAtIso: string): BillingStatus | null {
  if (!isoOr(lockedAtIso)) return status;
  return { ...(status ?? { ...FREE_STATUS, state: "ended" }), lockAtIso: lockedAtIso, lockedByAdmin: true };
}

// Where a company is right now:
// - "trial" / "trial-over" (run out, not read-only yet) / "paid" / "overdue" / "free"
// - "locked" — read-only, whichever way it got there.
export type BillingStanding = {
  kind: "none" | "free" | "trial" | "trial-over" | "paid" | "overdue" | "locked";
  // Whole days left of the trial, counting today's (1 on its last day).
  trialDaysLeft: number;
  // Whole days until it's read-only, counted the same way.
  lockDaysLeft: number;
};

// (A few minutes over a whole day isn't another day: it's a clock a little behind, or the minute since it was last looked at.)
const daysUntil = (iso: string, now: number): number => {
  const left = iso ? Date.parse(iso) - now : 0;
  return left > 0 ? Math.max(1, Math.ceil((left - 5 * 60_000) / DAY_MS)) : 0;
};

export function billingStandingOf(status: BillingStatus | null, now: number = Date.now()): BillingStanding {
  const days = { trialDaysLeft: daysUntil(status?.trialEndsAtIso ?? "", now), lockDaysLeft: daysUntil(status?.lockAtIso ?? "", now) };
  if (!status) return { kind: "none", ...days };
  if (status.lockAtIso && now >= Date.parse(status.lockAtIso)) return { kind: "locked", ...days };
  if (status.state === "free" || status.state === "paid" || status.state === "overdue") return { kind: status.state, ...days };
  if (status.state === "trial" && days.trialDaysLeft > 0) return { kind: "trial", ...days };
  return { kind: "trial-over", ...days };
}

// Subscribing now, when its first payment is: at the end of its trial — or straight away (0), with under two days of it left
// (Stripe's shortest) or none.
export function firstPaymentAtMs(status: BillingStatus | null, now: number = Date.now()): number {
  const trialEndsAt = status?.state === "trial" && status.trialEndsAtIso ? Date.parse(status.trialEndsAtIso) : 0;
  return trialEndsAt - now > 49 * 60 * 60 * 1000 ? trialEndsAt : 0;
}

// A trial starting now.
export function newTrialStatus(rules: BillingRules = BILLING_RULES, now: number = Date.now()): BillingStatus {
  return trialStatusUntil(now + rules.trialDays * DAY_MS, rules);
}
export function trialStatusUntil(endsAt: number, rules: BillingRules = BILLING_RULES): BillingStatus {
  return {
    state: "trial",
    trialEndsAtIso: new Date(endsAt).toISOString(),
    plan: null,
    renewsAtIso: "",
    firstPaymentPending: false,
    cancelsAtIso: "",
    lockAtIso: new Date(endsAt + rules.graceDays * DAY_MS).toISOString(),
    lockedByAdmin: false,
  };
}

// More time, for one that isn't paying: its trial going on (or starting again) that many more days — or, with a payment that
// didn't go through, that many more before it's read-only. Null if there's nothing to give it more of.
export function withMoreTime(status: BillingStatus | null, extraDays: number, rules: BillingRules = BILLING_RULES, now: number = Date.now()): BillingStatus | null {
  if (!status || status.state === "free" || status.state === "paid") return null;
  const from = (iso: string) => Math.max(now, iso ? Date.parse(iso) : 0) + extraDays * DAY_MS;
  if (status.state === "overdue") return { ...status, lockAtIso: new Date(from(status.lockAtIso)).toISOString() };
  return trialStatusUntil(from(status.trialEndsAtIso), rules);
}

export const FREE_STATUS: BillingStatus = {
  state: "free",
  trialEndsAtIso: "",
  plan: null,
  renewsAtIso: "",
  firstPaymentPending: false,
  cancelsAtIso: "",
  lockAtIso: "",
  lockedByAdmin: false,
};

// What Stripe says about a company's subscription, as much of it as matters here.
export type SubscriptionFacts = {
  status: string;
  plan: BillingPlanTerms | null;
  periodEndsAtIso: string;
  trialEndsAtIso: string;
  cancelsAtIso: string;
  endedAtIso: string;
};

const LIVE_SUBSCRIPTION = ["active", "trialing"];
const UNPAID_SUBSCRIPTION = ["past_due", "unpaid"];
// One that's still going, whether or not its last payment went through (so it can't subscribe a second time).
export const isOngoingSubscription = (status: string): boolean => LIVE_SUBSCRIPTION.includes(status) || UNPAID_SUBSCRIPTION.includes(status);

// The company's record after hearing from Stripe. `facts` null: no subscription there at all. `before` is the record as it was.
export function statusFromSubscription(
  before: BillingStatus | null,
  facts: SubscriptionFacts | null,
  rules: BillingRules = BILLING_RULES,
  now: number = Date.now(),
): BillingStatus | null {
  // Free stays free, whatever Stripe says: only a master changes that.
  if (before?.state === "free") return before;
  const trialEndsAtIso = before?.trialEndsAtIso ?? "";
  const base = { trialEndsAtIso, plan: facts?.plan ?? null, cancelsAtIso: "", renewsAtIso: "", firstPaymentPending: false, lockedByAdmin: false };
  if (facts && LIVE_SUBSCRIPTION.includes(facts.status)) {
    const waiting = facts.status === "trialing";
    return {
      ...base,
      state: "paid",
      renewsAtIso: waiting ? facts.trialEndsAtIso || facts.periodEndsAtIso : facts.periodEndsAtIso,
      firstPaymentPending: waiting,
      cancelsAtIso: facts.cancelsAtIso,
      lockAtIso: "",
    };
  }
  if (facts && UNPAID_SUBSCRIPTION.includes(facts.status)) {
    return {
      ...base,
      state: "overdue",
      cancelsAtIso: facts.cancelsAtIso,
      // (Counted from when it first failed, not each time Stripe tries again.)
      lockAtIso: before?.state === "overdue" && before.lockAtIso ? before.lockAtIso : new Date(now + rules.graceDays * DAY_MS).toISOString(),
    };
  }
  // Not subscribed (any more): what's left of its trial, if there is any.
  const trialLockAt = trialEndsAtIso ? Date.parse(trialEndsAtIso) + rules.graceDays * DAY_MS : 0;
  if (trialLockAt > now) return { ...base, plan: null, state: "trial", lockAtIso: new Date(trialLockAt).toISOString() };
  if (before?.state === "trial") return before;
  if (!facts && !before) return null;
  if (before?.state === "ended") return before;
  // Its paid time's up (or it was cancelled for not paying).
  const endedAt = facts?.endedAtIso ? Date.parse(facts.endedAtIso) : now;
  return { ...base, plan: null, state: "ended", lockAtIso: new Date(Math.min(endedAt, now)).toISOString() };
}

// Which reminder its owner should have had by now ("": none).
export type BillingReminder = "" | "trial_week" | "trial_tomorrow" | "trial_over" | "overdue" | "locked";
export function billingReminderFor(status: BillingStatus | null, now: number = Date.now(), rules: BillingRules = BILLING_RULES): BillingReminder {
  const standing = billingStandingOf(status, now);
  if (standing.kind === "locked") return "locked";
  if (standing.kind === "overdue") return rules.remindOverdue ? "overdue" : "";
  if (standing.kind === "trial-over") return "trial_over";
  if (standing.kind === "trial" && standing.trialDaysLeft <= 1) return rules.remindLastDay ? "trial_tomorrow" : "";
  if (standing.kind === "trial" && standing.trialDaysLeft <= 7) return rules.remindWeekBefore ? "trial_week" : "";
  return "";
}

// What changed, for the back end's Activity: after the company's name, "cancelled its subscription". Null for nothing worth saying
// (a renewal: its payment says that).
export function billingChange(
  before: BillingStatus | null,
  after: BillingStatus | null,
  day: (iso: string) => string,
): { kind: "Subscription" | "Trial"; text: string; detail: string; bad?: boolean } | null {
  const from = before?.state ?? "";
  const to = after?.state ?? "";
  if (to === "free") return from === "free" ? null : { kind: "Subscription", text: "was made free", detail: "" };
  if (from === "free") {
    return { kind: "Subscription", text: "is no longer free", detail: after?.state === "trial" ? `Trial started, ends ${day(after.trialEndsAtIso)}` : "" };
  }
  if (!after) return null;
  if (to === "trial") {
    if (!from) return { kind: "Trial", text: "started its free trial", detail: `Ends ${day(after.trialEndsAtIso)}` };
    if (from === "paid" || from === "overdue") return { kind: "Subscription", text: "is no longer subscribed", detail: `Back on its trial until ${day(after.trialEndsAtIso)}` };
    return null;
  }
  const plan = after.plan ? [after.plan.name, billingTerms(after.plan)].filter(Boolean).join(", ") : "";
  if (to === "paid") {
    if (from === "overdue") return { kind: "Subscription", text: "sorted its payment out", detail: "" };
    if (from !== "paid") {
      const first = after.firstPaymentPending ? `first payment ${day(after.renewsAtIso)}` : "";
      return { kind: "Subscription", text: "subscribed", detail: [plan, first].filter(Boolean).join(", ") };
    }
    if (!before?.cancelsAtIso && after.cancelsAtIso) return { kind: "Subscription", text: "cancelled its subscription", detail: `Can use it until ${day(after.cancelsAtIso)}`, bad: true };
    if (before?.cancelsAtIso && !after.cancelsAtIso) return { kind: "Subscription", text: "kept its subscription after all", detail: "" };
    const samePeriod = before?.plan && after.plan && billingEvery(before.plan) === billingEvery(after.plan) && before.plan.name === after.plan.name;
    if (samePeriod && before?.plan?.amount !== after.plan?.amount) return { kind: "Subscription", text: "has a new price", detail: `Now ${plan}` };
    if (before?.plan && after.plan && billingTerms(before.plan) !== billingTerms(after.plan)) return { kind: "Subscription", text: "changed its plan", detail: `Now ${plan}` };
    return null;
  }
  if (to === "overdue") return from === "overdue" ? null : { kind: "Subscription", text: "has a payment overdue", detail: `Read-only on ${day(after.lockAtIso)} if it isn't sorted`, bad: true };
  return from === "ended" ? null : { kind: "Subscription", text: "is no longer subscribed", detail: "Read-only now", bad: true };
}

// The notification's kind (the bell's list, and the owner's switch for it) and where it takes them.
export const BILLING_NOTIFICATION_TYPE = "billing";
export const BILLING_SETTINGS_URL = "/company-settings?section=billing";

// What the app shows (GET /api/billing).
export type BillingOverview = {
  status: BillingStatus | null;
  plans: BillingPlan[];
  // Stripe's set up and there's something to pick, so subscribing works.
  canSubscribe: boolean;
  // Only the company's owner subscribes, changes or cancels.
  isOwner: boolean;
  // Has been through Stripe, so its own page (card, invoices, cancelling) opens.
  hasPortal: boolean;
  // What it pays is changing: to what, from its first payment on or after when.
  priceChange: { to: BillingPlanTerms; fromIso: string } | null;
};
