"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlarmClock, Archive, ArrowRightLeft, Check, ChevronLeft, ChevronRight, ExternalLink, FolderPlus, ImagePlus, UserCheck } from "lucide-react";
import { GLASS_MENU_CLASS, GLASS_MENU_ROW_CLASS, GLASS_MENU_STYLE } from "@/components/glass-dropdown";
import { StatusMenuPanels, type StatusMenuStatus } from "@/components/status-menu-panels";
import { swallowNextClick } from "@/lib/swallow-dismiss-click";
import type { GlassModalOrigin } from "@/lib/use-glass-modal-pop-origin";

// A lead's quick actions: right-click one of the Leads page's cards or list rows, and the Dashboard's glass menu opens at
// the pointer (components/project-quick-actions-menu.tsx is the project one) — Open, Remind me…, then Move › (its statuses,
// slid over to their own panel with a back row at the top), Convert to Project, Assign User › (the company's staff, the
// same way) and Photos, then Archive. Each does what the lead pop-up's toolbar button of the same name does; the page
// passes them in (app/(staff)/(app)/leads/page.tsx).

export function leadQuickActionsAttrs(leadId: string) {
  return { "data-lead-actions": "true", "data-lead-actions-id": leadId };
}

// One right-click: the lead, the pointer, and what was right-clicked (Open grows the lead's pop-up out of it).
// `key`: new for every right-click, so right-clicking another lead starts the menu afresh.
export type LeadQuickActionsRequest = { key: number; leadId: string; x: number; y: number; source: HTMLElement };

let nextRequestKey = 0;

// Right-clicking an element marked with leadQuickActionsAttrs: its lead's menu, instead of the browser's (a text box keeps
// its own). A mouse's right-click only, or the keyboard's menu key — a long press on a touch screen is left as it was (it
// picks a card up to drag it). Heard before anything else on the page, so the column a card sits in doesn't open its own
// right-click menu as well (components/column-automations.tsx).
export function useLeadQuickActionsRequest() {
  const [request, setRequest] = useState<LeadQuickActionsRequest | null>(null);
  useEffect(() => {
    let lastPointerType = "";
    const onPointerDown = (event: PointerEvent) => {
      lastPointerType = event.pointerType;
    };
    const onContextMenu = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const element = target?.closest<HTMLElement>('[data-lead-actions="true"]');
      const leadId = String(element?.dataset.leadActionsId ?? "").trim();
      if (!element || !leadId || target?.closest("input, textarea, [contenteditable='true']")) return;
      // (A pointer event in most browsers; otherwise, the press it came from.)
      const pointerType = (event as Partial<PointerEvent>).pointerType || lastPointerType;
      if (pointerType === "touch") return;
      event.preventDefault();
      event.stopPropagation();
      // The keyboard's menu key has no pointer: under the element.
      const rect = element.getBoundingClientRect();
      const fromKeyboard = event.clientX === 0 && event.clientY === 0;
      nextRequestKey += 1;
      setRequest({
        key: nextRequestKey,
        leadId,
        x: fromKeyboard ? rect.left + 12 : event.clientX,
        y: fromKeyboard ? rect.bottom : event.clientY,
        source: element,
      });
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("contextmenu", onContextMenu, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("contextmenu", onContextMenu, true);
    };
  }, []);
  const close = useCallback(() => setRequest(null), []);
  return { request, close };
}

// A staff member, as the Assign pop-up lists them: their initials in their own colour.
export type LeadQuickActionsMember = { uid: string; name: string; color: string };

// What the menu needs to know about the lead.
export type LeadQuickActionsLead = { id: string; name: string; status: string; assignedUid: string; photoCount: number };

function initials(text: string) {
  const parts = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "U";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
}

const SLIDE = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
const EDGE_PX = 8;
const ROW_CLASS = `${GLASS_MENU_ROW_CLASS} h-8 max-md:h-11`;

// What the keyboard moves between: the buttons of the panel showing.
function visibleMenuItems(menu: HTMLElement | null): HTMLElement[] {
  return Array.from(menu?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? []).filter((el) => !el.closest('[aria-hidden="true"]'));
}

function MenuDivider() {
  return <div role="separator" className="mx-2 my-1 h-px" style={{ backgroundColor: "var(--glass-border)" }} />;
}

const rectOf = (element: HTMLElement): GlassModalOrigin => {
  const rect = element.getBoundingClientRect();
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
};

type SubPanel = "move" | "assign";

export type LeadQuickActionsMenuProps = {
  request: LeadQuickActionsRequest | null;
  onClose: () => void;
  // The lead it's open for (null — it's gone: the menu closes).
  lead: LeadQuickActionsLead | null;
  statuses: StatusMenuStatus[];
  members: LeadQuickActionsMember[];
  // Convert to Project: only for a role that can create projects.
  canConvert: boolean;
  // A status change of it being saved (Move's statuses wait).
  moving: boolean;
  onOpen: (leadId: string, source: HTMLElement) => void;
  // The rest that open a pop-up get where their row was (it's gone as the menu closes), to grow it out of.
  onRemind: (leadId: string, origin: GlassModalOrigin) => void;
  onMove: (leadId: string, status: string) => void;
  onConvert: (leadId: string) => void;
  onAssign: (leadId: string, uid: string) => void;
  onPhotos: (leadId: string, origin: GlassModalOrigin) => void;
  onArchive: (leadId: string, origin: GlassModalOrigin) => void;
};

export function LeadQuickActionsMenu(props: LeadQuickActionsMenuProps) {
  const { request, lead, onClose } = props;
  // (Its lead gone — archived, converted, or moved out of sight by someone else: closed.)
  const missing = Boolean(request) && !lead;
  useEffect(() => {
    if (missing) onClose();
  }, [missing, onClose]);
  if (!request || !lead) return null;
  return <LeadQuickActionsPopup key={request.key} {...props} request={request} lead={lead} />;
}

// The menu itself, for one right-click (keyed by it, so each starts on its first panel).
function LeadQuickActionsPopup({
  request,
  onClose,
  lead,
  statuses,
  members,
  canConvert,
  moving,
  onOpen,
  onRemind,
  onMove,
  onConvert,
  onAssign,
  onPhotos,
  onArchive,
}: LeadQuickActionsMenuProps & { request: LeadQuickActionsRequest; lead: LeadQuickActionsLead }) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  // Which panel's showing, and the one the second panel holds (kept as it slides back).
  const [showingSub, setShowingSub] = useState(false);
  const [subPanel, setSubPanel] = useState<SubPanel>("move");
  const { x, y } = request;

  // At the pointer — kept on the screen, again whenever its size changes (a panel taller or shorter than the last).
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const place = () => {
      const viewport = window.visualViewport;
      const viewLeft = viewport?.offsetLeft ?? 0;
      const viewTop = viewport?.offsetTop ?? 0;
      const viewWidth = viewport?.width ?? window.innerWidth;
      const viewHeight = viewport?.height ?? window.innerHeight;
      // (No taller than the room it's given off a lifted card — components/context-lift.tsx — where that's less.)
      const liftRoom = Number(menu.dataset.liftRoom) || 0;
      const fullRoom = viewHeight - EDGE_PX * 2;
      menu.style.maxHeight = `${Math.max(120, Math.floor(liftRoom ? Math.min(liftRoom, fullRoom) : fullRoom))}px`;
      const width = menu.offsetWidth;
      const height = menu.offsetHeight;
      const left = Math.max(viewLeft + EDGE_PX, Math.min(x, viewLeft + viewWidth - EDGE_PX - width));
      const top = Math.max(viewTop + EDGE_PX, Math.min(y, viewTop + viewHeight - EDGE_PX - height));
      menu.style.left = `${Math.round(left)}px`;
      menu.style.top = `${Math.round(top)}px`;
      // (It squeezes out of the pointer — .glass-menu-squeeze.)
      menu.style.transformOrigin = `${Math.round(Math.min(width, Math.max(0, x - left)))}px ${Math.round(Math.min(height, Math.max(0, y - top)))}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(menu);
    return () => observer.disconnect();
  }, [x, y]);

  // Closed by a press anywhere else, Escape, a scroll (not its own lists'), a resize, or the window losing focus. A press
  // that closes it doesn't also act on what it landed on — a right-click on another lead opens that one's instead.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      onClose();
      if (event.button === 0) swallowNextClick();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  // The keyboard: into the panel showing, as it opens or slides.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const items = visibleMenuItems(menuRef.current);
      const first = items.find((el) => !el.dataset.backRow) ?? items[0];
      first?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [showingSub, subPanel]);
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft" && showingSub) {
      event.preventDefault();
      setShowingSub(false);
      return;
    }
    const items = visibleMenuItems(menuRef.current);
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (event.key === "ArrowDown") next = current < 0 ? 0 : (current + 1) % items.length;
    else if (event.key === "ArrowUp") next = current <= 0 ? items.length - 1 : current - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    if (next === null) return;
    event.preventDefault();
    items[next]?.focus();
  };

  const slideTo = (panel: SubPanel) => {
    setSubPanel(panel);
    setShowingSub(true);
  };
  // A row that opens a pop-up: the menu closes, and the pop-up grows out of where the row was.
  const fromRow = (action: (leadId: string, origin: GlassModalOrigin) => void) => (event: ReactMouseEvent<HTMLButtonElement>) => {
    const origin = rectOf(event.currentTarget);
    onClose();
    action(lead.id, origin);
  };

  const row = (options: { icon: ReactNode; label: string; onClick: (event: ReactMouseEvent<HTMLButtonElement>) => void; sub?: boolean; danger?: boolean }) => (
    <button
      type="button"
      role="menuitem"
      onClick={options.onClick}
      aria-haspopup={options.sub ? "true" : undefined}
      className={ROW_CLASS}
      style={{ color: options.danger ? "var(--danger)" : "var(--text-main)" }}
    >
      <span className="inline-flex shrink-0">{options.icon}</span>
      <span className="min-w-0 flex-1 truncate">{options.label}</span>
      {options.sub ? <ChevronRight size={14} className="shrink-0 opacity-70" /> : null}
    </button>
  );

  const backRow = (icon: ReactNode, title: string) => (
    <>
      <button
        type="button"
        data-back-row="true"
        onClick={() => setShowingSub(false)}
        className={ROW_CLASS}
        style={{ color: "var(--text-main)" }}
        aria-label="Back"
        title="Back"
      >
        <ChevronLeft size={15} className="shrink-0" style={{ color: "var(--text-muted)" }} />
        <span className="inline-flex shrink-0">{icon}</span>
        <span className="min-w-0 flex-1 truncate">{title}</span>
      </button>
      <MenuDivider />
    </>
  );

  // ---- The panels ----

  const mainPanel = (
    <>
      {row({
        icon: <ExternalLink size={14} />,
        label: "Open",
        onClick: () => {
          onClose();
          onOpen(lead.id, request.source);
        },
      })}
      {row({ icon: <AlarmClock size={14} />, label: "Remind me…", onClick: fromRow(onRemind) })}
      <MenuDivider />
      {row({ icon: <ArrowRightLeft size={14} />, label: "Move", sub: true, onClick: () => slideTo("move") })}
      {canConvert
        ? row({
            icon: <FolderPlus size={14} />,
            label: "Convert to Project",
            onClick: () => {
              onClose();
              onConvert(lead.id);
            },
          })
        : null}
      {row({ icon: <UserCheck size={14} />, label: "Assign User", sub: true, onClick: () => slideTo("assign") })}
      {row({ icon: <ImagePlus size={14} />, label: `Photos (${lead.photoCount})`, onClick: fromRow(onPhotos) })}
      <MenuDivider />
      {row({ icon: <Archive size={14} />, label: "Archive", danger: true, onClick: fromRow(onArchive) })}
    </>
  );

  const movePanel = (
    <>
      {backRow(<ArrowRightLeft size={14} />, "Move")}
      <div role="listbox" aria-label="Move to">
        <StatusMenuPanels
          statuses={statuses}
          currentStatus={lead.status}
          currentSubStage=""
          disabled={moving}
          onSelect={(status) => {
            onClose();
            onMove(lead.id, status);
          }}
        />
      </div>
    </>
  );

  const pickedRowStyle = { backgroundColor: "color-mix(in srgb, var(--brand) 10%, transparent)" };
  const assignPanel = (
    <>
      {backRow(<UserCheck size={14} />, "Assign User")}
      <div role="listbox" aria-label="Assign to" className="glass-scroll max-h-[288px] overflow-y-auto max-md:max-h-[396px]">
        {members.map((member) => {
          const picked = member.uid === lead.assignedUid;
          return (
            <button
              key={member.uid}
              type="button"
              role="option"
              aria-selected={picked}
              onClick={() => {
                onClose();
                if (!picked) onAssign(lead.id, member.uid);
              }}
              className={ROW_CLASS}
              style={{ color: "var(--text-main)", ...(picked ? pickedRowStyle : null) }}
            >
              <span
                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                style={{ backgroundColor: member.color }}
              >
                {initials(member.name)}
              </span>
              <span className="min-w-0 flex-1 truncate">{member.name}</span>
              {picked ? <Check size={14} className="ml-auto shrink-0" style={{ color: "var(--brand)" }} /> : null}
            </button>
          );
        })}
        {!members.length ? (
          <p className="px-3 py-2 text-[12px] font-medium" style={{ color: "var(--text-muted)" }}>
            No staff members found.
          </p>
        ) : null}
      </div>
    </>
  );

  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={lead.name ? `${lead.name} actions` : "Lead actions"}
      className={`${GLASS_MENU_CLASS} w-[236px] max-w-[calc(100vw-16px)] max-md:w-[264px]`}
      style={{ ...GLASS_MENU_STYLE, left: x, top: y }}
      onKeyDown={onKeyDown}
      // (Right-clicking in the menu: no browser menu over it.)
      onContextMenu={(event) => event.preventDefault()}
    >
      {/* The panel showing sets the height; the other sits beside it, out of sight, as they slide. */}
      <div className="relative overflow-hidden">
        <div
          aria-hidden={showingSub}
          inert={showingSub}
          className={showingSub ? "pointer-events-none absolute inset-x-0 top-0" : "relative"}
          style={{ transform: showingSub ? "translateX(-100%)" : "translateX(0)", transition: SLIDE }}
        >
          {mainPanel}
        </div>
        <div
          aria-hidden={!showingSub}
          inert={!showingSub}
          className={showingSub ? "relative" : "pointer-events-none absolute inset-x-0 top-0"}
          style={{ transform: showingSub ? "translateX(0)" : "translateX(100%)", transition: SLIDE }}
        >
          {subPanel === "move" ? movePanel : assignPanel}
        </div>
      </div>
    </div>,
    document.body,
  );
}
