// Reminders someone sets on a project or lead for themselves (components/item-reminder-modal.tsx): at the time they pick —
// once, or repeating daily / weekly / monthly / yearly — a reminder of it, with how long it's been in its column, in their
// Notifications list and on their devices, and / or by email. Only to whoever set it. Kept by the server
// (app/api/reminders — itemReminders, one per person per project or lead), sent by the scheduled job
// (lib/item-reminders-server.ts). Shared by the app and the server, so nothing here can be server- or browser-only.

export type ItemReminderBoard = "projects" | "leads";
export type ItemReminderRepeat = "" | "daily" | "weekly" | "monthly" | "yearly";

export type ItemReminder = {
  id: string;
  companyId: string;
  uid: string;
  board: ItemReminderBoard;
  itemId: string;
  // Its name when it was set (the reminder itself says its name as it is when it's sent).
  itemName: string;
  // When it's next due.
  dueAtIso: string;
  // Where it goes: their Notifications list and devices, and / or their email.
  viaApp: boolean;
  viaEmail: boolean;
  // "" — just the once.
  repeat: ItemReminderRepeat;
  note: string;
  createdAtIso: string;
};

export const ITEM_REMINDER_NOTIFICATION_TYPE = "item_reminder";
export const ITEM_REMINDER_NOTE_MAX = 300;
// The furthest ahead one can be set.
export const ITEM_REMINDER_MAX_AHEAD_MS = 2 * 366 * 24 * 60 * 60 * 1000;

export const ITEM_REMINDER_REPEATS: ReadonlyArray<{ value: Exclude<ItemReminderRepeat, "">; label: string }> = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

// Its pop-up, from anywhere: a project's menu, the project page, a lead's pop-up, the chip on a card.
export const ITEM_REMINDER_OPEN_EVENT = "cutsmart:open-item-reminder";
// It grows out of what opened it (source — a button that stays put), or where that was (origin — a menu's row, gone as the
// menu closes), and shrinks back into it.
export type ItemReminderOpenDetail = {
  board: ItemReminderBoard;
  itemId: string;
  itemName: string;
  source?: HTMLElement | null;
  origin?: { left: number; top: number; width: number; height: number } | null;
};
export function openItemReminder(detail: ItemReminderOpenDetail): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(ITEM_REMINDER_OPEN_EVENT, { detail }));
}

export const itemReminderKey = (board: ItemReminderBoard, itemId: string) => `${board}:${itemId}`;
// The server's id for one: one per person per project or lead.
export const itemReminderDocId = (uid: string, board: ItemReminderBoard, itemId: string) => `${uid}_${board}_${itemId}`;

const str = (value: unknown) => String(value ?? "").trim();

export function normalizeItemReminder(id: string, raw: Record<string, unknown>): ItemReminder | null {
  const board = str(raw.board) === "leads" ? "leads" : str(raw.board) === "projects" ? "projects" : "";
  const dueAtIso = str(raw.dueAtIso);
  if (!board || !str(raw.itemId) || !Number.isFinite(Date.parse(dueAtIso))) return null;
  const repeat = ITEM_REMINDER_REPEATS.some((option) => option.value === raw.repeat) ? (raw.repeat as ItemReminderRepeat) : "";
  return {
    id,
    companyId: str(raw.companyId),
    uid: str(raw.uid),
    board,
    itemId: str(raw.itemId),
    itemName: str(raw.itemName),
    dueAtIso,
    viaApp: raw.viaApp !== false,
    viaEmail: raw.viaEmail === true,
    repeat,
    note: str(raw.note).slice(0, ITEM_REMINDER_NOTE_MAX),
    createdAtIso: str(raw.createdAtIso),
  };
}

// The pop-up's quick picks: in an hour (on the next 5 minutes), tomorrow at 9am, next Monday at 9am, a week today at 9am, a
// month today at 9am.
export function itemReminderQuickPicks(now = new Date()): Array<{ key: string; label: string; date: Date }> {
  const at9 = (days: number) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9, 0, 0, 0);
    return date;
  };
  const inAnHour = new Date(now.getTime() + 60 * 60 * 1000);
  inAnHour.setSeconds(0, 0);
  inAnHour.setMinutes(Math.ceil(inAnHour.getMinutes() / 5) * 5);
  const daysToMonday = ((8 - now.getDay()) % 7) || 7;
  // (A month today at 9am — the month's last day where it's shorter: the 31st of January is the 28th of February.)
  const lastDayNextMonth = new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate();
  const inAMonth = new Date(now.getFullYear(), now.getMonth() + 1, Math.min(now.getDate(), lastDayNextMonth), 9, 0, 0, 0);
  return [
    { key: "hour", label: "In 1 hour", date: inAnHour },
    { key: "tomorrow", label: "Tomorrow 9am", date: at9(1) },
    { key: "monday", label: "Next Monday 9am", date: at9(daysToMonday) },
    { key: "week", label: "In a week", date: at9(7) },
    { key: "month", label: "In a month", date: inAMonth },
  ];
}

// When it's due, short, on this device's clock — "Today 3:30pm", "Tomorrow 9am", "Tue 9am" (this coming week), "12 Dec 9am".
export function itemReminderWhenLabel(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const time = `${hours % 12 || 12}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}${hours < 12 ? "am" : "pm"}`;
  const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((dayStart(date) - dayStart(now)) / 86_400_000);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  if (days > 1 && days < 7) return `${date.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  return `${date.getDate()} ${date.toLocaleDateString(undefined, { month: "short" })} ${time}`;
}
