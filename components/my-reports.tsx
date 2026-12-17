"use client";

// My Reports: the problems and ideas someone's sent CutSmart from the Changelog page, where each is up to, and everything said about
// it. They can write back, mark one as done, or open it again (app/api/my-reports). Its button's on the Changelog page, which also
// opens it on one of them from a notification or an email (?report=).

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Check, MessageSquareText, RotateCcw, Send } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { GlassModalHeader } from "@/components/glass-modal-header";
import { primaryButtonClass, primaryButtonStyle, secondaryButtonClass, Segmented } from "@/components/settings-ui";
import { Skeleton, SkeletonGroup } from "@/components/skeleton";
import { MY_REPORT_REPLY_MAX, MY_REPORT_STATUS_LABELS, type MyReport, type MyReportMessage, type ReportStatus } from "@/lib/app-reports";
import { useAuth } from "@/lib/auth-context";
import { changeMyReport, fetchMyReports, type MyReportAction } from "@/lib/my-reports";
import { useGlassModalPopOrigin, type GlassModalOrigin } from "@/lib/use-glass-modal-pop-origin";

const MINUTE = 60_000;
function ago(iso: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(iso)) / MINUTE);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} hr ago`;
  const days = Math.floor(minutes / (24 * 60));
  if (days < 10) return `${days} ${days === 1 ? "day" : "days"} ago`;
  return new Date(iso).toLocaleDateString("en-NZ", { day: "numeric", month: "short", year: "numeric" });
}

const STATUS_COLORS: Record<ReportStatus, string> = { new: "var(--brand)", progress: "var(--accent-amber)", done: "var(--success)" };
const KINDS: Record<MyReport["kind"], string> = { issue: "Issue", idea: "Suggestion" };

function Chip({ color, children }: { color: string; children: string }) {
  return (
    <span
      className="inline-flex h-[21px] shrink-0 items-center whitespace-nowrap rounded-full px-2 text-[11px] font-medium"
      style={{ backgroundColor: `color-mix(in srgb, ${color} 20%, transparent)`, color: "var(--text-main)" }}
    >
      {children}
    </span>
  );
}

// What was done to it, in a line of the feed.
function changeWords({ status, mine, byName }: MyReportMessage): string {
  if (mine) return status === "done" ? "You marked this as done" : "You opened this again";
  if (status === "progress") return `${byName} started on this`;
  return `${byName} marked this as ${status === "done" ? "done" : "not started"}`;
}
function lastWords(report: MyReport, now: number): string {
  const last = report.messages.at(-1);
  if (!last) return `Sent ${ago(report.createdAtIso, now)}`;
  return `${last.status ? changeWords(last) : last.mine ? "You wrote back" : `${last.byName} replied`} ${ago(last.atIso, now)}`;
}

// Theirs, loaded as the page opens (its button shows how many have something new on them).
export function useMyReports() {
  const uid = useAuth().user?.uid ?? "";
  const [state, setState] = useState<{ uid: string; reports: MyReport[] | null; error: string; now: number }>({ uid: "", reports: null, error: "", now: 0 });
  const reload = useCallback(async () => {
    if (!uid) return;
    const answer = await fetchMyReports();
    // (One that didn't load leaves what's already there.)
    setState((prev) => ({ uid, reports: answer.reports ?? (prev.uid === uid ? prev.reports : null), error: answer.error, now: Date.now() }));
  }, [uid]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- (set once it's loaded)
    void reload();
  }, [reload]);
  // Answers with what went wrong, or nothing.
  const change = useCallback(
    async (what: MyReportAction): Promise<string> => {
      const answer = await changeMyReport(what);
      if (answer.reports) setState({ uid, reports: answer.reports, error: "", now: Date.now() });
      return answer.error;
    },
    [uid],
  );
  const reports = state.uid === uid ? state.reports : null;
  return { reports, error: state.error, now: state.now, unread: reports?.filter((report) => report.unread).length ?? 0, reload, change };
}
type MyReports = ReturnType<typeof useMyReports>;

export function MyReportsModal({
  mine,
  open,
  openId,
  onOpenId,
  onClose,
  origin,
  originElRef,
}: {
  mine: MyReports;
  open: boolean;
  // The one that's open ("" for the list).
  openId: string;
  onOpenId: (id: string) => void;
  onClose: () => void;
  origin: GlassModalOrigin;
  originElRef: RefObject<HTMLElement | null>;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const shown = useGlassModalPopOrigin(open, origin, panelRef, undefined, originElRef);
  // What's written but not sent, kept for each while the page is open.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const { reports, error, reload } = mine;
  if (!shown || typeof document === "undefined") return null;
  const report = openId ? reports?.find((row) => row.id === openId) : undefined;
  return createPortal(
    <div className="fixed inset-0 z-[9998] flex items-center justify-center p-4">
      <button type="button" aria-label="Close my reports backdrop" onClick={onClose} className="glass-modal-backdrop absolute inset-0" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="My reports"
        className="glass-modal-panel relative flex max-h-[min(720px,90svh)] w-full max-w-[620px] flex-col overflow-hidden"
      >
        <GlassModalHeader title="My Reports" icon={<MessageSquareText />} onClose={onClose} />
        {report ? (
          <OneReport
            key={report.id}
            report={report}
            mine={mine}
            draft={drafts[report.id] ?? ""}
            onDraft={(text) => setDrafts((prev) => ({ ...prev, [report.id]: text }))}
            onBack={() => onOpenId("")}
          />
        ) : reports ? (
          <ReportList reports={reports} now={mine.now} gone={Boolean(openId)} onPick={onOpenId} />
        ) : error ? (
          <EmptyState title={error} action={{ label: "Try again", onClick: () => void reload() }} />
        ) : (
          <SkeletonGroup label="Loading your reports" className="space-y-2 p-4">
            {[0, 1, 2].map((row) => (
              <Skeleton key={row} className="h-[62px] w-full rounded-[12px]" />
            ))}
          </SkeletonGroup>
        )}
      </div>
    </div>,
    document.body,
  );
}

function ReportList({ reports, now, gone, onPick }: { reports: MyReport[]; now: number; gone: boolean; onPick: (id: string) => void }) {
  const open = reports.filter((report) => report.status !== "done");
  const done = reports.filter((report) => report.status === "done");
  const [tab, setTab] = useState<"open" | "done">(open.length || !done.length ? "open" : "done");
  if (!reports.length) {
    return <EmptyState icon={<MessageSquareText size={20} />} title="You haven't sent anything yet" hint="Issues you report and features you suggest show here, with our replies." />;
  }
  const list = tab === "open" ? open : done;
  return (
    <div className="glass-scroll min-h-0 flex-1 overflow-y-auto p-4">
      {gone ? (
        <p className="mb-3 text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
          That one isn&apos;t in your reports.
        </p>
      ) : null}
      <Segmented
        value={tab}
        flip
        options={[
          { value: "open", label: `Open (${open.length})` },
          { value: "done", label: `Done (${done.length})` },
        ]}
        onChange={setTab}
      />
      <div className="mt-3 space-y-2">
        {list.map((report) => (
          <button
            key={report.id}
            type="button"
            onClick={() => onPick(report.id)}
            className="flex w-full items-center gap-3 rounded-[12px] border px-3 py-2.5 text-left transition hover:brightness-95"
            style={{
              borderColor: report.unread ? "var(--brand)" : "var(--glass-border)",
              backgroundColor: report.unread ? "color-mix(in srgb, var(--brand) 9%, var(--panel-bg))" : "color-mix(in srgb, var(--panel-bg) 55%, transparent)",
            }}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-medium" style={{ color: "var(--text-main)" }}>
                {report.subject}
              </span>
              <span className="mt-0.5 block truncate text-[12px] font-medium" style={{ color: "var(--text-muted)" }}>
                {KINDS[report.kind]}. {lastWords(report, now)}
              </span>
            </span>
            {report.unread ? (
              <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium text-white" style={{ backgroundColor: "var(--brand)" }}>
                New
              </span>
            ) : null}
            <Chip color={STATUS_COLORS[report.status]}>{MY_REPORT_STATUS_LABELS[report.status]}</Chip>
          </button>
        ))}
        {list.length ? null : (
          <p className="px-1 py-4 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
            {tab === "open" ? "Nothing open. Everything you've sent is done." : "Nothing's done yet."}
          </p>
        )}
      </div>
    </div>
  );
}

function OneReport({ report, mine, draft, onDraft, onBack }: { report: MyReport; mine: MyReports; draft: string; onDraft: (text: string) => void; onBack: () => void }) {
  const { change, now } = mine;
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const feedRef = useRef<HTMLDivElement | null>(null);
  const isDone = report.status === "done";

  // Opened: nothing on it's new any more. And the latest on it is what's in view.
  useEffect(() => {
    if (report.unread) void change({ id: report.id, action: "seen" });
  }, [change, report.id, report.unread]);
  useEffect(() => {
    feedRef.current?.scrollTo({ top: feedRef.current.scrollHeight });
  }, [report.messages.length]);

  const run = async (what: MyReportAction) => {
    if (busy) return;
    setBusy(what.action);
    setError("");
    const problem = await change(what);
    setBusy("");
    if (problem) setError(problem);
    else if (what.action === "reply") onDraft("");
  };

  return (
    <>
      <div className="shrink-0 border-b px-4 pb-3 pt-2.5" style={{ borderColor: "var(--glass-border)" }}>
        <button type="button" onClick={onBack} className="inline-flex h-7 items-center gap-1 text-[12.5px] font-medium hover:underline max-md:h-9" style={{ color: "var(--brand-strong)" }}>
          <ArrowLeft size={14} />
          All my reports
        </button>
        <p className="mt-1 text-[15px] font-medium leading-snug [overflow-wrap:anywhere]" style={{ color: "var(--text-main)" }}>
          {report.subject}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <Chip color="var(--text-muted)">{KINDS[report.kind]}</Chip>
          <Chip color={STATUS_COLORS[report.status]}>{MY_REPORT_STATUS_LABELS[report.status]}</Chip>
        </div>
      </div>
      <div ref={feedRef} className="glass-scroll min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3">
        <Bubble who="You" when={ago(report.createdAtIso, now)} text={report.body} mine />
        {report.messages.map((message) =>
          message.status ? (
            <p key={`${message.atIso}-${message.status}`} className="text-center text-[12px] font-medium" style={{ color: "var(--text-muted)" }}>
              {changeWords(message)}, {ago(message.atIso, now)}
            </p>
          ) : (
            <Bubble key={message.atIso + message.text} who={message.mine ? "You" : `${message.byName}, CutSmart`} when={ago(message.atIso, now)} text={message.text} mine={message.mine} />
          ),
        )}
      </div>
      <div className="shrink-0 border-t px-4 py-3" style={{ borderColor: "var(--glass-border)" }}>
        <textarea
          value={draft}
          maxLength={MY_REPORT_REPLY_MAX}
          onChange={(event) => onDraft(event.target.value)}
          aria-label="Your reply"
          placeholder={isDone ? "Not sorted? Write back and it opens again" : "Write back"}
          className="cs-glass-field min-h-[64px] w-full resize-none rounded-[11px] border px-3 py-2 text-[13px] font-medium text-[var(--text-main)] outline-none transition focus:border-[var(--brand)]"
        />
        {error ? (
          <p role="alert" className="mt-1.5 text-[12.5px] font-medium" style={{ color: "var(--danger-strong)" }}>
            {error}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <button type="button" disabled={Boolean(busy)} onClick={() => void run({ id: report.id, action: isDone ? "reopen" : "done" })} className={secondaryButtonClass}>
            {isDone ? <RotateCcw size={14} /> : <Check size={14} />}
            {isDone ? "Open it again" : "Mark as done"}
          </button>
          <button type="button" disabled={Boolean(busy) || !draft.trim()} onClick={() => void run({ id: report.id, action: "reply", text: draft })} className={primaryButtonClass} style={primaryButtonStyle}>
            <Send size={14} />
            {busy === "reply" ? "Sending" : "Send"}
          </button>
        </div>
      </div>
    </>
  );
}

function Bubble({ who, when, text, mine }: { who: string; when: string; text: string; mine: boolean }) {
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className="max-w-[86%] rounded-[13px] px-3 py-2"
        style={{ backgroundColor: mine ? "color-mix(in srgb, var(--brand) 15%, var(--panel-bg))" : "color-mix(in srgb, var(--text-main) 8%, var(--panel-bg))" }}
      >
        <p className="text-[11.5px] font-medium" style={{ color: "var(--text-muted)" }}>
          {who}, {when}
        </p>
        <p className="mt-0.5 whitespace-pre-wrap text-[13px] font-medium leading-[1.45] [overflow-wrap:anywhere]" style={{ color: "var(--text-main)" }}>
          {text}
        </p>
      </div>
    </div>
  );
}
