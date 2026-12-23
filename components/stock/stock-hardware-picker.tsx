"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { GLASS_MENU_ROW_CLASS, GLASS_MENU_STYLE } from "@/components/glass-dropdown";
import { glassFieldClass } from "@/components/settings-ui";
import { CodeTile, matchesSearch, useStockPage } from "@/components/stock/stock-ui";
import styles from "@/components/stock/stock.module.css";
import { stockMatcher, stockNeedKey } from "@/lib/stock";
import { companyHardware, type CompanyHardware } from "@/lib/stock-hardware";

// The name of hardware that's being added: picked from everything in Company Settings › Hardware, or typed. Its list opens by
// itself, and typing searches it. What's in the stock already is there with its code, but not to add twice. A drawer
// opens onto its sizes, in the list's place, as there can be hundreds.

const GAP_PX = 4;
const EDGE_PX = 8;
const MOST_PX = 400;
// (The pop-up it's in has finished growing.)
const SETTLED_MS = 280;

// (beat: up one for each that's added, to open again for the next.)
export function HardwareNamePicker({ value, placeholder, beat, onType, onPick }: { value: string; placeholder: string; beat: number; onType: (text: string) => void; onPick: (item: CompanyHardware) => void }) {
  const page = useStockPage();
  const hardware = page.companyDoc?.hardwareSettings;
  const groups = useMemo(() => {
    const match = stockMatcher(page.items);
    const out = new Map<string, Array<{ item: CompanyHardware; key: string; code: string }>>();
    companyHardware(hardware).forEach((item, index) => {
      const need = { kind: "hardware" as const, name: item.name, brand: item.brand, code: item.code };
      const row = { item, key: `${index}`, code: match({ ...need, key: stockNeedKey(need), qty: 1 })?.code ?? "" };
      out.set(item.group, [...(out.get(item.group) ?? []), row]);
    });
    return Array.from(out, ([label, rows]) => ({ label, rows, drawer: rows[0].item.drawer }));
  }, [hardware, page.items]);
  const [open, setOpen] = useState(false);
  // Whose sizes it's on ("": the list itself), and whether that's just been left.
  const [inside, setInside] = useState("");
  const [left, setLeft] = useState(false);
  const [at, setAt] = useState("");
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // (One that's been picked: the whole list again.)
  const query = groups.some((group) => group.rows.some(({ item }) => item.name === value)) ? "" : value.trim();
  const shown = groups
    .filter((group) => !inside || group.label === inside)
    .map((group) => ({ ...group, rows: query ? group.rows.filter(({ item }) => matchesSearch(query, item.name, item.brand, item.code)) : group.rows, folded: group.drawer && !query && !inside }))
    .filter((group) => group.rows.length);
  const isOpen = open && (shown.length > 0 || Boolean(inside));
  const pickable = shown.flatMap((group) => (group.folded ? [] : group.rows.filter((row) => !row.code)));

  // (On a touch screen it's just the list: no keyboard over it until the box is tapped.)
  useEffect(() => {
    if (window.matchMedia("(hover: hover)").matches) inputRef.current?.focus({ preventScroll: true });
    const timer = window.setTimeout(() => setOpen(true), SETTLED_MS);
    return () => window.clearTimeout(timer);
  }, [beat]);

  // It keeps to its box, whichever side there's more room.
  useLayoutEffect(() => {
    if (!isOpen) return;
    let frame = 0;
    const place = () => {
      const menu = menuRef.current;
      const box = wrapRef.current?.getBoundingClientRect();
      if (menu && box) {
        const height = window.visualViewport?.height ?? window.innerHeight;
        const under = height - box.bottom - GAP_PX - EDGE_PX;
        const over = box.top - GAP_PX - EDGE_PX;
        const down = under >= 240 || under >= over;
        menu.style.left = `${box.left}px`;
        menu.style.width = `${box.width}px`;
        menu.style.maxHeight = `${Math.max(120, Math.min(MOST_PX, down ? under : over))}px`;
        menu.style.top = down ? `${box.bottom + GAP_PX}px` : "auto";
        menu.style.bottom = down ? "auto" : `${window.innerHeight - box.top + GAP_PX}px`;
        menu.style.transformOrigin = down ? "50% 0%" : "50% 100%";
      }
      frame = window.requestAnimationFrame(place);
    };
    place();
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!menuRef.current?.contains(target) && !wrapRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [isOpen]);

  const goInside = (label: string) => {
    setInside(label);
    setLeft(!label);
    setAt("");
    listRef.current?.scrollTo({ top: 0 });
  };
  const pick = (item: CompanyHardware) => {
    onPick(item);
    setOpen(false);
    setAt("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) setOpen(true);
      if (!pickable.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      const now = pickable.findIndex((row) => row.key === at);
      const next = pickable[now < 0 ? (step > 0 ? 0 : pickable.length - 1) : (now + step + pickable.length) % pickable.length];
      setAt(next.key);
      menuRef.current?.querySelector(`[data-row="${next.key}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      const row = isOpen ? pickable.find((other) => other.key === at) : undefined;
      if (!row) return;
      event.preventDefault();
      pick(row.item);
    } else if (event.key === "Tab") setOpen(false);
    else if (event.key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      if (inside) goInside("");
      else setOpen(false);
    }
  };

  return (
    <div ref={wrapRef} className="relative min-w-0 flex-1">
      <input
        ref={inputRef}
        className={`${glassFieldClass} !pr-10`}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-expanded={isOpen}
        aria-autocomplete="list"
        aria-controls="stock-hardware-list"
        onClick={() => setOpen(true)}
        onChange={(e) => {
          onType(e.target.value);
          setAt("");
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
      />
      {groups.length ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label="Your hardware"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOpen(!isOpen)}
          className="absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full transition hover:bg-[color-mix(in_srgb,var(--text-main)_8%,transparent)]"
          style={{ color: "var(--text-muted)" }}
        >
          <ChevronDown size={15} className={`transition-transform ${isOpen ? "rotate-180" : ""}`} />
        </button>
      ) : null}
      {isOpen
        ? createPortal(
            <div ref={menuRef} id="stock-hardware-list" role="listbox" aria-label="Your hardware" className="glass-menu-squeeze fixed flex flex-col overflow-hidden rounded-[10px] border shadow-[var(--shadow-md)] max-md:rounded-[14px]" style={GLASS_MENU_STYLE} onMouseDown={(e) => e.preventDefault()}>
              {inside ? (
                <div className={`${styles.listBar} shrink-0 border-b p-1 max-md:p-1.5`} style={{ borderColor: "var(--glass-border)" }}>
                  <button type="button" tabIndex={-1} aria-label="Back to all hardware" onClick={() => goInside("")} className={`${GLASS_MENU_ROW_CLASS} !pl-2 min-h-8 max-md:min-h-11`} style={{ color: "var(--text-main)" }}>
                    <ChevronLeft size={16} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{inside}</span>
                    <span style={{ color: "var(--text-muted)" }}>Back</span>
                  </button>
                </div>
              ) : null}
              <div ref={listRef} className={`${styles.listScroll} min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-1 max-md:p-1.5`}>
                {inside && !shown.length ? (
                  <p className="px-3 py-2 text-[12px] font-medium max-md:text-[15px]" style={{ color: "var(--text-muted)" }}>
                    No matches
                  </p>
                ) : null}
                <div key={inside} className={inside ? styles.listIn : left ? styles.listBack : ""}>
                  {shown.map((group) => (
                    <div key={group.label} role="group" aria-label={group.label}>
                      {group.folded ? (
                        <button type="button" tabIndex={-1} onClick={() => goInside(group.label)} className={`${GLASS_MENU_ROW_CLASS} min-h-8 max-md:min-h-11`} style={{ color: "var(--text-main)" }}>
                          <span className="min-w-0 flex-1 truncate">{group.label}</span>
                          <span style={{ color: "var(--text-muted)" }}>{group.rows.length}</span>
                          <ChevronRight size={14} className="shrink-0" style={{ color: "var(--text-muted)" }} />
                        </button>
                      ) : inside ? null : (
                        <p className="px-3 pb-0.5 pt-2 text-[11.5px] font-medium max-md:px-3.5 max-md:text-[13px]" style={{ color: "var(--text-muted)" }}>
                          {group.label}
                        </p>
                      )}
                      {group.folded
                        ? null
                        : group.rows.map(({ item, key, code }) => (
                            <button
                              key={key}
                              type="button"
                              role="option"
                              data-row={key}
                              tabIndex={-1}
                              aria-selected={item.name === value}
                              disabled={Boolean(code)}
                              title={code ? `Already in your stock at ${code}` : undefined}
                              onClick={() => pick(item)}
                              className={`${GLASS_MENU_ROW_CLASS} min-h-8 py-1 disabled:pointer-events-none max-md:min-h-11`}
                              style={{ color: "var(--text-main)", backgroundColor: key === at ? "color-mix(in srgb, var(--brand) 12%, transparent)" : undefined }}
                            >
                              <span className="min-w-0 flex-1" style={{ opacity: code ? 0.5 : 1 }}>
                                {item.label}
                              </span>
                              {code ? (
                                <CodeTile code={code} size="sm" />
                              ) : item.code ? (
                                <span className="max-w-[45%] shrink-0 truncate text-[11.5px] max-md:text-[13px]" style={{ color: "var(--text-muted)" }}>
                                  {item.code}
                                </span>
                              ) : null}
                            </button>
                          ))}
                    </div>
                  ))}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
