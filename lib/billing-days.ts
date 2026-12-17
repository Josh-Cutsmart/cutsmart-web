// Billing's days are New Zealand's: how they're written to owners and in the back end, and when one starts.

const nzDate = (options: Intl.DateTimeFormatOptions, locale = "en-NZ") => {
  const format = new Intl.DateTimeFormat(locale, { timeZone: "Pacific/Auckland", ...options });
  return (when: string | number): string => (when ? format.format(new Date(when)) : "");
};
// "1 Feb 2027", "Monday, 1 February", "Monday, 1 February 2027".
export const shortDay = nzDate({ day: "numeric", month: "short", year: "numeric" });
export const dayIn = nzDate({ weekday: "long", day: "numeric", month: "long" });
export const fullDay = nzDate({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
// "2027-02-01".
export const dayKey = nzDate({ year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA");

export const nzHour = (now: number): number =>
  Number(new Intl.DateTimeFormat("en-US", { timeZone: "Pacific/Auckland", hourCycle: "h23", hour: "numeric" }).format(new Date(now))) || 0;

// When a day ("2027-02-01") starts there; null if it isn't one. (The clocks never change at midnight.)
export function startOfDay(day: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  for (const offset of ["+13:00", "+12:00"]) {
    const at = new Date(`${day}T00:00:00${offset}`);
    if (!Number.isNaN(at.getTime()) && dayKey(at.getTime()) === day && nzHour(at.getTime()) === 0) return at;
  }
  return null;
}
