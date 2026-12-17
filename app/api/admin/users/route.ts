import type { NextRequest } from "next/server";
import { loadDirectory } from "@/lib/admin-directory-server";
import { AdminError, adminRoute, idIn, readBody } from "@/lib/admin-server";
import { changeUser, USER_ACTIONS, type UserAction } from "@/lib/admin-users-server";

// GET  — every account in CutSmart.
// POST { action, uid, companyId?, roleId? } — what can be done to one (lib/admin-users-server.ts).

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  return adminRoute(request, async () => {
    const directory = await loadDirectory();
    const roles = Object.fromEntries([...directory.companies.values()].map((company) => [company.id, company.roles.filter((role) => role.id !== "owner")]));
    return { users: [...directory.users].sort((a, b) => b.lastActiveIso.localeCompare(a.lastActiveIso)), roles };
  });
}

export async function POST(request: NextRequest) {
  return adminRoute(request, async (caller) => {
    const body = await readBody(request);
    const action = body.action as UserAction;
    if (!USER_ACTIONS.includes(action)) throw new AdminError("bad-action", "That isn't something that can be done here.");
    return { message: await changeUser(caller, idIn(body.uid, "person"), action, body, request.url) };
  });
}
