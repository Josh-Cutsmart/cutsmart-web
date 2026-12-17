import type { NextRequest } from "next/server";
import { loadDirectory } from "@/lib/admin-directory-server";
import { answerReport, listReports, setReportStatus } from "@/lib/admin-reports-server";
import { AdminError, adminRoute, idIn, readBody } from "@/lib/admin-server";
import { isReportStatus } from "@/lib/app-reports";

// GET  — the problems and ideas people have sent.
// POST { action: "status", id, status } · { action: "reply" | "note", id, text } — each answers with the list as it is now.

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  return adminRoute(request, async () => ({ reports: await listReports(await loadDirectory()) }));
}

export async function POST(request: NextRequest) {
  return adminRoute(request, async (caller) => {
    const body = await readBody(request);
    const id = idIn(body.id, "report");
    const siteOrigin = new URL(request.url).origin;
    let message = "";
    if (body.action === "status" && isReportStatus(body.status)) message = await setReportStatus(caller, id, body.status, siteOrigin);
    else if (body.action === "reply" || body.action === "note") message = await answerReport(caller, id, body.text, body.action === "note", siteOrigin);
    else throw new AdminError("bad-action", "That isn't something that can be done here.");
    return { message, reports: await listReports(await loadDirectory()) };
  });
}
