"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Camera, Flashlight } from "lucide-react";
import styles from "@/components/scan-camera.module.css";
import { makeScanReader, type ScanReader } from "@/lib/scan-reader";
import { PICTURE, setLight as setCameraLight, zoomIn } from "@/lib/scan-zoom";

// A phone's camera, looking for a QR code (lib/scan-reader.ts reads them): Stock's Scan pop-up, and the Scan page. Each
// code's told once, until it's been looked away from.

const EVERY_MS = 120;
const SAME_AGAIN_MS = 2200;
// Nothing read for this long: what to try.
const SLOW_MS = 5000;

// Whether the app's on screen: a phone cuts the camera off when it isn't, so it's let go, and started again on coming back.
const onVisibility = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  return () => document.removeEventListener("visibilitychange", changed);
};
const usePageShown = () => useSyncExternalStore(onVisibility, () => !document.hidden, () => true);

type Problem = "" | "blocked" | "none";

// full: all of whatever it's in, rather than a box of its own. held: the picture stopped where it is, and nothing read.
// canType: there's a box below to type a code in instead. hint: a word under the frame.
export function ScanCamera({ active, full = false, held = false, canType = true, hint = "", onText }: { active: boolean; full?: boolean; held?: boolean; canType?: boolean; hint?: string; onText: (text: string) => void }) {
  const shown = usePageShown();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const onTextRef = useRef(onText);
  const heldRef = useRef(held);
  useEffect(() => {
    onTextRef.current = onText;
    heldRef.current = held;
  });
  useEffect(() => {
    const video = videoRef.current;
    if (!video?.srcObject) return;
    if (held) video.pause();
    else void video.play().catch(() => undefined);
  }, [held]);
  const [problem, setProblem] = useState<Problem>("");
  const [hit, setHit] = useState(false);
  const [light, setLight] = useState<"none" | "off" | "on">("none");
  // How much bigger its picture's shown, when the camera can't zoom in itself.
  const [closer, setCloser] = useState(1);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!active || !shown) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let reader: ScanReader | null = null;
    let timer = 0;
    let hitTimer = 0;
    let last = { text: "", atMs: 0 };
    let readAtMs = 0;
    const stop = () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearTimeout(hitTimer);
      stream?.getTracks().forEach((track) => track.stop());
      reader?.stop();
      trackRef.current = null;
    };
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setProblem("none");
          return;
        }
        const got = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, ...PICTURE } });
        stream = got;
        const video = videoRef.current;
        if (stopped || !video) {
          got.getTracks().forEach((track) => track.stop());
          return;
        }
        video.srcObject = got;
        await video.play().catch(() => undefined);
        const track = got.getVideoTracks()[0] ?? null;
        trackRef.current = track;
        const abilities = track?.getCapabilities?.() as { torch?: boolean } | undefined;
        setLight(abilities?.torch ? "off" : "none");
        setProblem("");
        setSlow(false);
        const [readerNow, bigger] = await Promise.all([makeScanReader(), track ? zoomIn(track).catch(() => 1) : 1]);
        if (stopped) {
          readerNow.stop();
          return;
        }
        reader = readerNow;
        setCloser(bigger);
        readAtMs = Date.now();
        const look = async () => {
          if (stopped) return;
          const text = video.readyState >= 2 && !heldRef.current ? await readerNow.read(video).catch(() => "") : "";
          if (stopped) return;
          const now = Date.now();
          if (text || heldRef.current) readAtMs = now;
          setSlow(now - readAtMs > SLOW_MS);
          if (text && !heldRef.current) {
            if (text !== last.text || now - last.atMs > SAME_AGAIN_MS) {
              setHit(true);
              window.clearTimeout(hitTimer);
              hitTimer = window.setTimeout(() => setHit(false), 700);
              navigator.vibrate?.(40);
              onTextRef.current(text);
            }
            last = { text, atMs: now };
          }
          timer = window.setTimeout(() => void look(), EVERY_MS);
        };
        void look();
      } catch (error) {
        const name = (error as { name?: string } | null)?.name;
        setProblem(name === "NotAllowedError" || name === "SecurityError" ? "blocked" : "none");
      }
    })();
    return stop;
  }, [active, shown]);

  const flipLight = () => {
    const next = light === "on" ? "off" : "on";
    if (trackRef.current) void setCameraLight(trackRef.current, next === "on").then((ok) => setLight(ok ? next : "none"));
  };

  return (
    <div className={full ? "absolute inset-0 overflow-hidden" : `relative w-full overflow-hidden rounded-[16px] ${problem ? "h-[150px]" : "h-[min(52svh,420px)]"}`} style={{ backgroundColor: "#101418" }}>
      <video ref={videoRef} playsInline muted data-closer={closer} className="absolute inset-0 h-full w-full object-cover" style={closer > 1 ? { transform: `scale(${closer})` } : undefined} />
      {problem ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-[13.5px] font-medium text-white">
          <Camera size={26} />
          <span>
            {problem === "blocked" ? "The camera is blocked. Allow it for CutSmart in your browser's settings" : "No camera to scan with here"}
            {canType ? (problem === "blocked" ? ", or type the code below." : ". Type the code below.") : "."}
          </span>
        </div>
      ) : (
        <span className={`${styles.aim} ${hit || held ? styles.aimHit : ""}`}>
          <i />
          <i />
          <i />
          <i />
          <u />
          {slow && !held ? <b>Hold it a little further away</b> : hint ? <b>{hint}</b> : null}
        </span>
      )}
      {light !== "none" && !problem && !held ? (
        <button type="button" onClick={flipLight} aria-pressed={light === "on"} aria-label="Light" className="absolute right-3 inline-flex h-11 w-11 items-center justify-center rounded-full text-white" style={{ top: full ? "max(12px, env(safe-area-inset-top, 0px))" : 12, backgroundColor: light === "on" ? "rgba(255,190,40,0.9)" : "rgba(0,0,0,0.45)" }}>
          <Flashlight size={20} />
        </button>
      ) : null}
    </div>
  );
}
