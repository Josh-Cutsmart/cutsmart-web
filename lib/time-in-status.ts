// How long something's been somewhere, as people say it — and a lead's time in each of its statuses (Leads' list
// view's Time in Status, and the lead pop-up's Time in each status). Shared by the app and the server.
//
// A lead keeps its statusHistory: each status it's been in and when it went in ({ status, atIso }, oldest first) — added
// to by the server whenever its status changes (app/api/leads, and a column automation's move —
// lib/column-automations-server.ts). One from before that was kept starts with the status it was in then, from when it
// went into it (its statusChangedAtIso, or when it came in), on its first move after.

export type LeadStatusVisit = { status: string; atIso: string };

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const SPAN_UNITS: ReadonlyArray<{ ms: number; one: string; many: string }> = [
  { ms: 365 * DAY_MS, one: "year", many: "years" },
  { ms: 30 * DAY_MS, one: "month", many: "months" },
  { ms: 7 * DAY_MS, one: "week", many: "weeks" },
  { ms: DAY_MS, one: "day", many: "days" },
  { ms: HOUR_MS, one: "hour", many: "hours" },
];

// Its biggest part, and the next smaller one that isn't nothing (one or two sizes down — "2 years", not "2 years 5 hours")
// — "1 day 3 hours", "2 weeks 3 days", "1 month 3 days", "1 year 2 months", "5 hours" — with minutes only when it's under
// an hour ("45 minutes", "Under a minute"). (A month's 30 days, a year 365.)
export function formatTimeSpan(ms: number): string {
  const total = Math.max(0, Math.floor(ms));
  if (total < HOUR_MS) {
    const minutes = Math.floor(total / MINUTE_MS);
    return minutes < 1 ? "Under a minute" : `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  }
  const part = (count: number, unit: { one: string; many: string }) => `${count} ${count === 1 ? unit.one : unit.many}`;
  const biggest = SPAN_UNITS.findIndex((unit) => total >= unit.ms);
  const count = Math.floor(total / SPAN_UNITS[biggest].ms);
  const rest = total - count * SPAN_UNITS[biggest].ms;
  const next = SPAN_UNITS.slice(biggest + 1, biggest + 3).find((unit) => rest >= unit.ms);
  return next ? `${part(count, SPAN_UNITS[biggest])} ${part(Math.floor(rest / next.ms), next)}` : part(count, SPAN_UNITS[biggest]);
}

// The most a lead keeps (its oldest dropped past it).
export const LEAD_STATUS_HISTORY_MAX = 200;

const str = (value: unknown) => String(value ?? "").trim();
const sameStatus = (a: unknown, b: unknown) => str(a).toLowerCase() === str(b).toLowerCase();
const validIso = (value: unknown) => {
  const text = str(value);
  return text && Number.isFinite(Date.parse(text)) ? text : "";
};

export function normalizeLeadStatusHistory(raw: unknown): LeadStatusVisit[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => {
      const value = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
      return { status: str(value.status), atIso: validIso(value.atIso) };
    })
    .filter((visit) => visit.status && visit.atIso)
    .sort((a, b) => Date.parse(a.atIso) - Date.parse(b.atIso));
}

// When a lead came in (its own record's fields, or the app's lead row — the same names).
function cameInIso(lead: Record<string, unknown>): string {
  return validIso(lead.createdAtIso) || validIso(lead.submittedAtIso) || validIso(lead.updatedAtIso);
}

// Its history after going into `nextStatus` at `atIso` (the server's, as its status changes). One with no history yet
// starts with the status it was in, from when it went into it. Unchanged when it's already in that status.
export function nextLeadStatusHistory(lead: Record<string, unknown>, nextStatus: string, atIso: string): LeadStatusVisit[] {
  const history = normalizeLeadStatusHistory(lead.statusHistory);
  if (!history.length) {
    const was = str(lead.status) || "New";
    history.push({ status: was, atIso: validIso(lead.statusChangedAtIso) || cameInIso(lead) || atIso });
  }
  if (sameStatus(history[history.length - 1].status, nextStatus)) return history;
  return [...history, { status: str(nextStatus), atIso }].slice(-LEAD_STATUS_HISTORY_MAX);
}

// `untracked`: the time before the first status it's known to have been in (a lead from before these were kept, that was
// moved before they were) — "Earlier (not tracked)".
export type LeadStatusTime = { status: string; ms: number; current: boolean; untracked?: boolean };

// How long it's spent in each status it's been in (each status once, however many times it's been back — its time there
// all added up), its current one counted up to `nowMs`. Latest first: the one it's in now at the top, then the rest by
// when it was last in them — one it goes back into comes back up to the top, carrying on from the time it had.
export function leadStatusTimes(lead: Record<string, unknown>, nowMs: number): LeadStatusTime[] {
  const visits = normalizeLeadStatusHistory(lead.statusHistory);
  const current = str(lead.status) || "New";
  if (!visits.length) visits.push({ status: current, atIso: validIso(lead.statusChangedAtIso) || cameInIso(lead) || new Date(nowMs).toISOString() });
  // (Moved somewhere its history didn't hear about: its current status from when it went in.)
  const last = visits[visits.length - 1];
  if (!sameStatus(last.status, current)) {
    const since = validIso(lead.statusChangedAtIso);
    visits.push({ status: current, atIso: since && Date.parse(since) >= Date.parse(last.atIso) ? since : last.atIso });
  }
  const byStatus = new Map<string, LeadStatusTime & { lastInMs: number }>();
  visits.forEach((visit, index) => {
    const start = Date.parse(visit.atIso);
    const end = index + 1 < visits.length ? Date.parse(visits[index + 1].atIso) : nowMs;
    const key = visit.status.toLowerCase();
    const row = byStatus.get(key) ?? { status: visit.status, ms: 0, current: false, lastInMs: start };
    row.ms += Math.max(0, end - start);
    row.lastInMs = Math.max(row.lastInMs, start);
    byStatus.set(key, row);
  });
  const currentRow = byStatus.get(current.toLowerCase());
  if (currentRow) currentRow.current = true;
  const rows: LeadStatusTime[] = [...byStatus.values()]
    .sort((a, b) => Number(b.current) - Number(a.current) || b.lastInMs - a.lastInMs)
    .map(({ status, ms, current: isCurrent }) => ({ status, ms, current: isCurrent }));
  // (Before the first one known: a gap of more than a minute after it came in — the oldest, so at the bottom.)
  const cameIn = Date.parse(cameInIso(lead));
  const gap = Number.isFinite(cameIn) ? Date.parse(visits[0].atIso) - cameIn : 0;
  if (gap > MINUTE_MS) rows.push({ status: "Earlier (not tracked)", ms: gap, current: false, untracked: true });
  return rows;
}

// How long it's been in the status it's in now (this stay — not earlier ones).
export function leadTimeInCurrentStatusMs(lead: Record<string, unknown>, nowMs: number): number {
  const visits = normalizeLeadStatusHistory(lead.statusHistory);
  const last = visits[visits.length - 1];
  const since =
    validIso(lead.statusChangedAtIso) || (last && sameStatus(last.status, lead.status) ? last.atIso : "") || cameInIso(lead);
  const ms = Date.parse(since);
  return Number.isFinite(ms) ? Math.max(0, nowMs - ms) : 0;
}
