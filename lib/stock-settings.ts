import {
  round3,
  STOCK_KINDS,
  STOCK_NEED_GROUPS,
  STOCK_SECTION_INFO,
  STOCK_SECTIONS,
  type StockItem,
  type StockJobDoc,
  type StockKind,
  type StockSection,
  type StockSectionInfo,
  type StockTakeAt,
} from "@/lib/stock";
import { DEFAULT_RACKS, freeSlot, layoutRacks, normalizeRacks, type StockRacks } from "@/lib/stock-racks";

// How a company has its Stock set up (Company Settings › Stock), on its company doc as `stockSettings`. Anything not set is
// as it comes. Each of these is always saved whole, so two people changing different ones don't undo each other's.

export type StockScanMode = "take" | "add" | "count";
export type StockSettings = {
  takeAt: StockTakeAt;
  // Categories it doesn't keep: left out of Stock, and never asked of a job.
  off: StockSection[];
  racks: StockRacks;
  // What each category's places are called, and what its codes start with (tape's go by the racks).
  places: Record<StockSection, { name: string; letter: string }>;
  // The widths edge tape comes in (mm, narrowest first), to pick from.
  tapeWidths: string[];
  // How many metres of tape its − and + go by, and how many it's ordered by.
  tapeStep: 1 | 5 | 10;
  tapeLot: number;
  // What a scanned sticker starts on.
  scanMode: StockScanMode;
  // What something new starts with.
  starts: { keep: Record<StockKind, number>; boardThickness: string; tapeThickness: string; tapeWidth: string };
  // (combine: one sticker for a slot, with every size of the tape that's in it. Otherwise each size has its own.)
  stickers: { sizeId: string; showNames: boolean; combine: boolean };
};

const LETTERS_MAX = 3;
export const cleanLetters = (text: string) => text.toUpperCase().replace(/[^A-Z]/g, "").slice(0, LETTERS_MAX);
const str = (value: unknown) => String(value ?? "").trim();
const obj = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
const KEEP: Record<StockKind, number> = { boards: 1, tape: 10, hardware: 0, misc: 0 };

const TAPE_WIDTHS = ["22", "28", "35", "44"];
const TAPE_WIDTHS_MAX = 20;
const TAPE_LOT = 10;
// Narrowest first, each once.
export function cleanTapeWidths(raw: unknown): string[] {
  const widths = (Array.isArray(raw) ? raw : []).map((value) => Math.round(Number.parseFloat(str(value)) * 10) / 10).filter((n) => n > 0 && n <= 500);
  return Array.from(new Set(widths))
    .sort((a, b) => a - b)
    .slice(0, TAPE_WIDTHS_MAX)
    .map(String);
}
// The width for a board so thick: the narrowest with a bit over each side to trim (22 for 18), or that covers it at all.
export function tapeWidthFor({ tapeWidths }: Pick<StockSettings, "tapeWidths">, thickness: unknown): string {
  const covers = Number.parseFloat(str(thickness));
  if (!(covers > 0)) return "";
  return tapeWidths.find((width) => Number(width) >= covers + 2) ?? tapeWidths.find((width) => Number(width) >= covers) ?? "";
}

export function normalizeStockSettings(raw: unknown): StockSettings {
  const row = obj(raw);
  const at = obj(row.takeAt);
  const off = (Array.isArray(row.off) ? row.off : []).map(str);
  const places = obj(row.places);
  const starts = obj(row.starts);
  const keep = obj(starts.keep);
  const stickers = obj(row.stickers);
  const widths = cleanTapeWidths(row.tapeWidths);
  const size = (value: unknown, fallback: string) => {
    const text = str(value);
    return Number.parseFloat(text) > 0 ? text : fallback;
  };
  return {
    takeAt: str(at.status) ? { status: str(at.status), subStage: str(at.subStage) } : null,
    // (Never all of them.)
    off: off.length < STOCK_SECTIONS.length ? STOCK_SECTIONS.filter((section) => off.includes(section)) : [],
    racks: normalizeRacks(row.racks),
    places: Object.fromEntries(
      STOCK_SECTIONS.map((section) => {
        const place = obj(places[section]);
        const info = STOCK_SECTION_INFO[section];
        return [section, { name: str(place.name).slice(0, 16) || info.place, letter: cleanLetters(str(place.letter)) || info.letter }];
      }),
    ) as StockSettings["places"],
    tapeWidths: widths.length ? widths : TAPE_WIDTHS,
    tapeStep: row.tapeStep === 1 || row.tapeStep === 10 ? row.tapeStep : 5,
    tapeLot: Number(row.tapeLot) >= 1 ? Math.min(1000, Math.round(Number(row.tapeLot))) : TAPE_LOT,
    scanMode: row.scanMode === "add" || row.scanMode === "count" ? row.scanMode : "take",
    starts: {
      keep: Object.fromEntries(
        STOCK_KINDS.map((kind) => {
          const n = Number(keep[kind]);
          return [kind, keep[kind] !== undefined && Number.isFinite(n) && n >= 0 ? round3(n) : KEEP[kind]];
        }),
      ) as Record<StockKind, number>,
      boardThickness: size(starts.boardThickness, "18"),
      tapeThickness: size(starts.tapeThickness, "1"),
      tapeWidth: size(starts.tapeWidth, "22"),
    },
    stickers: { sizeId: str(stickers.sizeId), showNames: stickers.showNames !== false, combine: stickers.combine === true },
  };
}

// A category as the company has it.
export function sectionInfo(settings: Pick<StockSettings, "places">, section: StockSection): StockSectionInfo {
  const place = settings.places[section];
  return { ...STOCK_SECTION_INFO[section], place: place.name, letter: place.letter };
}

// The next free code in a category: the first empty slot on the racks for tape, otherwise its letters and the lowest number
// that's free. `used` has every code in the company's stock, whatever it's on — a scanned code has to mean one place — and
// nothing else is given a rack's slot. (Another size of a colour that's there already: lib/stock-slots.ts slotOfColour.)
// What a category's codes start with: its own letters — or, once the tape racks have a row of those, two that they don't.
const OFF_RACKS: Record<Exclude<StockSection, "tape">, string> = { boards: "BO", hardware: "HA", misc: "MI", offcuts: "OF" };
export function lettersFor(section: Exclude<StockSection, "tape">, { places }: Pick<StockSettings, "places">, slots: { has: (code: string) => boolean }): string {
  const { letter } = places[section];
  return slots.has(`${letter}1`) ? OFF_RACKS[section] : letter;
}

export function nextStockCode(section: StockSection, used: ReadonlySet<string>, settings: Pick<StockSettings, "places">, racks: StockRacks = DEFAULT_RACKS): string {
  if (section === "tape") {
    const slot = freeSlot(racks, used);
    if (slot) return slot;
  }
  const slots = layoutRacks(racks).spotOf;
  const letters = section === "tape" ? "T" : lettersFor(section, settings, slots);
  for (let n = 1; ; n += 1) {
    const code = `${letters}${n}`;
    if (!used.has(code) && !slots.has(code)) return code;
  }
}

// The racks' slots are only ever edge tape's: what else has the code of one, and the code to give it instead (H1 to HA1, its
// number kept if it can be). When it's because its letters are a row on the racks now, all of its category goes with it.
export function codesOffRacks<T extends Pick<StockItem, "kind" | "code">>(items: readonly T[], used: Iterable<string>, settings: Pick<StockSettings, "places" | "off">, racks: StockRacks): Array<{ item: T; code: string }> {
  if (settings.off.includes("tape")) return [];
  const slots = layoutRacks(racks).spotOf;
  const taken = new Set(used);
  return items.flatMap((item) => {
    if (item.kind === "tape") return [];
    const own = settings.places[item.kind].letter;
    const letters = lettersFor(item.kind, settings, slots);
    const number = /\d+$/.exec(item.code)?.[0] ?? "";
    if (!slots.has(item.code) && (letters === own || item.code !== `${own}${number}`)) return [];
    const same = `${letters}${number}`;
    const code = taken.has(same) || slots.has(same) ? nextStockCode(item.kind, taken, settings, racks) : same;
    taken.add(code);
    return [{ item, code }];
  });
}

// A job without what the company doesn't keep.
export function jobNeedsKept(doc: StockJobDoc, off: readonly StockSection[]): StockJobDoc {
  if (!off.length) return doc;
  const needs = Object.fromEntries(STOCK_NEED_GROUPS.map((group) => [group, doc.needs[group].filter((need) => !off.includes(need.kind))])) as StockJobDoc["needs"];
  return { ...doc, needs };
}
