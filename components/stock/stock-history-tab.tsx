"use client";

import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { SkeletonCards } from "@/components/skeleton";
import { STOCK_CHANGE_LABELS, stockNumber, type StockChange } from "@/lib/stock";
import { subscribeStockHistory } from "@/lib/stock-data";
import { Avatar, CodeTile, PillButton, StockCard, Tag, useStockPage, whenText } from "@/components/stock/stock-ui";
import styles from "@/components/stock/stock.module.css";

// Stock › History: every change — who, what, how many, for which job, and when. Added to, never edited.

const AT_A_TIME = 60;

export function StockHistoryTab() {
  const page = useStockPage();
  const { companyId } = page;
  const [count, setCount] = useState(AT_A_TIME);
  const [changes, setChanges] = useState<StockChange[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(
    () =>
      subscribeStockHistory(
        companyId,
        { count },
        (next) => {
          setChanges(next);
          setFailed(false);
        },
        () => setFailed(true),
      ),
    [companyId, count],
  );
  if (!changes && !failed) return <SkeletonCards count={3} label="Loading the history" />;
  return (
    <StockCard color="#64748B" title="Every change">
      {failed && !changes ? (
        <p className="px-2.5 py-4 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
          Couldn&apos;t load the history — check your connection.
        </p>
      ) : !changes?.length ? (
        <EmptyState icon={<History size={18} />} title="Nothing yet" compact />
      ) : (
        <div className="space-y-0.5">
          {changes.map((change) => (
            <div
              key={change.id}
              className={`${styles.row} grid min-h-[30px] grid-cols-[22px_minmax(0,1fr)_auto] items-center gap-x-2.5 px-2 py-0.5 lg:grid-cols-[22px_120px_minmax(190px,1.5fr)_minmax(110px,1fr)_76px_140px]`}
              style={{ color: "var(--text-main)" }}
            >
              <Avatar name={change.who} color={change.whoColor} size={22} />
              <span className="min-w-0 truncate text-[12.5px] font-medium max-lg:hidden">{change.who}</span>
              <span className="min-w-0">
                <span className="flex min-w-0 items-center gap-2 text-[12.5px] font-medium">
                  <span className="shrink-0">{STOCK_CHANGE_LABELS[change.what]}</span>
                  <CodeTile code={change.code} size="sm" />
                  <span className="min-w-0 truncate">{change.name}</span>
                </span>
                <span className="mt-0.5 block truncate text-[11.5px] lg:hidden" style={{ color: "var(--text-muted)" }}>
                  {[change.who, change.why, whenText(change.atMs)].filter(Boolean).join(" · ")}
                </span>
              </span>
              <span className="min-w-0 truncate text-[12.5px] max-lg:hidden" style={{ color: "var(--text-muted)" }}>
                {change.why}
              </span>
              <span className="flex">
                {change.by ? (
                  <Tag tone={change.by > 0 ? "ok" : "short"}>
                    {change.by > 0 ? "+" : "−"}
                    {stockNumber(Math.abs(change.by))}
                    {change.unit === "m" ? " m" : ""}
                  </Tag>
                ) : null}
              </span>
              <span className="text-[12.5px] max-lg:hidden" style={{ color: "var(--text-muted)" }}>
                {whenText(change.atMs)}
              </span>
            </div>
          ))}
          {changes.length >= count ? (
            <div className="flex justify-center pt-2">
              <PillButton onClick={() => setCount((value) => value + AT_A_TIME)}>Show more</PillButton>
            </div>
          ) : null}
        </div>
      )}
    </StockCard>
  );
}
