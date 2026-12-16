"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, CreditCard, ExternalLink, Loader2, ShieldCheck, Wrench } from "lucide-react";
import { useFloatingNotice } from "@/components/floating-notice";
import { countPillClass, glassFieldClass, GlassSwitch, listRowClass, SettingRow, SettingsCard, smallButtonClass, useGlassConfirm } from "@/components/settings-ui";
import { authorizedFetch } from "@/lib/api-fetch";
import {
  BILLING_INTERVALS,
  BILLING_STARTING_PRICES,
  BILLING_TRIAL_DAYS,
  billingMoney,
  billingStandingOf,
  firstPaymentAtMs,
  type BillingInterval,
  type BillingOverview,
  type BillingPrice,
  type BillingStatus,
} from "@/lib/billing";
import { activeDate } from "@/lib/company-formats";
import { useIsDevUser } from "@/lib/dev-mode";
import { glassShineStyle } from "@/lib/glass-shine";
import { setBillingPageOpen, useBillingStatus } from "@/lib/use-billing-status";

// Company Settings › Billing: where the company's CutSmart subscription is up to, and for its owner, subscribing and (once they
// have) their card, invoices, plan and cancelling — both on Stripe's own pages, so no card is ever typed into CutSmart. Dev users
// have two more cards under it: setting it all up (the prices, and starting it), and every company, with free access on or off
// (app/api/billing/admin).

const PLAN_NAMES: Record<BillingInterval, string> = { month: "Monthly", year: "Yearly" };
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
    const plan = status.interval ? `${PLAN_NAMES[status.interval]} plan. ` : "";
    if (status.cancelsAtIso) return { label: "Cancelled", color: ORANGE, detail: `${plan}Everything works until ${activeDate(status.cancelsAtIso)}, then it's read-only.` };
    if (status.firstPaymentPending) return { label: "Subscribed", color: GREEN, detail: `${plan}Your first payment is on ${activeDate(status.renewsAtIso)}, when your free trial ends.` };
    return { label: "Subscribed", color: GREEN, detail: `${plan}Renews on ${activeDate(status.renewsAtIso)}.` };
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

function PlanOption({ interval, price, note, picked, onPick }: { interval: BillingInterval; price: BillingPrice; note: string; picked: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={picked}
      onClick={onPick}
      className="flex min-w-0 flex-1 items-start gap-3 rounded-[16px] border px-4 py-3.5 text-left transition hover:brightness-[1.02]"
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
        <span className="block text-[13px] font-medium" style={{ color: "var(--text-main)" }}>{PLAN_NAMES[interval]}</span>
        <span className="mt-0.5 block text-[20px] font-semibold leading-tight tabular-nums" style={{ color: "var(--text-main)" }}>
          {billingMoney(price)}
          <span className="text-[12.5px] font-medium" style={{ color: "var(--text-muted)" }}> {price.currency} a {interval}</span>
        </span>
        <span className="mt-1 block text-[12px] font-medium" style={{ color: "var(--text-muted)" }}>{note}</span>
      </span>
    </button>
  );
}

export function BillingSettings({ companyId }: { companyId: string }) {
  const live = useBillingStatus();
  const isDev = useIsDevUser();
  const { show, element: noticeElement } = useFloatingNotice({ durationMs: 6000 });
  const [overview, setOverview] = useState<BillingOverview | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const [picked, setPicked] = useState<BillingInterval>("month");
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
  const month = overview?.prices.month;
  const year = overview?.prices.year;
  const saving = month && year ? month.amount * 12 - year.amount : 0;
  const needsToPay = status?.state === "trial" || status?.state === "ended";

  // Stripe's page, in this tab: it comes back here after.
  const goTo = async (action: "checkout" | "portal") => {
    setBusy(action);
    try {
      const { url } = await ask<{ url: string }>("/api/billing", { companyId, action, ...(action === "checkout" ? { interval: picked } : {}) });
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
        {prices ? <SettingRow label="Plans">{prices}</SettingRow> : null}
        {!prices && needsToPay && overview && month && year ? (
          <div className="border-t border-[var(--glass-border)] pb-1 pt-4">
            <div role="radiogroup" aria-label="Plan" className="flex flex-col gap-3 sm:flex-row">
              <PlanOption interval="month" price={month} note="Cancel any time" picked={picked === "month"} onPick={() => setPicked("month")} />
              <PlanOption
                interval="year"
                price={year}
                note={saving > 0 ? `Saves ${billingMoney({ amount: saving, currency: year.currency })} a year` : "Paid once a year"}
                picked={picked === "year"}
                onPick={() => setPicked("year")}
              />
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
      {isDev ? <EveryonesBilling now={now} /> : null}
    </div>
  );
}

// ---- Dev users

type Everyone = {
  companies: Array<{ id: string; name: string; status: BillingStatus | null; startsTrial: boolean }>;
  prices: Partial<Record<BillingInterval, BillingPrice>>;
  startedAtIso: string;
  stripe: { mode: "test" | "live" | ""; webhook: boolean };
};

function Step({ done, children }: { done: boolean; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
      <span
        className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full"
        style={done ? { backgroundColor: GREEN, color: "#FFFFFF" } : { border: "1.5px solid var(--text-muted)", color: "transparent" }}
      >
        <Check size={12} strokeWidth={3} />
      </span>
      {children}
    </li>
  );
}

function EveryonesBilling({ now }: { now: number }) {
  const [everyone, setEveryone] = useState<Everyone | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const [typed, setTyped] = useState<Partial<Record<BillingInterval, string>>>({});
  const [search, setSearch] = useState("");
  const { show, element: noticeElement } = useFloatingNotice({ durationMs: 6000 });
  const { ask: confirm, element: confirmElement } = useGlassConfirm();

  useEffect(() => {
    let left = false;
    ask<Everyone>("/api/billing/admin")
      .then((next) => {
        if (!left) setEveryone(next);
      })
      .catch((error) => {
        if (!left) setProblem(messageOf(error));
      });
    return () => {
      left = true;
    };
  }, []);

  if (!everyone) {
    return (
      <SettingsCard title="All companies" icon={Wrench} badge="Dev">
        {problem ? (
          <p className="text-[13px] font-medium" style={{ color: "var(--text-main)" }}>{problem}</p>
        ) : (
          <Loader2 size={16} className="animate-spin" style={{ color: "var(--text-muted)" }} aria-label="Loading" />
        )}
      </SettingsCard>
    );
  }

  const change = async (key: string, body: Record<string, unknown>, done: string): Promise<boolean> => {
    setBusy(key);
    try {
      setEveryone(await ask<Everyone>("/api/billing/admin", body));
      setBusy("");
      show(done, <Check size={15} />);
      return true;
    } catch (error) {
      setBusy("");
      show(messageOf(error));
      return false;
    }
  };

  const { companies, prices, startedAtIso, stripe } = everyone;
  const priced = Boolean(prices.month && prices.year);
  const ready = stripe.mode === "live" && stripe.webhook && priced;
  const priceText = (interval: BillingInterval) => typed[interval] ?? String(prices[interval]?.amount ?? BILLING_STARTING_PRICES[interval]);
  const pricesChanged = BILLING_INTERVALS.some((interval) => Number(priceText(interval)) !== prices[interval]?.amount);
  const toStart = companies.filter((company) => company.startsTrial).length;
  const wanted = search.trim().toLowerCase();
  const listed = wanted ? companies.filter((company) => company.name.toLowerCase().includes(wanted)) : companies;

  const savePrices = async () => {
    const saved = await change("prices", { action: "prices", month: Number(priceText("month")), year: Number(priceText("year")) }, "Prices saved.");
    if (saved) setTyped({});
  };
  const start = async (event: React.MouseEvent<HTMLElement>) => {
    const sure = await confirm(
      {
        title: "Start subscriptions?",
        message: `${toStart} ${toStart === 1 ? "company starts its" : "companies start their"} ${BILLING_TRIAL_DAYS}-day free trial now, and so does each new one from here on. Companies with free access aren't affected. You can't undo this here.`,
        confirmLabel: "Start",
      },
      event,
    );
    if (sure) await change("start", { action: "start" }, "Subscriptions have started.");
  };

  let keyStep = "Add the secret key as STRIPE_SECRET_KEY";
  if (stripe.mode === "test") keyStep = "Secret key added (test mode, so no real payments)";
  else if (stripe.mode === "live") keyStep = "Secret key added (live)";

  return (
    <>
      {noticeElement}
      {confirmElement}
      <SettingsCard title="Setup" icon={Wrench} badge="Dev" description="Only you see this and the list below.">
        <SettingRow label="Stripe" align="start" hint="Its keys go in Vercel, under Environment Variables.">
          <ul className="grid gap-2">
            <Step done={Boolean(stripe.mode)}>{keyStep}</Step>
            <Step done={stripe.webhook}>{stripe.webhook ? "Webhook secret added" : "Add the webhook secret as STRIPE_WEBHOOK_SECRET"}</Step>
            <Step done={priced}>{priced ? "Prices saved" : "Save the prices below"}</Step>
          </ul>
        </SettingRow>
        <SettingRow label="Prices" hint="For new subscriptions. Companies already subscribed keep the price they signed up at.">
          {BILLING_INTERVALS.map((interval) => (
            <label key={interval} className="flex items-center gap-2 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
              <span className="relative block w-[104px]">
                <input
                  inputMode="decimal"
                  value={priceText(interval)}
                  onChange={(event) => setTyped((prev) => ({ ...prev, [interval]: event.target.value }))}
                  className={`${glassFieldClass} pl-6`}
                  aria-label={`${PLAN_NAMES[interval]} price`}
                />
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true">$</span>
              </span>
              a {interval}
            </label>
          ))}
          <button type="button" onClick={() => void savePrices()} disabled={Boolean(busy) || !stripe.mode || (priced && !pricesChanged)} className={smallButtonClass}>
            {busy === "prices" ? <Loader2 size={14} className="animate-spin" /> : null}
            Save prices
          </button>
        </SettingRow>
        <SettingRow
          label="Subscriptions"
          hint={startedAtIso ? undefined : `Until you start them, nobody can pay and nothing is limited. Starting gives every company without free access a ${BILLING_TRIAL_DAYS}-day trial from that day.`}
        >
          {startedAtIso ? (
            <span className="text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
              Started {activeDate(startedAtIso)}. New companies get a {BILLING_TRIAL_DAYS}-day trial.
            </span>
          ) : (
            <>
              <button type="button" onClick={(event) => void start(event)} disabled={Boolean(busy) || !ready} className={primaryClass} style={glassShineStyle("var(--brand)")}>
                {busy === "start" ? <Loader2 size={15} className="animate-spin" /> : null}
                Start subscriptions
              </button>
              {ready ? null : (
                <span className="text-[12.5px] font-medium" style={{ color: "var(--text-muted)" }}>
                  {stripe.mode === "test" ? "Needs Stripe's live key." : "Finish setting up Stripe first."}
                </span>
              )}
            </>
          )}
        </SettingRow>
      </SettingsCard>
      <SettingsCard
        title="All companies"
        icon={Wrench}
        badge="Dev"
        description="Turn on Free to give a company everything with nothing to pay, for as long as it's on."
        headerRight={<span className={countPillClass}>{companies.length}</span>}
      >
        {companies.length > 8 ? (
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search companies"
            aria-label="Search companies"
            className={`${glassFieldClass} mb-3 sm:max-w-[300px]`}
          />
        ) : null}
        <div className="grid gap-2">
          {listed.map((company) => {
            const { label, color, detail } = describe(company.status, now);
            const free = company.status?.state === "free";
            return (
              <div key={company.id} className={`${listRowClass} flex-wrap`}>
                <div className="min-w-0 flex-1 basis-[200px]">
                  <p className="truncate text-[13px] font-medium" style={{ color: "var(--text-main)" }}>{company.name}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]" style={{ color: "var(--text-muted)" }}>
                    <StatusChip label={label} color={color} />
                    {company.status && !free ? detail : null}
                  </p>
                </div>
                {!company.status ? (
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => void change(`trial:${company.id}`, { action: "trial", companyId: company.id }, `${company.name}'s trial has started.`)}
                    className={smallButtonClass}
                    title="Start just this company's trial, to try paying out on it"
                  >
                    {busy === `trial:${company.id}` ? <Loader2 size={14} className="animate-spin" /> : null}
                    Start trial
                  </button>
                ) : null}
                <span className="flex shrink-0 items-center gap-2 text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
                  Free
                  <GlassSwitch
                    checked={free}
                    disabled={Boolean(busy)}
                    ariaLabel={`Free access for ${company.name}`}
                    onChange={(on) =>
                      void change(`free:${company.id}`, { action: "free", companyId: company.id, on }, on ? `${company.name} has free access.` : `${company.name} no longer has free access.`)
                    }
                  />
                </span>
              </div>
            );
          })}
          {listed.length ? null : <p className="text-[13px] font-medium" style={{ color: "var(--text-muted)" }}>No companies match.</p>}
        </div>
      </SettingsCard>
    </>
  );
}
