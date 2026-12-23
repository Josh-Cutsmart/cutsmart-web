"use client";

import { useEffect, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Check, ImagePlus, Minus, Palette, Plus, RotateCcw } from "lucide-react";
import { glassFieldClass, Segmented } from "@/components/settings-ui";
import { CLOSED, openedFrom, StockModal, type StockModalOpened } from "@/components/stock/stock-modal";
import { ColourDot, DashedBox, PillButton, RoundButton, TONES } from "@/components/stock/stock-ui";
import { hasSwatch, NO_SWATCH, STOCK_LOOKS, swatchFill, withPhotoCut, type StockColour, type StockSwatch } from "@/lib/stock";
import { PHOTO_SPOT, photoColour, photoPicture, readPhoto, savePhoto, type PhotoSpot } from "@/lib/stock-photo";

// A board's or a tape's colour. It's guessed from its name to start with; put right with a photo of it (chosen, dropped or
// pasted, with a ring to move onto the part that's the colour), a hex code, or one of the usual looks.

// (Nothing said about one that's still a guess, or from a photo: it shows.)
export const colourHow = (colour: StockColour): string =>
  colour.how === "picked" ? "Picked" : colour.how === "same" ? `Same as ${colour.from?.code ?? "the other"}` : "";

// `guess`: what it'd be with nothing picked.
type PickerProps = { companyId: string; name: string; own: StockSwatch; colour: StockColour; guess: StockColour; size?: number; disabled?: boolean; onPick: (next: StockSwatch) => void };

// (The sample is the button: pressed, it opens the pop-up to change it.)
export function StockColourButton({ size = 26, disabled, ...props }: PickerProps) {
  const [opened, setOpened] = useState<StockModalOpened>(CLOSED);
  const label = props.name ? `Change ${props.name}'s colour` : "Change its colour";
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        title={label}
        aria-label={label}
        onClick={(e) => setOpened(openedFrom(e.currentTarget))}
        className="inline-flex shrink-0 rounded-full transition enabled:hover:scale-[1.08] enabled:hover:brightness-95"
      >
        <ColourDot fill={props.colour.fill} size={size} />
      </button>
      <StockColourModal {...props} opened={opened} onClose={() => setOpened((prev) => ({ ...prev, open: false }))} />
    </>
  );
}

export function StockColourModal({ opened, onClose, ...props }: PickerProps & { opened: StockModalOpened; onClose: () => void }) {
  return (
    <StockModal opened={opened} onClose={onClose} label="Colour" title={props.name || "Colour"} icon={<Palette />} width={400}>
      <Picker {...props} onClose={onClose} />
    </StockModal>
  );
}

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
const toHex = (text: string): string => {
  const found = HEX.exec(text.trim())?.[1];
  if (!found) return "";
  return `#${found.length === 3 ? found.replace(/./g, "$&$&") : found}`.toUpperCase();
};

function Picker({ companyId, own, colour, guess, onPick, onClose }: PickerProps & { onClose: () => void }) {
  const [draft, setDraft] = useState<StockSwatch>(own);
  const [photo, setPhoto] = useState<{ canvas: HTMLCanvasElement; picture: string } | null>(null);
  const [spot, setSpot] = useState<PhotoSpot>(PHOTO_SPOT);
  // With a photo: shown as the photo, or as just its colour.
  const [as, setAs] = useState<"photo" | "colour">("photo");
  const [hex, setHex] = useState<string | null>(null);
  const [state, setState] = useState<{ busy: boolean; problem: string }>({ busy: false, problem: "" });
  const fileRef = useRef<HTMLInputElement | null>(null);

  const takeSpot = ({ canvas, picture }: { canvas: HTMLCanvasElement; picture: string }, next: PhotoSpot, how = as) => {
    setSpot(next);
    setHex(null);
    setDraft({ swatch: photoColour(canvas, next), swatchImage: how === "photo" ? withPhotoCut(picture, next, canvas.width / canvas.height) : "" });
  };
  const load = async (file: Blob | null | undefined) => {
    if (!file) return;
    if (file.type && !file.type.startsWith("image/")) {
      setState({ busy: false, problem: "That isn't a picture. Try a photo, a JPG or a PNG." });
      return;
    }
    try {
      const canvas = await readPhoto(file);
      const next = { canvas, picture: photoPicture(canvas) };
      setPhoto(next);
      setState({ busy: false, problem: "" });
      takeSpot(next, PHOTO_SPOT);
    } catch {
      setState({ busy: false, problem: "Couldn't open that picture. Try a JPG or a PNG." });
    }
  };
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  const imageIn = (data: DataTransfer | null) => Array.from(data?.files ?? []).find((file) => file.type.startsWith("image/"));
  // (Pasted anywhere while this is open — but not a code pasted in its box.)
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const file = imageIn(event.clipboardData);
      if (!file) return;
      event.preventDefault();
      void loadRef.current(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  const pickPlain = (swatch: string) => {
    setPhoto(null);
    setDraft({ swatch, swatchImage: "" });
    setState({ busy: false, problem: "" });
  };
  const typedHex = (text: string) => {
    setHex(text);
    const next = toHex(text);
    if (next) pickPlain(next);
  };
  const changed = draft.swatch !== own.swatch || draft.swatchImage !== own.swatchImage;
  const save = async () => {
    if (!changed) {
      onClose();
      return;
    }
    if (!draft.swatchImage.startsWith("data:")) {
      onPick(draft);
      onClose();
      return;
    }
    setState({ busy: true, problem: "" });
    try {
      onPick({ ...draft, swatchImage: await savePhoto(companyId, draft.swatchImage) });
      setState({ busy: false, problem: "" });
      onClose();
    } catch {
      setState({ busy: false, problem: "Couldn't save the photo. Check your connection and try again." });
    }
  };
  const shown = hasSwatch(draft) ? swatchFill(draft) : guess.fill;
  const picture = hasSwatch(draft) ? draft.swatchImage : (guess.from?.swatchImage ?? "");
  const code = /^#/.test(draft.swatch) ? draft.swatch.toUpperCase() : "";
  const heading = "text-[12.5px] font-semibold";
  const how = !hasSwatch(draft) ? colourHow(guess) : draft.swatchImage || photo ? "" : changed ? "Picked" : colourHow(colour);

  return (
    <div
      className="space-y-3.5"
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(e) => {
        e.preventDefault();
        void load(imageIn(e.dataTransfer) ?? null);
      }}
    >
      {/* (A photo: all of it, its own shape, never bigger than it is. Anything else: a board's shape.) */}
      <div className="flex items-center gap-3.5">
        {picture ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={picture} alt="" data-colour-board className="h-auto max-h-[190px] w-auto max-w-[216px] shrink-0 rounded-[10px] border max-sm:max-w-[58%]" style={{ borderColor: "rgba(15,23,42,0.24)" }} />
        ) : (
          <span aria-hidden="true" data-colour-board className="aspect-[2/1] w-[216px] shrink-0 rounded-[10px] border max-sm:w-[58%]" style={{ background: shown, borderColor: "rgba(15,23,42,0.24)" }} />
        )}
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
          <ColourDot fill={shown} size={38} />
          {how ? (
            <span className="min-w-0 text-[12.5px]" style={{ color: "var(--text-muted)" }}>
              {how}
            </span>
          ) : null}
          {hasSwatch(draft) ? (
            <PillButton
              size="sm"
              icon={<RotateCcw size={12} />}
              onClick={() => {
                setPhoto(null);
                setHex(null);
                setDraft(NO_SWATCH);
              }}
            >
              Reset
            </PillButton>
          ) : null}
        </div>
      </div>

      <div className="space-y-2">
        <h3 className={heading} style={{ color: "var(--text-main)" }}>
          Photo
        </h3>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          aria-label="Photo of it"
          onChange={(e) => {
            void load(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {photo ? (
          <>
            <PhotoRing url={photo.picture} ratio={photo.canvas.width / photo.canvas.height} spot={spot} onSpot={(next) => takeSpot(photo, next)} />
            <div className="flex flex-wrap items-center gap-2">
              <RoundButton color="red" size={26} label="A smaller ring" disabled={spot.r <= 0.06} onClick={() => takeSpot(photo, { ...spot, r: Math.max(0.05, spot.r / 1.35) })}>
                <Minus size={13} strokeWidth={2.8} />
              </RoundButton>
              <RoundButton color="green" size={26} label="A bigger ring" disabled={spot.r >= 0.5} onClick={() => takeSpot(photo, { ...spot, r: Math.min(0.5, spot.r * 1.35) })}>
                <Plus size={14} strokeWidth={2.8} />
              </RoundButton>
              <span className="flex-1" />
              <Segmented
                pill
                size="sm"
                tone="brand"
                value={as}
                onChange={(next) => {
                  setAs(next);
                  takeSpot(photo, spot, next);
                }}
                options={[
                  { value: "photo", label: "Show the photo" },
                  { value: "colour", label: "Just its colour" },
                ]}
              />
            </div>
            <PillButton size="sm" icon={<ImagePlus size={13} />} onClick={() => fileRef.current?.click()}>
              Use another photo
            </PillButton>
          </>
        ) : (
          <DashedBox color="#2F7BFF" className="min-h-[60px]" onClick={() => fileRef.current?.click()}>
            <ImagePlus size={17} />
            Choose, drop or paste a photo
          </DashedBox>
        )}
        {state.problem ? (
          <p role="alert" className="text-[12.5px] font-medium" style={{ color: "var(--danger-strong)" }}>
            {state.problem}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <h3 className={heading} style={{ color: "var(--text-main)" }}>
          Hex code
        </h3>
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label="Pick a colour"
            value={(code || "#D9B98A").toLowerCase()}
            onChange={(e) => {
              setHex(null);
              pickPlain(e.target.value.toUpperCase());
            }}
            className="h-9 w-11 shrink-0 cursor-pointer rounded-[8px] border-0 bg-transparent p-0"
          />
          <input
            className={glassFieldClass}
            aria-label="Hex code"
            placeholder="#F4F0E6"
            spellCheck={false}
            autoComplete="off"
            value={hex ?? code}
            onChange={(e) => typedHex(e.target.value)}
            onPaste={(e: ReactClipboardEvent<HTMLInputElement>) => {
              if (imageIn(e.clipboardData)) e.preventDefault();
            }}
            onBlur={() => setHex(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save();
            }}
          />
        </div>
      </div>

      <div className="space-y-2">
        <h3 className={heading} style={{ color: "var(--text-main)" }}>
          Looks like
        </h3>
        <div className="grid grid-cols-7 gap-2">
          {STOCK_LOOKS.map((look) => {
            const on = draft.swatch === look.value;
            return (
              <button
                key={look.value}
                type="button"
                title={look.label}
                aria-label={look.label}
                aria-pressed={on}
                onClick={() => {
                  setHex(null);
                  pickPlain(look.value);
                }}
                className="inline-flex justify-self-center rounded-full transition hover:scale-110"
                style={on ? { outline: "2px solid var(--brand)", outlineOffset: 2 } : undefined}
              >
                <ColourDot fill={look.fill} size={30} />
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex justify-end gap-2 pt-0.5">
        <PillButton onClick={onClose}>Cancel</PillButton>
        <PillButton color={TONES.ok} icon={<Check size={15} />} disabled={state.busy} onClick={() => void save()}>
          {state.busy ? "Saving…" : "Use this colour"}
        </PillButton>
      </div>
    </div>
  );
}

// The photo, with a ring on it: dragged, or put where it's pressed. The arrow keys move it too.
function PhotoRing({ url, ratio, spot, onSpot }: { url: string; ratio: number; spot: PhotoSpot; onSpot: (next: PhotoSpot) => void }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box?.width || !box.height) return;
    onSpot({ ...spot, x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)), y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)) });
  };
  const wide = 2 * spot.r * Math.min(1, 1 / ratio);
  return (
    <div className="flex justify-center rounded-[12px]" style={{ backgroundColor: "color-mix(in srgb, var(--text-main) 6%, transparent)" }}>
      <div
        ref={boxRef}
        role="slider"
        tabIndex={0}
        aria-label="The part of the photo to use"
        aria-valuenow={Math.round(spot.x * 100)}
        aria-valuetext={`${Math.round(spot.x * 100)}% across, ${Math.round(spot.y * 100)}% down`}
        className="relative cursor-crosshair touch-none overflow-hidden rounded-[12px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
        style={{ width: `min(100%, ${Math.round(230 * ratio)}px)`, aspectRatio: String(ratio), background: `url("${url}") center / cover` }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          move(e);
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e);
        }}
        onKeyDown={(e) => {
          const by = { ArrowLeft: [-0.03, 0], ArrowRight: [0.03, 0], ArrowUp: [0, -0.03], ArrowDown: [0, 0.03] }[e.key];
          if (!by) return;
          e.preventDefault();
          onSpot({ ...spot, x: Math.min(1, Math.max(0, spot.x + by[0])), y: Math.min(1, Math.max(0, spot.y + by[1])) });
        }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, width: `${wide * 100}%`, aspectRatio: "1", border: "2.5px solid #FFFFFF", boxShadow: "0 0 0 1.5px rgba(0,0,0,0.65), 0 0 0 2000px rgba(0,0,0,0.28), inset 0 0 0 1px rgba(0,0,0,0.5)" }}
        />
      </div>
    </div>
  );
}
