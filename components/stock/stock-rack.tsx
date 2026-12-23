"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Settings2 } from "lucide-react";
import { DragGhostLayer, useDragGhost } from "@/lib/use-drag-ghost";
import { haptic } from "@/lib/haptics";
import { STOCK_SECTION_INFO, stockSizeKey, type StockItem } from "@/lib/stock";
import type { StockEdit } from "@/lib/stock-data";
import { canShareSlot } from "@/lib/stock-slots";
import { swallowNextClick } from "@/lib/swallow-dismiss-click";
import { called, CodeTile, inJobUnits, itemSize, litClass, lookOf, mm, StockCard, Tag, useStockPage } from "@/components/stock/stock-ui";
import styles from "@/components/stock/stock.module.css";

// Stock › Edge tape › Rack: the racks as they stand in the factory (Company Settings › Stock has how many, and their sizes).
// A slot's tape — every size of it that's there — is dragged to another slot to move it: its code goes with it. Onto the same
// colour in other sizes, they share the slot; onto anything else, the two swap. Where there are a few sizes, one's dragged out
// by its own line, to an empty slot or in with its colour. By mouse, or on a touch screen held first.

export const RACK_SETTINGS_HREF = "/company-settings?section=stock&card=Edge%20tape%20racks";

const MOUSE_SLOP_PX = 6;
const TOUCH_SLOP_PX = 10;
const HOLD_MS = 320;
// (This near an edge of the rack, or the screen, it scrolls that way — this fast at most, a frame.)
const EDGE_PX = 56;
const CRAWL_PX = 12;

// (One size's line, in a slot with a few: what the drag's picture lifts from, and lands on.)
const sizeCard = (id: string) => `size-${id}`;

// What's picked up: all that's in a slot, or just one size of it (its item's id).
type Carried = { from: string; only: string };

// Picking it up and carrying it: `canGo` says whether it can go to a slot, `onDrop` that it has — and says what it's landed on
// there (its data-board-card-id).
function useSlotDrag({ canGo, onDrop }: { canGo: (carried: Carried, to: string) => boolean; onDrop: (carried: Carried, to: string) => string }) {
  const ghost = useDragGhost();
  const [drag, setDrag] = useState<(Carried & { over: string }) | null>(null);
  const stopRef = useRef<() => void>(() => {});
  useEffect(() => () => stopRef.current(), []);
  // Held: the page stays still under it, and its side menus shut. (Listened for all along on what the racks are in, as a phone
  // has to know before it's touched that it might not be a scroll.)
  const heldRef = useRef(false);
  const areaRef = useCallback((area: HTMLElement | null) => {
    if (!area) return;
    const onTouchMove = (move: TouchEvent) => {
      if (!heldRef.current) return;
      move.preventDefault();
      move.stopPropagation();
    };
    area.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => area.removeEventListener("touchmove", onTouchMove);
  }, []);

  const press = (carried: Carried, name: string, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const el = event.currentTarget;
    const { pointerId, clientX: startX, clientY: startY } = event;
    const byTouch = event.pointerType !== "mouse";
    const scroller = el.closest<HTMLElement>("[data-rack-scroll]");
    let x = startX;
    let y = startY;
    let lifted = false;
    let over = "";
    let landed = carried.only ? sizeCard(carried.only) : carried.from;
    let frame = 0;
    let hold = 0;

    const look = () => {
      const code = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-rack-slot]")?.dataset.rackSlot ?? "";
      const next = code && canGo(carried, code) ? code : "";
      if (next === over) return;
      over = next;
      setDrag({ ...carried, over });
    };
    const crawl = () => {
      const pull = (at: number, from: number, to: number) => (at < from + EDGE_PX ? -Math.min(1, (from + EDGE_PX - at) / EDGE_PX) : at > to - EDGE_PX ? Math.min(1, (at - to + EDGE_PX) / EDGE_PX) : 0);
      const box = scroller?.getBoundingClientRect();
      if (scroller && box) scroller.scrollLeft += pull(x, Math.max(0, box.left), Math.min(window.innerWidth, box.right)) * CRAWL_PX;
      const down = pull(y, 0, window.innerHeight) * CRAWL_PX;
      if (down) (document.querySelector("main") ?? document.scrollingElement)?.scrollBy(0, down);
      look();
      frame = requestAnimationFrame(crawl);
    };
    const lift = () => {
      lifted = true;
      heldRef.current = true;
      if (byTouch) haptic("hold");
      ghost.spawn({ clientX: x, clientY: y }, el.id, { label: name, color: STOCK_SECTION_INFO.tape.color });
      setDrag({ ...carried, over: "" });
      frame = requestAnimationFrame(crawl);
    };
    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== pointerId) return;
      x = move.clientX;
      y = move.clientY;
      if (!lifted) {
        const far = Math.hypot(x - startX, y - startY);
        // (Moved before it's been held: it's a scroll.)
        if (byTouch ? far > TOUCH_SLOP_PX : false) stop();
        else if (!byTouch && far > MOUSE_SLOP_PX) lift();
        if (!lifted) return;
      }
      ghost.trackPointer(x, y);
    };
    const onMenu = (menu: Event) => {
      if (!lifted && !byTouch) return;
      menu.preventDefault();
      menu.stopPropagation();
    };
    const onKey = (key: KeyboardEvent) => {
      if (key.key === "Escape") stop();
    };
    const stop = () => {
      window.clearTimeout(hold);
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", stop);
      window.removeEventListener("keydown", onKey);
      el.removeEventListener("contextmenu", onMenu, true);
      stopRef.current = () => {};
      if (!lifted) return;
      lifted = false;
      heldRef.current = false;
      ghost.end(landed);
      setDrag(null);
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      const to = over;
      if (lifted) {
        swallowNextClick();
        if (to) {
          haptic("land");
          landed = onDrop(carried, to);
        }
      }
      stop();
    };
    stopRef.current();
    stopRef.current = stop;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", stop);
    window.addEventListener("keydown", onKey);
    if (byTouch) hold = window.setTimeout(lift, HOLD_MS);
    el.addEventListener("contextmenu", onMenu, true);
  };
  return { ghost, drag, press, areaRef };
}

export function TapeRacks({ found, controls }: { found: Set<string> | null; controls: ReactNode }) {
  const page = useStockPage();
  const { rackLayout, looks, canEdit, colourOf, usedCodes, items } = page;
  const info = page.info("tape");
  const tapes = items.filter((item) => item.kind === "tape");
  // (Just dropped: there straight away, until it's come back saved.)
  const [dropped, setDropped] = useState<{ items: StockItem[]; codes: Record<string, string> } | null>(null);
  const codeOf = (item: StockItem) => (dropped?.items === items ? (dropped.codes[item.id] ?? item.code) : item.code);
  const bySlot = new Map<string, StockItem[]>();
  for (const item of tapes) bySlot.set(codeOf(item), [...(bySlot.get(codeOf(item)) ?? []), item]);
  // (Tape kept somewhere that isn't a slot on a rack.)
  const elsewhere = Array.from(bySlot.keys()).filter((code) => !rackLayout.spotOf.has(code));
  const carriedOf = ({ from, only }: Carried) => (bySlot.get(from) ?? []).filter((item) => !only || item.id === only);
  const shares = (carried: Carried, to: string) => carriedOf(carried).every((item) => (bySlot.get(to) ?? []).every((other) => canShareSlot(item, other)));

  const { ghost, drag, press, areaRef } = useSlotDrag({
    // (One size can't swap with another colour: that'd be left in with its other sizes.)
    canGo: (carried, to) => to !== carried.from && (bySlot.has(to) ? !carried.only || shares(carried, to) : !usedCodes.has(to)),
    onDrop: (carried, to) => {
      const { from } = carried;
      const going = carriedOf(carried);
      const there = bySlot.get(to) ?? [];
      if (!going.length) return from;
      const swapped = there.length && !shares(carried, to) ? there : [];
      const move = (item: StockItem, was: string, code: string): StockEdit => ({ item, set: { code }, log: { what: "moved", why: `${was} to ${code}` } });
      setDropped({ items, codes: Object.fromEntries([...going.map((item) => [item.id, to]), ...swapped.map((item) => [item.id, from])]) });
      page.save(
        [...going.map((item) => move(item, from, to)), ...swapped.map((item) => move(item, to, from))],
        swapped.length ? `${going[0].name} and ${swapped[0].name} swapped, ${from} and ${to}` : `${going.length > 1 ? going[0].name : called(going[0])} moved from ${from} to ${to}`,
      );
      return there.length && carried.only ? sizeCard(carried.only) : to;
    },
  });

  const slot = (code: string) => {
    const there = bySlot.get(code) ?? [];
    const item = there[0];
    const over = drag?.over === code;
    if (!item) {
      // (A slot whose code something else in the stock has.)
      const other = usedCodes.has(code) ? items.find((row) => row.code === code && row.kind !== "tape") : undefined;
      const offcut = usedCodes.has(code) && !other ? page.offcuts.find((row) => row.code === code) : undefined;
      if (other || offcut) {
        // (Opened, to give it another code.)
        const what = page.info(other?.kind ?? "offcuts").label;
        return (
          <div key={code} data-rack-slot={code} className="min-w-0">
            <button
              type="button"
              disabled={!other}
              onClick={(e) => other && page.openItem(other.id, e.currentTarget)}
              title={`${(other ?? offcut)?.name} has the code ${code}. Change its code to use this slot`}
              className={`${styles.slot} ${styles.slotEmpty} ${styles.slotTaken} ${found ? styles.slotDim : ""}`}
            >
              <span>
                {code} is in {what}
              </span>
              <span className="w-full truncate text-center text-[11px] font-medium">{(other ?? offcut)?.name}</span>
            </button>
          </div>
        );
      }
      return (
        <div key={code} data-rack-slot={code} className="min-w-0">
          <button
            type="button"
            disabled={!canEdit}
            onClick={(e) => page.openAdd("tape", e.currentTarget, { code })}
            title={canEdit ? `Put a tape in ${code}` : undefined}
            className={`${styles.slot} ${styles.slotEmpty} ${found ? styles.slotDim : ""} ${over ? styles.slotOver : ""}`}
          >
            {over ? "Move here" : code}
          </button>
        </div>
      );
    }
    const isShort = (row: StockItem) => lookOf(looks, row).short;
    const isLow = (row: StockItem) => lookOf(looks, row).low || Boolean(row.lowBy);
    const state = found ? (there.some((row) => found.has(row.id)) ? styles.slotFound : styles.slotDim) : there.some(isShort) ? styles.slotShort : there.some(isLow) ? styles.slotLow : "";
    const look = `${styles.slot} ${canEdit ? styles.slotGrab : ""} ${state} ${drag?.from === code && !drag.only ? styles.slotLifted : ""} ${over ? styles.slotOver : ""}`;
    const onOver = drag && over ? (shares(drag, code) ? "Add here" : "Swap") : "";
    if (there.length > 1) {
      // A few sizes of it: a line each. (Its thickness too, where they aren't all the same.)
      const thick = new Set(there.map((row) => stockSizeKey(row.tapeThickness))).size > 1;
      return (
        <div key={code} data-rack-slot={code} data-board-card-id={code} className="min-w-0">
          <div id={`rack-slot-${code}`} className={`${look} gap-1`} onPointerDown={canEdit ? (e) => (e.target as Element).closest("[data-stock-row]") || press({ from: code, only: "" }, item.name, e) : undefined}>
            <span className="flex w-full min-w-0 items-center gap-1.5" title={canEdit ? `Drag to move all of ${code}` : undefined}>
              <CodeTile code={code} size="sm" />
              <span className={styles.reel} style={{ width: 18, height: 18, background: colourOf(item).fill }} />
              <span className="min-w-0 truncate text-[11.5px] font-medium" style={{ color: onOver ? "var(--brand-strong)" : "var(--text-main)" }}>
                {onOver || item.name}
              </span>
            </span>
            <span className="flex w-full flex-col">
              {there.map((row) => (
                <span key={row.id} data-board-card-id={sizeCard(row.id)} className="flex w-full">
                  <button
                    id={`rack-size-${row.id}`}
                    type="button"
                    data-stock-row={row.id}
                    title={canEdit ? `${called(row)}. Drag to move just this size` : called(row)}
                    onClick={(e) => page.openItem(row.id, e.currentTarget)}
                    onContextMenu={(e) => page.openMenu(row, e)}
                    onPointerDown={canEdit ? (e) => press({ from: code, only: row.id }, called(row), e) : undefined}
                    className={`${styles.slotSize} ${canEdit ? styles.slotGrab : ""} ${found && !found.has(row.id) ? styles.slotDim : ""} ${drag?.only === row.id ? styles.slotLifted : ""} ${litClass(page, row.id)}`}
                  >
                    {/* (Its colour: only on what's carried.) */}
                    <span className={styles.slotSizeName}>
                      <span className={styles.reel} style={{ width: 18, height: 18, background: colourOf(row).fill }} />
                      <span className="min-w-0 truncate">{row.name}</span>
                    </span>
                    <span className="min-w-0 truncate" style={{ color: "var(--text-muted)" }}>
                      {thick ? itemSize(row).replace(/ mm$/, "") : row.tapeWidth ? mm(row.tapeWidth) : itemSize(row)}
                    </span>
                    <span className="shrink-0 font-semibold" style={{ color: isShort(row) ? "var(--danger-strong)" : "var(--text-main)" }}>
                      {inJobUnits(row, row.qty)}
                    </span>
                  </button>
                </span>
              ))}
            </span>
          </div>
        </div>
      );
    }
    return (
      <div key={code} data-rack-slot={code} data-board-card-id={code} className="min-w-0">
        <button
          id={`rack-slot-${code}`}
          type="button"
          data-stock-row={item.id}
          onClick={(e) => page.openItem(item.id, e.currentTarget)}
          onContextMenu={(e) => page.openMenu(item, e)}
          onPointerDown={canEdit ? (e) => press({ from: code, only: "" }, item.name, e) : undefined}
          title={called(item)}
          className={`${look} ${litClass(page, item.id)}`}
        >
          <span className="flex w-full items-center justify-between gap-1">
            <CodeTile code={code} size="sm" />
            <span className="truncate text-[12px] font-semibold" style={{ color: over ? "var(--brand-strong)" : "var(--text-main)" }}>
              {onOver || inJobUnits(item, item.qty)}
            </span>
          </span>
          <span className="flex w-full min-w-0 items-center gap-1.5">
            <span className={styles.reel} style={{ width: 22, height: 22, background: colourOf(item).fill }} />
            <span className="min-w-0 text-left leading-[1.2]">
              <span className="block truncate text-[11.5px] font-medium" style={{ color: "var(--text-main)" }}>
                {item.name}
              </span>
              <span className="block truncate text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                {item.tapeWidth ? mm(item.tapeWidth) : ""}
              </span>
            </span>
          </span>
        </button>
      </div>
    );
  };

  const { racks } = rackLayout;
  return (
    <StockCard
      color={info.color}
      title={racks.length > 1 ? "Edge tape racks" : racks[0]?.rack.name || "Edge tape rack"}
      count={`${bySlot.size - elsewhere.length} of ${rackLayout.spotOf.size}`}
      action={
        <>
          <Tag tone="low">Low</Tag>
          <Tag tone="short">
            Short<span className="max-sm:hidden">&nbsp;for a job</span>
          </Tag>
          {page.canSetUp ? (
            <Link href={RACK_SETTINGS_HREF} title="Rack settings" aria-label="Rack settings" className="glass-shine glass-shine-neutral inline-flex h-[26px] w-[26px] items-center justify-center rounded-full border transition hover:brightness-95" style={{ color: "var(--text-main)" }}>
              <Settings2 size={14} />
            </Link>
          ) : null}
          {controls}
        </>
      }
      bodyClassName="p-2.5"
    >
      <div ref={areaRef} className="flex flex-wrap gap-x-4 gap-y-3">
        {racks.map(({ rack, name, codes }) => (
          <section key={rack.id} aria-label={name} className="min-w-0" style={{ flex: `1 1 min(100%, ${rack.columns * 92}px)` }}>
            {racks.length > 1 ? (
              <h3 className="mb-1.5 flex items-baseline gap-2 px-0.5 text-[12.5px] font-semibold" style={{ color: "var(--text-main)" }}>
                <span className="min-w-0 truncate">{name}</span>
                <span className="shrink-0 font-normal" style={{ color: "var(--text-muted)" }}>
                  {codes[0][0]} to {codes[codes.length - 1][rack.columns - 1]}
                </span>
              </h3>
            ) : null}
            <div data-rack-scroll className="glass-scroll -m-1 overflow-x-auto p-1">
              <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${rack.columns}, minmax(84px, 1fr))` }}>
                {codes.flat().map(slot)}
              </div>
            </div>
          </section>
        ))}
        {elsewhere.length ? (
          <section aria-label="Kept somewhere else" className="w-full">
            <h3 className="mb-1.5 px-0.5 text-[12.5px] font-semibold" style={{ color: "var(--text-main)" }}>
              Kept somewhere else
            </h3>
            <div className="grid gap-1.5" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))" }}>
              {elsewhere.map(slot)}
            </div>
          </section>
        ) : null}
      </div>
      <DragGhostLayer controller={ghost} />
    </StockCard>
  );
}
