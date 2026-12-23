"use client";

import { useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { GlassModalHeader } from "@/components/glass-modal-header";
import { useGlassModalPopOrigin, type GlassModalOrigin } from "@/lib/use-glass-modal-pop-origin";

// The Stock page's pop-ups: the app's glass one, growing out of what opened it (a sheet from the bottom on a phone).
// `opened.source` is that; what's in it stays as it goes.
export type StockModalOpened = { open: boolean; origin: GlassModalOrigin; source: HTMLElement | null };
export const CLOSED: StockModalOpened = { open: false, origin: null, source: null };
export function openedFrom(source: HTMLElement | null): StockModalOpened {
  const rect = source?.getBoundingClientRect();
  return { open: true, origin: rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null, source };
}

export function StockModal({ opened, onClose, label, title, icon, width = 460, footer, headerExtra, children }: { opened: StockModalOpened; onClose: () => void; label: string; title: ReactNode; icon?: ReactNode; width?: number; footer?: ReactNode; headerExtra?: ReactNode; children: ReactNode }) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const shown = useGlassModalPopOrigin(opened.open, opened.origin, panelRef);
  if (!shown || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 flex items-center justify-center px-4 py-4" style={{ zIndex: 1700 }}>
      <button type="button" aria-label={`Close ${label}`} tabIndex={-1} onClick={onClose} className="glass-modal-backdrop absolute inset-0" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="glass-modal-panel relative flex max-h-[min(860px,94vh)] flex-col overflow-hidden"
        style={{ width: `min(${width}px, 96vw)` }}
      >
        <GlassModalHeader title={title} icon={icon} onClose={onClose}>
          {headerExtra}
        </GlassModalHeader>
        <div className="glass-scroll min-h-0 flex-1 overflow-auto px-5 py-4 max-sm:px-4">{children}</div>
        {footer ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t px-5 py-3.5 max-sm:px-4" style={{ borderColor: "var(--glass-border)" }}>
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
