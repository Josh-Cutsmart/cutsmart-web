"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Flashlight } from "lucide-react";
import styles from "@/components/stock/stock.module.css";

// A phone's camera, looking for a QR code: the browser's own reader where it has one, jsQR (fetched only then) where it
// doesn't — an iPhone. Each code's told once, until it's been looked away from.

type Detector = { detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> };
type DetectorCtor = { new (options: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> };
type Reader = (video: HTMLVideoElement) => Promise<string>;

const EVERY_MS = 140;
const SAME_AGAIN_MS = 2200;
// (jsQR's picture: this wide is plenty to read a sticker at arm's length, and quick.)
const READ_AT_PX = 720;

async function makeReader(): Promise<Reader> {
  const Native = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  if (Native) {
    try {
      const formats = (await Native.getSupportedFormats?.()) ?? ["qr_code"];
      if (formats.includes("qr_code")) {
        const detector = new Native({ formats: ["qr_code"] });
        return async (video) => (await detector.detect(video))[0]?.rawValue ?? "";
      }
    } catch {
      // Not really there: jsQR.
    }
  }
  const { default: jsQR } = await import("jsqr");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return async (video) => {
    if (!context || !video.videoWidth) return "";
    const scale = Math.min(1, READ_AT_PX / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const picture = context.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(picture.data, picture.width, picture.height, { inversionAttempts: "dontInvert" })?.data ?? "";
  };
}

type Problem = "" | "blocked" | "none";

export function StockCamera({ active, onText }: { active: boolean; onText: (text: string) => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const onTextRef = useRef(onText);
  useEffect(() => {
    onTextRef.current = onText;
  });
  const [problem, setProblem] = useState<Problem>("");
  const [hit, setHit] = useState(false);
  const [light, setLight] = useState<"none" | "off" | "on">("none");

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer = 0;
    let hitTimer = 0;
    let last = { text: "", atMs: 0 };
    const stop = () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearTimeout(hitTimer);
      stream?.getTracks().forEach((track) => track.stop());
      trackRef.current = null;
    };
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setProblem("none");
          return;
        }
        const [got, read] = await Promise.all([
          navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 1280 } } }),
          makeReader(),
        ]);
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
        const look = async () => {
          if (stopped) return;
          const text = video.readyState >= 2 ? await read(video).catch(() => "") : "";
          if (stopped) return;
          const now = Date.now();
          if (text) {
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
  }, [active]);

  const flipLight = () => {
    const next = light === "on" ? "off" : "on";
    void trackRef.current
      ?.applyConstraints({ advanced: [{ torch: next === "on" } as unknown as MediaTrackConstraintSet] })
      .then(() => setLight(next))
      .catch(() => setLight("none"));
  };

  return (
    <div className={`relative w-full overflow-hidden rounded-[16px] ${problem ? "h-[150px]" : "h-[min(52svh,420px)]"}`} style={{ backgroundColor: "#101418" }}>
      <video ref={videoRef} playsInline muted className="absolute inset-0 h-full w-full object-cover" />
      {problem ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-[13.5px] font-medium text-white">
          <Camera size={26} />
          {problem === "blocked" ? "The camera is blocked. Allow it for CutSmart in your browser's settings, or type the code below." : "No camera to scan with here. Type the code below."}
        </div>
      ) : (
        <span aria-hidden="true" className={`${styles.aim} ${hit ? styles.aimHit : ""}`}>
          <i />
          <i />
          <i />
          <i />
          <u />
        </span>
      )}
      {light !== "none" && !problem ? (
        <button type="button" onClick={flipLight} aria-pressed={light === "on"} aria-label="Light" className="absolute right-3 top-3 inline-flex h-11 w-11 items-center justify-center rounded-full text-white" style={{ backgroundColor: light === "on" ? "rgba(255,190,40,0.9)" : "rgba(0,0,0,0.45)" }}>
          <Flashlight size={20} />
        </button>
      ) : null}
    </div>
  );
}
