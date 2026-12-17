import { FieldValue } from "firebase-admin/firestore";
import { NextResponse, type NextRequest } from "next/server";
import mastersFile from "@/dev-emails.txt";
import type { AdminLogRow, AdminRole } from "@/lib/admin-types";
import { verifyBearerUser } from "@/lib/api-auth";
import { BillingError, stripeErrorWords } from "@/lib/billing-stripe-server";
import { adminAuth, adminDb, hasFirebaseAdminConfig } from "@/lib/firebase-admin";

// Who can use the CutSmart Admin back end (app/(backend)/admin), checked here for every one of its requests (app/api/admin):
// - Masters: the emails in dev-emails.txt, in the project's own folder — built into the server, never served.
// - Admins: the people a master has added in the back end (cutsmartAdmins/{uid}). By account, not email, so nobody becomes one by
//   signing up with an address.
// Either only counts on an account whose email's been confirmed — a master's, the very address it has now (confirmedAsMaster).
// Nothing's remembered between requests, so adding or removing someone takes effect on the next thing they do.
//
// Everything an admin does goes in cutsmartAdminLog, which nothing here deletes. All three are server-only: firestore.rules has no
// rule for them, so the app itself can't read or change them.

const str = (value: unknown): string => String(value ?? "").trim();

export const MASTER_EMAILS: ReadonlySet<string> = new Set(
  mastersFile
    .split(/\r?\n|,/g)
    .map((line) => line.trim().toLowerCase())
    .filter((line) => line && !line.startsWith("#")),
);
export const isMasterEmail = (email: string): boolean => MASTER_EMAILS.has(str(email).toLowerCase());

export type AdminCaller = { uid: string; email: string; name: string; role: Exclude<AdminRole, ""> };

// `verified` says an account confirmed its address once; being a master goes by which address, so it has to be the one it has now.
// Firebase keeps that itself: emailVerified, set as the code's typed in (app/api/verify/user/confirm), goes when the address
// changes. Accounts confirmed before that was set don't have it, so theirs go by when they were. (A reset password sets it too.)
const ADDRESS_KEPT_FROM = "2026-12-17T03:39:00.000Z";
async function confirmedAsMaster(user: { uid: string; email: string }, verifiedAtIso: string): Promise<boolean> {
  const account = await adminAuth?.getUser(user.uid).catch(() => null);
  if (!account || account.disabled || !isMasterEmail(str(account.email))) return false;
  return account.emailVerified || verifiedAtIso < ADDRESS_KEPT_FROM;
}

export async function adminRoleOf(user: { uid: string; email: string }): Promise<{ role: AdminRole; name: string }> {
  if (!adminDb) return { role: "", name: "" };
  const master = isMasterEmail(user.email);
  if (!master && !(await adminDb.collection("cutsmartAdmins").doc(user.uid).get()).exists) return { role: "", name: "" };
  const account = (await adminDb.collection("users").doc(user.uid).get()).data() ?? {};
  if (account.verified !== true) return { role: "", name: "" };
  if (master && !(await confirmedAsMaster(user, str(account.verifiedAt)))) return { role: "", name: "" };
  return { role: master ? "master" : "admin", name: str(account.displayName ?? account.name) || user.email };
}

// Whether the caller's a master: publishing versions (app/api/app-version/publish) and editing What's New (app/api/changelog).
export async function isMasterCaller(user: { uid: string; email: string }): Promise<boolean> {
  return isMasterEmail(user.email) && (await adminRoleOf(user)).role === "master";
}

// Whether an account is a master's or an admin's, going by the account itself (there's no sign-in to go by).
export async function isAdminAccount(uid: string): Promise<boolean> {
  const account = await adminAuth?.getUser(uid).catch(() => null);
  return Boolean(account && !account.disabled && (await adminRoleOf({ uid, email: str(account.email).toLowerCase() })).role);
}

export class AdminError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly httpStatus = 400,
  ) {
    super(message);
  }
}

export function database() {
  if (!adminDb) throw new AdminError("missing-firebase-admin-config", "The server isn't set up.", 500);
  return adminDb;
}
export function accounts() {
  if (!adminAuth) throw new AdminError("missing-firebase-admin-config", "The server isn't set up.", 500);
  return adminAuth;
}

export function mastersOnly(caller: AdminCaller, what = "do this") {
  if (caller.role !== "master") throw new AdminError("masters-only", `Only a master can ${what}.`, 403);
}

// A back end request: answered only for a master or admin. (A sign-in that's been ended, or an account that's been turned off,
// is turned away at once rather than when its token runs out.)
export async function adminRoute(request: NextRequest, work: (caller: AdminCaller) => Promise<Record<string, unknown>>): Promise<NextResponse> {
  if (!adminDb || !adminAuth || !hasFirebaseAdminConfig) {
    return NextResponse.json({ ok: false, error: "missing-firebase-admin-config", message: "The server isn't set up." }, { status: 500 });
  }
  const user = await verifyBearerUser(request, { checkRevoked: true });
  if (!user) return NextResponse.json({ ok: false, error: "unauthorized", message: "Sign in again to carry on." }, { status: 401 });
  try {
    const { role, name } = await adminRoleOf(user);
    if (!role) return NextResponse.json({ ok: false, error: "not-admin", message: "You're not a CutSmart admin." }, { status: 403 });
    return NextResponse.json({ ok: true, ...(await work({ ...user, name, role })) });
  } catch (error) {
    if (error instanceof AdminError || error instanceof BillingError) {
      return NextResponse.json({ ok: false, error: error.code, message: error.message }, { status: error.httpStatus });
    }
    console.error(`[admin] ${request.method} ${new URL(request.url).pathname} failed:`, error);
    const stripeSaid = stripeErrorWords(error);
    if (stripeSaid) return NextResponse.json({ ok: false, error: "stripe", message: stripeSaid }, { status: 502 });
    return NextResponse.json({ ok: false, error: "failed", message: "That didn't work. Please try again." }, { status: 500 });
  }
}

export async function readBody(request: NextRequest): Promise<Record<string, unknown>> {
  const body = (await request.json().catch(() => null)) as unknown;
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}
// An id from a request, as a document's name.
export function idIn(value: unknown, what: string): string {
  const id = str(value);
  if (!id || id.length > 200 || id.includes("/") || id === "." || id === "..") throw new AdminError("bad-request", `Which ${what}?`);
  return id;
}

// What an admin's done, in a sentence. Kept for good.
export async function logAdmin(caller: AdminCaller, text: string, about: { companyId?: string; uid?: string; reportId?: string } = {}): Promise<void> {
  await database().collection("cutsmartAdminLog").add({
    ...about,
    text: text.slice(0, 500),
    byUid: caller.uid,
    byName: caller.name,
    byEmail: caller.email,
    at: FieldValue.serverTimestamp(),
    atIso: new Date().toISOString(),
  });
}

// The same for something asked for in many small parts: said once an hour at most.
const saidLately = new Set<string>();
export async function logAdminHourly(caller: AdminCaller, text: string, about: { companyId?: string } = {}): Promise<void> {
  const atIso = new Date().toISOString();
  const id = `${caller.uid}_${about.companyId ?? ""}_${text}_${atIso.slice(0, 13)}`.replace(/[^\w-]+/g, "-").slice(0, 400);
  if (saidLately.has(id)) return;
  await database()
    .collection("cutsmartAdminLog")
    .doc(id)
    .create({ ...about, text: text.slice(0, 500), byUid: caller.uid, byName: caller.name, byEmail: caller.email, at: FieldValue.serverTimestamp(), atIso })
    .catch((error: { code?: number }) => {
      // (6: there already, from another copy of the server.)
      if (error?.code !== 6) throw error;
    });
  saidLately.add(id);
}

export async function readAdminLog(most = 100): Promise<AdminLogRow[]> {
  const snap = await database().collection("cutsmartAdminLog").orderBy("atIso", "desc").limit(most).get();
  return snap.docs.map((doc) => {
    const data = doc.data();
    return { id: doc.id, atIso: str(data.atIso), byName: str(data.byName), text: str(data.text) };
  });
}
