// The company's backups: Company Settings › Backup & Output's reminders (how often, from which day), the notification
// that comes round on each of those days (to its owners and admins — lib/company-backup-reminders-server.ts), and the
// pop-up that makes one (components/company-backup-modal.tsx), opened from anywhere. Shared by the app and the server,
// so nothing here can be server- or browser-only.

export type BackupReminderFrequency = "off" | "weekly" | "fortnightly" | "monthly" | "quarterly";
export type BackupReminderSettings = { frequency: BackupReminderFrequency; startDate: string };

export const BACKUP_REMINDER_FREQUENCIES: ReadonlyArray<{ value: BackupReminderFrequency; label: string }> = [
  { value: "off", label: "Off" },
  { value: "weekly", label: "Every week" },
  { value: "fortnightly", label: "Every 2 weeks" },
  { value: "monthly", label: "Every month" },
  { value: "quarterly", label: "Every 3 months" },
];

// The notification's kind (the bell's list, and User Settings › Push Notifications' switch for it).
export const COMPANY_BACKUP_NOTIFICATION_TYPE = "company_backup";
// The hour, on the company's clock (Company Settings' time zone), its reminder goes on its day.
export const BACKUP_REMINDER_HOUR = 9;

// Opening the backup pop-up from anywhere (the bell's "Download backup", Company Settings' button): this event, or the
// page's address with ?backup=open (where its push notification takes them).
export const COMPANY_BACKUP_OPEN_EVENT = "cutsmart:open-company-backup";
export const COMPANY_BACKUP_URL_PARAM = "backup";
export const COMPANY_BACKUP_PUSH_URL = `/company-settings?section=backup&${COMPANY_BACKUP_URL_PARAM}=open`;
// A backup made: who, and when (kept on the company — its lastBackup).
export const COMPANY_BACKUP_DONE_EVENT = "cutsmart:company-backup-done";
export type CompanyLastBackup = { atIso: string; byUid: string; byName: string };

export function openCompanyBackup(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(COMPANY_BACKUP_OPEN_EVENT));
}

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

export function normalizeBackupReminder(raw: unknown): BackupReminderSettings {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const frequency = BACKUP_REMINDER_FREQUENCIES.some((option) => option.value === value.frequency)
    ? (value.frequency as BackupReminderFrequency)
    : "off";
  const startDate = typeof value.startDate === "string" && YMD.test(value.startDate) ? value.startDate : "";
  return { frequency, startDate };
}

export function normalizeLastBackup(raw: unknown): CompanyLastBackup | null {
  const value = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const atIso = typeof value.atIso === "string" ? value.atIso : "";
  if (!atIso || Number.isNaN(Date.parse(atIso))) return null;
  return { atIso, byUid: String(value.byUid ?? ""), byName: String(value.byName ?? "") };
}

// Calendar days, as YYYY-MM-DD, worked out without any time zone (they're days on the company's own clock).
function ymdParts(ymd: string): [number, number, number] | null {
  const match = YMD.exec(ymd);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}
function ymdOf(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// The nth reminder day from its first (n = 0: the first). Weeks are 7 days apart; months fall on the first day's date,
// or the month's last day where it's shorter (the 31st: the 30th, then the 31st again).
export function backupReminderDay(settings: BackupReminderSettings, n: number): string {
  const parts = ymdParts(settings.startDate);
  if (!parts || settings.frequency === "off") return "";
  const [year, month, day] = parts;
  if (settings.frequency === "weekly" || settings.frequency === "fortnightly") {
    const step = settings.frequency === "weekly" ? 7 : 14;
    const date = new Date(Date.UTC(year, month - 1, day + step * n));
    return ymdOf(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }
  const months = (month - 1) + (settings.frequency === "monthly" ? 1 : 3) * n;
  const nextYear = year + Math.floor(months / 12);
  const nextMonth = (months % 12) + 1;
  return ymdOf(nextYear, nextMonth, Math.min(day, daysInMonth(nextYear, nextMonth)));
}

// (A reminder a day: never more than this many to step through — about 40 years of weekly ones.)
const MOST_STEPS = 2100;

// The last reminder day on or before `today` (YYYY-MM-DD) — "" if the first is still to come, or reminders are off.
export function latestBackupReminderDay(settings: BackupReminderSettings, today: string): string {
  if (settings.frequency === "off" || !ymdParts(settings.startDate) || !ymdParts(today)) return "";
  let found = "";
  for (let n = 0; n < MOST_STEPS; n += 1) {
    const day = backupReminderDay(settings, n);
    if (day > today) break;
    found = day;
  }
  return found;
}

// The first reminder day on or after `today` — "" when reminders are off.
export function nextBackupReminderDay(settings: BackupReminderSettings, today: string): string {
  if (settings.frequency === "off" || !ymdParts(settings.startDate) || !ymdParts(today)) return "";
  for (let n = 0; n < MOST_STEPS; n += 1) {
    const day = backupReminderDay(settings, n);
    if (day >= today) return day;
  }
  return "";
}

// Today on this device's clock, as YYYY-MM-DD.
export function localTodayYmd(now = new Date()): string {
  return ymdOf(now.getFullYear(), now.getMonth() + 1, now.getDate());
}
