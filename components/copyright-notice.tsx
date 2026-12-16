"use client";

import { useSyncExternalStore } from "react";

// The small, faint © line along the bottom of the log in screen (components/login/login-screen.tsx) — not in the app
// itself. This year's, on the device, as the page is loaded — the page as the server built it may be from last year
// (built before New Year), and the browser puts it right as it starts.
const SERVER_YEAR = new Date().getFullYear();
const noSubscribe = () => () => {};
const deviceYear = () => new Date().getFullYear();
const serverYear = () => SERVER_YEAR;

export function CopyrightNotice({ className }: { className?: string }) {
  const year = useSyncExternalStore(noSubscribe, deviceYear, serverYear);
  return <p className={className}>© {year} CutSmart. All rights reserved.</p>;
}
