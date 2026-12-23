import {
  collection,
  doc,
  documentId,
  endAt,
  getDoc,
  getDocs,
  increment,
  limit,
  deleteField,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  setDoc,
  startAfter,
  startAt,
  where,
  writeBatch,
  type DocumentReference,
} from "@/lib/firestore-client";
import { db } from "@/lib/firebase";
import { isPreviewMode } from "@/lib/preview-mode";
import { completedStatusMatcher } from "@/lib/project-archive";
import {
  STOCK_KINDS,
  STOCK_NEED_GROUPS,
  moveTakesStock,
  normalizeStockChange,
  normalizeStockItems,
  normalizeStockJob,
  normalizeStockOffcuts,
  planJobTake,
  stockChangeId,
  stockHistoryRange,
  stockFullName,
  stockUnits,
  type StockChange,
  type StockChangeKind,
  type StockItem,
  type StockJobDoc,
  type StockNeed,
  type StockNeedGroup,
  type StockOffcut,
  type StockSection,
  type StockTake,
} from "@/lib/stock";
import { jobNeedsKept, normalizeStockSettings } from "@/lib/stock-settings";

// Reading and saving the company's stock (lib/stock.ts has what it is and where it's kept).
//
// Amounts are always changed by how much ("one less"), never set to a new number, so two people taking the same thing at
// once both count — and it works with no signal at the back of the workshop: the phone keeps the change and sends it when
// it can. Only taking everything for a whole job reads first (it has to be done once).

// (`savedToOrder`: the sidebar's count, as it was last saved.)
export type StockData = { items: StockItem[]; offcuts: StockOffcut[]; savedToOrder: number };
export type StockActor = { uid: string; name: string; color: string };
export const STOCK_AUTO_ACTOR: StockActor = { uid: "", name: "CutSmart", color: "#0064D6" };

const stockDoc = (companyId: string, name: string) => doc(db!, "companies", companyId, "stock", name);
const stockJobDoc = (companyId: string, projectId: string) => doc(db!, "companies", companyId, "stockJobs", projectId);
const stockHistoryDoc = (companyId: string, id: string) => doc(db!, "companies", companyId, "stockHistory", id);

// ---- Reading (each kept up to date as anyone changes it) ----

export function subscribeStock(companyId: string, onData: (data: StockData) => void, onError: (error: unknown) => void): () => void {
  if (!db || !companyId) return () => {};
  return onSnapshot(
    collection(db, "companies", companyId, "stock"),
    (snap) => {
      const byName = new Map(snap.docs.map((entry) => [entry.id, (entry.data() ?? {}) as Record<string, unknown>]));
      onData({
        items: STOCK_KINDS.flatMap((kind) => normalizeStockItems(kind, byName.get(kind)?.items)),
        offcuts: normalizeStockOffcuts(byName.get("offcuts")?.items),
        savedToOrder: Math.max(0, Number(byName.get("summary")?.toOrder) || 0),
      });
    },
    onError,
  );
}

// The jobs still on the go. (One that's finished is closed — closeStockJobs — so it's never read again.)
export function subscribeStockJobs(companyId: string, onJobs: (jobs: StockJobDoc[]) => void, onError: (error: unknown) => void): () => void {
  if (!db || !companyId) return () => {};
  return onSnapshot(
    query(collection(db, "companies", companyId, "stockJobs"), where("closed", "==", false)),
    (snap) => onJobs(snap.docs.map((entry) => normalizeStockJob(entry.id, entry.data()))),
    onError,
  );
}

const changesOf = (docs: ReadonlyArray<{ id: string; data: () => unknown }>): StockChange[] =>
  docs
    .map((entry) => normalizeStockChange(entry.id, (entry.data() ?? {}) as Record<string, unknown>))
    .filter((change): change is StockChange => change !== null);

// Every change, newest first — or just one item's.
export function subscribeStockHistory(
  companyId: string,
  options: { itemId?: string; count: number },
  // (sure: from the server. What's kept on the device can come first, with some missing.)
  onChanges: (changes: StockChange[], sure: boolean) => void,
  onError: (error: unknown) => void,
): () => void {
  if (!db || !companyId) return () => {};
  const history = collection(db, "companies", companyId, "stockHistory");
  const [from, to] = stockHistoryRange(options.itemId ?? "");
  const wanted = options.itemId
    ? query(history, orderBy(documentId()), startAt(from), endAt(to), limit(options.count))
    : query(history, orderBy("atMs", "desc"), limit(options.count));
  return onSnapshot(wanted, { includeMetadataChanges: true }, (snap) => onChanges(changesOf(snap.docs), isPreviewMode() || !snap.metadata.fromCache), onError);
}

// Changes from before one of them (as far as `count`), read once — and whether there are more before those.
export async function readOlderStockChanges(companyId: string, last: Pick<StockChange, "id" | "atMs">, count: number): Promise<{ changes: StockChange[]; more: boolean }> {
  if (!db || !companyId) return { changes: [], more: false };
  const history = collection(db, "companies", companyId, "stockHistory");
  const snap = await getDocs(query(history, orderBy("atMs", "desc"), orderBy(documentId(), "desc"), startAfter(last.atMs, last.id), limit(count)));
  const changes = changesOf(snap.docs);
  return { changes, more: snap.size >= count && changes.length > 0 };
}

// How many lines are waiting to be ordered, as the Stock page last worked it out — for the sidebar, without reading the
// whole stock on every page.
export function subscribeStockSummary(companyId: string, onCount: (toOrder: number) => void): () => void {
  if (!db || !companyId) return () => {};
  return onSnapshot(
    stockDoc(companyId, "summary"),
    (snap) => onCount(Math.max(0, Number((snap.data() as Record<string, unknown> | undefined)?.toOrder) || 0)),
    () => onCount(0),
  );
}
export async function saveStockSummary(companyId: string, toOrder: number): Promise<void> {
  if (!db || !companyId) return;
  await setDoc(stockDoc(companyId, "summary"), { toOrder, updatedAtIso: new Date().toISOString() }, { merge: true }).catch(() => undefined);
}

// ---- Changing ----

export type StockEdit = {
  item: StockItem;
  // Fields given a new value.
  set?: Partial<Omit<StockItem, "id" | "kind" | "qty" | "onTheWay">>;
  // How many more (or fewer) there are, and are on the way.
  qtyBy?: number;
  wayBy?: number;
  // Taken for a job: which of its needs, how much of each.
  job?: { projectId: string; needs: Array<{ key: string; amount: number }> };
  log?: { what: StockChangeKind; by?: number; why?: string };
};

// What puts an edit back as it was.
export function undoStockEdit(edit: StockEdit): StockEdit {
  const before = edit.item as unknown as Record<string, unknown>;
  return {
    item: edit.item,
    ...(edit.set ? { set: Object.fromEntries(Object.keys(edit.set).map((field) => [field, before[field] ?? null])) as StockEdit["set"] } : {}),
    ...(edit.qtyBy ? { qtyBy: -edit.qtyBy } : {}),
    ...(edit.wayBy ? { wayBy: -edit.wayBy } : {}),
    ...(edit.job ? { job: { projectId: edit.job.projectId, needs: edit.job.needs.map((need) => ({ key: need.key, amount: -need.amount })) } } : {}),
    ...(edit.log ? { log: { what: "undone", by: edit.log.by ? -edit.log.by : 0, why: edit.log.why ?? "" } } : {}),
  };
}

type Setter = (ref: DocumentReference, data: Record<string, unknown>) => void;

function historyRow(actor: StockActor, item: StockItem | StockOffcut, log: NonNullable<StockEdit["log"]>, atMs: number): Record<string, unknown> {
  return {
    itemId: item.id,
    code: item.code,
    name: "kind" in item ? stockFullName(item) : item.name,
    unit: "kind" in item ? stockUnits(item).many : "",
    what: log.what,
    by: log.by ?? 0,
    why: log.why ?? "",
    who: actor.name,
    whoUid: actor.uid,
    whoColor: actor.color,
    atMs,
  };
}

function writeEdit(companyId: string, actor: StockActor, edit: StockEdit, set: Setter) {
  const { item } = edit;
  const fields: Record<string, unknown> = { ...(edit.set ?? {}) };
  if (edit.qtyBy) fields.qty = increment(edit.qtyBy);
  if (edit.wayBy) fields.onTheWay = increment(edit.wayBy);
  if (Object.keys(fields).length) set(stockDoc(companyId, item.kind), { items: { [item.id]: fields } });
  if (edit.job?.needs.length) {
    set(stockJobDoc(companyId, edit.job.projectId), { taken: Object.fromEntries(edit.job.needs.map((need) => [need.key, increment(need.amount)])) });
  }
  if (edit.log) {
    const atMs = Date.now();
    // (A line that's moved keeps its history: it goes by its id, not its code.)
    set(stockHistoryDoc(companyId, stockChangeId(item.id, atMs)), historyRow(actor, { ...item, ...(edit.set?.code ? { code: edit.set.code } : {}) }, edit.log, atMs));
  }
}

async function commitAll(fill: (set: Setter) => void): Promise<boolean> {
  if (!db) return false;
  try {
    const batch = writeBatch(db);
    fill((ref, data) => batch.set(ref, data, { merge: true }));
    await batch.commit();
    return true;
  } catch (error) {
    console.warn("[stock] couldn't save:", error);
    return false;
  }
}

// Saves them all together. (With no signal it's on the screen straight away and this waits until it's been sent — so don't
// hold anything up for it; false: it was turned down.)
export function editStock(companyId: string, actor: StockActor, edits: readonly StockEdit[]): Promise<boolean> {
  if (!companyId || !edits.length) return Promise.resolve(true);
  return commitAll((set) => edits.forEach((edit) => writeEdit(companyId, actor, edit, set)));
}

// Just the history, for what's already been saved (lib/stock-session.ts).
export function logStock(companyId: string, actor: StockActor, rows: ReadonlyArray<{ item: StockItem; log: NonNullable<StockEdit["log"]> }>): Promise<boolean> {
  if (!companyId || !rows.length) return Promise.resolve(true);
  const atMs = Date.now();
  return commitAll((set) => rows.forEach(({ item, log }) => set(stockHistoryDoc(companyId, stockChangeId(item.id, atMs)), historyRow(actor, item, log, atMs))));
}

// (A batch takes 500 writes: a big list goes in a few.)
const ADD_AT_ONCE = 400;
// The same few fields on a lot of items at once (Company Settings › Stock), each its own, with no line each in the history.
export async function setStockFields(companyId: string, rows: ReadonlyArray<{ item: StockItem; set: NonNullable<StockEdit["set"]> }>): Promise<boolean> {
  if (!rows.length) return true;
  return commitAll((set) => {
    for (const kind of STOCK_KINDS) {
      const mine = rows.filter((row) => row.item.kind === kind);
      if (mine.length) set(stockDoc(companyId, kind), { items: Object.fromEntries(mine.map((row) => [row.item.id, row.set])) });
    }
  });
}
export async function addStockItems(companyId: string, actor: StockActor, items: readonly StockItem[], why = ""): Promise<boolean> {
  if (!companyId) return false;
  for (let from = 0; from < items.length; from += ADD_AT_ONCE) {
    const some = items.slice(from, from + ADD_AT_ONCE);
    const ok = await commitAll((set) => {
      const atMs = Date.now();
      for (const kind of STOCK_KINDS) {
        const mine = some.filter((item) => item.kind === kind);
        if (!mine.length) continue;
        const fieldsOf = (item: StockItem) => Object.fromEntries(Object.entries(item).filter(([field]) => field !== "id" && field !== "kind"));
        set(stockDoc(companyId, kind), { items: Object.fromEntries(mine.map((item) => [item.id, fieldsOf(item)])) });
      }
      for (const item of some) set(stockHistoryDoc(companyId, stockChangeId(item.id, atMs)), historyRow(actor, item, { what: "new", by: item.qty, why }, atMs));
    });
    if (!ok) return false;
  }
  return true;
}

export function removeStockItem(companyId: string, actor: StockActor, item: StockItem): Promise<boolean> {
  return commitAll((set) => {
    set(stockDoc(companyId, item.kind), { items: { [item.id]: deleteField() } });
    const atMs = Date.now();
    set(stockHistoryDoc(companyId, stockChangeId(item.id, atMs)), historyRow(actor, item, { what: "removed", by: -item.qty }, atMs));
  });
}

export function addStockOffcut(companyId: string, actor: StockActor, offcut: StockOffcut, what: StockChangeKind = "new"): Promise<boolean> {
  return commitAll((set) => {
    const { id, ...fields } = offcut;
    set(stockDoc(companyId, "offcuts"), { items: { [id]: fields } });
    const atMs = Date.now();
    set(stockHistoryDoc(companyId, stockChangeId(id, atMs)), historyRow(actor, offcut, { what, by: 1, why: offcut.from }, atMs));
  });
}

export function removeStockOffcut(companyId: string, actor: StockActor, offcut: StockOffcut, what: StockChangeKind, why = ""): Promise<boolean> {
  return commitAll((set) => {
    set(stockDoc(companyId, "offcuts"), { items: { [offcut.id]: deleteField() } });
    const atMs = Date.now();
    set(stockHistoryDoc(companyId, stockChangeId(offcut.id, atMs)), historyRow(actor, offcut, { what, by: -1, why }, atMs));
  });
}

// ---- Jobs ----

const takeEdits = (projectId: string, jobName: string, what: StockChangeKind, takes: readonly StockTake[]): StockEdit[] =>
  takes.map((take) => ({ item: take.item, qtyBy: -take.qty, job: { projectId, needs: take.needs }, log: { what, by: -take.qty, why: jobName } }));

// Takes everything a job still needs that's there. Read and saved as one, so two people (or a person and the job moving)
// doing it at once take it once. (`off`: the categories the company doesn't keep.) What was taken — as edits, to undo — or
// null when it couldn't be.
export async function takeStockForJob(
  companyId: string,
  projectId: string,
  jobName: string,
  actor: StockActor,
  what: "took" | "auto",
  off: readonly StockSection[],
): Promise<StockEdit[] | null> {
  if (!db || !companyId || !projectId) return null;
  const jobRef = stockJobDoc(companyId, projectId);
  const kindRefs = STOCK_KINDS.map((kind) => stockDoc(companyId, kind));
  const plan = (jobData: unknown, kindData: Array<Record<string, unknown> | undefined>) =>
    takeEdits(
      projectId,
      jobName,
      what,
      planJobTake(
        STOCK_KINDS.flatMap((kind, index) => normalizeStockItems(kind, kindData[index]?.items)),
        jobNeedsKept(normalizeStockJob(projectId, jobData), off),
      ),
    );
  try {
    if (isPreviewMode()) {
      const [job, ...kinds] = await Promise.all([jobRef, ...kindRefs].map((ref) => getDoc(ref)));
      if (!job.exists()) return [];
      const edits = plan(job.data(), kinds.map((snap) => snap.data() as Record<string, unknown> | undefined));
      return (await editStock(companyId, actor, edits)) ? edits : null;
    }
    return await runTransaction(db, async (tx) => {
      const job = await tx.get(jobRef);
      if (!job.exists()) return [];
      const kinds = await Promise.all(kindRefs.map((ref) => tx.get(ref)));
      const edits = plan(job.data(), kinds.map((snap) => snap.data() as Record<string, unknown> | undefined));
      edits.forEach((edit) => writeEdit(companyId, actor, edit, (ref, data) => tx.set(ref, data, { merge: true })));
      return edits;
    });
  } catch (error) {
    // (Not a surprise on a company whose database rules don't have stock yet.)
    if (what === "took") console.warn("[stock] couldn't take it for the job:", error);
    return null;
  }
}

// A job moved on the Dashboard: its stock taken, if it's gone where the company has set that (Stock › Jobs). Says nothing
// either way — it's in the stock's History.
export async function takeStockOnMove(input: {
  companyId: string;
  companyDoc: Record<string, unknown> | null | undefined;
  projectId: string;
  projectName: string;
  from: { status: string; subStage: string } | null;
  to: { status: string; subStage: string };
}): Promise<void> {
  const { takeAt, off } = normalizeStockSettings(input.companyDoc?.stockSettings);
  if (!moveTakesStock(takeAt, input.from, input.to, completedStatusMatcher(input.companyDoc?.projectStatuses))) return;
  await takeStockForJob(input.companyId, input.projectId, input.projectName, STOCK_AUTO_ACTOR, "auto", off);
}

// What's been taken for a job, put back on the shelf.
export function putBackEdits(projectId: string, jobName: string, lines: ReadonlyArray<{ item: StockItem | null; needs: StockNeed[] }>, taken: Record<string, number>): StockEdit[] {
  const out: StockEdit[] = [];
  for (const line of lines) {
    if (!line.item) continue;
    const needs = line.needs.map((need) => ({ key: need.key, amount: -(taken[need.key] ?? 0) })).filter((need) => need.amount < 0);
    const amount = needs.reduce((sum, need) => sum - need.amount, 0);
    if (amount <= 0) continue;
    out.push({ item: line.item, qtyBy: amount, job: { projectId, needs }, log: { what: "putback", by: amount, why: jobName } });
  }
  return out;
}

// What a job needs, from its Production page (components/stock/job-stock-needs.tsx): read once, and only what's
// different saved. (Kept here for the visit, so opening the job again doesn't read it again.)
// (`closed`: it was finished — moved back, it's opened again as it's saved.)
const knownNeeds = new Map<string, Record<StockNeedGroup, string> & { closed: boolean }>();
export async function saveStockJobNeeds(companyId: string, projectId: string, needs: Partial<Record<StockNeedGroup, StockNeed[]>>): Promise<void> {
  if (!db || !companyId || !projectId) return;
  const id = `${companyId}/${projectId}`;
  try {
    let known = knownNeeds.get(id);
    if (!known) {
      const snap = await getDoc(stockJobDoc(companyId, projectId));
      const saved = normalizeStockJob(projectId, snap.data());
      known = { boards: JSON.stringify(saved.needs.boards), tape: JSON.stringify(saved.needs.tape), hardware: JSON.stringify(saved.needs.hardware), closed: saved.closed };
      knownNeeds.set(id, known);
    }
    const was = known;
    const changed = STOCK_NEED_GROUPS.filter((group) => needs[group] && JSON.stringify(needs[group]) !== was[group]);
    if (!changed.length && !was.closed) return;
    await setDoc(
      stockJobDoc(companyId, projectId),
      { projectId, closed: false, needs: Object.fromEntries(changed.map((group) => [group, needs[group]])), updatedAtIso: new Date().toISOString() },
      { merge: true },
    );
    for (const group of changed) was[group] = JSON.stringify(needs[group]);
    was.closed = false;
  } catch {
    // (No signal, or the company's database rules don't have stock yet: tried again the next time it's opened.)
    knownNeeds.delete(id);
  }
}

// Jobs that are finished (or gone): nothing's needed for them any more. Opened again if they're moved back.
export function closeStockJobs(companyId: string, projectIds: readonly string[]): Promise<boolean> {
  if (!companyId || !projectIds.length) return Promise.resolve(true);
  return commitAll((set) => projectIds.slice(0, 400).forEach((projectId) => set(stockJobDoc(companyId, projectId), { closed: true })));
}
