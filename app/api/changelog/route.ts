import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { isMasterCaller } from "@/lib/admin-server";
import { verifyBearerUser } from "@/lib/api-auth";
import { adminDb, hasFirebaseAdminConfig } from "@/lib/firebase-admin";
import { normalizeWhatsNewHighlights } from "@/lib/update-notes-utils";

// What's New, and the problems and ideas people send from the app.
// GET                              — every published version's notes. Open to anyone, as public/release-notes.txt is.
// POST { type: "submit-report" }   — a problem or idea, from whoever's signed in (their sign-in says who, not the request).
//      { type: "sync-versions" }   — a published version's notes edited: masters only (lib/admin-server.ts).
// Reading and answering what people send is in the back end (app/api/admin/reports).

type AppReportKind = "issue" | "feature";

function toStr(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeVersionId(version: string) {
  return String(version || "").trim().toLowerCase();
}

function versionsCollection() {
  return adminDb!.collection("Application").doc("changelog").collection("versions");
}

function reportsCollection(kind: AppReportKind) {
  return adminDb!
    .collection("Application")
    .doc("changelog")
    .collection(kind === "feature" ? "Suggested feature" : "Reports");
}

export async function GET(request: NextRequest) {
  if (!adminDb || !hasFirebaseAdminConfig) {
    return NextResponse.json({ ok: false, error: "missing-firebase-admin-config" }, { status: 500 });
  }

  // (Reports were read here until the back end.)
  const type = toStr(new URL(request.url).searchParams.get("type")).toLowerCase();
  if (type && type !== "versions") return NextResponse.json({ ok: false, error: "invalid-type" }, { status: 400 });

  try {
    const snap = await versionsCollection().orderBy("capturedAtIso", "desc").limit(500).get();
    const entries = snap.docs
      .map((docSnap) => {
        const data = (docSnap.data() ?? {}) as Record<string, unknown>;
        return {
          version: toStr(data.version),
          whatsNew: String(data.whatsNew ?? ""),
          capturedAtIso: toStr(data.capturedAtIso),
          highlights: normalizeWhatsNewHighlights(data.highlights),
          publishedAtIso: toStr(data.publishedAtIso) || undefined,
        };
      })
      .filter((row) => row.version);

    return NextResponse.json({ ok: true, entries });
  } catch (error) {
    const message =
      error && typeof error === "object" && "message" in error
        ? String((error as { message?: unknown }).message ?? "changelog-read-failed")
        : "changelog-read-failed";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  if (!adminDb || !hasFirebaseAdminConfig) {
    return NextResponse.json({ ok: false, error: "missing-firebase-admin-config" }, { status: 500 });
  }

  const user = await verifyBearerUser(request);
  if (!user) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const type = toStr((body as Record<string, unknown>).type).toLowerCase();

  try {
    if (type === "sync-versions") {
      if (!(await isMasterCaller(user))) return NextResponse.json({ ok: false, error: "masters-only" }, { status: 403 });
      const entries = Array.isArray((body as Record<string, unknown>).entries)
        ? ((body as Record<string, unknown>).entries as unknown[])
        : [];
      let didWrite = false;
      for (const entry of entries) {
        const row = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : null;
        const version = toStr(row?.version);
        if (!version) continue;
        const id = normalizeVersionId(version);
        // Editing a published version (the Changelog page's dev editor) — never adding one: that's only ever
        // done by Publish (app/api/app-version/publish). An older copy of the app still tries to add a new
        // version the moment it sees it (the old way of publishing); it's ignored, but answered ok so it
        // doesn't fall back to writing it itself.
        if (!(await versionsCollection().doc(id).get()).exists) continue;
        await versionsCollection()
          .doc(id)
          .set(
            {
              id,
              version,
              whatsNew: String(row?.whatsNew ?? ""),
              capturedAtIso: toStr(row?.capturedAtIso) || new Date().toISOString(),
              updatedAt: FieldValue.serverTimestamp(),
              updatedAtIso: new Date().toISOString(),
            },
            { merge: true },
          );
        didWrite = true;
      }
      return NextResponse.json({ ok: true, didWrite });
    }

    if (type === "submit-report") {
      const kind = toStr((body as Record<string, unknown>).kind).toLowerCase();
      if (kind !== "issue" && kind !== "feature") {
        return NextResponse.json({ ok: false, error: "invalid-kind" }, { status: 400 });
      }
      const subject = toStr((body as Record<string, unknown>).subject).slice(0, 300);
      const reportBody = toStr((body as Record<string, unknown>).body).slice(0, 20_000);
      if (!subject || !reportBody) {
        return NextResponse.json({ ok: false, error: "missing-required-fields" }, { status: 400 });
      }
      const profile = ((await adminDb.collection("users").doc(user.uid).get()).data() ?? {}) as Record<string, unknown>;
      const nowIso = new Date().toISOString();
      const ref = reportsCollection(kind as AppReportKind).doc();
      await ref.set({
        id: ref.id,
        kind,
        deviceType: toStr((body as Record<string, unknown>).deviceType).toLowerCase().slice(0, 20),
        subject,
        body: reportBody,
        appVersion: toStr((body as Record<string, unknown>).appVersion).slice(0, 40),
        reporterUid: user.uid,
        reporterEmail: user.email,
        reporterName: toStr(profile.displayName ?? profile.name) || user.email,
        companyId: toStr(profile.companyId),
        status: "new",
        completed: false,
        completedAtIso: "",
        createdAt: FieldValue.serverTimestamp(),
        createdAtIso: nowIso,
        updatedAt: FieldValue.serverTimestamp(),
        updatedAtIso: nowIso,
      });
      return NextResponse.json({ ok: true, id: ref.id });
    }

    // (An older copy of the app still says when it's seen a new version. There's nothing to do about it any more.)
    if (type === "cleanup-version") return NextResponse.json({ ok: true });

    return NextResponse.json({ ok: false, error: "invalid-type" }, { status: 400 });
  } catch (error) {
    const message =
      error && typeof error === "object" && "message" in error
        ? String((error as { message?: unknown }).message ?? "changelog-write-failed")
        : "changelog-write-failed";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
