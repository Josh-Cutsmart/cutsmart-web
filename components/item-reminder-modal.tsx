"use client";

// Remind me — a reminder on a project or lead, for whoever sets it (lib/item-reminders.ts). The pop-up: when (a quick pick,
// or its own date and time), then switches for each choice — in the app and on their phone, by email, and whether it
// repeats (daily / weekly / monthly / yearly) — and a note. One per project or lead each: opened again, it's that one, to
// change or take off. Opened from anywhere by ITEM_REMINDER_OPEN_EVENT (a project's menu, the project page, a lead's pop-up,
// the chip on a card), so it's mounted once, in the app shell. Also here: the chip a card shows while it has one, and the
// Remind me button.

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { AlarmClock, Loader2, Trash2 } from "lucide-react";
import { GlassModalHeader } from "@/components/glass-modal-header";
import { GlassSwitch, Segmented, glassFieldClass } from "@/components/settings-ui";
import { glassShineStyle } from "@/lib/glass-shine";
import { useAuth } from "@/lib/auth-context";
import { useCompanyAccess } from "@/lib/use-company-access";
import { isPreviewMode } from "@/lib/preview-mode";
import { useGlassModalPopOrigin, type GlassModalOrigin } from "@/lib/use-glass-modal-pop-origin";
import { removeItemReminder, saveItemReminder, useItemReminders } from "@/lib/item-reminders-client";
import {
  ITEM_REMINDER_NOTE_MAX,
  ITEM_REMINDER_OPEN_EVENT,
  ITEM_REMINDER_REPEATS,
  itemReminderKey,
  itemReminderQuickPicks,
  itemReminderWhenLabel,
  openItemReminder,
  type ItemReminderBoard,
  type ItemReminderOpenDetail,
  type ItemReminderRepeat,
} from "@/lib/item-reminders";

const pad = (n: number) => String(n).padStart(2, "0");
const dateValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeValue = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
// The date and time boxes as one moment, on this device's clock (null if either's empty).
function fromBoxes(date: string, time: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) return null;
  return new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]), 0, 0);
}

// Now, read as Save's pressed (not while drawing).
const nowMs = () => Date.now();

const ROW_CLASS = "flex items-center gap-3 rounded-[12px] border px-4 py-3";
const rowStyle = (on: boolean): CSSProperties => ({
  borderColor: on ? "var(--brand-strong)" : "var(--glass-border)",
  backgroundColor: on ? "color-mix(in srgb, var(--brand-strong) 11%, transparent)" : "transparent",
});

export function ItemReminderModal() {
  const { user } = useAuth();
  const access = useCompanyAccess();
  const companyId = access.status === "ready" ? String(access.companyId || "").trim() : "";
  const { byKey } = useItemReminders(companyId);
  const [target, setTarget] = useState<ItemReminderOpenDetail | null>(null);
  // Open or not — `target` stays as it shrinks back into what opened it.
  const [open, setOpen] = useState(false);
  const [origin, setOrigin] = useState<GlassModalOrigin>(null);
  const sourceRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const shown = useGlassModalPopOrigin(open, origin, panelRef, undefined, sourceRef);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [viaApp, setViaApp] = useState(true);
  const [viaEmail, setViaEmail] = useState(true);
  const [repeatOn, setRepeatOn] = useState(false);
  const [repeat, setRepeat] = useState<Exclude<ItemReminderRepeat, "">>("weekly");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const byKeyRef = useRef(byKey);
  useEffect(() => {
    byKeyRef.current = byKey;
  });

  // Opened: the one it has (to change), or a new one — tomorrow at 9am, in the app and by email, once.
  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<ItemReminderOpenDetail>).detail;
      if (!detail?.itemId) return;
      const existing = byKeyRef.current.get(itemReminderKey(detail.board, detail.itemId));
      const when = existing ? new Date(existing.dueAtIso) : itemReminderQuickPicks()[1].date;
      const rect = detail.source?.getBoundingClientRect();
      sourceRef.current = detail.source ?? null;
      setOrigin(rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : detail.origin ?? null);
      setTarget(detail);
      setOpen(true);
      setDate(dateValue(when));
      setTime(timeValue(when));
      setViaApp(existing ? existing.viaApp : true);
      setViaEmail(existing ? existing.viaEmail : true);
      setRepeatOn(Boolean(existing?.repeat));
      setRepeat(existing?.repeat || "weekly");
      setNote(existing?.note ?? "");
      setError("");
      setSaving(false);
    };
    window.addEventListener(ITEM_REMINDER_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(ITEM_REMINDER_OPEN_EVENT, onOpen);
  }, []);

  const quickPicks = useMemo(() => (target ? itemReminderQuickPicks() : []), [target]);
  if (!target || !shown || typeof document === "undefined") return null;
  const existing = byKey.get(itemReminderKey(target.board, target.itemId));
  const when = fromBoxes(date, time);
  const close = () => {
    if (!saving) setOpen(false);
  };

  const save = async () => {
    if (!companyId || saving) return;
    if (!when || when.getTime() < nowMs() - 60_000) {
      setError("Pick a time that's still to come.");
      return;
    }
    if (!viaApp && !viaEmail) {
      setError("Turn on at least one way to be reminded.");
      return;
    }
    setSaving(true);
    setError("");
    const result = await saveItemReminder(
      {
        companyId,
        board: target.board,
        itemId: target.itemId,
        itemName: target.itemName,
        dueAtIso: when.toISOString(),
        viaApp,
        viaEmail,
        repeat: repeatOn ? repeat : "",
        note: note.trim(),
      },
      String(user?.uid || ""),
    );
    setSaving(false);
    if (result.ok) setOpen(false);
    else setError(result.error === "not-found" ? "This can't be found any more." : "Couldn't save the reminder — try again.");
  };

  const remove = async () => {
    if (!companyId || saving) return;
    setSaving(true);
    const result = await removeItemReminder(companyId, target.board, target.itemId);
    setSaving(false);
    if (result.ok) setOpen(false);
    else setError("Couldn't take it off — try again.");
  };

  const email = String(user?.email || "").trim();

  return createPortal(
    <div className="fixed inset-0 flex items-center justify-center px-4 py-4" style={{ zIndex: 2147483600 }}>
      <button type="button" aria-label="Close reminder backdrop" onClick={close} className="glass-modal-backdrop absolute inset-0" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Remind me" className="glass-modal-panel relative flex max-h-[min(720px,92vh)] w-[min(480px,96vw)] flex-col overflow-hidden">
        {/* Its title, and just under it the project or lead it's about. */}
        <GlassModalHeader
          title={
            <span className="block leading-[1.2]">
              <span className="block">Remind me</span>
              {target.itemName ? (
                <span className="block truncate text-[12px] font-medium normal-case tracking-normal">{target.itemName}</span>
              ) : null}
            </span>
          }
          icon={<AlarmClock />}
          onClose={close}
          closeDisabled={saving}
        />
        <div className="glass-scroll min-h-0 flex-1 space-y-4 overflow-auto px-5 py-4">
          {/* When: a quick pick, or its own date and time. */}
          <div>
            <div className="flex flex-wrap gap-1.5">
              {quickPicks.map((pick) => {
                const picked = Boolean(when) && when!.getTime() === pick.date.getTime();
                return (
                  <button
                    key={pick.key}
                    type="button"
                    onClick={() => {
                      setDate(dateValue(pick.date));
                      setTime(timeValue(pick.date));
                      setError("");
                    }}
                    className={`inline-flex h-8 items-center rounded-full border px-3 text-[12px] font-medium transition hover:brightness-95 ${picked ? "glass-shine text-white" : ""}`}
                    style={picked ? glassShineStyle("var(--brand)") : { borderColor: "var(--glass-border)", color: "var(--text-main)" }}
                  >
                    {pick.label}
                  </button>
                );
              })}
            </div>
            <div className="mt-2.5 grid grid-cols-[1fr_auto] gap-2">
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" className={glassFieldClass} />
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Time" className={`${glassFieldClass} w-[120px]`} />
            </div>
          </div>

          {/* How: a switch for each choice. */}
          <div className="space-y-2">
            <div className={ROW_CLASS} style={rowStyle(viaApp)}>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
                  In the app and on my phone
                </span>
                <span className="mt-[2px] block text-[12px] font-medium" style={{ color: "var(--text-main)" }}>
                  A notification in CutSmart, and on your phone or computer.
                </span>
              </span>
              <GlassSwitch checked={viaApp} onChange={setViaApp} ariaLabel="Remind me in the app and on my phone" />
            </div>
            <div className={ROW_CLASS} style={rowStyle(viaEmail)}>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
                  Email me
                </span>
                <span className="mt-[2px] block truncate text-[12px] font-medium" style={{ color: "var(--text-main)" }}>
                  {email ? `To ${email}.` : "To your email address."}
                </span>
              </span>
              <GlassSwitch checked={viaEmail} onChange={setViaEmail} ariaLabel="Email me" />
            </div>
            <div className={`${ROW_CLASS} flex-wrap`} style={rowStyle(repeatOn)}>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
                  Repeat
                </span>
                <span className="mt-[2px] block text-[12px] font-medium" style={{ color: "var(--text-main)" }}>
                  Again every so often, until you take it off.
                </span>
              </span>
              <GlassSwitch checked={repeatOn} onChange={setRepeatOn} ariaLabel="Repeat" />
              {repeatOn ? (
                <div className="w-full pt-1">
                  <Segmented
                    value={repeat}
                    options={ITEM_REMINDER_REPEATS.map((option) => ({ value: option.value, label: option.label }))}
                    onChange={(next) => setRepeat(next)}
                    size="sm"
                    pill
                    fill
                    tone="brand"
                  />
                </div>
              ) : null}
            </div>
          </div>

          <div>
            <p className="mb-2 text-[12px] font-semibold" style={{ color: "var(--text-main)" }}>
              Note
            </p>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, ITEM_REMINDER_NOTE_MAX))}
              placeholder="Optional — e.g. call about the benchtop"
              aria-label="Note"
              className={glassFieldClass}
            />
          </div>
          {isPreviewMode() ? (
            <p className="text-[12px] font-medium" style={{ color: "var(--text-main)" }}>
              Reminders aren&apos;t sent in the Preview.
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-2 border-t px-5 py-4" style={{ borderColor: "var(--glass-border)" }}>
          {existing ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void remove()}
              className="inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[12.5px] font-semibold transition hover:bg-[var(--danger-soft)] disabled:opacity-60"
              style={{ borderColor: "color-mix(in srgb, var(--danger) 45%, var(--glass-border))", color: "var(--danger-strong)" }}
            >
              <Trash2 size={13} />
              Remove
            </button>
          ) : null}
          <p className="min-w-0 flex-1 truncate text-right text-[12px] font-medium" style={{ color: error ? "var(--danger-strong)" : "var(--text-main)" }}>
            {error || (when ? itemReminderWhenLabel(when.toISOString()) : "")}
          </p>
          <button
            type="button"
            disabled={saving}
            onClick={() => void save()}
            className="glass-shine inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-4 text-[12.5px] font-semibold text-white hover:brightness-95 disabled:opacity-60"
            style={glassShineStyle("var(--brand)")}
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <AlarmClock size={14} />}
            {existing ? "Save reminder" : "Set reminder"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// The chip a card shows while you have a reminder on it — when it's due; tapped, its pop-up. Nothing while you haven't.
export function ItemReminderChip({
  board,
  itemId,
  itemName,
  className = "",
  style,
}: {
  board: ItemReminderBoard;
  itemId: string;
  itemName: string;
  className?: string;
  style?: CSSProperties;
}) {
  const access = useCompanyAccess();
  const companyId = access.status === "ready" ? String(access.companyId || "").trim() : "";
  const { byKey } = useItemReminders(companyId);
  const reminder = byKey.get(itemReminderKey(board, itemId));
  if (!reminder) return null;
  return (
    <span
      role="button"
      tabIndex={0}
      title={`Reminder: ${itemReminderWhenLabel(reminder.dueAtIso)}${reminder.repeat ? `, then ${reminder.repeat}` : ""}`}
      onClick={(event) => {
        event.stopPropagation();
        openItemReminder({ board, itemId, itemName, source: event.currentTarget });
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        openItemReminder({ board, itemId, itemName, source: event.currentTarget });
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      draggable={false}
      className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-1.5 py-[1px] text-[10px] font-semibold ${className}`}
      style={style}
    >
      <AlarmClock size={10} strokeWidth={2.4} />
      {itemReminderWhenLabel(reminder.dueAtIso)}
    </span>
  );
}

// "Remind me" — or, with one set, when it's due — opening the pop-up (a lead's pop-up, the project page).
export function ItemReminderButton({
  board,
  itemId,
  itemName,
  className,
  style,
}: {
  board: ItemReminderBoard;
  itemId: string;
  itemName: string;
  className: string;
  style?: CSSProperties;
}) {
  const access = useCompanyAccess();
  const companyId = access.status === "ready" ? String(access.companyId || "").trim() : "";
  const { byKey } = useItemReminders(companyId);
  const reminder = byKey.get(itemReminderKey(board, itemId));
  return (
    <button
      type="button"
      onClick={(event) => openItemReminder({ board, itemId, itemName, source: event.currentTarget })}
      title={reminder ? "Change or take off your reminder" : "Set yourself a reminder about this"}
      className={className}
      style={style}
    >
      <AlarmClock size={13} />
      {reminder ? itemReminderWhenLabel(reminder.dueAtIso) : "Remind me"}
    </button>
  );
}
