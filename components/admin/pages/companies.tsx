"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Building2 } from "lucide-react";
import Link from "next/link";
import { useAdminData } from "@/components/admin/admin-data";
import { Card, Chip, Empty, Find, Loading, PageTitle, Tabs } from "@/components/admin/admin-ui";
import { ago, dayOf, matches, standingWords } from "@/components/admin/admin-words";
import type { AdminCompanyRow } from "@/lib/admin-types";

const URL = "/api/admin/companies";
const SHOWN = [
  ["all", "All"],
  ["subscribed", "Subscribed"],
  ["trial", "Trial"],
  ["attention", "Needs attention"],
  ["free", "Free"],
] as const;

export function CompaniesPage() {
  const router = useRouter();
  const { data, error, now } = useAdminData<{ companies: AdminCompanyRow[] }>(URL);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState<(typeof SHOWN)[number][0]>("all");
  if (!data) return <Loading url={URL} error={error} />;
  const list = data.companies.filter(
    (company) => (shown === "all" || standingWords(company.status, now).group === shown) && matches(query, company.name, company.owner?.name ?? "", company.owner?.email ?? ""),
  );
  return (
    <>
      <PageTitle title="Companies" detail="Everyone using CutSmart" />
      <div className="bo-tools">
        <Find value={query} onChange={setQuery} placeholder="Search companies or owners" />
        <Tabs value={shown} options={SHOWN} onChange={setShown} />
      </div>
      <div className="bo-stack">
        <Card plain>
          {list.length ? (
            <table className="bo-table">
              <thead>
                <tr>
                  <th>Company</th>
                  <th className="bo-desk">Subscription</th>
                  <th className="bo-desk">Active users</th>
                  <th className="bo-desk bo-wide">Projects</th>
                  <th className="bo-desk bo-wide">Created</th>
                  <th>Last active</th>
                </tr>
              </thead>
              <tbody>
                {list.map((company) => {
                  const { label, tone } = standingWords(company.status, now);
                  const href = `/admin/companies/${company.id}`;
                  return (
                    <tr key={company.id} className="is-link" onClick={() => router.push(href)}>
                      <td>
                        <div className="bo-who">
                          <span className="bo-ic">
                            <Building2 size={14} />
                          </span>
                          <div className="bo-who-text">
                            <Link href={href} onClick={(event) => event.stopPropagation()}>
                              {company.name}
                            </Link>
                            <span className="bo-mute">{company.owner?.name ?? "No owner"}</span>
                            <span className="bo-phone">
                              <Chip tone={tone}>{label}</Chip>
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="bo-desk">
                        <Chip tone={tone}>{label}</Chip>
                      </td>
                      <td className="bo-desk bo-num">
                        {company.activeUsers} of {company.users}
                      </td>
                      <td className="bo-desk bo-wide bo-num">{company.projects}</td>
                      <td className="bo-desk bo-wide">{dayOf(company.createdAtIso)}</td>
                      <td>{ago(company.lastActiveIso, now)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <Empty>No companies match that.</Empty>
          )}
        </Card>
      </div>
    </>
  );
}
