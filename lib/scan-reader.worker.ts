import { readPixels, type ScanAnswer } from "@/lib/scan-pixels";

// Reads a QR code out of a picture, away from the page: jsQR takes a phone long enough over one that doing it on the page
// made everything on it stutter. Sent by lib/scan-reader.ts.

export type ScanJob = { bitmap?: ImageBitmap; pixels?: ArrayBuffer; width: number; height: number };

const page = self as unknown as { onmessage: ((event: MessageEvent<ScanJob>) => void) | null; postMessage: (answer: ScanAnswer) => void };
let canvas: OffscreenCanvas | null = null;

function pixelsOf({ bitmap, pixels, width, height }: ScanJob): Uint8ClampedArray {
  if (pixels) return new Uint8ClampedArray(pixels);
  if (!bitmap) throw new Error("No picture");
  canvas ??= new OffscreenCanvas(width, height);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No canvas");
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return context.getImageData(0, 0, width, height).data;
}

page.onmessage = ({ data }) => {
  try {
    page.postMessage(readPixels(pixelsOf(data), data.width, data.height));
  } catch {
    page.postMessage({ text: "", x: 0, y: 0, failed: true });
  }
};
