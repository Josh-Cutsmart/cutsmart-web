import { layoutRacks, type StockRacks } from "@/lib/stock-racks";
import { sameStockName, stockSizeKey, type StockItem } from "@/lib/stock";

// Edge tape's slots: one colour each, and as many sizes of it as are kept there. Each size (thickness and width) is a line of
// its own in the stock, with its own count, whether it's in the same slot as the others or one of its own. Everything else has
// its code to itself.

export type SlotItem = Pick<StockItem, "kind" | "name" | "tapeThickness" | "tapeWidth"> & { id?: string };
type Kept = SlotItem & { id: string; code: string };

export const tapeSizeKey = (item: Pick<StockItem, "tapeThickness" | "tapeWidth">) => `${stockSizeKey(item.tapeThickness)}x${stockSizeKey(item.tapeWidth)}`;

// Whether two can be in one slot: the same colour of tape, in different sizes.
export const canShareSlot = (a: SlotItem, b: SlotItem) => a.kind === "tape" && b.kind === "tape" && sameStockName(a.name, b.name) && tapeSizeKey(a) !== tapeSizeKey(b);

// Everything at a code: the sizes of tape in a slot, or the one thing it is.
export const itemsAt = <T extends { code: string }>(items: readonly T[], code: string): T[] => items.filter((item) => item.code === code);

// What's at a code that it can't be kept with (null: it can go there).
export function inTheWay<T extends Kept>(items: readonly T[], code: string, item: SlotItem): T | null {
  return itemsAt(items, code).find((other) => other.id !== item.id && !canShareSlot(item, other)) ?? null;
}

// Where a new size of a colour goes, going by where that colour is: its slot on the racks, first, or wherever else it's kept.
// "" when it isn't anywhere (or is there in that size already).
export function slotOfColour<T extends Kept>(items: readonly T[], item: SlotItem, racks: StockRacks): string {
  if (item.kind !== "tape" || !item.name.trim()) return "";
  const slots = layoutRacks(racks).spotOf;
  const codes = Array.from(new Set(items.filter((other) => canShareSlot(item, other)).map((other) => other.code))).filter((code) => !inTheWay(items, code, item));
  return codes.find((code) => slots.has(code)) ?? codes[0] ?? "";
}

