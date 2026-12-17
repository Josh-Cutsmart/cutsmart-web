"use client";

import { useState } from "react";
import { CalendarClock, Plus, Tags } from "lucide-react";
import { useAdmin } from "@/components/admin/admin-context";
import { useAdminData } from "@/components/admin/admin-data";
import { Button, Card, Empty, Pop, Row } from "@/components/admin/admin-ui";
import { count } from "@/components/admin/admin-words";
import { BILLING } from "@/components/admin/payments";
import { GlassDropdown } from "@/components/glass-dropdown";
import { GlassSwitch } from "@/components/settings-ui";
import type { AdminBilling, AdminPlan } from "@/lib/admin-types";
import {
  BILLING_CURRENCY,
  BILLING_FIRST_PLANS,
  BILLING_LEAST_NOTICE_DAYS,
  BILLING_PRICE_CHANGE_ENDING,
  BILLING_UNITS,
  BILLING_USUAL_NOTICE_DAYS,
  billingMoney,
  billingTerms,
  type BillingUnit,
} from "@/lib/billing";
import { dayKey, fullDay, shortDay, startOfDay } from "@/lib/billing-days";
import { notificationText } from "@/lib/notification-messages";
import { captureGlassModalOrigin, type GlassModalOrigin } from "@/lib/use-glass-modal-pop-origin";

// What companies can pay: as many options as a master makes. Changing what one costs is for new subscribers only, or for everyone
// on it from a day they're emailed about first (lib/billing-price-change-server.ts).

const DAY_MS = 24 * 60 * 60 * 1000;

// `notReady`: why Stripe can't be used yet ("" when it can).
export function PaymentOptions({ plans, notReady }: { plans: AdminPlan[]; notReady: string }) {
  const { act, ask, busy, isMaster } = useAdmin();
  const [editing, setEditing] = useState<{ plan: AdminPlan | null; origin: GlassModalOrigin; key: number } | null>(null);
  const [open, setOpen] = useState(false);
  const off = busy || !isMaster;
  const edit = (plan: AdminPlan | null, event: React.MouseEvent<HTMLElement>) => {
    const origin = captureGlassModalOrigin(event);
    setEditing((before) => ({ plan, origin, key: (before?.key ?? 0) + 1 }));
    setOpen(true);
  };
  return (
    <Card
      icon={Tags}
      title="Payment options"
      detail={isMaster ? "What companies pick from when they subscribe" : "Only a master can change these"}
      right={
        isMaster ? (
          <Button icon={Plus} look="main" disabled={busy || Boolean(notReady)} onClick={(event) => edit(null, event)}>
            Add option
          </Button>
        ) : null
      }
    >
      {plans.length ? (
        plans.map((plan) => (
          <div key={plan.id} className="bo-set bo-plan">
            <div className="bo-grow">
              <p>
                {plan.name}, <span className="bo-num">{billingTerms(plan)}</span>
              </p>
              <p className="bo-mute">
                {[plan.companies ? count(plan.companies, "company", "companies") : "Nobody on it yet", plan.onEarlierPrice ? `${plan.onEarlierPrice} on an earlier price` : "", plan.note].filter(Boolean).join(", ")}
              </p>
            </div>
            <div className="bo-inline">
              <GlassSwitch size="sm" checked={plan.onSale} disabled={off} ariaLabel={`${plan.name} on sale`} onChange={(on) => void act(BILLING, { action: "plan-sale", id: plan.id, on })} />
              <span className="bo-mute">{plan.onSale ? "On sale" : "Off sale"}</span>
              <Button disabled={off} onClick={(event) => edit(plan, event)}>
                Edit
              </Button>
              <Button
                look="red"
                disabled={off || Boolean(plan.change)}
                onClick={async (event) => {
                  const sure = await ask(
                    {
                      title: "Remove this option",
                      message: plan.companies
                        ? `Nobody new can pick ${plan.name}. The ${count(plan.companies, "company", "companies")} on it ${plan.companies === 1 ? "carries" : "carry"} on paying what ${plan.companies === 1 ? "it does" : "they do"} now.`
                        : `Nobody can pick ${plan.name} any more.`,
                      confirm: "Remove",
                      stop: true,
                    },
                    event,
                  );
                  if (sure) void act(BILLING, { action: "plan-remove", id: plan.id });
                }}
              >
                Remove
              </Button>
            </div>
            {plan.change ? <PlanChange plan={plan} change={plan.change} /> : null}
          </div>
        ))
      ) : (
        <Empty>{notReady || "None yet. Companies can't subscribe until there's one."}</Empty>
      )}
      {editing ? (
        <Pop open={open} origin={editing.origin} onClose={() => setOpen(false)} title={editing.plan ? `Edit ${editing.plan.name}` : "Add a payment option"} width={460}>
          <PlanEditor key={editing.key} plan={editing.plan} isFirst={!plans.length} onDone={() => setOpen(false)} />
        </Pop>
      ) : null}
    </Card>
  );
}

// Its price is set to change.
function PlanChange({ plan, change }: { plan: AdminPlan; change: NonNullable<AdminPlan["change"]> }) {
  const { act, ask, busy, isMaster } = useAdmin();
  const { now } = useAdminData<AdminBilling>(BILLING);
  // (From the day before, companies are being moved to it.)
  const tooLate = now >= Date.parse(change.fromIso) - DAY_MS;
  const to = billingTerms({ ...plan, amount: change.amount });
  return (
    <div className="bo-note bo-plan-change">
      <Row lead={<CalendarClock size={16} color="var(--bo-orange)" />} title={`Goes to ${to} on ${shortDay(change.fromIso)}, for everyone on it`} detail={tooLate ? "Companies are being moved to it now" : `Set by ${change.byName}. Their owners have been told`}>
        {tooLate ? null : (
          <Button
            disabled={busy || !isMaster}
            onClick={async (event) => {
              const sure = await ask(
                { title: "Cancel the price change", message: `${plan.name} stays at ${billingTerms(plan)}, and every owner who was told about the change is emailed that it isn't happening.`, confirm: "Cancel the change", back: "Keep it", stop: true },
                event,
              );
              if (sure) void act(BILLING, { action: "plan-price-cancel", id: plan.id });
            }}
          >
            Cancel the change
          </Button>
        )}
      </Row>
    </div>
  );
}

function PlanEditor({ plan, isFirst, onDone }: { plan: AdminPlan | null; isFirst: boolean; onDone: () => void }) {
  const { act, busy } = useAdmin();
  const { now } = useAdminData<AdminBilling>(BILLING);
  // (The very first one: what's suggested.)
  const start = plan ?? (isFirst ? BILLING_FIRST_PLANS[0] : { name: "", amount: 0, unit: "month" as BillingUnit, count: 1, note: "" });
  const [name, setName] = useState(start.name);
  const [price, setPrice] = useState(start.amount ? String(start.amount) : "");
  const [times, setTimes] = useState(String(start.count));
  const [unit, setUnit] = useState<BillingUnit>(start.unit);
  const [note, setNote] = useState(start.note);
  const [who, setWho] = useState<"" | "new" | "everyone">("");
  const [day, setDay] = useState(dayKey(now + BILLING_USUAL_NOTICE_DAYS * DAY_MS));
  const [message, setMessage] = useState("");

  const amount = Number(price);
  const every = Number(times);
  const priced = price.trim() !== "" && amount >= 1;
  const waiting = Boolean(plan?.change);
  const newPeriod = Boolean(plan) && (unit !== plan!.unit || every !== plan!.count);
  const newPrice = Boolean(plan) && priced && amount !== plan!.amount;
  // Only with companies on it who'd pay something different is there anything to pick. (How often it's paid can't be changed for
  // companies on it: Stripe would charge them there and then.)
  const canMoveAll = plan !== null && !waiting && priced && plan.companies > 0 && !newPeriod && (newPrice || plan.onEarlierPrice > 0);
  const everyone = canMoveAll && who === "everyone";
  const from = startOfDay(day);
  const earliest = dayKey(now + BILLING_LEAST_NOTICE_DAYS * DAY_MS);
  const latest = dayKey(now + 365 * DAY_MS);
  const dayIsFine = from !== null && day >= earliest && day <= latest;
  const renamed = plan !== null && (name.trim() !== plan.name || note.trim() !== plan.note);
  const ready =
    name.trim() !== "" &&
    priced &&
    Number.isInteger(every) &&
    every >= 1 &&
    (plan === null || renamed || newPrice || newPeriod || everyone) &&
    (!canMoveAll || !newPrice || who !== "") &&
    (!everyone || dayIsFine);

  const save = async () => {
    const terms = { name, unit, count: every, note };
    if (everyone && plan) {
      if (renamed && !(await act(BILLING, { action: "plan", id: plan.id, ...terms, amount: plan.amount }))) return;
      if (await act(BILLING, { action: "plan-price", id: plan.id, amount, from: day, message })) onDone();
    } else if (await act(BILLING, { action: "plan", ...(plan ? { id: plan.id } : {}), ...terms, amount })) onDone();
  };

  const preview =
    everyone && plan && from
      ? notificationText("billing.price_change", {
          company: "their company",
          plan: name.trim() || plan.name,
          old_price: newPrice ? billingTerms(plan) : "what they pay now",
          new_price: billingTerms({ ...plan, amount }),
          date: fullDay(from.toISOString()),
        })
      : null;

  return (
    <form
      className="bo-stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !busy) void save();
      }}
    >
      <label className="bo-field">
        <span className="bo-mute">Name</span>
        <input className="bo-f cs-glass-field" value={name} onChange={(event) => setName(event.target.value)} maxLength={40} placeholder="Quarterly" />
      </label>
      <div className="bo-field">
        <span className="bo-mute">Price ({BILLING_CURRENCY})</span>
        <div className="bo-inline">
          $
          <input className="bo-f cs-glass-field" inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value.replace(/[^\d.]/g, ""))} aria-label="Price" disabled={waiting} />
          every
          <input className="bo-f cs-glass-field" style={{ width: 48 }} inputMode="numeric" value={times} onChange={(event) => setTimes(event.target.value.replace(/\D/g, "").slice(0, 3))} aria-label="How many" disabled={waiting} />
          <GlassDropdown ariaLabel="Weeks, months or years" value={unit} options={BILLING_UNITS.map((value) => ({ value, label: every === 1 ? value : `${value}s` }))} onChange={(value) => setUnit(value as BillingUnit)} triggerClassName="bo-btn" menuMinWidth={110} disabled={waiting} />
        </div>
      </div>
      <label className="bo-field">
        <span className="bo-mute">Note under it (optional)</span>
        <input className="bo-f cs-glass-field" value={note} onChange={(event) => setNote(event.target.value)} maxLength={80} placeholder="Best value" />
      </label>
      {waiting ? <p className="bo-note">Its price is already set to change. Cancel that first to set a different one.</p> : null}
      {plan && plan.companies > 0 && newPeriod ? (
        <p className="bo-note">
          How often it&apos;s paid only changes for new subscribers. {count(plan.companies, "company", "companies")} already on it {plan.companies === 1 ? "carries" : "carry"} on as {plan.companies === 1 ? "it is" : "they are"}.
        </p>
      ) : null}
      {canMoveAll ? (
        <div className="bo-field">
          <span className="bo-mute">{newPrice ? "Who pays the new price?" : `${count(plan.onEarlierPrice, "company", "companies")} on it ${plan.onEarlierPrice === 1 ? "pays" : "pay"} an earlier price`}</span>
          <div role="radiogroup" aria-label="Who pays the new price?" className="bo-stack" style={{ gap: 6 }}>
            <button type="button" role="radio" aria-checked={who === "new"} className="bo-choice" onClick={() => setWho("new")}>
              <span>
                {newPrice ? "New subscribers only" : "Leave them on it"}
                <span className="bo-mute" style={{ display: "block" }}>Companies already on it keep paying what they do now</span>
              </span>
            </button>
            <button type="button" role="radio" aria-checked={who === "everyone"} className="bo-choice" onClick={() => setWho("everyone")}>
              <span>
                Everyone on it, from a date
                <span className="bo-mute" style={{ display: "block" }}>Their owners are emailed now. Each company pays {billingMoney({ amount, currency: plan.currency })} from its first payment on or after that day</span>
              </span>
            </button>
          </div>
        </div>
      ) : null}
      {preview ? (
        <>
          <label className="bo-field">
            <span className="bo-mute">The day it changes, at least {BILLING_LEAST_NOTICE_DAYS} days away</span>
            <input className="bo-f cs-glass-field" type="date" value={day} min={earliest} max={latest} onChange={(event) => setDay(event.target.value)} />
          </label>
          {dayIsFine ? null : <p style={{ color: "var(--bo-red)" }}>Pick a day between {shortDay(now + BILLING_LEAST_NOTICE_DAYS * DAY_MS)} and {shortDay(now + 365 * DAY_MS)}.</p>}
          <label className="bo-field">
            <span className="bo-mute">Anything to add (optional)</span>
            <textarea className="bo-f cs-glass-field" value={message} onChange={(event) => setMessage(event.target.value)} maxLength={1000} placeholder="Why it's changing" />
          </label>
          <div className="bo-field">
            <span className="bo-mute">The email each owner gets</span>
            <div className="bo-note bo-stack" style={{ gap: 6 }}>
              <p style={{ fontWeight: 600 }}>{preview.title}</p>
              <p>{preview.message}</p>
              {message.trim() ? <p className="bo-words">{message.trim()}</p> : null}
              <p>{BILLING_PRICE_CHANGE_ENDING}</p>
            </div>
          </div>
        </>
      ) : null}
      <div className="bo-acts" style={{ justifyContent: "flex-end", marginTop: 2 }}>
        <Button onClick={onDone}>Cancel</Button>
        <Button submit look="main" disabled={busy || !ready}>
          {everyone ? "Email the owners and set it" : plan ? "Save" : "Add it"}
        </Button>
      </div>
      {plan === null ? <p className="bo-mute">It&apos;s on sale as soon as it&apos;s added.</p> : null}
    </form>
  );
}
