"use client";

import { memo, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

// The app's floating bars: how their buttons come and go (BarMorphSlot), and how one comes and goes itself (BarPop).

// What was showing last, kept as it is while it pops away ("3 selected" doesn't turn to "0 selected" on its way out): not
// drawn again until it's shown again.
const LastShown = memo(
  function LastShown({ children }: { visible: boolean; children: ReactNode }) {
    return <>{children}</>;
  },
  (_before, next) => !next.visible,
);

// One button's place in a floating bar whose buttons change (the cutlist's, the Quote's and Specifications', Production ›
// Hardware's, the Archive's…): shown, its place opens to the button's own width as the button pops in; not shown, it shuts
// as the button pops away. Every slot moves at once, over the same time (bar-morph-slot — globals.css), so the bar goes
// from one width straight to the next in one smooth move. The gap between two buttons goes in the slots, half on each side
// (not the bar's own gap, which a shut one would still have).
//
// Always on the page, its content at its own size even while shut, so its width is always known — and one changed
// half-way through turns back from where it is. A button whose words change (Delete, then Confirm): a slot for each.
// `live`: what's in it still follows its own changes while it's shut or on its way out.
export function BarMorphSlot({ visible, live = false, children }: { visible: boolean; live?: boolean; children: ReactNode }) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  // (Not measured yet: there from the start, at its own width straight away; shown later, still shut until it is — a frame
  // — so it opens from nothing.)
  const [unmeasured] = useState<"auto" | 0>(visible ? "auto" : 0);

  // The content's own width (its place in the layout: not its pop's scale), kept up with as what's in it changes.
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const next = entry?.borderBoxSize?.[0]?.inlineSize ?? el.offsetWidth;
      if (next) setWidth(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="bar-morph-slot" data-shown={visible} inert={!visible} style={{ width: visible ? (width ?? unmeasured) : 0 }}>
      <div ref={contentRef} className="bar-morph-slot-content">
        <LastShown visible={visible || live}>{children}</LastShown>
      </div>
    </div>
  );
}

// glass-bar-pop-away's length (globals.css).
const POP_AWAY_MS = 180;

// A whole bar (or bubble) popping in as it's shown, and away — as it last was — as it isn't.
export function BarPop({ show, className = "", children, ...rest }: { show: boolean } & ComponentProps<"div">) {
  const [phase, setPhase] = useState<"in" | "leaving" | "gone">(show ? "in" : "gone");
  if (show && phase !== "in") setPhase("in");
  if (!show && phase === "in") setPhase("leaving");
  useEffect(() => {
    if (phase !== "leaving") return;
    const timer = window.setTimeout(() => setPhase("gone"), POP_AWAY_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);
  if (phase === "gone") return null;
  return (
    <div {...rest} inert={!show} className={`${show ? "glass-bar-pop" : "glass-bar-pop-away"} ${className}`}>
      <LastShown visible={show}>{children}</LastShown>
    </div>
  );
}
