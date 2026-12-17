import { adminAuth } from "@/lib/firebase-admin";
import { sendPasswordResetEmail } from "@/lib/email";
import { PUBLIC_SITE_ORIGIN } from "@/lib/site-origin";

// Emails an account a link to set a new password (components/login/reset-password-screen.tsx): for "Forgot your password?"
// (app/api/auth/password-reset, which limits how often) and CutSmart's back end. Only ever to the account's own address. The link
// holds Firebase's own reset code (an hour, once), on CutSmart's own page: always the live site's, or — run on a developer's
// computer (next dev) — that copy's, to try it out. Never an address taken from a live request.
export async function emailPasswordReset(accountEmail: string, requestUrl: string): Promise<{ ok: true } | { ok: false; error: "try-again" | "email-failed" }> {
  let resetCode = "";
  try {
    if (adminAuth) resetCode = new URL(await adminAuth.generatePasswordResetLink(accountEmail)).searchParams.get("oobCode") || "";
  } catch (error) {
    console.error("[password-reset] couldn't make the reset link:", error);
  }
  if (!resetCode) return { ok: false, error: "try-again" };
  const origin = process.env.NODE_ENV === "production" ? PUBLIC_SITE_ORIGIN : new URL(requestUrl).origin;
  const sent = await sendPasswordResetEmail({
    to: accountEmail,
    link: `${origin}/reset-password?oobCode=${encodeURIComponent(resetCode)}`,
  });
  if (!sent.ok) {
    console.error("[password-reset] email failed:", sent.error);
    return { ok: false, error: "email-failed" };
  }
  return { ok: true };
}
