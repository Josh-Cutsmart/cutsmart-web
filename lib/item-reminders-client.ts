"use client";

// This person's own reminders on projects and leads (lib/item-reminders.ts), for the app: loaded once per company and
// shared by everything showing them (the chips on cards, the Remind me buttons, the pop-up) — and loaded again when one
// they have comes due (a one-off's gone then, a repeating one's moved on), and as the app's come back to. Set and taken off
// through the server (app/api/reminders). In the Preview, kept here in this tab instead (nothing's sent there).

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { authorizedFetch } from "@/lib/api-fetch";
import { isPreviewMode } from "@/lib/preview-mode";
import {
  itemReminderDocId,
  itemReminderKey,
  normalizeItemReminder,
  type ItemReminder,
  type ItemReminderBoard,
  type ItemReminderRepeat,
} from "@/lib/item-reminders";

type State = { companyId: string; reminders: ItemReminder[]; loaded: boolean };
let state: State = { companyId: "", reminders: [], loaded: false };
const listeners = new Set<() => void>();
function setState(next: State) {
  state = next;
  listeners.forEach((listener) => listener());
  scheduleDueReload();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// (A minute and a half after the next one's due: by then it's been sent, and the list is as it is after it.)
let dueTimer: number | null = null;
function scheduleDueReload() {
  if (typeof window === "undefined") return;
  if (dueTimer !== null) window.clearTimeout(dueTimer);
  dueTimer = null;
  const next = Math.min(...state.reminders.map((row) => Date.parse(row.dueAtIso)).filter(Number.isFinite));
  if (!Number.isFinite(next) || !state.companyId) return;
  const wait = Math.max(5_000, Math.min(next + 90_000 - Date.now(), 2_147_000_000));
  dueTimer = window.setTimeout(() => void loadItemReminders(state.companyId, true), wait);
}

const PREVIEW_STORAGE_KEY = "cutsmart_preview_item_reminders";
function previewList(): ItemReminder[] {
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(PREVIEW_STORAGE_KEY) || "[]") as Array<Record<string, unknown>>;
    return raw.map((row) => normalizeItemReminder(String(row.id ?? ""), row)).filter((row): row is ItemReminder => Boolean(row));
  } catch {
    return [];
  }
}
function previewSave(list: ItemReminder[]) {
  try {
    window.sessionStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // (Just for this page then.)
  }
}

let loadingFor = "";
export async function loadItemReminders(companyId: string, force = false): Promise<void> {
  const cid = String(companyId || "").trim();
  // (One at a time — however many things on the page ask.)
  if (!cid || loadingFor === cid || (!force && state.companyId === cid && state.loaded)) return;
  loadingFor = cid;
  if (isPreviewMode()) {
    // (In the Preview nothing sends them: one that's come due is just gone.)
    const list = previewList().filter((row) => row.companyId === cid && (row.repeat || Date.parse(row.dueAtIso) > Date.now()));
    loadingFor = "";
    setState({ companyId: cid, reminders: list, loaded: true });
    return;
  }
  const response = await authorizedFetch(`/api/reminders?companyId=${encodeURIComponent(cid)}`).catch(() => null);
  const json = response?.ok ? ((await response.json().catch(() => null)) as { reminders?: Array<Record<string, unknown>> } | null) : null;
  if (loadingFor === cid) loadingFor = "";
  if (!json) {
    if (state.companyId !== cid) setState({ companyId: cid, reminders: [], loaded: true });
    return;
  }
  const list = (json.reminders ?? [])
    .map((row) => normalizeItemReminder(String(row.id ?? ""), row))
    .filter((row): row is ItemReminder => Boolean(row));
  setState({ companyId: cid, reminders: list, loaded: true });
}

export type SaveItemReminderInput = {
  companyId: string;
  board: ItemReminderBoard;
  itemId: string;
  itemName: string;
  dueAtIso: string;
  viaApp: boolean;
  viaEmail: boolean;
  repeat: ItemReminderRepeat;
  note: string;
};

const withoutItem = (list: ItemReminder[], board: ItemReminderBoard, itemId: string) =>
  list.filter((row) => !(row.board === board && row.itemId === itemId));

export async function saveItemReminder(input: SaveItemReminderInput, uid: string): Promise<{ ok: boolean; error?: string }> {
  if (isPreviewMode()) {
    const nowIso = new Date().toISOString();
    const reminder: ItemReminder = { ...input, id: itemReminderDocId(uid || "preview", input.board, input.itemId), uid, createdAtIso: nowIso };
    previewSave([...withoutItem(previewList(), input.board, input.itemId), reminder]);
    setState({ companyId: input.companyId, reminders: [...withoutItem(state.reminders, input.board, input.itemId), reminder], loaded: true });
    return { ok: true };
  }
  const response = await authorizedFetch("/api/reminders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  }).catch(() => null);
  const json = (await response?.json().catch(() => null)) as { ok?: boolean; error?: string; reminder?: Record<string, unknown> } | null;
  if (!response?.ok || !json?.ok || !json.reminder) return { ok: false, error: json?.error || "save-failed" };
  const reminder = normalizeItemReminder(String(json.reminder.id ?? ""), json.reminder);
  if (reminder) setState({ companyId: input.companyId, reminders: [...withoutItem(state.reminders, input.board, input.itemId), reminder], loaded: true });
  return { ok: true };
}

export async function removeItemReminder(companyId: string, board: ItemReminderBoard, itemId: string): Promise<{ ok: boolean }> {
  if (isPreviewMode()) {
    previewSave(withoutItem(previewList(), board, itemId));
    setState({ ...state, reminders: withoutItem(state.reminders, board, itemId) });
    return { ok: true };
  }
  const response = await authorizedFetch("/api/reminders", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ companyId, board, itemId }),
  }).catch(() => null);
  if (!response?.ok) return { ok: false };
  setState({ ...state, reminders: withoutItem(state.reminders, board, itemId) });
  return { ok: true };
}

// (Coming back to the app: as it is now — one may have gone, or another tab set one. Listened for once, for the page.)
let watchingVisibility = false;
function watchVisibility() {
  if (watchingVisibility || typeof document === "undefined") return;
  watchingVisibility = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.companyId) void loadItemReminders(state.companyId, true);
  });
}

// This person's reminders in the company — by project or lead (itemReminderKey).
export function useItemReminders(companyId: string): { byKey: Map<string, ItemReminder>; loaded: boolean } {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => state);
  useEffect(() => {
    if (!companyId) return;
    watchVisibility();
    void loadItemReminders(companyId);
  }, [companyId]);
  const byKey = useMemo(() => {
    const map = new Map<string, ItemReminder>();
    if (snapshot.companyId === companyId) for (const row of snapshot.reminders) map.set(itemReminderKey(row.board, row.itemId), row);
    return map;
  }, [snapshot, companyId]);
  return { byKey, loaded: snapshot.loaded && snapshot.companyId === companyId };
}
