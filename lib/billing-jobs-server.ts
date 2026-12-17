import { billingReminderFor, billingStandingOf, readBillingRules, readBillingStatus, type BillingReminder, type BillingStatus } from "@/lib/billing";
import { dayIn, nzHour, shortDay } from "@/lib/billing-days";
import { companyNameForOwners, tellOwners } from "@/lib/billing-owners-server";
import { runPriceChanges } from "@/lib/billing-price-change-server";
import { startMissingTrials, syncCompanyBilling } from "@/lib/billing-server";
import { billingSettingsRef } from "@/lib/billing-stripe-server";
import { addCompanyEvent, type CompanyEvent } from "@/lib/company-events-server";
import { adminDb } from "@/lib/firebase-admin";
import { notificationText } from "@/lib/notification-messages";

// Billing's scheduled job: reminding owners, and whatever's due.

type Json = Record<string, unknown>;
const str = (value: unknown): string => String(value ?? "").trim();
const HOUR_MS = 60 * 60 * 1000;

const REMINDER_WORDING: Record<Exclude<BillingReminder, "">, Parameters<typeof notificationText>[0]> = {
  trial_week: "billing.trial_ending",
  trial_tomorrow: "billing.trial_last_day",
  trial_over: "billing.trial_over",
  overdue: "billing.overdue",
  locked: "billing.locked",
};

// The ones that are something happening to the company, for the back end's Activity — dated when it did.
function reminderEvent(reminder: BillingReminder, status: BillingStatus): CompanyEvent | null {
  if (reminder === "trial_over") {
    return { kind: "Trial", text: "finished its trial without subscribing", detail: `Read-only on ${shortDay(status.lockAtIso)}`, atIso: status.trialEndsAtIso, bad: true };
  }
  if (reminder === "locked") {
    const detail = status.state === "overdue" ? "Its payment wasn't sorted out" : "It hasn't subscribed";
    return { kind: "Subscription", text: "went read-only", detail, atIso: status.lockAtIso, bad: true };
  }
  return null;
}

// The scheduled job's part (app/api/cron/notifications): once an hour, in the daytime, the owner of each company that's due one
// told — a week before its trial ends, on its last day, as it runs out, when a payment fails, and when it becomes read-only.
// Each once, in their notifications and by email. Also starts the trial of any new company that missed getting one, and asks
// Stripe about any whose payment's overdue or was due by now, in case what it sent didn't get here — and moves companies to a
// price that's changing for them (lib/billing-price-change-server.ts).
export async function runBillingJobs(options: { siteOrigin: string; now?: number }): Promise<{ sent: number } | null> {
  if (!adminDb) return null;
  const db = adminDb;
  const now = options.now ?? Date.now();
  const hour = nzHour(now);
  if (hour < 9 || hour >= 18) return null;
  const claimed = await db.runTransaction(async (tx) => {
    const data = ((await tx.get(billingSettingsRef())).data() ?? {}) as Json;
    // (Companies can be on a trial of their own before it's started for everyone, so this runs once there are settings at all.)
    if (!data.startedAtIso && !data.test && !data.live) return false;
    if (now - Number(data.jobsRanAtMs ?? 0) < HOUR_MS) return false;
    tx.set(billingSettingsRef(), { jobsRanAtMs: now }, { merge: true });
    return { started: Boolean(data.startedAtIso), rules: readBillingRules(data) };
  });
  if (!claimed) return null;
  if (claimed.started) await startMissingTrials();

  const paying = await db.collection("companyBilling").where("state", "in", ["paid", "overdue"]).get();
  for (const doc of paying.docs) {
    const status = readBillingStatus(doc.data());
    const dueAt = Date.parse(status?.cancelsAtIso || status?.renewsAtIso || "");
    // (And any from before its payment option was kept on its record.)
    if (status?.state === "paid" && !(dueAt + HOUR_MS < now) && "planId" in doc.data()) continue;
    await syncCompanyBilling(doc.id).catch((error) => console.error("[billing] couldn't ask Stripe about", doc.id, error));
  }

  await runPriceChanges(options.siteOrigin, now).catch((error) => console.error("[billing] price changes failed:", error));

  let sent = 0;
  const records = await db.collection("companyBilling").where("state", "in", ["trial", "overdue", "ended"]).get();
  for (const doc of records.docs) {
    const record = doc.data() as Json;
    const status = readBillingStatus(record);
    // (Read-only because an admin's made it so: not about its trial or payments.)
    const reminder = str(record.adminLockedAtIso) ? "" : billingReminderFor(status, now, claimed.rules);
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
    const happened = reminderEvent(reminder, status);
    if (happened) await addCompanyEvent(doc.id, happened, `${doc.id}_${key.replace(/[^\w-]+/g, "-")}`);
    const standing = billingStandingOf(status, now);
    const wording = notificationText(REMINDER_WORDING[reminder], {
      company: await companyNameForOwners(doc.id),
      days: standing.trialDaysLeft,
      date: dayIn(reminder === "trial_week" || reminder === "trial_tomorrow" ? status.trialEndsAtIso : status.lockAtIso),
    });
    sent += (await tellOwners(doc.id, wording, options.siteOrigin)).owners;
  }
  return { sent };
}
