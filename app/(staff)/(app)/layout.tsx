"use client";

import { ProtectedRoute } from "@/components/protected-route";
import { AppShell } from "@/components/app-shell";
import { BillingNotices } from "@/components/billing-notices";
import { ConnectionStatus } from "@/components/connection-status";
import { DevMode } from "@/components/dev-mode";
import { PreviewBanner } from "@/components/preview-banner";
import { VerifyEmailGate } from "@/components/verify-email-gate";
import { WarmProjectPage } from "@/components/warm-project-page";
import { useAuth } from "@/lib/auth-context";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, membershipStatus } = useAuth();
  // A signed-in but unverified account never reaches the actual app — no sidebar, no nav, nothing
  // — until the code is confirmed. `!user` (still loading/not signed in) falls through to
  // ProtectedRoute's own redirect-to-login handling, unaffected by this gate.
  //
  // membershipStatus === "ready" matters as much as user.verified === false here — a slow/failed
  // membership load leaves user.verified as an UNKNOWN (not a confirmed false; see auth-context's
  // own comment on its error fallback), and without this guard an already-verified user hitting
  // that fallback got shown this full-screen gate purely from fetch latency, not real account
  // state — the reported "phantom verification prompt."
  if (user && membershipStatus === "ready" && user.verified === false) {
    return (
      <ProtectedRoute>
        <VerifyEmailGate />
      </ProtectedRoute>
    );
  }
  return (
    <ProtectedRoute>
      <AppShell>{children}</AppShell>
      {/* Dev users only (public/dev-emails.txt) — renders nothing for everyone else. */}
      <DevMode />
      {/* CutSmart Preview only (lib/preview-mode.ts). */}
      <PreviewBanner />
      {/* Offline, or changes slow to reach the database — and when they're all saved again. */}
      <ConnectionStatus />
      {/* The company's CutSmart subscription: its trial running out, a payment that didn't go through, read-only. */}
      <BillingNotices />
      {/* The project page's code, fetched ahead (it's big). */}
      <WarmProjectPage />
    </ProtectedRoute>
  );
}
