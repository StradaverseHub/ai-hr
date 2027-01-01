// Mid-Year slice 9b: the three leader agents' system prompts, ported from OneHR at cc994df2.
//   `_dept_review_system`       app.py 102879-102961  (the HOD's Department Review chat; performance and potential)
//   `_pm_calib_assist_system`   app.py 103017-103118  (the BU CEO / calibrator chat; tier `hod` hands over to the above)
//   `_gh_agent_system`          app.py 196292-196335  (the Grade H agent: HOD stage or BU CEO Talent Box)
//   `_late_agent_note`          app.py 85076          (more time Group People gave the leader)
//   `_calib_tbox_prompt_note`   app.py 103003         (a named calibrator's third step, the Talent Box)
//   `_calib_multi_bu_prompt`    app.py 21493          (a calibration group across business units)
//   `pm_band_distribution` 44901, `pm_calibration_target_gaps` 45194, `_calib_over_framework` 21528 (pure arithmetic, ported)
// OneHR's words are NOT typed here: midyear-leader-prompt-source.json is written from app.py by
// scripts/onehr-parity/gen_midyear_leader_prompt.py (`--check` fails if stale).
//
// What is a HOOK, not ported (they read the database; each arrives as a typed fact on the input, and the caller reads them in
// ONE batched read per request, never per person):
//   `welcome_identity(u).first_name`            -> firstName
//   `_pm_calib_assist_rows` / `_pot_calib_overview` -> pmRows / potRows (one row a person, already joined with the evidence count)
//   `_hod_review_closed`, `ov["closed"]`         -> closed (the sentence that says why the stage is closed, or null)
//   `cycle_is_mid_year`                          -> cycleIsMidYear
//   `_late_note_for(...)["until"]`               -> lateUntil (the time in words, or null)
//   `_dept_review_reedit` (via the reedit note)  -> reedit
//   `ctx["session"]["locked_at"]`                -> sessionLocked
//   `pm_curve_for_scope`                         -> curve {label, dist}
//   `calib_tolerance`                            -> tol (the allowance, already counting a group across units)
//   `curve_pass_for`                             -> curvePass
//   `_bu_group_prompt_note`                      -> groupNote (the finished sentence, or null; BU CEO tier only)
//   `calib_tbox_classic`                         -> tboxClassic
//   `calib_scope_units`, `get_calib_rule`        -> multiUnits, multiMode, cgCap
//   Grade H: `v` (the page's view: curve words, counts, signed state) and `onp` (the person on screen) are facts on GhInput.
//
// Privacy by construction (OneHR: past talent status is never on a page, the page never computes the Total KPI score): the input
// types have no talent-status or KPI-score field, and every roster object is built by copying named fields, so a stray field on
// the caller's row cannot reach the prompt. The BU / BG CEO's `past_talent` tool line is words only (no status data).
import { AGENT_SCOPE_GUARD, LIST_REPLY_RULE } from './midyear-agent-text';
import { POT_DEFAULT_BAND, PM_BAND_ORDER } from './midyear-hod-review-model';
import { jsonDumps, pyFmt } from './midyear-journey-prompt';
import source from './midyear-leader-prompt-source.json';

const T = source.text as Record<string, string>;
const PM_LABEL_NAMES = source.pmLabelNames as Record<string, string>;
const GH_FIT_AXIS_NAME = source.ghFitAxisName as Record<string, string>;
const PAST_TALENT_TIERS: readonly string[] = ['buceo', 'bgceo'];

/** A value OneHR prints as it came from the database (a flag may be 0 / 1 or True / False). */
export type Raw = boolean | number | string | null;

/** `%d` templates: every `%d` is a whole number here, so format as `%s`. */
function fmtD(template: string, ...args: unknown[]): string {
  return pyFmt(template.replace(/%d/g, '%s'), ...args);
}

/** Python `round()` of a float: halves go to the even neighbour. */
function pyRound(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

// ---------------------------------------------------------------------------------------------------------------------
// Shared small pieces

/** `_late_agent_note` (app.py 85076): '' when the leader holds no extra time. */
export function lateAgentNote(lateUntil: string | null | undefined): string {
  return lateUntil ? pyFmt(T.lateNote, lateUntil) : '';
}

/** `_calib_tbox_prompt_note` (app.py 103003): only a BU CEO tier whose calibrator is on the Talent Box step; the axis is
 *  always "performance" for the calibration agent, so the next step is Potential. */
export function calibTboxPromptNote(tier: string, tboxClassic: boolean): string {
  if (tier !== 'buceo' || !tboxClassic) return '';
  return pyFmt(T.tboxStep, T.tboxNextPotential, T.tboxNextPotential);
}

/** `_calib_multi_bu_prompt` (app.py 21493): '' unless the group sits in two or more units. */
export function calibMultiBuPrompt(units: number, mode: string, cgCap: number): string {
  if (units < 2) return '';
  const per = mode === 'size' ? T.multiPerSize : T.multiPerOther;
  return fmtD(T.multiNote, units, per, cgCap);
}

/** `pm_band_distribution` (app.py 44901). */
export function pmBandDistribution(rows: ReadonlyArray<{ currentBand: string | null }>): Record<string, number> {
  const dist: Record<string, number> = {};
  for (const b of PM_BAND_ORDER) dist[b] = 0;
  for (const r of rows) if (r.currentBand) dist[r.currentBand] += 1;
  return dist;
}

/** `pm_calibration_target_gaps` (app.py 45194). */
export function pmCalibrationTargetGaps(dist: Record<string, number>, target: Record<string, number>): Record<string, number> {
  const total = PM_BAND_ORDER.reduce((s, b) => s + dist[b], 0);
  const out: Record<string, number> = {};
  for (const b of PM_BAND_ORDER) out[b] = (total ? pyRound((target[b] / 100) * total) : 0) - dist[b];
  return out;
}

/** `_calib_over_framework` (app.py 21528): the bands outside tolerance, in band order. */
export function calibOverFramework(gaps: Record<string, number>, tol: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const b of PM_BAND_ORDER) if (Math.abs(gaps[b]) > tol) out[b] = gaps[b];
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Department Review (the HOD)

export interface DeptPmRow {
  name: string;
  currentBand: string | null;
  incomingBand: string | null;
  adjusted: boolean | number;
  cameIn?: string | null;
  lateNow?: string | null;
  finalised: Raw;
  nWhy: number;
}

export interface DeptPotRow {
  name: string;
  bandDefault: boolean | number | null;
  currentBand: string | null;
  incomingBand: string | null;
  adjusted: boolean | number;
  cameIn?: string | null;
  lateNow?: string | null;
  score: number | null;
  scoreMax: number | null;
  /** `r.get("pot_final", True)`: undefined means final. */
  potFinal?: boolean | number | null;
  valid: Raw;
  compStatus?: string | null;
  basis?: string | null;
  defaultBand?: string | null;
  newly?: boolean | number | null;
}

interface DeptBase {
  journey: boolean;
  firstName: string | null;
  scopeLabel: string;
  closed: string | null;
  cycleIsMidYear: boolean;
  lateUntil: string | null;
  reedit: boolean;
  sessionLocked: boolean;
}
export type DeptInput =
  | (DeptBase & { axis: 'pm'; rows: DeptPmRow[] })
  | (DeptBase & { axis: 'pot'; rows: DeptPotRow[] });

function deptChanged(r: { adjusted: boolean | number; currentBand: string | null; cameIn?: string | null; incomingBand: string | null }): boolean {
  return Boolean(r.adjusted) && r.currentBand !== (r.cameIn || r.incomingBand);
}

/** `_dept_review_system` (app.py 102879-102961). */
export function deptReviewSystem(i: DeptInput): string {
  const who = i.firstName || 'there';
  let roster: ReturnType<typeof pmRoster> | ReturnType<typeof potRoster>;
  let kind: string;
  let bands: string;
  let move: string;
  if (i.axis === 'pm') {
    roster = pmRoster(i.rows);
    kind = T.deptKindPm;
    bands = T.deptBandsPm;
    move = T.deptMovePm;
  } else {
    roster = potRoster(i.rows);
    kind = T.deptKindPot;
    bands = T.deptBandsPot;
    move = T.deptMovePot;
  }
  const parts: string[] = [
    pyFmt(T.deptIntro, who, kind, i.scopeLabel),
    pyFmt(T.deptVoice, bands),
    pyFmt(T.deptStage, kind.toUpperCase(), i.scopeLabel),
    source.deptRules + (i.cycleIsMidYear ? source.deptMy : ''),
    T.deptRosterHead + (i.axis !== 'pm' ? T.deptPotClause : '') + T.deptRosterEnd + jsonDumps(roster),
    T.deptTools + move + T.deptToolsRecord,
    T.deptFinish,
    source.readRemarksRule,
  ];
  if (kind === T.deptKindPot) parts.push(T.deptAnon);
  const ln = !i.closed ? lateAgentNote(i.lateUntil) : '';
  if (ln) parts.push(ln);
  if (i.reedit) parts.push(source.deptReeditNote);
  if (i.closed) parts.push(T.deptNotePre + i.closed + T.deptNotePost);
  else if (i.sessionLocked) parts.push(T.deptSubmitted);
  if (i.journey) return parts.slice(2).join('\n\n');
  parts.push(LIST_REPLY_RULE);
  parts.push(AGENT_SCOPE_GUARD);
  return parts.join('\n\n');
}

function pmRoster(rows: DeptPmRow[]) {
  return rows.map((r) => ({
    name: r.name,
    band: r.currentBand,
    came_in_as: r.incomingBand,
    changed: deptChanged(r),
    lm_band_arrived_after_you_set_it: r.lateNow ?? null,
    finalised: r.finalised,
    cited_evidence: r.nWhy,
  }));
}

function potRoster(rows: DeptPotRow[]) {
  return rows.map((r) => ({
    name: r.name,
    band: r.bandDefault ? null : r.currentBand,
    came_in_as: r.incomingBand,
    changed: deptChanged(r),
    lm_band_arrived_after_you_set_it: r.lateNow ?? null,
    potential_score: (r.potFinal === undefined ? true : r.potFinal) ? r.score : null,
    out_of: r.scoreMax,
    enough_feedback: r.valid,
    competency_approved: r.compStatus === 'reviewed',
    includes_competency: r.basis === 'combined',
    not_finalised_low_by_default: Boolean(r.bandDefault),
    default_band_if_not_finalised: r.defaultBand || POT_DEFAULT_BAND,
    newly_confirmed: Boolean(r.newly),
  }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Calibration assistant (BU CEO / calibrator)

export interface CalibRow {
  name: string;
  currentBand: string | null;
  incomingBand: string | null;
  adjusted: Raw;
  nWhy: number;
  whyFlag: Raw;
  finalised: Raw;
}

export interface CalibInput {
  journey: boolean;
  /** `hod` hands over to the department review, which then needs `dept`. */
  tier: string;
  dept?: DeptInput | null;
  firstName: string | null;
  scopeLabel: string;
  rows: CalibRow[];
  curve: { label: string; dist: Record<string, number> };
  tol: number;
  curvePass: boolean;
  multiUnits: number;
  multiMode: string;
  cgCap: number;
  sessionLocked: boolean;
  groupNote: string | null;
  tboxClassic: boolean;
  lateUntil: string | null;
}

/** `_pm_calib_assist_system` (app.py 103017-103118). */
export function pmCalibAssistSystem(i: CalibInput): string {
  if (i.tier === 'hod') {
    if (!i.dept) throw new Error('tier hod needs the department review facts (dept)');
    return deptReviewSystem({ ...i.dept, journey: i.journey } as DeptInput);
  }
  const who = i.firstName || 'there';
  const dist = pmBandDistribution(i.rows);
  const gaps = pmCalibrationTargetGaps(dist, i.curve.dist);
  const breaches = calibOverFramework(gaps, i.tol);
  const roster = i.rows.map((r) => ({
    name: r.name,
    band: r.currentBand,
    inherited: r.incomingBand,
    moved: r.adjusted,
    cited: r.nWhy,
    flag: r.whyFlag,
    finalised: r.finalised,
  }));
  const tierWord = T.calTierWord;
  const framework: Record<string, { have: number; target_pct: number; gap: number }> = {};
  for (const b of PM_BAND_ORDER) framework[PM_LABEL_NAMES[b]] = { have: dist[b], target_pct: i.curve.dist[b], gap: gaps[b] };
  const breachWords: Record<string, number> = {};
  for (const [b, g] of Object.entries(breaches)) breachWords[PM_LABEL_NAMES[b]] = g;
  const hasBreach = Object.keys(breaches).length > 0;
  const parts: string[] = [
    pyFmt(T.calIntro, who, tierWord, i.scopeLabel),
    T.calVoice,
    fmtD(T.calFramework, tierWord, i.curve.label, i.tol, i.tol === 1 ? T.calPerson : T.calPeople, jsonDumps(framework)),
    hasBreach
      ? pyFmt(T.calBreach, jsonDumps(breachWords)) + (i.tier === 'buceo' && i.curvePass ? T.calSpecial : '')
      : T.calWithin,
    T.calRoster + jsonDumps(roster),
    T.calHelp,
    T.calTools,
    source.moveAskRule,
    source.readRemarksRule,
    T.calPinned,
    T.calCurveFirst,
    T.calFinish + calibMultiBuPrompt(i.multiUnits, i.multiMode, i.cgCap),
  ];
  if (i.sessionLocked) parts.push(T.calLocked);
  // `_bu_group_prompt_note` is the BU CEO tier's own sentence; the caller returns null for any other tier.
  if (i.groupNote) parts.push(i.groupNote);
  const tn = calibTboxPromptNote(i.tier, i.tboxClassic);
  if (tn) parts.push(tn);
  if (PAST_TALENT_TIERS.includes(i.tier)) parts.push(T.calPastTalent + source.pastTalentBrief);
  const ln = i.tier === 'buceo' ? lateAgentNote(i.lateUntil) : '';
  if (ln) parts.push(ln);
  if (i.journey) return parts.slice(2).join('\n\n');
  parts.push(LIST_REPLY_RULE);
  parts.push(AGENT_SCOPE_GUARD);
  return parts.join('\n\n');
}

// ---------------------------------------------------------------------------------------------------------------------
// Grade H agent

export interface GhHodView {
  axis: 'pot' | 'perf';
  unitName: string;
  nSub: number;
  cur: { reviewed: number; n: number; signed: boolean | number };
  nNeed: number;
  offCurve: boolean | number;
  curveWords: string;
}
export interface GhBuView {
  unitName: string;
  total: number;
  state: { signed: boolean | number };
}
export type GhInput =
  | { kind: 'hod'; v: GhHodView }
  | { kind: 'buceo'; v: GhBuView; onp?: { name: string; id: number } | null };

/** `_gh_agent_system` (app.py 196292-196335). */
export function ghAgentSystem(i: GhInput): string {
  let who: string;
  let tools: string;
  let state: string;
  if (i.kind === 'hod') {
    const v = i.v;
    who = fmtD(T.ghHodWho, GH_FIT_AXIS_NAME[v.axis].toLowerCase(), v.unitName, v.nSub);
    tools = T.ghHodTools;
    state = fmtD(
      T.ghHodState,
      v.cur.reviewed,
      v.cur.n,
      v.cur.signed
        ? T.ghSubmitted
        : fmtD(T.ghNotSubmitted, v.nNeed, v.offCurve ? T.ghOff + v.curveWords + '.' : T.ghFits),
    );
  } else {
    const v = i.v;
    who = fmtD(T.ghBuWho, v.unitName, v.total);
    tools = T.ghBuTools;
    state = v.state.signed ? T.ghSigned : T.ghNotSigned;
    if (i.onp) state += fmtD(T.ghOnp, i.onp.name, i.onp.id, i.onp.id);
  }
  return [who, T.ghNow + state, T.ghTools + tools, T.ghRules, LIST_REPLY_RULE, AGENT_SCOPE_GUARD].join('\n\n');
}
