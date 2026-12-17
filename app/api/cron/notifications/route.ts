import { NextResponse, type NextRequest } from "next/server";
import { adminDb, hasFirebaseAdminConfig } from "@/lib/firebase-admin";
import { runAppVersionJobs } from "@/lib/app-version-server";
import { runBillingJobs } from "@/lib/billing-jobs-server";
import { runCalendarReminders } from "@/lib/calendar-reminders-server";
import { runClientPortalPendingReminders } from "@/lib/client-portal-reminders-server";
import { runColumnAutomationStays, runScheduledColumnMoves } from "@/lib/column-automations-server";
import { runBackupReminders } from "@/lib/company-backup-reminders-server";
import { flushDueItemReminders } from "@/lib/item-reminders-server";
import { flushDueNotificationReminders, flushDuePushDigests } from "@/lib/push-server";

// The notifications scheduled job — meant to be called every minute or few by a scheduler, with the
// CRON_SECRET environment variable as `Authorization: Bearer <CRON_SECRET>` (what Vercel Cron sends) or
// `?key=<CRON_SECRET>` (for a service like cron-job.org). It sends:
// - calendar reminders that are due (lib/calendar-reminders-server.ts), for every company;
// - "quote not accepted / specifications not submitted yet" reminders (lib/client-portal-reminders-server.ts);
// - board columns' "has been in <column> for…" automations that are due, and their moves on a timer that are due
//   (lib/column-automations-server.ts);
// - notifications held by people's "time between notifications" whose time is up, grouped into one
//   (flushDuePushDigests in lib/push-server.ts);
// - "Remind me in…" reminders people set on a notification, once their time comes
//   (flushDueNotificationReminders in lib/push-server.ts);
// - a version a master scheduled to publish, once its time comes — made live, added to the changelog and
//   (if they asked) announced to everyone — and any announcement that didn't finish (lib/app-version-server.ts);
// - each company's backup reminder, on its day, to its owner and admins (lib/company-backup-reminders-server.ts);
// - the reminders people set on projects and leads for themselves, once they're due (lib/item-reminders-server.ts);
// - to a company's owner, its trial running out or a payment that didn't go through, and companies
//   moved to a subscription price that's changing (lib/billing-jobs-server.ts).

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const secret = String(process.env.CRON_SECRET || "").trim();
  if (!secret) return NextResponse.json({ ok: false, error: "cron-not-configured" }, { status: 503 });
  const header = String(request.headers.get("authorization") || "");
  const key = new URL(request.url).searchParams.get("key") || "";
  if (header !== `Bearer ${secret}` && key !== secret) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  if (!adminDb || !hasFirebaseAdminConfig) {
    return NextResponse.json({ ok: false, error: "missing-firebase-admin-config" }, { status: 500 });
  }
  const siteOrigin = new URL(request.url).origin;
  const [reminders, clientPortal, columnStays, columnMoves, groupsSent, notificationReminders, versions, backups, itemReminders, billing] = await Promise.all([
    runCalendarReminders({ siteOrigin }),
    runClientPortalPendingReminders({ siteOrigin }),
    runColumnAutomationStays({ siteOrigin }).catch((error) => {
      console.error("[cron/notifications] column automations failed:", error);
      return null;
    }),
    runScheduledColumnMoves({ siteOrigin }).catch((error) => {
      console.error("[cron/notifications] timed column moves failed:", error);
      return null;
    }),
    flushDuePushDigests(siteOrigin),
    flushDueNotificationReminders(siteOrigin).catch((error) => {
      console.error("[cron/notifications] notification reminders failed:", error);
      return 0;
    }),
    runAppVersionJobs(siteOrigin).catch((error) => {
      console.error("[cron/notifications] scheduled publish failed:", error);
      return null;
    }),
    runBackupReminders({ siteOrigin }).catch((error) => {
      console.error("[cron/notifications] backup reminders failed:", error);
      return null;
    }),
    flushDueItemReminders({ siteOrigin }).catch((error) => {
      console.error("[cron/notifications] item reminders failed:", error);
      return null;
    }),
    runBillingJobs({ siteOrigin }).catch((error) => {
      console.error("[cron/notifications] billing failed:", error);
      return null;
    }),
  ]);
  return NextResponse.json({ ok: true, reminders, clientPortal, columnStays, columnMoves, groupsSent, notificationReminders, versions, backups, itemReminders, billing });
}
