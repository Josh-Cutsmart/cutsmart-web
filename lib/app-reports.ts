// The problems and ideas people send from CutSmart (Report Issue and Suggest Feature on the Changelog page, and Report on the
// "Something went wrong" screen): what CutSmart's back end (Reports) and whoever sent it (My Reports) both know about one.

export const REPORT_STATUSES = ["new", "progress", "done"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];
export const isReportStatus = (value: unknown): value is ReportStatus => REPORT_STATUSES.includes(value as ReportStatus);

// What each means to the person who sent it.
export const MY_REPORT_STATUS_LABELS: Record<ReportStatus, string> = { new: "Sent", progress: "In progress", done: "Done" };

// One thing said on it: a reply, or (`status`) that it was marked as something.
export type MyReportMessage = { atIso: string; byName: string; text: string; mine: boolean; status: ReportStatus | "" };
export type MyReport = {
  id: string;
  kind: "issue" | "idea";
  status: ReportStatus;
  subject: string;
  body: string;
  createdAtIso: string;
  messages: MyReportMessage[];
  // CutSmart's answered, or changed its status, since they last had it open.
  unread: boolean;
};

export const MY_REPORT_REPLY_MAX = 3000;

// Where a notification, or the email with a reply in it, opens one of theirs (app/(staff)/(app)/changelog).
export const MY_REPORT_URL_PARAM = "report";
export const myReportUrl = (reportId: string) => `/changelog?${MY_REPORT_URL_PARAM}=${encodeURIComponent(reportId)}`;
export const adminReportUrl = (reportId: string) => `/admin/reports?report=${encodeURIComponent(reportId)}`;

// Their notification when CutSmart answers one or changes its status; and the admin's, when whoever sent it writes back.
export const REPORT_UPDATE_NOTIFICATION_TYPE = "report_update";
export const REPORT_WRITTEN_BACK_NOTIFICATION_TYPE = "report_written_back";
