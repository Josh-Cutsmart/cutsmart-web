"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { Check, CreditCard, SlidersHorizontal, TriangleAlert } from "lucide-react";
import { useAdmin } from "@/components/admin/admin-context";
import { useAdminData } from "@/components/admin/admin-data";
import { Button, Card, Chip, Empty, LinkButton, Loading, PageTitle, Tabs } from "@/components/admin/admin-ui";
import { ago, count, dayOf, standingWords, type StandingGroup } from "@/components/admin/admin-words";
import { PaymentOptions } from "@/components/admin/payment-options";
import { BILLING, PaymentActions, PaymentResult, useFreeSwitch } from "@/components/admin/payments";
import { GlassSwitch } from "@/components/settings-ui";
import type { AdminBilling, AdminPayments } from "@/lib/admin-types";
import { billingMoney } from "@/lib/billing";

const PAYMENTS = `${BILLING}?payments=1`;
const TABS = [
  ["companies", "Companies"],
  ["payments", "Payments"],
  ["settings", "Settings"],
] as const;

export function BillingPage() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("companies");
  return (
    <>
      <PageTitle title="Billing" detail="Subscriptions, payments and prices for every company">
        <Tabs value={tab} options={TABS} onChange={setTab} />
      </PageTitle>
      {tab === "companies" ? <Subscriptions /> : tab === "payments" ? <Payments /> : <Settings />}
    </>
  );
}

function Subscriptions() {
  const router = useRouter();
  const { busy, isMaster } = useAdmin();
  const setFree = useFreeSwitch();
  const { data, error, now } = useAdminData<AdminBilling>(BILLING);
  if (!data) return <Loading url={BILLING} error={error} />;
  const rows = data.companies.map((company) => ({ company, standing: standingWords(company.status, now) }));
  const under = (group: StandingGroup) => rows.filter((row) => row.standing.group === group).length;
  const stats = [
    ["Subscribed", under("subscribed"), "#16a34a"],
    ["On trial", under("trial"), "#2b8ff5"],
    ["Failed, cancelled or read-only", under("attention"), "#e0503f"],
    ["Free", under("free"), "#7c6cf0"],
  ] as const;
  return (
    <>
      <div className="bo-stats">
        {stats.map(([label, number, color]) => (
          <div key={label} className="bo-stat" style={{ "--bo-tone": color } as React.CSSProperties}>
            <strong>{number}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>
      <Card plain>
        {rows.length ? (
          <table className="bo-table">
            <thead>
              <tr>
                <th>Company</th>
                <th className="bo-desk">Status</th>
                <th className="bo-desk bo-wide">Details</th>
                <th>Free</th>
                <th className="bo-desk" aria-label="Open" />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ company, standing }) => {
                const href = `/admin/companies/${company.id}`;
                return (
                  <tr key={company.id} className="is-link" onClick={() => router.push(href)}>
                    <td>
                      <Link href={href} onClick={(event) => event.stopPropagation()}>
                        {company.name}
                      </Link>
                      <div className="bo-phone">
                        <Chip tone={standing.tone}>{standing.label}</Chip>
                      </div>
                    </td>
                    <td className="bo-desk">
                      <Chip tone={standing.tone}>{standing.label}</Chip>
                    </td>
                    <td className="bo-desk bo-wide bo-mute">{standing.detail}</td>
                    <td onClick={(event) => event.stopPropagation()}>
                      <GlassSwitch
                        size="sm"
                        checked={company.status?.state === "free"}
                        disabled={busy || !isMaster}
                        title={isMaster ? undefined : "Only a master can do this"}
                        onChange={(on) => void setFree(company, on)}
                        ariaLabel={`Free for ${company.name}`}
                      />
                    </td>
                    <td className="bo-desk bo-end">
                      <LinkButton href={href}>Manage</LinkButton>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <Empty>No companies yet.</Empty>
        )}
      </Card>
    </>
  );
}

function Payments() {
  const router = useRouter();
  const { data, error } = useAdminData<AdminPayments>(PAYMENTS);
  if (!data) return <Loading url={PAYMENTS} error={error} />;
  const most = Math.max(1, ...data.months.map((month) => month.amount));
  return (
    <div className="bo-stack">
      <Card icon={CreditCard} title="Paid each month" detail="Less refunds, before Stripe's fees">
        <div className="bo-bars">
          {data.months.map((month) => (
            <div key={month.key}>
              <span className="bo-num">{billingMoney({ amount: month.amount, currency: data.currency })}</span>
              <i style={{ height: `${Math.max(3, (Math.max(0, month.amount) / most) * 56)}%` }} aria-hidden="true" />
              <span className="bo-mute">{month.label}</span>
            </div>
          ))}
        </div>
      </Card>
      <Card plain>
        {data.payments.length ? (
          <table className="bo-table">
            <thead>
              <tr>
                <th className="bo-desk">Date</th>
                <th>Company</th>
                <th>Amount</th>
                <th className="bo-desk">What for</th>
                <th className="bo-desk">Result</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {data.payments.map((payment) => (
                <tr key={payment.id} className="is-link" onClick={() => router.push(`/admin/companies/${payment.companyId}`)}>
                  <td className="bo-desk bo-num">{dayOf(payment.atIso)}</td>
                  <td>
                    {payment.companyName}
                    <div className="bo-phone bo-mute">{dayOf(payment.atIso)}</div>
                  </td>
                  <td className="bo-num">
                    {billingMoney(payment.price)}
                    <div className="bo-phone">
                      <PaymentResult payment={payment} />
                    </div>
                  </td>
                  <td className="bo-desk bo-mute">{payment.what}</td>
                  <td className="bo-desk">
                    <PaymentResult payment={payment} />
                  </td>
                  <td className="bo-end">
                    <PaymentActions payment={payment} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No payments in the last {count(data.months.length, "month")}.</Empty>
        )}
      </Card>
    </div>
  );
}

const Ready = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => (
  <p className="bo-ok">
    {ok ? <Check size={15} color="var(--bo-green)" /> : <TriangleAlert size={15} color="var(--bo-orange)" />}
    {children}
  </p>
);

const REMINDERS = [
  ["remindWeekBefore", "Remind owners a week before their trial ends"],
  ["remindLastDay", "Remind owners on the last day"],
  ["remindOverdue", "Email owners when a payment fails"],
] as const;

function Settings() {
  const { act, ask, busy, isMaster } = useAdmin();
  const { data, error, now } = useAdminData<AdminBilling>(BILLING);
  if (!data) return <Loading url={BILLING} error={error} />;
  const { rules, stripe } = data;
  const off = busy || !isMaster;
  const keyWorks = stripe.mode !== "" && !stripe.keyProblem;
  const canStart = keyWorks && stripe.mode === "live" && stripe.webhook && data.plans.some((plan) => plan.onSale);
  return (
    <div className="bo-stack">
      <PaymentOptions plans={data.plans} notReady={keyWorks ? "" : stripe.keyProblem ? "Stripe's key needs fixing first." : "Add Stripe's key in Vercel first."} />
      <Card icon={SlidersHorizontal} title="Billing settings" detail={isMaster ? "These change it for every company" : "Only a master can change these"}>
        <div className="bo-set">
          <div>
            <p>Stripe</p>
            <p className="bo-mute">Its keys stay in Vercel, never here</p>
          </div>
          <div>
            <Ready ok={keyWorks && stripe.mode === "live"}>{stripe.keyProblem || (stripe.mode === "live" ? "Live key added" : stripe.mode === "test" ? "Test key added, so no real money moves" : "No key added yet")}</Ready>
            <Ready ok={stripe.webhook}>
              {!stripe.webhook ? stripe.webhookProblem || "No webhook secret added yet" : stripe.webhookHeardAtIso ? `Webhook working, last heard ${ago(stripe.webhookHeardAtIso, now)}` : "Webhook secret added, nothing heard yet"}
            </Ready>
          </div>
        </div>
        <Days name="trialDays" label="Free trial" detail="For each new company" saved={rules.trialDays} disabled={off} />
        <Days name="graceDays" label="Before read-only" detail="After a trial ends or a payment fails" saved={rules.graceDays} disabled={off} />
        {REMINDERS.map(([key, label]) => (
          <div key={key} className="bo-set">
            <p>{label}</p>
            <GlassSwitch size="sm" checked={rules[key]} disabled={off} ariaLabel={label} onChange={(on) => void act(BILLING, { action: "rules", [key]: on })} />
          </div>
        ))}
        <div className="bo-set">
          <div>
            <p>Subscriptions</p>
            <p className="bo-mute">On for everyone except Free companies</p>
          </div>
          <div className="bo-inline">
            {data.startedAtIso ? (
              <Chip tone="green">Started {dayOf(data.startedAtIso)}</Chip>
            ) : (
              <>
                <Button
                  look="main"
                  disabled={off || !canStart}
                  onClick={async (event) => {
                    const sure = await ask(
                      {
                        title: "Start subscriptions",
                        message: `${count(data.toStart, "company", "companies")} ${data.toStart === 1 ? "starts its" : "start their"} ${rules.trialDays}-day trial today, and so does every new one from now on. Make any that shouldn't pay free first. This can't be undone.`,
                        confirm: "Start subscriptions",
                      },
                      event,
                    );
                    if (sure) void act(BILLING, { action: "start" });
                  }}
                >
                  Start subscriptions
                </Button>
                <span className="bo-mute">{canStart ? "Not started, so nobody needs to pay yet" : "Needs Stripe's live key, its webhook and a payment option on sale"}</span>
              </>
            )}
          </div>
        </div>
      </Card>
    </div>
  );
}

function Days({ name, label, detail, saved, disabled }: { name: "trialDays" | "graceDays"; label: string; detail: string; saved: number; disabled: boolean }) {
  const { act } = useAdmin();
  // (Null: not being changed, so it's whatever's saved.)
  const [typed, setTyped] = useState<string | null>(null);
  const days = Number(typed);
  const ready = typed !== null && typed.trim() !== "" && Number.isInteger(days) && days !== saved;
  return (
    <form
      className="bo-set"
      onSubmit={async (event) => {
        event.preventDefault();
        if (ready && (await act(BILLING, { action: "rules", [name]: days }))) setTyped(null);
      }}
    >
      <div>
        <p>{label}</p>
        <p className="bo-mute">{detail}</p>
      </div>
      <div className="bo-inline">
        <input className="bo-f cs-glass-field" inputMode="numeric" value={typed ?? saved} onChange={(event) => setTyped(event.target.value.replace(/\D/g, "").slice(0, 3))} aria-label={`${label}, in days`} disabled={disabled} />
        days
        <Button submit disabled={disabled || !ready}>
          Save
        </Button>
      </div>
    </form>
  );
}
