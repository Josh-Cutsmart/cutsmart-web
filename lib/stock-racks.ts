// The edge tape racks (Company Settings › Stock): how many there are, how many rows down and slots across each has, and
// what each slot's called. A tape's code is its slot, so A1 is found in slot A1. With more than one rack every slot still
// has a code of its own: the letters carry on from one rack to the next (A to D, then E to H), or each rack after the first
// starts with its number (2A1).
//
// Where a tape is comes first and its code second: when the racks change (a row more on the first, say, so the second
// starts a letter later) the tapes stay where they are and their codes go with them (rackChange).

export type StockRack = { id: string; name: string; rows: number; columns: number };
export type StockRacks = {
  list: StockRack[];
  // Which way the letters go: down the side (A1, A2, A3 along a row), or along the top (A1, B1, C1).
  letters: "down" | "across";
  // What the racks after the first are called by.
  next: "letters" | "number";
};

export const RACKS_MAX = 12;
export const RACK_ROWS_MAX = 26;
export const RACK_COLUMNS_MAX = 40;
export const DEFAULT_RACKS: StockRacks = { list: [{ id: "rack1", name: "", rows: 4, columns: 8 }], letters: "down", next: "letters" };

export const rackName = (rack: Pick<StockRack, "name">, index: number) => rack.name || `Rack ${index + 1}`;

// A, B … Z, AA, AB …
function letterFor(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : letterFor(Math.floor(index / 26) - 1) + String.fromCharCode(65 + (index % 26));
}

export type RackSpot = { rackId: string; row: number; column: number };
export type RackLayout = {
  // Each rack's slots, a row at a time.
  racks: Array<{ rack: StockRack; index: number; name: string; codes: string[][] }>;
  spotOf: Map<string, RackSpot>;
  codeAt: (spot: RackSpot) => string | null;
};

export function layoutRacks(racks: StockRacks): RackLayout {
  let before = 0;
  const spotOf = new Map<string, RackSpot>();
  const laid = racks.list.map((rack, index) => {
    const start = racks.next === "letters" ? before : 0;
    before += racks.letters === "down" ? rack.rows : rack.columns;
    const lead = racks.next === "number" && index > 0 ? String(index + 1) : "";
    const codes = Array.from({ length: rack.rows }, (_, row) =>
      Array.from({ length: rack.columns }, (_unused, column) => {
        const [letter, number] = racks.letters === "down" ? [row, column] : [column, row];
        const code = `${lead}${letterFor(start + letter)}${number + 1}`;
        spotOf.set(code, { rackId: rack.id, row, column });
        return code;
      }),
    );
    return { rack, index, name: rackName(rack, index), codes };
  });
  const byId = new Map(laid.map((row) => [row.rack.id, row]));
  return { racks: laid, spotOf, codeAt: (spot) => byId.get(spot.rackId)?.codes[spot.row]?.[spot.column] ?? null };
}

const withLastRows = (racks: StockRacks, rows: number): StockRacks => ({
  ...racks,
  list: racks.list.map((rack, index) => (index === racks.list.length - 1 ? { ...rack, rows } : rack)),
});

// The racks as they're drawn: the last one a row longer for as long as there's tape in the row under it (adding a lot of
// tape at once carries on down it). Only the last: that never changes another rack's codes.
export function fitRacks(racks: StockRacks, tapeCodes: Iterable<string>): StockRacks {
  const last = racks.list[racks.list.length - 1];
  if (!last) return racks;
  const deepest = layoutRacks(withLastRows(racks, RACK_ROWS_MAX));
  const filled = new Set<number>();
  for (const code of tapeCodes) {
    const spot = deepest.spotOf.get(code);
    if (spot?.rackId === last.id) filled.add(spot.row);
  }
  let rows = last.rows;
  while (rows < RACK_ROWS_MAX && filled.has(rows)) rows += 1;
  return rows === last.rows ? racks : withLastRows(racks, rows);
}

// The first empty slot, a rack at a time — then on down the last one. (None left at all: null.)
export function freeSlot(racks: StockRacks, used: ReadonlySet<string>): string | null {
  for (const from of [racks, withLastRows(racks, RACK_ROWS_MAX)]) {
    for (const { codes } of layoutRacks(from).racks) {
      for (const row of codes) for (const code of row) if (!used.has(code)) return code;
    }
  }
  return null;
}

export type RackChange<T> = {
  // Tapes that stay where they are, with a new code.
  moves: Array<{ item: T; from: string; to: string }>;
  // Tapes in a part of a rack that won't be there.
  lost: T[];
  // Codes that something else already has.
  taken: Array<{ code: string; item: T; by: string }>;
};

// What changing the racks does to what's in them. `codeName`: everything in the stock's code, and its name.
export function rackChange<T extends { id: string; code: string; name: string }>(before: StockRacks, after: StockRacks, tapes: readonly T[], everything: ReadonlyArray<{ id: string; code: string; name: string }>): RackChange<T> {
  const was = layoutRacks(before);
  const will = layoutRacks(after);
  const moves: RackChange<T>["moves"] = [];
  const lost: T[] = [];
  for (const item of tapes) {
    const spot = was.spotOf.get(item.code);
    if (!spot) continue;
    const to = will.codeAt(spot);
    if (!to) lost.push(item);
    else if (to !== item.code) moves.push({ item, from: item.code, to });
  }
  const going = new Set(moves.map((move) => move.item.id));
  const staying = new Map(everything.filter((row) => !going.has(row.id)).map((row) => [row.code, row.name]));
  const taken = moves.flatMap((move) => (staying.has(move.to) ? [{ code: move.to, item: move.item, by: staying.get(move.to) ?? "" }] : []));
  return { moves, lost, taken };
}

const within = (value: unknown, fallback: number, most: number) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 1 ? Math.min(most, n) : fallback;
};

export function normalizeRacks(raw: unknown): StockRacks {
  const row = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const first = DEFAULT_RACKS.list[0];
  const seen = new Set<string>();
  const list = (Array.isArray(row.list) ? row.list : []).slice(0, RACKS_MAX).map((value, index): StockRack => {
    const rack = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
    let id = String(rack.id ?? "").trim() || `rack${index + 1}`;
    while (seen.has(id)) id += "_";
    seen.add(id);
    return { id, name: String(rack.name ?? "").trim(), rows: within(rack.rows, first.rows, RACK_ROWS_MAX), columns: within(rack.columns, first.columns, RACK_COLUMNS_MAX) };
  });
  return {
    list: list.length ? list : DEFAULT_RACKS.list,
    letters: row.letters === "across" ? "across" : "down",
    next: row.next === "number" ? "number" : "letters",
  };
}
