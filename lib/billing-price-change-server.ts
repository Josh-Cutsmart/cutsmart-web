import { BILLING_LEAST_NOTICE_DAYS, BILLING_PRICE_CHANGE_ENDING, billingTerms, readBillingStatus, type BillingPlanTerms } from "@/lib/billing";
import { fullDay, shortDay, startOfDay } from "@/lib/billing-days";
import { companyNameForOwners, tellOwners } from "@/lib/billing-owners-server";
import { clearBillingPlanChange, listBillingPlans, setBillingPlanChange, type BillingPlanChange, type BillingPlanRow } from "@/lib/billing-plans-server";
import { moveToPrice } from "@/lib/billing-server";
import { BillingError, billingDatabase, stripeMode } from "@/lib/billing-stripe-server";
import { addCompanyEvent } from "@/lib/company-events-server";
import { notificationText } from "@/lib/notification-messages";

// What a payment option costs changing for every company on it, from a day a master picks (the back end's Billing › Settings):
// 1. The day's set. Each company's owner is told straight away, in CutSmart and by email.
// 2. From the day before it, each company's subscription in Stripe is moved to the new price without charging anything: its next
//    payment, and each after it, is the new amount. One with a payment still to come before the day makes that at the old price first.
// 3. On the day, it's what the option costs. Once everyone's been moved, that's it done.
// Cancelled before then, those who were told are told that too. Whatever doesn't get through is done by the hourly job.

type Json = Record<string, unknown>;
const str = (value: unknown): string => String(value ?? "").trim();
const DAY_MS = 24 * 60 * 60 * 1000;

type Subscriber = { companyId: string; terms: BillingPlanTerms | null; cancelled: boolean; toldAbout: string };

async function subscribersOf(planId: string): Promise<Subscriber[]> {
  const found = await billingDatabase().collection("companyBilling").where("planId", "==", planId).get();
  return found.docs.flatMap((doc) => {
    const record = doc.data() as Json;
    const status = readBillingStatus(record);
    if ((status?.state !== "paid" && status?.state !== "overdue") || record.syncedMode !== stripeMode()) return [];
    return [{ companyId: doc.id, terms: status.plan, cancelled: Boolean(status.cancelsAtIso), toldAbout: str(record.priceChangeTold) }];
  });
}

const keyOf = (plan: BillingPlanRow, change: BillingPlanChange) => `${plan.id}:${change.savedAtIso}`;
const wordsFor = (company: string, plan: BillingPlanRow, from: BillingPlanTerms, change: BillingPlanChange) => ({
  company,
  plan: plan.name,
  old_price: billingTerms(from),
  new_price: billingTerms({ ...from, amount: change.amount }),
  date: fullDay(change.fromIso),
});

// Only one go at telling each company, whoever asks.
async function claimNotice(companyId: string, from: string, to: string): Promise<boolean> {
  const ref = billingDatabase().collection("companyBilling").doc(companyId);
  return billingDatabase().runTransaction(async (tx) => {
    if (str((await tx.get(ref)).data()?.priceChangeTold) !== from) return false;
    tx.set(ref, { priceChangeTold: to }, { merge: true });
    return true;
  });
}

type Told = { companies: number; emailsFailed: number };

// Every company on it that hasn't been told yet. (Not one that's cancelled, or pays that already.)
async function tellAboutChange(plan: BillingPlanRow, change: BillingPlanChange, siteOrigin: string): Promise<Told> {
  const told: Told = { companies: 0, emailsFailed: 0 };
  const key = keyOf(plan, change);
  for (const { companyId, terms, cancelled, toldAbout } of await subscribersOf(plan.id)) {
    if (!terms || cancelled || toldAbout === key || terms.amount === change.amount) continue;
    if (!(await claimNotice(companyId, toldAbout, key))) continue;
    const words = wordsFor(await companyNameForOwners(companyId), plan, terms, change);
    const sent = await tellOwners(companyId, notificationText("billing.price_change", words), siteOrigin, [
      change.message,
      BILLING_PRICE_CHANGE_ENDING,
    ]);
    told.companies += 1;
    told.emailsFailed += sent.emailsFailed;
    await addCompanyEvent(companyId, {
      kind: "Subscription",
      text: "was told its price is changing",
      detail: `${words.old_price} to ${words.new_price}, from ${shortDay(change.fromIso)}${sent.emailsFailed ? ". The email didn't send" : ""}`,
      by: change.byName,
      bad: sent.emailsFailed > 0,
    });
  }
  return told;
}

export async function changePriceForEveryone(
  planId: string,
  { amount, day, message, byName, siteOrigin }: { amount: number; day: string; message: string; byName: string; siteOrigin: string },
): Promise<{ plan: BillingPlanRow; change: BillingPlanChange; told: Told }> {
  const from = startOfDay(day);
  if (!from) throw new BillingError("bad-day", "Pick the day it changes.");
  // (Counted in whole days, so a week from today is a week's notice whatever time it is.)
  const notice = Math.round((from.getTime() - Date.now()) / DAY_MS + 0.5);
  if (notice < BILLING_LEAST_NOTICE_DAYS) throw new BillingError("too-soon", `Give them at least ${BILLING_LEAST_NOTICE_DAYS} days' notice.`);
  if (notice > 366) throw new BillingError("too-late", "That's more than a year away.");
  // (What it costs now is fine too, with companies on it that still pay what it did before.)
  if (!(await subscribersOf(planId)).some(({ terms, cancelled }) => terms && !cancelled && terms.amount !== amount)) {
    throw new BillingError("same-price", "Nobody on it would pay anything different.", 409);
  }
  const plan = await setBillingPlanChange(planId, { amount, fromIso: from.toISOString(), message: message.trim().slice(0, 1000), byName });
  return { plan, change: plan.change!, told: await tellAboutChange(plan, plan.change!, siteOrigin) };
}

export async function cancelPriceChange(planId: string, byName: string, siteOrigin: string): Promise<{ plan: BillingPlanRow; told: Told }> {
  const plan = (await listBillingPlans()).find((row) => row.id === planId);
  const change = plan?.change;
  if (!plan || !change) throw new BillingError("no-change", "Its price isn't set to change any more.", 409);
  // (From the day before, companies are being moved.)
  if (Date.now() >= Date.parse(change.fromIso) - DAY_MS) throw new BillingError("too-late", "It's too late to cancel it: companies are being moved to the new price. You can set a new price from another day after this one's done.", 409);
  await clearBillingPlanChange(planId);
  const told: Told = { companies: 0, emailsFailed: 0 };
  const key = keyOf(plan, change);
  for (const { companyId, terms, toldAbout } of await subscribersOf(planId)) {
    if (toldAbout !== key || !(await claimNotice(companyId, key, "")) || !terms) continue;
    const words = wordsFor(await companyNameForOwners(companyId), plan, terms, change);
    const sent = await tellOwners(companyId, notificationText("billing.price_change_off", words), siteOrigin);
    told.companies += 1;
    told.emailsFailed += sent.emailsFailed;
    await addCompanyEvent(companyId, { kind: "Subscription", text: "was told its price is staying the same", detail: words.old_price, by: byName });
  }
  return { plan, told };
}

// The hourly job's part: anyone on an option since it was set who hasn't been told, and (from the day before) everyone moved.
export async function runPriceChanges(siteOrigin: string, now = Date.now()): Promise<void> {
  for (const plan of await listBillingPlans()) {
    const { change } = plan;
    if (!change) continue;
    const from = Date.parse(change.fromIso);
    if (now < from) await tellAboutChange(plan, change, siteOrigin);
    if (now < from - DAY_MS) continue;
    let left = 0;
    for (const { companyId } of await subscribersOf(plan.id)) {
      const moved = await moveToPrice(companyId, plan.id, change.priceId, from).catch((error) => {
        console.error("[billing] couldn't move", companyId, "to its new price:", error);
        return false;
      });
      if (!moved) left += 1;
    }
    if (now >= from && !left) await clearBillingPlanChange(plan.id);
  }
}
