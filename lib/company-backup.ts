// A company's backup (components/company-backup-modal.tsx): everything its people have put into CutSmart, in one .zip,
// in folders laid out as the app is —
//
//   Company Settings/   every setting (the company's own record), Staff/ (the memberships)
//   Contacts/           contacts.json (in full) and contacts.csv (a spreadsheet)
//   Leads/              leads.json and leads.csv
//   Calendar/Events/    events.json and events.csv
//   Projects/<name>/    project.json (its details, settings, materials and order lists), then
//                         Design/Initial Measure, Materials, Quote (and its Versions), Specifications (and its Versions),
//                         Upgrades; Production/Cutlist, Hardware, Checklists; Planning/Drawing; Photos and files
//   Small Jobs/<name>/  the same, for small jobs
//   Archive/<name>/     the same, for archived projects
//   Reports/            the completed-projects record and each year's figures
//
// with which of those go in picked in the pop-up (BACKUP_SECTIONS). The .json files are each thing exactly as it's kept
// (dates as ISO text); the .csv ones open in Excel. Photos and files (a section of their own, as they can be big) go
// beside what they belong to; any that couldn't be fetched are listed with their links instead. Not in it: deleted
// projects, people's own settings, notifications, automation run logs and join codes. Read here, in the browser, as
// its owner or an admin sees it (the database's company-member rules), and packed here too.

import { db, storage } from "@/lib/firebase";
import { collection, doc, getDoc, getDocs } from "@/lib/firestore-client";
import { getBlob, ref as storageRef } from "firebase/storage";
import { PROJECT_COLLECTIONS } from "@/lib/company-backup-parts";
import { ORDER_LIST_FIELD } from "@/lib/firestore-data";

export type BackupSectionKey = "settings" | "contacts" | "leads" | "calendar" | "projects" | "archive" | "stock" | "reports" | "files";
export type BackupSelections = Record<BackupSectionKey, boolean>;

export const BACKUP_SECTIONS: ReadonlyArray<{ key: BackupSectionKey; label: string; description: string }> = [
  { key: "settings", label: "Company settings and staff", description: "Every setting in Company Settings, and your staff and their roles." },
  { key: "contacts", label: "Contacts", description: "Every contact — in full, and as a spreadsheet." },
  { key: "leads", label: "Leads", description: "Every lead and its notes — in full, and as a spreadsheet." },
  { key: "calendar", label: "Calendar", description: "Every calendar event — in full, and as a spreadsheet." },
  {
    key: "projects",
    label: "Projects and small jobs",
    description: "A folder each: its details, Initial Measure, Materials, Quote, Specifications, Upgrades, cutlist, order, checklists and drawing.",
  },
  { key: "archive", label: "Archived projects", description: "Archived projects, in the same folders as the rest." },
  { key: "stock", label: "Stock", description: "Everything in stock and every change to it — in full, and as spreadsheets." },
  { key: "reports", label: "Reports", description: "The completed-projects record and each year's figures." },
  {
    key: "files",
    label: "Photos and files",
    description: "The photos and documents themselves, beside what they belong to. Can make the backup much bigger.",
  },
];

export const DEFAULT_BACKUP_SELECTIONS: BackupSelections = {
  settings: true,
  contacts: true,
  leads: true,
  calendar: true,
  projects: true,
  archive: true,
  stock: true,
  reports: true,
  files: true,
};

export type BackupProgress = { step: string; done: number; total: number };
export type BackupResult = { blob: Blob; fileName: string; counts: Record<string, number>; missedFiles: number };

type Row = { id: string; data: Record<string, unknown> };
type ProjectParts = Partial<Record<(typeof PROJECT_COLLECTIONS)[number], Row[]>>;

// Where a backup's read from: the database, as someone in the company — or CutSmart's back end, for an admin who isn't
// (lib/admin-backup.ts).
export type BackupReader = {
  company: () => Promise<Record<string, unknown>>;
  // Everything in one of the company's collections ("leads", "companyStats/2026/projectContributions").
  rows: (path: string) => Promise<Row[]>;
  // Everything kept under a project.
  project: (projectId: string) => Promise<ProjectParts>;
  file: (key: string, source: string) => Promise<Blob>;
};

// ---- Reading.

// A database value as plain JSON: timestamps as ISO text, references as their path, the rest as it is.
function plain(value: unknown): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === "object") {
    const v = value as { toDate?: () => Date; path?: string };
    if (typeof v.toDate === "function") {
      try {
        return v.toDate().toISOString();
      } catch {
        return null;
      }
    }
    if (typeof v.path === "string" && "firestore" in (value as object)) return v.path;
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) out[key] = plain(inner);
    return out;
  }
  return value;
}

async function readCollection(path: string): Promise<Row[]> {
  if (!db) return [];
  try {
    const snap = await getDocs(collection(db, path));
    return snap.docs
      // (A list's own bookkeeping — its "__meta" — isn't one of its things.)
      .filter((d) => !d.id.startsWith("__"))
      .map((d) => ({ id: d.id, data: (plain(d.data()) ?? {}) as Record<string, unknown> }));
  } catch {
    // Not readable (or not there): left out.
    return [];
  }
}

function memberReader(companyId: string): BackupReader {
  const at = `companies/${companyId}`;
  return {
    company: async () => {
      const snap = db ? await getDoc(doc(db, "companies", companyId)) : null;
      return (snap?.exists() ? plain(snap.data()) : {}) as Record<string, unknown>;
    },
    rows: (path) => readCollection(`${at}/${path}`),
    project: async (projectId) => {
      const parts: ProjectParts = {};
      for (const name of PROJECT_COLLECTIONS) parts[name] = await readCollection(`${at}/jobs/${projectId}/${name}`);
      return parts;
    },
    file: (_, source) => {
      if (!storage) throw new Error("no-storage");
      return getBlob(storageRef(storage, source));
    },
  };
}

// ---- Names.

// A file or folder name that's safe everywhere (no slashes, colons…), not too long.
function safeName(raw: unknown, fallback: string): string {
  const cleaned = String(raw ?? "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80)
    .trim();
  return cleaned || fallback;
}

// Names kept different within the same folder: "Smith Kitchen", "Smith Kitchen (2)".
function nameKeeper() {
  const taken = new Map<string, Set<string>>();
  return (parent: string, name: string): string => {
    const used = taken.get(parent) ?? new Set<string>();
    taken.set(parent, used);
    const dot = name.lastIndexOf(".");
    const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${stem} (${n})${ext}`;
    used.add(candidate.toLowerCase());
    return candidate;
  };
}

// ---- Spreadsheets.

const CSV_CELL_MOST = 32000;
const EMBEDDED_FILE = /^data:[^;,]+;base64,/i;

// A time kept as milliseconds (an event's startMs): as a date and time on this device's clock, "2026-12-01 09:00".
function msAsDateTime(value: number): string {
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// A row as columns: nested objects as "outer.inner" (two levels), lists of plain values joined with "; " — lists of
// objects and anything deeper are in the .json beside it. The app's own bookkeeping (keys starting "__") isn't shown.
function flattenRow(value: unknown, prefix = "", out: Record<string, string> = {}, depth = 0): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    const column = prefix ? `${prefix}.${key}` : key;
    if (key.startsWith("__") || inner === null || inner === undefined || inner === "") continue;
    if (typeof inner === "number" && /Ms$/.test(key) && inner > 1e11 && inner < 1e14) {
      out[column] = msAsDateTime(inner);
      continue;
    }
    if (Array.isArray(inner)) {
      if (inner.every((item) => item === null || ["string", "number", "boolean"].includes(typeof item))) {
        out[column] = inner.filter((item) => item !== null && item !== "").join("; ");
      }
      continue;
    }
    if (typeof inner === "object") {
      if (depth < 1) flattenRow(inner, column, out, depth + 1);
      continue;
    }
    out[column] = String(inner);
  }
  return out;
}

function csvCell(text: string): string {
  const value = EMBEDDED_FILE.test(text) ? "(picture)" : text.length > CSV_CELL_MOST ? `${text.slice(0, CSV_CELL_MOST)}…` : text;
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

// Rows as a spreadsheet: the columns everyone knows first (`first`, whatever their capitals — a cutlist's are "Height",
// "Width"…), then the rest in order. Marked as UTF-8 for Excel.
function toCsv(rows: Array<Record<string, unknown>>, first: string[] = []): string {
  const flat = rows.map((row) => flattenRow(row));
  const seen = new Set<string>();
  flat.forEach((row) => Object.keys(row).forEach((key) => seen.add(key)));
  const leading = first.flatMap((wanted) => [...seen].filter((key) => key.toLowerCase() === wanted.toLowerCase()));
  const columns = [...leading, ...[...seen].filter((key) => !leading.includes(key)).sort((a, b) => a.localeCompare(b))];
  if (!columns.length) return "";
  const lines = [columns.map(csvCell).join(","), ...flat.map((row) => columns.map((key) => csvCell(row[key] ?? "")).join(","))];
  return `﻿${lines.join("\r\n")}\r\n`;
}

const CUTLIST_COLUMNS = ["room", "partType", "name", "board", "height", "width", "depth", "quantity", "clashing", "information", "grain", "grainValue"];
const PERSON_COLUMNS = ["name", "firstName", "lastName", "displayName", "email", "phone", "mobile", "address", "status", "category", "source", "message", "createdAtIso", "id"];
const STOCK_COLUMNS = ["category", "code", "name", "thickness", "finish", "sheetSize", "tapeThickness", "tapeWidth", "brand", "pack", "qty", "min", "onTheWay", "supplier", "orderCode", "id"];
const STOCK_HISTORY_COLUMNS = ["at", "who", "what", "by", "unit", "code", "name", "why", "itemId", "id"];
const EVENT_COLUMNS = ["title", "startMs", "endMs", "allDay", "projectName", "location", "notes", "categoryId", "id"];

const json = (value: unknown) => JSON.stringify(value, null, 2);

// ---- Photos and files.

const STORAGE_URL = /^https?:\/\/(firebasestorage\.googleapis\.com|storage\.googleapis\.com)\//i;
const STORAGE_PATH = /^\/?companies\/.+\.[a-z0-9]{2,5}$/i;

// Where a file is kept (one key, however it's been written — a download link with any token, a gs:// address, a path).
function storageKeyOf(text: string): string {
  const fromLink = /\/o\/([^?#]+)/.exec(text);
  if (fromLink) {
    try {
      return decodeURIComponent(fromLink[1]);
    } catch {
      return fromLink[1];
    }
  }
  if (text.startsWith("gs://")) return text.replace(/^gs:\/\/[^/]+\//, "");
  if (STORAGE_URL.test(text)) return text.replace(STORAGE_URL, "").replace(/^[^/]+\//, "").split("?")[0];
  return text.replace(/^\/+/, "");
}

// Every photo or file anything here points at, however deep.
function collectFileRefs(value: unknown, found: Map<string, string>): void {
  if (typeof value === "string") {
    if (STORAGE_URL.test(value) || value.startsWith("gs://") || STORAGE_PATH.test(value)) {
      const key = storageKeyOf(value);
      if (key && !found.has(key)) found.set(key, value);
    }
    return;
  }
  if (Array.isArray(value)) value.forEach((item) => collectFileRefs(item, found));
  else if (value && typeof value === "object") Object.values(value).forEach((item) => collectFileRefs(item, found));
}

type FileJob = { folder: string; key: string; source: string };

const FILE_FETCHES_AT_ONCE = 4;

// ---- The backup.

export async function buildCompanyBackup(
  companyId: string,
  companyName: string,
  madeBy: string,
  selections: BackupSelections,
  onProgress?: (progress: BackupProgress) => void,
  reader?: BackupReader,
): Promise<BackupResult> {
  const cid = String(companyId || "").trim();
  if ((!db && !reader) || !cid) throw new Error("No company");
  const from = reader ?? memberReader(cid);
  const report = (step: string, done = 0, total = 0) => onProgress?.({ step, done, total });
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  const now = new Date();
  const dateText = now.toISOString().slice(0, 10);

  report("Company settings");
  const company = await from.company();
  const name = String(company.name || company.companyName || companyName || "").trim();
  const rootName = safeName(`CutSmart backup - ${name || "company"} - ${dateText}`, `CutSmart backup - ${dateText}`);
  const unique = nameKeeper();
  const counts: Record<string, number> = {};
  const fileJobs: FileJob[] = [];
  const wantFiles = selections.files;

  // A file at a path under the backup's own folder (path parts each made safe).
  const put = (parts: string[], name: string, content: string | Blob, binary = false) => {
    const folder = [rootName, ...parts].join("/");
    const fileName = unique(folder, safeName(name, "file"));
    zip.file(`${folder}/${fileName}`, content, binary ? { binary: true, compression: "STORE" } : undefined);
  };
  // A folder's name under its parent, kept different from its neighbours'.
  const folderName = (parent: string[], raw: unknown, fallback: string) => unique([rootName, ...parent].join("/") + "/", safeName(raw, fallback));
  // What a folder's things point at, to fetch into its "Photos and files" (or the folder given).
  const queuedFiles = new Set<string>();
  const queueFiles = (folder: string[], value: unknown) => {
    if (!wantFiles) return;
    const found = new Map<string, string>();
    collectFileRefs(value, found);
    const folderPath = folder.join("/");
    for (const [key, source] of found) {
      if (queuedFiles.has(`${folderPath}|${key}`)) continue;
      queuedFiles.add(`${folderPath}|${key}`);
      fileJobs.push({ folder: folderPath, key, source });
    }
  };

  if (selections.settings) {
    put(["Company Settings"], "company-settings.json", json(company));
    queueFiles(["Company Settings", "Files"], company);
    report("Staff");
    const staff = await from.rows("memberships");
    counts.staff = staff.length;
    put(["Company Settings", "Staff"], "staff.json", json(staff.map((row) => ({ id: row.id, ...row.data }))));
    const staffCsv = toCsv(staff.map((row) => ({ id: row.id, ...row.data })), PERSON_COLUMNS);
    if (staffCsv) put(["Company Settings", "Staff"], "staff.csv", staffCsv);
  }

  // A list of people or things: its .json, its spreadsheet, and their photos and files, a folder each.
  const writeList = async (section: string[], collectionName: string, base: string, columns: string[], countKey: string, nameOf: (data: Record<string, unknown>) => unknown) => {
    report(section[section.length - 1]);
    const rows = await from.rows(collectionName);
    counts[countKey] = rows.length;
    const items = rows.map((row) => ({ id: row.id, ...row.data }));
    put(section, `${base}.json`, json(items));
    const csv = toCsv(items, columns);
    if (csv) put(section, `${base}.csv`, csv);
    for (const row of rows) queueFiles([...section, "Photos and files", folderName([...section, "Photos and files"], nameOf(row.data), row.id)], row.data);
  };
  const personName = (data: Record<string, unknown>) =>
    data.name || data.displayName || [data.firstName, data.lastName].filter(Boolean).join(" ") || data.clientName || data.title;

  if (selections.contacts) await writeList(["Contacts"], "clients", "contacts", PERSON_COLUMNS, "contacts", personName);
  if (selections.leads) await writeList(["Leads"], "leads", "leads", PERSON_COLUMNS, "leads", personName);
  if (selections.calendar) await writeList(["Calendar", "Events"], "calendarEvents", "events", EVENT_COLUMNS, "events", (data) => data.title);

  if (selections.projects || selections.archive) {
    report("Projects");
    const projects = (await from.rows("jobs")).filter((row) => row.data.isDeleted !== true);
    const included = projects.filter((row) => (row.data.isArchived === true ? selections.archive : selections.projects));
    counts.projects = 0;
    counts.smallJobs = 0;
    counts.archived = 0;
    for (let index = 0; index < included.length; index += 1) {
      const project = included[index];
      report("Projects", index, included.length);
      const archived = project.data.isArchived === true;
      const small = project.data.isSmallJob === true;
      const top = archived ? "Archive" : small ? "Small Jobs" : "Projects";
      counts[archived ? "archived" : small ? "smallJobs" : "projects"] += 1;
      const folder = [top, folderName([top], project.data.name, small ? "Untitled small job" : "Untitled project")];
      await writeProject(await from.project(project.id), folder, project, put, queueFiles);
    }
    report("Projects", included.length, included.length);
  }

  if (selections.stock) {
    report("Stock");
    const kept = await from.rows("stock");
    const items = kept.flatMap((row) =>
      Object.entries((row.data.items && typeof row.data.items === "object" ? row.data.items : {}) as Record<string, Record<string, unknown>>).map(([id, item]) => ({
        id,
        category: row.id,
        ...item,
      })),
    );
    counts.stock = items.length;
    put(["Stock"], "stock.json", json(items));
    // (The photos its colours are from.)
    queueFiles(["Stock", "Colours"], items);
    const stockCsv = toCsv(items, STOCK_COLUMNS);
    if (stockCsv) put(["Stock"], "stock.csv", stockCsv);
    const jobs = await from.rows("stockJobs");
    put(["Stock"], "jobs.json", json(jobs.map((row) => ({ id: row.id, ...row.data }))));
    const changes = (await from.rows("stockHistory"))
      .map((row): Record<string, unknown> => ({ id: row.id, ...row.data, at: new Date(Number(row.data.atMs) || 0).toISOString() }))
      .sort((a, b) => (Number(b.atMs) || 0) - (Number(a.atMs) || 0));
    put(["Stock"], "history.json", json(changes));
    const historyCsv = toCsv(changes, STOCK_HISTORY_COLUMNS);
    if (historyCsv) put(["Stock"], "history.csv", historyCsv);
  }

  if (selections.reports) {
    report("Reports");
    const completed = await from.rows("completedProjects");
    put(["Reports"], "completed-projects.json", json(completed.map((row) => ({ id: row.id, ...row.data }))));
    const years = await from.rows("companyStats");
    const withProjects = [];
    for (const year of years) {
      const contributions = await from.rows(`companyStats/${year.id}/projectContributions`);
      withProjects.push({ year: year.id, ...year.data, projectContributions: contributions.map((row) => ({ id: row.id, ...row.data })) });
    }
    put(["Reports"], "yearly-figures.json", json(withProjects));
  }

  // The photos and files themselves, a few at a time — any that won't come, listed with their links.
  const missed: FileJob[] = [];
  if (fileJobs.length) {
    let done = 0;
    report("Photos and files", 0, fileJobs.length);
    const queue = [...fileJobs];
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        try {
          const blob = await from.file(job.key, job.source);
          const name = job.key.split("/").pop() || "file";
          put(job.folder.split("/"), name, blob, true);
        } catch {
          missed.push(job);
        }
        done += 1;
        report("Photos and files", done, fileJobs.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(FILE_FETCHES_AT_ONCE, fileJobs.length) }, worker));
    counts.files = fileJobs.length - missed.length;
  }
  if (missed.length) {
    put(
      [],
      "Photos and files not downloaded.txt",
      [
        "These couldn't be downloaded into the backup (no connection, or no longer there). Each is listed with where it",
        "belongs in the backup and its link.",
        "",
        ...missed.map((job) => `${job.folder}\n  ${job.source}`),
        "",
      ].join("\r\n"),
    );
  }

  put([], "Read me.txt", readMe(name, madeBy, now, selections, counts, missed.length));

  report("Packing", 0, 100);
  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } }, (meta) =>
    report("Packing", Math.round(meta.percent), 100),
  );
  return { blob, fileName: `${rootName}.zip`, counts, missedFiles: missed.length };
}

// A project's folder: its own record, then what's kept under it, each where it is in the project.
async function writeProject(
  under: ProjectParts,
  folder: string[],
  project: Row,
  put: (parts: string[], name: string, content: string | Blob, binary?: boolean) => void,
  queueFiles: (folder: string[], value: unknown) => void,
) {
  const data = project.data;

  put(folder, "project.json", json({ id: project.id, ...data }));

  // Design.
  const design = [...folder, "Design"];
  for (const row of under.cutlistData ?? []) {
    const rows = Array.isArray(row.data.rows) ? (row.data.rows as Array<Record<string, unknown>>) : [];
    const [place, file] =
      row.id === "initialMeasure"
        ? [[...design, "Initial Measure"], "initial-measure"]
        : row.id === "production"
          ? [[...folder, "Production", "Cutlist"], "cutlist"]
          : [[...folder, "Production", "Cutlist"], row.id];
    put(place, `${file}.json`, json(row.data));
    const csv = toCsv(rows, CUTLIST_COLUMNS);
    if (csv) put(place, `${file}.csv`, csv);
  }
  if (data.sales && typeof data.sales === "object") put([...design, "Materials"], "materials.json", json(data.sales));
  for (const row of under.salesGrids ?? []) {
    const place = row.id === "specifications" ? "Specifications" : row.id === "quote" ? "Quote" : row.id;
    put([...design, place], `${place.toLowerCase()}.json`, json(row.data));
  }
  const writeVersions = (rows: Row[], place: string) => {
    for (const row of rows) {
      const saved = String(row.data.savedAtIso || row.data.createdAtIso || "");
      const when = saved ? saved.slice(0, 16).replace("T", " ").replace(":", "-") : row.id;
      const marks = [row.data.sentToClient ? "sent" : "", row.data.acceptedAtIso ? "accepted" : "", row.data.declinedAtIso ? "declined" : ""].filter(Boolean);
      put([...design, place, "Versions"], `${when}${marks.length ? ` (${marks.join(", ")})` : ""}.json`, json({ id: row.id, ...row.data }));
    }
  };
  writeVersions(under.quoteGridVersions ?? [], "Quote");
  writeVersions(under.specificationsVersions ?? [], "Specifications");
  for (const row of under.productComparisons ?? []) {
    put([...design, "Upgrades"], `${safeName(row.data.name || row.data.title, row.id)}.json`, json({ id: row.id, ...row.data }));
  }

  // Production.
  const settings = (data.projectSettings && typeof data.projectSettings === "object" ? data.projectSettings : {}) as Record<string, unknown>;
  const order = Object.fromEntries(
    Object.values(ORDER_LIST_FIELD)
      .filter((field) => settings[field] !== undefined && settings[field] !== null)
      .map((field) => [field, settings[field]]),
  );
  if (Object.keys(order).length) put([...folder, "Production", "Hardware"], "hardware.json", json(order));
  for (const row of under.checklists ?? []) {
    put([...folder, "Production", "Checklists"], `${safeName(row.data.title || row.data.name, row.id)}.json`, json({ id: row.id, ...row.data }));
  }

  // Planning.
  for (const row of under.drawings ?? []) put([...folder, "Planning", "Drawing"], `${row.id}.json`, json(row.data));

  // Photos and files: their lists, and (if wanted) the files themselves — anything anywhere in the project points at.
  const media = [...folder, "Photos and files"];
  for (const row of under.projectMedia ?? []) {
    put(media, `${row.id === "images" ? "photos" : row.id}.json`, json(row.data));
  }
  queueFiles(media, [data, ...Object.values(under).flatMap((rows) => (rows ?? []).map((row) => row.data))]);
}

function readMe(
  companyName: string,
  madeBy: string,
  now: Date,
  selections: BackupSelections,
  counts: Record<string, number>,
  missedFiles: number,
): string {
  const n = (key: string, one: string, many: string) => {
    const count = counts[key] ?? 0;
    return `${count} ${count === 1 ? one : many}`;
  };
  // (null: a section left out — no line, and no gap where it would have been.)
  const lines: Array<string | null> = [
    "CutSmart backup",
    "",
    `Company: ${companyName || "-"}`,
    `Made: ${now.toLocaleString()}${madeBy ? `, by ${madeBy}` : ""}`,
    "",
    "What's in it:",
    selections.settings ? `  Company Settings - every setting, and ${n("staff", "staff member", "staff")} (Staff)` : null,
    selections.contacts ? `  Contacts - ${n("contacts", "contact", "contacts")}` : null,
    selections.leads ? `  Leads - ${n("leads", "lead", "leads")}` : null,
    selections.calendar ? `  Calendar - ${n("events", "event", "events")}` : null,
    selections.projects ? `  Projects - ${n("projects", "project", "projects")}, and ${n("smallJobs", "small job", "small jobs")} (Small Jobs)` : null,
    selections.archive ? `  Archive - ${n("archived", "archived project", "archived projects")}` : null,
    selections.stock ? `  Stock - ${n("stock", "line", "lines")}, and every change` : null,
    selections.reports ? "  Reports - the completed-projects record and each year's figures" : null,
    selections.files ? `  Photos and files - ${n("files", "file", "files")}, beside what each belongs to` : null,
    missedFiles ? `  (${missedFiles} couldn't be downloaded - see "Photos and files not downloaded.txt")` : null,
    "",
    "Each project's folder follows the project: Design (Initial Measure, Materials, Quote, Specifications, Upgrades),",
    "Production (Cutlist, Hardware, Checklists), Planning (Drawing) and Photos and files. project.json has the rest of it:",
    "its details, client, notes, settings and order lists.",
    "",
    "The .json files are everything exactly as CutSmart keeps it (dates as ISO text). The .csv files open in Excel,",
    "Numbers or Google Sheets.",
    "",
    "Keep it somewhere safe - it has your clients' details in it.",
    "",
  ];
  return lines.filter((line): line is string => line !== null).join("\r\n");
}

// The backup, saved as a file.
export function saveBackupFile(result: BackupResult): void {
  const url = URL.createObjectURL(result.blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = result.fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
