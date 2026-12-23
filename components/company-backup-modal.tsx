"use client";

// The company's backup pop-up: what to put in it (a switch each, as Production's Print), then one .zip of all of it
// (lib/company-backup.ts). Opened from anywhere — Company Settings › Backup & Output's button, the bell's backup reminder
// ("Download backup"), or its push notification (?backup=open on the page it opens) — by COMPANY_BACKUP_OPEN_EVENT, so
// it's mounted once, in the app shell. Its owner's and admins' only (as Company Settings has always had it). Which
// sections were picked is remembered on this device; photos and files start off on a phone (they can be big).

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { DatabaseBackup, Download, Loader2 } from "lucide-react";
import { GlassModalHeader } from "@/components/glass-modal-header";
import { GlassSwitch } from "@/components/settings-ui";
import { glassShineStyle } from "@/lib/glass-shine";
import { useAuth } from "@/lib/auth-context";
import { isOwnerOrAdmin, useCompanyAccess } from "@/lib/use-company-access";
import { saveCompanyDocPatchDetailed } from "@/lib/firestore-data";
import {
  BACKUP_SECTIONS,
  DEFAULT_BACKUP_SELECTIONS,
  buildCompanyBackup,
  saveBackupFile,
  type BackupProgress,
  type BackupSelections,
} from "@/lib/company-backup";
import {
  COMPANY_BACKUP_DONE_EVENT,
  COMPANY_BACKUP_OPEN_EVENT,
  COMPANY_BACKUP_URL_PARAM,
  type CompanyLastBackup,
} from "@/lib/company-backup-schedule";

const SELECTIONS_STORAGE_KEY = "cutsmart_backup_sections";

function initialSelections(): BackupSelections {
  const phone = typeof window !== "undefined" && window.matchMedia("(max-width: 639.98px)").matches;
  const base: BackupSelections = { ...DEFAULT_BACKUP_SELECTIONS, files: !phone };
  try {
    const saved = JSON.parse(window.localStorage.getItem(SELECTIONS_STORAGE_KEY) || "null") as Partial<BackupSelections> | null;
    if (saved && typeof saved === "object") {
      for (const section of BACKUP_SECTIONS) if (typeof saved[section.key] === "boolean") base[section.key] = saved[section.key] as boolean;
    }
  } catch {
    // (Nothing remembered: the usual.)
  }
  return base;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function CompanyBackupModal() {
  const { user } = useAuth();
  const access = useCompanyAccess();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [selections, setSelections] = useState<BackupSelections>(DEFAULT_BACKUP_SELECTIONS);
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  const [outcome, setOutcome] = useState<{ ok: boolean; summary: string } | null>(null);
  const runningRef = useRef(false);

  const show = () => {
    if (runningRef.current) {
      setOpen(true);
      return;
    }
    setSelections(initialSelections());
    setOutcome(null);
    setOpen(true);
  };
  const showRef = useRef(show);
  useEffect(() => {
    showRef.current = show;
  });

  // Asked for from anywhere in the app.
  useEffect(() => {
    const onOpen = () => showRef.current();
    window.addEventListener(COMPANY_BACKUP_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(COMPANY_BACKUP_OPEN_EVENT, onOpen);
  }, []);
  // ...or by the page's address (its push notification's): opened, and the ?backup=open taken off again.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get(COMPANY_BACKUP_URL_PARAM) !== "open") return;
    url.searchParams.delete(COMPANY_BACKUP_URL_PARAM);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    showRef.current();
  }, [pathname]);

  const allowed = access.status === "ready" && isOwnerOrAdmin(access.role);
  const companyId = String(access.companyId || "").trim();
  const running = Boolean(progress);
  const anyPicked = BACKUP_SECTIONS.some((section) => selections[section.key]);

  const setPicked = (key: keyof BackupSelections, on: boolean) => {
    setSelections((prev) => {
      const next = { ...prev, [key]: on };
      try {
        window.localStorage.setItem(SELECTIONS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // (Not remembered: fine.)
      }
      return next;
    });
  };

  const close = () => {
    if (runningRef.current) return;
    setOpen(false);
  };

  const run = async () => {
    if (!companyId || !allowed || runningRef.current || !anyPicked) return;
    runningRef.current = true;
    setOutcome(null);
    setProgress({ step: "Starting", done: 0, total: 0 });
    const byName = String(user?.displayName || user?.email || "").trim();
    try {
      const result = await buildCompanyBackup(companyId, "", byName, selections, setProgress);
      saveBackupFile(result);
      const c = result.counts;
      const parts = [
        selections.projects ? plural(c.projects ?? 0, "project", "projects") : "",
        selections.projects && c.smallJobs ? plural(c.smallJobs, "small job", "small jobs") : "",
        selections.archive && c.archived ? plural(c.archived, "archived project", "archived projects") : "",
        selections.contacts ? plural(c.contacts ?? 0, "contact", "contacts") : "",
        selections.leads ? plural(c.leads ?? 0, "lead", "leads") : "",
        selections.calendar ? plural(c.events ?? 0, "event", "events") : "",
        selections.stock && c.stock ? plural(c.stock, "stock line", "stock lines") : "",
        selections.files && c.files ? plural(c.files, "photo or file", "photos and files") : "",
      ].filter(Boolean);
      const missed = result.missedFiles ? ` ${plural(result.missedFiles, "file", "files")} couldn't be downloaded — they're listed in it.` : "";
      setOutcome({ ok: true, summary: `Downloaded${parts.length ? ` — ${parts.join(", ")}` : ""}.${missed}` });
      // Who made it and when, on the company (Backup & Output shows it).
      const lastBackup: CompanyLastBackup = { atIso: new Date().toISOString(), byUid: String(user?.uid || ""), byName };
      void saveCompanyDocPatchDetailed(companyId, { lastBackup });
      window.dispatchEvent(new CustomEvent(COMPANY_BACKUP_DONE_EVENT, { detail: lastBackup }));
    } catch {
      setOutcome({ ok: false, summary: "Couldn't make the backup — check your connection and try again." });
    }
    runningRef.current = false;
    setProgress(null);
  };

  if (!open || typeof document === "undefined") return null;

  const percent = progress?.total ? Math.round((progress.done / progress.total) * 100) : 6;
  const progressText = !progress
    ? ""
    : progress.step === "Packing"
      ? `Packing it up — ${progress.done}%`
      : progress.total
        ? `${progress.step} — ${progress.done} of ${progress.total}`
        : `Reading ${progress.step.toLowerCase()}…`;

  return createPortal(
    <div className="fixed inset-0 flex items-center justify-center px-4 py-4" style={{ zIndex: 2147483600 }}>
      <button type="button" aria-label="Close backup backdrop" onClick={close} className="glass-modal-backdrop absolute inset-0" />
      <div role="dialog" aria-modal="true" aria-label="Backup" className="glass-modal-panel relative flex max-h-[min(720px,92vh)] w-[min(640px,96vw)] flex-col overflow-hidden">
        <GlassModalHeader title="Backup" icon={<DatabaseBackup />} onClose={close} closeDisabled={running} />
        <div className="glass-scroll min-h-0 flex-1 overflow-auto px-5 py-4">
          {!allowed ? (
            <p className="text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
              {access.status === "ready" ? "Only the company's owner and admins can make a backup." : "Checking your access…"}
            </p>
          ) : (
            <>
              <p className="mb-3 text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
                Everything picked goes into one .zip, in folders laid out as CutSmart is — each project with its Design and Production
                parts. Keep it somewhere safe: it has your clients&apos; details in it.
              </p>
              <div className="space-y-2">
                {BACKUP_SECTIONS.map((section) => {
                  const checked = selections[section.key];
                  // A switch on its right (as Production's Print); a click anywhere on the row flips it too.
                  return (
                    <div
                      key={section.key}
                      onClick={() => {
                        if (!running) setPicked(section.key, !checked);
                      }}
                      className={`flex items-center gap-3 rounded-[12px] border px-4 py-3 ${running ? "cursor-default opacity-70" : "cursor-pointer"}`}
                      style={{
                        borderColor: checked ? "var(--brand-strong)" : "var(--glass-border)",
                        backgroundColor: checked ? "color-mix(in srgb, var(--brand-strong) 11%, transparent)" : "transparent",
                      }}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
                          {section.label}
                        </span>
                        <span className="mt-[2px] block text-[12px] font-medium" style={{ color: "var(--text-main)" }}>
                          {section.description}
                        </span>
                      </span>
                      {/* (Its own click isn't the row's too — that would flip it back.) */}
                      <span className="shrink-0" onClick={(event) => event.stopPropagation()}>
                        <GlassSwitch checked={checked} disabled={running} onChange={(on) => setPicked(section.key, on)} ariaLabel={`Back up ${section.label}`} />
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
        {allowed ? (
          <div className="flex items-center gap-3 border-t px-5 py-4" style={{ borderColor: "var(--glass-border)" }}>
            <div className="min-w-0 flex-1">
              {progress ? (
                <>
                  <p className="truncate text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
                    {progressText}
                  </p>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full" style={{ backgroundColor: "color-mix(in srgb, var(--text-main) 8%, transparent)" }}>
                    <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${percent}%`, backgroundImage: "var(--brand-gradient)" }} />
                  </div>
                </>
              ) : outcome ? (
                <p className="text-[12.5px] font-medium" style={{ color: outcome.ok ? "var(--text-main)" : "var(--danger-strong)" }}>
                  {outcome.summary}
                </p>
              ) : (
                <p className="text-[12.5px] font-medium" style={{ color: "var(--text-main)" }}>
                  It can take a minute for a company with lots of projects.
                </p>
              )}
            </div>
            {outcome?.ok && !progress ? (
              <button
                type="button"
                onClick={close}
                className="glass-shine inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-4 text-[12.5px] font-semibold text-white hover:brightness-95"
                style={glassShineStyle("var(--brand)")}
              >
                Done
              </button>
            ) : (
              <button
                type="button"
                disabled={!anyPicked || running}
                onClick={() => void run()}
                className="glass-shine inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-4 text-[12.5px] font-semibold text-white hover:brightness-95 disabled:opacity-55"
                style={glassShineStyle("var(--brand)")}
              >
                {running ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                {running ? "Backing up…" : "Download backup"}
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
