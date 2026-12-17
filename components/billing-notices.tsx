"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CreditCard, Lock, X } from "lucide-react";
import { useFloatingNotice } from "@/components/floating-notice";
import { BILLING_SETTINGS_URL, readBillingStatus } from "@/lib/billing";
import { BILLING_BLOCKED_EVENT } from "@/lib/billing-lock";
import { db } from "@/lib/firebase";
import { doc, onSnapshot } from "@/lib/firestore-client";
import { glassShineStyle } from "@/lib/glass-shine";
import { moveBillingClock, publishBillingStatus, useBillingStatus } from "@/lib/use-billing-status";
import { useCompanyAccess } from "@/lib/use-company-access";
import { useViewAsRole } from "@/lib/view-as-role";

const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;

function notSavedText(lockedByAdmin: boolean, isOwner: boolean): string {
  if (lockedByAdmin) return "Not saved. CutSmart has made your company read-only.";
  return isOwner ? "Not saved. CutSmart is read-only until you subscribe." : "Not saved. CutSmart is read-only until your company subscribes.";
}

// The company's subscription, followed on every page (lib/use-billing-status.ts), with a pill along the top when there's
// something to do about it: to its owner, the last week of a trial, a trial that's run out and a payment that didn't go
// through; to everyone, that it's become read-only. X puts it away until the next day (or the next time CutSmart's opened). And
// anything they change that isn't saved because it's read-only says so, at the bottom.
export function BillingNotices() {
  const access = useCompanyAccess();
  const companyId = access.status === "ready" ? String(access.companyId || "").trim() : "";
  const isOwner = access.role === "owner";
  const viewAs = useViewAsRole();
  const router = useRouter();
  const { status, standing, pageOpen, now } = useBillingStatus();
  const [putAway, setPutAway] = useState("");

  useEffect(() => {
    if (!db || !companyId) return;
    // (Not readable: an app newer than the database's rules. Nothing's limited, then.)
    const stop = onSnapshot(
      doc(db, "companies", companyId, "billing", "status"),
      (snap) => publishBillingStatus(companyId, readBillingStatus(snap.data())),
      () => publishBillingStatus(companyId, null),
    );
    const clock = window.setInterval(moveBillingClock, 60_000);
    return () => {
      stop();
      window.clearInterval(clock);
      publishBillingStatus("", null);
    };
  }, [companyId]);

  const { show, element } = useFloatingNotice({ durationMs: 6000, tone: "yellow" });
  const sayRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    sayRef.current = () =>
      show(
        notSavedText(Boolean(status?.lockedByAdmin), isOwner),
        <Lock size={15} />,
        isOwner && !pageOpen ? { label: "Billing", onClick: () => router.push(BILLING_SETTINGS_URL) } : null,
      );
  });
  // (Not for what a page saves by itself as it opens: only once they've clicked or typed something on it.)
  const pathname = usePathname();
  const touchedRef = useRef(false);
  useEffect(() => {
    touchedRef.current = false;
  }, [pathname]);
  useEffect(() => {
    // (One edit can be several saves: said once.)
    let saidAt = 0;
    const onTouch = () => {
      touchedRef.current = true;
    };
    const onBlocked = () => {
      if (!touchedRef.current || Date.now() - saidAt < 4000) return;
      saidAt = Date.now();
      sayRef.current();
    };
    window.addEventListener("pointerdown", onTouch, true);
    window.addEventListener("keydown", onTouch, true);
    window.addEventListener(BILLING_BLOCKED_EVENT, onBlocked);
    return () => {
      window.removeEventListener("pointerdown", onTouch, true);
      window.removeEventListener("keydown", onTouch, true);
      window.removeEventListener(BILLING_BLOCKED_EVENT, onBlocked);
    };
  }, []);

  const locked = standing.kind === "locked";
  const unpaid = status?.state === "overdue";
  let text = "";
  if (locked && status?.lockedByAdmin) text = "Read-only: CutSmart has paused your company. Please get in touch with us";
  else if (locked && !isOwner) text = "Read-only: ask your company's owner to subscribe";
  else if (locked) text = unpaid ? "Read-only: your last payment didn't go through" : "Read-only until you subscribe";
  else if (!isOwner) text = "";
  else if (standing.kind === "overdue") text = `Your payment didn't go through. Read-only in ${days(standing.lockDaysLeft)}`;
  else if (standing.kind === "trial-over") text = `Your free trial has ended. Read-only in ${days(standing.lockDaysLeft)}`;
  else if (standing.kind === "trial" && standing.trialDaysLeft <= 1) text = "Last day of your free trial";
  else if (standing.kind === "trial" && standing.trialDaysLeft <= 7) text = `${days(standing.trialDaysLeft)} left in your free trial`;

  let billingButton = unpaid ? "Fix it" : "Subscribe";
  if (status?.lockedByAdmin) billingButton = "Billing";

  const thisOne = `${companyId}:${standing.kind}:${Math.floor(now / 86_400_000)}`;
  const pill = Boolean(text) && !pageOpen && !viewAs && putAway !== thisOne;
  const color = locked ? "var(--danger)" : standing.kind === "trial" ? "var(--brand)" : "#C2410C";

  return (
    <>
      {element}
      {pill ? (
        <div className="pointer-events-none fixed inset-x-0 top-[58px] z-[160] flex justify-center px-3">
          <div
            role="status"
            className="glass-shine pointer-events-auto flex max-w-full items-center gap-2 rounded-full border py-1 pl-3.5 pr-1 text-[12.5px] font-medium text-white shadow-[var(--shadow-md)]"
            style={glassShineStyle(color)}
          >
            {locked ? <Lock size={14} className="shrink-0" /> : <CreditCard size={14} className="shrink-0" />}
            <span className="min-w-0">{text}</span>
            {isOwner ? (
              <button
                type="button"
                onClick={() => router.push(BILLING_SETTINGS_URL)}
                className="inline-flex h-7 shrink-0 items-center rounded-full bg-white/90 px-3 text-[12px] font-semibold text-[#0F172A] transition hover:bg-white"
              >
                {billingButton}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setPutAway(thisOne)}
              aria-label="Dismiss"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition hover:bg-white/20"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
