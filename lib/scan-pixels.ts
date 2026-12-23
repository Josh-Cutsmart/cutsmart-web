import jsQR from "jsqr";

// A QR code in a picture's pixels. x, y: its middle, in that picture. (On its own, for lib/scan-reader.ts to fetch only when
// it's needed: jsQR's big.)
export type ScanAnswer = { text: string; x: number; y: number; failed?: boolean };

export function readPixels(pixels: Uint8ClampedArray, width: number, height: number): ScanAnswer {
  const code = jsQR(pixels, width, height, { inversionAttempts: "dontInvert" });
  if (!code?.data) return { text: "", x: 0, y: 0 };
  const { topLeftCorner: a, bottomRightCorner: b } = code.location;
  return { text: code.data, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
