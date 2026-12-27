/**
 * Performance Core slice F: the OneHR extract, the pure half. `scripts/onehr-core-extract.ts` reads a OneHR SQLite file
 * read-only into `OnehrRows`; `buildCoreImport` turns those rows into slice B's import file. Pure, so the tests build the
 * rows by hand and never open a database.
 *
 * What goes in (OneHR at cc994df2):
 * - **History**: the 2026 released final bands, one row per person, cycle and kind ('pm' | 'pot').
 *   `released_final_band` (app.py:43279) gives a band only once `result_released` (43167) finds a `result_releases` row,
 *   then reads `final_result` (43110). A released result is frozen in `result_pins` at its first release (`_result_pin`),
 *   so the extract reads the pin exactly as `final_result` does with a pin: an empty band is no band; `stage` defaults to
 *   "Final"; `score_valid` comes from the pin's `detail` JSON and defaults to true (a broken JSON reads as true).
 *   A release with no pin would make OneHR work the band out live (`pm_effective_band` / `effective_band`); that is not
 *   ported, so such a row is HELD and counted, never guessed.
 *   The 2026 cycles are those with `year` 2026 that are not an Early Year (`early_year_sql`: kind 'early_year' or half 0),
 *   so the Mid-Year (half 1) and the Year-End (half 2) both come over.
 *   `releasedToLeadersAt` is the `leader_releases` row of the same kind (release 1), or null when there is none: a leader
 *   who needs the leader release (`leader_sees_final`, app.py:43493) never sees a result OneHR has not released to them.
 *   **Never past talent**: `talent_releases` and a 'talent' pin or leader release are never read. `kpiTotal` stays null:
 *   a pin carries no KPI total, and Core never computes the Total KPI score.
 * - **2027 KPI lines**: the lines of each person whose 2027 KPI setting is done. The cycle is the 2027 Early Year
 *   (`flow27_sql` year >= 2027 and `early_year_sql`); done is `S27_DONE_STATES` ('approved', 'plan_saved'; app.py:68836).
 *   A line is a live `pm_kpi_targets` row (`removed_at IS NULL`), in `PM_LINE_ORDER` ("(seq IS NULL), seq, id"),
 *   numbered 1.. in that order. A CSF line (`fixed_kind = 'csf'`) carries its `fixed_label`.
 *
 * People are matched by **exact Employee ID** (`users.employee_id`, case-sensitive, never a prefix or LIKE; OneHR
 * rule "Employee ID is case-sensitive") to ai-hr's `employment.employee_code` through `employeeIdIndex`. A code
 * held by two employments is ambiguous and held. Unmatched and ambiguous IDs go in the report: counts and IDs only.
 */
import { employeeIdIndex, employmentOfCode } from './core-intake';

// ---- The OneHR rows the script reads (column names as in OneHR's schema) ----------------------------------------------

export interface OnehrUser { id: number; employee_id: string }
export interface OnehrCycle { id: number; code: string; name: string; year: number | null; half: number | null; kind: string | null }
export interface OnehrRelease { cycle_id: number; subject_id: number; kind: string; released_at: string | null }
export interface OnehrPin { cycle_id: number; subject_id: number; kind: string; band: string | null; stage: string | null; detail: string | null }
export interface OnehrSetting27 { cycle_id: number; subject_id: number; status: string; approved_at: string | null; plan_saved_at: string | null }
export interface OnehrKpiTarget {
  id: number; cycle_id: number; subject_id: number; seq: number | null; kpi_name: string; description: string | null;
  weightage: number; unit: string | null; method: string; target: number | null; mid_target: number | null;
  bu_kpi_id: number | null; fixed_kind: string | null; fixed_label: string | null; removed_at: string | null;
}

export interface OnehrRows {
  users: OnehrUser[];
  cycles: OnehrCycle[];
  resultReleases: OnehrRelease[];
  leaderReleases: OnehrRelease[];
  pins: OnehrPin[];
  setting27: OnehrSetting27[];
  kpiTargets: OnehrKpiTarget[];
}

/** The ai-hr side of the ID map: every employment of the tenant with its Employee ID. */
export interface IdMapRow { employmentId: string; employeeCode: string | null }

// ---- The import file (slice B's tables) -----------------------------------------------------------------------------

export interface CoreImportHistoryRow {
  employmentId: string; cycleLabel: string; kind: 'pm' | 'pot'; band: string; stage: string; scoreValid: boolean;
  releasedToPersonAt: string | null; releasedToLeadersAt: string | null; sourceRef: string;
}
export interface CoreImportKpiLineRow {
  employmentId: string; year: number; position: number; kpiName: string; description: string | null; method: string;
  unit: string | null; weight: string; midYearTarget: string | null; yearEndTarget: string | null; buKpiRef: string | null;
  csfLabel: string | null; sourceRef: string; approvedAt: string | null;
}
export interface CoreImportReport {
  /** OneHR Employee IDs with a row to bring over and no ai-hr employment of that exact ID. */
  unmatched: string[];
  /** OneHR Employee IDs that two or more ai-hr employments hold. */
  ambiguous: string[];
  historyRows: number;
  kpiLineRows: number;
  kpiPeople: number;
  /** released, but no pin: OneHR would work it out live (not ported); held. */
  releasedNoPin: number;
  /** released with a pin whose band is empty: OneHR reads no band. */
  emptyBand: number;
  /** rows of people not matched (held with their ID above). */
  heldRows: number;
}
export interface CoreImportFile {
  historyYear: number;
  kpiYear: number;
  history: CoreImportHistoryRow[];
  kpiLines: CoreImportKpiLineRow[];
  report: CoreImportReport;
}

export interface BuildOptions { historyYear?: number; kpiYear?: number }

/**
 * A OneHR time as an instant. OneHR stores UTC text with no zone ('2026-12-20 01:00:00'), which `new Date` would read as
 * the machine's local time, eight hours early in Malaysia. Text that names its own zone keeps it. Unreadable text throws:
 * a release time is never guessed.
 */
export function onehrInstant(text: string | null): Date | null {
  if (!text) return null;
  const iso = text.trim().replace(' ', 'T');
  const at = new Date(iso.includes('T') && !/(Z|[+-]\d{2}:?\d{2})$/i.test(iso) ? `${iso}Z` : iso);
  if (Number.isNaN(at.getTime())) throw new Error('The extract holds a time that cannot be read.');
  return at;
}

/** The label the views read the year by: a half-year cycle is named by its half, whatever the source called it. */
export function historyLabelOf(cycle: { name: string; half: number | null }, year: number): string {
  if (cycle.half === 2) return `${year} Year-End`;
  return cycle.half === 1 ? `${year} Mid-Year` : cycle.name;
}

/** `early_year_sql` (cc994df2): kind 'early_year' or half 0. Half 0 is a real value: compare, never test it falsy. */
export function isEarlyYear(c: OnehrCycle): boolean {
  return (c.kind ?? '') === 'early_year' || c.half === 0;
}

/** `final_result` reading a pin (app.py:43117-43129): null band = no result; stage default "Final"; score_valid default true. */
export function pinResult(pin: OnehrPin): { band: string; stage: string; scoreValid: boolean } | null {
  if (!pin.band) return null;
  let scoreValid = true;
  try {
    const d: unknown = JSON.parse(pin.detail || '{}');
    if (d && typeof d === 'object' && 'score_valid' in d) scoreValid = Boolean((d as { score_valid: unknown }).score_valid);
  } catch {
    scoreValid = true;
  }
  return { band: pin.band, stage: pin.stage || 'Final', scoreValid };
}

const num = (v: number | null): string | null => (v === null || v === undefined ? null : String(v));
const key = (c: number, s: number, k: string) => `${c}|${s}|${k}`;

export function buildCoreImport(rows: OnehrRows, idMap: readonly IdMapRow[], opts: BuildOptions = {}): CoreImportFile {
  const historyYear = opts.historyYear ?? 2026;
  const kpiYear = opts.kpiYear ?? 2027;
  const index = employeeIdIndex(idMap.map((r) => ({ id: r.employmentId, employeeCode: r.employeeCode })));
  const codeOf = new Map(rows.users.map((u) => [u.id, u.employee_id]));
  const unmatched = new Set<string>();
  const ambiguous = new Set<string>();
  let heldRows = 0;
  /** exact Employee ID to employment; null (and noted) when there is none or more than one. */
  const employmentOf = (subjectId: number): string | null => {
    const code = codeOf.get(subjectId);
    if (code === undefined) { heldRows++; return null; }
    const e = employmentOfCode(index, code);
    if (e === null) {
      (index.duplicates.has(code) ? ambiguous : unmatched).add(code);
      heldRows++;
    }
    return e;
  };

  // History: released (result_releases, pm/pot only) + pinned, in the 2026 non-Early-Year cycles.
  const histCycles = new Map(rows.cycles.filter((c) => c.year === historyYear && !isEarlyYear(c)).map((c) => [c.id, c]));
  // One label is one history row a person: two cycles under one label would silently lose a band.
  const labels = [...histCycles.values()].map((c) => historyLabelOf(c, historyYear));
  if (new Set(labels).size !== labels.length) throw new Error(`Two ${historyYear} cycles share one history label: the extract stops.`);
  const pinOf = new Map(rows.pins.filter((p) => p.kind === 'pm' || p.kind === 'pot').map((p) => [key(p.cycle_id, p.subject_id, p.kind), p]));
  const leaderAt = new Map(rows.leaderReleases.filter((r) => r.kind === 'pm' || r.kind === 'pot')
    .map((r) => [key(r.cycle_id, r.subject_id, r.kind), r.released_at]));
  const history: CoreImportHistoryRow[] = [];
  let releasedNoPin = 0;
  let emptyBand = 0;
  for (const r of rows.resultReleases) {
    if (r.kind !== 'pm' && r.kind !== 'pot') continue;     // result_releases holds pm/pot only; talent is never read
    const cyc = histCycles.get(r.cycle_id);
    if (!cyc) continue;
    const k = key(r.cycle_id, r.subject_id, r.kind);
    const pin = pinOf.get(k);
    if (!pin) { releasedNoPin++; continue; }
    const res = pinResult(pin);
    if (!res) { emptyBand++; continue; }
    const employmentId = employmentOf(r.subject_id);
    if (employmentId === null) continue;
    history.push({
      employmentId, cycleLabel: historyLabelOf(cyc, historyYear), kind: r.kind, band: res.band, stage: res.stage, scoreValid: res.scoreValid,
      releasedToPersonAt: r.released_at, releasedToLeadersAt: leaderAt.get(k) ?? null,
      sourceRef: `onehr:result_pins:${cyc.code}:${r.subject_id}:${r.kind}`,
    });
  }

  // 2027 KPI lines: done settings (S27_DONE_STATES) on the 2027 Early Year; live lines in PM_LINE_ORDER.
  const kpiCycles = new Map(rows.cycles.filter((c) => c.year === kpiYear && isEarlyYear(c)).map((c) => [c.id, c]));
  const done = new Map<string, OnehrSetting27>();
  for (const s of rows.setting27) {
    if (kpiCycles.has(s.cycle_id) && (s.status === 'approved' || s.status === 'plan_saved')) done.set(`${s.cycle_id}|${s.subject_id}`, s);
  }
  const bySubject = new Map<string, OnehrKpiTarget[]>();
  for (const t of rows.kpiTargets) {
    if (t.removed_at !== null || !done.has(`${t.cycle_id}|${t.subject_id}`)) continue;
    const k = `${t.cycle_id}|${t.subject_id}`;
    const list = bySubject.get(k) ?? [];
    list.push(t);
    bySubject.set(k, list);
  }
  const kpiLines: CoreImportKpiLineRow[] = [];
  let kpiPeople = 0;
  for (const [k, list] of bySubject) {
    const s = done.get(k)!;
    const employmentId = employmentOf(s.subject_id);
    if (employmentId === null) continue;
    kpiPeople++;
    // PM_LINE_ORDER (app.py:40263): "(seq IS NULL), seq, id"
    list.sort((a, b) => (a.seq === null ? 1 : 0) - (b.seq === null ? 1 : 0) || (a.seq ?? 0) - (b.seq ?? 0) || a.id - b.id);
    list.forEach((t, i) => kpiLines.push({
      employmentId, year: kpiYear, position: i + 1, kpiName: t.kpi_name, description: t.description, method: t.method,
      unit: t.unit, weight: String(t.weightage), midYearTarget: num(t.mid_target), yearEndTarget: num(t.target),
      buKpiRef: t.bu_kpi_id === null ? null : `onehr:pm_bu_kpis:${t.bu_kpi_id}`,
      csfLabel: t.fixed_kind === 'csf' ? t.fixed_label : null,
      sourceRef: `onehr:pm_kpi_targets:${t.id}`, approvedAt: s.approved_at ?? s.plan_saved_at,
    }));
  }

  return {
    historyYear, kpiYear, history, kpiLines,
    report: {
      unmatched: [...unmatched].sort(), ambiguous: [...ambiguous].sort(), historyRows: history.length,
      kpiLineRows: kpiLines.length, kpiPeople, releasedNoPin, emptyBand, heldRows,
    },
  };
}

/** The dry run's words: counts only, never a name, band or ID list. */
export function reportCounts(f: CoreImportFile): string {
  const r = f.report;
  return [
    `history ${f.historyYear}: ${r.historyRows} rows`,
    `kpi lines ${f.kpiYear}: ${r.kpiLineRows} rows for ${r.kpiPeople} people`,
    `held: ${r.unmatched.length} unmatched IDs, ${r.ambiguous.length} ambiguous IDs, ${r.heldRows} rows`,
    `released with no pin (not brought over): ${r.releasedNoPin}`,
    `released with an empty band (no result): ${r.emptyBand}`,
  ].join('\n');
}
