"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

export const SLIDE_OPEN_MS = 260;

// Something that slides open and shut (its height), what's under it moving with it. Shut, it isn't there at all —
// `render` is only called while it's open or still closing. Turned back part way, it goes from where it's got to.
// `reveal`: scrolled into view once it's open.
export function SlideOpen({ open, render, reveal = false, className, style }: { open: boolean; render: () => ReactNode; reveal?: boolean; className?: string; style?: CSSProperties }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const runRef = useRef<Animation | null>(null);
  const revealRef = useRef(reveal);
  const [kept, setKept] = useState(open);
  if (open && !kept) setKept(true);
  useLayoutEffect(() => {
    revealRef.current = reveal;
  }, [reveal]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = runRef.current ? el.getBoundingClientRect().height : open ? 0 : el.offsetHeight;
    runRef.current?.cancel();
    const full = el.offsetHeight;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // (Clipped only while it moves: open, its boxes' glows and lists can hang over its edge.)
    el.style.overflow = "hidden";
    const run = el.animate(
      [
        { height: `${from}px`, opacity: full ? Math.min(1, from / full) : 1 },
        { height: `${open ? full : 0}px`, opacity: open ? 1 : 0 },
      ],
      { duration: still ? 0 : SLIDE_OPEN_MS, easing: "cubic-bezier(0.22, 0.8, 0.3, 1)", fill: open ? "none" : "forwards" },
    );
    runRef.current = run;
    run.onfinish = () => {
      runRef.current = null;
      if (!open) {
        setKept(false);
        return;
      }
      el.style.overflow = "";
      if (revealRef.current) el.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
    };
  }, [open]);
  if (!kept) return null;
  return (
    <div ref={ref} className={className} style={style}>
      {render()}
    </div>
  );
}
