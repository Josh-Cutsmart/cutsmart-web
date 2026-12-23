"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, ShoppingCart, X } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { DEFAULT_CART_COPY_FORMAT, formatCartCopyLine } from "@/lib/production-hardware";
import { orderAmountFor, STOCK_SECTION_INFO, stockAmount, stockUnits, type StockItem } from "@/lib/stock";
import type { StockEdit } from "@/lib/stock-data";
import { called, CodeTile, inJobUnits, ItemName, lookOf, PillButton, RoundButton, shortText, StockBubble, StockCard, Tag, TONES, useStockPage } from "@/components/stock/stock-ui";
import styles from "@/components/stock/stock.module.css";

// Stock › To order: everything running low, short for a job or marked as low, by supplier — how many to get, copied for
// the supplier's cart, and marked as ordered (then on the way, until it's put away).

const NO_SUPPLIER = "No supplier yet";
const wayColor = TONES.way;

export function arriveEdit(item: StockItem): StockEdit {
  return { item, qtyBy: item.onTheWay, wayBy: -item.onTheWay, log: { what: "arrived", by: item.onTheWay } };
}
export function toOrderEdit(item: StockItem, who: string): StockEdit {
  return { item, set: { lowBy: who || "Someone", orderSkip: null }, log: { what: "low" } };
}

export function StockOrderTab() {
  const page = useStockPage();
  const { looks, canEdit, toOrder } = page;
  const [copied, setCopied] = useState("");
  const timerRef = useRef(0);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);
  const ways = page.items.filter((item) => item.onTheWay > 0);
  const suppliers = Array.from(new Set(toOrder.map((item) => item.supplier || NO_SUPPLIER))).sort(
    (a, b) => Number(a === NO_SUPPLIER) - Number(b === NO_SUPPLIER) || a.localeCompare(b),
  );
  const amountOf = (item: StockItem) => orderAmountFor(item, lookOf(looks, item), page.settings.tapeLot);

  const whyOf = (item: StockItem) => {
    const look = lookOf(looks, item);
    if (look.short) return { tone: "short" as const, text: `Short ${shortText(item, look)}${look.jobs.length > 1 ? ` for ${look.jobs.length} jobs` : look.jobs[0] ? ` for ${look.jobs[0].name}` : ""}` };
    if (item.lowBy && !look.low) return { tone: "low" as const, text: `Marked low by ${item.lowBy}` };
    return { tone: "low" as const, text: `Keep at least ${stockAmount(item, item.min)}` };
  };
  const copyFor = async (supplier: string, items: StockItem[]) => {
    const text = items
      .map((item) => (item.orderCode ? formatCartCopyLine(DEFAULT_CART_COPY_FORMAT, { id: item.orderCode, quantity: amountOf(item), name: called(item) }) : `${called(item)} ${inJobUnits(item, amountOf(item))}`))
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(supplier);
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(""), 1800);
    } catch {
      page.say("Couldn't copy that — try again");
    }
  };
  const markOrdered = (supplier: string, items: StockItem[]) =>
    page.save(
      items.map((item) => ({
        item,
        wayBy: amountOf(item),
        set: { lowBy: "", orderQty: null, orderSkip: null },
        log: { what: "ordered", why: `${stockAmount(item, amountOf(item))} on the way` },
      })),
      `Marked as ordered · ${supplier}`,
    );

  return (
    <div className="space-y-2">
      {toOrder.length === 0 ? (
        <div className="rounded-[18px] border" style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--glass-bg-strong)" }}>
          <EmptyState icon={<ShoppingCart size={18} />} title="Nothing to order" compact className="py-9" />
        </div>
      ) : null}
      {suppliers.map((supplier) => {
        const items = toOrder.filter((item) => (item.supplier || NO_SUPPLIER) === supplier);
        const color = STOCK_SECTION_INFO[items[0].kind].color;
        return (
          <StockCard
            key={supplier}
            color={color}
            title={supplier}
            count={items.length}
            action={
              <>
                <PillButton size="sm" icon={copied === supplier ? <Check size={13} /> : <Copy size={13} />} onClick={() => void copyFor(supplier, items)}>
                  {copied === supplier ? "Copied" : "Copy for cart"}
                </PillButton>
                {canEdit ? (
                  <PillButton size="sm" color={TONES.ok} icon={<Check size={13} />} onClick={() => markOrdered(supplier, items)}>
                    Mark as ordered
                  </PillButton>
                ) : null}
              </>
            }
          >
            <div className="space-y-0.5">
              {items.map((item) => {
                const why = whyOf(item);
                return (
                  <div
                    key={item.id}
                    className={`${styles.row} grid min-h-8 grid-cols-[26px_auto_minmax(0,1fr)_52px] items-center gap-x-2 px-2 max-lg:py-1 lg:grid-cols-[26px_48px_minmax(130px,1.3fr)_minmax(150px,1.3fr)_minmax(80px,0.6fr)_72px_52px]`}
                    style={{ color: "var(--text-main)" }}
                  >
                    <button type="button" className={styles.hit} onClick={(e) => page.openItem(item.id, e.currentTarget.parentElement)} aria-label={`Open ${called(item)}`} />
                    <span className={styles.live}>
                      {canEdit ? (
                        <RoundButton
                          color="red"
                          label={`Take ${called(item)} off the list`}
                          onClick={() =>
                            page.save([{ item, set: { lowBy: "", orderQty: null, orderSkip: lookOf(looks, item).suggest } }], `${called(item)} taken off the list`)
                          }
                        >
                          <X size={12} strokeWidth={2.8} />
                        </RoundButton>
                      ) : null}
                    </span>
                    <CodeTile code={item.code} />
                    <span className="min-w-0">
                      {/* (Hardware's only detail is its supplier: the heading.) */}
                      <ItemName item={item} detail={item.kind !== "hardware"} />
                      <span className="mt-0.5 flex min-w-0 lg:hidden">
                        <Tag tone={why.tone}>{why.text}</Tag>
                      </span>
                    </span>
                    <span className="flex min-w-0 max-lg:hidden">
                      <Tag tone={why.tone}>{why.text}</Tag>
                    </span>
                    <span className="min-w-0 truncate text-[12.5px] font-medium max-lg:hidden">{item.orderCode || "–"}</span>
                    <span className={styles.live}>
                      <StockBubble
                        kind={item.kind}
                        value={amountOf(item)}
                        label={`Order ${called(item)}`}
                        onCommit={(next) => page.save([{ item, set: { orderQty: Math.max(1, Math.ceil(next)) } }])}
                      />
                    </span>
                    <span className="text-[12px] max-lg:hidden" style={{ color: "var(--text-muted)" }}>
                      {stockUnits(item).many}
                    </span>
                  </div>
                );
              })}
            </div>
          </StockCard>
        );
      })}
      {ways.length ? (
        <StockCard color={wayColor} title="On the way" count={ways.length}>
          <div className="space-y-0.5">
            {ways.map((item) => (
              <div key={item.id} className={`${styles.row} flex min-h-8 items-center gap-2 px-2 max-lg:py-1`} style={{ color: "var(--text-main)" }}>
                <button type="button" className={styles.hit} onClick={(e) => page.openItem(item.id, e.currentTarget.parentElement)} aria-label={`Open ${called(item)}`} />
                <CodeTile code={item.code} />
                <span className="min-w-0 flex-1">
                  <ItemName item={item} detail />
                </span>
                <span className={`${styles.live} w-20 shrink-0`}>
                  <StockBubble
                    kind={item.kind}
                    color={wayColor}
                    value={item.onTheWay}
                    label={`${called(item)} on the way`}
                    onCommit={(next) => page.save([{ item, wayBy: next - item.onTheWay }], `${inJobUnits(item, next)} on the way · ${called(item)}`)}
                  />
                </span>
                {canEdit ? (
                  <span className={styles.live}>
                    <PillButton color={TONES.ok} size="sm" icon={<Check size={14} />} onClick={() => page.save([arriveEdit(item)], `${called(item)} put away · ${inJobUnits(item, item.qty + item.onTheWay)} there now`)}>
                      Arrived
                    </PillButton>
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        </StockCard>
      ) : null}
    </div>
  );
}
