import { stockChangeId, tidyStockNeeds, type StockChangeKind, type StockKind, type StockNeed } from "@/lib/stock";

// The Preview's stock (lib/preview-seed.ts): a workshop's racks and bins with a bit of everything going on — some running
// low, some short for the jobs that need it, some on the way. All made up.

type Person = { uid: string; name: string; color: string };
type Doc = [path: string, data: Record<string, unknown>];

// The demo company's one hardware brand (Company Settings › Hardware), and what its jobs have on their Hardware page.
export const PREVIEW_HARDWARE = {
  name: "Blum",
  color: "#F28C28",
  default: true,
  drawers: [],
  hinges: ["110° Soft Close Hinge", "155° Soft Close Hinge", "Blind Soft Close Hinge"],
  other: ["Legrabox M 500mm", "Legrabox C 500mm", "Tip-On Push Latch"],
};
type OrderLines = Partial<Record<"hinges" | "other" | "misc", Array<[name: string, qty: number]>>>;
const PREVIEW_ORDER_LINES: Record<string, OrderLines> = {
  prv_job_06: { hinges: [["110° Soft Close Hinge", 16], ["Blind Soft Close Hinge", 1]], other: [["Legrabox M 500mm", 7], ["Legrabox C 500mm", 2]] },
  prv_job_07: { hinges: [["110° Soft Close Hinge", 4]] },
  prv_job_08: { hinges: [["110° Soft Close Hinge", 22]], other: [["Legrabox M 500mm", 4]] },
  prv_job_09: { hinges: [["110° Soft Close Hinge", 8]], other: [["Legrabox M 500mm", 3]], misc: [["Cable Grommet 60mm", 2]] },
};
// ...as a project's settings have them.
export function previewOrderSettings(projectId: string): Record<string, unknown> {
  const order = PREVIEW_ORDER_LINES[projectId];
  if (!order) return {};
  const brand = PREVIEW_HARDWARE.name.toLowerCase();
  const rows = (prefix: string, lines: Array<[string, number]> = []) => ({ [brand]: lines.map(([name, qty], index) => ({ id: `${prefix}_${index + 1}`, name, qty: String(qty) })) });
  return {
    orderHingeRowsByCategory: rows("ord_hinge", order.hinges),
    orderOtherRowsByCategory: rows("ord_other", order.other),
    orderMiscDraftByCategory: { [brand]: Object.fromEntries((order.misc ?? []).map(([name, qty], index) => [`misc_custom_${index + 1}`, { name, notes: "", qty: String(qty) }])) },
  };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export function previewStock(nowMs: number, team: Record<"you" | "mere" | "liam" | "sophie", Person>): Doc[] {
  const docs: Doc[] = [];
  const createdAtIso = new Date(nowMs - 60 * DAY).toISOString();
  const kinds: Record<StockKind, Record<string, Record<string, unknown>>> = { boards: {}, tape: {}, hardware: {}, misc: {} };
  const nameOf = new Map<string, { name: string; unit: string }>();
  const add = (kind: StockKind, code: string, name: string, qty: number, min: number, unit: string, more: Record<string, unknown>) => {
    // (Another size in the same slot.)
    const id = nameOf.has(code) ? `prv${code.toLowerCase()}w${String(more.tapeWidth)}` : `prv${code.toLowerCase()}`;
    kinds[kind][id] = { code, name, qty, min, onTheWay: 0, createdAtIso, ...more };
    if (!nameOf.has(code)) nameOf.set(code, { name: kind === "tape" ? `${name} ${String(more.tapeThickness)} × ${String(more.tapeWidth)} mm` : name, unit });
  };

  let n = 0;
  const board = (code: string, name: string, thickness: string, finish: string, qty: number, min: number) =>
    add("boards", code, name, qty, min, "sheets", { thickness, finish, sheetSize: "2440 x 1220", supplier: "Timber & Board Supplies", orderCode: `BD-${2000 + (n += 17)}` });
  board("R1", "Chalk White", "18", "Naturale", 32, 6);
  board("R2", "Chalk White", "16", "Naturale", 22, 8);
  board("R3", "Natural Oak", "18", "Woodgrain", 3, 2);
  board("R4", "Black", "16", "Matt", 9, 4);
  board("R5", "Black", "18", "Matt", 8, 3);
  board("R6", "Fog Grey", "18", "Matt", 5, 4);
  board("R7", "Walnut", "18", "Woodgrain", 7, 3);
  board("R8", "White HMR", "16", "Moisture resistant", 31, 12);
  board("R9", "Raw MDF", "18", "Unfinished", 12, 6);
  board("R10", "White Backing", "3", "Smooth", 18, 10);

  const tape = (code: string, name: string, width: string, qty: number, min: number) =>
    add("tape", code, name, qty, min, "m", { tapeThickness: "1", tapeWidth: width, supplier: "Edge Tape Direct", orderCode: `ET-${5000 + (n += 13)}` });
  tape("A1", "White", "22", 240, 20);
  tape("A2", "Chalk White", "22", 300, 20);
  tape("A3", "Warm White", "22", 125, 20);
  tape("A4", "Fog Grey", "22", 180, 20);
  tape("A5", "Storm Grey", "22", 160, 20);
  tape("A6", "Charcoal", "22", 150, 20);
  tape("A7", "Black", "22", 225, 20);
  tape("B1", "Natural Oak", "22", 50, 20);
  tape("B2", "Light Ash", "22", 185, 20);
  tape("B3", "Walnut", "22", 140, 20);
  tape("B4", "Dark Elm", "22", 120, 20);
  tape("B5", "Birch", "22", 60, 10);
  tape("B6", "Beech", "22", 35, 10);
  tape("C1", "Navy", "22", 20, 10);
  tape("C2", "Sage Green", "22", 75, 10);
  tape("C3", "Forest Green", "22", 40, 10);
  tape("C4", "Terracotta", "22", 20, 10);
  tape("C5", "Blush", "22", 20, 10);
  tape("C6", "Sand", "22", 45, 10);
  tape("C7", "Clay", "28", 60, 10);
  // (Other sizes: in with the same colour, or in a slot of their own.)
  tape("A1", "White", "44", 90, 10);
  tape("B1", "Natural Oak", "44", 80, 10);
  tape("D1", "Black", "35", 45, 10);

  const hardware = (code: string, name: string, brand: string, qty: number, min: number, onTheWay = 0) =>
    add("hardware", code, name, qty, min, "", { brand, onTheWay, supplier: brand || "Cabinet Hardware Co", orderCode: `HW-${7000 + (n += 11)}` });
  hardware("HA1", "110° Soft Close Hinge", "Blum", 96, 40);
  hardware("HA2", "155° Soft Close Hinge", "Blum", 22, 10);
  hardware("HA3", "Blind Soft Close Hinge", "Blum", 9, 10);
  hardware("HA4", "Tip-On Push Latch", "Blum", 14, 10);
  hardware("HA5", "Legrabox M 500mm", "Blum", 6, 4);
  hardware("HA6", "Legrabox C 500mm", "Blum", 5, 2);
  hardware("HA7", "Bar Handle 160mm", "", 64, 20);
  hardware("HA8", "Wardrobe Hanging Rail", "", 8, 4);
  hardware("HA9", "20L Double Bin", "", 1, 2, 4);
  hardware("HA10", "40L Double Bin", "", 2, 1);

  const misc = (code: string, name: string, pack: string, unit: string, qty: number, min: number, lowBy = "") =>
    add("misc", code, name, qty, min, unit, { pack, lowBy, supplier: "Trade Supplies", orderCode: `TS-${9000 + (n += 7)}` });
  misc("S1", "Screws 16mm", "Box of 1000", "boxes", 5, 2);
  misc("S2", "Screws 30mm", "Box of 500", "boxes", 2, 2, team.sophie.name);
  misc("S3", "Screws 50mm", "Box of 500", "boxes", 4, 2);
  misc("S4", "Edge Tape Glue", "Bag (1 kg)", "bags", 1, 3);
  misc("S5", "Cam Dowels", "Bag of 100", "bags", 6, 2);
  misc("S6", "Adjustable Feet 100mm", "Pack of 4", "packs", 22, 10);
  misc("S7", "White Silicone", "Tube", "tubes", 7, 4);

  for (const kind of Object.keys(kinds) as StockKind[]) docs.push([`stock/${kind}`, { items: kinds[kind] }]);

  const offcut = (code: string, name: string, thickness: string, finish: string, lengthMm: number, widthMm: number, from: string, days: number) => [
    `prv${code.toLowerCase()}`,
    { code, name, thickness, finish, lengthMm, widthMm, from, addedAtIso: new Date(nowMs - days * DAY).toISOString() },
  ];
  docs.push([
    "stock/offcuts",
    {
      items: Object.fromEntries([
        offcut("OC1", "Natural Oak", "18", "Woodgrain", 1220, 640, "Patel Kitchen & Scullery", 6),
        offcut("OC2", "Black", "16", "Matt", 980, 590, "Harper Bathroom Vanity", 9),
        offcut("OC3", "Chalk White", "18", "Naturale", 1500, 410, "Cooper Pantry", 14),
        offcut("OC4", "Walnut", "18", "Woodgrain", 720, 700, "Marsden Wardrobe", 31),
        offcut("OC5", "Fog Grey", "18", "Matt", 1180, 300, "Cooper Pantry", 40),
      ]),
    },
  ]);

  // What the jobs on the go need — the same as their Production pages work out, so opening one changes nothing here.
  type Need = Omit<StockNeed, "key">;
  const sheets = (name: string, thickness: string, finish: string, qty: number): Need => ({ kind: "boards", name, thickness, finish, sheetSize: "2440 x 1220", qty });
  const metres = (name: string, forThickness: string, qty: number): Need => ({ kind: "tape", name, forThickness, qty });
  const job = (projectId: string, boards: Need[], tapes: Need[], taken = false) => {
    const order = PREVIEW_ORDER_LINES[projectId] ?? {};
    const needs = {
      boards: tidyStockNeeds(boards),
      tape: tidyStockNeeds(tapes),
      hardware: tidyStockNeeds([
        ...[...(order.hinges ?? []), ...(order.other ?? [])].map(([name, qty]): Need => ({ kind: "hardware", name, brand: PREVIEW_HARDWARE.name, qty })),
        ...(order.misc ?? []).map(([name, qty]): Need => ({ kind: "misc", name, qty })),
      ]),
    };
    const all = [...needs.boards, ...needs.tape, ...needs.hardware];
    docs.push([`stockJobs/${projectId}`, { projectId, closed: false, needs, taken: taken ? Object.fromEntries(all.map((need) => [need.key, need.qty])) : {} }]);
  };
  job("prv_job_06", [sheets("Chalk White", "18", "Naturale", 11), sheets("Natural Oak", "18", "Woodgrain", 4)], [metres("Chalk White", "18", 67.34), metres("Natural Oak", "18", 77.88)]);
  job("prv_job_07", [sheets("Chalk White", "18", "Naturale", 5)], [metres("Chalk White", "18", 42.66)]);
  job("prv_job_09", [sheets("Chalk White", "18", "Naturale", 4), sheets("Black", "16", "Matt", 3)], [metres("Chalk White", "18", 20.32), metres("Black", "16", 27.65)]);
  // (At its install: taken by itself on the way — stockSettings.takeAt.)
  job("prv_job_08", [sheets("Chalk White", "18", "Naturale", 14), sheets("Natural Oak", "18", "Woodgrain", 4)], [metres("Chalk White", "18", 80.86), metres("Natural Oak", "18", 85.78)], true);

  const change = (who: Person | null, code: string, what: StockChangeKind, by: number, why: string, agoMs: number) => {
    const itemId = `prv${code.toLowerCase()}`;
    const atMs = nowMs - agoMs;
    docs.push([
      `stockHistory/${stockChangeId(itemId, atMs, code.toLowerCase())}`,
      { itemId, code, ...nameOf.get(code), what, by, why, who: who?.name ?? "CutSmart", whoUid: who?.uid ?? "", whoColor: who?.color ?? "#0064D6", atMs },
    ]);
  };
  change(team.liam, "A2", "took", -43, "Henderson Laundry", 2 * HOUR);
  change(team.sophie, "S2", "low", 0, "", 3 * HOUR);
  change(team.mere, "HA9", "ordered", 0, "4 on the way", DAY);
  change(team.liam, "R8", "arrived", 20, "", DAY + 4 * HOUR);
  change(null, "R3", "auto", -4, "Patel Kitchen & Scullery", 2 * DAY);
  change(null, "R1", "auto", -14, "Patel Kitchen & Scullery", 2 * DAY);
  change(team.sophie, "HA1", "counted", -3, "Stocktake", 5 * DAY);
  docs.push(["stock/summary", { toOrder: 6 }]);
  return docs;
}
