import { FieldValue } from "firebase-admin/firestore";
import { AdminError, database, logAdmin, type AdminCaller } from "@/lib/admin-server";
import { normalizeRoleId, resolveMemberAccess } from "@/lib/company-access-server";
import { PROJECT_COLLECTIONS } from "@/lib/company-backup-parts";
import { addCompanyEvent } from "@/lib/company-events-server";
import { adminStorageBucket } from "@/lib/firebase-admin";

// What the back end does to a company besides its billing: handing it to a new owner, and backing it up. (It can't delete one.)

const str = (value: unknown): string => String(value ?? "").trim();

export async function companyNameOf(companyId: string): Promise<string> {
  const snap = await database().collection("companies").doc(companyId).get();
  if (!snap.exists) throw new AdminError("no-company", "That company isn't there any more.", 404);
  return str(snap.data()?.name) || str(snap.data()?.companyName) || "Unnamed company";
}

// Someone else in the company made its owner; whoever was, an admin there.
export async function changeCompanyOwner(caller: AdminCaller, companyId: string, uid: string): Promise<string> {
  const companyRef = database().collection("companies").doc(companyId);
  const name = await companyNameOf(companyId);
  const next = await resolveMemberAccess(companyId, uid);
  if (!next.exists) throw new AdminError("not-in-company", "They aren't in this company.", 409);
  const [snap, memberships] = await Promise.all([companyRef.get(), companyRef.collection("memberships").get()]);
  const overrides = (snap.data()?.staffRoleIdsByUid ?? {}) as Record<string, unknown>;
  const roles: Record<string, string> = { [uid]: "owner" };
  const before: string[] = [];
  for (const doc of memberships.docs) {
    const data = doc.data();
    const isOwner = (normalizeRoleId(overrides[doc.id]) || normalizeRoleId(data.roleId ?? data.role)) === "owner";
    if (!isOwner || doc.id === uid) continue;
    roles[doc.id] = "admin";
    before.push(str(data.displayName) || str(data.email));
  }
  await companyRef.set(
    { staffRoleIdsByUid: roles, ownerUid: uid, ownerId: uid, updatedAt: FieldValue.serverTimestamp(), updatedAtIso: new Date().toISOString() },
    { merge: true },
  );
  const detail = before.length ? `${before.join(" and ")} to ${next.displayName}` : next.displayName;
  await Promise.all([
    addCompanyEvent(companyId, { kind: "Company", text: "changed its owner", detail, by: caller.name }),
    logAdmin(caller, `Made ${next.displayName} the owner of ${name}`, { companyId, uid }),
  ]);
  return `${next.displayName} owns ${name} now.`;
}

// ---- A backup of one, made in the admin's own browser by the same code as the company's own (lib/company-backup.ts), which asks
// here for each part of it: its record (no path), everything in one of its collections, or everything under one of its projects
// ("jobs/{id}") — a page at a time — and its photos and files, one by one.

// (A page has to fit in one answer from the server: Vercel's most is 4.5 MB.)
const PAGE_BYTES = 3_500_000;
const PAGE_DOCS = 200;
const BACKUP_COLLECTION = /^(memberships|clients|leads|calendarEvents|jobs|stock|stockJobs|stockHistory|completedProjects|companyStats|companyStats\/[^/]+\/projectContributions)$/;
const BACKUP_PROJECT = /^jobs\/[^/]+$/;
// What a backup doesn't need and nobody should be carrying around: the company's codes and its integrations' secrets.
const LEFT_OUT = ["companyCode", "companyPassword", "joinCode", "joinPassword", "integrations"];

function plain(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value !== "object") return value;
  const object = value as { toDate?: () => Date; path?: string };
  if (typeof object.toDate === "function") return object.toDate().toISOString();
  if (typeof object.path === "string" && "firestore" in object) return object.path;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, inner]) => [key, plain(inner)]));
}

type BackupPage = { rows: Array<{ in: string; id: string; data: unknown }>; next: string };

export async function readForBackup(companyId: string, path: string, after: string): Promise<BackupPage> {
  const companyRef = database().collection("companies").doc(companyId);
  if (!path) {
    const data = Object.fromEntries(Object.entries((await companyRef.get()).data() ?? {}).filter(([key]) => !LEFT_OUT.includes(key)));
    return { rows: [{ in: "", id: companyId, data: plain(data) }], next: "" };
  }
  const isProject = BACKUP_PROJECT.test(path);
  if (!isProject && !BACKUP_COLLECTION.test(path)) throw new AdminError("bad-request", "That isn't part of a backup.");
  const collections: readonly string[] = isProject ? PROJECT_COLLECTIONS : [""];
  // Where the last page got to: which collection, and the last thing in it.
  const [startAt, lastId] = [Number(after.split("|")[0]) || 0, after.split("|").slice(1).join("|")];
  const rows: BackupPage["rows"] = [];
  let bytes = 0;
  for (let index = startAt; index < collections.length; index += 1) {
    const collection = database().collection([`companies/${companyId}/${path}`, collections[index]].filter(Boolean).join("/"));
    for (let last = index === startAt ? lastId : ""; ; ) {
      const query = collection.orderBy("__name__").limit(PAGE_DOCS);
      const snap = await (last ? query.startAfter(last) : query).get();
      for (const doc of snap.docs) {
        const row = { in: collections[index], id: doc.id, data: plain(doc.data()) };
        const size = Buffer.byteLength(JSON.stringify(row));
        if (rows.length && bytes + size > PAGE_BYTES) return { rows, next: `${index}|${last}` };
        rows.push(row);
        bytes += size;
        last = doc.id;
      }
      if (snap.size < PAGE_DOCS) break;
    }
  }
  return { rows, next: "" };
}

// One of its photos or files, as it's sent (it can be bigger than one answer, so it isn't held here first).
export async function openBackupFile(companyId: string, path: string): Promise<{ stream: NodeJS.ReadableStream; type: string }> {
  if (!adminStorageBucket || !path.startsWith(`companies/${companyId}/`)) throw new AdminError("no-file", "That file isn't this company's.", 404);
  const file = adminStorageBucket.file(path);
  const [info] = await file.getMetadata().catch(() => [null]);
  if (!info) throw new AdminError("no-file", "That file isn't there any more.", 404);
  return { stream: file.createReadStream(), type: String(info.contentType || "application/octet-stream") };
}
