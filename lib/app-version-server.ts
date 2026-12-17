import { notificationWords } from "@/lib/notification-messages";
import { FieldPath, FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { listCompanyMemberAccess } from "@/lib/api-company-access";
import { readPublicTextFile } from "@/lib/public-file-server";
import { addNotificationAndPush } from "@/lib/push-server";
import { parseUpdateNotesText, type WhatsNewHighlight } from "@/lib/update-notes-utils";

// Publishing a new version — only ever when a master (dev-emails.txt) says so (the What's New page's Publish, now or at a
// set date and time). Deploying never publishes anything by itself: a version in public/release-notes.txt
// that isn't in the changelog yet is a draft only masters see.
//
// Publishing (publishVersionNow):
// 1. If it's a staged Vercel deploy (built, but not the live site yet), it's made the live site — Vercel's
//    promote, with VERCEL_API_TOKEN (and VERCEL_TEAM_ID for a team's project). So the code goes live then
//    too, not when it was deployed.
// 2. It's added to the changelog (Application/changelog/versions) — the What's New page then shows it to
//    everyone the next time they open CutSmart.
// 3. If "Notify everyone" was ticked, everyone in every company gets a "New version" notification, pushed
//    to their phones/computers — each person once (appVersionAnnouncements/{version}, server-only; the
//    scheduled job finishes anything that didn't get through).
//
// A scheduled publish (appVersionPublishes/{version}, server-only) keeps what's to be published — the
// notes, which deploy to make live, whether to notify — and the scheduled job (every minute) runs it once
// its time comes.

export type PublishContent = { version: string; whatsNew: string; highlights: WhatsNewHighlight[] };
export type PublishResult = { ok: boolean; error?: string; version: string; promoted?: boolean; companies?: number; notified?: number };

const ANNOUNCEMENTS_COLLECTION = "appVersionAnnouncements";
const SCHEDULES_COLLECTION = "appVersionPublishes";

function changelogVersionsCollection() {
  return adminDb!.collection("Application").doc("changelog").collection("versions");
}

const versionIdOf = (version: string) => version.trim().toLowerCase();

// The version and notes this deploy carries (its own public/release-notes.txt). It used to be
// public/update-notes.txt — older copies of the app still read that one, which stays at a version everyone's
// seen (v0.5.0), so they never see a new version: no old "Updated to" pop-up, no publishing it themselves.
export async function readDeployedNotes(siteOrigin: string): Promise<PublishContent> {
  const { version, whatsNew, highlights } = parseUpdateNotesText(await readPublicTextFile("release-notes.txt", siteOrigin));
  return { version, whatsNew, highlights };
}

export async function isVersionPublished(version: string): Promise<boolean> {
  if (!adminDb || !version) return false;
  return (await changelogVersionsCollection().doc(versionIdOf(version)).get()).exists;
}

// ---- Vercel: which deploy this is, and making a deploy the live site.

export type DeployState = {
  // Running on Vercel (not a local dev server).
  onVercel: boolean;
  // This deploy is the live site.
  isLive: boolean;
  // The deploy publishing would make live (a staged production deploy), if any.
  deploymentId: string;
  // Making it live is set up (VERCEL_API_TOKEN).
  canPromote: boolean;
  // Why it can't be published from here, if it can't.
  blockedReason: string;
};

function hostOf(value: string): string {
  return value.replace(/^https?:\/\//i, "").replace(/\/.*$/, "").replace(/:\d+$/, "").toLowerCase();
}

export function deployStateFor(requestHost: string): DeployState {
  const onVercel = Boolean(process.env.VERCEL);
  const token = String(process.env.VERCEL_API_TOKEN || "").trim();
  if (!onVercel) {
    return {
      onVercel,
      isLive: false,
      deploymentId: "",
      canPromote: false,
      blockedReason: "Publishing is off on a local server — publish from the website.",
    };
  }
  const host = hostOf(requestHost);
  const productionHost = hostOf(String(process.env.VERCEL_PROJECT_PRODUCTION_URL || ""));
  const isLive = Boolean(productionHost) && (host === productionHost || host === `www.${productionHost}` || `www.${host}` === productionHost);
  if (isLive) return { onVercel, isLive, deploymentId: "", canPromote: Boolean(token), blockedReason: "" };
  const env = String(process.env.VERCEL_ENV || "");
  const deploymentId = String(process.env.VERCEL_DEPLOYMENT_ID || "").trim();
  let blockedReason = "";
  if (env !== "production") blockedReason = "This is a preview deploy — push it to the main branch to stage it for the live site, then publish it.";
  else if (!deploymentId) blockedReason = "Vercel didn't say which deploy this is — turn on System Environment Variables in the project's settings.";
  else if (!token) blockedReason = "Publishing can't make this deploy live yet — add a VERCEL_API_TOKEN environment variable in Vercel (or promote it in Vercel first, then publish from the live site).";
  return { onVercel, isLive, deploymentId: env === "production" ? deploymentId : "", canPromote: Boolean(token), blockedReason };
}

async function promoteDeployment(deploymentId: string): Promise<{ ok: boolean; error?: string }> {
  const token = String(process.env.VERCEL_API_TOKEN || "").trim();
  const projectId = String(process.env.VERCEL_PROJECT_ID || "").trim();
  if (!token || !projectId) return { ok: false, error: "vercel-not-configured" };
  const teamId = String(process.env.VERCEL_TEAM_ID || "").trim();
  const url = `https://api.vercel.com/v10/projects/${encodeURIComponent(projectId)}/promote/${encodeURIComponent(deploymentId)}${
    teamId ? `?teamId=${encodeURIComponent(teamId)}` : ""
  }`;
  try {
    const response = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
    if (response.ok) return { ok: true };
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    return { ok: false, error: body?.error?.message || `vercel-${response.status}` };
  } catch {
    return { ok: false, error: "vercel-unreachable" };
  }
}

// ---- Publishing

export async function publishVersionNow(options: {
  content: PublishContent;
  notify: boolean;
  publishedByUid: string;
  siteOrigin: string;
  // A staged deploy to make the live site first (none when it's already live).
  deploymentId?: string;
}): Promise<PublishResult> {
  const { content, notify, publishedByUid, siteOrigin, deploymentId } = options;
  const version = content.version;
  if (!adminDb) return { ok: false, error: "no-database", version };
  if (!version) return { ok: false, error: "no-version", version };
  const db = adminDb;
  const id = versionIdOf(version);
  const entryRef = changelogVersionsCollection().doc(id);
  if ((await entryRef.get()).exists) return { ok: false, error: "already-published", version };

  // The code first: if it can't go live, nothing is announced.
  let promoted = false;
  if (deploymentId) {
    const promotion = await promoteDeployment(deploymentId);
    if (!promotion.ok) return { ok: false, error: promotion.error || "promote-failed", version };
    promoted = true;
  }

  const recordRef = db.collection(ANNOUNCEMENTS_COLLECTION).doc(id);
  const created = await db.runTransaction(async (tx) => {
    if ((await tx.get(entryRef)).exists) return false;
    const nowIso = new Date().toISOString();
    tx.set(entryRef, {
      id,
      version,
      whatsNew: content.whatsNew,
      highlights: content.highlights,
      capturedAtIso: nowIso,
      publishedAtIso: nowIso,
      publishedByUid,
      updatedAt: FieldValue.serverTimestamp(),
      updatedAtIso: nowIso,
    });
    tx.set(recordRef, {
      version,
      notify,
      pending: notify,
      createdAtIso: nowIso,
      companies: {},
      ...(notify ? {} : { doneAtIso: nowIso }),
    });
    return true;
  });
  if (!created) return { ok: false, error: "already-published", version, promoted };
  // Anything scheduled for it is done with.
  await db.collection(SCHEDULES_COLLECTION).doc(id).set({ status: "published", publishedAtIso: new Date().toISOString() }, { merge: true }).catch(() => undefined);
  if (!notify) return { ok: true, version, promoted, companies: 0, notified: 0 };
  const announced = await announceToEveryone(recordRef, version, content.whatsNew, siteOrigin);
  return { ok: true, version, promoted, ...announced };
}

// Tells everyone — each person once, however many companies they're in (in the first of them). People are
// claimed in the announcement record before they're told (record.users), a batch at a time, so nobody's told
// twice even if the scheduled job and a publish are both at it, or it's picked up again after running out
// of time.
const ANNOUNCE_BATCH = 40;

async function announceToEveryone(
  recordRef: FirebaseFirestore.DocumentReference,
  version: string,
  whatsNew: string,
  siteOrigin: string,
): Promise<{ companies: number; notified: number }> {
  const db = adminDb!;
  const companyIds = (await db.collection("companies").select().get()).docs.map((docSnap) => docSnap.id);
  const companyOf = new Map<string, string>();
  for (const companyId of companyIds) {
    const members = await listCompanyMemberAccess(companyId).catch(() => []);
    for (const member of members) {
      const uid = member.access.uid;
      if (uid && !companyOf.has(uid)) companyOf.set(uid, companyId);
    }
  }

  const everyone = Array.from(companyOf.keys());
  let notified = 0;
  for (let start = 0; start < everyone.length; start += ANNOUNCE_BATCH) {
    const batch = everyone.slice(start, start + ANNOUNCE_BATCH);
    const claimed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(recordRef);
      const told = (snap.data()?.users ?? {}) as Record<string, unknown>;
      const fresh = batch.filter((uid) => !told[uid]);
      if (!fresh.length) return [];
      const nowIso = new Date().toISOString();
      // update(ref, field, value, ...more fields and values) — each person under users.<uid>.
      const more = fresh.slice(1).flatMap((uid) => [new FieldPath("users", uid), nowIso]);
      tx.update(recordRef, new FieldPath("users", fresh[0]), nowIso, ...more);
      return fresh;
    });
    await Promise.all(
      claimed.map((uid) =>
        addNotificationAndPush(
          uid,
          {
            title: notificationWords("app_version", "title", { version }),
            message: whatsNew || notificationWords("app_version", "message"),
            type: "app_version",
            // (Which version it's about: its title's words can be changed.)
            appVersion: version,
            companyId: companyOf.get(uid),
          },
          siteOrigin,
        ),
      ),
    );
    notified += claimed.length;
  }
  await recordRef.set({ pending: false, doneAtIso: new Date().toISOString() }, { merge: true });
  return { companies: companyIds.length, notified };
}

// ---- Scheduling

export type PublishSchedule = { scheduledForIso: string; notify: boolean; status: string; error?: string } | null;

export async function readPublishSchedule(version: string): Promise<PublishSchedule> {
  if (!adminDb || !version) return null;
  const snap = await adminDb.collection(SCHEDULES_COLLECTION).doc(versionIdOf(version)).get();
  const data = snap.data();
  if (!data) return null;
  return {
    scheduledForIso: String(data.scheduledForIso || ""),
    notify: Boolean(data.notify),
    status: String(data.status || ""),
    error: data.error ? String(data.error) : undefined,
  };
}

export async function schedulePublish(options: {
  content: PublishContent;
  notify: boolean;
  scheduledForIso: string;
  scheduledByUid: string;
  deploymentId?: string;
}): Promise<void> {
  const { content, notify, scheduledForIso, scheduledByUid, deploymentId } = options;
  const db = adminDb!;
  // Only the newest version waits to be published: an older one still scheduled is replaced (it would make
  // an older deploy live).
  const waiting = await db.collection(SCHEDULES_COLLECTION).where("status", "==", "scheduled").get();
  await Promise.all(
    waiting.docs
      .filter((docSnap) => docSnap.id !== versionIdOf(content.version))
      .map((docSnap) => docSnap.ref.set({ status: "replaced", replacedBy: content.version }, { merge: true })),
  );
  await db
    .collection(SCHEDULES_COLLECTION)
    .doc(versionIdOf(content.version))
    .set({
      version: content.version,
      whatsNew: content.whatsNew,
      highlights: content.highlights,
      notify,
      scheduledForIso,
      scheduledByUid,
      deploymentId: deploymentId || "",
      status: "scheduled",
      createdAtIso: new Date().toISOString(),
    });
}

// The publish that's waiting for its time (at most one — scheduling a newer version replaces it), with what
// it'll publish, so masters can preview it — and see when it goes out — from any page, not just its
// deploy's.
export type WaitingPublish = PublishContent & { scheduledForIso: string; notify: boolean };

export async function readWaitingPublish(): Promise<WaitingPublish | null> {
  if (!adminDb) return null;
  const snap = await adminDb.collection(SCHEDULES_COLLECTION).where("status", "==", "scheduled").limit(1).get();
  const data = snap.docs[0]?.data();
  if (!data) return null;
  return {
    version: String(data.version || ""),
    whatsNew: String(data.whatsNew || ""),
    highlights: Array.isArray(data.highlights) ? (data.highlights as WhatsNewHighlight[]) : [],
    scheduledForIso: String(data.scheduledForIso || ""),
    notify: Boolean(data.notify),
  };
}

export async function cancelScheduledPublish(version: string): Promise<void> {
  await adminDb!.collection(SCHEDULES_COLLECTION).doc(versionIdOf(version)).delete();
}

// ---- The scheduled job (app/api/cron/notifications, every minute)

// Runs one scheduled publish — claimed first, so the job and a Publish now can't both run it. null if it
// isn't waiting any more.
async function runScheduledPublish(ref: FirebaseFirestore.DocumentReference, siteOrigin: string): Promise<PublishResult | null> {
  const db = adminDb!;
  const data = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(ref);
    if (fresh.data()?.status !== "scheduled") return null;
    tx.update(ref, { status: "publishing", startedAtIso: new Date().toISOString() });
    return fresh.data() ?? null;
  });
  if (!data) return null;
  const published = await publishVersionNow({
    content: {
      version: String(data.version || ""),
      whatsNew: String(data.whatsNew || ""),
      highlights: Array.isArray(data.highlights) ? (data.highlights as WhatsNewHighlight[]) : [],
    },
    notify: Boolean(data.notify),
    publishedByUid: String(data.scheduledByUid || ""),
    siteOrigin,
    deploymentId: String(data.deploymentId || "") || undefined,
  });
  if (published.ok || published.error === "already-published") {
    await ref.set({ status: "published", publishedAtIso: new Date().toISOString() }, { merge: true });
  } else {
    await ref.set({ status: "failed", error: published.error || "failed" }, { merge: true });
  }
  return published;
}

// A scheduled publish, now instead of at its time (from any page — it has everything it needs).
export async function publishScheduledNow(version: string, siteOrigin: string): Promise<PublishResult> {
  if (!adminDb) return { ok: false, error: "no-database", version };
  const ran = await runScheduledPublish(adminDb.collection(SCHEDULES_COLLECTION).doc(versionIdOf(version)), siteOrigin);
  return ran ?? { ok: false, error: "not-scheduled", version };
}

export async function runAppVersionJobs(siteOrigin: string): Promise<{ published: string[]; failed: string[]; announced: number }> {
  const result = { published: [] as string[], failed: [] as string[], announced: 0 };
  if (!adminDb) return result;
  const db = adminDb;
  const nowIso = new Date().toISOString();

  // Scheduled publishes whose time has come.
  const due = await db.collection(SCHEDULES_COLLECTION).where("status", "==", "scheduled").get();
  for (const docSnap of due.docs) {
    if (String(docSnap.data().scheduledForIso || "") > nowIso) continue;
    const ran = await runScheduledPublish(docSnap.ref, siteOrigin);
    if (!ran) continue;
    (ran.ok || ran.error === "already-published" ? result.published : result.failed).push(ran.version);
  }

  // Announcements that didn't finish (a publish that ran out of time).
  const pending = await db.collection(ANNOUNCEMENTS_COLLECTION).where("pending", "==", true).limit(3).get();
  for (const recordSnap of pending.docs) {
    const version = String(recordSnap.data().version || "");
    const entry = await changelogVersionsCollection().doc(versionIdOf(version)).get();
    const announced = await announceToEveryone(recordSnap.ref, version, String(entry.data()?.whatsNew || ""), siteOrigin);
    result.announced += announced.notified;
  }
  return result;
}
