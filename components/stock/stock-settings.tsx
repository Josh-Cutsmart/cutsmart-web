"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Boxes, LayoutGrid, Palette, Plus, Printer, ScanLine, Spline, Sprout, X } from "lucide-react";
import { useFloatingNotice } from "@/components/floating-notice";
import { GlassDropdown } from "@/components/glass-dropdown";
import { QtyStepBubble } from "@/components/qty-step-bubble";
import { glassFieldSmClass, GlassSwitch, iconRemoveButtonClass, listRowClass, rowFieldClass, Segmented, SettingsCard, useGlassConfirm } from "@/components/settings-ui";
import { colourHow, StockColourModal } from "@/components/stock/stock-colour";
import { TakeAtDropdown } from "@/components/stock/stock-jobs-tab";
import { CLOSED, openedFrom, type StockModalOpened } from "@/components/stock/stock-modal";
import { itemSticker, StickerPicture } from "@/components/stock/stock-stickers-tab";
import { ColourDot, DashedBox, matchesSearch, mm, PillButton, RoundButton, SearchBox, SECTION_ICONS, TONES } from "@/components/stock/stock-ui";
import { useUndo } from "@/components/undo-bar";
import { projectStatusRowsFrom } from "@/lib/project-actions";
import {
  compareStockCodes,
  guessedSwatch,
  hasSwatch,
  NO_SWATCH,
  sameStockName,
  STOCK_KINDS,
  STOCK_SECTION_INFO,
  STOCK_SECTIONS,
  stockColours,
  type StockItem,
  type StockKind,
  type StockSection,
  type StockSwatch,
} from "@/lib/stock";
import { setStockFields, subscribeStock, type StockData, type StockEdit } from "@/lib/stock-data";
import { fitRacks, layoutRacks, RACK_COLUMNS_MAX, RACK_ROWS_MAX, rackChange, rackName, RACKS_MAX, type StockRack, type StockRacks } from "@/lib/stock-racks";
import { cleanLetters, cleanTapeWidths, codesOffRacks, lettersFor, normalizeStockSettings, type StockScanMode, type StockSettings } from "@/lib/stock-settings";
import { STICKER_SIZES, stickerSizeById } from "@/lib/stock-stickers";

// Company Settings › Stock: what's kept and what its codes are, the edge tape racks, how stock's taken and scanned, what
// something new starts with, the stickers, and what every colour looks like. Each saved as it's changed.

type SetFields = NonNullable<StockEdit["set"]>;
const EMPTY: StockItem[] = [];
const GREY = "#64748B";

// A setting: what it is, and its control at the end of the line. (Settings' own rows keep a wide column for the words: too
// wide for these cards, two to a line.)
function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[var(--glass-border)] py-2.5 first:border-t-0 first:pt-1 last:pb-0">
      <div className="min-w-0 flex-[1_1_150px]">
        <p className="text-[13px] font-semibold" style={{ color: "var(--text-main)" }}>
          {label}
        </p>
        {hint ? (
          <p className="mt-0.5 text-[12px] leading-[1.45]" style={{ color: "var(--text-muted)" }}>
            {hint}
          </p>
        ) : null}
      </div>
      <div className="flex min-w-0 items-center gap-2">{children}</div>
    </div>
  );
}

// A number in the app's bubble, kept within its limits.
function NumberBubble({ value, label, min = 0, max = 9999, disabled, onCommit }: { value: number; label: string; min?: number; max?: number; disabled?: boolean; onCommit: (next: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const now = String(value);
  return (
    <span className="w-14 shrink-0">
      <QtyStepBubble
        value={draft ?? now}
        color={GREY}
        onColor="#FFFFFF"
        mutedColor="var(--text-muted)"
        label={label}
        disabled={disabled}
        onChange={(next) => setDraft(next === now ? null : next)}
        onCommit={(next) => {
          setDraft(null);
          const kept = Math.floor(Math.min(max, Math.max(min, Number(next) || 0)));
          if (kept !== value) onCommit(kept);
        }}
      />
    </span>
  );
}

// A box saved as it's left, only if it's changed (and there's something in it).
function KeptBox({ value, label, unit, number = false, clean = (text) => text, placeholder, disabled, className = glassFieldSmClass, onKeep, keepEmpty = false }: { value: string; label: string; unit?: string; number?: boolean; clean?: (text: string) => string; placeholder?: string; disabled?: boolean; className?: string; onKeep: (next: string) => void; keepEmpty?: boolean }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <span className="relative block min-w-0">
      <input
        className={`${className} ${unit ? "!pr-8" : ""}`}
        aria-label={label}
        disabled={disabled}
        placeholder={placeholder}
        autoComplete="off"
        inputMode={number ? "decimal" : undefined}
        value={typed ?? value}
        onFocus={() => setTyped(value)}
        onChange={(e) => setTyped(number ? e.target.value.replace(/[^0-9.]/g, "") : clean(e.target.value))}
        onBlur={() => {
          const next = (typed ?? value).trim();
          setTyped(null);
          if (next === value || (!next && !keepEmpty) || (number && !(Number.parseFloat(next) > 0))) return;
          onKeep(next);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      {unit ? (
        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
          {unit}
        </span>
      ) : null}
    </span>
  );
}

// The widths tape comes in: each taken off with its X, and any other typed in.
function WidthsEditor({ widths, disabled, onChange }: { widths: string[]; disabled?: boolean; onChange: (next: string[]) => void }) {
  const [text, setText] = useState("");
  const add = () => {
    const next = cleanTapeWidths([...widths, text]);
    setText("");
    if (next.length > widths.length) onChange(next);
  };
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {widths.map((width) => (
        <span key={width} className="inline-flex h-8 items-center gap-1.5 rounded-full border pl-3 pr-1.5 text-[12.5px] font-semibold" style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }}>
          {mm(width)}
          {disabled || widths.length < 2 ? (
            <span className="w-1" />
          ) : (
            <RoundButton color="red" size={18} label={`Remove ${mm(width)}`} onClick={() => onChange(widths.filter((row) => row !== width))}>
              <X size={10} strokeWidth={3} />
            </RoundButton>
          )}
        </span>
      ))}
      {disabled ? null : (
        <span className="inline-flex items-center gap-1.5">
          <input
            className="h-8 w-[88px] rounded-full border bg-transparent px-3 text-[12.5px] font-medium outline-none focus:border-[var(--brand)]"
            style={{ borderColor: "var(--glass-border)", color: "var(--text-main)" }}
            aria-label="Add a width, in mm"
            placeholder="Add mm"
            inputMode="decimal"
            value={text}
            onChange={(e) => setText(e.target.value.replace(/[^\d.]/g, "").slice(0, 5))}
            onBlur={add}
            onKeyDown={(e) => {
              if (e.key === "Enter") add();
            }}
          />
        </span>
      )}
    </span>
  );
}

const listed = (words: string[], most = 3) => (words.length > most ? `${words.slice(0, most).join(", ")} and ${words.length - most} more` : words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : (words[0] ?? ""));

export function StockSettingsPanel({ companyId, companyDoc, canEdit, onSave }: { companyId: string; companyDoc: Record<string, unknown> | null; canEdit: boolean; onSave: (patch: Partial<StockSettings>) => Promise<boolean> }) {
  const settings = useMemo(() => normalizeStockSettings(companyDoc?.stockSettings), [companyDoc?.stockSettings]);
  const statusRows = useMemo(() => projectStatusRowsFrom(companyDoc?.projectStatuses), [companyDoc?.projectStatuses]);
  // What's in the stock: so nothing's lost off a rack, and its colours can be put right here.
  const [stock, setStock] = useState<StockData | null>(null);
  useEffect(() => subscribeStock(companyId, setStock, () => setStock(null)), [companyId]);
  const items = stock?.items ?? EMPTY;
  const notice = useFloatingNotice({ overUndo: true, durationMs: 7000 });
  const confirm = useGlassConfirm();
  const offerUndo = useUndo();
  const kept = (section: StockSection) => !settings.off.includes(section);

  const save = (patch: Partial<StockSettings>) => void onSave(patch);
  const setItems = async (rows: Array<{ item: StockItem; set: SetFields }>) => {
    const ok = await setStockFields(companyId, rows);
    if (!ok) notice.show("Couldn't save that. Check your connection and try again.");
    return ok;
  };
  const putBack = (rows: Array<{ item: StockItem; set: SetFields }>) =>
    setItems(rows.map(({ item, set }) => ({ item, set: Object.fromEntries(Object.keys(set).map((field) => [field, (item as unknown as Record<string, unknown>)[field]])) as SetFields })));

  // ---- Categories ----
  const everything = useMemo(() => [...items, ...(stock?.offcuts ?? [])].map((row) => ({ id: row.id, code: row.code, name: row.name })), [items, stock]);
  const slots = useMemo(() => layoutRacks(settings.racks).spotOf, [settings.racks]);
  const setPlace = (section: StockSection, patch: Partial<{ name: string; letter: string }>) => save({ places: { ...settings.places, [section]: { ...settings.places[section], ...patch } } });
  const noSlots = useMemo(() => new Map<string, unknown>(), []);
  const lettersOf = (section: Exclude<StockSection, "tape">) => lettersFor(section, settings, kept("tape") ? slots : noSlots);
  const setLetters = async (section: Exclude<StockSection, "tape">, letter: string) => {
    const old = lettersOf(section);
    if (kept("tape") && slots.has(`${letter}1`)) {
      notice.show(`${letter} is on your edge tape racks. Use two letters, like ${letter}${letter}.`);
      return;
    }
    const same = STOCK_SECTIONS.find((other) => other !== section && other !== "tape" && lettersOf(other) === letter);
    if (same) {
      notice.show(`${STOCK_SECTION_INFO[same].label} codes start with ${letter} already.`);
      return;
    }
    setPlace(section, { letter });
    // (Offcuts come and go: theirs are left as they are.)
    const mine = items.filter((item) => item.kind === section && new RegExp(`^${old}\\d+$`).test(item.code));
    if (!mine.length) return;
    const rows = mine.map((item) => ({ item, set: { code: `${letter}${item.code.slice(old.length)}` } }));
    const others = new Set(everything.filter((row) => !mine.some((item) => item.id === row.id)).map((row) => row.code));
    if (rows.some((row) => others.has(row.set.code) || slots.has(row.set.code))) {
      notice.show(`New ones will start with ${letter}. The ones you have stay as they are, as some of those codes are in use.`);
      return;
    }
    const all = await confirm.ask({
      title: `Change the codes you have?`,
      message: `${mine[0].code} becomes ${rows[0].set.code}${mine.length > 1 ? `, and so on for all ${mine.length}` : ""}. Their stickers will need printing again.`,
      confirmLabel: "Change them",
      cancelLabel: "Only new ones",
      tone: "brand",
    });
    if (all && (await setItems(rows))) offerUndo(`${STOCK_SECTION_INFO[section].label} codes changed to ${letter}`, () => putBack(rows));
  };
  const toggle = (section: StockSection, on: boolean) => {
    const off = on ? settings.off.filter((row) => row !== section) : [...settings.off, section];
    if (off.length >= STOCK_SECTIONS.length) notice.show("Stock needs at least one of these.");
    else save({ off });
  };

  // ---- New stock ----
  const { starts } = settings;
  const setStart = (patch: Partial<StockSettings["starts"]>) => save({ starts: { ...starts, ...patch } });
  const keepEverywhere = (kind: StockKind) => {
    const rows = items.filter((item) => item.kind === kind && item.min <= 0).map((item) => ({ item, set: { min: starts.keep[kind] } }));
    void setItems(rows).then((ok) => {
      if (ok) offerUndo(`Keep at least ${starts.keep[kind]}${kind === "tape" ? " m" : ""} set on ${rows.length} in ${STOCK_SECTION_INFO[kind].label}`, () => putBack(rows));
    });
  };

  const size = stickerSizeById(settings.stickers.sizeId);
  const sample = items.find((item) => item.kind === "tape") ?? items[0];

  return (
    <div className="grid gap-[18px] max-lg:grid-cols-1 xl:grid-cols-2">
      <SettingsCard title="Categories" icon={Boxes} description="Switch off anything you don't keep count of: it's left out of Stock, and jobs don't ask for it. A code is its letters and a number, like R1. Each kind has its own letters, and none can be the same as a slot on your tape racks.">
        <div className="space-y-1.5">
          <div className="grid grid-cols-[44px_minmax(0,1fr)_minmax(76px,120px)_64px] max-sm:grid-cols-[40px_minmax(0,1fr)_84px_54px] items-center gap-2 px-2 text-[11.5px] font-medium" style={{ color: "var(--text-muted)" }}>
            <span />
            <span />
            <span>Kept in a</span>
            <span>Codes</span>
          </div>
          {STOCK_SECTIONS.map((section) => {
            const info = STOCK_SECTION_INFO[section];
            const Icon = SECTION_ICONS[section];
            const on = kept(section);
            const place = settings.places[section];
            return (
              <div key={section}>
                <div className={`${listRowClass} !grid grid-cols-[44px_minmax(0,1fr)_minmax(76px,120px)_64px] max-sm:grid-cols-[40px_minmax(0,1fr)_84px_54px]`} style={{ opacity: on ? 1 : 0.6 }}>
                  <GlassSwitch size="sm" checked={on} disabled={!canEdit} onChange={(next) => toggle(section, next)} ariaLabel={`Keep ${info.label.toLowerCase()} in Stock`} />
                  <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
                    <Icon size={15} className="shrink-0 max-sm:hidden" style={{ color: info.color }} />
                    <span className="truncate">{info.label}</span>
                  </span>
                  <KeptBox value={place.name} label={`What ${info.label.toLowerCase()} are kept in`} disabled={!canEdit || !on} clean={(text) => text.slice(0, 16)} onKeep={(name) => setPlace(section, { name })} />
                  {section === "tape" ? (
                    <span className="truncate text-center text-[12px] font-medium" style={{ color: "var(--text-muted)" }} title="From the racks below">
                      A1, B1
                    </span>
                  ) : (
                    <KeptBox value={lettersOf(section)} label={`What ${info.label.toLowerCase()} codes start with`} disabled={!canEdit || !on} clean={cleanLetters} onKeep={(letter) => void setLetters(section, letter)} />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </SettingsCard>

      <div className="flex min-w-0 flex-col gap-[18px]">
      <SettingsCard title="Taking and scanning" icon={ScanLine} allowOverflow>
        <Row label="Take a job's stock automatically" hint="When the job gets to this status.">
          <TakeAtDropdown statusRows={statusRows} takeAt={settings.takeAt} disabled={!canEdit} className="h-9 !min-w-[190px]" onChange={(takeAt) => save({ takeAt })} />
        </Row>
        <Row label="A scanned sticker starts on" hint="You can still switch on the phone.">
          <Segmented<StockScanMode>
            value={settings.scanMode}
            disabled={!canEdit}
            tone="brand"
            onChange={(scanMode) => save({ scanMode })}
            options={[
              { value: "take", label: "Take" },
              { value: "add", label: "Add" },
              { value: "count", label: "Count" },
            ]}
          />
        </Row>
      </SettingsCard>

      <SettingsCard title="Stickers" icon={Printer} allowOverflow>
        <Row label="Size">
          <GlassDropdown
            value={size.id}
            options={STICKER_SIZES.map((option) => ({ value: option.id, label: option.name }))}
            onChange={(sizeId) => save({ stickers: { ...settings.stickers, sizeId } })}
            disabled={!canEdit}
            ariaLabel="Sticker size"
            triggerClassName="h-9 min-w-[170px] justify-between rounded-full border px-3.5 text-[13px] font-medium"
            triggerStyle={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }}
          />
        </Row>
        <Row label="Show names" hint="What's kept there, as well as its code.">
          <GlassSwitch checked={settings.stickers.showNames} disabled={!canEdit} onChange={(showNames) => save({ stickers: { ...settings.stickers, showNames } })} ariaLabel="Show names on stickers" />
        </Row>
        {kept("tape") ? (
          <Row label="Combine sizes" hint="One sticker for a slot, with every size of the tape in it. Off, each size has its own.">
            <GlassSwitch checked={settings.stickers.combine} disabled={!canEdit} onChange={(combine) => save({ stickers: { ...settings.stickers, combine } })} ariaLabel="Combine sizes on one sticker" />
          </Row>
        ) : null}
        <div className="pt-1" style={{ maxWidth: size.width < 80 ? 170 : 260 }}>
          <StickerPicture
            sticker={sample ? itemSticker(sample, settings.places[sample.kind].name, items, settings.stickers.combine) : { code: "A1", name: "White", detail: "", foot: `${settings.places.tape.name} A1` }}
            size={size}
            showName={settings.stickers.showNames}
          />
        </div>
      </SettingsCard>
      </div>

      {kept("tape") ? <RacksCard settings={settings} items={items} everything={everything} canEdit={canEdit} onSave={onSave} setItems={setItems} say={notice.show} ask={confirm.ask} /> : null}

      {kept("tape") ? (
        <SettingsCard title="Edge tape" icon={Spline} description="Counted in metres. Each size of a colour has its own line and its own count, in the same slot or another.">
          <Row label="Widths" hint="To pick from when you add edge tape.">
            <WidthsEditor widths={settings.tapeWidths} disabled={!canEdit} onChange={(tapeWidths) => save({ tapeWidths })} />
          </Row>
          <Row label="New tape starts as" hint="Thickness, then width.">
            <span className="w-20">
              <KeptBox value={starts.tapeThickness} label="Edge tape thickness" unit="mm" number disabled={!canEdit} onKeep={(tapeThickness) => setStart({ tapeThickness })} />
            </span>
            <GlassDropdown
              value={starts.tapeWidth}
              options={cleanTapeWidths([...settings.tapeWidths, starts.tapeWidth]).map((width) => ({ value: width, label: mm(width) }))}
              onChange={(tapeWidth) => setStart({ tapeWidth })}
              disabled={!canEdit}
              ariaLabel="Edge tape width"
              triggerClassName="h-8 min-w-[92px] justify-between rounded-[10px] border px-2.5 text-[12.5px] font-medium"
              triggerStyle={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }}
            />
          </Row>
          <Row label="Order in lots of" hint="Rounds up what To order asks for. You can still type any amount.">
            <span className="w-20">
              <KeptBox value={String(settings.tapeLot)} label="Order edge tape in lots of" unit="m" number disabled={!canEdit} onKeep={(next) => save({ tapeLot: Math.max(1, Math.round(Number.parseFloat(next))) })} />
            </span>
          </Row>
          <Row label="− and + go by">
            <Segmented
              value={String(settings.tapeStep)}
              disabled={!canEdit}
              tone="brand"
              onChange={(next) => save({ tapeStep: Number(next) as StockSettings["tapeStep"] })}
              options={[
                { value: "1", label: "1 m" },
                { value: "5", label: "5 m" },
                { value: "10", label: "10 m" },
              ]}
            />
          </Row>
        </SettingsCard>
      ) : null}

      <SettingsCard title="New stock" icon={Sprout} description="What something you add starts with. You can change any of it on the item.">
        {STOCK_KINDS.filter(kept).map((kind) => {
          const none = items.filter((item) => item.kind === kind && item.min <= 0).length;
          return (
            <Row key={kind} label={`Keep at least: ${STOCK_SECTION_INFO[kind].label.toLowerCase()}${kind === "tape" ? " (m)" : ""}`}>
              {canEdit && none && starts.keep[kind] > 0 ? (
                <PillButton size="sm" onClick={() => keepEverywhere(kind)}>
                  Set it on the {none} with none
                </PillButton>
              ) : null}
              <NumberBubble value={starts.keep[kind]} label={`Keep at least, ${STOCK_SECTION_INFO[kind].label}`} disabled={!canEdit} onCommit={(n) => setStart({ keep: { ...starts.keep, [kind]: n } })} />
            </Row>
          );
        })}
        {kept("boards") ? (
          <Row label="Board thickness">
            <span className="w-24">
              <KeptBox value={starts.boardThickness} label="Board thickness" unit="mm" number disabled={!canEdit} onKeep={(boardThickness) => setStart({ boardThickness })} />
            </span>
          </Row>
        ) : null}
      </SettingsCard>

      {kept("boards") || kept("tape") ? <ColoursCard companyId={companyId} items={items} canEdit={canEdit} setItems={setItems} onChanged={(text, rows) => offerUndo(text, () => putBack(rows))} /> : null}
      {notice.element}
      {confirm.element}
    </div>
  );
}

// ---- The edge tape racks ----

type RacksProps = {
  settings: StockSettings;
  items: StockItem[];
  everything: ReadonlyArray<{ id: string; code: string; name: string }>;
  canEdit: boolean;
  onSave: (patch: Partial<StockSettings>) => Promise<boolean>;
  setItems: (rows: Array<{ item: StockItem; set: SetFields }>) => Promise<boolean>;
  say: (text: string) => void;
  ask: ReturnType<typeof useGlassConfirm>["ask"];
};

function RacksCard({ settings, items, everything, canEdit, onSave, setItems, say, ask }: RacksProps) {
  const offerUndo = useUndo();
  const { racks: saved } = settings;
  const tapes = useMemo(() => items.filter((item) => item.kind === "tape"), [items]);
  const racks = useMemo(() => fitRacks(saved, tapes.map((item) => item.code)), [saved, tapes]);
  const layout = useMemo(() => layoutRacks(racks), [racks]);
  const colourOf = useMemo(() => stockColours(items), [items]);
  const byCode = new Map(tapes.map((item) => [item.code, item]));

  // The tapes stay in the same places, whatever that makes their codes. (Anything else that had one of the new slots' codes
  // is given one of its own.)
  const change = async (next: StockRacks, what = "Racks changed") => {
    const off = codesOffRacks(items, everything.map((row) => row.code), settings, next);
    const offCode = new Map(off.map(({ item, code }) => [item.id, code]));
    const { moves, lost, taken } = rackChange(racks, next, tapes, everything.map((row) => ({ ...row, code: offCode.get(row.id) ?? row.code })));
    if (lost.length) {
      say(`There's tape there: ${listed(Array.from(new Set(lost.map((item) => `${item.code} ${item.name}`))))}. Move it first.`);
      return;
    }
    if (taken.length) {
      say(`${taken[0].item.name} would be ${taken[0].code}, but that's ${taken[0].by || "something else"}'s code. Change that one first.`);
      return;
    }
    const all = [...moves, ...off.map(({ item, code }) => ({ item, from: item.code, to: code }))];
    const rows = all.map(({ item, to }) => ({ item, set: { code: to } }));
    if (all.length) {
      const ok = await ask({
        title: all.length === 1 ? "Change 1 code?" : `Change ${all.length} codes?`,
        message: `${listed(Array.from(new Set(all.map((move) => `${move.from} becomes ${move.to}`))))}. Everything stays where it is, but the stickers will need printing again.`,
        confirmLabel: "Change them",
        tone: "brand",
      });
      if (!ok || !(await setItems(rows))) return;
    }
    if (!(await onSave({ racks: next }))) return;
    offerUndo(what, async () => {
      await setItems(all.map(({ item, from }) => ({ item, set: { code: from } })));
      return onSave({ racks: saved });
    });
  };
  const setRack = (id: string, patch: Partial<StockRack>, what?: string) => change({ ...racks, list: racks.list.map((rack) => (rack.id === id ? { ...rack, ...patch } : rack)) }, what);
  const setCount = (count: number) => {
    const last = racks.list[racks.list.length - 1];
    const more = Array.from({ length: Math.max(0, count - racks.list.length) }, (_, index): StockRack => ({ id: `rack${Date.now().toString(36)}${index}`, name: "", rows: last.rows, columns: last.columns }));
    void change({ ...racks, list: [...racks.list, ...more].slice(0, count) }, count > racks.list.length ? "Rack added" : "Rack removed");
  };
  // (What a second rack's first slot would be called, each way.)
  const second = (next: StockRacks["next"]) => {
    const two = racks.list.length > 1 ? racks : { ...racks, list: [...racks.list, { ...racks.list[0], id: "second" }] };
    return layoutRacks({ ...two, next }).racks[1].codes[0][0];
  };
  const labelled = (label: string, control: ReactNode) => (
    <span className="inline-flex items-center gap-1.5 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
      {label}
      {control}
    </span>
  );

  return (
    <SettingsCard title="Edge tape racks" icon={LayoutGrid} className="xl:col-span-2" description="Set these up as your racks are in the factory. A tape's code is its slot, so A1 is in slot A1.">
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2.5">
        {labelled("Racks", <NumberBubble value={racks.list.length} label="How many racks" min={1} max={RACKS_MAX} disabled={!canEdit} onCommit={setCount} />)}
        {labelled(
          "Letters go",
          <Segmented
            size="sm"
            tone="brand"
            value={racks.letters}
            disabled={!canEdit}
            onChange={(letters) => void change({ ...racks, letters }, "Slot codes changed")}
            options={[
              { value: "down", label: "Down the side" },
              { value: "across", label: "Along the top" },
            ]}
          />,
        )}
        {racks.list.length > 1
          ? labelled(
              "Second rack starts at",
              <Segmented
                size="sm"
                tone="brand"
                value={racks.next}
                disabled={!canEdit}
                onChange={(next) => void change({ ...racks, next }, "Slot codes changed")}
                options={[
                  { value: "letters", label: second("letters") },
                  { value: "number", label: second("number") },
                ]}
              />,
            )
          : null}
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(420px, 100%), 1fr))" }}>
        {layout.racks.map(({ rack, index, name, codes }) => {
          const full = codes.flat().filter((code) => byCode.has(code)).length;
          return (
            <section key={rack.id} aria-label={name} className="min-w-0 rounded-[14px] border p-2.5" style={{ borderColor: "var(--glass-border)", backgroundColor: "color-mix(in srgb, var(--panel-bg) 55%, transparent)" }}>
              <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-[90px] flex-1">
                  <KeptBox className={`${rowFieldClass} !font-semibold`} value={rack.name} placeholder={rackName({ name: "" }, index)} label={`${name}'s name`} disabled={!canEdit} keepEmpty clean={(text) => text.slice(0, 30)} onKeep={(next) => void setRack(rack.id, { name: next }, "Rack renamed")} />
                </span>
                {labelled("Down", <NumberBubble value={rack.rows} label={`${name}, rows down`} min={1} max={RACK_ROWS_MAX} disabled={!canEdit} onCommit={(rows) => void setRack(rack.id, { rows })} />)}
                {labelled("Across", <NumberBubble value={rack.columns} label={`${name}, slots across`} min={1} max={RACK_COLUMNS_MAX} disabled={!canEdit} onCommit={(columns) => void setRack(rack.id, { columns })} />)}
                {canEdit && racks.list.length > 1 ? (
                  <button type="button" title={`Remove ${name}`} aria-label={`Remove ${name}`} className={iconRemoveButtonClass} onClick={() => void change({ ...racks, list: racks.list.filter((row) => row.id !== rack.id) }, `${name} removed`)}>
                    <X size={15} />
                  </button>
                ) : null}
              </div>
              <div className="glass-scroll max-h-[300px] overflow-auto pb-1">
                <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${rack.columns}, minmax(30px, 1fr))` }}>
                  {codes.flat().map((code) => {
                    const item = byCode.get(code);
                    return (
                      <span
                        key={code}
                        title={item ? `${code} ${item.name}` : `${code}, empty`}
                        className="relative flex h-[26px] items-center justify-center overflow-hidden rounded-[6px] border pb-[5px] text-[10.5px] font-semibold"
                        style={{ borderColor: "color-mix(in srgb, var(--text-main) 14%, transparent)", borderStyle: item ? "solid" : "dashed", backgroundColor: item ? "var(--panel-bg)" : "transparent", color: item ? "var(--text-main)" : "var(--text-muted)" }}
                      >
                        {code}
                        {item ? <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[6px] border-t" style={{ background: colourOf(item).fill, borderColor: "rgba(15,23,42,0.2)" }} /> : null}
                      </span>
                    );
                  })}
                </div>
              </div>
              <p className="mt-1 px-0.5 text-[12px]" style={{ color: "var(--text-muted)" }}>
                {codes[0][0]} to {codes[codes.length - 1][rack.columns - 1]}, {full} of {rack.rows * rack.columns} full
              </p>
            </section>
          );
        })}
        {canEdit && racks.list.length < RACKS_MAX ? (
          <DashedBox color={STOCK_SECTION_INFO.tape.color} className="min-h-[44px]" onClick={() => setCount(racks.list.length + 1)}>
            <Plus size={15} />
            Add a rack
          </DashedBox>
        ) : null}
      </div>
    </SettingsCard>
  );
}

// ---- Colours ----

function ColoursCard({ companyId, items, canEdit, setItems, onChanged }: { companyId: string; items: StockItem[]; canEdit: boolean; setItems: RacksProps["setItems"]; onChanged: (text: string, rows: Array<{ item: StockItem; set: SetFields }>) => void }) {
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<"all" | "guess">("all");
  const [open, setOpen] = useState<{ opened: StockModalOpened; name: string }>({ opened: CLOSED, name: "" });
  const colourOf = useMemo(() => stockColours(items), [items]);
  // Each colour once, whatever boards and tapes are in it.
  const rows = useMemo(() => {
    const out: Array<{ name: string; items: StockItem[] }> = [];
    for (const item of items) {
      if (item.kind !== "boards" && item.kind !== "tape") continue;
      const row = out.find((one) => sameStockName(one.name, item.name));
      if (row) row.items.push(item);
      else out.push({ name: item.name, items: [item] });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);
  const guesses = rows.filter((row) => colourOf({ name: row.name }).how === "guess").length;
  const shown = rows.filter((row) => (only === "all" || colourOf({ name: row.name }).how === "guess") && matchesSearch(query, row.name, ...row.items.map((item) => item.code)));
  const editing = rows.find((row) => sameStockName(row.name, open.name));
  const ownOf = (row: (typeof rows)[number] | undefined): StockSwatch => row?.items.find(hasSwatch) ?? NO_SWATCH;
  const lookOf = (row: (typeof rows)[number]) => {
    const from = row.items.find(hasSwatch);
    return from ? colourOf(from) : colourOf({ name: row.name });
  };
  const pick = async (row: (typeof rows)[number], next: StockSwatch) => {
    const changes = row.items.map((item) => ({ item, set: { swatch: next.swatch, swatchImage: next.swatchImage } }));
    if (await setItems(changes)) onChanged(`${row.name}'s colour changed`, changes);
  };
  return (
    <SettingsCard
      title="Colours"
      icon={Palette}
      className="xl:col-span-2"
      description="Every board and edge tape colour in your stock. Click one to change it with a photo, a hex code or a usual look."
    >
      {rows.length ? (
        <>
          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            <SearchBox value={query} onChange={setQuery} placeholder="Search colours" className="w-full max-w-[280px]" />
            <Segmented
              size="sm"
              tone="brand"
              value={only}
              onChange={setOnly}
              options={[
                { value: "all", label: `All ${rows.length}` },
                { value: "guess", label: `Not set ${guesses}` },
              ]}
            />
          </div>
          <div className="grid gap-1.5" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(200px, 100%), 1fr))" }}>
            {shown.map((row) => {
              const colour = lookOf(row);
              return (
                <button
                  key={row.name}
                  type="button"
                  disabled={!canEdit}
                  onClick={(e) => setOpen({ opened: openedFrom(e.currentTarget), name: row.name })}
                  title={row.items.map((item) => item.code).sort(compareStockCodes).join(", ")}
                  className={`${listRowClass} min-w-0 text-left enabled:hover:brightness-95`}
                >
                  <ColourDot fill={colour.fill} size={28} />
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
                      {row.name}
                    </span>
                    {colourHow(colour) ? (
                      <span className="block truncate text-[11.5px]" style={{ color: TONES.ok }}>
                        {colourHow(colour)}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
          {shown.length ? null : <DashedBox>{query.trim() ? `No colour called "${query.trim()}"` : "They're all set"}</DashedBox>}
        </>
      ) : (
        <DashedBox>No boards or edge tape in your stock yet</DashedBox>
      )}
      {editing ? (
        <StockColourModal
          key={editing.name}
          companyId={companyId}
          name={editing.name}
          own={ownOf(editing)}
          colour={lookOf(editing)}
          guess={{ fill: guessedSwatch(editing.name), how: "guess", from: null }}
          opened={open.opened}
          onClose={() => setOpen((prev) => ({ ...prev, opened: { ...prev.opened, open: false } }))}
          onPick={(next) => void pick(editing, next)}
        />
      ) : null}
    </SettingsCard>
  );
}
