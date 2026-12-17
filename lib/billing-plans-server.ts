import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { FieldValue } from "firebase-admin/firestore";
import {
  BILLING_CURRENCY,
  BILLING_MOST_OF_UNIT,
  BILLING_SETTINGS_URL,
  BILLING_UNITS,
  billingTerms,
  readBillingTerms,
  sortBillingPlans,
  type BillingPlan,
  type BillingPlanTerms,
  type BillingUnit,
} from "@/lib/billing";
import { BillingError, billingSettingsRef, stripe, stripeMode, stripeOrNull } from "@/lib/billing-stripe-server";
import { PUBLIC_SITE_ORIGIN } from "@/lib/site-origin";

// The payment options companies pick from, made by a master in the back end (Billing › Settings). Each is kept in
// Application/billing under the Stripe mode it's for (`plans.{id}`), and is a product of its own in Stripe with the price it costs
// now. Stripe's prices can't be changed, only replaced: so a company keeps paying what it signed up at, whatever's done to its
// option here, until it picks another itself — or a master changes the price for everyone on it, from a day they're told about
// (lib/billing-price-change-server.ts).

type Json = Record<string, unknown>;
const str = (value: unknown): string => String(value ?? "").trim();

// A price that's changing for everyone on it, from a day (lib/billing-price-change-server.ts): the new one's in Stripe already.
export type BillingPlanChange = { amount: number; fromIso: string; priceId: string; oldPriceId: string; oldAmount: number; message: string; byName: string; savedAtIso: string };
export type BillingPlanRow = Omit<BillingPlan, "change"> & { onSale: boolean; priceId: string; productId: string; change: BillingPlanChange | null };

// Stripe's own page for changing plan (its customer portal) takes this many products at most.
const MOST_ON_SALE = 10;
const MOST_NAME = 40;
const MOST_NOTE = 80;

// The two there were before there could be any number of them, made under one product and found in Stripe by these names.
const FIRST_TWO: ReadonlyArray<{ id: string; name: string; unit: BillingUnit; lookupKey: string }> = [
  { id: "monthly", name: "Monthly", unit: "month", lookupKey: "cutsmart_monthly" },
  { id: "yearly", name: "Yearly", unit: "year", lookupKey: "cutsmart_yearly" },
];
async function firstTwoPlans(): Promise<BillingPlanRow[]> {
  const { data } = await stripe().prices.list({ lookup_keys: FIRST_TWO.map((plan) => plan.lookupKey), active: true, limit: 10 });
  return FIRST_TWO.flatMap(({ id, name, unit, lookupKey }) => {
    const price = data.find((row) => row.lookup_key === lookupKey && row.recurring?.interval === unit);
    if (!price?.unit_amount) return [];
    const productId = str(typeof price.product === "string" ? price.product : price.product.id);
    return [{ id, name, unit, count: 1, note: "", amount: price.unit_amount / 100, currency: price.currency.toUpperCase(), onSale: true, priceId: price.id, productId, change: null }];
  });
}

function planIn(id: string, raw: unknown): BillingPlanRow | null {
  const terms = readBillingTerms(raw);
  const value = (raw ?? {}) as Json;
  if (!terms || !str(value.priceId)) return null;
  const plan = { ...terms, id, note: str(value.note), onSale: value.onSale === true, priceId: str(value.priceId), productId: str(value.productId) };
  const change = changeIn(value.change);
  // (From the day itself, it costs the new price — whether or not everyone on it's been moved yet.)
  if (change && Date.now() >= Date.parse(change.fromIso)) return { ...plan, amount: change.amount, priceId: change.priceId, change };
  return { ...plan, change };
}
function changeIn(raw: unknown): BillingPlanChange | null {
  const value = (raw && typeof raw === "object" ? raw : {}) as Json;
  if (!(Number(value.amount) > 0) || !str(value.priceId) || Number.isNaN(Date.parse(str(value.fromIso)))) return null;
  return {
    amount: Number(value.amount),
    fromIso: str(value.fromIso),
    priceId: str(value.priceId),
    oldPriceId: str(value.oldPriceId),
    oldAmount: Number(value.oldAmount),
    message: str(value.message),
    byName: str(value.byName),
    savedAtIso: str(value.savedAtIso),
  };
}

async function settingsForMode(): Promise<Json> {
  return (((await billingSettingsRef().get()).data() ?? {})[stripeMode()] ?? {}) as Json;
}
async function plansIn(settings: Json): Promise<BillingPlanRow[]> {
  if (settings.plans && typeof settings.plans === "object") {
    const plans = Object.entries(settings.plans as Json).map(([id, raw]) => planIn(id, raw));
    return sortBillingPlans(plans.filter((plan): plan is BillingPlanRow => plan !== null));
  }
  return str(settings.productId) ? firstTwoPlans() : [];
}

// All of them, on sale or not, shortest first.
export async function listBillingPlans(): Promise<BillingPlanRow[]> {
  return stripeOrNull() ? plansIn(await settingsForMode()) : [];
}
export async function billingPlansOnSale(): Promise<BillingPlanRow[]> {
  return (await listBillingPlans()).filter((plan) => plan.onSale);
}

// Which of them a price in Stripe is (or was: what it cost before is still it).
export const planIdOfPrice = (price: Stripe.Price | undefined): string =>
  str(price?.metadata?.cutsmartPlan) || (FIRST_TWO.find((plan) => plan.lookupKey === price?.lookup_key)?.id ?? "");
export const forOwners = ({ id, name, note, amount, currency, unit, count, change }: BillingPlanRow): BillingPlan => ({
  id,
  name,
  note,
  amount,
  currency,
  unit,
  count,
  change: change && Date.parse(change.fromIso) > Date.now() ? { amount: change.amount, fromIso: change.fromIso } : null,
});

// What a price in Stripe is, as a company's record keeps it.
export function termsOfPrice(price: Stripe.Price | undefined): BillingPlanTerms | null {
  if (!price?.recurring) return null;
  return readBillingTerms({
    name: str(price.nickname),
    amount: (price.unit_amount ?? 0) / 100,
    currency: price.currency.toUpperCase(),
    unit: price.recurring.interval,
    count: price.recurring.interval_count,
  });
}

// ---- Changing them (masters)

export type BillingPlanInput = { name: string; amount: number; unit: string; count: number; note: string };

type PlanDetails = Omit<BillingPlan, "id" | "change">;
function checkAmount(amount: number) {
  if (!Number.isFinite(amount) || amount < 1 || amount > 100_000 || Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) {
    throw new BillingError("bad-price", "The price needs to be at least $1, in dollars and cents.");
  }
}
function checked(input: BillingPlanInput): PlanDetails {
  const name = str(input.name).replace(/\s+/g, " ");
  const note = str(input.note).replace(/\s+/g, " ");
  const { amount, count } = input;
  const unit = BILLING_UNITS.find((one) => one === input.unit);
  if (!name || name.length > MOST_NAME) throw new BillingError("bad-name", `Give it a name, up to ${MOST_NAME} letters.`);
  if (note.length > MOST_NOTE) throw new BillingError("bad-note", `The note can be up to ${MOST_NOTE} letters.`);
  checkAmount(amount);
  if (!unit || !Number.isInteger(count) || count < 1) throw new BillingError("bad-period", "Say how often it's paid.");
  if (count > BILLING_MOST_OF_UNIT[unit]) throw new BillingError("bad-period", `The longest is ${BILLING_MOST_OF_UNIT[unit]} ${unit}s.`);
  return { name, note, amount, unit, count, currency: BILLING_CURRENCY };
}

// Saves the options as they are now, then has Stripe's page for subscribers offer the same ones to change to.
async function savePlans(settings: Json, plans: BillingPlanRow[], removedId = ""): Promise<void> {
  const mode = stripeMode();
  const saved = Object.fromEntries(
    plans.map(({ id, name, note, amount, currency, unit, count, onSale, priceId, productId, change }) => [id, { name, note, amount, currency, unit, count, onSale, priceId, productId, change }]),
  );
  await billingSettingsRef().set({ [mode]: { plans: { ...saved, ...(removedId ? { [removedId]: FieldValue.delete() } : {}) } } }, { merge: true });

  const byProduct = new Map<string, string[]>();
  for (const plan of plans) if (plan.onSale) byProduct.set(plan.productId, [...(byProduct.get(plan.productId) ?? []), plan.priceId]);
  // Their card, invoices, changing to another option, and cancelling. (One whose first payment's still to come keeps the days it
  // has left when it changes.)
  const features: Stripe.BillingPortal.ConfigurationCreateParams.Features = {
    payment_method_update: { enabled: true },
    invoice_history: { enabled: true },
    customer_update: { enabled: true, allowed_updates: ["email", "name", "address", "tax_id"] },
    subscription_cancel: { enabled: true, mode: "at_period_end" },
    subscription_update: byProduct.size
      ? {
          enabled: true,
          default_allowed_updates: ["price"],
          proration_behavior: "create_prorations",
          trial_update_behavior: "continue_trial",
          products: [...byProduct].map(([product, prices]) => ({ product, prices })),
        }
      : { enabled: false },
  };
  const client = stripe();
  const portalId = str(settings.portalConfigurationId);
  if (portalId) await client.billingPortal.configurations.update(portalId, { features });
  else {
    const portal = await client.billingPortal.configurations.create({ features, default_return_url: `${PUBLIC_SITE_ORIGIN}${BILLING_SETTINGS_URL}` });
    await billingSettingsRef().set({ [mode]: { portalConfigurationId: portal.id } }, { merge: true });
  }
}

const checkRoom = (plans: BillingPlanRow[]) => {
  if (plans.filter((plan) => plan.onSale).length > MOST_ON_SALE) throw new BillingError("too-many", `Up to ${MOST_ON_SALE} can be on sale at once. Take one off sale first.`, 409);
};
// (Once companies' trials are running, there's always something for them to subscribe to.)
const checkAnyLeft = async (plans: BillingPlanRow[]) => {
  if (plans.some((plan) => plan.onSale)) return;
  if (str((await billingSettingsRef().get()).data()?.startedAtIso)) throw new BillingError("last-one", "Keep at least one on sale, so companies can subscribe.", 409);
};

async function planAndOthers(id: string): Promise<{ settings: Json; plans: BillingPlanRow[]; plan: BillingPlanRow }> {
  const settings = await settingsForMode();
  const plans = await plansIn(settings);
  const plan = plans.find((row) => row.id === id);
  if (!plan) throw new BillingError("no-plan", "That payment option isn't there any more.", 404);
  return { settings, plans, plan };
}

const newPrice = (productId: string, plan: PlanDetails, id: string) =>
  stripe().prices.create({
    product: productId,
    currency: plan.currency.toLowerCase(),
    unit_amount: Math.round(plan.amount * 100),
    recurring: { interval: plan.unit, interval_count: plan.count },
    nickname: plan.name,
    metadata: { cutsmartPlan: id },
  });

// A new one, on sale straight away — or, with an `id`, what one's called, costs or says under it changed (what it costs, only for
// companies that subscribe from now on). Answers with it.
export async function saveBillingPlan(input: BillingPlanInput, id = ""): Promise<BillingPlanRow> {
  const next = checked(input);
  const client = stripe();
  const sameName = (plan: BillingPlanRow) => plan.id !== id && plan.name.toLowerCase() === next.name.toLowerCase();
  if (!id) {
    const settings = await settingsForMode();
    const plans = await plansIn(settings);
    if (plans.some(sameName)) throw new BillingError("same-name", "There's already one called that.", 409);
    const newId = randomUUID().replace(/-/g, "").slice(0, 12);
    const draft: BillingPlanRow = { ...next, id: newId, onSale: true, priceId: "", productId: "", change: null };
    checkRoom([...plans, draft]);
    const product = await client.products.create({ name: `CutSmart ${next.name}`, metadata: { cutsmartPlan: newId } });
    const plan = { ...draft, productId: product.id, priceId: (await newPrice(product.id, next, newId)).id };
    await savePlans(settings, sortBillingPlans([...plans, plan]));
    return plan;
  }

  const { settings, plans, plan: old } = await planAndOthers(id);
  if (plans.some(sameName)) throw new BillingError("same-name", "There's already one called that.", 409);
  const plan = { ...old, ...next };
  const repriced = billingTerms(old) !== billingTerms(plan) || old.currency !== plan.currency;
  if (repriced && old.change) throw new BillingError("change-waiting", "Its price is already set to change. Cancel that first.", 409);
  if (repriced) plan.priceId = (await newPrice(old.productId, next, id)).id;
  else if (old.name !== plan.name) await client.prices.update(old.priceId, { nickname: plan.name });
  // (The first two share a product, so it keeps its own name.)
  if (old.name !== plan.name && !plans.some((row) => row.id !== id && row.productId === old.productId)) await client.products.update(old.productId, { name: `CutSmart ${plan.name}` });
  await savePlans(settings, plans.map((row) => (row.id === id ? plan : row)));
  if (repriced) await client.prices.update(old.priceId, { active: false });
  return plan;
}

// On sale, or not: companies that have it carry on either way.
export async function setBillingPlanOnSale(id: string, onSale: boolean): Promise<BillingPlanRow> {
  const { settings, plans, plan } = await planAndOthers(id);
  const next = plans.map((row) => (row.id === id ? { ...row, onSale } : row));
  checkRoom(next);
  await checkAnyLeft(next);
  if (onSale) await stripe().prices.update(plan.priceId, { active: true });
  await savePlans(settings, next);
  if (!onSale) await stripe().prices.update(plan.priceId, { active: false });
  return { ...plan, onSale };
}

export async function removeBillingPlan(id: string): Promise<BillingPlanRow> {
  const { settings, plans, plan } = await planAndOthers(id);
  if (plan.change) throw new BillingError("change-waiting", "Its price is set to change. Cancel that first.", 409);
  const next = plans.filter((row) => row.id !== id);
  await checkAnyLeft(next);
  await savePlans(settings, next, id);
  await stripe().prices.update(plan.priceId, { active: false });
  return plan;
}

// ---- Its price changing for everyone on it, from a day (lib/billing-price-change-server.ts)

export async function setBillingPlanChange(id: string, change: { amount: number; fromIso: string; message: string; byName: string }): Promise<BillingPlanRow> {
  checkAmount(change.amount);
  const { settings, plans, plan } = await planAndOthers(id);
  if (plan.change) throw new BillingError("change-waiting", "Its price is already set to change. Cancel that first.", 409);
  const price = await newPrice(plan.productId, { ...plan, amount: change.amount }, id);
  const next: BillingPlanRow = { ...plan, change: { ...change, priceId: price.id, oldPriceId: plan.priceId, oldAmount: plan.amount, savedAtIso: new Date().toISOString() } };
  await savePlans(settings, plans.map((row) => (row.id === id ? next : row)));
  return next;
}

// Not happening any more, or (from its day, with everyone moved) done: either way it costs what it says it does now.
export async function clearBillingPlanChange(id: string): Promise<void> {
  const { settings, plans, plan } = await planAndOthers(id);
  if (!plan.change) return;
  await savePlans(settings, plans.map((row) => (row.id === id ? { ...plan, change: null } : row)));
  const { priceId, oldPriceId } = plan.change;
  for (const unused of [priceId, oldPriceId]) if (unused && (unused !== plan.priceId || !plan.onSale)) await stripe().prices.update(unused, { active: false });
}
