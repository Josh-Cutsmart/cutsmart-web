// A Cabinetry cabinet's Drawing (its Drawing button, beside Base / Wall in the Cutlist Entry and the Cutlist List): the
// cabinet in 3D with what goes in it — its sub parts — where each goes. This is the maths: where everything is, the gaps
// between the fronts, what a new part's size comes to. The drawing itself: components/cabinet-drawing.tsx; the rows it
// reads and changes: the project page.
//
// - The cabinet stands with its bottom at 0 (mm): x across from its left end, y from its back to its front (y = depth is
//   the carcass's front edge — the fronts stand in front of it), z up.
// - Its fronts (the sub parts of a door part type) are in columns across its face, left to right — each one over another,
//   from the top, in the order they're listed. A row's fronts are side by side (doors) or one over another (drawer fronts);
//   a drawer bank's rows are one over another. Between them: the project's gaps (General › Gap allowances) — unless one's
//   been changed on the drawing (kept on the cabinet's row, cabinetGaps, by where it is), or a set-up front row has its
//   own (its top gap and the gaps between its fronts).
// - A drawer part's drawers sit behind the drawer fronts, top to bottom in the order its row's Depth column has them (the
//   page gives them in it — its drawer rows in their order) — each at the bottom of the space behind its front, as tall
//   as its height in the hardware; one that won't fit there is flagged. Those with no drawer front for them (only doors
//   there, fewer drawer fronts than drawers, no fronts at all): one over another at the bottom, in that order — clear of
//   the drawers behind a front, and flagged once there's no room left for one.
// - A panel goes against one side: an end, the back, the top, the bottom, the kick — or on the face, at its top or its
//   bottom (the fronts kept clear of it).
// - The ends' gaps: the whole gap between doors / panels beside a panel against that end, half of it with none — unless
//   changed on the drawing.

export type CabinetPanelSide = "left" | "right" | "back" | "top" | "bottom" | "kick" | "frontTop" | "frontBottom";
export const CABINET_PANEL_SIDES: CabinetPanelSide[] = ["left", "right", "back", "top", "bottom", "kick", "frontTop", "frontBottom"];
export const CABINET_PANEL_SIDE_LABELS: Record<CabinetPanelSide, string> = {
  left: "Left end",
  right: "Right end",
  back: "Back",
  top: "Top",
  bottom: "Bottom",
  kick: "Kick",
  frontTop: "Front top",
  frontBottom: "Front bottom",
};
// (On the face, with the fronts.)
export const isFacePanelSide = (side: CabinetPanelSide) => side === "frontTop" || side === "frontBottom";

// Where a sub part is in its cabinet's Drawing (kept on its row): a front row's column (left to right from 0) and whether
// its fronts are one over another; a drawer row's column (its drawers behind that column's fronts); a panel's side.
// (ownHeight: a drawer bank sharing the cabinet's face with other fronts — its linked fronts share its own height, not the
// cabinet's whole height as a bank on its own does.)
// (typed: its height or width typed by hand — kept when the cabinet's own size changes, the rest of its face sharing what's
// left. Its box cleared, or the part filled out on the drawing: the cabinet's to size again.)
// (autoHeights: a drawer row's heights picked for it by the drawing — planNewDrawers — not by hand.)
export type CabinetPlace = { column?: number; stacked?: boolean; side?: CabinetPanelSide; ownHeight?: boolean; autoHeights?: boolean; typed?: Array<"height" | "width"> };

export function normalizeCabinetPlace(raw: unknown): CabinetPlace | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const item = raw as Record<string, unknown>;
  const out: CabinetPlace = {};
  const column = Number(item.column);
  if (Number.isFinite(column) && column > 0) out.column = Math.min(9, Math.floor(column));
  if (item.stacked === true) out.stacked = true;
  if (item.ownHeight === true) out.ownHeight = true;
  if (item.autoHeights === true) out.autoHeights = true;
  const side = String(item.side ?? "") as CabinetPanelSide;
  if (CABINET_PANEL_SIDES.includes(side)) out.side = side;
  const marks: unknown[] = Array.isArray(item.typed) ? item.typed : [];
  const typed = (["height", "width"] as const).filter((axis) => marks.includes(axis));
  if (typed.length) out.typed = typed;
  return Object.keys(out).length ? out : undefined;
}

// A cabinet's gaps changed on its Drawing — by where they are (see gapKey below) — as typed (mm).
export function normalizeCabinetGaps(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const n = Number.parseFloat(String(value ?? ""));
    if (/^(z:\d+:\d+|a:\d+:\d+:\d+|left|right|col:\d+)$/.test(key) && Number.isFinite(n) && n >= 0) out[key] = String(n);
  }
  return Object.keys(out).length ? out : undefined;
}

// What a cabinet's Drawing starts its panels and toekicks at (Company Settings › Production › Cabinet), in mm — only where
// they start: any of them changed on the cabinet. As text, as the settings' boxes keep them.
export type CabinetOversizeSettings = {
  // End panels: past the bottom of the kick, past the cabinet's back, and out past its doors' face.
  panelHeight: string;
  panelDepth: string;
  panelFront: string;
  // A back, top or bottom panel: wider than the cabinet (half of it each side).
  panelWidth: string;
  // A toekick: higher than the kick (down from the cabinet), and wider than the cabinet (half each side). How far back it
  // sits is the project's (Foot Distance Back — kickSetbackOf).
  kickHeight: string;
  kickWidth: string;
};
export type CabinetOversize = Record<keyof CabinetOversizeSettings, number>;
export const CABINET_OVERSIZE_DEFAULTS: CabinetOversizeSettings = {
  panelHeight: "20",
  panelDepth: "20",
  panelFront: "2",
  panelWidth: "0",
  kickHeight: "0",
  kickWidth: "0",
};
// (Never set: the default. Emptied: 0.)
export function normalizeCabinetOversizeSettings(raw: unknown): CabinetOversizeSettings {
  const saved = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = { ...CABINET_OVERSIZE_DEFAULTS };
  for (const key of Object.keys(out) as Array<keyof CabinetOversizeSettings>) {
    if (saved[key] != null) out[key] = String(saved[key]).trim();
  }
  return out;
}
export function cabinetOversizeFrom(raw: unknown): CabinetOversize {
  const settings = normalizeCabinetOversizeSettings(raw);
  const mm = (key: keyof CabinetOversizeSettings) => {
    const n = Number.parseFloat(settings[key]);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  return { panelHeight: mm("panelHeight"), panelDepth: mm("panelDepth"), panelFront: mm("panelFront"), panelWidth: mm("panelWidth"), kickHeight: mm("kickHeight"), kickWidth: mm("kickWidth") };
}
const DEFAULT_OVERSIZE = cabinetOversizeFrom(undefined);
const oversizeOf = (cabinet: { oversize?: CabinetOversize }): CabinetOversize => cabinet.oversize ?? DEFAULT_OVERSIZE;
// How far a base or tall cabinet's false kick sits back from its front: the project's Foot Distance Back, or this without one.
const KICK_SETBACK = 60;
export const kickSetbackOf = (cabinet: { kickSetback?: number }): number => Math.max(0, cabinet.kickSetback ?? KICK_SETBACK);

export type CabinetDrawingCabinet = {
  width: number;
  height: number;
  depth: number;
  // Its board's thickness (its sides, top, bottom and back).
  thickness: number;
  wall: boolean;
  // Base, wall or tall (a tall one stands on its kick as a base one does).
  kind?: "base" | "wall" | "tall";
  fullTop: boolean;
  fixedShelves: number;
  adjustableShelves: number;
  // A base one's kick (Production › Cabinetry's Foot Height).
  kickHeight: number;
  // Its fronts' thickness, for what's sized round them (an end panel out to their face).
  frontThickness: number;
  // Its doors' board's thickness (its fronts' — none, none).
  doorThickness?: number;
  // How many of it there are (its row's quantity): a sub part's quantity over this is how many it has.
  quantity: number;
  // Its board's grain (a grained board's): along its height, width or depth.
  grain?: "height" | "width" | "depth";
  // How far its kick sits back from its front (the project's Foot Distance Back).
  kickSetback?: number;
  // What its panels and toekicks start at over its own sizes (the company's — none: the defaults).
  oversize?: CabinetOversize;
};

// The project's gaps: at the top (under the bench — a wall cabinet's, to its top), between fronts one over another, and
// between fronts side by side (half of it at each end of the cabinet).
export type CabinetDrawingGapDefaults = { top: number; between: number; across: number };

// (grain: a grained board's — up its height or along its width. heightSet, widthSet: typed on it by hand — not one of those
// still linked, which share what's left.)
export type CabinetDrawingFront = { key: string; rowId: string; index: number; height: number; width: number; grain?: "height" | "width"; heightSet?: boolean; widthSet?: boolean };
export type CabinetDrawingFrontGroup = {
  key: string;
  rowIds: string[];
  partType: string;
  color: string;
  name: string;
  thickness: number;
  column: number;
  layout: "stack" | "side";
  // Drawer fronts: the drawers behind line up with them.
  drawer: boolean;
  fronts: CabinetDrawingFront[];
  // A set-up front row's own gaps (its top gap, those between its fronts, and its sides' — the ends' gaps beside it) —
  // changed on it, not the cabinet.
  own?: { rowId: string; mode: "drawer" | "door"; topGap: number; betweenGaps: number[]; acrossGap: number; left?: number; right?: number };
};
// A drawer: its height (its letter, and its mm in the hardware), width and depth as its row has them — drawn as deep as
// the runner that fits it (`runner`, its hardware's), where there's one.
export type CabinetDrawingDrawerBox = {
  key: string;
  index: number;
  label: string;
  height: number;
  width: number;
  depth: number;
  runner?: number;
  // How much narrower its hardware has it than its row's width (its bottoms' allowance) — drawn that much narrower.
  widthGap?: number;
  // Its key on its row ("B#2": the second B — its Depth column's).
  ref?: string;
};
export type CabinetDrawingDrawerGroup = {
  key: string;
  rowId: string;
  partType: string;
  color: string;
  name: string;
  column?: number;
  // Dragged into an order of its own (not lowest at the top).
  ordered?: boolean;
  boxes: CabinetDrawingDrawerBox[];
};
export type CabinetDrawingPanel = {
  key: string;
  rowId: string;
  partType: string;
  color: string;
  name: string;
  side: CabinetPanelSide;
  height: number;
  width: number;
  thickness: number;
  grain?: "height" | "width";
};
export type CabinetDrawingInput = {
  cabinet: CabinetDrawingCabinet;
  gaps: CabinetDrawingGapDefaults;
  gapOverrides: Record<string, string>;
  fronts: CabinetDrawingFrontGroup[];
  drawers: CabinetDrawingDrawerGroup[];
  panels: CabinetDrawingPanel[];
  // The drawers top to bottom (their keys), as one's being dragged — none: as they're given.
  boxOrder?: string[];
};

export type LaidFront = CabinetDrawingFront & {
  group: string;
  // A set-up row of doors' (its sides' gaps on its row — its doors worked out from them).
  ownSides: boolean;
  partType: string;
  color: string;
  name: string;
  thickness: number;
  column: number;
  slot: number;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
};
export type LaidSlot = {
  column: number;
  ordinal: number;
  group: string;
  fronts: LaidFront[];
  drawer: boolean;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
};
export type LaidGap = {
  key: string;
  axis: "z" | "x";
  value: number;
  label: string;
  // Its middle on the face (mm), and how far it runs the other way (for its line).
  x: number;
  z: number;
  span: [number, number];
  // The fronts either side: above (or left of) it, and below (or right of) it.
  before: string[];
  after: string[];
  // A set-up front row's own gap: changed on that row.
  own?: { rowId: string; field: "top" | "between" | "across"; index: number };
  draggable: boolean;
};
export type LaidBox = CabinetDrawingDrawerBox & {
  group: string;
  rowId: string;
  partType: string;
  color: string;
  name: string;
  front: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
  // What's wrong with where it is ("" — nothing).
  clash: string;
};
export type LaidPanel = CabinetDrawingPanel & { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };
// bottom: the room left under its fronts (− : how far past the bottom they go), from `floor` (the face's bottom — over any
// panel at the bottom of it) up.
export type LaidColumn = { index: number; x0: number; x1: number; slots: LaidSlot[]; bottom: number; floor: number };
export type CabinetDrawingLayout = {
  columns: LaidColumn[];
  // Each column's number as its rows keep it (CabinetPlace.column), by where it is.
  columnIds: number[];
  slots: LaidSlot[];
  fronts: LaidFront[];
  gaps: LaidGap[];
  boxes: LaidBox[];
  panels: LaidPanel[];
  // Across the face: what's left over at the right (− : too wide), past the right end's gap.
  widthLeft: number;
  // The fronts' face (y), in front of the carcass.
  faceY: number;
  // The room on the face for the fronts: its top (under any panel at the top of it), its bottom (over any at the
  // bottom), and the gap over the first front there (under the bench — or, under a panel, between).
  face: { top: number; bottom: number; firstGap: number };
  // The ends' gaps (as changed on the drawing — else by whether there's a panel against that end).
  ends: { left: number; right: number };
};

const num = (value: unknown, fallback = 0) => {
  const n = Number.parseFloat(String(value ?? ""));
  return Number.isFinite(n) ? n : fallback;
};
const round = (mm: number) => Math.round(mm * 10) / 10;

// A gap's key — where it is: z:<column>:<front> (above that front, counted from the top of the column), a:<column>:<front>:<n>
// (after the nth of the fronts side by side there), left / right (the ends), col:<column> (after that column).
export const gapKey = {
  above: (column: number, ordinal: number) => `z:${column}:${ordinal}`,
  across: (column: number, ordinal: number, index: number) => `a:${column}:${ordinal}:${index}`,
  afterColumn: (column: number) => `col:${column}`,
};

// The space a drawer has behind its front: from DRAWER_LIFT up off what's under it (the top of the front below in its
// column, or the cabinet's bottom) to where the drawer above it sits — DRAWER_LIFT over this front's top — or a door's
// bottom, or the top inside.
function drawerSpace(slots: LaidSlot[], slot: LaidSlot, t: number, interiorTop: number): { z0: number; limit: number } {
  const under = slots.filter((s) => s !== slot && s.column === slot.column && s.z1 <= slot.z0 + 1e-6).sort((a, b) => b.z1 - a.z1)[0];
  const above = slots.filter((s) => s.column === slot.column && s.z0 > slot.z0 + 1e-6).sort((a, b) => a.z0 - b.z0)[0];
  return {
    z0: Math.max(under ? under.z1 : t, t) + DRAWER_LIFT,
    limit: Math.min(interiorTop, above ? (above.drawer ? Math.max(above.z0, slot.z1 + DRAWER_LIFT) : above.z0) : interiorTop),
  };
}

export function layoutCabinetDrawing(input: CabinetDrawingInput): CabinetDrawingLayout {
  const { cabinet: cab, gaps, gapOverrides } = input;
  const W = Math.max(1, cab.width);
  const H = Math.max(1, cab.height);
  const D = Math.max(1, cab.depth);
  const t = Math.max(0, cab.thickness);
  const faceY = D;
  const override = (key: string, fallback: number) => (key in gapOverrides ? num(gapOverrides[key], fallback) : fallback);

  // The columns there are (as their rows have them), in order — numbered from 0 up with none missing.
  const columnIds = Array.from(new Set(input.fronts.map((g) => g.column))).sort((a, b) => a - b);
  const columnOf = new Map(columnIds.map((id, index) => [id, index]));

  type Slot = { group: CabinetDrawingFrontGroup; fronts: CabinetDrawingFront[]; ownIndex: number };
  const slotsByColumn: Slot[][] = columnIds.map(() => []);
  for (const group of input.fronts) {
    const c = columnOf.get(group.column) ?? 0;
    if (group.layout === "stack") group.fronts.forEach((front, ownIndex) => slotsByColumn[c].push({ group, fronts: [front], ownIndex }));
    else if (group.fronts.length) slotsByColumn[c].push({ group, fronts: group.fronts, ownIndex: 0 });
  }
  const acrossGapOf = (slot: Slot, c: number, o: number, j: number) =>
    slot.group.own && slot.group.layout === "side" ? slot.group.own.acrossGap : override(gapKey.across(c, o, j), gaps.across);
  const slotWidth = (slot: Slot, c: number, o: number) =>
    slot.fronts.reduce((sum, f) => sum + Math.max(0, f.width), 0) + slot.fronts.slice(1).reduce((sum, _f, j) => sum + acrossGapOf(slot, c, o, j), 0);
  const slotHeight = (slot: Slot) => Math.max(0, ...slot.fronts.map((f) => Math.max(0, f.height)));

  const columns: LaidColumn[] = [];
  const slots: LaidSlot[] = [];
  const fronts: LaidFront[] = [];
  const laidGaps: LaidGap[] = [];
  // (The ends: a set-up front row's side gap along it, where there is one; else the whole gap beside a panel against that
  // end, half of it with none.)
  const panelOn = (side: CabinetPanelSide) => input.panels.some((panel) => panel.side === side);
  const ownEnd = (side: "left" | "right") => {
    const columnId = side === "left" ? columnIds[0] : columnIds[columnIds.length - 1];
    return input.fronts.find((group) => group.column === columnId && group.own?.[side] != null)?.own?.[side];
  };
  const left = override("left", ownEnd("left") ?? (panelOn("left") ? gaps.across : gaps.across / 2));
  const right = override("right", ownEnd("right") ?? (panelOn("right") ? gaps.across : gaps.across / 2));
  // Panels on the face: at its top, under the bench's gap (one under another, the gap between fronts between them); at
  // its bottom, from the bottom up. The fronts in between — a gap between fronts clear of them.
  const facePanelZ = new Map<string, [number, number]>();
  let faceTopZ = H;
  input.panels
    .filter((panel) => panel.side === "frontTop")
    .forEach((panel, i) => {
      const z1 = faceTopZ - (i === 0 ? gaps.top : gaps.between);
      const z0 = z1 - Math.max(1, panel.height);
      facePanelZ.set(panel.key, [z0, z1]);
      faceTopZ = z0;
    });
  const bottomPanels = input.panels.filter((panel) => panel.side === "frontBottom");
  let faceBottomZ = 0;
  bottomPanels.forEach((panel, i) => {
    const z0 = faceBottomZ + (i === 0 ? 0 : gaps.between);
    const z1 = z0 + Math.max(1, panel.height);
    facePanelZ.set(panel.key, [z0, z1]);
    faceBottomZ = z1;
  });
  if (bottomPanels.length) faceBottomZ += gaps.between;
  const firstGap = faceTopZ < H ? gaps.between : gaps.top;
  let x = left;
  slotsByColumn.forEach((colSlots, c) => {
    const width = Math.max(0, ...colSlots.map((slot, o) => slotWidth(slot, c, o)));
    const x0 = x;
    const x1 = x + width;
    const column: LaidColumn = { index: c, x0, x1, slots: [], bottom: faceTopZ - faceBottomZ, floor: faceBottomZ };
    let z = faceTopZ;
    colSlots.forEach((slot, o) => {
      const own = slot.group.own;
      const gapAbove = own ? (slot.ownIndex === 0 ? own.topGap : (own.betweenGaps[slot.ownIndex - 1] ?? gaps.between)) : override(gapKey.above(c, o), o === 0 ? firstGap : gaps.between);
      const z1 = z - gapAbove;
      const z0 = z1 - slotHeight(slot);
      const sw = slotWidth(slot, c, o);
      const sx0 = x0 + (width - sw) / 2;
      const laid: LaidSlot = { column: c, ordinal: o, group: slot.group.key, fronts: [], drawer: slot.group.drawer, x0: sx0, x1: sx0 + sw, z0, z1 };
      let fx = sx0;
      slot.fronts.forEach((front, j) => {
        const fw = Math.max(0, front.width);
        const fh = Math.max(0, front.height);
        // (Side by side: their tops level. One over another: each in the middle of its column.)
        const lx0 = slot.group.layout === "stack" ? x0 + (width - fw) / 2 : fx;
        const lf: LaidFront = {
          ...front,
          group: slot.group.key,
          partType: slot.group.partType,
          color: slot.group.color,
          name: slot.group.name,
          thickness: slot.group.thickness,
          ownSides: slot.group.own?.mode === "door",
          column: c,
          slot: o,
          x0: lx0,
          x1: lx0 + fw,
          z0: z1 - fh,
          z1,
        };
        laid.fronts.push(lf);
        fronts.push(lf);
        if (j < slot.fronts.length - 1) {
          const g = acrossGapOf(slot, c, o, j);
          laidGaps.push({
            key: gapKey.across(c, o, j),
            axis: "x",
            value: g,
            label: "Between doors",
            x: fx + fw + g / 2,
            z: (z1 + z1 - fh) / 2,
            span: [z1 - fh, z1],
            before: [front.key],
            after: [slot.fronts[j + 1].key],
            ...(own && slot.group.layout === "side" ? { own: { rowId: own.rowId, field: "across" as const, index: j } } : {}),
            draggable: true,
          });
        }
        fx += fw + acrossGapOf(slot, c, o, j);
      });
      const previous = column.slots[column.slots.length - 1];
      laidGaps.push({
        key: gapKey.above(c, o),
        axis: "z",
        value: gapAbove,
        label: o === 0 ? (cab.wall ? "At the top" : "Under the bench") : "Between",
        x: (laid.x0 + laid.x1) / 2,
        z: z1 + gapAbove / 2,
        span: [Math.min(laid.x0, previous?.x0 ?? laid.x0), Math.max(laid.x1, previous?.x1 ?? laid.x1)],
        before: previous ? previous.fronts.map((f) => f.key) : [],
        after: laid.fronts.map((f) => f.key),
        ...(own ? { own: { rowId: own.rowId, field: slot.ownIndex === 0 ? ("top" as const) : ("between" as const), index: Math.max(0, slot.ownIndex - 1) } } : {}),
        draggable: Boolean(previous),
      });
      column.slots.push(laid);
      slots.push(laid);
      z = z0;
    });
    column.bottom = z - faceBottomZ;
    columns.push(column);
    x = x1 + (c < slotsByColumn.length - 1 ? override(gapKey.afterColumn(c), gaps.across) : 0);
  });
  // The ends' gaps, and those between columns: the fronts along each edge either side.
  const edgeFronts = (column: LaidColumn | undefined, side: "left" | "right") =>
    column ? column.slots.map((slot) => (side === "left" ? slot.fronts[0] : slot.fronts[slot.fronts.length - 1])).filter(Boolean).map((f) => f.key) : [];
  if (columns.length) {
    const faceTop = H;
    laidGaps.push({ key: "left", axis: "x", value: left, label: "Left end", x: left / 2, z: faceTop / 2, span: [0, faceTop], before: [], after: edgeFronts(columns[0], "left"), draggable: false });
    columns.slice(0, -1).forEach((column, c) => {
      const g = override(gapKey.afterColumn(c), gaps.across);
      laidGaps.push({
        key: gapKey.afterColumn(c),
        axis: "x",
        value: g,
        label: "Between columns",
        x: column.x1 + g / 2,
        z: faceTop / 2,
        span: [0, faceTop],
        before: edgeFronts(column, "right"),
        after: edgeFronts(columns[c + 1], "left"),
        draggable: true,
      });
    });
    const last = columns[columns.length - 1];
    laidGaps.push({ key: "right", axis: "x", value: right, label: "Right end", x: last.x1 + right / 2, z: faceTop / 2, span: [0, faceTop], before: edgeFronts(last, "right"), after: [], draggable: false });
  }
  const widthLeft = columns.length ? round(W - right - columns[columns.length - 1].x1) : 0;

  // Drawers: behind the drawer fronts, top to bottom (a column's, for a drawer row put in one), in their order (see
  // drawerOrder) — those with no drawer front for them, one over another at the bottom.
  const drawerSlots = slots.filter((slot) => slot.drawer);
  const used = new Set<LaidSlot>();
  const interiorTop = H - t;
  const boxes: LaidBox[] = [];
  const groupOf = new Map(input.drawers.map((group) => [group.key, group]));
  const ordered = drawerOrder(input);
  const slotOf = new Map<string, LaidSlot>();
  for (const { group: groupKey, box } of ordered) {
    const group = groupOf.get(groupKey);
    const wanted = group?.column != null ? columnOf.get(group.column) : undefined;
    const slot = drawerSlots.find((s) => !used.has(s) && (wanted == null || s.column === wanted));
    if (!slot) continue;
    used.add(slot);
    slotOf.set(box.key, slot);
  }
  // (Across: as wide as it's drawn, in the middle of its column, with more than one — else of the cabinet.)
  const acrossOf = (groupKey: string, box: CabinetDrawingDrawerBox) => {
    const bw = Math.max(1, box.width || W - 2 * t);
    const drawnWidth = Math.max(1, bw - Math.max(0, box.widthGap ?? 0));
    const wanted = groupOf.get(groupKey)?.column;
    const column = columns.length > 1 ? columns[slotOf.get(box.key)?.column ?? (wanted != null ? (columnOf.get(wanted) ?? -1) : -1)] : undefined;
    const cx = column ? Math.min(W - t - drawnWidth / 2, Math.max(t + drawnWidth / 2, (column.x0 + column.x1) / 2)) : W / 2;
    return { bw, x0: cx - drawnWidth / 2, x1: cx + drawnWidth / 2 };
  };
  const highOf = (box: CabinetDrawingDrawerBox) => Math.max(1, box.height || 80);
  // (Those with no front: from the bottom up, the last of them lowest — the lowest DRAWER_LIFT off the cabinet's bottom,
  // each in the first room there is for it, clear of those already there: no room at all, over the lot of them.)
  const placed: Array<{ x0: number; x1: number; z0: number; z1: number; clear: number }> = [];
  for (const { group: groupKey, box } of ordered) {
    const slot = slotOf.get(box.key);
    if (!slot) continue;
    const { z0 } = drawerSpace(slots, slot, t, interiorTop);
    placed.push({ ...acrossOf(groupKey, box), z0, z1: z0 + highOf(box), clear: DRAWER_LIFT });
  }
  const stackAt = new Map<string, number>();
  for (const { group: groupKey, box } of ordered.slice().reverse()) {
    if (slotOf.has(box.key)) continue;
    const { x0, x1 } = acrossOf(groupKey, box);
    const high = highOf(box);
    const beside = placed.filter((other) => other.x0 < x1 && other.x1 > x0).sort((a, b) => a.z0 - b.z0);
    let z0 = t + DRAWER_LIFT;
    for (const other of beside) if (z0 + high + other.clear > other.z0) z0 = Math.max(z0, other.z1 + other.clear);
    stackAt.set(box.key, z0);
    placed.push({ x0, x1, z0, z1: z0 + high, clear: LOOSE_DRAWER_GAP });
  }
  for (const { group: groupKey, box } of ordered) {
    const group = groupOf.get(groupKey)!;
    const slot = slotOf.get(box.key);
    const { bw, x0, x1 } = acrossOf(groupKey, box);
    const bd = Math.max(40, Math.min(D, box.runner || box.depth || D - t));
    const bh = highOf(box);
    const { z0, limit } = slot ? drawerSpace(slots, slot, t, interiorTop) : { z0: stackAt.get(box.key) ?? t + DRAWER_LIFT, limit: interiorTop };
    const z1 = z0 + bh;
    const clash =
      z1 > limit + 0.05
        ? slot
          ? `Too tall for the space behind its front — ${round(bh)} high, ${round(Math.max(0, limit - z0))} there`
          : "No room left for it in the cabinet"
        : bw > W - 2 * t + 0.05
          ? `Wider than inside the cabinet — ${round(bw)} wide, ${round(W - 2 * t)} there`
          : "";
    boxes.push({
      ...box,
      group: group.key,
      rowId: group.rowId,
      partType: group.partType,
      color: group.color,
      name: group.name,
      front: slot?.fronts[0]?.key ?? "",
      x0,
      x1,
      y1: D - 2,
      y0: D - 2 - bd,
      z0,
      z1,
      clash,
    });
  }

  // Panels: against their side — more than one on a side, each outside the last.
  const offsets: Record<CabinetPanelSide, number> = { left: 0, right: 0, back: 0, top: 0, bottom: 0, kick: 0, frontTop: 0, frontBottom: 0 };
  const panels: LaidPanel[] = input.panels.map((panel) => {
    const pt = Math.max(1, panel.thickness);
    const ph = Math.max(1, panel.height);
    const pw = Math.max(1, panel.width);
    const off = offsets[panel.side];
    offsets[panel.side] += pt;
    const faceFront = D + cab.frontThickness;
    const endFront = D + Math.max(0, cab.doorThickness ?? 0) + oversizeOf(cab).panelFront;
    // (An end: its top at the cabinet's, down from there — a base or tall one's past its kick, and as far below that as it's oversize.)
    const endZ0 = H - ph;
    switch (panel.side) {
      // (An end: out past its doors, back from there — past the back too, at its size as it starts.)
      case "left":
        return { ...panel, x0: -off - pt, x1: -off, y0: endFront - pw, y1: endFront, z0: endZ0, z1: endZ0 + ph };
      case "right":
        return { ...panel, x0: W + off, x1: W + off + pt, y0: endFront - pw, y1: endFront, z0: endZ0, z1: endZ0 + ph };
      case "back":
        return { ...panel, x0: (W - pw) / 2, x1: (W + pw) / 2, y0: -off - pt, y1: -off, z0: H - ph, z1: H };
      case "top":
        return { ...panel, x0: (W - pw) / 2, x1: (W + pw) / 2, y0: faceFront - ph, y1: faceFront, z0: H + off, z1: H + off + pt };
      case "bottom":
        return { ...panel, x0: (W - pw) / 2, x1: (W + pw) / 2, y0: faceFront - ph, y1: faceFront, z0: -off - pt, z1: -off };
      case "frontTop":
      case "frontBottom": {
        const [z0, z1] = facePanelZ.get(panel.key) ?? [0, ph];
        return { ...panel, x0: (W - pw) / 2, x1: (W + pw) / 2, y0: D, y1: D + pt, z0, z1 };
      }
      default: {
        // (A kick board: its back on the false kick's face, up from the floor — one higher than the kick, down from the
        // cabinet, past the floor.)
        const kick = Math.max(0, cab.kickHeight);
        const y0 = D - kickSetbackOf(cab) + off;
        const z1 = Math.min(0, -kick + ph);
        return { ...panel, x0: (W - pw) / 2, x1: (W + pw) / 2, y0, y1: y0 + pt, z0: z1 - ph, z1 };
      }
    }
  });

  return { columns, columnIds, slots, fronts, gaps: laidGaps, boxes, panels, widthLeft, faceY, face: { top: faceTopZ, bottom: faceBottomZ, firstGap }, ends: { left, right } };
}

// The cabinet's drawers top to bottom: as they're given (their rows in order, each row's as its Depth column has them) —
// or, one being dragged, in the order it'd make (boxOrder).
export function drawerOrder(input: CabinetDrawingInput): Array<{ group: string; box: CabinetDrawingDrawerBox }> {
  const all = input.drawers.flatMap((group) => group.boxes.map((box) => ({ group: group.key, box })));
  if (!input.boxOrder?.length) return all;
  const at = new Map(input.boxOrder.map((key, index) => [key, index]));
  return all
    .map((item, index) => ({ item, index, rank: at.get(item.box.key) ?? 1000 + index }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ item }) => item);
}
// The drawers drawn in another order (their keys, top to bottom).
export function withDrawerOrder(input: CabinetDrawingInput, keys: string[]): CabinetDrawingInput {
  return { ...input, boxOrder: keys };
}

// Fronts (a row of doors, a bank of drawer fronts) moved over or under the others in their column: before one of them, or
// (null) under them all. They keep their sizes, and the gaps stay where they are — the one under the bench is whichever's
// on top's, those between, between — so the column's as high as it was. `topGaps`: the set-up rows whose gap over them is
// another now; `gapOverrides`: the cabinet's own gaps, by where they are now (null: gone). None: they're there already.
export type CabinetFrontMove = { input: CabinetDrawingInput; topGaps: Array<{ rowId: string; value: number }>; gapOverrides: Record<string, string | null> };
export function moveFrontGroup(input: CabinetDrawingInput, key: string, beforeGroup: string | null): CabinetFrontMove | null {
  const moving = input.fronts.find((group) => group.key === key);
  if (!moving) return null;
  const was = input.fronts.filter((group) => group.column === moving.column);
  const others = was.filter((group) => group !== moving);
  const at = beforeGroup == null ? others.length : others.findIndex((group) => group.key === beforeGroup);
  if (at < 0) return null;
  const now = [...others.slice(0, at), moving, ...others.slice(at)];
  if (now.every((group, index) => group === was[index])) return null;
  const layout = layoutCabinetDrawing(input);
  const c = layout.columnIds.indexOf(moving.column);
  const valueOf = new Map(layout.gaps.map((gap) => [gap.key, gap.value]));
  // (How many fronts one over another each is: a bank's each, a row of doors' one.)
  const deep = (group: CabinetDrawingFrontGroup) => (group.layout === "stack" ? group.fronts.length : Math.min(1, group.fronts.length));
  const startOf = new Map<string, number>();
  const places: number[] = [];
  let ordinal = 0;
  for (const group of was) {
    if (!deep(group)) continue;
    startOf.set(group.key, ordinal);
    places.push(valueOf.get(gapKey.above(c, ordinal)) ?? (ordinal === 0 ? layout.face.firstGap : input.gaps.between));
    ordinal += deep(group);
  }
  const next: Record<string, string> = {};
  for (const [gap, value] of Object.entries(input.gapOverrides)) if (!gap.startsWith(`z:${c}:`) && !gap.startsWith(`a:${c}:`)) next[gap] = value;
  const topGaps: CabinetFrontMove["topGaps"] = [];
  const regapped = new Map<string, CabinetDrawingFrontGroup>();
  ordinal = 0;
  let place = 0;
  for (const group of now) {
    const count = deep(group);
    if (!count) continue;
    const gap = places[place];
    place += 1;
    const start = startOf.get(group.key) ?? 0;
    if (group.own) {
      if (Math.abs(group.own.topGap - gap) > 0.001) {
        topGaps.push({ rowId: group.own.rowId, value: gap });
        regapped.set(group.key, { ...group, own: { ...group.own, topGap: gap } });
      }
    } else {
      if (Math.abs(gap - (ordinal === 0 ? layout.face.firstGap : input.gaps.between)) > 0.001) next[gapKey.above(c, ordinal)] = String(gap);
      // (Those between its own fronts, and between its doors side by side, go with it.)
      for (let i = 0; i < count; i += 1) {
        const inner = input.gapOverrides[gapKey.above(c, start + i)];
        if (i > 0 && inner != null) next[gapKey.above(c, ordinal + i)] = inner;
        const along = `a:${c}:${start + i}:`;
        for (const [gapAt, value] of Object.entries(input.gapOverrides)) if (gapAt.startsWith(along)) next[`a:${c}:${ordinal + i}:${gapAt.slice(along.length)}`] = value;
      }
    }
    ordinal += count;
  }
  const gapOverrides: Record<string, string | null> = {};
  for (const gap of new Set([...Object.keys(input.gapOverrides), ...Object.keys(next)])) if (input.gapOverrides[gap] !== next[gap]) gapOverrides[gap] = next[gap] ?? null;
  let n = 0;
  const fronts = input.fronts.map((group) => {
    if (group.column !== moving.column) return group;
    const put = now[n];
    n += 1;
    return regapped.get(put.key) ?? put;
  });
  return { input: { ...input, gapOverrides: next, fronts }, topGaps, gapOverrides };
}

// ---- What a change on the drawing comes to: new sizes for fronts (by their key), the cabinet's own gaps, a set-up row's
// own gap.
export type CabinetFrontSize = { front: string; axis: "height" | "width"; value: number };
export type CabinetDrawingEdit = {
  sizes: CabinetFrontSize[];
  // Typed into a front's Edit box: that front (its key) — kept at what was typed, as its row's own boxes keep it, those
  // still linked left linked.
  typed?: string;
  // Filled out, or fitted, to the cabinet: those fronts its to size again, whatever was typed on them before.
  fills?: boolean;
  gapOverrides?: Record<string, string | null>;
  ownGap?: { rowId: string; field: "top" | "between" | "across"; index: number; value: number };
};

const frontByKey = (layout: CabinetDrawingLayout) => new Map(layout.fronts.map((f) => [f.key, f]));

// A gap typed: the cabinet's kept as it's typed, the fronts after it (below — or right of it) smaller by as much as it's
// grown, so they still fit; a set-up row's own, on that row (its fronts worked out again from it, as its row does).
export function gapEdit(layout: CabinetDrawingLayout, gap: LaidGap, value: number): CabinetDrawingEdit {
  const v = Math.max(0, round(value));
  if (gap.own) return { sizes: [], ownGap: { ...gap.own, value: v } };
  const d = v - gap.value;
  const fronts = frontByKey(layout);
  const axis = gap.axis === "z" ? "height" : "width";
  // (Between doors side by side: every one there a share smaller. An end's gap: the fronts along that end.)
  const shrinking = gap.key.startsWith("a:") ? [...gap.before, ...gap.after] : gap.after.length ? gap.after : gap.before;
  const share = gap.key.startsWith("a:") ? d / Math.max(1, shrinking.length) : d;
  const end = gap.key === "left" || gap.key === "right";
  const sizes = shrinking.flatMap((key) => {
    const front = fronts.get(key);
    // (A set-up row's doors along an end: their row's side gap is the end's — they're worked out again from it.)
    if (!front || (end && front.ownSides)) return [];
    const now = axis === "height" ? front.height : front.width;
    return [{ front: key, axis, value: Math.max(1, round(now - share)) } as CabinetFrontSize];
  });
  return { sizes, gapOverrides: { [gap.key]: String(v) } };
}

// A gap dragged `delta` (mm — down the face, or right): the fronts before it bigger by that much, those after smaller.
// A seam (the gap between fronts) moved: the fronts either side of it sized to match.
export function seamEdit(layout: CabinetDrawingLayout, gap: LaidGap, delta: number): CabinetDrawingEdit {
  const fronts = frontByKey(layout);
  const axis = gap.axis === "z" ? "height" : "width";
  // (delta: mm up the face, or right across it. Up: what's above it shorter, what's below taller; right: what's left of it
  // wider.)
  const grow = gap.axis === "z" ? -delta : delta;
  const sizes: CabinetFrontSize[] = [];
  for (const key of gap.before) {
    const f = fronts.get(key);
    if (f) sizes.push({ front: key, axis, value: Math.max(1, round((axis === "height" ? f.height : f.width) + grow)) });
  }
  for (const key of gap.after) {
    const f = fronts.get(key);
    if (f) sizes.push({ front: key, axis, value: Math.max(1, round((axis === "height" ? f.height : f.width) - grow)) });
  }
  return { sizes };
}

// The longest a seam can be dragged each way (mm, as seamEdit takes it) — leaving each front at least 20.
export function seamLimits(layout: CabinetDrawingLayout, gap: LaidGap): [number, number] {
  const fronts = frontByKey(layout);
  const sizeOf = (key: string) => {
    const f = fronts.get(key);
    return f ? (gap.axis === "z" ? f.height : f.width) : Infinity;
  };
  const before = Math.min(...gap.before.map(sizeOf)) - 20;
  const after = Math.min(...gap.after.map(sizeOf)) - 20;
  // (z: down shrinks what's below — after; up shrinks what's above — before.)
  return gap.axis === "z" ? [-Math.max(0, after), Math.max(0, before)] : [-Math.max(0, before), Math.max(0, after)];
}

// No front made smaller than this to suit another, while there's another way.
const SUIT_LEAST = 50;
// What's over (−) or left (+) taken by some of the `others`, each in proportion to its size: those still linked in the
// same row first, as that row's own boxes share it — then, none there (or they'd come out too small), those linked in the
// other rows with them, then the ones typed by hand too. Their new sizes, the last with what rounding leaves.
function shareToSuit<T extends { size: number; tier: 1 | 2 | 3 }>(others: T[], amount: number): Array<{ item: T; size: number }> {
  if (!others.length || Math.abs(amount) < 0.05) return [];
  const total = (items: T[]) => items.reduce((sum, item) => sum + item.size, 0);
  let taking: T[] = [];
  for (const tier of [1, 2, 3]) {
    taking = others.filter((item) => item.tier <= tier);
    if (!taking.length) continue;
    const scale = 1 + amount / Math.max(1, total(taking));
    if (amount > 0 || taking.every((item) => item.size * scale >= Math.min(SUIT_LEAST, item.size))) break;
  }
  const room = Math.max(20 * taking.length, total(taking) + amount);
  const scale = room / Math.max(1, total(taking));
  let left = round(room);
  return taking.map((item, index) => {
    const size = index === taking.length - 1 ? round(left) : round(item.size * scale);
    left -= size;
    return { item, size: Math.max(1, size) };
  });
}
// What the others have to take, a front having grown by `delta` (− : shrunk) with `spare` left before it did: all of it
// where they filled the cabinet; with room to spare, only what there isn't room for — but for those linked to it, which
// keep to their row's own size, as its boxes do.
const toSuit = (spare: number, delta: number, linked: boolean) => (spare < 0.5 ? spare - delta : linked ? -delta : Math.min(0, spare - delta));

// A front's size typed on the drawing: it's kept at that, and the others made to suit, so they still fit the cabinet — as
// the linked boxes on its row do, and over the rest of its column too. Its height: those over and under it. Its width: the
// doors beside it, the linked drawer fronts in its bank as wide as it, and with more than one column the others across.
export function typedFrontEdit(input: CabinetDrawingInput, layout: CabinetDrawingLayout, key: string, typed: { height?: number; width?: number }): CabinetDrawingEdit {
  const front = layout.fronts.find((f) => f.key === key);
  const column = front ? layout.columns[front.column] : undefined;
  const slot = column?.slots.find((s) => s.fronts.some((f) => f.key === key));
  const groups = new Map(input.fronts.map((group) => [group.key, group]));
  const group = front ? groups.get(front.group) : undefined;
  if (!front || !column || !slot || !group) return { sizes: [] };
  const same = (a: number, b: number) => Math.abs(a - b) < 0.05;
  const sizes: CabinetFrontSize[] = [];
  const put = (item: { key: string }, axis: "height" | "width", value: number) => {
    const now = layout.fronts.find((f) => f.key === item.key);
    if (now && !same(now[axis], value)) sizes.push({ front: item.key, axis, value: Math.max(1, round(value)) });
  };

  if (typed.height != null) {
    // (Doors side by side are one height: those on its row go with it.)
    const moved = group.layout === "side" ? slot.fronts.filter((f) => group.own || same(f.height, front.height)) : [front];
    const tall = Math.max(...slot.fronts.map((f) => (moved.includes(f) ? Math.max(1, typed.height!) : f.height)));
    for (const f of moved) put(f, "height", typed.height);
    const others = column.slots
      .filter((other) => other !== slot)
      .map((other) => ({
        slot: other,
        size: other.z1 - other.z0,
        tier: (other.fronts.every((f) => f.heightSet) ? 3 : other.group === slot.group ? 1 : 2) as 1 | 2 | 3,
      }));
    const amount = toSuit(column.bottom, tall - (slot.z1 - slot.z0), others.some((other) => other.tier === 1));
    for (const { item, size } of shareToSuit(others, amount)) for (const f of item.slot.fronts) put(f, "height", f.height + size - item.size);
  }

  if (typed.width != null) {
    const value = Math.max(1, typed.width);
    // (A slot of fronts made so wide: one, it; doors side by side, those linked sharing it — else all of them.)
    const widen = (target: LaidSlot, to: number) => {
      const linked = target.fronts.filter((f) => !f.widthSet);
      const taking = (linked.length ? linked : target.fronts).map((f) => ({ front: f, size: f.width, tier: 1 as const }));
      for (const { item, size } of shareToSuit(taking, to - (target.x1 - target.x0))) put(item.front, "width", size);
    };
    const widthBefore = column.x1 - column.x0;
    let widthAfter = widthBefore;
    const slotWidth = slot.x1 - slot.x0;
    const spare = widthBefore - slotWidth + layout.widthLeft;
    if (group.layout === "side") {
      put(front, "width", value);
      const beside = slot.fronts.filter((f) => f !== front).map((f) => ({ front: f, size: f.width, tier: (f.widthSet ? 3 : 1) as 1 | 3 }));
      const shared = shareToSuit(beside, toSuit(spare, value - front.width, beside.some((other) => other.tier === 1)));
      for (const { item, size } of shared) put(item.front, "width", size);
      widthAfter = slotWidth + value - front.width + shared.reduce((sum, { item, size }) => sum + size - item.size, 0);
    } else {
      // (A bank's linked ones as wide as each other.)
      const bank = layout.fronts.filter((f) => f.group === front.group);
      const along = front.widthSet ? [front] : bank.filter((f) => (group.own ? !f.widthSet : same(f.width, front.width)));
      for (const f of along) put(f, "width", value);
      widthAfter = Math.max(...bank.map((f) => (along.includes(f) ? value : f.width)));
    }
    // (More than one column: those over and under it that were as wide as the column still are, the other columns sharing
    // what's left across.)
    if (layout.columns.length > 1 && same(slotWidth, widthBefore) && !same(widthAfter, widthBefore)) {
      const inGroup = new Set(column.slots.filter((s) => s.group === slot.group));
      for (const other of column.slots) if (!inGroup.has(other) && Math.abs(other.x1 - other.x0 - widthBefore) < 0.5) widen(other, widthAfter);
      const across = layout.columns.filter((c) => c !== column).map((c) => ({ column: c, size: c.x1 - c.x0, tier: 1 as const }));
      for (const { item, size } of shareToSuit(across, toSuit(layout.widthLeft, widthAfter - widthBefore, false)))
        for (const other of item.column.slots) if (Math.abs(other.x1 - other.x0 - item.size) < 0.5) widen(other, size);
    }
  }
  return { sizes, typed: key };
}

// A column's fronts fitted to the cabinet: its bottom one as much taller (or shorter) as there's room left under it.
export function fitHeightEdit(layout: CabinetDrawingLayout, column: number): CabinetDrawingEdit {
  const col = layout.columns[column];
  const last = col?.slots[col.slots.length - 1];
  if (!col || !last || Math.abs(col.bottom) < 0.05) return { sizes: [] };
  return { sizes: last.fronts.map((f) => ({ front: f.key, axis: "height" as const, value: Math.max(1, round(f.height + col.bottom)) })) };
}

// The fronts fitted across: each column as wide as its share of what's between the ends (its gaps out), each front in it
// that wide — doors side by side, a share of it each.
export function fitWidthEdit(input: CabinetDrawingInput, layout: CabinetDrawingLayout): CabinetDrawingEdit {
  const { gaps, gapOverrides } = input;
  const W = input.cabinet.width;
  const n = layout.columns.length;
  if (!n) return { sizes: [] };
  const value = (key: string, fallback: number) => (key in gapOverrides ? num(gapOverrides[key], fallback) : fallback);
  const between = layout.columns.slice(0, -1).reduce((sum, _c, c) => sum + value(gapKey.afterColumn(c), gaps.across), 0);
  const room = W - layout.ends.left - layout.ends.right - between;
  const each = room / n;
  const acrossGaps = new Map(layout.gaps.filter((g) => g.key.startsWith("a:")).map((g) => [g.before[0], g.value]));
  const sizes: CabinetFrontSize[] = [];
  for (const column of layout.columns) {
    for (const slot of column.slots) {
      const inside = slot.fronts.slice(0, -1).reduce((sum, f) => sum + (acrossGaps.get(f.key) ?? gaps.across), 0);
      const w = Math.max(1, round((each - inside) / slot.fronts.length));
      for (const f of slot.fronts) if (Math.abs(f.width - w) > 0.05) sizes.push({ front: f.key, axis: "width", value: w });
    }
  }
  return { sizes };
}

// One front filled out (its menu's Fill height / Fill width): the room left under its column's fronts put on its height —
// those over and under it, and the gaps, as they are — or its width taken to its column's, with what's left across. The
// ones its own size beside it (doors' heights), or over and under it in its bank (drawer fronts' widths), go with it. Past
// the cabinet, it's as much smaller. No sizes: it fills it already.
export function fillFrontEdit(input: CabinetDrawingInput, layout: CabinetDrawingLayout, key: string, axis: "height" | "width"): CabinetDrawingEdit {
  const front = layout.fronts.find((f) => f.key === key);
  const column = front ? layout.columns[front.column] : undefined;
  const slot = column?.slots.find((s) => s.fronts.some((f) => f.key === key));
  if (!front || !column || !slot) return { sizes: [] };
  const same = (a: number, b: number) => Math.abs(a - b) < 0.05;
  const to =
    axis === "height"
      ? round(slot.z1 - slot.z0 + column.bottom)
      : round(front.width + (column.x1 - column.x0) + layout.widthLeft - (slot.x1 - slot.x0));
  if (to < 20 || same(to, front[axis])) return { sizes: [] };
  const bank = axis === "width" && input.fronts.find((group) => group.key === front.group)?.layout === "stack";
  const alike = axis === "height" ? slot.fronts : bank ? layout.fronts.filter((f) => f.group === front.group) : [front];
  return { sizes: alike.filter((f) => same(f[axis], front[axis])).map((f) => ({ front: f.key, axis, value: to })) };
}

// A whole row's fronts filled out to the cabinet (its bubble's menu): the room left shared evenly between them — over one
// another's heights, or doors side by side's widths.
export function fillRowEdit(input: CabinetDrawingInput, layout: CabinetDrawingLayout, rowId: string, axis: "height" | "width"): CabinetDrawingEdit {
  const first = layout.fronts.find((front) => front.rowId === rowId);
  const column = first ? layout.columns[first.column] : undefined;
  if (!first || !column) return { sizes: [] };
  const slots = column.slots.filter((slot) => slot.fronts.some((front) => front.rowId === rowId));
  // (Split to a tenth of a mm, what that leaves over on the last.)
  const shares = (room: number, count: number) => {
    const each = round(room / count);
    return Array.from({ length: count }, (_, index) => (index === count - 1 ? round(room - each * (count - 1)) : each));
  };
  const sizes: CabinetFrontSize[] = [];
  if (axis === "height") {
    if (slots.length < 2) return fillFrontEdit(input, layout, first.key, axis);
    shares(column.bottom, slots.length).forEach((share, index) => {
      const value = round(slots[index].z1 - slots[index].z0 + share);
      for (const front of slots[index].fronts) if (Math.abs(front.height - value) >= 0.05) sizes.push({ front: front.key, axis, value });
    });
  } else {
    const beside = slots[0]?.fronts.filter((front) => front.rowId === rowId) ?? [];
    if (slots.length !== 1 || beside.length < 2) return fillFrontEdit(input, layout, first.key, axis);
    shares(column.x1 - column.x0 + layout.widthLeft - (slots[0].x1 - slots[0].x0), beside.length).forEach((share, index) => {
      const value = round(beside[index].width + share);
      if (Math.abs(beside[index].width - value) >= 0.05) sizes.push({ front: beside[index].key, axis, value });
    });
  }
  return sizes.some((size) => size.value < 20) ? { sizes: [] } : { sizes };
}

// ---- Something new put in, from the drawing's list of what can go in.
// (A panel with what was typed for it; a row: a part type that's only in the rows — an extra, a custom piece.)
export type CabinetPanelEntry = { height: number; width: number; depth: number; quantity: number; board: string; clashLong: string; clashShort: string };
export type CabinetDrawingAddItem =
  | { kind: "doors"; partType: string; count: number }
  | { kind: "drawerFronts"; partType: string; count: number }
  | { kind: "drawers"; partType: string }
  | { kind: "panel"; partType: string; side: CabinetPanelSide; entry?: CabinetPanelEntry }
  | { kind: "row"; partType: string };
// Where it's dropped: into a column, before one of the front groups there (none: at the bottom).
export type CabinetDrawingDrop = { column: number; beforeGroup: string | null };

// A new set of fronts' sizes: the room left under a column's fronts (or, none left, half of the front it goes next to —
// that one shorter by as much), over however many there are one over another, with the gaps between; as wide as the
// column (or, an empty cabinet, all of it between the ends' gaps) — doors side by side a share each.
export type CabinetFrontPlan = {
  column: number;
  beforeGroup: string | null;
  heights: number[];
  width: number;
  // The fronts it takes its room from (all those in the slot it goes next to), and their new sizes.
  shrink?: CabinetFrontSize[];
};
export function planNewFronts(input: CabinetDrawingInput, layout: CabinetDrawingLayout, item: { kind: "doors" | "drawerFronts"; count: number }, drop?: CabinetDrawingDrop): CabinetFrontPlan {
  const { gaps } = input;
  const W = input.cabinet.width;
  const count = Math.max(1, Math.min(12, Math.floor(item.count) || 1));
  const columnIndex = drop ? Math.min(Math.max(0, drop.column), Math.max(0, layout.columns.length - 1)) : 0;
  const column = layout.columns[columnIndex];
  const beforeGroup = drop?.beforeGroup ?? null;
  const columnWidth = column ? column.x1 - column.x0 : W - layout.ends.left - layout.ends.right;
  const across = item.kind === "doors" ? count : 1;
  const stacked = item.kind === "drawerFronts" ? count : 1;
  const width = Math.max(1, round((columnWidth - (across - 1) * gaps.across) / across));
  const split = (room: number) => {
    const usable = room - (stacked - 1) * gaps.between;
    const each = Math.max(1, Math.floor((usable / stacked) * 10) / 10);
    return Array.from({ length: stacked }, (_v, i) => (i === stacked - 1 ? Math.max(1, round(usable - each * (stacked - 1))) : each));
  };
  if (!column || !column.slots.length) return { column: columnIndex, beforeGroup: null, heights: split(layout.face.top - layout.face.firstGap - layout.face.bottom), width };
  // (At the bottom, with room there.)
  if (!beforeGroup && column.bottom >= 40 + gaps.between) return { column: columnIndex, beforeGroup: null, heights: split(column.bottom - gaps.between), width };
  // (Else half of the front it's put next to: the one it goes above, or the bottom one.)
  const nextTo = beforeGroup ? column.slots.find((slot) => slot.group === beforeGroup) : column.slots[column.slots.length - 1];
  const front = nextTo?.fronts[0];
  if (!nextTo || !front) return { column: columnIndex, beforeGroup, heights: split(Math.max(80, column.bottom)), width };
  // (Each front there halved — doors side by side, all of them.)
  const half = Math.floor(((front.height - gaps.between) / 2) * 10) / 10;
  const room = Math.max(20, front.height - gaps.between - half);
  return {
    column: columnIndex,
    beforeGroup,
    heights: split(room + (beforeGroup ? 0 : Math.max(0, column.bottom))),
    width,
    shrink: nextTo.fronts.map((f) => ({ front: f.key, axis: "height" as const, value: Math.max(1, half) })),
  };
}

// A new drawer row's drawers: one behind each drawer front that hasn't one (all of them, there being none yet) — each the
// tallest height the hardware has that fits the space behind its front (the shortest, none does). None at all: one, as
// tall as fits the most room left in the cabinet.
export function planNewDrawers(layout: CabinetDrawingLayout, input: CabinetDrawingInput, heights: Array<{ letter: string; mm: number }>): string[] {
  const t = input.cabinet.thickness;
  const H = input.cabinet.height;
  const taken = new Set(layout.boxes.map((box) => box.front).filter(Boolean));
  const free = layout.slots.filter((slot) => slot.drawer && !taken.has(slot.fronts[0]?.key ?? ""));
  const sorted = heights.filter((h) => h.mm > 0).sort((a, b) => b.mm - a.mm);
  const pick = (room: number) => sorted.find((h) => h.mm <= room)?.letter ?? sorted[sorted.length - 1]?.letter ?? "";
  if (!free.length) {
    let from = t + DRAWER_LIFT;
    let most = 0;
    for (const box of layout.boxes.slice().sort((a, b) => a.z0 - b.z0)) {
      const clear = box.front ? DRAWER_LIFT : LOOSE_DRAWER_GAP;
      most = Math.max(most, box.z0 - clear - from);
      from = Math.max(from, box.z1 + clear);
    }
    return [pick(Math.max(most, H - t - from))];
  }
  return free.map((slot) => {
    const { z0, limit } = drawerSpace(layout.slots, slot, t, H - t);
    return pick(limit - z0);
  });
}

// How far a drawer sits up off what's under it: the cabinet's bottom, or the top of the front below it.
export const DRAWER_LIFT = 10;
// Between drawers with no front for them, one over another at the bottom.
const LOOSE_DRAWER_GAP = 30;
// An end panel, as it starts: past the cabinet's back, and past its doors' face (their board's thickness out from its
// front — no doors, its front); a base or tall cabinet's as high as it and its kick, and more (a wall one's, as high as
// it) — each by as much as the company has it (CabinetOversize).
export function endPanelSize(cabinet: Pick<CabinetDrawingCabinet, "height" | "depth" | "wall" | "kickHeight" | "doorThickness" | "oversize">): { height: number; width: number } {
  const kick = Math.max(0, cabinet.kickHeight);
  const over = oversizeOf(cabinet);
  return {
    height: round(cabinet.wall ? cabinet.height : cabinet.height + kick + over.panelHeight),
    width: round(over.panelDepth + cabinet.depth + Math.max(0, cabinet.doorThickness ?? 0) + over.panelFront),
  };
}
// A new panel's size against its side: an end as endPanelSize has it; the back as high as the cabinet (a base one's
// down to the floor, past its kick) and as wide; the top and the bottom as wide and as deep as it out to the fronts'
// face — each as much wider as the company has it; the kick as wide and as high as the kick, and as much over; one on the face 100 high, as wide as the face between its ends' gaps
// (`faceWidth`).
export function planNewPanel(cabinet: CabinetDrawingCabinet, side: CabinetPanelSide, faceWidth?: number): { height: number; width: number } {
  const H = cabinet.height;
  const toFloor = cabinet.wall ? H : H + Math.max(0, cabinet.kickHeight);
  const deep = cabinet.depth + cabinet.frontThickness;
  const over = oversizeOf(cabinet);
  switch (side) {
    case "left":
    case "right":
      return endPanelSize(cabinet);
    case "back":
      return { height: round(toFloor), width: round(cabinet.width + over.panelWidth) };
    case "top":
    case "bottom":
      return { height: round(deep), width: round(cabinet.width + over.panelWidth) };
    case "frontTop":
    case "frontBottom":
      return { height: 100, width: round(Math.max(1, faceWidth ?? cabinet.width)) };
    default:
      return { height: round(Math.max(1, cabinet.kickHeight) + over.kickHeight), width: round(cabinet.width + over.kickWidth) };
  }
}
