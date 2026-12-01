import { NextResponse, type NextRequest } from "next/server";
import { adminDb, hasFirebaseAdminConfig } from "@/lib/firebase-admin";
import { apiHasPermission, requireCompanyMember, type ApiCompanyAccess } from "@/lib/api-company-access";
import { getProjectDocRefAdmin } from "@/lib/specs-share";
import { leadNameForNotification } from "@/lib/lead-notify-server";
import {
  ITEM_REMINDER_MAX_AHEAD_MS,
  ITEM_REMINDER_NOTE_MAX,
  ITEM_REMINDER_REPEATS,
  itemReminderDocId,
  normalizeItemReminder,
  type ItemReminderBoard,
  type ItemReminderRepeat,
} from "@/lib/item-reminders";
import { ITEM_REMINDERS_COLLECTION } from "@/lib/item-reminders-server";

// Someone's own reminders on projects and leads (lib/item-reminders.ts): GET lists theirs in a company, POST sets one (one
// per project or lead — setting it again changes it), DELETE takes one off. Only ever their own: the reminder's for whoever
// sets it, and no one else can see or change it. Kept server-side only (itemReminders — no client rules), and only for a
// project or lead they can see.

const str = (value: unknown) => String(value ?? "").trim();
// The most one person can have waiting in a company.
const MOST_REMINDERS = 300;

function unavailable() {
  return NextResponse.json({ ok: false, error: "missing-firebase-admin-config" }, { status: 500 });
}

// The project or lead, if it's there and theirs to see — its name.
async function itemTheyCanSee(access: ApiCompanyAccess, companyId: string, board: ItemReminderBoard, itemId: string): Promise<string | null> {
  const db = adminDb!;
  if (board === "leads") {
    if (!apiHasPermission(access, "leads.view") && !apiHasPermission(access, "leads.view.others")) return null;
    const snap = await db.collection("companies").doc(companyId).collection("leads").doc(itemId).get();
    if (!snap.exists) return null;
    const data = (snap.data() ?? {}) as Record<string, unknown>;
    if (data.isDeleted === true) return null;
    if (!apiHasPermission(access, "leads.view.others") && str(data.assignedToUid) !== access.uid) return null;
    return leadNameForNotification(companyId, data, "A lead");
  }
  const ref = await getProjectDocRefAdmin(db, itemId, companyId);
  const snap = ref ? await ref.get() : null;
  if (!snap?.exists) return null;
  const data = (snap.data() ?? {}) as Record<string, unknown>;
  if (data.isDeleted === true) return null;
  return str(data.name) || "A project";
}

export async function GET(request: NextRequest) {
  if (!adminDb || !hasFirebaseAdminConfig) return unavailable();
  const companyId = str(request.nextUrl.searchParams.get("companyId"));
  if (!companyId) return NextResponse.json({ ok: false, error: "missing-company-id" }, { status: 400 });
  const access = await requireCompanyMember(request, companyId);
  if (!access) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const snap = await adminDb.collection(ITEM_REMINDERS_COLLECTION).where("uid", "==", access.uid).where("companyId", "==", companyId).get();
  const reminders = snap.docs
    .map((doc) => normalizeItemReminder(doc.id, (doc.data() ?? {}) as Record<string, unknown>))
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
    .sort((a, b) => Date.parse(a.dueAtIso) - Date.parse(b.dueAtIso));
  return NextResponse.json({ ok: true, reminders });
}

export async function POST(request: NextRequest) {
  if (!adminDb || !hasFirebaseAdminConfig) return unavailable();
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const companyId = str(body.companyId);
  const board = str(body.board) === "leads" ? "leads" : str(body.board) === "projects" ? "projects" : "";
  const itemId = str(body.itemId);
  if (!companyId || !board || !itemId || itemId.includes("/")) return NextResponse.json({ ok: false, error: "missing-fields" }, { status: 400 });
  const access = await requireCompanyMember(request, companyId);
  if (!access) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });

  const dueMs = Date.parse(str(body.dueAtIso));
  const now = Date.now();
  if (!Number.isFinite(dueMs) || dueMs < now - 60_000 || dueMs > now + ITEM_REMINDER_MAX_AHEAD_MS) {
    return NextResponse.json({ ok: false, error: "bad-time" }, { status: 400 });
  }
  const viaApp = body.viaApp !== false;
  const viaEmail = body.viaEmail === true;
  if (!viaApp && !viaEmail) return NextResponse.json({ ok: false, error: "no-way-to-remind" }, { status: 400 });
  const repeat: ItemReminderRepeat = ITEM_REMINDER_REPEATS.some((option) => option.value === body.repeat) ? (body.repeat as ItemReminderRepeat) : "";
  const note = str(body.note).slice(0, ITEM_REMINDER_NOTE_MAX);

  const itemName = await itemTheyCanSee(access, companyId, board, itemId);
  if (itemName === null) return NextResponse.json({ ok: false, error: "not-found" }, { status: 404 });

  const ref = adminDb.collection(ITEM_REMINDERS_COLLECTION).doc(itemReminderDocId(access.uid, board, itemId));
  const existing = await ref.get();
  if (!existing.exists) {
    const count = (await adminDb.collection(ITEM_REMINDERS_COLLECTION).where("uid", "==", access.uid).where("companyId", "==", companyId).count().get()).data().count;
    if (count >= MOST_REMINDERS) return NextResponse.json({ ok: false, error: "too-many-reminders" }, { status: 400 });
  }
  const nowIso = new Date(now).toISOString();
  const stored = {
    companyId,
    uid: access.uid,
    board,
    itemId,
    itemName,
    dueAtMs: dueMs,
    dueAtIso: new Date(dueMs).toISOString(),
    // (What a repeating one counts on from — set afresh each time it's saved.)
    firstDueAtIso: new Date(dueMs).toISOString(),
    viaApp,
    viaEmail,
    repeat,
    note,
    createdAtIso: str(existing.data()?.createdAtIso) || nowIso,
    updatedAtIso: nowIso,
  };
  await ref.set(stored);
  return NextResponse.json({ ok: true, reminder: normalizeItemReminder(ref.id, stored) });
}

export async function DELETE(request: NextRequest) {
  if (!adminDb || !hasFirebaseAdminConfig) return unavailable();
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const companyId = str(body.companyId);
  const board = str(body.board) === "leads" ? "leads" : str(body.board) === "projects" ? "projects" : "";
  const itemId = str(body.itemId);
  if (!companyId || !board || !itemId || itemId.includes("/")) return NextResponse.json({ ok: false, error: "missing-fields" }, { status: 400 });
  const access = await requireCompanyMember(request, companyId);
  if (!access) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  // (Its id is theirs: uid first — no one can reach anyone else's.)
  await adminDb.collection(ITEM_REMINDERS_COLLECTION).doc(itemReminderDocId(access.uid, board, itemId)).delete();
  return NextResponse.json({ ok: true });
}
