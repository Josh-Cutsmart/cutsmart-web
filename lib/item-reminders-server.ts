import { adminDb } from "@/lib/firebase-admin";
import { addNotificationAndPush, isCompanyMemberUid } from "@/lib/push-server";
import { notificationText } from "@/lib/notification-messages";
import { leadNameForNotification } from "@/lib/lead-notify-server";
import { sendReminderEmail } from "@/lib/email";
import { columnAutomationColumnLabel, stayStartedAtIso } from "@/lib/column-automations";
import { formatTimeSpan, leadTimeInCurrentStatusMs } from "@/lib/time-in-status";
import { ITEM_REMINDER_NOTIFICATION_TYPE, normalizeItemReminder, type ItemReminderRepeat } from "@/lib/item-reminders";

// Sends the reminders people have set on projects and leads for themselves (lib/item-reminders.ts) once they're due — from
// the scheduled job (app/api/cron/notifications), and for the caller's company from the open app's fallback
// (app/api/push/reminders-tick). Each says the project or lead as it is now — "Reminder: Smith Kitchen", "In Production ›
// Site Measure for 3 days 4 hours." (and their note) — in their Notifications list and on their devices (whatever their
// choices for other kinds: they asked for this one) and / or by email, to them alone. Each time it's due it goes once: it's
// claimed in a transaction first — a one-off taken off, a repeating one moved on to its next time (counted on from its first,
// on the company's clock: a monthly one on the 31st comes on the 30th in a 30-day month, then the 31st again). One whose
// project or lead has gone, or whose person has left the company, is just taken off.

export const ITEM_REMINDERS_COLLECTION = "itemReminders";

const DEFAULT_TIME_ZONE = "Pacific/Auckland";
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const PERIOD_MS: Record<Exclude<ItemReminderRepeat, "">, number> = {
  daily: DAY_MS,
  weekly: 7 * DAY_MS,
  monthly: 30 * DAY_MS,
  yearly: 365 * DAY_MS,
};

const str = (value: unknown) => String(value ?? "").trim();

function validZone(raw: unknown): string {
  const zone = str(raw);
  if (!zone) return DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

// An instant's date and time on the clock in a time zone.
function zonedParts(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  }).formatToParts(new Date(ms));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { year: part("year"), month: part("month"), day: part("day"), hour: part("hour"), minute: part("minute") };
}
// The instant a date and time on the clock is, in a time zone (checked twice, for the hours round a daylight-saving change).
function zonedTimeToMs(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = (ms: number) => {
    const p = zonedParts(ms, timeZone);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / MINUTE_MS) * MINUTE_MS;
  };
  const first = wall - offsetAt(wall);
  return wall - offsetAt(first);
}
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

// The kth time a repeating one comes round after its first (k = 0: the first), on the company's clock.
function repeatTime(firstMs: number, repeat: Exclude<ItemReminderRepeat, "">, k: number, timeZone: string): number {
  const p = zonedParts(firstMs, timeZone);
  let { year, month, day } = p;
  if (repeat === "daily" || repeat === "weekly") {
    const date = new Date(Date.UTC(year, month - 1, day + (repeat === "daily" ? k : 7 * k)));
    year = date.getUTCFullYear();
    month = date.getUTCMonth() + 1;
    day = date.getUTCDate();
  } else if (repeat === "monthly") {
    const months = month - 1 + k;
    year += Math.floor(months / 12);
    month = (months % 12) + 1;
    day = Math.min(p.day, daysInMonth(year, month));
  } else {
    year += k;
    day = Math.min(p.day, daysInMonth(year, month));
  }
  return zonedTimeToMs(year, month, day, p.hour, p.minute, timeZone);
}

// Its next time after `afterMs` (never one that's already gone — a run that missed a few doesn't send a pile at once).
export function nextRepeatAfter(firstMs: number, repeat: Exclude<ItemReminderRepeat, "">, afterMs: number, timeZone: string): number {
  let k = Math.max(1, Math.floor((afterMs - firstMs) / PERIOD_MS[repeat]));
  // (The estimate's a little over or under for months and years: stepped back, then on, to the first after.)
  while (k > 1 && repeatTime(firstMs, repeat, k - 1, timeZone) > afterMs) k -= 1;
  for (let tries = 0; tries < 400; tries += 1, k += 1) {
    const next = repeatTime(firstMs, repeat, k, timeZone);
    if (next > afterMs) return next;
  }
  return afterMs + PERIOD_MS[repeat];
}

// A project's column and how long it's been there: its status (and sub-column), from its status history.
function projectColumnAndTime(data: Record<string, unknown>, nowMs: number): { column: string; ms: number } {
  const spot = { status: str(data.status) || "No status", subStage: str(data.dashboardSubStageId) };
  const history = Array.isArray(data.statusHistory) ? (data.statusHistory as Array<Record<string, unknown>>) : [];
  const since = stayStartedAtIso(spot, history) || str(data.statusChangedAtIso) || str(data.createdAtIso) || str(data.updatedAtIso);
  const sinceMs = Date.parse(since);
  return { column: columnAutomationColumnLabel(spot), ms: Number.isFinite(sinceMs) ? Math.max(0, nowMs - sinceMs) : 0 };
}

export type ItemRemindersRunResult = { due: number; sent: number };

export async function flushDueItemReminders(options: { siteOrigin: string; companyIds?: string[]; now?: number }): Promise<ItemRemindersRunResult> {
  const result: ItemRemindersRunResult = { due: 0, sent: 0 };
  if (!adminDb) return result;
  const db = adminDb;
  const now = options.now ?? Date.now();
  const onlyCompanies = options.companyIds?.length ? new Set(options.companyIds) : null;
  const due = await db.collection(ITEM_REMINDERS_COLLECTION).where("dueAtMs", "<=", now).limit(200).get();
  const zoneByCompany = new Map<string, string>();

  for (const docSnap of due.docs) {
    const raw = (docSnap.data() ?? {}) as Record<string, unknown>;
    if (onlyCompanies && !onlyCompanies.has(str(raw.companyId))) continue;
    const companyId = str(raw.companyId);
    if (!zoneByCompany.has(companyId)) {
      const company = companyId ? (await db.collection("companies").doc(companyId).get()).data() : undefined;
      zoneByCompany.set(companyId, validZone(company?.timeZone));
    }
    const timeZone = zoneByCompany.get(companyId) ?? DEFAULT_TIME_ZONE;

    // Claimed first: a one-off taken off, a repeating one moved on to its next time.
    const claimed = await db
      .runTransaction(async (tx) => {
        const fresh = await tx.get(docSnap.ref);
        if (!fresh.exists) return null;
        const data = (fresh.data() ?? {}) as Record<string, unknown>;
        if (!(Number(data.dueAtMs) <= now)) return null;
        const reminder = normalizeItemReminder(fresh.id, data);
        if (!reminder) {
          tx.delete(docSnap.ref);
          return null;
        }
        if (reminder.repeat) {
          const firstMs = Date.parse(str(data.firstDueAtIso)) || Number(data.dueAtMs);
          const nextMs = nextRepeatAfter(firstMs, reminder.repeat, now, timeZone);
          tx.update(docSnap.ref, { dueAtMs: nextMs, dueAtIso: new Date(nextMs).toISOString(), lastSentAtIso: new Date(now).toISOString() });
        } else {
          tx.delete(docSnap.ref);
        }
        return reminder;
      })
      .catch(() => null);
    if (!claimed) continue;
    result.due += 1;

    // Still theirs to have, and the project or lead still there.
    const stillMember = await isCompanyMemberUid(claimed.companyId, claimed.uid);
    const itemRef = db.collection("companies").doc(claimed.companyId).collection(claimed.board === "leads" ? "leads" : "jobs").doc(claimed.itemId);
    const itemSnap = await itemRef.get();
    const item = (itemSnap.data() ?? {}) as Record<string, unknown>;
    if (!stillMember || !itemSnap.exists || item.isDeleted === true) {
      await docSnap.ref.delete().catch(() => undefined);
      continue;
    }

    const isLead = claimed.board === "leads";
    const name = isLead ? await leadNameForNotification(claimed.companyId, item, "A lead") : str(item.name) || "A project";
    const { column, ms } = isLead ? { column: str(item.status) || "New", ms: leadTimeInCurrentStatusMs(item, now) } : projectColumnAndTime(item, now);
    const vars = { name, column, time: formatTimeSpan(ms), note: claimed.note };
    const wording = notificationText(claimed.note ? "item_reminder.with_note" : "item_reminder", vars);

    if (claimed.viaApp) {
      await addNotificationAndPush(
        claimed.uid,
        {
          ...wording,
          type: ITEM_REMINDER_NOTIFICATION_TYPE,
          ...(isLead ? { leadId: claimed.itemId } : { projectId: claimed.itemId }),
          companyId: claimed.companyId,
        },
        options.siteOrigin,
        { skipChoices: true },
      );
      result.sent += 1;
    }
    if (claimed.viaEmail) {
      const [membership, user] = await Promise.all([
        db.collection("companies").doc(claimed.companyId).collection("memberships").doc(claimed.uid).get(),
        db.collection("users").doc(claimed.uid).get(),
      ]);
      const email = str(membership.data()?.email) || str(user.data()?.email);
      if (email) {
        const origin = options.siteOrigin.replace(/\/+$/, "");
        const link = origin ? (isLead ? `${origin}/leads?lead=${encodeURIComponent(claimed.itemId)}` : `${origin}/projects/${encodeURIComponent(claimed.itemId)}`) : "";
        const sent = await sendReminderEmail({ to: email, subject: wording.title, body: wording.message, link });
        if (sent.ok) result.sent += 1;
        else console.error("[item-reminders] email failed:", sent.error);
      }
    }
  }
  return result;
}
