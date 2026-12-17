import { NextResponse, type NextRequest } from "next/server";
import { adminRoleOf } from "@/lib/admin-server";
import { verifyBearerUser } from "@/lib/api-auth";
import { adminDb, hasFirebaseAdminConfig } from "@/lib/firebase-admin";

// Whether the signed-in person is one of CutSmart's masters or admins (lib/admin-server.ts) — for anyone signed in to ask, as most
// aren't: it's what shows the back end's button in User Settings, and a master their new versions to publish.
export async function GET(request: NextRequest) {
  if (!adminDb || !hasFirebaseAdminConfig) return NextResponse.json({ ok: false, error: "missing-firebase-admin-config" }, { status: 500 });
  const user = await verifyBearerUser(request);
  if (!user) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await adminRoleOf(user)), email: user.email });
  } catch (error) {
    console.error("[admin/me] failed:", error);
    return NextResponse.json({ ok: false, error: "failed" }, { status: 500 });
  }
}
