"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, Flag, Minus, Plus, ScanLine, Undo2 } from "lucide-react";
import { ScanCamera } from "@/components/scan-camera";
import { GlassSwitch } from "@/components/settings-ui";
import { glassShineStyle } from "@/lib/glass-shine";
import { partPathFromScan } from "@/lib/scan-link";
import { needAmount, shareOverNeeds, readStockScan, stockAmount, stockNumber, wholeNumber, type StockItem, type StockOffcut } from "@/lib/stock";
import type { StockEdit } from "@/lib/stock-data";
import { StockModal, type StockModalOpened } from "@/components/stock/stock-modal";
import { toOrderEdit } from "@/components/stock/stock-order-tab";
import { BigNumber, called, CodeTile, itemDetail, itemSize, lookOf, offcutDetail, offcutSize, Panel, PillButton, RoundButton, stateOf, Swatch, Tag, useStockPage } from "@/components/stock/stock-ui";

// Scanning a sticker (Stock's Scan button — or a phone's own camera, whose link comes straight here): point at it, then
// say how many were taken, added or counted. "Every scan takes 1" skips that: scan, scan, scan. A part's label opens the
// part in its project. (The Scan page does both, anywhere: app/(staff)/(app)/scan.)

export function StockScanner({ opened, counting, takeOne, onTakeOne, said, onUndo, onCode, onClose }: { opened: StockModalOpened; counting: boolean; takeOne: boolean; onTakeOne: (on: boolean) => void; said: string; onUndo?: () => void; onCode: (code: string, size: string) => void; onClose: () => void }) {
  const page = useStockPage();
  const [typed, setTyped] = useState("");
  const router = useRouter();
  const go = (text: string) => {
    const part = partPathFromScan(text);
    if (part) {
      router.push(part);
      return;
    }
    const { code, size } = readStockScan(text);
    if (code) onCode(code, size);
    else page.say("That isn't a CutSmart label");
  };
  return (
    <StockModal opened={opened} onClose={onClose} label="Scan a sticker" title={counting ? "Scan, count, next" : "Scan a sticker"} icon={<ScanLine />} width={460}>
      <div className="space-y-3">
        <ScanCamera active={opened.open} onText={go} />
        {said ? (
          <div role="status" className="flex min-h-11 items-center gap-3 rounded-[12px] px-3.5 py-1.5 text-[13.5px] font-semibold" style={{ backgroundColor: `color-mix(in srgb, ${onUndo ? "#16A34A" : "#64748B"} 15%, var(--panel-bg))`, color: "var(--text-main)" }}>
            <span className="min-w-0 flex-1">{said}</span>
            {onUndo ? (
              <PillButton size="sm" icon={<Undo2 size={14} />} onClick={onUndo}>
                Undo
              </PillButton>
            ) : null}
          </div>
        ) : null}
        {counting || !page.canEdit ? null : (
          <div className="flex min-h-11 items-center gap-3">
            <span className="flex-1 text-[14px] font-medium" style={{ color: "var(--text-main)" }}>
              Every scan takes 1
            </span>
            <GlassSwitch checked={takeOne} onChange={onTakeOne} ariaLabel="Every scan takes 1" />
          </div>
        )}
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!typed.trim()) return;
            go(typed);
            setTyped("");
          }}
        >
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Or type a code (A1)"
            aria-label="Type a code"
            autoCapitalize="characters"
            autoComplete="off"
            className="cs-own-fill h-11 min-w-0 flex-1 rounded-full border px-4 text-[16px] font-medium outline-none focus:border-[var(--brand)]"
            style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)", ["--field-bg" as string]: "var(--panel-bg)", ["--field-border" as string]: "var(--glass-border)" }}
          />
          <button type="submit" aria-label="Go" className="glass-shine inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border text-white" style={glassShineStyle("var(--brand)")}>
            <ArrowRight size={18} />
          </button>
        </form>
      </div>
    </StockModal>
  );
}

// One less of something taken off the shelf — never more than CutSmart has.
export function takeEdit(item: StockItem, n: number, job?: StockEdit["job"], why = ""): StockEdit {
  const by = -Math.min(n, item.qty);
  return { item, qtyBy: by, ...(job ? { job } : {}), log: { what: "took", by: -n, why } };
}

// Done with a sticker: what to say about it, and what it changes (saved where it's opened from, with its Undo there).
export type QuickDone = (said: string, edits?: StockEdit[]) => void;
type Mode = "take" | "add" | "count";
const MODES: Array<{ mode: Mode; label: string; color: string }> = [
  { mode: "take", label: "Take", color: "#DC2626" },
  { mode: "add", label: "Add", color: "#16A34A" },
  { mode: "count", label: "Count", color: "#007AFF" },
];

// `choices`: what's in the slot scanned — more than one, when there are a few sizes of the tape: `item` is the one picked.
export function StockQuickSheet({ opened, choices, item, onChoose, isCounted, offcut, counting, beat, onCounted, onUseOffcut, onDone, onClose }: { opened: StockModalOpened; choices: StockItem[]; item: StockItem | null; onChoose: (id: string) => void; isCounted: (id: string) => boolean; offcut: StockOffcut | null; counting: boolean; beat: number; onCounted: (item: StockItem, n: number) => void; onUseOffcut: (offcut: StockOffcut) => void; onDone: QuickDone; onClose: () => void }) {
  const first = item ?? choices[0];
  const name = first?.name ?? offcut?.name ?? "";
  const code = first?.code ?? offcut?.code ?? "";
  if (!first && !offcut) return null;
  return (
    <StockModal
      opened={opened}
      onClose={onClose}
      label={name}
      width={420}
      title={
        <span className="flex min-w-0 items-center gap-2.5 normal-case tracking-normal">
          <CodeTile code={code} />
          <span className="min-w-0 truncate text-[16px] font-semibold">{name}</span>
        </span>
      }
    >
      {choices.length > 1 ? (
        <div role="radiogroup" aria-label="Which size" className={`grid gap-1.5 ${item ? "mb-3.5" : ""}`}>
          {choices.map((choice) => {
            const on = choice.id === item?.id;
            return (
              <button
                key={choice.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => onChoose(choice.id)}
                className={`flex items-center gap-3 rounded-[14px] border px-3.5 text-left ${item ? "h-11" : "h-14"}`}
                style={{ borderColor: on ? "var(--brand)" : "var(--glass-border)", backgroundColor: on ? "color-mix(in srgb, var(--brand) 11%, var(--panel-bg))" : "var(--panel-bg)", color: "var(--text-main)" }}
              >
                <Swatch item={choice} size={item ? 18 : 24} />
                <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{itemSize(choice) || choice.name}</span>
                {isCounted(choice.id) ? <Check size={16} aria-label="Counted" style={{ color: "#16A34A" }} /> : null}
                <span className="shrink-0 text-[13.5px] font-medium">{stockAmount(choice, choice.qty)}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {item ? (
        <QuickItem key={`${item.id}-${beat}`} item={item} counting={counting} onCounted={onCounted} onDone={onDone} />
      ) : offcut ? (
        <div className="space-y-3">
          <Panel className="text-[14px] font-medium">
            <span style={{ color: "var(--text-main)" }}>
              {offcutSize(offcut)} · {offcutDetail(offcut)}
              {offcut.from ? <span style={{ color: "var(--text-muted)" }}> from {offcut.from}</span> : null}
            </span>
          </Panel>
          <Big color="#16A34A" onClick={() => onUseOffcut(offcut)}>
            Use it
          </Big>
        </div>
      ) : null}
    </StockModal>
  );
}

function Big({ color, disabled, onClick, children }: { color: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="glass-shine flex h-[52px] w-full items-center justify-center gap-2.5 rounded-full border text-[16px] font-semibold text-white transition active:brightness-95 disabled:opacity-45" style={glassShineStyle(color)}>
      <Check size={19} />
      {children}
    </button>
  );
}

function QuickItem({ item, counting, onCounted, onDone }: { item: StockItem; counting: boolean; onCounted: (item: StockItem, n: number) => void; onDone: QuickDone }) {
  const page = useStockPage();
  const isTape = item.kind === "tape";
  const { tapeStep, scanMode } = page.settings;
  const step = isTape ? tapeStep : 1;
  const has = item.qty;
  const startOf = (mode: Mode) => (mode === "count" ? wholeNumber(has) : mode === "add" ? wholeNumber(item.onTheWay) || (isTape ? 20 : 1) : isTape ? Math.min(10, wholeNumber(has) || 10) : 1);
  const [mode, setModeOnly] = useState<Mode>(counting ? "count" : scanMode);
  const [n, setN] = useState(() => startOf(counting ? "count" : scanMode));
  // How many's been picked (or typed): not just what it started on.
  const [picked, setPicked] = useState(false);
  const [jobId, setJobId] = useState("");
  const setMode = (next: Mode) => {
    setModeOnly(next);
    setN(startOf(next));
    setPicked(false);
    setJobId("");
  };
  const look = lookOf(page.looks, item);
  const state = stateOf(item, look);
  const color = MODES.find((row) => row.mode === mode)?.color ?? "#007AFF";
  const chips = isTape ? (mode === "count" ? [] : mode === "add" ? [10, 20, 50, 100] : [5, 10, 20, 50]) : item.kind === "hardware" ? [2, 4, 10, 20] : [1, 2, 5, 10];
  const lowest = mode === "count" ? 0 : 1;
  // (To the next round number: from 183, by 5s, 180 or 185.)
  const less = Math.max(lowest, (Math.ceil(n / step) - 1) * step);
  const more = (Math.floor(n / step) + 1) * step;
  const pick = (next: number) => {
    setN(next);
    setPicked(true);
  };
  const pickJob = (projectId: string, left: number) => {
    const on = jobId === projectId;
    setJobId(on ? "" : projectId);
    // (Tape for a job: as much as it needs, unless how much has been picked.)
    if (!on && isTape && !picked) setN(Math.max(1, Math.ceil(Math.min(left, has))));
  };

  const save = () => {
    if (mode === "count") {
      if (counting) {
        onCounted(item, n);
        onDone(`${called(item)}: ${stockAmount(item, n)}`);
        return;
      }
      const by = Math.round((n - has) * 1000) / 1000;
      onDone(`${called(item)} set to ${stockAmount(item, n)}`, [{ item, qtyBy: by, log: { what: "counted", by } }]);
      return;
    }
    if (mode === "add") {
      const came = Math.min(n, item.onTheWay);
      onDone(`Added ${stockAmount(item, n)} · ${called(item)}`, [{ item, qtyBy: n, ...(came ? { wayBy: -came } : {}), log: { what: came ? "arrived" : "added", by: n } }]);
      return;
    }
    const job = page.jobs.find((row) => row.projectId === jobId);
    const line = job?.lines.find((row) => row.item?.id === item.id);
    const taken = page.jobDocs.get(jobId)?.taken ?? {};
    const needs = line ? shareOverNeeds(line.needs, taken, n) : [];
    onDone(`Took ${stockAmount(item, n)} · ${called(item)}, ${stockAmount(item, Math.max(0, has - n))} left`, [takeEdit(item, n, needs.length ? { projectId: jobId, needs } : undefined, job?.name ?? "")]);
  };

  return (
    <div className="space-y-3.5">
      <Panel className="flex items-center gap-3">
        <Swatch item={item} size={34} />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold" style={{ color: "var(--text-main)" }}>
            {stockAmount(item, has)}
            <span className="font-normal" style={{ color: "var(--text-muted)" }}>
              {" "}
              in stock
            </span>
          </span>
          <span className="block truncate text-[12.5px]" style={{ color: "var(--text-muted)" }}>
            {itemDetail(item) || page.info(item.kind).label}
          </span>
        </span>
        {state ? <Tag tone={state.tone}>{state.text}</Tag> : null}
      </Panel>
      {page.canEdit ? (
        <>
          {counting ? null : (
            <div role="tablist" aria-label="What are you doing" className="grid grid-cols-3 gap-1 rounded-full p-1" style={{ backgroundColor: "color-mix(in srgb, var(--text-main) 8%, transparent)" }}>
              {MODES.map((row) => (
                <button
                  key={row.mode}
                  type="button"
                  role="tab"
                  aria-selected={mode === row.mode}
                  onClick={() => setMode(row.mode)}
                  className={`h-11 rounded-full text-[15px] font-semibold ${mode === row.mode ? "glass-shine border text-white" : ""}`}
                  style={mode === row.mode ? glassShineStyle(row.color) : { color: "var(--text-main)" }}
                >
                  {row.label}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center justify-center gap-6 py-1">
            <RoundButton color="red" size={54} label="Less" disabled={n <= lowest} onClick={() => pick(less)}>
              <Minus size={24} strokeWidth={2.6} />
            </RoundButton>
            <span className="text-center">
              <BigNumber value={n} label={isTape ? "Metres" : "How many"} className="block h-[54px] w-[132px] text-[48px] leading-[54px] tracking-[-1.5px]" onType={pick} />
              {isTape ? (
                <span className="text-[13px]" style={{ color: "var(--text-muted)" }}>
                  metres
                </span>
              ) : null}
            </span>
            <RoundButton color="green" size={54} label="More" onClick={() => pick(more)}>
              <Plus size={24} strokeWidth={2.6} />
            </RoundButton>
          </div>
          <div className="flex justify-center gap-2">
            {chips.map((chip) => (
              <PillButton key={chip} size="lg" on={n === chip} className="min-w-[56px] !px-3.5" onClick={() => pick(chip)}>
                {stockNumber(chip)}
              </PillButton>
            ))}
          </div>
          {mode === "take" && look.jobs.length ? (
            <div className="space-y-1.5">
              <p className="text-[13.5px] font-semibold" style={{ color: "var(--text-main)" }}>
                For a job?
              </p>
              {look.jobs.map((job) => {
                const on = jobId === job.projectId;
                return (
                  <button
                    key={job.projectId}
                    type="button"
                    aria-pressed={on}
                    onClick={() => pickJob(job.projectId, job.left)}
                    className="flex h-11 w-full items-center gap-2.5 rounded-[14px] border px-3.5 text-left text-[13.5px] font-medium"
                    style={{ borderColor: on ? "var(--brand)" : "var(--glass-border)", backgroundColor: on ? "color-mix(in srgb, var(--brand) 11%, var(--panel-bg))" : "var(--panel-bg)", color: "var(--text-main)" }}
                  >
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: job.color }} />
                    <span className="min-w-0 flex-1 truncate">{job.name}</span>
                    <span className="shrink-0 text-[12.5px]" style={{ color: "var(--text-muted)" }}>
                      needs {needAmount(item.kind, job.left)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
          <Big color={color} disabled={(mode === "take" && has <= 0) || n < lowest} onClick={save}>
            {counting
              ? `Counted ${stockAmount(item, n)}`
              : mode === "take"
                ? has <= 0
                  ? "None left to take"
                  : `Take ${stockAmount(item, n)}`
                : mode === "add"
                  ? `${item.onTheWay > 0 && n === item.onTheWay ? "Put away" : "Add"} ${stockAmount(item, n)}`
                  : `Set to ${stockAmount(item, n)}`}
          </Big>
          {counting ? null : page.toOrder.some((row) => row.id === item.id) ? (
            <Tag tone="low" className="!h-10 w-full">
              Already on the order list
            </Tag>
          ) : (
            <PillButton
              size="lg"
              icon={<Flag size={16} />}
              className="w-full !text-[14px]"
              onClick={() => onDone(`${called(item)} added to the order list`, [toOrderEdit(item, page.actor.name)])}
            >
              Running low, order more
            </PillButton>
          )}
        </>
      ) : null}
    </div>
  );
}

