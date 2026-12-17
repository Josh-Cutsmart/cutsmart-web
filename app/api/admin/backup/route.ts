import { Readable } from "node:stream";
import { NextResponse, type NextRequest } from "next/server";
import { companyNameOf, openBackupFile, readForBackup } from "@/lib/admin-companies-server";
import { adminRoute, idIn, logAdminHourly } from "@/lib/admin-server";

// A company's backup, made from the back end (lib/admin-backup.ts puts it together in the admin's browser). Never any of it without
// it being in the admin log.
// GET ?companyId=&path=&after=  — a page of one of its collections or projects; no path, the company's own record.
// GET ?companyId=&file=         — one of its photos or files.

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const asked = new URL(request.url).searchParams;
  const filePath = asked.get("file");
  let file: Awaited<ReturnType<typeof openBackupFile>> | null = null;
  const answer = await adminRoute(request, async (caller) => {
    const companyId = idIn(asked.get("companyId"), "company");
    await logAdminHourly(caller, `Downloaded a backup of ${await companyNameOf(companyId)}`, { companyId });
    if (filePath === null) return { ...(await readForBackup(companyId, asked.get("path") ?? "", asked.get("after") ?? "")) };
    file = await openBackupFile(companyId, filePath);
    return {};
  });
  const opened = file as Awaited<ReturnType<typeof openBackupFile>> | null;
  if (!opened) return answer;
  return new NextResponse(Readable.toWeb(opened.stream as Readable) as ReadableStream, { headers: { "Content-Type": opened.type, "Cache-Control": "private, no-store" } });
}
