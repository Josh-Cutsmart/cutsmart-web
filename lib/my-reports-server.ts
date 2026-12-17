import { isAdminAccount } from "@/lib/admin-server";
import { notificationText } from "@/lib/notification-messages";
import { addNotificationAndPush } from "@/lib/push-server";
import { adminDb } from "@/lib/firebase-admin";
import { MY_REPORT_REPLY_MAX, REPORT_WRITTEN_BACK_NOTIFICATION_TYPE, type MyReport } from "@/lib/app-reports";
import {
  findReport,
  lastPublicMessage,
  REPORT_COLLECTIONS,
  reportChange,
  reportCollection,
  reportCreatedAtIso,
  reportMessages,
  reportStatus,
  reportSubject,
  type ReportMessage,
} from "@/lib/app-reports-server";

// My Reports: what someone's sent CutSmart, what's been said about each, and what they can do with one — write back, mark it as
// done, or open it again. Only ever their own (by account), and never an admin's private notes.

const str = (value: unknown): string => String(value ?? "").trim();
const MOST_SHOWN = 200;
const MOST_MESSAGES = 200;
const MOST_AN_HOUR = 20;

export class MyReportError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly httpStatus = 400,
  ) {
    super(message);
  }
}

function rowOf(id: string, data: Record<string, unknown>): MyReport {
  const messages = reportMessages(data).filter((message) => !message.note);
  const last = messages.at(-1);
  return {
    id,
    kind: data.kind === "feature" ? "idea" : "issue",
    status: reportStatus(data),
    subject: reportSubject(data),
    body: String(data.body ?? "").trim(),
    createdAtIso: reportCreatedAtIso(data),
    messages: messages.map(({ atIso, byName, text, fromThem, status }) => ({ atIso, byName, text, mine: fromThem, status })),
    unread: Boolean(last && !last.fromThem && last.atIso > str(data.reporterSeenAtIso)),
  };
}

export async function listMyReports(uid: string): Promise<MyReport[]> {
  const found = await Promise.all(REPORT_COLLECTIONS.map((name) => reportCollection(name).where("reporterUid", "==", uid).limit(MOST_SHOWN).get()));
  return found
    .flatMap((snap) => snap.docs.map((doc) => rowOf(doc.id, (doc.data() ?? {}) as Record<string, unknown>)))
    .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
}

// (Someone else's is answered as one that isn't there.)
async function findMine(uid: string, reportId: string) {
  const report = await findReport(reportId);
  if (!report || str(report.data.reporterUid) !== uid) throw new MyReportError("no-report", "That report isn't there any more.", 404);
  return report;
}

async function nameOf(uid: string, data: Record<string, unknown>): Promise<string> {
  const profile = (await adminDb!.collection("users").doc(uid).get()).data() ?? {};
  return str(profile.displayName ?? profile.name) || str(data.reporterName) || str(data.reporterEmail) || "Someone";
}

function checkRoom(messages: ReportMessage[]) {
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  if (messages.length >= MOST_MESSAGES) throw new MyReportError("too-long", "This one's full. Please send a new report.", 409);
  if (messages.filter((message) => message.fromThem && message.atIso > hourAgo).length >= MOST_AN_HOUR) {
    throw new MyReportError("too-many", "That's a lot for one hour. Please try again soon.", 429);
  }
}

// Something more from them. On one that's done, it opens it again; CutSmart sees it needs an answer either way. Whichever admin
// last said something on it hears about it.
export async function replyToMyReport(uid: string, reportId: string, textRaw: unknown, siteOrigin: string): Promise<void> {
  const text = str(textRaw).slice(0, MY_REPORT_REPLY_MAX);
  if (!text) throw new MyReportError("empty", "Write something first.");
  const { ref, data } = await findMine(uid, reportId);
  const messages = reportMessages(data);
  checkRoom(messages);
  const byName = await nameOf(uid, data);
  await ref.update(reportChange({ byUid: uid, byName, text, note: false, fromThem: true, status: "" }, reportStatus(data) === "done" ? "new" : undefined));
  const admin = messages.filter((message) => !message.fromThem && message.byUid && message.byUid !== uid).at(-1);
  if (!admin) return;
  // (Only someone who's still one.)
  if (!(await isAdminAccount(admin.byUid))) return;
  await addNotificationAndPush(
    admin.byUid,
    { ...notificationText("report_written_back", { person: byName, subject: reportSubject(data), text }), type: REPORT_WRITTEN_BACK_NOTIFICATION_TYPE, reportId },
    siteOrigin,
  );
}

// Done with (it's fixed, or not wanted any more), or open again: back to CutSmart as new.
export async function setMyReportDone(uid: string, reportId: string, done: boolean): Promise<void> {
  const { ref, data } = await findMine(uid, reportId);
  if ((reportStatus(data) === "done") === done) return;
  checkRoom(reportMessages(data));
  const status = done ? "done" : "new";
  await ref.update(reportChange({ byUid: uid, byName: await nameOf(uid, data), text: "", note: false, fromThem: true, status }, status));
}

// They've had it open: nothing on it's new to them.
export async function markMyReportSeen(uid: string, reportId: string): Promise<void> {
  const { ref, data } = await findMine(uid, reportId);
  const last = lastPublicMessage(reportMessages(data));
  if (last && last.atIso > str(data.reporterSeenAtIso)) await ref.update({ reporterSeenAtIso: last.atIso });
}
