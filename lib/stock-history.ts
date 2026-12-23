import { STOCK_CHANGE_LABELS, type StockChange } from "@/lib/stock";

// Stock › History's list: its newest changes, kept up to date, with older ones added on the end as they're asked for (or
// searched). Added to and never edited, so what's been read is never read again.

// end: that's all of them. sure: it's come from the server — what's kept on the device first can have some missing.
export type StockHistory = { rows: StockChange[]; end: boolean; sure: boolean };

// Newest first; those of the same moment by their ids, as the database has them.
const newestFirst = (a: StockChange, b: StockChange) => b.atMs - a.atMs || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
const together = (a: readonly StockChange[], b: readonly StockChange[]) => Array.from(new Map([...a, ...b].map((change) => [change.id, change])).values()).sort(newestFirst);

// The newest `asked` changes, as they are now.
export function withNewest(prev: StockHistory | null, newest: StockChange[], sure: boolean, asked: number): StockHistory {
  if (sure && newest.length < asked) return { rows: newest, end: true, sure };
  const had = new Set(prev?.sure ? prev.rows.map((change) => change.id) : []);
  // (More at once than are read, like a big stocktake: there'd be some missing between them and the rest. Started again.)
  if (!newest.some((change) => had.has(change.id))) return { rows: newest, end: false, sure };
  return { rows: together(prev!.rows, newest), end: prev!.end, sure: true };
}

// And the ones before `last` (more: there are others before those).
export function withOlder(prev: StockHistory | null, last: StockChange, older: { changes: StockChange[]; more: boolean }): StockHistory | null {
  // (Started again since they were asked for: they don't follow on.)
  if (!prev || prev.rows[prev.rows.length - 1]?.id !== last.id) return prev;
  return { ...prev, rows: together(prev.rows, older.changes), end: !older.more };
}

const tidy = (text: string) => text.toLowerCase().replace(/(\d)\s*[x×]\s*(\d)/g, "$1 × $2").replace(/(\d)mm\b/g, "$1 mm");

// Whether a change has every word looked for: what was done, its code, its name (and size), the job, who did it, or the day
// (`day`: every way it can be put).
export function stockChangeMatches(change: StockChange, query: string, day = ""): boolean {
  const words = tidy(query).split(/\s+/).filter(Boolean);
  const text = tidy([STOCK_CHANGE_LABELS[change.what], change.code, change.name, change.why, change.who].join(" "));
  const whole = new Set(text.split(/[^\p{L}\p{N}]+/u));
  const days = day.toLowerCase();
  // (A code is all of it: A1 isn't A10.)
  const inText = (word: string) => (/^[a-z]{1,3}\d+$/.test(word) ? whole.has(word) : text.includes(word));
  // (A number by itself is a size, not a day of the month — unless there's a day with it, like 24 Dec.)
  const dated = words.some((word) => /\D/.test(word) && !inText(word) && days.includes(word));
  return words.every((word) => inText(word) || ((dated || /\D/.test(word)) && days.includes(word)));
}
