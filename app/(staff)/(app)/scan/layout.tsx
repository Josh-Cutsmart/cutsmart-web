import type { Metadata } from "next";
import { HomeScreenManifestReload } from "@/components/home-screen-manifest-reload";

// The Scan page links its own web app manifest (start_url /scan), so "Add to Home Screen" from here makes a "Scan" icon
// that opens straight onto the camera, separate from the main CutSmart one — the same as the Calendar (see
// lib/home-screen-app.ts). appleWebApp is repeated in full because nested metadata replaces the root layout's object, not
// merges it.
export const metadata: Metadata = {
  title: "Scan",
  manifest: "/manifest-scan.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Scan",
  },
  // iOS only reads the apple-touch-icon (not the manifest's icons) for the home screen picture.
  icons: {
    apple: "/scan-apple-touch-icon.png",
  },
};

export default function ScanLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <HomeScreenManifestReload />
      {children}
    </>
  );
}
