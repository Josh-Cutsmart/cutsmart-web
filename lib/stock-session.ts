import type { StockItem } from "@/lib/stock";
import type { StockEdit } from "@/lib/stock-data";

// What's been changed while one of Stock's pop-ups has been open, added up: + pressed four times is one "Added 20 m" in
// the history as it's closed, not four of 5 m. (How many there are is saved with every press: only the history waits.)

type SessionLine = {
  item: StockItem;
  // How many more (or fewer) there are than when it was opened, and whether any of that was typed in.
  by: number;
  typed: boolean;
  // Its other fields that were changed: what to call each, and what it was and is.
  details: Map<string, { text: string; was: string; now: string }>;
};
export type StockSession = Map<string, SessionLine>;
export type StockLogRow = { item: StockItem; log: NonNullable<StockEdit["log"]> };

const lineOf = (session: StockSession, item: StockItem): SessionLine => {
  const line = session.get(item.id) ?? { item, by: 0, typed: false, details: new Map() };
  session.set(item.id, line);
  return line;
};

export function noteAmount(session: StockSession, item: StockItem, by: number, typed = false) {
  const line = lineOf(session, item);
  line.by = Math.round((line.by + by) * 1000) / 1000;
  line.typed ||= typed;
}

// `text`: how the history puts it ("Supplier", "Keep at least 20 m"): the last one of each `key`.
export function noteDetails(session: StockSession, item: StockItem, set: NonNullable<StockEdit["set"]>, text: string, key = text) {
  const { details } = lineOf(session, item);
  const fields = Object.keys(set);
  const said = (row: object) => JSON.stringify(fields.map((field) => (row as Record<string, unknown>)[field] ?? null));
  details.set(key, { text, was: details.get(key)?.was ?? said(item), now: said(set) });
}

// Its lines for the history: one for how many, one for everything else. Nothing for what ended up as it was.
export function sessionLog(session: StockSession, itemById: (id: string) => StockItem | null): StockLogRow[] {
  return Array.from(session.values()).flatMap((line): StockLogRow[] => {
    // (As it is now: its code, if it's been moved.)
    const item = itemById(line.item.id) ?? line.item;
    const changed = Array.from(line.details.values()).filter((detail) => detail.was !== detail.now);
    return [
      ...(line.by ? [{ item, log: { what: line.typed ? ("counted" as const) : line.by < 0 ? ("took" as const) : ("added" as const), by: line.by } }] : []),
      ...(changed.length ? [{ item, log: { what: "changed" as const, why: changed.map((detail) => detail.text).join(", ") } }] : []),
    ];
  });
}
