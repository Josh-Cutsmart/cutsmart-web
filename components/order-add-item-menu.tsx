"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Check, Plus, Search } from "lucide-react";

// Production › Hardware's Add hinge / Add other item: every item of its kind the project's hardware brand has, in the
// glass every dropdown in the app is — each with how many to add (typed in, or one), clicked (or Enter in its box) to put
// it on the order. It's lined up with the add line it came from, and starts just under the bar over the page, down as far
// as it needs to the bottom of the screen — its list scrolls once it fills that. It stays open to add more (each one added
// ticked a moment); a press anywhere else, Escape, a resize or the page scrolling closes it.

export type OrderAddItemOption = { name: string; onOrder: number };

const EDGE_PX = 8;
const MIN_WIDTH_PX = 300;
// (Every dropdown's open panel in the app — the project page's GLASS_DROPDOWN_MENU_STYLE.)
const MENU_STYLE: CSSProperties = {
  borderColor: "var(--glass-border)",
  backgroundColor: "var(--glass-modal-bg)",
  backdropFilter: "blur(12px) saturate(220%)",
  WebkitBackdropFilter: "blur(12px) saturate(220%)",
  boxShadow: "inset 0 0 0 999px color-mix(in srgb, var(--panel-bg) 22%, transparent), var(--shadow-glass)",
};
// (Its search, from this many items.)
const SEARCH_FROM = 7;

// Its search ignores symbols and spaces — "110 softclose" finds "110° Soft Close" (as the Hardware Library's).
const searchKeyOf = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export function OrderAddItemMenu({
  anchor,
  topLimit,
  title,
  options,
  emptyText,
  pillStyle,
  onAdd,
  onClose,
}: {
  // The add line it came from, on the screen (lined up with its left, as wide).
  anchor: { left: number; width: number };
  // The underside of the bar over the page: where it starts.
  topLimit: number;
  title: string;
  options: OrderAddItemOption[];
  emptyText: string;
  // Its pill (how many are on the order already).
  pillStyle: CSSProperties;
  onAdd: (name: string, qty: number) => void;
  onClose: () => void;
}) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [search, setSearch] = useState("");
  // How many of each to add (typed), and the one just added (ticked a moment).
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [added, setAdded] = useState("");
  const addedTimerRef = useRef(0);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Where it sits (written straight onto it, so it never shows in the wrong place): as wide as its add line (at least
  // MIN_WIDTH_PX), from just under the bar (topLimit) down, no further than the bottom of the screen.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const width = Math.min(window.innerWidth - EDGE_PX * 2, Math.max(anchor.width, MIN_WIDTH_PX));
    const left = Math.max(EDGE_PX, Math.min(anchor.left, window.innerWidth - width - EDGE_PX));
    const top = Math.max(EDGE_PX, topLimit + EDGE_PX);
    const lowest = window.innerHeight - EDGE_PX;
    el.style.width = `${Math.round(width)}px`;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    el.style.maxHeight = `${Math.max(160, lowest - top)}px`;
    el.style.visibility = "visible";
    // (Its search ready to type into — with a mouse; on a touch screen, not: no keyboard popping up.)
    if (window.matchMedia("(hover: hover)").matches) searchRef.current?.focus({ preventScroll: true });
  }, [anchor.left, anchor.width, topLimit]);

  useEffect(() => {
    const close = () => onCloseRef.current();
    const onDown = (e: PointerEvent) => {
      if (menuRef.current?.contains(e.target as Node | null)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    // (Not its own list scrolling — only the page's.)
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node | null)) return;
      close();
    };
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
      window.clearTimeout(addedTimerRef.current);
    };
  }, []);

  const words = search.split(/\s+/).map(searchKeyOf).filter(Boolean);
  const shown = words.length ? options.filter((option) => words.every((word) => searchKeyOf(option.name).includes(word))) : options;
  const add = (name: string) => {
    const qty = Math.max(1, Number.parseInt(quantities[name] ?? "", 10) || 1);
    onAdd(name, qty);
    setQuantities((prev) => {
      if (!(name in prev)) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
    setAdded(name);
    window.clearTimeout(addedTimerRef.current);
    addedTimerRef.current = window.setTimeout(() => setAdded(""), 1200);
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={menuRef}
      role="dialog"
      aria-label={title}
      className="glass-menu-squeeze fixed left-0 top-0 z-[2147483647] flex flex-col overflow-hidden rounded-[12px] border"
      style={{ visibility: "hidden", ...MENU_STYLE }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="shrink-0 px-1.5 pb-1 pt-1.5">
        <p className="truncate px-2 pb-1 pt-0.5 text-[12px] font-medium" style={{ color: "var(--text-main)" }}>
          {title}
        </p>
        {options.length >= SEARCH_FROM ? (
          <div className="relative">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: "var(--text-muted)" }} />
            <input
              ref={searchRef}
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              onKeyDown={(e) => {
                // (Enter: the only one found, added.)
                if (e.key === "Enter" && shown.length === 1) add(shown[0].name);
              }}
              placeholder="Search"
              aria-label={`Search ${title.toLowerCase()}`}
              className="h-8 w-full rounded-[8px] border pl-8 pr-2.5 text-[12.5px] outline-none focus:border-[var(--brand)]"
              style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }}
            />
          </div>
        ) : null}
      </div>
      <div className="glass-scroll min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
        {shown.length ? (
          shown.map((option) => {
            const qtyText = quantities[option.name] ?? "";
            const justAdded = added === option.name;
            return (
              <div
                key={option.name}
                className="group/addopt flex min-h-9 items-center gap-2 rounded-[8px] pr-1 transition-colors hover:bg-[color-mix(in_srgb,var(--text-main)_7%,transparent)]"
              >
                <button
                  type="button"
                  onClick={() => add(option.name)}
                  title={`Add ${qtyText || 1} ${option.name}`}
                  className="flex min-h-9 min-w-0 flex-1 items-center gap-2 py-1.5 pl-2.5 text-left"
                >
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
                    {option.name}
                  </span>
                  {/* (How many are on the order already: just the number, in its pill.) */}
                  {option.onOrder > 0 ? (
                    <span
                      className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border px-1.5 text-[11px] font-semibold"
                      style={pillStyle}
                      title={`${option.onOrder} on the order`}
                    >
                      {option.onOrder}
                    </span>
                  ) : null}
                </button>
                {/* How many to add: typed in (numbers only) — Enter adds them. */}
                <input
                  value={qtyText}
                  onChange={(e) => {
                    const digits = e.currentTarget.value.replace(/\D/g, "").slice(0, 4);
                    setQuantities((prev) => {
                      const next = { ...prev };
                      if (digits) next[option.name] = digits;
                      else delete next[option.name];
                      return next;
                    });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") add(option.name);
                  }}
                  inputMode="numeric"
                  placeholder="Qty"
                  aria-label={`How many ${option.name} to add`}
                  className="h-7 w-12 shrink-0 rounded-[8px] border px-1 text-center text-[12px] font-medium outline-none focus:border-[var(--brand)] focus:placeholder:text-transparent"
                  style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }}
                />
                <button
                  type="button"
                  onClick={() => add(option.name)}
                  aria-label={`Add ${option.name}`}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition hover:bg-[color-mix(in_srgb,var(--text-main)_8%,transparent)]"
                  style={{ color: justAdded ? "#16A34A" : "var(--text-main)" }}
                >
                  {justAdded ? <Check size={15} strokeWidth={2.8} /> : <Plus size={15} strokeWidth={2.4} />}
                </button>
              </div>
            );
          })
        ) : (
          <p className="px-2.5 py-2 text-[12px] font-medium" style={{ color: "var(--text-muted)" }}>
            {options.length ? "No matches" : emptyText}
          </p>
        )}
      </div>
    </div>,
    document.body,
  );
}
