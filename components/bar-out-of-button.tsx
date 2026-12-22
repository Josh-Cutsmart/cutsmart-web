"use client";

import { useEffect, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { BarMorphSlot } from "@/components/bar-morph-slot";
import { bounceOriginElement } from "@/lib/use-glass-modal-pop-origin";

// How long its buttons take to come and go (--bar-morph-ms, globals.css — quicker than the floating bars' own: it's a menu
// being picked from), and how far into going it's back at its button.
const MORPH_MS = 200;
const BACK_AT_BUTTON_MS = 110;
const PAD_PX = 6;

// A row of buttons that slides out of the round button that opens it: a circle round that button to begin with, opening
// out to the right to its full width as its buttons pop in (each in a BarMorphSlot — all at once, its ends round
// throughout), and back into the button the same way. Over the page, with a press off it closing it (onBackdropPress).
//
// `anchor`: where the button is, on the screen. `items`: the buttons, as tall as it.
export function BarOutOfButton({
  open,
  anchor,
  buttonRef,
  panelRef,
  panelStyle,
  closeLabel,
  onBackdropPress,
  onClose,
  items,
}: {
  open: boolean;
  anchor: { left: number; top: number; height: number } | null;
  buttonRef: RefObject<HTMLElement | null>;
  panelRef: RefObject<HTMLDivElement | null>;
  panelStyle: CSSProperties;
  closeLabel: string;
  onBackdropPress: () => void;
  onClose: () => void;
  items: Array<{ key: string; content: ReactNode }>;
}) {
  // On the page (kept: till it's gone back into its button), and its buttons shown (out: a frame after, so they've a
  // shut bar to open out of).
  const [kept, setKept] = useState(open);
  const [out, setOut] = useState(false);
  if (open && !kept) setKept(true);
  if (!open && out) setOut(false);
  useEffect(() => {
    if (open) {
      const frame = window.requestAnimationFrame(() => setOut(true));
      return () => window.cancelAnimationFrame(frame);
    }
    if (!kept) return;
    // (Back in: the button gives a little as it lands.)
    const bounce = window.setTimeout(() => {
      if (buttonRef.current?.isConnected) bounceOriginElement(buttonRef.current, -1, 0);
    }, BACK_AT_BUTTON_MS);
    const gone = window.setTimeout(() => setKept(false), MORPH_MS);
    return () => {
      window.clearTimeout(bounce);
      window.clearTimeout(gone);
    };
  }, [open, kept, buttonRef]);

  if (!kept) return null;
  const barHeight = (anchor?.height ?? 32) + PAD_PX * 2;
  return (
    <div className="fixed inset-0" inert={!open} style={{ zIndex: 2147483647, pointerEvents: open ? undefined : "none" }}>
      <button
        type="button"
        aria-label={closeLabel}
        onPointerDown={onBackdropPress}
        onClick={onClose}
        className="absolute inset-0"
        style={{ background: "transparent" }}
      />
      <div
        ref={panelRef}
        className="absolute flex items-center overflow-visible"
        style={{
          ...panelStyle,
          // (Shut, a circle with the button in its middle.)
          left: anchor ? Math.max(4, anchor.left - PAD_PX) : 12,
          top: (anchor?.top ?? 12) - PAD_PX,
          height: barHeight,
          minWidth: barHeight,
          width: "max-content",
          maxWidth: "calc(100vw - 24px)",
          padding: `0 ${PAD_PX / 2}px`,
          borderRadius: barHeight / 2,
          opacity: out ? 1 : 0,
          transition: out ? "opacity 60ms ease" : `opacity ${MORPH_MS - BACK_AT_BUTTON_MS}ms ease ${BACK_AT_BUTTON_MS}ms`,
          ...({ "--bar-morph-ms": `${MORPH_MS}ms` } as CSSProperties),
        }}
      >
        {items.map((item) => (
          <BarMorphSlot key={item.key} visible={out}>
            <div className="flex px-[3px]">{item.content}</div>
          </BarMorphSlot>
        ))}
      </div>
    </div>
  );
}
