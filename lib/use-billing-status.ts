"use client";

import { useMemo, useSyncExternalStore } from "react";
import { billingStandingOf, type BillingStanding, type BillingStatus } from "@/lib/billing";
import { setBillingLock } from "@/lib/billing-lock";
import { useIsDevUser } from "@/lib/dev-mode";
import { useCompanyAccess } from "@/lib/use-company-access";

// The open company's subscription (lib/billing.ts), live, for whatever shows it: components/billing-notices.tsx follows its
// record and puts it here, and moves `now` on each minute, so a trial runs out on screen as it does for real.

type Snapshot = { companyId: string; status: BillingStatus | null; now: number; pageOpen: boolean };

const EMPTY: Snapshot = { companyId: "", status: null, now: 0, pageOpen: false };
let current = EMPTY;
const listeners = new Set<() => void>();

function change(next: Partial<Snapshot>) {
  current = { ...current, ...next };
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishBillingStatus(companyId: string, status: BillingStatus | null) {
  setBillingLock(companyId, status?.lockAtIso ?? "");
  change({ companyId, status, now: Date.now() });
}
export function moveBillingClock() {
  if (current.status) change({ now: Date.now() });
}
// Company Settings › Billing is open, so the pill along the top (which says the same) isn't needed.
export function setBillingPageOpen(pageOpen: boolean) {
  if (current.pageOpen !== pageOpen) change({ pageOpen });
}

export function useBillingStatus(): Snapshot & { standing: BillingStanding } {
  const snapshot = useSyncExternalStore(subscribe, () => current, () => EMPTY);
  return useMemo(() => ({ ...snapshot, standing: billingStandingOf(snapshot.status, snapshot.now) }), [snapshot]);
}

// Whether there's a Billing to show in Company Settings: always to the company's owner and to Dev users (who start subscriptions
// there), and to everyone else once subscriptions have started for the company.
export function useBillingShown(): boolean {
  const { status } = useBillingStatus();
  const isDev = useIsDevUser();
  const { role } = useCompanyAccess();
  return Boolean(status) || isDev || role === "owner";
}
