import type { BillingPlan, BillingPrice, BillingRules, BillingStatus } from "@/lib/billing";
import type { ReportStatus } from "@/lib/app-reports";

// What the CutSmart Admin back end (app/(backend)/admin) and its server routes (app/api/admin) pass between them.

export type AdminRole = "master" | "admin" | "";

// GET /api/admin/me
export type AdminMe = { role: AdminRole; name: string; email: string };

export type AdminPerson = { uid: string; name: string; email: string };

export type AdminUserRow = AdminPerson & {
  mobile: string;
  color: string;
  createdAtIso: string;
  lastActiveIso: string;
  verified: boolean;
  disabled: boolean;
  hasPin: boolean;
  // The company they have open, and what they are in it ("": none).
  companyId: string;
  companyName: string;
  roleId: string;
  roleName: string;
  // How many other companies they're in.
  otherCompanies: number;
  admin: AdminRole;
};

export type AdminCompanyRow = {
  id: string;
  name: string;
  createdAtIso: string;
  owner: AdminPerson | null;
  users: number;
  activeUsers: number;
  lastActiveIso: string;
  projects: number;
  leads: number;
  status: BillingStatus | null;
};

// One company on its own page.
export type AdminCompanyDetail = {
  company: AdminCompanyRow;
  people: AdminUserRow[];
  // The roles someone there can be given (not Owner: that's handed over on its own).
  roles: Array<{ id: string; name: string }>;
  openReports: number;
  events: AdminEventRow[];
  payments: AdminPaymentRow[];
  // Its page in Stripe ("": it's never been there).
  stripeUrl: string;
  // Paying through Stripe now, so there's a subscription to cancel.
  subscribed: boolean;
  subscriptionsStarted: boolean;
};

export const EVENT_KINDS = ["Payment", "Subscription", "Trial", "Company"] as const;
export type AdminEventKind = (typeof EVENT_KINDS)[number];
export type AdminEventRow = {
  id: string;
  atIso: string;
  kind: AdminEventKind;
  companyId: string;
  companyName: string;
  // After the company's name: "cancelled its subscription".
  text: string;
  detail: string;
  by: string;
  bad: boolean;
};

export type AdminPaymentRow = {
  id: string;
  atIso: string;
  companyId: string;
  companyName: string;
  price: BillingPrice;
  refunded: number;
  result: "paid" | "failed" | "refunded";
  what: string;
  canRefund: boolean;
  canRetry: boolean;
};

export type AdminReportKind = "problem" | "idea" | "crash";
// `note`: only admins see it. `fromThem`: from whoever sent the report. `status`: marked as that.
export type AdminReportMessage = { atIso: string; byName: string; text: string; note: boolean; fromThem: boolean; status: ReportStatus | "" };
export type AdminReportRow = {
  id: string;
  kind: AdminReportKind;
  status: ReportStatus;
  // They've written back, or opened it again, and nobody's answered yet.
  newReply: boolean;
  subject: string;
  body: string;
  createdAtIso: string;
  appVersion: string;
  device: string;
  from: AdminPerson;
  companyId: string;
  companyName: string;
  messages: AdminReportMessage[];
};

export type AdminNeed = { tone: "red" | "orange" | "blue"; icon: "report" | "payment" | "trial" | "cancelled" | "locked"; title: string; detail: string; href: string };
export type AdminOverview = {
  companies: number;
  newCompanies: number;
  users: number;
  activeUsers: number;
  openReports: number;
  // New ones, and those they've written back on.
  reportsToAnswer: number;
  paidThisMonth: BillingPrice | null;
  paying: number;
  needs: AdminNeed[];
  newestUsers: AdminUserRow[];
  events: AdminEventRow[];
};

// A payment option, with how many companies are on it — and of them, how many still pay what it cost before.
export type AdminPlan = BillingPlan & { onSale: boolean; companies: number; onEarlierPrice: number; change: { amount: number; fromIso: string; byName: string; message: string } | null };
export type AdminBilling = {
  companies: AdminCompanyRow[];
  plans: AdminPlan[];
  rules: BillingRules;
  startedAtIso: string;
  // How many companies' trials starting subscriptions would start.
  toStart: number;
  // (Each `…Problem`: what's wrong with what's in Vercel, in words.)
  stripe: { mode: "test" | "live" | ""; keyProblem: string; webhook: boolean; webhookProblem: string; webhookHeardAtIso: string };
};
export type AdminPayments = { payments: AdminPaymentRow[]; months: Array<{ key: string; label: string; amount: number }>; currency: string };

export type AdminLogRow = { id: string; atIso: string; byName: string; text: string };
export type AdminAdmins = {
  masters: Array<{ email: string; name: string; uid: string }>;
  admins: Array<AdminPerson & { addedAtIso: string; addedByName: string }>;
  log: AdminLogRow[];
};

export const QUIET_AFTER_DAYS = 7;
export function activeWithin(iso: string, days: number, now: number): boolean {
  return Boolean(iso) && now - Date.parse(iso) < days * 24 * 60 * 60 * 1000;
}
