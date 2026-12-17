"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarClock, Check, CreditCard, ExternalLink, Loader2, ShieldCheck } from "lucide-react";
import { useFloatingNotice } from "@/components/floating-notice";
import { SettingRow, SettingsCard, smallButtonClass } from "@/components/settings-ui";
import { authorizedFetch } from "@/lib/api-fetch";
import {
  billingEvery,
  billingMoney,
  billingPlanNote,
  billingStandingOf,
  billingTerms,
  firstPaymentAtMs,
  type BillingOverview,
  type BillingPlan,
  type BillingStatus,
} from "@/lib/billing";
import { activeDate } from "@/lib/company-formats";
import { glassShineStyle } from "@/lib/glass-shine";
import { setBillingPageOpen, useBillingStatus } from "@/lib/use-billing-status";

// Company Settings › Billing: where the company's CutSmart subscription is up to, and for its owner, subscribing and (once they
// have) their card, invoices, plan and cancelling — both on Stripe's own pages, so no card is ever typed into CutSmart. What they
// can pick from is set by CutSmart in its back end (app/(backend)/admin/billing).

const COULD_NOT = "Couldn't reach CutSmart. Check your connection and try again.";
const primaryClass =
  "glass-shine inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-[12.5px] font-semibold text-white transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60";
const GREEN = "#16A34A";
const ORANGE = "#C2410C";

const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;

async function ask<T>(url: string, body?: Record<string, unknown>): Promise<T> {
  const response = await authorizedFetch(
    url,
    body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined,
  ).catch(() => null);
  const answer = (await response?.json().catch(() => null)) as ({ ok?: boolean; message?: string } & T) | null;
  if (!response?.ok || !answer?.ok) throw new Error(answer?.message || COULD_NOT);
  return answer;
}
const messageOf = (error: unknown) => (error instanceof Error ? error.message : COULD_NOT);

// Where a company's up to, in a word or two and a sentence.
function describe(status: BillingStatus | null, now: number): { label: string; color: string; detail: string } {
  const { kind, trialDaysLeft, lockDaysLeft } = billingStandingOf(status, now);
  if (!status || kind === "none") return { label: "Not started", color: "var(--text-muted)", detail: "There's nothing to pay, and nothing is limited." };
  if (kind === "free") return { label: "Free access", color: GREEN, detail: "Everything in CutSmart, with nothing to pay." };
  if (kind === "paid") {
    const plan = status.plan ? `${[status.plan.name, billingTerms(status.plan)].filter(Boolean).join(", ")}. ` : "";
    if (status.cancelsAtIso) return { label: "Cancelled", color: ORANGE, detail: `${plan}Everything works until ${activeDate(status.cancelsAtIso)}, then it's read-only.` };
    if (status.firstPaymentPending) return { label: "Subscribed", color: GREEN, detail: `${plan}Your first payment is on ${activeDate(status.renewsAtIso)}, when your free trial ends.` };
    return { label: "Subscribed", color: GREEN, detail: `${plan}Renews on ${activeDate(status.renewsAtIso)}.` };
  }
  if (kind === "locked" && status.lockedByAdmin) {
    return { label: "Read-only", color: "var(--danger)", detail: "CutSmart has made your company read-only. Everything can still be opened and backed up. Please get in touch with us." };
  }
  if (kind === "locked") {
    const next = status.state === "overdue" ? "Sort out the payment" : "Subscribe";
    return { label: "Read-only", color: "var(--danger)", detail: `Everything can still be opened and backed up, but not changed. ${next} to carry on.` };
  }
  if (kind === "overdue") return { label: "Payment didn't go through", color: ORANGE, detail: `Check your card within ${days(lockDaysLeft)}. After that it's read-only.` };
  if (kind === "trial-over") return { label: "Trial ended", color: ORANGE, detail: `Subscribe within ${days(lockDaysLeft)}. After that it's read-only.` };
  return { label: "Free trial", color: "var(--brand)", detail: `${days(trialDaysLeft)} left. It ends on ${activeDate(status.trialEndsAtIso)}.` };
}

function StatusChip({ label, color }: { label: string; color: string }) {
  return (
    <span
      className="inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11.5px] font-medium"
      style={{ backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)`, color: `color-mix(in srgb, ${color} 80%, var(--text-main))` }}
    >
      {label}
    </span>
  );
}

// Company Settings › Company's Plan row.
export function BillingPlanChip() {
  const { status, now } = useBillingStatus();
  const { label, color } = describe(status, now);
  return <StatusChip label={label} color={color} />;
}

function PlanOption({ plan, note, picked, onPick }: { plan: BillingPlan; note: string; picked: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={picked}
      onClick={onPick}
      className="flex min-w-0 items-start gap-3 rounded-[16px] border px-4 py-3.5 text-left transition hover:brightness-[1.02]"
      style={{
        borderColor: picked ? "var(--brand)" : "var(--glass-border)",
        boxShadow: picked ? "0 0 0 1px var(--brand)" : "none",
        backgroundColor: picked ? "var(--brand-soft)" : "color-mix(in srgb, var(--panel-bg) 55%, transparent)",
      }}
    >
      <span
        className="mt-0.5 grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full border"
        style={picked ? { backgroundImage: "var(--brand-gradient)", borderColor: "transparent", color: "#FFFFFF" } : { borderColor: "var(--text-muted)", color: "transparent" }}
      >
        <Check size={12} strokeWidth={3} />
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium" style={{ color: "var(--text-main)" }}>{plan.name}</span>
        <span className="mt-0.5 block text-[20px] font-semibold leading-tight tabular-nums" style={{ color: "var(--text-main)" }}>
          {billingMoney(plan)}
          <span className="text-[12.5px] font-medium" style={{ color: "var(--text-muted)" }}> {plan.currency} {billingEvery(plan)}</span>
        </span>
        <span className="mt-1 block text-[12px] font-medium" style={{ color: "var(--text-muted)" }}>{note}</span>
        {plan.change ? (
          <span className="mt-1 block text-[12px] font-medium" style={{ color: "var(--text-main)" }}>
            {billingMoney({ amount: plan.change.amount, currency: plan.currency })} {billingEvery(plan)} from {activeDate(plan.change.fromIso)}
          </span>
        ) : null}
      </span>
    </button>
  );
}

export function BillingSettings({ companyId }: { companyId: string }) {
  const live = useBillingStatus();
  const { show, element: noticeElement } = useFloatingNotice({ durationMs: 6000 });
  const [overview, setOverview] = useState<BillingOverview | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const [picked, setPicked] = useState("");
  const [openedAt] = useState(() => Date.now());

  useEffect(() => {
    setBillingPageOpen(true);
    return () => setBillingPageOpen(false);
  }, []);

  const showRef = useRef(show);
  useEffect(() => {
    showRef.current = show;
  });
  useEffect(() => {
    if (!companyId) return;
    let left = false;
    // Back from Stripe's page (?billing=done): asked what's changed there, rather than waiting to hear.
    const url = new URL(window.location.href);
    const back = url.searchParams.get("billing") === "done";
    const load = back
      ? ask<BillingOverview>("/api/billing", { companyId, action: "sync" })
      : ask<BillingOverview>(`/api/billing?companyId=${encodeURIComponent(companyId)}`);
    load
      .then((next) => {
        if (left) return;
        setOverview(next);
        setProblem("");
        if (!back) return;
        const here = new URL(window.location.href);
        here.searchParams.delete("billing");
        window.history.replaceState(null, "", here);
        if (next.status?.state === "paid" && !next.status.cancelsAtIso) showRef.current("Your company is subscribed.", <Check size={15} />);
      })
      .catch((error) => {
        if (!left) setProblem(messageOf(error));
      });
    return () => {
      left = true;
    };
  }, [companyId]);

  // (Its record, live, once the app can read it; what the server said until then.)
  const status = live.status ?? overview?.status ?? null;
  const now = live.now || openedAt;
  const { kind } = billingStandingOf(status, now);
  const summary = describe(status, now);
  const plans = overview?.plans ?? [];
  const pickedPlan = plans.find((plan) => plan.id === picked) ?? plans[0];
  const needsToPay = (status?.state === "trial" || status?.state === "ended") && !status.lockedByAdmin;
  const priceChange = status?.state === "paid" || status?.state === "overdue" ? overview?.priceChange : null;

  // Stripe's page, in this tab: it comes back here after.
  const goTo = async (action: "checkout" | "portal") => {
    setBusy(action);
    try {
      const { url } = await ask<{ url: string }>("/api/billing", { companyId, action, ...(action === "checkout" ? { plan: pickedPlan?.id } : {}) });
      window.location.assign(url);
    } catch (error) {
      setBusy("");
      show(messageOf(error));
    }
  };

  let prices: ReactNode = null;
  if (problem) prices = <span className="text-[13px] font-medium" style={{ color: "var(--text-main)" }}>{problem}</span>;
  else if (!overview) prices = <Loader2 size={16} className="animate-spin" style={{ color: "var(--text-muted)" }} aria-label="Loading" />;
  else if (needsToPay && !overview.canSubscribe) prices = <span className="text-[13px] font-medium" style={{ color: "var(--text-main)" }}>You can&apos;t subscribe just yet. Please check back soon.</span>;

  return (
    <div className="grid gap-[18px] max-lg:grid-cols-1">
      {noticeElement}
      <SettingsCard title="Subscription" icon={CreditCard} description="One price for your whole company, however many people are in it.">
        <SettingRow label="Status">
          <StatusChip label={summary.label} color={summary.color} />
          <span className="min-w-0 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>{summary.detail}</span>
        </SettingRow>
        {priceChange ? (
          <SettingRow label="Price change">
            <CalendarClock size={15} className="shrink-0" style={{ color: "var(--text-muted)" }} />
            <span className="min-w-0 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
              {billingTerms(priceChange.to)}, with your first payment on or after {activeDate(priceChange.fromIso)}.
            </span>
          </SettingRow>
        ) : null}
        {prices ? <SettingRow label="Plans">{prices}</SettingRow> : null}
        {!prices && needsToPay && overview && pickedPlan ? (
          <div className="border-t border-[var(--glass-border)] pb-1 pt-4">
            <div role="radiogroup" aria-label="Plan" className={`grid gap-3 ${plans.length > 1 ? "sm:grid-cols-2" : ""} ${plans.length > 4 ? "xl:grid-cols-3" : ""}`}>
              {plans.map((plan) => (
                <PlanOption key={plan.id} plan={plan} note={billingPlanNote(plan, plans)} picked={plan.id === pickedPlan.id} onPick={() => setPicked(plan.id)} />
              ))}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-x-3.5 gap-y-2.5">
              {overview.isOwner ? (
                <button type="button" onClick={() => void goTo("checkout")} disabled={Boolean(busy)} className={primaryClass} style={glassShineStyle("var(--brand)")}>
                  {busy === "checkout" ? <Loader2 size={15} className="animate-spin" /> : <CreditCard size={15} />}
                  Subscribe
                </button>
              ) : null}
              <span className="inline-flex min-w-0 items-center gap-1.5 text-[12.5px] font-medium" style={{ color: "var(--text-muted)" }}>
                {overview.isOwner ? <ShieldCheck size={15} className="shrink-0" /> : null}
                {!overview.isOwner
                  ? "Only your company's owner can subscribe."
                  : firstPaymentAtMs(status, now)
                    ? `Your first payment is on ${activeDate(status?.trialEndsAtIso)}, when your free trial ends. You pay on Stripe's page, and CutSmart never sees your card.`
                    : "You pay on Stripe's page, and CutSmart never sees your card."}
              </span>
            </div>
          </div>
        ) : null}
        {overview?.hasPortal && overview.isOwner && kind !== "free" ? (
          <SettingRow label="Card, invoices and plan" hint="Change your card or plan, download invoices, or cancel.">
            <button type="button" onClick={() => void goTo("portal")} disabled={Boolean(busy)} className={smallButtonClass}>
              {busy === "portal" ? <Loader2 size={14} className="animate-spin" /> : <ExternalLink size={14} />}
              Manage subscription
            </button>
          </SettingRow>
        ) : null}
      </SettingsCard>
    </div>
  );
}
