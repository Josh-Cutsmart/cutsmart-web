import { readStockScan, stockScanPath } from "@/lib/stock";

// What a CutSmart label's QR code opens, as a page of the app: a part's label (/projects/<id>?part=<row>, Production ›
// Labels) or a stock sticker (/stock?scan=A1, and &size=1x22 on one for just that size of tape). "" when it isn't one of ours. Only ever a page of this site, whatever address
// is on the label. A new kind of label goes here, and every scanner in the app reads it.

export function partPathFromScan(text: string): string {
  let url: URL;
  try {
    url = new URL(String(text || "").trim());
  } catch {
    return "";
  }
  const project = /^\/projects\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  const part = url.searchParams.get("part");
  if (!project || !part) return "";
  const piece = url.searchParams.get("piece");
  return `/projects/${project}?part=${encodeURIComponent(part)}${piece ? `&piece=${encodeURIComponent(piece)}` : ""}`;
}

// typed: a sticker's code on its own (A1) counts too.
export function pathFromScan(text: string, typed = false): string {
  const part = partPathFromScan(text);
  if (part) return part;
  const { code, size } = typed || /^https?:\/\//i.test(text.trim()) ? readStockScan(text) : { code: "", size: "" };
  if (!code) return "";
  const path = stockScanPath(code, size);
  // (Scanned again: opened again.)
  openedStickerLinks.delete(path);
  return path;
}

// Stickers' links Stock has opened since the page loaded: once each. (Next can go back to the address it first loaded, scan
// and all, when the sidebar's Stock is pressed.)
export const openedStickerLinks = new Set<string>();
