import Stripe from "stripe";
import { FieldValue, Timestamp, type DocumentReference } from "firebase-admin/firestore";
import { billingPlansOnSale, forOwners, listBillingPlans, planIdOfPrice, termsOfPrice } from "@/lib/billing-plans-server";
import { shortDay } from "@/lib/billing-days";
import { BillingError, billingDatabase, billingSettingsRef, stripe, stripeMode, stripeOrNull } from "@/lib/billing-stripe-server";
import { addCompanyEvent, addCompanyEventIn, type CompanyEvent } from "@/lib/company-events-server";
import {
  BILLING_SETTINGS_URL,
  billingChange,
  billingMoney,
  firstPaymentAtMs,
  FREE_STATUS,
  isOngoingSubscription,
  newTrialStatus,
  readBillingRules,
  readBillingStatus,
  statusFromSubscription,
  withAdminLock,
  withMoreTime,
  type BillingOverview,
  type BillingPlan,
  type BillingPrice,
  type BillingRules,
  type BillingStatus,
  type SubscriptionFacts,
} from "@/lib/billing";

// Companies' subscriptions, through Stripe. Stripe has the cards, takes the payments and sends the receipts; nothing here ever
// sees a card. What's kept, and where:
// - companies/{id}/billing/status — where the company's up to (lib/billing.ts). Its members read it, and firestore.rules goes
//   by its lockAt; only this file writes it.
// - companyBilling/{id} (server-only) — the same, with its customer in Stripe, which reminder it's had, who made it free, and
//   whether an admin's made it read-only themselves (`adminLockedAtIso`: over the top of the rest, which carries on underneath).
// - Application/billing (server-only) — whether subscriptions have been started, the rules (trial length and so on), and the
//   payment options there are (lib/billing-plans-server.ts).
// Each change is also a line in the back end's Activity (lib/company-events-server.ts).
//
// Nothing happens to anyone until a master starts subscriptions (startSubscriptions): until then companies have no record,
// and no record means nothing is limited.
//
// Set up with STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET (Vercel's environment variables). Without them everything here says
// so and does nothing. A test key and a live one are kept apart, so trying it out in Stripe's test mode leaves nothing behind.

type Json = Record<string, unknown>;

const str = (value: unknown): string => String(value ?? "").trim();
const isoFromSeconds = (seconds: number | null | undefined): string => (seconds ? new Date(seconds * 1000).toISOString() : "");

const database = billingDatabase;
const settingsRef = billingSettingsRef;
const recordRef = (companyId: string): DocumentReference => database().collection("companyBilling").doc(companyId);
const statusRef = (companyId: string): DocumentReference =>
  database().collection("companies").doc(companyId).collection("billing").doc("status");

// ---- The company's record

// (lockAt: the same moment as lockAtIso, as the kind of time firestore.rules can compare.)
const withLockTime = (status: BillingStatus) => ({ ...status, lockAt: status.lockAtIso ? Timestamp.fromDate(new Date(status.lockAtIso)) : null });

// Both copies, together. `null` takes the record away (nothing limited). Answers with it as the company sees it. `by`: who did it,
// for the back end's Activity, which says what changed — or `event`, in its own words.
async function changeStatus(
  companyId: string,
  change: (before: BillingStatus | null, record: Json) => { status: BillingStatus | null; record?: Json; event?: CompanyEvent } | null,
  by = "",
): Promise<BillingStatus | null> {
  return database().runTransaction(async (tx) => {
    const snap = await tx.get(recordRef(companyId));
    const record = (snap.data() ?? {}) as Json;
    const before = readBillingStatus(record);
    const next = change(before, record);
    if (!next) return withAdminLock(before, str(record.adminLockedAtIso));
    const stamp = { updatedAt: FieldValue.serverTimestamp(), updatedAtIso: new Date().toISOString() };
    const extra = next.record ?? {};
    const shown = withAdminLock(next.status, str("adminLockedAtIso" in extra ? extra.adminLockedAtIso : record.adminLockedAtIso));
    if (shown) tx.set(statusRef(companyId), { ...withLockTime(shown), ...stamp });
    else tx.delete(statusRef(companyId));
    const kept = next.status ? withLockTime(next.status) : { state: "", lockAt: null, lockAtIso: "" };
    tx.set(recordRef(companyId), { companyId, ...kept, ...extra, ...stamp }, { merge: true });
    const said = next.event ?? billingChange(before, next.status, shortDay);
    if (said) addCompanyEventIn(tx, companyId, { by, ...said });
    return shown;
  });
}

// `status` is what its subscription says; `shown` is that with an admin's lock over it, as the company sees it.
async function readRecord(companyId: string): Promise<{ record: Json; status: BillingStatus | null; shown: BillingStatus | null }> {
  const record = ((await recordRef(companyId).get()).data() ?? {}) as Json;
  const status = readBillingStatus(record);
  return { record, status, shown: withAdminLock(status, str(record.adminLockedAtIso)) };
}

export async function billingRules(): Promise<BillingRules> {
  return readBillingRules((await settingsRef().get()).data());
}

const customerIn = (record: Json): string => str((record.stripeCustomer as Json | undefined)?.[stripeMode() || "test"]);

// ---- What Stripe says

function factsOf(subscription: Stripe.Subscription): SubscriptionFacts {
  const item = subscription.items.data[0];
  const periodEnd = item?.current_period_end;
  return {
    status: String(subscription.status),
    plan: termsOfPrice(item?.price),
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
export async function syncCompanyBilling(companyId: string, by = ""): Promise<BillingStatus | null> {
  const { record, shown } = await readRecord(companyId);
  const customerId = customerIn(record);
  if (!customerId || !stripeOrNull()) return shown;
  const askedAtMs = Date.now();
  const [subscription, rules] = await Promise.all([subscriptionOf(customerId), billingRules()]);
  return changeStatus(
    companyId,
    (before, now) => {
      // (Another check that asked Stripe after this one has already saved its answer.)
      if (Number(now.syncedAtMs ?? 0) > askedAtMs) return null;
      return {
        status: statusFromSubscription(before, subscription ? factsOf(subscription) : null, rules),
        record: { syncedAtMs: askedAtMs, syncedMode: stripeMode(), stripeSubscriptionId: subscription?.id ?? "", planId: planIdOfPrice(subscription?.items.data[0]?.price) },
      };
    },
    by || "Stripe",
  );
}

// Something happened in Stripe (app/api/billing/webhook, once its signature's been checked).
export async function handleStripeEvent(event: Stripe.Event): Promise<void> {
  if (event.livemode !== (stripeMode() === "live")) return;
  // (So the back end can say Stripe's getting through.)
  await settingsRef().set({ [stripeMode()]: { webhookHeardAtIso: new Date().toISOString() } }, { merge: true });
  const about = event.data.object as unknown as Json;
  const customer = about.customer;
  const customerId = str(customer && typeof customer === "object" ? (customer as Json).id : customer);
  if (!customerId) return;
  const companyId = await companyOfCustomer(customerId);
  if (companyId) await syncCompanyBilling(companyId);
}

const webhookSecret = (): string => str(process.env.STRIPE_WEBHOOK_SECRET).replace(/^["']|["']$/g, "");
export const webhookIsSetUp = (): boolean => webhookSecret().startsWith("whsec_");
export const webhookProblem = (): string => (webhookSecret() && !webhookIsSetUp() ? "The webhook secret in Vercel isn't right. It starts with whsec_." : "");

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

export async function billingOverview(companyId: string): Promise<{ status: BillingStatus | null; plans: BillingPlan[]; hasPortal: boolean; priceChange: BillingOverview["priceChange"] }> {
  const [{ record, shown: status }, plans] = await Promise.all([
    readRecord(companyId),
    listBillingPlans().catch((error) => {
      console.error("[billing] couldn't read the payment options:", error);
      return [];
    }),
  ]);
  const theirs = plans.find((plan) => plan.id === str(record.planId));
  const changing = theirs?.change && status?.plan && !status.cancelsAtIso && status.plan.amount !== theirs.change.amount;
  return {
    status,
    plans: plans.filter((plan) => plan.onSale).map(forOwners),
    hasPortal: Boolean(customerIn(record) && str(record.stripeSubscriptionId)),
    priceChange: changing && theirs?.change && status?.plan ? { to: { ...status.plan, amount: theirs.change.amount }, fromIso: theirs.change.fromIso } : null,
  };
}

// Stripe's page to pay on. Subscribing with a few days of the trial left doesn't lose them: the first payment is when it ends.
export async function startCheckout(companyId: string, companyName: string, ownerEmail: string, planId: string, origin: string): Promise<string> {
  const client = stripe();
  const plan = (await billingPlansOnSale()).find((row) => row.id === planId);
  if (!plan) throw new BillingError("no-plan", "That payment option isn't there any more. Please pick another.", 409);
  const { record, status } = await readRecord(companyId);
  if (!status) throw new BillingError("not-started", "There's nothing to pay for yet.", 409);
  if (status.state === "free") throw new BillingError("free", "Your company has free access, so there's nothing to pay.", 409);
  if (str(record.adminLockedAtIso)) throw new BillingError("locked", "CutSmart has made your company read-only. Please get in touch with us.", 409);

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
    line_items: [{ price: plan.priceId, quantity: 1 }],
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

// ---- The back end's side (app/api/admin). Who can do which is up to its routes.

// `startsTrial`: starting subscriptions would start its trial (startSubscriptions). `subscribed`: there's a subscription going in
// Stripe, paid up or not.
export type BillingRecordRow = { status: BillingStatus | null; startsTrial: boolean; subscribed: boolean; customerIds: string[]; customerId: string; planId: string };

// Everyone but the free ones and any that's paying for real already: one on a trial, or paying in Stripe's test mode, was only
// trying it out, so it starts with the rest.
function startsTrialAtStart(record: Json): boolean {
  const status = readBillingStatus(record);
  return status?.state !== "free" && !(status?.state === "paid" && record.syncedMode === "live");
}

function recordRow(record: Json): BillingRecordRow {
  const status = readBillingStatus(record);
  return {
    status: withAdminLock(status, str(record.adminLockedAtIso)),
    startsTrial: startsTrialAtStart(record),
    subscribed: (status?.state === "paid" || status?.state === "overdue") && record.syncedMode === stripeMode(),
    customerIds: Array.isArray(record.stripeCustomerIds) ? record.stripeCustomerIds.map(str) : [],
    customerId: customerIn(record),
    planId: str(record.planId),
  };
}
// Every company's, by its id. (One that's never had anything to do with billing isn't in it: `noBillingRecord`.)
export async function listBillingRecords(): Promise<Map<string, BillingRecordRow>> {
  const records = await database().collection("companyBilling").get();
  return new Map(records.docs.map((doc) => [doc.id, recordRow(doc.data() as Json)]));
}
export const noBillingRecord = (): BillingRecordRow => recordRow({});

async function listCompanyIds(): Promise<string[]> {
  return (await database().collection("companies").select().get()).docs.map((doc) => doc.id);
}

export async function subscriptionsStartedAt(): Promise<string> {
  return str((await settingsRef().get()).data()?.startedAtIso);
}

export async function billingSetup(): Promise<{ startedAtIso: string; rules: BillingRules; webhookHeardAtIso: string }> {
  const settings = ((await settingsRef().get()).data() ?? {}) as Json;
  return {
    startedAtIso: str(settings.startedAtIso),
    rules: readBillingRules(settings),
    webhookHeardAtIso: str((settings[stripeMode() || "test"] as Json | undefined)?.webhookHeardAtIso),
  };
}

// The rules, for companies from now on: one already on a trial, or already overdue, keeps the dates it was given.
export async function saveBillingRules(change: Partial<BillingRules>): Promise<BillingRules> {
  const next = { ...(await billingRules()), ...change };
  if (!Number.isInteger(next.trialDays) || next.trialDays < 1 || next.trialDays > 365) throw new BillingError("bad-days", "A trial needs to be between 1 and 365 days.");
  if (!Number.isInteger(next.graceDays) || next.graceDays < 0 || next.graceDays > 365) throw new BillingError("bad-days", "That needs to be between 0 and 365 days.");
  await settingsRef().set({ ...next }, { merge: true });
  return next;
}

async function companyMustExist(companyId: string): Promise<void> {
  if (!(await database().collection("companies").doc(companyId).get()).exists) throw new BillingError("no-company", "That company isn't there any more.", 404);
}

async function ongoingSubscription(companyId: string): Promise<Stripe.Subscription | null> {
  const customerId = customerIn((await readRecord(companyId)).record);
  const current = customerId && stripeOrNull() ? await subscriptionOf(customerId) : null;
  return current && isOngoingSubscription(String(current.status)) ? current : null;
}

// Free access on, or off again (off: a new trial if subscriptions have started, else back to nothing limited). One that's paying
// has its subscription cancelled first, so it's not charged again.
export async function setFreeAccess(companyId: string, free: boolean, by: { email: string; name: string }): Promise<BillingStatus | null> {
  await companyMustExist(companyId);
  if (free) {
    const current = await ongoingSubscription(companyId);
    if (current) await stripe().subscriptions.cancel(current.id);
    return changeStatus(
      companyId,
      () => ({ status: FREE_STATUS, record: { freeByEmail: by.email, freeAtIso: new Date().toISOString(), stripeSubscriptionId: "" } }),
      by.name,
    );
  }
  const { startedAtIso, rules } = await billingSetup();
  return changeStatus(
    companyId,
    (before) =>
      before?.state === "free" ? { status: startedAtIso ? newTrialStatus(rules) : null, record: { freeByEmail: "", freeAtIso: "", reminded: "" } } : null,
    by.name,
  );
}

// One company's trial started on its own — to try paying out on a company made for it, before anyone else has anything to pay.
export async function startTrialFor(companyId: string, by = ""): Promise<BillingStatus | null> {
  await companyMustExist(companyId);
  const rules = await billingRules();
  return changeStatus(companyId, (before) => (before ? null : { status: newTrialStatus(rules), record: { reminded: "" } }), by);
}

// More time before it has to pay.
export async function giveMoreTime(companyId: string, extraDays: number, by: string): Promise<BillingStatus | null> {
  const rules = await billingRules();
  if ((await readRecord(companyId)).status?.state !== "overdue" && (await ongoingSubscription(companyId))) {
    throw new BillingError("is-paying", "This company is already subscribed.", 409);
  }
  return changeStatus(companyId, (before) => {
    const status = withMoreTime(before, extraDays, rules);
    if (!status) throw new BillingError("nothing-due", "This company has nothing to pay yet, so there's no date to move.", 409);
    const detail = status.state === "overdue" ? `To sort its payment out by ${shortDay(status.lockAtIso)}` : `Trial now ends ${shortDay(status.trialEndsAtIso)}`;
    return { status, record: { reminded: "" }, event: { kind: "Trial", text: `was given ${extraDays} more days`, detail, by } };
  });
}

// Read-only because an admin says so, or not any more.
export async function setAdminLock(companyId: string, locked: boolean, by: string): Promise<BillingStatus | null> {
  await companyMustExist(companyId);
  return changeStatus(companyId, (before, record) => {
    if (Boolean(str(record.adminLockedAtIso)) === locked) return null;
    return {
      status: before,
      record: { adminLockedAtIso: locked ? new Date().toISOString() : "", adminLockedBy: locked ? by : "" },
      event: { kind: "Company", text: locked ? "was made read-only" : "was unlocked", by, bad: locked },
    };
  });
}

// Its subscription stopped: now, or once the time it's paid for is up.
export async function cancelSubscription(companyId: string, when: "now" | "end", by: string): Promise<BillingStatus | null> {
  const current = await ongoingSubscription(companyId);
  if (!current) throw new BillingError("not-subscribed", "This company isn't subscribed.", 409);
  if (when === "now") await stripe().subscriptions.cancel(current.id);
  else await stripe().subscriptions.update(current.id, { cancel_at_period_end: true });
  return syncCompanyBilling(companyId, by);
}

// Its subscription at another price of the same option, with nothing charged now: it's what its next payment is. Only once no
// payment's left to make before `fromMs`. False if it still has to be.
export async function moveToPrice(companyId: string, planId: string, priceId: string, fromMs: number): Promise<boolean> {
  const current = await ongoingSubscription(companyId);
  const item = current?.items.data[0];
  // (Not on it any more: nothing to do, beyond its record saying so.)
  if (!current || !item || planIdOfPrice(item.price) !== planId) {
    await syncCompanyBilling(companyId);
    return true;
  }
  if (item.price.id === priceId) return true;
  if (item.current_period_end * 1000 < fromMs) return false;
  await stripe().subscriptions.update(current.id, { items: [{ id: item.id, price: priceId }], proration_behavior: "none" });
  await syncCompanyBilling(companyId);
  return true;
}

// Every company without a record (none if subscriptions haven't started): a trial from now.
export async function startMissingTrials(): Promise<void> {
  const [ids, records] = await Promise.all([listCompanyIds(), listBillingRecords()]);
  for (const id of ids) if (!records.get(id)?.status) await startTrialFor(id);
}

// How many companies' trials starting subscriptions would start.
export async function countTrialsToStart(): Promise<number> {
  const [ids, records] = await Promise.all([listCompanyIds(), listBillingRecords()]);
  return ids.filter((id) => (records.get(id) ?? noBillingRecord()).startsTrial).length;
}

// Subscriptions on, for everyone: every company that isn't free (or paying already) starts its trial now, and so does each new
// one from here on. Only with Stripe's live key and something to pay for — otherwise nobody could pay when theirs ran out.
export async function startSubscriptions(by: { email: string; name: string }): Promise<void> {
  if (stripeMode() !== "live") throw new BillingError("not-live", "Add Stripe's live key first, so companies can pay.", 409);
  if (!webhookIsSetUp()) throw new BillingError("no-webhook", "Add Stripe's webhook secret first, so CutSmart hears when companies pay.", 409);
  if (!(await billingPlansOnSale()).length) throw new BillingError("no-plans", "Add a payment option first.", 409);
  const { startedAtIso, rules } = await billingSetup();
  if (startedAtIso) {
    await startMissingTrials();
    return;
  }
  // (Marked as started last: if it's stopped part way, pressing Start again carries on.)
  for (const id of await listCompanyIds()) {
    await changeStatus(
      id,
      (_, record) => {
        if (!startsTrialAtStart(record)) return null;
        const status = newTrialStatus(rules);
        return { status, record: { reminded: "" }, event: { kind: "Trial", text: "started its free trial", detail: `Ends ${shortDay(status.trialEndsAtIso)}`, by: by.name } };
      },
      by.name,
    );
  }
  await settingsRef().set({ startedAtIso: new Date().toISOString(), startedByEmail: by.email }, { merge: true });
}

// ---- Payments, as Stripe has them (a "charge": one try at taking money from a card). Not kept here: asked for when they're looked
// at. `customerIds` are the company's in both of Stripe's modes; only this mode's are known to it.

export type BillingPayment = { id: string; customerId: string; atMs: number; price: BillingPrice; refunded: number; result: "paid" | "failed" | "refunded"; what: string };

function paymentOf(charge: Stripe.Charge): BillingPayment | null {
  if (charge.status === "pending" || !charge.amount) return null;
  const customer = charge.customer;
  const failed = charge.status === "failed";
  const refunded = (charge.amount_refunded ?? 0) / 100;
  let what = str(charge.description);
  // (Stripe's own wording for a subscription's first payment, and each after it.)
  if (/creation/i.test(what)) what = "First payment";
  else if (/update/i.test(what) || !what) what = "Subscription";
  return {
    id: charge.id,
    customerId: str(customer && typeof customer === "object" ? customer.id : customer),
    atMs: charge.created * 1000,
    price: { amount: charge.amount / 100, currency: charge.currency.toUpperCase() },
    refunded,
    result: failed ? "failed" : refunded >= charge.amount / 100 ? "refunded" : "paid",
    what: failed ? str(charge.failure_message) || "The card was declined" : refunded && refunded < charge.amount / 100 ? `${what}, part refunded` : what,
  };
}

let cachedPayments: { mode: string; at: number; payments: BillingPayment[] } | null = null;
const MOST_PAYMENTS = 1000;
// Everyone's since then, newest first. (Asked for again at most every half minute, unless something here's just changed them.)
export async function listPayments(sinceMs: number): Promise<BillingPayment[]> {
  const client = stripeOrNull();
  if (!client) return [];
  const mode = stripeMode();
  if (cachedPayments?.mode === mode && Date.now() - cachedPayments.at < 30_000) return cachedPayments.payments;
  const charges = await client.charges.list({ limit: 100, created: { gte: Math.floor(sinceMs / 1000) } }).autoPagingToArray({ limit: MOST_PAYMENTS });
  const payments = charges.map(paymentOf).filter((row): row is BillingPayment => row !== null);
  cachedPayments = { mode, at: Date.now(), payments };
  return payments;
}
export async function listCompanyPayments(customerId: string, most = 24): Promise<BillingPayment[]> {
  const client = stripeOrNull();
  if (!client || !customerId) return [];
  const { data } = await client.charges.list({ customer: customerId, limit: most });
  return data.map(paymentOf).filter((row): row is BillingPayment => row !== null);
}

export const stripeCustomerUrl = (customerId: string): string =>
  customerId ? `https://dashboard.stripe.com/${stripeMode() === "live" ? "" : "test/"}customers/${encodeURIComponent(customerId)}` : "";

// A payment sent back to the card it came from, all of it (or what's left of it). Answers with what it was and whose.
export async function refundPayment(chargeId: string, by: string): Promise<{ companyId: string; price: BillingPrice }> {
  const client = stripe();
  const charge = await client.charges.retrieve(chargeId).catch(() => null);
  const payment = charge ? paymentOf(charge) : null;
  const companyId = payment ? await companyOfCustomer(payment.customerId) : "";
  if (!payment || !companyId) throw new BillingError("no-payment", "That payment isn't there any more.", 404);
  if (payment.result !== "paid") throw new BillingError("not-refundable", "That payment can't be refunded.", 409);
  const price = { ...payment.price, amount: payment.price.amount - payment.refunded };
  try {
    // (The same refund asked for twice at once is only made once.)
    await client.refunds.create({ charge: chargeId }, { idempotencyKey: `cutsmart-refund-${chargeId}-${payment.refunded}` });
  } catch (error) {
    if (error instanceof Stripe.errors.StripeInvalidRequestError) throw new BillingError("not-refundable", error.message, 409);
    throw error;
  }
  cachedPayments = null;
  await addCompanyEvent(companyId, { kind: "Payment", text: `was refunded ${billingMoney(price)}`, by });
  return { companyId, price };
}

async function companyOfCustomer(customerId: string): Promise<string> {
  if (!customerId) return "";
  const found = await database().collection("companyBilling").where("stripeCustomerIds", "array-contains", customerId).limit(1).get();
  return found.empty ? "" : found.docs[0].id;
}

// Its card tried again for what it owes.
export async function retryPayment(companyId: string, by: string): Promise<BillingStatus | null> {
  const customerId = customerIn((await readRecord(companyId)).record);
  const client = stripe();
  const owed = customerId ? (await client.invoices.list({ customer: customerId, status: "open", limit: 1 })).data[0] : null;
  if (!owed?.id) throw new BillingError("nothing-owed", "This company doesn't owe anything.", 409);
  cachedPayments = null;
  try {
    await client.invoices.pay(owed.id);
  } catch (error) {
    if (error instanceof Stripe.errors.StripeCardError) throw new BillingError("declined", `It didn't go through: ${error.message}`, 409);
    if (error instanceof Stripe.errors.StripeInvalidRequestError) throw new BillingError("declined", "It can't be tried again here. Ask them to check their card.", 409);
    throw error;
  }
  return syncCompanyBilling(companyId, by);
}

// A company just created: on its trial, if subscriptions have started. (If this doesn't get through, the hourly job does it.)
export async function startTrialForNewCompany(companyId: string): Promise<void> {
  if (await subscriptionsStartedAt()) await startTrialFor(companyId);
}
