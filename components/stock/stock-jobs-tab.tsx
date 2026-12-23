"use client";

import Link from "next/link";
import { useState } from "react";
import { Plus, Sparkles, Undo2 } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { GlassDropdown, type GlassDropdownOption } from "@/components/glass-dropdown";
import { useUndo } from "@/components/undo-bar";
import { glassShineStyle } from "@/lib/glass-shine";
import type { ProjectStatusRow } from "@/lib/project-actions";
import { needAmount, stockNumber, type StockJobLine, type StockJobView, type StockNeed, type StockTakeAt } from "@/lib/stock";
import { editStock, putBackEdits, takeStockForJob, undoStockEdit } from "@/lib/stock-data";
import { tapeWidthFor, type StockSettings } from "@/lib/stock-settings";
import { called, CodeTile, ItemName, Panel, PillButton, STOCK_COLOR, STOCK_ICON, StockCard, Tag, useStockPage, type StockPrefill, type StockTone } from "@/components/stock/stock-ui";
import styles from "@/components/stock/stock.module.css";

// Stock › Jobs: what each job on the go needs, and whether it's there — from its Production page (its boards, edge tape
// and hardware to order). Its stock's taken with a button, or by itself when the job gets to a column picked here.

const OFF = "__off__";
const spotValue = (status: string, subStage: string) => `${status}\u241F${subStage}`;

// What a need is, in a few words ("18 mm Naturale").
export function needDetail(need: StockNeed): string {
  const mm = (value?: string) => (value ? `${value} mm` : "");
  if (need.kind === "boards") return [mm(need.thickness), need.finish].filter(Boolean).join(" ");
  if (need.kind === "tape") return need.tapeWidth ? [need.tapeThickness, mm(need.tapeWidth)].filter(Boolean).join(" × ") : need.forThickness ? `for ${need.forThickness} mm boards` : "";
  return [need.brand, need.code].filter(Boolean).join(" ");
}
// ...and what adding it to the stock starts with.
export function needPrefill(need: StockNeed, settings: StockSettings): StockPrefill {
  return {
    name: need.name,
    thickness: need.thickness ?? "",
    finish: need.finish ?? "",
    sheetSize: need.sheetSize ?? "",
    tapeThickness: need.tapeThickness ?? "",
    // (A board's own tape: the width that covers it.)
    tapeWidth: need.tapeWidth ?? tapeWidthFor(settings, need.forThickness),
    brand: need.brand ?? "",
    orderCode: need.code ?? "",
    links: [need.key],
  };
}

// Where a job's stock is taken by itself (Company Settings › Stock has this too).
export function TakeAtDropdown({ statusRows, takeAt: at, disabled, className = "", onChange }: { statusRows: readonly ProjectStatusRow[]; takeAt: StockTakeAt; disabled?: boolean; className?: string; onChange: (next: StockTakeAt) => void }) {
  const options: GlassDropdownOption[] = [
    { value: OFF, label: "Off, I'll press the button" },
    ...statusRows.flatMap((row) =>
      (row.subStages?.length ? row.subStages : [{ name: "", color: row.color }]).map((sub) => ({
        value: spotValue(row.name, sub.name),
        label: sub.name || row.name,
        color: sub.color || row.color,
        group: row.subStages?.length ? row.name : undefined,
        triggerLabel: sub.name ? `${row.name} › ${sub.name}` : row.name,
      })),
    ),
  ];
  return (
    <GlassDropdown
      value={at ? spotValue(at.status, at.subStage) : OFF}
      options={options}
      placeholder={at ? [at.status, at.subStage].filter(Boolean).join(" › ") : undefined}
      onChange={(next) => {
        const [status, subStage = ""] = next.split("\u241F");
        onChange(next === OFF ? null : { status, subStage });
      }}
      disabled={disabled}
      ariaLabel="Take the stock automatically at"
      menuMinWidth={230}
      triggerClassName={`min-w-[230px] justify-between rounded-full border px-3.5 text-[13px] font-medium ${className}`}
      triggerStyle={{ borderColor: "var(--glass-border)", backgroundColor: "var(--panel-bg)", color: "var(--text-main)" }}
    />
  );
}

export function StockJobsTab() {
  const page = useStockPage();
  const { settings, statusRows, jobs, canEdit } = page;
  const setAt = async (takeAt: StockTakeAt) => {
    if (!(await page.saveSettings({ takeAt }))) page.say("Couldn't save that. Check your connection and try again.");
  };

  return (
    <div className="space-y-2">
      <Panel className="flex flex-wrap items-center gap-2 !py-1.5">
        <Sparkles size={16} className="shrink-0" style={{ color: "var(--brand)" }} />
        <span className="min-w-0 flex-[1_1_220px] text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
          Take the stock automatically when a job gets to
        </span>
        <TakeAtDropdown statusRows={statusRows} takeAt={settings.takeAt} disabled={!canEdit} className="h-8 max-sm:w-full" onChange={(next) => void setAt(next)} />
      </Panel>
      {jobs.length === 0 ? (
        <div className="rounded-[18px] border" style={{ borderColor: "var(--glass-border)", backgroundColor: "var(--glass-bg-strong)" }}>
          <EmptyState icon={<STOCK_ICON size={18} />} accent={STOCK_COLOR} title="No jobs here yet" hint="A job shows here once its Production page has been opened with a cutlist in it." compact className="py-9" />
        </div>
      ) : (
        <div className="grid items-start gap-2 lg:grid-cols-2 min-[1700px]:grid-cols-3">
          {jobs.map((job) => (
            <JobCard key={job.projectId} job={job} />
          ))}
        </div>
      )}
    </div>
  );
}

function JobCard({ job }: { job: StockJobView }) {
  const page = useStockPage();
  const offerUndo = useUndo();
  const [busy, setBusy] = useState(false);
  const doc = page.jobDocs.get(job.projectId);
  const take = async () => {
    setBusy(true);
    const edits = await takeStockForJob(page.companyId, job.projectId, job.name, page.actor, "took", page.settings.off);
    setBusy(false);
    if (!edits) page.say("Couldn't take it. Check your connection and try again.");
    else if (!edits.length) page.say("There's nothing left to take");
    else offerUndo(`Stock taken for ${job.name}`, () => editStock(page.companyId, page.actor, edits.map(undoStockEdit)));
  };
  const lineTag = (line: StockJobLine): { tone: StockTone; text: string } => {
    if (line.left === 0) return { tone: "grey", text: "Taken" };
    if (!line.item) return { tone: "low", text: "Not in your stock" };
    if (line.short > 0) return { tone: "short", text: `Short ${needAmount(line.kind, line.short)}` };
    // (Some of it taken already, from a scan: what's still to come off the shelf.)
    return { tone: "ok", text: line.taken > 0 ? `${needAmount(line.kind, line.left)} to go` : "In stock" };
  };
  const summary: { tone: StockTone; text: string } = job.allTaken
    ? { tone: "grey", text: "All taken" }
    : job.short
      ? { tone: "short", text: `${job.short} short` }
      : job.unlisted
        ? { tone: "low", text: `${job.unlisted} not in your stock` }
        : { tone: "ok", text: "Everything is here" };
  const known = job.name !== "Another job";
  return (
    <StockCard
      color={job.color}
      title={
        known ? (
          <Link href={`/projects/${job.projectId}`} className="normal-case tracking-normal hover:underline" title="Open the project">
            {job.name}
          </Link>
        ) : (
          <span className="normal-case tracking-normal">{job.name}</span>
        )
      }
      action={
        job.stage ? (
          <span className="glass-shine inline-flex h-[22px] items-center rounded-full border px-2.5 text-[11px] font-semibold text-white" style={glassShineStyle(job.color)}>
            {job.stage}
          </span>
        ) : undefined
      }
    >
      <div className="space-y-0.5">
        {job.lines.map((line) => {
          const tag = lineTag(line);
          const need = line.needs[0];
          const item = line.item;
          return (
            <div key={item?.id ?? need.key} className={`${styles.row} flex min-h-[30px] items-center gap-2 px-2 py-0.5 max-lg:min-h-9`} style={{ color: "var(--text-main)" }}>
              {item ? <button type="button" className={styles.hit} onClick={(e) => page.openItem(item.id, e.currentTarget.parentElement)} aria-label={`Open ${called(item)}`} /> : null}
              {item ? <CodeTile code={item.code} size="sm" /> : null}
              <span className="min-w-0 flex-1">
                {item ? (
                  <ItemName item={item} detail />
                ) : (
                  <span className="block truncate text-[12.5px] font-medium">
                    {need.name}{" "}
                    <span className="font-normal" style={{ color: "var(--text-muted)" }}>
                      {needDetail(need)}
                    </span>
                  </span>
                )}
              </span>
              <span className="shrink-0 text-[12.5px] font-medium">{line.kind === "tape" ? needAmount("tape", line.qty) : stockNumber(line.qty)}</span>
              <Tag tone={tag.tone} className="shrink-0">
                {tag.text}
              </Tag>
              {!item && line.left > 0 && page.canEdit ? (
                <span className={`${styles.live} shrink-0`}>
                  <PillButton size="sm" icon={<Plus size={13} />} onClick={(e) => page.openAdd(need.kind, e.currentTarget, needPrefill(need, page.settings))}>
                    Add
                  </PillButton>
                </span>
              ) : null}
            </div>
          );
        })}
        {job.lines.length === 0 ? (
          <p className="px-2.5 py-2 text-[13px] font-medium" style={{ color: "var(--text-main)" }}>
            Nothing to order on it yet
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {job.lines.length ? <Tag tone={summary.tone}>{summary.text}</Tag> : null}
          <span className="flex-1" />
          {page.canEdit && job.anyTaken && doc ? (
            <PillButton
              size="sm"
              icon={<Undo2 size={13} />}
              disabled={busy}
              onClick={() => page.save(putBackEdits(job.projectId, job.name, job.lines, doc.taken), `Stock put back from ${job.name}`)}
            >
              Put back
            </PillButton>
          ) : null}
          {page.canEdit && !job.allTaken && job.canTake ? (
            <PillButton size="sm" color="var(--brand)" disabled={busy} onClick={() => void take()}>
              {job.short || job.unlisted ? "Take what's in stock" : "Take from stock"}
            </PillButton>
          ) : null}
        </div>
      </div>
    </StockCard>
  );
}
