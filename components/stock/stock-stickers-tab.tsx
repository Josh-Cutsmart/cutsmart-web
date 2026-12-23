"use client";

import { useState } from "react";
import { Check, ChevronDown, Printer } from "lucide-react";
import { GlassDropdown } from "@/components/glass-dropdown";
import { glassShineStyle } from "@/lib/glass-shine";
import type { StockItem, StockOffcut, StockSection } from "@/lib/stock";
import type { StockSettings } from "@/lib/stock-settings";
import { printStockStickers, STICKER_SIZES, stickerSizeById, stockStickerSvg, type StockSticker } from "@/lib/stock-stickers";
import type { LabelSize } from "@/lib/part-labels";
import { DashedBox, itemDetail, offcutDetail, offcutSize, PillButton, useStockPage } from "@/components/stock/stock-ui";
import { isPreviewMode } from "@/lib/preview-mode";
import styles from "@/components/stock/stock.module.css";

// Stock › Stickers: tick what needs one, and print them — the slots on the tape rack, the board racks, the bins. Each has
// its code, what's there, and a QR code that opens it here.

// (More than this ticked: the rest print, but aren't all drawn on the page.)
const SHOWN_MOST = 30;
const ORDER: StockSection[] = ["tape", "boards", "hardware", "misc", "offcuts"];

// (`place`: what its category's places are called.)
export const itemSticker = (item: StockItem, place: string): StockSticker => ({ code: item.code, name: item.name, detail: itemDetail(item), foot: `${place} ${item.code}` });
export const offcutSticker = (offcut: StockOffcut): StockSticker => ({
  code: offcut.code,
  name: offcut.name,
  detail: [offcutSize(offcut), offcutDetail(offcut)].filter(Boolean).join(" · "),
  foot: offcut.from ? `Offcut from ${offcut.from}` : "Offcut",
});

export function StickerPicture({ sticker, size, showName }: { sticker: StockSticker; size: LabelSize; showName: boolean }) {
  // (Drawn as it prints; its words are escaped as it's made — lib/part-labels.ts.)
  return <div className={styles.sticker} role="img" aria-label={`Sticker for ${sticker.code}, ${sticker.name}`} dangerouslySetInnerHTML={{ __html: stockStickerSvg(sticker, size, showName) }} />;
}

export function StockStickersTab({ picked, onPicked }: { picked: ReadonlySet<string>; onPicked: (next: Set<string>) => void }) {
  const page = useStockPage();
  // (The company's: its label printer's the same whoever's printing. Someone who can't change stock picks just for now.)
  const [here, setHere] = useState<StockSettings["stickers"] | null>(null);
  const prefs = here ?? page.settings.stickers;
  const [folded, setFolded] = useState<Partial<Record<StockSection, boolean>>>({});
  const size = stickerSizeById(prefs.sizeId);
  const savePrefs = (next: StockSettings["stickers"]) => {
    if (page.canEdit) void page.saveSettings({ stickers: next });
    else setHere(next);
  };
  const groups = ORDER.map((section) => ({
    section,
    rows: section === "offcuts" ? page.offcuts.map((offcut) => ({ id: offcut.id, code: offcut.code, name: offcut.name })) : page.items.filter((item) => item.kind === section).map((item) => ({ id: item.id, code: item.code, name: item.name })),
  })).filter((group) => group.rows.length);
  const stickers = [...page.items.filter((item) => picked.has(item.id)).map((item) => itemSticker(item, page.info(item.kind).place)), ...page.offcuts.filter((offcut) => picked.has(offcut.id)).map(offcutSticker)];
  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(picked);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    onPicked(next);
  };
  const tick = (on: boolean) => (
    <span
      aria-hidden="true"
      className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border-[1.5px]"
      style={{ borderColor: on ? "var(--brand)" : "color-mix(in srgb, var(--text-main) 32%, transparent)", backgroundColor: on ? "var(--brand)" : "var(--panel-bg)", color: "#FFFFFF" }}
    >
      {on ? <Check size={12} strokeWidth={3.2} /> : null}
    </span>
  );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
          {stickers.length === 1 ? "1 sticker" : `${stickers.length} stickers`}
        </span>
        <span className="flex-1" />
        <PillButton on={prefs.showNames} onClick={() => savePrefs({ ...prefs, showNames: !prefs.showNames })}>
          Show names
        </PillButton>
        <GlassDropdown
          value={size.id}
          options={STICKER_SIZES.map((option) => ({ value: option.id, label: option.name }))}
          onChange={(sizeId) => savePrefs({ ...prefs, sizeId })}
          ariaLabel="Sticker size"
          triggerClassName="h-8 min-w-[170px] justify-between rounded-full border px-3.5 text-[13px] font-medium"
          triggerStyle={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }}
        />
        <PillButton
          color="var(--brand)"
          icon={<Printer size={15} />}
          disabled={!stickers.length}
          onClick={() => {
            if (isPreviewMode()) page.say("Printing is off in the Preview");
            else void printStockStickers(stickers, size, prefs.showNames).catch(() => page.say("Couldn't open the print window — try again"));
          }}
        >
          Print stickers
        </PillButton>
      </div>
      <div className="flex flex-col items-start gap-3 md:flex-row">
        <div className="w-full space-y-1.5 md:w-[250px] md:shrink-0">
          {groups.map(({ section, rows }) => {
            const info = page.info(section);
            const on = rows.filter((row) => picked.has(row.id)).length;
            const shut = folded[section] === true;
            return (
              <div key={section} className="space-y-0.5">
                <div className="glass-shine flex h-8 items-center gap-2 rounded-full border pl-2 pr-2.5" style={glassShineStyle(info.color, { color: info.onColor })}>
                  <button type="button" aria-label={`Tick all ${info.label}`} aria-pressed={on === rows.length} onClick={() => toggle(rows.map((row) => row.id), on !== rows.length)}>
                    {tick(on === rows.length)}
                  </button>
                  <button type="button" aria-expanded={!shut} onClick={() => setFolded((prev) => ({ ...prev, [section]: !shut }))} className="flex h-full min-w-0 flex-1 items-center gap-2 text-left text-[13px] font-semibold">
                    <span className="min-w-0 truncate">{info.label}</span>
                    <span className="ml-auto">
                      {on}/{rows.length}
                    </span>
                    <ChevronDown size={15} className={`transition-transform ${shut ? "" : "rotate-180"}`} />
                  </button>
                </div>
                {shut
                  ? null
                  : rows.map((row) => (
                      <button
                        key={row.id}
                        type="button"
                        aria-pressed={picked.has(row.id)}
                        onClick={() => toggle([row.id], !picked.has(row.id))}
                        className="flex min-h-7 w-full items-center gap-2 rounded-[9px] border px-2 text-left max-md:min-h-9 transition hover:brightness-95"
                        style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }}
                      >
                        {tick(picked.has(row.id))}
                        <span className="min-w-[28px] text-[12.5px] font-bold">{row.code}</span>
                        <span className="min-w-0 truncate text-[12.5px] font-medium">{row.name}</span>
                      </button>
                    ))}
              </div>
            );
          })}
          {groups.length === 0 ? <DashedBox>Nothing in stock yet</DashedBox> : null}
        </div>
        <div className="w-full min-w-0 flex-1 space-y-3">
          {stickers.length ? (
            <div className="grid gap-2.5" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(${size.width < 80 ? 150 : 200}px, 100%), 1fr))` }}>
              {stickers.slice(0, SHOWN_MOST).map((sticker) => (
                <StickerPicture key={sticker.code} sticker={sticker} size={size} showName={prefs.showNames} />
              ))}
            </div>
          ) : groups.length ? (
            <DashedBox color="#2F7BFF">Tick what you want stickers for</DashedBox>
          ) : null}
          {stickers.length > SHOWN_MOST ? (
            <p className="text-center text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
              And {stickers.length - SHOWN_MOST} more, which print too
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
