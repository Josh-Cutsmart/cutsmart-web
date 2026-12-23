"use client";

import { useEffect, useState } from "react";
import { subscribeStockSummary } from "@/lib/stock-data";
import { useCompanyAccess } from "@/lib/use-company-access";

// How many lines are waiting to be ordered, in red beside Stock in the sidebar (nothing when there are none).
export function StockNavCount({ className = "" }: { className?: string }) {
  const access = useCompanyAccess();
  const companyId = access.status === "ready" ? access.companyId : "";
  const [count, setCount] = useState({ companyId: "", toOrder: 0 });
  useEffect(() => {
    if (!companyId) return;
    return subscribeStockSummary(companyId, (toOrder) => setCount({ companyId, toOrder }));
  }, [companyId]);
  if (!count.toOrder || count.companyId !== companyId) return null;
  return (
    <span
      className={`inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full px-1.5 text-[10.5px] font-semibold text-white ${className}`}
      style={{ backgroundColor: "#DC2626" }}
      title={`${count.toOrder} to order`}
    >
      {count.toOrder > 99 ? "99+" : count.toOrder}
    </span>
  );
}
