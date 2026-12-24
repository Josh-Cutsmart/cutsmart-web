// The scanner's camera, zoomed in. A part label's code is small (11 to 15 mm) with a lot in it, and a phone held close
// enough for it to fill the frame can't focus that near (an iPhone Pro: 20 cm or so). Zoomed in, it's read from where the
// phone can: with the camera's own zoom where a page can use it; where it can't, the most detailed picture there is, shown
// bigger (lib/scan-reader.ts reads just what's shown).

export const CLOSER = 2.5;

type Range = { min?: number; max?: number };
type Abilities = { zoom?: Range; width?: Range; focusMode?: string[] };
type Extras = { zoom?: number; torch?: boolean; focusMode?: string };

// The picture asked for, to start with: in detail, but not so big it's slow. And the most there is, to show a part of.
export const PICTURE = { width: { ideal: 1920 }, height: { ideal: 1080 } };
const BIG_PICTURE = { width: { ideal: 3840 }, height: { ideal: 2160 } };

// (Whatever's set replaces what was: the size asked for is kept with it, where the browser takes the two together.)
async function set(track: MediaStreamTrack, extras: Extras): Promise<boolean> {
  const advanced = [extras as MediaTrackConstraintSet];
  try {
    await track.applyConstraints({ ...PICTURE, advanced });
    return true;
  } catch {
    // Chrome won't have them together: on their own.
  }
  try {
    await track.applyConstraints({ advanced });
    return true;
  } catch {
    return false;
  }
}

const zoomOf = (track: MediaStreamTrack) => (track.getSettings?.() as { zoom?: number } | undefined)?.zoom;

// Zooms the camera in; what it couldn't do itself is how much bigger its picture is to be shown (1: none).
export async function zoomIn(track: MediaStreamTrack): Promise<number> {
  const can = (track.getCapabilities?.() ?? {}) as Abilities;
  const focus = can.focusMode?.includes("continuous") ? { focusMode: "continuous" } : {};
  const from = zoomOf(track) || can.zoom?.min || 1;
  const to = Math.min(can.zoom?.max ?? 0, from * CLOSER);
  let zoomed = 1;
  if (to > from && (await set(track, { ...focus, zoom: to }))) zoomed = (zoomOf(track) ?? to) / from;
  else if (focus.focusMode) await set(track, focus);
  const rest = CLOSER / Math.max(1, zoomed);
  if (rest < 1.2) return 1;
  if ((can.width?.max ?? 0) > 2000 && zoomed <= 1) await track.applyConstraints(BIG_PICTURE).catch(() => undefined);
  return rest;
}

// The light, leaving the zoom as it is.
export async function setLight(track: MediaStreamTrack, on: boolean): Promise<boolean> {
  const zoom = zoomOf(track);
  return (zoom ? await set(track, { zoom, torch: on }) : false) || (await track.applyConstraints({ advanced: [{ torch: on } as unknown as MediaTrackConstraintSet] }).then(() => true, () => false));
}
