"use client";

import { useRef, useState } from "react";
import { Building2, Check, Mail, UserRound } from "lucide-react";
import { useAdmin } from "@/components/admin/admin-context";
import { useAdminData } from "@/components/admin/admin-data";
import { Button, Card, Chip, Empty, Facts, Find, LinkButton, Loading, PageTitle, Tabs } from "@/components/admin/admin-ui";
import { ago, matches, REPORT_KINDS, REPORT_STATUSES } from "@/components/admin/admin-words";
import type { AdminReportMessage, AdminReportRow } from "@/lib/admin-types";
import type { ReportStatus } from "@/lib/app-reports";

const URL = "/api/admin/reports";
const SHOWN = [
  ["open", "Open"],
  ["done", "Done"],
  ["all", "All"],
] as const;

// `find`: someone's reports, opened from their account (their id). `open`: one of them, from a notification.
export function ReportsPage({ find, open }: { find: string; open: string }) {
  const { data, error, now } = useAdminData<{ reports: AdminReportRow[] }>(URL);
  const [query, setQuery] = useState("");
  const [from, setFrom] = useState(find);
  const [shown, setShown] = useState<(typeof SHOWN)[number][0]>(find || open ? "all" : "open");
  const [pickedId, setPickedId] = useState(open);
  const detailsRef = useRef<HTMLDivElement>(null);
  const pick = (id: string) => {
    setPickedId(id);
    // (Where it's under the list instead of beside it, as admin.css: gone to.)
    if (window.matchMedia("(max-width: 1080px)").matches) requestAnimationFrame(() => detailsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  if (!data) return <Loading url={URL} error={error} />;

  const sender = from ? data.reports.find((report) => report.from.uid === from)?.from.name ?? "this person" : "";
  const list = data.reports.filter(
    (report) =>
      (!from || report.from.uid === from) &&
      (shown === "all" || (shown === "done") === (report.status === "done")) &&
      matches(query, report.subject, report.body, report.from.name, report.from.email, report.companyName),
  );
  // (The one that's open stays open once it's marked done, until another's picked.)
  const picked = data.reports.find((report) => report.id === pickedId) ?? list[0];
  return (
    <>
      <PageTitle title="Reports" detail="Problems and ideas people send from inside CutSmart" />
      <div className="bo-tools">
        <Find value={query} onChange={setQuery} placeholder="Search reports" />
        {from ? <Button onClick={() => setFrom("")}>Only from {sender}. Show everyone&apos;s</Button> : null}
        <Tabs value={shown} options={SHOWN} onChange={setShown} />
      </div>
      <div className="bo-split">
        <Card plain>
          {list.length ? (
            list.map((report) => (
              <button key={report.id} type="button" className="bo-report" aria-current={picked?.id === report.id} onClick={() => pick(report.id)}>
                <span>
                  <span className="bo-acts">
                    <Chip tone={REPORT_KINDS[report.kind].tone}>{REPORT_KINDS[report.kind].label}</Chip>
                    {report.newReply ? <Chip tone="purple">New reply</Chip> : null}
                  </span>
                  <span className="bo-mute">{ago(report.createdAtIso, now)}</span>
                </span>
                <span>{report.subject}</span>
                <span className="bo-mute">
                  {[report.from.name, report.companyName].filter(Boolean).join(" at ")}
                  {report.status === "progress" ? ", in progress" : ""}
                </span>
              </button>
            ))
          ) : (
            <Empty>{shown === "open" && !query && !from ? "No open reports." : "No reports here."}</Empty>
          )}
        </Card>
        {picked ? (
          <div ref={detailsRef} style={{ scrollMarginTop: 10 }}>
            <ReportDetails key={picked.id} report={picked} now={now} />
          </div>
        ) : null}
      </div>
    </>
  );
}

function changeWords(message: AdminReportMessage, status: ReportStatus): string {
  if (status === "progress") return `${message.byName} started on it`;
  if (status === "done") return `${message.byName} marked it as done`;
  return message.fromThem ? `${message.byName} opened it again` : `${message.byName} marked it as new`;
}

function ReportDetails({ report, now }: { report: AdminReportRow; now: number }) {
  const { act, busy, openUser } = useAdmin();
  const [words, setWords] = useState("");
  const answer = async (action: "reply" | "note") => {
    if (await act(URL, { action, id: report.id, text: words }, true)) setWords("");
  };
  const { label, tone } = REPORT_STATUSES[report.status];
  return (
    <Card>
      <div className="bo-acts" style={{ padding: "10px 0 7px" }}>
        <Chip tone={REPORT_KINDS[report.kind].tone}>{REPORT_KINDS[report.kind].label}</Chip>
        <Chip tone={tone}>{label}</Chip>
      </div>
      <h1>{report.subject}</h1>
      {report.body ? <p className="bo-words" style={{ margin: "7px 0" }}>{report.body}</p> : null}
      <div style={{ margin: "9px 0", borderBlock: "1px solid var(--bo-line)", paddingTop: 4 }}>
        <Facts
          rows={[
            ["From", report.from.name || "Not known"],
            ["Company", report.companyName || "None"],
            ["Sent", ago(report.createdAtIso, now, "Not known")],
            ["Device", report.device ? report.device[0].toUpperCase() + report.device.slice(1) : "Not known"],
            ["Version", report.appVersion || "Not known"],
          ]}
        />
      </div>
      <div className="bo-acts">
        {(Object.keys(REPORT_STATUSES) as ReportStatus[])
          .filter((status) => status !== report.status)
          .map((status) => (
            <Button key={status} icon={status === "done" ? Check : undefined} disabled={busy} onClick={() => void act(URL, { action: "status", id: report.id, status }, true)}>
              {REPORT_STATUSES[status].action}
            </Button>
          ))}
        {report.from.uid ? (
          <Button icon={UserRound} onClick={(event) => openUser({ uid: report.from.uid }, event)}>
            Open user
          </Button>
        ) : null}
        {report.companyId ? (
          <LinkButton icon={Building2} href={`/admin/companies/${report.companyId}`}>
            Open company
          </LinkButton>
        ) : null}
      </div>
      {report.messages.map((message) =>
        message.status ? (
          <p key={message.atIso + message.status} className="bo-mute" style={{ marginTop: 7 }}>
            {changeWords(message, message.status)}, {ago(message.atIso, now)}
          </p>
        ) : (
          <div key={message.atIso + message.text} className={`bo-msg${message.note ? " is-note" : message.fromThem ? " is-theirs" : ""}`}>
            <p className="bo-mute">
              {message.byName}, {ago(message.atIso, now)}
              {message.note ? " (private note, only admins see this)" : ""}
            </p>
            <p className="bo-words">{message.text}</p>
          </div>
        ),
      )}
      <label className="bo-field" style={{ marginTop: 11 }}>
        <span className="bo-mute">Your reply</span>
        <textarea className="bo-f cs-glass-field" value={words} onChange={(event) => setWords(event.target.value)} placeholder={`Write to ${report.from.name.split(" ")[0] || "them"}`} />
      </label>
      <div className="bo-acts" style={{ marginTop: 8 }}>
        <Button icon={Mail} look="main" disabled={busy || !words.trim() || !report.from.email} onClick={() => void answer("reply")}>
          Send reply
        </Button>
        <Button disabled={busy || !words.trim()} onClick={() => void answer("note")}>
          Save as private note
        </Button>
      </div>
      <p className="bo-mute" style={{ marginTop: 7 }}>
        {report.from.email ? `They see a reply in My Reports, and it's emailed to ${report.from.email}.` : "There's no email to reply to."}
      </p>
    </Card>
  );
}
