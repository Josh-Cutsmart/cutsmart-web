"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { AdminMe, AdminRole } from "@/lib/admin-types";
import { authorizedFetch } from "@/lib/api-fetch";
import { useAuth } from "@/lib/auth-context";
import { isPreviewMode } from "@/lib/preview-mode";

// Whether the signed-in person is one of CutSmart's masters or admins (lib/admin-server.ts), for what's only shown to them: the
// back end's button in User Settings, and a master's new versions to publish. Only for showing: everything either can do is
// checked again by the server. Asked once each time the app's opened, and again whenever `refreshAdminRole` is.

type Known = { uid: string; role: AdminRole };
let known: Known = { uid: "", role: "" };
let asking = "";
const listeners = new Set<() => void>();

function change(next: Known) {
  if (known.uid === next.uid && known.role === next.role) return;
  known = next;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function refreshAdminRole(uid: string): Promise<void> {
  if (!uid || asking === uid || isPreviewMode()) return;
  asking = uid;
  try {
    const response = await authorizedFetch("/api/admin/me");
    const me = (await response.json().catch(() => null)) as (AdminMe & { ok?: boolean }) | null;
    // (Couldn't be asked: as it was.)
    if (response.ok && me?.ok) change({ uid, role: me.role });
  } catch {
    // Offline.
  } finally {
    asking = "";
  }
}

export function useAdminRole(): AdminRole {
  const uid = String(useAuth().user?.uid ?? "");
  useEffect(() => {
    if (uid && known.uid !== uid) void refreshAdminRole(uid);
  }, [uid]);
  return useSyncExternalStore(
    subscribe,
    () => (uid && known.uid === uid ? known.role : ""),
    () => "",
  );
}
export const useIsMaster = (): boolean => useAdminRole() === "master";
