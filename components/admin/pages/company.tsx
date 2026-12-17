"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, Building2, Check, Clock, CreditCard, Download, ExternalLink, History, Lock, Mail, Receipt, Repeat2, SlidersHorizontal, Users } from "lucide-react";
import { useAdmin } from "@/components/admin/admin-context";
import { useAdminData } from "@/components/admin/admin-data";
import { Button, Card, Chip, Empty, Facts, LinkButton, Loading, PageTitle, Row } from "@/components/admin/admin-ui";
import { ago, count, dayOf, standingWords } from "@/components/admin/admin-words";
import { EventList } from "@/components/admin/event-list";
import { BILLING, PaymentActions, PaymentResult, useFreeSwitch } from "@/components/admin/payments";
import { UserTable } from "@/components/admin/pages/users";
import { GlassSwitch } from "@/components/settings-ui";
import { downloadCompanyBackup } from "@/lib/admin-backup";
import type { AdminCompanyDetail } from "@/lib/admin-types";
import { billingMoney, billingStandingOf } from "@/lib/billing";

const COMPANIES = "/api/admin/companies";
const EVENTS_SHOWN = 8;

// One company on one screen: who's in it and what's happened to it on the left; its subscription, its payments and what can be
// done on the right.
export function CompanyPage({ id }: { id: string }) {
  const url = `${COMPANIES}?id=${encodeURIComponent(id)}`;
  const { openUser } = useAdmin();
  const { data, error, now } = useAdminData<AdminCompanyDetail>(url);
  const back = (
    <Link className="ad-back" href="/admin/companies">
      <ArrowLeft size={14} />
      Companies
    </Link>
  );
  if (!data) {
    return (
      <>
        {back}
        <Loading url={url} error={error} />
      </>
    );
  }
  const { company } = data;
  const standing = standingWords(company.status, now);
  return (
    <>
      {back}
      <PageTitle title={company.name} detail={standing.detail}>
        <Chip tone={standing.tone}>{standing.label}</Chip>
      </PageTitle>
      <div className="ad-two">
        <div className="ad-stack">
          <Card icon={Building2} title="Company">
            <Facts
              rows={[
                ["Owner", company.owner?.name ?? "None"],
                ["Created", dayOf(company.createdAtIso)],
                ["Users", `${company.users}, ${company.activeUsers} active this week`],
                ["Last active", ago(company.lastActiveIso, now)],
                ["Projects", company.projects],
                ["Leads", company.leads],
                ["Open reports", data.openReports],
              ]}
            />
          </Card>
          <Card icon={Users} title="People" plain>
            {data.people.length ? <UserTable users={data.people} now={now} onOpen={openUser} /> : <Empty>Nobody&apos;s in it.</Empty>}
          </Card>
          <Card icon={History} title="Activity" right={<LinkButton href={`/admin/activity?company=${encodeURIComponent(company.id)}`}>See all</LinkButton>} plain>
            <EventList events={data.events.slice(0, EVENTS_SHOWN)} now={now} named={false} />
          </Card>
        </div>
        <div className="ad-stack">
          <Subscription data={data} now={now} />
          <Card icon={Receipt} title="Payments">
            {data.payments.length ? (
              data.payments.map((payment) => (
                <Row key={payment.id} title={<span className="ad-num">{billingMoney(payment.price)}</span>} detail={[payment.what.replace(/\.$/, ""), dayOf(payment.atIso)].filter(Boolean).join(", ")}>
                  <PaymentActions payment={payment} />
                  <PaymentResult payment={payment} />
                </Row>
              ))
            ) : (
              <Empty>No payments yet.</Empty>
            )}
          </Card>
          <Actions data={data} now={now} />
        </div>
      </div>
    </>
  );
}

function Subscription({ data, now }: { data: AdminCompanyDetail; now: number }) {
  const { act, ask, busy, isMaster } = useAdmin();
  const setFree = useFreeSwitch();
  const { company, subscribed } = data;
  const { status } = company;
  const companyId = company.id;
  const standing = standingWords(status, now);
  const owes = status?.state === "trial" || status?.state === "ended" || status?.state === "overdue";
  return (
    <Card icon={CreditCard} title="Subscription" detail={standing.detail} right={<Chip tone={standing.tone}>{standing.label}</Chip>}>
      <Row title="Free" detail={isMaster ? "Full access with nothing to pay" : "Only a master can change this"}>
        <GlassSwitch size="sm" checked={status?.state === "free"} disabled={busy || !isMaster} onChange={(on) => void setFree(company, on)} ariaLabel="Free" />
      </Row>
      {!status && !subscribed ? (
        <Row title="Free trial" detail={data.subscriptionsStarted ? "It hasn't had one yet" : "Starts just this company's, before everyone else's"}>
          <Button
            icon={Clock}
            disabled={busy}
            onClick={async (event) => {
              if (await ask({ title: "Start its free trial", message: `${company.name} needs to subscribe by the end of it, or it becomes read-only. Its owner gets the reminders.`, confirm: "Start trial" }, event)) {
                void act(BILLING, { action: "trial", companyId });
              }
            }}
          >
            Start trial
          </Button>
        </Row>
      ) : null}
      {owes && (!subscribed || status?.state === "overdue") ? (
        <Row title="More time" detail="Adds 14 days before they have to pay">
          <Button icon={Clock} disabled={busy} onClick={() => void act(BILLING, { action: "more-time", companyId })}>
            Add 14 days
          </Button>
        </Row>
      ) : null}
      {subscribed ? (
        <Row title="Cancel the subscription" detail={status?.cancelsAtIso ? "It's already ending when the time they've paid for is up" : "Now, or at the end of what they've paid for"}>
          <Button
            look="red"
            disabled={busy}
            onClick={async (event) => {
              const when = await ask(
                {
                  title: "Cancel subscription",
                  message: `${company.name} isn't charged again. Nothing's refunded, though you can do that under Payments.`,
                  choices: [
                    ...(status?.cancelsAtIso ? [] : [{ value: "end", label: "When the time they've paid for is up", detail: "They carry on as usual until then" }]),
                    { value: "now", label: "Right now", detail: "Read-only straight away, unless they have some of their trial left" },
                  ],
                  confirm: "Cancel subscription",
                  back: "Keep it",
                  stop: true,
                },
                event,
              );
              if (when) void act(BILLING, { action: "cancel", companyId, when });
            }}
          >
            Cancel
          </Button>
        </Row>
      ) : null}
      {data.stripeUrl ? (
        <Row title="Open in Stripe" detail="Their card, invoices and receipts">
          <LinkButton icon={ExternalLink} href={data.stripeUrl} outside>
            Stripe
          </LinkButton>
        </Row>
      ) : null}
    </Card>
  );
}

function Actions({ data, now }: { data: AdminCompanyDetail; now: number }) {
  const { act, ask, busy, me, say } = useAdmin();
  const { company, people } = data;
  const companyId = company.id;
  const [backup, setBackup] = useState("");
  const isLocked = billingStandingOf(company.status, now).kind === "locked";
  const others = people.filter((person) => person.uid !== company.owner?.uid && !person.disabled);

  const makeBackup = async () => {
    setBackup("Starting…");
    try {
      const { missedFiles } = await downloadCompanyBackup(company, `${me.name} (CutSmart)`, ({ step, done, total }) => setBackup(total ? `${step}, ${done} of ${total}` : step));
      say(missedFiles ? `Backup saved, without ${count(missedFiles, "file")} that couldn't be read.` : "Backup saved.", missedFiles > 0);
    } catch (error) {
      say(error instanceof Error && error.message ? error.message : "The backup stopped part way. Please try again.", true);
    }
    setBackup("");
  };

  return (
    <Card icon={SlidersHorizontal} title="Actions" detail="Each one is written to the admin log">
      {company.owner?.email ? (
        <Row title="Email the owner" detail={company.owner.email}>
          <LinkButton icon={Mail} href={`mailto:${company.owner.email}`}>
            Email
          </LinkButton>
        </Row>
      ) : null}
      <Row title="Change the owner" detail={others.length ? "To someone else in the company" : "There's nobody else in it"}>
        <Button
          icon={Repeat2}
          disabled={busy || !others.length}
          onClick={async (event) => {
            const uid = await ask(
              {
                title: "Change the owner",
                message: `${company.owner ? `${company.owner.name} becomes an Admin there, and the` : "The"} new owner looks after its billing. Pick who it is.`,
                choices: others.map((person) => ({ value: person.uid, label: person.name, detail: [person.roleName, person.email].filter(Boolean).join(", ") })),
                confirm: "Make them the owner",
              },
              event,
            );
            if (uid) void act(COMPANIES, { action: "owner", companyId, uid });
          }}
        >
          Change
        </Button>
      </Row>
      <Row title="Download a backup" detail={backup || "Everything the company has, in one .zip"}>
        <Button icon={Download} disabled={busy || Boolean(backup)} onClick={() => void makeBackup()}>
          {backup ? "Working…" : "Download"}
        </Button>
      </Row>
      {company.status?.lockedByAdmin ? (
        <Row title="Let them make changes again" detail="An admin made it read-only">
          <Button icon={Check} disabled={busy} onClick={() => void act(COMPANIES, { action: "unlock", companyId })}>
            Unlock
          </Button>
        </Row>
      ) : (
        <Row title="Make it read-only" detail={isLocked ? "It already is, until it's subscribed or given more time" : "They can look, but not change anything"}>
          <Button
            icon={Lock}
            disabled={busy || isLocked}
            onClick={async (event) => {
              if (await ask({ title: "Make it read-only", message: `Everyone at ${company.name} can still open things and download a backup, but not change anything, until an admin unlocks it.`, confirm: "Make read-only", stop: true }, event)) {
                void act(COMPANIES, { action: "lock", companyId });
              }
            }}
          >
            Read-only
          </Button>
        </Row>
      )}
    </Card>
  );
}
