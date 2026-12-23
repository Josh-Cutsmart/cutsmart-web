"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

// A row of tabs with a glass bubble around the one that's picked, which slides from tab to tab and is a lens: a name grows
// only where the bubble passes over it. The same as Project Details' tabs, and drawn by the same rules (.project-tab-strip
// in app/globals.css), for a row of any number of them — scrolling sideways where they don't all fit.

const MAGNIFY = 1.08;
const HEIGHT = 32;
// (Room in the bubble either side of the name.)
const PAD_X = 12;
const ROW_CLASS = "flex items-center";
const TAB_CLASS = "inline-flex h-8 shrink-0 items-center whitespace-nowrap px-3.5 text-[14px] font-medium transition-colors";

export type LensTab<T extends string> = { key: T; label: ReactNode };
// animate: off for its first placement (it just appears there), on after that (it slides).
type Bubble = { left: number; width: number; rowWidth: number; animate: boolean };

export function LensTabs<T extends string>({ tabs, value, onChange, label, className = "" }: { tabs: ReadonlyArray<LensTab<T>>; value: T; onChange: (key: T) => void; label: string; className?: string }) {
  const scrollerRef = useRef<HTMLElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [bubble, setBubble] = useState<Bubble | null>(null);

  // Around the picked tab's name, wherever that is now — and again if any of them change size (a number added, the fonts in).
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const place = () => {
      const name = row.querySelector<HTMLElement>(`[data-lens-tab="${CSS.escape(value)}"]`);
      if (!name) return;
      const at = name.getBoundingClientRect();
      const from = row.getBoundingClientRect();
      const px = (n: number) => Math.round(n * 100) / 100;
      const width = Math.min(from.width, at.width * MAGNIFY + PAD_X * 2);
      const left = Math.min(Math.max(0, at.left - from.left + at.width / 2 - width / 2), from.width - width);
      const next = { left: px(left), width: px(width), rowWidth: px(from.width) };
      setBubble((prev) => (prev && prev.left === next.left && prev.width === next.width && prev.rowWidth === next.rowWidth ? prev : { ...next, animate: prev !== null }));
    };
    place();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place);
    observer.observe(row);
    row.querySelectorAll("[data-lens-tab]").forEach((name) => observer.observe(name));
    return () => observer.disconnect();
  }, [value, tabs.length]);

  // (All of the picked one seen, where they don't all fit.)
  const shownRef = useRef(value);
  useEffect(() => {
    if (shownRef.current === value) return;
    shownRef.current = value;
    const scroller = scrollerRef.current;
    const tab = rowRef.current?.querySelector<HTMLElement>(`[data-lens-tab="${CSS.escape(value)}"]`)?.closest("button");
    if (!scroller || !tab || scroller.scrollWidth <= scroller.clientWidth) return;
    const at = tab.getBoundingClientRect();
    const box = scroller.getBoundingClientRect();
    scroller.scrollBy({ left: at.left + at.width / 2 - (box.left + box.width / 2), behavior: "smooth" });
  }, [value]);

  const colour = (key: T) => (key === value ? "var(--brand)" : "var(--text-muted)");
  return (
    // (Room over and under for the bubble's glow, taken back off the page around it.)
    <nav ref={scrollerRef} aria-label={label} className={`hide-scrollbar -my-1.5 overflow-x-auto py-1.5 ${className}`}>
      <div
        className="project-tab-strip relative w-max"
        data-pill-animate={bubble?.animate ? "true" : undefined}
        style={
          bubble
            ? ({ "--project-tab-pill-x": `${bubble.left}px`, "--project-tab-pill-y": "0px", "--project-tab-pill-w": `${bubble.width}px`, "--project-tab-pill-h": `${HEIGHT}px`, "--project-tab-magnify": MAGNIFY } as CSSProperties)
            : undefined
        }
      >
        <div ref={rowRef} className={`project-tab-row ${ROW_CLASS}`}>
          {tabs.map((tab) => (
            <button key={tab.key} type="button" aria-current={tab.key === value ? "page" : undefined} onClick={() => onChange(tab.key)} className={`${TAB_CLASS} ${tab.key === value ? "" : "hover:!text-[var(--brand)]"}`} style={{ color: colour(tab.key) }}>
              <span data-lens-tab={tab.key} className="inline-flex items-center gap-1.5">
                {tab.label}
              </span>
            </button>
          ))}
        </div>
        {bubble ? (
          // The bubble: glass, the tabs again inside it (magnified), and its outline on top.
          <div aria-hidden="true" className="project-tab-lens pointer-events-none absolute left-0 top-0 overflow-hidden rounded-full">
            <div className={`project-tab-lens-row absolute left-0 top-0 ${ROW_CLASS}`} style={{ width: bubble.rowWidth }}>
              {tabs.map((tab) => (
                <div key={tab.key} className={TAB_CLASS} style={{ color: colour(tab.key) }}>
                  <span className="inline-flex items-center gap-1.5">{tab.label}</span>
                </div>
              ))}
            </div>
            <div className="project-tab-lens-outline absolute inset-0 rounded-full border" />
          </div>
        ) : null}
      </div>
    </nav>
  );
}
