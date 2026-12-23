"use client";

import { useEffect, useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { glassShineStyle } from "@/lib/glass-shine";

// A quantity in a coloured glass bubble (Production › Hardware's lines). Clicked, it springs open a little wider — as the
// Cabinet Drawing's gap bubbles do — its number to type over, a red − on its left and a green + on its right (a step
// each; the arrow keys step it too). It's saved as it's left — clicking off it, or Enter — and only if it's different
// from what it was when it opened; Escape puts that back, saving nothing. None: a grey bubble. Read-only: just the bubble.

const MOVES = "transition-[width,height,opacity,transform] motion-reduce:transition-none";
// (Springing open; closing without.)
const OPENS = "duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)]";
const CLOSES = "duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]";

export function QtyStepBubble({
  value,
  color,
  onColor,
  mutedColor,
  label,
  disabled = false,
  stepBy = 1,
  decimals = false,
  shownAs,
  onChange,
  onCommit,
}: {
  value: string;
  // Its colour (its card's), and its number's on it.
  color: string;
  onColor: string;
  // Its number's colour while it's none (grey).
  mutedColor: string;
  label: string;
  disabled?: boolean;
  // How much a − or + is, whether it can be part of one (2.25), and how it's written while it's shut ("2¼").
  stepBy?: number;
  decimals?: boolean;
  shownAs?: string;
  // As it's typed or stepped (not saved yet) — and kept (saved: as it's left, changed).
  onChange: (value: string) => void;
  onCommit: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // What it was as it opened (Escape: back to it).
  const startRef = useRef(value);
  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, [open]);

  const none = !Number(value);
  const shown = value || "0";
  // (Open, only as wide as it needs: its number — room for two figures, more as they're typed — and a − and a + each
  // side of it, 3px round them.)
  const numberWidth = Math.max(2, shown.length) * 7 + 6;
  const stepAt = Math.round(numberWidth / 2) + 13;
  const openWidth = 2 * (stepAt + 12 + 3) + 2;
  const shutText = shownAs ?? shown;
  const closedWidth = Math.max(28, shutText.length * 7 + 16);
  const moves = `${MOVES} ${open ? OPENS : CLOSES}`;

  // (A step: shown straight away, saved as it's left.)
  const step = (by: number) => {
    const now = decimals ? Number.parseFloat(value) : Number.parseInt(value, 10);
    const next = String(Math.max(0, Math.round(((now || 0) + by * stepBy) * 100) / 100));
    onChange(next);
    inputRef.current?.focus({ preventScroll: true });
  };
  // Left (clicked off, or Enter): saved — only if it's changed. (What it's now taken as what it was, so leaving it twice
  // — Enter, then the box going — saves it once.)
  const keep = () => {
    if (value !== startRef.current) {
      startRef.current = value;
      onCommit(value);
    }
    setOpen(false);
  };
  const putBack = () => {
    if (value !== startRef.current) onChange(startRef.current);
    setOpen(false);
  };

  const stepButton = (by: number) => (
    <button
      type="button"
      tabIndex={-1}
      disabled={!open}
      aria-hidden={!open}
      // (Not taking the box's focus — so it stays open.)
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => step(by)}
      className={`glass-shine absolute left-1/2 top-1/2 inline-flex h-6 w-6 items-center justify-center rounded-full border font-semibold text-white hover:brightness-95 ${moves}`}
      // (As the cutlist rows' X and + are: round, with the glass shine — red and green.)
      style={glassShineStyle(by < 0 ? "var(--danger)" : "#16A34A", {
        opacity: open ? 1 : 0,
        pointerEvents: open ? "auto" : "none",
        transform: `translate(calc(-50% + ${open ? Math.sign(by) * stepAt : 0}px), -50%) scale(${open ? 1 : 0.3})`,
      })}
      title={by < 0 ? `${stepBy} less` : `${stepBy} more`}
      aria-label={by < 0 ? `${stepBy} less` : `${stepBy} more`}
    >
      {by < 0 ? <Minus size={12} strokeWidth={2.8} /> : <Plus size={14} strokeWidth={2.8} />}
    </button>
  );

  return (
    // (Its column keeps its size: open, it goes over what's beside it.)
    <span className="relative flex h-8 w-full items-center justify-center">
      <span
        className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full border text-[12px] font-semibold ${
          open ? "z-[5] shadow-lg" : `glass-shine z-[1] ${none ? "glass-shine-neutral" : ""}`
        } ${moves}`}
        style={{
          width: open ? openWidth : closedWidth,
          height: open ? 32 : 28,
          ...(open
            ? { borderColor: `color-mix(in srgb, ${color} 55%, transparent)`, backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }
            : none
              ? { color: mutedColor }
              : glassShineStyle(color, { color: onColor })),
        }}
        onKeyDown={
          open
            ? (e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  putBack();
                } else if (e.key === "Enter") keep();
                else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                  e.preventDefault();
                  step(e.key === "ArrowUp" ? 1 : -1);
                }
              }
            : undefined
        }
      >
        {stepButton(-1)}
        {stepButton(1)}
        {open ? (
          <input
            ref={inputRef}
            inputMode={decimals ? "decimal" : "numeric"}
            aria-label={label}
            value={value}
            placeholder="0"
            onChange={(e) => onChange(e.target.value.replace(decimals ? /[^\d.]+/g : /\D+/g, "").slice(0, decimals ? 6 : 5))}
            onBlur={keep}
            className="absolute left-1/2 top-1/2 h-6 -translate-x-1/2 -translate-y-1/2 bg-transparent p-0 text-center font-semibold leading-none outline-none"
            style={{ width: numberWidth, fontSize: 13 }}
          />
        ) : (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              startRef.current = value;
              setOpen(true);
            }}
            aria-label={`${label}: ${shutText}`}
            title={disabled ? undefined : "Click to change"}
            className="absolute inset-0 flex items-center justify-center rounded-full font-semibold leading-none disabled:cursor-default"
          >
            {shutText}
          </button>
        )}
      </span>
    </span>
  );
}
