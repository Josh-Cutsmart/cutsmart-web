import { authorizedFetch } from "@/lib/api-fetch";
import { splitProtectedCompanyPatch } from "@/lib/company-protected-settings";
import { cachedValue, invalidateCompanyCache, invalidateUserCache, readCompanyDocCached, readUserDocCached } from "@/lib/firestore-cache";
import { fetchBonusLock, noteProjectCompleted, noteProjectDeleted, noteProjectReopened } from "@/lib/completed-projects";
import {
  collection,
  collectionGroup,
  deleteDoc,
  deleteField,
  doc,
  type DocumentReference,
  arrayUnion,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  type QueryDocumentSnapshot,
  updateDoc,
  increment,
  where,
  writeBatch,
} from "@/lib/firestore-client";
import { auth, db, hasFirebaseConfig, storage } from "@/lib/firebase";
import { deleteObject, listAll, ref as storageRef, type StorageReference } from "firebase/storage";
import { isPreviewMode } from "@/lib/preview-mode";
import { mergeSpecsGrids } from "@/lib/specs-grid-merge";
import { mergeKitchenDrawing } from "@/lib/drawing-merge";
import {
  automationConditionsMet,
  automationItemFacts,
  automationsSetOffByMove,
  columnActionsSetOffByMove,
  columnAutomationAssignedText,
  columnAutomationsEnteredBy,
  columnAutomationStayMs,
  HAS_WAITING_COLUMN_AUTOMATIONS_FIELD,
  normalizeWaitingColumnAutomations,
  readyWaitingColumnAutomations,
  WAITING_COLUMN_AUTOMATIONS_FIELD,
  waitingAfterMove,
  type AutomationItemFacts,
  columnAutomationColumnLabel,
  columnAutomationMoveNoticeText,
  columnAutomationNotificationText,
  columnAutomationRecipients,
  columnMoveSetOffByMove,
  columnMoveTarget,
  COLUMN_AUTOMATION_NOTIFICATION_TYPE,
  COLUMN_MOVE_CHAIN_LIMIT,
  normalizeColumnAutomations,
  SCHEDULED_COLUMN_MOVE_DUE_FIELD,
  SCHEDULED_COLUMN_MOVE_FIELD,
  scheduledColumnMoveFor,
  type BoardSpot,
  type ColumnAutomation,
  type ColumnAutomationRun,
  type ColumnAutomationRunFields,
  type ColumnAutomationTrigger,
  COLUMN_AUTOMATION_RUNS_COLLECTION,
  columnAutomationRunFor,
  normalizeColumnAutomationRun,
} from "@/lib/column-automations";
import { fetchCompanyAccess, type CompanyAccessInfo } from "@/lib/membership";
import { mockChanges, mockCutlists, mockProjects, mockQuotes } from "@/lib/mock-data";
import { normalizeSpecsGrid, normalizeSpecsGridVersion, quoteGridTotalText, type SpecsGrid, type SpecsGridVersion } from "@/lib/specs-grid-types";
import {
  completedStatusMatcher,
  isPastArchiveDelay,
  matchesArchivedFilter,
  normalizeProjectArchiveDelay,
  PROJECTS_ARCHIVED_EVENT,
  withProjectArchiveFields,
  type ArchivedFilter,
  type ProjectsArchivedDetail,
} from "@/lib/project-archive";
import type { ProductComparison } from "@/lib/cutlist-types";
import type { ChecklistTemplate, Cutlist, Project, ProjectChange, ProjectChecklist, ProjectImageItem, SalesQuote } from "@/lib/types";
import { normalizeWhatsNewHighlights, type UpdateChangelogEntry } from "@/lib/update-notes-utils";
import { buildLeadRow } from "@/lib/lead-row";
import { normalizeLeadStatusHistory, type LeadStatusVisit } from "@/lib/time-in-status";
import { normalizeQuoteDiscount, normalizeQuoteDiscountNotice, type QuoteDiscount, type QuoteDiscountAnswer, type QuoteDiscountNotice } from "@/lib/quote-discount";
import { mergeCutlistRows, mergeStoredCutlistRows } from "@/lib/cutlist-merge";

function toIsoString(value: unknown, fallback = "") {
  if (!value) {
    return fallback;
  }

  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "object" && value !== null && "toDate" in value) {
    const maybeTimestamp = value as { toDate: () => Date };
    return maybeTimestamp.toDate().toISOString();
  }

  return fallback;
}

function normalizeChangelogVersionId(version: string): string {
  return String(version || "").trim().toLowerCase();
}

function appChangelogVersionsCollectionRef() {
  return collection(db!, "Application", "changelog", "versions");
}

function appChangelogReportsCollectionRef() {
  return collection(db!, "Application", "changelog", "Reports");
}

function appChangelogSuggestedFeaturesCollectionRef() {
  return collection(db!, "Application", "changelog", "Suggested feature");
}

function appChangelogCollectionRefForKind(kind: AppReportKind) {
  return kind === "feature"
    ? appChangelogSuggestedFeaturesCollectionRef()
    : appChangelogReportsCollectionRef();
}

function toProjectStatus(raw: unknown): Project["status"] {
  const value = String(raw ?? "").toLowerCase();
  if (value.includes("complete")) {
    return "complete";
  }
  if (value.includes("production") || value.includes("running") || value.includes("cnc")) {
    return "in-production";
  }
  if (value.includes("approved")) {
    return "approved";
  }
  if (value.includes("quote") || value.includes("new") || value.includes("draft")) {
    return "quoted";
  }
  return "draft";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function readStringCandidate(value: unknown): string {
  if (value == null) return "";
  const text = String(value).trim();
  return text;
}

function pickFirstString(data: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = readStringCandidate(data[key]);
    if (value) return value;
  }
  return "";
}

function parseCutlistContainer(data: Record<string, unknown>): Record<string, unknown> | null {
  const rawCutlist = data.cutlist;
  const cutlistObj = rawCutlist && typeof rawCutlist === "object" ? { ...(rawCutlist as Record<string, unknown>) } : null;
  const cutlistRows = Array.isArray(cutlistObj?.rows) ? (cutlistObj?.rows as unknown[]) : [];

  const rawCutlistJson = data.cutlistJson;
  const cutlistJsonObj =
    rawCutlistJson && typeof rawCutlistJson === "object" ? { ...(rawCutlistJson as Record<string, unknown>) } : null;
  const cutlistJsonRows = Array.isArray(cutlistJsonObj?.rows) ? (cutlistJsonObj?.rows as unknown[]) : [];

  // Prefer non-empty row source. Legacy docs often keep stale empty `cutlist`
  // while live data is in `cutlistJson`.
  if (cutlistRows.length > 0) {
    return cutlistObj;
  }
  if (cutlistJsonRows.length > 0) {
    return cutlistJsonObj;
  }

  if (cutlistObj) {
    return cutlistObj;
  }
  if (cutlistJsonObj) {
    return cutlistJsonObj;
  }

  if (typeof rawCutlistJson === "string" && rawCutlistJson.trim()) {
    try {
      const parsed = JSON.parse(rawCutlistJson);
      if (Array.isArray(parsed)) {
        return { rows: parsed as unknown[] };
      }
      if (parsed && typeof parsed === "object") {
        return { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      // ignore invalid legacy cutlist json payload
    }
  }

  return null;
}

// Exported for use-project-cutlist.ts's legacy-field fallback read — reused rather than
// reimplemented, so the `cutlist` vs `cutlistJson` priority logic only lives in one place.
export function parseCutlistRows(data: Record<string, unknown>): unknown[] {
  const container = parseCutlistContainer(data);
  if (!container) {
    return [];
  }
  return Array.isArray(container.rows) ? (container.rows as unknown[]) : [];
}

// Reads a field of the project's sales data (sales → projectSettings.sales → salesJson →
// projectSettings.salesJson, each optionally a JSON string) directly off a raw Firestore document
// instead of an already-normalized
// Project object — used by the lazy sales-grid/initial-measure-cutlist subcollection hooks' own
// legacy fallback, since normalizeProject no longer parses these fields into `project` at all.
export function extractLegacySalesFieldFromRawDoc(data: Record<string, unknown>, key: string): unknown {
  const asObject = (value: unknown): Record<string, unknown> | null => {
    if (value && typeof value === "object") return value as Record<string, unknown>;
    if (typeof value === "string" && value.trim()) {
      try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    }
    return null;
  };
  const projectSettings = asObject(data.projectSettings) ?? {};
  // The top-level `sales` first — it's the copy that's kept up to date (see withoutLegacyCopies).
  const candidates: unknown[] = [data.sales, projectSettings.sales, data.salesJson, projectSettings.salesJson];
  for (const candidate of candidates) {
    const parsed = asObject(candidate);
    if (parsed && key in parsed) return parsed[key];
  }
  return undefined;
}

// Exported for use-project-images.ts's legacy-field fallback read.
export function normalizeProjectImageItems(value: unknown): ProjectImageItem[] {
  if (!Array.isArray(value)) return [];
  const items: ProjectImageItem[] = [];
  for (const item of value) {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    const url = String(row?.url ?? "").trim();
    if (!url) continue;
    const annotations = Array.isArray(row?.annotations)
      ? row.annotations
          .map((annotation) => {
            const next =
              annotation && typeof annotation === "object"
                ? (annotation as Record<string, unknown>)
                : null;
            const id = String(next?.id ?? "").trim();
            const note = String(next?.note ?? "").trim();
            const x = Number(next?.x);
            const y = Number(next?.y);
            if (!id || !note || !Number.isFinite(x) || !Number.isFinite(y)) return null;
            const xPx = Number(next?.xPx);
            const yPx = Number(next?.yPx);
            return {
              id,
              note,
              x: Math.min(100, Math.max(0, x)),
              y: Math.min(100, Math.max(0, y)),
              xPx: Number.isFinite(xPx) ? Math.max(0, xPx) : undefined,
              yPx: Number.isFinite(yPx) ? Math.max(0, yPx) : undefined,
              createdByName: String(next?.createdByName ?? "").trim(),
              createdByColor: String(next?.createdByColor ?? "").trim(),
            };
          })
          .filter(Boolean) as NonNullable<ProjectImageItem["annotations"]>
      : [];
    items.push({
      url,
      name: String(row?.name ?? "").trim(),
      annotations,
    });
    if (items.length >= 10) break;
  }
  return items;
}

// Exported for use-project-checklists.ts — reused for both the legacy embedded-field fallback
// read and the (per-checklist, id-injected) new subcollection read, so the validation/shape
// logic only lives in one place.
export function normalizeProjectChecklists(value: unknown): ProjectChecklist[] {
  if (!Array.isArray(value)) return [];
  const checklists: ProjectChecklist[] = [];
  for (const entry of value) {
    const row = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : null;
    const id = String(row?.id ?? "").trim();
    const name = String(row?.name ?? "").trim();
    if (!id || !name) continue;
    const rawItems = Array.isArray(row?.items) ? row.items : [];
    const items = rawItems
      .map((item) => {
        const itemRow = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
        const itemId = String(itemRow?.id ?? "").trim();
        const text = String(itemRow?.text ?? "").trim();
        if (!itemId || !text) return null;
        return { id: itemId, text, checked: Boolean(itemRow?.checked) };
      })
      .filter((item): item is { id: string; text: string; checked: boolean } => item !== null);
    checklists.push({ id, name, items, addedAt: String(row?.addedAt ?? "").trim() || undefined });
  }
  return checklists;
}

// A project's per-person access grants (projectSettings' projectPermissionsByUid / userAccessByUid / memberAccessByUid),
// on their own — all a lightweight project keeps of its settings.
function lightweightProjectAccessSettings(raw: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const source = raw as Record<string, unknown>;
  for (const key of ["projectPermissionsByUid", "userAccessByUid", "memberAccessByUid"]) {
    if (source[key] && typeof source[key] === "object") out[key] = source[key];
  }
  return out;
}

function normalizeProject(id: string, data: Record<string, unknown>, options?: { lightweight?: boolean }): Project {
  const lightweight = options?.lightweight === true;
  const clientBlock =
    asRecord(data.clientDetails) ??
    asRecord(data.client) ??
    asRecord(data.general) ??
    asRecord(data.projectDetails) ??
    {};

  // Lightweight mode (dashboard list rendering) skips every field below that the dashboard
  // never reads, so opening the dashboard doesn't pay for parsing every project's full
  // cutlist/sales/checklist/image payload just to show a name and a status pill.
  // (Lightweight still keeps who's been given access to just this project — canUserViewProject judges a list's projects
  // by it, as it does one opened on its own.)
  const settings = lightweight
    ? lightweightProjectAccessSettings(data.projectSettings)
    : typeof data.projectSettings === "object" && data.projectSettings !== null
      ? ({ ...(data.projectSettings as Record<string, unknown>) } as Record<string, unknown>)
      : ({} as Record<string, unknown>);
  if (!lightweight && !Object.keys(settings).length && typeof data.projectSettingsJson === "string" && data.projectSettingsJson.trim()) {
    try {
      const parsed = JSON.parse(data.projectSettingsJson);
      if (parsed && typeof parsed === "object") {
        Object.assign(settings, parsed as Record<string, unknown>);
      }
    } catch {
      // ignore legacy invalid json payload
    }
  }

  let salesPayload: Record<string, unknown> | null = null;
  if (!lightweight) {
    const salesRaw = data.sales;
    if (salesRaw && typeof salesRaw === "object") {
      salesPayload = { ...(salesRaw as Record<string, unknown>) };
    } else if (typeof salesRaw === "string" && salesRaw.trim()) {
      try {
        const parsed = JSON.parse(salesRaw);
        if (parsed && typeof parsed === "object") {
          salesPayload = { ...(parsed as Record<string, unknown>) };
        }
      } catch {
        // ignore invalid legacy string payload
      }
    }
    if (!salesPayload && typeof data.salesJson === "string" && data.salesJson.trim()) {
      try {
        const parsed = JSON.parse(data.salesJson);
        if (parsed && typeof parsed === "object") {
          salesPayload = { ...(parsed as Record<string, unknown>) };
        }
      } catch {
        // ignore invalid legacy string payload
      }
    }
    if (salesPayload) {
      // quoteGrid/specificationsGrid/initialCutlist moved to their own subcollections (see
      // fetchSalesGridData/saveSalesGridData and cutlistData's "initialMeasure" kind) — the
      // heaviest fields in this blob, stripped here so they're never parsed/held in memory on a
      // plain project open, lightweight or not. The project page fetches them itself, lazily.
      // quoteGridLastClosedVersion is deliberately NOT included here — it stays embedded (small,
      // not an ever-growing array, and tightly coupled to the Quote grid's own staleness-
      // detection logic in a way that isn't worth the risk of extracting in this pass).
      // The top-level `sales` is the one copy kept up to date (see withoutLegacyCopies), so its values
      // win over a `projectSettings.sales` left behind by older saves (merged, so nothing that's only
      // in the older copy is lost).
      const trimmedSales = { ...(asRecord(settings.sales) ?? {}), ...salesPayload };
      delete trimmedSales.quoteGrid;
      delete trimmedSales.specificationsGrid;
      delete trimmedSales.initialCutlist;
      settings.sales = trimmedSales;
    }

    if (typeof data.productionTempEdit === "object" && data.productionTempEdit !== null && !("productionTempEdit" in settings)) {
      settings.productionTempEdit = data.productionTempEdit as Record<string, unknown>;
    }
  }

  const customer = pickFirstString(data, ["customer", "clientName", "client", "client_name"]) ||
    pickFirstString(clientBlock, ["name", "clientName", "client", "customer"]);
  const clientFirstName = pickFirstString(data, ["clientFirstName", "customerFirstName", "firstName"]) ||
    pickFirstString(clientBlock, ["clientFirstName", "customerFirstName", "firstName"]);
  const clientLastName = pickFirstString(data, ["clientLastName", "customerLastName", "lastName"]) ||
    pickFirstString(clientBlock, ["clientLastName", "customerLastName", "lastName"]);
  const clientPhone = pickFirstString(data, ["clientPhone", "clientNumber", "clientMobile", "phone"]) ||
    pickFirstString(clientBlock, ["phone", "mobile", "clientPhone", "clientNumber"]);
  const clientEmail = pickFirstString(data, ["clientEmail", "email"]) ||
    pickFirstString(clientBlock, ["email", "clientEmail"]);
  const clientAddress = pickFirstString(data, ["clientAddress", "projectAddress", "address"]) ||
    pickFirstString(clientBlock, ["address", "clientAddress", "projectAddress"]);
  const notes = pickFirstString(data, ["notes", "projectNotes", "description"]) ||
    pickFirstString(clientBlock, ["notes", "projectNotes", "description"]);
  const designNotes = pickFirstString(data, ["designNotes"]);
  const productionNotes = pickFirstString(data, ["productionNotes"]);
  const remedials = pickFirstString(data, ["remedials"]);
  const contractorNotesRaw = asRecord(data.contractorNotes);
  const contractorNotes = contractorNotesRaw
    ? Object.fromEntries(
        Object.entries(contractorNotesRaw).map(([key, value]) => [key, String(value ?? "")]),
      )
    : undefined;
  const createdByName = pickFirstString(data, [
    "createdByName",
    "creatorName",
    "createdBy",
    "ownerName",
    "createdByDisplayName",
  ]);
  // Never parsed here anymore, lightweight or not — images/files moved to their own
  // subcollection (see fetchProjectMediaData/saveProjectImagesData/saveProjectFilesData); the
  // project page fetches and merges them into its own `project` state itself, lazily.
  const projectImageItems: ProjectImageItem[] = [];
  const projectImages: string[] = [];
  const notifySubscriptionOverridesRaw = asRecord(data.notifySubscriptionOverrides);
  const notifySubscriptionOverrides = notifySubscriptionOverridesRaw
    ? Object.fromEntries(
        Object.entries(notifySubscriptionOverridesRaw).map(([key, value]) => [key, Boolean(value)]),
      )
    : undefined;

  const project: Project = {
    id,
    companyId: String(data.companyId ?? ""),
    clientId: String(data.clientId ?? "").trim() || undefined,
    name: String(data.name ?? "Untitled Project"),
    customer: customer || "Unknown Customer",
    createdAt: toIsoString(data.createdAtIso ?? data.createdAt, new Date().toISOString()),
    createdByUid: String(data.createdByUid ?? data.ownerUid ?? ""),
    createdByName: createdByName || "Unknown",
    assignedToUid: pickFirstString(data, ["assignedToUid", "assignedUid", "projectAssignedUid"]) || undefined,
    assignedToName: pickFirstString(data, ["assignedToName", "assignedName", "projectAssignedName"]) || undefined,
    notifySubscriptionOverrides,
    status: toProjectStatus(data.status),
    statusLabel: String(data.status ?? "New"),
    priority: (String(data.priority ?? "medium") as Project["priority"]),
    updatedAt: toIsoString(data.updatedAtIso ?? data.updatedAt, new Date().toISOString()),
    deletedAt: toIsoString(data.deletedAtIso ?? data.deletedAt, ""),
    completedAtIso: toIsoString(data.completedAtIso ?? data.completedAt, "") || undefined,
    dueDate: String(data.dueDate ?? data.due ?? ""),
    // Used to fall back to the parsed cutlist's row count when this wasn't already stored on the
    // doc — cutlist rows are no longer parsed here at all (moved to their own subcollection, see
    // fetchCutlistData/saveCutlistData), so this is now just the stored value, defaulting to 0.
    // Nothing in the project page reads this field; a live "sheets used" number is recomputed
    // from the cutlist itself and synced to a separate companyStats doc instead.
    estimatedSheets: Number(data.estimatedSheets ?? 0),
    // No assignee stored → fall back to whoever created it, rather than the literal word
    // "Unassigned" — a project always has a real point of contact even before someone
    // deliberately assigns it to a specific staff member.
    assignedTo: pickFirstString(data, ["assignedTo", "assignedToName", "assignedName"]) || createdByName || "Unknown",
    tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    notes,
    designNotes,
    productionNotes,
    remedials,
    contractorNotes,
    clientFirstName,
    clientLastName,
    clientPhone,
    clientEmail,
    clientAddress,
    region: String(data.region ?? ""),
    // Never parsed here anymore either — see the projectImageItems/projectImages comment above.
    projectFiles: [],
    projectImages: projectImages.length ? projectImages : projectImageItems.map((item) => item.url),
    projectImageItems,
    dashboardCompleteStatusId: String(data.dashboardCompleteStatusId ?? "").trim() || undefined,
    dashboardSubStageId: String(data.dashboardSubStageId ?? "").trim() || undefined,
    statusHistory: (() => {
      if (!Array.isArray(data.statusHistory)) return undefined;
      const entries = data.statusHistory
        .map((entry) => (entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {}))
        .map((entry) => ({
          status: String(entry.status ?? "").trim(),
          atIso: String(entry.atIso ?? "").trim(),
          ...(typeof entry.subStage === "string" ? { subStage: entry.subStage.trim() } : {}),
        }))
        .filter((entry) => entry.status && entry.atIso);
      return entries.length ? entries : undefined;
    })(),
    sourceLeadId: String(data.sourceLeadId ?? "").trim() || undefined,
    isPurged: data.isPurged === true || undefined,
    isSmallJob: data.isSmallJob === true || undefined,
    purgedAtIso: data.isPurged === true ? toIsoString(data.purgedAtIso, "") || undefined : undefined,
    dashboardBoardOrder:
      typeof data.dashboardBoardOrder === "number" && Number.isFinite(data.dashboardBoardOrder) ? data.dashboardBoardOrder : undefined,
    productionUnlockRequests: (() => {
      const raw = data.productionUnlockRequests;
      if (!raw || typeof raw !== "object") return undefined;
      const out: Record<string, { requestedAtIso: string; name: string }> = {};
      for (const [uid, value] of Object.entries(raw as Record<string, unknown>)) {
        const row = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
        const requestedAtIso = String(row.requestedAtIso ?? "").trim();
        if (uid && requestedAtIso) out[uid] = { requestedAtIso, name: String(row.name ?? "").trim() };
      }
      return Object.keys(out).length ? out : undefined;
    })(),
    quoteDiscount: normalizeQuoteDiscount(data.quoteDiscount) ?? undefined,
    projectSettings: settings,
    salesStoredAsFields:
      Boolean(data.sales) && typeof data.sales === "object" && !Array.isArray(data.sales) && !("salesJson" in data) ? true : undefined,
    settingsOnlyInTextCopy:
      !(typeof data.projectSettings === "object" && data.projectSettings !== null && Object.keys(data.projectSettings).length) &&
      typeof data.projectSettingsJson === "string" &&
      data.projectSettingsJson.trim()
        ? true
        : undefined,
    // Never parsed here anymore, lightweight or not — cutlist rows moved to their own
    // subcollection; the project page fetches them itself, lazily, via useProjectCutlist.
    cutlist: undefined,
    // Never parsed here anymore, lightweight or not — checklists moved to their own
    // subcollection (one doc per checklist); the project page fetches them itself, lazily, via
    // useProjectChecklists.
    checklists: [],
  };
  // isArchived/archivedAtIso/archiveRestoredAtIso (see lib/project-archive.ts) — not on the shared
  // Project type, so they're read back through that file's helpers.
  return withProjectArchiveFields(project, data);
}

// A company's projects (companies/{companyId}/jobs, every one — archived and deleted too), read live and shared by
// everything that needs them all: the Dashboard, the Calendar, the Archived page, the daily auto-archive, the tag
// counts, the contacts fallback. They used to be read in full on every visit to each (every project, each time); now
// the first read is the whole list and after that Firestore sends just what changes, so going back to any of them
// costs nothing. The read is kept open COMPANY_JOBS_LINGER_MS after it was last asked for, then stopped (each project
// that changes while it's open costs one read). If this browser can't read them live, it reads them once each time
// instead, as before (and doesn't try live again this session).
const COMPANY_JOBS_LINGER_MS = 15 * 60 * 1000;
// (How long this device's copy is held back for the server's, as a read starts: longer and it's taken as being offline,
// the server's still shown as it arrives.)
const COMPANY_JOBS_SERVER_WAIT_MS = 2000;
type SharedCompanyJobs = {
  docs: QueryDocumentSnapshot[] | null;
  // Whether `docs` can be handed out: the server's been heard from, or it's been waited on long enough.
  settled: boolean;
  ready: Promise<QueryDocumentSnapshot[]>;
  stop: () => void;
  lingerTimer: ReturnType<typeof setTimeout> | null;
};
const sharedCompanyJobs = new Map<string, SharedCompanyJobs>();
const companyJobsLiveRefused = new Set<string>();
const companyJobsListeners = new Map<string, Set<() => void>>();

// Told whenever one of a company's projects is added or changed, by anyone, for as long as it's asked (and the read stays
// open that long). fetchProjects then has the latest, at no further cost.
export function subscribeCompanyJobsChanged(companyId: string, listener: () => void): () => void {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return () => {};
  const listeners = companyJobsListeners.get(cid) ?? new Set<() => void>();
  companyJobsListeners.set(cid, listeners);
  listeners.add(listener);
  void companyJobsDocs(cid).catch(() => undefined);
  return () => {
    listeners.delete(listener);
  };
}

async function companyJobsDocs(companyId: string): Promise<QueryDocumentSnapshot[]> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return [];
  const database = db;
  if (companyJobsLiveRefused.has(cid)) return (await getDocs(collection(database, "companies", cid, "jobs"))).docs;
  let shared = sharedCompanyJobs.get(cid);
  if (!shared) {
    let settle: { resolve: (docs: QueryDocumentSnapshot[]) => void; reject: (error: unknown) => void } | null = null;
    const ready = new Promise<QueryDocumentSnapshot[]>((resolve, reject) => {
      settle = { resolve, reject };
    });
    const created: SharedCompanyJobs = { docs: null, settled: false, ready, stop: () => {}, lingerTimer: null };
    sharedCompanyJobs.set(cid, created);
    let serverWait: ReturnType<typeof setTimeout> | null = null;
    const settleNow = () => {
      if (serverWait) clearTimeout(serverWait);
      serverWait = null;
      if (created.settled || !created.docs) return;
      created.settled = true;
      settle?.resolve(created.docs);
    };
    created.stop = onSnapshot(
      collection(database, "companies", cid, "jobs"),
      // (With its metadata's changes: the first news can be this device's copy, as it was when last open — cards added or
      // moved since missing — and the server's only says so here when nothing else has changed.)
      { includeMetadataChanges: true },
      (snap) => {
        const firstNews = !created.docs;
        created.docs = snap.docs;
        if (!snap.metadata.fromCache || isPreviewMode() || (typeof navigator !== "undefined" && navigator.onLine === false)) settleNow();
        else if (!created.settled && !serverWait) serverWait = setTimeout(settleNow, COMPANY_JOBS_SERVER_WAIT_MS);
        if (!firstNews && snap.docChanges().length > 0) companyJobsListeners.get(cid)?.forEach((listener) => listener());
      },
      (error) => {
        // Firestore's already dropped the listen. Not tried live again (see above); whoever's waiting reads once instead.
        if (serverWait) clearTimeout(serverWait);
        companyJobsLiveRefused.add(cid);
        if (sharedCompanyJobs.get(cid) === created) sharedCompanyJobs.delete(cid);
        if (created.lingerTimer) clearTimeout(created.lingerTimer);
        settle?.reject(error);
      },
    );
    shared = created;
  }
  // Asked for again: kept open another COMPANY_JOBS_LINGER_MS from now.
  const entry = shared;
  if (entry.lingerTimer) clearTimeout(entry.lingerTimer);
  const stopWhenDone = () => {
    // (Someone still wanting its news: kept open another while.)
    if (companyJobsListeners.get(cid)?.size) {
      entry.lingerTimer = setTimeout(stopWhenDone, COMPANY_JOBS_LINGER_MS);
      return;
    }
    if (sharedCompanyJobs.get(cid) === entry) sharedCompanyJobs.delete(cid);
    entry.stop();
  };
  entry.lingerTimer = setTimeout(stopWhenDone, COMPANY_JOBS_LINGER_MS);
  if (entry.settled && entry.docs) return entry.docs;
  try {
    return await entry.ready;
  } catch {
    return (await getDocs(collection(database, "companies", cid, "jobs"))).docs;
  }
}

async function syncCompanyProjectTagUsage(companyId: string): Promise<void> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) {
    return;
  }
  try {
    const jobsSnap = { docs: await companyJobsDocs(cid) };
    const counts = new Map<string, { value: string; count: number }>();

    for (const item of jobsSnap.docs) {
      const data = item.data() as Record<string, unknown>;
      const tags = Array.isArray(data.tags) ? data.tags : [];
      const uniqueInProject = new Set<string>();
      for (const rawTag of tags) {
        const value = String(rawTag ?? "").trim();
        if (!value) continue;
        const key = value.toLowerCase();
        if (uniqueInProject.has(key)) continue;
        uniqueInProject.add(key);
        const existing = counts.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          counts.set(key, { value, count: 1 });
        }
      }
    }

    const sorted = Array.from(counts.values()).sort(
      (a, b) => b.count - a.count || a.value.localeCompare(b.value),
    );

    invalidateCompanyCache(cid);
    await updateDoc(doc(db, "companies", cid), {
      projectTagUsage: {
        tags: sorted.map((row) => ({ value: row.value, count: row.count })),
      },
      updatedAtIso: new Date().toISOString(),
    });
  } catch {
    // Best-effort sync only.
  }
}

function normalizeTagList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return Array.from(
    new Set(
      values
        .map((item) => String(item || "").trim())
        .filter(Boolean),
    ),
  ).slice(0, 5);
}

async function patchCompanyTagUsageByDelta(
  companyId: string,
  previousTags: string[],
  nextTags: string[],
): Promise<void> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return;
  try {
    const companyRef = doc(db, "companies", cid);
    const companySnap = await getDoc(companyRef);
    const existingRaw = companySnap.exists()
      ? ((companySnap.data() as Record<string, unknown>)?.projectTagUsage as Record<string, unknown> | undefined)
      : undefined;
    const existingRows = Array.isArray(existingRaw?.tags) ? existingRaw?.tags : [];
    const usage = new Map<string, { value: string; count: number }>();
    for (const row of existingRows) {
      if (!row || typeof row !== "object") continue;
      const item = row as Record<string, unknown>;
      const value = String(item.value ?? "").trim();
      if (!value) continue;
      const key = value.toLowerCase();
      const count = Number(item.count ?? 0);
      usage.set(key, { value, count: Number.isFinite(count) ? count : 0 });
    }

    const prevSet = new Set(previousTags.map((v) => v.toLowerCase()));
    const nextSet = new Set(nextTags.map((v) => v.toLowerCase()));

    for (const prev of previousTags) {
      const key = prev.toLowerCase();
      if (nextSet.has(key)) continue;
      const row = usage.get(key);
      if (!row) continue;
      row.count = Math.max(0, row.count - 1);
      if (row.count <= 0) usage.delete(key);
    }

    for (const next of nextTags) {
      const key = next.toLowerCase();
      if (prevSet.has(key)) continue;
      const row = usage.get(key);
      if (row) {
        row.count += 1;
      } else {
        usage.set(key, { value: next, count: 1 });
      }
    }

    const tags = Array.from(usage.values()).sort(
      (a, b) => b.count - a.count || a.value.localeCompare(b.value),
    );

    invalidateCompanyCache(cid);
    await updateDoc(companyRef, {
      projectTagUsage: {
        tags: tags.map((row) => ({ value: row.value, count: row.count })),
      },
      updatedAtIso: new Date().toISOString(),
    });
  } catch {
    await syncCompanyProjectTagUsage(cid);
  }
}

export async function updateCompanyProjectTagUsage(
  companyId: string,
  previousTags: string[],
  nextTags: string[],
): Promise<void> {
  const cid = String(companyId || "").trim();
  if (!cid) return;
  await patchCompanyTagUsageByDelta(cid, normalizeTagList(previousTags), normalizeTagList(nextTags));
}

export async function resyncCompanyProjectTagUsage(companyId: string): Promise<void> {
  const cid = String(companyId || "").trim();
  if (!cid) return;
  await syncCompanyProjectTagUsage(cid);
}

function normalizeJobProject(companyId: string, docSnap: QueryDocumentSnapshot, lightweight?: boolean): Project {
  const data = (docSnap.data() ?? {}) as Record<string, unknown>;
  const projectId = String(data.id ?? docSnap.id);
  const normalized = normalizeProject(projectId, data, { lightweight });
  normalized.companyId = companyId;
  return normalized;
}

function normalizeCompanyStaffDisplayNameOverrides(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, string> = {};
  for (const [rawUid, rawValue] of Object.entries(raw as Record<string, unknown>)) {
    const uid = String(rawUid || "").trim();
    const name = String(rawValue ?? "").trim();
    if (uid && name) {
      out[uid] = name;
    }
  }
  return out;
}

function normalizeCompanyStaffRoleOverrides(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, string> = {};
  for (const [rawUid, rawValue] of Object.entries(raw as Record<string, unknown>)) {
    const uid = String(rawUid || "").trim();
    const roleId = String(rawValue ?? "").trim().toLowerCase().replace(/\s+/g, "_");
    if (uid && roleId) {
      out[uid] = roleId;
    }
  }
  return out;
}

function applyCompanyStaffDisplayNameOverridesToProject(
  project: Project,
  displayNameOverridesByUid: Record<string, string>,
): Project {
  const createdByUid = String(project.createdByUid || "").trim();
  const assignedToUid = String(project.assignedToUid || "").trim();
  const createdByNameOverride = createdByUid ? displayNameOverridesByUid[createdByUid] : "";
  const assignedToNameOverride = assignedToUid ? displayNameOverridesByUid[assignedToUid] : "";
  if (!createdByNameOverride && !assignedToNameOverride) {
    return project;
  }
  return {
    ...project,
    createdByName: createdByNameOverride || project.createdByName,
    assignedToName: assignedToNameOverride || project.assignedToName,
    assignedTo: assignedToNameOverride || project.assignedTo,
  };
}

function normalizeQuote(id: string, data: Record<string, unknown>): SalesQuote {
  return {
    id,
    projectId: String(data.projectId ?? ""),
    value: Number(data.value ?? 0),
    currency: (String(data.currency ?? "NZD") as SalesQuote["currency"]),
    stage: (String(data.stage ?? "lead") as SalesQuote["stage"]),
    updatedAt: toIsoString(data.updatedAt, new Date().toISOString()),
  };
}

function normalizeChange(id: string, data: Record<string, unknown>): ProjectChange {
  const details = String(data.details ?? "").trim();
  return {
    id,
    projectId: String(data.projectId ?? ""),
    actor: String(data.actor ?? "System"),
    action: String(data.action ?? "Updated"),
    details: details || undefined,
    at: toIsoString(data.at, new Date().toISOString()),
  };
}

async function fetchCompanyIdsForUser(uid: string): Promise<string[]> {
  if (!db || !uid) {
    return [];
  }
  // The user's own profile (users/{uid}.companyId / activeCompanyId), through the shared cache — the
  // same read sign-in already made. A collectionGroup("memberships") documentId() == uid query used to
  // run alongside it, but the Firestore SDK always rejects that (a collection-group documentId filter
  // needs a full document path), so it never found anything.
  try {
    const data = await readUserDocCached(uid);
    if (!data) return [];
    const nestedCompany =
      typeof data.company === "object" && data.company !== null ? (data.company as Record<string, unknown>) : null;
    const companyId = String(data.companyId ?? data.activeCompanyId ?? nestedCompany?.id ?? nestedCompany?.companyId ?? "").trim();
    return companyId ? [companyId] : [];
  } catch {
    return [];
  }
}

async function fetchProjectsFromCompanyJobs(
  uid: string,
  includeDeleted = false,
  preferredCompanyIds?: string[],
  lightweight?: boolean,
  // Set by fetchProjectById, which already merges fetchCompanyIdsForUser's result into
  // preferredCompanyIds itself before calling this — without this flag, that same 2-way
  // Firestore membership lookup ran a second time here for no new information.
  companyIdsAlreadyResolved?: boolean,
  // Archived projects (lib/project-archive.ts) are left out unless asked for.
  archived: ArchivedFilter = "exclude",
  // Purged ones (permanentlyDeleteProject) too — only Reports asks for them.
  includePurged = false,
): Promise<Project[]> {
  if (!db || !uid) {
    return [];
  }

  const companyIds = companyIdsAlreadyResolved
    ? Array.from(new Set((preferredCompanyIds ?? []).map((v) => String(v || "").trim()).filter(Boolean)))
    : Array.from(
        new Set([
          ...(await fetchCompanyIdsForUser(uid)),
          ...((preferredCompanyIds ?? []).map((v) => String(v || "").trim()).filter(Boolean)),
        ]),
      );
  if (!companyIds.length) {
    return [];
  }

  // Each company's own 3 lookups (company doc, access, jobs) are independent of each other, and
  // different companies are independent of one another too — this used to be a fully sequential
  // for-loop (3 awaits × N companies, one company after another), now all of it runs concurrently.
  const perCompanyResults = await Promise.all(
    companyIds.map(async (companyId) => {
      try {
        const [companyDocData, companyAccess, jobsSnap] = await Promise.all([
          fetchCompanyDoc(companyId),
          fetchCompanyAccess(companyId, uid),
          companyJobsDocs(companyId).then((docs) => ({ docs })),
        ]);
        const companyData = companyDocData ?? {};
        const displayNameOverridesByUid = normalizeCompanyStaffDisplayNameOverrides(companyData.staffDisplayNamesByUid);
        const rows: Project[] = [];
        const cleanups: Array<{ ref: DocumentReference; patch: Record<string, unknown> }> = [];
        for (const item of jobsSnap.docs) {
          const data = (item.data() ?? {}) as Record<string, unknown>;
          const listed = data.isPurged === true ? includePurged : Boolean(data.isDeleted) === Boolean(includeDeleted);
          if (!listed || !matchesArchivedFilter(data, archived)) {
            continue;
          }
          const normalized = applyCompanyStaffDisplayNameOverridesToProject(normalizeJobProject(companyId, item, lightweight), displayNameOverridesByUid);
          if (!canUserViewProject(normalized, uid, companyAccess)) {
            continue;
          }
          rows.push(normalized);
          const cleanupPatch = legacyCopiesCleanupPatch(data);
          if (cleanupPatch) cleanups.push({ ref: item.ref, patch: cleanupPatch });
        }
        cleanUpLegacyProjectCopies(cleanups);
        return rows;
      } catch {
        return [];
      }
    }),
  );

  const all = perCompanyResults.flat();
  all.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return all;
}

async function fetchProjectsFromLegacyUserPaths(uid: string, includeDeleted = false, archived: ArchivedFilter = "exclude"): Promise<Project[]> {
  if (!db || !uid) {
    return [];
  }

  const all: Project[] = [];

  // Legacy path: users/{uid}/projects
  try {
    const userProjects = await getDocs(collection(db, "users", uid, "projects"));
    for (const item of userProjects.docs) {
      const data = (item.data() ?? {}) as Record<string, unknown>;
      if (Boolean(data.isDeleted) !== Boolean(includeDeleted) || !matchesArchivedFilter(data, archived)) {
        continue;
      }
      const id = String(data.id ?? item.id);
      const normalized = normalizeProject(id, data);
      const companyId = String(normalized.companyId || "").trim();
      if (companyId) {
        try {
          const companyDoc = await fetchCompanyDoc(companyId);
          const displayNameOverridesByUid = normalizeCompanyStaffDisplayNameOverrides(
            (companyDoc as Record<string, unknown> | null)?.staffDisplayNamesByUid,
          );
          all.push(applyCompanyStaffDisplayNameOverridesToProject(normalized, displayNameOverridesByUid));
          continue;
        } catch {
          // fall through to unmodified row
        }
      }
      all.push(normalized);
    }
  } catch {
    // ignore
  }

  // Legacy path: companies/{companyId}/memberships/{uid}/projects
  try {
    const companyIds = await fetchCompanyIdsForUser(uid);
    for (const companyId of companyIds) {
      try {
        const companyDoc = await fetchCompanyDoc(companyId);
        const displayNameOverridesByUid = normalizeCompanyStaffDisplayNameOverrides(
          (companyDoc as Record<string, unknown> | null)?.staffDisplayNamesByUid,
        );
        const nested = await getDocs(
          collection(db, "companies", companyId, "memberships", uid, "projects"),
        );
        for (const item of nested.docs) {
          const data = (item.data() ?? {}) as Record<string, unknown>;
          if (Boolean(data.isDeleted) !== Boolean(includeDeleted) || !matchesArchivedFilter(data, archived)) {
            continue;
          }
          const id = String(data.id ?? item.id);
          const normalized = normalizeProject(id, data);
          normalized.companyId = companyId;
          all.push(applyCompanyStaffDisplayNameOverridesToProject(normalized, displayNameOverridesByUid));
        }
      } catch {
        continue;
      }
    }
  } catch {
    // ignore
  }

  return all;
}

// Archived projects (lib/project-archive.ts) are left out by default — pass `archived: "only"` for
// just those (the Archived page) or "include" for everything.
export async function fetchProjects(
  uid?: string,
  preferredCompanyIds?: string[],
  // includePurged: the projects deleted from the Archived page too (text-only records — permanentlyDeleteProject).
  options?: { lightweight?: boolean; archived?: ArchivedFilter; includePurged?: boolean },
): Promise<Project[]> {
  const archived = options?.archived ?? "exclude";
  const mocks = () => mockProjects.filter((project) => matchesArchivedFilter(project as unknown as Record<string, unknown>, archived));
  if (!db) {
    return mocks();
  }
  const database = db;

  const userId = String(uid ?? "").trim();
  const lightweight = options?.lightweight === true;

  try {
    // Scoped to the user's own companies instead of reading the whole top-level `projects`
    // collection — that used to be an unfiltered, unlimited `getDocs(collection(db,"projects"))`,
    // meaning every dashboard load downloaded every project across every company in the database,
    // not just the current one. Firestore's `in` operator caps at 30 values per query, so a user
    // in more companies than that gets chunked, queried in parallel, and merged.
    //
    // `preferredCompanyIds` (the dashboard's own localStorage-cached "last active company") costs
    // nothing to read — try the query with just that first, before paying for
    // fetchCompanyIdsForUser's own 4-way Firestore lookup. That lookup is only needed as a
    // fallback (a genuinely fresh login with nothing cached yet, or the cached id turning out to
    // be stale/wrong) — awaiting it unconditionally on every load added a real, avoidable chain of
    // round trips to the critical path before the actual projects query could even start, worst on
    // a cold first load right after auth resolves, which is exactly when it was being felt as
    // "the projects just don't show up for a long time."
    const runScopedProjectsQuery = async (companyIds: string[]): Promise<Project[]> => {
      if (!companyIds.length) return [];
      const CHUNK_SIZE = 30;
      const chunks: string[][] = [];
      for (let i = 0; i < companyIds.length; i += CHUNK_SIZE) {
        chunks.push(companyIds.slice(i, i + CHUNK_SIZE));
      }
      const snaps = await Promise.all(
        chunks.map((chunk) => getDocs(query(collection(database, "projects"), where("companyId", "in", chunk)))),
      );
      const topLevelDocs = snaps
        .flatMap((snap) => snap.docs)
        .filter((item) => matchesArchivedFilter((item.data() ?? {}) as Record<string, unknown>, archived));
      if (!topLevelDocs.length) return [];
      const rows = topLevelDocs.map((item) => normalizeProject(item.id, item.data() as Record<string, unknown>, { lightweight }));
      // Each company's doc and the user's access to it, fetched ONCE per company up front — this used
      // to look them up per project, and since every project started at the same moment none of them
      // found the others' results, so N projects meant N company-doc reads and N access checks.
      const rowCompanyIds = Array.from(new Set(rows.map((row) => String(row.companyId || "").trim()).filter(Boolean)));
      const perCompany = new Map(
        await Promise.all(
          rowCompanyIds.map(async (companyId) => {
            const [companyDoc, companyAccess] = await Promise.all([
              fetchCompanyDoc(companyId),
              userId ? fetchCompanyAccess(companyId, userId) : Promise.resolve(null),
            ]);
            return [companyId, { companyDoc, companyAccess }] as const;
          }),
        ),
      );
      return rows
        .map((row) => {
          const companyId = String(row.companyId || "").trim();
          if (!companyId) return row;
          const info = perCompany.get(companyId);
          const displayNameOverridesByUid = normalizeCompanyStaffDisplayNameOverrides(info?.companyDoc?.staffDisplayNamesByUid);
          const normalized = applyCompanyStaffDisplayNameOverridesToProject(row, displayNameOverridesByUid);
          return canUserViewProject(normalized, userId, info?.companyAccess ?? null) ? normalized : null;
        })
        .filter(Boolean) as Project[];
    };
    // Company jobs are where projects live; the top-level `projects` collection is a legacy location
    // that's normally empty. Both are loaded at once (this used to wait for the legacy query first).
    // Where a project is in both, the company job wins.
    const mergeJobsFirst = (jobs: Project[], legacyTop: Project[]) => {
      const seen = new Set<string>();
      return [...jobs, ...legacyTop].filter((project) => {
        if (seen.has(project.id)) return false;
        seen.add(project.id);
        return true;
      });
    };
    const loadFor = async (companyIds: string[]) => {
      const [jobs, legacyTop] = await Promise.all([
        fetchProjectsFromCompanyJobs(userId, false, companyIds, lightweight, true, archived, options?.includePurged === true),
        runScopedProjectsQuery(companyIds).catch(() => [] as Project[]),
      ]);
      return mergeJobsFirst(jobs, legacyTop);
    };

    // De-duplicated: callers often pass the same company twice (the saved company and the profile's).
    const preferredIds = Array.from(new Set((preferredCompanyIds ?? []).map((v) => String(v || "").trim()).filter(Boolean)));
    // The user's own company (from their profile — already read at sign-in, so normally instant from
    // the shared cache) is looked up at the same time as the preferred companies load.
    const resolvedIdsPromise = userId ? fetchCompanyIdsForUser(userId) : Promise.resolve([] as string[]);
    if (preferredIds.length) {
      const fast = await loadFor(preferredIds);
      if (fast.length > 0) {
        return fast;
      }
    }
    const extraIds = (await resolvedIdsPromise).filter((id) => !preferredIds.includes(id));
    if (extraIds.length) {
      const slow = await loadFor(extraIds);
      if (slow.length > 0) {
        return slow;
      }
    }
  } catch {
    // continue into the legacy fallbacks
  }

  const legacy = await fetchProjectsFromLegacyUserPaths(String(uid ?? ""), false, archived);
  if (legacy.length > 0) {
    return legacy;
  }

  return hasFirebaseConfig ? [] : mocks();
}

// A project being opened from its top-bar tab starts loading the moment the tab's pointed at or touched
// (prefetchProjectById), so it's there, or nearly, by the time the project page asks for it. The page's
// own fetchProjectById takes that load if it's fresh (PROJECT_PREFETCH_MS) — once; after that it reads
// as usual, so nothing stays stale.
const PROJECT_PREFETCH_MS = 15_000;
const projectPrefetches = new Map<string, { at: number; promise: Promise<Project | null> }>();

export function prefetchProjectById(projectId: string, uid?: string, preferredCompanyIds?: string[]) {
  const id = String(projectId || "").trim();
  if (!id) return;
  const existing = projectPrefetches.get(id);
  if (existing && Date.now() - existing.at < PROJECT_PREFETCH_MS) return;
  const promise = loadProjectById(id, uid, preferredCompanyIds).catch(() => null);
  projectPrefetches.set(id, { at: Date.now(), promise });
}

// Whether the signed-in user can still open a project — a top-bar tab's (components/global-app-tabs-bar.tsx): "no" when
// it's gone or isn't theirs to see, "unknown" when that couldn't be told (offline, a slow read), so a tab's never taken
// away on a guess.
export async function projectViewableByUser(projectId: string, uid: string, companyId: string): Promise<"yes" | "no" | "unknown"> {
  const id = String(projectId || "").trim();
  const userId = String(uid || "").trim();
  const cid = String(companyId || "").trim();
  if (!db || !id || !userId || !cid) return "unknown";
  try {
    const snap = await getDoc(doc(db, "companies", cid, "jobs", id));
    if (!snap.exists()) return snap.metadata.fromCache ? "unknown" : "no";
    const companyAccess = await fetchCompanyAccess(cid, userId);
    if (!companyAccess) return "unknown";
    const project = normalizeProject(id, snap.data() as Record<string, unknown>);
    project.companyId = cid;
    if (project.isPurged) return "no";
    return canUserViewProject(project, userId, companyAccess) ? "yes" : "no";
  } catch {
    return "unknown";
  }
}

export async function fetchProjectById(
  projectId: string,
  uid?: string,
  preferredCompanyIds?: string[],
): Promise<Project | null> {
  const prefetched = projectPrefetches.get(String(projectId || "").trim());
  if (prefetched) {
    projectPrefetches.delete(String(projectId || "").trim());
    if (Date.now() - prefetched.at < PROJECT_PREFETCH_MS) {
      const result = await prefetched.promise;
      if (result) return result;
    }
  }
  return loadProjectById(projectId, uid, preferredCompanyIds);
}

async function loadProjectById(
  projectId: string,
  uid?: string,
  preferredCompanyIds?: string[],
): Promise<Project | null> {
  if (!db) {
    return mockProjects.find((project) => project.id === projectId) ?? null;
  }
  const database = db;

  const userId = String(uid ?? "").trim();
  const preferredIds = Array.from(new Set((preferredCompanyIds ?? []).map((v) => String(v || "").trim()).filter(Boolean)));
  // The user's own company (from their profile, normally already in the shared cache) is looked up
  // alongside — not before — checking the companies the caller already knows.
  const resolvedIdsPromise = userId ? fetchCompanyIdsForUser(userId) : Promise.resolve([] as string[]);

  // Prefer company-scoped jobs first (source of truth for web/desktop parity). Each candidate
  // company is just a guess at where this project lives — checked concurrently.
  const findDirectHit = async (ids: string[]) => {
    const hits = await Promise.all(
      ids.map(async (companyId) => {
        try {
          const direct = await getDoc(doc(database, "companies", companyId, "jobs", projectId));
          return direct.exists() ? { companyId, data: direct.data() as Record<string, unknown> } : null;
        } catch {
          return null;
        }
      }),
    );
    return hits.find((hit): hit is { companyId: string; data: Record<string, unknown> } => hit !== null) ?? null;
  };
  let directHit = preferredIds.length ? await findDirectHit(preferredIds) : null;
  const extraIds = directHit ? [] : (await resolvedIdsPromise).filter((id) => !preferredIds.includes(id));
  if (!directHit && extraIds.length) directHit = await findDirectHit(extraIds);
  const companyIds = [...preferredIds, ...extraIds];
  // Deleted from the Archived page (purged): it doesn't open.
  if (directHit?.data.isPurged === true) return null;
  if (directHit) {
    const [companyDoc, companyAccess] = await Promise.all([
      fetchCompanyDoc(directHit.companyId),
      userId ? fetchCompanyAccess(directHit.companyId, userId) : Promise.resolve(null),
    ]);
    const displayNameOverridesByUid = normalizeCompanyStaffDisplayNameOverrides(
      (companyDoc as Record<string, unknown> | null)?.staffDisplayNamesByUid,
    );
    const normalized = normalizeProject(projectId, directHit.data);
    normalized.companyId = directHit.companyId;
    const project = applyCompanyStaffDisplayNameOverridesToProject(normalized, displayNameOverridesByUid);
    return canUserViewProject(project, userId, companyAccess) ? project : null;
  }

  // companyIds is already the fully-resolved set (preferredCompanyIds ∪ fetchCompanyIdsForUser),
  // computed above — tell fetchProjectsFromCompanyJobs not to re-resolve it via a second,
  // redundant fetchCompanyIdsForUser call. Archived projects included — they still open from a link.
  const nested = await fetchProjectsFromCompanyJobs(userId, false, companyIds, undefined, true, "include");
  const nestedHit = nested.find((project) => project.id === projectId) ?? null;
  if (nestedHit) {
    return nestedHit;
  }

  // Fallback to legacy top-level only if not found in company jobs.
  try {
    const ref = doc(database, "projects", projectId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const normalized = normalizeProject(snap.id, snap.data() as Record<string, unknown>);
      if (normalized.isPurged) return null;
      const companyId = String(normalized.companyId || "").trim();
      if (!companyId) {
        return canUserViewProject(normalized, userId, null) ? normalized : null;
      }
      const [companyDoc, companyAccess] = await Promise.all([
        fetchCompanyDoc(companyId),
        userId ? fetchCompanyAccess(companyId, userId) : Promise.resolve(null),
      ]);
      const displayNameOverridesByUid = normalizeCompanyStaffDisplayNameOverrides(
        (companyDoc as Record<string, unknown> | null)?.staffDisplayNamesByUid,
      );
      const project = applyCompanyStaffDisplayNameOverridesToProject(normalized, displayNameOverridesByUid);
      return canUserViewProject(project, userId, companyAccess) ? project : null;
    }
  } catch {
    // continue
  }

  return null;
}

// How a project's document reads as a Project, as fetchProjectById's does (lib/use-project-live.ts).
export async function projectLiveReader(project: Project): Promise<(data: Record<string, unknown>) => Project> {
  const companyId = String(project.companyId || "").trim();
  const companyDoc = companyId ? await fetchCompanyDoc(companyId).catch(() => null) : null;
  const overrides = normalizeCompanyStaffDisplayNameOverrides((companyDoc as Record<string, unknown> | null)?.staffDisplayNamesByUid);
  return (data) => {
    const normalized = normalizeProject(project.id, data);
    if (companyId) normalized.companyId = companyId;
    return applyCompanyStaffDisplayNameOverridesToProject(normalized, overrides);
  };
}

// Projects soft-deleted the old way (isDeleted — Recently Deleted, before it became part of Archived).
// Nothing writes that flag any more; the Archived page lists these alongside the archived ones (they
// come back marked archived, filed under their deletion date — see withProjectArchiveFields) so none
// of them are lost, and every other project list keeps leaving them out as before.
export async function fetchDeletedProjects(uid?: string, preferredCompanyIds?: string[]): Promise<Project[]> {
  if (!db) {
    return [];
  }

  const userId = String(uid ?? "").trim();

  const merged = new Map<string, Project>();
  const upsert = (items: Project[]) => {
    for (const item of items) {
      const key = `${String(item.companyId || "")}::${item.id}`;
      merged.set(key, item);
    }
  };

  const database = db;
  const companyIds = Array.from(
    new Set([
      ...(preferredCompanyIds ?? []).map((v) => String(v || "").trim()).filter(Boolean),
      ...(userId ? await fetchCompanyIdsForUser(userId) : []),
    ]),
  );

  // The legacy top-level location, scoped to the user's companies (this used to read the WHOLE
  // collection — every company's projects — on every visit), the company jobs and the older per-user
  // paths, all at once.
  const legacyTopLevel = async (): Promise<Project[]> => {
    if (!companyIds.length) return [];
    try {
      const snaps = await Promise.all(
        Array.from({ length: Math.ceil(companyIds.length / 30) }, (_, i) =>
          getDocs(query(collection(database, "projects"), where("companyId", "in", companyIds.slice(i * 30, i * 30 + 30)))),
        ),
      );
      const rows = snaps
        .flatMap((snap) => snap.docs)
        .filter((item) => Boolean(((item.data() ?? {}) as Record<string, unknown>).isDeleted))
        .map((item) => normalizeProject(item.id, item.data() as Record<string, unknown>));
      const rowCompanyIds = Array.from(new Set(rows.map((row) => String(row.companyId || "").trim()).filter(Boolean)));
      const perCompany = new Map(
        await Promise.all(
          rowCompanyIds.map(async (companyId) => {
            const [companyDoc, companyAccess] = await Promise.all([
              fetchCompanyDoc(companyId),
              userId ? fetchCompanyAccess(companyId, userId) : Promise.resolve(null),
            ]);
            return [companyId, { companyDoc, companyAccess }] as const;
          }),
        ),
      );
      return rows
        .map((row) => {
          const companyId = String(row.companyId || "").trim();
          if (!companyId) return row;
          const info = perCompany.get(companyId);
          const project = applyCompanyStaffDisplayNameOverridesToProject(
            row,
            normalizeCompanyStaffDisplayNameOverrides(info?.companyDoc?.staffDisplayNamesByUid),
          );
          return canUserViewProject(project, userId, info?.companyAccess ?? null) ? project : null;
        })
        .filter(Boolean) as Project[];
    } catch {
      return [];
    }
  };
  // A project deleted after it was archived is in the fetchProjects "only" list too — the Archived
  // page de-duplicates them.
  const [topDeleted, nested, legacy] = await Promise.all([
    legacyTopLevel(),
    fetchProjectsFromCompanyJobs(String(uid ?? ""), true, companyIds, undefined, true, "include"),
    fetchProjectsFromLegacyUserPaths(String(uid ?? ""), true, "include"),
  ]);
  upsert(topDeleted);
  upsert(nested);
  upsert(legacy);

  // Not one deleted from the Archived page (purged — gone from it).
  return Array.from(merged.values())
    .filter((project) => !project.isPurged)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

// Scoped to one project — this used to be an unfiltered scan of the entire app-wide `quotes`
// collection on every single project open, only to immediately filter the result down to this
// one project's items client-side (see the project page's own load effect).
export async function fetchQuotes(projectId: string): Promise<SalesQuote[]> {
  if (!db) {
    return mockQuotes.filter((quote) => quote.projectId === projectId);
  }

  try {
    const snap = await getDocs(query(collection(db, "quotes"), where("projectId", "==", projectId)));
    if (snap.empty) {
      return hasFirebaseConfig ? [] : mockQuotes.filter((quote) => quote.projectId === projectId);
    }
    return snap.docs.map((item) => normalizeQuote(item.id, item.data() as Record<string, unknown>));
  } catch {
    return hasFirebaseConfig ? [] : mockQuotes.filter((quote) => quote.projectId === projectId);
  }
}

// A project's changes, newest first (the Settings tab's Changelog lists them that way; new ones go on top as
// they're made). Firestore hands them back in its own id order, which is no order at all — so they're put in order
// of when each happened here.
function newestChangesFirst(changes: ProjectChange[]): ProjectChange[] {
  const timeOf = (change: ProjectChange) => {
    const ms = Date.parse(String(change.at || ""));
    return Number.isFinite(ms) ? ms : 0;
  };
  return [...changes].sort((a, b) => timeOf(b) - timeOf(a));
}

export async function fetchChanges(projectId: string): Promise<ProjectChange[]> {
  if (!db) {
    return newestChangesFirst(mockChanges.filter((change) => change.projectId === projectId));
  }

  try {
    // Filtered server-side (not "fetch the whole collection and filter client-side") — this
    // collection is shared across every project/company, and now that addProjectChange actually
    // writes to it, a full scan on every project page load would only get more expensive as usage
    // accumulates.
    const snap = await getDocs(query(collection(db, "changelog"), where("projectId", "==", projectId)));
    if (snap.empty) {
      return hasFirebaseConfig ? [] : newestChangesFirst(mockChanges.filter((change) => change.projectId === projectId));
    }

    return newestChangesFirst(snap.docs.map((item) => normalizeChange(item.id, item.data() as Record<string, unknown>)));
  } catch {
    return hasFirebaseConfig ? [] : newestChangesFirst(mockChanges.filter((change) => change.projectId === projectId));
  }
}

// Appends one entry to a project's changelog — fire-and-forget from the caller's own save
// function, purely a side-effect record of what happened. Never throws: a logging failure must
// never surface as (or be mistaken for) the real save failing.
export async function addProjectChange(projectId: string, actor: string, action: string, details?: string): Promise<boolean> {
  const pid = String(projectId || "").trim();
  const actionText = String(action || "").trim();
  if (!pid || !actionText) return false;
  if (!db) return true;
  try {
    const ref = doc(collection(db, "changelog"));
    const detailsText = String(details || "").trim();
    await setDoc(ref, {
      projectId: pid,
      actor: String(actor || "Staff").trim() || "Staff",
      action: actionText,
      ...(detailsText ? { details: detailsText } : {}),
      at: new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function fetchCutlists(
  projectId?: string,
  uid?: string,
  preferredCompanyIds?: string[],
): Promise<Cutlist[]> {
  if (!db) {
    return projectId ? mockCutlists.filter((item) => item.projectId === projectId) : mockCutlists;
  }
  const database = db;
  // (A top-level "cutlists" collection used to be read first — every company's — but no rule allows it, so it was only
  // ever a refused request.)

  if (!projectId) {
    return hasFirebaseConfig ? [] : mockCutlists;
  }

  const project = await fetchProjectById(projectId, uid, preferredCompanyIds);
  if (!project || !project.companyId) {
    return hasFirebaseConfig ? [] : mockCutlists.filter((item) => item.projectId === projectId);
  }

  try {
    // Just this project's own job doc — by its id, or one whose "id" field is it (it used to read every project in the
    // company to find it).
    const jobs = collection(database, "companies", project.companyId, "jobs");
    const direct = await getDoc(doc(jobs, projectId));
    const jobDocs = direct.exists() ? [direct] : (await getDocs(query(jobs, where("id", "==", projectId), limit(1)))).docs;
    for (const job of jobDocs) {
      const data = (job.data() ?? {}) as Record<string, unknown>;
      const id = String(data.id ?? job.id);
      if (id !== projectId) {
        continue;
      }

      const rawRows = parseCutlistRows(data);

      const parts = rawRows.map((row, index) => {
        const item = (row ?? {}) as Record<string, unknown>;
        const clLong = String(item.clLong ?? item.clashLong ?? item.clash_left ?? "").trim();
        const clShort = String(item.clShort ?? item.clashShort ?? item.clash_right ?? "").trim();
        const clashing = String(item.Clashing ?? item.clashing ?? "").trim();
        const combinedClashing = clashing || [clLong, clShort].filter(Boolean).join(" ");
        return {
          id: String(item.id ?? `row_${index + 1}`),
          label: String(item.Name ?? item.name ?? item.partName ?? `Part ${index + 1}`),
          material: String(item.Board ?? item.board ?? item.material ?? "Unknown"),
          qty: Number(item.Quantity ?? item.qty ?? 1),
          length: Number(item.Height ?? item.height ?? item.length ?? 0),
          width: Number(item.Width ?? item.width ?? 0),
          edgeBanding: false,
          partType: String(item.partType ?? item["Part Type"] ?? item.Part ?? item.part ?? ""),
          room: String(item.room ?? item.Room ?? ""),
          depth: Number(item.depth ?? item.Depth ?? 0),
          clashing: combinedClashing,
          information: String(item.information ?? item.Information ?? item.info ?? ""),
          grain: String(item.grain ?? item.Grain ?? "").toLowerCase() === "yes" || Boolean(item.grain),
        };
      });

      const generatedAt = toIsoString(data.updatedAtIso ?? data.updatedAt, new Date().toISOString());
      const all: Cutlist[] = [
        {
          id: `${projectId}_initial`,
          projectId,
          type: "initial",
          revision: 1,
          generatedAt,
          parts,
        },
        {
          id: `${projectId}_production`,
          projectId,
          type: "production",
          revision: 1,
          generatedAt,
          parts,
        },
      ];

      return all;
    }
  } catch {
    // ignore
  }

  return hasFirebaseConfig ? [] : mockCutlists.filter((item) => item.projectId === projectId);
}

export interface ProjectSourceDiagnostics {
  uid: string;
  hasFirebase: boolean;
  topLevelProjectsCount: number;
  membershipCompanyIds: string[];
  companyJobsCountByCompany: Record<string, number>;
  collectionGroupJobsCount: number;
  userProjectsCount: number;
  membershipNestedProjectsCountByCompany: Record<string, number>;
  errors: string[];
}

export interface CompanyMemberOption {
  uid: string;
  displayName: string;
  role: string;
  roleId?: string;
  email?: string;
  mobile?: string;
  userColor?: string;
  badgeColor?: string;
  membershipDisplayName?: string;
  // How they joined: the join code's key (companyJoinCodes/{key}), and "invite" / "master-code" /
  // "temporary-code" when the server recorded it (lib/company-join-codes-server.ts).
  joinCodeKey?: string;
  joinedVia?: string;
}

export type UserNotificationUnlockAnswer = { decision: "approve" | "deny" | "answered"; byName?: string };

export interface UserNotificationRow {
  id: string;
  title: string;
  message: string;
  type: string;
  read: boolean;
  createdAtIso: string;
  projectId?: string;
  // A reminder someone set on a lead (lib/item-reminders.ts): which lead.
  leadId?: string;
  companyId?: string;
  // A calendar reminder's event.
  eventId?: string;
  // "Remind me in…" (the notification's menu): stays in the list as it is until then, and shows as new from that time.
  snoozedUntilIso?: string;
  // Set by Remind me in…: it comes back unread, even if it was read before then. readAtIso: when it was last marked read
  // (read since it came back, it stays read).
  remindsUnread?: boolean;
  readAtIso?: string;
  // A production unlock request's: whose it is and which one (so it can be answered from the notification), and once it's
  // been answered, how (by anyone it went to — app/api/production-unlock/respond).
  unlockRequesterUid?: string;
  // A "New version" one: which version.
  appVersion?: string;
  unlockRequestedAtIso?: string;
  unlockAnswer?: UserNotificationUnlockAnswer;
  // A quote discount's request or counter offer (lib/quote-discount.ts): which request, its figures, and once it's been
  // answered (by anyone it went to), how.
  discountRequestId?: string;
  discountNotice?: QuoteDiscountNotice;
  discountAnswer?: QuoteDiscountAnswer;
  // Dev mode's test notification (the "test in … s" at the top of Notifications) — for testing only, so it's
  // removed once it's been seen.
  devTest?: boolean;
}

export type AppReportKind = "issue" | "feature";

export interface AppReportRow {
  id: string;
  kind: AppReportKind;
  deviceType: "desktop" | "tablet" | "mobile" | "";
  subject: string;
  body: string;
  createdAtIso: string;
  appVersion: string;
  reporterEmail: string;
  reporterName: string;
  reporterUid: string;
  completed: boolean;
  completedAtIso: string;
}

function normalizeNameKey(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function titleCaseHandle(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  return raw
    .replace(/[._-]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function hasPermissionKey(permissionKeys: string[] | undefined, key: string): boolean {
  const target = String(key || "").trim().toLowerCase();
  if (!target) {
    return false;
  }
  return (permissionKeys ?? []).some((item) => {
    const normalized = String(item || "").trim().toLowerCase();
    return normalized === "company.*" || normalized === target;
  });
}

function projectPermissionLabelForUid(project: Project, uid: string): string {
  const cleanUid = String(uid || "").trim();
  if (!cleanUid) {
    return "";
  }
  const settings = (project.projectSettings ?? {}) as Record<string, unknown>;
  const candidateMaps = [
    settings.projectPermissionsByUid,
    settings.userAccessByUid,
    settings.memberAccessByUid,
  ];
  for (const rawMap of candidateMaps) {
    if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) {
      continue;
    }
    const rawValue = (rawMap as Record<string, unknown>)[cleanUid];
    const normalized = String(rawValue ?? "").trim().toLowerCase();
    if (normalized) {
      return normalized;
    }
  }
  return "";
}

function canUserViewProject(project: Project, uid: string, companyAccess: CompanyAccessInfo | null): boolean {
  const cleanUid = String(uid || "").trim();
  if (!cleanUid) {
    return true;
  }
  const role = String(companyAccess?.role || "").trim().toLowerCase();
  const permissionKeys = companyAccess?.permissionKeys ?? [];
  if (role === "owner" || role === "admin") {
    return true;
  }
  if (hasPermissionKey(permissionKeys, "projects.edit.others")) {
    return true;
  }
  if (hasPermissionKey(permissionKeys, "projects.view.others")) {
    return true;
  }
  const createdByUid = String(project.createdByUid ?? "").trim();
  const assignedToUid = String(project.assignedToUid ?? "").trim();
  if (createdByUid === cleanUid || assignedToUid === cleanUid) {
    return true;
  }
  const directProjectPermission = projectPermissionLabelForUid(project, cleanUid);
  return directProjectPermission === "view" || directProjectPermission === "edit";
}

function isLikelyUneditedMembershipDisplayName(
  membershipDisplayName: string,
  email: string,
  uid: string,
  profileDisplayName: string,
): boolean {
  const current = normalizeNameKey(membershipDisplayName);
  if (!current) return true;
  if (profileDisplayName && current === normalizeNameKey(profileDisplayName)) {
    return true;
  }
  const emailLocal = String(email || "").trim().split("@")[0]?.trim() || "";
  const defaults = [emailLocal, titleCaseHandle(emailLocal), uid, titleCaseHandle(uid)];
  return defaults.some((candidate) => normalizeNameKey(candidate) === current);
}

export async function debugProjectSources(uid?: string): Promise<ProjectSourceDiagnostics> {
  const userId = String(uid ?? "");
  const out: ProjectSourceDiagnostics = {
    uid: userId,
    hasFirebase: Boolean(db),
    topLevelProjectsCount: 0,
    membershipCompanyIds: [],
    companyJobsCountByCompany: {},
    collectionGroupJobsCount: 0,
    userProjectsCount: 0,
    membershipNestedProjectsCountByCompany: {},
    errors: [],
  };

  if (!db || !userId) {
    return out;
  }

  try {
    const top = await getDocs(collection(db, "projects"));
    out.topLevelProjectsCount = top.size;
  } catch (e) {
    out.errors.push(`top-level projects: ${String(e)}`);
  }

  let companyIds: string[] = [];
  try {
    companyIds = await fetchCompanyIdsForUser(userId);
    out.membershipCompanyIds = [...companyIds];
  } catch (e) {
    out.errors.push(`memberships lookup: ${String(e)}`);
  }

  for (const companyId of companyIds) {
    try {
      const jobs = await getDocs(collection(db, "companies", companyId, "jobs"));
      out.companyJobsCountByCompany[companyId] = jobs.size;
    } catch (e) {
      out.errors.push(`companies/${companyId}/jobs: ${String(e)}`);
    }

    try {
      const nested = await getDocs(collection(db, "companies", companyId, "memberships", userId, "projects"));
      out.membershipNestedProjectsCountByCompany[companyId] = nested.size;
    } catch (e) {
      out.errors.push(`companies/${companyId}/memberships/${userId}/projects: ${String(e)}`);
    }
  }

  try {
    const cg = await getDocs(collectionGroup(db, "jobs"));
    out.collectionGroupJobsCount = cg.size;
  } catch (e) {
    out.errors.push(`collectionGroup jobs: ${String(e)}`);
  }

  try {
    const up = await getDocs(collection(db, "users", userId, "projects"));
    out.userProjectsCount = up.size;
  } catch (e) {
    out.errors.push(`users/${userId}/projects: ${String(e)}`);
  }

  return out;
}

export async function updateProjectStatus(
  project: Project,
  newStatus: string,
  nextSubStageId: string = "",
  // Saved in the same write — e.g. the Dashboard board's drop position (dashboardBoardOrder).
  extraPatch?: Record<string, unknown>,
  // A move a column automation made (notifyColumnAutomationMove): how many it is in a run of them.
  options?: { automationDepth?: number },
): Promise<boolean> {
  if (!db || !project || !newStatus) {
    return false;
  }
  // A small job (lib/small-jobs.ts): its own statuses — none of a project's completion, archiving or bonus locks; just
  // its status (and history), and its contact's history row to match.
  if (project.isSmallJob) {
    const ref = await resolveProjectDocRef(project);
    if (!ref) return false;
    const nowIso = new Date().toISOString();
    try {
      await updateDoc(ref, {
        ...(extraPatch ?? {}),
        status: newStatus,
        updatedAtIso: nowIso,
        statusHistory: arrayUnion({ status: newStatus, subStage: "", atIso: nowIso }),
      });
    } catch {
      return false;
    }
    await syncCompanyClientProfileFromProjectInternal({ ...project, statusLabel: newStatus, updatedAt: nowIso }, { syncOnly: true }).catch(() => undefined);
    return true;
  }
  // A job locked into a bonus period (the Dashboard's Completed pop-up) keeps its status — until someone with
  // dashboard.complete.bonus takes it back out of the period (lib/completed-projects.ts). Its sub-stage can still move.
  const changesStatus = newStatus.trim().toLowerCase() !== String(project.statusLabel || "").trim().toLowerCase();
  if (changesStatus && project.companyId && (await fetchBonusLock(project.companyId, project.id))) {
    return false;
  }

  const nowIso = new Date().toISOString();
  // Which statuses are "completed" is the company's own call (Company Settings > Project statuses >
  // Completed), with the old name-based rule for a company that hasn't set it — see
  // completedStatusMatcher in lib/project-archive.ts.
  const companyDoc = project.companyId ? await fetchCompanyDoc(project.companyId) : null;
  const isCompletedStatus = completedStatusMatcher(companyDoc?.projectStatuses);
  const completedStatus = isCompletedStatus(newStatus);
  // Where it was on the Dashboard before (from the stored project) — for its column automations once it's moved.
  let movedFrom: BoardSpot | null = null;
  // "Archive completed projects after: Instantly" archives it in this same write when it moves INTO the
  // completed status (not when it's already there — e.g. a restored project being re-saved — so a
  // restore sticks). The daily background sweep (archiveDueCompletedProjects) catches anything missed.
  const archivesOnCompletion = normalizeProjectArchiveDelay(companyDoc?.projectArchiveAfter) === "instant";
  let archivedNow = false;
  // Into or out of a completed status — for the completed-projects record (lib/completed-projects.ts).
  let completionChange: "completed" | "reopened" | null = null;
  // Worked out from the stored project, not the caller's copy (a page that reopened and then
  // re-completed a project can still hold the old completedAtIso): the completion date carries over
  // only while the project moves between completed statuses, and is stamped fresh when it enters one.
  // It's what the archive delay counts from.
  const statusPatchFor = (stored: Record<string, unknown>) => {
    movedFrom = { status: String(stored.status ?? "").trim(), subStage: String(stored.dashboardSubStageId ?? "").trim() };
    const storedCompletedAtIso = String(stored.completedAtIso ?? "").trim();
    const keepsCompletedAt = completedStatus && isCompletedStatus(stored.status) && Boolean(storedCompletedAtIso);
    const patch: Record<string, unknown> = {
      ...(extraPatch ?? {}),
      status: newStatus,
      updatedAtIso: nowIso,
      completedAtIso: completedStatus ? (keepsCompletedAt ? storedCompletedAtIso : nowIso) : "",
      dashboardSubStageId: nextSubStageId,
    };
    // A new status, or sub-stage: noted in its status history (Reports' days in each stage, and in each sub-stage).
    const statusMoves = newStatus.trim().toLowerCase() !== String(stored.status ?? "").trim().toLowerCase();
    const subStageMoves = nextSubStageId.trim().toLowerCase() !== String(stored.dashboardSubStageId ?? "").trim().toLowerCase();
    if (statusMoves || subStageMoves) {
      patch.statusHistory = arrayUnion({ status: newStatus, subStage: nextSubStageId.trim(), atIso: nowIso });
    }
    if (!keepsCompletedAt) patch.completedAt = completedStatus ? serverTimestamp() : null;
    // Moving an archived project back out of a completed status reopens it: it leaves the Archived
    // list, and its client portal link works again (an old soft-deleted one too). One archived by hand
    // while it wasn't completed stays archived through status changes — only Restore brings it back.
    if (!completedStatus && isCompletedStatus(stored.status) && (stored.isArchived === true || stored.isDeleted === true)) {
      patch.isArchived = false;
      patch.archivedAtIso = "";
      if (stored.isDeleted === true) {
        patch.isDeleted = false;
        patch.deletedAtIso = "";
      }
    }
    archivedNow = false;
    completionChange = completedStatus && !isCompletedStatus(stored.status) ? "completed" : !completedStatus && isCompletedStatus(stored.status) ? "reopened" : null;
    if (archivesOnCompletion && completedStatus && !isCompletedStatus(stored.status) && stored.isArchived !== true) {
      patch.isArchived = true;
      patch.archivedAtIso = nowIso;
      archivedNow = true;
    }
    return patch;
  };
  const announceArchived = () => {
    if (!archivedNow || typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent<ProjectsArchivedDetail>(PROJECTS_ARCHIVED_EVENT, {
        detail: { companyId: String(project.companyId || "").trim(), projectIds: [project.id], archivedAtIso: nowIso },
      }),
    );
  };
  // Its completed-projects record: started (or completed again) as it's completed, stamped reopened as it leaves —
  // never removed.
  const noteCompletion = async (completedAtIso: string) => {
    if (completionChange === "completed") await noteProjectCompleted(project, completedAtIso || nowIso);
    else if (completionChange === "reopened") await noteProjectReopened(project, nowIso);
  };
  // The columns it left and went into: their automations' people told (lib/column-automations.ts).
  const notifyMove = () => {
    void notifyColumnAutomationMove({
      companyId: String(project.companyId || "").trim(),
      companyDoc,
      board: "projects",
      item: { id: project.id, name: project.name },
      from: movedFrom,
      to: { status: newStatus, subStage: nextSubStageId.trim() },
      depth: options?.automationDepth ?? 0,
    });
  };
  const syncClientProfile = async (completedAtIso: string) => {
    const nextProjectSnapshot: Project = {
      ...project,
      statusLabel: newStatus,
      status: toProjectStatus(newStatus),
      updatedAt: nowIso,
      completedAtIso,
      // A real status change always resets the dashboard board's sub-stage drill-down field — it's
      // only ever meaningful against the status the project is CURRENTLY in (see lib/types.ts). The
      // caller (dashboard/page.tsx) computes this from the destination status's OWN configured
      // sub-stages (its first one, if any) — this function stays agnostic of that config shape.
      dashboardSubStageId: nextSubStageId,
    };
    await syncCompanyClientProfileFromProjectInternal(nextProjectSnapshot, {
      countCompletedProject: completedStatus,
      syncOnly: false,
    });
  };

  try {
    const topLevelRef = doc(db, "projects", project.id);
    const topLevelSnap = await getDoc(topLevelRef);
    if (topLevelSnap.exists()) {
      const patch = statusPatchFor((topLevelSnap.data() ?? {}) as Record<string, unknown>);
      await updateDoc(topLevelRef, patch);
      announceArchived();
      notifyMove();
      await noteCompletion(String(patch.completedAtIso ?? ""));
      await syncClientProfile(String(patch.completedAtIso ?? ""));
      return true;
    }
  } catch {
    // continue into nested company/jobs fallback
  }

  if (!project.companyId) {
    return false;
  }

  try {
    const jobsQ = query(
      collection(db, "companies", project.companyId, "jobs"),
      where("id", "==", project.id),
      limit(1),
    );
    const jobsSnap = await getDocs(jobsQ);
    if (jobsSnap.empty) {
      return false;
    }

    const patch = statusPatchFor((jobsSnap.docs[0].data() ?? {}) as Record<string, unknown>);
    await updateDoc(jobsSnap.docs[0].ref, patch);
    announceArchived();
    notifyMove();
    await noteCompletion(String(patch.completedAtIso ?? ""));
    await syncClientProfile(String(patch.completedAtIso ?? ""));
    return true;
  } catch {
    return false;
  }
}

export async function updateProjectTags(
  project: Project,
  tags: string[],
  previousTags?: string[],
): Promise<boolean> {
  if (!db || !project) {
    return false;
  }

  const cleanedTags = normalizeTagList(tags);
  const previousCleaned = normalizeTagList(previousTags ?? project.tags ?? []);
  const patch = {
    tags: cleanedTags,
    updatedAtIso: new Date().toISOString(),
  };

  let updated = false;

  if (project.companyId) {
    try {
      const directJobRef = doc(db, "companies", project.companyId, "jobs", project.id);
      const directJobSnap = await getDoc(directJobRef);
      if (directJobSnap.exists()) {
        await updateDoc(directJobRef, patch);
        updated = true;
      } else {
        const jobsQ = query(
          collection(db, "companies", project.companyId, "jobs"),
          where("id", "==", project.id),
          limit(1),
        );
        const jobsSnap = await getDocs(jobsQ);
        if (!jobsSnap.empty) {
          await updateDoc(jobsSnap.docs[0].ref, patch);
          updated = true;
        }
      }
      if (updated) {
        await patchCompanyTagUsageByDelta(project.companyId, previousCleaned, cleanedTags);
        // Its tags changed: any of its column's automations waiting on their conditions looked at again.
        void recheckProjectColumnAutomations(project.companyId, project.id);
      }
    } catch {
      // keep trying top-level mirror/fallback
    }
  }

  try {
    const topLevelRef = doc(db, "projects", project.id);
    const topLevelSnap = await getDoc(topLevelRef);
    if (topLevelSnap.exists()) {
      await updateDoc(topLevelRef, patch);
      updated = true;
    }
  } catch {
    // ignore legacy mirror failure
  }

  return updated;
}

// Archives a project by hand — what the project page's Archive button (it used to be Delete) does. It
// leaves the Dashboard and the calendar's project picker, its client portal link closes, and it's
// filed in the Archived list, where it can be restored or deleted permanently. Nothing deletes it
// automatically. Tells an open dashboard straight away (PROJECTS_ARCHIVED_EVENT).
export async function archiveProject(project: Project): Promise<boolean> {
  const archivedAtIso = new Date().toISOString();
  const ok = await updateProjectPatch(project, { isArchived: true, archivedAtIso });
  if (ok && typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<ProjectsArchivedDetail>(PROJECTS_ARCHIVED_EVENT, {
        detail: { companyId: String(project.companyId || "").trim(), projectIds: [project.id], archivedAtIso },
      }),
    );
  }
  return ok;
}

// Takes a project back out of the Archived list (lib/project-archive.ts). archiveRestoredAtIso restarts
// its archive delay, so one still sitting in a completed status gets the full delay again — and its
// client portal link works again for that long — instead of being archived straight back the next
// time the archiver runs (under "Instantly", it stays out until it's completed again). Its completion
// date is left as it was. Also clears the old soft-delete flag, for a project that was deleted before
// Recently Deleted became part of Archived (see lib/project-archive.ts).
export async function restoreArchivedProject(project: Project): Promise<boolean> {
  return updateProjectPatch(project, {
    isArchived: false,
    archivedAtIso: "",
    archiveRestoredAtIso: new Date().toISOString(),
    isDeleted: false,
    deletedAtIso: "",
  });
}

// archiveProject undone straight away (the Undo bar, after the project page's Archive button): back just as it was —
// not restored from the archive, so its archive delay isn't restarted (archiveRestoredAtIso is left as it was).
export async function unarchiveProject(project: Project): Promise<boolean> {
  return updateProjectPatch(project, { isArchived: false, archivedAtIso: "" });
}

// Archives the company's projects that have sat in a completed status for longer than Company
// Settings' "Archive completed projects after" (see isPastArchiveDelay). Under "Instantly" a project is
// archived by updateProjectStatus the moment it's completed; this still catches any that weren't (e.g.
// completed before the setting was chosen) — restored ones excepted. There's no server scheduler,
// so the app shell runs this in the background — at most once a day per company on each device, and
// only for someone who can edit every project (owner/admin or projects.edit.others), since it writes
// to all of them. Nothing is deleted. The client portal doesn't wait on it: its routes check the same
// rule themselves on every request. Returns the ids it archived.
const PROJECT_ARCHIVE_LAST_RUN_KEY = "cutsmart_project_archive_last_run_";
const PROJECT_ARCHIVE_RUN_EVERY_MS = 24 * 60 * 60 * 1000;
export async function archiveDueCompletedProjects(companyId: string, uid: string): Promise<string[]> {
  const cid = String(companyId || "").trim();
  const userId = String(uid || "").trim();
  if (!db || !cid || !userId || typeof window === "undefined") {
    return [];
  }
  const database = db;
  const companyDoc = await fetchCompanyDoc(cid);
  const delay = normalizeProjectArchiveDelay(companyDoc?.projectArchiveAfter);
  // Both checked before the once-a-day mark below, so switching the setting on (or being given the
  // permission) takes effect on the next load rather than a day later.
  if (!companyDoc || delay === "never") {
    return [];
  }
  const access = await fetchCompanyAccess(cid, userId);
  const role = String(access?.role || "").trim().toLowerCase();
  if (role !== "owner" && role !== "admin" && !hasPermissionKey(access?.permissionKeys, "projects.edit.others")) {
    return [];
  }
  const lastRunKey = `${PROJECT_ARCHIVE_LAST_RUN_KEY}${cid}`;
  try {
    const last = Number(window.localStorage.getItem(lastRunKey) || 0);
    if (Date.now() - last < PROJECT_ARCHIVE_RUN_EVERY_MS) return [];
    window.localStorage.setItem(lastRunKey, String(Date.now()));
  } catch {
    // storage unavailable — just run it
  }
  try {
    const isCompletedStatus = completedStatusMatcher(companyDoc.projectStatuses);
    const nowMs = Date.now();
    const snap = { docs: await companyJobsDocs(cid) };
    const due = snap.docs.filter((item) => {
      const data = (item.data() ?? {}) as Record<string, unknown>;
      return data.isArchived !== true && data.isDeleted !== true && isPastArchiveDelay(data, isCompletedStatus, delay, nowMs);
    });
    if (!due.length) {
      return [];
    }
    // updatedAt is left alone — being archived isn't an edit, and shouldn't move it up "recently updated".
    const archivedAtIso = new Date(nowMs).toISOString();
    for (let i = 0; i < due.length; i += 400) {
      const batch = writeBatch(database);
      due.slice(i, i + 400).forEach((item) => batch.update(item.ref, { isArchived: true, archivedAtIso }));
      await batch.commit();
    }
    const projectIds = due.map((item) => String(((item.data() ?? {}) as Record<string, unknown>).id ?? item.id));
    window.dispatchEvent(
      new CustomEvent<ProjectsArchivedDetail>(PROJECTS_ARCHIVED_EVENT, { detail: { companyId: cid, projectIds, archivedAtIso } }),
    );
    return projectIds;
  } catch {
    return [];
  }
}

// "Delete permanently" (the Archived page — archived projects are never deleted automatically): not removed, but made a
// hidden, text-only record. Everything of it stays — its details, status and status history, quotes, specifications,
// cutlists, checklists, notes, changelog — for whatever reads a project (Reports, its contact's history, a status
// lookup); only its images and attached files go: its media, every image / file anything of it points at (cleared to
// nothing, wherever it is in it), and its folder in Storage — so it's as small as it can be. It's then marked purged
// (and deleted, as projects once were), so no list shows it and it doesn't open. Its contact keeps it in their history
// (marked deleted), and if it was completed, its completion record stays (stamped deleted). (The Archived page can
// email a copy, files and all, first — lib/project-email-copy.ts.)
export async function permanentlyDeleteProject(project: Project): Promise<boolean> {
  if (!db || !project) return false;
  const projectRef = await resolveProjectDocRef(project).catch(() => null);
  if (!projectRef) return false;
  const projectData = await getDoc(projectRef).then(
    (snap) => (snap.exists() ? ((snap.data() ?? {}) as Record<string, unknown>) : null),
    () => null,
  );
  if (!projectData) return false;
  const nowIso = new Date().toISOString();
  const fileMentions = new Set<string>();
  const patch: Record<string, unknown> = {
    ...changedFieldsWithoutFiles(projectData, fileMentions),
    projectImages: [],
    projectImageItems: [],
    projectFiles: [],
    isPurged: true,
    purgedAtIso: nowIso,
    purgedByName: String(auth?.currentUser?.displayName || "").trim(),
    isDeleted: true,
    deletedAtIso: nowIso,
    isArchived: true,
  };
  try {
    await updateDoc(projectRef, patch);
  } catch {
    return false;
  }
  // Its contact keeps it in their history (marked deleted), so the contact still shows it.
  await syncCompanyClientProfileFromProjectInternal(project, {
    syncOnly: true,
    historyPatch: { deleted: true, deletedAtIso: nowIso },
  }).catch(() => undefined);
  await noteProjectDeleted(project);
  await stripProjectContentFiles(project, projectRef, fileMentions);
  return true;
}

// Where a project keeps its content beside its own doc — the jobs/{jobId} subcollections in firestore.rules.
const PROJECT_CONTENT_SUBCOLLECTIONS = [
  "quoteGridVersions",
  "specificationsVersions",
  "productComparisons",
  "cutlistData",
  "checklists",
  "salesGrids",
  "projectMedia",
  "drawings",
] as const;

// An image or file — embedded (a data: URL), or in Storage (its download URL, gs:// address or path).
const STORAGE_FILE_REFERENCE = /^(https?:\/\/firebasestorage\.googleapis\.com\/|https?:\/\/storage\.googleapis\.com\/|gs:\/\/)/i;
const EMBEDDED_FILE_REFERENCE = /^data:[a-z]+\/[a-z0-9.+-]+;base64,/i;
function isProjectFileReference(text: string): boolean {
  return EMBEDDED_FILE_REFERENCE.test(text) || STORAGE_FILE_REFERENCE.test(text) || text.replace(/^\/+/, "").startsWith("companies/");
}

// A value with every image / file in it cleared (""), however deep — noting the Storage ones (to delete). Only plain
// objects and lists are gone through; anything else (a timestamp…) is kept as it is.
function withoutFiles(value: unknown, mentions: Set<string>, depth = 0): unknown {
  if (typeof value === "string") {
    const text = value.trim();
    if (!text || !isProjectFileReference(text)) return value;
    if (!EMBEDDED_FILE_REFERENCE.test(text)) mentions.add(text.replace(/^\/+/, ""));
    return "";
  }
  if (depth > 12 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => withoutFiles(item, mentions, depth + 1));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, withoutFiles(item, mentions, depth + 1)]));
}

// A doc's fields that had an image / file in them, without it — just those (the rest needn't be written again).
function changedFieldsWithoutFiles(data: Record<string, unknown>, mentions: Set<string>): Record<string, unknown> {
  const changed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    const stripped = withoutFiles(value, mentions);
    if (JSON.stringify(stripped) !== JSON.stringify(value)) changed[key] = stripped;
  }
  return changed;
}

// A purged project's content: its media gone; every other subcollection's docs kept, with their images / files cleared;
// its changelog kept; and its files in Storage — the ones it pointed at in its own folder, and whatever else is in that
// folder (its quote snapshots…) — deleted. Best effort: what fails here stays.
async function stripProjectContentFiles(project: Project, projectRef: DocumentReference, fileMentions: Set<string>) {
  const companyId = String(project.companyId || "").trim();
  for (const name of PROJECT_CONTENT_SUBCOLLECTIONS) {
    try {
      const snap = await getDocs(collection(projectRef, name));
      await Promise.all(
        snap.docs.map(async (item) => {
          const data = (item.data() ?? {}) as Record<string, unknown>;
          if (name === "projectMedia") {
            withoutFiles(data, fileMentions);
            await deleteDoc(item.ref);
            return;
          }
          const changed = changedFieldsWithoutFiles(data, fileMentions);
          if (Object.keys(changed).length) await updateDoc(item.ref, changed);
        }).map((write) => write.catch(() => undefined)),
      );
    } catch {
      // that part stays as it was
    }
  }

  // Its files — never from Preview (nothing in it is real).
  const storageClient = storage;
  if (!storageClient || !companyId || isPreviewMode()) return;
  const folders = Array.from(new Set([project.id, projectRef.id].filter(Boolean))).map((id) => `companies/${companyId}/jobs/${id}`);
  const inItsFolder = (fileRef: StorageReference) => folders.some((folder) => fileRef.fullPath.startsWith(`${folder}/`));
  const files = new Map<string, StorageReference>();
  for (const mention of fileMentions) {
    try {
      const fileRef = storageRef(storageClient, mention);
      if (inItsFolder(fileRef)) files.set(fileRef.fullPath, fileRef);
    } catch {
      // not a Storage file
    }
  }
  // And whatever else is in its folders (its quote snapshots…), where the Storage rules let a folder be listed.
  const listInto = async (folderRef: StorageReference): Promise<void> => {
    const listing = await listAll(folderRef);
    listing.items.forEach((item) => files.set(item.fullPath, item));
    for (const prefix of listing.prefixes) await listInto(prefix);
  };
  for (const folder of folders) {
    try {
      await listInto(storageRef(storageClient, folder));
    } catch {
      // not listable — the files its data points at still go
    }
  }
  await Promise.all([...files.values()].map((fileRef) => deleteObject(fileRef).catch(() => undefined)));
}

// The one place that resolves a project's REAL Firestore document reference — `project.id` is a
// stored field value (see normalizeProject), not guaranteed to equal the actual document ID, so
// every reader/writer has to try `projects/{id}` first, then fall back to querying
// `companies/{companyId}/jobs` by its `id` field. Extracted from what used to be duplicated inline
// in both updateProjectPatch and grantTempProductionAccess; also reused by the version-history
// subcollection helpers below, since a subcollection has to hang off whichever of these two
// locations the project doc actually lives in.
//
// Once found, a project's location is remembered (it doesn't move): every save to it, and each of its subcollection
// helpers (cutlist, sales grids, images…), used to spend these 2 reads finding it again first.
const resolvedProjectDocRefs = new Map<string, DocumentReference>();
export async function resolveProjectDocRef(project: Project): Promise<DocumentReference | null> {
  if (!db || !project) return null;
  const key = `${String(project.companyId || "").trim()}|${project.id}`;
  const known = resolvedProjectDocRefs.get(key);
  if (known) return known;
  const found = async (): Promise<DocumentReference | null> => {
    try {
      const topLevelRef = doc(db!, "projects", project.id);
      if ((await getDoc(topLevelRef)).exists()) return topLevelRef;
    } catch {
      // continue into nested company/jobs fallback
    }
    if (!project.companyId) return null;
    try {
      const jobsSnap = await getDocs(
        query(collection(db!, "companies", project.companyId, "jobs"), where("id", "==", project.id), limit(1)),
      );
      return jobsSnap.empty ? null : jobsSnap.docs[0].ref;
    } catch {
      return null;
    }
  };
  const ref = await found();
  if (ref) resolvedProjectDocRefs.set(key, ref);
  return ref;
}

export async function grantTempProductionAccess(
  project: Project,
  targetUid: string,
  hours = 6,
): Promise<string | null> {
  if (!db || !project) {
    return null;
  }

  const uid = String(targetUid || "").trim();
  if (!uid) {
    return null;
  }

  const ttlHours = Math.max(1, Math.min(168, Number(hours) || 6));
  const expiryIso = new Date(Date.now() + ttlHours * 60 * 60 * 1000).toISOString();
  const patch = {
    [`projectSettings.productionTempEdit.${uid}`]: expiryIso,
    [`productionTempEdit.${uid}`]: expiryIso,
    updatedAtIso: new Date().toISOString(),
  } as Record<string, unknown>;

  const ref = await resolveProjectDocRef(project);
  if (!ref) return null;
  try {
    await updateDoc(ref, patch);
    return expiryIso;
  } catch {
    return null;
  }
}

// The project's sales data is stored once, as its top-level `sales` field. Saves used to write it four
// times — `sales`, a `salesJson` text copy, `projectSettings.sales`, and again inside a
// `projectSettingsJson` text copy of the settings (the text copies were for the old desktop app) — so
// every project carried it four times over, and the dashboard downloads every project in full. Any save
// that writes sales or settings now drops the copies (deleting them from the stored project too), and
// cleanUpLegacyProjectCopies clears them from older projects.
function withoutLegacyCopies(patch: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...patch };
  const settings = next.projectSettings;
  if (settings && typeof settings === "object" && !Array.isArray(settings) && "sales" in settings) {
    const rest = { ...(settings as Record<string, unknown>) };
    delete rest.sales;
    next.projectSettings = rest;
  }
  if ("projectSettings" in next || "projectSettingsJson" in next) {
    next.projectSettingsJson = deleteField();
  }
  if ("sales" in next || "salesJson" in next) {
    next.salesJson = deleteField();
    // (A whole `projectSettings` written in the same save already leaves its `sales` out — and
    // Firestore won't take a field and one of its own sub-fields in the same update.)
    if (!("projectSettings" in next)) next["projectSettings.sales"] = deleteField();
  }
  return next;
}

// What a stored project needs written to drop the old copies (see withoutLegacyCopies), or null if it
// has none. Anything that only exists as a copy is kept: moved to `sales` / `projectSettings` first.
function legacyCopiesCleanupPatch(data: Record<string, unknown>): Record<string, unknown> | null {
  const settings = asRecord(data.projectSettings);
  const hasSalesJson = "salesJson" in data;
  const hasSettingsJson = "projectSettingsJson" in data;
  const hasNestedSales = Boolean(settings && "sales" in settings);
  const salesIsText = typeof data.sales === "string";
  if (!hasSalesJson && !hasSettingsJson && !hasNestedSales && !salesIsText) return null;

  const parseObject = (value: unknown): Record<string, unknown> | null => {
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
    if (typeof value === "string" && value.trim()) {
      try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    }
    return null;
  };
  const settingsFromText = parseObject(data.projectSettingsJson);
  const patch: Record<string, unknown> = {};
  if (!asRecord(data.sales)) {
    const sales =
      parseObject(data.sales) ?? parseObject(data.salesJson) ?? parseObject(settings?.sales) ?? parseObject(settingsFromText?.sales);
    if (sales) patch.sales = sales;
  }
  if ((!settings || !Object.keys(settings).length) && settingsFromText) {
    const restored = { ...settingsFromText };
    delete restored.sales;
    patch.projectSettings = restored;
  }
  if (hasSalesJson) patch.salesJson = deleteField();
  if (hasSettingsJson) patch.projectSettingsJson = deleteField();
  if (hasNestedSales && !("projectSettings" in patch)) patch["projectSettings.sales"] = deleteField();
  return Object.keys(patch).length ? patch : null;
}

// Clears the old copies from projects that still have them, quietly in the background after a project
// list loads. Each project only ever needs it once (a cleaned project has nothing left to clear, so later
// loads skip it). Leaves updatedAt alone, so cleaned projects don't jump to the top of "recently updated".
const legacyCleanupAttempted = new Set<string>();
function cleanUpLegacyProjectCopies(items: Array<{ ref: DocumentReference; patch: Record<string, unknown> }>) {
  const pending = items.filter((item) => !legacyCleanupAttempted.has(item.ref.path));
  if (!pending.length || typeof window === "undefined") return;
  pending.forEach((item) => legacyCleanupAttempted.add(item.ref.path));
  window.setTimeout(() => {
    void (async () => {
      // A few at a time, so it never competes with what the user is doing.
      for (let i = 0; i < pending.length; i += 3) {
        await Promise.all(
          pending.slice(i, i + 3).map((item) =>
            updateDoc(item.ref, item.patch).catch((error) => {
              console.warn("[cleanUpLegacyProjectCopies] write failed:", item.ref.path, error);
            }),
          ),
        );
      }
    })();
  }, 5000);
}

const PLAIN_SETTINGS_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
// `next` was made from `base`: what it changed.
function settingsChanged(base: Record<string, unknown>, next: Record<string, unknown>) {
  const changed: Record<string, unknown> = {};
  const removed: string[] = [];
  for (const key of Object.keys(next)) {
    if (next[key] === undefined) {
      if (key in base) removed.push(key);
    } else if (!sameValue(base[key], next[key])) {
      changed[key] = next[key];
    }
  }
  for (const key of Object.keys(base)) if (!(key in next)) removed.push(key);
  return { changed, removed };
}
// Those changes alone, on the settings as they are now: what a screen shows after saving settings it made from a copy
// that's since moved on.
export function settingsWithChanges(
  current: Record<string, unknown> | undefined,
  base: Record<string, unknown> | undefined,
  next: Record<string, unknown>,
): Record<string, unknown> {
  const { changed, removed } = settingsChanged(base ?? {}, next);
  const out = { ...(current ?? {}), ...changed };
  for (const key of removed) delete out[key];
  return out;
}

// Every screen builds the project's settings to save from its own copy of them. Saved whole, that puts back anything
// someone (or another of their devices) has changed since that copy was read: an automatic save of the cutlist's activity
// feed was enough to wipe Cabinetry details just entered elsewhere. So only the settings this save changed are written,
// each its own field. (Not one still only in the old text copy: written whole, moving it to fields.)
function withOnlyChangedSettings(patch: Record<string, unknown>, project: Project) {
  const next = patch.projectSettings;
  if (!next || typeof next !== "object" || Array.isArray(next) || project.settingsOnlyInTextCopy) return;
  const nextSettings = next as Record<string, unknown>;
  const base = (project.projectSettings ?? {}) as Record<string, unknown>;
  if (![...Object.keys(nextSettings), ...Object.keys(base)].every((key) => PLAIN_SETTINGS_KEY.test(key))) return;
  const { changed, removed } = settingsChanged(base, nextSettings);
  delete patch.projectSettings;
  for (const [key, value] of Object.entries(changed)) patch[`projectSettings.${key}`] = value;
  for (const key of removed) patch[`projectSettings.${key}`] = deleteField();
}

// Sales saved as settings are: only the fields this save changed (from `base`, what it was made from), so someone's Upgrades
// and someone else's Design details don't undo each other. false for `handled`: still only in one of its old copies, so the
// caller saves it whole, moving it across.
export async function updateProjectSalesFields(
  project: Project,
  base: Record<string, unknown>,
  next: Record<string, unknown>,
): Promise<{ handled: boolean; ok: boolean }> {
  if (!project.salesStoredAsFields) return { handled: false, ok: false };
  const withoutCopy = ({ sales: _sales, ...rest }: Record<string, unknown>) => rest;
  const before = withoutCopy(base);
  const after = withoutCopy(next);
  if (![...Object.keys(before), ...Object.keys(after)].every((key) => PLAIN_SETTINGS_KEY.test(key))) return { handled: false, ok: false };
  const { changed, removed } = settingsChanged(before, after);
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(changed)) patch[`sales.${key}`] = value;
  for (const key of removed) patch[`sales.${key}`] = deleteField();
  if (!Object.keys(patch).length) return { handled: true, ok: true };
  return { handled: true, ok: await updateProjectPatch(project, patch) };
}

// A save that hasn't heard back by now is on its way (offline, it waits on this device, through a refresh, until it can be
// sent): the screen isn't held up for it.
const PROJECT_SAVE_WAIT_MS = 3000;

export async function updateProjectPatch(
  project: Project,
  patch: Record<string, unknown>,
): Promise<boolean> {
  if (!db || !project) {
    return false;
  }

  const nextPatch: Record<string, unknown> = {
    ...withoutLegacyCopies(patch),
    updatedAtIso: new Date().toISOString(),
  };
  // A move to another sub-stage (the Dashboard's sub-board): noted in its status history too (Reports' days in each
  // sub-stage).
  if (Object.prototype.hasOwnProperty.call(patch, "dashboardSubStageId") && !Object.prototype.hasOwnProperty.call(patch, "statusHistory")) {
    const nextSubStage = String(patch.dashboardSubStageId ?? "").trim();
    if (nextSubStage.toLowerCase() !== String(project.dashboardSubStageId ?? "").trim().toLowerCase()) {
      nextPatch.statusHistory = arrayUnion({ status: project.statusLabel, subStage: nextSubStage, atIso: nextPatch.updatedAtIso });
    }
  }

  withOnlyChangedSettings(nextPatch, project);
  // (Nothing changed: nothing to write.)
  if (Object.keys(nextPatch).every((key) => key === "updatedAtIso" || key === "projectSettingsJson")) return true;

  const ref = await resolveProjectDocRef(project);
  if (!ref) {
    console.warn("[updateProjectPatch] could not resolve a Firestore document for project", project.id);
    return false;
  }
  try {
    const sent = updateDoc(ref, nextPatch).then(() => {
      // A move to another sub-stage: its sub-columns' automations (not a small job's — it isn't on the Dashboard).
      if (nextPatch.statusHistory && !project.isSmallJob) {
        void notifyColumnAutomationMove({
          companyId: String(project.companyId || "").trim(),
          board: "projects",
          item: { id: project.id, name: project.name },
          from: { status: String(project.statusLabel || "").trim(), subStage: String(project.dashboardSubStageId ?? "").trim() },
          to: { status: String(project.statusLabel || "").trim(), subStage: String(patch.dashboardSubStageId ?? "").trim() },
        });
      } else if (["assignedToUid", "tags", "name"].some((key) => Object.prototype.hasOwnProperty.call(patch, key))) {
        // Who it's assigned to, its tags or its name changed: any of its column's automations waiting on their conditions
        // looked at again.
        void recheckProjectColumnAutomations(String(project.companyId || "").trim(), project.id);
      }
      return true;
    });
    return await Promise.race([sent, new Promise<boolean>((resolve) => setTimeout(() => resolve(true), PROJECT_SAVE_WAIT_MS))]);
  } catch (error) {
    console.warn("[updateProjectPatch] write failed:", error);
    return false;
  }
}

export async function fetchProjectUpdatedAtMarker(project: Project): Promise<string | null> {
  if (!db || !project) return null;
  try {
    const topLevelSnap = await getDoc(doc(db, "projects", project.id));
    if (topLevelSnap.exists()) {
      const data = topLevelSnap.data() as Record<string, unknown>;
      return String(data.updatedAtIso ?? data.updatedAt ?? "").trim() || null;
    }
  } catch {
    // continue into nested company/jobs fallback
  }
  if (!project.companyId) return null;
  try {
    const jobsSnap = await getDocs(
      query(collection(db, "companies", project.companyId, "jobs"), where("id", "==", project.id), limit(1)),
    );
    if (jobsSnap.empty) return null;
    const data = jobsSnap.docs[0].data() as Record<string, unknown>;
    return String(data.updatedAtIso ?? data.updatedAt ?? "").trim() || null;
  } catch {
    return null;
  }
}

// The two manually-saved version-history lists (Quote grid's "Save Version" history and the
// Specifications sheet's own equivalent) used to live as ever-growing arrays inside the project
// doc's `sales` object — which is itself mirrored 4x per save (see persistSalesPatch in
// app/(app)/projects/[projectId]/page.tsx), so every version byte was stored 4 times. That's what
// pushed a real project past Firestore's 1MB per-document limit. Each version is now its own small
// document in a subcollection hung off the project's resolved doc ref, so the collection can grow
// without ever risking the 1MB ceiling again.
type GridVersionKind = "quoteGridVersions" | "specificationsVersions";

export async function fetchGridVersions(project: Project, kind: GridVersionKind): Promise<SpecsGridVersion[]> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return [];
  try {
    const snap = await getDocs(query(collection(ref, kind), orderBy("version", "asc")));
    const out: SpecsGridVersion[] = [];
    for (const d of snap.docs) {
      // Pass the real Firestore doc ID explicitly — normalizeSpecsGridVersion falls back to
      // minting its own id when one isn't present, which must never be relied on here since this
      // id is what addresses the document for later patch/restore operations.
      const version = normalizeSpecsGridVersion({ ...d.data(), id: d.id });
      if (version) out.push(version);
    }
    return out;
  } catch (error) {
    console.warn(`[fetchGridVersions] ${kind} read failed:`, error);
    return [];
  }
}

// Single-document equivalent of fetchGridVersions — used to pull one version fresh from Firestore
// (e.g. re-reading the exact version a client-confirmation link is bound to, to see answers the
// client has saved since this page's own hydration effect last ran; see refreshSpecsConfirmationAnswers
// in app/(app)/projects/[projectId]/page.tsx) without re-fetching every other version too.
export async function fetchGridVersion(project: Project, kind: GridVersionKind, versionId: string): Promise<SpecsGridVersion | null> {
  const ref = await resolveProjectDocRef(project);
  if (!ref || !versionId) return null;
  try {
    const snap = await getDoc(doc(ref, kind, versionId));
    if (!snap.exists()) return null;
    return normalizeSpecsGridVersion({ ...snap.data(), id: snap.id });
  } catch (error) {
    console.warn(`[fetchGridVersion] ${kind}/${versionId} read failed:`, error);
    return null;
  }
}

// The total of a project's accepted quote — the quote version its client accepted (acceptedAtIso; the latest, if more
// than one was), as its grid shows it ("$18,450.00"). null: no accepted quote (or it couldn't be read); "": one accepted
// whose total wasn't marked. For the Completed pop-up's bonus minimum (lib/completion-bonus.ts).
export async function fetchAcceptedQuoteTotalText(project: Project): Promise<string | null> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return null;
  try {
    const snap = await getDocs(query(collection(ref, "quoteGridVersions"), where("acceptedAtIso", ">", "")));
    const accepted = snap.docs
      .map((d) => normalizeSpecsGridVersion({ ...d.data(), id: d.id }))
      .filter((version): version is SpecsGridVersion => Boolean(version?.acceptedAtIso))
      .sort((a, b) => String(b.acceptedAtIso).localeCompare(String(a.acceptedAtIso)));
    return accepted[0] ? quoteGridTotalText(accepted[0].grid) : null;
  } catch {
    return null;
  }
}

// A small job turned into a full project (its page's Convert to project): the flag off and into the company's first
// project status — onto the Dashboard, its details, notes and images as they are.
export async function convertSmallJobToProject(project: Project, status: string): Promise<boolean> {
  if (!db || !project) return false;
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(ref, {
      isSmallJob: false,
      status,
      dashboardSubStageId: "",
      updatedAtIso: nowIso,
      statusHistory: arrayUnion({ status, subStage: "", atIso: nowIso }),
    });
    void notifyColumnAutomationMove({
      companyId: String(project.companyId || "").trim(),
      board: "projects",
      item: { id: project.id, name: project.name },
      from: null,
      to: { status, subStage: "" },
    });
    return true;
  } catch {
    return false;
  }
}

// Column automations (lib/column-automations.ts): a column's set from its right-click menu — the company's whole list
// saved (anyone in the company can update its doc; the menu's only for roles with projects.automate).
export async function saveColumnAutomations(companyId: string, automations: ColumnAutomation[]): Promise<boolean> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return false;
  try {
    await setDoc(doc(db, "companies", cid), { columnAutomations: automations }, { merge: true });
    invalidateCompanyCache(cid);
    return true;
  } catch (error) {
    console.warn("[saveColumnAutomations] write failed:", error);
    return false;
  }
}

// A project a column automation moved on (notifyColumnAutomationMove): where it went — for the Dashboard to show it there.
export const PROJECT_COLUMN_MOVED_EVENT = "cutsmart:project-column-moved";
export type ProjectColumnMovedDetail = { projectId: string; status: string; subStage: string };

// A run the app made (a project's automations run here as it's moved), noted for Company Settings' Automations log — by
// whoever's move set it off. Not waited for, and nothing's held up if it can't be written. (An email's is noted by the
// server, which sends it.)
function logColumnAutomationRun(companyId: string, automation: ColumnAutomation, item: { id: string; name: string }, event: ColumnAutomationTrigger, fields: ColumnAutomationRunFields): void {
  if (!db) return;
  const byName = String(auth?.currentUser?.displayName || auth?.currentUser?.email || "").trim();
  void setDoc(doc(collection(db, "companies", companyId, COLUMN_AUTOMATION_RUNS_COLLECTION)), columnAutomationRunFor(automation, item, event, { byName, ...fields })).catch((error) => {
    console.warn("[logColumnAutomationRun] failed:", error);
  });
}

// The log, newest first: `count` of them, from before `beforeIso` if it's given. null: it couldn't be read.
export async function fetchColumnAutomationRuns(companyId: string, count: number, beforeIso = ""): Promise<ColumnAutomationRun[] | null> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return null;
  try {
    const runs = collection(db, "companies", cid, COLUMN_AUTOMATION_RUNS_COLLECTION);
    const snap = await getDocs(beforeIso ? query(runs, where("atIso", "<", beforeIso), orderBy("atIso", "desc"), limit(count)) : query(runs, orderBy("atIso", "desc"), limit(count)));
    return snap.docs.map((row) => normalizeColumnAutomationRun(row.id, (row.data() ?? {}) as Record<string, unknown>));
  } catch (error) {
    console.warn("[fetchColumnAutomationRuns] failed:", error);
    return null;
  }
}

// An email automation's email, asked of the server: which automation and which project, nothing else — it sends what's
// saved on the automation (app/api/automations/email). Waited for before the project's moved on, as it checks where it is.
// (The Preview's calls to the server are held: nothing's sent from it.)
async function requestColumnAutomationEmail(companyId: string, projectId: string, automationId: string, from: BoardSpot | null): Promise<void> {
  try {
    const idToken = await auth?.currentUser?.getIdToken();
    if (!idToken) return;
    await fetch("/api/automations/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ companyId, projectId, automationId, from }),
    });
  } catch (error) {
    console.warn("[requestColumnAutomationEmail] failed:", error);
  }
}

// A project moved on the Dashboard (or created, or a small job turned into one — `from` null): its columns' automations
// (lib/column-automations.ts), each only if its conditions hold. First the assign and tag ones of the column it went
// into (assigned to their person — told — and given their tag), then the people those of the columns it left and went
// into are set to tell (the person it's assigned to, as it is now, among them), told (their Notifications, and
// phone/desktop) — and whoever moved it too (once), so they know what their move set off. And the
// column it went into, if it moves things on: straight away (moved again, as far as COLUMN_MOVE_CHAIN_LIMIT — `depth`: how
// many moves on this is), or its timer started (kept on the project — the scheduled job moves it when it's due, if it's
// still there: lib/column-automations-server.ts) — whoever moved it told that it has, or will. A lead's are run by the
// server (app/api/leads).
export async function notifyColumnAutomationMove(input: {
  companyId: string;
  // The company doc, when the caller has it already.
  companyDoc?: Record<string, unknown> | null;
  board: "projects";
  item: { id: string; name: string };
  from: BoardSpot | null;
  to: BoardSpot;
  depth?: number;
}): Promise<number> {
  const cid = String(input.companyId || "").trim();
  if (!db || !cid || !input.to.status) return 0;
  if (input.from && input.from.status.toLowerCase() === input.to.status.toLowerCase() && input.from.subStage.toLowerCase() === input.to.subStage.toLowerCase()) {
    return 0;
  }
  try {
    const companyDoc = input.companyDoc ?? (await fetchCompanyDoc(cid));
    const automations = normalizeColumnAutomations(companyDoc?.columnAutomations);
    const actorUid = String(auth?.currentUser?.uid || "").trim();
    let sent = 0;
    const runItem = { id: input.item.id, name: input.item.name || "A project" };
    // What its automations' conditions look at — who it's assigned to, its tags, its name — as it is now.
    const projectRef = await resolveProjectDocRef({ id: input.item.id, companyId: cid } as Project);
    const stored = projectRef ? (((await getDoc(projectRef).catch(() => null))?.data() ?? {}) as Record<string, unknown>) : {};
    const startFacts = automationItemFacts(stored, input.item.name);
    const facts = projectRef
      ? await doProjectColumnActions(cid, projectRef, input.item, columnActionsSetOffByMove(automations, input.board, input.from, input.to, startFacts), startFacts, actorUid)
      : startFacts;
    const setOff = automationsSetOffByMove(automations, input.board, input.from, input.to).filter(({ automation }) =>
      automationConditionsMet(automation, facts, input.from),
    );
    // Who's in each role now (only read when one of them tells a role).
    const members = setOff.some(({ automation }) => automation.notifyRoleIds.length)
      ? (await fetchCompanyMembers(cid).catch(() => [] as CompanyMemberOption[])).map((member) => ({ uid: member.uid, roleId: member.roleId || member.role }))
      : [];
    for (const { automation, event } of setOff) {
      if (automation.action === "email") {
        await requestColumnAutomationEmail(cid, input.item.id, automation.id, input.from);
        continue;
      }
      const text = columnAutomationNotificationText({
        board: input.board,
        event,
        itemName: input.item.name || "A project",
        column: columnAutomationColumnLabel(automation),
        movedTo: columnAutomationColumnLabel(input.to),
      });
      // Whoever moved it as well — once, if they're one of its people. Not when this move was an automation's, set off
      // by theirs (depth): its own notice tells them (the "Moved into …" below, from the move before), where it went —
      // not twice.
      const recipients = new Set(columnAutomationRecipients(automation, members, facts.assignedToUid, facts.createdByUid));
      if (actorUid && (input.depth ?? 0) > 0) recipients.delete(actorUid);
      else if (actorUid) recipients.add(actorUid);
      for (const uid of recipients) {
        if (await addUserNotification(uid, { ...text, type: COLUMN_AUTOMATION_NOTIFICATION_TYPE, projectId: input.item.id, companyId: cid })) sent += 1;
      }
      logColumnAutomationRun(cid, automation, runItem, event, { toUids: [...recipients] });
    }
    // What waits on its conditions in this column (those that didn't hold — recheckProjectColumnAutomations looks again
    // as they change) — instead of what waited in the one it left.
    const waiting = waitingAfterMove(columnAutomationsEnteredBy(automations, input.board, input.from, input.to), facts, input.from, new Date().toISOString());
    if (projectRef && (Object.keys(waiting).length || stored[HAS_WAITING_COLUMN_AUTOMATIONS_FIELD] === true)) {
      await updateDoc(projectRef, { [WAITING_COLUMN_AUTOMATIONS_FIELD]: waiting, [HAS_WAITING_COLUMN_AUTOMATIONS_FIELD]: Object.keys(waiting).length > 0 }).catch(() => undefined);
    }
    const moveRule = columnMoveSetOffByMove(automations, input.board, input.from, input.to, facts);
    if (moveRule) {
      const outcome = await runColumnMoveAutomation(cid, input.item.id, moveRule, input.to, input.depth ?? 0, actorUid);
      const movesTo = columnAutomationColumnLabel(columnMoveTarget(moveRule));
      if (outcome === "moved") logColumnAutomationRun(cid, moveRule, runItem, "enters", { to: movesTo });
      if (outcome === "scheduled") {
        logColumnAutomationRun(cid, moveRule, runItem, "enters", { outcome: "scheduled", to: movesTo, dueAtIso: new Date(Date.now() + columnAutomationStayMs(moveRule)).toISOString() });
      }
      // Whoever moved it: told it's moved on, once it has — straight away, or (on a timer) by the scheduled job when it
      // does, not ahead of it.
      if (outcome === "moved" && actorUid) {
        const notice = columnAutomationMoveNoticeText({
          board: input.board,
          itemName: input.item.name || "A project",
          column: columnAutomationColumnLabel(input.to),
          movedTo: columnAutomationColumnLabel(columnMoveTarget(moveRule)),
        });
        if (await addUserNotification(actorUid, { ...notice, type: COLUMN_AUTOMATION_NOTIFICATION_TYPE, projectId: input.item.id, companyId: cid })) sent += 1;
      }
    }
    return sent;
  } catch (error) {
    console.warn("[notifyColumnAutomationMove] failed:", error);
    return 0;
  }
}

// These assign and tag automations, on a project: assigned to their person (told, unless it's whoever set it off) and
// given their tag. Its facts as they are after.
async function doProjectColumnActions(
  companyId: string,
  projectRef: DocumentReference,
  item: { id: string; name: string },
  actions: ColumnAutomation[],
  start: AutomationItemFacts,
  actorUid: string,
): Promise<AutomationItemFacts> {
  const facts = { ...start, tags: [...start.tags] };
  for (const automation of actions) {
    if (automation.action === "assign" && automation.assignToUid !== facts.assignedToUid) {
      const member = (await fetchCompanyMembers(companyId).catch(() => [] as CompanyMemberOption[])).find((row) => row.uid === automation.assignToUid);
      if (!member) continue;
      const name = String(member.membershipDisplayName || member.displayName || member.email || "A teammate").trim();
      await updateDoc(projectRef, { assignedToUid: member.uid, assignedToName: name, assignedTo: name, updatedAtIso: new Date().toISOString() });
      facts.assignedToUid = member.uid;
      if (member.uid !== actorUid) {
        const assigned = columnAutomationAssignedText({ board: "projects", itemName: item.name || "A project", column: columnAutomationColumnLabel(automation) });
        await addUserNotification(member.uid, { ...assigned, type: "project_assigned", projectId: item.id, companyId });
      }
      logColumnAutomationRun(companyId, automation, { id: item.id, name: item.name || "A project" }, "enters", { toUids: [member.uid] });
    } else if (automation.action === "tag" && !facts.tags.some((tag) => tag.toLowerCase() === automation.tagValue.toLowerCase())) {
      await updateDoc(projectRef, { tags: arrayUnion(automation.tagValue), updatedAtIso: new Date().toISOString() });
      facts.tags.push(automation.tagValue);
      void resyncCompanyProjectTagUsage(companyId);
      logColumnAutomationRun(companyId, automation, { id: item.id, name: item.name || "A project" }, "enters", { to: automation.tagValue });
    }
  }
  return facts;
}

// A project's column automations waiting on their conditions (they didn't hold as it entered its column — lib/
// column-automations.ts), looked at again now that what they look at has changed (who it's assigned to, its tags, its
// name — updateProjectPatch, updateProjectTags): any that hold now done, as they'd have been as it entered — its assign
// and tag ones, its notify ones (their people told), then a move (straight away; a timed one once its time from entering
// is up — now, if it already is), whoever changed it told of that. Taken off its waiting list first, so the scheduled job
// (which looks too, for changes made elsewhere) doesn't do them again.
export async function recheckProjectColumnAutomations(companyId: string, projectId: string): Promise<void> {
  const cid = String(companyId || "").trim();
  if (!db || !cid || !projectId) return;
  try {
    const projectRef = await resolveProjectDocRef({ id: projectId, companyId: cid } as Project);
    if (!projectRef) return;
    const snap = await getDoc(projectRef);
    const data = (snap.exists() ? snap.data() : {}) as Record<string, unknown>;
    if (data[HAS_WAITING_COLUMN_AUTOMATIONS_FIELD] !== true) return;
    const waiting = normalizeWaitingColumnAutomations(data[WAITING_COLUMN_AUTOMATIONS_FIELD]);
    const automations = normalizeColumnAutomations((await fetchCompanyDoc(cid))?.columnAutomations);
    const item = { id: projectId, name: String(data.name || "").trim() || "A project" };
    const here = { status: String(data.status || "").trim(), subStage: String(data.dashboardSubStageId || "").trim() };
    const offBoard = data.isDeleted === true || data.isArchived === true || data.isSmallJob === true;
    const { ready, still } = offBoard
      ? { ready: [], still: {} }
      : readyWaitingColumnAutomations(automations, "projects", waiting, here, automationItemFacts(data, item.name));
    if (Object.keys(still).length !== Object.keys(waiting).length) {
      await updateDoc(projectRef, { [WAITING_COLUMN_AUTOMATIONS_FIELD]: still, [HAS_WAITING_COLUMN_AUTOMATIONS_FIELD]: Object.keys(still).length > 0 });
    }
    if (!ready.length) return;
    const actorUid = String(auth?.currentUser?.uid || "").trim();
    const facts = await doProjectColumnActions(
      cid,
      projectRef,
      item,
      ready.filter(({ automation }) => automation.action === "assign" || automation.action === "tag").map(({ automation }) => automation),
      automationItemFacts(data, item.name),
      actorUid,
    );
    const notifies = ready.filter(({ automation }) => automation.action === "notify");
    const members = notifies.some(({ automation }) => automation.notifyRoleIds.length)
      ? (await fetchCompanyMembers(cid).catch(() => [] as CompanyMemberOption[])).map((member) => ({ uid: member.uid, roleId: member.roleId || member.role }))
      : [];
    for (const { automation } of notifies) {
      const text = columnAutomationNotificationText({
        board: "projects",
        event: "enters",
        itemName: item.name,
        column: columnAutomationColumnLabel(automation),
        movedTo: columnAutomationColumnLabel(here),
      });
      const told = columnAutomationRecipients(automation, members, facts.assignedToUid, facts.createdByUid);
      for (const uid of told) {
        await addUserNotification(uid, { ...text, type: COLUMN_AUTOMATION_NOTIFICATION_TYPE, projectId, companyId: cid });
      }
      logColumnAutomationRun(cid, automation, item, "enters", { toUids: told });
    }
    for (const { automation, from } of ready) {
      if (automation.action === "email") await requestColumnAutomationEmail(cid, projectId, automation.id, from);
    }
    const move = ready.find(({ automation }) => automation.action === "move");
    if (!move) return;
    const rule = move.automation;
    const startedMs = Date.parse(move.entry.atIso) || Date.now();
    const waitsStill = rule.moveAfter && startedMs + columnAutomationStayMs(rule) > Date.now();
    if (waitsStill) {
      // Its time in the column's not up yet: its timer, from when it entered (whoever set it off told when it moves).
      const scheduled = scheduledColumnMoveFor(rule, here, Date.now(), startedMs, actorUid);
      await updateDoc(projectRef, { [SCHEDULED_COLUMN_MOVE_FIELD]: scheduled, [SCHEDULED_COLUMN_MOVE_DUE_FIELD]: scheduled.dueAtIso });
      logColumnAutomationRun(cid, rule, item, "enters", { outcome: "scheduled", to: columnAutomationColumnLabel(columnMoveTarget(rule)), dueAtIso: scheduled.dueAtIso });
      return;
    } else if ((await runColumnMoveAutomation(cid, projectId, { ...rule, moveAfter: false }, here, 0)) !== "moved") {
      return;
    }
    logColumnAutomationRun(cid, rule, item, "enters", { to: columnAutomationColumnLabel(columnMoveTarget(rule)) });
    if (actorUid) {
      const notice = columnAutomationMoveNoticeText({
        board: "projects",
        itemName: item.name,
        column: columnAutomationColumnLabel(here),
        movedTo: columnAutomationColumnLabel(columnMoveTarget(rule)),
      });
      await addUserNotification(actorUid, { ...notice, type: COLUMN_AUTOMATION_NOTIFICATION_TYPE, projectId, companyId: cid });
    }
  } catch (error) {
    console.warn("[recheckProjectColumnAutomations] failed:", error);
  }
}

// A column's move automation, for a project that's just gone into it (`at`): its timer started, or moved straight on —
// if it's still there (nothing else has moved it since), through updateProjectStatus, as any move. Which it did (null:
// neither).
async function runColumnMoveAutomation(
  companyId: string,
  projectId: string,
  rule: ColumnAutomation,
  at: BoardSpot,
  depth: number,
  // Whoever's move set it off (a timer: told when it moves).
  actorUid = "",
): Promise<"scheduled" | "moved" | null> {
  const ref = await resolveProjectDocRef({ id: projectId, companyId } as Project);
  if (!ref) return null;
  if (rule.moveAfter) {
    const scheduled = scheduledColumnMoveFor(rule, at, Date.now(), undefined, actorUid);
    await updateDoc(ref, { [SCHEDULED_COLUMN_MOVE_FIELD]: scheduled, [SCHEDULED_COLUMN_MOVE_DUE_FIELD]: scheduled.dueAtIso });
    return "scheduled";
  }
  if (depth >= COLUMN_MOVE_CHAIN_LIMIT) return null;
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  const project = normalizeProject(snap.id, (snap.data() ?? {}) as Record<string, unknown>);
  const here = { status: String(project.statusLabel || "").trim().toLowerCase(), subStage: String(project.dashboardSubStageId ?? "").trim().toLowerCase() };
  if (here.status !== at.status.trim().toLowerCase() || here.subStage !== at.subStage.trim().toLowerCase()) return null;
  const target = columnMoveTarget(rule);
  if (!(await updateProjectStatus(project, target.status, target.subStage, undefined, { automationDepth: depth + 1 }))) return null;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<ProjectColumnMovedDetail>(PROJECT_COLUMN_MOVED_EVENT, {
        detail: { projectId: project.id, status: target.status, subStage: target.subStage },
      }),
    );
  }
  return "moved";
}

// A project's quotes as Reports counts them: each version sent to the client (or accepted / declined by them), with
// when it was saved (sent), accepted or declined, and its total as the quote shows it. Just those versions — not the
// drafts never sent.
export type ProjectQuoteOutcome = { id: string; savedAtIso: string; acceptedAtIso: string; declinedAtIso: string; totalText: string };
export async function fetchProjectQuoteOutcomes(project: Project): Promise<ProjectQuoteOutcome[]> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return [];
  try {
    const versions = collection(ref, "quoteGridVersions");
    const [sent, accepted] = await Promise.all([
      getDocs(query(versions, where("sentToClient", "==", true))),
      getDocs(query(versions, where("acceptedAtIso", ">", ""))),
    ]);
    const byId = new Map<string, ProjectQuoteOutcome>();
    for (const snap of [...sent.docs, ...accepted.docs]) {
      if (byId.has(snap.id)) continue;
      const version = normalizeSpecsGridVersion({ ...snap.data(), id: snap.id });
      if (!version) continue;
      byId.set(snap.id, {
        id: snap.id,
        savedAtIso: String(version.savedAtIso || ""),
        acceptedAtIso: String(version.acceptedAtIso || ""),
        declinedAtIso: String(version.declinedAtIso || ""),
        totalText: quoteGridTotalText(version.grid),
      });
    }
    return [...byId.values()];
  } catch {
    return [];
  }
}

export async function saveGridVersion(
  project: Project,
  kind: GridVersionKind,
  input: { name: string; version: number; savedAtIso: string; savedByName?: string; grid: SpecsGrid; capturedProjectMarker?: string; sentToClient?: boolean },
): Promise<SpecsGridVersion | null> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return null;
  try {
    // Firestore-generated id, not genSpecsRowId() — that generator was only ever used as an array
    // key before (a collision there would silently overwrite a sibling array entry, which never
    // mattered in practice); now the id addresses a real document via setDoc, where a collision
    // would silently clobber a different version's document. Mirrors createCompanyLead's own
    // doc(collection(db,...)) + setDoc idiom.
    const versionRef = doc(collection(ref, kind));
    const body: SpecsGridVersion = {
      id: versionRef.id,
      name: input.name,
      version: input.version,
      savedAtIso: input.savedAtIso,
      ...(input.savedByName ? { savedByName: input.savedByName } : {}),
      ...(input.capturedProjectMarker ? { capturedProjectMarker: input.capturedProjectMarker } : {}),
      ...(input.sentToClient ? { sentToClient: true } : {}),
      grid: input.grid,
    };
    // JSON round-trip before writing — Firestore rejects a literal `undefined` property value
    // outright, and this is the same defensive pattern used everywhere else version data is written.
    await setDoc(versionRef, JSON.parse(JSON.stringify(body)));
    return body;
  } catch (error) {
    console.warn(`[saveGridVersion] ${kind} write failed:`, error);
    return null;
  }
}

export async function updateGridVersionGrid(
  project: Project,
  kind: GridVersionKind,
  versionId: string,
  grid: SpecsGrid,
): Promise<boolean> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    await updateDoc(doc(ref, kind, versionId), { grid: JSON.parse(JSON.stringify(grid)) });
    return true;
  } catch (error) {
    console.warn(`[updateGridVersionGrid] ${kind}/${versionId} write failed:`, error);
    return false;
  }
}

// Flags an EXISTING version document as sent, without touching its grid — used when staff send a
// version they're already viewing from history rather than the live draft (see sendQuoteToClient
// in app/(app)/projects/[projectId]/page.tsx), so re-sending an old version never clones a
// redundant duplicate the way sending the live draft does.
export async function markGridVersionSentToClient(project: Project, kind: GridVersionKind, versionId: string): Promise<boolean> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    await updateDoc(doc(ref, kind, versionId), { sentToClient: true });
    return true;
  } catch (error) {
    console.warn(`[markGridVersionSentToClient] ${kind}/${versionId} write failed:`, error);
    return false;
  }
}

// markGridVersionSentToClient undone — e.g. when sending it to the client then fails.
export async function unmarkGridVersionSentToClient(project: Project, kind: GridVersionKind, versionId: string): Promise<boolean> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    await updateDoc(doc(ref, kind, versionId), { sentToClient: deleteField() });
    return true;
  } catch (error) {
    console.warn(`[unmarkGridVersionSentToClient] ${kind}/${versionId} write failed:`, error);
    return false;
  }
}

export async function deleteGridVersion(project: Project, kind: GridVersionKind, versionId: string): Promise<boolean> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    await deleteDoc(doc(ref, kind, versionId));
    return true;
  } catch (error) {
    console.warn(`[deleteGridVersion] ${kind}/${versionId} write failed:`, error);
    return false;
  }
}

// A deleted version put back (the Undo bar's undo, on the project page): its document again, at its own id, as it was.
export async function restoreGridVersion(project: Project, kind: GridVersionKind, version: SpecsGridVersion): Promise<boolean> {
  const ref = await resolveProjectDocRef(project);
  if (!ref || !version.id) return false;
  try {
    await setDoc(doc(ref, kind, version.id), JSON.parse(JSON.stringify(version)));
    return true;
  } catch (error) {
    console.warn(`[restoreGridVersion] ${kind}/${version.id} write failed:`, error);
    return false;
  }
}

// Cutlist rows — same reasoning and pattern as the grid-version subcollections above, applied to
// the project's own cutlist (previously the top-level `cutlist`/`cutlistJson` fields on the job
// doc, re-serialized in full on every single row edit). "production" is the real Production
// Cutlist; "initialMeasure" is reserved for the Initial Measure cutlist (currently still embedded
// in `sales.initialCutlist`, migrated separately later). Read side falls back to the legacy
// embedded field when this subcollection doc doesn't exist yet (project not touched since this
// shipped) — callers are expected to self-heal via saveCutlistData once they've read that legacy
// data, rather than this module doing it implicitly.
type CutlistDataKind = "production" | "initialMeasure";

// One document beside a project, read so that a read which failed is never taken for "there isn't one": the hooks that
// move old data to its own place, or start a sheet from the template, would save that emptiness over what's really there.
// `data`: the document's (null: there's no such document). null itself: it couldn't be read. That's the read failing, or
// only this device's copy answering "none" (a document made since, on another device, wouldn't be in it). (The CutSmart
// Preview's copy is the whole database: its "none" stands.)
async function readProjectSubDoc(ref: DocumentReference, label: string): Promise<{ data: Record<string, unknown> | null } | null> {
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) return { data: snap.data() as Record<string, unknown> };
    return snap.metadata.fromCache && !isPreviewMode() ? null : { data: null };
  } catch (error) {
    console.warn(`[${label}] read failed:`, error);
    return null;
  }
}

// A cutlist's rows as stored (`stored` null: none saved in their own place yet). null: they couldn't be read.
export async function readCutlistData(
  project: Project,
  kind: CutlistDataKind,
): Promise<{ stored: { rows: unknown[]; rev: number } | null } | null> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return null;
  const read = await readProjectSubDoc(doc(ref, "cutlistData", kind), `readCutlistData ${kind}`);
  if (!read) return null;
  if (!read.data) return { stored: null };
  return { stored: { rows: Array.isArray(read.data.rows) ? read.data.rows : [], rev: cutlistDataRev(read.data) } };
}

// (Just to look at, such as an email's copy of it: none and couldn't be read alike.)
export async function fetchCutlistData(project: Project, kind: CutlistDataKind): Promise<{ rows: unknown[]; rev: number } | null> {
  return (await readCutlistData(project, kind))?.stored ?? null;
}

// Writes the subcollection doc AND clears the legacy embedded field on the parent job doc in one
// atomic batch — never two independent awaited calls, since a partial failure between them would
// silently lose data (subcollection written but legacy field still present, or vice versa).
// (`rev`: one more on every save — see saveCutlistDataMerged.)
export async function saveCutlistData(project: Project, kind: CutlistDataKind, rows: unknown[], rev?: number): Promise<boolean> {
  if (!db) return false;
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    const batch = writeBatch(db);
    batch.set(doc(ref, "cutlistData", kind), {
      rows: JSON.parse(JSON.stringify(rows)),
      updatedAtIso: new Date().toISOString(),
      ...(rev ? { rev } : {}),
    });
    batch.update(ref, cutlistLegacyFieldsCleared(kind));
    // (Offline: on this device, and sent when it can be — not waited on.)
    await committedOrQueued(batch.commit(), `saveCutlistData ${kind}`);
    return true;
  } catch (error) {
    console.warn(`[saveCutlistData] ${kind} write failed:`, error);
    return false;
  }
}

function cutlistLegacyFieldsCleared(kind: CutlistDataKind) {
  if (kind === "production") return { cutlist: deleteField(), cutlistJson: deleteField(), updatedAtIso: new Date().toISOString() };
  // initialMeasure's legacy source is nested inside the sales blob (sales.initialCutlist),
  // not a top-level field — dot-path delete clears it from the live `sales`/
  // `projectSettings.sales` object copies; the `salesJson`/`projectSettingsJson` string
  // mirrors are left as inert, unread dead weight (extractSalesPayloadFromProject/
  // extractLegacySalesFieldFromRawDoc both prefer the live object fields over those strings).
  return {
    "sales.initialCutlist": deleteField(),
    "projectSettings.sales.initialCutlist": deleteField(),
    updatedAtIso: new Date().toISOString(),
  };
}

// Whether the database can't be reached, as near as the app can tell: the browser says it's offline, or a live cutlist
// listener's latest news came from this device's copy rather than the server (lib/use-project-cutlist.ts reports that).
let listenerOnDeviceCopy = false;
export function reportCutlistListenerFromCache(fromCache: boolean) {
  listenerOnDeviceCopy = fromCache;
}
export function isLikelyOffline(): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return listenerOnDeviceCopy;
}

// A write's promise only settles once the server has it — never, while offline. The write itself is on this device the
// moment it's made (and kept there — lib/firebase.ts — till it can be sent), so offline it isn't waited on, and one that
// hasn't heard back in a few seconds is taken as made: a save after it isn't held up behind it. (A cutlist's changes
// made offline aren't written at all — they're kept: keepOfflineCutlistChange, below.) Turned down by the server after
// that (rare — no permission), it's only logged; the database then puts the rows back as they were.
const WRITE_QUEUED_AFTER_MS = 2500;
async function committedOrQueued(commit: Promise<void>, label: string): Promise<void> {
  commit.catch((error) => console.warn(`[${label}] write turned down:`, error));
  if (isLikelyOffline()) return;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const queued = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, WRITE_QUEUED_AFTER_MS);
  });
  try {
    await Promise.race([commit, queued]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// A cutlist's revision: one more on every save. Lets a screen tell an older copy of the rows (arriving late) from the
// one it already has (lib/use-project-cutlist.ts).
export function cutlistDataRev(data: unknown): number {
  const rev = Number((data as Record<string, unknown> | null | undefined)?.rev);
  return Number.isFinite(rev) && rev > 0 ? rev : 0;
}

// A save's change to a cutlist: the rows it was made from (`base` — the ones last had from the database; null: none yet,
// its rows then saved as they are) and its rows.
export type CutlistChange = { base: unknown[] | null; rows: unknown[] };
// What's kept on this device till the database has it (below): a cutlist's rows — or, kept and sent the same way, Sales ›
// Items' rooms ("salesItems": each room and the items in it), and Production › Order's hinges, other items and misc
// lines (OrderListKind: flattenOrderLines' rows).
export type OrderListKind = "orderHinges" | "orderOther" | "orderMisc";
type KeptListKind = CutlistDataKind | "salesItems" | OrderListKind;
const isOrderListKind = (kind: KeptListKind): kind is OrderListKind => kind === "orderHinges" || kind === "orderOther" || kind === "orderMisc";
// Where each of Order's lists is on the project (in `projectSettings`, by hardware category).
export const ORDER_LIST_FIELD: Record<OrderListKind, string> = {
  orderHinges: "orderHingeRowsByCategory",
  orderOther: "orderOtherRowsByCategory",
  orderMisc: "orderMiscDraftByCategory",
};
// One of Order's lists, as stored (by hardware category: hinges' / other items' a list of lines each, misc's its lines by
// key) — as one list of its lines, each knowing its category (and key), so it's merged line by line as any other
// list; and back.
export function flattenOrderLines(kind: OrderListKind, byCategory: unknown): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const categories = asRecord(byCategory) ?? {};
  for (const [category, lines] of Object.entries(categories)) {
    if (kind === "orderMisc") {
      for (const [line, row] of Object.entries(asRecord(lines) ?? {})) {
        if (asRecord(row)) out.push({ ...(row as Record<string, unknown>), __key: `${category}::${line}`, __category: category, __line: line });
      }
    } else if (Array.isArray(lines)) {
      for (const row of lines) {
        const id = String(asRecord(row)?.id ?? "").trim();
        if (id) out.push({ ...(row as Record<string, unknown>), __key: `${category}::${id}`, __category: category });
      }
    }
  }
  return out;
}
export function unflattenOrderLines(kind: OrderListKind, rows: unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const item of rows) {
    const { __key: _key, __category, __line, ...row } = (asRecord(item) ?? {}) as Record<string, unknown>;
    void _key;
    const category = String(__category ?? "");
    if (kind === "orderMisc") {
      const lines = (out[category] as Record<string, unknown> | undefined) ?? {};
      lines[String(__line ?? "")] = row;
      out[category] = lines;
    } else {
      out[category] = [...((out[category] as unknown[] | undefined) ?? []), row];
    }
  }
  return out;
}
// That change put onto `onto`: only what it changed (lib/cutlist-merge.ts) — the rest as `onto` has it. Items' rooms by
// their id, a room changed here as it is here (items and all); Order's lines by category and line.
const withCutlistChange = (change: CutlistChange, onto: unknown[], kind: KeptListKind = "production"): unknown[] => {
  if (!change.base) return change.rows;
  if (kind === "salesItems" || isOrderListKind(kind)) {
    const keyOf = (row: unknown) => String((row as Record<string, unknown> | null)?.[kind === "salesItems" ? "id" : "__key"] ?? "").trim();
    return mergeCutlistRows(change.base, change.rows, onto, keyOf, (row) => JSON.stringify(row)) ?? change.rows;
  }
  return mergeStoredCutlistRows(change.base, change.rows, onto) ?? change.rows;
};

// ---- A cutlist's changes, kept on this device till the database has them. Each the moment it's made (keepCutlistChange)
// — so one waiting its turn to be sent, or on its way, isn't lost if the browser's closed — and let go once it's in.
// While the database can't be reached they stay (a whole cutlist saved then, sent once it can be, would put back every
// row as this device last had it, over whatever anyone else did meanwhile). In localStorage, OFFLINE_CUTLIST_KEY +
// "<uid>:<the project's path>:<kind>" — through a refresh, or the app being closed: the rows as the database last had
// them from here (`base`) and as they are here now (`rows`). Sent, they're put onto the cutlist as it is then — only
// what was changed here, as any save is (writeCutlistMerged).
type OfflineCutlistChange = CutlistChange & { base: unknown[]; stamp: string };
const OFFLINE_CUTLIST_KEY = "cutsmart_offline_cutlist:";
const offlineCutlistKey = (uid: string, path: string, kind: KeptListKind) => `${OFFLINE_CUTLIST_KEY}${uid}:${path}:${kind}`;
const signedInUid = () => String(auth?.currentUser?.uid || "").trim();

function readOfflineCutlistChange(uid: string, path: string, kind: KeptListKind): OfflineCutlistChange | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(offlineCutlistKey(uid, path, kind)) || "null") as Partial<OfflineCutlistChange> | null;
    if (!parsed || !Array.isArray(parsed.base) || !Array.isArray(parsed.rows) || typeof parsed.stamp !== "string") return null;
    return { base: parsed.base, rows: parsed.rows, stamp: parsed.stamp };
  } catch {
    return null;
  }
}
// Told when one's kept or let go — in this tab, or another (its storage event).
const offlineCutlistListeners = new Set<() => void>();
const offlineCutlistChanged = () => offlineCutlistListeners.forEach((listener) => listener());
export function subscribeOfflineCutlistChanges(listener: () => void): () => void {
  offlineCutlistListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith(OFFLINE_CUTLIST_KEY)) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    offlineCutlistListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
// Whether a cutlist (its project's path, and kind) has changes kept here, not sent yet.
export function hasOfflineCutlistChange(path: string, kind: KeptListKind): boolean {
  const uid = signedInUid();
  if (!uid || !path || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(offlineCutlistKey(uid, path, kind)) !== null;
  } catch {
    return false;
  }
}
// A save's change added to what's kept (the rows when the connection went stay its base) — false when it can't be:
// nobody signed in, or no room left on this device.
function keepOfflineCutlistChange(path: string, kind: KeptListKind, change: CutlistChange, knownRows: unknown[]): boolean {
  const uid = signedInUid();
  if (!uid || typeof window === "undefined") return false;
  const kept = readOfflineCutlistChange(uid, path, kind);
  const next: OfflineCutlistChange = {
    base: kept ? kept.base : (change.base ?? knownRows),
    rows: kept ? withCutlistChange(change, kept.rows, kind) : change.rows,
    stamp: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
  };
  try {
    window.localStorage.setItem(offlineCutlistKey(uid, path, kind), JSON.stringify(next));
  } catch {
    return false;
  }
  offlineCutlistChanged();
  return true;
}
// Let go once it's in the database (`sent`). More kept since — another save, while that one was on its way: that's
// left to send, with what's just gone as its base now (so only what's newer goes).
function letGoOfflineCutlistChange(uid: string, path: string, kind: KeptListKind, sent: OfflineCutlistChange) {
  const key = offlineCutlistKey(uid, path, kind);
  try {
    const now = readOfflineCutlistChange(uid, path, kind);
    if (now && now.stamp !== sent.stamp) {
      window.localStorage.setItem(key, JSON.stringify({ ...now, base: sent.rows }));
      return;
    }
    window.localStorage.removeItem(key);
  } catch {
    return;
  }
  offlineCutlistChanged();
}
// Turned down by the server (no permission, too big, the project gone). Trying it again would only be turned down again, and
// every save after it would carry it along and be turned down too. It isn't thrown away, though: it's put aside on this
// device (setAsideRefusedSave), out of the way of the saves after it. (Only if it's still the one that was sent: one kept
// since, another save waiting its turn, is left to be tried.)
function setAsideRefusedCutlistChange(uid: string, path: string, kind: KeptListKind, sent: OfflineCutlistChange, error: unknown) {
  const now = readOfflineCutlistChange(uid, path, kind);
  if (now && now.stamp === sent.stamp) setAsideRefusedSave(offlineCutlistKey(uid, path, kind), error);
}
// A refused save's kept copy, moved to REFUSED_SAVE_KEY + its own key, with why and when, so the work in it can still be got
// back. The last few for each cutlist or sheet are kept. If there's no room left to move it, it stays where it is and goes
// again with the next save: better than lost.
const REFUSED_SAVE_KEY = "cutsmart_refused_save:";
const REFUSED_SAVES_KEPT = 3;
function setAsideRefusedSave(key: string, error: unknown) {
  if (typeof window === "undefined") return;
  try {
    const kept = window.localStorage.getItem(key);
    if (kept === null) return;
    const asideKey = `${REFUSED_SAVE_KEY}${key}`;
    let earlier: unknown[] = [];
    try {
      const parsed: unknown = JSON.parse(window.localStorage.getItem(asideKey) || "[]");
      earlier = Array.isArray(parsed) ? parsed : [];
    } catch {
      earlier = [];
    }
    const refused = {
      refusedCode: String((error as { code?: unknown } | null)?.code ?? "unknown"),
      refusedAtIso: new Date().toISOString(),
      kept: JSON.parse(kept) as unknown,
    };
    window.localStorage.setItem(asideKey, JSON.stringify([...earlier, refused].slice(-REFUSED_SAVES_KEPT)));
    window.localStorage.removeItem(key);
  } catch {
    return;
  }
  offlineCutlistChanged();
}
// Whether this person has cutlist changes on this device the database doesn't have yet, on any project (closing the
// app while they're being sent: components/app-shell.tsx).
export function hasUnsentCutlistChanges(): boolean {
  const uid = signedInUid();
  if (!uid || typeof window === "undefined") return false;
  const prefix = `${OFFLINE_CUTLIST_KEY}${uid}:`;
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      if ((window.localStorage.key(i) || "").startsWith(prefix)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

// One write to a cutlist at a time from this tab — its saves, and what's kept from being offline going out — in the
// order they come.
const cutlistWriteChains = new Map<string, Promise<unknown>>();
function oneCutlistWriteAtATime<T>(key: string, write: () => Promise<T>): Promise<T> {
  const next = (cutlistWriteChains.get(key) ?? Promise.resolve()).catch(() => undefined).then(write);
  cutlistWriteChains.set(key, next);
  return next;
}
// Turned down by the server (no permission, the project gone), rather than not reaching it.
const cutlistWriteTurnedDown = (error: unknown) =>
  ["permission-denied", "unauthenticated", "invalid-argument", "not-found"].includes(String((error as { code?: unknown } | null)?.code ?? ""));

// Writes a cutlist in one transaction, which Firestore runs again if someone else's save lands in between: the rows
// stored now (`fallback` while it's still in its old place on the project) with what's kept here from being offline put
// onto them, then this save's change — so it never puts back rows someone else has just changed or removed. The rows
// written come back, with their revision (null: nothing to write). Throws when the server can't be reached, or turns
// it down.
async function writeCutlistMerged(
  database: NonNullable<typeof db>,
  ref: DocumentReference,
  kind: KeptListKind,
  change: CutlistChange | null,
  fallback: unknown[] | null,
  knownRev: number,
): Promise<{ rows: unknown[]; rev: number } | null> {
  return oneCutlistWriteAtATime(`${ref.path}:${kind}`, async () => {
    const uid = signedInUid();
    const kept = uid ? readOfflineCutlistChange(uid, ref.path, kind) : null;
    if (!change && !kept) return null;
    let saved: { rows: unknown[]; rev: number };
    try {
      saved = await runTransaction(database, async (transaction) => {
        // One of Order's lists: the project's `projectSettings.<its field>` — just it, not the rest of its settings.
        if (isOrderListKind(kind)) {
          const projectSnap = await transaction.get(ref);
          const projectData = projectSnap.exists() ? (projectSnap.data() as Record<string, unknown>) : null;
          if (!projectData) throw Object.assign(new Error("The project is gone"), { code: "not-found" });
          const field = ORDER_LIST_FIELD[kind];
          let settings = asRecord(projectData.projectSettings);
          const settingsIsObject = Boolean(settings);
          if (!settings && typeof projectData.projectSettingsJson === "string") {
            try {
              settings = asRecord(JSON.parse(projectData.projectSettingsJson));
            } catch {
              settings = null;
            }
          }
          let lines: unknown[] = settings && field in settings ? flattenOrderLines(kind, settings[field]) : (fallback ?? kept?.base ?? []);
          if (kept) lines = withCutlistChange(kept, lines, kind);
          if (change) lines = withCutlistChange(change, lines, kind);
          lines = JSON.parse(JSON.stringify(lines)) as unknown[];
          const value = unflattenOrderLines(kind, lines);
          const updatedAtIso = new Date().toISOString();
          if (settingsIsObject) {
            transaction.update(ref, { [`projectSettings.${field}`]: value, updatedAtIso });
          } else {
            // (Its settings only in their old copy still: all of them, this list and all, moved to `projectSettings`.)
            transaction.update(ref, { ...withoutLegacyCopies({ projectSettings: { ...(settings ?? {}), [field]: value } }), updatedAtIso });
          }
          return { rows: lines, rev: 0 };
        }
        // Items' rooms: the project's own `sales.rooms` — just them, not the rest of Sales.
        if (kind === "salesItems") {
          const projectSnap = await transaction.get(ref);
          const projectData = projectSnap.exists() ? (projectSnap.data() as Record<string, unknown>) : null;
          if (!projectData) throw Object.assign(new Error("The project is gone"), { code: "not-found" });
          const storedRooms = extractLegacySalesFieldFromRawDoc(projectData, "rooms");
          let rooms = Array.isArray(storedRooms) ? storedRooms : (fallback ?? kept?.base ?? []);
          if (kept) rooms = withCutlistChange(kept, rooms, kind);
          if (change) rooms = withCutlistChange(change, rooms, kind);
          rooms = JSON.parse(JSON.stringify(rooms)) as unknown[];
          const updatedAtIso = new Date().toISOString();
          if (asRecord(projectData.sales)) {
            transaction.update(ref, { "sales.rooms": rooms, updatedAtIso });
          } else {
            // (Sales only in one of its old copies still: the whole of it, rooms and all, moved to `sales`.)
            const legacySales =
              [projectData.salesJson, asRecord(projectData.projectSettings)?.sales, asRecord(projectData.projectSettings)?.salesJson]
                .map((candidate) => {
                  if (asRecord(candidate)) return asRecord(candidate);
                  try {
                    return typeof candidate === "string" ? asRecord(JSON.parse(candidate)) : null;
                  } catch {
                    return null;
                  }
                })
                .find(Boolean) ?? {};
            transaction.update(ref, { ...withoutLegacyCopies({ sales: { ...legacySales, rooms } }), updatedAtIso });
          }
          return { rows: rooms, rev: 0 };
        }
        const dataRef = doc(ref, "cutlistData", kind);
        const snap = await transaction.get(dataRef);
        const data = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
        let rows = data && Array.isArray(data.rows) ? data.rows : (fallback ?? kept?.base ?? []);
        if (kept) rows = withCutlistChange(kept, rows, kind);
        if (change) rows = withCutlistChange(change, rows, kind);
        rows = JSON.parse(JSON.stringify(rows)) as unknown[];
        const rev = Math.max(cutlistDataRev(data), knownRev) + 1;
        transaction.set(dataRef, { rows, updatedAtIso: new Date().toISOString(), rev });
        transaction.update(ref, cutlistLegacyFieldsCleared(kind));
        return { rows, rev };
      });
    } catch (error) {
      if (kept && uid && cutlistWriteTurnedDown(error)) setAsideRefusedCutlistChange(uid, ref.path, kind, kept, error);
      throw error;
    }
    if (kept && uid) letGoOfflineCutlistChange(uid, ref.path, kind, kept);
    return saved;
  });
}

// A cutlist save's change kept on this device the moment it's made — before it waits its turn to be sent
// (saveCutlistDataMerged, told it's kept already): the browser closed meanwhile, or while it's on its way, and it's sent
// the next time the app opens. false: it couldn't be (the CutSmart Preview, nobody signed in, no room left).
export async function keepCutlistChange(project: Project, kind: CutlistDataKind, change: CutlistChange, knownRows: unknown[]): Promise<boolean> {
  if (!db || isPreviewMode()) return false;
  const ref = await resolveProjectDocRef(project);
  return ref ? keepOfflineCutlistChange(ref.path, kind, change, knownRows) : false;
}

// Saves a change to one cutlist: kept on this device first (unless it is already — `kept`: keepCutlistChange), then
// what's kept sent (writeCutlistMerged: only what this person changed, put onto everyone else's latest) and let go.
// With no connection — the browser says so, the cutlist's listener is on this device's copy, or the server just can't
// be reached — it stays kept till it's back, and shows here meanwhile as put onto the rows last heard of (`knownRows`,
// revision `knownRev`). The CutSmart Preview (whose database never reaches a server, with nobody else in it) — or a
// change there's no room left to keep — saves the whole cutlist, as it always did. The rows to show come back, with
// their revision.
export async function saveCutlistDataMerged(
  project: Project,
  kind: CutlistDataKind,
  change: CutlistChange,
  knownRows: unknown[],
  knownRev: number,
  kept = false,
): Promise<{ ok: boolean; rows: unknown[]; rev: number }> {
  const database = db;
  if (!database) return { ok: false, rows: [], rev: knownRev };
  const ref = await resolveProjectDocRef(project);
  if (!ref) return { ok: false, rows: [], rev: knownRev };
  const shown = () => JSON.parse(JSON.stringify(withCutlistChange(change, knownRows))) as unknown[];
  if (!isPreviewMode()) {
    const keptHere = kept || keepOfflineCutlistChange(ref.path, kind, change, knownRows);
    if (!isLikelyOffline()) {
      try {
        const saved = await writeCutlistMerged(database, ref, kind, keptHere ? null : change, knownRows, knownRev);
        if (saved) return { ok: true, ...saved };
        // (Nothing kept left to send: a save before it took it with it.)
        return { ok: true, rows: shown(), rev: knownRev };
      } catch (error) {
        if (cutlistWriteTurnedDown(error)) {
          console.warn(`[saveCutlistDataMerged] ${kind} turned down:`, error);
          return { ok: false, rows: [], rev: knownRev };
        }
        console.warn(`[saveCutlistDataMerged] ${kind} couldn't reach the server — kept on this device till it can:`, error);
      }
    }
    if (keptHere) return { ok: true, rows: shown(), rev: knownRev };
  }
  const rows = shown();
  const rev = knownRev + 1;
  const ok = await saveCutlistData(project, kind, rows, rev);
  return { ok, rows, rev: ok ? rev : knownRev };
}

// Saves Sales › Items' rooms (each room, and the items in it) as a cutlist is saved (saveCutlistDataMerged): kept on this
// device first, then put onto the rooms as they are in the database now — only the rooms changed here (one changed
// here and by someone else too: as it is here) — and written to them alone (`sales.rooms`), not the rest of Sales.
// With no connection it stays kept till there is (sendOfflineCutlistChanges), the screen going on meanwhile as if it
// were saved. `rooms`: as they're stored; `base`: as the database last had them. null: not this way — the CutSmart
// Preview, nobody signed in, or no room left on this device to keep it (the caller saves as it always has).
export async function saveSalesItemsRoomsMerged(
  project: Project,
  change: CutlistChange,
): Promise<{ ok: boolean; rooms: unknown[]; offline: boolean } | null> {
  const saved = await saveProjectListMerged(project, "salesItems", change);
  return saved ? { ok: saved.ok, rooms: saved.rows, offline: saved.offline } : null;
}
// ...and the same for Production › Order's hinges, other items and misc lines (flattenOrderLines' rows): each written to
// its own field of the project's settings alone.
export async function saveProjectListMerged(
  project: Project,
  kind: "salesItems" | OrderListKind,
  change: CutlistChange,
): Promise<{ ok: boolean; rows: unknown[]; offline: boolean } | null> {
  const database = db;
  if (!database || isPreviewMode()) return null;
  const ref = await resolveProjectDocRef(project);
  if (!ref || !keepOfflineCutlistChange(ref.path, kind, change, change.base ?? [])) return null;
  const shown = JSON.parse(JSON.stringify(change.rows)) as unknown[];
  if (!isLikelyOffline()) {
    try {
      const saved = await writeCutlistMerged(database, ref, kind, null, change.base, 0);
      return { ok: true, rows: saved ? saved.rows : shown, offline: false };
    } catch (error) {
      if (cutlistWriteTurnedDown(error)) {
        console.warn(`[saveProjectListMerged] ${kind} turned down:`, error);
        return { ok: false, rows: [], offline: false };
      }
      console.warn(`[saveProjectListMerged] ${kind} couldn't reach the server — kept on this device till it can:`, error);
    }
  }
  return { ok: true, rows: shown, offline: true };
}

// What's kept from being offline sent, now the connection's back (a cutlist's listener hearing from the server again —
// lib/use-project-cutlist.ts; the app opening, or the browser coming back online — components/app-shell.tsx): one
// cutlist's (`only`), or every one this person has kept on this device. Still not reachable: kept, for next time.
const sendingOfflineCutlists = new Map<string, Promise<void>>();
export function sendOfflineCutlistChanges(only?: { path: string; kind: KeptListKind }): Promise<void> {
  const database = db;
  const uid = signedInUid();
  if (!database || !uid || isPreviewMode() || typeof window === "undefined") return Promise.resolve();
  const targets: Array<{ path: string; kind: KeptListKind }> = [];
  if (only) {
    targets.push(only);
  } else {
    const prefix = `${OFFLINE_CUTLIST_KEY}${uid}:`;
    try {
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i) || "";
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const at = rest.lastIndexOf(":");
        const kind = rest.slice(at + 1);
        if (at > 0 && (kind === "production" || kind === "initialMeasure" || kind === "salesItems" || isOrderListKind(kind as KeptListKind))) {
          targets.push({ path: rest.slice(0, at), kind: kind as KeptListKind });
        }
      }
    } catch {
      return Promise.resolve();
    }
  }
  return Promise.all(
    targets.map((target) => {
      const key = `${target.path}:${target.kind}`;
      const sending = sendingOfflineCutlists.get(key);
      if (sending) return sending;
      if (!hasOfflineCutlistChange(target.path, target.kind)) return Promise.resolve();
      const next = writeCutlistMerged(database, doc(database, target.path), target.kind, null, null, 0)
        .then(() => undefined)
        .catch((error) => console.warn(`[sendOfflineCutlistChanges] ${key} not sent yet:`, error))
        .finally(() => sendingOfflineCutlists.delete(key));
      sendingOfflineCutlists.set(key, next);
      return next;
    }),
  ).then(() => undefined);
}

// Sales — live Quote grid and Specifications grid, one document per kind (same one-doc-per-kind
// shape as cutlistData's "production"/"initialMeasure" — each is always read/written as a single
// whole SpecsGrid, never addressed cell-by-cell via Firestore). This is the single heaviest
// payload that used to ride along inside the project doc's `sales` object (a rich spreadsheet
// document with per-cell formatting), 4x-mirrored on every save by persistSalesPatch — moving it
// here is what actually fixes that. `quoteGridLastClosedVersion` deliberately stays embedded (see
// normalizeProject's own comment) — not handled here.
type SalesGridKind = "quote" | "specifications";
const SALES_GRID_LEGACY_KEY: Record<SalesGridKind, string> = {
  quote: "quoteGrid",
  specifications: "specificationsGrid",
};

// A live sheet as stored (`stored` null: none in its own place yet, or one that can't be made sense of). null: it couldn't
// be read.
export async function readSalesGridData(project: Project, kind: SalesGridKind): Promise<{ stored: { grid: SpecsGrid } | null } | null> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return null;
  const read = await readProjectSubDoc(doc(ref, "salesGrids", kind), `readSalesGridData ${kind}`);
  if (!read) return null;
  const grid = read.data ? normalizeSpecsGrid(read.data.grid) : null;
  return { stored: grid ? { grid } : null };
}

export async function fetchSalesGridData(project: Project, kind: SalesGridKind): Promise<{ grid: SpecsGrid } | null> {
  return (await readSalesGridData(project, kind))?.stored ?? null;
}

// Writes the subcollection doc AND clears the legacy nested field (both the live `sales`/
// `projectSettings.sales` object copies — the `salesJson`/`projectSettingsJson` string mirrors
// are left as inert, unread dead weight, same reasoning as saveCutlistData's initialMeasure
// branch) in one atomic batch.
export async function saveSalesGridData(project: Project, kind: SalesGridKind, grid: SpecsGrid): Promise<boolean> {
  if (!db) return false;
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    const batch = writeBatch(db);
    batch.set(doc(ref, "salesGrids", kind), {
      grid: JSON.parse(JSON.stringify(grid)),
      updatedAtIso: new Date().toISOString(),
    });
    const legacyKey = SALES_GRID_LEGACY_KEY[kind];
    batch.update(ref, {
      [`sales.${legacyKey}`]: deleteField(),
      [`projectSettings.sales.${legacyKey}`]: deleteField(),
      updatedAtIso: new Date().toISOString(),
    });
    await batch.commit();
    return true;
  } catch (error) {
    console.warn(`[saveSalesGridData] ${kind} write failed:`, error);
    return false;
  }
}

// Checklists — one document PER checklist (unlike cutlistData's one-doc-per-kind, since a
// project's checklists are naturally independent records, not one array that's always read/
// written as a whole). This is what actually fixes the write-amplification problem: toggling one
// checkbox now writes exactly the one checklist it belongs to, not every checklist on the
// project. Returns null when the subcollection is empty, which is ambiguous on its own (a
// project can genuinely have zero checklists, or simply not be migrated yet) — the caller
// resolves that by also checking the legacy `checklists` field on the job doc itself.
export async function fetchProjectChecklistsData(project: Project): Promise<ProjectChecklist[] | null> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return null;
  try {
    const snap = await getDocs(collection(ref, "checklists"));
    if (snap.empty) return null;
    return normalizeProjectChecklists(snap.docs.map((d) => ({ ...d.data(), id: d.id })));
  } catch (error) {
    console.warn("[fetchProjectChecklistsData] read failed:", error);
    return null;
  }
}

export async function saveProjectChecklist(project: Project, checklist: ProjectChecklist): Promise<boolean> {
  if (!db) return false;
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    await setDoc(
      doc(ref, "checklists", checklist.id),
      JSON.parse(
        JSON.stringify({
          name: checklist.name,
          items: checklist.items,
          ...(checklist.addedAt ? { addedAt: checklist.addedAt } : {}),
        }),
      ),
    );
    return true;
  } catch (error) {
    console.warn("[saveProjectChecklist] write failed:", error);
    return false;
  }
}

export async function deleteProjectChecklist(project: Project, checklistId: string): Promise<boolean> {
  if (!db) return false;
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    await deleteDoc(doc(ref, "checklists", checklistId));
    return true;
  } catch (error) {
    console.warn("[deleteProjectChecklist] write failed:", error);
    return false;
  }
}

// Migrate-on-read: writes every legacy checklist as its own subcollection doc AND clears the
// legacy embedded field in one atomic batch — same reasoning as saveCutlistData.
export async function migrateLegacyProjectChecklists(project: Project, checklists: ProjectChecklist[]): Promise<boolean> {
  if (!db) return false;
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    const batch = writeBatch(db);
    for (const checklist of checklists) {
      batch.set(
        doc(ref, "checklists", checklist.id),
        JSON.parse(
          JSON.stringify({
            name: checklist.name,
            items: checklist.items,
            ...(checklist.addedAt ? { addedAt: checklist.addedAt } : {}),
          }),
        ),
      );
    }
    batch.update(ref, { checklists: deleteField(), updatedAtIso: new Date().toISOString() });
    await batch.commit();
    return true;
  } catch (error) {
    console.warn("[migrateLegacyProjectChecklists] write failed:", error);
    return false;
  }
}

// Drawings — one doc per kind ("kitchen": Planning › Drawing — what's placed where, the pieces left off, the
// bench's overhangs; kept as JSON text), beside the project like the others, so its doc isn't rewritten on every change. Read: `data`
// null — none saved yet; null itself — it couldn't be read (so nothing's written over it).
export type ProjectDrawingKind = "kitchen";

export async function fetchProjectDrawing(project: Project, kind: ProjectDrawingKind): Promise<{ data: Record<string, unknown> | null } | null> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return null;
  try {
    const snap = await getDoc(doc(ref, "drawings", kind));
    const kept = readKeptDoc<Record<string, unknown>>(ref.path, "drawing_kitchen");
    if (!snap.exists()) {
      drawingBases.set(ref.path, null);
      return { data: kept ? kept.here : null };
    }
    // (Kept as text — a drawing has lists in lists, which Firestore can't hold.)
    const stored = drawingFromStored(snap.data() as Record<string, unknown>);
    drawingBases.set(ref.path, stored);
    return { data: kept && stored ? mergeKitchenDrawing(kept.base ?? stored, kept.here, stored) : stored };
  } catch (error) {
    console.warn(`[fetchProjectDrawing] ${kind} read failed:`, error);
    return null;
  }
}

export async function saveProjectDrawing(project: Project, kind: ProjectDrawingKind, data: Record<string, unknown>): Promise<boolean> {
  if (!db) return false;
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    // (As text: a drawing has lists in lists — a cabinet's fronts in columns — which Firestore can't hold.)
    await setDoc(doc(ref, "drawings", kind), { json: JSON.stringify(data), updatedAtIso: new Date().toISOString() });
    return true;
  } catch (error) {
    console.warn(`[saveProjectDrawing] ${kind} write failed:`, error);
    return false;
  }
}

// A Quote or Specifications sheet's or a Drawing's edits, saved as a cutlist's are: kept on this device the moment they're
// made (through a reload or the app closing), then sent — only what changed here since `base`, put onto it as it is now
// (mergeSpecsGrids, mergeKitchenDrawing), so two people in it don't overwrite each other — and let go. With no connection they
// stay kept till there is. In localStorage, by person, document and kind.
const KEPT_SALES_GRID_KEY = "cutsmart_kept_sales_grid:";
export type KeptDocKind = SalesGridKind | "drawing_kitchen";
type KeptDoc<T> = { base: T | null; here: T; stamp: string };
const keptDocKey = (uid: string, path: string, kind: KeptDocKind) => `${KEPT_SALES_GRID_KEY}${uid}:${path}:${kind}`;
const keptGridUid = () => String(auth?.currentUser?.uid || "").trim();
const keptDocChains = new Map<string, Promise<unknown>>();

function readKeptDoc<T>(path: string, kind: KeptDocKind): KeptDoc<T> | null {
  const uid = keptGridUid();
  if (!uid || typeof window === "undefined") return null;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(keptDocKey(uid, path, kind)) || "null") as KeptDoc<T> | null;
    return parsed && parsed.here ? parsed : null;
  } catch {
    return null;
  }
}
export const readKeptSalesGrid = (path: string, kind: SalesGridKind) => readKeptDoc<SpecsGrid>(path, kind);
export function hasKeptSalesGrid(path: string, kind: KeptDocKind): boolean {
  const uid = keptGridUid();
  if (!uid || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(keptDocKey(uid, path, kind)) !== null;
  } catch {
    return false;
  }
}
// (false: it couldn't be — the CutSmart Preview, nobody signed in, no room left.)
function keepDocEdit<T>(path: string, kind: KeptDocKind, base: T | null, here: T): boolean {
  const uid = keptGridUid();
  if (!uid || isPreviewMode() || typeof window === "undefined") return false;
  try {
    const before = readKeptDoc<T>(path, kind);
    const next: KeptDoc<T> = { base: before ? before.base : base, here, stamp: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}` };
    window.localStorage.setItem(keptDocKey(uid, path, kind), JSON.stringify(next));
    offlineCutlistChanged();
    return true;
  } catch {
    return false;
  }
}
export const keepSalesGridEdit = (path: string, kind: SalesGridKind, base: SpecsGrid | null, here: SpecsGrid) => keepDocEdit(path, kind, base, here);
function letGoKeptDoc<T>(path: string, kind: KeptDocKind, sent: KeptDoc<T>, merged: T) {
  const uid = keptGridUid();
  if (!uid) return;
  try {
    const key = keptDocKey(uid, path, kind);
    const now = readKeptDoc<T>(path, kind);
    // (More edits since these went: kept, against what these came to.)
    if (now && now.stamp !== sent.stamp) window.localStorage.setItem(key, JSON.stringify({ ...now, base: merged }));
    else window.localStorage.removeItem(key);
  } catch {
    // (Still kept: sent again, and comes to the same.)
  }
  offlineCutlistChanged();
}
// Turned down by the server: put aside as a cutlist's change is (setAsideRefusedSave), if it's still the one that was sent.
function setAsideRefusedKeptDoc<T>(path: string, kind: KeptDocKind, sent: KeptDoc<T>, error: unknown) {
  const uid = keptGridUid();
  if (!uid) return;
  const now = readKeptDoc<T>(path, kind);
  if (now && now.stamp === sent.stamp) setAsideRefusedSave(keptDocKey(uid, path, kind), error);
}
function writeSalesGridMerged(database: NonNullable<typeof db>, ref: DocumentReference, kind: SalesGridKind, base: SpecsGrid | null, here: SpecsGrid): Promise<SpecsGrid> {
  return runTransaction(database, async (transaction) => {
    const gridRef = doc(ref, "salesGrids", kind);
    const snap = await transaction.get(gridRef);
    const server = snap.exists() ? normalizeSpecsGrid((snap.data() as Record<string, unknown>).grid) : null;
    const merged = server ? mergeSpecsGrids(base, here, server) : here;
    const updatedAtIso = new Date().toISOString();
    transaction.set(gridRef, { grid: JSON.parse(JSON.stringify(merged)), updatedAtIso });
    const legacyKey = SALES_GRID_LEGACY_KEY[kind];
    transaction.update(ref, { [`sales.${legacyKey}`]: deleteField(), [`projectSettings.sales.${legacyKey}`]: deleteField(), updatedAtIso });
    return merged;
  });
}
const drawingFromStored = (raw: Record<string, unknown>): Record<string, unknown> | null => {
  if (typeof raw.json !== "string") return raw;
  try {
    const parsed: unknown = JSON.parse(raw.json);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};
function writeDrawingMerged(database: NonNullable<typeof db>, ref: DocumentReference, base: Record<string, unknown> | null, here: Record<string, unknown>) {
  return runTransaction(database, async (transaction) => {
    const drawingRef = doc(ref, "drawings", "kitchen");
    const snap = await transaction.get(drawingRef);
    const server = snap.exists() ? drawingFromStored(snap.data() as Record<string, unknown>) : null;
    const merged = server ? mergeKitchenDrawing(base, here, server) : here;
    transaction.set(drawingRef, { json: JSON.stringify(merged), updatedAtIso: new Date().toISOString() });
    return merged;
  });
}
const keptDocTurnedDown = (error: unknown) => {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  return code.includes("permission-denied") || code.includes("invalid-argument") || code.includes("not-found");
};
function inKeptDocTurn<T>(path: string, kind: KeptDocKind, run: () => Promise<T>): Promise<T> {
  const key = `${path}:${kind}`;
  const next = (keptDocChains.get(key) ?? Promise.resolve()).catch(() => undefined).then(run);
  keptDocChains.set(key, next);
  return next;
}
// Kept, then sent. `reachedServer`: false when it's waiting on this device. Couldn't be kept (the CutSmart Preview, no room):
// `plain` saves it whole, as it always was.
async function saveKeptDocMerged<T>(
  ref: DocumentReference,
  kind: KeptDocKind,
  base: T | null,
  here: T,
  write: (base: T | null, here: T) => Promise<T>,
  plain: () => Promise<boolean>,
): Promise<{ ok: boolean; grid: T; reachedServer: boolean }> {
  if (!keepDocEdit(ref.path, kind, base, here)) {
    const ok = await plain();
    return { ok, grid: here, reachedServer: ok };
  }
  if (isLikelyOffline()) return { ok: true, grid: here, reachedServer: false };
  return inKeptDocTurn(ref.path, kind, async () => {
    const sent = readKeptDoc<T>(ref.path, kind);
    // (A save before this one took it with it.)
    if (!sent) return { ok: true, grid: here, reachedServer: false };
    try {
      const merged = await write(sent.base, sent.here);
      letGoKeptDoc(ref.path, kind, sent, merged);
      return { ok: true, grid: merged, reachedServer: true };
    } catch (error) {
      if (keptDocTurnedDown(error)) {
        console.warn(`[saveKeptDocMerged] ${kind} turned down:`, error);
        setAsideRefusedKeptDoc(ref.path, kind, sent, error);
        return { ok: false, grid: here, reachedServer: false };
      }
      console.warn(`[saveKeptDocMerged] ${kind} couldn't reach the server — kept on this device till it can:`, error);
      return { ok: true, grid: here, reachedServer: false };
    }
  });
}
export async function saveSalesGridMerged(
  project: Project,
  kind: SalesGridKind,
  base: SpecsGrid | null,
  here: SpecsGrid,
): Promise<{ ok: boolean; grid: SpecsGrid; reachedServer: boolean }> {
  const database = db;
  const ref = await resolveProjectDocRef(project);
  if (!database || !ref) return { ok: false, grid: here, reachedServer: false };
  return saveKeptDocMerged(
    ref,
    kind,
    base,
    here,
    (keptBase, keptHere) => writeSalesGridMerged(database, ref, kind, keptBase, keptHere),
    () => saveSalesGridData(project, kind, here),
  );
}
// Everything kept for this person sent, as the app opens and whenever it's back online.
export async function sendKeptSalesGrids(): Promise<void> {
  const database = db;
  const uid = keptGridUid();
  if (!database || !uid || isPreviewMode() || isLikelyOffline() || typeof window === "undefined") return;
  const prefix = `${KEPT_SALES_GRID_KEY}${uid}:`;
  const waiting: Array<{ path: string; kind: KeptDocKind }> = [];
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i) || "";
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      const at = rest.lastIndexOf(":");
      waiting.push({ path: rest.slice(0, at), kind: rest.slice(at + 1) as KeptDocKind });
    }
  } catch {
    return;
  }
  await Promise.all(
    waiting.map(({ path, kind }) =>
      inKeptDocTurn(path, kind, async () => {
        const ref = doc(database, path);
        const sent = readKeptDoc<unknown>(path, kind);
        if (!sent) return;
        try {
          if (kind === "drawing_kitchen") {
            const drawing = sent as KeptDoc<Record<string, unknown>>;
            letGoKeptDoc(path, kind, drawing, await writeDrawingMerged(database, ref, drawing.base, drawing.here));
          } else {
            const grid = sent as KeptDoc<SpecsGrid>;
            letGoKeptDoc(path, kind, grid, await writeSalesGridMerged(database, ref, kind, grid.base, grid.here));
          }
        } catch (error) {
          if (keptDocTurnedDown(error)) setAsideRefusedKeptDoc(path, kind, sent, error);
          else console.warn(`[sendKeptSalesGrids] ${kind} couldn't reach the server:`, error);
        }
      }),
    ),
  );
}

// ---- The Drawing, live. What it was last heard to be from the database, by document: what a save's changes are told apart by.
const drawingBases = new Map<string, Record<string, unknown> | null>();
export async function saveProjectDrawingMerged(project: Project, data: Record<string, unknown>): Promise<boolean> {
  const database = db;
  const ref = await resolveProjectDocRef(project);
  if (!database || !ref) return false;
  const saved = await saveKeptDocMerged<Record<string, unknown>>(
    ref,
    "drawing_kitchen",
    drawingBases.get(ref.path) ?? null,
    data,
    (keptBase, keptHere) => writeDrawingMerged(database, ref, keptBase, keptHere),
    () => saveProjectDrawing(project, "kitchen", data),
  );
  if (saved.ok && saved.reachedServer) drawingBases.set(ref.path, saved.grid);
  return saved.ok;
}
// Someone else's change to it, as it reaches the database: as it is now, and as it was (to put it onto edits here with).
export function subscribeProjectDrawing(
  project: Project,
  onNews: (data: Record<string, unknown>, base: Record<string, unknown> | null) => void,
): () => void {
  let cancelled = false;
  let stop = () => {};
  void resolveProjectDocRef(project).then((ref) => {
    if (cancelled || !ref) return;
    let heardFromServer = false;
    stop = onSnapshot(
      doc(ref, "drawings", "kitchen"),
      { includeMetadataChanges: true },
      (snap) => {
        if (!snap.metadata.fromCache) heardFromServer = true;
        if (!snap.exists() || (snap.metadata.fromCache && !snap.metadata.hasPendingWrites && !heardFromServer)) return;
        const data = drawingFromStored(snap.data() as Record<string, unknown>);
        if (!data) return;
        const before = drawingBases.get(ref.path) ?? null;
        if (JSON.stringify(data) === JSON.stringify(before)) return;
        drawingBases.set(ref.path, data);
        onNews(data, before);
      },
      (error) => console.warn("[subscribeProjectDrawing] listener failed:", error),
    );
  });
  return () => {
    cancelled = true;
    stop();
  };
}

// Images/files — one doc per kind (images vs files), same reasoning as cutlistData/salesGrids:
// both are always read/written as one whole array (image upload/delete/annotation-edit and file
// upload/delete all already rewrite the entire relevant array today, capped at 10 images/10MB
// total files — bounded enough that doc-per-item wasn't worth the extra complexity here, unlike
// checklists). Moved out of the job doc's own `projectImages`/`projectImageItems`/`projectFiles`
// fields so opening a project doesn't download this — capped or not — on every single load.
export type ProjectMediaKind = "images" | "files";

// Images' or files' document (`data` null: none in its own place yet). null: it couldn't be read.
export async function readProjectMediaData(project: Project, kind: ProjectMediaKind): Promise<{ data: Record<string, unknown> | null } | null> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return null;
  return readProjectSubDoc(doc(ref, "projectMedia", kind), `readProjectMediaData ${kind}`);
}

export async function fetchProjectMediaData(project: Project, kind: ProjectMediaKind): Promise<Record<string, unknown> | null> {
  return (await readProjectMediaData(project, kind))?.data ?? null;
}

export async function saveProjectImagesData(
  project: Project,
  projectImages: string[],
  projectImageItems: ProjectImageItem[],
): Promise<boolean> {
  if (!db) return false;
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    const batch = writeBatch(db);
    batch.set(
      doc(ref, "projectMedia", "images"),
      JSON.parse(JSON.stringify({ projectImages, projectImageItems, updatedAtIso: new Date().toISOString() })),
    );
    batch.update(ref, { projectImages: deleteField(), projectImageItems: deleteField(), updatedAtIso: new Date().toISOString() });
    await batch.commit();
    return true;
  } catch (error) {
    console.warn("[saveProjectImagesData] write failed:", error);
    return false;
  }
}

export async function saveProjectFilesData(project: Project, projectFiles: unknown[]): Promise<boolean> {
  if (!db) return false;
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    const batch = writeBatch(db);
    batch.set(
      doc(ref, "projectMedia", "files"),
      JSON.parse(JSON.stringify({ projectFiles, updatedAtIso: new Date().toISOString() })),
    );
    batch.update(ref, { projectFiles: deleteField(), updatedAtIso: new Date().toISOString() });
    await batch.commit();
    return true;
  } catch (error) {
    console.warn("[saveProjectFilesData] write failed:", error);
    return false;
  }
}

// Product Compare tool (Initial Measure) — one small document per named comparison in its own
// subcollection, same "own doc, not an array on the project's `sales` object" reasoning as the
// grid-version helpers just above. See ProductComparison's own comment in lib/cutlist-types.ts.
function normalizeProductComparisonDoc(data: Record<string, unknown>, id: string): ProductComparison | null {
  const name = String(data.name ?? "").trim();
  const selectedRowIds = Array.isArray(data.selectedRowIds)
    ? data.selectedRowIds.map((v) => String(v ?? "").trim()).filter(Boolean)
    : [];
  const rawOverrides = (data.rowProductOverrides ?? {}) as Record<string, unknown>;
  const rowProductOverrides: Record<string, string> = {};
  if (rawOverrides && typeof rawOverrides === "object") {
    for (const [rowId, value] of Object.entries(rawOverrides)) {
      const trimmed = String(value ?? "").trim();
      if (rowId.trim() && trimmed) rowProductOverrides[rowId.trim()] = trimmed;
    }
  }
  const savedAtIso = String(data.savedAtIso ?? "").trim();
  const savedByName = String(data.savedByName ?? "").trim();
  return {
    id,
    name: name || "Untitled comparison",
    selectedRowIds,
    ...(Object.keys(rowProductOverrides).length > 0 ? { rowProductOverrides } : {}),
    savedAtIso: savedAtIso || new Date(0).toISOString(),
    ...(savedByName ? { savedByName } : {}),
  };
}

export async function fetchProductComparisons(project: Project): Promise<ProductComparison[]> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return [];
  try {
    const snap = await getDocs(collection(ref, "productComparisons"));
    const out: ProductComparison[] = [];
    for (const d of snap.docs) {
      const comparison = normalizeProductComparisonDoc(d.data() as Record<string, unknown>, d.id);
      if (comparison) out.push(comparison);
    }
    return out;
  } catch (error) {
    console.warn("[fetchProductComparisons] read failed:", error);
    return [];
  }
}

export async function saveProductComparison(
  project: Project,
  input: {
    name: string;
    selectedRowIds: string[];
    rowProductOverrides?: Record<string, string>;
    savedAtIso: string;
    savedByName?: string;
  },
): Promise<ProductComparison | null> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return null;
  try {
    const docRef = doc(collection(ref, "productComparisons"));
    const body: ProductComparison = {
      id: docRef.id,
      name: input.name,
      selectedRowIds: input.selectedRowIds,
      ...(input.rowProductOverrides && Object.keys(input.rowProductOverrides).length > 0 ? { rowProductOverrides: input.rowProductOverrides } : {}),
      savedAtIso: input.savedAtIso,
      ...(input.savedByName ? { savedByName: input.savedByName } : {}),
    };
    await setDoc(docRef, JSON.parse(JSON.stringify(body)));
    return body;
  } catch (error) {
    console.warn("[saveProductComparison] write failed:", error);
    return null;
  }
}

export async function updateProductComparison(
  project: Project,
  comparisonId: string,
  patch: Partial<Pick<ProductComparison, "name" | "selectedRowIds" | "rowProductOverrides">>,
): Promise<boolean> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    await updateDoc(doc(ref, "productComparisons", comparisonId), JSON.parse(JSON.stringify(patch)));
    return true;
  } catch (error) {
    console.warn(`[updateProductComparison] ${comparisonId} write failed:`, error);
    return false;
  }
}

export async function deleteProductComparison(project: Project, comparisonId: string): Promise<boolean> {
  const ref = await resolveProjectDocRef(project);
  if (!ref) return false;
  try {
    await deleteDoc(doc(ref, "productComparisons", comparisonId));
    return true;
  } catch (error) {
    console.warn(`[deleteProductComparison] ${comparisonId} write failed:`, error);
    return false;
  }
}

// A deleted comparison put back (the Undo bar's undo): its document again, at its own id, as it was.
export async function restoreProductComparison(project: Project, comparison: ProductComparison): Promise<boolean> {
  const ref = await resolveProjectDocRef(project);
  if (!ref || !comparison.id) return false;
  try {
    await setDoc(doc(ref, "productComparisons", comparison.id), JSON.parse(JSON.stringify(comparison)));
    return true;
  } catch (error) {
    console.warn(`[restoreProductComparison] ${comparison.id} write failed:`, error);
    return false;
  }
}

export async function fetchCompanyMembers(companyId: string): Promise<CompanyMemberOption[]> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) {
    return [];
  }
  // Shared for a minute (lib/firestore-cache.ts) — the calendar, dashboard, project page and app shell
  // all load the member list; each caller gets its own copies of the rows.
  try {
    const members = await cachedValue(`members:${cid}`, () => loadCompanyMembers(cid));
    return members.map((member) => ({ ...member }));
  } catch {
    return [];
  }
}

async function loadCompanyMembers(cid: string): Promise<CompanyMemberOption[]> {
  if (!db) return [];
  const firestore = db;

  try {
    const [companyDocData, snap] = await Promise.all([
      fetchCompanyDoc(cid),
      getDocs(collection(firestore, "companies", cid, "memberships")),
    ]);
    const companyData = companyDocData ?? {};
    const displayNameOverridesByUid = normalizeCompanyStaffDisplayNameOverrides(companyData.staffDisplayNamesByUid);
    const roleOverridesByUid = normalizeCompanyStaffRoleOverrides(companyData.staffRoleIdsByUid);
    const out: CompanyMemberOption[] = [];

    for (const docSnap of snap.docs) {
      const data = (docSnap.data() ?? {}) as Record<string, unknown>;
      const uid = String(data.uid ?? docSnap.id ?? "").trim();
      if (!uid) {
        continue;
      }
      const membershipDisplayName = String(data.displayName ?? data.name ?? "").trim();
      const membershipRoleId = String(data.roleId ?? data.role ?? "").trim();
      const roleId = roleOverridesByUid[uid] || membershipRoleId;
      const email = String(data.email ?? "").trim();
      const mobile = String(data.mobile ?? data.phone ?? "").trim();
      // userColor first on both — see fetchUserColorMapByUids' own comment on why badgeColor can't
      // be trusted as the primary source (frozen by Firestore rules once ever set).
      const userColor = String(data.userColor ?? data.badgeColor ?? data.avatarColor ?? data.color ?? data.colour ?? "").trim();
      const badgeColor = String(data.userColor ?? data.badgeColor ?? data.avatarColor ?? data.color ?? data.colour ?? "").trim();
      const displayNameOverride = displayNameOverridesByUid[uid];
      out.push({
        uid,
        displayName: displayNameOverride || membershipDisplayName || email || uid,
        membershipDisplayName: membershipDisplayName || undefined,
        role: roleId,
        roleId: roleId || undefined,
        email,
        mobile,
        userColor: userColor || undefined,
        badgeColor: badgeColor || undefined,
        joinCodeKey: String(data.joinCodeKey ?? "").trim() || undefined,
        joinedVia: String(data.joinedVia ?? "").trim() || undefined,
      });
    }

    // Company membership displayName/email/mobile/color is the source of truth once set — only
    // fall back to the user's own profile doc for whichever fields a legacy membership row is
    // still missing. This CANNOT be batched into a single where(documentId(),"in",[...]) query
    // the way it briefly was — firestore.rules only allows `users/{uid}` reads via `isSelf(uid)`,
    // which Firestore can only prove safe for a single-document get of the CALLER's own doc, never
    // for a multi-uid "in" query (it can't statically verify every id in that array is the
    // caller's), so a batched query here gets permission-denied outright for any company with
    // more than one staff member. Back to one getDoc per member — each one individually succeeds
    // for the caller's own doc and permission-denies (caught, ignored) for every other member's,
    // exactly as Firestore's rules require. What's still NOT redone here is the separate,
    // genuinely redundant fetchUserColorMapByUids pass that used to run after this loop — it only
    // ever re-derived a color already sitting right here in `out` from the bulk membership read
    // above, or re-did this exact same users/{uid} fallback a second time.
    // Only the signed-in user's own profile can be read (every other member's read is refused by the
    // rules — those reads used to be attempted anyway, one per member, all failing), and that one
    // comes from the shared cache sign-in already filled.
    const selfUid = String(auth?.currentUser?.uid || "").trim();
    await Promise.all(
      out.map(async (member) => {
        const uid = String(member.uid || "").trim();
        if (!uid || uid !== selfUid) return;
        try {
          const userData = await readUserDocCached(uid);
          if (!userData) return;
          const profileDisplayName = String(userData.displayName ?? userData.name ?? "").trim();
          const profileEmail = String(userData.email ?? "").trim();
          const profileMobile = String(userData.mobile ?? userData.phone ?? "").trim();
          const profileColor = String(
            userData.userColor ?? userData.badgeColor ?? userData.avatarColor ?? userData.color ?? userData.colour ?? "",
          ).trim();
          if (!displayNameOverridesByUid[uid] && !member.membershipDisplayName && profileDisplayName) {
            member.displayName = profileDisplayName;
          }
          if (!member.email && profileEmail) member.email = profileEmail;
          if (!member.mobile && profileMobile) member.mobile = profileMobile;
          if (!member.userColor && profileColor) member.userColor = profileColor;
          if (!member.badgeColor && profileColor) member.badgeColor = profileColor;
        } catch {
          // ignore per-user profile lookup errors (expected for every member who isn't the caller)
        }
      }),
    );

    out.sort((a, b) => a.displayName.localeCompare(b.displayName));
    return out;
  } catch {
    return [];
  }
}

export async function saveCompanyMemberDisplayName(
  companyId: string,
  uid: string,
  displayName: string,
): Promise<{ ok: boolean; error?: string }> {
  const cid = String(companyId || "").trim();
  const userId = String(uid || "").trim();
  const nextDisplayName = String(displayName || "").trim();
  if (!db || !cid || !userId) {
    return { ok: false, error: "missing-firebase-company-or-user-id" };
  }
  if (!nextDisplayName) {
    return { ok: false, error: "display-name-empty" };
  }

  const patch: Record<string, unknown> = {
    staffDisplayNamesByUid: {
      [userId]: nextDisplayName,
    },
    updatedAt: serverTimestamp(),
    updatedAtIso: new Date().toISOString(),
  };

  try {
    await setDoc(doc(db, "companies", cid), patch, { merge: true });
    invalidateCompanyCache(cid);
    return { ok: true };
  } catch (error) {
    const message =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code ?? "company-display-name-write-failed")
        : String((error as { message?: unknown } | null)?.message ?? "company-display-name-write-failed");
    return { ok: false, error: message };
  }
}

export async function saveCompanyMemberRole(
  companyId: string,
  uid: string,
  roleId: string,
  permissionKeys: string[],
): Promise<{ ok: boolean; error?: string }> {
  const cid = String(companyId || "").trim();
  const userId = String(uid || "").trim();
  const nextRoleId = String(roleId || "").trim().toLowerCase().replace(/\s+/g, "_");
  if (!db || !cid || !userId) {
    return { ok: false, error: "missing-firebase-company-or-user-id" };
  }
  if (!nextRoleId) {
    return { ok: false, error: "role-empty" };
  }

  // Through the server, which checks who's asking (app/api/company/member-role): firestore.rules doesn't let the app change roles. (The
  // Preview has no server, and its database is only in this browser.)
  if (!isPreviewMode()) {
    try {
      const res = await authorizedFetch("/api/company/member-role", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId: cid, uid: userId, roleId: nextRoleId }),
      });
      const result = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!result.ok) return { ok: false, error: String(result.error || "company-role-write-failed") };
      invalidateCompanyCache(cid);
      return { ok: true };
    } catch {
      return { ok: false, error: "network" };
    }
  }

  const patch = {
    staffRoleIdsByUid: {
      [userId]: nextRoleId,
    },
    updatedAt: serverTimestamp(),
    updatedAtIso: new Date().toISOString(),
  };

  try {
    await setDoc(doc(db, "companies", cid), patch, { merge: true });
    invalidateCompanyCache(cid);
    return { ok: true };
  } catch (error) {
    const message =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code ?? "company-role-write-failed")
        : String((error as { message?: unknown } | null)?.message ?? "company-role-write-failed");
    return { ok: false, error: message };
  }
}

// The company data tied to one staff member that can be handed to someone else when they're removed
// (Company Settings > Staff > remove). What each kind covers, and what happens to it when it isn't
// transferred, is described in app/api/company/remove-member/route.ts (TRANSFER_KINDS).
export type MemberRemovalDataKind = "assignedProjects" | "createdProjects" | "contacts" | "leads" | "calendarEvents";
export type MemberRemovalCounts = Record<MemberRemovalDataKind, number>;

function toMemberRemovalCounts(raw: unknown): MemberRemovalCounts {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const num = (key: MemberRemovalDataKind) => Math.max(0, Number(row[key]) || 0);
  return {
    assignedProjects: num("assignedProjects"),
    createdProjects: num("createdProjects"),
    contacts: num("contacts"),
    leads: num("leads"),
    calendarEvents: num("calendarEvents"),
  };
}

async function postRemoveMemberRequest(payload: Record<string, unknown>): Promise<{ status: number; data: Record<string, unknown> }> {
  const idToken = await auth!.currentUser!.getIdToken();
  const res = await fetch("/api/company/remove-member", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.ok && data.ok ? 200 : res.status || 500, data };
}

// How much company data is tied to a staff member, per kind — read before the remove pop-up opens so
// it can show what there is to hand over. Same server route (and permission check) as the removal.
export async function previewCompanyMemberRemoval(
  companyId: string,
  uid: string,
): Promise<{ ok: boolean; error?: string; counts: MemberRemovalCounts | null }> {
  const cid = String(companyId || "").trim();
  const userId = String(uid || "").trim();
  if (!auth?.currentUser || !cid || !userId) {
    return { ok: false, error: "missing-firebase-company-or-user-id", counts: null };
  }
  try {
    const { status, data } = await postRemoveMemberRequest({ mode: "preview", companyId: cid, uid: userId });
    if (status !== 200) {
      return { ok: false, error: String(data.error || `request-failed-${status}`), counts: null };
    }
    return { ok: true, counts: toMemberRemovalCounts(data.counts) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "remove-member-preview-failed";
    return { ok: false, error: message, counts: null };
  }
}

// Removing a staff member runs server-side (app/api/company/remove-member) rather than as direct
// client-SDK writes — firestore.rules has always had `allow delete: if false` on
// companies/{companyId}/memberships/{uid} with no exception (the actual "who can remove staff"
// check, lib/membership.ts's staff.remove/owner resolution, needs a search through the company
// doc's `roles` array that Firestore rules can't express), so a direct client delete here was
// guaranteed to fail with permission-denied for every caller, always. The route re-derives that
// same permission server-side with the Admin SDK instead. It also does the data hand-over (projects,
// contacts, leads — which only the server can write — and calendar events) in the same request,
// before the membership goes, so a failure part-way never leaves a removed member's data half-moved.
export async function removeCompanyMemberDetailed(
  companyId: string,
  uid: string,
  options?: {
    transferToUid?: string;
    transferToName?: string;
    // Which kinds of their data go to transferToUid. Omitted = only their active projects (the old
    // behaviour, when a transferToUid is given).
    transfer?: Partial<Record<MemberRemovalDataKind, boolean>>;
  },
): Promise<{
  ok: boolean;
  error?: string;
  transferredProjects: number;
  transferred?: MemberRemovalCounts;
  unassigned?: { assignedProjects: number; leads: number };
  // Contacts not transferred because the recipient already has a matching one (email, phone or name).
  skippedContacts?: number;
}> {
  const cid = String(companyId || "").trim();
  const userId = String(uid || "").trim();
  if (!auth?.currentUser || !cid || !userId) {
    return { ok: false, error: "missing-firebase-company-or-user-id", transferredProjects: 0 };
  }
  try {
    const { status, data } = await postRemoveMemberRequest({
      companyId: cid,
      uid: userId,
      transferToUid: String(options?.transferToUid || "").trim(),
      transferToName: String(options?.transferToName || "").trim(),
      ...(options?.transfer ? { transfer: options.transfer } : {}),
    });
    if (status !== 200) {
      return { ok: false, error: String(data.error || `request-failed-${status}`), transferredProjects: Number(data.transferredProjects || 0) };
    }
    // The company doc's staff maps and the memberships just changed.
    invalidateCompanyCache(cid);
    const unassignedRaw = data.unassigned && typeof data.unassigned === "object" ? (data.unassigned as Record<string, unknown>) : {};
    return {
      ok: true,
      transferredProjects: Number(data.transferredProjects || 0),
      transferred: toMemberRemovalCounts(data.transferred),
      unassigned: {
        assignedProjects: Math.max(0, Number(unassignedRaw.assignedProjects) || 0),
        leads: Math.max(0, Number(unassignedRaw.leads) || 0),
      },
      skippedContacts: Math.max(0, Number(data.skippedContacts) || 0),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "remove-member-request-failed";
    return { ok: false, error: message, transferredProjects: 0 };
  }
}

export async function fetchCompanyDoc(companyId: string): Promise<Record<string, unknown> | null> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) {
    return null;
  }
  // Through the shared short-lived cache (lib/firestore-cache.ts) — nearly every page and the app
  // shell read this on load. A shallow copy each time, so no caller can change another's copy.
  try {
    const data = await readCompanyDocCached(cid);
    return data ? { ...data } : null;
  } catch {
    return null;
  }
}

export async function fetchAppChangelogHistory(): Promise<UpdateChangelogEntry[]> {
  if (typeof window !== "undefined") {
    try {
      const res = await fetch("/api/changelog?type=versions", { cache: "no-store" });
      if (res.ok) {
        const payload = (await res.json().catch(() => null)) as
          | { ok?: boolean; entries?: UpdateChangelogEntry[] }
          | null;
        if (payload?.ok && Array.isArray(payload.entries)) {
          return payload.entries;
        }
      }
    } catch {
      // fall back to direct client firestore below
    }
  }
  if (!db) {
    return [];
  }
  try {
    const snap = await getDocs(query(appChangelogVersionsCollectionRef(), orderBy("capturedAtIso", "desc"), limit(500)));
    const rows = snap.docs
      .map((docSnap) => {
        const data = (docSnap.data() ?? {}) as Record<string, unknown>;
        return {
          version: String(data.version || "").trim(),
          whatsNew: String(data.whatsNew || ""),
          capturedAtIso: String(data.capturedAtIso || ""),
          highlights: normalizeWhatsNewHighlights(data.highlights),
          publishedAtIso: String(data.publishedAtIso || "") || undefined,
        } as UpdateChangelogEntry;
      })
      .filter((row) => row.version);
    if (rows.length) {
      return rows;
    }
    const legacySnap = await getDocs(query(collection(db, "appChangelogVersions"), orderBy("capturedAtIso", "desc"), limit(500)));
    const legacyRows = legacySnap.docs
      .map((docSnap) => {
        const data = (docSnap.data() ?? {}) as Record<string, unknown>;
        return {
          version: String(data.version || "").trim(),
          whatsNew: String(data.whatsNew || ""),
          capturedAtIso: String(data.capturedAtIso || ""),
        } as UpdateChangelogEntry;
      })
      .filter((row) => row.version);
    if (legacyRows.length) {
      await syncAppChangelogHistory(legacyRows);
    }
    return legacyRows;
  } catch {
    return [];
  }
}

export async function upsertAppChangelogVersion(entry: UpdateChangelogEntry): Promise<boolean> {
  const version = String(entry.version || "").trim();
  if (!db || !version) {
    return false;
  }
  try {
    const ref = doc(appChangelogVersionsCollectionRef(), normalizeChangelogVersionId(version));
    await setDoc(
      ref,
      {
        id: normalizeChangelogVersionId(version),
        version,
        whatsNew: String(entry.whatsNew || ""),
        capturedAtIso: String(entry.capturedAtIso || "") || new Date().toISOString(),
        updatedAt: serverTimestamp(),
        updatedAtIso: new Date().toISOString(),
      },
      { merge: true },
    );
    return true;
  } catch {
    return false;
  }
}

export async function syncAppChangelogHistory(entries: UpdateChangelogEntry[]): Promise<boolean> {
  if (typeof window !== "undefined") {
    try {
      const res = await fetch("/api/changelog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "sync-versions",
          entries,
        }),
      });
      if (res.ok) {
        const payload = (await res.json().catch(() => null)) as { ok?: boolean } | null;
        if (payload?.ok) {
          return true;
        }
      }
    } catch {
      // fall back to direct client firestore below
    }
  }
  if (!db || !Array.isArray(entries) || entries.length === 0) {
    return false;
  }
  let didWrite = false;
  for (const entry of entries) {
    const ok = await upsertAppChangelogVersion(entry);
    if (ok) {
      didWrite = true;
    }
  }
  return didWrite;
}

export type CompanyClientProjectHistoryRow = {
  projectId: string;
  projectName: string;
  createdAtIso: string;
  updatedAtIso: string;
  statusLabel: string;
  customer: string;
  clientEmail: string;
  clientPhone: string;
  clientAddress: string;
  // The project is archived (still opens, read-only) — or deleted for good, when only this row is left
  // of it. A contact keeps every project it's ever had in its history, so these stay listed (under Past
  // Projects) after the project itself is archived or gone.
  archived?: boolean;
  deleted?: boolean;
  deletedAtIso?: string;
};

export type CompanyClientRow = {
  id: string;
  companyId: string;
  name: string;
  email: string;
  emailNormalized: string;
  phone: string;
  address: string;
  notes: string;
  category: string;
  archived: boolean;
  // When it was archived (cleared on restore). Contacts archived before this was stored have none — the
  // Archived page falls back to updatedAtIso for those.
  archivedAtIso?: string;
  // A permanently deleted contact (from the Archived page). Its doc is kept as a tombstone instead of
  // being removed, because contacts are also derived from projects: without it the same person would
  // reappear from their projects straight away. A tombstone is never listed anywhere (not even in
  // Archived) and hides that person's projects from before deletedAtIso — see clientTombstoneHidesProject.
  deleted?: boolean;
  deletedAtIso?: string;
  createdAtIso: string;
  updatedAtIso: string;
  firstProjectAtIso: string;
  lastProjectAtIso: string;
  lastProjectId: string;
  projectCount: number;
  createdByUids: string[];
  assignedToUids: string[];
  history: CompanyClientProjectHistoryRow[];
};

// Whether a permanently deleted contact (tombstone) still hides a project of that person: only the
// projects that existed when it was deleted. A project created afterwards is a returning client, who
// gets a fresh contact card instead of staying invisible for good.
function clientTombstoneHidesProject(row: CompanyClientRow, projectCreatedIso: string | undefined): boolean {
  if (!row.deleted) return false;
  const deletedMs = Date.parse(String(row.deletedAtIso || ""));
  const createdMs = Date.parse(String(projectCreatedIso || ""));
  return !Number.isFinite(deletedMs) || !Number.isFinite(createdMs) || createdMs <= deletedMs;
}

type CompanyClientViewerFilter = {
  viewerUid?: string;
  includeAll?: boolean;
  // Archived contacts are excluded from fetchCompanyClients by default (that's the whole point of
  // archiving — it removes them from the main list); pass true to include them anyway.
  includeArchived?: boolean;
};

function toCompanyClientSummaryRow(row: CompanyClientRow): CompanyClientRow {
  return {
    ...row,
    history: [],
  };
}

function normalizeUidList(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return Array.from(
    new Set(
      values
        .map((value) => String(value ?? "").trim())
        .filter(Boolean),
    ),
  );
}

function mergeUidLists(...lists: Array<string[] | undefined>): string[] {
  return Array.from(
    new Set(
      lists
        .flatMap((list) => list ?? [])
        .map((value) => String(value ?? "").trim())
        .filter(Boolean),
    ),
  );
}

function canViewerAccessCompanyClientRow(row: CompanyClientRow, filter?: CompanyClientViewerFilter): boolean {
  if (filter?.includeAll) return true;
  const viewerUid = String(filter?.viewerUid || "").trim();
  if (!viewerUid) return false;
  return row.createdByUids.includes(viewerUid) || row.assignedToUids.includes(viewerUid);
}

function mergeCompanyClientRows(
  existing: CompanyClientRow | undefined,
  next: CompanyClientRow,
): CompanyClientRow {
  if (!existing) return next;
  const historyByProjectId = new Map<string, CompanyClientProjectHistoryRow>();
  [...existing.history, ...next.history].forEach((row) => {
    const key = String(row.projectId || "").trim();
    if (!key) return;
    const previous = historyByProjectId.get(key);
    if (!previous) {
      historyByProjectId.set(key, row);
      return;
    }
    const prevStamp = Date.parse(previous.updatedAtIso || previous.createdAtIso || "");
    const nextStamp = Date.parse(row.updatedAtIso || row.createdAtIso || "");
    if (nextStamp >= prevStamp) {
      historyByProjectId.set(key, row);
    }
  });
  const mergedHistory = Array.from(historyByProjectId.values()).sort(
    (a, b) => Date.parse(b.updatedAtIso || b.createdAtIso || "") - Date.parse(a.updatedAtIso || a.createdAtIso || ""),
  );
  return {
    ...existing,
    ...next,
    id: existing.id || next.id,
    companyId: existing.companyId || next.companyId,
    name: existing.name || next.name,
    email: existing.email || next.email,
    emailNormalized: existing.emailNormalized || next.emailNormalized,
    phone: existing.phone || next.phone,
    address: existing.address || next.address,
    notes: next.notes || existing.notes,
    category: next.category || existing.category,
    // Archiving is a sticky, explicit user decision — a newly-synced project for the same person
    // (which always arrives with archived: false) must never silently un-archive them.
    archived: Boolean(existing.archived || next.archived),
    createdAtIso: existing.createdAtIso || next.createdAtIso,
    updatedAtIso: pickLaterIso(existing.updatedAtIso, next.updatedAtIso),
    firstProjectAtIso: pickEarlierIso(existing.firstProjectAtIso, next.firstProjectAtIso),
    lastProjectAtIso: pickLaterIso(existing.lastProjectAtIso, next.lastProjectAtIso),
    lastProjectId: next.lastProjectId || existing.lastProjectId,
    projectCount: Math.max(existing.projectCount, next.projectCount, mergedHistory.length),
    createdByUids: mergeUidLists(existing.createdByUids, next.createdByUids),
    assignedToUids: mergeUidLists(existing.assignedToUids, next.assignedToUids),
    history: mergedHistory,
  };
}

export function normalizeClientEmail(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeClientPhone(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/\D+/g, "");
}

function normalizeClientNameKey(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function normalizeClientAddressKey(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function isCompletedClientProjectStatus(value: unknown): boolean {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  return normalized === "complete" || normalized === "completed";
}

function buildCompanyClientIdFromEmail(emailNormalized: string): string {
  const safe = String(emailNormalized || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `client_${safe || "unknown"}`;
}

function buildCompanyClientMatchKeyFromProject(project: Project): string {
  const emailNormalized = normalizeClientEmail(project.clientEmail);
  if (emailNormalized) {
    return buildCompanyClientIdFromEmail(emailNormalized);
  }
  const phoneNormalized = normalizeClientPhone(project.clientPhone);
  if (phoneNormalized) {
    return `client_phone_${phoneNormalized}`;
  }
  const nameKey = normalizeClientNameKey(project.customer);
  const addressKey = normalizeClientAddressKey(project.clientAddress);
  if (nameKey && addressKey) {
    return `client_${nameKey}_${addressKey}`;
  }
  if (nameKey) {
    return `client_${nameKey}`;
  }
  return `client_${String(project.id || "unknown").trim().toLowerCase()}`;
}

function createCompanyClientUid(): string {
  return `client_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function buildCompanyClientProjectHistory(project: Project): CompanyClientProjectHistoryRow {
  return {
    archived: project.isArchived === true || (project as unknown as Record<string, unknown>).isDeleted === true,
    projectId: String(project.id || "").trim(),
    projectName: String(project.name || "").trim() || "Untitled Project",
    createdAtIso: String(project.createdAt || "").trim(),
    updatedAtIso: String(project.updatedAt || project.createdAt || "").trim(),
    statusLabel: String(project.statusLabel || project.status || "").trim() || "New",
    customer: String(project.customer || "").trim(),
    clientEmail: String(project.clientEmail || "").trim(),
    clientPhone: String(project.clientPhone || "").trim(),
    clientAddress: String(project.clientAddress || "").trim(),
  };
}

function buildCompanyClientRowFromProject(project: Project): CompanyClientRow {
  const emailNormalized = normalizeClientEmail(project.clientEmail);
  const historyRow = buildCompanyClientProjectHistory(project);
  return {
    id: String(project.clientId || buildCompanyClientMatchKeyFromProject(project)).trim(),
    companyId: String(project.companyId || "").trim(),
    name: String(project.customer || "").trim(),
    email: String(project.clientEmail || "").trim(),
    emailNormalized,
    phone: String(project.clientPhone || "").trim(),
    address: String(project.clientAddress || "").trim(),
    notes: String(project.notes || "").trim(),
    category: "",
    archived: false,
    createdAtIso: String(project.createdAt || project.updatedAt || "").trim(),
    updatedAtIso: String(project.updatedAt || project.createdAt || "").trim(),
    firstProjectAtIso: String(project.createdAt || project.updatedAt || "").trim(),
    lastProjectAtIso: String(project.updatedAt || project.createdAt || "").trim(),
    lastProjectId: String(project.id || "").trim(),
    projectCount: 1,
    createdByUids: mergeUidLists([String(project.createdByUid || "").trim()]),
    assignedToUids: mergeUidLists([String(project.assignedToUid || "").trim()]),
    history: [historyRow],
  };
}

function projectMatchesClientRow(project: Project, row: CompanyClientRow): boolean {
  const projectEmail = normalizeClientEmail(project.clientEmail);
  const rowEmail = normalizeClientEmail(row.emailNormalized || row.email);
  if (projectEmail && rowEmail) {
    return projectEmail === rowEmail;
  }

  const projectPhone = normalizeClientPhone(project.clientPhone);
  const rowPhone = normalizeClientPhone(row.phone);
  if (projectPhone && rowPhone) {
    return projectPhone === rowPhone;
  }

  const projectName = normalizeClientNameKey(project.customer);
  const rowName = normalizeClientNameKey(row.name);
  const projectAddress = normalizeClientAddressKey(project.clientAddress);
  const rowAddress = normalizeClientAddressKey(row.address);
  if (projectName && rowName && projectAddress && rowAddress) {
    return projectName === rowName && projectAddress === rowAddress;
  }
  if (projectName && rowName) {
    return projectName === rowName;
  }
  return false;
}

// A permanently deleted contact (tombstone) that still covers this project wins, so the caller leaves it
// alone; one deleted before this project existed is skipped, so a returning client gets a live card.
async function findMatchingCompanyClientRow(companyId: string, project: Project): Promise<CompanyClientRow | null> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return null;
  try {
    const snap = await getDocs(collection(db, "companies", cid, "clients"));
    const rows = snap.docs
      .filter((docSnap) => docSnap.id !== "__meta")
      .map((docSnap) => buildCompanyClientRowFromDoc(cid, docSnap.id, (docSnap.data() ?? {}) as Record<string, unknown>))
      .filter((row) => projectMatchesClientRow(project, row));
    return (
      rows.find((row) => clientTombstoneHidesProject(row, project.createdAt)) ??
      rows.find((row) => !row.deleted) ??
      null
    );
  } catch {
    return null;
  }
}

function findMatchingClientIdInMap(
  merged: Map<string, CompanyClientRow>,
  project: Project,
): string | null {
  for (const [rowId, row] of merged.entries()) {
    if (projectMatchesClientRow(project, row)) {
      return rowId;
    }
  }
  return null;
}

function pickEarlierIso(...values: Array<string | undefined>): string {
  const valid = values
    .map((value) => String(value || "").trim())
    .filter((value) => value && Number.isFinite(Date.parse(value)));
  if (!valid.length) return "";
  return valid.sort((a, b) => Date.parse(a) - Date.parse(b))[0] || "";
}

function pickLaterIso(...values: Array<string | undefined>): string {
  const valid = values
    .map((value) => String(value || "").trim())
    .filter((value) => value && Number.isFinite(Date.parse(value)));
  if (!valid.length) return "";
  return valid.sort((a, b) => Date.parse(b) - Date.parse(a))[0] || "";
}

function buildCompanyClientRowFromDoc(
  companyId: string,
  id: string,
  data: Record<string, unknown>,
): CompanyClientRow {
  const rawHistory = Array.isArray(data.history) ? (data.history as Record<string, unknown>[]) : [];
  return {
    id: String(id || "").trim(),
    companyId: String(companyId || "").trim(),
    name: String(data.name ?? data.customer ?? "").trim(),
    email: String(data.email ?? "").trim(),
    emailNormalized: normalizeClientEmail(data.emailNormalized ?? data.email),
    phone: String(data.phone ?? data.clientPhone ?? "").trim(),
    address: String(data.address ?? data.clientAddress ?? "").trim(),
    notes: String(data.notes ?? "").trim(),
    category: String(data.category ?? "").trim(),
    archived: Boolean(data.archived),
    archivedAtIso: toIsoString(data.archivedAtIso, ""),
    deleted: data.deleted === true,
    deletedAtIso: toIsoString(data.deletedAtIso, ""),
    createdAtIso: toIsoString(data.createdAtIso ?? data.createdAt, ""),
    updatedAtIso: toIsoString(data.updatedAtIso ?? data.updatedAt, ""),
    firstProjectAtIso: toIsoString(data.firstProjectAtIso ?? data.firstProjectAt, ""),
    lastProjectAtIso: toIsoString(data.lastProjectAtIso ?? data.lastProjectAt, ""),
    lastProjectId: String(data.lastProjectId ?? "").trim(),
    projectCount: Number(data.projectCount ?? 0) || 0,
    createdByUids: normalizeUidList(data.createdByUids),
    assignedToUids: normalizeUidList(data.assignedToUids),
    history: rawHistory.map((row) => ({
      projectId: String(row.projectId ?? "").trim(),
      projectName: String(row.projectName ?? "").trim(),
      createdAtIso: toIsoString(row.createdAtIso ?? row.createdAt, ""),
      updatedAtIso: toIsoString(row.updatedAtIso ?? row.updatedAt, ""),
      statusLabel: String(row.statusLabel ?? "").trim(),
      customer: String(row.customer ?? "").trim(),
      clientEmail: String(row.clientEmail ?? "").trim(),
      clientPhone: String(row.clientPhone ?? "").trim(),
      clientAddress: String(row.clientAddress ?? "").trim(),
      archived: row.archived === true,
      deleted: row.deleted === true,
      deletedAtIso: toIsoString(row.deletedAtIso, ""),
    })),
  };
}

async function ensureCompanyClientsSection(companyId: string): Promise<void> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return;
  const nowIso = new Date().toISOString();
  await setDoc(
    doc(db, "companies", cid, "clients", "__meta"),
    {
      id: "__meta",
      companyId: cid,
      type: "clients-meta",
      updatedAt: serverTimestamp(),
      updatedAtIso: nowIso,
      createdAt: serverTimestamp(),
      createdAtIso: nowIso,
    },
    { merge: true },
  );
}

async function collectCompanyProjectsForClients(companyId: string): Promise<Project[]> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return [];
  const projectDocsById = new Map<string, Record<string, unknown>>();

  try {
    const jobsSnap = { docs: await companyJobsDocs(cid) };
    for (const docSnap of jobsSnap.docs) {
      projectDocsById.set(String(docSnap.id || "").trim(), (docSnap.data() ?? {}) as Record<string, unknown>);
    }
  } catch {
    // Keep going so client rows can still derive from any other available project source.
  }

  try {
    const topLevelProjectsSnap = await getDocs(query(collection(db, "projects"), where("companyId", "==", cid), limit(500)));
    for (const docSnap of topLevelProjectsSnap.docs) {
      const data = (docSnap.data() ?? {}) as Record<string, unknown>;
      const projectId = String(data.id ?? docSnap.id).trim();
      if (!projectId || projectDocsById.has(projectId)) continue;
      projectDocsById.set(projectId, data);
    }
  } catch {
    // Legacy mirror only. Company jobs should still be enough to populate Clients.
  }

  const projects: Project[] = [];
  for (const [docId, rawData] of projectDocsById.entries()) {
    const project = normalizeProject(docId, rawData);
    project.companyId = cid;
    if (
      !normalizeClientEmail(project.clientEmail) &&
      !normalizeClientPhone(project.clientPhone) &&
      !String(project.customer || "").trim()
    ) {
      continue;
    }
    projects.push(project);
  }
  return projects;
}

async function syncCompanyClientProfileFromProjectInternal(
  project: Project,
  // historyPatch: extra on this project's history row (permanentlyDeleteProject marks it deleted).
  options?: { countCompletedProject?: boolean; syncOnly?: boolean; historyPatch?: Partial<CompanyClientProjectHistoryRow> },
): Promise<{ ok: boolean; clientId?: string }> {
  const cid = String(project?.companyId || "").trim();
  const email = String(project?.clientEmail || "").trim();
  const emailNormalized = normalizeClientEmail(email);
  const phoneNormalized = normalizeClientPhone(project?.clientPhone);
  const customerName = String(project?.customer || "").trim();
  if (!db || !cid || (!emailNormalized && !phoneNormalized && !customerName)) {
    return { ok: false };
  }

    const nowIso = new Date().toISOString();

    try {
      await ensureCompanyClientsSection(cid);
      const matchedRow =
        String(project.clientId || "").trim()
          ? null
          : await findMatchingCompanyClientRow(cid, project);
      const clientId = String(project.clientId || matchedRow?.id || createCompanyClientUid()).trim();
      const clientRef = doc(db, "companies", cid, "clients", clientId);
      const existingSnap = await getDoc(clientRef);
      const existing = existingSnap.exists() ? ((existingSnap.data() ?? {}) as Record<string, unknown>) : null;
      const currentRow = existing
        ? buildCompanyClientRowFromDoc(cid, clientId, existing)
        : matchedRow;
    // This person's contact was deleted permanently and this project is one of theirs from before
    // that — nothing to write (writing would start rebuilding the deleted card).
    if (currentRow?.deleted) {
      return { ok: false };
    }
    const currentHistory = currentRow?.history.slice() ?? [];
    const currentCreatedByUids = mergeUidLists(
      currentRow?.createdByUids,
      normalizeUidList(existing?.createdByUids),
      [String(project.createdByUid || "").trim()],
    );
    const currentAssignedToUids = mergeUidLists(
      currentRow?.assignedToUids,
      normalizeUidList(existing?.assignedToUids),
      [String(project.assignedToUid || "").trim()],
    );
    const currentCompletedIds = Array.isArray(existing?.completedProjectIds)
      ? (existing?.completedProjectIds as unknown[]).map((value) => String(value ?? "").trim()).filter(Boolean)
      : [];
    const shouldCountCompletedProject =
      Boolean(options?.countCompletedProject) && isCompletedClientProjectStatus(project.statusLabel || project.status);
    if (
      shouldCountCompletedProject &&
      String(project.id || "").trim() &&
      !currentCompletedIds.includes(String(project.id || "").trim())
    ) {
      currentCompletedIds.push(String(project.id || "").trim());
    }
    // This project's row in the contact's history, added or brought up to date — every project the
    // contact has ever had stays there, so it's still listed after it's archived or deleted.
    const historyProjectId = String(project.id || "").trim();
    if (historyProjectId) {
      const historyRow = { ...buildCompanyClientProjectHistory(project), ...(options?.historyPatch ?? {}) };
      const existingIndex = currentHistory.findIndex((row) => row.projectId === historyProjectId);
      if (existingIndex >= 0) currentHistory[existingIndex] = historyRow;
      else currentHistory.push(historyRow);
    }

    const sortedHistory = currentHistory
      .slice()
      .sort((a, b) => Date.parse(b.updatedAtIso || b.createdAtIso || "") - Date.parse(a.updatedAtIso || a.createdAtIso || ""));
    const oldestHistory = currentHistory
      .slice()
      .sort((a, b) => Date.parse(a.updatedAtIso || a.createdAtIso || "") - Date.parse(b.updatedAtIso || b.createdAtIso || ""))[0];
    const latestHistory = sortedHistory[0];
    const projectCreatedIso = String(project.createdAt || project.updatedAt || "").trim();
    const projectUpdatedIso = String(project.updatedAt || project.createdAt || "").trim();
    // An existing contact card's own details are never overwritten from a project here — the project
    // only fills in fields the card doesn't have yet. A project's Client Details being changed changes
    // the card through applyProjectClientDetailsToContact instead (and a new project for an existing
    // client with different details asks first — "Update contact card?" on the project page).
    const cardEmail = String(currentRow?.email || "").trim();
    const payload: Record<string, unknown> = {
      id: clientId,
      companyId: cid,
      name: String(currentRow?.name || project.customer || "").trim(),
      email: cardEmail || emailNormalized || email,
      emailNormalized: normalizeClientEmail(cardEmail) || emailNormalized,
      phone: String(currentRow?.phone || project.clientPhone || "").trim(),
      address: String(currentRow?.address || project.clientAddress || "").trim(),
      notes: String(currentRow?.notes || "").trim(),
      createdAt: existing ? (existing.createdAt ?? serverTimestamp()) : serverTimestamp(),
      createdAtIso: currentRow?.createdAtIso || nowIso,
      updatedAt: serverTimestamp(),
      updatedAtIso: nowIso,
      firstProjectAtIso: pickEarlierIso(
        oldestHistory?.createdAtIso,
        oldestHistory?.updatedAtIso,
        currentRow?.firstProjectAtIso,
        projectCreatedIso,
      ),
      lastProjectAtIso: pickLaterIso(
        projectUpdatedIso,
        latestHistory?.updatedAtIso,
        latestHistory?.createdAtIso,
        currentRow?.lastProjectAtIso,
      ),
      lastProjectId: String(project.id || "").trim() || latestHistory?.projectId || currentRow?.lastProjectId || "",
      projectCount: currentCompletedIds.length,
      createdByUids: currentCreatedByUids,
      assignedToUids: currentAssignedToUids,
      completedProjectIds: currentCompletedIds,
      history: sortedHistory,
    };
    await setDoc(clientRef, payload, { merge: true });
    if (!options?.syncOnly && String(project.clientId || "").trim() !== clientId) {
      await updateProjectPatch(project, { clientId });
    }
    return { ok: true, clientId };
  } catch {
    return { ok: false };
  }
}

async function backfillCompanyClientsFromProjects(companyId: string): Promise<void> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return;
  try {
    await ensureCompanyClientsSection(cid);
    const projects = await collectCompanyProjectsForClients(cid);
    for (const project of projects) {
      await syncCompanyClientProfileFromProjectInternal(project, {
        countCompletedProject: isCompletedClientProjectStatus(project.statusLabel || project.status),
        syncOnly: true,
      });
    }
  } catch {
    // ignore client backfill errors
  }
}

export async function fetchCompanyClients(companyId: string, filter?: CompanyClientViewerFilter): Promise<CompanyClientRow[]> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return [];

  const merged = new Map<string, CompanyClientRow>();

  // Split persisted rows into archived vs active, and check project candidates against the archived
  // identities BEFORE adding them to `merged` at all. An archived contact must never reappear just
  // because the project-derived pass below independently re-matches/re-keys them slightly
  // differently than a straight row.id lookup would — this makes the exclusion correct regardless of
  // whether findMatchingClientIdInMap happens to land on the same map key as the persisted row's id.
  // Permanently deleted contacts (tombstones) are never listed, and hide their projects the same way an
  // archived contact does — but only the projects from before they were deleted.
  let archivedRows: CompanyClientRow[] = [];
  let tombstoneRows: CompanyClientRow[] = [];
  try {
    const clientsSnap = await getDocs(collection(db, "companies", cid, "clients"));
    const persistedRows = clientsSnap.docs
      .map((docSnap) => buildCompanyClientRowFromDoc(cid, docSnap.id, (docSnap.data() ?? {}) as Record<string, unknown>))
      .filter((row) => row.id && row.id !== "__meta");
    tombstoneRows = persistedRows.filter((row) => row.deleted);
    archivedRows = filter?.includeArchived ? [] : persistedRows.filter((row) => row.archived && !row.deleted);
    for (const row of persistedRows) {
      if (row.deleted || (row.archived && !filter?.includeArchived)) continue;
      merged.set(row.id, row);
    }
  } catch {
    // continue into project-derived merge
  }

  try {
    const projects = await collectCompanyProjectsForClients(cid);
    for (const project of projects) {
      // A project linked to a card (clientId) belongs to that card, whatever its client details say now —
      // that link is what keeps a changed phone/email from splitting the project off into a duplicate.
      const linkedId = String(project.clientId || "").trim();
      if (linkedId ? archivedRows.some((row) => row.id === linkedId) : archivedRows.some((archivedRow) => projectMatchesClientRow(project, archivedRow))) continue;
      if (
        linkedId
          ? tombstoneRows.some((row) => row.id === linkedId)
          : tombstoneRows.some((row) => clientTombstoneHidesProject(row, project.createdAt) && projectMatchesClientRow(project, row))
      ) {
        continue;
      }
      const derived = buildCompanyClientRowFromProject(project);
      const matchId = (linkedId && merged.has(linkedId) ? linkedId : "") || findMatchingClientIdInMap(merged, project) || derived.id;
      merged.set(matchId, mergeCompanyClientRows(merged.get(matchId), { ...derived, id: matchId }));
    }
  } catch {
    // ignore
  }

  try {
    void backfillCompanyClientsFromProjects(cid);
  } catch {
    // background backfill only
  }

  return Array.from(merged.values())
    .filter((row) => canViewerAccessCompanyClientRow(row, filter))
    .filter((row) => filter?.includeArchived || !row.archived)
    .sort((a, b) => {
    const aName = String(a.name || a.email).trim().toLowerCase();
    const bName = String(b.name || b.email).trim().toLowerCase();
    return aName.localeCompare(bName);
  });
}

export async function fetchCompanyClientById(
  companyId: string,
  clientId: string,
  filter?: CompanyClientViewerFilter,
): Promise<CompanyClientRow | null> {
  const cid = String(companyId || "").trim();
  const id = String(clientId || "").trim();
  if (!db || !cid || !id) return null;
  try {
    const snap = await getDoc(doc(db, "companies", cid, "clients", id));
    if (snap.exists()) {
      const row = buildCompanyClientRowFromDoc(cid, snap.id, (snap.data() ?? {}) as Record<string, unknown>);
      return !row.deleted && canViewerAccessCompanyClientRow(row, filter) ? row : null;
    }
    const projects = await collectCompanyProjectsForClients(cid);
    const merged = new Map<string, CompanyClientRow>();
    for (const project of projects) {
      const derived = buildCompanyClientRowFromProject(project);
      const linkedId = String(project.clientId || "").trim();
      const matchId = (linkedId && merged.has(linkedId) ? linkedId : "") || findMatchingClientIdInMap(merged, project) || derived.id;
      merged.set(matchId, mergeCompanyClientRows(merged.get(matchId), { ...derived, id: matchId }));
    }
    const row = merged.get(id) ?? null;
    return row && canViewerAccessCompanyClientRow(row, filter) ? row : null;
  } catch {
    return null;
  }
}

// The contact card a project's client details correspond to, as the given viewer would find it on the
// Contacts page — or null when that viewer has no card for this client there (none saved, archived, or
// saved but not visible to them). Mirrors fetchCompanyClients' rules: the project's linked clientId or
// the same email -> phone -> name(+address) match, archived cards hidden, and a card is visible to
// anyone with "view all", its own creators/assignees, or this project's own creator/assignee (the
// Contacts page folds each project's people into the matching card). With no saved card at all, the
// Contacts page still lists one derived from the project for that project's creator/assignee, so
// that counts too (as an uncategorised card under the project-derived id). Read failures throw, so a
// caller can tell "no card" apart from "couldn't check".
// `persisted` is false for that project-derived card (no saved doc yet, so nothing to link or update).
export async function findCompanyClientForProject(
  companyId: string,
  project: Project,
  filter?: CompanyClientViewerFilter,
): Promise<{ contact: CompanyClientRow; persisted: boolean; hidden?: boolean } | null> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return null;
  if (!normalizeClientEmail(project.clientEmail) && !normalizeClientPhone(project.clientPhone) && !String(project.customer || "").trim()) {
    return null;
  }
  const viewerUid = String(filter?.viewerUid || "").trim();
  const viewerOnProject =
    Boolean(viewerUid) &&
    (String(project.createdByUid || "").trim() === viewerUid || String(project.assignedToUid || "").trim() === viewerUid);
  const linkedId = String(project.clientId || "").trim();
  // A project already linked to its card only ever uses that card (below), so read just that one —
  // reading every contact is only needed to match an unlinked project by its client details.
  let linked: CompanyClientRow | undefined;
  let matches: CompanyClientRow[] = [];
  if (linkedId && linkedId !== "__meta") {
    const linkedSnap = await getDoc(doc(db, "companies", cid, "clients", linkedId));
    if (linkedSnap.exists()) {
      linked = buildCompanyClientRowFromDoc(cid, linkedSnap.id, (linkedSnap.data() ?? {}) as Record<string, unknown>);
    }
  }
  if (!linked) {
    const snap = await getDocs(collection(db, "companies", cid, "clients"));
    matches = snap.docs
      .filter((docSnap) => docSnap.id !== "__meta")
      .map((docSnap) => buildCompanyClientRowFromDoc(cid, docSnap.id, (docSnap.data() ?? {}) as Record<string, unknown>))
      .filter((row) => (linkedId && row.id === linkedId) || projectMatchesClientRow(project, row));
    linked = matches.find((row) => row.id === linkedId);
  }
  // A linked project only ever belongs to its own card — field look-alikes don't count. A permanently
  // deleted card hides the project like an archived one, unless the project is newer than the deletion
  // (a returning client — that card simply doesn't count).
  const candidates = (linked ? [linked] : matches).filter((row) => !row.deleted || row.id === linkedId || clientTombstoneHidesProject(row, project.createdAt));
  if (candidates.some((row) => row.archived || row.deleted)) return null;
  if (!candidates.length) {
    return filter?.includeAll || viewerOnProject ? { contact: buildCompanyClientRowFromProject(project), persisted: false } : null;
  }
  // Twin docs for the same person can exist (see findMatchingCompanyClientRowsByFields); the category
  // may only be saved on one of them.
  const best = { ...candidates[0] };
  best.category = best.category || candidates.find((row) => row.category)?.category || "";
  // hidden: they have a saved card, just not one this viewer is shown (not for a viewer to show, or to offer to create).
  return filter?.includeAll || viewerOnProject || candidates.some((row) => canViewerAccessCompanyClientRow(row, filter))
    ? { contact: best, persisted: true }
    : { contact: best, persisted: true, hidden: true };
}

export type ManualCompanyClientInput = {
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  notes?: string;
  category?: string;
};

function inputMatchesClientRow(input: ManualCompanyClientInput, row: CompanyClientRow): boolean {
  const inputEmail = normalizeClientEmail(input.email);
  const rowEmail = normalizeClientEmail(row.emailNormalized || row.email);
  if (inputEmail && rowEmail) {
    return inputEmail === rowEmail;
  }

  const inputPhone = normalizeClientPhone(input.phone);
  const rowPhone = normalizeClientPhone(row.phone);
  if (inputPhone && rowPhone) {
    return inputPhone === rowPhone;
  }

  const inputName = normalizeClientNameKey(input.name);
  const rowName = normalizeClientNameKey(row.name);
  const inputAddress = normalizeClientAddressKey(input.address);
  const rowAddress = normalizeClientAddressKey(row.address);
  if (inputName && rowName && inputAddress && rowAddress) {
    return inputName === rowName && inputAddress === rowAddress;
  }
  if (inputName && rowName) {
    return inputName === rowName;
  }
  return false;
}

// Every persisted client doc that is the same person as `input` — there can be more than one (project
// sync writes a doc under a random uid while other docs may carry the same email/phone/name).
async function findMatchingCompanyClientRowsByFields(
  companyId: string,
  input: ManualCompanyClientInput,
  alsoMatchId?: string,
  // A write that decides "no doc exists yet, create one" must not mistake a failed read for "none" —
  // callers like that pass strict so the error propagates instead of coming back as an empty list.
  strict = false,
): Promise<CompanyClientRow[]> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return [];
  const matches: CompanyClientRow[] = [];
  try {
    const snap = await getDocs(collection(db, "companies", cid, "clients"));
    for (const docSnap of snap.docs) {
      if (docSnap.id === "__meta") continue;
      const row = buildCompanyClientRowFromDoc(cid, docSnap.id, (docSnap.data() ?? {}) as Record<string, unknown>);
      if ((alsoMatchId && row.id === alsoMatchId) || inputMatchesClientRow(input, row)) {
        matches.push(row);
      }
    }
  } catch (error) {
    if (strict) throw error;
    return [];
  }
  return matches;
}

// Manually adding a contact goes through the exact same email -> phone -> name+address matching used
// for projects (inputMatchesClientRow mirrors projectMatchesClientRow) so a contact a second user adds
// for someone who already exists (as a project-derived client or another user's contact) attaches to
// that same record — unioning the acting user into createdByUids/assignedToUids — instead of creating
// a duplicate. canViewerAccessCompanyClientRow already grants visibility to the creator, the assigned
// user, or anyone with the "view all" permission, so populating those two arrays is all that's needed.
export async function createOrAttachManualCompanyClient(
  companyId: string,
  input: ManualCompanyClientInput,
  actingUid: string,
): Promise<{ ok: boolean; clientId?: string; merged?: boolean }> {
  const cid = String(companyId || "").trim();
  const uid = String(actingUid || "").trim();
  const name = String(input.name || "").trim();
  const email = String(input.email || "").trim();
  const emailNormalized = normalizeClientEmail(email);
  const phone = String(input.phone || "").trim();
  const address = String(input.address || "").trim();
  const notes = String(input.notes || "").trim();
  const category = String(input.category || "").trim();
  if (!db || !cid || !uid || (!name && !emailNormalized && !phone)) {
    return { ok: false };
  }

  const nowIso = new Date().toISOString();
  try {
    await ensureCompanyClientsSection(cid);
    const matchedRows = await findMatchingCompanyClientRowsByFields(cid, input);
    const existingRow = matchedRows[0] ?? null;
    const clientId = existingRow?.id || createCompanyClientUid();
    const clientRef = doc(db, "companies", cid, "clients", clientId);

    if (existingRow) {
      const payload: Record<string, unknown> = {
        name: existingRow.name || name,
        email: existingRow.email || email,
        emailNormalized: existingRow.emailNormalized || emailNormalized,
        phone: existingRow.phone || phone,
        address: existingRow.address || address,
        notes: existingRow.notes || notes,
        category: existingRow.category || category,
        // Deliberately adding someone who was previously archived — or deleted permanently — brings
        // them back to the main list.
        archived: false,
        archivedAtIso: "",
        deleted: false,
        deletedAtIso: "",
        updatedAt: serverTimestamp(),
        updatedAtIso: nowIso,
        createdByUids: mergeUidLists(existingRow.createdByUids, [uid]),
        assignedToUids: mergeUidLists(existingRow.assignedToUids, [uid]),
      };
      await setDoc(clientRef, payload, { merge: true });
      // Archiving writes every doc that is the same person, so un-archive all of them or the archived
      // twins would keep hiding this contact's project-derived rows (same for a permanent delete).
      for (const twin of matchedRows.slice(1)) {
        if (twin.archived || twin.deleted) {
          await setDoc(
            doc(db, "companies", cid, "clients", twin.id),
            { archived: false, archivedAtIso: "", deleted: false, deletedAtIso: "" },
            { merge: true },
          );
        }
      }
      return { ok: true, clientId, merged: true };
    }

    const payload: Record<string, unknown> = {
      id: clientId,
      companyId: cid,
      name,
      email,
      emailNormalized,
      phone,
      address,
      notes,
      category,
      archived: false,
      createdAt: serverTimestamp(),
      createdAtIso: nowIso,
      updatedAt: serverTimestamp(),
      updatedAtIso: nowIso,
      firstProjectAtIso: "",
      lastProjectAtIso: "",
      lastProjectId: "",
      projectCount: 0,
      createdByUids: [uid],
      assignedToUids: [uid],
      completedProjectIds: [],
      history: [],
    };
    await setDoc(clientRef, payload, { merge: true });
    return { ok: true, clientId, merged: false };
  } catch {
    return { ok: false };
  }
}

// --- A client's details, the same everywhere --------------------------------------------------------
// A contact card and its projects show the same client: their name, email, phone and address changed in one
// place (the Contacts page, or a project's Client Details) are changed in the other too — on the card (every
// saved doc that is the same person) and on every project of theirs.
export type ClientDetailsPatch = Partial<Record<"name" | "email" | "phone" | "address", string>>;

const CLIENT_DETAILS_CHANGE_LABELS: Record<keyof ClientDetailsPatch, string> = {
  name: "Client Name",
  email: "Client Email",
  phone: "Client Phone",
  address: "Client Address",
};

function clientDetailsOnly(patch: Partial<Record<string, unknown>>): ClientDetailsPatch {
  const out: ClientDetailsPatch = {};
  for (const field of ["name", "email", "phone", "address"] as const) {
    if (typeof patch[field] === "string") out[field] = String(patch[field]).trim();
  }
  // (Never a name taken away — a client without one isn't anyone.)
  if (out.name === "") delete out.name;
  return out;
}

// What a project's own fields become with the change (only what's actually different on it).
function projectPatchFromClientDetails(project: Project, patch: ClientDetailsPatch): { patch: Record<string, unknown>; changes: string[] } {
  const out: Record<string, unknown> = {};
  const changes: string[] = [];
  const note = (field: keyof ClientDetailsPatch, before: string, after: string) =>
    changes.push(`${CLIENT_DETAILS_CHANGE_LABELS[field]}: ${before || "-"} → ${after || "-"}`);
  const name = patch.name;
  if (typeof name === "string" && name !== String(project.customer || "").trim()) {
    out.customer = name;
    // A name also kept as first / last (lead forms, older projects): kept in step.
    if (String(project.clientFirstName || "").trim() || String(project.clientLastName || "").trim()) {
      const words = name.split(/\s+/).filter(Boolean);
      out.clientFirstName = words[0] || "";
      out.clientLastName = words.slice(1).join(" ");
    }
    note("name", String(project.customer || "").trim(), name);
  }
  const fields = [
    ["email", "clientEmail"],
    ["phone", "clientPhone"],
    ["address", "clientAddress"],
  ] as const;
  for (const [field, key] of fields) {
    const value = patch[field];
    const current = String(project[key] || "").trim();
    if (typeof value !== "string" || value === current) continue;
    out[key] = value;
    note(field, current, value);
  }
  return { patch: out, changes };
}

// The change on every project of this client's: linked to one of their cards (`cardIds`), or not linked to any
// yet but with the card's details from before the change (the email -> phone -> name(+address) match the
// Contacts page lists them by — and then linked to it, `linkToId`). A project linked to someone else's card is
// never touched. `skipProjectId`: where the change came from (it has it already). Written without moving the
// projects' "last updated" (an old job isn't new work because its client's phone changed), with a line in each
// one's changelog saying so. Best effort, project by project.
async function applyClientDetailsToProjects(
  companyId: string,
  cardIds: Set<string>,
  before: { name: string; email: string; phone: string; address: string },
  patch: ClientDetailsPatch,
  options: { linkToId?: string; skipProjectId?: string; actorName?: string },
): Promise<number> {
  const cid = String(companyId || "").trim();
  if (!db || !cid || !Object.keys(patch).length) return 0;
  let failed = 0;
  const beforeRow = {
    name: before.name,
    email: before.email,
    emailNormalized: normalizeClientEmail(before.email),
    phone: before.phone,
    address: before.address,
  } as CompanyClientRow;
  const projects = await collectCompanyProjectsForClients(cid);
  await Promise.all(
    projects.map(async (project) => {
      if (!project.id || project.id === options.skipProjectId) return;
      const linkedId = String(project.clientId || "").trim();
      if (linkedId ? !cardIds.has(linkedId) : !projectMatchesClientRow(project, beforeRow)) return;
      const { patch: projectPatch, changes } = projectPatchFromClientDetails(project, patch);
      if (!linkedId && options.linkToId) projectPatch.clientId = options.linkToId;
      if (!Object.keys(projectPatch).length) return;
      try {
        const ref = await resolveProjectDocRef(project);
        if (!ref) {
          failed += 1;
          console.warn("[applyClientDetailsToProjects] couldn't find the project's document:", project.id);
          return;
        }
        await updateDoc(ref, projectPatch);
        if (changes.length) void addProjectChange(project.id, options.actorName || "Staff", `${changes.join(", ")} (from the contact card)`);
      } catch (error) {
        failed += 1;
        console.warn("[applyClientDetailsToProjects] project write failed:", project.id, error);
      }
    }),
  );
  return failed;
}

// What a project's Client Details say differently from its contact card — only what the card actually has (a card with
// no phone says nothing about the project's), and not just a different way of writing it.
export function contactCardDifferences(project: Project, card: CompanyClientRow): Array<keyof ClientDetailsPatch> {
  const out: Array<keyof ClientDetailsPatch> = [];
  const cardEmail = normalizeClientEmail(card.emailNormalized || card.email);
  if (cardEmail && cardEmail !== normalizeClientEmail(project.clientEmail)) out.push("email");
  const cardPhone = normalizeClientPhone(card.phone);
  if (cardPhone && cardPhone !== normalizeClientPhone(project.clientPhone)) out.push("phone");
  const cardAddress = normalizeClientAddressKey(card.address);
  if (cardAddress && cardAddress !== normalizeClientAddressKey(project.clientAddress)) out.push("address");
  const cardName = normalizeClientNameKey(card.name);
  if (cardName && cardName !== normalizeClientNameKey(project.customer)) out.push("name");
  return out;
}

// "Use contact's details" (a project's Client Details): those differences put on this project, without moving its "last
// updated", with a line in its changelog. The project's new fields, for its page; null if it couldn't be saved.
export async function applyContactCardToProject(project: Project, card: CompanyClientRow, actorName?: string): Promise<Partial<Project> | null> {
  const details: ClientDetailsPatch = {};
  for (const field of contactCardDifferences(project, card)) details[field] = String(card[field] ?? "").trim();
  const { patch, changes } = projectPatchFromClientDetails(project, details);
  if (!Object.keys(patch).length) return {};
  try {
    const ref = await resolveProjectDocRef(project);
    if (!ref) return null;
    await updateDoc(ref, patch);
    void addProjectChange(project.id, actorName || "Staff", `${changes.join(", ")} (from the contact card)`);
    return patch as Partial<Project>;
  } catch (error) {
    console.warn("[applyContactCardToProject] project write failed:", project.id, error);
    return null;
  }
}

function clientDetailsCardPayload(patch: ClientDetailsPatch, nowIso: string): Record<string, unknown> {
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp(), updatedAtIso: nowIso };
  if (typeof patch.name === "string") payload.name = patch.name;
  if (typeof patch.email === "string") {
    payload.email = patch.email;
    payload.emailNormalized = normalizeClientEmail(patch.email);
  }
  if (typeof patch.phone === "string") payload.phone = patch.phone;
  if (typeof patch.address === "string") payload.address = patch.address;
  return payload;
}

// A project's Client Details changed (`before`: what they were): the same change on the client's contact card —
// the card the project is linked to, or the one its old details match — and on the client's other projects.
// - New email or phone that's already someone else's card: the project is theirs now — linked to that card, and
//   nobody's details are changed (it'd otherwise rewrite one person's card as another's).
// - No card for them yet: one made from the project and linked, as before.
// Done for anyone who can edit the project's details (the card is only the client's details, shared). Returns
// the card the project's linked to.
export async function applyProjectClientDetailsToContact(
  project: Project,
  before: { name: string; email: string; phone: string; address: string },
  changed: ClientDetailsPatch,
  actorName?: string,
): Promise<{ ok: boolean; clientId?: string }> {
  const cid = String(project?.companyId || "").trim();
  const patch = clientDetailsOnly(changed);
  if (!db || !cid || !project?.id) return { ok: false };
  try {
    const all = (await getDocs(collection(db, "companies", cid, "clients"))).docs
      .filter((docSnap) => docSnap.id !== "__meta")
      .map((docSnap) => buildCompanyClientRowFromDoc(cid, docSnap.id, (docSnap.data() ?? {}) as Record<string, unknown>));
    const live = all.filter((row) => !row.deleted);
    const linkedId = String(project.clientId || "").trim();
    const beforeProject: Project = {
      ...project,
      customer: before.name,
      clientEmail: before.email,
      clientPhone: before.phone,
      clientAddress: before.address,
    };
    const card = linkedId ? all.find((row) => row.id === linkedId) : live.find((row) => projectMatchesClientRow(beforeProject, row));
    if (!card || card.deleted) {
      if (!String(project.clientId || "").trim() && !String(project.clientEmail || "").trim()) return { ok: true };
      return await syncCompanyClientProfileFromProjectInternal(project, { syncOnly: false });
    }
    const identity = { name: card.name, email: card.email || card.emailNormalized, phone: card.phone, address: card.address };
    const twins = live.filter((row) => row.id === card.id || inputMatchesClientRow(identity, row));
    const twinIds = new Set([card.id, ...twins.map((row) => row.id)]);

    // (By phone only where neither has an email — as cards are matched: email first, then phone.)
    const newEmail = normalizeClientEmail(patch.email);
    const newPhone = normalizeClientPhone(patch.phone);
    const projectHasEmail = Boolean(normalizeClientEmail(project.clientEmail));
    const someoneElse = live.find((row) => {
      if (twinIds.has(row.id)) return false;
      const rowEmail = normalizeClientEmail(row.emailNormalized || row.email);
      if (newEmail && rowEmail === newEmail) return true;
      return Boolean(newPhone && !projectHasEmail && !rowEmail && normalizeClientPhone(row.phone) === newPhone);
    });
    if (someoneElse) {
      await updateProjectPatch(project, { clientId: someoneElse.id });
      await syncCompanyClientProfileFromProjectInternal({ ...project, clientId: someoneElse.id }, { syncOnly: true });
      return { ok: true, clientId: someoneElse.id };
    }

    if (Object.keys(patch).length) {
      const payload = clientDetailsCardPayload(patch, new Date().toISOString());
      for (const id of twinIds) {
        await setDoc(doc(db, "companies", cid, "clients", id), payload, { merge: true });
      }
    }
    // Linked to the card, with its row in the card's history brought up to date (the card's details are now the
    // project's, so nothing of the card's is put back on it).
    if (linkedId !== card.id) await updateProjectPatch(project, { clientId: card.id });
    await syncCompanyClientProfileFromProjectInternal({ ...project, clientId: card.id }, { syncOnly: true });
    await applyClientDetailsToProjects(cid, twinIds, identity, patch, {
      linkToId: card.id,
      skipProjectId: project.id,
      actorName,
    });
    return { ok: true, clientId: card.id };
  } catch {
    return { ok: false };
  }
}

// A contact row on the Contacts page is not always a persisted client doc: the read path keys
// job-derived contacts by an identity key (client_<email>, client_<name>, ...) while the doc project sync
// persisted for the same person has a random uid, and a contact that only exists as job data has no doc
// at all. So when the caller passes the `contact` row it is looking at, a write goes to EVERY persisted
// doc that is the same person (the row's own id, plus the same email -> phone -> name matching used for
// dedup), and if there is none one is created at the row's id carrying the row's identity. Without that,
// an archive/edit aimed at the derived id found no doc and silently did nothing.
// A change to the client's name, email, phone or address is made on every project of theirs too
// (applyClientDetailsToProjects; `actorName` goes in those projects' changelogs).
export async function updateCompanyClientProfile(
  companyId: string,
  clientId: string,
  patch: Partial<Pick<CompanyClientRow, "name" | "email" | "phone" | "address" | "notes" | "category" | "archived">>,
  filter?: CompanyClientViewerFilter,
  contact?: CompanyClientRow | null,
  actorName?: string,
): Promise<{ ok: boolean; projectsMissed?: boolean }> {
  const cid = String(companyId || "").trim();
  const id = String(clientId || "").trim();
  if (!db || !cid || !id) return { ok: false };
  try {
    let targets: CompanyClientRow[];
    if (contact) {
      // A permanently deleted twin of the same person stays as it is.
      targets = (
        await findMatchingCompanyClientRowsByFields(
          cid,
          { name: contact.name, email: contact.email || contact.emailNormalized, phone: contact.phone, address: contact.address },
          id,
          true,
        )
      ).filter((row) => !row.deleted);
    } else {
      const snap = await getDoc(doc(db, "companies", cid, "clients", id));
      targets = snap.exists()
        ? [buildCompanyClientRowFromDoc(cid, snap.id, (snap.data() ?? {}) as Record<string, unknown>)]
        : [];
    }
    // Visibility is checked against the row the viewer is looking at (the merged view), falling back to
    // the persisted doc when no row was supplied.
    const gateRow = contact ?? targets[0];
    if (!gateRow || !canViewerAccessCompanyClientRow(gateRow, filter)) return { ok: false };

    const nowIso = new Date().toISOString();
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp(), updatedAtIso: nowIso };
    if (typeof patch.name === "string") payload.name = patch.name.trim();
    if (typeof patch.email === "string") {
      payload.email = patch.email.trim();
      payload.emailNormalized = normalizeClientEmail(patch.email);
    }
    if (typeof patch.phone === "string") payload.phone = patch.phone.trim();
    if (typeof patch.address === "string") payload.address = patch.address.trim();
    if (typeof patch.notes === "string") payload.notes = patch.notes.trim();
    if (typeof patch.category === "string") payload.category = patch.category.trim();
    if (typeof patch.archived === "boolean") {
      payload.archived = patch.archived;
      // The date it's filed under on the Archived page.
      payload.archivedAtIso = patch.archived ? nowIso : "";
    }
    // The client's details changed: on their projects too, once the card's saved. Matched by the card's
    // details from before the change; the projects not linked to a card yet are linked to this one.
    const details = clientDetailsOnly(patch);
    const beforeRow = contact ?? targets[0] ?? null;
    // Whether any of their projects missed the change (the card's saved either way): for the page to say so.
    const onProjects = async (cardIds: string[], linkToId: string): Promise<boolean> => {
      if (!Object.keys(details).length || !beforeRow) return false;
      try {
        const failed = await applyClientDetailsToProjects(
          cid,
          new Set(cardIds),
          { name: beforeRow.name, email: beforeRow.email || beforeRow.emailNormalized, phone: beforeRow.phone, address: beforeRow.address },
          details,
          { linkToId, actorName },
        );
        return failed > 0;
      } catch (error) {
        console.warn("[updateCompanyClientProfile] couldn't update the client's projects:", error);
        return true;
      }
    };

    if (targets.length > 0) {
      for (const target of targets) {
        await setDoc(doc(db, "companies", cid, "clients", target.id), payload, { merge: true });
      }
      const targetIds = targets.map((target) => target.id);
      return { ok: true, projectsMissed: await onProjects([id, ...targetIds], targetIds.includes(id) ? id : targetIds[0]) };
    }
    if (!contact) return { ok: false };

    // Last guard before creating a doc at the row's id: if one is already there (and simply wasn't picked
    // up as a target), merge the patch into it rather than replacing its history/created fields.
    const existingAtId = await getDoc(doc(db, "companies", cid, "clients", id));
    if (existingAtId.exists()) {
      await setDoc(doc(db, "companies", cid, "clients", id), payload, { merge: true });
      return { ok: true, projectsMissed: await onProjects([id], id) };
    }

    await ensureCompanyClientsSection(cid);
    await setDoc(
      doc(db, "companies", cid, "clients", id),
      {
        id,
        companyId: cid,
        name: contact.name,
        email: contact.email,
        emailNormalized: normalizeClientEmail(contact.emailNormalized || contact.email),
        phone: contact.phone,
        address: contact.address,
        notes: contact.notes,
        category: contact.category,
        archived: false,
        createdAt: serverTimestamp(),
        createdAtIso: contact.createdAtIso || nowIso,
        firstProjectAtIso: contact.firstProjectAtIso,
        lastProjectAtIso: contact.lastProjectAtIso,
        lastProjectId: contact.lastProjectId,
        projectCount: contact.projectCount,
        createdByUids: contact.createdByUids,
        assignedToUids: contact.assignedToUids,
        completedProjectIds: [],
        history: [],
        ...payload,
      },
      { merge: true },
    );
    return { ok: true, projectsMissed: await onProjects([id], id) };
  } catch {
    return { ok: false };
  }
}

// The Archived page's Restore and Delete permanently for contacts, for one or many at once. Each row is
// the archived contact as the Archived page lists it (/api/clients?archived=only); like archiving, the
// write goes to every saved doc that is the same person (its own id plus the email -> phone ->
// name(+address) match), all read in one go. Returns the ids of the rows it handled.
async function writeArchivedCompanyClients(
  companyId: string,
  contacts: CompanyClientRow[],
  patchFor: (nowIso: string) => Record<string, unknown>,
  filter?: CompanyClientViewerFilter,
): Promise<string[]> {
  const cid = String(companyId || "").trim();
  const database = db;
  if (!database || !cid || !contacts.length) return [];
  try {
    const snap = await getDocs(collection(database, "companies", cid, "clients"));
    const rows = snap.docs
      .filter((docSnap) => docSnap.id !== "__meta")
      .map((docSnap) => buildCompanyClientRowFromDoc(cid, docSnap.id, (docSnap.data() ?? {}) as Record<string, unknown>))
      // Already-deleted docs stay as they are.
      .filter((row) => !row.deleted);
    const nowIso = new Date().toISOString();
    const patch = { ...patchFor(nowIso), updatedAt: serverTimestamp(), updatedAtIso: nowIso };
    const done: string[] = [];
    const targetIds = new Set<string>();
    for (const contact of contacts) {
      if (!canViewerAccessCompanyClientRow(contact, filter)) continue;
      const input = { name: contact.name, email: contact.email || contact.emailNormalized, phone: contact.phone, address: contact.address };
      const targets = rows.filter((row) => row.id === contact.id || inputMatchesClientRow(input, row));
      if (!targets.length) continue;
      targets.forEach((row) => targetIds.add(row.id));
      done.push(contact.id);
    }
    const ids = Array.from(targetIds);
    for (let i = 0; i < ids.length; i += 400) {
      const batch = writeBatch(database);
      ids.slice(i, i + 400).forEach((id) => batch.set(doc(database, "companies", cid, "clients", id), patch, { merge: true }));
      await batch.commit();
    }
    return done;
  } catch {
    return [];
  }
}

// Back to the Contacts list.
export async function restoreArchivedCompanyClients(
  companyId: string,
  contacts: CompanyClientRow[],
  filter?: CompanyClientViewerFilter,
): Promise<string[]> {
  return writeArchivedCompanyClients(companyId, contacts, () => ({ archived: false, archivedAtIso: "" }), filter);
}

// Deletes contacts for good — leaving a tombstone (see CompanyClientRow.deleted), since removing the doc
// would just let the contact come back from its projects. Everything about the contact is cleared except
// what's needed to recognise that person's projects (name, email, phone, address). Their projects aren't
// touched; a project for them created later starts a fresh contact card.
export async function permanentlyDeleteCompanyClients(
  companyId: string,
  contacts: CompanyClientRow[],
  filter?: CompanyClientViewerFilter,
): Promise<string[]> {
  return writeArchivedCompanyClients(
    companyId,
    contacts,
    (nowIso) => ({
      deleted: true,
      deletedAtIso: nowIso,
      archived: true,
      notes: "",
      category: "",
      history: [],
      completedProjectIds: [],
      projectCount: 0,
    }),
    filter,
  );
}

// Two contact cards of the same person made one (Contacts › Possible duplicates — never on its own): `keep` keeps its
// card, taking from `merge` what it hasn't got (an email, phone or address it's missing; both sets of notes, both cards'
// people); every project of either is linked to `keep` (clientId — so details that match another card can't split one
// off again); and `merge`'s card is retired, a tombstone of it (as a contact deleted for good — mergedIntoId noting where
// it went), so it isn't made again from those projects and is listed nowhere. Whether it worked.
export async function mergeCompanyClients(
  companyId: string,
  keep: CompanyClientRow,
  merge: CompanyClientRow,
): Promise<{ ok: boolean; row?: CompanyClientRow }> {
  const cid = String(companyId || "").trim();
  if (!db || !cid || !keep.id || !merge.id || keep.id === merge.id) return { ok: false };
  const nowIso = new Date().toISOString();
  const pick = (a: unknown, b: unknown) => String(a ?? "").trim() || String(b ?? "").trim();
  const notes = Array.from(new Set([keep.notes, merge.notes].map((note) => String(note || "").trim()).filter(Boolean))).join("\n\n");
  const history = [...keep.history, ...merge.history.filter((row) => !keep.history.some((own) => own.projectId === row.projectId))];
  const email = pick(keep.email, merge.email);
  // The card kept, as it is after (for the list to show straight away).
  const row: CompanyClientRow = {
    ...keep,
    name: pick(keep.name, merge.name),
    email,
    emailNormalized: normalizeClientEmail(email),
    phone: pick(keep.phone, merge.phone),
    address: pick(keep.address, merge.address),
    notes,
    category: pick(keep.category, merge.category),
    archived: false,
    createdByUids: Array.from(new Set([...keep.createdByUids, ...merge.createdByUids])),
    assignedToUids: Array.from(new Set([...keep.assignedToUids, ...merge.assignedToUids])),
    history,
    projectCount: history.filter((item) => !item.deleted).length,
    updatedAtIso: nowIso,
  };
  try {
    await setDoc(
      doc(db, "companies", cid, "clients", keep.id),
      {
        name: pick(keep.name, merge.name),
        email,
        emailNormalized: normalizeClientEmail(email),
        phone: pick(keep.phone, merge.phone),
        address: pick(keep.address, merge.address),
        notes,
        category: pick(keep.category, merge.category),
        archived: false,
        createdByUids: Array.from(new Set([...keep.createdByUids, ...merge.createdByUids])),
        assignedToUids: Array.from(new Set([...keep.assignedToUids, ...merge.assignedToUids])),
        history,
        projectCount: history.filter((row) => !row.deleted).length,
        createdAtIso: keep.createdAtIso || merge.createdAtIso || nowIso,
        mergedFromIds: Array.from(new Set([...(keep as { mergedFromIds?: string[] }).mergedFromIds ?? [], merge.id])),
        updatedAt: serverTimestamp(),
        updatedAtIso: nowIso,
      },
      { merge: true },
    );
    // Every project of either: linked to the card kept.
    for (const row of history) {
      if (!row.projectId || row.deleted) continue;
      const ref = await resolveProjectDocRef({ id: row.projectId, companyId: cid } as Project);
      if (ref) await updateDoc(ref, { clientId: keep.id }).catch(() => undefined);
    }
    // The other card: retired (its details kept on it, as a deleted contact's are, so it hides nothing of anyone else's).
    await setDoc(
      doc(db, "companies", cid, "clients", merge.id),
      {
        name: merge.name,
        email: merge.email,
        emailNormalized: normalizeClientEmail(merge.email),
        phone: merge.phone,
        address: merge.address,
        deleted: true,
        deletedAtIso: nowIso,
        archived: true,
        mergedIntoId: keep.id,
        notes: "",
        category: "",
        history: [],
        projectCount: 0,
        updatedAt: serverTimestamp(),
        updatedAtIso: nowIso,
      },
      { merge: true },
    );
    return { ok: true, row };
  } catch {
    return { ok: false };
  }
}

export async function syncCompanyClientProfileFromProject(
  project: Project,
): Promise<{ ok: boolean; clientId?: string }> {
  return syncCompanyClientProfileFromProjectInternal(project, { syncOnly: false });
}

export async function upsertCompanyClientProfileOnProjectCreate(input: {
  companyId: string;
  projectId: string;
  // The contact card it was made for (New Project's Existing client) — linked to that card straight away.
  clientId?: string;
  projectName: string;
  customer: string;
  clientEmail?: string;
  clientPhone?: string;
  clientAddress?: string;
  notes?: string;
  createdAtIso: string;
  updatedAtIso?: string;
  statusLabel?: string;
  createdByUid?: string;
  createdByName?: string;
  assignedToUid?: string;
  assignedToName?: string;
  assignedTo?: string;
  tags?: string[];
  projectImages?: string[];
  projectImageItems?: ProjectImageItem[];
  projectFiles?: Array<Record<string, unknown>>;
  projectSettings?: Record<string, unknown>;
}): Promise<{ ok: boolean; clientId?: string }> {
  const projectLike: Project = {
    id: String(input.projectId || "").trim(),
    companyId: String(input.companyId || "").trim(),
    clientId: String(input.clientId || "").trim() || undefined,
    name: String(input.projectName || "").trim() || "Untitled Project",
    customer: String(input.customer || "").trim(),
    createdAt: String(input.createdAtIso || "").trim(),
    createdByUid: String(input.createdByUid || "").trim(),
    createdByName: String(input.createdByName || "").trim() || "Unknown",
    assignedToUid: String(input.assignedToUid || "").trim() || undefined,
    assignedToName: String(input.assignedToName || "").trim() || undefined,
    assignedTo:
      String(input.assignedTo || "").trim() ||
      String(input.assignedToName || "").trim() ||
      String(input.createdByName || "").trim() ||
      "Unknown",
    status: "draft",
    statusLabel: String(input.statusLabel || "").trim() || "New",
    priority: "medium",
    updatedAt: String(input.updatedAtIso || input.createdAtIso || "").trim(),
    deletedAt: "",
    dueDate: "",
    estimatedSheets: 0,
    tags: Array.isArray(input.tags) ? input.tags.map((item) => String(item || "").trim()).filter(Boolean) : [],
    notes: String(input.notes || "").trim(),
    clientPhone: String(input.clientPhone || "").trim(),
    clientEmail: String(input.clientEmail || "").trim(),
    clientAddress: String(input.clientAddress || "").trim(),
    region: "",
    projectFiles: Array.isArray(input.projectFiles) ? input.projectFiles : [],
    projectImages: Array.isArray(input.projectImages) ? input.projectImages.map(String) : [],
    projectImageItems: Array.isArray(input.projectImageItems) ? input.projectImageItems : [],
    projectSettings:
      input.projectSettings && typeof input.projectSettings === "object"
        ? input.projectSettings
        : {},
    cutlist: { rows: [] },
  };

  // Not syncOnly: also links the new project to its card (project.clientId).
  return syncCompanyClientProfileFromProjectInternal(projectLike, { syncOnly: false });
}

export type LeadImageAnnotation = {
  id: string;
  x: number;
  y: number;
  xPx?: number;
  yPx?: number;
  note: string;
  createdByName?: string;
  createdByColor?: string;
};

export type LeadImageItem = {
  url: string;
  name: string;
  annotations?: LeadImageAnnotation[];
};

export type CompanyLeadRow = {
  id: string;
  companyId: string;
  name: string;
  email: string;
  phone: string;
  message: string;
  formName: string;
  // From one of the company's own lead forms (lib/lead-forms.ts): which form, and which question each answer in
  // rawFields belongs to (question id → rawFields key).
  formId?: string;
  formFieldKeys?: Record<string, string>;
  submittedAtIso: string;
  createdAtIso: string;
  updatedAtIso?: string;
  deletedAtIso?: string;
  isDeleted?: boolean;
  // Made into a project (Leads › Create Project — it's archived then): which project, and when. Reports' conversions.
  convertedProjectId?: string;
  convertedAtIso?: string;
  source: string;
  // How a lead added by hand came in (Phone call, Walk-in, …).
  sourceDetail?: string;
  status: string;
  // When it went into its status (the board's Longest / Newest in column).
  statusChangedAtIso?: string;
  // Each status it's been in, and when it went in (lib/time-in-status.ts) — its time in each.
  statusHistory?: LeadStatusVisit[];
  assignedToUid?: string;
  assignedToName?: string;
  assignedTo?: string;
  imageItems?: LeadImageItem[];
  imageUrls?: string[];
  rawFields?: Record<string, unknown>;
  // Its place in its Leads board column once someone has dragged it there (see
  // lib/board-drop-order.ts) — unset until then, when it sits by date.
  boardOrder?: number;
  // The team's notes on it (the lead pop-up's Notes), oldest first.
  notes?: LeadNote[];
  // Checklists added to it (the lead pop-up's Checklists) — copies of someone's saved checklists (User Settings),
  // ticked off on the lead; the same shape as a project's.
  checklists?: ProjectChecklist[];
};

// One note on a lead: what was written, when, and by whom (their name as it was then — the pop-up shows their
// current name and colour when they're still in the company).
export type LeadNote = {
  id: string;
  text: string;
  createdAtIso: string;
  createdByUid: string;
  createdByName: string;
};

// The Leads page's leads — the newest 500, as /api/leads gives them — read straight from Firestore and kept up to
// date as they change (as the Dashboard reads its projects), rather than through the server each time. Returns an
// unsubscribe function. onError when this browser can't read them (e.g. the leads rule isn't deployed yet) — the
// page then falls back to /api/leads.
//
// One live read per company, shared, and kept open LEADS_LISTEN_LINGER_MS after its last subscriber lets go: turning
// the same Firestore listen off and straight back on (React's development mode runs every effect twice; or leaving and
// coming back to the page) — above all while Firestore is still answering the first, e.g. refusing it — trips an
// internal assertion in the Firestore SDK ("Unexpected state (ID: ca9)") that breaks every Firestore read on the page
// until it's reloaded. A late subscriber gets the latest leads straight away. And once a company's read has been
// refused, it isn't tried again this session: every later subscriber is told at once (onError), and uses the server.
const LEADS_LISTEN_LINGER_MS = 15_000;
type SharedLeadsListen = {
  subscribers: Set<{ onLeads: (leads: CompanyLeadRow[]) => void; onError: (error: unknown) => void }>;
  latest: CompanyLeadRow[] | null;
  error: unknown;
  stop: () => void;
  lingerTimer: ReturnType<typeof setTimeout> | null;
};
const sharedLeadsListens = new Map<string, SharedLeadsListen>();

export function subscribeCompanyLeads(
  companyId: string,
  onLeads: (leads: CompanyLeadRow[]) => void,
  onError: (error: unknown) => void,
): () => void {
  const cid = String(companyId || "").trim();
  if (!db || !cid) {
    onError(new Error("leads-direct-unavailable"));
    return () => {};
  }
  const firestore = db;
  let listen = sharedLeadsListens.get(cid);
  if (!listen) {
    const created: SharedLeadsListen = { subscribers: new Set(), latest: null, error: null, stop: () => {}, lingerTimer: null };
    sharedLeadsListens.set(cid, created);
    const q = query(collection(firestore, "companies", cid, "leads"), orderBy("createdAt", "desc"), limit(500));
    created.stop = onSnapshot(
      q,
      (snap) => {
        created.latest = snap.docs.map((d) => buildLeadRow(cid, d.id, (d.data() ?? {}) as Record<string, unknown>, "summary"));
        created.subscribers.forEach((subscriber) => subscriber.onLeads(created.latest!));
      },
      (error) => {
        // Firestore has already dropped the listen; it stays in the map, refused, so nothing listens again.
        created.error = error ?? new Error("leads-direct-refused");
        created.subscribers.forEach((subscriber) => subscriber.onError(created.error));
      },
    );
    listen = created;
  }
  const shared = listen;
  if (shared.lingerTimer !== null) {
    clearTimeout(shared.lingerTimer);
    shared.lingerTimer = null;
  }
  const subscriber = { onLeads, onError };
  shared.subscribers.add(subscriber);
  // Already refused, or already read: told straight away (just after this returns, as a fresh listen would be).
  if (shared.error) queueMicrotask(() => shared.subscribers.has(subscriber) && onError(shared.error));
  else if (shared.latest) queueMicrotask(() => shared.subscribers.has(subscriber) && shared.latest && onLeads(shared.latest));
  return () => {
    if (!shared.subscribers.delete(subscriber) || shared.subscribers.size > 0 || shared.error) return;
    shared.lingerTimer = setTimeout(() => {
      shared.lingerTimer = null;
      if (shared.subscribers.size > 0 || sharedLeadsListens.get(cid) !== shared) return;
      sharedLeadsListens.delete(cid);
      shared.stop();
    }, LEADS_LISTEN_LINGER_MS);
  };
}

// One lead in full (its pop-up), straight from Firestore — only once the company's live read (above) has shown this
// browser may read its leads: otherwise undefined at once, for the caller to ask /api/leads, rather than another read
// for Firestore to refuse (see the assertion above). null: there's no such lead.
export async function fetchCompanyLeadDirect(companyId: string, leadId: string): Promise<CompanyLeadRow | null | undefined> {
  const cid = String(companyId || "").trim();
  const id = String(leadId || "").trim();
  if (!db || !cid || !id) return undefined;
  const listen = sharedLeadsListens.get(cid);
  if (!listen || listen.error || !listen.latest) return undefined;
  try {
    const snap = await getDoc(doc(db, "companies", cid, "leads", id));
    if (!snap.exists()) return null;
    return buildLeadRow(cid, snap.id, (snap.data() ?? {}) as Record<string, unknown>, "detail");
  } catch {
    return undefined;
  }
}

// One lead, read straight from Firestore whatever page this is (archived ones too) — undefined if this browser can't read
// it (the leads rule); null if it's gone. The Preview's (its leads are this browser's own); the app otherwise asks the
// server first (components/lead-details-modal.tsx).
export async function fetchCompanyLeadById(companyId: string, leadId: string): Promise<CompanyLeadRow | null | undefined> {
  const cid = String(companyId || "").trim();
  const id = String(leadId || "").trim();
  if (!db || !cid || !id) return undefined;
  try {
    const snap = await getDoc(doc(db, "companies", cid, "leads", id));
    return snap.exists() ? buildLeadRow(cid, snap.id, (snap.data() ?? {}) as Record<string, unknown>, "detail") : null;
  } catch {
    return undefined;
  }
}

function normalizeLeadImageItems(value: unknown): LeadImageItem[] {
  if (!Array.isArray(value)) return [];
  const items: LeadImageItem[] = [];
  for (const item of value) {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    const url = String(row?.url ?? "").trim();
    const name = String(row?.name ?? "").trim();
    const annotations: LeadImageAnnotation[] = [];
    if (Array.isArray(row?.annotations)) {
      for (const annotation of row.annotations) {
        const next =
          annotation && typeof annotation === "object"
            ? (annotation as Record<string, unknown>)
            : null;
        const id = String(next?.id ?? "").trim();
        const note = String(next?.note ?? "").trim();
        const x = Number(next?.x);
        const y = Number(next?.y);
        const xPx = Number(next?.xPx);
        const yPx = Number(next?.yPx);
        if (!id || !note || !Number.isFinite(x) || !Number.isFinite(y)) continue;
        annotations.push({
          id,
          note,
          x: Math.min(100, Math.max(0, x)),
          y: Math.min(100, Math.max(0, y)),
          xPx: Number.isFinite(xPx) ? Math.max(0, xPx) : undefined,
          yPx: Number.isFinite(yPx) ? Math.max(0, yPx) : undefined,
          createdByName: String(next?.createdByName ?? "").trim(),
          createdByColor: String(next?.createdByColor ?? "").trim(),
        });
      }
    }
    if (!url) continue;
    items.push({ url, name, annotations });
    if (items.length >= 10) break;
  }
  return items;
}

function normalizeLeadStatus(value: unknown): CompanyLeadRow["status"] {
  const raw = String(value ?? "").trim();
  const normalized = raw.toLowerCase();
  if (!raw) return "New";
  if (normalized === "new") return "New";
  if (normalized === "contacted") return "Contacted";
  if (normalized === "qualified") return "Qualified";
  if (normalized === "converted") return "Converted";
  if (normalized === "archived") return "Archived";
  return raw;
}

export async function fetchCompanyLeads(companyId: string): Promise<CompanyLeadRow[]> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return [];
  try {
    const snap = await getDocs(
      query(collection(db, "companies", cid, "leads"), orderBy("createdAt", "desc"), limit(500)),
    );
    return snap.docs.map((docSnap) => {
      const data = (docSnap.data() ?? {}) as Record<string, unknown>;
      const imageItems = normalizeLeadImageItems(data.imageItems);
      return {
        id: String(data.id ?? docSnap.id),
        companyId: cid,
        name: String(data.name ?? "").trim(),
        email: String(data.email ?? "").trim(),
        phone: String(data.phone ?? "").trim(),
        message: String(data.message ?? "").trim(),
        formName: String(data.formName ?? "").trim(),
        submittedAtIso: toIsoString(data.submittedAtIso ?? data.submittedAt, ""),
        createdAtIso: toIsoString(data.createdAtIso ?? data.createdAt, ""),
        updatedAtIso: toIsoString(data.updatedAtIso ?? data.updatedAt, ""),
        deletedAtIso: toIsoString(data.deletedAtIso ?? data.deletedAt, ""),
        isDeleted: Boolean(data.isDeleted),
        convertedProjectId: String(data.convertedProjectId ?? "").trim() || undefined,
        convertedAtIso: toIsoString(data.convertedAtIso, "") || undefined,
        source: String(data.source ?? "").trim() || "zapier-form",
        status: normalizeLeadStatus(data.status),
        statusChangedAtIso: toIsoString(data.statusChangedAtIso, "") || undefined,
        statusHistory: normalizeLeadStatusHistory(data.statusHistory),
        assignedToUid: String(data.assignedToUid ?? "").trim() || undefined,
        assignedToName: String(data.assignedToName ?? data.assignedTo ?? "").trim() || undefined,
        assignedTo: String(data.assignedTo ?? data.assignedToName ?? "").trim() || undefined,
        imageItems,
        imageUrls: imageItems.length
          ? imageItems.map((item) => item.url)
          : Array.isArray(data.imageUrls)
            ? data.imageUrls.map(String).filter(Boolean)
            : [],
        rawFields:
          data.rawFields && typeof data.rawFields === "object"
            ? (data.rawFields as Record<string, unknown>)
            : undefined,
      };
    });
  } catch {
    return [];
  }
}

export async function updateCompanyLeadStatus(
  companyId: string,
  leadId: string,
  status: CompanyLeadRow["status"],
): Promise<boolean> {
  const cid = String(companyId || "").trim();
  const lid = String(leadId || "").trim();
  if (!db || !cid || !lid) return false;
  try {
    await updateDoc(doc(db, "companies", cid, "leads", lid), {
      status,
      updatedAt: serverTimestamp(),
      updatedAtIso: new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function createCompanyLead(
  companyId: string,
  payload: {
    rawFields: Record<string, unknown>;
    name?: string;
    email?: string;
    phone?: string;
    message?: string;
    formName?: string;
    source?: string;
    status?: string;
    imageItems?: Array<{ url: string; name?: string; annotations?: LeadImageAnnotation[] }>;
    imageUrls?: string[];
  },
): Promise<CompanyLeadRow | null> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return null;
  try {
    const leadRef = doc(collection(db, "companies", cid, "leads"));
    const createdAtIso = new Date().toISOString();
    const imageItems = normalizeLeadImageItems(
      Array.isArray(payload.imageItems)
        ? payload.imageItems
        : Array.isArray(payload.imageUrls)
          ? payload.imageUrls.map((url) => ({ url, name: "" }))
          : [],
    );
    const nextLead: CompanyLeadRow = {
      id: leadRef.id,
      companyId: cid,
      name: String(payload.name ?? "").trim(),
      email: String(payload.email ?? "").trim(),
      phone: String(payload.phone ?? "").trim(),
      message: String(payload.message ?? "").trim(),
      formName: String(payload.formName ?? "").trim() || "Manual Lead",
      submittedAtIso: createdAtIso,
      createdAtIso,
      updatedAtIso: createdAtIso,
      source: String(payload.source ?? "").trim() || "manual-entry",
      status: normalizeLeadStatus(payload.status ?? "New"),
      imageItems,
      imageUrls: imageItems.map((item) => item.url),
      rawFields:
        payload.rawFields && typeof payload.rawFields === "object"
          ? payload.rawFields
          : {},
    };
    await setDoc(leadRef, {
      id: nextLead.id,
      companyId: nextLead.companyId,
      name: nextLead.name,
      email: nextLead.email,
      phone: nextLead.phone,
      message: nextLead.message,
      formName: nextLead.formName,
      submittedAtIso: nextLead.submittedAtIso,
      submittedAt: nextLead.submittedAtIso,
      source: nextLead.source,
      status: nextLead.status,
      imageItems: nextLead.imageItems,
      imageUrls: nextLead.imageUrls,
      rawFields: nextLead.rawFields,
      createdAt: serverTimestamp(),
      createdAtIso,
      updatedAt: serverTimestamp(),
      updatedAtIso: createdAtIso,
    });
    return nextLead;
  } catch {
    return null;
  }
}

export async function createCompanyInviteDetailed(
  companyId: string,
  email: string,
  meta?: { companyName?: string; companyCode?: string; invitedByUid?: string; invitedByName?: string },
): Promise<{ ok: boolean; error?: string; inviteId?: string }> {
  const cid = String(companyId || "").trim();
  const emailRaw = String(email || "").trim();
  const emailLower = emailRaw.toLowerCase();
  if (!db || !cid || !emailRaw || !emailLower.includes("@")) {
    return { ok: false, error: "invalid-invite-input" };
  }

  const inviteId = emailLower.replace(/[^a-z0-9@._-]+/g, "_");
  try {
    await setDoc(
      doc(db, "companies", cid, "invites", inviteId),
      {
        id: inviteId,
        companyId: cid,
        companyName: String(meta?.companyName || "").trim(),
        companyCode: String(meta?.companyCode || "").trim(),
        email: emailRaw,
        emailLower,
        status: "pending",
        invitedByUid: String(meta?.invitedByUid || "").trim(),
        invitedByName: String(meta?.invitedByName || "").trim(),
        createdAt: serverTimestamp(),
        createdAtIso: new Date().toISOString(),
        updatedAt: serverTimestamp(),
        updatedAtIso: new Date().toISOString(),
      },
      { merge: true },
    );
    return { ok: true, inviteId };
  } catch (error) {
    const fallback = "invite-write-failed";
    const msg =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code ?? fallback)
        : String((error as { message?: unknown } | null)?.message ?? fallback);
    return { ok: false, error: msg };
  }
}

export async function saveCompanyDocPatch(
  companyId: string,
  patch: Record<string, unknown>,
): Promise<boolean> {
  const result = await saveCompanyDocPatchDetailed(companyId, patch);
  return result.ok;
}

export async function saveCompanyDocPatchDetailed(
  companyId: string,
  patch: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string }> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) {
    return { ok: false, error: "missing-firebase-or-company-id" };
  }
  try {
    // A literal `undefined` anywhere in the patch (even nested several levels deep, e.g. inside a
    // template grid's row groups) makes setDoc throw "invalid-argument" for the WHOLE write, not just
    // that field — a stray optional field some caller forgot to omit-rather-than-set-undefined kills
    // an otherwise-unrelated save. JSON round-tripping the patch alone (never the full payload below,
    // since serverTimestamp()'s sentinel object would not survive that) drops any such key the same
    // way JSON.stringify already silently does, as a blanket safety net beneath each field's own
    // normalization.
    const sanitizedPatch = JSON.parse(JSON.stringify(patch)) as Record<string, unknown>;
    invalidateCompanyCache(cid);
    // What each role can do and the integrations go through the server, which checks who's asking (firestore.rules doesn't let the app
    // change them). First, so a refusal stops the save rather than leaving it half done. (The Preview has no server, and its database is
    // only in this browser.)
    const { protectedPatch, rest } = isPreviewMode() ? { protectedPatch: {}, rest: sanitizedPatch } : splitProtectedCompanyPatch(sanitizedPatch);
    if (Object.keys(protectedPatch).length) {
      const res = await authorizedFetch("/api/company/protected-settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId: cid, ...protectedPatch }),
      });
      const result = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!result.ok) return { ok: false, error: String(result.error || "company-settings-save-failed") };
      if (!Object.keys(rest).length) return { ok: true };
    }
    await setDoc(
      doc(db, "companies", cid),
      {
        ...rest,
        updatedAt: serverTimestamp(),
        updatedAtIso: new Date().toISOString(),
      },
      { merge: true },
    );
    return { ok: true };
  } catch (error) {
    const fallback = "unknown-save-error";
    const msg =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code ?? fallback)
        : String((error as { message?: unknown } | null)?.message ?? fallback);
    return { ok: false, error: msg };
  }
}

// One doc per calendar year at companies/{companyId}/companyStats/{year} — a running,
// delta-incremented tally ("Company Wrapped") rather than something recomputed from scratch
// on every read, since these particular fields (cutlist quantities, hinge order quantities,
// board colour usage) only change at a discrete, well-defined "save" moment — there's exactly
// one place in the app that commits each one, so a delta computed at that single commit can
// never be double-applied. See the sync helpers in lib/company-stats.ts, which read/write this
// doc via the functions below.
//
// Sheets used / edge tape used / lacquer m² are NOT part of this doc — they're nesting-engine
// OUTPUTS that recompute continuously on every render while a project is open, with no discrete
// "save" moment to hook. An earlier version of this doc tried to delta-track them the same way
// as the fields above and it silently double-counted (two tabs on the same project, or a
// performance-gated intermediate reading of 0, would each get treated as a real change). Those
// three are tracked instead as an idempotent CURRENT-VALUE snapshot per project — see
// `ProjectStatsContribution`/`saveProjectStatsContribution`/`fetchAllProjectStatsContributions`
// below — and summed across all of a company's projects on read, the same "live sum over every
// project" shape already used for "Jobs complete this year".
export type CompanyStatsDoc = {
  year: number;
  doorsQuantity: number;
  drawersQuantity: number;
  panelsQuantity: number;
  materialUsage: Record<string, number>;
  materialUsageDisplay: Record<string, string>;
  hingeUsage: Record<string, number>;
  hingeUsageDisplay: Record<string, string>;
  updatedAt: unknown;
  updatedAtIso: string;
};

function companyStatsDocRef(companyId: string, year: number): DocumentReference {
  return doc(db!, "companies", companyId, "companyStats", String(year));
}

function toStatsNumberMap(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (value && typeof value === "object") {
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      const num = Number(raw);
      if (Number.isFinite(num)) out[key] = num;
    }
  }
  return out;
}

function toStatsStringMap(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (value && typeof value === "object") {
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
      out[key] = String(raw ?? "");
    }
  }
  return out;
}

function normalizeCompanyStatsDoc(year: number, data: Record<string, unknown>): CompanyStatsDoc {
  const toNum = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    year,
    doorsQuantity: toNum(data.doorsQuantity),
    drawersQuantity: toNum(data.drawersQuantity),
    panelsQuantity: toNum(data.panelsQuantity),
    materialUsage: toStatsNumberMap(data.materialUsage),
    materialUsageDisplay: toStatsStringMap(data.materialUsageDisplay),
    hingeUsage: toStatsNumberMap(data.hingeUsage),
    hingeUsageDisplay: toStatsStringMap(data.hingeUsageDisplay),
    updatedAt: data.updatedAt,
    updatedAtIso: String(data.updatedAtIso || ""),
  };
}

export async function fetchCompanyStatsDoc(companyId: string, year: number): Promise<CompanyStatsDoc | null> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) {
    return null;
  }
  try {
    const snap = await getDoc(companyStatsDocRef(cid, year));
    if (!snap.exists()) {
      return null;
    }
    return normalizeCompanyStatsDoc(year, (snap.data() ?? {}) as Record<string, unknown>);
  } catch {
    return null;
  }
}

export async function saveCompanyStatsDocPatch(
  companyId: string,
  year: number,
  patch: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string }> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) {
    return { ok: false, error: "missing-firebase-or-company-id" };
  }
  try {
    const sanitizedPatch = JSON.parse(JSON.stringify(patch)) as Record<string, unknown>;
    await setDoc(
      companyStatsDocRef(cid, year),
      {
        ...sanitizedPatch,
        year,
        updatedAt: serverTimestamp(),
        updatedAtIso: new Date().toISOString(),
      },
      { merge: true },
    );
    return { ok: true };
  } catch (error) {
    const fallback = "unknown-save-error";
    const msg =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code ?? fallback)
        : String((error as { message?: unknown } | null)?.message ?? fallback);
    return { ok: false, error: msg };
  }
}

// Powers the Wrapped page's year picker — cheap since this subcollection has at most one doc per
// calendar year the company has ever used the feature in.
export async function fetchCompanyStatsYears(companyId: string): Promise<number[]> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) {
    return [];
  }
  try {
    const snap = await getDocs(collection(db, "companies", cid, "companyStats"));
    return snap.docs
      .map((docSnap) => Number(docSnap.id))
      .filter((year) => Number.isFinite(year))
      .sort((a, b) => b - a);
  } catch {
    return [];
  }
}

// One doc per project at companies/{companyId}/companyStats/{year}/projectContributions/{projectId}
// holding that ONE project's CURRENT sheets/edge-tape/lacquer totals for the year (not a delta).
// Writing is idempotent by construction — re-writing the same true current value from a second
// open tab, a remount, or a stale re-render is harmless, since it just overwrites with the same
// (or corrected) number rather than accumulating on top of it.
export type ProjectStatsContribution = {
  sheets: number;
  edgeTapeMeters: number;
  lacquerSqm: number;
  updatedAtIso: string;
};

function projectStatsContributionDocRef(companyId: string, year: number, projectId: string): DocumentReference {
  return doc(db!, "companies", companyId, "companyStats", String(year), "projectContributions", projectId);
}

export async function saveProjectStatsContribution(
  companyId: string,
  year: number,
  projectId: string,
  contribution: { sheets: number; edgeTapeMeters: number; lacquerSqm: number },
): Promise<boolean> {
  const cid = String(companyId || "").trim();
  const pid = String(projectId || "").trim();
  if (!db || !cid || !pid) return false;
  try {
    await setDoc(
      projectStatsContributionDocRef(cid, year, pid),
      {
        sheets: Number.isFinite(contribution.sheets) ? contribution.sheets : 0,
        edgeTapeMeters: Number.isFinite(contribution.edgeTapeMeters) ? contribution.edgeTapeMeters : 0,
        lacquerSqm: Number.isFinite(contribution.lacquerSqm) ? contribution.lacquerSqm : 0,
        updatedAtIso: new Date().toISOString(),
      },
      { merge: true },
    );
    return true;
  } catch {
    return false;
  }
}

// Summed on the Wrapped page — same "live sum over every project" shape already used for "Jobs
// complete this year", rather than trusting a single running total that could drift.
export async function fetchAllProjectStatsContributions(companyId: string, year: number): Promise<ProjectStatsContribution[]> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) return [];
  try {
    const snap = await getDocs(collection(db, "companies", cid, "companyStats", String(year), "projectContributions"));
    return snap.docs.map((docSnap) => {
      const data = (docSnap.data() ?? {}) as Record<string, unknown>;
      const toNum = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
      return {
        sheets: toNum(data.sheets),
        edgeTapeMeters: toNum(data.edgeTapeMeters),
        lacquerSqm: toNum(data.lacquerSqm),
        updatedAtIso: String(data.updatedAtIso || ""),
      };
    });
  } catch {
    return [];
  }
}

export async function removeTagsFromCompanyProjects(companyId: string, tagsToRemove: string[]): Promise<boolean> {
  const cid = String(companyId || "").trim();
  if (!db || !cid) {
    return false;
  }

  const removeSet = new Set(
    (Array.isArray(tagsToRemove) ? tagsToRemove : [])
      .map((v) => String(v || "").trim().toLowerCase())
      .filter(Boolean),
  );
  if (!removeSet.size) {
    return true;
  }

  try {
    const jobsSnap = { docs: await companyJobsDocs(cid) };
    let batch = writeBatch(db);
    let ops = 0;
    let changed = 0;

    for (const job of jobsSnap.docs) {
      const data = (job.data() ?? {}) as Record<string, unknown>;
      const currentTags = normalizeTagList(Array.isArray(data.tags) ? data.tags : []);
      if (!currentTags.length) continue;

      const nextTags = currentTags.filter((tag) => !removeSet.has(String(tag || "").trim().toLowerCase()));
      if (nextTags.length === currentTags.length) continue;

      batch.update(job.ref, {
        tags: nextTags,
        updatedAt: serverTimestamp(),
        updatedAtIso: new Date().toISOString(),
      });
      ops += 1;
      changed += 1;

      if (ops >= 450) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    }

    if (ops > 0) {
      await batch.commit();
    }

    if (changed > 0) {
      await syncCompanyProjectTagUsage(cid);
    }

    return true;
  } catch {
    return false;
  }
}

// The Notifications list is loaded two weeks at a time: the last two weeks to begin with (re-checked by its
// polling), then another two weeks further back for each "Load more".
export const NOTIFICATIONS_PAGE_MS = 14 * 24 * 60 * 60 * 1000;
// A ceiling on one page's reads, for an unusually busy fortnight — the next page then carries on from the oldest
// one loaded.
const NOTIFICATIONS_PAGE_CAP = 300;

function userNotificationFromDoc(docSnap: QueryDocumentSnapshot): UserNotificationRow {
  const data = (docSnap.data() ?? {}) as Record<string, unknown>;
  return {
    id: String(data.id ?? docSnap.id),
    title: String(data.title ?? ""),
    message: String(data.message ?? ""),
    type: String(data.type ?? "info"),
    read: Boolean(data.read),
    createdAtIso: toIsoString(data.createdAtIso ?? data.createdAt, ""),
    projectId: String(data.projectId ?? "").trim() || undefined,
    leadId: String(data.leadId ?? "").trim() || undefined,
    companyId: String(data.companyId ?? "").trim() || undefined,
    eventId: String(data.eventId ?? "").trim() || undefined,
    snoozedUntilIso: String(data.snoozedUntilIso ?? "").trim() || undefined,
    remindsUnread: data.remindsUnread === true ? true : undefined,
    readAtIso: String(data.readAtIso ?? "").trim() || undefined,
    unlockRequesterUid: String(data.unlockRequesterUid ?? "").trim() || undefined,
    appVersion: String(data.appVersion ?? "").trim() || undefined,
    unlockRequestedAtIso: String(data.unlockRequestedAtIso ?? "").trim() || undefined,
    unlockAnswer:
      data.unlockAnswer && typeof data.unlockAnswer === "object" ? (data.unlockAnswer as UserNotificationUnlockAnswer) : undefined,
    discountRequestId: String(data.discountRequestId ?? "").trim() || undefined,
    discountNotice: normalizeQuoteDiscountNotice(data.discountNotice),
    discountAnswer:
      data.discountAnswer && typeof data.discountAnswer === "object" ? (data.discountAnswer as QuoteDiscountAnswer) : undefined,
    devTest: data.devTest === true ? true : undefined,
  };
}

// Whether a "Remind me in…" on this notification hasn't come round yet.
export function notifReminderWaiting(row: Pick<UserNotificationRow, "snoozedUntilIso">): boolean {
  return Boolean(row.snoozedUntilIso) && Date.parse(row.snoozedUntilIso as string) > Date.now();
}

// A reminder that's come round is unread until it's been read since then, whatever it was before.
function remindedAndUnread(row: Pick<UserNotificationRow, "snoozedUntilIso" | "remindsUnread" | "readAtIso">, now: number): boolean {
  if (!row.remindsUnread || !row.snoozedUntilIso) return false;
  const until = Date.parse(row.snoozedUntilIso);
  return until <= now && !(Date.parse(row.readAtIso || "") >= until);
}

// One someone asked to be reminded about (snoozeUserNotification) stays where it is until its time, then shows as new
// from then — at the top, timed from when it came back. Newest first; only this company's when companyId is given.
//
// companyId is optional only for callers that genuinely want everything (there are none left in this codebase —
// every real caller passes the currently active company). When provided, rows from other companies (and legacy
// rows written before this field existed, which can't be safely attributed to any company) are filtered out
// client-side rather than in the query itself — a `where("companyId", "==", ...)` alongside the
// `orderBy("createdAt")` would need a new Firestore composite index that doesn't exist yet in production, and a
// missing index fails the whole query (silently, via the callers' own catch) rather than just skipping the filter.
function shownUserNotifications(rows: UserNotificationRow[], companyId: string): UserNotificationRow[] {
  const now = Date.now();
  const shown = rows
    .map((row) =>
      row.snoozedUntilIso && Date.parse(row.snoozedUntilIso) <= now
        ? { ...row, createdAtIso: row.snoozedUntilIso, read: row.read && !remindedAndUnread(row, now) }
        : row,
    )
    .sort((a, b) => (Date.parse(b.createdAtIso) || 0) - (Date.parse(a.createdAtIso) || 0));
  return companyId ? shown.filter((row) => row.companyId === companyId) : shown;
}

// When the newest notification older than beforeMs was created (null: there isn't one).
async function newestUserNotificationBeforeMs(userId: string, beforeMs: number): Promise<number | null> {
  if (!db) return null;
  const snap = await getDocs(
    query(
      collection(db, "users", userId, "notifications"),
      where("createdAt", "<", Timestamp.fromMillis(beforeMs)),
      orderBy("createdAt", "desc"),
      limit(1),
    ),
  );
  const first = snap.docs[0];
  if (!first) return null;
  const createdAt = (first.data() as Record<string, unknown>).createdAt;
  return createdAt instanceof Timestamp ? createdAt.toMillis() : Date.parse(toIsoString(createdAt, "")) || null;
}

// The newest notifications, back to sinceMs (the last two weeks, from when the list first loaded), plus any a
// "Remind me" has brought back since then. hasOlder: whether there are any before sinceMs ("Load more").
export async function fetchUserNotifications(
  uid: string,
  companyId: string | undefined,
  sinceMs: number,
): Promise<{ rows: UserNotificationRow[]; hasOlder: boolean }> {
  const userId = String(uid || "").trim();
  if (!db || !userId) {
    return { rows: [], hasOlder: false };
  }
  try {
    const notifications = collection(db, "users", userId, "notifications");
    const [recentSnap, remindedSnap, olderMs] = await Promise.all([
      getDocs(
        query(notifications, where("createdAt", ">=", Timestamp.fromMillis(sinceMs)), orderBy("createdAt", "desc"), limit(NOTIFICATIONS_PAGE_CAP)),
      ),
      // An older one someone asked to be reminded about, back (or coming back) in these two weeks.
      getDocs(query(notifications, where("snoozedUntilIso", ">=", new Date(sinceMs).toISOString()), limit(50))),
      newestUserNotificationBeforeMs(userId, sinceMs),
    ]);
    const byId = new Map<string, UserNotificationRow>();
    for (const docSnap of [...recentSnap.docs, ...remindedSnap.docs]) {
      const row = userNotificationFromDoc(docSnap);
      byId.set(row.id, row);
    }
    return {
      rows: shownUserNotifications([...byId.values()], String(companyId || "").trim()),
      hasOlder: olderMs !== null,
    };
  } catch {
    return { rows: [], hasOlder: false };
  }
}

// fetchUserNotifications kept up to date: the same notifications (the last two weeks from sinceMs, plus any a "Remind
// me" has brought back), read once and then kept live — Firestore sends just what changes — instead of re-read every
// time (the bell used to poll every 50 seconds, re-reading the whole two weeks each time). A snoozed one comes back at
// its own time without anything changing in the database, so a timer re-shows the list then. onUpdate: each change.
// Returns a stop function.
export function subscribeUserNotifications(
  uid: string,
  companyId: string | undefined,
  sinceMs: number,
  onUpdate: (update: { rows: UserNotificationRow[]; hasOlder: boolean }) => void,
): () => void {
  const userId = String(uid || "").trim();
  if (!db || !userId) {
    onUpdate({ rows: [], hasOlder: false });
    return () => {};
  }
  const cid = String(companyId || "").trim();
  const notifications = collection(db, "users", userId, "notifications");
  let recent: UserNotificationRow[] | null = null;
  let reminded: UserNotificationRow[] | null = null;
  let hasOlder = false;
  let stopped = false;
  let snoozeTimer: ReturnType<typeof setTimeout> | null = null;
  const emit = () => {
    if (stopped || recent === null || reminded === null) return;
    const byId = new Map<string, UserNotificationRow>();
    for (const row of [...recent, ...reminded]) byId.set(row.id, row);
    const all = [...byId.values()];
    onUpdate({ rows: shownUserNotifications(all, cid), hasOlder });
    // The next snoozed one due back: shown again then.
    if (snoozeTimer) clearTimeout(snoozeTimer);
    snoozeTimer = null;
    const now = Date.now();
    const nextBack = all.reduce((soonest, row) => {
      const at = row.snoozedUntilIso ? Date.parse(row.snoozedUntilIso) : NaN;
      return Number.isFinite(at) && at > now && at < soonest ? at : soonest;
    }, Infinity);
    if (Number.isFinite(nextBack)) snoozeTimer = setTimeout(emit, Math.min(nextBack - now + 250, 2_000_000_000));
  };
  const stopRecent = onSnapshot(
    query(notifications, where("createdAt", ">=", Timestamp.fromMillis(sinceMs)), orderBy("createdAt", "desc"), limit(NOTIFICATIONS_PAGE_CAP)),
    (snap) => {
      recent = snap.docs.map(userNotificationFromDoc);
      emit();
    },
    () => {
      recent = recent ?? [];
      emit();
    },
  );
  // An older one someone asked to be reminded about, back (or coming back) in these two weeks.
  const stopReminded = onSnapshot(
    query(notifications, where("snoozedUntilIso", ">=", new Date(sinceMs).toISOString()), limit(50)),
    (snap) => {
      reminded = snap.docs.map(userNotificationFromDoc);
      emit();
    },
    () => {
      reminded = reminded ?? [];
      emit();
    },
  );
  // Whether there are any before sinceMs ("Load more") — once.
  void newestUserNotificationBeforeMs(userId, sinceMs)
    .then((olderMs) => {
      hasOlder = olderMs !== null;
      emit();
    })
    .catch(() => undefined);
  return () => {
    stopped = true;
    if (snoozeTimer) clearTimeout(snoozeTimer);
    stopRecent();
    stopReminded();
  };
}

// "Load more": the two weeks before beforeMs — counted from the newest notification before it, so a quiet spell
// doesn't load an empty page. sinceMs: where these reach back to (the next "Load more" carries on before it).
export async function fetchOlderUserNotifications(
  uid: string,
  companyId: string | undefined,
  beforeMs: number,
): Promise<{ rows: UserNotificationRow[]; sinceMs: number; hasOlder: boolean } | null> {
  const userId = String(uid || "").trim();
  if (!db || !userId) {
    return null;
  }
  try {
    const newestMs = await newestUserNotificationBeforeMs(userId, beforeMs);
    if (newestMs === null) return { rows: [], sinceMs: beforeMs, hasOlder: false };
    let sinceMs = Math.min(beforeMs, newestMs + 1) - NOTIFICATIONS_PAGE_MS;
    const snap = await getDocs(
      query(
        collection(db, "users", userId, "notifications"),
        where("createdAt", ">=", Timestamp.fromMillis(sinceMs)),
        where("createdAt", "<", Timestamp.fromMillis(beforeMs)),
        orderBy("createdAt", "desc"),
        limit(NOTIFICATIONS_PAGE_CAP),
      ),
    );
    const rows = snap.docs.map(userNotificationFromDoc);
    if (snap.docs.length >= NOTIFICATIONS_PAGE_CAP) {
      // A full page: the next one carries on from the oldest of these.
      const oldest = (snap.docs[snap.docs.length - 1].data() as Record<string, unknown>).createdAt;
      const oldestMs = oldest instanceof Timestamp ? oldest.toMillis() : Date.parse(toIsoString(oldest, ""));
      if (Number.isFinite(oldestMs)) sinceMs = oldestMs;
    }
    const olderMs = await newestUserNotificationBeforeMs(userId, sinceMs);
    return {
      rows: shownUserNotifications(rows, String(companyId || "").trim()),
      sinceMs,
      hasOlder: olderMs !== null,
    };
  } catch {
    return null;
  }
}

export async function setAllUserNotificationsRead(uid: string, read: boolean, companyId?: string): Promise<boolean> {
  const userId = String(uid || "").trim();
  if (!db || !userId) {
    return false;
  }
  const scopeCompanyId = String(companyId || "").trim();
  const database = db;
  try {
    // Just the ones that aren't that already (it used to read the whole inbox, every time), written 400 at a time (a
    // batch takes at most 500).
    const snap = await getDocs(query(collection(database, "users", userId, "notifications"), where("read", "==", !read)));
    // A reminder that's come round counts as unread without being stored as it (remindedAndUnread).
    const reminded = read ? await getDocs(query(collection(database, "users", userId, "notifications"), where("remindsUnread", "==", true))) : null;
    const now = Date.now();
    const remindedUnread = (reminded?.docs ?? []).filter((docSnap) => {
      const data = (docSnap.data() ?? {}) as Record<string, unknown>;
      return (
        data.read === true &&
        remindedAndUnread({ snoozedUntilIso: String(data.snoozedUntilIso ?? ""), remindsUnread: true, readAtIso: String(data.readAtIso ?? "") }, now)
      );
    });
    const changing = [...snap.docs, ...remindedUnread].filter(
      (docSnap) => !scopeCompanyId || String((docSnap.data() ?? {}).companyId ?? "").trim() === scopeCompanyId,
    );
    for (let i = 0; i < changing.length; i += 400) {
      const batch = writeBatch(database);
      for (const docSnap of changing.slice(i, i + 400)) {
        const nowIso = new Date().toISOString();
        batch.update(docSnap.ref, { read: Boolean(read), ...(read ? { readAtIso: nowIso } : {}), updatedAt: serverTimestamp(), updatedAtIso: nowIso });
      }
      await batch.commit();
    }
    return true;
  } catch {
    return false;
  }
}

// Best-effort notification writer — never lets a notification failure surface as (or block) the
// real action it's a side-effect of (role change, assignment change, quote/specs sent, etc.). If
// Firestore rules don't yet allow writing into another user's own notifications subcollection,
// this silently no-ops rather than breaking the underlying save/send.
export async function addUserNotification(
  uid: string,
  input: { title: string; message: string; type: string; projectId?: string; companyId?: string; devTest?: boolean },
): Promise<boolean> {
  const userId = String(uid || "").trim();
  if (!db || !userId) return false;
  try {
    const ref = doc(collection(db, "users", userId, "notifications"));
    await setDoc(ref, {
      title: input.title,
      message: input.message,
      type: input.type,
      projectId: input.projectId || null,
      companyId: input.companyId || null,
      read: false,
      createdAt: serverTimestamp(),
      createdAtIso: new Date().toISOString(),
      ...(input.devTest ? { devTest: true } : {}),
    });
    // ...and to their phone/desktop, if they've turned that on (lib/push-client.ts).
    void import("@/lib/push-client")
      .then(({ requestPushForNotification }) => requestPushForNotification(userId, ref.id, input.companyId))
      .catch(() => undefined);
    return true;
  } catch (err) {
    console.error("[addUserNotification] write failed:", err);
    return false;
  }
}

export async function markUserNotificationRead(uid: string, notificationId: string): Promise<boolean> {
  return setUserNotificationRead(uid, notificationId, true);
}

// A notification's menu (the top bar's Notifications): Mark as read / Mark as unread.
export async function setUserNotificationRead(uid: string, notificationId: string, read: boolean): Promise<boolean> {
  const userId = String(uid || "").trim();
  const id = String(notificationId || "").trim();
  if (!db || !userId || !id) return false;
  try {
    await updateDoc(doc(db, "users", userId, "notifications", id), { read: Boolean(read), ...(read ? { readAtIso: new Date().toISOString() } : {}) });
    return true;
  } catch {
    return false;
  }
}

// A notification's menu: Clear — gone from their list for good.
export async function deleteUserNotification(uid: string, notificationId: string): Promise<boolean> {
  const userId = String(uid || "").trim();
  const id = String(notificationId || "").trim();
  if (!db || !userId || !id) return false;
  try {
    await deleteDoc(doc(db, "users", userId, "notifications", id));
    return true;
  } catch {
    return false;
  }
}

// A notification's menu: Remind me in… — it stays in their list as it is, then at `untilIso` goes to the top as new
// and unread (shownUserNotifications). Their phone/desktop is sent it again then too, by the scheduled job
// (requestNotificationReminderPush in lib/push-client.ts).
export async function snoozeUserNotification(uid: string, notificationId: string, untilIso: string): Promise<boolean> {
  const userId = String(uid || "").trim();
  const id = String(notificationId || "").trim();
  if (!db || !userId || !id || !Number.isFinite(Date.parse(untilIso))) return false;
  try {
    await updateDoc(doc(db, "users", userId, "notifications", id), {
      snoozedUntilIso: untilIso,
      remindsUnread: true,
      updatedAt: serverTimestamp(),
      updatedAtIso: new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}

// An edge tape picked (a board's Edging in Board Settings, or an edge of a piece on its drawing): one more on its count in
// the company's edgeTapePicks — one exact step up on the server, so two people picking at once both count — so the most
// picked come first (lib/edge-tapes.ts' edgeTapesByPicks). Best-effort: a count that didn't go up changes nothing else.
export async function bumpEdgeTapePick(companyId: string, tapeId: string): Promise<void> {
  const cid = String(companyId || "").trim();
  const id = String(tapeId || "").trim();
  if (!db || !cid || !id || id.includes(".")) return;
  try {
    await updateDoc(doc(db, "companies", cid), { [`edgeTapePicks.${id}`]: increment(1) });
  } catch {
    // (Its order in the lists just doesn't move this time.)
  }
}

// An edge tape added from a piece's drawing in the cutlist (its edge menu's +): onto the end of the company's library
// (Company Settings › Materials & Boards' Edge tape library), as one step on the server — so nothing else in the list,
// or anyone else's tape added at the same time, is touched.
export async function addEdgeTapeToLibrary(
  companyId: string,
  tape: { id: string; name: string; thicknessMm: number; widthMm: number },
): Promise<boolean> {
  const cid = String(companyId || "").trim();
  const id = String(tape.id || "").trim();
  if (!db || !cid || !id || id.includes(".")) return false;
  try {
    await updateDoc(doc(db, "companies", cid), {
      edgeTapeLibrary: arrayUnion({
        id,
        name: String(tape.name || "").trim(),
        thicknessMm: Number(tape.thicknessMm) > 0 ? Number(tape.thicknessMm) : 0,
        widthMm: Number(tape.widthMm) > 0 ? Number(tape.widthMm) : 0,
      }),
      updatedAt: serverTimestamp(),
      updatedAtIso: new Date().toISOString(),
    });
    invalidateCompanyCache(cid);
    return true;
  } catch {
    return false;
  }
}

// A quote discount's request or counter offer, answered from here (or found already answered): noted on theirs, so its
// buttons go. (The server notes it on everyone's too — best-effort.)
export async function setUserNotificationDiscountAnswer(uid: string, notificationId: string, answer: QuoteDiscountAnswer): Promise<boolean> {
  const userId = String(uid || "").trim();
  const id = String(notificationId || "").trim();
  if (!db || !userId || !id) return false;
  try {
    await updateDoc(doc(db, "users", userId, "notifications", id), { discountAnswer: answer });
    return true;
  } catch {
    return false;
  }
}

// A project's quote discount as it stands now (answered elsewhere since the page loaded it) — undefined if it couldn't be
// read, null for none.
export async function fetchProjectQuoteDiscount(project: Project): Promise<QuoteDiscount | null | undefined> {
  if (!db || !project) return undefined;
  try {
    const ref = await resolveProjectDocRef(project);
    if (!ref) return undefined;
    const snap = await getDoc(ref);
    return snap.exists() ? normalizeQuoteDiscount((snap.data() ?? {}).quoteDiscount) : undefined;
  } catch {
    return undefined;
  }
}

// A production unlock request found to be already answered: noted on theirs, so its buttons go.
export async function setUserNotificationUnlockAnswer(uid: string, notificationId: string, answer: UserNotificationUnlockAnswer): Promise<boolean> {
  const userId = String(uid || "").trim();
  const id = String(notificationId || "").trim();
  if (!db || !userId || !id) return false;
  try {
    await updateDoc(doc(db, "users", userId, "notifications", id), { unlockAnswer: answer });
    return true;
  } catch {
    return false;
  }
}

// The X on a notification's "Reminder in…" chip: it just stays where it is. (The scheduled job sends nothing for it
// then — flushDueNotificationReminders checks it's still set to come back at that time.)
export async function cancelUserNotificationReminder(uid: string, notificationId: string): Promise<boolean> {
  const userId = String(uid || "").trim();
  const id = String(notificationId || "").trim();
  if (!db || !userId || !id) return false;
  try {
    await updateDoc(doc(db, "users", userId, "notifications", id), {
      snoozedUntilIso: deleteField(),
      remindsUnread: deleteField(),
      updatedAt: serverTimestamp(),
      updatedAtIso: new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function saveUserProfilePatch(
  uid: string,
  companyId: string,
  patch: Record<string, unknown>,
): Promise<boolean> {
  const result = await saveUserProfilePatchDetailed(uid, companyId, patch);
  return result.ok;
}

// Whether this account's still to go through Set Up Account (components/login/account-setup.tsx). If it can't be told: no,
// rather than holding them up.
export async function fetchAccountSetupPending(uid: string): Promise<boolean> {
  if (!db || !uid) return false;
  try {
    return (await getDoc(doc(db, "users", uid))).data()?.accountSetupPending === true;
  } catch {
    return false;
  }
}

export async function saveUserProfilePatchDetailed(
  uid: string,
  companyId: string,
  patch: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string }> {
  const userId = String(uid || "").trim();
  const cid = String(companyId || "").trim();
  if (!db || !userId) return { ok: false, error: "missing-firebase-or-user-id" };
  let lastError = "unknown-save-error";
  let userWriteOk = false;
  let membershipWriteOk = false;
  const hasUserColor = Object.prototype.hasOwnProperty.call(patch, "userColor");
  const userColorValue = String(patch.userColor ?? "").trim();
  let userEmailForMembershipMatch = String(patch.email ?? "").trim().toLowerCase();
  const withMeta = (data: Record<string, unknown>) => ({
    ...data,
    updatedAt: serverTimestamp(),
    updatedAtIso: new Date().toISOString(),
  });
  // fetchUserColorMapByUids() reads a membership doc's badgeColor BEFORE its
  // userColor (legacy field-name priority) — so fullPatch (the primary write,
  // used for both the users/{uid} doc and the membership doc's first-attempt
  // write) must always keep badgeColor in sync with userColor here, or a stale
  // badgeColor from an earlier write silently wins on every subsequent read,
  // even though userColor itself was updated correctly.
  const fullPatch = withMeta({ ...patch, ...(hasUserColor ? { badgeColor: userColorValue } : {}) });
  const colorPatch = withMeta(
    hasUserColor
      ? {
          userColor: userColorValue,
          badgeColor: userColorValue,
        }
      : {},
  );
  const colorPatchRulesSafe = withMeta(
    hasUserColor
      ? {
          userColor: userColorValue,
        }
      : {},
  );

  try {
    await setDoc(doc(db, "users", userId), fullPatch, { merge: true });
    invalidateUserCache(userId);
    userWriteOk = true;
  } catch {
    lastError = "users-write-failed";
  }

  if (!userEmailForMembershipMatch) {
    try {
      const userSnap = await getDoc(doc(db, "users", userId));
      if (userSnap.exists()) {
        const userData = (userSnap.data() ?? {}) as Record<string, unknown>;
        userEmailForMembershipMatch = String(userData.email ?? "").trim().toLowerCase();
      }
    } catch {
      // ignore lookup failure
    }
  }

  const targetCompanyIds = Array.from(
    new Set([
      ...((cid ? [cid] : []).filter(Boolean)),
      ...(await fetchCompanyIdsForUser(userId)),
    ]),
  );

  const writeMembershipRef = async (ref: ReturnType<typeof doc>) => {
    try {
      // Try full patch first.
      await setDoc(ref, fullPatch, { merge: true });
      return true;
    } catch (error) {
      lastError =
        error && typeof error === "object" && "code" in error
          ? String((error as { code?: unknown }).code ?? "membership-write-failed")
          : String((error as { message?: unknown } | null)?.message ?? "membership-write-failed");
    }
    if (!hasUserColor) {
      return false;
    }
    try {
      // Try desktop-style color fields.
      await setDoc(ref, colorPatch, { merge: true });
      return true;
    } catch {
      // keep going
    }
    try {
      // Rules-safe fallback that only touches userColor.
      await setDoc(ref, colorPatchRulesSafe, { merge: true });
      return true;
    } catch (error) {
      lastError =
        error && typeof error === "object" && "code" in error
          ? String((error as { code?: unknown }).code ?? "membership-color-write-failed")
          : String((error as { message?: unknown } | null)?.message ?? "membership-color-write-failed");
    }
    return false;
  };

  for (const targetCompanyId of targetCompanyIds) {
    try {
      const ok = await writeMembershipRef(doc(db, "companies", targetCompanyId, "memberships", userId));
      if (ok) {
        membershipWriteOk = true;
      }
    } catch {
      // continue fallback paths
    }

    try {
      const membershipSnap = await getDocs(
        query(
          collection(db, "companies", targetCompanyId, "memberships"),
          where("uid", "==", userId),
          limit(1),
        ),
      );
      if (!membershipSnap.empty) {
        const ok = await writeMembershipRef(membershipSnap.docs[0].ref);
        if (ok) {
          membershipWriteOk = true;
        }
      }
    } catch (error) {
      lastError =
        error && typeof error === "object" && "code" in error
          ? String((error as { code?: unknown }).code ?? "membership-query-write-failed")
          : String((error as { message?: unknown } | null)?.message ?? "membership-query-write-failed");
    }

    try {
      const companyMemberships = await getDocs(
        query(collection(db, "companies", targetCompanyId, "memberships"), limit(500)),
      );
      for (const membershipDoc of companyMemberships.docs) {
        const membershipData = (membershipDoc.data() ?? {}) as Record<string, unknown>;
        const membershipUid = String(membershipData.uid ?? "").trim();
        const membershipEmail = String(membershipData.email ?? "").trim().toLowerCase();
        const membershipDocId = String(membershipDoc.id ?? "").trim();
        const isMatch =
          membershipUid === userId ||
          membershipDocId === userId ||
          (!!userEmailForMembershipMatch && membershipEmail === userEmailForMembershipMatch);
        if (!isMatch) continue;
        const ok = await writeMembershipRef(membershipDoc.ref);
        if (ok) {
          membershipWriteOk = true;
        }
      }
    } catch (error) {
      lastError =
        error && typeof error === "object" && "code" in error
          ? String((error as { code?: unknown }).code ?? "membership-company-scan-failed")
          : String((error as { message?: unknown } | null)?.message ?? "membership-company-scan-failed");
    }
  }

  try {
    const membershipByUid = await getDocs(
      query(collectionGroup(db, "memberships"), where("uid", "==", userId), limit(5)),
    );
    if (!membershipByUid.empty) {
      for (const membershipDoc of membershipByUid.docs) {
        const ok = await writeMembershipRef(membershipDoc.ref);
        if (ok) {
          membershipWriteOk = true;
        }
      }
    }
  } catch (error) {
    lastError =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code ?? "membership-cg-query-failed")
        : String((error as { message?: unknown } | null)?.message ?? "membership-cg-query-failed");
  }

  try {
    const allMemberships = await getDocs(query(collectionGroup(db, "memberships"), limit(500)));
    for (const membershipDoc of allMemberships.docs) {
      if (String(membershipDoc.id || "").trim() !== userId) continue;
      const ok = await writeMembershipRef(membershipDoc.ref);
      if (ok) {
        membershipWriteOk = true;
      }
    }
  } catch (error) {
    lastError =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code ?? "membership-docid-query-failed")
        : String((error as { message?: unknown } | null)?.message ?? "membership-docid-query-failed");
  }

  if (hasUserColor && !membershipWriteOk && userWriteOk) {
    // The personal users/{uid} profile doc — the authoritative fallback every
    // page's color lookup falls back to when no company-membership record has
    // a color set — saved fine even though every company-membership sync
    // attempt failed (most likely a rules/permission quirk on that specific
    // membership doc). Surface this as a real, separate condition instead of
    // silently reporting outright failure: the color WILL still show up
    // correctly wherever the membership doc has no stale color of its own,
    // but flag it so a genuinely out-of-sync membership record is visible.
    console.warn(
      `[saveUserProfilePatchDetailed] users/${userId} color saved, but company-membership sync failed for every attempted company: ${lastError}`,
    );
  }

  if (membershipWriteOk || userWriteOk) {
    return { ok: true };
  }

  return { ok: false, error: lastError || "membership-write-failed" };
}

function normalizeChecklistTemplate(id: string, raw: Record<string, unknown>): ChecklistTemplate {
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items = rawItems
    .map((item, idx) => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const text = String(row.text ?? "").trim();
      if (!text) return null;
      return { id: String(row.id ?? `${id}_item_${idx}`), text };
    })
    .filter((item): item is { id: string; text: string } => item !== null);
  return {
    id,
    name: String(raw.name ?? "").trim() || "Untitled Checklist",
    items,
    updatedAt: String(raw.updatedAtIso ?? "").trim() || undefined,
  };
}

export async function fetchChecklistTemplates(uid: string): Promise<ChecklistTemplate[]> {
  const userId = String(uid || "").trim();
  if (!db || !userId) return [];
  try {
    const snap = await getDocs(collection(db, "users", userId, "checklistTemplates"));
    return snap.docs
      .map((d) => normalizeChecklistTemplate(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    console.warn("[fetchChecklistTemplates] read failed:", error);
    return [];
  }
}

export async function saveChecklistTemplate(uid: string, template: ChecklistTemplate): Promise<boolean> {
  const userId = String(uid || "").trim();
  if (!db || !userId || !template?.id) return false;
  try {
    await setDoc(doc(db, "users", userId, "checklistTemplates", template.id), {
      name: template.name,
      items: template.items,
      updatedAtIso: new Date().toISOString(),
    });
    return true;
  } catch (error) {
    console.warn("[saveChecklistTemplate] write failed:", error);
    return false;
  }
}

export async function deleteChecklistTemplate(uid: string, templateId: string): Promise<boolean> {
  const userId = String(uid || "").trim();
  const id = String(templateId || "").trim();
  if (!db || !userId || !id) return false;
  try {
    await deleteDoc(doc(db, "users", userId, "checklistTemplates", id));
    return true;
  } catch (error) {
    console.warn("[deleteChecklistTemplate] delete failed:", error);
    return false;
  }
}

function normalizeSeenUpdateNoticeVersions(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return Array.from(
    new Set(
      raw
        .map((item) => String(item ?? "").trim())
        .filter(Boolean),
    ),
  );
}

export async function fetchUserUpdateNoticeSeenVersions(
  uid: string,
  companyId?: string,
): Promise<string[]> {
  const userId = String(uid || "").trim();
  const cid = String(companyId || "").trim();
  if (!db || !userId) {
    return [];
  }

  try {
    const userSnap = await getDoc(doc(db, "users", userId));
    if (userSnap.exists()) {
      const data = (userSnap.data() ?? {}) as Record<string, unknown>;
      const versions = normalizeSeenUpdateNoticeVersions(data.updateNoticeSeenVersions);
      if (versions.length) {
        return versions;
      }
    }
  } catch {
    // continue to membership fallback
  }

  const readMembershipVersions = async (ref: ReturnType<typeof doc>) => {
    try {
      const membershipSnap = await getDoc(ref);
      if (!membershipSnap.exists()) {
        return [];
      }
      const data = (membershipSnap.data() ?? {}) as Record<string, unknown>;
      return normalizeSeenUpdateNoticeVersions(data.updateNoticeSeenVersions);
    } catch {
      return [];
    }
  };

  if (cid) {
    const direct = await readMembershipVersions(doc(db, "companies", cid, "memberships", userId));
    if (direct.length) {
      return direct;
    }
    try {
      const membershipSnap = await getDocs(
        query(
          collection(db, "companies", cid, "memberships"),
          where("uid", "==", userId),
          limit(1),
        ),
      );
      if (!membershipSnap.empty) {
        const data = (membershipSnap.docs[0].data() ?? {}) as Record<string, unknown>;
        const versions = normalizeSeenUpdateNoticeVersions(data.updateNoticeSeenVersions);
        if (versions.length) {
          return versions;
        }
      }
    } catch {
      // continue
    }
  }

  try {
    const membershipByUid = await getDocs(
      query(collectionGroup(db, "memberships"), where("uid", "==", userId), limit(5)),
    );
    if (!membershipByUid.empty) {
      for (const membershipDoc of membershipByUid.docs) {
        const data = (membershipDoc.data() ?? {}) as Record<string, unknown>;
        const versions = normalizeSeenUpdateNoticeVersions(data.updateNoticeSeenVersions);
        if (versions.length) {
          return versions;
        }
      }
    }
  } catch {
    // ignore
  }

  return [];
}

export async function markUserUpdateNoticeSeen(
  uid: string,
  companyId: string,
  version: string,
): Promise<boolean> {
  const userId = String(uid || "").trim();
  const cid = String(companyId || "").trim();
  const cleanVersion = String(version || "").trim();
  if (!userId || !cleanVersion) {
    return false;
  }
  const existing = await fetchUserUpdateNoticeSeenVersions(userId, cid);
  if (existing.some((item) => item.toLowerCase() === cleanVersion.toLowerCase())) {
    return true;
  }
  const result = await saveUserProfilePatchDetailed(userId, cid, {
    updateNoticeSeenVersions: [...existing, cleanVersion],
  });
  return result.ok;
}

export async function fetchUserColorMapByUids(
  uids: string[],
  companyId?: string,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const cleanUids = Array.from(new Set((uids || []).map((uid) => String(uid || "").trim()).filter(Boolean)));
  if (!db || !cleanUids.length) return out;
  const cid = String(companyId || "").trim();

  // From the company's member list (shared/cached — see fetchCompanyMembers), which already carries
  // each member's colour (userColor first: badgeColor on a membership doc can't be updated through
  // the normal profile save, so it can be stale). This used to do one or two reads per person instead.
  if (cid) {
    const members = await fetchCompanyMembers(cid);
    const byUid = new Map(members.map((member) => [member.uid, member]));
    for (const uid of cleanUids) {
      const color = String(byUid.get(uid)?.userColor ?? byUid.get(uid)?.badgeColor ?? "").trim();
      if (color) out[uid] = color;
    }
  }

  // Anyone still without a colour: only the signed-in user's own profile can be read (the rules refuse
  // everyone else's), so that's the only fallback worth asking for.
  const selfUid = String(auth?.currentUser?.uid || "").trim();
  if (selfUid && cleanUids.includes(selfUid) && !out[selfUid]) {
    try {
      const data = await readUserDocCached(selfUid);
      const color = String(data?.userColor ?? data?.badgeColor ?? data?.avatarColor ?? data?.color ?? data?.colour ?? "").trim();
      if (color) out[selfUid] = color;
    } catch {
      // ignore
    }
  }

  return out;
}

export async function submitAppReport(input: {
  kind: AppReportKind;
  deviceType?: "desktop" | "tablet" | "mobile" | "";
  subject: string;
  body: string;
  appVersion: string;
  reporterUid: string;
  reporterEmail: string;
  reporterName: string;
}): Promise<boolean> {
  if (typeof window !== "undefined") {
    try {
      const res = await fetch("/api/changelog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "submit-report",
          ...input,
        }),
      });
      if (res.ok) {
        const payload = (await res.json().catch(() => null)) as { ok?: boolean } | null;
        if (payload?.ok) {
          return true;
        }
      }
    } catch {
      // fall back to direct client firestore below
    }
  }
  if (!db) return false;
  const kind = String(input.kind || "").trim().toLowerCase();
  if (kind !== "issue" && kind !== "feature") return false;
  const subject = String(input.subject || "").trim();
  const body = String(input.body || "").trim();
  const deviceTypeRaw = String(input.deviceType || "").trim().toLowerCase();
  const deviceType =
    deviceTypeRaw === "desktop" || deviceTypeRaw === "tablet" || deviceTypeRaw === "mobile"
      ? deviceTypeRaw
      : "";
  if (!subject || !body) return false;
  const reporterUid = String(input.reporterUid || "").trim();
  const reporterEmail = String(input.reporterEmail || "").trim();
  const reporterName = String(input.reporterName || "").trim();
  if (!reporterUid || !reporterEmail) return false;
  const nowIso = new Date().toISOString();
  try {
    const reportRef = doc(appChangelogCollectionRefForKind(kind as AppReportKind));
    await setDoc(reportRef, {
      id: reportRef.id,
      kind,
      deviceType,
      subject,
      body,
      appVersion: String(input.appVersion || "").trim(),
      reporterUid,
      reporterEmail,
      reporterName,
      completed: false,
      completedAtIso: "",
      createdAt: serverTimestamp(),
      createdAtIso: nowIso,
      updatedAt: serverTimestamp(),
      updatedAtIso: nowIso,
    });
    return true;
  } catch {
    return false;
  }
}

export async function fetchAppReports(): Promise<AppReportRow[]> {
  if (typeof window !== "undefined") {
    try {
      const res = await fetch("/api/changelog?type=reports", { cache: "no-store" });
      if (res.ok) {
        const payload = (await res.json().catch(() => null)) as
          | { ok?: boolean; reports?: AppReportRow[] }
          | null;
        if (payload?.ok && Array.isArray(payload.reports)) {
          return payload.reports;
        }
      }
    } catch {
      // fall back to direct client firestore below
    }
  }
  if (!db) return [];
  try {
    const mapReportRow = (docSnap: QueryDocumentSnapshot) => {
        const data = (docSnap.data() ?? {}) as Record<string, unknown>;
        const kindRaw = String(data.kind ?? "").trim().toLowerCase();
        const kind: AppReportKind = kindRaw === "feature" ? "feature" : "issue";
        return {
          id: String(data.id ?? docSnap.id),
          kind,
          deviceType: ((): AppReportRow["deviceType"] => {
            const raw = String(data.deviceType ?? "").trim().toLowerCase();
            return raw === "desktop" || raw === "tablet" || raw === "mobile" ? raw : "";
          })(),
          subject: String(data.subject ?? ""),
          body: String(data.body ?? ""),
          createdAtIso: toIsoString(data.createdAtIso ?? data.createdAt, ""),
          appVersion: String(data.appVersion ?? ""),
          reporterEmail: String(data.reporterEmail ?? ""),
          reporterName: String(data.reporterName ?? ""),
          reporterUid: String(data.reporterUid ?? ""),
          completed: Boolean(data.completed),
          completedAtIso: toIsoString(data.completedAtIso ?? data.completedAt, ""),
        } as AppReportRow;
    };
    const [reportSnap, featureSnap] = await Promise.all([
      getDocs(query(appChangelogReportsCollectionRef(), orderBy("createdAt", "desc"), limit(500))),
      getDocs(query(appChangelogSuggestedFeaturesCollectionRef(), orderBy("createdAt", "desc"), limit(500))),
    ]);
    const rows = [...reportSnap.docs, ...featureSnap.docs]
      .map(mapReportRow)
      .filter((row) => row.subject || row.body)
      .sort((a, b) => String(b.createdAtIso || "").localeCompare(String(a.createdAtIso || "")));
    if (rows.length) {
      return rows;
    }
    const [legacyNestedSnap, legacyTopLevelSnap] = await Promise.all([
      getDocs(query(collection(db, "appChangelog", "global", "reports"), orderBy("createdAt", "desc"), limit(500))),
      getDocs(query(collection(db, "appReports"), orderBy("createdAt", "desc"), limit(500))),
    ]);
    const legacyRows = [...legacyNestedSnap.docs, ...legacyTopLevelSnap.docs]
      .map(mapReportRow)
      .filter((row) => row.subject || row.body);
    for (const row of legacyRows) {
      await setDoc(
        doc(appChangelogCollectionRefForKind(row.kind), row.id),
        {
          ...row,
          updatedAt: serverTimestamp(),
          updatedAtIso: new Date().toISOString(),
        },
        { merge: true },
      );
    }
    return legacyRows;
  } catch {
    return [];
  }
}

export async function setAppReportCompleted(reportId: string, completed: boolean): Promise<boolean> {
  if (typeof window !== "undefined") {
    try {
      const res = await fetch("/api/changelog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "set-report-completed",
          reportId,
          completed,
        }),
      });
      if (res.ok) {
        const payload = (await res.json().catch(() => null)) as { ok?: boolean } | null;
        if (payload?.ok) {
          return true;
        }
      }
    } catch {
      // fall back to direct client firestore below
    }
  }
  if (!db) return false;
  const id = String(reportId || "").trim();
  if (!id) return false;
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(appChangelogReportsCollectionRef(), id), {
      completed: Boolean(completed),
      completedAt: Boolean(completed) ? serverTimestamp() : null,
      completedAtIso: Boolean(completed) ? nowIso : "",
      updatedAt: serverTimestamp(),
      updatedAtIso: nowIso,
    });
    return true;
  } catch {
    try {
      await updateDoc(doc(appChangelogSuggestedFeaturesCollectionRef(), id), {
        completed: Boolean(completed),
        completedAt: Boolean(completed) ? serverTimestamp() : null,
        completedAtIso: Boolean(completed) ? nowIso : "",
        updatedAt: serverTimestamp(),
        updatedAtIso: nowIso,
      });
      return true;
    } catch {
      try {
        await updateDoc(doc(db, "appChangelog", "global", "reports", id), {
          completed: Boolean(completed),
          completedAt: Boolean(completed) ? serverTimestamp() : null,
          completedAtIso: Boolean(completed) ? nowIso : "",
          updatedAt: serverTimestamp(),
          updatedAtIso: nowIso,
        });
        return true;
      } catch {
        try {
          await updateDoc(doc(db, "appReports", id), {
            completed: Boolean(completed),
            completedAt: Boolean(completed) ? serverTimestamp() : null,
            completedAtIso: Boolean(completed) ? nowIso : "",
            updatedAt: serverTimestamp(),
            updatedAtIso: nowIso,
          });
          return true;
        } catch {
          return false;
        }
      }
    }
  }
}

export async function cleanupCompletedReportsForNewVersion(currentVersion: string): Promise<boolean> {
  if (typeof window !== "undefined") {
    try {
      const res = await fetch("/api/changelog", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "cleanup-version",
          version: currentVersion,
        }),
      });
      if (res.ok) {
        const payload = (await res.json().catch(() => null)) as { ok?: boolean } | null;
        if (payload?.ok) {
          return true;
        }
      }
    } catch {
      // fall back to direct client firestore below
    }
  }
  if (!db) return false;
  const normalizedVersion = String(currentVersion || "").trim().replace(/^v+/i, "");
  if (!normalizedVersion) return false;
  const markerRef = doc(db, "appMeta", "reportsCleanup");
  try {
    const markerSnap = await getDoc(markerRef);
    const lastVersion = markerSnap.exists()
      ? String((markerSnap.data() as Record<string, unknown>).lastVersion ?? "").trim().replace(/^v+/i, "")
      : "";
    if (lastVersion === normalizedVersion) {
      return true;
    }

    // Keep completed entries so devs can review history across versions.
    await setDoc(
      markerRef,
      {
        lastVersion: normalizedVersion,
        updatedAt: serverTimestamp(),
        updatedAtIso: new Date().toISOString(),
      },
      { merge: true },
    );
    return true;
  } catch {
    return false;
  }
}
