import { NextResponse, type NextRequest } from "next/server";
import { verifyBearerUid } from "@/lib/api-auth";
import { adminDb, hasFirebaseAdminConfig } from "@/lib/firebase-admin";
import { listMyReports, markMyReportSeen, MyReportError, replyToMyReport, setMyReportDone } from "@/lib/my-reports-server";

// My Reports (the Changelog page): what whoever's signed in has sent CutSmart — never anyone else's (lib/my-reports-server.ts).
// GET  — all of them.
// POST { id, action: "reply", text } · { id, action: "done" | "reopen" | "seen" } — each answers with the list as it is now.

async function answer(request: NextRequest, work: (uid: string) => Promise<void>): Promise<NextResponse> {
  if (!adminDb || !hasFirebaseAdminConfig) return NextResponse.json({ ok: false, error: "missing-firebase-admin-config", message: "The server isn't set up." }, { status: 500 });
  const uid = await verifyBearerUid(request);
  if (!uid) return NextResponse.json({ ok: false, error: "unauthorized", message: "Sign in again to carry on." }, { status: 401 });
  try {
    await work(uid);
    return NextResponse.json({ ok: true, reports: await listMyReports(uid) });
  } catch (error) {
    if (error instanceof MyReportError) return NextResponse.json({ ok: false, error: error.code, message: error.message }, { status: error.httpStatus });
    console.error("[my-reports] failed:", error);
    return NextResponse.json({ ok: false, error: "failed", message: "That didn't work. Please try again." }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return answer(request, async () => {});
}

export async function POST(request: NextRequest) {
  return answer(request, async (uid) => {
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id || id.length > 200 || id.includes("/") || id === "." || id === "..") throw new MyReportError("bad-request", "Which report?");
    if (body.action === "reply") return replyToMyReport(uid, id, body.text, new URL(request.url).origin);
    if (body.action === "done" || body.action === "reopen") return setMyReportDone(uid, id, body.action === "done");
    if (body.action === "seen") return markMyReportSeen(uid, id);
    throw new MyReportError("bad-action", "That isn't something that can be done here.");
  });
}
