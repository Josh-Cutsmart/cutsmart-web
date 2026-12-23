"use client";

import { useEffect, useRef } from "react";
import { tidyStockNeeds, type StockNeed, type StockNeedGroup } from "@/lib/stock";
import { saveStockJobNeeds } from "@/lib/stock-data";

// Keeps what a job needs (its boards, edge tape and hardware to order) up to date for the Stock page, from its Production
// page: worked out now and then while that's open, and saved once it's stopped changing — only what's different. Draws
// nothing.
export type JobNeeds = Partial<Record<StockNeedGroup, Array<Omit<StockNeed, "key">>>>;

const EVERY_MS = 2500;

// `needsOf`: null while there's nothing to go by yet; a group left out isn't known right now (so it's left as it was).
export function JobStockNeeds({ companyId, projectId, needsOf }: { companyId: string; projectId: string; needsOf: () => JobNeeds | null }) {
  const needsOfRef = useRef(needsOf);
  const timerRef = useRef(0);
  const lastRef = useRef("");
  const savedRef = useRef("");
  useEffect(() => {
    needsOfRef.current = needsOf;
    if (timerRef.current) return;
    const look = () => {
      timerRef.current = 0;
      const raw = needsOfRef.current();
      if (!raw) return;
      const needs = Object.fromEntries(Object.entries(raw).map(([group, rows]) => [group, tidyStockNeeds(rows ?? [])])) as Partial<Record<StockNeedGroup, StockNeed[]>>;
      const text = JSON.stringify(needs);
      // (Different from a moment ago: still being changed, or still loading. Looked at again, and saved if it's settled.)
      if (text !== lastRef.current) {
        lastRef.current = text;
        timerRef.current = window.setTimeout(look, EVERY_MS);
        return;
      }
      if (text === savedRef.current) return;
      savedRef.current = text;
      void saveStockJobNeeds(companyId, projectId, needs);
    };
    timerRef.current = window.setTimeout(look, EVERY_MS);
  });
  useEffect(
    () => () => {
      window.clearTimeout(timerRef.current);
      timerRef.current = 0;
    },
    [],
  );
  return null;
}
