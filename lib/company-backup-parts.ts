// Under each project, what's kept beside its own record (firestore.rules' jobs/{jobId} subcollections): all of it's in a backup
// (lib/company-backup.ts, and lib/admin-companies-server.ts for one made from the back end).
export const PROJECT_COLLECTIONS = [
  "cutlistData",
  "salesGrids",
  "quoteGridVersions",
  "specificationsVersions",
  "productComparisons",
  "checklists",
  "drawings",
  "projectMedia",
] as const;
