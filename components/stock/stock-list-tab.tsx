"use client";

import { useEffect, useState, type ReactNode } from "react";
import { LayoutGrid, Plus, Printer, Rows3, ShoppingCart, TriangleAlert, Truck, Wrench, X, type LucideIcon } from "lucide-react";
import { GlassDropdown } from "@/components/glass-dropdown";
import { Segmented } from "@/components/settings-ui";
import { glassShineStyle } from "@/lib/glass-shine";
import {
  type StockItem,
  type StockKind,
  type StockOffcut,
  type StockSection,
} from "@/lib/stock";
import { addStockOffcut, removeStockOffcut } from "@/lib/stock-data";
import { tapeSizeKey } from "@/lib/stock-slots";
import { useUndo } from "@/components/undo-bar";
import { TapeRacks } from "@/components/stock/stock-rack";
import {
  CodeTile,
  DashedBox,
  inJobUnits,
  itemMatches,
  ItemName,
  called,
  itemSize,
  litClass,
  lookOf,
  matchesSearch,
  offcutDetail,
  offcutSize,
  Panel,
  PillButton,
  RoundButton,
  SearchBox,
  SectionPicker,
  sheetText,
  stateOf,
  StockBubble,
  StockCard,
  Tag,
  TONES,
  useStockPage,
} from "@/components/stock/stock-ui";
import styles from "@/components/stock/stock.module.css";

// Stock › Stock: four counts across the top (each shows just those lines), the categories, and a category's list — or, for
// edge tape, its rack as it stands in the factory. Offcuts are cards, drawn to scale.

export type StockFilter = "" | "low" | "short" | "way";
export type StockListView = { section: StockSection; query: string; only: StockFilter; rack: boolean };

const FILTER_NAMES: Record<Exclude<StockFilter, "">, string> = { low: "Running low", short: "Short for jobs", way: "On the way" };
const COLUMNS: Record<StockKind, [string, string]> = {
  boards: ["Thickness", "Finish"],
  tape: ["Size", "Order code"],
  hardware: ["Brand", "Order code"],
  misc: ["Comes in", "Order code"],
};
const GRID =
  "grid items-center gap-x-3 grid-cols-[auto_minmax(0,1fr)_auto_72px] lg:grid-cols-[52px_minmax(130px,1.75fr)_minmax(70px,0.85fr)_minmax(86px,1.05fr)_minmax(70px,0.8fr)_112px_80px]";

export function StockListTab({ view, onView, onOrderTab }: { view: StockListView; onView: (patch: Partial<StockListView>) => void; onOrderTab: () => void }) {
  const page = useStockPage();
  const { items, offcuts, looks } = page;
  const { section, query, only } = view;
  const info = page.info(section);
  // Just one size of tape, where there's more than one.
  const [askedSize, setSize] = useState("");
  const [switchedFrom, setSwitchedFrom] = useState<TapeView | "">("");
  const sizes = new Map([...items].filter((item) => item.kind === "tape" && itemSize(item)).sort((a, b) => Number(a.tapeWidth) - Number(b.tapeWidth) || Number(a.tapeThickness) - Number(b.tapeThickness)).map((item) => [tapeSizeKey(item), itemSize(item)]));
  const size = sizes.size > 1 && sizes.has(askedSize) ? askedSize : "";
  const wanted = (item: StockItem) => {
    if (size && item.kind === "tape" && tapeSizeKey(item) !== size) return false;
    if (!only) return true;
    const look = lookOf(looks, item);
    return only === "low" ? look.low || Boolean(item.lowBy) : only === "short" ? look.short : item.onTheWay > 0;
  };
  const offcutMatches = (offcut: StockOffcut) => matchesSearch(query, offcut.code, offcut.name, offcutDetail(offcut), offcut.from);
  const countOf = (value: StockSection) =>
    value === "offcuts" ? (only ? 0 : offcuts.filter(offcutMatches).length) : items.filter((item) => item.kind === value && wanted(item) && itemMatches(item, query)).length;
  const lows = items.filter((item) => lookOf(looks, item).low || item.lowBy);
  const shorts = items.filter((item) => lookOf(looks, item).short);
  const ways = items.filter((item) => item.onTheWay > 0);

  const stat = (label: string, note: string, count: number, color: string, Icon: LucideIcon, filter: StockFilter, first?: StockItem) => {
    const on = filter !== "" && only === filter;
    return (
      <button
        key={label}
        type="button"
        aria-pressed={filter ? on : undefined}
        onClick={() => {
          if (!filter) onOrderTab();
          else onView(on ? { only: "" } : { only: filter, query: "", rack: false, ...(first ? { section: first.kind } : {}) });
        }}
        title={`${label}: ${note}`}
        className="glass-shine glass-shine-soft flex h-9 min-w-0 items-center gap-2 rounded-full border pl-1.5 pr-3.5 text-left transition hover:brightness-[1.03]"
        style={glassShineStyle(color, on ? { outline: `2px solid ${color}`, outlineOffset: 2 } : undefined)}
      >
        <span className="glass-shine inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-white" style={glassShineStyle(color)}>
          <Icon size={13} />
        </span>
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
          {label}
        </span>
        <span className="text-[17px] font-semibold" style={{ color: "var(--text-main)" }}>
          {count}
        </span>
      </button>
    );
  };

  const shown = section === "offcuts" ? [] : items.filter((item) => item.kind === section && wanted(item) && itemMatches(item, query));
  const total = items.filter((item) => item.kind === section).length;

  // Tape's own: which size, and its list or its rack — in its container's title bar, so what's over it is the same for every
  // category.
  const tapeControls =
    section === "tape" ? (
      <>
        {sizes.size > 1 ? (
          <GlassDropdown
            value={size}
            options={[{ value: "", label: "All sizes" }, ...Array.from(sizes, ([value, label]) => ({ value, label }))]}
            onChange={setSize}
            ariaLabel="Tape size"
            triggerClassName="h-[30px] min-w-[112px] justify-between rounded-full border px-3 text-[12px] font-medium max-md:h-[34px]"
            triggerStyle={{ borderColor: size ? "var(--brand)" : "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }}
          />
        ) : null}
        <TapeViewSwitch
          value={view.rack ? "rack" : "list"}
          from={switchedFrom}
          onSlid={() => setSwitchedFrom("")}
          onChange={(next) => {
            setSwitchedFrom(view.rack ? "rack" : "list");
            onView({ rack: next === "rack" });
          }}
        />
      </>
    ) : null;

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {stat("Running low", "under what you keep", lows.length, "#E8A838", TriangleAlert, "low", lows[0])}
        {stat("Short for jobs", "not enough to cut", shorts.length, "#DC2626", Wrench, "short", shorts[0])}
        {stat("On the way", "ordered", ways.length, "#7C6CF0", Truck, "way", ways[0])}
        {stat("To order", "ready to send", page.toOrder.length, "#2F7BFF", ShoppingCart, "")}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SectionPicker sections={page.sections} value={section} countOf={countOf} onChange={(next) => onView({ section: next, rack: next === "tape" ? view.rack : false })} />
        <SearchBox
          value={query}
          onChange={(next) => onView({ query: next })}
          placeholder={section === "tape" ? `Search a colour or a ${info.place.toLowerCase()} (white, A1)` : section === "boards" ? `Search a board or a ${info.place.toLowerCase()}` : `Search ${info.label.toLowerCase()}`}
          className="flex-[1_1_210px]"
        />
        {only ? (
          <PillButton on icon={<X size={13} />} onClick={() => onView({ only: "" })}>
            {FILTER_NAMES[only]}
          </PillButton>
        ) : null}
      </div>

      {section === "offcuts" ? (
        <OffcutCards offcuts={offcuts.filter(offcutMatches)} total={offcuts.length} />
      ) : section === "tape" && view.rack ? (
        <TapeRacks controls={tapeControls} found={query.trim() || only || size ? new Set(shown.map((item) => item.id)) : null} />
      ) : total === 0 ? (
        <NothingYet kind={section} action={tapeControls} />
      ) : (
        <StockCard color={info.color} title={info.label} count={shown.length} action={tapeControls} bodyClassName="px-2 pb-2">
          <div className={`${GRID} px-2 pb-1 pt-1.5 text-[10px] font-medium uppercase tracking-[0.7px] max-lg:hidden`} style={{ color: "var(--text-main)" }}>
            <span>{info.place}</span>
            <span>Name</span>
            <span>{COLUMNS[section][0]}</span>
            <span>{COLUMNS[section][1]}</span>
            <span>For jobs</span>
            <span />
            <span className="text-center">{info.qtyLabel}</span>
          </div>
          <div className="space-y-0.5 max-lg:pt-2">
            {shown.map((item) => (
              <StockRow key={item.id} item={item} />
            ))}
            {shown.length === 0 ? <DashedBox color={info.color}>{only ? `Nothing here for "${FILTER_NAMES[only]}"` : size && !query.trim() ? `No ${sizes.get(size)} edge tape` : `Nothing called "${query.trim()}" in ${info.label}`}</DashedBox> : null}
          </div>
        </StockCard>
      )}
    </div>
  );
}

// Edge tape's list, or its rack. (It's made again in the other one's container: it starts as it was in the one before —
// `from` — and slides over.)
type TapeView = "list" | "rack";
function TapeViewSwitch({ value, from, onSlid, onChange }: { value: TapeView; from: TapeView | ""; onSlid: () => void; onChange: (next: TapeView) => void }) {
  const [at, setAt] = useState<TapeView>(from || value);
  useEffect(() => {
    if (at === value) return;
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => {
        setAt(value);
        onSlid();
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [at, value, onSlid]);
  return (
    <Segmented
      pill
      size="xs"
      tone="brand"
      value={at}
      onChange={onChange}
      options={[
        { value: "list", label: <span className="inline-flex items-center gap-1.5"><Rows3 size={14} /><span className="max-sm:sr-only">List</span></span> },
        { value: "rack", label: <span className="inline-flex items-center gap-1.5"><LayoutGrid size={14} /><span className="max-sm:sr-only">Rack</span></span> },
      ]}
    />
  );
}

// A category with nothing in it yet: filled from the company's own lists in one go, or one at a time.
function NothingYet({ kind, action }: { kind: StockKind; action: ReactNode }) {
  const page = useStockPage();
  const info = page.info(kind);
  return (
    <StockCard color={info.color} title={info.label} count={0} action={action}>
      <div className="flex flex-col items-center gap-2 px-3 py-5 text-center">
        <p className="text-[14px] font-medium" style={{ color: "var(--text-main)" }}>
          Nothing in {info.label.toLowerCase()} yet
        </p>
        {page.canEdit ? (
          <div className="mt-1 flex flex-wrap justify-center gap-2">
            <PillButton color={info.color} onClick={(e) => page.openFill(kind, e.currentTarget)}>
              Add from your lists
            </PillButton>
            <PillButton icon={<Plus size={15} />} onClick={(e) => page.openAdd(kind, e.currentTarget)}>
              {info.addLabel}
            </PillButton>
          </div>
        ) : null}
      </div>
    </StockCard>
  );
}

function StockRow({ item }: { item: StockItem }) {
  const page = useStockPage();
  const look = lookOf(page.looks, item);
  const state = stateOf(item, look);
  const second = item.kind === "boards" ? item.finish : item.orderCode;
  const cell = "min-w-0 truncate text-[12.5px] font-medium max-lg:hidden";
  const setQty = (next: number) => {
    const by = Math.round((next - item.qty) * 1000) / 1000;
    if (!by) return;
    page.save([{ item, qtyBy: by, log: { what: by < 0 ? "took" : "added", by } }], `${called(item)} set to ${inJobUnits(item, next)}`);
  };
  return (
    <div data-stock-row={item.id} onContextMenu={(e) => page.openMenu(item, e)} className={`${styles.row} ${litClass(page, item.id)} ${GRID} min-h-8 scroll-mt-24 px-2 max-lg:py-[3px]`} style={{ color: "var(--text-main)" }}>
      <button type="button" className={styles.hit} onClick={(e) => page.openItem(item.id, e.currentTarget.parentElement)} aria-label={`Open ${called(item)}`} />
      <CodeTile code={item.code} />
      <span className="min-w-0">
        <ItemName item={item} />
        <span className="block truncate text-[11.5px] lg:hidden" style={{ color: "var(--text-muted)" }}>
          {[itemSize(item), item.kind === "boards" ? item.finish : ""].filter(Boolean).join(" · ")}
        </span>
      </span>
      <span className={cell}>
        {itemSize(item) || "–"}
        {item.kind === "boards" && item.sheetSize ? (
          <span className="font-normal" style={{ color: "var(--text-muted)" }}>
            {" "}
            {sheetText(item.sheetSize)}
          </span>
        ) : null}
      </span>
      <span className={cell}>{second || "–"}</span>
      <span className={cell}>{look.need > 0.001 ? inJobUnits(item, look.need) : "–"}</span>
      <span className="flex min-w-0">{state ? <Tag tone={state.tone}>{state.text}</Tag> : null}</span>
      <span className={styles.live}>
        <StockBubble kind={item.kind} value={item.qty} label={`${called(item)} in stock`} onCommit={setQty} />
      </span>
    </div>
  );
}

// ---- Offcuts ----

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function OffcutCards({ offcuts, total }: { offcuts: StockOffcut[]; total: number }) {
  const page = useStockPage();
  const offerUndo = useUndo();
  const info = page.info("offcuts");
  // Drawn to the same scale as each other: the longest across the card.
  const longest = Math.max(1200, ...page.offcuts.map((offcut) => Math.max(offcut.lengthMm, offcut.widthMm)));
  // The first job still needing sheets of the same board.
  const jobFor = (offcut: StockOffcut) =>
    page.jobs.find((job) =>
      job.lines.some(
        (line) =>
          line.kind === "boards" &&
          line.left > 0 &&
          line.needs.some((need) => same(need.name, offcut.name) && (!need.thickness || !offcut.thickness || Number.parseFloat(need.thickness) === Number.parseFloat(offcut.thickness))),
      ),
    );
  const take = (offcut: StockOffcut, what: "used" | "removed") => {
    void removeStockOffcut(page.companyId, page.actor, offcut, what).then((ok) => {
      if (!ok) page.say("Couldn't save that — try again");
    });
    offerUndo(`${what === "used" ? "Used" : "Removed"} offcut ${offcut.code} · ${offcut.name}`, () => addStockOffcut(page.companyId, page.actor, offcut, "undone"));
  };
  const daysOld = (iso: string) => {
    const days = Math.floor((new Date().getTime() - new Date(iso).getTime()) / 86_400_000);
    return Number.isFinite(days) ? (days <= 0 ? "Today" : days === 1 ? "1 day" : `${days} days`) : "";
  };
  return (
    <StockCard color={info.color} title={info.label} count={offcuts.length} bodyClassName="p-2.5">
      <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(200px, 100%), 1fr))" }}>
        {offcuts.map((offcut) => {
          const job = jobFor(offcut);
          return (
            <div key={offcut.id} data-stock-row={offcut.id} className={`rounded-[16px] ${litClass(page, offcut.id)}`}>
              <Panel className="flex h-full flex-col gap-1.5 !p-2.5">
                <div className="flex items-center gap-2.5">
                  <CodeTile code={offcut.code} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold" style={{ color: "var(--text-main)" }}>
                      {offcut.name}
                    </span>
                    <span className="block truncate text-[12px]" style={{ color: "var(--text-muted)" }}>
                      {offcutDetail(offcut)}
                    </span>
                  </span>
                  {page.canEdit ? (
                    <RoundButton color="red" label={`Take ${offcut.code} off the list`} onClick={() => take(offcut, "removed")}>
                      <X size={12} strokeWidth={2.8} />
                    </RoundButton>
                  ) : null}
                </div>
                <div className="flex h-[52px] items-center justify-center rounded-[8px]" style={{ backgroundColor: "color-mix(in srgb, var(--text-main) 5%, transparent)" }}>
                  <span
                    aria-hidden="true"
                    className="border"
                    style={{
                      width: `${Math.max(6, (offcut.lengthMm / longest) * 86)}%`,
                      height: Math.min(46, Math.max(7, (offcut.widthMm / longest) * 130)),
                      background: page.colourOf({ name: offcut.name }).fill,
                      borderColor: "rgba(15,23,42,0.4)",
                      borderRadius: 2,
                    }}
                  />
                </div>
                <div className="flex justify-between gap-2 text-[13px]">
                  <span className="font-semibold" style={{ color: "var(--text-main)" }}>
                    {offcutSize(offcut)}
                  </span>
                  <span style={{ color: "var(--text-muted)" }}>{daysOld(offcut.addedAtIso)}</span>
                </div>
                {offcut.from ? (
                  <span className="truncate text-[12px]" style={{ color: "var(--text-muted)" }}>
                    From {offcut.from}
                  </span>
                ) : null}
                {job ? <Tag tone="ok">Same board as {job.name}</Tag> : null}
                <div className="mt-auto flex gap-2">
                  {page.canEdit ? (
                    <PillButton color={TONES.ok} className="flex-1" onClick={() => take(offcut, "used")}>
                      Use it
                    </PillButton>
                  ) : null}
                  <PillButton icon={<Printer size={15} />} ariaLabel="Print its sticker" title="Print its sticker" onClick={() => page.printStickers([offcut.id])} />
                </div>
              </Panel>
            </div>
          );
        })}
        {page.canEdit ? (
          <DashedBox color={info.color} className="min-h-[120px]" onClick={(e) => page.openAdd("offcuts", e.currentTarget)}>
            <span className="glass-shine inline-flex h-6 w-6 items-center justify-center rounded-full border text-white" style={glassShineStyle("#16A34A")}>
              <Plus size={14} strokeWidth={2.8} />
            </span>
            Add an offcut
          </DashedBox>
        ) : total === 0 ? (
          <DashedBox color={info.color}>No offcuts yet</DashedBox>
        ) : null}
      </div>
    </StockCard>
  );
}
