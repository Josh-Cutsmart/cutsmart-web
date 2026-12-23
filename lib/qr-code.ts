import qrcode from "qrcode-generator";

// A link's QR code, as rows of dark (true) and light modules — worked out once a link (every copy of a part has the same).
const qrCache = new Map<string, boolean[][]>();
export function qrModules(url: string): boolean[][] | null {
  const cached = qrCache.get(url);
  if (cached) return cached;
  try {
    // Medium error correction: still reads with a corner scuffed or a bit of glue over it.
    const code = qrcode(0, "M");
    code.addData(url);
    code.make();
    const count = code.getModuleCount();
    const rows = Array.from({ length: count }, (_, r) => Array.from({ length: count }, (_, c) => code.isDark(r, c)));
    qrCache.set(url, rows);
    return rows;
  } catch {
    return null;
  }
}
