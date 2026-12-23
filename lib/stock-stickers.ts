"use client";

import {
  buildLabelsPdf,
  drawQr,
  fitText,
  labelOpsSvg,
  LABEL_PT,
  labelsPrintHtml,
  measureLabelText,
  wrapText,
  type LabelOp,
  type LabelSize,
} from "@/lib/part-labels";
import { qrModules } from "@/lib/qr-code";
import { PUBLIC_SITE_ORIGIN } from "@/lib/site-origin";
import { stockScanPath } from "@/lib/stock";

// Stock's stickers — a rack's, a slot's, a bin's: its code, big, white on black; what's kept there; and a QR code that
// opens its line in CutSmart's Stock. Drawn, printed and made into a PDF as Production's part labels are
// (lib/part-labels.ts). Black on white, for a label printer.

// size: it's for one size of a tape (tapeSizeKey), as there can be a few in its slot with a sticker each — so its size stands
// out, and is there even without its name; scanning it goes straight to that size. sheet: a board's sheet size, in a row of
// its own under the rest.
export type StockSticker = { code: string; name: string; detail: string; foot: string; size?: string; sheet?: string };

export const STICKER_SIZES: LabelSize[] = [
  { id: "100x50", name: "100 × 50 mm", width: 100, height: 50 },
  { id: "50x25", name: "50 × 25 mm (small)", width: 50, height: 25 },
];
export const stickerSizeById = (id: string | null | undefined): LabelSize => STICKER_SIZES.find((size) => size.id === id) ?? STICKER_SIZES[0];

// Where a sticker's QR code goes: this site — or the live one, from a copy running somewhere a phone couldn't reach.
export function stickerLink({ code, size }: Pick<StockSticker, "code" | "size">): string {
  const here = typeof window === "undefined" ? "" : window.location.origin;
  const origin = !here || /localhost|127\.0\.0\.1|\.vercel\.app$/i.test(here) ? PUBLIC_SITE_ORIGIN : here;
  return origin + stockScanPath(code, size);
}

const pt = (mm: number) => mm / LABEL_PT;
const SOFT = "#333333";

export function layoutStockSticker(sticker: StockSticker, size: LabelSize, showName: boolean): LabelOp[] {
  const ops: LabelOp[] = [];
  const small = size.width < 80;
  // (Its measurements, in mm: big, and small — which has no line along its bottom, for a bigger QR code.)
  const m = small ? 2.5 : 4.5;
  const qrSize = small ? 20 : 32;
  const gap = small ? 1.5 : 3;
  const textWidth = size.width - 2 * m - qrSize - gap;
  const qr = qrModules(stickerLink(sticker));
  if (qr) drawQr(ops, qr, size.width - m - qrSize, m, qrSize);

  const nameSize = small ? 3.1 : 6.2;
  const lineHeight = nameSize * 1.1;
  const detailSize = sticker.size ? (small ? 2.7 : 5) : small ? 2.2 : 4;
  const detailLine = detailSize * 1.12;
  const names = showName ? wrapText(sticker.name, textWidth, pt(nameSize), true, 2) : [];
  // (How far under its code its name is, and then its details.)
  const nameGap = (small ? 1 : 1.9) + nameSize * 0.8;
  const detailGap = nameGap + names.length * lineHeight + (small ? 0.1 : 0.2) + (detailSize - nameSize) * 0.6;
  // A board's: its thickness and finish, then its sheet size. (Two lines of finish, when the name's only one.)
  const board = showName && sticker.sheet ? [...(sticker.detail ? wrapText(sticker.detail, textWidth, pt(detailSize), false, names.length < 2 ? 2 : 1) : []), fitText(sticker.sheet, textWidth, pt(detailSize))] : null;

  // Its code, on black: as big as fits (a little less, with more rows than there's room for under it).
  const fullHeight = small ? (showName ? 9 : 14) : showName ? 17 : 27;
  const boxHeight = fullHeight - (board ? Math.max(0, m + fullHeight + detailGap + (board.length - 1) * detailLine - (small ? 22.5 : 41)) : 0);
  const padX = small ? 1.6 : 3.2;
  const wanted = boxHeight * 0.82;
  const wide = measureLabelText(sticker.code, pt(wanted), true);
  const codeSize = Math.min(wanted, (wanted * (textWidth - 2 * padX)) / Math.max(wide, 0.1));
  const codeWidth = measureLabelText(sticker.code, pt(codeSize), true);
  ops.push({ kind: "rect", x: m, y: m, w: codeWidth + 2 * padX, h: boxHeight, fill: "#000000", radius: small ? 1 : 2 });
  // (A capital's about 0.72 of its size: that much, centred.)
  ops.push({ kind: "text", x: m + padX, y: m + boxHeight / 2 + codeSize * 0.36, text: sticker.code, size: pt(codeSize), bold: true, color: "#FFFFFF" });

  if (showName) {
    let y = m + boxHeight + nameGap;
    for (const line of names) {
      ops.push({ kind: "text", x: m, y, text: line, size: pt(nameSize), bold: true, color: "#000000" });
      y += lineHeight;
    }
    if (sticker.detail || board) {
      const bold = Boolean(sticker.size);
      y = m + boxHeight + detailGap;
      // (Past the QR code's bottom, it has the whole width. A second line when the name's only one.)
      const top = y;
      const widthOf = (index: number) => (top + index * detailLine - detailSize * 0.8 > m + qrSize ? size.width - 2 * m : textWidth);
      const details = board ?? (names.length < 2 ? wrapText(sticker.detail, widthOf, pt(detailSize), bold, 2) : [fitText(sticker.detail, widthOf(0), pt(detailSize), bold)]);
      for (const line of details) {
        ops.push({ kind: "text", x: m, y, text: line, size: pt(detailSize), bold, color: bold ? "#000000" : SOFT });
        y += detailLine;
      }
    }
  } else if (sticker.size && sticker.detail) {
    const detailSize = small ? 3 : 5.6;
    ops.push({ kind: "text", x: m, y: m + boxHeight + detailSize * 1.1, text: fitText(sticker.detail, textWidth, pt(detailSize), true), size: pt(detailSize), bold: true, color: "#000000" });
  }

  if (!small) {
    const right = "Scan to update stock";
    const footSize = 3.3;
    ops.push({ kind: "line", x1: m, y1: 42.6, x2: size.width - m, y2: 42.6, stroke: "#8C8C8C", lineWidth: 0.25 });
    ops.push({ kind: "text", x: size.width - m, y: 46.7, text: right, size: pt(footSize), color: SOFT, align: "right" });
    const room = size.width - 2 * m - measureLabelText(right, pt(footSize)) - 4;
    if (sticker.foot) ops.push({ kind: "text", x: m, y: 46.7, text: fitText(sticker.foot, room, pt(footSize)), size: pt(footSize), color: SOFT });
  }
  return ops;
}

export function stockStickerSvg(sticker: StockSticker, size: LabelSize, showName: boolean): string {
  return labelOpsSvg(layoutStockSticker(sticker, size, showName), size, null);
}

// Prints them: the browser's print window, each its real size — a label printer's page takes one, an A4 sheet as many as
// fit. (An iPhone or iPad doesn't reliably print that way: a PDF there, opened to print.)
export async function printStockStickers(stickers: readonly StockSticker[], size: LabelSize, showName: boolean): Promise<void> {
  if (!stickers.length) return;
  const pages = stickers.map((sticker) => layoutStockSticker(sticker, size, showName));
  if (/iPad|iPhone|iPod/.test(navigator.userAgent)) {
    const [{ jsPDF }, { openPdfBlobInPrintWindow }] = await Promise.all([import("jspdf"), import("@/lib/specs-grid-pdf")]);
    const blob = buildLabelsPdf(jsPDF, pages, size, null, "a4");
    if (blob) openPdfBlobInPrintWindow(blob);
    return;
  }
  document.getElementById("stock-stickers-print-frame")?.remove();
  const frame = document.createElement("iframe");
  frame.id = "stock-stickers-print-frame";
  frame.title = "Stickers to print";
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  frame.onload = () => {
    const printing = frame.contentWindow;
    if (!printing) return;
    printing.addEventListener("afterprint", () => frame.remove(), { once: true });
    printing.focus();
    printing.print();
  };
  frame.srcdoc = labelsPrintHtml(pages, size, null);
  document.body.appendChild(frame);
}
