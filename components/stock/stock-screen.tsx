"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ListChecks, Maximize2, MoveRight, Plus, Printer, ScanLine, Settings, ShoppingCart } from "lucide-react";
import { BoardTitleBar } from "@/components/board-title-bar";
import { useFloatingNotice } from "@/components/floating-notice";
import { GLASS_MENU_CLASS, GLASS_MENU_ROW_CLASS, GLASS_MENU_STYLE, glassMenuHeight } from "@/components/glass-dropdown";
import { SkeletonCards } from "@/components/skeleton";
import { StockAddModal, StockFillModal } from "@/components/stock/stock-add-modal";
import { countOff, StockCountTab, type StockCounts } from "@/components/stock/stock-count-tab";
import { StockHistoryTab } from "@/components/stock/stock-history-tab";
import { StockItemModal } from "@/components/stock/stock-item-modal";
import { StockJobsTab } from "@/components/stock/stock-jobs-tab";
import { StockListTab, type StockListView } from "@/components/stock/stock-list-tab";
import { CLOSED, openedFrom, type StockModalOpened } from "@/components/stock/stock-modal";
import { StockOrderTab, toOrderEdit } from "@/components/stock/stock-order-tab";
import { StockQuickSheet, StockScanner, type QuickDone } from "@/components/stock/stock-scan";
import { StockStickersTab } from "@/components/stock/stock-stickers-tab";
import { PillButton, STOCK_COLOR, STOCK_ICON, StockPageProvider, type StockPage, type StockPrefill, type StockTabKey } from "@/components/stock/stock-ui";
import { useUndo } from "@/components/undo-bar";
import { useCompanyFormats } from "@/lib/company-formats";
import { normalizeStockCode, STOCK_SECTIONS, stockAmount, type StockItem, type StockKind, type StockOffcut, type StockSection } from "@/lib/stock";
import { addStockOffcut, editStock, removeStockOffcut, undoStockEdit, type StockActor, type StockEdit } from "@/lib/stock-data";
import { useStock } from "@/lib/use-stock";
import { useStockSession } from "@/lib/use-stock-session";

// The Stock page (the sidebar's): its tabs, and the pop-ups any of them can open. A sticker's link (/stock?scan=A1 — from
// a phone's own camera) opens what's kept there: on a phone to take, add or count it straight away; on a computer, its
// line in the list.

const TABS: Array<{ key: StockTabKey; label: string }> = [
  { key: "stock", label: "Stock" },
  { key: "order", label: "To order" },
  { key: "jobs", label: "Jobs" },
  { key: "count", label: "Stocktake" },
  { key: "stickers", label: "Stickers" },
  { key: "history", label: "History" },
];
const VIEW_KEY = "cutsmart_stock_view";
const TAKE_ONE_KEY = "cutsmart_stock_take_one";
const countsKey = (companyId: string) => `cutsmart_stocktake:${companyId}`;
// (A count left half done is there to carry on with for this long.)
const COUNT_KEPT_MS = 4 * 86_400_000;

function readSaved<T>(key: string): T | null {
  try {
    return JSON.parse(window.localStorage.getItem(key) || "null") as T | null;
  } catch {
    return null;
  }
}
function keep(key: string, value: unknown) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage unavailable — just not remembered.
  }
}
// (Stickers' links opened since the page loaded: once each. Next can go back to the address it first loaded, scan and all,
// when the sidebar's Stock is pressed.)
const openedLinks = new Set<string>();
const onPhone = () => window.matchMedia("(max-width: 767px), (pointer: coarse)").matches;

export function StockScreen({ companyId, actor, canEdit, canSetUp, seesAllJobs }: { companyId: string; actor: StockActor; canEdit: boolean; canSetUp: boolean; seesAllJobs: boolean }) {
  useCompanyFormats();
  const state = useStock({ companyId, uid: actor.uid, seesAllJobs, canEdit });
  if (state.status === "off" || state.status === "error") {
    return (
      <div className="rounded-[14px] border p-6 text-[13px] font-medium" style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-muted)", color: "var(--text-main)" }}>
        <p>{state.status === "off" ? "Stock isn't switched on for your company yet. Please try again in a little while." : "Couldn't load your stock. The connection may be slow or offline."}</p>
        <button type="button" onClick={state.retry} className="mt-3 inline-flex h-9 items-center rounded-full border px-3.5 text-[12px] font-semibold hover:brightness-95" style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }}>
          Retry
        </button>
      </div>
    );
  }
  if (state.status === "loading") return <SkeletonCards count={4} label="Loading your stock" />;
  return <ReadyScreen state={state} companyId={companyId} actor={actor} canEdit={canEdit} canSetUp={canSetUp} />;
}

function ReadyScreen({ state, companyId, actor, canEdit, canSetUp }: { state: ReturnType<typeof useStock>; companyId: string; actor: StockActor; canEdit: boolean; canSetUp: boolean }) {
  const { items, offcuts } = state;
  const notice = useFloatingNotice({ overUndo: true });
  const offerUndo = useUndo();
  const [tab, setTab] = useState<StockTabKey>("stock");
  const [asked, setView] = useState<StockListView>(() => {
    const saved = readSaved<{ section?: StockSection; rack?: boolean }>(VIEW_KEY);
    const section = STOCK_SECTIONS.find((value) => value === saved?.section) ?? "boards";
    return { section, rack: section === "tape" && saved?.rack === true, query: "", only: "" };
  });
  // (A category that isn't kept any more — Company Settings › Stock: the first one that is.)
  const section = state.sections.includes(asked.section) ? asked.section : state.sections[0];
  const view = section === asked.section ? asked : { ...asked, section, rack: false };
  const onView = (patch: Partial<StockListView>) => {
    const next = { ...view, ...patch };
    setView(next);
    if (patch.section || patch.rack !== undefined) keep(VIEW_KEY, { section: next.section, rack: next.rack });
  };

  // What's open: each keeps what it was about while it goes away.
  const [itemPop, setItemPop] = useState<{ opened: StockModalOpened; id: string; moving: boolean }>({ opened: CLOSED, id: "", moving: false });
  const [addPop, setAddPop] = useState<{ opened: StockModalOpened; section: StockSection; prefill?: StockPrefill; beat: number }>({ opened: CLOSED, section: "boards", beat: 0 });
  const [fillPop, setFillPop] = useState<{ opened: StockModalOpened; kind: StockKind; beat: number }>({ opened: CLOSED, kind: "boards", beat: 0 });
  const [scanPop, setScanPop] = useState<{ opened: StockModalOpened; said: string; undo?: () => void }>({ opened: CLOSED, said: "" });
  const [quickPop, setQuickPop] = useState<{ opened: StockModalOpened; id: string; beat: number; scanning: boolean }>({ opened: CLOSED, id: "", beat: 0, scanning: false });
  const [menu, setMenu] = useState<{ id: string; left: number; top: number } | null>(null);
  const [takeOne, setTakeOneOnly] = useState(() => readSaved<boolean>(TAKE_ONE_KEY) === true);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [lit, setLit] = useState({ id: "", beat: 0 });

  const [countAsked, setCountKind] = useState<StockKind>("tape");
  const countKind = state.kinds.includes(countAsked) ? countAsked : (state.kinds[0] ?? "tape");
  const [countQuery, setCountQuery] = useState("");
  const [counts, setCountsOnly] = useState<StockCounts>(() => {
    const saved = readSaved<{ counts?: StockCounts; atMs?: number }>(countsKey(companyId));
    return saved?.counts && Date.now() - (saved.atMs ?? 0) < COUNT_KEPT_MS ? saved.counts : {};
  });
  const setCounts = (next: StockCounts) => {
    setCountsOnly(next);
    keep(countsKey(companyId), Object.keys(next).length ? { counts: next, atMs: Date.now() } : null);
  };
  const countItem = (item: StockItem, n: number) => setCounts({ ...counts, [item.id]: { n, was: item.qty } });

  const say = notice.show;
  const save = (edits: StockEdit[], message?: string) => {
    if (!edits.length) return;
    void editStock(companyId, actor, edits).then((ok) => {
      if (!ok) say("Couldn't save that. Check your connection and try again.");
    });
    if (message) offerUndo(message, () => editStock(companyId, actor, edits.map(undoStockEdit)));
  };

  const itemById = (id: string) => items.find((item) => item.id === id) ?? null;

  // (What's changed while a pop-up's open is one line in the history, as it's closed.)
  const { changeAmount, changeDetails, endSession } = useStockSession({ open: itemPop.opened.open || scanPop.opened.open, companyId, actor, itemById, save });
  // (Scanning: its Undo is on the scan sheet, by what was just done, as the bar would cover the sheet's buttons.)
  const undoHere = (edits: StockEdit[], said: string) => () => {
    save(edits.map(undoStockEdit));
    setScanPop((prev) => ({ ...prev, said: `Undone: ${said}`, undo: undefined }));
  };

  const light = useCallback((id: string) => setLit((prev) => ({ id, beat: prev.beat + 1 })), []);
  useEffect(() => {
    if (!lit.id) return;
    // (Once its list is up.)
    const timer = window.setTimeout(() => {
      const row = Array.from(document.querySelectorAll<HTMLElement>("[data-stock-row]")).find((el) => el.dataset.stockRow === lit.id && el.getClientRects().length);
      row?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [lit]);

  const page: StockPage = {
    ...state,
    companyId,
    actor,
    canEdit,
    canSetUp,
    itemById,
    save,
    changeAmount,
    changeDetails,
    endSession,
    say,
    openItem: (id, source, options) => {
      setMenu(null);
      setItemPop({ opened: openedFrom(source), id, moving: options?.move === true });
    },
    openAdd: (section, source, prefill) => setAddPop((prev) => ({ opened: openedFrom(source), section, prefill, beat: prev.beat + 1 })),
    openFill: (kind, source) => setFillPop((prev) => ({ opened: openedFrom(source), kind, beat: prev.beat + 1 })),
    openMenu: (item, event: ReactMouseEvent<HTMLElement>) => {
      event.preventDefault();
      const rows = canEdit ? 4 : 2;
      setMenu({ id: item.id, left: Math.max(8, Math.min(event.clientX, window.innerWidth - 236)), top: Math.max(8, Math.min(event.clientY, window.innerHeight - glassMenuHeight(rows, onPhone()) - 8)) });
    },
    printStickers: (ids) => {
      setPicked(new Set(ids));
      setTab("stickers");
    },
    lit,
    light,
  };

  // ---- Scanning ----
  const counting = tab === "count";
  const openQuick = (id: string, scanning: boolean) => setQuickPop((prev) => ({ opened: { ...CLOSED, open: true }, id, beat: prev.beat + 1, scanning }));
  // A sticker scanned (or its code typed, or its link opened).
  const onCode = (code: string, scanning: boolean) => {
    const item = items.find((row) => row.code === code);
    const offcut = item ? null : offcuts.find((row) => row.code === code) ?? null;
    if (!item && !offcut) {
      if (scanning) setScanPop((prev) => ({ ...prev, said: `Nothing in your stock is at ${code}`, undo: undefined }));
      else say(`Nothing in your stock is at ${code}`);
      return;
    }
    // (Not tape: how many metres has to be said.)
    if (item && scanning && takeOne && item.kind !== "tape" && !counting && canEdit) {
      if (item.qty <= 0) setScanPop((prev) => ({ ...prev, said: `${item.name}: none left to take`, undo: undefined }));
      else {
        const by = Math.min(1, item.qty);
        const said = `Took 1 · ${item.name}, ${stockAmount(item, Math.max(0, item.qty - 1))} left`;
        changeAmount(item, -by);
        setScanPop((prev) => ({
          ...prev,
          said,
          undo: () => {
            changeAmount(item, by);
            setScanPop((now) => ({ ...now, said: `Undone: ${said}`, undo: undefined }));
          },
        }));
      }
      return;
    }
    if (scanning) setScanPop({ opened: CLOSED, said: "" });
    const id = item?.id ?? offcut?.id ?? "";
    if (item && counting) {
      setCountKind(item.kind);
      setCountQuery("");
      light(id);
      openQuick(id, scanning);
      return;
    }
    setTab("stock");
    onView({ section: item?.kind ?? "offcuts", query: "", only: "", rack: false });
    light(id);
    if (onPhone()) openQuick(id, scanning);
  };
  // (Its link: once, then the address goes back to the page's own, so reloading doesn't open it again.)
  const linked = normalizeStockCode(useSearchParams().get("scan"));
  const onCodeRef = useRef(onCode);
  useEffect(() => {
    onCodeRef.current = onCode;
  });
  useEffect(() => {
    if (!linked) return;
    const timer = window.setTimeout(() => {
      window.history.replaceState(null, "", window.location.pathname);
      if (openedLinks.has(linked)) return;
      openedLinks.add(linked);
      onCodeRef.current(linked, false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [linked]);
  const quickDone: QuickDone = (said, edits) => {
    const again = quickPop.scanning;
    setQuickPop((prev) => ({ ...prev, opened: CLOSED }));
    if (edits) save(edits, again ? undefined : said);
    if (again) setScanPop({ opened: { ...CLOSED, open: true }, said, undo: edits && undoHere(edits, said) });
  };
  const useOffcut = (offcut: StockOffcut) => {
    void removeStockOffcut(companyId, actor, offcut, "used").then((ok) => {
      if (!ok) say("Couldn't save that. Check your connection and try again.");
    });
    const said = `Used offcut ${offcut.code} · ${offcut.name}`;
    const back = () => addStockOffcut(companyId, actor, offcut, "undone");
    if (!quickPop.scanning) offerUndo(said, back);
    setQuickPop((prev) => ({ ...prev, opened: CLOSED }));
    if (quickPop.scanning) {
      setScanPop({
        opened: { ...CLOSED, open: true },
        said,
        undo: () => {
          void back();
          setScanPop((prev) => ({ ...prev, said: `Undone: ${said}`, undo: undefined }));
        },
      });
    }
  };

  const finishCount = () => {
    const edits = Object.entries(counts).flatMap(([id, count]): StockEdit[] => {
      const item = itemById(id);
      const by = countOff(count);
      return item && by ? [{ item, qtyBy: by, log: { what: "counted", by, why: "Stocktake" } }] : [];
    });
    setCounts({});
    if (edits.length) save(edits, `Stocktake saved · ${edits.length === 1 ? "1 line" : `${edits.length} lines`} corrected`);
    else say("Stocktake done. Everything matched.");
  };

  // ---- The right-click menu ----
  const menuRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [menu]);
  const menuItem = menu ? itemById(menu.id) : null;
  const menuRow = (label: string, icon: ReactNode, onSelect: () => void) => (
    <button
      type="button"
      role="menuitem"
      className={`${GLASS_MENU_ROW_CLASS} h-8 max-md:h-11`}
      style={{ color: "var(--text-main)" }}
      onClick={() => {
        setMenu(null);
        onSelect();
      }}
    >
      {icon}
      {label}
    </button>
  );
  const rowOf = (id: string) => Array.from(document.querySelectorAll<HTMLElement>("[data-stock-row]")).find((el) => el.dataset.stockRow === id) ?? null;

  const info = state.info(section);
  const pickedSet = useMemo(() => new Set(picked), [picked]);

  return (
    <StockPageProvider value={page}>
      <div className="space-y-2 pb-20">
        {/* (Its name, its tabs and its buttons all along the one line, where there's room.) */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <BoardTitleBar icon={STOCK_ICON} title="Stock" color={STOCK_COLOR} count={items.length + offcuts.length} />
          <nav aria-label="Stock" className="hide-scrollbar order-last -mx-1 flex w-full min-w-0 gap-0.5 overflow-x-auto px-1 min-[1360px]:order-none min-[1360px]:mx-0 min-[1360px]:w-auto min-[1360px]:flex-1 min-[1360px]:px-0">
            {TABS.map(({ key, label }) => {
              const on = tab === key;
              const count = key === "order" ? state.toOrder.length : 0;
              return (
                <button
                  key={key}
                  type="button"
                  aria-current={on ? "page" : undefined}
                  onClick={(e) => {
                    setTab(key);
                    setMenu(null);
                    // (All of it seen, where they don't all fit.)
                    e.currentTarget.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
                  }}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[14px] font-medium transition"
                  style={
                    on
                      ? { color: "var(--brand)", borderColor: "color-mix(in srgb, var(--brand) 65%, var(--panel-bg))", background: "linear-gradient(180deg, var(--panel-bg), color-mix(in srgb, var(--brand) 12%, var(--panel-bg)))", boxShadow: "0 2px 8px rgba(0,122,255,0.12)" }
                      : { color: "var(--text-muted)", borderColor: "transparent" }
                  }
                >
                  {label}
                  {count ? (
                    <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10.5px] font-semibold" style={{ backgroundColor: "color-mix(in srgb, currentColor 14%, transparent)" }}>
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {canSetUp ? (
              <Link href="/company-settings?section=stock" title="Stock settings" aria-label="Stock settings" className="glass-shine glass-shine-neutral inline-flex h-8 w-8 items-center justify-center rounded-full border transition hover:brightness-95" style={{ color: "var(--text-main)" }}>
                <Settings size={15} />
              </Link>
            ) : null}
            <PillButton icon={<ScanLine size={15} />} ariaLabel="Scan" onClick={(e) => setScanPop({ opened: openedFrom(e.currentTarget), said: "" })}>
              <span className="max-sm:hidden">Scan</span>
            </PillButton>
            {tab === "stock" && canEdit ? (
              <>
                {section !== "offcuts" && items.some((item) => item.kind === section) ? (
                  <PillButton icon={<ListChecks size={15} />} ariaLabel="Add from your lists" title="Add from your lists" onClick={(e) => page.openFill(section, e.currentTarget)}>
                    <span className="max-sm:hidden">From your lists</span>
                  </PillButton>
                ) : null}
                <PillButton color="var(--brand)" icon={<Plus size={15} />} ariaLabel={info.addLabel} onClick={(e) => page.openAdd(section, e.currentTarget)}>
                  <span className="max-sm:hidden">{info.addLabel}</span>
                  <span className="sm:hidden">Add</span>
                </PillButton>
              </>
            ) : null}
          </div>
        </div>

        {tab === "stock" ? <StockListTab view={view} onView={onView} onOrderTab={() => setTab("order")} /> : null}
        {tab === "order" ? <StockOrderTab /> : null}
        {tab === "jobs" ? <StockJobsTab /> : null}
        {tab === "count" ? <StockCountTab kind={countKind} onKind={setCountKind} query={countQuery} onQuery={setCountQuery} counts={counts} onCount={countItem} onFinish={finishCount} /> : null}
        {tab === "stickers" ? <StockStickersTab picked={pickedSet} onPicked={setPicked} /> : null}
        {tab === "history" ? <StockHistoryTab /> : null}
      </div>

      <StockItemModal item={itemById(itemPop.id)} opened={itemPop.opened} moving={itemPop.moving} onMoving={(moving) => setItemPop((prev) => ({ ...prev, moving }))} onClose={() => setItemPop((prev) => ({ ...prev, opened: { ...prev.opened, open: false } }))} />
      <StockAddModal opened={addPop.opened} section={addPop.section} prefill={addPop.prefill} beat={addPop.beat} onClose={() => setAddPop((prev) => ({ ...prev, opened: { ...prev.opened, open: false } }))} />
      <StockFillModal opened={fillPop.opened} kind={fillPop.kind} beat={fillPop.beat} onClose={() => setFillPop((prev) => ({ ...prev, opened: { ...prev.opened, open: false } }))} />
      <StockScanner
        opened={scanPop.opened}
        counting={counting}
        takeOne={takeOne}
        onTakeOne={(on) => {
          setTakeOneOnly(on);
          keep(TAKE_ONE_KEY, on);
        }}
        said={scanPop.said}
        onUndo={scanPop.undo}
        onCode={(code) => onCode(code, true)}
        onClose={() => setScanPop((prev) => ({ ...prev, opened: { ...prev.opened, open: false } }))}
      />
      <StockQuickSheet
        opened={quickPop.opened}
        item={itemById(quickPop.id)}
        offcut={offcuts.find((offcut) => offcut.id === quickPop.id) ?? null}
        counting={counting}
        beat={quickPop.beat}
        onCounted={countItem}
        onUseOffcut={useOffcut}
        onDone={quickDone}
        onClose={() => setQuickPop((prev) => ({ ...prev, opened: CLOSED }))}
      />
      {menu && menuItem
        ? createPortal(
            <div ref={menuRef} role="menu" aria-label={menuItem.name} className={GLASS_MENU_CLASS} style={{ ...GLASS_MENU_STYLE, left: menu.left, top: menu.top, width: 228 }} onContextMenu={(e) => e.preventDefault()}>
              {menuRow("Open", <Maximize2 size={14} />, () => page.openItem(menuItem.id, rowOf(menuItem.id)))}
              {menuRow("Print its sticker", <Printer size={14} />, () => page.printStickers([menuItem.id]))}
              {canEdit && !state.toOrder.some((item) => item.id === menuItem.id)
                ? menuRow("Add to order list", <ShoppingCart size={14} />, () => save([toOrderEdit(menuItem, actor.name)], `${menuItem.name} added to the order list`))
                : null}
              {canEdit && menuItem.kind === "tape" ? menuRow(`Move to another ${state.info("tape").place.toLowerCase()}`, <MoveRight size={14} />, () => page.openItem(menuItem.id, rowOf(menuItem.id), { move: true })) : null}
            </div>,
            document.body,
          )
        : null}
      {notice.element}
    </StockPageProvider>
  );
}
