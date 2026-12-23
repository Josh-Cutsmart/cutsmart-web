import { getDownloadURL, ref as storageRef, uploadBytes } from "firebase/storage";
import { storage } from "@/lib/firebase";
import { isPreviewMode } from "@/lib/preview-mode";
import type { PhotoCut } from "@/lib/stock";

// A board's or a tape's colour from a photo of it (or a supplier's picture): the photo itself, and one colour from the part
// of it that's picked.

// (The part's middle and radius, as parts of the photo's width and height — the radius, of its shorter side.)
export type PhotoSpot = PhotoCut;
export const PHOTO_SPOT: PhotoSpot = { x: 0.5, y: 0.5, r: 0.42 };

const LOOK_PX = 24;
// (What's kept: sharp at the size it's shown, on a phone's screen too.)
const KEPT_PX = 900;
// (A huge photo's drawn down to this first: quicker, and a phone's camera makes them bigger than a page can hold.)
const MOST_PX = 1600;

export async function readPhoto(file: Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MOST_PX / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no-canvas");
    // (A see-through picture: on white, not black.)
    context.fillStyle = "#FFFFFF";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// The square inside the picked circle, small.
function lookAt(photo: HTMLCanvasElement, spot: PhotoSpot): Uint8ClampedArray | undefined {
  const side = Math.max(2, spot.r * Math.min(photo.width, photo.height) * Math.SQRT2);
  const canvas = document.createElement("canvas");
  canvas.width = LOOK_PX;
  canvas.height = LOOK_PX;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return undefined;
  const left = Math.min(Math.max(0, spot.x * photo.width - side / 2), Math.max(0, photo.width - side));
  const top = Math.min(Math.max(0, spot.y * photo.height - side / 2), Math.max(0, photo.height - side));
  context.imageSmoothingQuality = "high";
  context.drawImage(photo, left, top, Math.min(side, photo.width), Math.min(side, photo.height), 0, 0, LOOK_PX, LOOK_PX);
  return context.getImageData(0, 0, LOOK_PX, LOOK_PX).data;
}

// Its colour: the average of the middle of it, brightest and darkest bits (a glint, a knot, a scratch) left out.
export function photoColour(photo: HTMLCanvasElement, spot: PhotoSpot): string {
  const data = lookAt(photo, spot);
  if (!data) return "";
  const dots = Array.from({ length: LOOK_PX * LOOK_PX }, (_, i) => [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]);
  const light = ([r, g, b]: number[]) => 0.299 * r + 0.587 * g + 0.114 * b;
  dots.sort((a, b) => light(a) - light(b));
  const middle = dots.slice(Math.floor(dots.length * 0.15), Math.ceil(dots.length * 0.85));
  const mean = (part: number) => Math.round(middle.reduce((sum, dot) => sum + dot[part], 0) / middle.length);
  return `#${[mean(0), mean(1), mean(2)].map((n) => n.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

// The picture that's kept: all of it, its own shape — smaller, if it's huge, and never bigger than it was.
export function photoPicture(photo: HTMLCanvasElement): string {
  const scale = Math.min(1, KEPT_PX / Math.max(photo.width, photo.height));
  if (scale === 1) return photo.toDataURL("image/jpeg", 0.85);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(photo.width * scale));
  canvas.height = Math.max(1, Math.round(photo.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return "";
  context.imageSmoothingQuality = "high";
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}

// Kept with the company's other files, as its link. (In the Preview nothing's sent: the picture itself.)
export async function savePhoto(companyId: string, picture: string): Promise<string> {
  if (isPreviewMode()) return picture;
  if (!storage || !companyId) throw new Error("no-storage");
  // (Which part of it's the colour is on the end: it goes back on the end of its link.)
  const [data, cut] = picture.split("#");
  const blob = await (await fetch(data)).blob();
  const ref = storageRef(storage, `companies/${companyId}/stock/colour_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.jpg`);
  await uploadBytes(ref, blob, { contentType: "image/jpeg", cacheControl: "public, max-age=31536000" });
  const url = await getDownloadURL(ref);
  return cut ? `${url}#${cut}` : url;
}
