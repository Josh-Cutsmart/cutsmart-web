// Stock (the sidebar's Stock page): what the workshop keeps — boards, edge tape, hardware and misc, each in its own place
// with a short code on a sticker (A1 on the tape rack, R3 on the board rack…) — and offcuts. This file is the rules and
// the sums, shared by the app and the server; lib/stock-data.ts reads and saves it, lib/stock-settings.ts is how the company
// has it set up.
//
// Where it's kept, under the company:
//   stock/{boards|tape|hardware|misc|offcuts}   one doc each, `items` a map by id (so the whole page is a handful of reads)
//   stock/summary                                how many lines are waiting to be ordered (the sidebar's red count)
//   stockJobs/{projectId}                        what a job needs, worked out by its Production page, and what's been taken for it
//   stockHistory/{itemId_…}                      every change, added to and never edited
//
// Edge tape is counted in metres, as a job needs it, and each size of a colour is a line of its own — in the same slot as the
// colour's other sizes, or another (lib/stock-slots.ts); everything else is counted in ones.

export const STOCK_KINDS = ["boards", "tape", "hardware", "misc"] as const;
export type StockKind = (typeof STOCK_KINDS)[number];
export const STOCK_SECTIONS = ["boards", "tape", "hardware", "misc", "offcuts"] as const;
export type StockSection = (typeof STOCK_SECTIONS)[number];

export type StockSectionInfo = {
  label: string;
  // "Add a board"
  addLabel: string;
  one: string;
  color: string;
  // The colour of words and numbers on it.
  onColor: string;
  // What its place is called ("Slot A1").
  place: string;
  // The quantity column's heading.
  qtyLabel: string;
  // What its codes start with (tape's go by the racks instead: A1, A2… — lib/stock-racks.ts). Its place's name and this can be
  // changed in Company Settings › Stock (lib/stock-settings.ts).
  letter: string;
};

export const STOCK_SECTION_INFO: Record<StockSection, StockSectionInfo> = {
  boards: { label: "Boards", addLabel: "Add a board", one: "board", color: "#2F7BFF", onColor: "#FFFFFF", place: "Rack", qtyLabel: "Sheets", letter: "R" },
  tape: { label: "Edge tape", addLabel: "Add an edge tape", one: "edge tape", color: "#7C6CF0", onColor: "#FFFFFF", place: "Slot", qtyLabel: "Metres", letter: "A" },
  hardware: { label: "Hardware", addLabel: "Add an item", one: "item", color: "#5F7C9C", onColor: "#FFFFFF", place: "Bin", qtyLabel: "In stock", letter: "HA" },
  misc: { label: "Misc", addLabel: "Add an item", one: "item", color: "#22A35A", onColor: "#111111", place: "Shelf", qtyLabel: "In stock", letter: "S" },
  offcuts: { label: "Offcuts", addLabel: "Add an offcut", one: "offcut", color: "#E8721C", onColor: "#FFFFFF", place: "Offcut", qtyLabel: "Pieces", letter: "OC" },
};

export type StockItem = {
  id: string;
  kind: StockKind;
  code: string;
  name: string;
  // Boards (mm, as typed) and edge tape.
  thickness: string;
  finish: string;
  sheetSize: string;
  tapeThickness: string;
  tapeWidth: string;
  brand: string;
  // What it comes in ("Box of 500").
  pack: string;
  orderCode: string;
  supplier: string;
  notes: string;
  // How many there are — metres of tape — how many to keep, and how many are ordered.
  qty: number;
  min: number;
  onTheWay: number;
  // Marked as running low, and by whom.
  lowBy: string;
  // How many to order, when it's been typed in on the order list — and, taken off the list, how many it wanted then (it
  // comes back when it wants more than that).
  orderQty: number | null;
  orderSkip: number | null;
  // What jobs call it (StockNeed.key), linked by hand.
  links: string[];
  // Its colour, picked: a hex code, or one of the looks it can guess ("like:oak"). And a photo of it, when it has one (its
  // swatch is then that photo's colour). None: the colour of another of the same name, or a guess from its name (stockColours).
  swatch: string;
  swatchImage: string;
  createdAtIso: string;
};

export type StockOffcut = {
  id: string;
  code: string;
  name: string;
  thickness: string;
  finish: string;
  lengthMm: number;
  widthMm: number;
  from: string;
  addedAtIso: string;
};

const str = (value: unknown) => String(value ?? "").trim();
const num = (value: unknown): number => {
  const n = typeof value === "number" ? value : Number.parseFloat(String(value ?? "").replace(/,/g, "."));
  return Number.isFinite(n) ? n : 0;
};
const atLeast0 = (value: unknown) => Math.max(0, num(value));
export const round3 = (n: number) => Math.round(n * 1000) / 1000;
// (Metres of tape are added and taken away in fractions: less than this apart is the same.)
const TINY = 0.001;

// ---- Reading what's saved ----

export function normalizeStockItem(kind: StockKind, id: string, raw: unknown): StockItem | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const name = str(row.name);
  const code = normalizeStockCode(row.code);
  if (!name || !code) return null;
  return {
    id,
    kind,
    code,
    name,
    thickness: str(row.thickness),
    finish: str(row.finish),
    sheetSize: str(row.sheetSize),
    tapeThickness: str(row.tapeThickness),
    tapeWidth: str(row.tapeWidth),
    brand: str(row.brand),
    pack: str(row.pack),
    orderCode: str(row.orderCode),
    supplier: str(row.supplier),
    notes: str(row.notes),
    qty: round3(atLeast0(row.qty)),
    min: round3(atLeast0(row.min)),
    onTheWay: round3(atLeast0(row.onTheWay)),
    lowBy: str(row.lowBy),
    orderQty: row.orderQty === null || row.orderQty === undefined ? null : atLeast0(row.orderQty),
    orderSkip: row.orderSkip === null || row.orderSkip === undefined ? null : atLeast0(row.orderSkip),
    links: Array.isArray(row.links) ? row.links.map(str).filter(Boolean) : [],
    swatch: cleanSwatch(row.swatch),
    swatchImage: cleanSwatchImage(row.swatchImage),
    createdAtIso: str(row.createdAtIso),
  };
}

export function normalizeStockItems(kind: StockKind, raw: unknown): StockItem[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  return Object.entries(raw as Record<string, unknown>)
    .map(([id, item]) => normalizeStockItem(kind, id, item))
    .filter((item): item is StockItem => item !== null)
    // (Sizes in the same slot: narrowest first.)
    .sort((a, b) => compareStockCodes(a.code, b.code) || num(a.tapeWidth) - num(b.tapeWidth) || num(a.tapeThickness) - num(b.tapeThickness));
}

export function normalizeStockOffcuts(raw: unknown): StockOffcut[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const out: StockOffcut[] = [];
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const row = value as Record<string, unknown>;
    const name = str(row.name);
    const code = normalizeStockCode(row.code);
    if (!name || !code) continue;
    out.push({
      id,
      code,
      name,
      thickness: str(row.thickness),
      finish: str(row.finish),
      lengthMm: atLeast0(row.lengthMm),
      widthMm: atLeast0(row.widthMm),
      from: str(row.from),
      addedAtIso: str(row.addedAtIso),
    });
  }
  return out.sort((a, b) => compareStockCodes(a.code, b.code));
}

// ---- Codes ----

export const STOCK_CODE_MAX = 8;

// "a 1" → "A1".
export function normalizeStockCode(raw: unknown): string {
  return String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "")
    .slice(0, STOCK_CODE_MAX);
}

// HA12's letters, and its number ("": it hasn't one).
export function splitStockCode(code: string): { letters: string; number: string } {
  const number = /\d*$/.exec(code)?.[0] ?? "";
  return { letters: code.slice(0, code.length - number.length), number };
}

// A2 before A10, and A before B.
export function compareStockCodes(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}

// Where a sticker's QR code goes, in CutSmart: its code, and which size of tape it's for when it's for just the one (as
// tapeSizeKey has it, lib/stock-slots.ts).
export const stockScanPath = (code: string, size = "") => `/stock?scan=${encodeURIComponent(code)}${size ? `&size=${encodeURIComponent(size)}` : ""}`;
export const scanSize = (value: unknown) => (/^[\d.]*x[\d.]*$/.test(String(value ?? "")) && /\d/.test(String(value)) ? String(value) : "");
// What a scanned QR code (or something typed) says: a sticker's code, from its link or as it is. "" when it isn't one of ours.
export function readStockScan(text: string): { code: string; size: string } {
  const raw = String(text || "").trim();
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      if (/\/stock\/?$/.test(url.pathname)) return { code: normalizeStockCode(url.searchParams.get("scan")), size: scanSize(url.searchParams.get("size")) };
    } catch {
      // (Not an address after all.)
    }
    return { code: "", size: "" };
  }
  return { code: raw.length <= STOCK_CODE_MAX + 4 ? normalizeStockCode(raw) : "", size: "" };
}

// ---- How it's written ----

// To the nearest one, or metre (a bit left still counts as 1, so it never reads as none).
export const wholeNumber = (n: number) => (n > 0 && n < 0.5 ? 1 : Math.round(Math.max(0, n)));
export const stockNumber = (n: number): string => String(wholeNumber(n));

const PACK_UNITS: Record<string, string> = {
  box: "boxes",
  bag: "bags",
  pack: "packs",
  packet: "packets",
  tube: "tubes",
  roll: "rolls",
  pair: "pairs",
  set: "sets",
  bottle: "bottles",
  tin: "tins",
  carton: "cartons",
  sheet: "sheets",
  length: "lengths",
  kit: "kits",
  can: "cans",
  bucket: "buckets",
};

// One of it and many of it ("sheet", "sheets") — "" for something just counted.
export function stockUnits(item: Pick<StockItem, "kind" | "pack">): { one: string; many: string } {
  if (item.kind === "boards") return { one: "sheet", many: "sheets" };
  if (item.kind === "tape") return { one: "m", many: "m" };
  for (const word of item.pack.toLowerCase().split(/[^a-z]+/)) {
    if (PACK_UNITS[word]) return { one: word, many: PACK_UNITS[word] };
  }
  return { one: "", many: "" };
}

// "20 m", "1 sheet", "96".
export function stockAmount(item: Pick<StockItem, "kind" | "pack">, n: number): string {
  const unit = stockUnits(item);
  const text = stockNumber(n);
  return unit.one ? `${text} ${n > 1 ? unit.many : unit.one}` : text;
}

// An amount as jobs need it: "31 m" of tape, or just the number.
export function needAmount(kind: StockKind, n: number): string {
  if (kind === "tape") return `${Math.ceil(n - TINY)} m`;
  return stockNumber(n);
}

// ---- What a job needs ----

export type StockNeed = {
  // The same for the same thing in any job (stockNeedKey), so linking it once links it for all of them.
  key: string;
  kind: StockKind;
  name: string;
  // Sheets, metres, or how many.
  qty: number;
  thickness?: string;
  finish?: string;
  sheetSize?: string;
  // A tape's own size — or, for a board's own (matching) tape, how thick the boards it goes on are.
  tapeThickness?: string;
  tapeWidth?: string;
  forThickness?: string;
  brand?: string;
  code?: string;
  notes?: string;
};
export type StockNeedGroup = "boards" | "tape" | "hardware";
export const STOCK_NEED_GROUPS: readonly StockNeedGroup[] = ["boards", "tape", "hardware"];

export type StockJobDoc = {
  projectId: string;
  needs: Record<StockNeedGroup, StockNeed[]>;
  // By need key, in what the need's counted in (metres for tape).
  taken: Record<string, number>;
  closed: boolean;
};

const plain = (value: unknown) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
// ("18", "18mm" and "18.0" are the same.)
export const stockSizeKey = (value: unknown) => {
  const n = num(value);
  return n > 0 ? String(round3(n)) : "";
};
// ("2440 x 1220" and "1220x2440" are the same.)
export function sheetSizeKey(value: unknown): string {
  const found = String(value ?? "").replace(/,/g, "").match(/\d+(?:\.\d+)?/g) ?? [];
  const sides = found.map(Number).filter((n) => n > 0);
  return sides.length >= 2 ? sides.slice(0, 2).sort((a, b) => b - a).join("x") : "";
}

// A short name for some text, that's always the same for it and safe as a field's name.
function shortHash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

export function stockNeedKey(need: Omit<StockNeed, "key" | "qty">): string {
  const parts =
    need.kind === "boards"
      ? [plain(need.name), stockSizeKey(need.thickness), plain(need.finish), sheetSizeKey(need.sheetSize)]
      : need.kind === "tape"
        ? [plain(need.name), stockSizeKey(need.tapeThickness), stockSizeKey(need.tapeWidth), stockSizeKey(need.forThickness)]
        : need.code
          ? [plain(need.code)]
          : [plain(need.brand), plain(need.name)];
  return `${need.kind[0]}_${shortHash(parts.join("|"))}`;
}

// The same thing twice in a job, added together; nothing left of it, left out. Always in the same order, so the same
// needs are always saved the same.
export function tidyStockNeeds(needs: ReadonlyArray<Omit<StockNeed, "key">>): StockNeed[] {
  const byKey = new Map<string, StockNeed>();
  for (const need of needs) {
    if (!(need.qty > 0) || !str(need.name)) continue;
    const key = stockNeedKey(need);
    const already = byKey.get(key);
    if (already) {
      already.qty = round3(already.qty + need.qty);
      continue;
    }
    const kept: StockNeed = { key, kind: need.kind, name: str(need.name), qty: round3(need.qty) };
    for (const field of ["thickness", "finish", "sheetSize", "tapeThickness", "tapeWidth", "forThickness", "brand", "code", "notes"] as const) {
      const value = str(need[field]);
      if (value) kept[field] = value;
    }
    byKey.set(key, kept);
  }
  return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

function normalizeNeeds(raw: unknown, group: StockNeedGroup): StockNeed[] {
  if (!Array.isArray(raw)) return [];
  const out: StockNeed[] = [];
  for (const value of raw) {
    if (!value || typeof value !== "object") continue;
    const row = value as Record<string, unknown>;
    const key = str(row.key);
    const name = str(row.name);
    const qty = atLeast0(row.qty);
    if (!key || !name || !qty) continue;
    const kind = (STOCK_KINDS as readonly string[]).includes(str(row.kind)) ? (str(row.kind) as StockKind) : group;
    const need: StockNeed = { key, kind, name, qty };
    for (const field of ["thickness", "finish", "sheetSize", "tapeThickness", "tapeWidth", "forThickness", "brand", "code", "notes"] as const) {
      const text = str(row[field]);
      if (text) need[field] = text;
    }
    out.push(need);
  }
  return out;
}

export function normalizeStockJob(projectId: string, raw: unknown): StockJobDoc {
  const row = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const needs = (row.needs && typeof row.needs === "object" ? row.needs : {}) as Record<string, unknown>;
  const taken: Record<string, number> = {};
  if (row.taken && typeof row.taken === "object") {
    for (const [key, value] of Object.entries(row.taken as Record<string, unknown>)) {
      const n = round3(atLeast0(value));
      if (n > 0) taken[key] = n;
    }
  }
  return {
    projectId,
    needs: {
      boards: normalizeNeeds(needs.boards, "boards"),
      tape: normalizeNeeds(needs.tape, "tape"),
      hardware: normalizeNeeds(needs.hardware, "hardware"),
    },
    taken,
    closed: row.closed === true,
  };
}

export const stockJobNeeds = (job: StockJobDoc): StockNeed[] => STOCK_NEED_GROUPS.flatMap((group) => job.needs[group]);

// ---- Which of the stock a need is ----

// Finds the item that answers a need: one linked to it by hand; else hardware by its order code, or by its name (and
// brand, where both have one); a board of the same colour, thickness, finish and sheet size; a tape of the same colour
// and size — for a board's own tape, the narrowest that covers the board. A detail either side doesn't have isn't held
// against it.
export function stockMatcher(items: readonly StockItem[]): (need: StockNeed) => StockItem | null {
  const byLink = new Map<string, StockItem>();
  const byCode = new Map<string, StockItem>();
  const byName = new Map<string, StockItem[]>();
  for (const item of items) {
    for (const link of item.links) if (!byLink.has(link)) byLink.set(link, item);
    const code = plain(item.orderCode);
    if (code && !byCode.has(code)) byCode.set(code, item);
    const name = plain(item.name);
    byName.set(name, [...(byName.get(name) ?? []), item]);
  }
  const fits = (a: string, b: string) => !a || !b || a === b;
  const known = new Map<string, StockItem | null>();
  const find = (need: StockNeed): StockItem | null => {
    const linked = byLink.get(need.key);
    if (linked) return linked;
    const named = byName.get(plain(need.name)) ?? [];
    if (need.kind === "boards") {
      const size = sheetSizeKey(need.sheetSize);
      const same = named.filter(
        (item) =>
          item.kind === "boards" &&
          fits(stockSizeKey(item.thickness), stockSizeKey(need.thickness)) &&
          fits(plain(item.finish), plain(need.finish)) &&
          fits(sheetSizeKey(item.sheetSize), size),
      );
      const score = (item: StockItem) =>
        (sheetSizeKey(item.sheetSize) === size ? 1 : 0) + (stockSizeKey(item.thickness) === stockSizeKey(need.thickness) ? 2 : 0) + (plain(item.finish) === plain(need.finish) ? 1 : 0);
      return same.sort((a, b) => score(b) - score(a))[0] ?? null;
    }
    if (need.kind === "tape") {
      const width = num(need.tapeWidth);
      const covers = num(need.forThickness);
      const same = named.filter((item) => {
        if (item.kind !== "tape" || !fits(stockSizeKey(item.tapeThickness), stockSizeKey(need.tapeThickness))) return false;
        const its = num(item.tapeWidth);
        if (!its) return true;
        return width ? Math.abs(its - width) < TINY : its >= covers;
      });
      return same.sort((a, b) => (num(a.tapeWidth) || 9999) - (num(b.tapeWidth) || 9999))[0] ?? null;
    }
    const code = plain(need.code);
    const coded = code ? byCode.get(code) : undefined;
    if (coded) return coded;
    return (
      named.find(
        (item) =>
          (item.kind === "hardware" || item.kind === "misc") &&
          fits(plain(item.brand), plain(need.brand)) &&
          fits(plain(item.orderCode), code),
      ) ?? null
    );
  };
  return (need) => {
    if (!known.has(need.key)) known.set(need.key, find(need));
    return known.get(need.key) ?? null;
  };
}

// ---- The jobs, against what's there ----

export type StockJobInput = { doc: StockJobDoc; name: string; stage: string; color: string };
export type StockJobLine = {
  // Its item (null: nothing in the stock answers it), and the needs in it — more than one when one item answers several (a
  // tape that goes on two boards).
  item: StockItem | null;
  needs: StockNeed[];
  kind: StockKind;
  // In what the job counts it in.
  qty: number;
  taken: number;
  left: number;
  short: number;
};
export type StockJobView = {
  projectId: string;
  name: string;
  stage: string;
  color: string;
  lines: StockJobLine[];
  short: number;
  unlisted: number;
  allTaken: boolean;
  anyTaken: boolean;
  // Something's there that it could take.
  canTake: boolean;
};

export type StockLook = {
  // What jobs still need of it (metres, for tape), and what's left once they've had it (less than none: short).
  need: number;
  free: number;
  short: boolean;
  low: boolean;
  // How many more it takes to have enough and still keep its Keep at least, past what's on the way.
  suggest: number;
  jobs: Array<{ projectId: string; name: string; color: string; left: number }>;
};

// Each job in turn has first pick of what's on the shelf, so two jobs never count the same drawers.
export function stockPicture(items: readonly StockItem[], jobs: readonly StockJobInput[]): { looks: Map<string, StockLook>; jobs: StockJobView[] } {
  const match = stockMatcher(items);
  const pool = new Map(items.map((item) => [item.id, item.qty]));
  const looks = new Map<string, StockLook>(
    items.map((item) => [item.id, { need: 0, free: item.qty, short: false, low: false, suggest: 0, jobs: [] }]),
  );
  const views = jobs.map((job) => {
    const byItem = new Map<string, StockJobLine>();
    const lines: StockJobLine[] = [];
    for (const need of stockJobNeeds(job.doc)) {
      const item = match(need);
      const taken = Math.min(need.qty, job.doc.taken[need.key] ?? 0);
      const line = item ? byItem.get(item.id) : undefined;
      if (line) {
        line.needs.push(need);
        line.qty = round3(line.qty + need.qty);
        line.taken = round3(line.taken + taken);
        continue;
      }
      const added: StockJobLine = { item, needs: [need], kind: item?.kind ?? need.kind, qty: need.qty, taken, left: 0, short: 0 };
      if (item) byItem.set(item.id, added);
      lines.push(added);
    }
    for (const line of lines) {
      line.left = Math.max(0, round3(line.qty - line.taken));
      if (line.left < TINY) line.left = 0;
      if (!line.item || !line.left) continue;
      const there = pool.get(line.item.id) ?? 0;
      const missing = round3(line.left - there);
      line.short = missing > TINY ? missing : 0;
      pool.set(line.item.id, Math.max(0, there - line.left));
      const look = looks.get(line.item.id);
      if (look) {
        look.need += line.left;
        look.jobs.push({ projectId: job.doc.projectId, name: job.name, color: job.color, left: line.left });
      }
    }
    return {
      projectId: job.doc.projectId,
      name: job.name,
      stage: job.stage,
      color: job.color,
      lines,
      short: lines.filter((line) => line.item && line.short > 0).length,
      unlisted: lines.filter((line) => !line.item && line.left > 0).length,
      allTaken: lines.length > 0 && lines.every((line) => line.left === 0),
      anyTaken: lines.some((line) => line.taken > 0),
      canTake: lines.some((line) => line.item && line.left > 0 && line.item.qty > 0),
    };
  });
  for (const item of items) {
    const look = looks.get(item.id) as StockLook;
    look.need = round3(look.need);
    look.free = round3(item.qty - look.need);
    look.short = look.free < -TINY;
    look.low = !look.short && look.free < item.min - TINY;
    look.suggest = Math.max(0, Math.ceil(item.min + look.need - item.qty - item.onTheWay - TINY));
  }
  return { looks, jobs: views };
}

// On the order list: there won't be enough of it (past what's on the way), or someone marked it as running low — unless it's
// been taken off the list, until it needs more than it did then.
export function isToOrder(item: StockItem, look: StockLook): boolean {
  if (item.lowBy) return true;
  if (look.suggest <= 0) return false;
  return item.orderSkip === null || look.suggest > item.orderSkip;
}
// (`lot`: how many metres of tape are ordered at a time — rounded up to that, until it's typed in.)
export const orderAmountFor = (item: StockItem, look: StockLook, lot: number) =>
  item.orderQty ?? (item.kind === "tape" ? Math.ceil(Math.max(1, look.suggest) / lot) * lot : Math.max(1, look.suggest));

// ---- Taking it for a job ----

export type StockTake = {
  item: StockItem;
  // Off the shelf.
  qty: number;
  // For which of the job's needs.
  needs: Array<{ key: string; amount: number }>;
};

// So much of an item, shared out over a job's needs it answers, in order.
export function shareOverNeeds(needs: readonly StockNeed[], taken: Record<string, number>, amount: number): Array<{ key: string; amount: number }> {
  const out: Array<{ key: string; amount: number }> = [];
  let left = amount;
  for (const need of needs) {
    if (left <= TINY) break;
    const wants = Math.max(0, need.qty - (taken[need.key] ?? 0));
    const gets = round3(Math.min(wants, left));
    if (gets <= 0) continue;
    out.push({ key: need.key, amount: gets });
    left -= gets;
  }
  return out;
}

// Everything a job still needs that's there, as much of it as there is (what's short is still needed).
export function planJobTake(items: readonly StockItem[], doc: StockJobDoc): StockTake[] {
  const view = stockPicture(items, [{ doc, name: "", stage: "", color: "" }]).jobs[0];
  const out: StockTake[] = [];
  for (const line of view?.lines ?? []) {
    if (!line.item || !line.left) continue;
    const amount = Math.min(line.left, line.item.qty);
    if (amount <= TINY) continue;
    out.push({ item: line.item, qty: round3(amount), needs: shareOverNeeds(line.needs, doc.taken, amount) });
  }
  return out;
}

// ---- Jobs moving ----

// Where a job's stock is taken by itself: as it gets to this column (null: off — with the button).
export type StockTakeAt = { status: string; subStage: string } | null;

const same = (a: unknown, b: unknown) => str(a).toLowerCase() === str(b).toLowerCase();

// Whether a job moving takes its stock: into the column it's set to — or straight past it, into a completed status (it's
// been made by then, so it's been used).
export function moveTakesStock(
  takeAt: StockTakeAt,
  from: { status: string; subStage: string } | null,
  to: { status: string; subStage: string },
  isCompleted: (status: unknown) => boolean,
): boolean {
  if (!takeAt) return false;
  const isIn = (spot: { status: string; subStage: string }) => same(spot.status, takeAt.status) && (!takeAt.subStage || same(spot.subStage, takeAt.subStage));
  if (isIn(to)) return !from || !isIn(from);
  return isCompleted(to.status) && !(from && isCompleted(from.status));
}

// ---- History ----

export type StockChangeKind =
  | "took"
  | "auto"
  | "added"
  | "arrived"
  | "counted"
  | "ordered"
  | "low"
  | "moved"
  | "new"
  | "changed"
  | "removed"
  | "putback"
  | "undone"
  | "used";
export const STOCK_CHANGE_LABELS: Record<StockChangeKind, string> = {
  took: "Took",
  auto: "Took automatically",
  added: "Added",
  arrived: "Put away",
  counted: "Counted",
  ordered: "Ordered",
  low: "Marked as running low",
  moved: "Moved",
  new: "New",
  changed: "Changed",
  removed: "Removed",
  putback: "Put back",
  undone: "Undone",
  used: "Used",
};

export type StockChange = {
  id: string;
  itemId: string;
  code: string;
  name: string;
  // How it's counted (stockUnits' many — "" for ones).
  unit: string;
  what: StockChangeKind;
  // How many more or less there are for it (0: none).
  by: number;
  // The job, or anything else about it ("Stocktake", "4 on the way").
  why: string;
  who: string;
  whoUid: string;
  whoColor: string;
  atMs: number;
};

const AT_MAX = 9_999_999_999_999;
// A change's id: its item, then newest first — so an item's own history is a run of ids (stockHistoryRange).
export function stockChangeId(itemId: string, atMs: number, tail = Math.random().toString(36).slice(2, 7)): string {
  return `${itemId}_${String(AT_MAX - atMs).padStart(13, "0")}_${tail}`;
}
export const stockHistoryRange = (itemId: string): [string, string] => [`${itemId}_`, `${itemId}_~`];

export function normalizeStockChange(id: string, raw: Record<string, unknown>): StockChange | null {
  const what = str(raw.what) as StockChangeKind;
  if (!STOCK_CHANGE_LABELS[what]) return null;
  return {
    id,
    itemId: str(raw.itemId),
    code: str(raw.code),
    name: str(raw.name),
    unit: str(raw.unit),
    what,
    by: round3(num(raw.by)),
    why: str(raw.why),
    who: str(raw.who),
    whoUid: str(raw.whoUid),
    whoColor: str(raw.whoColor),
    atMs: num(raw.atMs),
  };
}

export function newStockId(): string {
  return `st${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

// ---- Colours ----

// (Wood: its grain along its length, as samples and boards are drawn longest side across. Three sets of fine lines, none quite
// level or evenly apart, so it looks like timber and not stripes.)
const grain = (base: string, dark: string, light: string) =>
  [
    `repeating-linear-gradient(181.2deg, transparent 0 3px, ${dark} 3.4px 4px, transparent 4.6px 7px)`,
    `repeating-linear-gradient(179.4deg, transparent 0 5px, ${light} 6.5px 8px, transparent 9.5px 11px)`,
    `repeating-linear-gradient(180.4deg, transparent 0 13px, ${dark} 15px 16px, transparent 18px 23px)`,
    base,
  ].join(", ");
// (The longest name that's in it wins: "warm white" before "white".)
const SWATCHES: ReadonlyArray<[string, string]> = (
  [
    ["white", "#FCFCFC"],
    ["off white", "#F4F0E6"],
    ["chalk", "#F3F1EA"],
    ["warm white", "#F7EFDF"],
    ["ivory", "#F6EFDC"],
    ["cream", "#F3E8CC"],
    ["black", "#1B1C1F"],
    ["grey", "#9AA1AA"],
    ["gray", "#9AA1AA"],
    ["light grey", "#C9CED4"],
    ["dark grey", "#565D66"],
    ["fog", "#B9BEC4"],
    ["storm", "#737A83"],
    ["slate", "#5C6670"],
    ["charcoal", "#3C4046"],
    ["graphite", "#43474D"],
    ["silver", "#C3C8CE"],
    ["stone", "#B9B1A5"],
    ["concrete", "#A9A9A5"],
    ["taupe", "#8B7D6F"],
    ["mocha", "#7A5F4C"],
    ["chocolate", "#4E362A"],
    ["brown", "#6F4E37"],
    ["sand", "#DCCBB0"],
    ["clay", "#A98672"],
    ["terracotta", "#BF6A4A"],
    ["blush", "#E6C1B8"],
    ["pink", "#E7A9B7"],
    ["red", "#B3312C"],
    ["burgundy", "#6D2230"],
    ["orange", "#DD7A2C"],
    ["yellow", "#EBC443"],
    ["mustard", "#C8962E"],
    ["green", "#4F7D5B"],
    ["sage", "#A3B19B"],
    ["olive", "#767A4B"],
    ["forest", "#2F4F3E"],
    ["teal", "#2B7A78"],
    ["blue", "#3F6FA8"],
    ["navy", "#24365C"],
    ["purple", "#6C4B91"],
    ["mdf", "#C9A57D"],
    ["raw", "#C9A57D"],
    ["ply", "#DDBF91"],
    ["oak", grain("#D9B98A", "#CDA873", "#DFC297")],
    ["dark oak", grain("#8E6B49", "#7C5B3C", "#9A7755")],
    ["walnut", grain("#7A5236", "#68442C", "#87603F")],
    ["ash", grain("#E4D5BB", "#D8C6A6", "#EADFC9")],
    ["dark ash", grain("#6E6258", "#5E534A", "#7A6E63")],
    ["elm", grain("#A98A66", "#987957", "#B59873")],
    ["dark elm", grain("#594636", "#4A392B", "#665241")],
    ["birch", "#ECD9B4"],
    ["beech", "#DEB68C"],
    ["maple", "#E7C9A0"],
    ["pine", "#E5C28E"],
    ["rimu", grain("#A9643A", "#96552F", "#B57246")],
    ["cherry", "#9C5A3C"],
    ["teak", "#A8713F"],
  ] as Array<[string, string]>
).sort((a, b) => b[0].length - a[0].length);

// (Its colours are also put straight into styles, so only what these allow gets through.)
function cleanSwatch(raw: unknown): string {
  const text = str(raw);
  if (/^#[0-9a-f]{6}$/i.test(text)) return text;
  return text.startsWith("like:") && LOOKS.has(text.slice(5)) ? text : "";
}
function cleanSwatchImage(raw: unknown): string {
  const text = str(raw);
  return /^https:\/\/[^\s"'()\\<>]+$/.test(text) || /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+(?:#cut=[\d.,]+)?$/.test(text) ? text : "";
}
const LOOKS = new Map(SWATCHES);
// The usual board looks, to pick from.
export const STOCK_LOOKS: ReadonlyArray<{ value: string; label: string; fill: string }> = [
  ["White", "white"],
  ["Off white", "off white"],
  ["Cream", "cream"],
  ["Light grey", "light grey"],
  ["Grey", "grey"],
  ["Charcoal", "charcoal"],
  ["Black", "black"],
  ["Birch", "birch"],
  ["Ash", "ash"],
  ["Oak", "oak"],
  ["Dark oak", "dark oak"],
  ["Walnut", "walnut"],
  ["Rimu", "rimu"],
  ["Elm", "dark elm"],
].map(([label, word]) => ({ value: `like:${word}`, label, fill: LOOKS.get(word) ?? "" }));

export type StockSwatch = Pick<StockItem, "swatch" | "swatchImage">;
export const NO_SWATCH: StockSwatch = { swatch: "", swatchImage: "" };
export const hasSwatch = (own: StockSwatch) => Boolean(own.swatch || own.swatchImage);

// A guess at a colour from its name; a plain light grey when there's nothing in it to go by.
export function guessedSwatch(name: string): string {
  const text = ` ${plain(name)} `;
  for (const [word, fill] of SWATCHES) if (text.includes(` ${word} `)) return fill;
  return "#DFE4EA";
}
// The picture kept is the whole photo; the end of its link says which part of it is the colour (the ring's middle and
// radius — lib/stock-photo.ts), and how wide the photo is for its height.
export type PhotoCut = { x: number; y: number; r: number };
export const withPhotoCut = (picture: string, cut: PhotoCut, ratio: number) => `${picture.split("#")[0]}#cut=${[cut.x, cut.y, cut.r, ratio].map((n) => Math.round(n * 1000) / 1000).join(",")}`;
const PHOTO_CUT = /#cut=([\d.]+),([\d.]+),([\d.]+),([\d.]+)$/;

// A background for a colour that's been picked. (A photo: just the ringed part of it, filling a round sample.)
export function swatchFill(own: StockSwatch): string {
  if (own.swatchImage) {
    const behind = /^#/.test(own.swatch) ? ` ${own.swatch}` : "";
    const [x, y, r, ratio] = (PHOTO_CUT.exec(own.swatchImage) ?? []).slice(1).map(Number);
    if (!r || !ratio) return `url("${own.swatchImage}") center / cover${behind}`;
    // The photo's size, in samples across; then where it goes, as a background's percentages have it.
    const wide = Math.max(ratio, 1) / (2 * r);
    const tall = wide / ratio;
    const at = (middle: number, size: number) => (size <= 1.001 ? 50 : Math.round(Math.min(1, Math.max(0, (middle * size - 0.5) / (size - 1))) * 1000) / 10);
    return `url("${own.swatchImage}") ${at(x, wide)}% ${at(y, tall)}% / ${Math.round(wide * 1000) / 10}% auto no-repeat${behind}`;
  }
  return own.swatch.startsWith("like:") ? (LOOKS.get(own.swatch.slice(5)) ?? "#DFE4EA") : own.swatch;
}

export type StockColour = {
  // Its background.
  fill: string;
  how: "photo" | "picked" | "same" | "guess";
  // "same": the one of the same name it's from.
  from: StockItem | null;
};
// What each board, tape and offcut looks like: the photo or colour picked for it; else the one picked for another board or
// tape of the same name (so Natural Oak is only ever picked once); else a guess.
export function stockColours(items: readonly StockItem[]): (row: { name: string } & Partial<StockSwatch>) => StockColour {
  const byName = new Map<string, StockItem>();
  for (const item of items) {
    if ((item.kind !== "boards" && item.kind !== "tape") || !hasSwatch(item)) continue;
    const name = plain(item.name);
    if (!byName.has(name)) byName.set(name, item);
  }
  return (row) => {
    const own: StockSwatch = { swatch: row.swatch ?? "", swatchImage: row.swatchImage ?? "" };
    if (hasSwatch(own)) return { fill: swatchFill(own), how: own.swatchImage ? "photo" : "picked", from: null };
    const from = byName.get(plain(row.name));
    return from ? { fill: swatchFill(from), how: "same", from } : { fill: guessedSwatch(row.name), how: "guess", from: null };
  };
}
// What it's called, all of it: tape with its size, as one colour's often there in a few ("White 1 × 22 mm").
export function stockFullName(item: Pick<StockItem, "kind" | "name" | "tapeThickness" | "tapeWidth">): string {
  const size = item.kind === "tape" ? [item.tapeThickness, item.tapeWidth].filter(Boolean).join(" × ") : "";
  return size ? `${item.name} ${size} mm` : item.name;
}
export const sameStockName = (a: string, b: string) => plain(a) === plain(b);
