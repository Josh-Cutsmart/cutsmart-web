"use client";

import { Suspense, useLayoutEffect, type ReactNode } from "react";
import { SkeletonCards } from "@/components/skeleton";
import { StockScreen } from "@/components/stock/stock-screen";
import styles from "@/components/stock/stock.module.css";
import { useAppTabs } from "@/lib/app-tabs-context";
import { useAuth } from "@/lib/auth-context";
import { useHomeScreenApp } from "@/lib/home-screen-app";
import { hasPermissionKey, isOwnerOrAdmin, useCompanyAccess } from "@/lib/use-company-access";

// Stock: what the workshop keeps — boards, edge tape, hardware, misc and offcuts, each with a code on a sticker — what the
// jobs on the go need of it, and what to order (components/stock/, lib/stock.ts). A flat page (lib/flat-page.ts). For
// whoever has stock.view; stock.edit to change anything.

// The page's own padding when it's the Stock home-screen app (the app shell drops its <main> padding then) — clear of the
// notch and rounded corners. (Its colour, all the way down a long list: styles.ownApp.)
const HOME_SCREEN_APP_PAGE_PADDING = {
  paddingTop: "max(12px, env(safe-area-inset-top, 0px))",
  paddingLeft: "max(12px, env(safe-area-inset-left, 0px))",
  paddingRight: "max(12px, env(safe-area-inset-right, 0px))",
  paddingBottom: "max(12px, env(safe-area-inset-bottom, 0px))",
};

// useSearchParams (a sticker's link: /stock?scan=A1) needs a Suspense boundary.
export default function StockRoute() {
  return (
    <Suspense fallback={null}>
      <StockGate />
    </Suspense>
  );
}

function StockGate() {
  const { user } = useAuth();
  const access = useCompanyAccess();
  const boss = isOwnerOrAdmin(access.role);
  const can = (key: string) => boss || hasPermissionKey(access.permissionKeys, key);
  const canSee = can("stock.view") || can("stock.edit");
  // Opened from Stock's own home-screen icon: just Stock, without the app around it (lib/home-screen-app.ts) — not when
  // this person can't see it, so they aren't left on a dead end.
  const chromeless = useHomeScreenApp() === "stock" && (access.status === "loading" || canSee);
  const { setChromeHidden } = useAppTabs();
  // (Before paint, so the tab bar and sidebar don't flash up for a frame as it opens.)
  useLayoutEffect(() => {
    if (!chromeless) return;
    setChromeHidden(true);
    return () => setChromeHidden(false);
  }, [chromeless, setChromeHidden]);
  const framed = (content: ReactNode) => <div className={chromeless ? styles.ownApp : undefined} style={chromeless ? HOME_SCREEN_APP_PAGE_PADDING : { display: "contents" }}>{content}</div>;
  if (access.status === "loading") return framed(<SkeletonCards count={4} label="Checking access" />);
  const box = "rounded-[14px] border p-6 text-[13px] font-medium";
  const boxStyle = { borderColor: "var(--glass-border)", backgroundColor: "var(--panel-muted)", color: "var(--text-main)" };
  if (access.status === "error") {
    return (
      <div className={box} style={boxStyle}>
        <p>Couldn&apos;t check your access to Stock. The connection may be slow or offline.</p>
        <button type="button" onClick={() => access.retry()} className="mt-3 inline-flex h-9 items-center rounded-full border px-3.5 text-[12px] font-semibold hover:brightness-95" style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)" }}>
          Retry
        </button>
      </div>
    );
  }
  const companyId = String(access.companyId || "").trim();
  if (!canSee) {
    return (
      <div className={box} style={boxStyle}>
        You do not have permission to access Stock.
      </div>
    );
  }
  if (!companyId || !user?.uid) return framed(<SkeletonCards count={4} label="Checking access" />);
  return framed(
    <StockScreen
      key={companyId}
      companyId={companyId}
      actor={{ uid: user.uid, name: String(user.displayName || user.email || "Someone"), color: user.userColor || "#64748B" }}
      canEdit={can("stock.edit")}
      canSetUp={can("company.settings")}
      seesAllJobs={can("projects.view.others")}
    />,
  );
}
