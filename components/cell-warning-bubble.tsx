"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Lightbulb, Plus } from "lucide-react";
import { glassShineStyle } from "@/lib/glass-shine";

// What's wrong with a box lit red (RED_CELL): a small red card over it, its pointer at it, up only while the mouse is on it —
// so a cutlist full of red boxes stays readable. One at a time. Clicked into: gone, till the mouse has left it and come back.
// With no mouse (a phone), tapped: up for a few seconds, or till something else is tapped. One with something to do about it
// (actionOf) is a small pop-up instead: what's wrong, what it'd make or use, and a button for it — and stays up when its box
// is clicked or tapped, till somewhere else is. It goes with its box
// as the box moves, and goes once it's not red any more. The same, in yellow, over a box lit yellow (OFFER_CELL): nothing wrong
// with it, just something it could have. (Kept out of the project page's own state: that's far too big to
// draw again each time the mouse crosses a box.)
const RED_CELL = "cutlist-cell-flash-red";
const OFFER_CELL = "cutlist-cell-offer";
const GAP_PX = 10;
const EDGE_PX = 8;
const TAIL_PX = 11;
// (Not for a box only passed over on the way to another.)
const SHOW_DELAY_MS = 60;
const EXIT_MS = 180;
const TAP_MS = 5000;
// (Time to get from the box to its button, over the gap between them.)
const REACH_MS = 260;

// What can be done about it: what it'd make or use (`title`, with `note` under it) and its button. (`adds`: it makes
// something — a + on the button.)
type CellAction = { title: string; note: string; label: string; adds?: boolean; run: () => void };
type Shown = { id: number; cell: HTMLElement; offer: boolean; message: string; action: CellAction | null };

// "Board is required." said shorter — "Missing: Board".
const missingName = (message: string) => {
  const text = message.trim();
  const required = /^(.+?) is required(?: for drawer parts)?\.?$/i.exec(text);
  if (required) return required[1];
  if (/^quantity must be greater than 0\.?$/i.test(text)) return "Quantity";
  if (/^fill at least 2 dimensions\.?$/i.test(text)) return "2 of Height / Width / Depth";
  return "";
};

const edgeOf = (offer: boolean) => (offer ? "#FDE68A" : "var(--danger-border)");

const redCellAt = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>(`.${RED_CELL}, .${OFFER_CELL}`) : null);

export function CellWarningBubble({ messageOf, actionOf }: { messageOf: (cell: HTMLElement) => string; actionOf?: (cell: HTMLElement) => CellAction | null }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [leaving, setLeaving] = useState(false);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const tailRef = useRef<HTMLDivElement | null>(null);
  const messageOfRef = useRef(messageOf);
  const actionOfRef = useRef(actionOf);
  useEffect(() => {
    messageOfRef.current = messageOf;
    actionOfRef.current = actionOf;
  }, [messageOf, actionOf]);
  const hideRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    let over: HTMLElement | null = null;
    let pressed: HTMLElement | null = null;
    let up: HTMLElement | null = null;
    // Up with a button in it; clicked into, so it stays; and the mouse on the bubble itself.
    let upHasAction = false;
    let kept = false;
    let onBubble = false;
    let lastPointer = "mouse";
    let nextId = 0;
    let showTimer = 0;
    let exitTimer = 0;
    let tapTimer = 0;
    let reachTimer = 0;
    const inBubble = (target: EventTarget | null) => target instanceof Node && Boolean(bubbleRef.current?.contains(target));
    const hide = () => {
      window.clearTimeout(showTimer);
      window.clearTimeout(tapTimer);
      window.clearTimeout(reachTimer);
      kept = false;
      onBubble = false;
      if (!up) return;
      up = null;
      setLeaving(true);
      window.clearTimeout(exitTimer);
      exitTimer = window.setTimeout(() => {
        setShown(null);
        setLeaving(false);
      }, EXIT_MS);
    };
    const show = (cell: HTMLElement) => {
      const message = messageOfRef.current(cell);
      if (!message || !cell.isConnected) {
        hide();
        return;
      }
      window.clearTimeout(exitTimer);
      window.clearTimeout(reachTimer);
      const action = actionOfRef.current?.(cell) ?? null;
      up = cell;
      upHasAction = Boolean(action);
      nextId += 1;
      setLeaving(false);
      setShown({ id: nextId, cell, offer: cell.classList.contains(OFFER_CELL), message, action });
    };
    // (Its box typed in, or left: what it says, and offers, now.)
    const refresh = () => {
      const cell = up;
      if (!cell) return;
      window.setTimeout(() => {
        const message = up === cell ? messageOfRef.current(cell) : "";
        if (!message) return;
        const action = actionOfRef.current?.(cell) ?? null;
        upHasAction = Boolean(action);
        setShown((prev) => (prev?.cell === cell && (prev.message !== message || prev.action?.label !== action?.label || prev.action?.title !== action?.title || prev.action?.note !== action?.note) ? { ...prev, message, action } : prev));
      }, 30);
    };
    hideRef.current = hide;
    const onMove = (event: PointerEvent) => {
      lastPointer = event.pointerType || "mouse";
      if (lastPointer !== "mouse") return;
      if (inBubble(event.target)) {
        onBubble = true;
        window.clearTimeout(showTimer);
        window.clearTimeout(reachTimer);
        return;
      }
      const cell = redCellAt(event.target);
      const offBubble = onBubble;
      onBubble = false;
      if (cell === over && !offBubble) return;
      over = cell;
      if (cell !== pressed) pressed = null;
      window.clearTimeout(showTimer);
      if (kept) return;
      window.clearTimeout(reachTimer);
      if (!cell || cell === pressed) {
        if (up && upHasAction && !cell) reachTimer = window.setTimeout(hide, REACH_MS);
        else hide();
      } else if (cell !== up) showTimer = window.setTimeout(() => show(cell), up && upHasAction ? REACH_MS : SHOW_DELAY_MS);
    };
    const onDown = (event: PointerEvent) => {
      lastPointer = event.pointerType || "mouse";
      if (lastPointer !== "mouse" || inBubble(event.target)) return;
      const cell = redCellAt(event.target);
      if (cell && messageOfRef.current(cell) && actionOfRef.current?.(cell)) {
        if (cell !== up) show(cell);
        kept = true;
        return;
      }
      pressed = cell;
      hide();
    };
    const onClick = (event: MouseEvent) => {
      if (lastPointer === "mouse") return;
      if (inBubble(event.target)) {
        // (Over the boxes above its own, on a phone: tapped anywhere but its button, it's out of their way.)
        if (!(event.target instanceof Element && event.target.closest("button"))) hide();
        return;
      }
      const cell = redCellAt(event.target);
      if (!cell) {
        hide();
        return;
      }
      if (cell !== up) show(cell);
      window.clearTimeout(tapTimer);
      kept = upHasAction;
      if (!upHasAction) tapTimer = window.setTimeout(hide, TAP_MS);
    };
    const onLeave = () => {
      over = null;
      pressed = null;
      if (!kept) hide();
    };
    document.addEventListener("pointerover", onMove, true);
    document.addEventListener("pointermove", onMove, true);
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("input", refresh);
    document.addEventListener("focusout", refresh);
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      document.removeEventListener("pointerover", onMove, true);
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("input", refresh);
      document.removeEventListener("focusout", refresh);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      for (const timer of [showTimer, exitTimer, tapTimer, reachTimer]) window.clearTimeout(timer);
      setShown(null);
    };
  }, []);

  // Over its box — under it, with no room over — kept on the screen, its pointer at the box's middle; and along with it as it
  // moves (the rows sliding open, the page scrolled), straight onto the page, with nothing drawn again.
  useLayoutEffect(() => {
    if (!shown) return;
    const { cell, offer } = shown;
    let frame = 0;
    let last = "";
    const follow = () => {
      const bubble = bubbleRef.current;
      const card = cardRef.current;
      const tail = tailRef.current;
      if (!bubble || !card || !tail) return;
      if (!cell.isConnected || !cell.classList.contains(offer ? OFFER_CELL : RED_CELL)) {
        hideRef.current();
        return;
      }
      const box = cell.getBoundingClientRect();
      const at = [box.left, box.top, box.width, box.height, window.innerWidth, window.innerHeight].map(Math.round).join();
      if (at !== last) {
        last = at;
        if (box.bottom < 0 || box.top > window.innerHeight) {
          hideRef.current();
          return;
        }
        const { offsetWidth: width, offsetHeight: height } = card;
        const above = box.top - GAP_PX - height >= EDGE_PX || box.bottom + GAP_PX + height > window.innerHeight - EDGE_PX;
        const middle = box.left + box.width / 2;
        const left = Math.max(EDGE_PX, Math.min(middle - width / 2, window.innerWidth - width - EDGE_PX));
        const point = Math.max(18, Math.min(middle - left, width - 18));
        bubble.style.transform = `translate(${Math.round(left)}px, ${Math.round(above ? box.top - GAP_PX - height : box.bottom + GAP_PX)}px)`;
        card.style.transformOrigin = `${point}px ${above ? "100%" : "0%"}`;
        tail.style.left = `${point}px`;
        tail.style.top = above ? `${height - TAIL_PX / 2 - 1}px` : `${-TAIL_PX / 2 - 1}px`;
        // (The pointer: a small square on its corner, half out of the card, bordered on just its two outer sides.)
        const edge = `1px solid ${edgeOf(offer)}`;
        tail.style.borderRight = above ? edge : "none";
        tail.style.borderBottom = above ? edge : "none";
        tail.style.borderLeft = above ? "none" : edge;
        tail.style.borderTop = above ? "none" : edge;
      }
      frame = window.requestAnimationFrame(follow);
    };
    follow();
    return () => window.cancelAnimationFrame(frame);
  }, [shown]);

  if (!shown || typeof document === "undefined") return null;
  const missing = missingName(shown.message);
  const { action, offer } = shown;
  const background = action ? "var(--panel-bg)" : "var(--danger-soft)";
  const act = () => {
    const latest = actionOfRef.current?.(shown.cell);
    hideRef.current();
    latest?.run();
  };
  return createPortal(
    <div ref={bubbleRef} key={shown.id} role={action ? "group" : "tooltip"} className="pointer-events-none fixed left-0 top-0 z-[2147483647]">
      <div
        ref={cardRef}
        className={`${leaving ? "cutlist-warning-bubble-out" : "glass-bubble-pop"} ${action && !leaving ? "pointer-events-auto" : ""} relative rounded-[14px] border text-left text-[12.5px] font-medium leading-[1.35] ${action ? "w-[256px] p-2.5" : "w-max max-w-[260px] py-2 pl-2 pr-3"}`}
        style={{
          borderColor: edgeOf(offer),
          background,
          boxShadow: "0 10px 28px rgba(15, 23, 42, 0.18), 0 2px 6px rgba(15, 23, 42, 0.08)",
          color: offer ? "var(--text-main)" : "var(--danger-strong)",
        }}
      >
        <div className="flex items-start gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full" style={offer ? { backgroundColor: "#FEF3C7", color: "#92400E" } : { backgroundColor: "var(--danger-tint)", color: "var(--danger)" }}>
            {offer ? <Lightbulb size={12} strokeWidth={2.4} aria-hidden="true" /> : <AlertTriangle size={12} strokeWidth={2.4} aria-hidden="true" />}
          </span>
          <span className="min-w-0 pt-px">
            {missing ? (
              <>
                <span className="font-semibold">Missing:</span> {missing}
              </>
            ) : (
              shown.message
            )}
          </span>
        </div>
        {action ? (
          <>
            <div className="mt-2 rounded-[10px] px-2.5 py-1.5" style={{ background: "var(--bg-app)", color: "var(--text-main)" }}>
              <div className="truncate">{action.title}</div>
              <div className="text-[12px]">{action.note}</div>
            </div>
            <button
              type="button"
              onClick={act}
              className="glass-shine mt-2 flex h-8 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 text-[12.5px] font-semibold text-white transition hover:brightness-105"
              style={glassShineStyle("#16A34A")}
            >
              {action.adds ? <Plus size={15} strokeWidth={2.75} aria-hidden="true" /> : null}
              {action.label}
            </button>
          </>
        ) : null}
        <div ref={tailRef} aria-hidden="true" className="absolute -translate-x-1/2 rotate-45" style={{ width: TAIL_PX, height: TAIL_PX, background }} />
      </div>
    </div>,
    document.body,
  );
}
