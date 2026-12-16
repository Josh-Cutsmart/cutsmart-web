import { notificationText } from "@/lib/notification-messages";
import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb, hasFirebaseAdminConfig } from "@/lib/firebase-admin";
import { billingLockedResponse } from "@/lib/billing-lock-server";
import { apiHasPermission, requireCompanyMember } from "@/lib/api-company-access";
import { addNotificationAndPush } from "@/lib/push-server";
import { leadNameForNotification, notifyNewLead } from "@/lib/lead-notify-server";
import { recheckWaitingColumnAutomations, runLeadColumnAutomations } from "@/lib/column-automations-server";
// A lead as the app works with it — shared with the Leads page's own direct reads (lib/firestore-data.ts).
import {
  buildLeadRow as buildLeadResponse,
  LEAD_CHECKLISTS_MAX,
  LEAD_NOTES_MAX,
  normalizeLeadChecklists,
  normalizeLeadNotes,
  normalizeStoredLeadImageItems as normalizeLeadImageItems,
} from "@/lib/lead-row";
import type { LeadNote } from "@/lib/firestore-data";
import type { ProjectChecklist } from "@/lib/types";
import { nextLeadStatusHistory } from "@/lib/time-in-status";

// A change to a lead's Checklists (the lead pop-up's): one added (a copy of a saved checklist), one taken off, or an
// item ticked / unticked (to the given state — not flipped, so a repeat does no harm).
type LeadChecklistOp =
  | { type: "add"; checklist: ProjectChecklist }
  | { type: "remove"; checklistId: string }
  | { type: "check"; checklistId: string; itemId: string; checked: boolean };

function parseLeadChecklistOp(value: unknown): LeadChecklistOp | null {
  const op = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  if (!op) return null;
  if (op.type === "add") {
    const checklist = normalizeLeadChecklists([op.checklist])[0];
    return checklist ? { type: "add", checklist } : null;
  }
  const checklistId = toStr(op.checklistId);
  if (!checklistId) return null;
  if (op.type === "remove") return { type: "remove", checklistId };
  const itemId = toStr(op.itemId);
  if (op.type === "check" && itemId && typeof op.checked === "boolean") return { type: "check", checklistId, itemId, checked: op.checked };
  return null;
}

function toStr(value: unknown) {
  return String(value ?? "").trim();
}

function pickFirstNonEmpty(...values: unknown[]) {
  for (const value of values) {
    const next = toStr(value);
    if (next) return next;
  }
  return "";
}

function readZapierLeadsConfig(companyDoc: Record<string, unknown> | null) {
  const integrations =
    companyDoc?.integrations && typeof companyDoc.integrations === "object"
      ? (companyDoc.integrations as Record<string, unknown>)
      : {};
  const zapierLeads =
    integrations.zapierLeads && typeof integrations.zapierLeads === "object"
      ? (integrations.zapierLeads as Record<string, unknown>)
      : {};
  return {
    enabled: Boolean(zapierLeads.enabled),
    webhookSecret: toStr(zapierLeads.webhookSecret),
  };
}

async function parseBody(request: NextRequest): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const parsed = await request.json().catch(() => ({}));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  }
  if (
    contentType.includes("application/x-www-form-urlencoded") ||
    contentType.includes("multipart/form-data")
  ) {
    const form = await request.formData().catch(() => null);
    if (!form) return {};
    const out: Record<string, unknown> = {};
    form.forEach((value, key) => {
      out[key] = typeof value === "string" ? value : value.name;
    });
    return out;
  }
  return {};
}

export async function GET(request: NextRequest) {
  if (!adminDb || !hasFirebaseAdminConfig) {
    return NextResponse.json({ ok: false, error: "missing-firebase-admin-config" }, { status: 500 });
  }
  const url = new URL(request.url);
  const companyId = pickFirstNonEmpty(
    url.searchParams.get("companyId"),
    url.searchParams.get("companyID"),
  );
  const mode = pickFirstNonEmpty(url.searchParams.get("mode")).toLowerCase() === "detail" ? "detail" : "summary";
  const leadId = pickFirstNonEmpty(
    url.searchParams.get("leadId"),
    url.searchParams.get("leadID"),
  );
  // archived=only: just the archived leads (isDeleted — a lead's archive flag), for the Archived page.
  // Read on their own rather than picked out of the newest 500, so older archived leads still show.
  const archivedOnly = pickFirstNonEmpty(url.searchParams.get("archived")).toLowerCase() === "only";
  if (!companyId) {
    return NextResponse.json({ ok: false, error: "missing-company-id" }, { status: 400 });
  }
  // Leads are personal data: only a signed-in member of this company may read them.
  if (!(await requireCompanyMember(request, companyId))) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  try {
    if (mode === "detail") {
      if (!leadId) {
        return NextResponse.json({ ok: false, error: "missing-lead-id" }, { status: 400 });
      }
      const docSnap = await adminDb.collection("companies").doc(companyId).collection("leads").doc(leadId).get();
      if (!docSnap.exists) {
        return NextResponse.json({ ok: false, error: "lead-not-found" }, { status: 404 });
      }
      const data = (docSnap.data() ?? {}) as Record<string, unknown>;
      return NextResponse.json({ ok: true, lead: buildLeadResponse(companyId, docSnap.id, data, "detail") });
    }
    if (archivedOnly) {
      // Equality only (no orderBy), so it needs no composite index; sorted newest-archived first here.
      const archivedSnap = await adminDb
        .collection("companies")
        .doc(companyId)
        .collection("leads")
        .where("isDeleted", "==", true)
        .limit(2000)
        .get();
      const leads = archivedSnap.docs
        .map((docSnap) => buildLeadResponse(companyId, docSnap.id, (docSnap.data() ?? {}) as Record<string, unknown>, "summary"))
        .sort((a, b) => (b.deletedAtIso || b.updatedAtIso || "").localeCompare(a.deletedAtIso || a.updatedAtIso || ""));
      return NextResponse.json({ ok: true, leads });
    }
    const snap = await adminDb
      .collection("companies")
      .doc(companyId)
      .collection("leads")
      .orderBy("createdAt", "desc")
      .limit(500)
      .get();
    const leads = snap.docs.map((docSnap) =>
      buildLeadResponse(companyId, docSnap.id, (docSnap.data() ?? {}) as Record<string, unknown>, "summary"),
    );
    return NextResponse.json({ ok: true, leads });
  } catch {
    return NextResponse.json({ ok: false, error: "lead-read-failed" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (!adminDb || !hasFirebaseAdminConfig) {
    return NextResponse.json({ ok: false, error: "missing-firebase-admin-config" }, { status: 500 });
  }

  const url = new URL(request.url);
  const body = await parseBody(request);
  const companyId = pickFirstNonEmpty(
    body.companyId,
    body.companyID,
    body.company_id,
    url.searchParams.get("companyId"),
    url.searchParams.get("companyID"),
    request.headers.get("x-company-id"),
  );
  const token = pickFirstNonEmpty(
    url.searchParams.get("token"),
    request.headers.get("x-zapier-secret"),
    body.token,
    body.webhookSecret,
    body.zapierSecret,
  );

  if (!companyId || !token) {
    return NextResponse.json(
      {
        ok: false,
        error: !companyId ? "missing-company-id" : "missing-webhook-token",
      },
      { status: 400 },
    );
  }

  const companySnap = await adminDb.collection("companies").doc(companyId).get().catch(() => null);
  const companyDoc = companySnap?.exists ? ((companySnap.data() ?? {}) as Record<string, unknown>) : null;
  if (!companyDoc) {
    return NextResponse.json({ ok: false, error: "company-not-found" }, { status: 404 });
  }
  const zapier = readZapierLeadsConfig(companyDoc);

  if (!zapier.enabled) {
    return NextResponse.json({ ok: false, error: "zapier-leads-disabled" }, { status: 403 });
  }
  if (!zapier.webhookSecret) {
    return NextResponse.json({ ok: false, error: "missing-company-webhook-secret" }, { status: 403 });
  }
  if (zapier.webhookSecret !== token) {
    return NextResponse.json({ ok: false, error: "webhook-token-mismatch" }, { status: 403 });
  }

  const submittedAtIso = toStr(body.submittedAt) || new Date().toISOString();
  // The company's first lead status (number 1 in Company Settings → Leads — the first column on its Leads board),
  // like a lead from any of its other sources.
  const firstStatus = (Array.isArray(companyDoc.leadStatuses) ? companyDoc.leadStatuses : [])
    .map((row) => toStr((row as Record<string, unknown> | null)?.name))
    .find(Boolean);
  const payload = {
    companyId,
    name: toStr(body.name),
    email: toStr(body.email),
    phone: toStr(body.phone),
    message: toStr(body.message),
    formName: toStr(body.formName),
    submittedAtIso,
    source: toStr(body.source) || "zapier-form",
    status: firstStatus || "New",
  };

  const leadRef = adminDb.collection("companies").doc(companyId).collection("leads").doc();
  try {
    await leadRef.set({
      id: leadRef.id,
      ...payload,
      rawFields: body,
      submittedAt: submittedAtIso,
      createdAt: FieldValue.serverTimestamp(),
      createdAtIso: new Date().toISOString(),
      updatedAt: FieldValue.serverTimestamp(),
      updatedAtIso: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json({ ok: false, error: "lead-save-failed" }, { status: 500 });
  }

  await notifyNewLead(companyId, leadRef.id, { ...payload, rawFields: body }, new URL(request.url).origin);
  return NextResponse.json({ ok: true, leadId: leadRef.id });
}

export async function PATCH(request: NextRequest) {
  if (!adminDb || !hasFirebaseAdminConfig) {
    return NextResponse.json({ ok: false, error: "missing-firebase-admin-config" }, { status: 500 });
  }

  const url = new URL(request.url);
  const body = await parseBody(request);
  const companyId = pickFirstNonEmpty(
    body.companyId,
    body.companyID,
    body.company_id,
    url.searchParams.get("companyId"),
    url.searchParams.get("companyID"),
    request.headers.get("x-company-id"),
  );
  const leadId = pickFirstNonEmpty(
    body.leadId,
    body.leadID,
    body.lead_id,
    url.searchParams.get("leadId"),
    url.searchParams.get("leadID"),
  );
  const status = pickFirstNonEmpty(
    body.status,
    body.leadStatus,
    body.lead_status,
    url.searchParams.get("status"),
  );
  const imageUrlsRaw =
    body.imageUrls ??
    body.images ??
    body.leadImages ??
    url.searchParams.get("imageUrls");
  const imageItemsRaw =
    body.imageItems ??
    body.leadImageItems ??
    body.imagesDetailed;
  const deleteModeRaw = pickFirstNonEmpty(
    body.deleteMode,
    body.deleted,
    body.isDeleted,
    body.is_deleted,
    url.searchParams.get("deleteMode"),
    url.searchParams.get("deleted"),
    url.searchParams.get("isDeleted"),
  );
  const hasDeleteMode = deleteModeRaw !== "";
  const normalizedImageItems = normalizeLeadImageItems(imageItemsRaw);
  const hasImageItems = normalizedImageItems.length > 0 || Array.isArray(imageItemsRaw);
  const hasImageUrls =
    typeof imageUrlsRaw === "string"
      ? imageUrlsRaw.trim() !== ""
      : Array.isArray(imageUrlsRaw);
  const imageUrls = Array.isArray(imageUrlsRaw)
    ? imageUrlsRaw.map((value) => toStr(value)).filter(Boolean).slice(0, 10)
    : typeof imageUrlsRaw === "string"
      ? imageUrlsRaw.split(",").map((value) => toStr(value)).filter(Boolean).slice(0, 10)
      : [];
  const isDeleted =
    hasDeleteMode &&
    ["true", "1", "yes", "on"].includes(String(deleteModeRaw || "").trim().toLowerCase());
  const assignedToUid = pickFirstNonEmpty(
    body.assignedToUid,
    body.assignedUid,
    body.assigned_to_uid,
    url.searchParams.get("assignedToUid"),
  );
  const assignedToName = pickFirstNonEmpty(
    body.assignedToName,
    body.assignedName,
    body.assigned_to_name,
    body.assignedTo,
    url.searchParams.get("assignedToName"),
  );
  const hasAssignmentPatch =
    Object.prototype.hasOwnProperty.call(body, "assignedToUid") ||
    Object.prototype.hasOwnProperty.call(body, "assignedUid") ||
    Object.prototype.hasOwnProperty.call(body, "assigned_to_uid") ||
    Object.prototype.hasOwnProperty.call(body, "assignedToName") ||
    Object.prototype.hasOwnProperty.call(body, "assignedName") ||
    Object.prototype.hasOwnProperty.call(body, "assigned_to_name") ||
    Object.prototype.hasOwnProperty.call(body, "assignedTo");

  // Archived because it was made into a project (Leads › Create Project): that project — stamped on it with when.
  const convertedProjectId = typeof body.convertedProjectId === "string" ? body.convertedProjectId.trim().slice(0, 160) : "";

  // The lead's place in its Leads board column, after it's dragged (see lib/board-drop-order.ts).
  const boardOrder = typeof body.boardOrder === "number" && Number.isFinite(body.boardOrder) ? body.boardOrder : null;
  const hasBoardOrder = boardOrder !== null;

  // Its details edited in the Leads pop-up: the changed answers (rawFields key → its new text — merged into what it
  // has), and its name / email / phone to match. Text only, within sensible sizes; no "__" (internal) keys.
  const fieldsPatch: Record<string, string> = {};
  if (body.fieldsPatch && typeof body.fieldsPatch === "object" && !Array.isArray(body.fieldsPatch)) {
    for (const [key, value] of Object.entries(body.fieldsPatch as Record<string, unknown>).slice(0, 80)) {
      const fieldKey = String(key || "").trim();
      if (!fieldKey || fieldKey.startsWith("__") || fieldKey.length > 120 || typeof value !== "string") continue;
      fieldsPatch[fieldKey] = value.slice(0, 10000);
    }
  }
  const hasFieldsPatch = Object.keys(fieldsPatch).length > 0;
  // Its Notes (the lead pop-up's): a note to add (its text — who wrote it and when are worked out here), or one to
  // take off (by its id: the person who wrote it, or an owner / admin). One or the other at a time.
  const addNoteText = typeof body.addNote === "string" ? body.addNote.trim().slice(0, 5000) : "";
  const deleteNoteId = typeof body.deleteNoteId === "string" ? body.deleteNoteId.trim().slice(0, 120) : "";
  const hasNotePatch = Boolean(addNoteText || deleteNoteId);
  const checklistOp = parseLeadChecklistOp(body.checklistOp);
  if (addNoteText && deleteNoteId) {
    return NextResponse.json({ ok: false, error: "one-note-change-at-a-time" }, { status: 400 });
  }
  const contactPatch: Record<string, string> = {};
  for (const field of ["name", "email", "phone"] as const) {
    if (hasFieldsPatch && typeof body[field] === "string") contactPatch[field] = String(body[field]).trim().slice(0, 300);
  }

  if (
    !companyId ||
    !leadId ||
    (!status &&
      !hasDeleteMode &&
      !hasImageUrls &&
      !hasImageItems &&
      !hasAssignmentPatch &&
      !hasBoardOrder &&
      !hasFieldsPatch &&
      !hasNotePatch &&
      !checklistOp)
  ) {
    return NextResponse.json(
      {
        ok: false,
        error: !companyId ? "missing-company-id" : !leadId ? "missing-lead-id" : "missing-patch-fields",
      },
      { status: 400 },
    );
  }
  // Changing a lead needs a signed-in member of this company (the app is the only caller; Zapier's own
  // POST/DELETE use the company's webhook secret instead).
  const callerAccess = await requireCompanyMember(request, companyId);
  if (!callerAccess) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const readOnly = await billingLockedResponse(companyId);
  if (readOnly) return readOnly;

  // A checklist change: read, changed and written back as one (a transaction), so two people ticking items on the
  // same lead at once both keep theirs. On its own — nothing else is changed with it.
  if (checklistOp) {
    const leadRef = adminDb.collection("companies").doc(companyId).collection("leads").doc(leadId);
    const updatedAtIso = new Date().toISOString();
    try {
      const result = await adminDb.runTransaction(async (tx) => {
        const snap = await tx.get(leadRef);
        if (!snap.exists) return { error: "lead-not-found" as const };
        const current = normalizeLeadChecklists((snap.data() ?? {}).checklists);
        let next = current;
        if (checklistOp.type === "add") {
          if (current.some((row) => row.id === checklistOp.checklist.id)) return { checklists: current };
          if (current.length >= LEAD_CHECKLISTS_MAX) return { error: "too-many-checklists" as const };
          next = [...current, checklistOp.checklist];
        } else if (checklistOp.type === "remove") {
          next = current.filter((row) => row.id !== checklistOp.checklistId);
        } else {
          next = current.map((row) =>
            row.id === checklistOp.checklistId
              ? { ...row, items: row.items.map((item) => (item.id === checklistOp.itemId ? { ...item, checked: checklistOp.checked } : item)) }
              : row,
          );
        }
        // (undefined isn't storable — a checklist without addedAt just leaves it out.)
        const stored = next.map((row) => (row.addedAt ? row : { id: row.id, name: row.name, items: row.items }));
        tx.update(leadRef, { checklists: stored, updatedAt: FieldValue.serverTimestamp(), updatedAtIso });
        return { checklists: next };
      });
      if ("error" in result) {
        return NextResponse.json({ ok: false, error: result.error }, { status: result.error === "lead-not-found" ? 404 : 400 });
      }
      return NextResponse.json({ ok: true, leadId, checklists: result.checklists, updatedAtIso });
    } catch {
      return NextResponse.json({ ok: false, error: "lead-checklist-update-failed" }, { status: 500 });
    }
  }

  try {
    const leadRef = adminDb.collection("companies").doc(companyId).collection("leads").doc(leadId);
    const leadSnap = await leadRef.get();
    if (!leadSnap.exists) {
      return NextResponse.json({ ok: false, error: "lead-not-found" }, { status: 404 });
    }

    const updatedAtIso = new Date().toISOString();
    const patch: Record<string, unknown> = {
      updatedAt: FieldValue.serverTimestamp(),
      updatedAtIso,
    };
    const previousStatus = toStr((leadSnap.data() ?? {}).status);
    if (status) {
      patch.status = status;
      // When it went into its status — what "has been in" column automations count from (lib/column-automations-server.ts) —
      // and its history of them, its time in each (lib/time-in-status.ts).
      if (status.toLowerCase() !== previousStatus.toLowerCase()) {
        patch.statusChangedAtIso = updatedAtIso;
        patch.statusHistory = nextLeadStatusHistory((leadSnap.data() ?? {}) as Record<string, unknown>, status, updatedAtIso);
      }
    }
    if (hasBoardOrder) {
      patch.boardOrder = boardOrder;
    }
    if (hasDeleteMode) {
      patch.isDeleted = isDeleted;
      patch.deletedAt = isDeleted ? FieldValue.serverTimestamp() : "";
      patch.deletedAtIso = isDeleted ? updatedAtIso : "";
      if (isDeleted && convertedProjectId) {
        patch.convertedProjectId = convertedProjectId;
        patch.convertedAtIso = updatedAtIso;
      }
    }
    if (hasImageItems) {
      patch.imageItems = normalizedImageItems;
      patch.imageUrls = normalizedImageItems.map((item) => item.url);
    } else if (hasImageUrls) {
      patch.imageUrls = imageUrls;
      patch.imageItems = imageUrls.map((url) => ({ url, name: "" }));
    }
    if (hasAssignmentPatch) {
      patch.assignedToUid = assignedToUid || "";
      patch.assignedToName = assignedToName || "";
      patch.assignedTo = assignedToName || "";
    }
    if (hasFieldsPatch) {
      const existing = (leadSnap.data() ?? {}).rawFields;
      const rawFields = existing && typeof existing === "object" && !Array.isArray(existing) ? (existing as Record<string, unknown>) : {};
      patch.rawFields = { ...rawFields, ...fieldsPatch };
      Object.assign(patch, contactPatch);
    }
    // A note added / taken off — each a single change to the list (arrayUnion / arrayRemove), so two people adding
    // notes at once both keep theirs.
    let addedNote: LeadNote | null = null;
    if (hasNotePatch) {
      const storedNotes = Array.isArray((leadSnap.data() ?? {}).notes) ? ((leadSnap.data() ?? {}).notes as unknown[]) : [];
      if (addNoteText) {
        if (normalizeLeadNotes(storedNotes).length >= LEAD_NOTES_MAX) {
          return NextResponse.json({ ok: false, error: "too-many-notes" }, { status: 400 });
        }
        const callerMembership = await adminDb.collection("companies").doc(companyId).collection("memberships").doc(callerAccess.uid).get();
        addedNote = {
          id: `note_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
          text: addNoteText,
          createdAtIso: updatedAtIso,
          createdByUid: callerAccess.uid,
          createdByName: toStr(callerMembership.data()?.displayName ?? callerMembership.data()?.name) || "A teammate",
        };
        patch.notes = FieldValue.arrayUnion(addedNote);
      } else {
        const stored = storedNotes.find(
          (item) => item && typeof item === "object" && toStr((item as Record<string, unknown>).id) === deleteNoteId,
        );
        if (stored) {
          const isOwnNote = toStr((stored as Record<string, unknown>).createdByUid) === callerAccess.uid;
          if (!isOwnNote && callerAccess.role !== "owner" && callerAccess.role !== "admin") {
            return NextResponse.json({ ok: false, error: "not-your-note" }, { status: 403 });
          }
          patch.notes = FieldValue.arrayRemove(stored);
        }
      }
    }
    await leadRef.update(patch);
    // Moved to another column: its column automations — their people told (not whoever moved it), and on to another
    // column if the one it went into moves things straight away (automatedStatus: where it ended up, for the board), or
    // on to the Dashboard: converted to a project (automatedProjectId — the lead's archived, so the board takes it off).
    let automatedStatus: string | undefined;
    let automatedProjectId: string | undefined;
    if (status && patch.statusChangedAtIso) {
      const automated = await runLeadColumnAutomations({
        companyId,
        leadId,
        leadName: await leadNameForNotification(companyId, (leadSnap.data() ?? {}) as Record<string, unknown>, "A lead"),
        from: { status: previousStatus, subStage: "" },
        to: { status, subStage: "" },
        actorUid: callerAccess.uid,
        siteOrigin: new URL(request.url).origin,
      });
      if (automated.finalStatus.toLowerCase() !== status.toLowerCase()) automatedStatus = automated.finalStatus;
      automatedProjectId = automated.convertedProjectId;
    } else if (hasAssignmentPatch || hasFieldsPatch) {
      // Its assignee or details changed (not moved — a move looks for itself, above): any of its column's automations
      // waiting on their conditions (who it's assigned to, its name…) looked at again — and done, if they hold now.
      const rechecked = await recheckWaitingColumnAutomations({
        companyId,
        board: "leads",
        itemId: leadId,
        actorUid: callerAccess.uid,
        siteOrigin: new URL(request.url).origin,
      });
      if (rechecked && rechecked.finalStatus.toLowerCase() !== (status || previousStatus).toLowerCase()) automatedStatus = rechecked.finalStatus;
      if (rechecked?.convertedProjectId) automatedProjectId = rechecked.convertedProjectId;
    }
    // Assigned to someone new (not themselves): let them know.
    const previousAssigneeUid = toStr((leadSnap.data() ?? {}).assignedToUid);
    const nextAssigneeUid = toStr(assignedToUid);
    if (hasAssignmentPatch && nextAssigneeUid && nextAssigneeUid !== previousAssigneeUid && nextAssigneeUid !== callerAccess.uid) {
      const callerMembership = await adminDb.collection("companies").doc(companyId).collection("memberships").doc(callerAccess.uid).get();
      const assignerName = toStr(callerMembership.data()?.displayName ?? callerMembership.data()?.name) || "A teammate";
      const leadName = await leadNameForNotification(companyId, (leadSnap.data() ?? {}) as Record<string, unknown>);
      await addNotificationAndPush(
        nextAssigneeUid,
        {
          ...notificationText("lead_access", { person: assignerName, lead: leadName }),
          type: "lead_access",
          leadId,
          companyId,
        },
        new URL(request.url).origin,
      );
    }
    return NextResponse.json({
      ok: true,
      leadId,
      status,
      automatedStatus,
      convertedProjectId: automatedProjectId,
      isDeleted,
      assignedToUid: hasAssignmentPatch ? assignedToUid : undefined,
      assignedToName: hasAssignmentPatch ? assignedToName : undefined,
      imageUrls: hasImageItems ? normalizedImageItems.map((item) => item.url) : imageUrls,
      imageItems: hasImageItems ? normalizedImageItems : imageUrls.map((url) => ({ url, name: "" })),
      rawFields: hasFieldsPatch ? patch.rawFields : undefined,
      note: addedNote ?? undefined,
      updatedAtIso,
    });
  } catch {
    return NextResponse.json({ ok: false, error: "lead-status-update-failed" }, { status: 500 });
  }
}

// Permanently deletes archived leads — the Archived page's "Delete permanently" (one or many). Only a
// signed-in member who can work with leads (owner/admin, leads.view or leads.view.others — the same
// access the Archived page's Leads tab needs), only leads that are already archived, and without
// leads.view.others only the ones assigned to them (the only ones they can see). Returns which were
// deleted; anything else is skipped.
async function deleteArchivedLeadsAsMember(request: NextRequest, companyId: string, leadIds: string[]) {
  const access = await requireCompanyMember(request, companyId);
  if (!access) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (!apiHasPermission(access, "leads.view") && !apiHasPermission(access, "leads.view.others")) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const readOnly = await billingLockedResponse(companyId);
  if (readOnly) return readOnly;
  const seesOthers = apiHasPermission(access, "leads.view.others");
  const ids = Array.from(new Set(leadIds.map((id) => toStr(id)).filter(Boolean))).slice(0, 500);
  if (!ids.length) {
    return NextResponse.json({ ok: false, error: "missing-lead-id" }, { status: 400 });
  }
  try {
    const leadsRef = adminDb!.collection("companies").doc(companyId).collection("leads");
    const snaps = await adminDb!.getAll(...ids.map((id) => leadsRef.doc(id)));
    const deletable = snaps.filter((snap) => {
      if (!snap.exists) return false;
      const data = (snap.data() ?? {}) as Record<string, unknown>;
      if (data.isDeleted !== true) return false;
      return seesOthers || toStr(data.assignedToUid) === access.uid;
    });
    const batch = adminDb!.batch();
    deletable.forEach((snap) => batch.delete(snap.ref));
    if (deletable.length > 0) {
      await batch.commit();
    }
    const deleted = deletable.map((snap) => snap.id);
    return NextResponse.json({ ok: true, deleted, skipped: ids.filter((id) => !deleted.includes(id)) });
  } catch {
    return NextResponse.json({ ok: false, error: "lead-delete-failed" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  if (!adminDb || !hasFirebaseAdminConfig) {
    return NextResponse.json({ ok: false, error: "missing-firebase-admin-config" }, { status: 500 });
  }

  const url = new URL(request.url);
  const body = await parseBody(request);
  const companyId = pickFirstNonEmpty(
    body.companyId,
    body.companyID,
    body.company_id,
    url.searchParams.get("companyId"),
    url.searchParams.get("companyID"),
    request.headers.get("x-company-id"),
  );
  // The app's own permanent delete (signed-in member, list of lead ids). Everything below is Zapier's
  // sample-lead clean-up, which uses the company's webhook secret instead.
  if (Array.isArray(body.leadIds)) {
    if (!companyId) {
      return NextResponse.json({ ok: false, error: "missing-company-id" }, { status: 400 });
    }
    return deleteArchivedLeadsAsMember(request, companyId, body.leadIds.map((id) => toStr(id)));
  }
  const token = pickFirstNonEmpty(
    url.searchParams.get("token"),
    request.headers.get("x-zapier-secret"),
    body.token,
    body.webhookSecret,
    body.zapierSecret,
  );
  const sampleOnly = ["1", "true", "yes"].includes(
    pickFirstNonEmpty(body.sampleOnly, url.searchParams.get("sampleOnly")).toLowerCase(),
  );

  if (!companyId || !token) {
    return NextResponse.json(
      {
        ok: false,
        error: !companyId ? "missing-company-id" : "missing-webhook-token",
      },
      { status: 400 },
    );
  }
  if (!sampleOnly) {
    return NextResponse.json({ ok: false, error: "missing-delete-mode" }, { status: 400 });
  }

  const companySnap = await adminDb.collection("companies").doc(companyId).get().catch(() => null);
  const companyDoc = companySnap?.exists ? ((companySnap.data() ?? {}) as Record<string, unknown>) : null;
  if (!companyDoc) {
    return NextResponse.json({ ok: false, error: "company-not-found" }, { status: 404 });
  }
  const zapier = readZapierLeadsConfig(companyDoc);

  if (!zapier.enabled) {
    return NextResponse.json({ ok: false, error: "zapier-leads-disabled" }, { status: 403 });
  }
  if (!zapier.webhookSecret) {
    return NextResponse.json({ ok: false, error: "missing-company-webhook-secret" }, { status: 403 });
  }
  if (zapier.webhookSecret !== token) {
    return NextResponse.json({ ok: false, error: "webhook-token-mismatch" }, { status: 403 });
  }

  try {
    const snap = await adminDb
      .collection("companies")
      .doc(companyId)
      .collection("leads")
      .limit(500)
      .get();
    const sampleDocs = snap.docs.filter((docSnap) => {
      const data = (docSnap.data() ?? {}) as Record<string, unknown>;
      const rawFields =
        data.rawFields && typeof data.rawFields === "object"
          ? (data.rawFields as Record<string, unknown>)
          : {};
      return rawFields.__sampleLead === true;
    });
    const batch = adminDb.batch();
    sampleDocs.forEach((docSnap) => batch.delete(docSnap.ref));
    if (sampleDocs.length > 0) {
      await batch.commit();
    }
    return NextResponse.json({ ok: true, deleted: sampleDocs.length });
  } catch {
    return NextResponse.json({ ok: false, error: "lead-delete-failed" }, { status: 500 });
  }
}
