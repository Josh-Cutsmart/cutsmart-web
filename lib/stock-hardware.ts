import { normalizeHardwareRows, parseItemCodes, type HardwareDrawerType } from "@/lib/production-hardware";
import { sameStockName, type StockItem } from "@/lib/stock";

// All the hardware in Company Settings › Hardware, as the stock (and what a job needs of it) calls it: every brand's hinges and
// other items, and each size its drawers come in. One that's ordered as separate parts, a code each, is one of each.

// (label: its name in its group's own list — a drawer's without its type, as that's the group.)
export type CompanyHardware = { name: string; label: string; brand: string; code: string; group: string; drawer: boolean };

const byCode = (name: string, itemNumbers: string | undefined): Array<{ name: string; code: string }> => {
  const codes = parseItemCodes(itemNumbers);
  return codes.length < 2 ? [{ name, code: codes[0]?.code ?? "" }] : codes.map((item, index) => ({ name: `${name} (${item.name || index + 1})`, code: item.code }));
};

// (Named as a job's order names them: "Legrabox M 500 30kg push to open".)
function drawerSizes(drawer: HardwareDrawerType): Array<{ name: string; code: string }> {
  return drawer.heightOptions.flatMap((height) =>
    height.byLength.flatMap(({ length, itemNumber, weightItemNumbers, optionItemNumbers }) => {
      const name = `${drawer.name} ${height.token} ${length}`;
      const weights: Array<{ weight: number | null; itemNumber: string }> = weightItemNumbers.length ? weightItemNumbers : [{ weight: null, itemNumber }];
      return weights.flatMap(({ weight, itemNumber: own }) => {
        const sized = weight === null ? name : `${name} ${weight}kg`;
        return [
          ...byCode(sized, own || itemNumber),
          ...optionItemNumbers.filter((row) => row.weight === weight).flatMap((row) => byCode(`${sized} ${row.option.toLowerCase()}`, row.itemNumber)),
        ];
      });
    }),
  );
}

export function companyHardware(hardwareSettings: unknown): CompanyHardware[] {
  const rows = normalizeHardwareRows(hardwareSettings);
  return rows.flatMap((row) => {
    const inGroup = (label: string, items: Array<{ name: string; code: string }>, drawer = "") =>
      items.map((item) => ({ ...item, label: drawer ? item.name.slice(drawer.length + 1) : item.name, brand: row.name, group: rows.length > 1 ? `${row.name} ${drawer ? label : label.toLowerCase()}` : label, drawer: Boolean(drawer) }));
    return [
      ...inGroup("Hinges", row.hinges.flatMap((name) => byCode(name, row.hingeItemNumbers[name.toLowerCase()]))),
      ...inGroup("Other", row.other.flatMap((name) => byCode(name, row.otherItemNumbers[name.toLowerCase()]))),
      ...row.drawers.flatMap((drawer) => inGroup(`${drawer.name} drawers`, drawerSizes(drawer), drawer.name)),
    ];
  });
}

// What hardware in the stock is in Company Settings: the one it's called the same as (its brand's, if two brands have one).
export type HardwareFinder = (item: Pick<StockItem, "name" | "brand">) => CompanyHardware | null;
export function hardwareFinder(hardwareSettings: unknown): HardwareFinder {
  const byName = new Map<string, CompanyHardware[]>();
  const keyOf = (name: string) => name.trim().toLowerCase();
  for (const row of companyHardware(hardwareSettings)) byName.set(keyOf(row.name), [...(byName.get(keyOf(row.name)) ?? []), row]);
  return ({ name, brand }) => {
    const rows = byName.get(keyOf(name)) ?? [];
    return (brand ? rows.find((row) => sameStockName(row.brand, brand)) : rows[0]) ?? null;
  };
}

// Its order code is always what Company Settings has, so there's one place to change it, and its supplier its brand (until
// it's given another).
export function fromCompanySettings(item: StockItem, find: HardwareFinder): StockItem {
  if (item.kind !== "hardware") return item;
  const known = find(item);
  const [supplier, orderCode] = [item.supplier || known?.brand || item.brand, known?.code || item.orderCode];
  return supplier === item.supplier && orderCode === item.orderCode ? item : { ...item, supplier, orderCode };
}
