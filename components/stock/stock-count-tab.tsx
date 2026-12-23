"use client";

import { Check } from "lucide-react";
import { stockAmount, stockNumber, type StockItem, type StockKind } from "@/lib/stock";
import { called, CodeTile, DashedBox, itemMatches, ItemName, itemSize, litClass, PillButton, SearchBox, SectionPicker, StockBubble, StockCard, Tag, TONES, useStockPage } from "@/components/stock/stock-ui";
import styles from "@/components/stock/stock.module.css";

// Stock › Stocktake: count what's there against what CutSmart says — typed here, or scanned one after another on a phone.
// Nothing changes until the count's finished, when anything that's different is put right.

// What's been counted, and what CutSmart said there was then (someone taking one after it's been counted still counts).
export type StockCounts = Record<string, { n: number; was: number }>;
export const countOff = (count: { n: number; was: number }) => {
  const off = Math.round((count.n - count.was) * 1000) / 1000;
  // (Counted to the metre: part of one either way is the same.)
  return Math.abs(off) < 0.5 && !Number.isInteger(count.was) ? 0 : off;
};

const GRID = "grid items-center gap-x-2 grid-cols-[auto_minmax(0,1fr)_56px_78px] sm:gap-x-3 lg:grid-cols-[52px_minmax(130px,1.6fr)_minmax(90px,0.8fr)_104px_92px_96px]";

export function StockCountTab({ kind, onKind, query, onQuery, counts, onCount, onFinish }: { kind: StockKind; onKind: (kind: StockKind) => void; query: string; onQuery: (query: string) => void; counts: StockCounts; onCount: (item: StockItem, n: number) => void; onFinish: () => void }) {
  const page = useStockPage();
  const info = page.info(kind);
  const all = page.items.filter((item) => item.kind === kind);
  const shown = all.filter((item) => itemMatches(item, query));
  const done = all.filter((item) => counts[item.id]).length;
  const counted = Object.keys(counts).length;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <SectionPicker sections={page.kinds} value={kind} onChange={onKind} />
        <SearchBox value={query} onChange={onQuery} placeholder="Search what you're counting" className="flex-[1_1_200px]" />
        <PillButton color={TONES.ok} icon={<Check size={15} />} disabled={!counted || !page.canEdit} onClick={onFinish}>
          Finish the count{counted ? ` (${counted})` : ""}
        </PillButton>
      </div>
      <StockCard
        color={info.color}
        title={info.label}
        count={`${done} of ${all.length} counted`}
        bodyClassName="px-2 pb-2"
        action={
          <span className="block h-2 w-[min(320px,40vw)] overflow-hidden rounded-full" style={{ backgroundColor: "color-mix(in srgb, var(--text-main) 11%, transparent)" }}>
            <span className="block h-full rounded-full transition-[width] duration-300" style={{ width: `${Math.round((done / Math.max(1, all.length)) * 100)}%`, backgroundColor: info.color }} />
          </span>
        }
      >
        <div className={`${GRID} px-2 pb-1 pt-1.5 text-[10px] font-medium uppercase tracking-[0.7px] max-lg:hidden`} style={{ color: "var(--text-main)" }}>
          <span>{info.place}</span>
          <span>Name</span>
          <span>CutSmart says</span>
          <span className="text-center">Counted</span>
          <span />
          <span />
        </div>
        <div className="space-y-0.5 max-lg:pt-2">
          {shown.map((item) => {
            const count = counts[item.id];
            const off = count ? countOff(count) : 0;
            const matches = () => onCount(item, item.qty);
            const tag = count ? <Tag tone={off ? "short" : "ok"}>{off ? `${off > 0 ? "+" : "−"}${stockNumber(Math.abs(off))}${item.kind === "tape" ? " m" : ""}` : "Matches"}</Tag> : null;
            const button =
              !count && page.canEdit ? (
                <PillButton size="sm" onClick={matches}>
                  Matches
                </PillButton>
              ) : null;
            return (
              <div key={item.id} data-stock-row={item.id} className={`${styles.row} ${litClass(page, item.id)} ${GRID} min-h-8 scroll-mt-24 px-2 max-lg:py-[3px]`} style={{ color: "var(--text-main)" }}>
                <CodeTile code={item.code} />
                <span className="min-w-0">
                  <span className="max-sm:hidden">
                    <ItemName item={item} detail />
                  </span>
                  <span className="line-clamp-2 text-[13px] font-medium leading-tight sm:hidden">
                    {item.name}
                    {item.kind === "tape" ? <span className="whitespace-nowrap font-normal" style={{ color: "var(--text-muted)" }}> {itemSize(item)}</span> : null}
                  </span>
                  <span className="block text-[11.5px] lg:hidden" style={{ color: "var(--text-muted)" }}>
                    <span className="max-sm:hidden">CutSmart says </span>
                    <span className="sm:hidden">Says </span>
                    {stockAmount(item, item.qty)}
                  </span>
                </span>
                <span className="text-[12.5px] font-medium max-lg:hidden">{stockAmount(item, item.qty)}</span>
                <span className={styles.live}>
                  <StockBubble kind={item.kind} value={count ? count.n : 0} blank={!count} label={`Counted ${called(item)}`} onCommit={(n) => onCount(item, n)} />
                </span>
                <span className="flex max-lg:hidden">{tag}</span>
                <span className={`${styles.live} flex justify-end`}>
                  <span className="lg:hidden">{tag}</span>
                  {button}
                </span>
              </div>
            );
          })}
          {shown.length === 0 ? <DashedBox color={info.color}>{all.length ? `Nothing called "${query.trim()}" in ${info.label}` : `Nothing in ${info.label.toLowerCase()} yet`}</DashedBox> : null}
        </div>
      </StockCard>
    </div>
  );
}
