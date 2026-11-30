import { adminDb } from "@/lib/firebase-admin";
import { listCompanyMemberAccess, type ApiCompanyAccess } from "@/lib/api-company-access";
import { addNotificationAndPush } from "@/lib/push-server";
import { notificationText } from "@/lib/notification-messages";
import { isPushNotificationTypeEnabled } from "@/lib/push-notification-types";
import {
  BACKUP_REMINDER_HOUR,
  COMPANY_BACKUP_NOTIFICATION_TYPE,
  latestBackupReminderDay,
  normalizeBackupReminder,
} from "@/lib/company-backup-schedule";

// The backup reminder (Company Settings › Backup & Output): on each of its days (as often as it says, from the day it
// says — lib/company-backup-schedule.ts), from 9am on the company's clock (its time zone), a notification to each of its
// owners and admins — the people who can make a backup — in their Notifications list, with Download backup on it
// (components/global-app-tabs-bar.tsx), and on their devices (tapping it opens the backup pop-up). Not to anyone who's
// turned Backup reminders off (User Settings › Push Notifications) — off means not reminded at all, there or in the bell.
//
// Each day's reminder goes once: backupReminderRuns/{companyId} (server-only, no client rules) remembers the last day sent
// for, claimed in a transaction before anything's sent, so the scheduled run and the open app's fallback can't both send
// it. A day more than MOST_DAYS_LATE gone (the reminders just switched on with a first day in the past, or the scheduler
// down for days) is marked done without sending: a reminder that late is no use. Runs from app/api/cron/notifications,
// and from app/api/push/reminders-tick for the caller's company.

const MOST_DAYS_LATE = 2;
const DEFAULT_TIME_ZONE = "Pacific/Auckland";
const ACTIVE_FREQUENCIES = ["weekly", "fortnightly", "monthly", "quarterly"];

export type BackupReminderRunResult = { companies: number; sent: number };

// Now on the company's clock: its date (YYYY-MM-DD) and hour.
function zonedNow(ms: number, timeZone: string): { ymd: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
  }).formatToParts(new Date(ms));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { ymd: `${part("year")}-${part("month")}-${part("day")}`, hour: Number(part("hour")) || 0 };
}

function validZone(raw: unknown): string {
  const zone = String(raw ?? "").trim();
  if (!zone) return DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

const daysBetween = (fromYmd: string, toYmd: string) => Math.round((Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / 86_400_000);

// Who can make a backup: the owner, and admins (as the app's own owner/admin — lib/membership.ts — works it out from a
// role's permissions too).
function canMakeBackup(access: ApiCompanyAccess): boolean {
  const role = access.role.toLowerCase();
  if (role === "owner" || role === "admin") return true;
  const keys = new Set(access.permissionKeys.map((key) => key.toLowerCase()));
  return keys.has("company.*") || keys.has("company.settings") || keys.has("projects.status") || keys.has("users.manage");
}

export async function runBackupReminders(options: { siteOrigin: string; companyIds?: string[]; now?: number }): Promise<BackupReminderRunResult> {
  const result: BackupReminderRunResult = { companies: 0, sent: 0 };
  if (!adminDb) return result;
  const db = adminDb;
  const now = options.now ?? Date.now();
  const companySnaps = options.companyIds?.length
    ? (await db.getAll(...options.companyIds.map((id) => db.collection("companies").doc(id)))).filter((snap) => snap.exists)
    : (await db.collection("companies").where("backupReminder.frequency", "in", ACTIVE_FREQUENCIES).get()).docs;

  for (const companySnap of companySnaps) {
    const companyId = companySnap.id;
    const company = (companySnap.data() ?? {}) as Record<string, unknown>;
    const settings = normalizeBackupReminder(company.backupReminder);
    if (settings.frequency === "off" || !settings.startDate) continue;
    result.companies += 1;
    const clock = zonedNow(now, validZone(company.timeZone));
    // The day it's for: the last reminder day — today's only once it's 9am.
    let day = latestBackupReminderDay(settings, clock.ymd);
    if (day === clock.ymd && clock.hour < BACKUP_REMINDER_HOUR) {
      const yesterday = new Date(Date.parse(`${clock.ymd}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      day = latestBackupReminderDay(settings, yesterday);
    }
    if (!day) continue;
    const stampRef = db.collection("backupReminderRuns").doc(companyId);
    const tooLate = daysBetween(day, clock.ymd) > MOST_DAYS_LATE;
    const claimed = await db
      .runTransaction(async (tx) => {
        const snap = await tx.get(stampRef);
        if (snap.data()?.lastDay === day) return false;
        tx.set(stampRef, { lastDay: day, atIso: new Date(now).toISOString(), sent: !tooLate }, { merge: true });
        return true;
      })
      .catch(() => false);
    if (!claimed || tooLate) continue;

    const members = (await listCompanyMemberAccess(companyId)).filter((row) => canMakeBackup(row.access));
    if (!members.length) continue;
    const userSnaps = await db.getAll(...members.map((row) => db.collection("users").doc(row.access.uid)));
    const companyName = String(company.name || company.companyName || "your company").trim() || "your company";
    const wording = notificationText("company_backup", { company: companyName });
    await Promise.all(
      members.map(async (row, index) => {
        const userData = (userSnaps[index]?.data() ?? {}) as Record<string, unknown>;
        // Their own switch for it, off: not reminded at all.
        if (!isPushNotificationTypeEnabled(userData.pushNotificationTypes, COMPANY_BACKUP_NOTIFICATION_TYPE)) return;
        await addNotificationAndPush(row.access.uid, { ...wording, type: COMPANY_BACKUP_NOTIFICATION_TYPE, companyId }, options.siteOrigin);
        result.sent += 1;
      }),
    );
  }
  return result;
}
