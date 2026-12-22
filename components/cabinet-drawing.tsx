"use client";

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowDownToLine, ArrowUpDown, Box, Columns2, Eye, EyeOff, Minus, MoreHorizontal, Pencil, Plus, RotateCcw, Trash2, UnfoldHorizontal, UnfoldVertical, X } from "lucide-react";
import { GlassDropdown } from "@/components/glass-dropdown";
import { PieceContextMenu, type PieceMenuItem } from "@/components/piece-context-menu";
import { turnCabinetView } from "@/components/cutlist-cabinet-3d";
import { useView3dGestures } from "@/lib/use-view-3d-gestures";
import { DragGhostLayer, useDragGhost } from "@/lib/use-drag-ghost";
import { cabinetSizeLabels, type CabinetPartSize, type CabinetSizeObstacle } from "@/lib/cabinet-size-labels";
import { glassShineStyle } from "@/lib/glass-shine";
import { contrastTextForFill } from "@/lib/user-profile-format";
import { dimensionMathText, evaluateDimensionMath } from "@/lib/dimension-math";
import {
  cabinetModelFaces,
  cabinetViewProjector,
  mixCabinetColor,
  projectCabinetFaces,
  type CabinetModel,
  type CabinetPoint3,
  type CabinetPrism,
  type CabinetView,
} from "@/lib/cutlist-cabinet-shape";
import {
  CABINET_PANEL_SIDES,
  CABINET_PANEL_SIDE_LABELS,
  drawerOrder,
  fillFrontEdit,
  fillRowEdit,
  fitHeightEdit,
  fitWidthEdit,
  gapEdit,
  kickSetbackOf,
  layoutCabinetDrawing,
  moveFrontGroup,
  planNewPanel,
  seamEdit,
  typedFrontEdit,
  seamLimits,
  withDrawerOrder,
  type CabinetDrawingAddItem,
  type CabinetDrawingCabinet,
  type CabinetDrawingDrop,
  type CabinetDrawingEdit,
  type CabinetDrawingInput,
  type CabinetDrawingLayout,
  type CabinetFrontSize,
  type CabinetPanelEntry,
  type CabinetPanelSide,
  type LaidColumn,
  type LaidGap,
} from "@/lib/cabinet-drawing";

// A Cabinetry cabinet's Drawing (its Drawing button, beside Base / Wall): the cabinet in 3D — turned, moved and zoomed as
// the Drawing tab's kitchen is — with its sub parts where they go (lib/cabinet-drawing.ts works out where), and down the
// left the part types that can go in it. Its rows are under it (the project page's).
//
// - A part type down the left dragged onto the cabinet, or clicked:
//   - Doors: how many (doors, or drawer fronts one over another — a bank, as the Cutlist Entry sets them up), in a box
//     where it's dropped; put in at the bottom of the face (or where it's dropped).
//   - Drawers: one behind each drawer front that hasn't one — one with no drawer front for it, stacked at the bottom.
//   - Panels: dropped on a side (an end, the back, the top, the bottom — or the face: nearer its top, at the top; nearer
//     its bottom, at the bottom), then its size, how many, its board and its edges; clicked, where it goes first.
//   - Extras and Custom: a row under the cabinet — not drawn.
// - A part clicked: picked — its row opened under the drawing, its tools along the top. Right-clicked: its menu.
// - A gap's bubble: clicked, typed where it is (− and + either side); dragged, the gap moved — the fronts either side
//   bigger and smaller.
// - Fronts dragged up or down: the doors (or the bank of drawer fronts) over or under the others in their column — the
//   drawers go with their fronts.
// - A drawer dragged up or down: its row's drawers in that order (its Depth column's too).
// - A grained board's pieces: arrows on them, the way the grain runs.

export type CabinetDrawingPartType = { name: string; color: string; category: "door" | "drawer" | "panel" | "extra" | "custom" };

type Selection = { kind: "front" | "box" | "panel" | "cabinet"; key: string; rowId: string } | null;
type Editor = { kind: "front" | "box" | "panel"; key: string; x: number; y: number };
// A part type put in, waiting on what it's to be: fronts (how many, doors or drawer fronts) or a panel (where, its size).
type Pending =
  | { kind: "fronts"; partType: string; color: string; drop?: CabinetDrawingDrop; line?: { z: number; x0: number; x1: number }; x: number; y: number }
  | { kind: "panel"; partType: string; color: string; side: CabinetPanelSide | null; x: number; y: number };
type DragItem = { partType: string; color: string; category: CabinetDrawingPartType["category"] };

const CARCASS = "#EDE7DF";
const PICK = "#2563EB";
const CLASH = "#DC2626";
const DEFAULT_VIEW: CabinetView = { yaw: -0.42, pitch: 0.3 };
const DRAG_MIME = "application/x-cutsmart-cabinet-part";
const CABINET_KEY = "__cabinet";
// A toekick's part type (by its name): it goes against the kick, wherever it's dropped.
const isKickType = (partType: string) => /\b(toe[\s-]*)?kick(er|s|board|boards)?\b/i.test(partType);
// A drawer box's boards, as drawn.
const BOX_BOARD_MM = 14;

const fmt = (mm: number) => {
  const r = Math.round(mm * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};
const pts = (list: Array<[number, number]>) => list.map((p) => `${Math.round(p[0] * 10) / 10},${Math.round(p[1] * 10) / 10}`).join(" ");
const rect = (x0: number, y0: number, x1: number, y1: number): Array<[number, number]> => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
function inside(point: [number, number], polygon: Array<[number, number]>): boolean {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    if (a[1] > point[1] !== b[1] > point[1] && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}
// A size typed: a number, or a sum worked out as the cutlist's boxes work it out ("720-4").
const numberIn = (text: string) => {
  const typed = String(text).replace(/,/g, ".");
  const n = Number.parseFloat(evaluateDimensionMath(typed) ?? typed);
  return Number.isFinite(n) ? n : NaN;
};
const clamp = (value: number, lo: number, hi: number) => Math.min(Math.max(value, lo), Math.max(lo, hi));

// The sizes a change would leave the fronts at, for the drawing as it's dragged.
function withSizes(input: CabinetDrawingInput, sizes: CabinetFrontSize[]): CabinetDrawingInput {
  if (!sizes.length) return input;
  const by = new Map<string, CabinetFrontSize[]>();
  for (const size of sizes) by.set(size.front, [...(by.get(size.front) ?? []), size]);
  return {
    ...input,
    fronts: input.fronts.map((group) => ({
      ...group,
      fronts: group.fronts.map((front) => {
        const changes = by.get(front.key);
        if (!changes) return front;
        const next = { ...front };
        for (const change of changes) next[change.axis] = change.value;
        return next;
      }),
    })),
  };
}

type PartInfo = { kind: "cabinet" | "front" | "box" | "panel"; key: string; rowId: string; partType: string; color: string; title: string; subtitle: string; clash?: string };
// A grain arrow: on a part's face (its middle `at`, facing `normal`), along `axis` — `half` mm each way.
type GrainArrow = { key: string; partType: string; at: CabinetPoint3; axis: CabinetPoint3; half: number; normal: CabinetPoint3 };

// The cabinet and what's in it as prisms for the 3D view (lib/cutlist-cabinet-shape.ts's model) — each part's `part`
// what a click on it picks ("cab", "front:<key>", "box:<key>", "panel:<key>"). `bounds`: round all of it, shown or not,
// so the view doesn't jump as a part type's hidden.
function buildModel(input: CabinetDrawingInput, layout: CabinetDrawingLayout, hidden: Set<string>) {
  const cab = input.cabinet;
  const W = Math.max(1, cab.width);
  const H = Math.max(1, cab.height);
  const D = Math.max(1, cab.depth);
  const t = Math.max(1, Math.min(cab.thickness || 18, W / 4));
  const all: Array<CabinetPrism & { partType: string; color: string }> = [];
  const infos = new Map<string, PartInfo>();
  const arrows: GrainArrow[] = [];
  const put = (part: string, key: string, polygon: Array<[number, number]>, z0: number, z1: number, partType: string, color: string) => {
    if (!(z1 > z0 + 1e-6)) return;
    all.push({ key: `${part}|${key}`, part, kind: "back", polygon, z0, z1, translucent: false, partType, color });
  };
  const arrow = (key: string, partType: string, at: CabinetPoint3, axis: "x" | "y" | "z", length: number, normal: CabinetPoint3) => {
    if (!(length > 20)) return;
    arrows.push({ key, partType, at, axis: axis === "x" ? [1, 0, 0] : axis === "y" ? [0, 1, 0] : [0, 0, 1], half: Math.min(260, length * 0.3), normal });
  };
  // The carcass: its ends, back and bottom; its top (a wall one's, or set) or two rails; its shelves, evenly up it.
  infos.set("cab", { kind: "cabinet", key: "cab", rowId: "", partType: CABINET_KEY, color: CARCASS, title: "Cabinet", subtitle: `${fmt(H)} × ${fmt(W)} × ${fmt(D)}` });
  put("cab", "left", rect(0, 0, t, D), 0, H, CABINET_KEY, CARCASS);
  put("cab", "right", rect(W - t, 0, W, D), 0, H, CABINET_KEY, CARCASS);
  put("cab", "back", rect(t, 0, W - t, t), 0, H, CABINET_KEY, CARCASS);
  put("cab", "bottom", rect(t, t, W - t, D), 0, t, CABINET_KEY, CARCASS);
  if (cab.wall || cab.fullTop) put("cab", "top", rect(t, t, W - t, D), H - t, H, CABINET_KEY, CARCASS);
  else {
    const rail = Math.min(100, (D - t) / 2);
    put("cab", "rail-front", rect(t, D - rail, W - t, D), H - t, H, CABINET_KEY, CARCASS);
    put("cab", "rail-back", rect(t, t, W - t, t + rail), H - t, H, CABINET_KEY, CARCASS);
  }
  // (A base or tall one's false kick: under it, from its back to set back from its front — as the kitchen drawing has it.)
  if (!cab.wall && cab.kickHeight > 0 && D > kickSetbackOf(cab)) put("cab", "kick", rect(0, 0, W, D - kickSetbackOf(cab)), -cab.kickHeight, 0, CABINET_KEY, CARCASS);
  const shelves = Math.max(0, cab.fixedShelves) + Math.max(0, cab.adjustableShelves);
  for (let i = 0; i < shelves; i += 1) {
    const z = t + ((H - 2 * t) * (i + 1)) / (shelves + 1) - t / 2;
    const fixed = i < cab.fixedShelves;
    put("cab", `shelf${i}`, fixed ? rect(t, t, W - t, D) : rect(t + 0.5, t, W - t - 0.5, D - 10), z, z + t, CABINET_KEY, CARCASS);
  }
  // (The carcass's grain: up its ends and back, or along its depth — its ends' — or its width — its back's.)
  if (cab.grain === "height" || cab.grain === "depth") {
    const axis = cab.grain === "height" ? "z" : "y";
    const length = cab.grain === "height" ? H : D;
    arrow("cab-left", CABINET_KEY, [0, D / 2, H / 2], axis, length, [-1, 0, 0]);
    arrow("cab-right", CABINET_KEY, [W, D / 2, H / 2], axis, length, [1, 0, 0]);
  }
  if (cab.grain === "height" || cab.grain === "width") arrow("cab-back", CABINET_KEY, [W / 2, 0, H / 2], cab.grain === "height" ? "z" : "x", cab.grain === "height" ? H : W, [0, -1, 0]);
  for (const front of layout.fronts) {
    const part = `front:${front.key}`;
    const ft = Math.max(1, front.thickness);
    infos.set(part, { kind: "front", key: front.key, rowId: front.rowId, partType: front.partType, color: front.color, title: front.name || front.partType, subtitle: `${fmt(front.height)} × ${fmt(front.width)}` });
    put(part, "f", rect(front.x0, D, front.x1, D + ft), front.z0, front.z1, front.partType, front.color);
    if (front.grain) {
      const at: CabinetPoint3 = [(front.x0 + front.x1) / 2, D + ft, (front.z0 + front.z1) / 2];
      arrow(part, front.partType, at, front.grain === "height" ? "z" : "x", front.grain === "height" ? front.z1 - front.z0 : front.x1 - front.x0, [0, 1, 0]);
    }
  }
  for (const box of layout.boxes) {
    const part = `box:${box.key}`;
    const bt = Math.min(BOX_BOARD_MM, (box.x1 - box.x0) / 4, (box.y1 - box.y0) / 4);
    const color = box.clash ? CLASH : box.color;
    infos.set(part, { kind: "box", key: box.key, rowId: box.rowId, partType: box.partType, color, title: `${box.name || box.partType} — ${box.label || "drawer"}`, subtitle: `${fmt(box.height)} high × ${fmt(box.x1 - box.x0)} × ${fmt(box.y1 - box.y0)} deep`, clash: box.clash });
    put(part, "bottom", rect(box.x0 + bt, box.y0 + bt, box.x1 - bt, box.y1 - bt), box.z0, box.z0 + bt, box.partType, color);
    put(part, "left", rect(box.x0, box.y0, box.x0 + bt, box.y1), box.z0, box.z1, box.partType, color);
    put(part, "right", rect(box.x1 - bt, box.y0, box.x1, box.y1), box.z0, box.z1, box.partType, color);
    put(part, "back", rect(box.x0 + bt, box.y0, box.x1 - bt, box.y0 + bt), box.z0, box.z1, box.partType, color);
    put(part, "front", rect(box.x0 + bt, box.y1 - bt, box.x1 - bt, box.y1), box.z0, box.z1, box.partType, color);
  }
  for (const panel of layout.panels) {
    const part = `panel:${panel.key}`;
    infos.set(part, { kind: "panel", key: panel.key, rowId: panel.rowId, partType: panel.partType, color: panel.color, title: `${panel.name || panel.partType} — ${CABINET_PANEL_SIDE_LABELS[panel.side]}`, subtitle: `${fmt(panel.height)} × ${fmt(panel.width)}` });
    put(part, "p", rect(panel.x0, panel.y0, panel.x1, panel.y1), panel.z0, panel.z1, panel.partType, panel.color);
    if (panel.grain) {
      const mid: CabinetPoint3 = [(panel.x0 + panel.x1) / 2, (panel.y0 + panel.y1) / 2, (panel.z0 + panel.z1) / 2];
      const up = panel.grain === "height";
      switch (panel.side) {
        case "left":
        case "right":
          arrow(part, panel.partType, [panel.side === "left" ? panel.x0 : panel.x1, mid[1], mid[2]], up ? "z" : "y", up ? panel.z1 - panel.z0 : panel.y1 - panel.y0, [panel.side === "left" ? -1 : 1, 0, 0]);
          break;
        case "back":
          arrow(part, panel.partType, [mid[0], panel.y0, mid[2]], up ? "z" : "x", up ? panel.z1 - panel.z0 : panel.x1 - panel.x0, [0, -1, 0]);
          break;
        case "top":
        case "bottom":
          arrow(part, panel.partType, [mid[0], mid[1], panel.side === "top" ? panel.z1 : panel.z0], up ? "y" : "x", up ? panel.y1 - panel.y0 : panel.x1 - panel.x0, [0, 0, panel.side === "top" ? 1 : -1]);
          break;
        default:
          arrow(part, panel.partType, [mid[0], panel.y1, mid[2]], up ? "z" : "x", up ? panel.z1 - panel.z0 : panel.x1 - panel.x0, [0, 1, 0]);
      }
    }
  }
  const bounds = { minX: 0, minY: 0, minZ: 0, maxX: W, maxY: D, maxZ: H };
  for (const prism of all) {
    for (const [x, y] of prism.polygon) {
      bounds.minX = Math.min(bounds.minX, x);
      bounds.maxX = Math.max(bounds.maxX, x);
      bounds.minY = Math.min(bounds.minY, y);
      bounds.maxY = Math.max(bounds.maxY, y);
    }
    bounds.minZ = Math.min(bounds.minZ, prism.z0);
    bounds.maxZ = Math.max(bounds.maxZ, prism.z1);
  }
  const shown = all.filter((prism) => !hidden.has(prism.partType));
  const colors = new Map(all.map((prism) => [prism.part, prism.color]));
  const model: CabinetModel = { prisms: shown, height: H, thicknessMm: t, bounds };
  return { model, infos, colors, arrows: arrows.filter((a) => !hidden.has(a.partType)) };
}

const frontGroupIn = (input: CabinetDrawingInput, key: string) => input.fronts.find((g) => g.fronts.some((f) => f.key === key));
const ownFrontsIn = (input: CabinetDrawingInput, key: string, rowId: string) => {
  const group = frontGroupIn(input, key);
  return group?.own && group.own.rowId === rowId ? { mode: group.own.mode, count: group.fronts.filter((f) => f.rowId === rowId).length } : null;
};
const columnChoicesIn = (input: CabinetDrawingInput, layout: CabinetDrawingLayout, key: string, onColumn: (rowIds: string[], column: number) => void) => {
  const group = frontGroupIn(input, key);
  const ids = layout.columnIds;
  const current = group ? group.column : 0;
  const next = (ids.length ? Math.max(...ids) : 0) + 1;
  return [
    ...ids.map((id, index) => ({ key: `c${id}`, label: `Column ${index + 1}${index === 0 ? " (left)" : ""}`, checked: id === current, run: () => group && onColumn(group.rowIds, id) })),
    ...(ids.length && !(ids.length === 1 && group && group.column === ids[0] && input.fronts.length === 1) ? [{ key: "new", label: "A new column at the right", run: () => group && onColumn(group.rowIds, next) }] : []),
  ];
};

// What the drawing can do to a part (or the page for it): its handlers.
export type CabinetPartHandlers = {
  onEdit: (edit: CabinetDrawingEdit) => void;
  onFronts: (rowId: string, patch: { count?: number; mode?: "door" | "drawer" }) => void;
  onColumn: (rowIds: string[], column: number) => void;
  onPanel: (rowId: string, patch: { side?: CabinetPanelSide; height?: number; width?: number }) => void;
  onBox: (rowId: string, index: number, patch: { letter?: string; width?: number; depth?: number }) => void;
  onOrder: (rowId: string, refs: string[] | null) => void;
};
// What can be done to a part, by its part type — in its right-click menu on the drawing, and its row's bubble's (the page's:
// wholeRow, its fronts all filled together).
export function cabinetPartMenuItems({
  input,
  layout,
  kind,
  partKey,
  rowId,
  drawerHeights,
  wholeRow = false,
  onEdit,
  onFronts,
  onColumn,
  onPanel,
  onBox,
  onOrder,
}: CabinetPartHandlers & {
  input: CabinetDrawingInput;
  layout: CabinetDrawingLayout;
  kind: "front" | "panel" | "box";
  partKey: string;
  rowId: string;
  drawerHeights: Array<{ letter: string; mm: number }>;
  wholeRow?: boolean;
}): PieceMenuItem[] {
  const items: PieceMenuItem[] = [];
  if (kind === "front") {
    // (Filled out to the cabinet, its gaps kept — greyed, there being no room left to fill.)
    for (const axis of ["height", "width"] as const) {
      const fill = wholeRow ? fillRowEdit(input, layout, rowId, axis) : fillFrontEdit(input, layout, partKey, axis);
      items.push({
        key: `fill-${axis}`,
        icon: axis === "height" ? <UnfoldVertical size={15} /> : <UnfoldHorizontal size={15} />,
        label: axis === "height" ? "Fill height" : "Fill width",
        disabled: !fill.sizes.length,
        run: () => onEdit({ ...fill, fills: true }),
      });
    }
    const own = ownFrontsIn(input, partKey, rowId);
    if (own) {
      items.push({
        key: "mode",
        icon: <ArrowUpDown size={15} />,
        label: own.mode === "door" ? "Make them drawer fronts" : "Make them doors",
        run: () => onFronts(rowId, { mode: own.mode === "door" ? "drawer" : "door" }),
      });
      items.push({ key: "more", icon: <Plus size={15} />, label: own.mode === "door" ? "One more door" : "One more drawer front", disabled: own.count >= 20, run: () => onFronts(rowId, { count: own.count + 1 }) });
      items.push({ key: "fewer", icon: <Minus size={15} />, label: own.mode === "door" ? "One door fewer" : "One drawer front fewer", disabled: own.count <= 1, run: () => onFronts(rowId, { count: own.count - 1 }) });
    }
    items.push({ key: "column", icon: <Columns2 size={15} />, label: "Column", submenu: { title: "Across the cabinet", choices: columnChoicesIn(input, layout, partKey, onColumn) } });
  }
  if (kind === "panel") {
    const panel = input.panels.find((p) => p.key === partKey);
    items.push({
      key: "side",
      icon: <Columns2 size={15} />,
      label: "Where it goes",
      submenu: { title: "Against its", choices: CABINET_PANEL_SIDES.map((side) => ({ key: side, label: CABINET_PANEL_SIDE_LABELS[side], checked: panel?.side === side, run: () => onPanel(rowId, { side }) })) },
    });
  }
  if (kind === "box") {
    const box = layout.boxes.find((b) => b.key === partKey);
    // (A row of more than one: each on the drawing its own — its row's Height has them all.)
    if (box && drawerHeights.length && (!wholeRow || layout.boxes.filter((b) => b.rowId === rowId).length === 1)) {
      items.push({
        key: "height",
        icon: <ArrowUpDown size={15} />,
        label: "Height",
        submenu: { title: "Its hardware's heights", choices: drawerHeights.map((h) => ({ key: h.letter, label: `${h.letter} · ${h.mm}`, checked: h.letter.toLowerCase() === box.label.toLowerCase(), run: () => onBox(box.rowId, box.index, { letter: h.letter }) })) },
      });
    }
    if (input.drawers.find((group) => group.boxes.some((b) => b.key === partKey))?.ordered) items.push({ key: "order", icon: <ArrowUpDown size={15} />, label: "Back to lowest at the top", run: () => onOrder(rowId, null) });
  }
  return items;
}

export function CabinetDrawing({
  input,
  readOnly,
  cabinetType,
  partTypes,
  boards,
  drawerHeights,
  selectedRowIds,
  onSelectRow,
  onEdit,
  onAdd,
  onRemove,
  onColumn,
  onPanel,
  onBox,
  onOrder,
  onMoveFronts,
  onFronts,
  onShowRow,
  onCabinet,
}: {
  input: CabinetDrawingInput;
  readOnly: boolean;
  // The cabinet's own part type, over them all: its name, its colour, and its row.
  cabinetType: { name: string; color: string; rowId: string };
  // What can go in it, down the left: the company's part types but Cabinetry.
  partTypes: CabinetDrawingPartType[];
  // The boards a panel can be (their values, what they're called, and their sheet's size as the cutlist shows it — "2.4").
  boards: Array<{ value: string; label: string; size: string }>;
  // Its drawer hardware's heights (their letters and mm), for a drawer's Edit.
  drawerHeights: Array<{ letter: string; mm: number }>;
  // The rows open under it — their parts lit up.
  selectedRowIds: string[];
  onSelectRow: (rowId: string | null) => void;
  onEdit: (edit: CabinetDrawingEdit) => void;
  onAdd: (item: CabinetDrawingAddItem, drop?: CabinetDrawingDrop) => void;
  onRemove: (rowId: string) => void;
  // A front row put in a column (its number as rows keep it; one past the last: a new column at the right).
  onColumn: (rowIds: string[], column: number) => void;
  onPanel: (rowId: string, patch: { side?: CabinetPanelSide; height?: number; width?: number }) => void;
  onBox: (rowId: string, index: number, patch: { letter?: string; width?: number; depth?: number }) => void;
  // A drawer row's drawers dragged into a new order: their keys on it, top to bottom ("B#2") — or none, lowest at the
  // top again.
  onOrder: (rowId: string, refs: string[] | null) => void;
  // Fronts (by their group's key) dragged over or under the others in their column: before one of them, or — none — under
  // them all.
  onMoveFronts: (group: string, beforeGroup: string | null) => void;
  // A set-up front row (Doors / Drawers): how many fronts, or doors or drawer fronts.
  onFronts: (rowId: string, patch: { count?: number; mode?: "door" | "drawer" }) => void;
  onShowRow: (rowId: string) => void;
  // The cabinet made base, wall or tall (base and tall at the project's heights for them), or a wall one's height typed.
  onCabinet: (patch: { kind?: "base" | "wall" | "tall"; height?: number }) => void;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [view, setView] = useState<CabinetView>(DEFAULT_VIEW);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [showGaps, setShowGaps] = useState(true);
  const [showSizes, setShowSizes] = useState(true);
  const [showGrain, setShowGrain] = useState(true);
  const [selection, setSelection] = useState<Selection>(null);
  const [hoverPart, setHoverPart] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ part: string; x: number; y: number } | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  // The gap whose bubble's open to type it — and where on the face it was opened: it stays there while it's changed.
  const [gapOpen, setGapOpen] = useState<{ key: string; x: number; z: number } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [drag, setDrag] = useState<{ key: string; delta: number } | null>(null);
  // A drawer being dragged up or down: its key, and the order it'd make (all the drawers' keys, top to bottom).
  const [boxDrag, setBoxDrag] = useState<{ key: string; order: string[] } | null>(null);
  const boxDragRef = useRef<{ part: string; key: string; pointerId: number; startX: number; startY: number; moved: boolean; order: string[] | null } | null>(null);
  // Fronts being dragged up or down: their group's key, and the one they'd go over (none: under them all).
  const [frontDrag, setFrontDrag] = useState<{ key: string; before: string | null } | null>(null);
  const frontDragRef = useRef<{ part: string; key: string; pointerId: number; startX: number; startY: number; moved: boolean; before: string | null | undefined } | null>(null);
  const [dropAt, setDropAt] = useState<{ z: number; x0: number; x1: number } | null>(null);
  const [dropSide, setDropSide] = useState<{ side: CabinetPanelSide; x: number; y: number } | null>(null);
  const [size, setSize] = useState({ width: 800, height: 480 });
  const hostRef = useRef<HTMLDivElement | null>(null);
  const draggingItemRef = useRef<DragItem | null>(null);
  // A part type being dragged from the list: a copy of it lifted under the pointer, swinging, as the dashboard's project
  // cards do (lib/use-drag-ghost.tsx) — its own bubble faded till it's let go.
  const listGhost = useDragGhost();
  const [draggingType, setDraggingType] = useState("");
  const rightDownRef = useRef<{ x: number; y: number } | null>(null);
  const seamRef = useRef<{ key: string; pointerId: number; startX: number; startY: number; start: { x: number; z: number } | null; moved: boolean; delta: number } | null>(null);
  // (The view's zoom, for a tap — heard after it's drawn.)
  const zoomRef = useRef({ z: 1, x: 0, y: 0 });

  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      const box = el.getBoundingClientRect();
      setSize((prev) => (Math.abs(prev.width - box.width) < 0.5 && Math.abs(prev.height - box.height) < 0.5 ? prev : { width: Math.max(200, box.width), height: Math.max(200, box.height) }));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const baseLayout = useMemo(() => layoutCabinetDrawing(input), [input]);
  const dragGap = drag ? baseLayout.gaps.find((gap) => gap.key === drag.key) ?? null : null;
  const shownInput = useMemo(
    () => (frontDrag ? (moveFrontGroup(input, frontDrag.key, frontDrag.before)?.input ?? input) : boxDrag ? withDrawerOrder(input, boxDrag.order) : drag && dragGap ? withSizes(input, seamEdit(baseLayout, dragGap, drag.delta).sizes) : input),
    [baseLayout, boxDrag, drag, dragGap, frontDrag, input],
  );
  const layout = useMemo(() => (shownInput === input ? baseLayout : layoutCabinetDrawing(shownInput)), [baseLayout, input, shownInput]);
  const { model, infos, colors, arrows } = useMemo(() => buildModel(shownInput, layout, hidden), [hidden, layout, shownInput]);
  const faces = useMemo(() => cabinetModelFaces(model), [model]);
  const projected = useMemo(() => projectCabinetFaces(model, faces, view, size), [faces, model, size, view]);
  const projector = useMemo(() => cabinetViewProjector(model, view, size), [model, size, view]);
  const frontFaceY = input.cabinet.depth + Math.max(1, input.cabinet.frontThickness);
  const cab = input.cabinet;
  const faceWidth = Math.max(1, cab.width - baseLayout.ends.left - baseLayout.ends.right);
  const cabKind = cab.kind ?? (cab.wall ? "wall" : "base");
  const kindLabel = cabKind === "wall" ? "Wall" : cabKind === "tall" ? "Tall" : "Base";

  // The part picked here (its row's open under the drawing) — and, the rest of those open, all their parts lit up.
  const picked = selection && selectedRowIds.includes(selection.rowId) ? selection : null;
  const pickedPart = picked ? (picked.kind === "cabinet" ? "cab" : `${picked.kind}:${picked.key}`) : null;
  const rowParts = useMemo(() => {
    const rows = new Set(selectedRowIds.filter((rowId) => rowId !== picked?.rowId));
    if (!rows.size) return new Set<string>();
    return new Set(Array.from(infos.entries()).filter(([, info]) => info.rowId && rows.has(info.rowId)).map(([part]) => part));
  }, [infos, picked?.rowId, selectedRowIds]);

  // (And the fronts being dragged.)
  const dragParts = useMemo(
    () => new Set(frontDrag ? (input.fronts.find((group) => group.key === frontDrag.key)?.fronts ?? []).map((front) => `front:${front.key}`) : []),
    [frontDrag, input.fronts],
  );

  const svgPointOf = (clientX: number, clientY: number, zoom: { z: number; x: number; y: number }): [number, number] | null => {
    const box = hostRef.current?.getBoundingClientRect();
    if (!box) return null;
    return [(clientX - box.left - zoom.x) / zoom.z, (clientY - box.top - zoom.y) / zoom.z];
  };
  // The face drawn at a point on the screen (the nearest one there).
  const faceAt = (clientX: number, clientY: number, zoom: { z: number; x: number; y: number }) => {
    const point = svgPointOf(clientX, clientY, zoom);
    if (!point) return null;
    for (let i = projected.length - 1; i >= 0; i -= 1) if (inside(point, projected[i].screen)) return projected[i];
    return null;
  };
  const partAt = (clientX: number, clientY: number, zoom: { z: number; x: number; y: number }): string | null => faceAt(clientX, clientY, zoom)?.part ?? null;
  // Where a point on the screen is on the fronts' face (mm across and up) — none, looking along it.
  const facePointAt = (clientX: number, clientY: number, zoom: { z: number; x: number; y: number }): { x: number; z: number } | null => {
    const point = svgPointOf(clientX, clientY, zoom);
    if (!point) return null;
    const { centre, k } = projector;
    const a = (point[0] - size.width / 2) / k;
    const b = (size.height / 2 - point[1]) / k;
    const cy = Math.cos(view.yaw);
    const sy = Math.sin(view.yaw);
    const cp = Math.cos(view.pitch);
    const sp = Math.sin(view.pitch);
    if (Math.abs(cp * cy) < 0.05) return null;
    const c = (frontFaceY - centre[1] - a * sy + b * sp * cy) / (cp * cy);
    const z = b * cp + c * sp;
    const z1 = -b * sp + c * cp;
    const x = a * cy - z1 * sy;
    return { x: x + centre[0], z: z + centre[2] };
  };

  // (quiet: picked on the drawing only — its row told once its menu's closed, as showing it scrolls the rows, and a
  // scroll closes the menu.)
  const select = (part: string | null, quiet = false) => {
    const info = part ? infos.get(part) : null;
    setSelection(info ? { kind: info.kind, key: info.key, rowId: info.rowId } : null);
    if (!quiet) onSelectRow(info?.rowId || null);
  };
  const closeAll = () => {
    setMenu(null);
    setEditor(null);
    setGapOpen(null);
    setPending(null);
  };
  // Pressed and let go without moving: picked — or, the picked front's size pressed (the box in its middle), its edit box
  // opened there, as its menu's Edit does.
  const sizeDownRef = useRef<string | null>(null);
  const tapped = (part: string | null, clientX: number, clientY: number) => {
    closeAll();
    const box = hostRef.current?.getBoundingClientRect();
    if (box && !readOnly && picked?.kind === "front" && part === pickedPart && sizeDownRef.current === picked.key) {
      setEditor({ kind: "front", key: picked.key, x: clientX - box.left, y: clientY - box.top });
      return;
    }
    select(part);
  };
  const gestures = useView3dGestures({
    onTurn: (dx, dy) => setView((prev) => turnCabinetView(prev, dx, dy)),
    onTap: (x, y) => tapped(partAt(x, y, zoomRef.current), x, y),
  });
  const { attachTo, handlers, transform, zoom, zoomed, resetZoom, cursor } = gestures;
  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);
  const screenOf = (x: number, y: number, z: number): [number, number] => {
    const p = projector.project([x, y, z]);
    return [p[0] * zoom.z + zoom.x, p[1] * zoom.z + zoom.y];
  };
  const hostBox = () => hostRef.current?.getBoundingClientRect();
  // A part's middle on the screen (in the drawing's box).
  const partCentre = (part: string): [number, number] => {
    const seen = projected.filter((face) => face.part === part).flatMap((face) => face.screen);
    if (!seen.length) return [size.width / 2, size.height / 2];
    const mx = seen.reduce((sum, p) => sum + p[0], 0) / seen.length;
    const my = seen.reduce((sum, p) => sum + p[1], 0) / seen.length;
    return [mx * zoom.z + zoom.x, my * zoom.z + zoom.y];
  };

  const drawn = useMemo(
    () =>
      projected.map((face) => {
        const base = colors.get(face.part) ?? CARCASS;
        const shaded = mixCabinetColor(base, "#0F172A", (1 - face.light) * 0.32);
        const isPicked = face.part === pickedPart || rowParts.has(face.part) || dragParts.has(face.part);
        const hovered = !isPicked && face.part === hoverPart;
        return {
          key: face.key,
          points: pts(face.screen),
          // (Picked or pointed at: its own colour, lighter — the blue's in its outline.)
          fill: isPicked ? mixCabinetColor(shaded, "#FFFFFF", 0.22) : hovered ? mixCabinetColor(shaded, "#FFFFFF", 0.12) : shaded,
          stroke: isPicked ? "#1D4ED8" : "#000000",
          strokeOpacity: isPicked ? 0.95 : 0.8,
          width: isPicked ? 1.8 : 0.7,
        };
      }),
    [colors, dragParts, hoverPart, pickedPart, projected, rowParts],
  );
  // The grain arrows on the faces seen.
  const grainLines = showGrain
    ? arrows.flatMap((a) => {
        if (projector.turn(a.normal[0], a.normal[1], a.normal[2])[2] < 0.08) return [];
        const lift = 0.6;
        const from = projector.project([a.at[0] - a.axis[0] * a.half + a.normal[0] * lift, a.at[1] - a.axis[1] * a.half + a.normal[1] * lift, a.at[2] - a.axis[2] * a.half + a.normal[2] * lift]);
        const to = projector.project([a.at[0] + a.axis[0] * a.half + a.normal[0] * lift, a.at[1] + a.axis[1] * a.half + a.normal[1] * lift, a.at[2] + a.axis[2] * a.half + a.normal[2] * lift]);
        if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 14) return [];
        return [{ key: a.key, from, to }];
      })
    : [];

  // What's shown: its part types (the cabinet first).
  const shownTypes = useMemo(() => {
    const types = new Map<string, string>();
    for (const group of input.fronts) types.set(group.partType, group.color);
    for (const group of input.drawers) types.set(group.partType, group.color);
    for (const panel of input.panels) types.set(panel.partType, panel.color);
    return Array.from(types.entries()).map(([name, color]) => ({ name, color }));
  }, [input]);
  // (Shown and hidden by the eye on its bubble down the left, as the cabinet is — one that's not in that list now, by a
  // chip along the top.)
  const typesInIt = new Set(shownTypes.map(({ name }) => name));
  const listed = new Set(partTypes.map(({ name }) => name));
  const unlisted = shownTypes.filter(({ name }) => !listed.has(name));
  const isShown = (partType: string) => !hidden.has(partType);
  const cabinetShown = isShown(CABINET_KEY);
  const toggleType = (partType: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(partType)) next.delete(partType);
      else next.add(partType);
      return next;
    });

  // ---- Putting a part type in: clicked, or dropped on the cabinet.
  const frontsDefault = { doors: cab.width > 600 ? 2 : 1, drawers: 3 };
  const middleOfHost = () => ({ x: size.width / 2 - 130, y: size.height / 2 - 90 });
  const put = (type: DragItem, at?: { clientX: number; clientY: number }) => {
    if (readOnly) return;
    closeAll();
    // (Put in while its part type's hidden: shown again.)
    if (hidden.has(type.partType)) toggleType(type.partType);
    const box = hostBox();
    const spot = at && box ? { x: at.clientX - box.left, y: at.clientY - box.top } : middleOfHost();
    if (type.category === "door") {
      const drop = at ? dropFor(at.clientX, at.clientY) : null;
      setPending({ kind: "fronts", partType: type.partType, color: type.color, ...(drop ? { drop: drop.drop, line: drop.line } : {}), ...spot });
    } else if (type.category === "panel") {
      setPending({ kind: "panel", partType: type.partType, color: type.color, side: isKickType(type.partType) ? "kick" : at ? sideAt(at.clientX, at.clientY) : null, ...spot });
    } else if (type.category === "drawer") onAdd({ kind: "drawers", partType: type.partType });
    else onAdd({ kind: "row", partType: type.partType });
  };
  // A column's fronts as they're grouped (a row of doors, a bank), top to bottom: where each is.
  const groupsInColumn = (column: LaidColumn) => {
    const groups: Array<{ key: string; top: number; bottom: number }> = [];
    for (const slot of column.slots) {
      const last = groups[groups.length - 1];
      if (last && last.key === slot.group) last.bottom = slot.z0;
      else groups.push({ key: slot.group, top: slot.z1, bottom: slot.z0 });
    }
    return groups;
  };
  // Fronts dropped at a point: in the column it's over, above or below the fronts it's on (top half, above; bottom half,
  // below) — and where that is, for the line drawn there.
  const dropFor = (clientX: number, clientY: number): { drop: CabinetDrawingDrop; line: { z: number; x0: number; x1: number } } | null => {
    const p = facePointAt(clientX, clientY, zoom);
    const W = cab.width;
    const face = baseLayout.face;
    if (!baseLayout.columns.length) return { drop: { column: 0, beforeGroup: null }, line: { z: face.top - face.firstGap, x0: 0, x1: W } };
    if (!p) return null;
    const column =
      baseLayout.columns.find((c) => p.x >= c.x0 - input.gaps.across && p.x <= c.x1 + input.gaps.across) ??
      baseLayout.columns.slice().sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - p.x) - Math.abs((b.x0 + b.x1) / 2 - p.x))[0];
    const groups = groupsInColumn(column);
    let over = groups[0];
    let nearest = Infinity;
    for (const g of groups) {
      const off = p.z > g.top ? p.z - g.top : p.z < g.bottom ? g.bottom - p.z : 0;
      if (off < nearest) {
        over = g;
        nearest = off;
      }
    }
    const line = (z: number) => ({ z, x0: column.x0, x1: column.x1 });
    if (!over) return { drop: { column: column.index, beforeGroup: null }, line: line(column.floor + column.bottom) };
    if (p.z >= (over.top + over.bottom) / 2) return { drop: { column: column.index, beforeGroup: over.key }, line: line(over.top + input.gaps.between / 2) };
    const next = groups[groups.indexOf(over) + 1];
    return { drop: { column: column.index, beforeGroup: next?.key ?? null }, line: line(over.bottom - input.gaps.between / 2) };
  };
  // The side a panel dropped at a point goes against: the outside of an end, the back, the top or the bottom (or a panel
  // there — its side); anything else — the fronts, the inside seen through the front — the face: nearer its top, the top
  // of it; nearer its bottom, the bottom.
  const sideAt = (clientX: number, clientY: number): CabinetPanelSide | null => {
    const face = faceAt(clientX, clientY, zoom);
    if (!face) return null;
    const info = infos.get(face.part);
    const onFace = (): CabinetPanelSide => {
      const p = facePointAt(clientX, clientY, zoom);
      const z = p ? p.z : face.points.reduce((sum, point) => sum + point[2], 0) / Math.max(1, face.points.length);
      return z >= cab.height / 2 ? "frontTop" : "frontBottom";
    };
    if (info?.kind === "panel") return input.panels.find((panel) => panel.key === info.key)?.side ?? onFace();
    if (info?.kind !== "cabinet") return onFace();
    const piece = face.key.split("|")[1]?.split(":")[0] ?? "";
    const [nx, ny, nz] = face.normal;
    if (piece === "left" && nx < -0.5) return "left";
    if (piece === "right" && nx > 0.5) return "right";
    if (piece === "back" && ny < -0.5) return "back";
    if (piece === "bottom" && nz < -0.5) return "bottom";
    if ((piece === "top" || piece.startsWith("rail")) && nz > 0.5) return "top";
    if (piece === "kick") return "kick";
    return onFace();
  };
  const dragItemOf = (event: ReactDragEvent<HTMLDivElement>): DragItem | null => {
    if (draggingItemRef.current) return draggingItemRef.current;
    try {
      return JSON.parse(event.dataTransfer.getData(DRAG_MIME)) as DragItem;
    } catch {
      return null;
    }
  };
  const onDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (readOnly || !event.dataTransfer.types.includes(DRAG_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const item = draggingItemRef.current;
    const box = hostBox();
    if (item?.category === "door") {
      setDropAt(dropFor(event.clientX, event.clientY)?.line ?? null);
      setDropSide(null);
    } else if (item?.category === "panel" && box) {
      const side = sideAt(event.clientX, event.clientY);
      setDropAt(null);
      setDropSide(side ? { side, x: event.clientX - box.left, y: event.clientY - box.top } : null);
    } else {
      setDropAt(null);
      setDropSide(null);
    }
  };
  const onDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    if (readOnly || !event.dataTransfer.types.includes(DRAG_MIME)) return;
    event.preventDefault();
    const item = dragItemOf(event);
    setDropAt(null);
    setDropSide(null);
    draggingItemRef.current = null;
    setDraggingType("");
    listGhost.end();
    if (item) put(item, { clientX: event.clientX, clientY: event.clientY });
  };

  // ---- A gap's bubble: pressed and let go — opened to type it; dragged — the gap moved.
  const applyGap = (key: string, value: number) => {
    const gap = baseLayout.gaps.find((g) => g.key === key);
    if (gap && Number.isFinite(value) && value >= 0 && Math.abs(value - gap.value) > 0.01) onEdit(gapEdit(baseLayout, gap, value));
  };
  const onGapPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, gap: LaidGap) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    if (readOnly) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    seamRef.current = { key: gap.key, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, start: facePointAt(event.clientX, event.clientY, zoom), moved: false, delta: 0 };
  };
  const onGapPointerMove = (event: ReactPointerEvent<HTMLButtonElement>, gap: LaidGap) => {
    const seam = seamRef.current;
    if (!seam || seam.pointerId !== event.pointerId) return;
    if (!seam.moved && Math.hypot(event.clientX - seam.startX, event.clientY - seam.startY) < 4) return;
    if (!gap.draggable || !seam.start) return;
    seam.moved = true;
    const now = facePointAt(event.clientX, event.clientY, zoom);
    if (!now) return;
    // (mm up the face, or across it to the right — as seamEdit takes it.)
    const raw = gap.axis === "z" ? now.z - seam.start.z : now.x - seam.start.x;
    const [lo, hi] = seamLimits(baseLayout, gap);
    const delta = Math.round(Math.min(hi, Math.max(lo, raw)));
    seam.delta = delta;
    setDrag((prev) => (prev?.key === gap.key && prev.delta === delta ? prev : { key: gap.key, delta }));
  };
  const onGapPointerUp = (event: ReactPointerEvent<HTMLButtonElement>, gap: LaidGap) => {
    const seam = seamRef.current;
    if (!seam || seam.pointerId !== event.pointerId) return;
    seamRef.current = null;
    const delta = seam.delta;
    setDrag(null);
    if (seam.moved) {
      if (delta) onEdit(seamEdit(baseLayout, gap, delta));
      return;
    }
    setMenu(null);
    setEditor(null);
    setPending(null);
    setGapOpen({ key: gap.key, x: gap.x, z: gap.z });
  };

  const openEditorFor = (part: string, x?: number, y?: number) => {
    const info = infos.get(part);
    if (!info || info.kind === "cabinet" || readOnly) return;
    const at = x != null && y != null ? [x, y] : partCentre(part);
    setGapOpen(null);
    setPending(null);
    setEditor({ kind: info.kind, key: info.key, x: at[0], y: at[1] });
  };

  // ---- A drawer dragged up or down: among its row's others, before the first below where it's let go (of the column it's
  // over, with more than one) — the rest kept in their order.
  const canReorder = !readOnly && baseLayout.boxes.length > 1;
  const drawerKeys = () => drawerOrder(input).map(({ box }) => box.key);
  const groupOfBox = new Map(input.drawers.flatMap((group) => group.boxes.map((box) => [box.key, group] as const)));
  const orderFor = (key: string, clientX: number, clientY: number): string[] | null => {
    const at = facePointAt(clientX, clientY, zoom);
    const group = groupOfBox.get(key);
    if (!at || !group) return null;
    const laid = new Map(baseLayout.boxes.map((box) => [box.key, box]));
    const columnOfFront = new Map(baseLayout.fronts.map((front) => [front.key, front.column]));
    const cols = baseLayout.columns;
    const overColumn =
      cols.length > 1
        ? (cols.find((c) => at.x >= c.x0 && at.x <= c.x1) ?? cols.slice().sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - at.x) - Math.abs((b.x0 + b.x1) / 2 - at.x))[0]).index
        : null;
    const all = drawerKeys();
    const mine = all.filter((k) => groupOfBox.get(k) === group);
    const others = mine.filter((k) => k !== key);
    let index = -1;
    let lastThere = -1;
    others.forEach((k, i) => {
      const box = laid.get(k);
      if (!box) return;
      const column = box.front ? columnOfFront.get(box.front) : undefined;
      if (overColumn != null && column != null && column !== overColumn) return;
      lastThere = i;
      if (index < 0 && (box.z0 + box.z1) / 2 < at.z) index = i;
    });
    if (index < 0) index = lastThere >= 0 ? lastThere + 1 : others.length;
    const next = [...others.slice(0, index), key, ...others.slice(index)];
    let n = 0;
    return all.map((k) => (groupOfBox.get(k) === group ? next[n++] : k));
  };
  const startBoxDrag = (event: ReactPointerEvent<HTMLDivElement>): boolean => {
    if (!canReorder || event.button !== 0) return false;
    const part = partAt(event.clientX, event.clientY, zoom);
    const info = part ? infos.get(part) : undefined;
    if (!part || info?.kind !== "box") return false;
    event.currentTarget.setPointerCapture(event.pointerId);
    boxDragRef.current = { part, key: info.key, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false, order: null };
    return true;
  };
  const moveBoxDrag = (event: ReactPointerEvent<HTMLDivElement>): boolean => {
    const box = boxDragRef.current;
    if (!box || box.pointerId !== event.pointerId) return false;
    if (!box.moved && Math.hypot(event.clientX - box.startX, event.clientY - box.startY) < 5) return true;
    if (!box.moved) {
      box.moved = true;
      closeAll();
    }
    const order = orderFor(box.key, event.clientX, event.clientY);
    if (order) {
      box.order = order;
      setBoxDrag((prev) => (prev && prev.key === box.key && prev.order.join("|") === order.join("|") ? prev : { key: box.key, order }));
    }
    return true;
  };
  const endBoxDrag = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean): boolean => {
    const box = boxDragRef.current;
    if (!box || box.pointerId !== event.pointerId) return false;
    boxDragRef.current = null;
    setBoxDrag(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (cancelled) return true;
    if (!box.moved) {
      // (A press that didn't move: picked, as a tap on anything else is.)
      closeAll();
      select(box.part);
      return true;
    }
    const group = groupOfBox.get(box.key);
    const order = box.order;
    if (group && order && order.join("|") !== drawerKeys().join("|")) {
      const refOf = new Map(group.boxes.map((b) => [b.key, b.ref ?? ""]));
      const refs = order.filter((k) => refOf.has(k)).map((k) => refOf.get(k) ?? "").filter(Boolean);
      if (refs.length) onOrder(group.rowId, refs);
    }
    // (Dragged, not clicked: its row's left as it was — not opened.)
    return true;
  };

  // ---- Fronts dragged up or down: over the first of their column's others whose middle's below where they are.
  const frontGroupByFront = new Map(input.fronts.flatMap((group) => group.fronts.map((front) => [front.key, group.key] as const)));
  const columnOfGroup = (key: string) => baseLayout.columns.find((column) => column.slots.some((slot) => slot.group === key));
  // (There being others to go over or under.)
  const canMoveFront = (frontKey: string): boolean => {
    const key = frontGroupByFront.get(frontKey);
    const column = key && !readOnly ? columnOfGroup(key) : undefined;
    return Boolean(column && groupsInColumn(column).length > 1);
  };
  const startFrontDrag = (event: ReactPointerEvent<HTMLDivElement>): boolean => {
    if (event.button !== 0) return false;
    const part = partAt(event.clientX, event.clientY, zoom);
    const info = part ? infos.get(part) : undefined;
    const key = info?.kind === "front" ? frontGroupByFront.get(info.key) : undefined;
    if (!part || !info || !key || !canMoveFront(info.key)) return false;
    // (A finger turns the view, and two pinch it: fronts are dragged with one once they're picked.)
    if (event.pointerType === "touch" && !(picked?.kind === "front" && frontGroupByFront.get(picked.key) === key)) return false;
    event.currentTarget.setPointerCapture(event.pointerId);
    frontDragRef.current = { part, key, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false, before: undefined };
    return true;
  };
  const moveFrontDrag = (event: ReactPointerEvent<HTMLDivElement>): boolean => {
    const held = frontDragRef.current;
    if (!held || held.pointerId !== event.pointerId) return false;
    if (!held.moved && Math.hypot(event.clientX - held.startX, event.clientY - held.startY) < 5) return true;
    if (!held.moved) {
      held.moved = true;
      closeAll();
    }
    const at = facePointAt(event.clientX, event.clientY, zoom);
    const column = columnOfGroup(held.key);
    if (!at || !column) return true;
    const before = groupsInColumn(column).find((group) => group.key !== held.key && (group.top + group.bottom) / 2 < at.z)?.key ?? null;
    held.before = before;
    setFrontDrag((prev) => (prev && prev.key === held.key && prev.before === before ? prev : { key: held.key, before }));
    return true;
  };
  const endFrontDrag = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean): boolean => {
    const held = frontDragRef.current;
    if (!held || held.pointerId !== event.pointerId) return false;
    frontDragRef.current = null;
    setFrontDrag(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (cancelled) return true;
    // (A press that didn't move: picked, as a tap on anything else is.)
    // Dragged: its row's left as it was — not opened.
    if (!held.moved) tapped(held.part, event.clientX, event.clientY);
    else if (held.before !== undefined) onMoveFronts(held.key, held.before);
    return true;
  };

  // ---- A part's tools (along the top, picked; and its right-click menu).
  const frontGroupOf = (key: string) => frontGroupIn(input, key);
  const ownOf = (key: string, rowId: string) => ownFrontsIn(input, key, rowId);
  const columnChoices = (key: string) => columnChoicesIn(input, baseLayout, key, onColumn);
  const menuItems = (part: string): PieceMenuItem[] => {
    const info = infos.get(part);
    if (!info) return [];
    if (info.kind === "cabinet") {
      return [{ key: "hide", icon: <EyeOff size={15} />, label: "Hide the cabinet", run: () => toggleType(CABINET_KEY) }];
    }
    const items: PieceMenuItem[] = [];
    if (!readOnly) items.push({ key: "edit", icon: <Pencil size={15} />, label: "Edit", run: () => openEditorFor(part, (menu?.x ?? 0) - (hostBox()?.left ?? 0), (menu?.y ?? 0) - (hostBox()?.top ?? 0)) });
    items.push({ key: "row", icon: <ArrowDownToLine size={15} />, label: "Show its row", run: () => onShowRow(info.rowId) });
    if (!readOnly && (info.kind === "front" || info.kind === "panel" || info.kind === "box")) {
      items.push(...cabinetPartMenuItems({ input, layout: baseLayout, kind: info.kind, partKey: info.key, rowId: info.rowId, drawerHeights, onEdit, onFronts, onColumn, onPanel, onBox, onOrder }));
    }
    items.push({ key: "hide", icon: <EyeOff size={15} />, label: `Hide ${info.partType}`, run: () => toggleType(info.partType) });
    if (!readOnly) {
      items.push("divider");
      items.push({ key: "remove", icon: <Trash2 size={15} />, label: "Remove", danger: true, run: () => onRemove(info.rowId) });
    }
    return items;
  };

  // ---- The pills on the drawing: where a point of the face (or anything) is, on the view.
  const faceSeen = (x: number, z: number) => screenOf(x, frontFaceY + 0.5, z);
  const frontsShownFor = (keys: string[]) =>
    keys.some((key) => {
      const info = infos.get(`front:${key}`);
      return info ? isShown(info.partType) : false;
    });
  const gapPills = showGaps ? layout.gaps.filter((gap) => frontsShownFor([...gap.before, ...gap.after])).map((gap) => ({ gap, at: gapOpen?.key === gap.key ? faceSeen(gapOpen.x, gapOpen.z) : faceSeen(gap.x, gap.z) })) : [];
  // (Picked, its row open: its sizes on it, its tools along the top.)
  const selectedFront = picked?.kind === "front" ? layout.fronts.find((f) => f.key === picked.key) : undefined;
  const selectedBox = picked?.kind === "box" ? layout.boxes.find((b) => b.key === picked.key) : undefined;
  const selectedPanel = picked?.kind === "panel" ? layout.panels.find((p) => p.key === picked.key) : undefined;
  const anyFrontsShown = layout.fronts.some((f) => isShown(f.partType));
  // What's picked: its sizes along its edges, written on it (lib/cabinet-size-labels.ts) — a front's on its front; a
  // drawer's and a panel's on whichever of its sides are seen. Clear of the gaps' bubbles, the room-left pills and the front's own size.
  const edgeSizes = (() => {
    const item = selectedFront ?? selectedBox ?? selectedPanel;
    if (!item || !pickedPart || !isShown(item.partType) || drag) return [];
    const open = readOnly ? "" : " — click to type it";
    const sizes: CabinetPartSize[] = [];
    if (selectedFront) {
      sizes.push({ key: "height", axis: "z", text: fmt(selectedFront.height), title: `Its height${open}` });
      sizes.push({ key: "width", axis: "x", text: fmt(selectedFront.width), title: `Its width${open}` });
    } else if (selectedBox) {
      sizes.push({ key: "height", axis: "z", text: fmt(selectedBox.height), title: `Its height${open}` });
      sizes.push({ key: "width", axis: "x", text: fmt(selectedBox.x1 - selectedBox.x0), title: `Its width${open}` });
      sizes.push({ key: "depth", axis: "y", text: fmt(selectedBox.y1 - selectedBox.y0), title: `Its depth${open}` });
    } else if (selectedPanel) {
      // (Lying down, its height runs back to front; an end's width does.)
      const flat = selectedPanel.side === "top" || selectedPanel.side === "bottom";
      const end = selectedPanel.side === "left" || selectedPanel.side === "right";
      sizes.push({ key: "height", axis: flat ? "y" : "z", text: fmt(selectedPanel.height), title: `Its height${open}` });
      sizes.push({ key: "width", axis: end ? "y" : "x", text: fmt(selectedPanel.width), title: `Its width${open}` });
    }
    const obstacles: CabinetSizeObstacle[] = gapPills.map(({ gap, at }) => ({ x: (at[0] - zoom.x) / zoom.z, y: (at[1] - zoom.y) / zoom.z, halfWidth: (gapOpen?.key === gap.key ? 46 : 12) / zoom.z, halfHeight: 12 / zoom.z }));
    if (anyFrontsShown && layout.columns.length) {
      const pill = (at: [number, number], dx: number, dy: number, halfWidth: number) =>
        obstacles.push({ x: (at[0] + dx - zoom.x) / zoom.z, y: (at[1] + dy - zoom.y) / zoom.z, halfWidth: halfWidth / zoom.z, halfHeight: 12 / zoom.z });
      for (const column of layout.columns) {
        if (Math.abs(column.bottom) >= 0.5) pill(faceSeen((column.x0 + column.x1) / 2, column.floor + Math.max(0, column.bottom) / 2), 0, column.bottom < 0 ? 14 : 0, 40);
      }
      const across = layout.widthLeft < 0 ? 46 : 58;
      if (Math.abs(layout.widthLeft) >= 0.5) pill(faceSeen(layout.columns[layout.columns.length - 1].x1 + Math.max(0, layout.widthLeft) / 2, cab.height / 2), 8 + across, 0, across);
    }
    if (selectedFront && showSizes) {
      const [x, y] = projector.project([(selectedFront.x0 + selectedFront.x1) / 2, frontFaceY + 0.5, (selectedFront.z0 + selectedFront.z1) / 2]);
      obstacles.push({ x, y: y + (selectedFront.grain && showGrain ? 14 : 0) / zoom.z, halfWidth: 38 / zoom.z, halfHeight: 9 / zoom.z });
    }
    const fills = new Map(drawn.map((face) => [face.key, face.fill]));
    return cabinetSizeLabels({ part: pickedPart, sizes, faces: projected, projector, zoom: zoom.z, obstacles, facing: selectedFront ? [0, 1, 0] : undefined }).map((label) => {
      const fill = label.on ? fills.get(label.on) : undefined;
      return { ...label, part: pickedPart, color: fill ? contrastTextForFill(fill) : "var(--text-main)" };
    });
  })();
  const editorFront = editor?.kind === "front" ? baseLayout.fronts.find((f) => f.key === editor.key) : undefined;
  const editorBox = editor?.kind === "box" ? baseLayout.boxes.find((b) => b.key === editor.key) : undefined;
  const editorPanel = editor?.kind === "panel" ? baseLayout.panels.find((p) => p.key === editor.key) : undefined;
  const hoverInfo = hoverPart ? infos.get(hoverPart) : undefined;
  const pickedInfo = selection ? infos.get(selection.kind === "cabinet" ? "cab" : `${selection.kind}:${selection.key}`) : undefined;
  const pickedPartKey = selection ? (selection.kind === "cabinet" ? "cab" : `${selection.kind}:${selection.key}`) : "";

  const pillStyle = (tone: "plain" | "pick" | "warn" | "bad"): CSSProperties => {
    const color = tone === "pick" ? PICK : tone === "warn" ? "#B45309" : tone === "bad" ? CLASH : "#334155";
    return {
      borderColor: `color-mix(in srgb, ${color} 45%, transparent)`,
      backgroundColor: tone === "plain" ? "color-mix(in srgb, var(--panel-bg) 92%, transparent)" : `color-mix(in srgb, ${color} 14%, var(--panel-bg))`,
      color: tone === "plain" ? "var(--text-main)" : color,
    };
  };
  const chipClass = "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium transition hover:brightness-[0.97] disabled:cursor-default disabled:opacity-45";
  const divider = <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0" style={{ backgroundColor: "var(--glass-border)" }} />;

  // ---- Along the top: the picked part's tools.
  const pickedTools = (() => {
    if (!selection || !pickedInfo || (selection.kind !== "cabinet" && !picked)) return null;
    const name = <span className="max-w-[180px] truncate text-[11.5px] font-medium" style={{ color: "var(--text-main)" }}>{pickedInfo.title}</span>;
    const more = (
      <button
        type="button"
        className={chipClass}
        style={pillStyle("plain")}
        title="All its tools"
        onClick={(event) => {
          select(pickedPartKey, true);
          setMenu({ part: pickedPartKey, x: event.clientX, y: event.clientY + 12 });
        }}
      >
        <MoreHorizontal size={14} />
      </button>
    );
    const edit = readOnly ? null : (
      <button type="button" className={chipClass} style={pillStyle("plain")} onClick={() => openEditorFor(pickedPartKey)} title="Its sizes">
        <Pencil size={13} />
        Edit
      </button>
    );
    const remove =
      readOnly || selection.kind === "cabinet" ? null : (
        <button type="button" className={chipClass} style={pillStyle("bad")} onClick={() => onRemove(selection.rowId)} title="Take it out — its row too">
          <Trash2 size={13} />
          Remove
        </button>
      );
    if (selection.kind === "cabinet") return <>{name}{more}</>;
    if (selection.kind === "front") {
      const own = readOnly ? null : ownOf(selection.key, selection.rowId);
      return (
        <>
          {name}
          {own ? (
            <>
              <span className="inline-flex h-7 shrink-0 items-center rounded-full border p-0.5" style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-muted)" }}>
                {(["door", "drawer"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => mode !== own.mode && onFronts(selection.rowId, { mode })}
                    className={`${mode === own.mode ? "glass-shine " : ""}inline-flex h-6 items-center rounded-full px-2.5 text-[11.5px] font-medium`}
                    style={mode === own.mode ? { ...glassShineStyle("var(--brand)"), color: "#fff" } : { color: "var(--text-main)" }}
                  >
                    {mode === "door" ? "Doors" : "Drawers"}
                  </button>
                ))}
              </span>
              <span className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded-full border px-0.5" style={pillStyle("plain")}>
                <button type="button" disabled={own.count <= 1} onClick={() => onFronts(selection.rowId, { count: own.count - 1 })} className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-black/5 disabled:opacity-40" title="One fewer">
                  <Minus size={13} />
                </button>
                <span className="min-w-[48px] text-center text-[11.5px] font-medium">
                  {own.count} {own.mode === "door" ? (own.count === 1 ? "door" : "doors") : own.count === 1 ? "front" : "fronts"}
                </span>
                <button type="button" disabled={own.count >= 20} onClick={() => onFronts(selection.rowId, { count: own.count + 1 })} className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-black/5 disabled:opacity-40" title="One more">
                  <Plus size={13} />
                </button>
              </span>
            </>
          ) : null}
          {edit}
          {more}
          {remove}
        </>
      );
    }
    if (selection.kind === "box") {
      const box = baseLayout.boxes.find((b) => b.key === selection.key);
      const ordered = groupOfBox.get(selection.key)?.ordered;
      return (
        <>
          {name}
          {box && !readOnly && drawerHeights.length ? (
            <GlassDropdown
              value={drawerHeights.find((h) => h.letter.toLowerCase() === box.label.toLowerCase())?.letter ?? ""}
              options={drawerHeights.map((h) => ({ value: h.letter, label: `${h.letter} · ${h.mm}` }))}
              onChange={(letter) => onBox(box.rowId, box.index, { letter })}
              placeholder={box.label || "Height"}
              triggerClassName={chipClass}
              triggerStyle={pillStyle("plain")}
              triggerTitle="Its height"
              ariaLabel="Its height"
            />
          ) : null}
          {edit}
          {ordered && !readOnly ? (
            <button type="button" className={chipClass} style={pillStyle("plain")} onClick={() => onOrder(selection.rowId, null)} title="Its row's drawers lowest at the top again">
              <ArrowUpDown size={13} />
              Lowest at the top
            </button>
          ) : null}
          {more}
          {remove}
        </>
      );
    }
    const panel = input.panels.find((p) => p.key === selection.key);
    return (
      <>
        {name}
        {panel && !readOnly ? (
          <GlassDropdown
            value={panel.side}
            options={CABINET_PANEL_SIDES.map((side) => ({ value: side, label: CABINET_PANEL_SIDE_LABELS[side] }))}
            onChange={(side) => onPanel(panel.rowId, { side: side as CabinetPanelSide })}
            triggerClassName={chipClass}
            triggerStyle={pillStyle("plain")}
            triggerTitle="Where it goes"
            ariaLabel="Where it goes"
          />
        ) : null}
        {edit}
        {more}
        {remove}
      </>
    );
  })();

  return (
    <div className="flex min-h-0 flex-1 gap-3">
      {/* The cabinet, then what can go in it: its part types, one over another. */}
      <div className="glass-scroll flex w-[196px] shrink-0 flex-col gap-1.5 overflow-y-auto pb-1 pl-0.5 pr-1 pt-0.5">
        {/* (The master part type: filled in its colour, and bigger than those that go in it. Clicked: picked, its row open.) */}
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => {
              closeAll();
              select("cab", true);
              onShowRow(cabinetType.rowId);
            }}
            title={`The ${cabinetType.name} everything here goes in — click to open its row`}
            className="glass-shine flex h-11 w-full items-center gap-2 rounded-full border pl-3.5 pr-11 text-left text-[13.5px] font-medium hover:brightness-[1.06]"
            style={{ ...glassShineStyle(cabinetType.color), color: contrastTextForFill(cabinetType.color) }}
          >
            <Box size={17} className="shrink-0" style={{ opacity: cabinetShown ? 1 : 0.5 }} />
            <span className="min-w-0 flex-1 truncate">
              {cabinetType.name}
            </span>
          </button>
          <button
            type="button"
            onClick={() => toggleType(CABINET_KEY)}
            aria-pressed={cabinetShown}
            aria-label={cabinetShown ? "Hide the cabinet" : "Show the cabinet"}
            title={cabinetShown ? "Hide the cabinet" : "Show the cabinet"}
            className="absolute right-1.5 top-2 z-[1] inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-white/25"
            style={{ color: contrastTextForFill(cabinetType.color) }}
          >
            {cabinetShown ? <Eye size={16} /> : <EyeOff size={16} style={{ opacity: 0.7 }} />}
          </button>
        </div>
        <div aria-hidden="true" className="mx-2 my-2 h-px shrink-0" style={{ backgroundColor: "color-mix(in srgb, var(--text-main) 22%, transparent)" }} />
        {partTypes.map((type) => {
          const inIt = typesInIt.has(type.name);
          const on = !inIt || isShown(type.name);
          const ghostId = `cabinet-part-type-${uid}-${type.name}`;
          return (
            // (data-board-card-id: what the drag's copy is taken from, and glides back onto — its first child.)
            <div key={type.name} data-board-card-id={ghostId} className="relative shrink-0">
              <button
                type="button"
                id={ghostId}
                draggable={!readOnly}
                disabled={readOnly}
                title={type.category === "extra" || type.category === "custom" ? `${type.name}: a row under the cabinet — not drawn` : `Drag onto the cabinet, or click to put ${type.name} in`}
                onDragStart={(event) => {
                  const item: DragItem = { partType: type.name, color: type.color, category: type.category };
                  draggingItemRef.current = item;
                  event.dataTransfer.setData(DRAG_MIME, JSON.stringify(item));
                  event.dataTransfer.effectAllowed = "move";
                  setDraggingType(type.name);
                  if (listGhost.transparentImageRef.current) event.dataTransfer.setDragImage(listGhost.transparentImageRef.current, 0, 0);
                  listGhost.spawn(event, ghostId, { label: type.name, color: type.color });
                }}
                onDragEnd={() => {
                  // (Let go off the drawing: its copy glides back onto it. Dropped on it: gone already.)
                  listGhost.end(draggingItemRef.current ? ghostId : undefined);
                  setDraggingType("");
                  draggingItemRef.current = null;
                  setDropAt(null);
                  setDropSide(null);
                }}
                onClick={() => put({ partType: type.name, color: type.color, category: type.category })}
                className={`flex h-9 w-full cursor-grab items-center gap-2 rounded-full border pl-3 ${inIt ? "pr-10" : "pr-3"} text-left text-[12px] font-medium transition hover:brightness-[0.96] active:cursor-grabbing disabled:cursor-default ${inIt ? "" : "disabled:opacity-50"}`}
                style={{
                  borderColor: `color-mix(in srgb, ${type.color} 60%, var(--glass-border))`,
                  backgroundColor: `color-mix(in srgb, ${type.color} 22%, var(--panel-bg))`,
                  color: "var(--text-main)",
                  opacity: draggingType === type.name ? 0.4 : undefined,
                }}
              >
                <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15" style={{ backgroundColor: type.color, opacity: on ? 1 : 0.35 }} />
                <span className="min-w-0 flex-1 truncate">
                  {type.name}
                </span>
              </button>
              {/* (In the cabinet: its eye — those shown or hidden.) */}
              {inIt ? (
                <button
                  type="button"
                  onClick={() => toggleType(type.name)}
                  aria-pressed={on}
                  aria-label={on ? `Hide ${type.name}` : `Show ${type.name}`}
                  title={on ? `Hide ${type.name}` : `Show ${type.name}`}
                  className="absolute right-1 top-1 inline-flex h-7 w-7 items-center justify-center rounded-full transition hover:bg-black/10"
                  style={{ color: "var(--text-main)" }}
                >
                  {on ? <Eye size={15} /> : <EyeOff size={15} style={{ opacity: 0.6 }} />}
                </button>
              ) : null}
            </div>
          );
        })}
        {!partTypes.length ? (
          <p className="text-[12px] font-medium" style={{ color: "var(--text-main)" }}>
            No other part types yet (Company Settings › Part Types).
          </p>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {/* The toolbar: the view, what's shown, and the picked part's tools. */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!zoomed && Math.abs(view.yaw - DEFAULT_VIEW.yaw) < 1e-6 && Math.abs(view.pitch - DEFAULT_VIEW.pitch) < 1e-6}
            onClick={() => {
              setView(DEFAULT_VIEW);
              resetZoom();
            }}
            className={chipClass}
            style={pillStyle("plain")}
            title="Back to how it started"
          >
            <RotateCcw size={13} />
            Reset view
          </button>
          <button
            type="button"
            onClick={() => {
              setView({ yaw: 0, pitch: 0 });
              resetZoom();
            }}
            className={chipClass}
            style={pillStyle("plain")}
            title="Straight on from the front"
          >
            Front
          </button>
          {unlisted.length ? divider : null}
          {unlisted.map(({ name, color }) => {
            const on = isShown(name);
            return (
              <button key={name} type="button" onClick={() => toggleType(name)} className={chipClass} style={pillStyle("plain")} title={on ? `Hide ${name}` : `Show ${name}`}>
                <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full border border-black/20" style={{ backgroundColor: color, opacity: on ? 1 : 0.35 }} />
                <span>{name}</span>
                {on ? <Eye size={13} /> : <EyeOff size={13} style={{ opacity: 0.6 }} />}
              </button>
            );
          })}
          {divider}
          <button type="button" onClick={() => setShowGaps((v) => !v)} className={chipClass} style={pillStyle(showGaps ? "pick" : "plain")} title="The gaps' bubbles: click one to type it, drag it to move it">
            Gaps
          </button>
          <button type="button" onClick={() => setShowSizes((v) => !v)} className={chipClass} style={pillStyle(showSizes ? "pick" : "plain")} title="Each front's size on it">
            Sizes
          </button>
          {arrows.length ? (
            <button type="button" onClick={() => setShowGrain((v) => !v)} className={chipClass} style={pillStyle(showGrain ? "pick" : "plain")} title="Arrows on a grained board's pieces, the way the grain runs">
              Grain
            </button>
          ) : null}
          {pickedTools ? (
            <>
              {divider}
              {pickedTools}
            </>
          ) : null}
          {/* (Base, wall or tall — a wall one's height typed here; base and tall ones' the project's.) */}
          <span className="ml-auto inline-flex shrink-0 items-center gap-2">
            {readOnly ? (
              <span className="text-[11.5px] font-medium" style={{ color: "var(--text-main)" }}>
                {kindLabel}
              </span>
            ) : (
              <span className="inline-flex h-7 shrink-0 items-center rounded-full border p-0.5" style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-muted)" }}>
                {(["base", "wall", "tall"] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => kind !== cabKind && onCabinet({ kind })}
                    className={`${kind === cabKind ? "glass-shine " : ""}inline-flex h-6 items-center rounded-full px-2.5 text-[11.5px] font-medium`}
                    style={kind === cabKind ? { ...glassShineStyle("var(--brand)"), color: "#fff" } : { color: "var(--text-main)" }}
                    title={kind === "wall" ? "A wall cabinet — type its height" : `A ${kind} cabinet, at the project's ${kind === "base" ? "Base" : "Tall"} Cab Height`}
                  >
                    {kind === "base" ? "Base" : kind === "wall" ? "Wall" : "Tall"}
                  </button>
                ))}
              </span>
            )}
            <span className="inline-flex items-center gap-1 text-[11.5px] font-medium" style={{ color: "var(--text-main)" }}>
              {cabKind === "wall" && !readOnly ? (
                <input
                  key={cab.height}
                  defaultValue={fmt(cab.height)}
                  inputMode="decimal"
                  aria-label="Wall cabinet height"
                  title="The wall cabinet's height"
                  onFocus={(event) => event.currentTarget.select()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                    if (event.key === "Escape") {
                      event.currentTarget.value = fmt(cab.height);
                      event.currentTarget.blur();
                    }
                  }}
                  onBlur={(event) => {
                    const value = Number.parseFloat(event.currentTarget.value.replace(/[^\d.]/g, ""));
                    if (Number.isFinite(value) && value > 0 && Math.abs(value - cab.height) > 0.05) onCabinet({ height: value });
                    else event.currentTarget.value = fmt(cab.height);
                  }}
                  className="h-7 w-[58px] rounded-full border px-2 text-center text-[11.5px] font-medium outline-none"
                  style={{ ...pillStyle("plain"), color: "var(--text-main)" }}
                />
              ) : (
                fmt(cab.height)
              )}
              <span>
                × {fmt(cab.width)} × {fmt(cab.depth)}
              </span>
            </span>
          </span>
        </div>

        <div
          ref={(el) => {
            hostRef.current = el;
            attachTo(el);
          }}
          className="relative min-h-[300px] flex-1 overflow-hidden rounded-[14px] border"
          style={{
            touchAction: "none",
            cursor: boxDrag || frontDrag ? "grabbing" : hoverInfo && ((canReorder && hoverInfo.kind === "box") || (hoverInfo.kind === "front" && canMoveFront(hoverInfo.key))) ? "grab" : hoverPart ? "pointer" : cursor,
            borderColor: "var(--glass-border)",
            backgroundColor: "color-mix(in srgb, var(--panel-muted) 70%, transparent)",
          }}
          {...handlers}
          onPointerDown={(event) => {
            if (event.button === 2) rightDownRef.current = { x: event.clientX, y: event.clientY };
            sizeDownRef.current = (event.target as Element).closest("[data-front-size]")?.getAttribute("data-front-size") ?? null;
            // (A drawer, or fronts with others over or under them, pressed: dragged up or down, into another order — not the
            // view moved.)
            if (startBoxDrag(event) || startFrontDrag(event)) return;
            handlers.onPointerDown(event);
          }}
          onPointerUp={(event) => {
            if (endBoxDrag(event, false) || endFrontDrag(event, false)) return;
            handlers.onPointerUp(event);
          }}
          onPointerCancel={(event) => {
            if (endBoxDrag(event, true) || endFrontDrag(event, true)) return;
            handlers.onPointerCancel(event);
          }}
          onPointerMove={(event) => {
            if (moveBoxDrag(event) || moveFrontDrag(event)) return;
            handlers.onPointerMove(event);
            if (event.buttons !== 0) return;
            const part = partAt(event.clientX, event.clientY, zoom);
            setHoverPart((prev) => (prev === part ? prev : part));
          }}
          onPointerLeave={() => setHoverPart(null)}
          onContextMenu={(event) => {
            event.preventDefault();
            const down = rightDownRef.current;
            rightDownRef.current = null;
            // (Not the end of a right-drag that turned it.)
            if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) return;
            const part = partAt(event.clientX, event.clientY, zoom);
            setEditor(null);
            setGapOpen(null);
            setPending(null);
            if (!part) {
              setMenu(null);
              return;
            }
            select(part, true);
            setMenu({ part, x: event.clientX, y: event.clientY });
          }}
          onDragOver={onDragOver}
          onDragLeave={(event) => {
            if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
            setDropAt(null);
            setDropSide(null);
          }}
          onDrop={onDrop}
        >
          <svg width={size.width} height={size.height} viewBox={`0 0 ${size.width} ${size.height}`} className="absolute inset-0 select-none" role="img" aria-label="The cabinet in 3D — drag to move it, right-drag to turn it, scroll to zoom">
            <defs>
              <marker id={`${uid}-grain`} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#0F172A" fillOpacity={0.6} />
              </marker>
            </defs>
            <g transform={transform}>
              {drawn.map((face) => (
                <polygon
                  key={face.key}
                  points={face.points}
                  fill={face.fill}
                  stroke={face.stroke}
                  strokeOpacity={face.strokeOpacity}
                  strokeWidth={face.width}
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {/* The grain, on a grained board's pieces. */}
              {grainLines.map((line) => (
                <line
                  key={`grain${line.key}`}
                  x1={line.from[0]}
                  y1={line.from[1]}
                  x2={line.to[0]}
                  y2={line.to[1]}
                  stroke="#0F172A"
                  strokeOpacity={0.55}
                  strokeWidth={1.4}
                  markerStart={`url(#${uid}-grain)`}
                  markerEnd={`url(#${uid}-grain)`}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              ))}
              {/* The room left under each column's fronts. */}
              {anyFrontsShown
                ? layout.columns
                    .filter((column) => column.bottom > 0.5)
                    .map((column) => {
                      const corners = [
                        projector.project([column.x0, frontFaceY + 0.5, column.floor]),
                        projector.project([column.x1, frontFaceY + 0.5, column.floor]),
                        projector.project([column.x1, frontFaceY + 0.5, column.floor + column.bottom]),
                        projector.project([column.x0, frontFaceY + 0.5, column.floor + column.bottom]),
                      ];
                      return <polygon key={`room${column.index}`} points={pts(corners)} fill="#F59E0B" fillOpacity={0.1} stroke="#D97706" strokeDasharray="5 4" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />;
                    })
                : null}
              {/* What's picked: its sizes along its edges — on the part itself, so they turn with it. Clicked to type them. */}
              {edgeSizes.map((item) => (
                <text
                  key={item.key}
                  transform={item.matrix}
                  fontSize={item.size}
                  fontWeight={600}
                  textAnchor="middle"
                  className="select-none"
                  style={{ fill: item.color, cursor: readOnly ? undefined : "pointer" }}
                  pointerEvents={readOnly ? "none" : undefined}
                  onPointerDown={(event) => {
                    if (event.button === 0) event.stopPropagation();
                  }}
                  onClick={(event) => {
                    const box = hostBox();
                    if (box) openEditorFor(item.part, event.clientX - box.left, event.clientY - box.top);
                  }}
                >
                  <title>{item.title}</title>
                  {item.text}
                </text>
              ))}
              {/* Where fronts will go, dropped there. */}
              {(() => {
                const line = dropAt ?? (pending?.kind === "fronts" ? pending.line : undefined);
                return line ? (
                  <polyline
                    points={pts([projector.project([line.x0, frontFaceY + 1, line.z]), projector.project([line.x1, frontFaceY + 1, line.z])])}
                    fill="none"
                    stroke={PICK}
                    strokeWidth={4}
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                  />
                ) : null;
              })()}
            </g>
          </svg>

          {/* Each front's size on it — where there's room for it. */}
          {showSizes
            ? layout.fronts
                .filter((front) => isShown(front.partType))
                .map((front) => {
                  const a = faceSeen(front.x0, front.z0);
                  const b = faceSeen(front.x1, front.z1);
                  if (Math.abs(b[0] - a[0]) < 64 || Math.abs(b[1] - a[1]) < 22) return null;
                  const at = faceSeen((front.x0 + front.x1) / 2, (front.z0 + front.z1) / 2);
                  // (The picked one's: clicked, its edit box opens — and still dragged by it, as by the rest of the front.)
                  const opens = !readOnly && pickedPart === `front:${front.key}`;
                  return (
                    <span
                      key={`size${front.key}`}
                      data-front-size={front.key}
                      title={opens ? "Click to type its height and width" : undefined}
                      className={`${opens ? "cursor-pointer bg-white/75 hover:bg-white hover:shadow-sm" : "pointer-events-none bg-white/75"} absolute -translate-x-1/2 -translate-y-1/2 select-none whitespace-nowrap rounded-full px-1.5 text-[11px] font-medium`}
                      style={{ left: at[0], top: at[1] + (front.grain && showGrain ? 14 : 0), color: "#0F172A" }}
                    >
                      {fmt(front.height)} × {fmt(front.width)}
                    </span>
                  );
                })
            : null}
          {/* A drawer that won't fit: why, under it. */}
          {layout.boxes
            .filter((box) => box.clash && isShown(box.partType))
            .map((box) => {
              const at = screenOf((box.x0 + box.x1) / 2, box.y1, box.z0);
              return (
                <span key={`clash${box.key}`} className="pointer-events-none absolute z-[2] -translate-x-1/2 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium" style={{ left: at[0], top: at[1] + 6, ...pillStyle("bad") }}>
                  {box.label ? `${box.label}: ` : ""}
                  {box.clash}
                </span>
              );
            })}
          {/* The gaps: a bubble each — clicked, typed where it is. */}
          {gapPills.map(({ gap, at }) => (
            <GapPill
              key={`gap${gap.key}`}
              x={at[0]}
              y={at[1]}
              label={gap.label}
              value={gap.value}
              open={!readOnly && gapOpen?.key === gap.key}
              closedStyle={pillStyle(drag?.key === gap.key ? "pick" : "plain")}
              cursor={readOnly ? "default" : gap.draggable ? (gap.axis === "z" ? "ns-resize" : "ew-resize") : "pointer"}
              title={`${gap.label}: ${fmt(gap.value)}${readOnly ? "" : gap.draggable ? " — click to type it, drag to move it" : " — click to type it"}`}
              onPointerDown={(event) => onGapPointerDown(event, gap)}
              onPointerMove={(event) => onGapPointerMove(event, gap)}
              onPointerUp={(event) => onGapPointerUp(event, gap)}
              onPointerCancel={() => {
                seamRef.current = null;
                setDrag(null);
              }}
              onApply={(value) => applyGap(gap.key, value)}
              onClose={() => setGapOpen((prev) => (prev?.key === gap.key ? null : prev))}
            />
          ))}
          {/* The room left (or how far over), under each column and across. */}
          {anyFrontsShown
            ? layout.columns
                .filter((column) => Math.abs(column.bottom) >= 0.5)
                .map((column) => {
                  const at = faceSeen((column.x0 + column.x1) / 2, column.floor + (column.bottom > 0 ? column.bottom / 2 : 0));
                  const over = column.bottom < 0;
                  return (
                    <button
                      key={`fit${column.index}`}
                      type="button"
                      disabled={readOnly || Boolean(drag)}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={() => onEdit({ ...fitHeightEdit(baseLayout, column.index), fills: true })}
                      title={over ? "The fronts go past the bottom — click to make the bottom one shorter to fit" : "Room left under the fronts — click to make the bottom one taller to fill it"}
                      className="absolute z-[2] inline-flex h-6 -translate-x-1/2 -translate-y-1/2 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-[11px] font-medium shadow-sm disabled:cursor-default"
                      style={{ left: at[0], top: at[1] + (over ? 14 : 0), ...pillStyle(over ? "bad" : "warn") }}
                    >
                      {over ? `${fmt(-column.bottom)} over` : `${fmt(column.bottom)} left`}
                      {readOnly ? null : <span className="underline">Fit</span>}
                    </button>
                  );
                })
            : null}
          {anyFrontsShown && layout.columns.length && Math.abs(layout.widthLeft) >= 0.5
            ? (() => {
                const last = layout.columns[layout.columns.length - 1];
                const at = faceSeen(last.x1 + Math.max(0, layout.widthLeft) / 2, cab.height / 2);
                const over = layout.widthLeft < 0;
                return (
                  <button
                    type="button"
                    disabled={readOnly || Boolean(drag)}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => onEdit({ ...fitWidthEdit(input, baseLayout), fills: true })}
                    title={over ? "The fronts are wider than the cabinet — click to fit them across it" : "Room left across the fronts — click to make them wide enough to fill it"}
                    className="absolute z-[2] inline-flex h-6 -translate-y-1/2 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-[11px] font-medium shadow-sm disabled:cursor-default"
                    style={{ left: at[0] + 8, top: at[1], ...pillStyle(over ? "bad" : "warn") }}
                  >
                    {over ? `${fmt(-layout.widthLeft)} too wide` : `${fmt(layout.widthLeft)} left across`}
                    {readOnly ? null : <span className="underline">Fit</span>}
                  </button>
                );
              })()
            : null}
          {/* Where a panel being dragged in would go. */}
          {dropSide ? (
            // (Over the pointer — what's being dragged hangs under it; right at the top, under that.)
            <span className="pointer-events-none absolute z-[5] -translate-x-1/2 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11.5px] font-medium shadow-sm" style={{ left: dropSide.x, top: dropSide.y < 44 ? dropSide.y + 56 : dropSide.y - 38, ...pillStyle("pick") }}>
              {CABINET_PANEL_SIDE_LABELS[dropSide.side]}
            </span>
          ) : null}

          {/* A front's, a drawer's or a panel's sizes, typed. */}
          {editor && (editorFront || editorBox || editorPanel) ? (
            <InlineEditor
              key={`${editor.kind}${editor.key}`}
              x={editor.x}
              y={editor.y}
              hostWidth={size.width}
              hostHeight={size.height}
              title={editorFront ? editorFront.name || editorFront.partType : editorBox ? `${editorBox.name || editorBox.partType} — ${editorBox.label || "drawer"}` : `${editorPanel!.name || editorPanel!.partType}`}
              fields={
                editorFront
                  ? [
                      { key: "h", label: "Height", value: fmt(editorFront.height) },
                      { key: "w", label: "Width", value: fmt(editorFront.width) },
                    ]
                  : editorBox
                    ? [
                        { key: "w", label: "Width", value: fmt(editorBox.width) },
                        { key: "d", label: "Depth", value: fmt(editorBox.depth) },
                      ]
                    : [
                        { key: "h", label: "Height", value: fmt(editorPanel!.height) },
                        { key: "w", label: "Width", value: fmt(editorPanel!.width) },
                      ]
              }
              letters={editorBox ? { options: drawerHeights, value: editorBox.label, onPick: (letter) => onBox(editorBox.rowId, editorBox.index, { letter }) } : undefined}
              sides={editorPanel ? { value: editorPanel.side, onPick: (side) => onPanel(editorPanel.rowId, { side }) } : undefined}
              onCancel={() => setEditor(null)}
              onSave={(values) => {
                setEditor(null);
                if (editorFront) {
                  // (Kept at what's typed, the other fronts made to suit.)
                  const h = numberIn(values.h);
                  const w = numberIn(values.w);
                  const typed: { height?: number; width?: number } = {};
                  if (Number.isFinite(h) && h > 0 && Math.abs(h - editorFront.height) > 0.05) typed.height = h;
                  if (Number.isFinite(w) && w > 0 && Math.abs(w - editorFront.width) > 0.05) typed.width = w;
                  const edit = typedFrontEdit(input, baseLayout, editorFront.key, typed);
                  if (edit.sizes.length) onEdit(edit);
                } else if (editorBox) {
                  const w = numberIn(values.w);
                  const d = numberIn(values.d);
                  const patch: { width?: number; depth?: number } = {};
                  if (Number.isFinite(w) && w > 0 && Math.abs(w - editorBox.width) > 0.01) patch.width = w;
                  if (Number.isFinite(d) && d > 0 && Math.abs(d - editorBox.depth) > 0.01) patch.depth = d;
                  if (Object.keys(patch).length) onBox(editorBox.rowId, editorBox.index, patch);
                } else if (editorPanel) {
                  const h = numberIn(values.h);
                  const w = numberIn(values.w);
                  const patch: { height?: number; width?: number } = {};
                  if (Number.isFinite(h) && h > 0 && Math.abs(h - editorPanel.height) > 0.01) patch.height = h;
                  if (Number.isFinite(w) && w > 0 && Math.abs(w - editorPanel.width) > 0.01) patch.width = w;
                  if (Object.keys(patch).length) onPanel(editorPanel.rowId, patch);
                }
              }}
            />
          ) : null}

          {/* A part type put in: how many fronts, or where a panel goes and its size. */}
          {pending?.kind === "fronts" ? (
            <FrontsBox
              key={`fronts${pending.partType}${pending.x}${pending.y}`}
              x={pending.x}
              y={pending.y}
              hostWidth={size.width}
              hostHeight={size.height}
              partType={pending.partType}
              color={pending.color}
              defaults={frontsDefault}
              onCancel={() => setPending(null)}
              onAdd={(drawers, count) => {
                setPending(null);
                onAdd({ kind: drawers ? "drawerFronts" : "doors", partType: pending.partType, count }, pending.drop);
              }}
            />
          ) : pending?.kind === "panel" ? (
            <PanelBox
              key={`panel${pending.partType}${pending.x}${pending.y}`}
              x={pending.x}
              y={pending.y}
              hostWidth={size.width}
              hostHeight={size.height}
              partType={pending.partType}
              color={pending.color}
              initialSide={pending.side}
              cabinet={cab}
              faceWidth={faceWidth}
              boards={boards}
              onCancel={() => setPending(null)}
              onAdd={(side, entry) => {
                setPending(null);
                onAdd({ kind: "panel", partType: pending.partType, side, entry });
              }}
            />
          ) : null}
        </div>
      </div>

      <DragGhostLayer controller={listGhost} />
      {menu ? (
        <PieceContextMenu
          blackText
          x={menu.x}
          y={menu.y}
          title={infos.get(menu.part)?.title ?? "Part"}
          subtitle={infos.get(menu.part)?.clash || infos.get(menu.part)?.subtitle}
          items={menuItems(menu.part)}
          onClose={() => {
            const rowId = infos.get(menu.part)?.rowId;
            setMenu(null);
            if (rowId) onSelectRow(rowId);
          }}
        />
      ) : null}
    </div>
  );
}

// A gap's bubble: its number, small and round — pressed and let go, or dragged (the page's handlers). Open: it grows out
// from its number, which stays where it is — typed over there (picked out to), a red − and a green + sliding out either
// side (a mm at a time, put in straight away) — and shrinks back to it, closed. Enter or clicking away keeps it; Escape
// leaves it.
const GAP_PILL_MOVES = "transition-[width,height,font-size,opacity,transform] motion-reduce:transition-none";
// (Springing open, as the gap bubbles in the cutlist's rows do; closing without.)
const GAP_PILL_OPENS = "duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)]";
const GAP_PILL_CLOSES = "duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]";
function GapPill({
  x,
  y,
  label,
  value,
  open,
  closedStyle,
  cursor,
  title,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onApply,
  onClose,
}: {
  x: number;
  y: number;
  label: string;
  value: number;
  open: boolean;
  closedStyle: CSSProperties;
  cursor: string;
  title: string;
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerCancel: () => void;
  onApply: (value: number) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(fmt(value));
  // (Opened: the value as it is now.)
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setText(fmt(value));
  }
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, [open]);
  const step = (by: number) => {
    const now = numberIn(text);
    const next = Math.max(0, Math.round(((Number.isFinite(now) ? now : value) + by) * 10) / 10);
    setText(fmt(next));
    onApply(next);
    inputRef.current?.focus({ preventScroll: true });
  };
  const keep = () => {
    const v = numberIn(text);
    if (Number.isFinite(v)) onApply(v);
    onClose();
  };
  // (Open, only as wide as it needs: its number — room for three figures, more as they're typed — a − and a + each side
  // of it, the same 3px round them as above and below.)
  const numberWidth = Math.max(3, text.length) * 7 + 6;
  const stepAt = Math.round(numberWidth / 2) + 13;
  const moves = `${GAP_PILL_MOVES} ${open ? GAP_PILL_OPENS : GAP_PILL_CLOSES}`;
  const stepButton = (by: number) => {
    return (
      <button
        type="button"
        tabIndex={-1}
        disabled={!open}
        aria-hidden={!open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => step(by)}
        className={`glass-shine absolute left-1/2 top-1/2 inline-flex h-6 w-6 items-center justify-center rounded-full border font-semibold text-white hover:brightness-95 ${moves}`}
        // (As the cutlist rows' X and + are: round, with the glass shine — red and green.)
        style={glassShineStyle(by < 0 ? "var(--danger)" : "#16A34A", {
          opacity: open ? 1 : 0,
          pointerEvents: open ? "auto" : "none",
          transform: `translate(calc(-50% + ${open ? Math.sign(by) * stepAt : 0}px), -50%) scale(${open ? 1 : 0.3})`,
        })}
        title={by < 0 ? "1 less" : "1 more"}
        aria-label={by < 0 ? "1 less" : "1 more"}
      >
        {by < 0 ? <Minus size={12} strokeWidth={2.8} /> : <Plus size={14} strokeWidth={2.8} />}
      </button>
    );
  };
  return (
    <div
      className={`absolute -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full border font-semibold ${open ? "z-[7] shadow-lg" : "z-[2] shadow-sm"} ${moves}`}
      style={{
        left: x,
        top: y,
        // (Round its number, small; open, with room for − and +.)
        width: open ? 2 * (stepAt + 12 + 3) + 2 : Math.max(20, fmt(value).length * 6 + 12),
        height: open ? 32 : 20,
        fontSize: open ? 13 : 10.5,
        ...(open ? { borderColor: `color-mix(in srgb, ${PICK} 55%, transparent)`, backgroundColor: "var(--panel-bg)", color: "var(--text-main)" } : closedStyle),
      }}
      title={open ? label : title}
      onPointerDown={open ? (event) => event.stopPropagation() : undefined}
      onKeyDown={
        open
          ? (event) => {
              event.stopPropagation();
              if (event.key === "Escape") onClose();
              else if (event.key === "Enter") keep();
            }
          : undefined
      }
    >
      {stepButton(-1)}
      {stepButton(1)}
      {open ? (
        <input
          ref={inputRef}
          inputMode="decimal"
          aria-label={label}
          value={text}
          onChange={(event) => setText(event.target.value.replace(/[^\d.,]/g, ""))}
          onBlur={keep}
          className="absolute left-1/2 top-1/2 h-6 -translate-x-1/2 -translate-y-1/2 bg-transparent p-0 text-center font-semibold leading-none outline-none"
          style={{ fontSize: "inherit", width: numberWidth }}
        />
      ) : (
        <button
          type="button"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          className="absolute inset-0 flex items-center justify-center rounded-full font-semibold leading-none"
          style={{ cursor, fontSize: "inherit" }}
        >
          {fmt(value)}
        </button>
      )}
    </div>
  );
}

const boxShell = (width: number): CSSProperties => ({
  width,
  borderColor: "var(--glass-border)",
  backgroundColor: "var(--glass-modal-bg)",
  backdropFilter: "blur(12px) saturate(220%)",
  WebkitBackdropFilter: "blur(12px) saturate(220%)",
  boxShadow: "inset 0 0 0 999px color-mix(in srgb, var(--panel-bg) 22%, transparent), var(--shadow-glass)",
});
const fieldClass = "h-8 w-full rounded-[8px] border px-2 text-[12.5px] font-medium outline-none focus:border-[var(--brand)]";
const fieldStyle: CSSProperties = { borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" };
const chipStyle = (on: boolean): CSSProperties => (on ? { ...glassShineStyle("var(--brand)"), color: "#fff" } : { borderColor: "var(--glass-border)", backgroundColor: "var(--panel-muted)", color: "var(--text-main)" });

// A board's sheet size before its name, as the cutlist's board dropdowns have it.
function BoardSheetPill({ size }: { size: string }) {
  return (
    <span className="inline-flex h-5 min-w-[28px] items-center justify-center rounded-full px-2 text-[10px] font-medium" style={{ backgroundColor: "color-mix(in srgb, var(--text-main) 11%, transparent)", color: "var(--text-main)" }}>
      {size}
    </span>
  );
}

function BoxTitle({ title, color, onCancel }: { title: string; color: string; onCancel: () => void }) {
  return (
    <div className="mb-2 flex items-center gap-2">
      <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15" style={{ backgroundColor: color }} />
      <p className="min-w-0 flex-1 truncate text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
        {title}
      </p>
      <button type="button" onClick={onCancel} className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-black/5" aria-label="Close" style={{ color: "var(--text-main)" }}>
        <X size={14} />
      </button>
    </div>
  );
}

// How many fronts, put in: doors side by side or drawer fronts one over another (a bank — the Cutlist Entry's Doors or
// Drawers), its count picked out to type over, − and + either side. Enter puts them in; Escape leaves it.
function FrontsBox({
  x,
  y,
  hostWidth,
  hostHeight,
  partType,
  color,
  defaults,
  onAdd,
  onCancel,
}: {
  x: number;
  y: number;
  hostWidth: number;
  hostHeight: number;
  partType: string;
  color: string;
  defaults: { doors: number; drawers: number };
  onAdd: (drawers: boolean, count: number) => void;
  onCancel: () => void;
}) {
  const [drawers, setDrawers] = useState(false);
  const [text, setText] = useState(String(defaults.doors));
  const [typed, setTyped] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  const count = Math.max(1, Math.min(20, Math.floor(numberIn(text)) || 1));
  const width = 252;
  const step = (by: number) => {
    setTyped(true);
    setText(String(Math.max(1, Math.min(20, count + by))));
    inputRef.current?.focus();
  };
  const pick = (next: boolean) => {
    setDrawers(next);
    if (!typed) setText(String(next ? defaults.drawers : defaults.doors));
    inputRef.current?.focus();
  };
  return (
    <div
      className="absolute z-[8] rounded-[12px] border p-3"
      style={{ ...boxShell(width), left: clamp(x + 10, 8, hostWidth - width - 8), top: clamp(y + 10, 8, hostHeight - 190) }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") onCancel();
        else if (event.key === "Enter") onAdd(drawers, count);
      }}
    >
      <BoxTitle title={partType} color={color} onCancel={onCancel} />
      <div className="mb-2 flex rounded-full border p-0.5" style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-muted)" }}>
        {[false, true].map((on) => (
          <button
            key={String(on)}
            type="button"
            onClick={() => pick(on)}
            className={`${on === drawers ? "glass-shine " : ""}inline-flex h-7 flex-1 items-center justify-center rounded-full text-[12px] font-medium`}
            style={on === drawers ? { ...glassShineStyle("var(--brand)"), color: "#fff" } : { color: "var(--text-main)" }}
          >
            {on ? "Drawers" : "Doors"}
          </button>
        ))}
      </div>
      <p className="mb-1 text-[11px] font-medium" style={{ color: "var(--text-main)" }}>
        {drawers ? "How many drawer fronts (one over another)" : "How many doors (side by side)"}
      </p>
      <div className="flex items-center gap-1.5">
        <button type="button" onClick={() => step(-1)} disabled={count <= 1} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border disabled:opacity-40" style={fieldStyle} aria-label="One fewer">
          <Minus size={14} />
        </button>
        <input
          ref={inputRef}
          inputMode="numeric"
          value={text}
          onChange={(event) => {
            setTyped(true);
            setText(event.target.value.replace(/[^\d]/g, "").slice(0, 2));
          }}
          className={`${fieldClass} text-center`}
          style={fieldStyle}
          aria-label="How many"
        />
        <button type="button" onClick={() => step(1)} disabled={count >= 20} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border disabled:opacity-40" style={fieldStyle} aria-label="One more">
          <Plus size={14} />
        </button>
      </div>
      <div className="mt-2.5 flex justify-end gap-1.5">
        <button type="button" onClick={onCancel} className="inline-flex h-7 items-center rounded-full border px-3 text-[12px] font-medium" style={{ borderColor: "var(--glass-border)", color: "var(--text-main)" }}>
          Cancel
        </button>
        <button type="button" onClick={() => onAdd(drawers, count)} className="glass-shine inline-flex h-7 items-center rounded-full border px-3 text-[12px] font-medium text-white" style={glassShineStyle("var(--brand)")}>
          Put in
        </button>
      </div>
    </div>
  );
}

// A panel put in: where it goes (picked already, dropped on a side), its size (worked out for its side until typed), how
// many in one cabinet, its board and its edges. Enter puts it in; Escape leaves it.
function PanelBox({
  x,
  y,
  hostWidth,
  hostHeight,
  partType,
  color,
  initialSide,
  cabinet,
  faceWidth,
  boards,
  onAdd,
  onCancel,
}: {
  x: number;
  y: number;
  hostWidth: number;
  hostHeight: number;
  partType: string;
  color: string;
  initialSide: CabinetPanelSide | null;
  cabinet: CabinetDrawingCabinet;
  faceWidth: number;
  boards: Array<{ value: string; label: string; size: string }>;
  onAdd: (side: CabinetPanelSide, entry: CabinetPanelEntry) => void;
  onCancel: () => void;
}) {
  const sizeFor = (side: CabinetPanelSide | null) => (side ? planNewPanel(cabinet, side, faceWidth) : null);
  const [side, setSide] = useState<CabinetPanelSide | null>(initialSide);
  const [values, setValues] = useState(() => {
    const size = sizeFor(initialSide);
    return { h: size ? fmt(size.height) : "", w: size ? fmt(size.width) : "", d: "", q: "1" };
  });
  const [typed, setTyped] = useState(false);
  const [board, setBoard] = useState("");
  const [clashLong, setClashLong] = useState("");
  const [clashShort, setClashShort] = useState("");
  const firstRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!initialSide) return;
    firstRef.current?.focus();
    firstRef.current?.select();
  }, [initialSide]);
  const pickSide = (next: CabinetPanelSide) => {
    setSide(next);
    const size = sizeFor(next);
    if (!typed && size) setValues((prev) => ({ ...prev, h: fmt(size.height), w: fmt(size.width) }));
    firstRef.current?.focus();
  };
  const h = numberIn(values.h);
  const w = numberIn(values.w);
  const ready = Boolean(side) && h > 0 && w > 0;
  const add = () => {
    if (!ready || !side) return;
    const d = numberIn(values.d);
    onAdd(side, { height: h, width: w, depth: d > 0 ? d : 0, quantity: Math.max(1, Math.floor(numberIn(values.q)) || 1), board, clashLong, clashShort });
  };
  const width = 330;
  const field = (key: "h" | "w" | "d" | "q", label: string, ref?: typeof firstRef) => (
    <label className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="text-center text-[11px] font-medium" style={{ color: "var(--text-main)" }}>
        {label}
      </span>
      <input
        ref={ref}
        inputMode={key === "q" ? "numeric" : "decimal"}
        value={values[key]}
        onChange={(event) => {
          if (key !== "q") setTyped(true);
          setValues((prev) => ({ ...prev, [key]: event.target.value.replace(key === "q" ? /[^\d]/g : /[^\d.,]/g, "") }));
        }}
        className={`${fieldClass} text-center`}
        style={fieldStyle}
      />
    </label>
  );
  const edgeChoices = (options: string[], value: string, onPick: (value: string) => void) => (
    <div className="flex gap-1">
      {["", ...options].map((option) => (
        <button key={option || "none"} type="button" onClick={() => onPick(option)} className={`${option === value ? "glass-shine " : ""}inline-flex h-7 items-center rounded-full border px-2.5 text-[11.5px] font-medium`} style={chipStyle(option === value)}>
          {option || "None"}
        </button>
      ))}
    </div>
  );
  return (
    <div
      className="glass-scroll absolute z-[8] overflow-y-auto rounded-[12px] border p-3"
      style={{ ...boxShell(width), left: clamp(x + 10, 8, hostWidth - width - 8), top: clamp(y + 10, 8, hostHeight - 440), maxHeight: hostHeight - 16 }}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") onCancel();
        // (On a button — its board's dropdown, or a board in it — that button's own.)
        else if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) add();
      }}
    >
      <BoxTitle title={partType} color={color} onCancel={onCancel} />
      <p className="mb-1 text-[11px] font-medium" style={{ color: "var(--text-main)" }}>
        Where it goes
      </p>
      <div className="mb-2.5 flex flex-wrap gap-1">
        {CABINET_PANEL_SIDES.map((option) => (
          <button key={option} type="button" onClick={() => pickSide(option)} className={`${option === side ? "glass-shine " : ""}inline-flex h-7 items-center rounded-full border px-2.5 text-[11.5px] font-medium`} style={chipStyle(option === side)}>
            {CABINET_PANEL_SIDE_LABELS[option]}
          </button>
        ))}
      </div>
      <div className="mb-2 flex gap-2">
        {field("h", "Height", firstRef)}
        {field("w", "Width")}
        {field("d", "Depth")}
      </div>
      <div className="mb-2 flex gap-2">
        <div className="w-[76px] shrink-0">{field("q", "Quantity")}</div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[11px] font-medium" style={{ color: "var(--text-main)" }}>
            Board
          </span>
          <GlassDropdown
            value={board}
            options={[{ value: "", label: "No board yet" }, ...boards.map(({ value, label, size }) => ({ value, label, icon: size ? <BoardSheetPill size={size} /> : undefined }))]}
            onChange={setBoard}
            menuMinWidth={250}
            triggerClassName={fieldClass}
            triggerStyle={fieldStyle}
            ariaLabel="Board"
          />
        </div>
      </div>
      <p className="mb-1 text-[11px] font-medium" style={{ color: "var(--text-main)" }}>
        Clashing — long edges
      </p>
      <div className="mb-2">{edgeChoices(["1L", "2L"], clashLong, setClashLong)}</div>
      <p className="mb-1 text-[11px] font-medium" style={{ color: "var(--text-main)" }}>
        Clashing — short edges
      </p>
      {edgeChoices(["1S", "2S"], clashShort, setClashShort)}
      <div className="mt-3 flex items-center justify-end gap-1.5">
        {!side ? (
          <span className="mr-auto text-[11px] font-medium" style={{ color: "var(--text-main)" }}>
            Pick where it goes
          </span>
        ) : null}
        <button type="button" onClick={onCancel} className="inline-flex h-7 items-center rounded-full border px-3 text-[12px] font-medium" style={{ borderColor: "var(--glass-border)", color: "var(--text-main)" }}>
          Cancel
        </button>
        <button type="button" disabled={!ready} onClick={add} className="glass-shine inline-flex h-7 items-center rounded-full border px-3 text-[12px] font-medium text-white disabled:opacity-50" style={glassShineStyle("var(--brand)")}>
          Put in
        </button>
      </div>
    </div>
  );
}

// A small glass panel by what's being changed: its fields (typed, Enter to keep them, Escape to leave them), and a drawer's
// heights or a panel's sides to pick from.
function InlineEditor({
  x,
  y,
  hostWidth,
  hostHeight,
  title,
  fields,
  letters,
  sides,
  onSave,
  onCancel,
}: {
  x: number;
  y: number;
  hostWidth: number;
  hostHeight: number;
  title: string;
  fields: Array<{ key: string; label: string; value: string }>;
  letters?: { options: Array<{ letter: string; mm: number }>; value: string; onPick: (letter: string) => void };
  sides?: { value: CabinetPanelSide; onPick: (side: CabinetPanelSide) => void };
  onSave: (values: Record<string, string>) => void;
  onCancel: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, f.value])));
  const firstRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    firstRef.current?.focus();
    firstRef.current?.select();
  }, []);
  const width = 264;
  const left = clamp(x + 8, 8, hostWidth - width - 8);
  const top = clamp(y + 8, 8, hostHeight - 240);
  return (
    <div
      className="absolute z-[6] rounded-[12px] border p-3"
      style={{ ...boxShell(width), left, top }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") onCancel();
        else if (event.key === "Enter") onSave(values);
      }}
    >
      <p className="mb-2 truncate text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
        {title}
      </p>
      {letters && letters.options.length ? (
        <div className="mb-2">
          <p className="mb-1 text-[11px] font-medium" style={{ color: "var(--text-main)" }}>
            Height
          </p>
          <div className="flex flex-wrap gap-1">
            {letters.options.map((option) => {
              const on = option.letter.toLowerCase() === letters.value.toLowerCase();
              return (
                <button key={option.letter} type="button" onClick={() => letters.onPick(option.letter)} className={`${on ? "glass-shine " : ""}inline-flex h-7 items-center rounded-full border px-2.5 text-[11.5px] font-medium`} style={chipStyle(on)} title={`${option.mm} high`}>
                  {option.letter} · {option.mm}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      {sides ? (
        <div className="mb-2">
          <p className="mb-1 text-[11px] font-medium" style={{ color: "var(--text-main)" }}>
            Where it goes
          </p>
          <div className="flex flex-wrap gap-1">
            {CABINET_PANEL_SIDES.map((side) => (
              <button key={side} type="button" onClick={() => sides.onPick(side)} className={`${side === sides.value ? "glass-shine " : ""}inline-flex h-7 items-center rounded-full border px-2.5 text-[11.5px] font-medium`} style={chipStyle(side === sides.value)}>
                {CABINET_PANEL_SIDE_LABELS[side]}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <div className="flex gap-2">
        {fields.map((field, index) => (
          <label key={field.key} className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-center text-[11px] font-medium" style={{ color: "var(--text-main)" }}>
              {field.label}
            </span>
            <input
              ref={index === 0 ? firstRef : undefined}
              inputMode="decimal"
              value={values[field.key] ?? ""}
              // (A sum as the cutlist's boxes take one — "720-4" — worked out as the box is left.)
              onChange={(event) => setValues((prev) => ({ ...prev, [field.key]: dimensionMathText(event.target.value.replace(/,/g, ".")) }))}
              onBlur={() => {
                const worked = evaluateDimensionMath(values[field.key] ?? "");
                if (worked != null) setValues((prev) => ({ ...prev, [field.key]: worked }));
              }}
              className={`${fieldClass} text-center`}
              style={fieldStyle}
            />
          </label>
        ))}
      </div>
      <div className="mt-2.5 flex justify-end gap-1.5">
        <button type="button" onClick={onCancel} className="inline-flex h-7 items-center rounded-full border px-3 text-[12px] font-medium" style={{ borderColor: "var(--glass-border)", color: "var(--text-main)" }}>
          Cancel
        </button>
        <button type="button" onClick={() => onSave(values)} className="glass-shine inline-flex h-7 items-center rounded-full border px-3 text-[12px] font-medium text-white" style={glassShineStyle("var(--brand)")}>
          Save
        </button>
      </div>
    </div>
  );
}
