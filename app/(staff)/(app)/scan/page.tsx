"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2, X } from "lucide-react";
import { ScanCamera } from "@/components/scan-camera";
import { useAppTabs } from "@/lib/app-tabs-context";
import { glassShineStyle } from "@/lib/glass-shine";
import { useHomeScreenApp } from "@/lib/home-screen-app";
import { pathFromScan } from "@/lib/scan-link";
import { hasPermissionKey, isOwnerOrAdmin, useCompanyAccess } from "@/lib/use-company-access";

// Scan: the camera, over the whole screen. Any CutSmart label's QR code — a part's, or a stock sticker's (lib/scan-link.ts)
// — opens what it's for right here in the app, where a phone's own camera would open it in a browser window. In the phone
// menu, and with its own home-screen icon (lib/home-screen-app.ts): opened from that, every page it goes on to has a Scan
// button in its top bar, back to here.

const SAY_MS = 3000;
// (Whatever it was opening hasn't come up — no connection, say: back to scanning.)
const GIVE_UP_MS = 15000;

export default function ScanPage() {
  const router = useRouter();
  const access = useCompanyAccess();
  const boss = isOwnerOrAdmin(access.role);
  const seesStock = access.status === "ready" && (boss || hasPermissionKey(access.permissionKeys, "stock.view") || hasPermissionKey(access.permissionKeys, "stock.edit"));
  const ownApp = useHomeScreenApp() === "scan";
  const { setChromeHidden } = useAppTabs();
  // (Before paint, so the tab bar and sidebar don't flash up for a frame as it opens.)
  useLayoutEffect(() => {
    setChromeHidden(true);
    return () => setChromeHidden(false);
  }, [setChromeHidden]);

  const [opening, setOpening] = useState(false);
  const [said, setSaid] = useState("");
  const [typed, setTyped] = useState("");
  const timerRef = useRef(0);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);
  const later = (ms: number, then: () => void) => {
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(then, ms);
  };

  const go = (text: string, isTyped: boolean) => {
    if (opening) return;
    const path = pathFromScan(text, isTyped);
    if (!path) {
      setSaid(isTyped ? "That isn't a stock code" : "That isn't a CutSmart label");
      later(SAY_MS, () => setSaid(""));
      return;
    }
    setSaid("");
    setOpening(true);
    later(GIVE_UP_MS, () => {
      setOpening(false);
      setSaid("Couldn't open that. Check your connection and try again.");
      later(SAY_MS, () => setSaid(""));
    });
    router.push(path);
  };

  return (
    <div className="relative w-full overflow-hidden text-white" style={{ height: "100dvh", backgroundColor: "#101418" }}>
      <ScanCamera active full held={opening} canType={seesStock} hint={opening ? "" : "Point at a label"} onText={(text) => go(text, false)} />
      {ownApp ? null : (
        <button
          type="button"
          onClick={() => (window.history.length > 1 ? router.back() : router.push("/dashboard"))}
          aria-label="Close"
          className="absolute left-3 inline-flex h-11 w-11 items-center justify-center rounded-full text-white"
          style={{ top: "max(12px, env(safe-area-inset-top, 0px))", backgroundColor: "rgba(0,0,0,0.45)" }}
        >
          <X size={20} />
        </button>
      )}
      <div className="absolute inset-x-0 mx-auto flex max-w-[420px] flex-col items-center gap-4 px-5" style={{ bottom: "calc(max(20px, env(safe-area-inset-bottom, 0px)) + var(--keyboard-inset-px, 0px))" }}>
        <div role="status">
          {opening || said ? (
            <span className="flex items-center gap-2 rounded-full px-4 py-2 text-center text-[15px] font-medium" style={{ backgroundColor: "rgba(0,0,0,0.65)", color: "#fff" }}>
              {opening ? <Loader2 size={17} className="shrink-0 animate-spin" /> : null}
              {opening ? "Opening" : said}
            </span>
          ) : null}
        </div>
        {seesStock ? (
          <form
            className="flex w-full gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (typed.trim()) go(typed, true);
            }}
          >
            <input
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              placeholder="Or type a stock code (A1)"
              aria-label="Type a stock code"
              autoCapitalize="characters"
              autoComplete="off"
              className="cs-own-fill h-11 min-w-0 flex-1 rounded-full border px-4 text-[16px] font-medium text-white outline-none placeholder:text-white/70"
              style={{ borderColor: "rgba(255,255,255,0.35)", backgroundColor: "rgba(0,0,0,0.5)", ["--field-bg" as string]: "rgba(0,0,0,0.5)", ["--field-border" as string]: "rgba(255,255,255,0.35)" }}
            />
            <button type="submit" aria-label="Go" className="glass-shine inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border text-white" style={glassShineStyle("var(--brand)")}>
              <ArrowRight size={18} />
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
