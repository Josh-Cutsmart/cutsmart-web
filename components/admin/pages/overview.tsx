"use client";

import Link from "next/link";
import { CircleX, Clock, CreditCard, History, Inbox, Lock, TriangleAlert, UserPlus } from "lucide-react";
import { useAdmin } from "@/components/admin/admin-context";
import { useAdminData } from "@/components/admin/admin-data";
import { Avatar, Button, Card, Empty, LinkButton, Loading, PageTitle, Row } from "@/components/admin/admin-ui";
import { count, dayOf, longDay } from "@/components/admin/admin-words";
import { EventList } from "@/components/admin/event-list";
import type { AdminNeed, AdminOverview } from "@/lib/admin-types";
import { billingMoney } from "@/lib/billing";

const URL = "/api/admin/overview";
const NEED_ICONS: Record<AdminNeed["icon"], typeof Inbox> = { report: Inbox, payment: CreditCard, trial: Clock, cancelled: CircleX, locked: Lock };

export function OverviewPage() {
  const { openUser } = useAdmin();
  const { data, error, now } = useAdminData<AdminOverview>(URL);
  if (!data) return <Loading url={URL} error={error} />;
  const stats = [
    ["Companies", data.companies, `${data.newCompanies} new this month`, "/admin/companies", "#2b8ff5"],
    ["Users", data.users, `${data.activeUsers} active this week`, "/admin/users", "#17a394"],
    ["Open reports", data.openReports, `${data.reportsToAnswer} to answer`, "/admin/reports", "#e0503f"],
    ["Paid this month", data.paidThisMonth ? billingMoney(data.paidThisMonth) : "-", `${data.paying} subscribed`, "/admin/billing", "#7c6cf0"],
  ] as const;
  return (
    <>
      <PageTitle title="Overview" detail={longDay(now)} />
      <div className="bo-stats">
        {stats.map(([label, number, detail, href, color]) => (
          <Link key={label} className="bo-stat" href={href} style={{ "--bo-tone": color } as React.CSSProperties}>
            <strong>{number}</strong>
            <span>{label}</span>
            <span className="bo-mute">{detail}</span>
          </Link>
        ))}
      </div>
      <div className="bo-two">
        <div className="bo-stack">
          <Card icon={TriangleAlert} title="Needs you" detail={data.needs.length ? count(data.needs.length, "thing") : ""}>
            {data.needs.length ? (
              data.needs.map((need) => {
                const Icon = NEED_ICONS[need.icon];
                return (
                  <Row key={need.href + need.title} lead={<Icon size={17} color={`var(--bo-${need.tone})`} />} title={need.title} detail={need.detail}>
                    <LinkButton href={need.href}>Open</LinkButton>
                  </Row>
                );
              })
            ) : (
              <Empty>All caught up.</Empty>
            )}
          </Card>
          <Card icon={UserPlus} title="Newest users" right={<LinkButton href="/admin/users">See all</LinkButton>}>
            {data.newestUsers.map((user) => (
              <Row
                key={user.uid}
                lead={<Avatar name={user.name} email={user.email} color={user.color} />}
                title={user.name}
                detail={[user.companyName || "No company yet", user.roleName].filter(Boolean).join(", ")}
              >
                <span className="bo-mute">{dayOf(user.createdAtIso)}</span>
                <Button onClick={(event) => openUser(user, event)}>Open</Button>
              </Row>
            ))}
          </Card>
        </div>
        <Card icon={History} title="Latest activity" right={<LinkButton href="/admin/activity">See all</LinkButton>} plain>
          <EventList events={data.events} now={now} />
        </Card>
      </div>
    </>
  );
}
