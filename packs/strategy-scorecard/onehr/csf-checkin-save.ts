// OneHR CSF port, C4a piece 2b (part 1): the check-in's save writers. ONE validator per kind (kpiCols / apCols / indCols) that the save and the AI+ panel's
// typed-values check (typedCheck) both ask, ONE writer per kind (saveKpi / saveAp / saveInd), and the two re-scorers a plan change calls (refreshKpis,
// refreshAfterExclusion).
// Source: OneHR @ rev-a. source_module_checkin: refresh_kpis 793, refresh_after_exclusion 815, _need_open 1292, plan_refs 1371,
//   parts_cols 1383, kpi_cols 1418, _file_plan 1458, _file_work 1477, save_kpi 1513, parts_month_figure 1541, _write_parts 1553, _write_kpi_cols 1565,
//   ap_cols 1692, save_ap 1717, ind_cols 1754, save_ind 1776, typed_check 1801. source_module: csf_target_follow_figure_line, csf_not_due_figure_line.
// Rules kept from S: a save writes only the fields its form carries (absent is not empty); a refusal raises Refuse (or Confirm: "is the figure right?") and
// the CALLER rolls the transaction back; a figure is never typed for a KPI not due this month, with a target to follow, with parts, or fed from a system;
// a carried figure becomes the month's own row on its first save (carryCols); a sent or approved row is locked, also when it was sent since it was read
// (the upsert's WHERE); the year to date, RAG and score are worked out by kpiView and stored on the draft row; an action plan's status is worked out on
// every save (apStatusOf), never typed; indicators are off (MONTHLY_INDICATORS).
// Seams (SaveDeps): the AI screen of a remark (ScreenSeam), the evidence-file I/O (readUpload / screenEvidence / applyFiles: S 1460-1690, not in piece 2)
// and the evidence stamp (source_module_evread.stamp_after_save, C4c). Every write is one store call; the SQL S runs is written beside each method.
import { apDueReached, apIsLevelRow, apIsMeasured, apMeasureProblem, apProgressOf, apStatus, apStatusOf } from "./csf-action-status";
import {
  Confirm, MIN_EXPLAIN_WORDS, MONTH_NAMES, Refuse, type ScreenSeam, adminNum, apField, apMonthsLate, apNeeds, approvedWithoutLine, carryCols, col, figureForm, indNeeds,
  indicatorTrigger, isCarry, itemEditable, itemState, kpiNeeds, kpiRemarkRequired, longText, monthStartEnd, parseFigure, parseFigureChecked, words,
} from "./csf-checkin-pure";
import { type Row, type Viewer, UNSET, excludedMonths, getPeriod, kpiParts, kpiPlanNd, kpiView, planFy } from "./csf-checkin-view";
import { type CheckinWorkStore, EVIDENCE_MAX_FILES, MONTHLY_INDICATORS, type User } from "./csf-checkin-work";
import { FREQ_WORD, csfKpiDue, csfNextDueMonth, csfPlanNdGap, csfPlanNdWhy } from "./csf-periods";
import { type Dict, PyError, num, pyStr, pySum, truthy } from "./csf-py";
import { asciiDigits, pyStrip } from "./csf-pytext";
import { csfKpiTargetFollow, csfPhasingYtds } from "./csf-score";

/** S EVIDENCE_FULL_WORDS */
export const EVIDENCE_FULL_WORDS = `Up to ${EVIDENCE_MAX_FILES} files: remove one first.`;
/** S TYPED_FIELDS: the boxes the AI+ panel's typed-values check reads, per kind. */
export const TYPED_FIELDS: Readonly<Record<string, readonly string[]>> = { kpi: ["actual", "explanation"], ap: ["pct_done", "note", "actual"], ind: ["reading", "trigger_declared", "response_taken"] };
const YES = new Set(["1", "true", "yes", "on"]);

export interface CheckinSaveStore extends CheckinWorkStore {
  /** SELECT * FROM csf_kpis_live WHERE id IN (...)  (no ORDER BY: id order) */
  kpisByIds(ids: readonly unknown[]): Row[];
  /** SELECT * FROM csf_months WHERE kpi_id=? AND actual IS NOT NULL ORDER BY month */
  monthsWithFigure(kpiId: unknown): Row[];
  /** SELECT * FROM csf_kpis_live WHERE plan_id=? AND parent_kpi_id IS NULL AND number IN (...)  (no ORDER BY: id order) */
  topKpisByNumber(planId: unknown, numbers: readonly unknown[]): Row[];
  /** SELECT * FROM csf_months WHERE kpi_id=? AND month>? ORDER BY month */
  monthsAfter(kpiId: unknown, month: unknown): Row[];
  /** UPDATE csf_months SET ytd=?, rag=?, score=? WHERE id=? */
  setMonthScore(id: unknown, ytd: unknown, rag: unknown, score: unknown): void;
  /** SELECT plan_month FROM csf_phasing WHERE kpi_id=? AND month=?  (null when no row) */
  phasingMonth(kpiId: unknown, month: number): Row | null;
  /** INSERT INTO csf_months(kpi_id, month, status, saved_at) VALUES (?,?, 'open', datetime('now')) ON CONFLICT(kpi_id, month) DO NOTHING */
  ensureKpiMonth(kpiId: unknown, month: number): void;
  /** SELECT id, status FROM csf_months WHERE kpi_id=? AND month=? */
  kpiMonthHead(kpiId: unknown, month: number): Row | null;
  /** UPDATE csf_months SET saved_at=datetime('now') WHERE id=? */
  touchKpiMonth(id: unknown): void;
  /** INSERT INTO csf_months(kpi_id, month, status, actual, saved_at) VALUES (?,?, 'open', ?, datetime('now')) ON CONFLICT(kpi_id, month) DO UPDATE SET
   * actual=excluded.actual, saved_at=excluded.saved_at */
  upsertPartFigure(partId: unknown, month: number, actual: unknown): void;
  /** UPDATE csf_months SET <c>=?, ..., saved_at=datetime('now') WHERE id=?  (cols in order; their names are the writer's own) */
  updateKpiMonth(id: unknown, cols: Dict): void;
  /** INSERT INTO csf_months(kpi_id, month, status, <c>..., saved_at) VALUES (?,?, 'open', ?..., datetime('now')) ON CONFLICT(kpi_id, month) DO UPDATE SET
   * <c>=excluded.<c>..., saved_at=excluded.saved_at WHERE csf_months.status IN ('open','sent_back'). Returns the rows changed (0: sent since it was read). */
  upsertKpiMonth(kpiId: unknown, month: number, cols: Dict): number;
  /** UPDATE csf_months SET ytd=?, rag=?, score=? WHERE kpi_id=? AND month=? AND status IN ('open','sent_back') */
  storeKpiScore(kpiId: unknown, month: number, ytd: unknown, rag: unknown, score: unknown): void;
  /** UPDATE csf_months SET actual=? WHERE kpi_id=? AND month=? AND status IN ('open','sent_back') */
  storeKpiFigure(kpiId: unknown, month: number, actual: unknown): void;
  /** UPDATE csf_action_updates SET <c>=?, ..., saved_at=datetime('now') WHERE id=? */
  updateApUpdate(id: unknown, cols: Dict): void;
  /** INSERT INTO csf_action_updates(action_id, month, <c>..., saved_at) VALUES (?,?, ?..., datetime('now')) ON CONFLICT(action_id, month) DO UPDATE SET
   * <c>=excluded.<c>..., saved_at=excluded.saved_at WHERE csf_action_updates.submitted_at IS NULL. Returns the rows changed. */
  upsertApUpdate(actionId: unknown, month: number, cols: Dict): number;
  /** SELECT id FROM csf_action_updates WHERE action_id=? AND month=? */
  apUpdateId(actionId: unknown, month: number): Row | null;
  /** UPDATE csf_indicator_readings SET <c>=?, ..., saved_at=datetime('now') WHERE id=? */
  updateReading(id: unknown, cols: Dict): void;
  /** INSERT INTO csf_indicator_readings(indicator_id, month, <c>..., saved_at) VALUES (?,?, ?..., datetime('now')) ON CONFLICT(indicator_id, month) DO UPDATE
   * SET <c>=excluded.<c>..., saved_at=excluded.saved_at WHERE csf_indicator_readings.submitted_at IS NULL. Returns the rows changed. */
  upsertReading(indicatorId: unknown, month: number, cols: Dict): number;
}

/** _file_plan's answer: the new file (name, ext, data, screen) or null, and the file id to remove or null. */
export interface FilePlan { new: [string, string, unknown, string] | null; remove: number | null }
export interface FileResult { drop: string[]; new_rel: string | null }
/** An uploaded file as the route hands it over (Flask's FileStorage: its filename). */
export interface Upload { filename?: string | null }

export interface SaveDeps {
  /** A.ai_draft.screen_message / SCREEN_DECLINE: the AI screen of a remark or note. */
  screen: ScreenSeam;
  /** C.MONTHLY_INDICATORS (default MONTHLY_INDICATORS, off). */
  monthlyIndicators?: boolean;
  /** _read_evidence_upload(f): (name, ext, data) under the evidence caps; raises Refuse. */
  readUpload(f: Upload): [string, string, unknown];
  /** screen_evidence(name, ext, data): 'clean', 'flagged' or 'unread'. */
  screenEvidence(name: string, ext: string, data: unknown): string;
  /** _apply_files(db, kind, row_id, fp, item_id, month, user_id, prefix): the evidence-file writer (raises Refuse). */
  applyFiles(store: CheckinSaveStore, kind: string, rowId: unknown, fp: FilePlan, itemId: unknown, month: number, userId: number, prefix: string): FileResult;
  /** _evidence_stamp(db, u, kind, item, month, form, before_row): source_module_evread.stamp_after_save. */
  evidenceStamp(store: CheckinSaveStore, u: User, kind: string, item: Dict, month: number, form: Dict, before: unknown): void;
}

/** _field: say which box a refusal is about (only when none is set). */
function field(e: Refuse, name: string): Refuse {
  if (e.field === null) e.field = name;
  return e;
}
const has = (form: Dict, name: string): boolean => Object.prototype.hasOwnProperty.call(form, name);
const textOf = (form: Dict, name: string): string => pyStrip(truthy(form[name]) ? String(form[name]) : "");
const monthName = (month: number): string => {
  const m = MONTH_NAMES[month - 1];
  if (m === undefined) throw new PyError("IndexError", "tuple index out of range");
  return m;
};
const freqWord = (freq: unknown): string => {
  const f = pyStrip(truthy(freq) ? String(freq) : "").toLowerCase();
  return FREQ_WORD[f] ?? f;
};

// ---- source_module ----

/** csf_target_follow_figure_line: the refusal for a figure given to a KPI that reads "Target to follow". */
export function csfTargetFollowFigureLine(number: unknown): string {
  return `KPI ${pyStr(number)} has no target yet: it takes no figure until the BU sets it`;
}

/** csf_not_due_figure_line: the refusal for a figure given in a month the KPI is not due (by frequency, or by its plan). */
export function csfNotDueFigureLine(number: unknown, freq: unknown, month: number, monthNames: readonly string[], planNd: unknown = null): string {
  const nm = (m: number): string => {
    const x = monthNames.at(m - 1);   // a Python index: 0 reads the last month
    if (x === undefined) throw new PyError("IndexError", "tuple index out of range");
    return x;
  };
  const why = csfKpiDue(freq, month) ? csfPlanNdWhy(planNd, month) : null;
  if (truthy(why)) {
    const nxt = csfNextDueMonth(freq, month, planNd);
    const gap = csfPlanNdGap(planNd, month);
    if (why === "unscored") return `KPI ${pyStr(number)} weighs 0 on this plan: it is not scored and takes no figure`;
    const head = why === "kept" ? `KPI ${pyStr(number)} was approved for ${nm(month)} without a figure`
      : why === "none" ? `KPI ${pyStr(number)} has no target for ${nm(truthy(gap) ? gap! : month)}`
        : `KPI ${pyStr(number)} has nothing planned yet in ${nm(month)}`;
    return `${head}: ${truthy(nxt) ? `its figure goes in ${nm(nxt!)}`
      : why === "none" ? "it takes no figure until a month has a target" : why === "kept" ? "it takes no figure for it" : "it takes no figure until it has a plan"}`;
  }
  const nxt = csfNextDueMonth(freq, month, planNd);
  if (!truthy(nxt) && truthy(csfNextDueMonth(freq, month))) return `KPI ${pyStr(number)} is ${freqWord(freq)}: it takes no figure until it has a plan`;
  return `KPI ${pyStr(number)} is ${freqWord(freq)}: its figure goes in ${truthy(nxt) ? nm(nxt!) : "its due month"}`;
}

// ---- the re-scorers ----

function storeView(store: CheckinSaveStore, k: Row, row: Row): boolean {
  const v = kpiView(store, { ...k }, row.month as number, -1);
  if (v.ytd !== null || truthy(v.plan_nd)) {   // a month not due because of the plan keeps no year to date, RAG or score
    store.setMonthScore(row.id, v.ytd, v.rag, v.score);
    return true;
  }
  return false;
}

/** refresh_kpis: work out again and store the year to date, RAG and score of every month row with a figure of these KPIs (their plan changed underneath
 * them, e.g. a Group KPI's straight line). A row whose year to date cannot be worked out is left as it stands. Never commits; returns the rows stored. */
export function refreshKpis(store: CheckinSaveStore, kpiIds: readonly unknown[]): number {
  const ids = kpiIds.filter((i) => truthy(i));
  if (!ids.length) return 0;
  let n = 0;
  for (const k of store.kpisByIds(ids)) for (const row of store.monthsWithFigure(k.id)) if (storeView(store, k, row)) n += 1;
  return n;
}

/** refresh_after_exclusion: a unit-month was approved without the KPIs numbered `numbers`; their LATER months that have a figure are worked out again. */
export function refreshAfterExclusion(store: CheckinSaveStore, planId: unknown, numbers: readonly unknown[], month: unknown): number {
  const nums = numbers.filter((x) => truthy(x));
  if (!nums.length) return 0;
  let n = 0;
  for (const k of store.topKpisByNumber(planId, nums)) {
    for (const row of store.monthsAfter(k.id, month)) {
      if (row.actual === null || row.actual === undefined) continue;
      if (storeView(store, k, row)) n += 1;
    }
  }
  return n;
}

// ---- validators ----

/** _need_open: the month is open and this row is not sent; else the refusal in the save's words. */
export function needOpen(item: Dict, kind: string, what: string): void {
  if (item.window === "upcoming") throw new Refuse("This month is not open yet.");
  if (item.window === "approved" && kind === "kpi" && itemState(item, kind) === "approved_without") {
    throw new Refuse(approvedWithoutLine(item.number, truthy(item.month_name) ? item.month_name : "This month"));
  }
  if (item.window === "approved") throw new Refuse(`This month is approved, so ${what} is read-only.`);
  if (item.window !== "open") throw new Refuse("This month is not open.");
  if (!itemEditable(item, kind)) throw new Refuse(`${what.slice(0, 1).toUpperCase() + what.slice(1)} has been sent, so it is locked.`);
}

/** plan_refs: [the plan to date at `month`, the full-year plan] of a KPI from its phasing; the full-year plan falls back to the target. */
export function planRefs(store: CheckinSaveStore, k: Row, month: number): [number | null, number | null] {
  const ph = new Map<unknown, unknown>(store.phasing(k.id).map((r) => [r.month, r.plan_month]));
  const months = Array.from({ length: 12 }, (_, i) => ph.get(i + 1) ?? null);
  const ytds = csfPhasingYtds(months, k.ytd_basis);
  const full = ytds[11] !== null && ytds[11] !== undefined ? ytds[11] : num(k.target);
  const at = csfPhasingYtds(months, k.ytd_basis, excludedMonths(store, k, month, "plan")).at(month - 1);
  if (at === undefined) throw new PyError("IndexError", "list index out of range");
  return [at, full];
}

const isDigits = (s: string): boolean => /^\p{Nd}+$/u.test(s);
const PART_RE = /^part_/;

/** parts_cols: the parts' figures a KPI card's form carries, {part id: figure or null} in the form's order, or null when it carries no part box. */
export function partsCols(store: CheckinSaveStore, k: Row, month: number, form0: Dict, confirmed: boolean = false): Map<number, number | null> | null {
  const names = Object.keys(form0).filter((n) => PART_RE.test(n));
  if (!names.length) return null;
  const form = figureForm(form0);
  const parts = new Map<unknown, Row>(kpiParts(store, k).map((p) => [p.id, p]));
  const out = new Map<number, number | null>();
  let nd: unknown = null;
  for (const n of names) {
    const raw = n.slice(5);
    const p = /^[0-9]+$/.test(raw) ? parts.get(Number(raw)) : undefined;
    if (p === undefined || p.part_role === "total") throw new Refuse(`KPI ${pyStr(k.number)}: that part is not one to fill in.`);
    const typed = textOf(form, n);
    if (typed && csfKpiTargetFollow(k)) throw field(new Refuse(csfTargetFollowFigureLine(k.number)), n);
    if (typed && nd === null) nd = kpiPlanNd(store, k);   // one read for the whole form, only when a part's figure is typed
    if (typed && !csfKpiDue(col(k, "frequency"), month, nd)) throw field(new Refuse(csfNotDueFigureLine(k.number, col(k, "frequency"), month, MONTH_NAMES, nd)), n);
    if (typed && k.arrives === "feed_live") throw new Refuse(`KPI ${pyStr(k.number)} comes from ${truthy(k.source_system) ? pyStr(k.source_system) : "its system"}: its figure is not typed here.`);
    const ph = store.phasingMonth(p.id, month);
    out.set(p.id as number, parseFigure(form, n, `${pyStr(p.name)}, ${monthName(month)}'s figure`, p.unit, ph ? ph.plan_month : null, `its plan for ${monthName(month)}`,
      truthy(p.direction) ? p.direction : k.direction, confirmed));
  }
  return out;
}

const partsDict = (m: Map<number, number | null>): Dict => Object.fromEntries([...m].map(([i, v]) => [String(i), v]));

/** kpi_cols: THE validation of a KPI card's form: the columns it would write ({} when it carries none; `_parts` the parts' figures). Writes nothing. */
export function kpiCols(store: CheckinSaveStore, deps: SaveDeps, u: User, k: Row, month: number, form0: Dict): Dict {
  const form = figureForm(form0);
  const cols: Dict = {};
  const confirmed = YES.has(form.confirm_figure as string);
  const [planYtd] = planRefs(store, k, month);
  const nd = has(form, "actual") ? kpiPlanNd(store, k) : {};   // a month with no plan, or nothing planned yet, takes no figure either
  if (has(form, "actual") && csfKpiTargetFollow(k) && csfKpiDue(col(k, "frequency"), month)) {
    if (textOf(form, "actual")) throw field(new Refuse(csfTargetFollowFigureLine(k.number)), "actual");
  } else if (has(form, "actual") && !csfKpiDue(col(k, "frequency"), month, nd)) {
    // THE refusal for every writer of csf_months.actual: a KPI takes its figure in the months it is due; a blank is no figure and is ignored
    if (textOf(form, "actual")) throw field(new Refuse(csfNotDueFigureLine(k.number, col(k, "frequency"), month, MONTH_NAMES, nd)), "actual");
  } else if (has(form, "actual") && kpiParts(store, k).length) {
    if (textOf(form, "actual")) throw field(new Refuse(`KPI ${pyStr(k.number)} is worked out from its parts: give each part's figure.`), "actual");
  } else if (has(form, "actual")) {
    if (k.arrives === "feed_live") throw new Refuse(`KPI ${pyStr(k.number)} comes from ${truthy(k.source_system) ? pyStr(k.source_system) : "its system"}: its figure is not typed here.`);
    cols.actual = parseFigure(form, "actual", "The month's figure", k.unit, planYtd, "the plan to date", k.direction, confirmed);
  }
  const partsIn = partsCols(store, k, month, form, confirmed);
  if (partsIn !== null) cols._parts = partsIn;
  // (a posted `reforecast`, `cause_code` or `decision_asked` is ignored, as in S)
  if (has(form, "explanation")) {
    cols.explanation = longText(form, "explanation", "The remark", deps.screen);
    if (truthy(cols.explanation) && words(cols.explanation) < MIN_EXPLAIN_WORDS) {
      // a REQUIRED remark (the KPI is off plan, on the figure being saved or the one already saved) is more than a letter
      const fig = has(cols, "actual") ? cols.actual : UNSET;
      if (kpiRemarkRequired(kpiView(store, k, month, u.id, fig, partsIn !== null ? partsDict(partsIn) : null))) {
        throw field(new Refuse(`Write a little more: at least ${MIN_EXPLAIN_WORDS} words.`), "explanation");
      }
    }
  }
  return cols;
}

/** ap_cols: THE validation of an action plan's % done (or, measured, its figure to date) and note. A posted `status` is ignored. Writes nothing. */
export function apCols(deps: SaveDeps, form0: Dict, ap: Dict | null = null): Dict {
  const form = figureForm(form0);
  const cols: Dict = {};
  if (ap !== null && apIsMeasured(ap)) {
    if (has(form, "actual")) {
      if (!truthy(ap.number) && !has(ap, "name")) throw new PyError("KeyError", "'name'");
      const label = truthy(ap.number) ? ap.number : ap.name;
      const miss = apMeasureProblem(ap.target_value, ap.stretch_value, ap.direction);
      const fig = parseFigureChecked(form, "actual", `The figure for ${pyStr(label)}`, ap.target_unit, null, "None", ap.direction, true, "figure");
      if (fig !== null && miss) throw new Refuse(`Action plan ${pyStr(label)} has no complete set-up yet: it needs ${miss}. Ask your CSF admin.`);
      cols.actual = fig;
      cols.pct_done = fig !== null ? apProgressOf(fig, ap.target_value, ap.stretch_value, ap.direction, apIsLevelRow(ap), apDueReached(ap, col(ap, "month_end")))[0] : null;
    }
  } else if (has(form, "pct_done")) {
    cols.pct_done = adminNum(form, "pct_done", "The percentage done", false, 0, 100);
  }
  if (has(form, "note")) cols.note = longText(form, "note", "The note", deps.screen);
  return cols;
}

/** ind_cols: THE validation of an indicator's reading and response, with whether the trigger fired as OneHR works it out. Writes nothing. */
export function indCols(deps: SaveDeps, ind: Dict, form0: Dict): Dict {
  const form = figureForm(form0);
  const row = ind.row;
  let reading = col(row, "reading");
  if (has(form, "reading")) {
    const t = num(ind.trigger_level);
    const useTrigger = t !== null && t !== 0;
    reading = parseFigure(form, "reading", "The reading", ind.unit, useTrigger ? ind.trigger_level : ind.watch_level, useTrigger ? "its trigger level" : "its watch level",
      ind.direction, YES.has(form.confirm_figure as string), "reading");
  }
  let declared: boolean | null = null;
  if (ind.trigger_level === null || ind.trigger_level === undefined) {
    declared = has(form, "trigger_declared") ? YES.has(form.trigger_declared as string) : truthy(row) ? truthy((row as Dict).trigger_fired) : null;
  }
  const [fired] = indicatorTrigger(ind, reading, declared);
  const cols: Dict = { reading, trigger_fired: fired };
  if (has(form, "response_taken")) cols.response_taken = longText(form, "response_taken", "The response taken", deps.screen);
  return cols;
}

// ---- files (the plan; the I/O is a seam) ----

/** _file_plan: what a save does with evidence files. A posted `file` adds one (read and screened BEFORE any write); `remove_file` is a file id. */
export function filePlan(deps: SaveDeps, item: Dict, files: Dict | null | undefined, form: Dict): FilePlan {
  const raw = textOf(form, "remove_file");
  if (raw && !isDigits(raw)) throw new Refuse("That file is not on this row.");
  const remove = raw ? Number(asciiDigits(raw)) : null;
  const f = files ? (files.file as Upload | undefined) ?? null : null;
  let nw: FilePlan["new"] = null;
  if (f !== null && pyStrip(f.filename ?? "")) {
    const have = Array.isArray(item.files) ? item.files.length : 0;
    if (have - (remove !== null ? 1 : 0) >= EVIDENCE_MAX_FILES) throw new Refuse(EVIDENCE_FULL_WORDS);
    const [name, ext, data] = deps.readUpload(f);
    nw = [name, ext, data, deps.screenEvidence(name, ext, data)];
  }
  return { new: nw, remove };
}
const fileWork = (fp: FilePlan): boolean => fp.new !== null || fp.remove !== null;
const NO_FILES = (): FileResult => ({ drop: [], new_rel: null });

// ---- writers ----

/** parts_month_figure: the figure a KPI with parts keeps on its own month row: the scored parts' month figures added up for a sum or point gain; else
 * the share it is scored on (its year to date). null while a part is missing. */
export function partsMonthFigure(view: Dict): number | null {
  const fig = view.parts_fig as Dict | null | undefined;
  if (!truthy(fig) || truthy(view.missing) || view.ytd === null || view.ytd === undefined) return null;
  if (fig!.kind === "sum" || fig!.rule === "point_gain") {
    const mv = (fig!.parts as Dict[]).filter((x) => x.role === "scored" && x.month_plan !== null && x.month_plan !== undefined).map((x) => x.month_actual);
    return mv.length && !mv.some((x) => x === null || x === undefined) ? pySum(mv as number[]) : null;
  }
  return view.ytd as number;
}

/** _write_parts: THE writer of a part's month figure: the KPI's own month row first (made 'open'; refused when sent or approved), then each part's row. */
function writeParts(store: CheckinSaveStore, k: Row, month: number, partsIn: Map<number, number | null>): void {
  store.ensureKpiMonth(k.id, month);
  const st = store.kpiMonthHead(k.id, month)!.status;
  if (st !== "open" && st !== "sent_back") throw new Refuse(`KPI ${pyStr(k.number)} has been sent, so it is locked.`);
  for (const [pid, v] of partsIn) store.upsertPartFigure(pid, month, v);
}

function writeKpiCols(store: CheckinSaveStore, k: Row, month: number, row: Row | null, cols: Dict, u: User): void {
  let partsIn: Map<number, number | null> | null = null;
  if (Object.keys(cols).length && has(cols, "_parts")) {
    partsIn = cols._parts as Map<number, number | null> | null;
    delete cols._parts;
  }
  if (partsIn !== null) writeParts(store, k, month, partsIn);
  if (Object.keys(cols).length) {
    if (truthy(row)) store.updateKpiMonth(row!.id, cols);
    else if (store.upsertKpiMonth(k.id, month, cols) === 0) throw new Refuse(`KPI ${pyStr(k.number)} has been sent, so it is locked.`);
  }
  if (Object.keys(cols).length || truthy(row) || partsIn !== null) {
    const view = kpiView(store, k, month, u.id);
    store.storeKpiScore(k.id, month, view.ytd, view.rag, view.score);
    if (view.parts_fig !== null && view.parts_fig !== undefined) store.storeKpiFigure(k.id, month, partsMonthFigure(view));
  }
}

/** save_kpi: save the fields of one KPI card its form carries (the month's figure or parts, the remark, an evidence file); OneHR works the card out and
 * stores its year to date, RAG and score on the draft row. Raises Refuse (the caller rolls back). Returns {drop, new_rel}. */
export function saveKpi(store: CheckinSaveStore, deps: SaveDeps, u: User, k: Dict, month: number, form: Dict, files: Dict | null = null): FileResult {
  needOpen(k, "kpi", `KPI ${pyStr(k.number)}`);
  let cols = kpiCols(store, deps, u, k, month, form);
  const fp = filePlan(deps, k, files, form);
  let row = (k.row ?? null) as Row | null;
  const carry = isCarry(row) ? row : null;   // a carried figure: this save makes it the month's own row
  if (carry !== null) row = null;
  if (Object.keys(cols).length || fileWork(fp)) cols = carryCols(cols, carry, row, "actual");
  writeKpiCols(store, k, month, row, cols, u);
  deps.evidenceStamp(store, u, "kpi", k, month, form, carry !== null ? carry : row);
  if (!fileWork(fp)) return NO_FILES();
  // a file needs its month row: made here when the card has none yet; a row sent or approved since this card was read is locked
  store.ensureKpiMonth(k.id, month);
  const mrow = store.kpiMonthHead(k.id, month)!;
  if (mrow.status !== "open" && mrow.status !== "sent_back") throw new Refuse(`KPI ${pyStr(k.number)} has been sent, so it is locked.`);
  const res = deps.applyFiles(store, "kpi", mrow.id, fp, k.id, month, u.id, "k");
  store.touchKpiMonth(mrow.id);
  return res;
}

/** save_ap: save an action plan's update for the month (% done or figure, note, evidence files); its status is worked out and written with them. */
export function saveAp(store: CheckinSaveStore, deps: SaveDeps, u: User, ap: Dict, month: number, form: Dict, files: Dict | null = null): FileResult {
  if (!truthy(ap.number) && !has(ap, "name")) throw new PyError("KeyError", "'name'");
  const label = pyStr(truthy(ap.number) ? ap.number : ap.name);
  needOpen(ap, "ap", `action plan ${label}`);
  let cols = apCols(deps, form, ap);
  const fp = filePlan(deps, ap, files, form);
  let row = (ap.row ?? null) as Row | null;
  const carry = isCarry(row) ? row : null;
  if (carry !== null) row = null;
  if (!Object.keys(cols).length && !fileWork(fp)) return NO_FILES();
  cols = carryCols(cols, carry, row, apField(ap));
  const mend = monthStartEnd(getPeriod(store, planFy(store, ap.plan_id), month))[1];
  const status = apStatusOf(ap, has(cols, "pct_done") ? cols.pct_done : col(row, "pct_done"), mend);   // worked out on every save, never typed
  cols.status = status;
  cols.months_late = apMonthsLate(ap, status, mend);
  if (truthy(row)) store.updateApUpdate(row!.id, cols);
  else if (store.upsertApUpdate(ap.id, month, cols) === 0) throw new Refuse(`Action plan ${label} has been sent, so it is locked.`);
  deps.evidenceStamp(store, u, "ap", ap, month, form, carry !== null ? carry : row);
  if (!fileWork(fp)) return NO_FILES();
  return deps.applyFiles(store, "ap", store.apUpdateId(ap.id, month)!.id, fp, ap.id, month, u.id, "");
}

/** save_ind: save an indicator's reading for the month (OneHR works out whether the trigger fired). Raises Refuse (the caller rolls back). */
export function saveInd(store: CheckinSaveStore, deps: SaveDeps, _u: User, ind: Dict, month: number, form: Dict): null {
  if (!(deps.monthlyIndicators ?? MONTHLY_INDICATORS)) throw new Refuse("Leading indicators are not reported month by month.");
  needOpen(ind, "ind", `indicator "${pyStr(ind.name)}"`);
  const row = (ind.row ?? null) as Row | null;
  const cols = indCols(deps, ind, form);
  if (truthy(row)) store.updateReading(row!.id, cols);
  else if (store.upsertReading(ind.id, month, cols) === 0) throw new Refuse(`Indicator "${pyStr(ind.name)}" has been sent, so it is locked.`);
  return null;
}

/** typed_check: what one row would still need if the values typed in its boxes were saved. WRITES NOTHING: the save's own validators, over the row as saved. */
export function typedCheck(store: CheckinSaveStore, deps: SaveDeps, u: User, kind: string, item: Dict, month: number, form: Dict, viewer: Viewer): Dict {
  const row = item.row;
  if (kind === "kpi") {
    const cols = kpiCols(store, deps, u, item, month, form);
    const over: Dict = { actual: col(row, "actual"), explanation: col(row, "explanation"), ...cols };
    const partsIn = cols._parts as Map<number, number | null> | undefined;
    const view = kpiView(store, item, month, viewer, over.actual, partsIn !== undefined && partsIn !== null ? partsDict(partsIn) : null);
    return { cols, row: over, pairs: kpiNeeds(item, over, view), view };
  }
  if (kind === "ap") {
    const cols = apCols(deps, form, item);
    const over: Dict = { pct_done: col(row, "pct_done"), note: col(row, "note"), actual: col(row, "actual"), ...cols };
    over.status = apStatus(item, over);
    return { cols, row: over, pairs: apNeeds(item, over), view: null };
  }
  const cols = indCols(deps, item, form);
  const over: Dict = { reading: col(row, "reading"), trigger_fired: col(row, "trigger_fired"), response_taken: col(row, "response_taken"), ...cols };
  if (!truthy(row) && over.reading === null && !truthy(over.response_taken)) return { cols, row: null, pairs: indNeeds(item, null), view: null };
  return { cols, row: over, pairs: indNeeds(item, over), view: null };
}

export { Confirm };
