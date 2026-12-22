import type { CutlistShape } from "@/lib/cutlist-shape";
import type { RowEdges } from "@/lib/edge-tapes";
import type { CabinetPlace } from "@/lib/cabinet-drawing";

export type DoorModeValue = "" | "manual" | "door" | "drawer";

export type CutlistRow = {
  id: string;
  room: string;
  partType: string;
  board: string;
  name: string;
  doorMode?: DoorModeValue;
  doorFrontCount?: string;
  doorTopGap?: string;
  doorBetweenGap?: string;
  doorBetweenGaps?: string[];
  doorSideLeft?: "front" | "panel";
  doorSideRight?: "front" | "panel";
  doorSideLeftGap?: string;
  doorSideRightGap?: string;
  doorFrontWidths?: string[];
  doorFrontWidthManual?: boolean[];
  doorFrontHeights?: string[];
  doorFrontHeightManual?: boolean[];
  doorFrontBoards?: string[];
  doorFrontBoardManual?: boolean[];
  doorFrontNames?: string[];
  doorFrontNameManual?: boolean[];
  doorFrontQuantities?: string[];
  doorFrontQuantityManual?: boolean[];
  height: string;
  width: string;
  depth: string;
  // A Drawer row's drawers at depths of their own: by drawer — its height and which of that height it is ("B#2", the
  // second B). The first drawer's depth is the row's depth, and any drawer not here is that too.
  drawerDepths?: Record<string, string>;
  // ...and at a runner weight of their own (kg — Company Settings › Hardware: its drawer type's weights), by drawer the same
  // way. Any drawer not here is Auto: its drawer type's default weight, or the one its height and length come in.
  drawerWeights?: Record<string, string>;
  // ...and its drawers marked push to open (their keys the same way — "B#2"), where its drawer type comes in push to open
  // (Company Settings › Hardware). Any drawer not here is Standard.
  drawerPushToOpen?: string[];
  // ...and, dragged into an order of their own on its cabinet's Drawing, its drawers top to bottom (their keys the same
  // way) — its Depth column's order too. Not there: lowest height at the top.
  drawerOrder?: string[];
  // A Drawer row with New Hardware switched off: the client's own runners used again. Its board pieces are still cut, but
  // its drawers aren't in Hardware (Production › Hardware) to be ordered. Not there: new hardware, as a new row starts.
  existingHardware?: boolean;
  quantity: string;
  clashing: string;
  clashLeft?: string;
  clashRight?: string;
  // Which of its edges exactly are clashed, and each one's tape (lib/edge-tapes.ts) — picked on its drawing in the cutlist.
  // Its Clashing (clashLeft / clashRight) still counts them; without this, they're the usual ones (1L the first long edge).
  edges?: RowEdges;
  fixedShelf?: string;
  adjustableShelf?: string;
  fixedShelfDrilling?: string;
  adjustableShelfDrilling?: string;
  cabinetryKind?: "base" | "wall" | "tall";
  // "" | "Bottom" | "Top/Bottom" — which shelf edge(s) clash on a Cabinetry row.
  cabinetryClashBottom?: string;
  cabinetryClashBottomManual?: boolean;
  // Base cabinets get 2 Rails instead of a full Top by default (see buildCabinetryDerivedPieces) —
  // this opts a specific Base cabinet back into a full Top anyway. Wall cabinets always keep a
  // full Top regardless of this flag; it only has an effect on cabinetryKind === "base" rows.
  cabinetryFullTop?: boolean;
  // Its Full Top turned on by its being made Tall (not by hand): off again when it's made Base or Wall.
  cabinetryFullTopByTall?: boolean;
  hingesUp?: string[];
  hingesDown?: string[];
  hingeSide?: "" | "LH" | "RH" | "Mirror" | "Top";
  information: string;
  grain: boolean;
  grainValue: string;
  includeInNesting?: boolean;
  parentName?: string;
  bankGroupId?: string;
  bankFrontIndexes?: number[];
  // A sub part's main row (added under it in the Cutlist Entry): the row's id.
  parentRowId?: string;
  // A sub part's place in its cabinet's Drawing (a Cabinetry row's Drawing button — lib/cabinet-drawing.ts): a front row's
  // column and whether its fronts are one over another, a drawer row's column, a panel's side. Not there: the first
  // column, fronts as their name says (drawers one over another), a panel as its name says (else the left end).
  cabinetPlace?: CabinetPlace;
  // A Cabinetry row's gaps changed on its Drawing — by where they are (lib/cabinet-drawing.ts gapKey), mm as typed. The
  // rest: the project's (General › Gap allowances).
  cabinetGaps?: Record<string, string>;
  // A Custom part type's piece: the shape it's cut to (lib/cutlist-shape.ts) — its Height and Width are the shape's
  // outer size, its edge banding the shape's own.
  shape?: CutlistShape;
  // The sums typed in its boxes that came to what's in them ("720-18" for a Height of 702), by box (lib/dimension-math.ts
  // isSumField) — shown on pointing at that box or cell (sumShownFor: only while it still holds the answer).
  sums?: Record<string, string>;
};

export type CutlistDraftRow = CutlistRow;
export type CutlistEntryDraft = Omit<CutlistRow, "id" | "room">;

// A staff-named "what if these pieces used a different product" scenario for the Initial Measure
// sheet's Product Compare tool — see computeCutlistSelectionPricing in
// app/(app)/projects/[projectId]/page.tsx. Deliberately holds no frozen price: the $ result is
// always recomputed live from the CURRENT initialCutlistRows state whenever a comparison is
// opened, so it stays correct if a selected row's size/quantity/product changes after this was
// saved. Stored as its own small Firestore subcollection document (never inside the project doc's
// `sales` object) — same reasoning as SpecsGridVersion's own comment: keeps the project document
// safe from Firestore's 1MB per-document limit.
export type ProductComparison = {
  id: string;
  name: string;
  selectedRowIds: string[];
  // Per-row target product, keyed by CutlistRow id — there's no single comparison-wide product;
  // each row is only ever compared to something once it has its own entry here, letting a mixed
  // selection compare some pieces to one product and others to a different one in the same run
  // (e.g. doors to Lacquer, panels to a two-pac). A row missing here contributes zero change.
  rowProductOverrides?: Record<string, string>;
  savedAtIso: string;
  savedByName?: string;
};

// Sums quantity (not row count) grouped by partType — matches the "Parts" total already shown live
// on both cutlist tabs elsewhere in this app, so a summary built from this stays consistent with
// numbers staff already see. Rows with no partType are grouped under "Unassigned" rather than
// dropped, so their quantity isn't silently missing from the total.
export function summarizeCutlistRowsByPartType(rows: CutlistRow[]): Array<{ partType: string; count: number }> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const partType = String(row.partType || "").trim() || "Unassigned";
    const quantity = Number(row.quantity) || 0;
    counts.set(partType, (counts.get(partType) ?? 0) + quantity);
  }
  return Array.from(counts.entries())
    .map(([partType, count]) => ({ partType, count }))
    .sort((a, b) => a.partType.localeCompare(b.partType));
}
