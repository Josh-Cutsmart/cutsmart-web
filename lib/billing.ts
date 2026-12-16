// A company's CutSmart subscription, worked out the same way by the app, the server and (its lock) firestore.rules.
//
// Each company has a small record of where it's up to at companies/{companyId}/billing/status — members can read it, only
// the server writes it (lib/billing-server.ts):
// - "free"    — full access, nothing to pay (a Dev user's switch: CutSmart's own company, and whoever else they choose)
// - "trial"   — the first BILLING_TRIAL_DAYS days
// - "paid"    — subscribed through Stripe
// - "overdue" — a payment didn't go through; Stripe tries the card again
// - "ended"   — cancelled, or never paid
// No record: subscriptions haven't been started for it, so nothing is limited.
//
// `lockAt` is the one thing that limits anything: from then on the company is read-only — everything can still be opened and
// backed up, nothing added or changed. Null never locks. It's set BILLING_GRACE_DAYS after a trial runs out or a payment fails.

export const BILLING_TRIAL_DAYS = 30;
export const BILLING_GRACE_DAYS = 7;
// What it starts at (NZD, a month and a year). Only the first suggestion: the real prices are in Stripe, set from
// Company Settings › Billing by a Dev user.
export const BILLING_STARTING_PRICES = { month: 25, year: 260 } as const;
export const BILLING_CURRENCY = "NZD";

export type BillingState = "free" | "trial" | "paid" | "overdue" | "ended";
export type BillingInterval = "month" | "year";
export const BILLING_INTERVALS: readonly BillingInterval[] = ["month", "year"];

export type BillingStatus = {
  state: BillingState;
  // When its trial runs out (or ran out).
  trialEndsAtIso: string;
  interval: BillingInterval | "";
  // Paid: when it next renews — or, subscribed before the trial ran out, when the first payment is.
  renewsAtIso: string;
  firstPaymentPending: boolean;
  // Cancelled, but paid up to then.
  cancelsAtIso: string;
  // When it becomes read-only ("": it doesn't).
  lockAtIso: string;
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
    interval: value.interval === "month" || value.interval === "year" ? value.interval : "",
    renewsAtIso: isoOr(value.renewsAtIso),
    firstPaymentPending: value.firstPaymentPending === true,
    cancelsAtIso: isoOr(value.cancelsAtIso),
    lockAtIso: isoOr(value.lockAtIso),
  };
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
export function newTrialStatus(now: number = Date.now()): BillingStatus {
  const endsAt = now + BILLING_TRIAL_DAYS * DAY_MS;
  return {
    state: "trial",
    trialEndsAtIso: new Date(endsAt).toISOString(),
    interval: "",
    renewsAtIso: "",
    firstPaymentPending: false,
    cancelsAtIso: "",
    lockAtIso: new Date(endsAt + BILLING_GRACE_DAYS * DAY_MS).toISOString(),
  };
}

export const FREE_STATUS: BillingStatus = {
  state: "free",
  trialEndsAtIso: "",
  interval: "",
  renewsAtIso: "",
  firstPaymentPending: false,
  cancelsAtIso: "",
  lockAtIso: "",
};

// What Stripe says about a company's subscription, as much of it as matters here.
export type SubscriptionFacts = {
  status: string;
  interval: BillingInterval | "";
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
export function statusFromSubscription(before: BillingStatus | null, facts: SubscriptionFacts | null, now: number = Date.now()): BillingStatus | null {
  // Free stays free, whatever Stripe says: only a Dev user changes that.
  if (before?.state === "free") return before;
  const trialEndsAtIso = before?.trialEndsAtIso ?? "";
  const base = { trialEndsAtIso, interval: facts?.interval ?? ("" as const), cancelsAtIso: "", renewsAtIso: "", firstPaymentPending: false };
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
      lockAtIso: before?.state === "overdue" && before.lockAtIso ? before.lockAtIso : new Date(now + BILLING_GRACE_DAYS * DAY_MS).toISOString(),
    };
  }
  // Not subscribed (any more): what's left of its trial, if there is any.
  const trialLockAt = trialEndsAtIso ? Date.parse(trialEndsAtIso) + BILLING_GRACE_DAYS * DAY_MS : 0;
  if (trialLockAt > now) return { ...base, interval: "", state: "trial", lockAtIso: new Date(trialLockAt).toISOString() };
  if (before?.state === "trial") return before;
  if (!facts && !before) return null;
  if (before?.state === "ended") return before;
  // Its paid time's up (or it was cancelled for not paying).
  const endedAt = facts?.endedAtIso ? Date.parse(facts.endedAtIso) : now;
  return { ...base, interval: "", state: "ended", lockAtIso: new Date(Math.min(endedAt, now)).toISOString() };
}

// Which reminder its owner should have had by now ("": none).
export type BillingReminder = "" | "trial_week" | "trial_tomorrow" | "trial_over" | "overdue" | "locked";
export function billingReminderFor(status: BillingStatus | null, now: number = Date.now()): BillingReminder {
  const standing = billingStandingOf(status, now);
  if (standing.kind === "locked") return "locked";
  if (standing.kind === "overdue") return "overdue";
  if (standing.kind === "trial-over") return "trial_over";
  if (standing.kind === "trial" && standing.trialDaysLeft <= 1) return "trial_tomorrow";
  if (standing.kind === "trial" && standing.trialDaysLeft <= 7) return "trial_week";
  return "";
}

// The notification's kind (the bell's list, and the owner's switch for it) and where it takes them.
export const BILLING_NOTIFICATION_TYPE = "billing";
export const BILLING_SETTINGS_URL = "/company-settings?section=billing";

// What the app shows (GET /api/billing).
export type BillingPrice = { amount: number; currency: string };
export type BillingOverview = {
  status: BillingStatus | null;
  prices: Partial<Record<BillingInterval, BillingPrice>>;
  // Stripe's set up with its prices, so subscribing works.
  canSubscribe: boolean;
  // Only the company's owner subscribes, changes or cancels.
  isOwner: boolean;
  // Has been through Stripe, so its own page (card, invoices, cancelling) opens.
  hasPortal: boolean;
};

export const billingMoney = (price: BillingPrice): string =>
  new Intl.NumberFormat("en-NZ", {
    style: "currency",
    currency: price.currency,
    minimumFractionDigits: Number.isInteger(price.amount) ? 0 : 2,
  }).format(price.amount);
