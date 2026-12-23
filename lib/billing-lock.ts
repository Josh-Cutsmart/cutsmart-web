// Whether the open company is read-only because its CutSmart subscription has run out (lib/billing.ts), for everything on this
// device to go by. components/billing-notices.tsx keeps it up to date from the company's record; lib/firestore-client.ts asks it
// before each save. (firestore.rules turns those saves down too, whatever this says — this is so people are told why.)

export const BILLING_BLOCKED_EVENT = "cutsmart-billing-blocked";

let company = "";
let lockAtMs: number | null = null;

export function setBillingLock(companyId: string, lockAtIso: string) {
  company = companyId;
  const at = lockAtIso ? Date.parse(lockAtIso) : NaN;
  lockAtMs = Number.isNaN(at) ? null : at;
}

// A save to this document: refused if its company's read-only. Your own name, colour and so on in the company
// (memberships/…) still save.
export function billingBlocks(path: string): boolean {
  if (!company || lockAtMs === null || Date.now() < lockAtMs) return false;
  const [root, id, collection] = path.split("/");
  return root === "companies" && id === company && collection !== "memberships";
}

// What the app keeps up by itself, not anything someone's done: who's in a cutlist (lib/use-cutlist-presence.ts) and the year's
// totals.
const KEPT_UP_BY_ITSELF = /^companies\/[^/]+\/(companyStats\/|stockJobs\/|stock\/summary$|jobs\/[^/]+\/cutlistData\/\w+Presence$)/;

// Says why something wasn't saved (components/billing-notices.tsx shows it).
export function sayBillingBlocked(path: string) {
  if (typeof window !== "undefined" && !KEPT_UP_BY_ITSELF.test(path)) window.dispatchEvent(new Event(BILLING_BLOCKED_EVENT));
}
