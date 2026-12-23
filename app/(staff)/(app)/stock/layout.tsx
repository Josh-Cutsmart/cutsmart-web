import type { Metadata } from "next";
import { HomeScreenManifestReload } from "@/components/home-screen-manifest-reload";

// The Stock page links its own web app manifest (start_url /stock), so "Add to Home Screen" from here makes
// a "Stock" icon that opens straight onto Stock, separate from the main CutSmart one — the same as the
// Calendar (see lib/home-screen-app.ts). appleWebApp is repeated in full because nested metadata replaces
// the root layout's object, not merges it.
export const metadata: Metadata = {
  title: "Stock",
  manifest: "/manifest-stock.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Stock",
  },
  // iOS only reads the apple-touch-icon (not the manifest's icons) for the home screen picture.
  icons: {
    apple: "/stock-apple-touch-icon.png",
  },
};

export default function StockLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <HomeScreenManifestReload />
      {children}
    </>
  );
}
