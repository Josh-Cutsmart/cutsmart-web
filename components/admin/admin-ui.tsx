"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Search, type LucideIcon } from "lucide-react";
import { GlassModalHeader } from "@/components/glass-modal-header";
import { Segmented } from "@/components/settings-ui";
import { Skeleton, SkeletonGroup } from "@/components/skeleton";
import { loadAdminData } from "@/components/admin/admin-data";
import type { Tone } from "@/components/admin/admin-words";
import { contactInitials, readableTextOn } from "@/lib/contact-card";
import { useGlassModalPopOrigin, type GlassModalOrigin } from "@/lib/use-glass-modal-pop-origin";

// The back end's parts (components/admin/admin.css).

export const toneStyle = (tone: Tone) => (tone ? ({ "--ad-tone": `var(--ad-${tone})` } as React.CSSProperties) : undefined);

export function PageTitle({ title, detail, children }: { title: string; detail?: ReactNode; children?: ReactNode }) {
  return (
    <div className="ad-title">
      <div>
        <h1>{title}</h1>
        {detail ? <p className="ad-mute">{detail}</p> : null}
      </div>
      {children}
    </div>
  );
}

export function Card({ icon: Icon, title, detail, right, plain, children }: { icon?: LucideIcon; title?: string; detail?: ReactNode; right?: ReactNode; plain?: boolean; children?: ReactNode }) {
  return (
    <section className="ad-card">
      {title ? (
        <div className="ad-head">
          {Icon ? (
            <span className="ad-ic">
              <Icon size={14} />
            </span>
          ) : null}
          <div>
            <h2>{title}</h2>
            {detail ? <p className="ad-mute">{detail}</p> : null}
          </div>
          {right}
        </div>
      ) : null}
      {plain ? children : <div className="ad-body">{children}</div>}
    </section>
  );
}

export const Chip = ({ tone = "", children }: { tone?: Tone; children: ReactNode }) => (
  <span className="ad-chip" style={toneStyle(tone)}>
    {children}
  </span>
);

const HUES = ["#2f6bff", "#0f8a7e", "#b4560a", "#7c4ddb", "#c23b6e", "#3d7a2c", "#52677d"];
export function Avatar({ name, email = "", color = "" }: { name: string; email?: string; color?: string }) {
  const fill = /^#[0-9a-f]{6}$/i.test(color) ? color : HUES[[...(email || name)].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % HUES.length];
  return (
    <span className="ad-av" style={{ backgroundColor: fill, color: readableTextOn(fill) }} aria-hidden="true">
      {contactInitials(name, email)}
    </span>
  );
}

type ButtonProps = { icon?: LucideIcon; look?: "main" | "stop" | "red"; children: ReactNode; disabled?: boolean; title?: string };
const buttonClass = (look?: string) => `ad-btn${look ? ` is-${look}` : ""}`;
export function Button({ icon: Icon, look, children, submit, onClick, ...rest }: ButtonProps & { submit?: boolean; onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button
      type={submit ? "submit" : "button"}
      className={buttonClass(look)}
      onClick={(event) => {
        // (On a row that opens something itself.)
        event.stopPropagation();
        onClick?.(event);
      }}
      {...rest}
    >
      {Icon ? <Icon size={14} /> : null}
      {children}
    </button>
  );
}
export function LinkButton({ href, icon: Icon, children, outside }: { href: string; icon?: LucideIcon; children: ReactNode; outside?: boolean }) {
  const inside = (
    <>
      {Icon ? <Icon size={14} /> : null}
      {children}
    </>
  );
  if (outside || href.startsWith("mailto:")) {
    return (
      <a className="ad-btn" href={href} {...(outside ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
        {inside}
      </a>
    );
  }
  return (
    <Link className="ad-btn" href={href} onClick={(event) => event.stopPropagation()}>
      {inside}
    </Link>
  );
}

// A line in a card: what it is (and a few words more), and what's done with it on the right.
export function Row({ lead, title, detail, children }: { lead?: ReactNode; title: ReactNode; detail?: ReactNode; children?: ReactNode }) {
  return (
    <div className="ad-row">
      {lead}
      <div className="ad-grow">
        <p>{title}</p>
        {detail ? <p className="ad-mute">{detail}</p> : null}
      </div>
      {children}
    </div>
  );
}

export function Facts({ rows }: { rows: Array<[label: string, value: ReactNode] | null> }) {
  return (
    <dl className="ad-facts">
      {rows.map((row) =>
        row ? (
          <div key={row[0]}>
            <dt>{row[0]}</dt>
            <dd>{row[1]}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="ad-empty">{children}</p>;

export function Find({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return (
    <div className="ad-find">
      <Search size={15} />
      <input type="search" className="ad-f cs-glass-field" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </div>
  );
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: ReadonlyArray<readonly [value: T, label: string]>; onChange: (value: T) => void }) {
  return (
    <div className="ad-segs">
      <Segmented size="sm" pill value={value} options={options.map(([option, label]) => ({ value: option, label }))} onChange={onChange} />
    </div>
  );
}

// A page (or a pop-up) until what it shows has been read, or if it couldn't be.
export function Loading({ url, error }: { url: string; error: string }) {
  if (error) {
    return (
      <section className="ad-card ad-empty" role="alert">
        <p style={{ marginBottom: 10 }}>{error}</p>
        <Button onClick={() => void loadAdminData(url)}>Try again</Button>
      </section>
    );
  }
  return (
    <SkeletonGroup label="Loading" className="ad-stack">
      {[0, 1].map((card) => (
        <div key={card} className="ad-card ad-body" style={{ paddingTop: 12 }}>
          {[62, 88, 74, 81].map((width) => (
            <Skeleton key={width} className="mb-2.5 h-3.5 rounded-[6px]" style={{ width: `${width}%` }} />
          ))}
        </div>
      ))}
    </SkeletonGroup>
  );
}

// The pop-ups open, the one on top last: Escape closes that one.
const openPops: object[] = [];

// A pop-up, growing out of what opened it (on a phone, up from the bottom).
export function Pop({ open, origin, onClose, title, width = 500, children }: { open: boolean; origin: GlassModalOrigin; onClose: () => void; title: ReactNode; width?: number; children: ReactNode }) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const showing = useGlassModalPopOrigin(open, origin, panelRef);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const pop = {};
    openPops.push(pop);
    const back = document.activeElement;
    const focus = window.requestAnimationFrame(() => {
      if (!panelRef.current?.contains(document.activeElement)) panelRef.current?.focus({ preventScroll: true });
    });
    const onKey = (event: KeyboardEvent) => {
      // (A menu open in it closes by itself first.)
      if (event.key !== "Escape" || event.defaultPrevented || openPops.at(-1) !== pop) return;
      event.preventDefault();
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(focus);
      window.removeEventListener("keydown", onKey);
      openPops.splice(openPops.indexOf(pop), 1);
      if (back instanceof HTMLElement) back.focus({ preventScroll: true });
    };
  }, [open]);
  if (!showing || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[2400] flex items-center justify-center px-4 py-4">
      <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} className="glass-modal-backdrop absolute inset-0" />
      <div ref={panelRef} role="dialog" aria-modal="true" tabIndex={-1} className="glass-modal-panel ad ad-pop relative z-[2401] w-full outline-none" style={{ maxWidth: width }}>
        <GlassModalHeader title={title} onClose={onClose} />
        <div className="ad-pop-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
