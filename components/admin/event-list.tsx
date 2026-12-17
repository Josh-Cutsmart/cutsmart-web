"use client";

import Link from "next/link";
import { Building2, Clock, CreditCard, Repeat2, TriangleAlert } from "lucide-react";
import { Chip, Empty, toneStyle } from "@/components/admin/admin-ui";
import { dayHeading, timeOf, type Tone } from "@/components/admin/admin-words";
import type { AdminEventKind, AdminEventRow } from "@/lib/admin-types";

const KINDS: Record<AdminEventKind, { icon: typeof Clock; tone: Tone }> = {
  Payment: { icon: CreditCard, tone: "green" },
  Subscription: { icon: Repeat2, tone: "blue" },
  Trial: { icon: Clock, tone: "purple" },
  Company: { icon: Building2, tone: "" },
};
// (Not a person: not worth saying.)
const NOBODY = ["", "CutSmart", "Stripe"];

// What's happened to companies, newest first, under the day it was. `named`: with which company.
export function EventList({ events, now, named = true, empty = "Nothing yet." }: { events: AdminEventRow[]; now: number; named?: boolean; empty?: string }) {
  if (!events.length) return <Empty>{empty}</Empty>;
  const days = events.map((event) => dayHeading(event.atIso, now));
  return (
    <div>
      {events.map((event, index) => {
        const { icon, tone: usual } = KINDS[event.kind];
        const Icon = event.bad ? TriangleAlert : icon;
        const tone = event.bad ? "red" : usual;
        const more = [event.detail, NOBODY.includes(event.by) ? "" : `by ${event.by}`].filter(Boolean).join(", ");
        return (
          <div key={event.id}>
            {days[index] === days[index - 1] ? null : <p className="bo-day">{days[index]}</p>}
            <div className="bo-event">
              <span className="bo-time bo-mute bo-num">{timeOf(event.atIso)}</span>
              <span className="bo-ic" style={toneStyle(tone)}>
                <Icon size={14} />
              </span>
              <div className="bo-grow">
                <p>
                  {named ? (
                    <>
                      <Link className="bo-link" href={`/admin/companies/${event.companyId}`}>
                        {event.companyName}
                      </Link>{" "}
                      {event.text}
                    </>
                  ) : (
                    event.text.charAt(0).toUpperCase() + event.text.slice(1)
                  )}
                </p>
                {more ? <p className="bo-mute">{more}</p> : null}
              </div>
              <Chip tone={tone}>{event.kind}</Chip>
            </div>
          </div>
        );
      })}
    </div>
  );
}
