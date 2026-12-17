"use client";

import { useAdmin } from "@/components/admin/admin-context";
import { useAdminData } from "@/components/admin/admin-data";
import { Button, Chip } from "@/components/admin/admin-ui";
import type { AdminBilling, AdminPaymentRow } from "@/lib/admin-types";
import { billingMoney, type BillingStatus } from "@/lib/billing";
import { possessive } from "@/lib/possessive";

// What's done to a payment, or to whether a company pays at all: the same on the company's page and in Billing.

export const BILLING = "/api/admin/billing";

export function PaymentResult({ payment }: { payment: AdminPaymentRow }) {
  if (payment.result === "failed") return <Chip tone="red">Failed</Chip>;
  if (payment.result === "refunded") return <Chip>Refunded</Chip>;
  return payment.refunded ? <Chip>{billingMoney({ ...payment.price, amount: payment.refunded })} refunded</Chip> : <Chip tone="green">Paid</Chip>;
}

export function PaymentActions({ payment }: { payment: AdminPaymentRow }) {
  const { act, ask, busy } = useAdmin();
  if (payment.canRefund) {
    const money = billingMoney({ ...payment.price, amount: payment.price.amount - payment.refunded });
    return (
      <Button
        disabled={busy}
        onClick={async (event) => {
          const sure = await ask(
            { title: "Refund this payment", message: `Stripe sends ${money} back to ${possessive(payment.companyName)} card. This can't be undone. Their subscription carries on, unless you cancel it too.`, confirm: `Refund ${money}`, stop: true },
            event,
          );
          if (sure) void act(BILLING, { action: "refund", id: payment.id });
        }}
      >
        Refund
      </Button>
    );
  }
  if (payment.canRetry) {
    return (
      <Button
        disabled={busy}
        onClick={async (event) => {
          if (await ask({ title: "Try their card again", message: `Stripe tries to take ${billingMoney(payment.price)} from ${possessive(payment.companyName)} card now.`, confirm: "Try again" }, event)) {
            void act(BILLING, { action: "retry", companyId: payment.companyId });
          }
        }}
      >
        Try again
      </Button>
    );
  }
  return null;
}

// Free, or not any more (a master's switch), asking first.
export function useFreeSwitch(): (company: { id: string; name: string; status: BillingStatus | null }, on: boolean) => Promise<void> {
  const { act, ask } = useAdmin();
  const { data } = useAdminData<AdminBilling>(BILLING);
  return async (company, on) => {
    const { status } = company;
    const paying = status?.state === "paid" || status?.state === "overdue";
    const after = data && !data.startedAtIso ? "Nothing changes for them until subscriptions start." : `They start a ${data?.rules.trialDays ?? 30}-day trial today, and need to subscribe after it.`;
    const sure = await ask(
      on
        ? {
            title: "Make it free",
            message: paying
              ? `${possessive(company.name)} subscription is cancelled in Stripe now, so it isn't charged again. It keeps full access, with nothing to pay.`
              : `${company.name} gets full access with nothing to pay, for as long as this is on.`,
            confirm: "Make it free",
          }
        : { title: "Turn off Free", message: `${company.name} isn't free any more. ${after}`, confirm: "Turn off Free", stop: true },
    );
    if (sure) void act(BILLING, { action: "free", companyId: company.id, on });
  };
}
