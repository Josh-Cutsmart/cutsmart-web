import { FieldValue, type DocumentReference, type DocumentSnapshot } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { isReportStatus, type ReportStatus } from "@/lib/app-reports";

// Where reports are kept (Application/changelog/Reports and /Suggested feature, saved by app/api/changelog — server only, as
// firestore.rules has no rule for them), for both the back end (lib/admin-reports-server.ts) and whoever sent one
// (lib/my-reports-server.ts).

const str = (value: unknown): string => String(value ?? "").trim();
export const REPORT_COLLECTIONS = ["Reports", "Suggested feature"] as const;
export const reportCollection = (name: (typeof REPORT_COLLECTIONS)[number]) => adminDb!.collection("Application").doc("changelog").collection(name);

// What's been said on one. `note`: only admins ever see it. `fromThem`: whoever sent the report. `status`: marked as that.
export type ReportMessage = { atIso: string; byUid: string; byName: string; text: string; note: boolean; fromThem: boolean; status: ReportStatus | "" };

export function reportMessages(data: Record<string, unknown>): ReportMessage[] {
  return (Array.isArray(data.messages) ? (data.messages as Array<Record<string, unknown>>) : []).map((message) => ({
    atIso: str(message.atIso),
    byUid: str(message.byUid),
    byName: str(message.byName),
    text: str(message.text),
    note: message.note === true,
    fromThem: message.fromThem === true,
    status: isReportStatus(message.status) ? message.status : "",
  }));
}

// (`completed` is what the older version of the app set.)
export function reportStatus(data: Record<string, unknown>): ReportStatus {
  if (data.completed === true) return "done";
  const saved = isReportStatus(data.status) ? data.status : "new";
  return saved === "done" ? "progress" : saved;
}

export const reportSubject = (data: Record<string, unknown>): string => str(data.subject) || "No subject";
export function reportCreatedAtIso(data: Record<string, unknown>): string {
  return str(data.createdAtIso) || (data.createdAt as { toDate?: () => Date } | undefined)?.toDate?.().toISOString() || "";
}

// The last thing said or done on it that they can see.
export const lastPublicMessage = (messages: ReportMessage[]): ReportMessage | undefined => messages.filter((message) => !message.note).at(-1);

export async function findReport(reportId: string): Promise<{ ref: DocumentReference; data: Record<string, unknown> } | null> {
  const docs: DocumentSnapshot[] = await Promise.all(REPORT_COLLECTIONS.map((name) => reportCollection(name).doc(reportId).get()));
  const doc = docs.find((found) => found.exists);
  return doc ? { ref: doc.ref, data: (doc.data() ?? {}) as Record<string, unknown> } : null;
}

// Something added to it, and its status with it if that changes.
export function reportChange(message: Omit<ReportMessage, "atIso">, status?: ReportStatus): Record<string, unknown> {
  const atIso = new Date().toISOString();
  const done = status === "done";
  return {
    messages: FieldValue.arrayUnion({ ...message, atIso }),
    updatedAt: FieldValue.serverTimestamp(),
    updatedAtIso: atIso,
    ...(status ? { status, completed: done, completedAt: done ? FieldValue.serverTimestamp() : null, completedAtIso: done ? atIso : "" } : {}),
  };
}
