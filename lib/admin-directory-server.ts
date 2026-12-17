import type { UserRecord } from "firebase-admin/auth";
import { activeWithin, QUIET_AFTER_DAYS, type AdminCompanyRow, type AdminRole, type AdminUserRow } from "@/lib/admin-types";
import { accounts, database, isMasterEmail } from "@/lib/admin-server";
import { listBillingRecords, noBillingRecord, type BillingRecordRow } from "@/lib/billing-server";
import { normalizeRoleId } from "@/lib/company-access-server";

// Everyone and every company in CutSmart, for the back end. An account's dates are Firebase's own: when it was made, and when it was
// last used (its sign-in's refreshed about once an hour while CutSmart's open). Names and companies are CutSmart's.

type Json = Record<string, unknown>;
const str = (value: unknown): string => String(value ?? "").trim();
const isoOf = (value: unknown): string => {
  const date =
    value && typeof value === "object" && "toDate" in value ? (value as { toDate: () => Date }).toDate() : typeof value === "string" && value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : "";
};
const latest = (...isos: string[]): string => isos.filter(Boolean).sort().pop() ?? "";

export type Membership = { uid: string; companyId: string; email: string; name: string; roleId: string };
type Company = { id: string; name: string; createdAtIso: string; ownerUid: string; roles: Array<{ id: string; name: string }> };

export type Directory = {
  now: number;
  users: AdminUserRow[];
  userByUid: Map<string, AdminUserRow>;
  companies: Map<string, Company>;
  members: Map<string, Membership[]>;
  billing: Map<string, BillingRecordRow>;
};

async function everyAccount(): Promise<UserRecord[]> {
  const found: UserRecord[] = [];
  let page: string | undefined;
  do {
    const result = await accounts().listUsers(1000, page);
    found.push(...result.users);
    page = result.pageToken;
  } while (page);
  return found;
}

export async function loadDirectory(): Promise<Directory> {
  const db = database();
  const [people, profiles, companySnap, memberSnap, adminSnap, billing] = await Promise.all([
    everyAccount(),
    db.collection("users").select("displayName", "name", "mobile", "verified", "companyId", "badgeColor", "userColor", "createdAtIso", "pin.updatedAtIso").get(),
    db.collection("companies").select("name", "companyName", "createdAt", "createdAtIso", "ownerUid", "roles", "staffRoleIdsByUid", "staffDisplayNamesByUid").get(),
    db.collectionGroup("memberships").select("uid", "email", "displayName", "name", "role", "roleId").get(),
    db.collection("cutsmartAdmins").select().get(),
    listBillingRecords(),
  ]);

  const companies = new Map<string, Company>();
  const overrides = new Map<string, { roles: Json; names: Json }>();
  for (const doc of companySnap.docs) {
    const data = doc.data() as Json;
    const roles = (Array.isArray(data.roles) ? (data.roles as Json[]) : []).map((role) => ({ id: normalizeRoleId(role?.id ?? role?.name), name: str(role?.name) || str(role?.id) }));
    companies.set(doc.id, {
      id: doc.id,
      name: str(data.name) || str(data.companyName) || "Unnamed company",
      createdAtIso: isoOf(data.createdAtIso) || isoOf(data.createdAt),
      ownerUid: str(data.ownerUid),
      roles: roles.filter((role) => role.id),
    });
    overrides.set(doc.id, { roles: (data.staffRoleIdsByUid ?? {}) as Json, names: (data.staffDisplayNamesByUid ?? {}) as Json });
  }

  const members = new Map<string, Membership[]>();
  const membershipsOf = new Map<string, Membership[]>();
  for (const doc of memberSnap.docs) {
    const companyId = doc.ref.parent.parent?.id ?? "";
    const over = overrides.get(companyId);
    if (!over) continue;
    const data = doc.data() as Json;
    const uid = str(data.uid) || doc.id;
    const member: Membership = {
      uid,
      companyId,
      email: str(data.email),
      name: str(over.names[uid]) || str(data.displayName ?? data.name),
      roleId: normalizeRoleId(over.roles[uid]) || normalizeRoleId(data.roleId ?? data.role),
    };
    members.set(companyId, [...(members.get(companyId) ?? []), member]);
    membershipsOf.set(uid, [...(membershipsOf.get(uid) ?? []), member]);
  }

  const profileOf = new Map(profiles.docs.map((doc) => [doc.id, doc.data() as Json]));
  const admins = new Set(adminSnap.docs.map((doc) => doc.id));
  const users = people.map((account): AdminUserRow => {
    const profile = profileOf.get(account.uid) ?? {};
    const theirs = membershipsOf.get(account.uid) ?? [];
    const open = theirs.find((member) => member.companyId === str(profile.companyId)) ?? theirs[0];
    const company = open ? companies.get(open.companyId) : undefined;
    const email = str(account.email);
    let admin: AdminRole = "";
    if (isMasterEmail(email)) admin = "master";
    else if (admins.has(account.uid)) admin = "admin";
    return {
      uid: account.uid,
      name: str(profile.displayName ?? profile.name) || open?.name || str(account.displayName) || email.split("@")[0] || "No name",
      email,
      mobile: str(profile.mobile),
      color: str(profile.badgeColor ?? profile.userColor),
      createdAtIso: isoOf(account.metadata.creationTime),
      lastActiveIso: latest(isoOf(account.metadata.lastRefreshTime), isoOf(account.metadata.lastSignInTime)),
      verified: profile.verified === true,
      disabled: account.disabled,
      hasPin: Boolean(profile.pin),
      companyId: company?.id ?? "",
      companyName: company?.name ?? "",
      roleId: open?.roleId ?? "",
      roleName: company ? roleNameIn(company, open?.roleId ?? "") : "",
      otherCompanies: Math.max(0, theirs.length - 1),
      admin,
    };
  });
  return { now: Date.now(), users, userByUid: new Map(users.map((user) => [user.uid, user])), companies, members, billing };
}

export function roleNameIn(company: { roles: Array<{ id: string; name: string }> }, roleId: string): string {
  const named = company.roles.find((role) => role.id === roleId)?.name;
  return named || (roleId ? roleId.charAt(0).toUpperCase() + roleId.slice(1).replace(/_/g, " ") : "Staff");
}

export function ownerOf(directory: Directory, companyId: string): Membership | undefined {
  const members = directory.members.get(companyId) ?? [];
  const ownerUid = directory.companies.get(companyId)?.ownerUid;
  const owners = members.filter((member) => member.roleId === "owner");
  return owners.find((member) => member.uid === ownerUid) ?? owners[0];
}

async function countOf(companyId: string, collection: "jobs" | "leads"): Promise<number> {
  const all = database().collection("companies").doc(companyId).collection(collection);
  // (Those in Recently Deleted aren't counted.)
  const [total, deleted] = await Promise.all([all.count().get(), collection === "jobs" ? all.where("isDeleted", "==", true).count().get() : null]);
  return total.data().count - (deleted?.data().count ?? 0);
}

// `withCounts`: how many projects and leads each has (two or three small questions a company, so only where they're shown).
export async function companyRows(directory: Directory, { ids, withCounts = false }: { ids?: string[]; withCounts?: boolean } = {}): Promise<AdminCompanyRow[]> {
  const wanted = [...directory.companies.values()].filter((company) => !ids || ids.includes(company.id));
  const rows = await Promise.all(
    wanted.map(async (company): Promise<AdminCompanyRow> => {
      const members = directory.members.get(company.id) ?? [];
      const people = members.map((member) => directory.userByUid.get(member.uid)).filter((user): user is AdminUserRow => Boolean(user));
      const owner = ownerOf(directory, company.id);
      const ownerAccount = owner ? directory.userByUid.get(owner.uid) : undefined;
      const [projects, leads] = withCounts ? await Promise.all([countOf(company.id, "jobs"), countOf(company.id, "leads")]) : [0, 0];
      return {
        id: company.id,
        name: company.name,
        createdAtIso: company.createdAtIso,
        owner: owner ? { uid: owner.uid, name: ownerAccount?.name || owner.name || owner.email, email: ownerAccount?.email || owner.email } : null,
        users: members.length,
        activeUsers: people.filter((user) => activeWithin(user.lastActiveIso, QUIET_AFTER_DAYS, directory.now)).length,
        lastActiveIso: latest(...people.map((user) => user.lastActiveIso)),
        projects,
        leads,
        status: (directory.billing.get(company.id) ?? noBillingRecord()).status,
      };
    }),
  );
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

// Who's in a company, as rows for its page — one without an account any more too, so they can still be taken out.
export function peopleIn(directory: Directory, companyId: string): AdminUserRow[] {
  const company = directory.companies.get(companyId);
  if (!company) return [];
  return (directory.members.get(companyId) ?? [])
    .map((member): AdminUserRow => {
      const user = directory.userByUid.get(member.uid);
      const here = { companyId, companyName: company.name, roleId: member.roleId, roleName: roleNameIn(company, member.roleId) };
      if (user) return { ...user, ...here };
      return {
        uid: member.uid,
        name: member.name || member.email || "No name",
        email: member.email,
        mobile: "",
        color: "",
        createdAtIso: "",
        lastActiveIso: "",
        verified: false,
        disabled: true,
        hasPin: false,
        otherCompanies: 0,
        admin: "",
        ...here,
      };
    })
    .sort((a, b) => Number(b.roleId === "owner") - Number(a.roleId === "owner") || b.lastActiveIso.localeCompare(a.lastActiveIso));
}
