import type { DocumentReference, DocumentSnapshot } from "firebase-admin/firestore";
import { AdminError, database, logAdmin, type AdminCaller } from "@/lib/admin-server";
import type { Directory } from "@/lib/admin-directory-server";
import type { AdminReportKind, AdminReportRow } from "@/lib/admin-types";
import { sendReportReplyEmail } from "@/lib/email";
import { notificationText } from "@/lib/notification-messages";
import type { NotificationKey } from "@/lib/notification-messages-core";
import { addNotificationAndPush } from "@/lib/push-server";
import { myReportUrl, REPORT_UPDATE_NOTIFICATION_TYPE, type ReportStatus } from "@/lib/app-reports";
import { findReport, lastPublicMessage, REPORT_COLLECTIONS, reportChange, reportCollection, reportCreatedAtIso, reportMessages, reportStatus, reportSubject } from "@/lib/app-reports-server";
import { PUBLIC_SITE_ORIGIN } from "@/lib/site-origin";

// The problems and ideas people send from CutSmart, for the back end's Reports (kept by lib/app-reports-server.ts). Whoever sent one
// sees it in My Reports on their Changelog page, with everything said about it but the private notes, and can write back, mark it
// as done or open it again there (lib/my-reports-server.ts).

const str = (value: unknown): string => String(value ?? "").trim();
const MOST_REPORTS = 500;

// The first line of one sent from the "Something went wrong" screen (app/(staff)/(app)/error.tsx).
const CRASH_LINE = /^Reported from the app's "Something went wrong" screen\./;
const STATUS_WORDS: Record<ReportStatus, string> = { new: "new", progress: "in progress", done: "done" };

function rowOf(doc: DocumentSnapshot, directory: Directory): AdminReportRow {
  const data = doc.data() ?? {};
  const body = String(data.body ?? "").trim();
  let kind: AdminReportKind = data.kind === "feature" ? "idea" : "problem";
  if (CRASH_LINE.test(body)) kind = "crash";
  const uid = str(data.reporterUid);
  const user = directory.userByUid.get(uid);
  // (The company they were in when they sent it; one from before that was saved, the one they're in now.)
  const companyId = str(data.companyId) || user?.companyId || "";
  const status = reportStatus(data);
  const messages = reportMessages(data);
  return {
    id: doc.id,
    kind,
    status,
    newReply: status !== "done" && lastPublicMessage(messages)?.fromThem === true,
    subject: reportSubject(data),
    body,
    createdAtIso: reportCreatedAtIso(data),
    appVersion: str(data.appVersion),
    device: str(data.deviceType).toLowerCase(),
    from: { uid, name: user?.name || str(data.reporterName) || str(data.reporterEmail) || "Someone", email: user?.email || str(data.reporterEmail) },
    companyId: directory.companies.has(companyId) ? companyId : "",
    companyName: directory.companies.get(companyId)?.name ?? "",
    messages: messages.map(({ atIso, byName, text, note, fromThem, status: markedAs }) => ({ atIso, byName, text, note, fromThem, status: markedAs })),
  };
}

export async function listReports(directory: Directory): Promise<AdminReportRow[]> {
  const found = await Promise.all(REPORT_COLLECTIONS.map((name) => reportCollection(name).orderBy("createdAt", "desc").limit(MOST_REPORTS).get()));
  return found.flatMap((snap) => snap.docs.map((doc) => rowOf(doc, directory))).sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
}

type Found = { id: string; ref: DocumentReference; subject: string; status: ReportStatus; email: string; uid: string };
async function reportOf(reportId: string): Promise<Found> {
  database();
  const found = await findReport(reportId);
  if (!found) throw new AdminError("no-report", "That report isn't there any more.", 404);
  const { ref, data } = found;
  return { id: reportId, ref, subject: reportSubject(data), status: reportStatus(data), email: str(data.reporterEmail), uid: str(data.reporterUid) };
}

// Whoever sent it, told in their notifications (tapped, it opens in My Reports).
async function tellThem(caller: AdminCaller, report: Found, key: NotificationKey, siteOrigin: string, text = "") {
  if (!report.uid || report.uid === caller.uid) return;
  const words = notificationText(key, { person: caller.name, subject: report.subject, text });
  await addNotificationAndPush(report.uid, { ...words, type: REPORT_UPDATE_NOTIFICATION_TYPE, reportId: report.id }, siteOrigin);
}

export async function setReportStatus(caller: AdminCaller, reportId: string, status: ReportStatus, siteOrigin: string): Promise<string> {
  const report = await reportOf(reportId);
  if (report.status === status) return `It's marked as ${STATUS_WORDS[status]} already.`;
  await report.ref.update(reportChange({ byUid: caller.uid, byName: caller.name, text: "", note: false, fromThem: false, status }, status));
  await logAdmin(caller, `Marked "${report.subject}" as ${STATUS_WORDS[status]}`, { reportId });
  if (status !== "new") await tellThem(caller, report, status === "done" ? "report_update.done" : "report_update.progress", siteOrigin);
  return `Marked as ${STATUS_WORDS[status]}.`;
}

// A reply — in their My Reports, and emailed to them (an answer to the email comes to the admin's own) — or a note only admins see.
export async function answerReport(caller: AdminCaller, reportId: string, textRaw: unknown, note: boolean, siteOrigin: string): Promise<string> {
  const text = str(textRaw).slice(0, 5000);
  if (!text) throw new AdminError("empty", "Write something first.");
  const report = await reportOf(reportId);
  if (!note) {
    if (!report.email) throw new AdminError("no-email", "There's no email to reply to.", 409);
    const sent = await sendReportReplyEmail({
      to: report.email,
      replyTo: caller.email,
      from: caller.name,
      subject: report.subject,
      body: text,
      link: report.uid ? `${PUBLIC_SITE_ORIGIN}${myReportUrl(reportId)}` : "",
    });
    if (!sent.ok) {
      console.error("[admin] a reply didn't send:", sent.error);
      throw new AdminError("email-failed", "The email didn't send. Please try again.", 502);
    }
  }
  const message = { byUid: caller.uid, byName: caller.name, text, note, fromThem: false, status: "" } as const;
  await report.ref.update(reportChange(message, !note && report.status === "new" ? "progress" : undefined));
  await logAdmin(caller, note ? `Added a note to "${report.subject}"` : `Replied to "${report.subject}"`, { reportId });
  if (note) return "Note saved.";
  await tellThem(caller, report, "report_update.reply", siteOrigin, text);
  return `Reply sent to ${report.email}.`;
}
