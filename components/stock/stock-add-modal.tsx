"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { Check, Link2, ListChecks, Plus, X } from "lucide-react";
import { GlassDropdown } from "@/components/glass-dropdown";
import { glassFieldClass } from "@/components/settings-ui";
import { normalizeEdgeTapeLibrary } from "@/lib/edge-tapes";
import { normalizeSheetSizes } from "@/lib/production-hardware";
import {
  newStockId,
  normalizeStockCode,
  sameStockName,
  splitStockCode,
  stockJobNeeds,
  stockMatcher,
  stockNeedKey,
  type StockItem,
  type StockKind,
  type StockNeed,
  type StockSection,
} from "@/lib/stock";
import { addStockItems, addStockOffcut } from "@/lib/stock-data";
import { cleanTapeWidths, nextStockCode, type StockSettings } from "@/lib/stock-settings";
import { companyHardware } from "@/lib/stock-hardware";
import { itemsAt, slotOfColour } from "@/lib/stock-slots";
import { StockColourButton } from "@/components/stock/stock-colour";
import { HardwareNamePicker } from "@/components/stock/stock-hardware-picker";
import { FIELDS_OF, FROM_SETTINGS, NOTES_CLASS } from "@/components/stock/stock-item-modal";
import { needDetail, needPrefill } from "@/components/stock/stock-jobs-tab";
import { StockModal, type StockModalOpened } from "@/components/stock/stock-modal";
import { called, CodeBox, codeProblem, isTapeSlot, itemDetail, itemSize, matchesSearch, mm, PillButton, SearchBox, SECTION_ICONS, Swatch, TONES, useStockPage, type StockPrefill } from "@/components/stock/stock-ui";

// Adding to the stock: one thing (its place picked for it — the first free slot, the next number), or a whole category at
// once from what the company already has in CutSmart: its edge tapes, its boards, its hardware, and what its jobs need.

const blankItem = (kind: StockKind, code: string, more: StockPrefill): StockItem => ({
  id: newStockId(),
  kind,
  code,
  name: "",
  thickness: "",
  finish: "",
  sheetSize: "",
  tapeThickness: "",
  tapeWidth: "",
  brand: "",
  pack: "",
  orderCode: "",
  supplier: "",
  notes: "",
  qty: 0,
  min: 0,
  onTheWay: 0,
  lowBy: "",
  orderQty: null,
  orderSkip: null,
  links: [],
  swatch: "",
  swatchImage: "",
  createdAtIso: new Date().toISOString(),
  ...more,
});
const defaultSheet = (companyDoc: Record<string, unknown> | null) => {
  const sizes = normalizeSheetSizes(companyDoc?.sheetSizes);
  const size = sizes.find((row) => row.isDefault) ?? sizes[0];
  return size ? `${size.h} x ${size.w}` : "2440 x 1220";
};
const amount = (text: string) => Math.max(0, Math.round((Number.parseFloat(text.replace(",", ".")) || 0) * 100) / 100);

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
      {label}
      {children}
    </label>
  );
}

// A size of the tape being added. code: null until it's changed — its slot's worked out (slotFor).
type TapeLine = { thickness: string; width: string; code: string | null; qty: string; min: string; orderCode: string };

const cleanSizes = (values: readonly string[]) =>
  Array.from(new Set(values.map((value) => Math.round(Number.parseFloat(value) * 100) / 100).filter((n) => n > 0 && n <= 500)))
    .sort((a, b) => a - b)
    .map(String);
const lineSize = (line: TapeLine) => itemSize({ kind: "tape", thickness: "", tapeThickness: line.thickness, tapeWidth: line.width, pack: "", supplier: "" });

// One side of its sizes to pick from (its thicknesses, or its widths), or type.
function SizePicker({ label, options, on, onToggle }: { label: string; options: string[]; on: string[]; onToggle: (value: string) => void }) {
  const [other, setOther] = useState("");
  const addOther = () => {
    const value = cleanSizes([other])[0] ?? "";
    setOther("");
    if (value && !on.includes(value)) onToggle(value);
  };
  return (
    <div className="space-y-1.5 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
      {label}
      <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
        {cleanSizes([...options, ...on]).map((value) => (
          <PillButton key={value} on={on.includes(value)} ariaLabel={`${label}, ${mm(value)}`} onClick={() => onToggle(value)}>
            {mm(value)}
          </PillButton>
        ))}
        <input
          className="h-8 w-[84px] rounded-full border bg-transparent px-3 text-[12.5px] font-medium outline-none focus:border-[var(--brand)]"
          style={{ borderColor: "var(--glass-border)" }}
          aria-label={`${label}, another in mm`}
          placeholder="Other mm"
          inputMode="decimal"
          value={other}
          onChange={(e) => setOther(e.target.value.replace(/[^\d.]/g, "").slice(0, 5))}
          onBlur={addOther}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            addOther();
          }}
        />
      </div>
    </div>
  );
}

// The sizes of a tape being added: its thicknesses and widths picked, and a line for each size that makes. They go in the one
// slot, unless one's given another.
function TapeLines({ name, lines, widths, place, slotFor, problemOf, onLines, lineFor }: { name: string; lines: TapeLine[]; widths: string[]; place: string; slotFor: (line: TapeLine) => string; problemOf: (line: TapeLine) => string; onLines: (next: TapeLine[]) => void; lineFor: (thickness: string, width: string) => TapeLine }) {
  const page = useStockPage();
  const on = { thickness: Array.from(new Set(lines.map((line) => line.thickness))), width: Array.from(new Set(lines.map((line) => line.width))) };
  const bySize = (rows: TapeLine[]) => [...rows].sort((a, b) => Number(a.thickness) - Number(b.thickness) || Number(a.width) - Number(b.width));
  const usual = page.settings.starts;
  // One more (or one fewer) of either, with each of the other there is.
  const toggle = (side: "thickness" | "width", value: string) => {
    if (on[side].includes(value)) {
      onLines(lines.filter((line) => line[side] !== value));
      return;
    }
    const others = side === "thickness" ? on.width : on.thickness;
    const both = others.length ? others : [side === "thickness" ? usual.tapeWidth : usual.tapeThickness];
    onLines(bySize([...lines, ...both.map((other) => (side === "thickness" ? lineFor(value, other) : lineFor(other, value)))]));
  };
  const change = (index: number, patch: Partial<TapeLine>) => onLines(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const problems = lines.map(problemOf).filter(Boolean);
  // (What there is of it already.)
  const already = name ? page.items.filter((item) => item.kind === "tape" && sameStockName(item.name, name)) : [];
  // (Taking one size off by itself: only needed with a few of both.)
  const crossed = on.thickness.length > 1 && on.width.length > 1;
  const grid = `grid items-center gap-1.5 sm:gap-2 ${crossed ? "grid-cols-[72px_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,0.8fr)_minmax(0,1.3fr)_22px]" : "grid-cols-[72px_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,0.8fr)_minmax(0,1.4fr)]"}`;
  const field = (index: number, key: "code" | "qty" | "min" | "orderCode", label: string, placeholder = "") => (
    <input
      className={`${glassFieldClass} !px-2 sm:!px-2.5`}
      aria-label={`${lineSize(lines[index])}, ${label}`}
      value={key === "code" ? slotFor(lines[index]) : lines[index][key]}
      placeholder={placeholder}
      inputMode={key === "qty" || key === "min" ? "numeric" : undefined}
      onChange={(e) => change(index, { [key]: key === "code" ? normalizeStockCode(e.target.value) : key === "orderCode" ? e.target.value : e.target.value.replace(/\D+/g, "").slice(0, 5) })}
      style={key === "code" && problemOf(lines[index]) ? { borderColor: "var(--danger)" } : undefined}
    />
  );
  return (
    <div className="space-y-3">
      <SizePicker label="Thickness" options={["1", "2", usual.tapeThickness, ...page.items.map((item) => item.tapeThickness)]} on={on.thickness} onToggle={(value) => toggle("thickness", value)} />
      <SizePicker label="Width" options={widths} on={on.width} onToggle={(value) => toggle("width", value)} />
      {lines.length ? (
        <div className="space-y-1.5">
          <div className={`${grid} text-[11.5px] font-medium`} style={{ color: "var(--text-muted)" }}>
            <span />
            <span>{place}</span>
            <span>Metres</span>
            <span>Keep (m)</span>
            <span>Order code</span>
          </div>
          {lines.map((line, index) => (
            <div key={`${line.thickness}x${line.width}`} className={grid}>
              <span className="truncate text-[12.5px] font-semibold" style={{ color: "var(--text-main)" }}>
                {lineSize(line)}
              </span>
              {field(index, "code", place)}
              {field(index, "qty", "metres", "0")}
              {field(index, "min", "keep at least", "0")}
              {field(index, "orderCode", "order code", "Optional")}
              {crossed ? (
                <button type="button" aria-label={`Not ${lineSize(line)}`} onClick={() => onLines(lines.filter((other) => other !== line))} className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full" style={{ color: "var(--text-muted)" }}>
                  <X size={14} />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {problems.length || already.length ? (
        <p className="text-[12.5px] font-medium" style={{ color: problems.length ? "var(--danger-strong)" : "var(--text-muted)" }}>
          {problems[0] ?? `Already in stock: ${already.map((item) => `${itemSize(item)} in ${item.code}`).join(", ")}`}
        </p>
      ) : null}
    </div>
  );
}

export function StockAddModal({ opened, section, prefill, beat, onClose }: { opened: StockModalOpened; section: StockSection; prefill: StockPrefill | undefined; beat: number; onClose: () => void }) {
  const info = useStockPage().info(section);
  const Icon = SECTION_ICONS[section];
  return (
    <StockModal opened={opened} onClose={onClose} label={info.addLabel} title={info.addLabel} icon={<Icon />} width={480}>
      {section === "offcuts" ? <OffcutForm key={beat} onClose={onClose} /> : <ItemForm key={beat} kind={section} prefill={prefill ?? {}} onClose={onClose} />}
    </StockModal>
  );
}

function ItemForm({ kind, prefill, onClose }: { kind: StockKind; prefill: StockPrefill; onClose: () => void }) {
  const page = useStockPage();
  const info = page.info(kind);
  const { starts } = page.settings;
  const [form, setForm] = useState<Record<string, string>>(() => ({
    code: prefill.code || nextStockCode(kind, page.usedCodes, page.settings, page.racks),
    qty: "1",
    min: String(starts.keep[kind]),
    orderCode: "",
    thickness: kind === "boards" ? starts.boardThickness : "",
    sheetSize: kind === "boards" ? defaultSheet(page.companyDoc) : "",
    tapeThickness: kind === "tape" ? starts.tapeThickness : "",
    tapeWidth: kind === "tape" ? starts.tapeWidth : "",
    ...Object.fromEntries(Object.entries(prefill).filter(([, value]) => typeof value === "string" && value)),
  }));
  // Edge tape: a line for each size of it.
  const lineFor = (thickness: string, width: string): TapeLine => ({ thickness, width, code: null, qty: "", min: String(starts.keep.tape), orderCode: "" });
  const [lines, setLines] = useState<TapeLine[]>(() =>
    kind === "tape" ? [{ ...lineFor(cleanSizes([prefill.tapeThickness ?? ""])[0] ?? starts.tapeThickness, cleanSizes([prefill.tapeWidth ?? ""])[0] ?? starts.tapeWidth), orderCode: prefill.orderCode ?? "" }] : [],
  );
  // (The slot it was opened from, if it was: only for the first. And codes just given out, until they're back from being saved.)
  const [askedSlot, setAskedSlot] = useState(kind === "tape" ? (prefill.code ?? "") : "");
  const [given, setGiven] = useState<string[]>([]);
  const [added, setAdded] = useState("");
  const qtyRef = useRef<HTMLInputElement | null>(null);
  // Hardware that's in Company Settings: its order code's the one there, and its supplier its brand (unless another's typed).
  const known = kind === "hardware" ? page.hardwareFor({ name: form.name ?? "", brand: form.brand ?? "" }) : null;
  const supplier = form.supplier ?? (kind === "hardware" ? (known?.brand ?? form.brand ?? "") : "");
  const orderCode = known ? known.code : (form.orderCode ?? "");
  const set = (field: string) => (value: string) => setForm((prev) => ({ ...prev, [field]: value }));
  const code = normalizeStockCode(form.code);
  const taken = code ? codeProblem(page, code, { kind, name: "", tapeThickness: "", tapeWidth: "" }) : "";
  const name = (form.name ?? "").trim();
  // (Another size of a colour: called just what it is already.)
  const colourName = (kind === "tape" && page.items.find((item) => item.kind === "tape" && sameStockName(item.name, name))?.name) || name;
  // Its slot: the one it was opened from, else where that colour is already, else the next empty one.
  const emptySlot = kind === "tape" ? nextStockCode("tape", new Set([...page.usedCodes, ...given]), page.settings, page.racks) : "";
  const slotItem = (line: TapeLine) => ({ kind, name, tapeThickness: line.thickness, tapeWidth: line.width });
  const slotFor = (line: TapeLine) => line.code ?? (askedSlot || slotOfColour(page.items, slotItem(line), page.racks) || emptySlot);
  const lineTaken = (line: TapeLine) => {
    const at = slotFor(line);
    return at ? codeProblem(page, at, slotItem(line)) : "";
  };
  const ready = kind === "tape" ? Boolean(name && lines.length && lines.every((line) => slotFor(line) && !lineTaken(line))) : Boolean(name && splitStockCode(code).number && !taken);
  const own = { swatch: form.swatch ?? "", swatchImage: form.swatchImage ?? "" };
  const colourful = kind === "boards" || kind === "tape";

  const save = (another: boolean) => {
    if (!ready) return;
    const text = (field: string) => (form[field] ?? "").trim();
    const all: StockPrefill = {
      name: colourName,
      thickness: text("thickness"),
      finish: text("finish"),
      sheetSize: text("sheetSize"),
      tapeThickness: text("tapeThickness"),
      tapeWidth: text("tapeWidth"),
      brand: known?.brand ?? text("brand"),
      pack: text("pack"),
      orderCode: orderCode.trim(),
      supplier: supplier.trim(),
      notes: text("notes"),
      ...own,
      qty: amount(text("qty")),
      min: amount(text("min")),
      links: prefill.links ?? [],
    };
    const adding =
      kind === "tape"
        ? lines.map((line, index) =>
            blankItem(kind, slotFor(line), {
              ...all,
              tapeThickness: line.thickness,
              tapeWidth: line.width,
              orderCode: line.orderCode.trim(),
              qty: Math.round(amount(line.qty)),
              min: Math.round(amount(line.min)),
              links: index ? [] : all.links,
            }),
          )
        : [blankItem(kind, code, all)];
    // (A width that isn't in the list yet: there to pick from now on.)
    const widths = cleanTapeWidths([...page.settings.tapeWidths, ...lines.map((line) => line.width)]);
    if (widths.length > page.settings.tapeWidths.length) void page.saveSettings({ tapeWidths: widths });
    void addStockItems(page.companyId, page.actor, adding).then((ok) => {
      if (!ok) page.say("Couldn't add it — try again");
    });
    page.light(...adding.map((item) => item.id));
    if (!another) {
      onClose();
      return;
    }
    // (The next one: the same but for its name, code and colour.)
    const codes = Array.from(new Set(adding.map((item) => item.code)));
    setAdded(`${colourName} added at ${codes.join(", ")}`);
    setGiven((prev) => [...prev, ...codes]);
    setAskedSlot("");
    setLines(lines.map((line) => ({ ...lineFor(line.thickness, line.width), min: line.min })));
    setForm((prev) => {
      const next: Record<string, string> = { ...prev, name: "", orderCode: "", notes: "", swatch: "", swatchImage: "", code: nextStockCode(kind, new Set([...page.usedCodes, code]), page.settings, page.racks) };
      if (kind !== "hardware") return next;
      delete next.supplier;
      return { ...next, brand: "" };
    });
  };
  // Something a job calls by another name: the item it is.
  const others = prefill.links?.length ? page.items.filter((item) => (kind === "hardware" || kind === "misc" ? item.kind === "hardware" || item.kind === "misc" : item.kind === kind)) : [];
  const linkTo = (id: string) => {
    const item = page.itemById(id);
    if (!item) return;
    page.save([{ item, set: { links: Array.from(new Set([...item.links, ...(prefill.links ?? [])])) }, log: { what: "changed", why: `Used for ${prefill.name || "a job"}` } }], `Jobs' ${prefill.name || "item"} is now ${item.name}`);
    onClose();
  };
  const box = (field: string, placeholder = "", number = false) => (
    <input ref={field === "qty" ? qtyRef : undefined} className={glassFieldClass} value={form[field] ?? ""} placeholder={placeholder} inputMode={number ? "decimal" : undefined} onChange={(e) => set(field)(e.target.value)} />
  );
  const suppliedBy = (
    <div className="grid grid-cols-2 gap-2.5">
      <Field label="Supplier">
        <input className={glassFieldClass} value={supplier} placeholder="Optional" onChange={(e) => set("supplier")(e.target.value)} />
      </Field>
      <Field label="Order code">
        <input className={glassFieldClass} value={orderCode} placeholder={known ? "None" : "Optional"} disabled={Boolean(known)} title={known ? FROM_SETTINGS : undefined} onChange={(e) => set("orderCode")(e.target.value)} />
      </Field>
    </div>
  );

  return (
    <form
      className="space-y-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        save(false);
      }}
    >
      {others.length ? (
        <div className="space-y-1.5 rounded-[14px] border p-3" style={{ borderColor: "var(--glass-border)" }}>
          <span className="flex items-center gap-2 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
            <Link2 size={15} />
            Already in your stock under another name?
          </span>
          <GlassDropdown
            value=""
            placeholder="Pick it"
            options={others.map((item) => ({ value: item.id, label: `${item.code} · ${called(item)}`, triggerLabel: called(item), icon: <Swatch item={item} size={14} /> }))}
            onChange={linkTo}
            ariaLabel="It's already in stock as"
            triggerClassName="h-9 w-full justify-between rounded-[11px] border px-3 text-[13px] font-medium"
            triggerStyle={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }}
          />
        </div>
      ) : null}
      {kind === "hardware" ? (
        // (Not a label: a press on its list would be one on its box.)
        <div className="flex min-w-0 flex-col gap-1.5 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
          Name
          <HardwareNamePicker
            beat={given.length}
            value={form.name ?? ""}
            placeholder="Pick one, or type its name"
            onType={(name) => setForm((prev) => ({ ...prev, name, brand: prefill.brand ?? "" }))}
            onPick={(item) => {
              setForm((prev) => {
                const next: Record<string, string> = { ...prev, name: item.name, brand: item.brand };
                delete next.supplier;
                return next;
              });
              // (On to how many there are. Not on a touch screen: the keyboard would cover it.)
              if (window.matchMedia("(hover: hover)").matches) window.setTimeout(() => qtyRef.current?.select(), 0);
            }}
          />
        </div>
      ) : (
        <Field label={colourful ? "Colour" : "Name"}>
          <span className="flex items-center gap-2">
            {colourful ? (
              <StockColourButton companyId={page.companyId} name={name} own={own} colour={page.colourOf({ name, ...own })} guess={page.colourOf({ name })} size={30} onPick={(next) => setForm((prev) => ({ ...prev, ...next }))} />
            ) : null}
            <input autoFocus className={glassFieldClass} value={form.name ?? ""} placeholder={kind === "misc" ? "Screws 30mm" : "Natural Oak"} onChange={(e) => set("name")(e.target.value)} />
          </span>
        </Field>
      )}
      {kind === "tape" ? (
        <>
          <TapeLines name={name} lines={lines} widths={page.settings.tapeWidths} place={info.place} slotFor={slotFor} problemOf={lineTaken} onLines={setLines} lineFor={lineFor} />
          <Field label="Supplier">{box("supplier", "Optional")}</Field>
        </>
      ) : (
        <>
          {kind === "hardware" ? suppliedBy : null}
          <div className="grid grid-cols-3 gap-2.5">
            <Field label={info.place}>
              <CodeBox className={glassFieldClass} inset={12} code={code} bad={Boolean(taken)} onChange={set("code")} />
            </Field>
            <Field label={info.qtyLabel}>{box("qty", "0", true)}</Field>
            <Field label="Keep at least">{box("min", "0", true)}</Field>
          </div>
          {taken ? (
            <p className="text-[12.5px] font-medium" style={{ color: "var(--danger-strong)" }}>
              {taken}
            </p>
          ) : null}
          {FIELDS_OF[kind].length ? (
            <div className={`grid gap-2.5 ${FIELDS_OF[kind].length > 2 ? "grid-cols-3 max-sm:grid-cols-2" : "grid-cols-2"}`}>
              {FIELDS_OF[kind].map((row) => (
                <Field key={row.field} label={row.label}>
                  {box(row.field, row.placeholder, row.number)}
                </Field>
              ))}
            </div>
          ) : null}
          {kind === "hardware" ? (
            <Field label="Notes">
              <textarea className={NOTES_CLASS} rows={3} value={form.notes ?? ""} placeholder="Optional" onChange={(e) => set("notes")(e.target.value)} />
            </Field>
          ) : (
            suppliedBy
          )}
        </>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
          {added}
        </span>
        {prefill.links?.length ? null : (
          <PillButton disabled={!ready} onClick={() => save(true)}>
            Add and do another
          </PillButton>
        )}
        <PillButton color={TONES.ok} icon={<Check size={15} />} disabled={!ready} onClick={() => save(false)}>
          Add it
        </PillButton>
      </div>
    </form>
  );
}

function OffcutForm({ onClose }: { onClose: () => void }) {
  const page = useStockPage();
  const boards = page.items.filter((item) => item.kind === "boards");
  const [form, setForm] = useState({ name: "", thickness: page.settings.starts.boardThickness, finish: "", length: "", width: "", from: "", code: nextStockCode("offcuts", page.usedCodes, page.settings, page.racks) });
  const set = (patch: Partial<typeof form>) => setForm((prev) => ({ ...prev, ...patch }));
  const code = normalizeStockCode(form.code);
  const takenBy = code && (page.usedCodes.has(code) || isTapeSlot(page, code));
  const ready = Boolean(form.name.trim() && splitStockCode(code).number && !takenBy && amount(form.length) && amount(form.width));
  const save = () => {
    if (!ready) return;
    const [a, b] = [amount(form.length), amount(form.width)];
    const offcut = { id: newStockId(), code, name: form.name.trim(), thickness: form.thickness.trim(), finish: form.finish.trim(), lengthMm: Math.max(a, b), widthMm: Math.min(a, b), from: form.from.trim(), addedAtIso: new Date().toISOString() };
    void addStockOffcut(page.companyId, page.actor, offcut).then((ok) => {
      if (!ok) page.say("Couldn't add it — try again");
    });
    page.light(offcut.id);
    onClose();
  };
  const box = (field: keyof typeof form, placeholder = "", number = false) => (
    <input className={glassFieldClass} value={form[field]} placeholder={placeholder} inputMode={number ? "decimal" : undefined} onChange={(e) => set({ [field]: e.target.value })} />
  );
  return (
    <form
      className="space-y-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      {boards.length ? (
        <Field label="Which board">
          <GlassDropdown
            value=""
            placeholder={form.name ? [form.name, form.thickness ? `${form.thickness} mm` : ""].filter(Boolean).join(" ") : "Pick one you keep, or type it below"}
            options={boards.map((item) => ({ value: item.id, label: `${item.name} ${itemDetail(item)}`, icon: <Swatch item={item} size={14} /> }))}
            onChange={(id) => {
              const item = page.itemById(id);
              if (item) set({ name: item.name, thickness: item.thickness, finish: item.finish });
            }}
            ariaLabel="Which board"
            triggerClassName="h-9 w-full justify-between rounded-[11px] border px-3 text-[13px] font-medium"
            triggerStyle={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }}
          />
        </Field>
      ) : null}
      <div className="grid grid-cols-3 gap-2.5 max-sm:grid-cols-2">
        <Field label="Colour">{box("name", "Natural Oak")}</Field>
        <Field label="Thickness (mm)">{box("thickness", "18", true)}</Field>
        <Field label="Finish">{box("finish", "Optional")}</Field>
      </div>
      <div className="grid grid-cols-3 gap-2.5">
        <Field label="Length (mm)">{box("length", "1200", true)}</Field>
        <Field label="Width (mm)">{box("width", "600", true)}</Field>
        <Field label="Code">
          <CodeBox className={glassFieldClass} inset={12} code={code} bad={Boolean(takenBy)} onChange={(next) => set({ code: next })} />
        </Field>
      </div>
      <Field label="Left over from">{box("from", "Optional, like the job's name")}</Field>
      <div className="flex justify-end pt-1">
        <PillButton color={TONES.ok} icon={<Check size={15} />} disabled={!ready} onClick={save}>
          Add it
        </PillButton>
      </div>
    </form>
  );
}

// ---- Add from your lists ----

type Candidate = { key: string; prefill: StockPrefill; name: string; detail: string; needed: boolean };

function candidatesFor(kind: StockKind, settings: StockSettings, companyDoc: Record<string, unknown> | null, needs: readonly StockNeed[], items: readonly StockItem[]): Candidate[] {
  const { starts } = settings;
  const match = stockMatcher(items);
  const out = new Map<string, Candidate>();
  const add = (need: Omit<StockNeed, "key" | "qty">, more: StockPrefill = {}, needed = false) => {
    if (!need.name.trim()) return;
    const key = stockNeedKey(need);
    if (out.has(key) || match({ ...need, key, qty: 1 })) return;
    const prefill = needed ? { ...needPrefill({ ...need, key, qty: 1 }, settings), ...more } : more;
    out.set(key, { key, prefill, name: need.name, detail: needDetail({ ...need, key, qty: 1 }), needed });
  };
  for (const need of needs) if (need.kind === kind) add(need, need.kind === "tape" && !need.tapeWidth ? { tapeThickness: starts.tapeThickness } : {}, true);
  const usage = (companyDoc?.boardMaterialUsage as { colours?: unknown } | undefined)?.colours;
  const colours = Array.isArray(usage) ? (usage as Array<Record<string, unknown>>) : [];
  const values = (raw: unknown) => (Array.isArray(raw) ? raw.map((row) => String((row as Record<string, unknown> | null)?.value ?? "").replace(/mm$/i, "").trim()).filter(Boolean) : []);
  if (kind === "boards") {
    const sheetSize = defaultSheet(companyDoc);
    for (const colour of colours) {
      const name = String(colour.value ?? "").trim();
      const finish = values(colour.finishes)[0] ?? "";
      for (const thickness of values(colour.thicknesses).slice(0, 3)) add({ kind, name, thickness, finish, sheetSize }, { name, thickness, finish, sheetSize });
    }
  }
  if (kind === "tape") {
    for (const tape of normalizeEdgeTapeLibrary(companyDoc?.edgeTapeLibrary)) {
      const size = { tapeThickness: tape.thicknessMm ? String(tape.thicknessMm) : "", tapeWidth: tape.widthMm ? String(tape.widthMm) : "" };
      add({ kind, name: tape.name, ...size }, { name: tape.name, ...size });
    }
    // (And every board colour's own, in the usual size.)
    const usual = { tapeThickness: starts.tapeThickness, tapeWidth: starts.tapeWidth };
    const already = new Set(Array.from(out.values(), (row) => row.name.toLowerCase()));
    for (const colour of colours) {
      const name = String(colour.value ?? "").trim();
      if (already.has(name.toLowerCase())) continue;
      add({ kind, name, ...usual }, { name, ...usual });
    }
  }
  if (kind === "hardware") {
    // (Not every size its drawers come in: just what jobs need, above.)
    for (const { name, brand, code, drawer } of companyHardware(companyDoc?.hardwareSettings)) {
      if (!drawer) add({ kind, name, brand, code }, { name, brand, orderCode: code });
    }
  }
  return Array.from(out.values()).sort((a, b) => Number(b.needed) - Number(a.needed) || a.name.localeCompare(b.name));
}

export function StockFillModal({ opened, kind, beat, onClose }: { opened: StockModalOpened; kind: StockKind; beat: number; onClose: () => void }) {
  const info = useStockPage().info(kind);
  return (
    <StockModal opened={opened} onClose={onClose} label={`Add ${info.label.toLowerCase()} from your lists`} title={`${info.label} from your lists`} icon={<ListChecks />} width={560}>
      <FillList key={beat} kind={kind} onClose={onClose} />
    </StockModal>
  );
}

function FillList({ kind, onClose }: { kind: StockKind; onClose: () => void }) {
  const page = useStockPage();
  const info = page.info(kind);
  const candidates = useMemo(
    () => candidatesFor(kind, page.settings, page.companyDoc, Array.from(page.jobDocs.values()).flatMap(stockJobNeeds), page.items),
    [kind, page.companyDoc, page.items, page.jobDocs, page.settings],
  );
  // (All of them to start with: untick what isn't kept.)
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const shown = candidates.filter((row) => matchesSearch(query, row.name, row.detail));
  const picked = candidates.filter((row) => !off.has(row.key));
  const toggle = (keys: string[], on: boolean) => {
    const next = new Set(off);
    keys.forEach((key) => (on ? next.delete(key) : next.add(key)));
    setOff(next);
  };
  const allOn = shown.length > 0 && shown.every((row) => !off.has(row.key));
  const save = () => {
    const used = new Set(page.usedCodes);
    const items: StockItem[] = [];
    for (const row of picked) {
      const item = blankItem(kind, "", row.prefill);
      // (Another size of a tape goes in with it.)
      const shared = slotOfColour([...page.items, ...items], item, page.racks);
      const code = shared || nextStockCode(kind, used, page.settings, page.racks);
      used.add(code);
      items.push({ ...item, code, name: (shared && itemsAt([...page.items, ...items], shared)[0]?.name) || item.name });
    }
    void addStockItems(page.companyId, page.actor, items).then((ok) => page.say(ok ? `${items.length} added — count them in Stocktake` : "Couldn't add them — try again"));
    onClose();
  };
  if (!candidates.length) {
    return (
      <p className="py-6 text-center text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
        {kind === "misc" ? "Nothing your jobs need is missing. Add what you keep one at a time." : `Everything on your lists is already in ${info.label.toLowerCase()}.`}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <SearchBox value={query} onChange={setQuery} placeholder="Search" className="flex-1" />
        <PillButton onClick={() => toggle(shown.map((row) => row.key), !allOn)}>{allOn ? "Untick all" : "Tick all"}</PillButton>
      </div>
      <div className="space-y-1">
        {shown.map((row) => {
          const on = !off.has(row.key);
          return (
            <button
              key={row.key}
              type="button"
              aria-pressed={on}
              onClick={() => toggle([row.key], !on)}
              className="flex min-h-10 w-full items-center gap-2.5 rounded-[12px] border px-3 py-1.5 text-left transition hover:brightness-95"
              style={{ borderColor: on ? "color-mix(in srgb, var(--brand) 45%, var(--glass-border))" : "var(--glass-border)", backgroundColor: on ? "color-mix(in srgb, var(--brand) 8%, var(--panel-bg))" : "var(--panel-bg)", color: "var(--text-main)" }}
            >
              <span aria-hidden="true" className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border-[1.5px] text-white" style={{ borderColor: on ? "var(--brand)" : "color-mix(in srgb, var(--text-main) 32%, transparent)", backgroundColor: on ? "var(--brand)" : "transparent" }}>
                {on ? <Check size={13} strokeWidth={3.2} /> : null}
              </span>
              <Swatch item={{ name: row.name, kind }} size={20} />
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                {row.name}{" "}
                <span className="font-normal" style={{ color: "var(--text-muted)" }}>
                  {row.detail}
                </span>
              </span>
              {row.needed ? (
                <span className="shrink-0 text-[11.5px] font-medium" style={{ color: "var(--brand-strong)" }}>
                  A job needs it
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <div className="sticky bottom-0 flex items-center justify-between gap-2 pt-1">
        <span className="min-w-0 text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
          Each {kind === "tape" ? "colour " : ""}gets the next free {info.place.toLowerCase()}, ready to count
        </span>
        <PillButton color={TONES.ok} icon={<Plus size={15} />} disabled={!picked.length} onClick={save}>
          Add {picked.length}
        </PillButton>
      </div>
    </div>
  );
}
