"use client";

import { authorizedFetch } from "@/lib/api-fetch";
import { buildCompanyBackup, DEFAULT_BACKUP_SELECTIONS, saveBackupFile, type BackupProgress, type BackupReader } from "@/lib/company-backup";
import type { PROJECT_COLLECTIONS } from "@/lib/company-backup-parts";

// A company's backup, made by a CutSmart admin who isn't in it: the same as its own (lib/company-backup.ts), read through
// app/api/admin/backup.

type Page = { ok?: boolean; message?: string; rows?: Array<{ in: string; id: string; data: Record<string, unknown> }>; next?: string };

function adminReader(companyId: string): BackupReader {
  const url = (more: Record<string, string>) => `/api/admin/backup?${new URLSearchParams({ companyId, ...more })}`;
  const read = async (path: string) => {
    const rows: NonNullable<Page["rows"]> = [];
    let after = "";
    do {
      const response = await authorizedFetch(url({ path, after }));
      const page = (await response.json().catch(() => null)) as Page | null;
      // (Part of it missing would look like a whole backup: stopped instead.)
      if (!response.ok || !page?.ok) throw new Error(page?.message || "The backup stopped part way. Please try again.");
      rows.push(...(page.rows ?? []));
      after = page.next ?? "";
    } while (after);
    return rows;
  };
  return {
    company: async () => (await read(""))[0]?.data ?? {},
    // (A list's own bookkeeping, its "__meta", isn't one of its things.)
    rows: async (path) => (await read(path)).filter((row) => !row.id.startsWith("__")),
    project: async (projectId) => {
      const rows = await read(`jobs/${projectId}`);
      const parts: Awaited<ReturnType<BackupReader["project"]>> = {};
      for (const row of rows) (parts[row.in as (typeof PROJECT_COLLECTIONS)[number]] ??= []).push(row);
      return parts;
    },
    file: async (key) => {
      const response = await authorizedFetch(url({ file: key }));
      if (!response.ok) throw new Error("no-file");
      return response.blob();
    },
  };
}

export async function downloadCompanyBackup(company: { id: string; name: string }, madeBy: string, onProgress: (progress: BackupProgress) => void): Promise<{ missedFiles: number }> {
  const result = await buildCompanyBackup(company.id, company.name, madeBy, DEFAULT_BACKUP_SELECTIONS, onProgress, adminReader(company.id));
  saveBackupFile(result);
  return { missedFiles: result.missedFiles };
}
