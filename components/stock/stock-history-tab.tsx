"use client";

import { useEffect, useRef, useState } from "react";
import { History, Search } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { SkeletonCards } from "@/components/skeleton";
import { activeDate } from "@/lib/company-formats";
import { STOCK_CHANGE_LABELS, stockNumber } from "@/lib/stock";
import { readOlderStockChanges, subscribeStockHistory } from "@/lib/stock-data";
import { stockChangeMatches, withNewest, withOlder, type StockHistory } from "@/lib/stock-history";
import { Avatar, CodeTile, PillButton, SearchBox, StockCard, Tag, useStockPage, whenText } from "@/components/stock/stock-ui";
import styles from "@/components/stock/stock.module.css";

// Stock › History: every change — who, what, how many, for which job, and when. Added to, never edited. Searched, it reads
// back a good way by itself, and further when asked.

const AT_A_TIME = 60;
const SEARCH_BACK = 500;

const longDay = new Intl.DateTimeFormat("en-NZ", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
// Every way its day can be put: Today, 24/12/2026, Thursday 24 December 2026.
const dayText = (atMs: number) => [/^(Today|Yesterday)/.exec(whenText(atMs))?.[0] ?? "", activeDate(new Date(atMs)), longDay.format(atMs)].join(" ");

export function StockHistoryTab() {
  const page = useStockPage();
  const { companyId, say } = page;
  const [history, setHistory] = useState<StockHistory | null>(null);
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(AT_A_TIME);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  // (Couldn't read further back: not tried again by itself.)
  const [stuck, setStuck] = useState(false);
  useEffect(
    () =>
      subscribeStockHistory(
        companyId,
        { count: AT_A_TIME },
        (newest, sure) => {
          setHistory((prev) => withNewest(prev, newest, sure, AT_A_TIME));
          setFailed(false);
        },
        () => setFailed(true),
      ),
    [companyId],
  );
  const rows = history?.rows ?? [];
  const last = rows[rows.length - 1];
  const more = Boolean(history?.sure && !history.end && last);
  const readOlder = async (count: number) => {
    if (!more || loading) return;
    setLoading(true);
    try {
      const older = await readOlderStockChanges(companyId, last, count);
      setHistory((prev) => withOlder(prev, last, older));
      setStuck(false);
    } catch {
      setStuck(true);
      say("Couldn't load any older changes. Check your connection and try again.");
    }
    setLoading(false);
  };
  const searching = query.trim() !== "";
  // (Once they've stopped typing.)
  const readOlderRef = useRef(readOlder);
  useEffect(() => {
    readOlderRef.current = readOlder;
  });
  const wanted = searching && more && !loading && !stuck ? Math.max(0, SEARCH_BACK - rows.length) : 0;
  useEffect(() => {
    if (!wanted) return;
    const timer = window.setTimeout(() => void readOlderRef.current(wanted), 350);
    return () => window.clearTimeout(timer);
  }, [wanted, query]);

  if (!history && !failed) return <SkeletonCards count={3} label="Loading the history" />;
  const found = searching ? rows.filter((change) => stockChangeMatches(change, query, dayText(change.atMs))) : rows;
  const looking = searching && (loading || wanted > 0);
  const showMore = () => {
    setShown(shown + AT_A_TIME);
    if (!searching && rows.length < shown + AT_A_TIME) void readOlder(AT_A_TIME);
  };
  return (
    <div className="space-y-2">
      <SearchBox
        value={query}
        onChange={(next) => {
          setQuery(next);
          setShown(AT_A_TIME);
        }}
        placeholder="Search an item, slot, job, person or date"
        className="block"
      />
      <StockCard color="#64748B" title={searching ? "Found" : "Every change"} count={searching && !looking ? found.length : undefined}>
        {failed && !history ? (
          <p className="px-2.5 py-4 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
            Couldn&apos;t load the history — check your connection.
          </p>
        ) : !rows.length ? (
          <EmptyState icon={<History size={18} />} title="Nothing yet" compact />
        ) : (
          <div className="space-y-0.5">
            {!found.length && !looking ? <EmptyState icon={<Search size={18} />} title="Nothing found" compact /> : null}
            {found.slice(0, shown).map((change) => (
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
            {looking ? (
              <p role="status" className="py-1.5 text-center text-[12.5px] font-medium" style={{ color: "var(--text-muted)" }}>
                Searching older changes…
              </p>
            ) : found.length > shown || (!searching && more) ? (
              <div className="flex justify-center pt-2">
                <PillButton disabled={loading} onClick={showMore}>
                  Show more
                </PillButton>
              </div>
            ) : searching && more ? (
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2 text-[12.5px] font-medium" style={{ color: "var(--text-muted)" }}>
                Searched back to {activeDate(new Date(last.atMs))}
                <PillButton onClick={() => void readOlder(SEARCH_BACK)}>Search further back</PillButton>
              </div>
            ) : null}
          </div>
        )}
      </StockCard>
    </div>
  );
}
