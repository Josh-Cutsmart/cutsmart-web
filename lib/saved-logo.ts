import { blobToDataUrl } from "@/lib/project-image-data";

// The company's logo, kept on this device once it's been loaded (components/company-logo-image.tsx): a copy of the picture,
// at the size it's shown, and its shape. So on the next visit it's there straight away, nothing downloaded, and what's under it
// never moves. By its address, which is a new one for each logo uploaded (Company Settings) — so the copy is never an old logo.

const STORAGE_KEY = "cutsmart_company_logos";
// The last few (someone in more than one company, or a logo just changed), the latest first.
const MAX_LOGOS = 3;
// A picture's longest, as its data URL: room on the device is limited, and shared with everything else saved there.
const MAX_PICTURE_LENGTH = 400_000;
// Bigger than that, it's redrawn this wide — the first that fits. (Shown 240px wide at most, or 100px tall on a phone: sharp on
// a high-resolution screen too.)
const REDRAW_WIDTHS = [960, 640, 480];

// picture: its data URL, or "" when there's no copy of it (only its size is known).
export type SavedLogo = { url: string; width: number; height: number; picture: string };

function readAll(): SavedLogo[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (row): row is SavedLogo =>
        Boolean(row) &&
        typeof row.url === "string" &&
        row.width > 0 &&
        row.height > 0 &&
        (row.picture === "" || (typeof row.picture === "string" && row.picture.startsWith("data:image/"))),
    );
  } catch {
    return [];
  }
}

function write(logo: SavedLogo): void {
  const rows = [logo, ...readAll().filter((row) => row.url !== logo.url)].slice(0, MAX_LOGOS);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
  } catch {
    // No room for the pictures: just the sizes, so its space is still kept for it.
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rows.map((row) => ({ ...row, picture: "" }))));
    } catch {
      // storage unavailable — it loads as it always has
    }
  }
}

export function readSavedLogo(url: string): SavedLogo | null {
  return (url && readAll().find((row) => row.url === url)) || null;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The logo wouldn't load."));
    img.src = src;
  });
}

async function fetchLogo(url: string): Promise<Blob> {
  const get = async (cache: RequestCache) => {
    const response = await fetch(url, { mode: "cors", credentials: "omit", cache });
    if (!response.ok) throw new Error(`The logo wouldn't load (${response.status}).`);
    return response.blob();
  };
  // (The browser may be holding the copy the page's own <img> got, which it won't let this read: got again, then.)
  return get("force-cache").catch(() => get("reload"));
}

async function logoPicture(url: string): Promise<string> {
  const blob = await fetchLogo(url);
  // (base64: a third longer than the file.)
  if (blob.type.startsWith("image/") && blob.size * 1.4 <= MAX_PICTURE_LENGTH) return blobToDataUrl(blob);
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await loadImage(objectUrl);
    for (const maxWidth of REDRAW_WIDTHS) {
      const width = Math.min(maxWidth, img.naturalWidth);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = Math.max(1, Math.round((width * img.naturalHeight) / img.naturalWidth));
      const context = canvas.getContext("2d");
      if (!context) return "";
      context.imageSmoothingQuality = "high";
      context.drawImage(img, 0, 0, canvas.width, canvas.height);
      // (See-through where it was. A browser that can't make a WebP gives a PNG.)
      const picture = canvas.toDataURL("image/webp", 0.92);
      if (picture.length <= MAX_PICTURE_LENGTH) return picture;
    }
    return "";
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

// Being saved now (it's on the page twice: the sidebar's, and the phone menu's).
const saving = new Set<string>();

// It's loaded on the page: its size kept straight away, then a copy of the picture.
export async function saveLogo(url: string, width: number, height: number): Promise<void> {
  if (!url || !(width > 0) || !(height > 0) || saving.has(url) || readSavedLogo(url)?.picture) return;
  saving.add(url);
  write({ url, width, height, picture: "" });
  try {
    const picture = await logoPicture(url);
    if (!picture) return;
    // (Only one that shows.)
    await loadImage(picture);
    write({ url, width, height, picture });
  } catch {
    // no copy this time — its size is kept, and the next visit tries again
  } finally {
    saving.delete(url);
  }
}
