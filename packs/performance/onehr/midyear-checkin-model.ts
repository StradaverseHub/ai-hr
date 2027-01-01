// Mid-Year slice 1: the KPI check-in's gates, ported from OneHR app.py at cc994df2. Pure functions over one person's
// snapshot of the active cycle (their own lines in PM_LINE_ORDER_W, app.py 40265; read in ONE query by the caller).
// Who may enter, save and submit a Mid-Year / Year-End figure, and when:
//   - the cycle half (cycle_row_is_mid_year 43320 / cycle_row_is_early_year 43338; half 0 is falsy, so it is tested
//     as a number, never as a truthy value);
//   - the open window (window_state 17074, window_closed 17089 for cell "pm_results");
//   - after the deadline it is read only (window_closed refuses every write);
//   - a submitted check-in is final (pm_review_locked 31669, pm_locked_line_refusal 31753): only a line Group People
//     added after the person submitted is open. The admin Reopen writer is NOT ported; its pass is an input here.
// Figure validation (_agent_figure 66342, _rating_line_error 80919), the AE / OU supporting-FILE gate before submit
// (_review_kpis_needing_file 65389, _review_submit_blockers 66664). The Total KPI score is never computed here: a
// line's score label comes in from the scorer (pm_score_targets, ported elsewhere) and is only read.
// Known differences, kept out of the cases: Python's `\s` and str.split() are Unicode-wide (\x1c-\x1f too), JS's
// `\s` adds U+FEFF; str.isdigit() takes non-ASCII digits; the demo-account bypass of _review_line_editable
// (is_demo_account) is not ported (no demo accounts in ai-hr).

import { pyFloat, pyTruthy } from './source-rules';
import { kpiUnitNormalise } from './kpi-unit-model';

export type CheckInResult = {
  actual_value: number | null;
  draft: number | null;
  admin_filled: number | null;
  submitted_at: string | null;
  note: string | null;
};
export type CheckInLine = {
  id: number;
  kpi_name: string | null;
  unit: string | null;
  rate1: number | string | null;
  rate2: number | string | null;
  rate3: number | string | null;
  rate4: number | string | null;
  rate5: number | string | null;
  status: string | null;
  created_at: string | null;
  /** The scorer's band for this line (pm_score_targets / own_view_targets); read, never worked out here. */
  score_label: string | null;
  result: CheckInResult | null;
};
export type CheckInEvidence = {
  kind: string;
  links: { target_kind: string; target_ref: string | null }[];
  attachments: { removed_at: string | null }[];
};
/** window_dates' raw strings for the cell, the clock (_now_myt) and the personal passes (quick_start_pass,
 * _reopen_pass, _late_pass, _added_pass), each worked out by its own port. */
export type CheckInWindow = {
  cell: string;
  opens: string | null;
  closes: string | null;
  now: string;
  opensByDate: boolean;
  quickStartPass: boolean;
  reopenPass: boolean;
  latePass: boolean;
  addedPass: boolean;
};
export type CheckInWorld = {
  lines: CheckInLine[];
  /** pm_bu_level_names: the BU-level KPI names (lower case, single-spaced) Group People fills. */
  buLevelNames: readonly string[];
  /** pm_review_session.locked_at, or null for no row. */
  sessionLockedAt: string | null;
  /** The person's own evidence (pm_evidence.author_id = them). */
  evidence: CheckInEvidence[];
  /** pm_overall_remarks.remark for this cycle, or null. */
  overallRemark: string | null;
  /** cycle_module_on("evidence"). */
  evidenceOn: boolean;
  /** _review_unified_on(u) (app.py 77685). */
  unified: boolean;
  /** kpis_bu_only(db, u, cid) (app.py 61669). */
  buOnly: boolean;
  window: CheckInWindow;
};
export type GateResult = { ok: boolean; error: string | null };
export type ConfirmResult = GateResult & { promoted: number[]; lockedAfter: boolean };

// ---- the cycle half ------------------------------------------------------------------------------------------------

/** Python int() for the values a cycles.half cell can hold. Throws 'TypeError' / 'ValueError' where Python raises. */
export function pyInt(v: unknown): number {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(Number.isNaN(v) ? 'ValueError' : 'OverflowError');
    return Math.trunc(v);
  }
  if (typeof v === 'string') {
    const s = v.trim();
    if (!/^[+-]?\d(?:_?\d)*$/.test(s)) throw new Error('ValueError');
    return Number(s.replaceAll('_', ''));
  }
  throw new Error('TypeError');
}
const intOr = (v: unknown): number | null => {
  try {
    return pyInt(v);
  } catch (e) {
    if ((e as Error).message === 'OverflowError') throw e;
    return null;
  }
};
export type CycleRow = { half?: unknown; kind?: string | null } | null;
/** cycle_row_is_mid_year (app.py 43320): half is a whole 1. */
export function isMidYear(c: CycleRow): boolean {
  const h = c ? c.half : null;
  if (h === null || h === undefined) return false;
  return intOr(h) === 1;
}
/** cycle_row_is_early_year (app.py 43338): kind 'early_year', or half 0 (0 is falsy: compared as a number). */
export function isEarlyYear(c: CycleRow): boolean {
  if (!c || Object.keys(c).length === 0) return false;
  if ((c.kind || '') === 'early_year') return true;
  const h = c.half;
  if (h === null || h === undefined || pyStr(h).trim() === '') return false;
  return intOr(h) === 0;
}
const pyStr = (v: unknown): string => (typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v));

// ---- the window ----------------------------------------------------------------------------------------------------

/** WINDOW_CELLS' sentence subjects (app.py 16990, _WINDOW_SUBJECT 17022), the cells this slice reads. */
export const WINDOW_SUBJECT: Readonly<Record<string, string>> = {
  pm_results: 'The results check-in',
  pm_approve: 'Results approval',
  tc_self: 'The competency self-assessment',
};
type When = { y: number; mo: number; d: number; h: number; mi: number; s: number };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const RE_DATE = '(\\d{4})-(1[0-2]|0[1-9]|[1-9])-(3[01]|[12]\\d|0[1-9]|[1-9]| [1-9])';
const RE_HM = ' (2[0-3]|[01]\\d|\\d):([0-5]\\d|\\d)';
const RE_FORMATS = [new RegExp(`^${RE_DATE}${RE_HM}:(6[01]|[0-5]\\d|\\d)$`), new RegExp(`^${RE_DATE}${RE_HM}$`),
  new RegExp(`^${RE_DATE}$`)];
/** _parse_when (app.py 18488): strptime with '%Y-%m-%d %H:%M:%S', then '%Y-%m-%d %H:%M', then '%Y-%m-%d'; every
 * 'T' read as a space; an impossible calendar date fails that format. */
export function parseWhen(raw: string | null | undefined): When | null {
  if (!raw) return null;
  const s = String(raw).trim().replaceAll('T', ' ');
  for (const re of RE_FORMATS) {
    const m = re.exec(s);
    if (!m) continue;
    const [y, mo, d, h, mi, sec] = [1, 2, 3, 4, 5, 6].map((i) => Number((m[i] ?? '0').trim()));
    const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    if (y < 1 || d > dim || sec > 59) continue;
    return { y, mo, d, h, mi, s: sec };
  }
  return null;
}
const key = (w: When) => [w.y, w.mo, w.d, w.h, w.mi, w.s].reduce((a, n, i) => a * (i === 0 ? 1 : i < 3 ? 100 : 100) + n, 0);
const p2 = (n: number) => String(n).padStart(2, '0');
/** _when_disp (app.py 18520): '29 Jun 2026, 09:00', or ''. */
export function whenDisp(raw: string | null | undefined): string {
  const w = parseWhen(raw);
  return w ? `${p2(w.d)} ${MON[w.mo - 1]} ${w.y}, ${p2(w.h)}:${p2(w.mi)}` : '';
}
/** _myt (app.py 9068): a stored UTC time shown in Malaysia (+8h) as 'YYYY-MM-DD HH:MM'; a date alone, or anything that does
 * not parse, passes through. */
export function myt(ts: string): string;
export function myt(ts: string | null | undefined): string | null | undefined;
export function myt(ts: string | null | undefined): string | null | undefined {
  const w = parseWhen(ts);
  if (!ts || !w || RE_FORMATS[2].test(ts.trim())) return ts;
  return new Date(Date.UTC(w.y, w.mo - 1, w.d, w.h + 8, w.mi)).toISOString().slice(0, 16).replace('T', ' ');
}
/** window_state (app.py 17074). */
export function windowState(w: CheckInWindow): 'not_open' | 'open' | 'closed' {
  const now = parseWhen(w.now);
  if (!now) throw new Error('TypeError');
  const o = parseWhen(w.opens), c = parseWhen(w.closes);
  if (o && key(now) < key(o)) return 'not_open';
  if (c && key(now) > key(c)) return 'closed';
  if (!o && w.opensByDate) return 'not_open';
  return 'open';
}
/** window_closed (app.py 17089) with allow_added=True, the default every check-in writer here uses: null while the
 * person may write, else why. KPI setting's Early Year branch belongs to the setting slice and is not ported. */
export function windowClosed(w: CheckInWindow): string | null {
  const subject = WINDOW_SUBJECT[w.cell];
  if (subject === undefined) return null;
  const st = windowState(w);
  if (st === 'open') return null;
  if (st === 'not_open' && w.quickStartPass) return null;
  if (st === 'closed' && w.reopenPass) return null;
  if (st === 'closed' && w.latePass) return null;
  if (st === 'closed' && w.addedPass) return null;
  if (st === 'not_open' && !parseWhen(w.opens)) return `${subject} isn't open yet.`;
  return `${subject} ${st === 'not_open' ? 'opens' : 'closed'} on ${whenDisp(st === 'not_open' ? w.opens : w.closes)}.`;
}

// ---- the figure ----------------------------------------------------------------------------------------------------

/** _agent_figure (app.py 66342): commas and whitespace go; ONE trailing % goes on a % line (or pct_ok); anything else
 * that is not a finite number is refused with the words the tool gets back. */
export function checkInFigure(raw: unknown, unit: string | null = null, arg = 'actual_value', pctOk = false):
  [number | null, string | null] {
  let s = (raw === null || raw === undefined ? '' : pyStr(raw)).replace(/[\s,]/gu, '');
  if (s.endsWith('%') && (pctOk || kpiUnitNormalise(unit) === '%')) s = s.slice(0, -1);
  let v: number | null;
  try {
    v = pyFloat(s);
  } catch {
    v = null;
  }
  if (v === null || !Number.isFinite(v)) {
    return [null, `${arg} must be a bare number in this line's unit${unit ? ` (${unit})` : ''}, e.g. 41, not '41%' or `
      + `'RM 13.4 mil'. Work out that number and call the tool again yourself; do not ask them to type it in the table.`];
  }
  return [v, null];
}

export const RATING_LINE_PICK_MSG = "Pick a rating from 1 to 5 (the KPI's wording says what each means).";
/** kpi_is_rating_line (app.py 80899): Rate 1-5 are exactly 1..5 and the unit normalises to "Rating". */
export function isRatingLine(t: Pick<CheckInLine, 'rate1' | 'rate2' | 'rate3' | 'rate4' | 'rate5' | 'unit'>): boolean {
  const rates = [t.rate1, t.rate2, t.rate3, t.rate4, t.rate5];
  if (rates.some((r) => r === null || r === undefined || r === '')) return false;
  try {
    const f = rates.map((r) => (typeof r === 'number' ? r : pyFloat(String(r))));
    if (f.some((x, i) => x !== i + 1)) return false;
  } catch {
    return false;
  }
  return (kpiUnitNormalise(t.unit) || '').toLowerCase() === 'rating';
}
/** _rating_line_error (app.py 80919): a rating line takes a whole 1 to 5 only. */
export function ratingLineError(t: Parameters<typeof isRatingLine>[0], val: number | null): string | null {
  if (val === null || !isRatingLine(t)) return null;
  if (!Number.isFinite(val) || val !== Math.trunc(val) || !(val >= 1 && val <= 5)) return RATING_LINE_PICK_MSG;
  return null;
}

// ---- who may key a line --------------------------------------------------------------------------------------------

/** The BU-level test every reader uses: " ".join(name.lower().split()) in pm_bu_level_names. */
export function isBuLevel(w: Pick<CheckInWorld, 'buLevelNames'>, t: Pick<CheckInLine, 'kpi_name'>): boolean {
  return w.buLevelNames.includes((t.kpi_name || '').toLowerCase().split(/\s+/u).filter(Boolean).join(' '));
}
/** pm_result_entry_open (app.py 40411): the line's KPI setting is approved (no status = approved). */
export function resultEntryOpen(t: Pick<CheckInLine, 'status'>): boolean {
  return (t.status || 'approved') === 'approved';
}
/** pm_can_self_edit (app.py 40434): entry open and no result yet, or a draft one. */
export function canSelfEdit(t: Pick<CheckInLine, 'status' | 'result'>): boolean {
  if (!resultEntryOpen(t)) return false;
  return t.result === null || pyTruthy(t.result.draft);
}
/** _review_line_editable (app.py 65465), without the demo-account bypass. */
export function lineEditable(t: CheckInLine, buLevel: boolean): boolean {
  if (buLevel) return false;
  return canSelfEdit(t) && resultEntryOpen(t);
}

// ---- a submitted check-in is final -------------------------------------------------------------------------------

const ownRows = (w: CheckInWorld) =>
  w.lines.flatMap((t) => (t.result && (t.result.admin_filled ?? 0) === 0 ? [t.result] : []));
/** pm_review_locked (app.py 31669): a session lock, or (older check-ins) every own non-admin result submitted. */
export function reviewLocked(w: CheckInWorld): boolean {
  if (pyTruthy(w.sessionLockedAt)) return true;
  const rows = ownRows(w);
  const drafts = rows.map((r) => r.draft).filter((d): d is number => d !== null);
  const maxd = drafts.length ? Math.max(...drafts) : 1;
  return rows.length > 0 && maxd === 0;
}
/** pm_lock_time (app.py 31700): the session's locked_at, else the last own submitted_at, else ''. */
export function lockTime(w: CheckInWorld): string {
  if (pyTruthy(w.sessionLockedAt)) return w.sessionLockedAt as string;
  const ts = ownRows(w).map((r) => r.submitted_at).filter((s): s is string => s !== null);
  const m = ts.length ? ts.reduce((a, b) => (b > a ? b : a)) : null;
  return m || '';
}
/** _pm_line_added_open (app.py 31711). */
export function lineAddedOpen(t: CheckInLine, buLevel: boolean, lockedAt: string): boolean {
  return !buLevel && (t.created_at || '') > (lockedAt || '') && canSelfEdit(t);
}
/** pm_added_open_ids (app.py 31736 over pm_added_open_lines 31718): [] unless the check-in is locked. */
export function addedOpenIds(w: CheckInWorld): number[] {
  if (!reviewLocked(w)) return [];
  const lt = lockTime(w);
  return w.lines.filter((t) => lineAddedOpen(t, isBuLevel(w, t), lt)).map((t) => t.id);
}
export const PM_LOCKED_SAYS = "Your check-in is submitted, so this can't be changed. Only a KPI that Group People added "
  + 'after you submitted is open for you.';
/** pm_locked_line_refusal (app.py 31753): kpiId null is a write that belongs to no line (refused once locked). */
export function lockedLineRefusal(w: CheckInWorld, kpiId: number | null): string | null {
  if (!reviewLocked(w)) return null;
  if (kpiId !== null && addedOpenIds(w).includes(kpiId)) return null;
  return PM_LOCKED_SAYS;
}

// ---- recording one figure ------------------------------------------------------------------------------------------

/** The gates of _review_record_one (app.py 66283), in its order: window, finite, own line this cycle, not BU-level,
 * not locked (or added since), editable, rating line. ok means the draft (draft=1) write may go ahead. */
export function recordGate(w: CheckInWorld, kpiId: number, val: number): GateResult {
  const win = windowClosed(w.window);
  if (win) return { ok: false, error: win };
  if (!Number.isFinite(val)) return { ok: false, error: 'not a finite number' };
  const t = w.lines.find((x) => x.id === kpiId);
  if (!t) return { ok: false, error: 'that KPI is not yours this period' };
  if (isBuLevel(w, t)) return { ok: false, error: 'Group People fills that KPI in; it is not yours to key' };
  const lk = lockedLineRefusal(w, kpiId);
  if (lk) return { ok: false, error: lk };
  if (!lineEditable(t, false)) return { ok: false, error: 'that KPI is not open for you to change' };
  const rl = ratingLineError(t, val);
  if (rl) return { ok: false, error: rl };
  return { ok: true, error: null };
}

// ---- submitting --------------------------------------------------------------------------------------------------

type Prepared = CheckInLine & { buLevel: boolean; canEdit: boolean; hasValue: boolean };
/** review_state's line preparation (app.py 32041). */
export function prepareLines(w: CheckInWorld): Prepared[] {
  return w.lines.map((t) => {
    const buLevel = isBuLevel(w, t);
    return { ...t, buLevel, canEdit: canSelfEdit(t) && !buLevel && resultEntryOpen(t),
      hasValue: !!(t.result && t.result.actual_value !== null) };
  });
}
/** _review_kpi_attachment_ids (app.py 65346): KPI ids linked from the person's own recognition evidence that still
 * carries a file (removed_at null); a ref counts only when it is all digits. */
export function attachmentIds(w: CheckInWorld): Set<number> {
  const out = new Set<number>();
  for (const e of w.evidence) {
    if (e.kind !== 'recognition' || !e.attachments.some((a) => a.removed_at === null)) continue;
    for (const l of e.links) if (l.target_kind === 'kpi' && l.target_ref && /^[0-9]+$/.test(l.target_ref)) out.add(Number(l.target_ref));
  }
  return out;
}
/** _review_hr_owned (app.py 65364): BU-level, or a result Group People filled. */
export function hrOwned(t: Prepared): boolean {
  return t.buLevel || !!(t.result && pyTruthy(t.result.admin_filled));
}
/** _review_kpis_needing_file (app.py 65389): own keyed AE / OU lines with no file, while evidence is on. */
export function kpisNeedingFile(w: CheckInWorld, lines: Prepared[]): Prepared[] {
  if (!w.evidenceOn) return [];
  const att = attachmentIds(w);
  return lines.filter((t) => !hrOwned(t) && t.hasValue && (t.score_label === 'AE' || t.score_label === 'OU') && !att.has(t.id));
}
/** _review_unkeyed (app.py 66655): own lines with no figure that block sign-off. */
export function unkeyed(mine: Prepared[]): Prepared[] {
  return mine.filter((t) => !t.hasValue && (t.canEdit || !resultEntryOpen(t)));
}
const FILE_SAYS = 'each standout (Above Expectation / Outstanding) rating needs a supporting file attached before you '
  + 'submit -- add one for: ';
const names = (ts: Prepared[]) => ts.map((t) => t.kpi_name).join(', ');
/** _review_submit_blockers (app.py 66664). */
export function submitBlockers(w: CheckInWorld, mine: Prepared[]): GateResult {
  if (w.evidenceOn) {
    const nf = kpisNeedingFile(w, mine);
    if (nf.length) return { ok: false, error: FILE_SAYS + names(nf) };
  }
  if (!(w.overallRemark || '').trim()) {
    return { ok: false, error: 'add your overall remark first -- it goes to your BG/BU CEO to defend your performance '
      + 'against the ratings you gave yourself.' };
  }
  return { ok: true, error: null };
}
export const KPI_BU_ONLY_NOTHING = "Your KPIs are business unit results that Group People fills in, so there's nothing "
  + 'to submit. You can leave an optional note for your leaders on your KPI card.';
const draftOnes = (w: CheckInWorld, ids: number[]) =>
  w.lines.filter((t) => ids.includes(t.id) && t.result && t.result.draft === 1).map((t) => t.id).sort((a, b) => a - b);
/** _review_added_check (app.py 67184) + _review_do_confirm_added: a locked check-in submits only the lines added since. */
function confirmAdded(w: CheckInWorld): ConfirmResult {
  const ids = addedOpenIds(w);
  const lines = prepareLines(w).filter((t) => ids.includes(t.id) && !t.buLevel);
  const done = (error: string | null, promoted: number[] = []): ConfirmResult =>
    ({ ok: error === null, error, promoted, lockedAfter: pyTruthy(w.sessionLockedAt) });
  const missing = lines.filter((t) => !t.hasValue);
  if (missing.length) return done('still to key: ' + names(missing));
  if (w.unified) {
    if (w.evidenceOn) {
      const nf = kpisNeedingFile(w, lines);
      if (nf.length) return done(FILE_SAYS + names(nf));
    }
  } else {
    const un = lines.filter((t) => (t.score_label === 'AE' || t.score_label === 'OU') && !(t.result?.note || '').trim());
    if (un.length) {
      return done('a strong rating needs a justification to be defensible at calibration -- add one for: ' + names(un));
    }
  }
  return done(null, draftOnes(w, lines.map((t) => t.id)));
}
/** _review_do_confirm (app.py 67139): the person's own Confirm. Every gate again; on success every draft result of
 * theirs this cycle is submitted (`promoted`) and the session locks. The model never calls it. */
export function confirmGate(w: CheckInWorld): ConfirmResult {
  const fail = (error: string): ConfirmResult => ({ ok: false, error, promoted: [], lockedAfter: pyTruthy(w.sessionLockedAt) });
  const win = windowClosed(w.window);
  if (win) return fail(win);
  if (reviewLocked(w)) return confirmAdded(w);
  if (w.buOnly) return fail(KPI_BU_ONLY_NOTHING);
  const mine = prepareLines(w).filter((t) => !t.buLevel);
  const missing = unkeyed(mine);
  if (missing.length) return fail('still to key: ' + names(missing));
  if (w.unified) {
    const b = submitBlockers(w, mine);
    if (!b.ok) return fail(b.error as string);
  }
  return { ok: true, error: null, promoted: draftOnes(w, w.lines.map((t) => t.id)), lockedAfter: true };
}
