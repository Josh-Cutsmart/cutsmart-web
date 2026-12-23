"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Copy, Minus, MoveRight, Plus, Printer, ShoppingCart, Trash2, Truck } from "lucide-react";
import { GlassDropdown } from "@/components/glass-dropdown";
import { glassFieldClass, glassFieldSmClass } from "@/components/settings-ui";
import { useUndo } from "@/components/undo-bar";
import {
  normalizeStockCode,
  splitStockCode,
  sameStockName,
  STOCK_CHANGE_LABELS,
  stockAmount,
  stockColours,
  stockSizeKey,
  stockUnits,
  type StockChange,
  type StockItem,
} from "@/lib/stock";
import { addStockItems, removeStockItem, subscribeStockHistory, type StockEdit } from "@/lib/stock-data";
import { stickerSizeById } from "@/lib/stock-stickers";
import { StockModal, type StockModalOpened } from "@/components/stock/stock-modal";
import { cleanTapeWidths } from "@/lib/stock-settings";
import { colourHow, StockColourButton } from "@/components/stock/stock-colour";
import { arriveEdit, toOrderEdit } from "@/components/stock/stock-order-tab";
import { itemsAt } from "@/lib/stock-slots";
import { itemSticker, StickerPicture } from "@/components/stock/stock-stickers-tab";
import { Avatar, BigNumber, called, CodeBox, codeProblem, CodeTile, inJobUnits, itemDetail, itemSize, lookOf, mm, Panel, PillButton, RoundButton, shortText, stateOf, StockBubble, Swatch, Tag, takenBy, TONES, useStockPage, whenText } from "@/components/stock/stock-ui";
import { needAmount } from "@/lib/stock";

// One thing in stock: how many there are (metres, for tape), the jobs it's for, its latest
// changes, its sticker, and everything about it to change.

export function StockItemModal({ item, opened, moving, onMoving, onClose }: { item: StockItem | null; opened: StockModalOpened; moving: boolean; onMoving: (on: boolean) => void; onClose: () => void }) {
  const page = useStockPage();
  if (!item) return null;
  const state = stateOf(item, lookOf(page.looks, item));
  return (
    <StockModal
      opened={opened}
      onClose={onClose}
      label={item.name}
      width={820}
      title={
        <span className="flex min-w-0 items-center gap-2.5 normal-case tracking-normal">
          <CodeTile code={item.code} />
          <Swatch item={item} />
          <span className="min-w-0 truncate text-[15px] font-semibold">{item.name}</span>
          {item.kind === "tape" ? <span className="shrink-0 text-[13px] font-medium" style={{ color: "var(--text-muted)" }}>{itemSize(item)}</span> : null}
        </span>
      }
      headerExtra={state ? <Tag tone={state.tone}>{state.text}</Tag> : null}
    >
      <ItemBody key={item.id} item={item} moving={moving} onMoving={onMoving} onClose={onClose} />
    </StockModal>
  );
}

const Heading = ({ children }: { children: ReactNode }) => (
  <h3 className="mb-2 text-[13px] font-semibold" style={{ color: "var(--text-main)" }}>
    {children}
  </h3>
);
const Small = ({ children }: { children: ReactNode }) => (
  <span className="text-[12px]" style={{ color: "var(--text-muted)" }}>
    {children}
  </span>
);

function ItemBody({ item, moving, onMoving, onClose }: { item: StockItem; moving: boolean; onMoving: (on: boolean) => void; onClose: () => void }) {
  const page = useStockPage();
  const offerUndo = useUndo();
  const { canEdit, companyId, actor } = page;
  const look = lookOf(page.looks, item);
  const info = page.info(item.kind);
  const { tapeStep, stickers } = page.settings;
  const isTape = item.kind === "tape";
  const units = stockUnits(item);
  const by1 = isTape ? tapeStep : 1;

  const step = (by: number) => {
    // (A number still being typed is kept first.)
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    const real = by < 0 ? -Math.min(-by, item.qty) : by;
    page.changeAmount(item, real);
  };
  // (How many there are, typed in.)
  const setQty = (next: number) => {
    const by = Math.round((next - item.qty) * 1000) / 1000;
    page.changeAmount(item, by, true);
  };
  const moveTo = (code: string) => {
    onMoving(false);
    page.save([{ item, set: { code }, log: { what: "moved", why: `${item.code} to ${code}` } }], `${called(item)} moved from ${item.code} to ${code}`);
    page.light(item.id);
  };
  const remove = () => {
    page.endSession();
    onClose();
    void removeStockItem(companyId, actor, item).then((ok) => {
      if (!ok) page.say("Couldn't remove it — try again");
    });
    offerUndo(`${called(item)} removed from stock`, () => addStockItems(companyId, actor, [item], "Put back"));
  };
  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(item.orderCode);
      page.say(`Copied ${item.orderCode}`);
    } catch {
      page.say("Couldn't copy that — try again");
    }
  };
  const onList = page.toOrder.some((row) => row.id === item.id);

  const figure = (label: string, value: ReactNode, color?: string) => (
    <Panel className="!px-3 !py-2.5">
      <Small>{label}</Small>
      <div className="mt-0.5 flex h-8 items-center text-[17px] font-semibold" style={{ color: color ?? "var(--text-main)" }}>
        {value}
      </div>
    </Panel>
  );

  return (
    // (Its latest changes fill what's left under the first column, down to the bottom; on a phone they're last.)
    <div className="grid items-start gap-x-3.5 gap-y-3 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] md:grid-rows-[auto_minmax(170px,1fr)]">
      <div className="min-w-0 space-y-3">
        <Panel className="space-y-3">
          <div className="flex items-center justify-center gap-5">
            {canEdit ? (
              <RoundButton color="red" size={40} label={`${by1} less`} disabled={item.qty <= 0} onClick={() => step(-by1)}>
                <Minus size={19} strokeWidth={2.6} />
              </RoundButton>
            ) : null}
            <span className="min-w-[110px] text-center">
              <BigNumber value={item.qty} label={isTape ? "Metres in stock" : "How many in stock"} disabled={!canEdit} className="block h-[46px] w-[128px] text-[42px] leading-[46px] tracking-[-1px]" onKeep={setQty} />
              <Small>{isTape ? "metres" : units.one ? (item.qty > 1 ? units.many : units.one) : "in stock"}</Small>
            </span>
            {canEdit ? (
              <RoundButton color="green" size={40} label={`${by1} more`} onClick={() => step(by1)}>
                <Plus size={19} strokeWidth={2.6} />
              </RoundButton>
            ) : null}
          </div>
          {item.onTheWay > 0 && canEdit ? (
            <PillButton color={TONES.way} icon={<Truck size={15} />} className="w-full" onClick={() => page.save([arriveEdit(item)], `${called(item)} put away`)}>
              Put away the {stockAmount(item, item.onTheWay)} that came
            </PillButton>
          ) : null}
        </Panel>
        <div className="grid grid-cols-3 gap-2.5">
          {figure("For jobs", look.need > 0.001 ? inJobUnits(item, look.need) : "0")}
          {figure("Left after", look.short ? `−${shortText(item, look)}` : inJobUnits(item, Math.max(0, look.free)), look.short ? "var(--danger-strong)" : undefined)}
          {figure(
            isTape ? "Keep at least (m)" : "Keep at least",
            <span className="-ml-1 w-16">
              <StockBubble
                kind={item.kind}
                color="#64748B"
                value={item.min}
                label="Keep at least"
                onCommit={(min) => page.changeDetails(item, { min, orderSkip: null }, `Keep at least ${stockAmount(item, min)}`, "min")}
              />
            </span>,
          )}
        </div>
        <Panel>
          <Heading>Jobs that need it</Heading>
          {look.jobs.length ? (
            look.jobs.map((job) => (
              <div key={job.projectId} className="flex items-center gap-2.5 py-1 text-[13px]" style={{ color: "var(--text-main)" }}>
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: job.color }} />
                <Link href={`/projects/${job.projectId}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
                  {job.name}
                </Link>
                <span className="font-semibold">{needAmount(item.kind, job.left)}</span>
              </div>
            ))
          ) : (
            <Small>None right now</Small>
          )}
        </Panel>
      </div>

      <div className="min-w-0 space-y-3 md:col-start-2 md:row-span-2 md:row-start-1">
        {moving && isTape ? (
          <Panel>
            <Heading>Pick a {info.place.toLowerCase()}</Heading>
            {page.rackLayout.racks.map(({ rack, name, codes }, index, racks) => (
            <div key={rack.id} className="glass-scroll overflow-x-auto pb-1">
              {racks.length > 1 ? (
                <p className="mb-1 text-[12px]" style={{ color: "var(--text-muted)" }}>
                  {name}
                </p>
              ) : null}
              <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${rack.columns}, minmax(30px, 1fr))` }}>
                {codes.flat().map((code) => {
                  const mine = code === item.code;
                  // (Its own colour's slot, in another size: they can share it.)
                  const full = mine ? "" : takenBy(page, code, item);
                  return (
                    <button
                      key={code}
                      type="button"
                      disabled={Boolean(full) || mine}
                      title={full ? `${code} has ${full}` : undefined}
                      onClick={() => moveTo(code)}
                      className="h-7 rounded-[7px] border text-[11.5px] font-semibold transition enabled:hover:border-[var(--brand)] enabled:hover:text-[var(--brand-strong)]"
                      style={mine ? { backgroundColor: "#111111", color: "#FFFFFF", borderColor: "#111111" } : { borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", opacity: full ? 0.35 : 1 }}
                    >
                      {code}
                    </button>
                  );
                })}
              </div>
            </div>
            ))}
          </Panel>
        ) : null}
        <StickerPicture sticker={itemSticker(item, info.place, page.items, stickers.combine)} size={stickerSizeById(stickers.sizeId)} showName={stickers.showNames} />
        <div className="flex gap-2">
          <PillButton
            icon={<Printer size={15} />}
            className="flex-1"
            onClick={() => {
              onClose();
              page.printStickers([item.id]);
            }}
          >
            Print sticker
          </PillButton>
          {isTape && canEdit ? (
            <PillButton icon={<MoveRight size={15} />} className="flex-1" on={moving} onClick={() => onMoving(!moving)}>
              Move {info.place.toLowerCase()}
            </PillButton>
          ) : null}
        </div>
        {canEdit ? (
          onList ? (
            <Tag tone="low" className="!h-9 w-full">
              On the order list
            </Tag>
          ) : (
            <PillButton color="var(--brand)" icon={<ShoppingCart size={15} />} className="w-full" onClick={() => page.save([toOrderEdit(item, actor.name)], `${called(item)} added to the order list`)}>
              Add to order list
            </PillButton>
          )
        ) : null}
        <Panel className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Heading>Details</Heading>
            {item.orderCode ? (
              <button type="button" onClick={() => void copyCode()} title="Copy its order code" className="mb-2 inline-flex min-w-0 items-center gap-1.5 text-[13px] font-semibold hover:underline" style={{ color: "var(--brand-strong)" }}>
                <span className="min-w-0 truncate">{item.orderCode}</span>
                <Copy size={13} className="shrink-0" />
              </button>
            ) : null}
          </div>
          <ItemFields item={item} onClose={onClose} />
          {itemDetail(item) || !canEdit ? null : <Small>{info.label}</Small>}
          {canEdit ? (
            <div className="flex justify-end pt-1">
              <button type="button" onClick={remove} className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold transition hover:bg-[var(--danger-soft)]" style={{ color: "var(--danger-strong)" }}>
                <Trash2 size={13} />
                Remove from stock
              </button>
            </div>
          ) : null}
        </Panel>
      </div>

      <LatestChanges item={item} />
    </div>
  );
}

// What's happened to it, newest first: in its own scroll, older ones coming as it's scrolled down to.
const CHANGES_AT_A_TIME = 15;
function LatestChanges({ item }: { item: StockItem }) {
  const { companyId } = useStockPage();
  const [count, setCount] = useState(CHANGES_AT_A_TIME);
  const [changes, setChanges] = useState<StockChange[] | null>(null);
  useEffect(() => subscribeStockHistory(companyId, { itemId: item.id, count }, setChanges, () => setChanges((prev) => prev ?? [])), [companyId, item.id, count]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const more = changes !== null && changes.length >= count;
  useEffect(() => {
    const end = endRef.current;
    if (!more || !end) return;
    const watch = new IntersectionObserver((seen) => {
      if (seen.some((row) => row.isIntersecting)) setCount(count + CHANGES_AT_A_TIME);
    }, { root: listRef.current, rootMargin: "80px" });
    watch.observe(end);
    return () => watch.disconnect();
  }, [more, count]);
  return (
    <section
      aria-label="Latest changes"
      className="relative flex min-w-0 flex-col self-stretch overflow-hidden rounded-[16px] border max-md:max-h-[300px] md:col-start-1 md:row-start-2"
      style={{ borderColor: "var(--glass-border)", backgroundColor: "color-mix(in srgb, var(--panel-bg) 82%, transparent)" }}
    >
      <h3 className="shrink-0 px-3.5 pb-1.5 pt-3 text-[13px] font-semibold" style={{ color: "var(--text-main)" }}>
        Latest changes
      </h3>
      {/* (On a desktop it takes the room there is, rather than making the pop-up any taller.) */}
      <div className="relative min-h-0 flex-1 max-md:flex max-md:flex-col">
        <div ref={listRef} tabIndex={0} aria-label="Latest changes, scrolls" className="glass-scroll overflow-y-auto overscroll-contain px-3.5 pb-2.5 outline-none max-md:min-h-0 md:absolute md:inset-0">
          {changes?.length ? (
            changes.map((change) => (
              <div key={change.id} className="flex items-center gap-2.5 py-1 text-[13px]" style={{ color: "var(--text-main)" }}>
                <Avatar name={change.who} color={change.whoColor} size={24} />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {STOCK_CHANGE_LABELS[change.what]}
                  {change.by ? ` ${change.what === "counted" ? (change.by > 0 ? "+" : "−") : ""}${inJobUnits(item, Math.abs(change.by))}` : ""} <Small>{change.why}</Small>
                </span>
                <Small>{whenText(change.atMs)}</Small>
              </div>
            ))
          ) : (
            <Small>{changes ? "Nothing yet" : "Loading…"}</Small>
          )}
          {more ? <div ref={endRef} className="h-px" /> : null}
        </div>
      </div>
    </section>
  );
}

type TextField = "code" | "name" | "thickness" | "finish" | "sheetSize" | "tapeThickness" | "tapeWidth" | "brand" | "pack" | "supplier" | "orderCode" | "notes";
export const FIELDS_OF: Record<StockItem["kind"], Array<{ field: TextField; label: string; number?: boolean; placeholder?: string }>> = {
  boards: [
    { field: "thickness", label: "Thickness (mm)", number: true },
    { field: "finish", label: "Finish" },
    { field: "sheetSize", label: "Sheet size", placeholder: "2440 x 1220" },
  ],
  tape: [
    { field: "tapeThickness", label: "Thickness (mm)", number: true },
    { field: "tapeWidth", label: "Width (mm)", number: true },
  ],
  hardware: [],
  misc: [
    { field: "pack", label: "Comes in", placeholder: "Box of 500" },
    { field: "brand", label: "Brand" },
  ],
};

export const NOTES_CLASS = `${glassFieldClass} glass-scroll !h-auto min-h-[62px] resize-y py-2 leading-[1.4]`;
export const FROM_SETTINGS = "From Company Settings › Hardware";

// Each saved as it's left, only if it's changed.
function ItemFields({ item, onClose }: { item: StockItem; onClose: () => void }) {
  const page = useStockPage();
  const info = page.info(item.kind);
  const [typing, setTyping] = useState<{ field: TextField; text: string } | null>(null);
  const savedOf = (field: TextField) => String(item[field] ?? "");
  const change = (set: NonNullable<StockEdit["set"]>, label: string) => page.changeDetails(item, set, label);
  // (Not to a size that's in its slot already.)
  const resize = (set: NonNullable<StockEdit["set"]>, label: string) => {
    const problem = item.kind === "tape" ? codeProblem(page, item.code, { ...item, ...set }) : "";
    if (problem) page.say(problem);
    else change(set, label);
  };
  const leave = (field: TextField, label: string) => {
    if (!typing || typing.field !== field) return;
    const text = typing.text.trim();
    setTyping(null);
    if (text === savedOf(field)) return;
    if (field === "code") {
      const code = normalizeStockCode(text);
      if (!splitStockCode(code).number || code === item.code) return;
      const problem = codeProblem(page, code, item);
      if (problem) {
        page.say(problem);
        return;
      }
      page.save([{ item, set: { code }, log: { what: "moved", why: `${item.code} to ${code}` } }], `${called(item)} moved from ${item.code} to ${code}`);
      return;
    }
    if (field === "name" && !text) return;
    // (A slot has one colour of tape: its other sizes there are called the same.)
    if (field === "name" && item.kind === "tape") {
      itemsAt(page.items, item.code).forEach((row) => page.changeDetails(row, { name: text }, label));
      return;
    }
    resize({ [field]: text }, label);
  };
  const rows: Array<{ field: TextField; label: string; number?: boolean; placeholder?: string }> = [
    { field: "code", label: info.place },
    { field: "name", label: item.kind === "boards" || item.kind === "tape" ? "Colour" : "Name" },
    ...FIELDS_OF[item.kind],
    { field: "supplier", label: "Supplier" },
    { field: "orderCode", label: "Order code" },
  ];
  // (Hardware that's in Company Settings: its order code's changed there.)
  const known = item.kind === "hardware" && page.hardwareFor(item) !== null;
  const colour = page.colourOf(item);
  const ownWidth = cleanTapeWidths([item.tapeWidth])[0] ?? "";
  // Another width of the same colour: the first it isn't in stock in, so thick.
  const otherWidth = () => {
    const have = cleanTapeWidths(page.items.filter((row) => row.kind === "tape" && sameStockName(row.name, item.name) && stockSizeKey(row.tapeThickness) === stockSizeKey(item.tapeThickness)).map((row) => row.tapeWidth));
    return page.settings.tapeWidths.find((width) => !have.includes(width)) ?? "";
  };
  return (
    <div className="space-y-1.5">
      {rows.map(({ field, label, number, placeholder }) =>
        field === "tapeWidth" ? (
          <div key={field} className="grid grid-cols-[112px_minmax(0,1fr)] items-center gap-2 text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
            Width
            <GlassDropdown
              value={ownWidth}
              options={cleanTapeWidths([...page.settings.tapeWidths, ownWidth]).map((width) => ({ value: width, label: mm(width) }))}
              onChange={(tapeWidth) => {
                if (tapeWidth !== ownWidth) resize({ tapeWidth }, "Width");
              }}
              disabled={!page.canEdit}
              placeholder="–"
              ariaLabel="Width"
              triggerClassName="h-8 w-full justify-between rounded-[10px] border px-2.5 text-[12.5px] font-medium"
              triggerStyle={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }}
            />
          </div>
        ) : (
        <label key={field} className="grid grid-cols-[112px_minmax(0,1fr)] items-center gap-2 text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
          {label}
          {field === "code" && item.kind !== "tape" ? (
            <CodeBox
              className={glassFieldSmClass}
              inset={10}
              code={typing?.field === field ? typing.text : item.code}
              disabled={!page.canEdit}
              onFocus={() => setTyping({ field, text: item.code })}
              onChange={(text) => setTyping({ field, text })}
              onBlur={() => leave(field, label)}
              onEnter={() => (document.activeElement as HTMLElement | null)?.blur()}
            />
          ) : (
            <input
              className={glassFieldSmClass}
              disabled={!page.canEdit || (field === "orderCode" && known)}
              title={field === "orderCode" && known ? FROM_SETTINGS : undefined}
              inputMode={number ? "decimal" : undefined}
              placeholder={placeholder ?? "–"}
              value={typing?.field === field ? typing.text : savedOf(field)}
              onFocus={() => setTyping({ field, text: savedOf(field) })}
              onChange={(e) => setTyping({ field, text: field === "code" ? normalizeStockCode(e.target.value) : e.target.value })}
              onBlur={() => leave(field, label)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
          )}
        </label>
        ),
      )}
      {item.kind === "hardware" ? (
        <label className="block space-y-1.5 pt-1 text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
          Notes
          <textarea
            className={NOTES_CLASS}
            rows={3}
            disabled={!page.canEdit}
            placeholder="–"
            value={typing?.field === "notes" ? typing.text : item.notes}
            onFocus={() => setTyping({ field: "notes", text: item.notes })}
            onChange={(e) => setTyping({ field: "notes", text: e.target.value })}
            onBlur={() => leave("notes", "Notes")}
          />
        </label>
      ) : null}
      {item.kind === "boards" || item.kind === "tape" ? (
        <div className="grid grid-cols-[112px_minmax(0,1fr)] items-center gap-2 text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
          Colour sample
          <span className="flex min-w-0 items-center gap-2">
            <StockColourButton
              size={52}
              companyId={page.companyId}
              name={item.name}
              own={item}
              colour={colour}
              guess={stockColours(page.items.filter((row) => row.id !== item.id))({ name: item.name })}
              disabled={!page.canEdit}
              onPick={({ swatch, swatchImage }) => change({ swatch, swatchImage }, "Colour sample")}
            />
            <Small>{colourHow(colour)}</Small>
          </span>
        </div>
      ) : null}
      {item.kind === "tape" && page.canEdit ? (
        <PillButton
          size="sm"
          icon={<Plus size={13} />}
          onClick={(e) => {
            const from = e.currentTarget;
            onClose();
            page.openAdd("tape", from, { name: item.name, tapeThickness: item.tapeThickness, tapeWidth: otherWidth(), supplier: item.supplier });
          }}
        >
          Add another size
        </PillButton>
      ) : null}
    </div>
  );
}
