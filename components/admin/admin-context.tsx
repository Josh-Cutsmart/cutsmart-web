"use client";

import { createContext, useContext } from "react";
import type { AdminMe, AdminUserRow } from "@/lib/admin-types";

// What every page of the back end uses from its frame (components/admin/admin-shell.tsx).

export type AskOptions = {
  title: string;
  message?: React.ReactNode;
  confirm: string;
  // The other button ("Cancel"), for a question about cancelling something.
  back?: string;
  // Something that takes away: its button's red.
  stop?: boolean;
  // Pick one of these first.
  choices?: Array<{ value: string; label: string; detail?: string }>;
};

export type AdminTools = {
  me: AdminMe;
  isMaster: boolean;
  // Something's being done: nothing else is started until it has been.
  busy: boolean;
  say: (text: string, bad?: boolean) => void;
  // Asks first. Answers with what was picked ("yes", with nothing to pick), or null if they thought better of it.
  ask: (options: AskOptions, event?: React.MouseEvent<HTMLElement>) => Promise<string | null>;
  // Does something on the server, says how it went, and has what's on screen catch up. True if it worked.
  // `put`: the answer is what that address has now, so it's shown without asking again.
  act: (url: string, body: Record<string, unknown>, put?: boolean) => Promise<boolean>;
  openUser: (user: AdminUserRow | { uid: string }, event?: React.MouseEvent<HTMLElement>) => void;
};

export const AdminContext = createContext<AdminTools | null>(null);

export function useAdmin(): AdminTools {
  const tools = useContext(AdminContext);
  if (!tools) throw new Error("Only for the back end's pages.");
  return tools;
}
