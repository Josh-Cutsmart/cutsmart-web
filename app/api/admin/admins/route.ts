import { FieldValue } from "firebase-admin/firestore";
import type { NextRequest } from "next/server";
import { accounts, AdminError, adminRoute, database, idIn, isMasterEmail, logAdmin, MASTER_EMAILS, mastersOnly, readAdminLog, readBody } from "@/lib/admin-server";
import type { AdminAdmins } from "@/lib/admin-types";

// GET  — the masters (dev-emails.txt), the admins they've added, and what admins have done.
// POST { action: "add", email } · { action: "remove", uid } — masters only; the answer has the lists as they are now. It counts
// from the next thing the person does (lib/admin-server.ts asks every time).

const str = (value: unknown): string => String(value ?? "").trim();

const accountOf = (email: string) =>
  accounts()
    .getUserByEmail(email)
    .catch((error: { code?: string }) => {
      if (error?.code === "auth/user-not-found" || error?.code === "auth/invalid-email") return null;
      throw error;
    });

async function adminsPage(): Promise<AdminAdmins> {
  const db = database();
  const [added, log, masters] = await Promise.all([
    db.collection("cutsmartAdmins").get(),
    readAdminLog(),
    Promise.all([...MASTER_EMAILS].map(async (email) => ({ email, uid: (await accountOf(email))?.uid ?? "" }))),
  ]);
  const uids = [...added.docs.map((doc) => doc.id), ...masters.map((master) => master.uid).filter(Boolean)];
  const profiles = uids.length ? await db.getAll(...uids.map((uid) => db.collection("users").doc(uid))) : [];
  const nameOf = new Map(profiles.map((doc) => [doc.id, str(doc.data()?.displayName ?? doc.data()?.name)]));
  return {
    masters: masters.map((master) => ({ ...master, name: nameOf.get(master.uid) || master.email })),
    admins: added.docs
      .map((doc) => {
        const data = doc.data();
        return { uid: doc.id, email: str(data.email), name: nameOf.get(doc.id) || str(data.name) || str(data.email), addedAtIso: str(data.addedAtIso), addedByName: str(data.addedByName) };
      })
      .sort((a, b) => a.name.localeCompare(b.name)),
    log,
  };
}

export async function GET(request: NextRequest) {
  return adminRoute(request, async () => ({ ...(await adminsPage()) }));
}

export async function POST(request: NextRequest) {
  return adminRoute(request, async (caller) => {
    mastersOnly(caller, "add or remove admins");
    const body = await readBody(request);
    const admins = database().collection("cutsmartAdmins");
    let message = "";
    if (body.action === "add") {
      const email = str(body.email).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AdminError("bad-email", "Type their email first.");
      if (isMasterEmail(email)) throw new AdminError("is-master", "They're a master already.", 409);
      const account = await accountOf(email);
      if (!account || account.disabled) throw new AdminError("no-account", "Nobody uses CutSmart with that email. Ask them to sign up first.", 404);
      const [existing, profile] = await Promise.all([admins.doc(account.uid).get(), database().collection("users").doc(account.uid).get()]);
      if (existing.exists) throw new AdminError("already-admin", "They're an admin already.", 409);
      if (profile.data()?.verified !== true) throw new AdminError("not-verified", "They haven't confirmed their email yet. Ask them to sign in and do that first.", 409);
      const name = str(profile.data()?.displayName ?? profile.data()?.name) || email;
      await admins.doc(account.uid).set({
        email,
        name,
        addedAt: FieldValue.serverTimestamp(),
        addedAtIso: new Date().toISOString(),
        addedByUid: caller.uid,
        addedByEmail: caller.email,
        addedByName: caller.name,
      });
      await logAdmin(caller, `Added ${name} as an admin`, { uid: account.uid });
      message = `${name} is an admin now.`;
    } else if (body.action === "remove") {
      const uid = idIn(body.uid, "admin");
      const record = await admins.doc(uid).get();
      if (!record.exists) throw new AdminError("not-admin", "They aren't an admin any more.", 404);
      const name = str(record.data()?.name) || str(record.data()?.email) || "Someone";
      await admins.doc(uid).delete();
      await logAdmin(caller, `Removed ${name} as an admin`, { uid });
      message = `${name} isn't an admin any more.`;
    } else throw new AdminError("bad-action", "That isn't something that can be done here.");
    return { message, ...(await adminsPage()) };
  });
}
