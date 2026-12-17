import type { NextRequest } from "next/server";
import { loadActivity } from "@/lib/admin-activity-server";
import { companyNameOf } from "@/lib/admin-companies-server";
import { companyRows, loadDirectory } from "@/lib/admin-directory-server";
import { paidByMonth } from "@/lib/admin-overview-server";
import { AdminError, adminRoute, idIn, logAdmin, mastersOnly, readBody, type AdminCaller } from "@/lib/admin-server";
import type { AdminBilling, AdminPayments, AdminPlan } from "@/lib/admin-types";
import { BILLING_CURRENCY, billingMoney, billingTerms, type BillingRules } from "@/lib/billing";
import { shortDay } from "@/lib/billing-days";
import { listBillingPlans, removeBillingPlan, saveBillingPlan, setBillingPlanOnSale } from "@/lib/billing-plans-server";
import { cancelPriceChange, changePriceForEveryone } from "@/lib/billing-price-change-server";
import {
  billingSetup,
  cancelSubscription,
  countTrialsToStart,
  giveMoreTime,
  refundPayment,
  retryPayment,
  saveBillingRules,
  setFreeAccess,
  startSubscriptions,
  startTrialFor,
  webhookIsSetUp,
  webhookProblem,
} from "@/lib/billing-server";
import { stripeKeyProblem, stripeMode } from "@/lib/billing-stripe-server";
import { possessive } from "@/lib/possessive";

// GET              — every company's subscription, and the settings.
// GET ?payments=1  — the payments, and what each month came to.
// POST { action, … }
//   trial · more-time · cancel { when } · retry   { companyId }  — anyone here
//   refund { id }                                                — anyone here
//   free { companyId, on } · rules { … } · start                 — masters only
//   plan { id?, name, amount, unit, count, note } · plan-price { id, amount, from, message } · plan-price-cancel { id }
//   plan-sale { id, on } · plan-remove { id }                    — masters only: the payment options

export const maxDuration = 60;

const MORE_DAYS = 14;

async function billingPage(): Promise<AdminBilling> {
  const [directory, plans, setup, toStart, keyProblem] = await Promise.all([
    loadDirectory(),
    listBillingPlans().catch((error) => {
      console.error("[admin] couldn't read the payment options:", error);
      return [];
    }),
    billingSetup(),
    countTrialsToStart(),
    stripeKeyProblem(),
  ]);
  const paying = [...directory.billing.values()].filter((record) => record.subscribed);
  return {
    companies: await companyRows(directory),
    plans: plans.map(({ id, name, note, amount, currency, unit, count, onSale, change }): AdminPlan => {
      const theirs = paying.filter((record) => record.planId === id);
      return {
        id,
        name,
        note,
        amount,
        currency,
        unit,
        count,
        onSale,
        companies: theirs.length,
        onEarlierPrice: theirs.filter((record) => record.status?.plan && record.status.plan.amount !== amount).length,
        change: change ? { amount: change.amount, fromIso: change.fromIso, byName: change.byName, message: change.message } : null,
      };
    }),
    rules: setup.rules,
    startedAtIso: setup.startedAtIso,
    toStart,
    stripe: { mode: stripeMode(), keyProblem, webhook: webhookIsSetUp(), webhookProblem: webhookProblem(), webhookHeardAtIso: setup.webhookHeardAtIso },
  };
}

async function paymentsPage(): Promise<AdminPayments> {
  const directory = await loadDirectory();
  const { payments } = await loadActivity(directory);
  return { payments, months: paidByMonth(payments, directory.now), currency: payments[0]?.price.currency ?? BILLING_CURRENCY };
}

export async function GET(request: NextRequest) {
  const wantsPayments = new URL(request.url).searchParams.has("payments");
  return adminRoute(request, async () => ({ ...(wantsPayments ? await paymentsPage() : await billingPage()) }));
}

export async function POST(request: NextRequest) {
  return adminRoute(request, async (caller) => {
    const body = await readBody(request);
    return { message: await changeBilling(caller, body, new URL(request.url).origin) };
  });
}

const count = (number: number, one: string, many: string) => `${number} ${number === 1 ? one : many}`;
// (Said if any of the emails didn't send: those owners still have it in CutSmart.)
const toldWords = ({ companies, emailsFailed }: { companies: number; emailsFailed: number }) =>
  `${companies ? ` Told the owner of ${count(companies, "company", "companies")}.` : ""}${emailsFailed ? ` ${count(emailsFailed, "email", "emails")} didn't send.` : ""}`;

// The payment options companies pick from.
async function changePlans(caller: AdminCaller, action: string, body: Record<string, unknown>, siteOrigin: string): Promise<string> {
  mastersOnly(caller, "change the payment options");
  const id = action === "plan" && !body.id ? "" : idIn(body.id, "payment option");
  if (action === "plan") {
    const plan = await saveBillingPlan(
      { name: String(body.name ?? ""), amount: Number(body.amount), unit: String(body.unit ?? ""), count: Number(body.count), note: String(body.note ?? "") },
      id,
    );
    await logAdmin(caller, `${id ? "Changed" : "Added"} the payment option ${plan.name}, ${billingTerms(plan)}`);
    return id ? `${plan.name} is saved.` : `${plan.name} is on sale.`;
  }
  if (action === "plan-price") {
    const { plan, change, told } = await changePriceForEveryone(id, {
      amount: Number(body.amount),
      day: String(body.from ?? ""),
      message: String(body.message ?? ""),
      byName: caller.name,
      siteOrigin,
    });
    const to = billingTerms({ ...plan, amount: change.amount });
    await logAdmin(caller, `Set everyone on ${plan.name} to pay ${to} from ${shortDay(change.fromIso)} (it costs ${billingTerms(plan)} now)`);
    return `Everyone on ${plan.name} pays ${to} from ${shortDay(change.fromIso)}.${toldWords(told)}`;
  }
  if (action === "plan-price-cancel") {
    const { plan, told } = await cancelPriceChange(id, caller.name, siteOrigin);
    await logAdmin(caller, `Cancelled ${possessive(plan.name)} price change`);
    return `${possessive(plan.name)} price change is cancelled.${toldWords(told)}`;
  }
  if (action === "plan-sale") {
    const plan = await setBillingPlanOnSale(id, body.on === true);
    await logAdmin(caller, plan.onSale ? `Put the payment option ${plan.name} on sale` : `Took the payment option ${plan.name} off sale`);
    return plan.onSale ? `${plan.name} is on sale.` : `${plan.name} is off sale. Companies on it carry on.`;
  }
  const plan = await removeBillingPlan(id);
  await logAdmin(caller, `Removed the payment option ${plan.name}`);
  return `${plan.name} is removed. Companies on it carry on.`;
}

async function changeBilling(caller: AdminCaller, body: Record<string, unknown>, siteOrigin: string): Promise<string> {
  const action = String(body.action ?? "");
  if (action === "refund") {
    const { companyId, price } = await refundPayment(idIn(body.id, "payment"), caller.name);
    const name = await companyNameOf(companyId).catch(() => "a company");
    await logAdmin(caller, `Refunded ${billingMoney(price)} to ${name}`, { companyId });
    return `Refunded ${billingMoney(price)} to ${name}.`;
  }

  if (["plan", "plan-price", "plan-price-cancel", "plan-sale", "plan-remove"].includes(action)) return changePlans(caller, action, body, siteOrigin);
  if (action === "rules" || action === "start") {
    mastersOnly(caller, "change the billing settings");
    if (action === "rules") {
      const rules: Partial<BillingRules> = {};
      for (const key of ["trialDays", "graceDays"] as const) if (key in body) rules[key] = Number(body[key]);
      for (const key of ["remindWeekBefore", "remindLastDay", "remindOverdue"] as const) if (key in body) rules[key] = body[key] === true;
      const saved = await saveBillingRules(rules);
      const said = [
        "trialDays" in rules ? `the free trial to ${saved.trialDays} days` : "",
        "graceDays" in rules ? `read-only to ${saved.graceDays} days after` : "",
        "remindWeekBefore" in rules ? `the reminder a week before a trial ends ${saved.remindWeekBefore ? "on" : "off"}` : "",
        "remindLastDay" in rules ? `the reminder on a trial's last day ${saved.remindLastDay ? "on" : "off"}` : "",
        "remindOverdue" in rules ? `the reminder when a payment fails ${saved.remindOverdue ? "on" : "off"}` : "",
      ].filter(Boolean);
      if (said.length) await logAdmin(caller, `Set ${said.join(", and ")}`);
      return "Saved.";
    }
    await startSubscriptions(caller);
    await logAdmin(caller, "Started subscriptions for everyone");
    return "Subscriptions have started.";
  }

  const companyId = idIn(body.companyId, "company");
  const name = await companyNameOf(companyId);
  const done = async (log: string, message = `${log}.`) => {
    await logAdmin(caller, log, { companyId });
    return message;
  };
  switch (action) {
    case "free": {
      mastersOnly(caller, "make a company free");
      await setFreeAccess(companyId, body.on === true, caller);
      return done(`Turned ${body.on === true ? "on" : "off"} Free for ${name}`);
    }
    case "trial":
      await startTrialFor(companyId, caller.name);
      return done(`Started ${possessive(name)} free trial`);
    case "more-time":
      await giveMoreTime(companyId, MORE_DAYS, caller.name);
      return done(`Gave ${name} ${MORE_DAYS} more days`);
    case "cancel": {
      const now = body.when === "now";
      await cancelSubscription(companyId, now ? "now" : "end", caller.name);
      return done(`Cancelled ${possessive(name)} subscription${now ? "" : ", from the end of what they've paid for"}`);
    }
    case "retry":
      await retryPayment(companyId, caller.name);
      return done(`Tried ${possessive(name)} card again`, `It went through. ${name} is paid up.`);
    default:
      throw new AdminError("bad-action", "That isn't something that can be done here.");
  }
}
