"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Settings2 } from "lucide-react";
import { DragGhostLayer, useDragGhost } from "@/lib/use-drag-ghost";
import { haptic } from "@/lib/haptics";
import { STOCK_SECTION_INFO, type StockItem } from "@/lib/stock";
import type { StockEdit } from "@/lib/stock-data";
import { swallowNextClick } from "@/lib/swallow-dismiss-click";
import { CodeTile, inJobUnits, itemSize, litClass, lookOf, mm, StockCard, Tag, useStockPage } from "@/components/stock/stock-ui";
import styles from "@/components/stock/stock.module.css";

// Stock › Edge tape › Rack: the racks as they stand in the factory (Company Settings › Stock has how many, and their sizes).
// A tape's dragged to another slot to move it there — its code goes with it; onto a full one, the two swap. By mouse, or on a
// touch screen held first.

export const RACK_SETTINGS_HREF = "/company-settings?section=stock&card=Edge%20tape%20racks";

const MOUSE_SLOP_PX = 6;
const TOUCH_SLOP_PX = 10;
const HOLD_MS = 320;
// (This near an edge of the rack, or the screen, it scrolls that way — this fast at most, a frame.)
const EDGE_PX = 56;
const CRAWL_PX = 12;

// Picking a tape up and carrying it: `slotOf` says whether it can go there (""), `onDrop` that it has.
function useSlotDrag({ canGo, onDrop }: { canGo: (item: StockItem, code: string) => boolean; onDrop: (item: StockItem, code: string) => void }) {
  const ghost = useDragGhost();
  const [drag, setDrag] = useState<{ id: string; over: string } | null>(null);
  const stopRef = useRef<() => void>(() => {});
  useEffect(() => () => stopRef.current(), []);

  const press = (item: StockItem, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const el = event.currentTarget;
    const { pointerId, clientX: startX, clientY: startY } = event;
    const byTouch = event.pointerType !== "mouse";
    const scroller = el.closest<HTMLElement>("[data-rack-scroll]");
    let x = startX;
    let y = startY;
    let lifted = false;
    let over = "";
    let frame = 0;
    let hold = 0;

    const look = () => {
      const code = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-rack-slot]")?.dataset.rackSlot ?? "";
      const next = code && canGo(item, code) ? code : "";
      if (next === over) return;
      over = next;
      setDrag({ id: item.id, over });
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
      if (byTouch) haptic("hold");
      ghost.spawn({ clientX: x, clientY: y }, el.id, { label: item.name, color: STOCK_SECTION_INFO.tape.color });
      setDrag({ id: item.id, over: "" });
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
    // (Held: the page stays still under it, and its side menus shut.)
    const onTouchMove = (move: TouchEvent) => {
      if (!lifted) return;
      move.preventDefault();
      move.stopPropagation();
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
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("contextmenu", onMenu, true);
      stopRef.current = () => {};
      if (!lifted) return;
      lifted = false;
      ghost.end(item.id);
      setDrag(null);
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== pointerId) return;
      const to = over;
      if (lifted) {
        swallowNextClick();
        if (to) {
          haptic("land");
          onDrop(item, to);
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
    if (byTouch) {
      el.addEventListener("touchmove", onTouchMove, { passive: false });
      hold = window.setTimeout(lift, HOLD_MS);
    }
    el.addEventListener("contextmenu", onMenu, true);
  };
  return { ghost, drag, press };
}

export function TapeRacks({ found }: { found: Set<string> | null }) {
  const page = useStockPage();
  const { rackLayout, looks, canEdit, colourOf, usedCodes, items } = page;
  const info = page.info("tape");
  const tapes = items.filter((item) => item.kind === "tape");
  // (Just dropped: there straight away, until it's come back saved.)
  const [dropped, setDropped] = useState<{ items: StockItem[]; codes: Record<string, string> } | null>(null);
  const codeOf = (item: StockItem) => (dropped?.items === items ? (dropped.codes[item.id] ?? item.code) : item.code);
  const byCode = new Map(tapes.map((item) => [codeOf(item), item]));
  // (Tape kept somewhere that isn't a slot on a rack.)
  const elsewhere = tapes.filter((item) => !rackLayout.spotOf.has(codeOf(item)));

  const { ghost, drag, press } = useSlotDrag({
    canGo: (item, code) => code !== codeOf(item) && (byCode.has(code) || !usedCodes.has(code)),
    onDrop: (item, to) => {
      const from = codeOf(item);
      const other = byCode.get(to);
      const move = (row: StockItem, was: string, code: string): StockEdit => ({ item: row, set: { code }, log: { what: "moved", why: `${was} to ${code}` } });
      setDropped({ items, codes: { [item.id]: to, ...(other ? { [other.id]: from } : {}) } });
      page.save([move(item, from, to), ...(other ? [move(other, to, from)] : [])], other ? `${item.name} and ${other.name} swapped, ${from} and ${to}` : `${item.name} moved from ${from} to ${to}`);
    },
  });
  const carried = drag ? tapes.find((item) => item.id === drag.id) : undefined;

  const slot = (code: string) => {
    const item = byCode.get(code);
    const over = drag?.over === code;
    if (!item) {
      // (A slot whose code something else in the stock has.)
      const other = usedCodes.has(code) ? (items.find((row) => row.code === code)?.name ?? page.offcuts.find((row) => row.code === code)?.name ?? "something else") : "";
      return (
        <div key={code} data-rack-slot={code} className="min-w-0">
          <button
            type="button"
            disabled={!canEdit || Boolean(other)}
            onClick={(e) => page.openAdd("tape", e.currentTarget, { code })}
            title={other ? `${code} is already the code of ${other}` : canEdit ? `Put a tape in ${code}` : undefined}
            className={`${styles.slot} ${styles.slotEmpty} ${found ? styles.slotDim : ""} ${over ? styles.slotOver : ""}`}
          >
            {over && carried ? "Move here" : other ? `${code} in use` : code}
          </button>
        </div>
      );
    }
    const look = lookOf(looks, item);
    const state = found ? (found.has(item.id) ? styles.slotFound : styles.slotDim) : look.short ? styles.slotShort : look.low || item.lowBy ? styles.slotLow : "";
    return (
      <div key={code} data-rack-slot={code} data-board-card-id={item.id} className="min-w-0">
        <button
          id={`rack-tape-${item.id}`}
          type="button"
          data-stock-row={item.id}
          onClick={(e) => page.openItem(item.id, e.currentTarget)}
          onContextMenu={(e) => page.openMenu(item, e)}
          onPointerDown={canEdit ? (e) => press(item, e) : undefined}
          title={[item.name, itemSize(item)].filter(Boolean).join(" ")}
          className={`${styles.slot} ${canEdit ? styles.slotGrab : ""} ${state} ${drag?.id === item.id ? styles.slotLifted : ""} ${over ? styles.slotOver : ""} ${litClass(page, item.id)}`}
        >
          <span className="flex w-full items-center justify-between gap-1">
            <CodeTile code={code} size="sm" />
            <span className="truncate text-[12px] font-semibold" style={{ color: over ? "var(--brand-strong)" : "var(--text-main)" }}>
              {over ? "Swap" : inJobUnits(item, item.qty)}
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
      count={`${tapes.length - elsewhere.length} of ${rackLayout.spotOf.size}`}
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
        </>
      }
      bodyClassName="p-2.5"
    >
      <div className="flex flex-wrap gap-x-4 gap-y-3">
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
              {elsewhere.map((item) => slot(codeOf(item)))}
            </div>
          </section>
        ) : null}
      </div>
      <DragGhostLayer controller={ghost} />
    </StockCard>
  );
}
