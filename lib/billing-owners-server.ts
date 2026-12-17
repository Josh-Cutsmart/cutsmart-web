import { listCompanyMemberAccess } from "@/lib/api-company-access";
import { BILLING_NOTIFICATION_TYPE, BILLING_SETTINGS_URL } from "@/lib/billing";
import { billingDatabase } from "@/lib/billing-stripe-server";
import { sendStaffEmail } from "@/lib/email";
import { addNotificationAndPush } from "@/lib/push-server";
import { PUBLIC_SITE_ORIGIN } from "@/lib/site-origin";

const str = (value: unknown): string => String(value ?? "").trim();
const asHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r?\n/g, "<br>");

// Tells a company's owner (each of them) something about what it pays: in their notifications, and by email with whatever else
// there is to say (`more`: a paragraph each).
export async function tellOwners(companyId: string, wording: { title: string; message: string }, siteOrigin: string, more: string[] = []): Promise<{ owners: number; emailsFailed: number }> {
  let emailsFailed = 0;
  const owners = (await listCompanyMemberAccess(companyId)).filter((row) => row.access.role === "owner");
  for (const owner of owners) {
    await addNotificationAndPush(owner.access.uid, { ...wording, type: BILLING_NOTIFICATION_TYPE, companyId }, siteOrigin);
    const email = str((await billingDatabase().collection("users").doc(owner.access.uid).get()).data()?.email);
    if (!email) continue;
    const link = `${PUBLIC_SITE_ORIGIN}${BILLING_SETTINGS_URL}`;
    const paragraphs = [wording.message, ...more.map(str).filter(Boolean)];
    const sent = await sendStaffEmail({
      to: [email],
      subject: wording.title,
      text: `${paragraphs.join("\n\n")}\n\n${link}`,
      html: `${paragraphs.map((text) => `<p>${asHtml(text)}</p>`).join("")}<p><a href="${link}">Open Billing in CutSmart</a></p>`,
      attachments: [],
    });
    if (!sent.ok) {
      console.error("[billing] an owner's email didn't send:", sent.error);
      emailsFailed += 1;
    }
  }
  return { owners: owners.length, emailsFailed };
}

export async function companyNameForOwners(companyId: string): Promise<string> {
  const company = (await billingDatabase().collection("companies").doc(companyId).get()).data() ?? {};
  return str(company.name) || str(company.companyName) || "Your company";
}
