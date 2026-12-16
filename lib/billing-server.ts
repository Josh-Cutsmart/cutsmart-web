import Stripe from "stripe";
import { FieldValue, Timestamp, type DocumentReference, type Firestore } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { listCompanyMemberAccess } from "@/lib/api-company-access";
import { sendStaffEmail } from "@/lib/email";
import { notificationText } from "@/lib/notification-messages";
import { addNotificationAndPush } from "@/lib/push-server";
import { PUBLIC_SITE_ORIGIN } from "@/lib/site-origin";
import {
  BILLING_CURRENCY,
  BILLING_INTERVALS,
  BILLING_NOTIFICATION_TYPE,
  BILLING_SETTINGS_URL,
  billingReminderFor,
  billingStandingOf,
  firstPaymentAtMs,
  FREE_STATUS,
  isOngoingSubscription,
  newTrialStatus,
  readBillingStatus,
  statusFromSubscription,
  type BillingInterval,
  type BillingPrice,
  type BillingReminder,
  type BillingStatus,
  type SubscriptionFacts,
} from "@/lib/billing";

// Companies' subscriptions, through Stripe. Stripe has the cards, takes the payments and sends the receipts; nothing here ever
// sees a card. What's kept, and where:
// - companies/{id}/billing/status — where the company's up to (lib/billing.ts). Its members read it, and firestore.rules goes
//   by its lockAt; only this file writes it.
// - companyBilling/{id} (server-only) — the same, with its customer in Stripe, which reminder it's had, and who made it free.
// - Application/billing (server-only) — whether subscriptions have been started, and Stripe's product and portal settings.
//
// Nothing happens to anyone until a Dev user starts subscriptions (startSubscriptions): until then companies have no record,
// and no record means nothing is limited.
//
// Set up with STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET (Vercel's environment variables). Without them everything here says
// so and does nothing. A test key and a live one are kept apart, so trying it out in Stripe's test mode leaves nothing behind.

type Json = Record<string, unknown>;
type Mode = "test" | "live";
type Prices = Partial<Record<BillingInterval, BillingPrice & { id: string }>>;

const LOOKUP_KEYS: Record<BillingInterval, string> = { month: "cutsmart_monthly", year: "cutsmart_yearly" };
const HOUR_MS = 60 * 60 * 1000;

const str = (value: unknown): string => String(value ?? "").trim();
const isoFromSeconds = (seconds: number | null | undefined): string => (seconds ? new Date(seconds * 1000).toISOString() : "");

export class BillingError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly httpStatus = 400,
  ) {
    super(message);
  }
}

function secretKey(): string {
  return str(process.env.STRIPE_SECRET_KEY).replace(/^["']|["']$/g, "");
}

let cachedStripe: { key: string; client: Stripe } | null = null;
function stripeOrNull(): Stripe | null {
  const key = secretKey();
  if (!key) return null;
  if (cachedStripe?.key !== key) cachedStripe = { key, client: new Stripe(key, { maxNetworkRetries: 2, timeout: 20_000 }) };
  return cachedStripe.client;
}
function stripe(): Stripe {
  const client = stripeOrNull();
  if (!client) throw new BillingError("not-set-up", "Payments aren't set up yet.", 503);
  return client;
}
export function stripeMode(): Mode | "" {
  const key = secretKey();
  return !key ? "" : /^(sk|rk)_live_/.test(key) ? "live" : "test";
}

function database(): Firestore {
  if (!adminDb) throw new BillingError("missing-firebase-admin-config", "The server isn't set up.", 500);
  return adminDb;
}
const recordRef = (companyId: string): DocumentReference => database().collection("companyBilling").doc(companyId);
const statusRef = (companyId: string): DocumentReference =>
  database().collection("companies").doc(companyId).collection("billing").doc("status");
const settingsRef = (): DocumentReference => database().collection("Application").doc("billing");

// ---- The company's record

// Both copies, together. `null` takes the record away (nothing limited).
async function changeStatus(
  companyId: string,
  change: (before: BillingStatus | null, record: Json) => { status: BillingStatus | null; record?: Json } | null,
): Promise<BillingStatus | null> {
  return database().runTransaction(async (tx) => {
    const snap = await tx.get(recordRef(companyId));
    const record = (snap.data() ?? {}) as Json;
    const before = readBillingStatus(record);
    const next = change(before, record);
    if (!next) return before;
    const stamp = { updatedAt: FieldValue.serverTimestamp(), updatedAtIso: new Date().toISOString() };
    if (next.status) {
      // (lockAt: the same moment as lockAtIso, as the kind of time firestore.rules can compare.)
      const fields = { ...next.status, lockAt: next.status.lockAtIso ? Timestamp.fromDate(new Date(next.status.lockAtIso)) : null };
      tx.set(statusRef(companyId), { ...fields, ...stamp });
      tx.set(recordRef(companyId), { companyId, ...fields, ...(next.record ?? {}), ...stamp }, { merge: true });
    } else {
      tx.delete(statusRef(companyId));
      tx.set(recordRef(companyId), { companyId, state: "", lockAt: null, lockAtIso: "", ...(next.record ?? {}), ...stamp }, { merge: true });
    }
    return next.status;
  });
}

async function readRecord(companyId: string): Promise<{ record: Json; status: BillingStatus | null }> {
  const record = ((await recordRef(companyId).get()).data() ?? {}) as Json;
  return { record, status: readBillingStatus(record) };
}

const customerIn = (record: Json): string => str((record.stripeCustomer as Json | undefined)?.[stripeMode() || "test"]);

// ---- Prices

let cachedPrices: { mode: string; at: number; prices: Prices } | null = null;
async function currentPrices(fresh = false): Promise<Prices> {
  const client = stripeOrNull();
  if (!client) return {};
  const mode = stripeMode();
  if (!fresh && cachedPrices?.mode === mode && Date.now() - cachedPrices.at < 60_000) return cachedPrices.prices;
  const found = await client.prices.list({ lookup_keys: Object.values(LOOKUP_KEYS), active: true, limit: 10 });
  const prices: Prices = {};
  for (const interval of BILLING_INTERVALS) {
    const price = found.data.find((row) => row.lookup_key === LOOKUP_KEYS[interval] && row.recurring?.interval === interval);
    if (price?.unit_amount) prices[interval] = { id: price.id, amount: price.unit_amount / 100, currency: price.currency.toUpperCase() };
  }
  cachedPrices = { mode, at: Date.now(), prices };
  return prices;
}

// What they are, for a Dev user's card: in dollars, and none if Stripe can't be asked.
export async function billingPrices(): Promise<Partial<Record<BillingInterval, BillingPrice>>> {
  const prices = await currentPrices(true).catch((error) => {
    console.error("[billing] couldn't read the prices:", error);
    return {} as Prices;
  });
  return Object.fromEntries(Object.entries(prices).map(([interval, price]) => [interval, { amount: price.amount, currency: price.currency }]));
}

// Sets what new subscriptions cost. A price in Stripe can't be changed, only replaced, so a company already subscribed stays on
// the one it signed up at.
export async function setPrices(next: Record<BillingInterval, number>): Promise<Prices> {
  for (const interval of BILLING_INTERVALS) {
    const amount = next[interval];
    if (!Number.isFinite(amount) || amount < 1 || amount > 100_000 || Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) {
      throw new BillingError("bad-price", "Prices need to be at least $1, in dollars and cents.");
    }
  }
  const client = stripe();
  const mode = stripeMode() as Mode;
  const settings = (((await settingsRef().get()).data() ?? {})[mode] ?? {}) as Json;
  let productId = str(settings.productId);
  if (!productId) productId = (await client.products.create({ name: "CutSmart", metadata: { cutsmart: "subscription" } })).id;

  const before = await currentPrices(true);
  const ids = {} as Record<BillingInterval, string>;
  for (const interval of BILLING_INTERVALS) {
    const old = before[interval];
    if (old && old.amount === next[interval] && old.currency === BILLING_CURRENCY) {
      ids[interval] = old.id;
      continue;
    }
    const price = await client.prices.create({
      product: productId,
      currency: BILLING_CURRENCY.toLowerCase(),
      unit_amount: Math.round(next[interval] * 100),
      recurring: { interval },
      nickname: interval === "month" ? "Monthly" : "Yearly",
      lookup_key: LOOKUP_KEYS[interval],
      transfer_lookup_key: true,
    });
    ids[interval] = price.id;
  }

  // Stripe's own page for a subscriber: their card, invoices, switching between monthly and yearly, and cancelling.
  const features: Stripe.BillingPortal.ConfigurationCreateParams.Features = {
    payment_method_update: { enabled: true },
    invoice_history: { enabled: true },
    customer_update: { enabled: true, allowed_updates: ["email", "name", "address", "tax_id"] },
    subscription_cancel: { enabled: true, mode: "at_period_end" },
    subscription_update: {
      enabled: true,
      default_allowed_updates: ["price"],
      proration_behavior: "create_prorations",
      products: [{ product: productId, prices: BILLING_INTERVALS.map((interval) => ids[interval]) }],
    },
  };
  const portal = str(settings.portalConfigurationId)
    ? await client.billingPortal.configurations.update(str(settings.portalConfigurationId), { features })
    : await client.billingPortal.configurations.create({ features, default_return_url: `${PUBLIC_SITE_ORIGIN}${BILLING_SETTINGS_URL}` });
  await settingsRef().set({ [mode]: { productId, portalConfigurationId: portal.id } }, { merge: true });

  // (The old ones put away, so they can't be picked again.)
  for (const interval of BILLING_INTERVALS) {
    const old = before[interval];
    if (old && old.id !== ids[interval]) await client.prices.update(old.id, { active: false });
  }
  return currentPrices(true);
}

// ---- What Stripe says

function factsOf(subscription: Stripe.Subscription): SubscriptionFacts {
  const item = subscription.items.data[0];
  const interval = item?.price.recurring?.interval;
  const periodEnd = item?.current_period_end;
  return {
    status: String(subscription.status),
    interval: interval === "month" ? "month" : interval === "year" ? "year" : "",
    periodEndsAtIso: isoFromSeconds(periodEnd),
    trialEndsAtIso: isoFromSeconds(subscription.trial_end),
    // (Cancelling from Stripe's page sets one or the other.)
    cancelsAtIso: subscription.cancel_at ? isoFromSeconds(subscription.cancel_at) : subscription.cancel_at_period_end ? isoFromSeconds(periodEnd) : "",
    endedAtIso: isoFromSeconds(subscription.ended_at),
  };
}

// The customer's subscription that counts: one still going, else the latest there was. (One whose very first payment never went
// through isn't a subscription yet.)
async function subscriptionOf(customerId: string): Promise<Stripe.Subscription | null> {
  const { data } = await stripe().subscriptions.list({ customer: customerId, status: "all", limit: 20 });
  const real = data.filter((row) => row.status !== "incomplete" && row.status !== "incomplete_expired");
  const rank = (row: Stripe.Subscription) => (["active", "trialing"].includes(row.status) ? 0 : isOngoingSubscription(String(row.status)) ? 1 : 2);
  return real.sort((a, b) => rank(a) - rank(b) || b.created - a.created)[0] ?? null;
}

// Brings the company's record up to date with Stripe — always from what Stripe says now, never from what an event said then, so
// events arriving late, twice or out of order can't leave it wrong.
export async function syncCompanyBilling(companyId: string): Promise<BillingStatus | null> {
  const { record, status } = await readRecord(companyId);
  const customerId = customerIn(record);
  if (!customerId || !stripeOrNull()) return status;
  const askedAtMs = Date.now();
  const subscription = await subscriptionOf(customerId);
  return changeStatus(companyId, (before, now) => {
    // (Another check that asked Stripe after this one has already saved its answer.)
    if (Number(now.syncedAtMs ?? 0) > askedAtMs) return null;
    return {
      status: statusFromSubscription(before, subscription ? factsOf(subscription) : null),
      record: { syncedAtMs: askedAtMs, syncedMode: stripeMode(), stripeSubscriptionId: subscription?.id ?? "" },
    };
  });
}

// Something happened in Stripe (app/api/billing/webhook, once its signature's been checked).
export async function handleStripeEvent(event: Stripe.Event): Promise<void> {
  if (event.livemode !== (stripeMode() === "live")) return;
  const about = event.data.object as unknown as Json;
  const customer = about.customer;
  const customerId = str(customer && typeof customer === "object" ? (customer as Json).id : customer);
  if (!customerId) return;
  const found = await database().collection("companyBilling").where("stripeCustomerIds", "array-contains", customerId).limit(1).get();
  if (!found.empty) await syncCompanyBilling(found.docs[0].id);
}

const webhookSecret = (): string => str(process.env.STRIPE_WEBHOOK_SECRET).replace(/^["']|["']$/g, "");
export const webhookIsSetUp = (): boolean => Boolean(webhookSecret());

export function readStripeEvent(payload: string, signature: string): Stripe.Event {
  const secret = webhookSecret();
  if (!secret) throw new BillingError("not-set-up", "Payments aren't set up yet.", 503);
  try {
    return stripe().webhooks.constructEvent(payload, signature, secret);
  } catch (error) {
    if (error instanceof BillingError) throw error;
    throw new BillingError("bad-signature", "Not from Stripe.", 400);
  }
}

// ---- The owner's side (app/api/billing)

export async function billingOverview(companyId: string): Promise<{ status: BillingStatus | null; prices: Prices; hasPortal: boolean }> {
  const [{ record, status }, prices] = await Promise.all([
    readRecord(companyId),
    currentPrices().catch((error) => {
      console.error("[billing] couldn't read the prices:", error);
      return {} as Prices;
    }),
  ]);
  return { status, prices, hasPortal: Boolean(customerIn(record) && str(record.stripeSubscriptionId)) };
}

// Stripe's page to pay on. Subscribing with a few days of the trial left doesn't lose them: the first payment is when it ends.
export async function startCheckout(companyId: string, companyName: string, ownerEmail: string, interval: BillingInterval, origin: string): Promise<string> {
  const client = stripe();
  const price = (await currentPrices())[interval];
  if (!price) throw new BillingError("not-set-up", "Payments aren't set up yet.", 503);
  const { record, status } = await readRecord(companyId);
  if (!status) throw new BillingError("not-started", "There's nothing to pay for yet.", 409);
  if (status.state === "free") throw new BillingError("free", "Your company has free access, so there's nothing to pay.", 409);

  let customerId = customerIn(record);
  if (customerId) {
    const current = await subscriptionOf(customerId);
    if (current && isOngoingSubscription(String(current.status))) {
      await syncCompanyBilling(companyId);
      throw new BillingError("already-subscribed", "Your company is already subscribed.", 409);
    }
    // (A payment page left open in another tab, closed, so it can't be paid twice.)
    const open = await client.checkout.sessions.list({ customer: customerId, status: "open", limit: 20 });
    await Promise.all(open.data.map((session) => client.checkout.sessions.expire(session.id).catch(() => null)));
  } else {
    const customer = await client.customers.create({ name: companyName, email: ownerEmail || undefined, metadata: { companyId } });
    customerId = customer.id;
    await recordRef(companyId).set(
      { companyId, stripeCustomer: { [stripeMode()]: customerId }, stripeCustomerIds: FieldValue.arrayUnion(customerId) },
      { merge: true },
    );
  }

  const firstPaymentMs = firstPaymentAtMs(status);
  const session = await client.checkout.sessions.create({
    mode: "subscription",
    customer: customerId,
    client_reference_id: companyId,
    line_items: [{ price: price.id, quantity: 1 }],
    payment_method_collection: "always",
    allow_promotion_codes: true,
    subscription_data: {
      description: `CutSmart for ${companyName}`.slice(0, 200),
      metadata: { companyId },
      ...(firstPaymentMs ? { trial_end: Math.floor(firstPaymentMs / 1000) } : {}),
    },
    success_url: `${origin}${BILLING_SETTINGS_URL}&billing=done`,
    cancel_url: `${origin}${BILLING_SETTINGS_URL}`,
  });
  if (!session.url) throw new BillingError("no-page", "Stripe didn't give a payment page.", 502);
  return session.url;
}

// Stripe's page for a subscriber's card, invoices, plan and cancelling.
export async function openPortal(companyId: string, origin: string): Promise<string> {
  const client = stripe();
  const [{ record }, settingsSnap] = await Promise.all([readRecord(companyId), settingsRef().get()]);
  const customerId = customerIn(record);
  if (!customerId) throw new BillingError("not-subscribed", "Your company hasn't subscribed yet.", 409);
  const configuration = str(((settingsSnap.data() ?? {})[stripeMode()] as Json | undefined)?.portalConfigurationId);
  const session = await client.billingPortal.sessions.create({
    customer: customerId,
    return_url: `${origin}${BILLING_SETTINGS_URL}&billing=done`,
    ...(configuration ? { configuration } : {}),
  });
  return session.url;
}

// ---- A Dev user's side (app/api/billing/admin)

// `startsTrial`: starting subscriptions would start its trial (startSubscriptions).
export type BillingCompanyRow = { id: string; name: string; status: BillingStatus | null; startsTrial: boolean };

// Everyone but the free ones and any that's paying for real already: one on a trial, or paying in Stripe's test mode, was only
// trying it out, so it starts with the rest.
function startsTrialAtStart(record: Json): boolean {
  const status = readBillingStatus(record);
  return status?.state !== "free" && !(status?.state === "paid" && record.syncedMode === "live");
}

export async function listBillingCompanies(): Promise<BillingCompanyRow[]> {
  const db = database();
  const [companies, records] = await Promise.all([
    db.collection("companies").select("name", "companyName").get(),
    db.collection("companyBilling").get(),
  ]);
  const byId = new Map(records.docs.map((doc) => [doc.id, doc.data() as Json]));
  return companies.docs
    .map((doc) => {
      const data = doc.data() as Json;
      const record = byId.get(doc.id) ?? {};
      return { id: doc.id, name: str(data.name) || str(data.companyName) || doc.id, status: readBillingStatus(record), startsTrial: startsTrialAtStart(record) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function subscriptionsStartedAt(): Promise<string> {
  return str((await settingsRef().get()).data()?.startedAtIso);
}

// Free access on, or off again (off: a new trial if subscriptions have started, else back to nothing limited).
export async function setFreeAccess(companyId: string, free: boolean, byEmail: string): Promise<BillingStatus | null> {
  if (!(await database().collection("companies").doc(companyId).get()).exists) throw new BillingError("no-company", "That company isn't there any more.", 404);
  if (free) {
    const { record } = await readRecord(companyId);
    const customerId = customerIn(record);
    const current = customerId && stripeOrNull() ? await subscriptionOf(customerId) : null;
    // (It'd keep being charged.)
    if (current && isOngoingSubscription(String(current.status))) {
      throw new BillingError("is-paying", "This company is paying. Cancel its subscription in Stripe first, then make it free.", 409);
    }
    return changeStatus(companyId, () => ({ status: FREE_STATUS, record: { freeByEmail: byEmail, freeAtIso: new Date().toISOString() } }));
  }
  const started = await subscriptionsStartedAt();
  return changeStatus(companyId, (before) =>
    before?.state === "free" ? { status: started ? newTrialStatus() : null, record: { freeByEmail: "", freeAtIso: "", reminded: "" } } : null,
  );
}

// One company's trial started on its own — to try paying out on a company made for it, before anyone else has anything to pay.
export async function startTrialFor(companyId: string): Promise<BillingStatus | null> {
  if (!(await database().collection("companies").doc(companyId).get()).exists) throw new BillingError("no-company", "That company isn't there any more.", 404);
  return changeStatus(companyId, (before) => (before ? null : { status: newTrialStatus(), record: { reminded: "" } }));
}

// Every company without a record (none if subscriptions haven't started): a trial from now.
async function startMissingTrials(): Promise<void> {
  for (const row of await listBillingCompanies()) if (!row.status) await startTrialFor(row.id);
}

// Subscriptions on, for everyone: every company that isn't free (or paying already) starts its trial now, and so does each new
// one from here on. Only with Stripe's live key and its prices in — otherwise nobody could pay when theirs ran out.
export async function startSubscriptions(byEmail: string): Promise<void> {
  if (stripeMode() !== "live") throw new BillingError("not-live", "Add Stripe's live key first, so companies can pay.", 409);
  if (!webhookIsSetUp()) throw new BillingError("no-webhook", "Add Stripe's webhook secret first, so CutSmart hears when companies pay.", 409);
  const prices = await currentPrices(true);
  if (!prices.month || !prices.year) throw new BillingError("no-prices", "Save the prices first.", 409);
  if (await subscriptionsStartedAt()) {
    await startMissingTrials();
    return;
  }
  // (Marked as started last: if it's stopped part way, pressing Start again carries on.)
  for (const row of await listBillingCompanies()) {
    if (row.startsTrial) await changeStatus(row.id, (_, record) => (startsTrialAtStart(record) ? { status: newTrialStatus(), record: { reminded: "" } } : null));
  }
  await settingsRef().set({ startedAtIso: new Date().toISOString(), startedByEmail: byEmail }, { merge: true });
}

// A company just created: on its trial, if subscriptions have started. (If this doesn't get through, the hourly job does it.)
export async function startTrialForNewCompany(companyId: string): Promise<void> {
  if (await subscriptionsStartedAt()) await startTrialFor(companyId);
}

// ---- Reminders

const REMINDER_WORDING: Record<Exclude<BillingReminder, "">, Parameters<typeof notificationText>[0]> = {
  trial_week: "billing.trial_ending",
  trial_tomorrow: "billing.trial_last_day",
  trial_over: "billing.trial_over",
  overdue: "billing.overdue",
  locked: "billing.locked",
};

const dayIn = (iso: string): string =>
  iso ? new Intl.DateTimeFormat("en-NZ", { timeZone: "Pacific/Auckland", weekday: "long", day: "numeric", month: "long" }).format(new Date(iso)) : "";
const nzHour = (now: number): number =>
  Number(new Intl.DateTimeFormat("en-US", { timeZone: "Pacific/Auckland", hourCycle: "h23", hour: "numeric" }).format(new Date(now))) || 0;

// The scheduled job's part (app/api/cron/notifications): once an hour, in the daytime, the owner of each company that's due one
// told — a week before its trial ends, on its last day, as it runs out, when a payment fails, and when it becomes read-only.
// Each once, in their notifications and by email. Also starts the trial of any new company that missed getting one, and asks
// Stripe about any whose payment's overdue or was due by now, in case what it sent didn't get here.
export async function runBillingJobs(options: { siteOrigin: string; now?: number }): Promise<{ sent: number } | null> {
  if (!adminDb) return null;
  const db = adminDb;
  const now = options.now ?? Date.now();
  const hour = nzHour(now);
  if (hour < 9 || hour >= 18) return null;
  const claimed = await db.runTransaction(async (tx) => {
    const data = ((await tx.get(settingsRef())).data() ?? {}) as Json;
    // (Companies can be on a trial of their own before it's started for everyone, so this runs once there are settings at all.)
    if (!data.startedAtIso && !data.test && !data.live) return false;
    if (now - Number(data.jobsRanAtMs ?? 0) < HOUR_MS) return false;
    tx.set(settingsRef(), { jobsRanAtMs: now }, { merge: true });
    return { started: Boolean(data.startedAtIso) };
  });
  if (!claimed) return null;
  if (claimed.started) await startMissingTrials();

  const paying = await db.collection("companyBilling").where("state", "in", ["paid", "overdue"]).get();
  for (const doc of paying.docs) {
    const status = readBillingStatus(doc.data());
    const dueAt = Date.parse(status?.cancelsAtIso || status?.renewsAtIso || "");
    if (status?.state === "paid" && !(dueAt + HOUR_MS < now)) continue;
    await syncCompanyBilling(doc.id).catch((error) => console.error("[billing] couldn't ask Stripe about", doc.id, error));
  }

  let sent = 0;
  const records = await db.collection("companyBilling").where("state", "in", ["trial", "overdue", "ended"]).get();
  for (const doc of records.docs) {
    const record = doc.data() as Json;
    const status = readBillingStatus(record);
    const reminder = billingReminderFor(status, now);
    if (!status || !reminder) continue;
    // (Each once for the same trial, or the same missed payment.)
    const key = `${reminder}:${status.lockAtIso}`;
    const mine = await db.runTransaction(async (tx) => {
      const fresh = ((await tx.get(doc.ref)).data() ?? {}) as Json;
      if (fresh.reminded === key || fresh.lockAtIso !== record.lockAtIso) return false;
      tx.set(doc.ref, { reminded: key }, { merge: true });
      return true;
    });
    if (!mine) continue;
    const company = ((await db.collection("companies").doc(doc.id).get()).data() ?? {}) as Json;
    const standing = billingStandingOf(status, now);
    const wording = notificationText(REMINDER_WORDING[reminder], {
      company: str(company.name) || str(company.companyName) || "Your company",
      days: standing.trialDaysLeft,
      date: dayIn(reminder === "trial_week" || reminder === "trial_tomorrow" ? status.trialEndsAtIso : status.lockAtIso),
    });
    const owners = (await listCompanyMemberAccess(doc.id)).filter((row) => row.access.role === "owner");
    for (const owner of owners) {
      await addNotificationAndPush(owner.access.uid, { ...wording, type: BILLING_NOTIFICATION_TYPE, companyId: doc.id }, options.siteOrigin);
      const email = str((await db.collection("users").doc(owner.access.uid).get()).data()?.email);
      if (email) {
        const link = `${PUBLIC_SITE_ORIGIN}${BILLING_SETTINGS_URL}`;
        const escaped = wording.message.replace(/&/g, "&amp;").replace(/</g, "&lt;");
        await sendStaffEmail({
          to: [email],
          subject: wording.title,
          text: `${wording.message}\n\n${link}`,
          html: `<p>${escaped}</p><p><a href="${link}">Open Billing in CutSmart</a></p>`,
          attachments: [],
        });
      }
      sent += 1;
    }
  }
  return { sent };
}
