"use client";

import { createContext, useContext, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Boxes, DoorOpen, Layers, PackageOpen, Puzzle, Scissors, Search, X, type LucideIcon } from "lucide-react";
import { QtyStepBubble } from "@/components/qty-step-bubble";
import { activeDate, activeLength } from "@/lib/company-formats";
import { glassShineStyle } from "@/lib/glass-shine";
import {
  splitStockCode,
  STOCK_CODE_MAX,
  STOCK_SECTION_INFO,
  stockNumber,
  type StockItem,
  type StockKind,
  type StockLook,
  type StockOffcut,
  type StockSection,
} from "@/lib/stock";
import type { StockActor, StockEdit } from "@/lib/stock-data";
import { inTheWay, type SlotItem } from "@/lib/stock-slots";
import { lookOf, type StockState } from "@/lib/use-stock";
import styles from "@/components/stock/stock.module.css";

// The Stock page's shared pieces: what every tab and pop-up on it needs, and how a code, a colour, a state and a quantity
// look on all of them.

export type StockTabKey = "stock" | "order" | "jobs" | "count" | "stickers" | "history";

export type StockPage = StockState & {
  companyId: string;
  actor: StockActor;
  // stock.edit: anything can be changed. Without it, it's all there to look at.
  canEdit: boolean;
  // Company Settings is theirs to open (the racks and the rest of how Stock's set up are there).
  canSetUp: boolean;
  itemById: (id: string) => StockItem | null;
  // Saves changes — with a message, an Undo bar for them.
  save: (edits: StockEdit[], message?: string) => void;
  // ...in a pop-up: how many there are, or its other fields. Saved straight away, but in the history they're one line, added
  // up, as the pop-up's closed (lib/stock-session.ts) — or now, with endSession.
  changeAmount: (item: StockItem, by: number, typed?: boolean) => void;
  changeDetails: (item: StockItem, set: NonNullable<StockEdit["set"]>, text: string, key?: string) => void;
  endSession: () => void;
  say: (text: string) => void;
  openItem: (id: string, source: HTMLElement | null, options?: { move?: boolean }) => void;
  openAdd: (section: StockSection, source: HTMLElement | null, prefill?: StockPrefill) => void;
  openFill: (kind: StockKind, source: HTMLElement | null) => void;
  openMenu: (item: StockItem, event: ReactMouseEvent<HTMLElement>) => void;
  // To the Stickers tab, with just these ticked.
  printStickers: (ids: string[]) => void;
  // The line that's just been scanned, added or moved (`beat`: again, when it's the same one twice).
  lit: { ids: readonly string[]; beat: number };
  light: (...ids: string[]) => void;
};
export type StockPrefill = Partial<Omit<StockItem, "id" | "kind">>;

const PageContext = createContext<StockPage | null>(null);
export const StockPageProvider = PageContext.Provider;
export function useStockPage(): StockPage {
  const page = useContext(PageContext);
  if (!page) throw new Error("Stock's pieces only work on the Stock page");
  return page;
}

export const SECTION_ICONS: Record<StockSection, LucideIcon> = {
  boards: Layers,
  tape: PackageOpen,
  hardware: DoorOpen,
  misc: Puzzle,
  offcuts: Scissors,
};
export const STOCK_ICON = Boxes;
export const STOCK_COLOR = "#0F766E";

// ---- What a line says ----

export const TONES = { short: "#DC2626", low: "#D08700", way: "#7C6CF0", ok: "#16A34A", grey: "#64748B" } as const;
export type StockTone = keyof typeof TONES;

export function Tag({ tone, children, className = "", style }: { tone: StockTone; children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <span className={`${styles.tag} ${className}`} style={{ ...style, ["--tone" as string]: TONES[tone] }}>
      <span className="min-w-0 truncate">{children}</span>
    </span>
  );
}

// How much there isn't of it, as jobs count it ("12 m", "2").
export const shortText = (item: StockItem, look: StockLook) =>
  item.kind === "tape" ? `${Math.ceil(-look.free - 0.001)} m` : stockNumber(Math.max(-look.free, 0));
// An amount of it as jobs count it: metres of tape, or just how many.
export const inJobUnits = (item: StockItem, amount: number) => (item.kind === "tape" ? `${stockNumber(amount)} m` : stockNumber(amount));

export function stateOf(item: StockItem, look: StockLook): { tone: StockTone; text: string } | null {
  if (item.onTheWay > 0) return { tone: "way", text: `${inJobUnits(item, item.onTheWay)} on the way` };
  if (look.short) return { tone: "short", text: `Short ${shortText(item, look)}` };
  if (look.low || item.lowBy) return { tone: "low", text: "Low" };
  return null;
}

export const mm = (value: string) => activeLength(value, { withUnit: true }) || value;
// "18 mm", "1 × 22 mm" — and all of it, for under its name.
export function itemSize(item: Pick<StockItem, "kind" | "thickness" | "tapeThickness" | "tapeWidth" | "pack" | "supplier">): string {
  if (item.kind === "boards") return item.thickness ? mm(item.thickness) : "";
  if (item.kind === "tape") {
    const [thick, wide] = [item.tapeThickness, item.tapeWidth].map((value) => activeLength(value, { withUnit: false }) || value);
    return thick && wide ? `${thick} × ${mm(item.tapeWidth)}` : wide ? mm(item.tapeWidth) : thick ? mm(item.tapeThickness) : "";
  }
  return item.kind === "hardware" ? item.supplier : item.pack;
}
export function sheetText(size: string): string {
  const sides = size.replace(/,/g, "").match(/\d+(?:\.\d+)?/g) ?? [];
  if (sides.length < 2) return size;
  return `${activeLength(sides[0], { withUnit: false }) || sides[0]} × ${activeLength(sides[1], { withUnit: false }) || sides[1]}`;
}
export function itemDetail(item: StockItem): string {
  const parts =
    item.kind === "boards" ? [itemSize(item), item.finish, item.sheetSize ? sheetText(item.sheetSize) : ""] : item.kind === "tape" || item.kind === "hardware" ? [itemSize(item)] : [item.brand, item.pack];
  return parts.filter(Boolean).join(" · ");
}
// What it's called when it's talked about: tape with its size, as there can be a few of one colour.
export const called = (item: StockItem) => (item.kind === "tape" ? [item.name, itemSize(item)].filter(Boolean).join(" ") : item.name);
// What's stopping something being kept at a code: what's there already ("" for nothing — or other sizes of the same tape).
export function takenBy(page: Pick<StockPage, "items" | "offcuts">, code: string, item: SlotItem): string {
  const other = inTheWay(page.items, code, item);
  return other ? called(other) : page.offcuts.some((offcut) => offcut.code === code) ? "an offcut" : "";
}
// (A slot on the racks is only ever edge tape's.)
export const isTapeSlot = (page: Pick<StockPage, "settings" | "rackLayout">, code: string) => !page.settings.off.includes("tape") && page.rackLayout.spotOf.has(code);
// Why it can't have a code ("": it can).
export function codeProblem(page: Pick<StockPage, "items" | "offcuts" | "settings" | "rackLayout">, code: string, item: SlotItem): string {
  if (item.kind !== "tape" && isTapeSlot(page, code)) return `${code} is a slot on your edge tape rack`;
  const there = takenBy(page, code, item);
  return there ? `${code} already has ${there} in it` : "";
}
export const offcutSize = (offcut: StockOffcut) =>
  `${activeLength(offcut.lengthMm, { withUnit: false })} × ${activeLength(offcut.widthMm, { withUnit: false })}`;
export const offcutDetail = (offcut: StockOffcut) => [offcut.thickness ? mm(offcut.thickness) : "", offcut.finish].filter(Boolean).join(" · ");

export const matchesSearch = (query: string, ...values: string[]) => {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const text = values.join(" ").toLowerCase();
  return words.every((word) => text.includes(word));
};
export const itemMatches = (item: StockItem, query: string) =>
  !query.trim() || item.code.toLowerCase() === query.trim().toLowerCase() || matchesSearch(query, item.code, item.name, itemDetail(item), item.orderCode, item.supplier, item.notes);

export function whenText(atMs: number): string {
  const date = new Date(atMs);
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", hour12: true }).format(date).toLowerCase().replace(/\s+/g, "");
  const day = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((day(new Date()) - day(date)) / 86_400_000);
  if (days <= 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  return activeDate(date);
}

// ---- Small pieces ----

export function CodeTile({ code, size = "md" }: { code: string; size?: "sm" | "md" | "lg" }) {
  const shape = size === "lg" ? "h-10 min-w-[46px] rounded-[10px] px-2.5 text-[19px]" : size === "sm" ? "h-5 min-w-[28px] rounded-[5px] px-1.5 text-[11.5px]" : "h-6 min-w-[34px] rounded-[6px] px-1.5 text-[13px]";
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center font-bold ${shape}`}
      style={{ backgroundColor: "#111111", color: "#FFFFFF", fontFamily: "Arial, Helvetica, sans-serif", boxShadow: "0 0 0 1px rgba(255,255,255,0.18)" }}
    >
      {code}
    </span>
  );
}

// A code that's being typed: just its number, after its category's letters. (Slots are different: any slot can be typed.)
export function CodeBox({ code, className, inset, bad, disabled, onChange, onFocus, onBlur, onEnter }: { code: string; className: string; inset: number; bad?: boolean; disabled?: boolean; onChange: (code: string) => void; onFocus?: () => void; onBlur?: () => void; onEnter?: () => void }) {
  const { letters, number } = splitStockCode(code);
  return (
    <span className="relative block min-w-0">
      <span
        key={letters}
        ref={(el) => {
          el?.parentElement?.style.setProperty("--letters", `${el.offsetWidth}px`);
        }}
        className="pointer-events-none absolute top-1/2 z-[1] -translate-y-1/2"
        style={{ left: inset + 1, color: "var(--text-muted)", opacity: disabled ? 0.6 : 1 }}
      >
        {letters}
      </span>
      <input
        className={className}
        style={{ paddingLeft: `calc(var(--letters, 22px) + ${inset + 1}px)`, ...(bad ? { borderColor: "var(--danger)" } : null) }}
        value={number}
        disabled={disabled}
        inputMode="numeric"
        autoComplete="off"
        onFocus={onFocus}
        onChange={(e) => onChange(`${letters}${e.target.value.replace(/\D/g, "").replace(/^0+/, "").slice(0, Math.max(0, STOCK_CODE_MAX - letters.length))}`)}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key === "Enter") onEnter?.();
        }}
      />
    </span>
  );
}

export function ColourDot({ fill, size = 18 }: { fill: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 rounded-full border"
      style={{ width: size, height: size, background: fill, borderColor: "rgba(15,23,42,0.24)", boxShadow: "0 0 0 1px rgba(255,255,255,0.14), inset 0 1px 2px rgba(255,255,255,0.5)" }}
    />
  );
}
// Its colour (a board's or a tape's) — nothing for hardware.
export function Swatch({ item, size = 18 }: { item: { name: string; kind?: StockKind; swatch?: string; swatchImage?: string }; size?: number }) {
  const { colourOf } = useStockPage();
  if (item.kind === "hardware" || item.kind === "misc") return null;
  return <ColourDot fill={colourOf(item).fill} size={size} />;
}

export function Avatar({ name, color, size = 28 }: { name: string; color: string; size?: number }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?";
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white" title={name} style={{ width: size, height: size, fontSize: Math.round(size * 0.39), backgroundColor: color || "#64748B" }}>
      {initials}
    </span>
  );
}

// A container, as Production › Hardware's: the glass, washed in its colour, under a title bar — but slimmer, as is
// everything on this page, so as much as can be is on the screen at once.
export function StockCard({ color, title, count, action, children, className = "", bodyClassName = "p-2" }: { color: string; title: ReactNode; count?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <section className={`glass-shine glass-shine-soft min-w-0 overflow-clip rounded-[16px] border ${className}`} style={glassShineStyle(color)}>
      <div className={`${styles.head} flex min-h-[38px] flex-wrap items-center gap-x-2 gap-y-1.5 px-3.5 py-[3px]`}>
        <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color, boxShadow: `0 0 0 3px color-mix(in srgb, ${color} 22%, transparent)` }} />
        <h2 className="min-w-0 truncate text-[12.5px] font-medium uppercase tracking-[0.6px]" style={{ color: "var(--text-main)" }}>
          {title}
        </h2>
        {count !== undefined ? (
          <span className="text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
            {count}
          </span>
        ) : null}
        {action ? <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1.5">{action}</div> : null}
      </div>
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

// A plain container inside one (or in a pop-up).
export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-[16px] border p-3.5 ${className}`} style={{ borderColor: "var(--glass-border)", backgroundColor: "color-mix(in srgb, var(--panel-bg) 82%, transparent)" }}>
      {children}
    </div>
  );
}

type ButtonProps = {
  children?: ReactNode;
  icon?: ReactNode;
  // Its colour (glass, with white words) — none: plain.
  color?: string;
  on?: boolean;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  className?: string;
  size?: "md" | "sm" | "lg";
  onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void;
};
export function PillButton({ children, icon, color, on = false, disabled, title, ariaLabel, className = "", size = "md", onClick }: ButtonProps) {
  const shape = size === "lg" ? "h-12 px-5 text-[15px] gap-2" : size === "sm" ? "h-[26px] px-2.5 text-[11.5px] gap-1" : "h-8 px-3.5 text-[12.5px] gap-1.5";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      aria-pressed={on || undefined}
      className={`glass-shine inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full border font-semibold transition hover:brightness-95 disabled:opacity-45 ${shape} ${color ? "text-white" : "glass-shine-neutral"} ${className}`}
      style={color ? glassShineStyle(color) : { color: on ? "var(--brand-strong)" : "var(--text-main)", ...(on ? { boxShadow: "inset 0 0 0 1.5px var(--brand)" } : {}) }}
    >
      {icon}
      {children}
    </button>
  );
}

// A round − or + (or an X), red and green as the cutlist's are.
export function RoundButton({ color, size = 24, onClick, label, disabled, children }: { color: "red" | "green"; size?: number; onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void; label: string; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="glass-shine inline-flex shrink-0 items-center justify-center rounded-full border text-white transition hover:brightness-95 active:scale-95 disabled:opacity-45"
      style={glassShineStyle(color === "red" ? "var(--danger)" : "#16A34A", { width: size, height: size })}
    >
      {children}
    </button>
  );
}

export function SearchBox({ value, onChange, placeholder, className = "" }: { value: string; onChange: (value: string) => void; placeholder: string; className?: string }) {
  return (
    <span className={`relative min-w-0 ${className}`}>
      <Search size={14} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2" style={{ color: "var(--text-muted)" }} />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="cs-own-fill h-8 w-full rounded-full border pl-9 pr-9 text-[12.5px] font-medium outline-none transition-colors focus:border-[var(--brand)]"
        style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)", ["--field-bg" as string]: "var(--panel-bg)", ["--field-border" as string]: "var(--glass-border)" }}
      />
      {value ? (
        <button type="button" onClick={() => onChange("")} aria-label="Clear the search" className="absolute right-2 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full hover:brightness-90" style={{ color: "var(--text-muted)" }}>
          <X size={13} />
        </button>
      ) : null}
    </span>
  );
}

// The categories, each with how many are in it (or how many match).
export function SectionPicker<T extends StockSection>({ sections, value, countOf, onChange }: { sections: readonly T[]; value: T; countOf?: (section: T) => number; onChange: (section: T) => void }) {
  return (
    <div
      role="tablist"
      aria-label="Category"
      className="hide-scrollbar flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full border p-[2px]"
      style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)" }}
    >
      {sections.map((section) => {
        const info = STOCK_SECTION_INFO[section];
        const Icon: LucideIcon = SECTION_ICONS[section];
        const on = section === value;
        return (
          <button
            key={section}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(section)}
            className={`inline-flex h-[26px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12.5px] font-medium transition ${on ? "glass-shine" : "hover:bg-[color-mix(in_srgb,var(--text-main)_6%,transparent)]"}`}
            style={on ? glassShineStyle(info.color, { color: info.onColor }) : { color: "var(--text-main)", border: "1px solid transparent" }}
          >
            <Icon size={14} />
            {info.label}
            {countOf ? (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10.5px] font-semibold" style={{ backgroundColor: "color-mix(in srgb, currentColor 14%, transparent)" }}>
                {countOf(section)}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

// A dashed place to add something — or that says there's nothing.
export function DashedBox({ children, color = "#64748B", onClick, className = "" }: { children: ReactNode; color?: string; onClick?: (event: ReactMouseEvent<HTMLButtonElement>) => void; className?: string }) {
  const box = `flex min-h-[38px] w-full items-center justify-center gap-2 rounded-[12px] border-2 border-dashed px-3 py-1.5 text-center text-[13px] font-medium ${className}`;
  const style = { borderColor: `color-mix(in srgb, ${color} 42%, var(--panel-bg))`, color: "var(--text-main)" };
  return onClick ? (
    <button type="button" onClick={onClick} className={`${box} transition hover:brightness-95`} style={style}>
      {children}
    </button>
  ) : (
    <div className={box} style={style}>
      {children}
    </div>
  );
}

// The big number between − and +: typed over as well. `onType`: told as it's typed. `onKeep`: as it's left, if it's changed.
export function BigNumber({ value, label, disabled, className = "", onType, onKeep }: { value: number; label: string; disabled?: boolean; className?: string; onType?: (next: number) => void; onKeep?: (next: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const putBackRef = useRef(false);
  const now = stockNumber(value);
  // (Typed, then changed with − or +: what it is now.)
  const shown = text !== null && (!onType || (Number(text) || 0) === value) ? text : now;
  return (
    <input
      inputMode="numeric"
      autoComplete="off"
      aria-label={label}
      disabled={disabled}
      value={shown}
      onFocus={(e) => {
        setText(now);
        e.currentTarget.select();
      }}
      onChange={(e) => {
        const next = e.target.value.replace(/\D+/g, "").slice(0, 5);
        setText(next);
        onType?.(Number(next) || 0);
      }}
      onBlur={() => {
        const next = text;
        setText(null);
        if (!putBackRef.current && next !== null && next !== now) onKeep?.(Number(next) || 0);
        putBackRef.current = false;
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") {
          e.stopPropagation();
          putBackRef.current = true;
          e.currentTarget.blur();
        }
      }}
      className={`rounded-[14px] bg-transparent p-0 text-center font-semibold outline-none focus:shadow-[0_0_0_2px_var(--brand)] ${className}`}
      style={{ color: "var(--text-main)" }}
    />
  );
}

// A quantity in Production › Hardware's bubble (components/qty-step-bubble.tsx), as this is counted. Told the new amount as
// it's left, only if it's changed.
export function StockBubble({ kind, value, label, color, onColor, blank = false, onCommit }: { kind: StockKind; value: number; label: string; color?: string; onColor?: string; blank?: boolean; onCommit: (next: number) => void }) {
  const { canEdit, settings } = useStockPage();
  const info = STOCK_SECTION_INFO[kind];
  // (Blank: nothing typed yet — none is something to type.)
  const now = blank ? "" : stockNumber(value);
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <QtyStepBubble
      value={draft ?? now}
      color={color ?? info.color}
      onColor={onColor ?? (color ? "#FFFFFF" : info.onColor)}
      mutedColor="var(--text-muted)"
      label={label}
      disabled={!canEdit}
      stepBy={kind === "tape" ? settings.tapeStep : 1}
      shownAs={draft === null ? (blank ? "–" : stockNumber(value)) : undefined}
      onChange={(next) => setDraft(next === now ? null : next)}
      onCommit={(next) => {
        setDraft(null);
        if (next !== now) onCommit(Math.max(0, Math.floor(Number(next) || 0)));
      }}
    />
  );
}

// An item's code, colour and name, as a line starts.
export function ItemName({ item, detail = false, muted }: { item: StockItem; detail?: boolean; muted?: string }) {
  const more = muted ?? (detail ? itemDetail(item) : "");
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Swatch item={item} />
      <span className="min-w-0 truncate text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
        {item.name}
        {more ? (
          <span className="font-normal" style={{ color: "var(--text-muted)" }}>
            {" "}
            {more}
          </span>
        ) : null}
      </span>
    </span>
  );
}

// (Two of the same, so the same line lit twice plays it again.)
export const litClass = (page: Pick<StockPage, "lit">, id: string) => (page.lit.ids.includes(id) && page.lit.beat ? (page.lit.beat % 2 ? styles.litA : styles.litB) : "");
export { lookOf };
