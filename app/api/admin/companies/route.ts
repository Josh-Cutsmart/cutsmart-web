import type { NextRequest } from "next/server";
import { loadActivity } from "@/lib/admin-activity-server";
import { changeCompanyOwner, companyNameOf } from "@/lib/admin-companies-server";
import { companyRows, loadDirectory, peopleIn } from "@/lib/admin-directory-server";
import { listReports } from "@/lib/admin-reports-server";
import { AdminError, adminRoute, idIn, logAdmin, readBody } from "@/lib/admin-server";
import type { AdminCompanyDetail } from "@/lib/admin-types";
import { noBillingRecord, setAdminLock, stripeCustomerUrl, subscriptionsStartedAt } from "@/lib/billing-server";
import { DEFAULT_JOIN_ROLE_ID } from "@/lib/company-join-code-role";

// GET        — every company.
// GET ?id=   — one: its people, subscription, payments and what's happened to it.
// POST { action, companyId, … } — owner { uid } · lock · unlock

export const maxDuration = 60;

async function oneCompany(companyId: string): Promise<AdminCompanyDetail> {
  const [directory, startedAtIso] = await Promise.all([loadDirectory(), subscriptionsStartedAt()]);
  const here = directory.companies.get(companyId);
  if (!here) throw new AdminError("no-company", "That company isn't there any more.", 404);
  const [[company], activity, reports] = await Promise.all([
    companyRows(directory, { ids: [companyId], withCounts: true }),
    loadActivity(directory, companyId),
    listReports(directory),
  ]);
  const billing = directory.billing.get(companyId) ?? noBillingRecord();
  const roles = here.roles.filter((role) => role.id !== "owner");
  return {
    company,
    people: peopleIn(directory, companyId),
    roles: roles.some((role) => role.id === DEFAULT_JOIN_ROLE_ID) ? roles : [...roles, { id: DEFAULT_JOIN_ROLE_ID, name: "Staff" }],
    openReports: reports.filter((report) => report.companyId === companyId && report.status !== "done").length,
    events: activity.events.filter((event) => event.kind !== "Payment"),
    payments: activity.payments,
    stripeUrl: stripeCustomerUrl(billing.customerId),
    subscribed: billing.subscribed,
    subscriptionsStarted: Boolean(startedAtIso),
  };
}

export async function GET(request: NextRequest) {
  const id = new URL(request.url).searchParams.get("id");
  return adminRoute(request, async () => {
    if (id) return { ...(await oneCompany(idIn(id, "company"))) };
    return { companies: await companyRows(await loadDirectory(), { withCounts: true }) };
  });
}

export async function POST(request: NextRequest) {
  return adminRoute(request, async (caller) => {
    const body = await readBody(request);
    const companyId = idIn(body.companyId, "company");
    switch (body.action) {
      case "owner":
        return { message: await changeCompanyOwner(caller, companyId, idIn(body.uid, "person")) };
      case "lock":
      case "unlock": {
        const locked = body.action === "lock";
        const name = await companyNameOf(companyId);
        await setAdminLock(companyId, locked, caller.name);
        await logAdmin(caller, locked ? `Made ${name} read-only` : `Unlocked ${name}`, { companyId });
        return { message: locked ? `${name} is read-only.` : `${name} is unlocked.` };
      }
      default:
        throw new AdminError("bad-action", "That isn't something that can be done here.");
    }
  });
}
