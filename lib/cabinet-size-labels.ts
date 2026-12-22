// The Cabinet Drawing's sizes written on the part itself (a front, a drawer, a panel): each along one of its edges, laid
// on the face it's on, so it turns with the drawing. No React here — where each goes, as an SVG matrix.
import type { CabinetPoint3, CabinetScreenFace } from "@/lib/cutlist-cabinet-shape";

type Projector = { k: number; project: (p: CabinetPoint3) => [number, number]; turn: (x: number, y: number, z: number) => CabinetPoint3 };
export type CabinetSizeAxis = "x" | "y" | "z";
export type CabinetPartSize = { key: string; axis: CabinetSizeAxis; text: string; title: string };
// Something on the drawing a size keeps clear of: its middle, and half its width and height (px, before the zoom).
export type CabinetSizeObstacle = { x: number; y: number; halfWidth: number; halfHeight: number };
export type CabinetSizeLabel = CabinetPartSize & {
  // The font's size (mm: the matrix takes mm on the face to the drawing), the text's middle on its baseline at 0, 0.
  size: number;
  matrix: string;
  // The face under it (its key) — none: off the part, over nothing.
  on: string | null;
  // Where it is on the drawing (px, before the zoom): its ends and its middle.
  points: Array<[number, number]>;
};

const AXES: CabinetSizeAxis[] = ["x", "y", "z"];
const TEXT_PX = 12.5;
// (A digit's width and height, to the font's size.)
const DIGIT = 0.58;
const CAP = 0.72;
const INSET = 0.45;
// (On a side turned away, how much its letters are drawn out again, so they read: still along its edges.)
const MOST_STRETCH = 2.6;
const SHARES = [0.5, 0.28, 0.72, 0.16, 0.84];

const insidePolygon = (point: [number, number], polygon: Array<[number, number]>) => {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > point[1] !== yj > point[1] && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};

// Each size's best place: along an edge of a face of the part that's turned to the eye and not hidden — in the middle of
// the edge, or along from there, clear of what's on the drawing (the gaps' bubbles) and of each other. On a face too thin
// to write on (a panel's edge), just off it instead. As big on the screen whatever the zoom, smaller where there isn't
// room. `faces`: those seen, back to front; `facing`: only on the part's faces that way (a front's: its front).
export function cabinetSizeLabels({
  part,
  sizes,
  faces,
  projector,
  zoom,
  obstacles,
  facing,
}: {
  part: string;
  sizes: CabinetPartSize[];
  faces: CabinetScreenFace[];
  projector: Projector;
  zoom: number;
  obstacles: CabinetSizeObstacle[];
  facing?: CabinetPoint3;
}): CabinetSizeLabel[] {
  const px = projector.k * zoom;
  const own = faces.flatMap((face) => {
    if (face.part !== part) return [];
    const across = face.normal.findIndex((n) => Math.abs(n) > 0.99);
    if (across < 0) return [];
    if (facing && face.normal.some((n, i) => Math.abs(n - facing[i]) > 0.01)) return [];
    const seen = projector.turn(face.normal[0], face.normal[1], face.normal[2])[2];
    if (seen < 0.12) return [];
    const lo = [0, 1, 2].map((i) => Math.min(...face.points.map((p) => p[i])));
    const hi = [0, 1, 2].map((i) => Math.max(...face.points.map((p) => p[i])));
    return [{ face, across, seen, lo, hi }];
  });
  const topAt = (point: [number, number]) => {
    for (let i = faces.length - 1; i >= 0; i -= 1) if (insidePolygon(point, faces[i].screen)) return faces[i];
    return null;
  };
  const origin = projector.project([0, 0, 0]);
  const along = AXES.map((_, i) => {
    const p = projector.project([i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0]);
    return [p[0] - origin[0], p[1] - origin[1]] as [number, number];
  });
  const stretch = (v: [number, number]) => Math.min(MOST_STRETCH, Math.max(1, projector.k / Math.max(1e-6, Math.hypot(v[0], v[1]))));
  const placed: CabinetSizeLabel[] = [];
  for (const item of sizes) {
    const a = AXES.indexOf(item.axis);
    const length = Math.max(...own.map(({ lo, hi }) => hi[a] - lo[a]), 0);
    const way = along[a];
    const wayLength = Math.hypot(way[0], way[1]);
    if (!(length > 0) || wayLength < 1e-6) continue;
    // (Read left to right — or, going up the screen, from the bottom up.)
    const forward = Math.abs(way[0]) < wayLength * 0.2 ? (way[1] < 0 ? 1 : -1) : way[0] > 0 ? 1 : -1;
    const right: [number, number] = [way[0] * forward, way[1] * forward];
    const wide = stretch(way);
    const steep = Math.abs(right[1]) > Math.abs(right[0]) * 1.2;
    type Place = { score: number; label: CabinetSizeLabel };
    type Try = { score: number; make: () => Place };
    const tries: Try[] = [];
    for (const { face, across, seen, lo, hi } of own) {
      if (across === a || hi[a] - lo[a] < length * 0.6) continue;
      const b = 3 - a - across;
      const depth = hi[b] - lo[b];
      const run = hi[a] - lo[a];
      const step = along[b];
      const high = stretch(step);
      // (Down its letters: the way that doesn't mirror them.)
      const down = right[0] * step[1] - right[1] * step[0] > 0 ? 1 : -1;
      for (const atLow of [true, false]) {
        const edge = atLow ? lo[b] : hi[b];
        const inward = atLow ? 1 : -1;
        // (The lower edge, or the one at the right.)
        const nicer = (steep ? step[0] : step[1]) * (atLow ? -1 : 1) > 0;
        for (const off of [false, true]) {
          const size = Math.min(TEXT_PX / px, (run * 0.9) / (item.text.length * DIGIT * wide), off ? Infinity : (depth * 0.6) / high);
          const half = (item.text.length * DIGIT * size * wide) / 2;
          const toward = off ? -inward : inward;
          const near = edge + toward * INSET * size * high;
          const base = -down === toward ? near : near + toward * CAP * size * high;
          const middle = near + (toward * CAP * size * high) / 2;
          const at = (i: number, j: number) => {
            const p: CabinetPoint3 = [0, 0, 0];
            p[across] = face.normal[across] > 0 ? hi[across] : lo[across];
            p[a] = i;
            p[b] = j;
            return projector.project(p);
          };
          const base0 = (size * px * 100) / TEXT_PX + seen * 30 + (nicer ? 8 : 0) - (off ? 45 : 0);
          SHARES.forEach((share, nth) => {
            const centre = Math.min(hi[a] - half, Math.max(lo[a] + half, lo[a] + run * share));
            tries.push({
              score: base0 - nth * 3,
              make: () => {
                const points = [-1, -0.5, 0, 0.5, 1].map((n) => at(centre + forward * n * half, middle));
                const under = points.map(topAt);
                // (On its face — or one of the part's beside it, the same way: it looks no different there.)
                const onIt = (f: CabinetScreenFace | null) => Boolean(f && f.part === part && f.normal.every((n, i) => Math.abs(n - face.normal[i]) < 0.01));
                const hidden = under.filter((f) => (off ? f !== null : !onIt(f))).length;
                const tall = (size * projector.k) / 2;
                const blocked = points.some((p) => obstacles.some((o) => Math.abs(p[0] - o.x) < o.halfWidth + tall && Math.abs(p[1] - o.y) < o.halfHeight + tall));
                const crossed = points.some((p) => placed.some((other) => other.points.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < (size + other.size) * projector.k * 0.6)));
                const o = at(centre, base);
                const matrix = [right[0] * wide, right[1] * wide, step[0] * down * high, step[1] * down * high, o[0], o[1]].map((n) => n.toFixed(5)).join(" ");
                return {
                  score: base0 - nth * 3 - hidden * (off ? 12 : 40) - (blocked ? 60 : 0) - (crossed ? 80 : 0),
                  label: { ...item, size, matrix: `matrix(${matrix})`, on: under[2]?.key ?? null, points },
                };
              },
            });
          });
        }
      }
    }
    // (The likeliest first: no need to look at one that can't beat the best.)
    tries.sort((m, n) => n.score - m.score);
    let best: Place | null = null;
    for (const attempt of tries) {
      if (best && attempt.score <= best.score) break;
      const place = attempt.make();
      if (!best || place.score > best.score) best = place;
    }
    if (best) placed.push(best.label);
  }
  return placed;
}
