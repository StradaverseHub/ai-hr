// OneHR CSF port, C4b piece 3a: the review page's small readers. Source: OneHR @ rev-a, source_module csf_due_months_word (the due months as words:
// "Every month", "Feb – Dec 2027", "Mar, Jun, Sep and Dec 2027") and source_module_review report_files, FROM_WORDS, from_cell, may_open_report_file, copy_view.
// csf_due_months, csf_fy_month_end and MONTH_ABBR were ported with the periods (csf-periods.ts).
// Rules kept from S: the frequency word is gone, so how often a KPI reports is worked out from its due months; a stored report file may be opened only by the
// unit's CSF coordinator and the readers who read the unit before approval (the BU CEO seat, the everything-scope); every other reader gets the read-only copy.
// source_module_coord.page_label is ported (piece 3c, csf-coord-page.ts) and is the default; a caller may still pass its own (the 3a oracle's logged stand-in).
import { MONTH_ABBR, csfDueMonths, csfFyMonthEnd } from "./csf-periods";
import type { CsfScope } from "./csf-access";
import type { Row } from "./csf-checkin-view";
import { readsBeforeApproval } from "./csf-review-state";
import { isDict, pyStr, truthy } from "./csf-py";
import { pageLabel as pagePhrase } from "./csf-coord-page";

/** The first three characters of a month's name (Python slices by character, not by UTF-16 unit). */
const first3 = (s: string): string => Array.from(s).slice(0, 3).join("");

/** csf_due_months_word: how often a KPI is reported, from its due months. `fy` (the plan's financial year) puts the year once at the end of each calendar year's last run. */
export function csfDueMonthsWord(freq: unknown, planNd: unknown, monthNames: readonly string[], fy: unknown = null): string {
  const due = csfDueMonths(freq, planNd);
  if (due.length === 12) return "Every month";
  if (due.length === 0 && isDict(planNd) && Object.keys(planNd).length > 0 && Object.values(planNd).every((w) => pyStr(w).startsWith("unscored"))) return "Not scored on this plan";   // u10
  if (due.length === 0) return "No month has a target yet";
  const runs: [number, number][] = [];
  for (const m of due) {
    const last = runs[runs.length - 1];
    if (last !== undefined && m === last[1] + 1) last[1] = m;
    else runs.push([m, m]);
  }
  const cal = (m: number): [number | null, string] => {
    if (!truthy(fy)) return [null, first3(monthNames[m - 1] as string)];
    const d = csfFyMonthEnd(Number(fy), m);
    return [d.y, MONTH_ABBR[d.m - 1] as string];
  };
  const parts: string[] = [];
  runs.forEach(([a, b], i) => {
    const [ya, na] = cal(a);
    const [yb, nb] = cal(b);
    const next = i + 1 < runs.length ? cal((runs[i + 1] as [number, number])[0])[0] : "end";
    const tail = yb !== null && next !== yb ? ` ${yb}` : "";
    if (a === b) parts.push(na + tail);
    else if (ya !== yb) parts.push(`${na} ${String(ya)} – ${nb} ${yb}`);
    else parts.push(`${na} – ${nb}${tail}`);
  });
  return parts.length === 1 ? (parts[0] as string) : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1] as string}`;
}

export interface ReportFilesStore {
  /** SELECT id, name, ext, pages, removed_at FROM csf_report_files WHERE plan_id=? AND month=? */
  reportFileRows(planId: unknown, month: number): Row[];
}

/** report_files: {id: row} of a unit-month's report files (a removed one too: a confirmed figure may still cite it). One query. */
export function reportFiles(store: ReportFilesStore, planId: unknown, month: number): Map<number, Row> {
  return new Map(store.reportFileRows(planId, month).map((r) => [r.id as number, r]));
}

export const FROM_WORDS: Readonly<Record<string, string>> = { coordinator: "Coordinator", owner: "Owner" };

export interface FromCell { text: string; file: string; fid: unknown; page: unknown; page_label: string; q: string }

/** from_cell: a line's From column, or null for an old row (no source). The caller adds the link (only a reader who may open the file gets one). */
export function fromCell(source: unknown, fileId: unknown, page: unknown, files: ReadonlyMap<number, Row>, pageLabel: (ext: unknown, n: unknown) => string = pagePhrase): FromCell | null {
  if (source === "report") {
    const f = typeof fileId === "number" ? files.get(fileId) : undefined;
    const pg = truthy(page) ? pageLabel(f ? f.ext : null, page) : "";
    return { text: "AI+ from the report" + (pg ? `, ${pg}` : ""), file: f ? (f.name as string) : "", fid: f ? fileId : null, page: f ? page : null, page_label: f ? pg : "", q: "" };
  }
  if (typeof source === "string" && Object.prototype.hasOwnProperty.call(FROM_WORDS, source)) {
    return { text: FROM_WORDS[source] as string, file: "", fid: null, page: null, page_label: "", q: "" };
  }
  return null;
}

/** may_open_report_file: the unit's CSF coordinator, and the readers of the unit before approval; not a copy recipient and not a KPI owner. */
export function mayOpenReportFile(scope: CsfScope, plan: Row): boolean {
  return scope.coordinates(plan.business_group as string, plan.company as string) || readsBeforeApproval(scope, plan);
}

/** copy_view: true when this reader sees the review as a read-only copy (the approved story and the lines, no thread, no log, no file links). */
export function copyView(scope: CsfScope, plan: Row): boolean {
  return !readsBeforeApproval(scope, plan);
}
