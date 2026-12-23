"use client";

import { useCallback, useEffect, useRef } from "react";
import type { StockItem } from "@/lib/stock";
import { logStock, type StockActor, type StockEdit } from "@/lib/stock-data";
import { noteAmount, noteDetails, sessionLog, type StockSession } from "@/lib/stock-session";

type Session = {
  changeAmount: (item: StockItem, by: number, typed?: boolean) => void;
  changeDetails: (item: StockItem, set: NonNullable<StockEdit["set"]>, text: string, key?: string) => void;
  endSession: () => void;
};

// Changes made while a pop-up's open (`open`): each saved straight away (`save`), then put in the history as one line, added
// up, when it's closed — or the page is left with it still open.
export function useStockSession({ open, companyId, actor, itemById, save }: { open: boolean; companyId: string; actor: StockActor; itemById: (id: string) => StockItem | null; save: (edits: StockEdit[]) => void }): Session {
  const sessionRef = useRef<StockSession>(new Map());
  const nowRef = useRef({ open, companyId, actor, itemById, save });
  useEffect(() => {
    nowRef.current = { open, companyId, actor, itemById, save };
  });

  const endSession = useCallback(() => {
    const now = nowRef.current;
    const rows = sessionLog(sessionRef.current, now.itemById);
    sessionRef.current = new Map();
    void logStock(now.companyId, now.actor, rows);
  }, []);
  useEffect(() => {
    if (!open) endSession();
  }, [open, endSession]);
  useEffect(() => {
    window.addEventListener("pagehide", endSession);
    return () => {
      window.removeEventListener("pagehide", endSession);
      endSession();
    };
  }, [endSession]);

  // (A box still being typed in as its pop-up's closed saves just after it: its line goes then.)
  const noted = useCallback(() => {
    window.setTimeout(() => {
      if (!nowRef.current.open) endSession();
    }, 0);
  }, [endSession]);
  const changeAmount = useCallback<Session["changeAmount"]>(
    (item, by, typed) => {
      if (!by) return;
      nowRef.current.save([{ item, qtyBy: by }]);
      noteAmount(sessionRef.current, item, by, typed);
      noted();
    },
    [noted],
  );
  const changeDetails = useCallback<Session["changeDetails"]>(
    (item, set, text, key) => {
      nowRef.current.save([{ item, set }]);
      noteDetails(sessionRef.current, item, set, text, key);
      noted();
    },
    [noted],
  );
  return { changeAmount, changeDetails, endSession };
}
