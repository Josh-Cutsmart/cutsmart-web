"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchCompanyDoc, fetchProjects, saveCompanyDocPatch } from "@/lib/firestore-data";
import { projectStatusRowsFrom, type ProjectStatusRow } from "@/lib/project-actions";
import { completedStatusMatcher } from "@/lib/project-archive";
import {
  isToOrder,
  STOCK_KINDS,
  STOCK_SECTIONS,
  stockColours,
  stockPicture,
  type StockItem,
  type StockJobDoc,
  type StockJobInput,
  type StockJobView,
  type StockKind,
  type StockLook,
  type StockOffcut,
  stockJobNeeds,
  type StockSection,
  type StockSectionInfo,
} from "@/lib/stock";
import { fromCompanySettings, hardwareFinder, type HardwareFinder } from "@/lib/stock-hardware";
import { fitRacks, layoutRacks, type RackLayout, type StockRacks } from "@/lib/stock-racks";
import { jobNeedsKept, normalizeStockSettings, sectionInfo, type StockSettings } from "@/lib/stock-settings";
import { closeStockJobs, saveStockSummary, subscribeStock, subscribeStockJobs, type StockData } from "@/lib/stock-data";
import type { Project } from "@/lib/types";
import { useCompanyJobsTick } from "@/lib/use-company-jobs-live";

// Everything the Stock page shows, kept up to date as anyone changes it: what's there, what the jobs on the go need of it,
// and so what's low, short and to order.

export type StockState = {
  // "off": the company's database rules don't have stock yet.
  status: "loading" | "ready" | "off" | "error";
  items: StockItem[];
  offcuts: StockOffcut[];
  looks: Map<string, StockLook>;
  jobs: StockJobView[];
  jobDocs: Map<string, StockJobDoc>;
  toOrder: StockItem[];
  // Every code there is, on anything (whatever's kept or not).
  usedCodes: Set<string>;
  settings: StockSettings;
  // The categories the company keeps (Company Settings › Stock), and the ones of those that are counted.
  sections: StockSection[];
  kinds: StockKind[];
  // The edge tape racks as they are (the last a bit longer than it's set, when there's more tape than that on it).
  racks: StockRacks;
  rackLayout: RackLayout;
  colourOf: ReturnType<typeof stockColours>;
  // What a piece of hardware is in Company Settings.
  hardwareFor: HardwareFinder;
  // A category as the company has it: its places' name and all.
  info: (section: StockSection) => StockSectionInfo;
  statusRows: ProjectStatusRow[];
  companyDoc: Record<string, unknown> | null;
  saveSettings: (patch: Partial<StockSettings>) => Promise<boolean>;
  retry: () => void;
};

type Company = { key: string; projects: Project[]; companyDoc: Record<string, unknown> | null };
const NO_LOOK: StockLook = { need: 0, free: 0, short: false, low: false, suggest: 0, jobs: [] };
export const lookOf = (looks: Map<string, StockLook>, item: StockItem): StockLook => looks.get(item.id) ?? NO_LOOK;

export function useStock({ companyId, uid, seesAllJobs, canEdit }: { companyId: string; uid: string; seesAllJobs: boolean; canEdit: boolean }): StockState {
  const [loadKey, setLoadKey] = useState(0);
  const key = companyId ? `${companyId}:${loadKey}` : "";
  const [stock, setStock] = useState<{ key: string; data: StockData } | null>(null);
  const [docs, setDocs] = useState<{ key: string; docs: StockJobDoc[] } | null>(null);
  const [failed, setFailed] = useState<{ key: string; off: boolean } | null>(null);
  const [company, setCompany] = useState<Company | null>(null);
  // As they've just been changed here (the company's own copy catches up).
  const [settingsHere, setSettingsHere] = useState<{ companyId: string; settings: StockSettings } | null>(null);

  useEffect(() => {
    if (!key) return;
    const onError = (error: unknown) => setFailed({ key, off: (error as { code?: string } | null)?.code === "permission-denied" });
    const stops = [
      subscribeStock(companyId, (data) => setStock({ key, data }), onError),
      subscribeStockJobs(companyId, (next) => setDocs({ key, docs: next }), onError),
    ];
    return () => stops.forEach((stop) => stop());
  }, [companyId, key]);

  // The jobs themselves (their names, and where each is up to), read again as any of them changes.
  const jobsTick = useCompanyJobsTick(companyId);
  useEffect(() => {
    if (!key || !uid) return;
    let cancelled = false;
    void (async () => {
      const [projects, companyDoc] = await Promise.all([
        fetchProjects(uid, [companyId], { lightweight: true, archived: "include" }).catch(() => []),
        fetchCompanyDoc(companyId).catch(() => null),
      ]);
      if (!cancelled) setCompany({ key, projects: projects.filter((project) => String(project.companyId || companyId) === companyId), companyDoc });
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId, jobsTick, key, uid]);

  const allData = stock?.key === key ? stock.data : null;
  const jobDocList = docs?.key === key ? docs.docs : null;
  // (The jobs and settings already read stay up while they're read again.)
  const known = company?.key === key ? company : null;

  const statusRows = useMemo(() => projectStatusRowsFrom(known?.companyDoc?.projectStatuses), [known?.companyDoc]);
  const settings = useMemo(
    () => (settingsHere?.companyId === companyId ? settingsHere.settings : normalizeStockSettings(known?.companyDoc?.stockSettings)),
    [companyId, known?.companyDoc, settingsHere],
  );

  const { off } = settings;
  const { sections, kinds } = useMemo(() => ({ sections: STOCK_SECTIONS.filter((section) => !off.includes(section)), kinds: STOCK_KINDS.filter((kind) => !off.includes(kind)) }), [off]);
  const hardwareFor = useMemo(() => hardwareFinder(known?.companyDoc?.hardwareSettings), [known?.companyDoc]);
  const data = useMemo(() => {
    if (!allData) return null;
    const items = off.length ? allData.items.filter((item) => !off.includes(item.kind)) : allData.items;
    return { ...allData, items: items.map((item) => fromCompanySettings(item, hardwareFor)), offcuts: off.includes("offcuts") ? [] : allData.offcuts };
  }, [allData, hardwareFor, off]);

  // The jobs that still need stock — the ones furthest along first, as they get first pick of it. One this person can't
  // see still counts (without its name), or the sums would be wrong for them. The rest are finished, or gone.
  const { inputs, finished } = useMemo(() => {
    const inputs: StockJobInput[] = [];
    const finished: string[] = [];
    if (!known || !jobDocList) return { inputs, finished };
    const byId = new Map(known.projects.map((project) => [project.id, project]));
    const isCompleted = completedStatusMatcher(known.companyDoc?.projectStatuses);
    const place = new Map<string, number>();
    for (const whole of jobDocList) {
      const doc = jobNeedsKept(whole, off);
      const project = byId.get(doc.projectId);
      if (!project) {
        if (seesAllJobs) {
          // (Only when the list really came: an empty one is as likely to be no signal.)
          if (known.projects.length) finished.push(doc.projectId);
          continue;
        }
        inputs.push({ doc, name: "Another job", stage: "", color: "#64748B" });
        place.set(doc.projectId, -1);
        continue;
      }
      if (project.isArchived || isCompleted(project.statusLabel)) {
        finished.push(doc.projectId);
        continue;
      }
      // (All it needs is of a kind that isn't kept.)
      if (doc !== whole && !stockJobNeeds(doc).length && stockJobNeeds(whole).length) continue;
      const at = statusRows.findIndex((row) => row.name.toLowerCase() === String(project.statusLabel || "").toLowerCase());
      const subs = statusRows[at]?.subStages ?? [];
      const subAt = subs.findIndex((sub) => sub.name.toLowerCase() === String(project.dashboardSubStageId || "").toLowerCase());
      inputs.push({
        doc,
        name: project.name || "Untitled project",
        stage: subs[subAt]?.name || project.statusLabel || "",
        color: subs[subAt]?.color || statusRows[at]?.color || "#64748B",
      });
      place.set(doc.projectId, at * 1000 + subAt);
    }
    inputs.sort((a, b) => (place.get(b.doc.projectId) ?? 0) - (place.get(a.doc.projectId) ?? 0) || a.name.localeCompare(b.name));
    return { inputs, finished };
  }, [jobDocList, known, off, seesAllJobs, statusRows]);

  const picture = useMemo(() => stockPicture(data?.items ?? [], inputs), [data, inputs]);
  const toOrder = useMemo(() => (data?.items ?? []).filter((item) => isToOrder(item, lookOf(picture.looks, item))), [data, picture]);
  const usedCodes = useMemo(() => new Set([...(allData?.items ?? []).map((item) => item.code), ...(allData?.offcuts ?? []).map((offcut) => offcut.code)]), [allData]);
  const racks = useMemo(() => fitRacks(settings.racks, (allData?.items ?? []).filter((item) => item.kind === "tape").map((item) => item.code)), [allData, settings.racks]);
  const rackLayout = useMemo(() => layoutRacks(racks), [racks]);
  const colourOf = useMemo(() => stockColours(allData?.items ?? []), [allData]);
  const jobDocs = useMemo(() => new Map((jobDocList ?? []).map((doc) => [doc.projectId, doc])), [jobDocList]);

  const ready = Boolean(data && jobDocList && known);
  // The sidebar's count, kept right by whoever has the page open and sees everything.
  const orderCount = toOrder.length;
  const savedCount = data?.savedToOrder ?? 0;
  useEffect(() => {
    if (!ready || !canEdit || !seesAllJobs || orderCount === savedCount) return;
    const timer = window.setTimeout(() => void saveStockSummary(companyId, orderCount), 1200);
    return () => window.clearTimeout(timer);
  }, [canEdit, companyId, orderCount, ready, savedCount, seesAllJobs]);
  // Finished jobs: nothing's needed for them any more.
  const finishedKey = finished.join(",");
  useEffect(() => {
    if (!ready || !canEdit || !finishedKey) return;
    const timer = window.setTimeout(() => void closeStockJobs(companyId, finishedKey.split(",")), 1500);
    return () => window.clearTimeout(timer);
  }, [canEdit, companyId, finishedKey, ready]);

  const saveSettings = useCallback(
    async (patch: Partial<StockSettings>) => {
      setSettingsHere({ companyId, settings: { ...settings, ...patch } });
      return saveCompanyDocPatch(companyId, { stockSettings: patch });
    },
    [companyId, settings],
  );
  const info = useCallback((section: StockSection) => sectionInfo(settings, section), [settings]);
  const retry = useCallback(() => {
    setFailed(null);
    setLoadKey((value) => value + 1);
  }, []);

  const problem = failed?.key === key ? failed : null;
  return {
    status: problem ? (problem.off ? "off" : "error") : ready ? "ready" : "loading",
    items: data?.items ?? EMPTY_ITEMS,
    offcuts: data?.offcuts ?? EMPTY_OFFCUTS,
    looks: picture.looks,
    jobs: picture.jobs,
    jobDocs,
    toOrder,
    usedCodes,
    settings,
    sections,
    kinds,
    racks,
    rackLayout,
    colourOf,
    hardwareFor,
    info,
    statusRows,
    companyDoc: known?.companyDoc ?? null,
    saveSettings,
    retry,
  };
}
const EMPTY_ITEMS: StockItem[] = [];
const EMPTY_OFFCUTS: StockOffcut[] = [];
