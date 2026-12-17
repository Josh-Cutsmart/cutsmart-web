import { FieldValue } from "firebase-admin/firestore";
import { accounts, AdminError, database, isMasterEmail, logAdmin, type AdminCaller } from "@/lib/admin-server";
import { resolveMemberAccess } from "@/lib/company-access-server";
import { companyRoleIdsOf, DEFAULT_JOIN_ROLE_ID, normalizeJoinRoleId } from "@/lib/company-join-code-role";
import { emailPasswordReset } from "@/lib/password-reset-server";
import { possessive } from "@/lib/possessive";

// What the back end does to someone's account, or to their role in a company. Each is in the admin log. (It can't take someone out of
// their company: that's for the company, in Company Settings › Staff.)

const str = (value: unknown): string => String(value ?? "").trim();

export const USER_ACTIONS = ["reset-password", "clear-pin", "verify", "sign-out", "role", "turn-off", "turn-on"] as const;
export type UserAction = (typeof USER_ACTIONS)[number];

type Person = { uid: string; name: string; email: string; disabled: boolean };

async function personOf(uid: string): Promise<Person> {
  const account = await accounts()
    .getUser(uid)
    .catch(() => null);
  if (!account) throw new AdminError("no-account", "That account isn't there any more.", 404);
  const profile = (await database().collection("users").doc(uid).get()).data() ?? {};
  const email = str(account.email);
  return { uid, email, disabled: account.disabled, name: str(profile.displayName ?? profile.name) || str(account.displayName) || email };
}

export async function changeUser(caller: AdminCaller, uid: string, action: UserAction, body: Record<string, unknown>, requestUrl: string): Promise<string> {
  const db = database();
  if (action === "role") {
    const companyId = str(body.companyId);
    if (!companyId || companyId.includes("/")) throw new AdminError("bad-request", "Which company?");
    return changeRole(caller, companyId, uid, body.roleId);
  }

  const person = await personOf(uid);
  const about = { uid };
  if (action === "reset-password") {
    if (!person.email || person.disabled) throw new AdminError("no-email", "This account can't get one while it's turned off.", 409);
    const sent = await emailPasswordReset(person.email, requestUrl);
    if (!sent.ok) throw new AdminError(sent.error, "The email didn't send. Please try again.", 502);
    await logAdmin(caller, `Sent ${person.name} a password reset`, about);
    return `Sent a password reset to ${person.email}.`;
  }

  // The rest change what they can do, so a master's account is only for a master to change.
  if (isMasterEmail(person.email) && caller.role !== "master") throw new AdminError("masters-only", "Only a master can change a master's account.", 403);
  if (action === "clear-pin") {
    await db.collection("users").doc(uid).set({ pin: FieldValue.delete() }, { merge: true });
    await logAdmin(caller, `Cleared ${possessive(person.name)} PIN`, about);
    return `Cleared ${possessive(person.name)} PIN.`;
  }
  if (action === "verify") {
    // (Being sure whose address it is matters most for a master's: that's all that makes someone one.)
    if (isMasterEmail(person.email)) throw new AdminError("masters-verify", "A master confirms their own email, with the code it's sent.", 409);
    await accounts().updateUser(uid, { emailVerified: true });
    await db.collection("users").doc(uid).set({ verified: true, verifiedAt: new Date().toISOString(), verifiedBy: caller.email }, { merge: true });
    await logAdmin(caller, `Marked ${possessive(person.name)} email as verified`, about);
    return `${possessive(person.name)} email is marked as verified.`;
  }
  if (action === "sign-out") {
    await accounts().revokeRefreshTokens(uid);
    await logAdmin(caller, `Signed ${person.name} out everywhere`, about);
    return `${person.name} will be signed out everywhere within the hour.`;
  }
  // turn-off / turn-on
  const off = action === "turn-off";
  // (Not by another master either, so there's always someone who can get in here. One that's off already can be turned back on.)
  if (off && isMasterEmail(person.email)) throw new AdminError("masters-stay-on", "A master's account can't be turned off.", 409);
  if (uid === caller.uid) throw new AdminError("own-account", "You can't turn your own account off.", 409);
  await accounts().updateUser(uid, { disabled: off });
  if (off) await accounts().revokeRefreshTokens(uid);
  await logAdmin(caller, `Turned ${possessive(person.name)} account ${off ? "off" : "on"}`, about);
  return off ? `${possessive(person.name)} account is off. They can't sign in, and anywhere they're signed in stops within the hour.` : `${possessive(person.name)} account is back on.`;
}

async function changeRole(caller: AdminCaller, companyId: string, uid: string, roleIdRaw: unknown): Promise<string> {
  const companyRef = database().collection("companies").doc(companyId);
  const [member, company] = await Promise.all([resolveMemberAccess(companyId, uid), companyRef.get()]);
  if (!member.exists || !company.exists) throw new AdminError("not-in-company", "They aren't in this company any more.", 404);
  const data = (company.data() ?? {}) as Record<string, unknown>;
  const roleId = normalizeJoinRoleId(roleIdRaw);
  if (roleId === "owner") throw new AdminError("use-owner", "To make someone the owner, use Change the owner on the company's page.", 409);
  if (member.roleId === "owner") throw new AdminError("is-owner", "They own the company. Give it a new owner first.", 409);
  const roles = (Array.isArray(data.roles) ? data.roles : []) as Array<Record<string, unknown>>;
  if (roleId !== DEFAULT_JOIN_ROLE_ID && !companyRoleIdsOf(data).includes(roleId)) throw new AdminError("no-such-role", "That role isn't there any more.", 409);
  const roleName = str(roles.find((role) => normalizeJoinRoleId(role?.id ?? role?.name) === roleId)?.name) || "Staff";
  await companyRef.update({ [`staffRoleIdsByUid.${uid}`]: roleId, updatedAt: FieldValue.serverTimestamp(), updatedAtIso: new Date().toISOString() });
  await logAdmin(caller, `Made ${member.displayName} ${roleName} at ${str(data.name) || "their company"}`, { uid, companyId });
  return `${member.displayName} is ${roleName} now.`;
}
