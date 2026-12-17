import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const nextConfig: NextConfig = {
  // A .txt imported into the code is its text: notification-messages.txt, every notification's wording, and dev-emails.txt,
  // CutSmart's masters (only ever imported by the server: lib/admin-server.ts).
  webpack(config) {
    config.module.rules.push({ test: /\.txt$/, type: "asset/source" });
    return config;
  },
  // The server reads these from its own deploy (lib/public-file-server.ts) — e.g. publishing a staged
  // deploy's What's New, whose address can't be fetched past Vercel's protection.
  outputFileTracingIncludes: {
    "/api/**/*": ["./public/release-notes.txt"],
  },
  // The Contacts page used to be at /clients — old links, bookmarks and home-screen icons still land on it
  // (with their ?contact=<id> kept).
  async redirects() {
    return [
      { source: "/clients", destination: "/contacts", permanent: true },
      { source: "/clients/:path*", destination: "/contacts/:path*", permanent: true },
    ];
  },
  async headers() {
    return [
      {
        // The back end: never inside another site's page (where someone could be tricked into pressing its buttons), and never
        // listed by a search engine.
        source: "/admin/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        source: "/api/admin/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        // The phone/desktop notifications service worker (public/sw.js): never cached, so an update
        // always reaches devices.
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
    ];
  },
};

// Crash reporting (lib/crash-reporting.ts). With SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT set on Vercel, each
// build also sends Sentry its source maps — so a report shows the real code, not the minified — and then deletes them
// from the build, so they're never served. Without them, no source maps at all.
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
  widenClientFileUpload: true,
  // Nothing about the build itself sent to Sentry, and quiet locally.
  telemetry: false,
  silent: !process.env.CI,
  // Errors only (no tracing, no screen recordings): their code left out of the app.
  bundleSizeOptimizations: {
    excludeDebugStatements: true,
    excludeTracing: true,
    excludeReplayShadowDom: true,
    excludeReplayIframe: true,
    excludeReplayWorker: true,
  },
});
