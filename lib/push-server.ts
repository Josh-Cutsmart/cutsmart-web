import { notificationTemplate, notificationWords } from "@/lib/notification-messages";
import { createHash } from "crypto";
import webpush from "web-push";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import {
  isPushNotificationWanted,
  normalizePushQuietMinutes,
  pushGroupPhrase,
  pushNotificationBody,
  pushNotificationUrl,
} from "@/lib/push-notification-types";

// Server side of phone/desktop notifications (web push — see lib/push-client.ts for the device side).
// Each device that turned notifications on is a doc in the top-level `pushSubscriptions` collection
// (server-only: no client rules, so nobody can read another person's devices), keyed by a hash of its
// push address, so one device only ever belongs to one user — whoever turned them on there last.

export const PUSH_SUBSCRIPTIONS_COLLECTION = "pushSubscriptions";

export function pushSubscriptionDocId(endpoint: string): string {
  return createHash("sha256").update(endpoint).digest("hex").slice(0, 40);
}

let configuredSubject = "";
// The keys come from the environment (NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY). VAPID_SUBJECT is
// a contact for the push services (mailto: or https:) — without one, the site's own address is used, or
// on a local dev server (plain http://localhost, which the push services don't accept) the real site's.
// Not a made-up address: Apple's push service (iPhones, Macs) turns down a push from one, where Google's lets
// it through — so pushes sent from a local copy reached computers and Android but never an iPhone.
const PUSH_SUBJECT_FALLBACK = "https://www.cutsmart.nz";

function configureWebPush(siteOrigin: string): boolean {
  const publicKey = String(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "").trim();
  const privateKey = String(process.env.VAPID_PRIVATE_KEY || "").trim();
  if (!publicKey || !privateKey) return false;
  const envSubject = String(process.env.VAPID_SUBJECT || "").trim();
  const subject = /^(mailto:|https:\/\/)/i.test(envSubject)
    ? envSubject
    : /^https:\/\//i.test(siteOrigin)
      ? siteOrigin
      : PUSH_SUBJECT_FALLBACK;
  if (configuredSubject !== subject) {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    configuredSubject = subject;
  }
  return true;
}

export type PushPayload = {
  title: string;
  body: string;
  url: string;
  // Its line in a notification of several together, if not its message (an event's, without its project). Kept on the
  // server — not sent to devices.
  groupLine?: string;
  tag?: string;
  icon?: string;
  badgeCount?: number;
  // Buttons on the notification (Android and computers — iPhones don't show them): tapping one makes
  // the service worker (public/sw.js) POST { token: actionToken, decision: action } to actionUrl.
  actions?: Array<{ action: string; title: string }>;
  actionUrl?: string;
  actionToken?: string;
};
// errors: each device whose push service turned it down — which service, its status and its reason (no address or keys).
export type PushSendResult = { sent: number; removed: number; failed: number; reason?: string; errors?: string[] };

// ---- Time between notifications (User Settings — users/{uid}.pushQuietMinutes): after a notification
// reaches someone's devices, any more within that time are held in pushThrottle/{uid} (server-only) and
// go out together as one when it's up ("10 new leads") — from the next notification after it, or the
// scheduled job (flushDuePushDigests, app/api/cron/notifications). Ones with buttons (unlock requests)
// aren't held, so their buttons still work.

const PUSH_THROTTLE_COLLECTION = "pushThrottle";
// How many held notifications are kept word for word (the count keeps going past it).
const MAX_HELD = 50;

export type HeldPush = { type: string; title: string; body: string; url: string; atMs: number; groupLine?: string };

// One notification standing for several, as a list — a line each (phones and computers show the first
// few, and the rest when it's expanded): "10 new leads" with the latest few, or for a mix, "5 new
// notifications" with how many of each kind ("• 3 new leads", "• 2 quotes accepted").
const GROUP_LIST_LINES = 5;
const groupListLine = (text: string) => `• ${text.length > 90 ? `${text.slice(0, 87).trimEnd()}…` : text}`;

export function groupedPayload(held: HeldPush[], total: number): PushPayload {
  if (held.length === 1 && total === 1) {
    return { title: held[0].title, body: held[0].body, url: held[0].url, tag: "cutsmart-group" };
  }
  const types = Array.from(new Set(held.map((item) => item.type)));
  const urls = Array.from(new Set(held.map((item) => item.url)));
  if (types.length === 1) {
    const phrase = pushGroupPhrase(types[0], total);
    const latest = held.slice(-GROUP_LIST_LINES).reverse().map((item) => item.groupLine || item.body || item.title).filter(Boolean);
    const more = total - latest.length;
    return {
      title: phrase.charAt(0).toUpperCase() + phrase.slice(1),
      body: [...latest.map(groupListLine), ...(more > 0 ? [notificationWords("group", "more", { count: more })] : [])].join("\n"),
      url: urls.length === 1 ? urls[0] : types[0].startsWith("lead_") ? "/leads" : "/dashboard",
      tag: "cutsmart-group",
    };
  }
  const counts = types
    .map((type) => ({ type, count: held.filter((item) => item.type === type).length }))
    .sort((a, b) => b.count - a.count);
  return {
    title: notificationWords("group", "mixed_title", { count: total }),
    body: counts.map(({ type, count }) => groupListLine(pushGroupPhrase(type, count))).join("\n"),
    url: urls.length === 1 ? urls[0] : "/dashboard",
    tag: "cutsmart-group",
  };
}

// Sends to every device the user turned notifications on for, unless they've switched this kind of
// notification off (skipChoices: one they asked for themselves, like a reminder they set), or it's within their time between
// notifications (then it's held — skipQuiet: send now regardless). Devices the push service says no
// longer exist (the app was removed, notifications were turned off in the phone's settings, …) are deleted.
export async function sendPushToUser(
  uid: string,
  payload: PushPayload,
  options: { type: string; siteOrigin: string; skipChoices?: boolean; skipQuiet?: boolean },
): Promise<PushSendResult> {
  const result: PushSendResult = { sent: 0, removed: 0, failed: 0 };
  const userId = String(uid || "").trim();
  if (!adminDb || !userId) return { ...result, reason: "no-database" };
  if (!configureWebPush(options.siteOrigin)) return { ...result, reason: "not-configured" };
  const db = adminDb;
  const [userSnap, subsSnap] = await Promise.all([
    db.collection("users").doc(userId).get(),
    db.collection(PUSH_SUBSCRIPTIONS_COLLECTION).where("uid", "==", userId).get(),
  ]);
  if (subsSnap.empty) return { ...result, reason: "no-devices" };
  if (!options.skipChoices && !isPushNotificationWanted(userSnap.data(), options.type)) {
    return { ...result, reason: "type-off" };
  }

  let toSend = payload;
  const quietMs = options.skipQuiet || payload.actions?.length ? 0 : normalizePushQuietMinutes(userSnap.data()?.pushQuietMinutes) * 60_000;
  if (quietMs > 0) {
    const throttleRef = db.collection(PUSH_THROTTLE_COLLECTION).doc(userId);
    const item: HeldPush = {
      type: options.type,
      title: payload.title,
      body: payload.body,
      url: payload.url,
      atMs: Date.now(),
      ...(payload.groupLine ? { groupLine: payload.groupLine } : {}),
    };
    const decision = await db.runTransaction(async (tx) => {
      const snap = await tx.get(throttleRef);
      const state = (snap.data() ?? {}) as Record<string, unknown>;
      const lastSentMs = Number(state.lastSentMs) || 0;
      const held = Array.isArray(state.held) ? (state.held as HeldPush[]) : [];
      const heldCount = Number(state.heldCount) || held.length;
      const now = Date.now();
      if (now < lastSentMs + quietMs) {
        // Still within the time since the last one: hold it, to go out when that time's up.
        tx.set(throttleRef, {
          lastSentMs,
          held: [...held, item].slice(-MAX_HELD),
          heldCount: heldCount + 1,
          flushAtMs: lastSentMs + quietMs,
        });
        return { hold: true as const };
      }
      tx.set(throttleRef, { lastSentMs: now, held: [], heldCount: 0, flushAtMs: FieldValue.delete() }, { merge: true });
      return { hold: false as const, held, heldCount };
    });
    if (decision.hold) return { ...result, reason: "held" };
    // Anything still held from before goes out together with this one.
    if (decision.heldCount > 0) toSend = groupedPayload([...decision.held, item], decision.heldCount + 1);
  }

  // The app icon's badge: how many notifications they haven't read yet.
  let badgeCount = toSend.badgeCount;
  if (badgeCount === undefined) {
    try {
      const unread = await db.collection("users").doc(userId).collection("notifications").where("read", "==", false).count().get();
      badgeCount = unread.data().count;
    } catch {
      badgeCount = undefined;
    }
  }
  // sentAt: when it went out — a device that was off or offline gets it later, and the service worker (public/sw.js)
  // gathers those that waited into one notification rather than a pile of them.
  // (groupTitle, groupMore: the wording for when public/sw.js gathers late ones into one — it can't read the file itself.)
  // (Its line for a group stays here.)
  const { groupLine: _groupLine, ...forDevice } = toSend;
  void _groupLine;
  const body = JSON.stringify({ icon: "/icon-192.png", groupTitle: notificationTemplate("group", "mixed_title"), groupMore: notificationTemplate("group", "more"), ...forDevice, ...(badgeCount !== undefined ? { badgeCount } : {}), sentAt: Date.now() });
  await Promise.all(
    subsSnap.docs.map(async (docSnap) => {
      const data = docSnap.data() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      if (!data.endpoint || !data.keys?.p256dh || !data.keys?.auth) {
        await docSnap.ref.delete().catch(() => undefined);
        result.removed += 1;
        return;
      }
      try {
        await webpush.sendNotification(
          { endpoint: data.endpoint, keys: { p256dh: data.keys.p256dh, auth: data.keys.auth } },
          body,
          { TTL: 60 * 60 * 24, urgency: "high" },
        );
        result.sent += 1;
      } catch (error) {
        const statusCode = (error as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await docSnap.ref.delete().catch(() => undefined);
          result.removed += 1;
        } else {
          result.failed += 1;
          // Which push service turned it down and why (its status and reason) — no address or keys.
          const host = (() => {
            try {
              return new URL(data.endpoint ?? "").host;
            } catch {
              return "?";
            }
          })();
          const reason = String((error as { body?: unknown }).body ?? "").slice(0, 160);
          console.warn(`[push] ${host} refused a push (${statusCode ?? "no status"}): ${reason}`);
          result.errors = [...(result.errors ?? []), `${host} ${statusCode ?? "no status"} ${reason}`.trim()];
        }
      }
    }),
  );
  return result;
}

// Sends what's been held for everyone whose time between notifications is up (when nothing new came in
// to carry it out) — called by the scheduled job and, as a backup, by any open app.
export async function flushDuePushDigests(siteOrigin: string): Promise<number> {
  if (!adminDb) return 0;
  const db = adminDb;
  const now = Date.now();
  const due = await db.collection(PUSH_THROTTLE_COLLECTION).where("flushAtMs", "<=", now).limit(200).get();
  let flushed = 0;
  for (const docSnap of due.docs) {
    const claimed = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(docSnap.ref);
      const state = (fresh.data() ?? {}) as Record<string, unknown>;
      const held = Array.isArray(state.held) ? (state.held as HeldPush[]) : [];
      const heldCount = Number(state.heldCount) || held.length;
      if (!(Number(state.flushAtMs) <= now) || !held.length) return null;
      // Counts as a send: the next one waits the full time again.
      tx.set(docSnap.ref, { lastSentMs: now, held: [], heldCount: 0, flushAtMs: FieldValue.delete() }, { merge: true });
      return { held, heldCount };
    });
    if (!claimed) continue;
    await sendPushToUser(docSnap.id, groupedPayload(claimed.held, claimed.heldCount), {
      type: "group",
      siteOrigin,
      skipChoices: true,
      skipQuiet: true,
    }).catch(() => undefined);
    flushed += 1;
  }
  return flushed;
}

// "Remind me in…" reminders (app/api/push/remind): one per notification, notificationReminders/{uid}_{id}
// = { uid, notificationId, dueAtMs }. Asking again for the same notification replaces its reminder.
export const NOTIFICATION_REMINDERS_COLLECTION = "notificationReminders";

// Sends the reminders that are due — called by the scheduled job. Each one goes once (it's deleted as it's
// claimed), and only if the notification is still there and still set to come back at that time (not
// cleared, or moved to another time since). They asked for this one by name, so it goes whatever their choice for that
// kind of notification is, and isn't held for their time between notifications.
export async function flushDueNotificationReminders(siteOrigin: string): Promise<number> {
  if (!adminDb) return 0;
  const db = adminDb;
  const now = Date.now();
  const due = await db.collection(NOTIFICATION_REMINDERS_COLLECTION).where("dueAtMs", "<=", now).limit(200).get();
  let sent = 0;
  for (const docSnap of due.docs) {
    const reminder = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(docSnap.ref);
      if (!fresh.exists) return null;
      const data = (fresh.data() ?? {}) as Record<string, unknown>;
      if (!(Number(data.dueAtMs) <= now)) return null;
      tx.delete(docSnap.ref);
      return { uid: String(data.uid || ""), notificationId: String(data.notificationId || ""), dueAtMs: Number(data.dueAtMs) };
    });
    if (!reminder?.uid || !reminder.notificationId) continue;
    const snap = await db.collection("users").doc(reminder.uid).collection("notifications").doc(reminder.notificationId).get();
    if (!snap.exists) continue;
    const data = (snap.data() ?? {}) as Record<string, unknown>;
    if (Date.parse(String(data.snoozedUntilIso || "")) !== reminder.dueAtMs) continue;
    await sendPushToUser(
      reminder.uid,
      {
        title: String(data.title || "CutSmart").trim() || "CutSmart",
        body: pushNotificationBody(data),
        url: pushNotificationUrl(data),
        tag: reminder.notificationId,
      },
      { type: String(data.type || ""), siteOrigin, skipChoices: true, skipQuiet: true },
    ).catch(() => undefined);
    sent += 1;
  }
  return sent;
}

// Sends a notification that's already in someone's Notifications list (users/{uid}/notifications) to
// their devices — once: it's stamped pushedAtIso, so asking again does nothing.
// Several notifications someone's due at the same moment (events coming up): all in their Notifications list as they are,
// and one push for the lot — "3 new events coming up", with them listed under it (groupedPayload). Just the one: as it
// would be on its own.
export async function pushStoredNotificationsTogether(uid: string, notificationIds: string[], siteOrigin: string, url: string): Promise<void> {
  if (!adminDb || !notificationIds.length) return;
  if (notificationIds.length === 1) {
    await pushStoredNotification(uid, notificationIds[0], siteOrigin);
    return;
  }
  const db = adminDb;
  const refs = notificationIds.map((id) => db.collection("users").doc(uid).collection("notifications").doc(id));
  const claimed = (
    await Promise.all(
      refs.map((ref) =>
        db.runTransaction(async (tx) => {
          const snap = await tx.get(ref);
          const data = (snap.data() ?? {}) as Record<string, unknown>;
          if (!snap.exists || data.pushedAtIso) return null;
          tx.update(ref, { pushedAtIso: new Date().toISOString() });
          return { ref, data };
        }),
      ),
    )
  ).filter((row): row is NonNullable<typeof row> => row !== null);
  if (!claimed.length) return;
  const type = String(claimed[0].data.type || "");
  const atMs = Date.now();
  const held: HeldPush[] = claimed.map(({ data }) => ({
    type,
    title: String(data.title || "CutSmart").trim() || "CutSmart",
    body: pushNotificationBody(data),
    url: pushNotificationUrl(data),
    atMs,
    ...(String(data.groupLine || "").trim() ? { groupLine: String(data.groupLine).trim() } : {}),
  }));
  // (Listed soonest first: groupedPayload shows the last of them first.)
  const payload = groupedPayload([...held].reverse(), held.length);
  const result = await sendPushToUser(uid, held.length > 1 ? { ...payload, url } : payload, { type, siteOrigin });
  await Promise.all(
    claimed.map(({ ref }) =>
      ref
        .update({
          pushResult: {
            sent: result.sent,
            failed: result.failed,
            removed: result.removed,
            reason: result.reason ?? null,
            errors: result.errors ?? [],
            origin: siteOrigin,
            together: claimed.length,
          },
        })
        .catch(() => undefined),
    ),
  );
}

export async function pushStoredNotification(
  uid: string,
  notificationId: string,
  siteOrigin: string,
  // skipChoices: one they asked for themselves (a reminder they set) — it goes whatever their choices for that kind are.
  options?: { skipChoices?: boolean },
): Promise<PushSendResult & { skipped?: string }> {
  const empty = { sent: 0, removed: 0, failed: 0 };
  if (!adminDb) return { ...empty, reason: "no-database" };
  const ref = adminDb.collection("users").doc(uid).collection("notifications").doc(notificationId);
  const claimed = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const data = (snap.data() ?? {}) as Record<string, unknown>;
    if (data.pushedAtIso) return null;
    tx.update(ref, { pushedAtIso: new Date().toISOString() });
    return data;
  });
  if (!claimed) return { ...empty, skipped: "missing-or-already-sent" };
  const result = await sendPushToUser(
    uid,
    {
      title: String(claimed.title || "CutSmart").trim() || "CutSmart",
      body: pushNotificationBody(claimed),
      url: pushNotificationUrl(claimed),
      tag: notificationId,
      // (Held for the time between notifications, it goes out in a group with this line.)
      ...(String(claimed.groupLine || "").trim() ? { groupLine: String(claimed.groupLine).trim() } : {}),
    },
    { type: String(claimed.type || ""), siteOrigin, skipChoices: options?.skipChoices },
  );
  // How it went, kept on the notification — how many devices took it, and why any didn't (no devices, switched
  // off, held for the time between notifications, or a push service's refusal) — so a missing one can be traced.
  await ref
    .update({
      pushResult: {
        sent: result.sent,
        failed: result.failed,
        removed: result.removed,
        reason: result.reason ?? null,
        errors: result.errors ?? [],
        origin: siteOrigin,
      },
    })
    .catch(() => undefined);
  return result;
}

// Whether `uid` belongs to `companyId`: a membership doc. (Not their own user doc naming it: anyone can write that.)
export async function isCompanyMemberUid(companyId: string, uid: string): Promise<boolean> {
  if (!adminDb || !companyId || !uid) return false;
  return (await adminDb.collection("companies").doc(companyId).collection("memberships").doc(uid).get()).exists;
}

// Adds a notification to someone's Notifications list from the server (what addUserNotification does in
// the app) and sends it to their devices. Never throws — a notification is always a side-effect.
export async function addNotificationAndPush(
  uid: string,
  fields: { title: string; message: string; type: string; projectId?: string; leadId?: string; companyId?: string; appVersion?: string; reportId?: string },
  siteOrigin: string,
  options?: { skipChoices?: boolean },
): Promise<void> {
  if (!adminDb || !uid) return;
  try {
    const nowIso = new Date().toISOString();
    const ref = await adminDb.collection("users").doc(uid).collection("notifications").add({
      title: fields.title,
      message: fields.message,
      type: fields.type,
      projectId: fields.projectId || null,
      leadId: fields.leadId || null,
      companyId: fields.companyId || null,
      ...(fields.appVersion ? { appVersion: fields.appVersion } : {}),
      ...(fields.reportId ? { reportId: fields.reportId } : {}),
      read: false,
      createdAt: new Date(nowIso),
      createdAtIso: nowIso,
    });
    await pushStoredNotification(uid, ref.id, siteOrigin, options);
  } catch (error) {
    console.error("[addNotificationAndPush] failed:", error);
  }
}
