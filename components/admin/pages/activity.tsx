"use client";

import { useState } from "react";
import { useAdminData } from "@/components/admin/admin-data";
import { Card, Find, Loading, PageTitle } from "@/components/admin/admin-ui";
import { matches } from "@/components/admin/admin-words";
import { EventList } from "@/components/admin/event-list";
import { GlassDropdown } from "@/components/glass-dropdown";
import { EVENT_KINDS, type AdminEventRow } from "@/lib/admin-types";

const URL = "/api/admin/activity";

// `company`: opened from one, to show just its own.
export function ActivityPage({ company }: { company: string }) {
  const { data, error, now } = useAdminData<{ events: AdminEventRow[]; companies: Array<{ id: string; name: string }> }>(URL);
  const [query, setQuery] = useState("");
  const [companyId, setCompanyId] = useState(company);
  const [kind, setKind] = useState("");
  if (!data) return <Loading url={URL} error={error} />;
  const list = data.events.filter(
    (event) => (!companyId || event.companyId === companyId) && (!kind || event.kind === kind) && matches(query, event.companyName, event.text, event.detail, event.by),
  );
  const pick = "ad-btn ad-pick";
  return (
    <>
      <PageTitle title="Activity" detail="Payments, subscriptions and other changes to companies" />
      <div className="ad-tools">
        <Find value={query} onChange={setQuery} placeholder="Search activity" />
        <GlassDropdown
          ariaLabel="Company"
          value={companyId}
          options={[{ value: "", label: "All companies" }, ...data.companies.map(({ id, name }) => ({ value: id, label: name }))]}
          onChange={setCompanyId}
          triggerClassName={pick}
        />
        <GlassDropdown ariaLabel="Type" value={kind} options={[{ value: "", label: "All types" }, ...EVENT_KINDS.map((one) => ({ value: one, label: one }))]} onChange={setKind} triggerClassName={pick} />
      </div>
      <Card plain>
        <EventList events={list} now={now} empty={data.events.length ? "Nothing matches that." : "Nothing yet."} />
      </Card>
    </>
  );
}
