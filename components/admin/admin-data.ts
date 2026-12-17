"use client";

import { useEffect, useSyncExternalStore } from "react";
import { authorizedFetch } from "@/lib/api-fetch";

// What the back end's pages show, by the address it's read from: kept while the back end's open, so a page that's been looked at
// opens with what it had and then catches up. Whatever's on screen is read again each minute, and on coming back to the tab.

export const ADMIN_ME = "/api/admin/me";

type Entry = { data: unknown; error: string; at: number };
const NOTHING: Entry = { data: null, error: "", at: 0 };

const entries = new Map<string, Entry>();
const latestAsk = new Map<string, number>();
// How many places on screen are showing each.
const onScreen = new Map<string, number>();
const listeners = new Set<() => void>();
let asks = 0;

function put(url: string, entry: Entry) {
  entries.set(url, entry);
  listeners.forEach((listener) => listener());
}
export function putAdminData(url: string, data: unknown) {
  // (Anything asked for before this is older than it.)
  latestAsk.set(url, ++asks);
  put(url, { data, error: "", at: Date.now() });
}

type Answer = { ok?: boolean; error?: string; message?: string } & Record<string, unknown>;
async function ask(url: string, init?: RequestInit): Promise<{ answer: Answer | null; error: string }> {
  try {
    const response = await authorizedFetch(url, init);
    const answer = (await response.json().catch(() => null)) as Answer | null;
    if (response.ok && answer?.ok) return { answer, error: "" };
    // (Not an admin any more: the frame finds out, and closes.)
    if (response.status === 403 && answer?.error === "not-admin" && url !== ADMIN_ME) void loadAdminData(ADMIN_ME);
    return { answer: null, error: answer?.message || "That didn't work. Please try again." };
  } catch {
    return { answer: null, error: "Couldn't reach CutSmart. Check your internet and try again." };
  }
}

export async function loadAdminData(url: string): Promise<void> {
  const mine = ++asks;
  latestAsk.set(url, mine);
  const { answer, error } = await ask(url);
  if (latestAsk.get(url) !== mine) return;
  const before = entries.get(url) ?? NOTHING;
  put(url, answer ? { data: answer, error: "", at: Date.now() } : { ...before, error });
}

export const reloadAdminData = () => Promise.all([...onScreen.keys()].map(loadAdminData));
export function refreshOldAdminData(olderThanMs: number) {
  for (const url of onScreen.keys()) if (Date.now() - (entries.get(url)?.at ?? 0) > olderThanMs) void loadAdminData(url);
}
// Leaving the back end: none of it's kept.
export function forgetAdminData() {
  entries.clear();
  latestAsk.clear();
}

export const sendAdmin = (url: string, body: Record<string, unknown>) =>
  ask(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

// `now`: when it was read, which is what "3 days ago" and the like are counted from. 0 until it has been.
export function useAdminData<T>(url: string): { data: T | null; error: string; now: number } {
  const entry = useSyncExternalStore(
    subscribe,
    () => entries.get(url) ?? NOTHING,
    () => NOTHING,
  );
  useEffect(() => {
    onScreen.set(url, (onScreen.get(url) ?? 0) + 1);
    void loadAdminData(url);
    return () => {
      const left = (onScreen.get(url) ?? 1) - 1;
      if (left > 0) onScreen.set(url, left);
      else onScreen.delete(url);
    };
  }, [url]);
  return { data: entry.data as T | null, error: entry.error, now: entry.at };
}
