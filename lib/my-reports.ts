"use client";

import { authorizedFetch } from "@/lib/api-fetch";
import type { MyReport, MyReportMessage } from "@/lib/app-reports";
import { isPreviewMode } from "@/lib/preview-mode";

// My Reports, asked for from the app (app/api/my-reports): each answers with the whole list as it is now, or why it couldn't.

export type MyReportAction = { id: string; action: "reply"; text: string } | { id: string; action: "done" | "reopen" | "seen" };
export type MyReportsAnswer = { reports: MyReport[] | null; error: string };

async function ask(init?: RequestInit): Promise<MyReportsAnswer> {
  try {
    const res = await authorizedFetch("/api/my-reports", { cache: "no-store", ...init });
    const payload = (await res.json().catch(() => null)) as { ok?: boolean; reports?: MyReport[]; message?: string } | null;
    if (res.ok && payload?.ok && Array.isArray(payload.reports)) return { reports: payload.reports, error: "" };
    return { reports: null, error: payload?.message || "That didn't work. Please try again." };
  } catch {
    return { reports: null, error: "Couldn't connect. Check your connection and try again." };
  }
}

export async function fetchMyReports(): Promise<MyReportsAnswer> {
  return isPreviewMode() ? { reports: previewReports(), error: "" } : ask();
}

export async function changeMyReport(change: MyReportAction): Promise<MyReportsAnswer> {
  if (isPreviewMode()) return { reports: changePreviewReport(change), error: "" };
  return ask({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
}

// ---- The Preview's: a couple to look at, and whatever's sent in it. Only while it's open, and never sent anywhere.

let preview: MyReport[] | null = null;
function previewReports(): MyReport[] {
  const ago = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  preview ??= [
    {
      id: "preview-1",
      kind: "issue",
      status: "progress",
      subject: "Drawer depth goes back to 500 after saving",
      body: "When I change a drawer's depth to 450 and save, it's back to 500 the next time I open the cutlist.",
      createdAtIso: ago(51),
      messages: [{ atIso: ago(3), byName: "Alex", text: "Thanks for letting us know. We've found it, and the fix is in the next version. Does it happen on every project, or just this one?", mine: false, status: "" }],
      unread: true,
    },
    {
      id: "preview-2",
      kind: "idea",
      status: "done",
      subject: "Copy a room to another project",
      body: "We do a lot of similar laundries. It would save time to copy a whole room with its cutlist.",
      createdAtIso: ago(24 * 19),
      messages: [
        { atIso: ago(24 * 18), byName: "Alex", text: "Good idea. We'll add it.", mine: false, status: "" },
        { atIso: ago(24 * 2), byName: "Alex", text: "", mine: false, status: "done" },
      ],
      unread: false,
    },
  ];
  return preview;
}

export function addPreviewReport(input: { kind: "issue" | "feature"; subject: string; body: string }): void {
  const sent: MyReport = {
    id: `preview-${previewReports().length + 1}`,
    kind: input.kind === "feature" ? "idea" : "issue",
    status: "new",
    subject: input.subject,
    body: input.body,
    createdAtIso: new Date().toISOString(),
    messages: [],
    unread: false,
  };
  preview = [sent, ...previewReports()];
}

function changePreviewReport(change: MyReportAction): MyReport[] {
  const said: Pick<MyReportMessage, "atIso" | "byName" | "mine"> = { atIso: new Date().toISOString(), byName: "You", mine: true };
  preview = previewReports().map((report): MyReport => {
    if (report.id !== change.id) return report;
    if (change.action === "seen") return { ...report, unread: false };
    if (change.action === "reply") {
      return { ...report, status: report.status === "done" ? "new" : report.status, messages: [...report.messages, { ...said, text: change.text, status: "" }] };
    }
    const status = change.action === "done" ? "done" : "new";
    return { ...report, status, messages: [...report.messages, { ...said, text: "", status }] };
  });
  return preview;
}
