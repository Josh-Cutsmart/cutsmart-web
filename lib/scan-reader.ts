import type { ScanAnswer } from "@/lib/scan-pixels";
import type { ScanJob } from "@/lib/scan-reader.worker";

// Reads QR codes off a phone's camera: the browser's own reader where it has one (Android); jsQR where it doesn't (an
// iPhone) — in a worker, so the page stays smooth while it looks. Only the code in the scanner's frame counts, so with a
// whole sheet of labels in view it's the one being pointed at.

export type ScanReader = { read: (video: HTMLVideoElement) => Promise<string>; stop: () => void };

type Found = { rawValue: string; boundingBox?: DOMRectReadOnly };
type Detector = { detect: (source: HTMLVideoElement) => Promise<Found[]> };
type DetectorCtor = { new (options: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> };

// The part of the picture to look in, and how big to read it.
type Shot = { x: number; y: number; w: number; h: number; width: number; height: number };

const MOST_PX = 720;
// (A reading that never comes back — the worker's gone: carried on without.)
const GIVE_UP_MS = 4000;

// The scanner's frame (components/scan-camera.module.css .aim): this much of the screen's width, this wide at most.
const FRAME_SHARE = 0.62;
const FRAME_MOST_PX = 240;

// How big things are on the picture: what's on screen of it (it fills its box, its edges cut off — more of them when it's
// shown bigger, data-closer: lib/scan-zoom.ts) and the frame.
function viewOf(video: HTMLVideoElement) {
  const { videoWidth: vw, videoHeight: vh, clientWidth: cw, clientHeight: ch } = video;
  const scale = Math.max(cw / vw, ch / vh) * (Number(video.dataset.closer) || 1) || 1;
  return { vw, vh, seenW: Math.min(vw, cw / scale || vw), seenH: Math.min(vh, ch / scale || vh), frame: Math.min(cw * FRAME_SHARE, FRAME_MOST_PX) / scale || Math.min(vw, vh) / 2 };
}

// Whether a code with its middle here is the one in the frame (or a little off it).
function inFrame(video: HTMLVideoElement, x: number, y: number): boolean {
  const { vw, vh, frame } = viewOf(video);
  return Math.max(Math.abs(x - vw / 2), Math.abs(y - vh / 2)) <= frame * 0.6;
}

// Turn about: the frame and a bit round it, in full detail (a small label's code), then all that's on screen (one held too
// close to fit the frame).
function shotOf(video: HTMLVideoElement, turn: number): Shot {
  const { vw, vh, seenW, seenH, frame } = viewOf(video);
  const side = Math.round(Math.min(frame * 1.3, seenW, seenH));
  const [w, h] = turn % 2 ? [Math.round(seenW), Math.round(seenH)] : [side, side];
  const scale = Math.min(1, MOST_PX / Math.max(w, h));
  return { x: Math.round((vw - w) / 2), y: Math.round((vh - h) / 2), w, h, width: Math.round(w * scale), height: Math.round(h * scale) };
}

async function nativeReader(): Promise<ScanReader | null> {
  const Native = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  if (!Native) return null;
  try {
    const formats = (await Native.getSupportedFormats?.()) ?? ["qr_code"];
    if (!formats.includes("qr_code")) return null;
    const detector = new Native({ formats: ["qr_code"] });
    return {
      read: async (video) => {
        const middle = ({ boundingBox: box }: Found) => (box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : { x: video.videoWidth / 2, y: video.videoHeight / 2 });
        const off = (found: Found) => Math.hypot(middle(found).x - video.videoWidth / 2, middle(found).y - video.videoHeight / 2);
        const found = (await detector.detect(video)).filter((one) => inFrame(video, middle(one).x, middle(one).y));
        return found.sort((a, b) => off(a) - off(b))[0]?.rawValue ?? "";
      },
      stop: () => undefined,
    };
  } catch {
    return null;
  }
}

function jsQrReader(): ScanReader {
  let worker: Worker | null = null;
  try {
    worker = new Worker(new URL("./scan-reader.worker.ts", import.meta.url));
  } catch {
    worker = null;
  }
  // An older iPhone has no canvas in a worker: the picture's pixels are sent to it instead.
  let sendsBitmaps = typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function";
  let turn = 0;
  let canvas: HTMLCanvasElement | null = null;

  const pixels = (video: HTMLVideoElement, shot: Shot) => {
    canvas ??= document.createElement("canvas");
    if (canvas.width !== shot.width) canvas.width = shot.width;
    if (canvas.height !== shot.height) canvas.height = shot.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context?.drawImage(video, shot.x, shot.y, shot.w, shot.h, 0, 0, shot.width, shot.height);
    return context?.getImageData(0, 0, shot.width, shot.height).data ?? null;
  };
  const ask = (to: Worker, job: ScanJob, transfer: Transferable[]) =>
    new Promise<ScanAnswer | null>((resolve) => {
      const done = (answer: ScanAnswer | null) => {
        window.clearTimeout(timer);
        to.onmessage = null;
        to.onerror = null;
        resolve(answer);
      };
      const timer = window.setTimeout(() => done(null), GIVE_UP_MS);
      to.onmessage = (event: MessageEvent<ScanAnswer>) => done(event.data);
      to.onerror = () => done(null);
      to.postMessage(job, transfer);
    });

  return {
    read: async (video) => {
      if (!video.videoWidth) return "";
      const shot = shotOf(video, turn++);
      const { width, height } = shot;
      const textOf = (answer: ScanAnswer | null) => (answer?.text && inFrame(video, shot.x + (answer.x / width) * shot.w, shot.y + (answer.y / height) * shot.h) ? answer.text : "");
      if (worker && sendsBitmaps) {
        const bitmap = await createImageBitmap(video, shot.x, shot.y, shot.w, shot.h).catch(() => null);
        // (Stopped meanwhile.)
        if (!worker) return "";
        const answer = bitmap ? await ask(worker, { bitmap, width, height }, [bitmap]) : { text: "", x: 0, y: 0, failed: true };
        if (answer && !answer.failed) return textOf(answer);
        if (answer) sendsBitmaps = false;
        else worker = null;
        return "";
      }
      const data = pixels(video, shot);
      if (!data) return "";
      if (worker) {
        const answer = await ask(worker, { pixels: data.buffer as ArrayBuffer, width, height }, [data.buffer as ArrayBuffer]);
        if (!answer) worker = null;
        return textOf(answer);
      }
      // No worker at all: on the page after all.
      const { readPixels } = await import("@/lib/scan-pixels");
      return textOf(readPixels(data, width, height));
    },
    stop: () => {
      worker?.terminate();
      worker = null;
    },
  };
}

export async function makeScanReader(): Promise<ScanReader> {
  return (await nativeReader()) ?? jsQrReader();
}
