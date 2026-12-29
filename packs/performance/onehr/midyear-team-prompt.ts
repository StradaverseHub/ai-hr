// Mid-Year slice 9a: the line manager's and the leader's TEAM chat system prompt, ported from OneHR at cc994df2, level with 1be8eeee.
// Line numbers below are cc994df2's; the words file is written from 1be8eeee.
//   `_journey_team_agent_system`  app.py 86747-86876  (every branch: department review, calibration lead, manager)
//   `_journey_team_stage_task`    app.py 86352-86559  (the current part's task text; pure text logic over typed facts)
//   `_journey_team_next_stage`    app.py 85664        (the part after this one)
//   `_team_all_done`              app.py 80315        (everyone in this part is done)
// OneHR's words are NOT typed here: midyear-team-prompt-source.json is written from app.py by
// scripts/onehr-parity/gen_midyear_team_prompt.py (`--check` fails if stale).
//
// What is a HOOK, not ported (each reads the database or is its own slice; each arrives as a typed fact on TeamPromptInput, read by
// the caller in ONE batched read per request, never per person): the part rail `_journey_team_live_stages`, the people list
// `_journey_team_reports`, their profile facts `_journey_team_profiles`, the focused person's name `_mgr_report_name`, the request's
// view `_journey_req_view`, the view's tier `_journey_view_tier`, the Talent Box scope `_journey_talent_box_scope`; and, for the stage
// task, `_talent_box_system`, `_pm_calib_assist_system` (with `_journey_calib_scope`), `_pot_calib_system` (with `_pot_calib_scope`),
// `_journey_team_pm_data`, `_journey_team_tm_data`, `_journey_team_plan_data`, `_pm_submitted_remark` and the `_idp_fit_*` fallback.
//
// Privacy by construction (OneHR: past talent status is never on a page, the page never computes the Total KPI score): the typed
// facts have no talent-status or Total-KPI-score field and every builder copies the fields it uses BY NAME, so a stray field on the
// caller's object cannot reach the prompt. The list rule and the scope guard are in every variant.
//
// Python float repr differs from JS number printing: the facts carry integers and strings (a KPI result the caller keeps as the text
// it shows), so no number is printed through a float path.
import { AGENT_SCOPE_GUARD, CALIB_OPEN_PERSON_LINE, LIST_REPLY_RULE, MGR_BEHALF_RULE, STAR_COACH } from './midyear-agent-text';
import { jsonDumps, pyFmt } from './midyear-journey-prompt';
import { pySplit, pyStrip } from './midyear-kpi-import-model';
import journeySource from './midyear-journey-prompt-source.json';
import source from './midyear-team-prompt-source.json';

const T = source.text as Record<string, string>;
const WIDGET_HERE_LINE = (journeySource as unknown as { widgetHereLine: string }).widgetHereLine;

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** Python's `json.dumps(s)` for a string (ensure_ascii=True): everything outside space..~ is `\uXXXX`, lowercase, UTF-16 units. */
export function dumpsAscii(s: string): string {
  return JSON.stringify(s).replace(/[^\x20-\x7e]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

/** Python's `x or y` for text. */
const or = (v: string | null | undefined, d: string): string => (v ? v : d);

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `_plan_day` over `_plan_target_str`: an ISO target date reads "30 Jun 2027"; words typed as a date stay whole; "" for none. */
export function planDay(v: Json | undefined): string {
  const s = pyStrip(v ? String(v) : '');
  const m = /^(\d{4})-(1[0-2]|0[1-9]|[1-9])-(3[01]|[12]\d|0[1-9]|[1-9]| [1-9])$/.exec(s);
  if (!m) return s;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const last = new Date(Date.UTC(2000, mo, 0)).getUTCDate(); // February by its own year below
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  if (y === 0 || d > (mo === 2 && !leap ? 28 : last)) return s;
  return `${d} ${MON[mo - 1]} ${m[1]}`;
}

/** Python's `str.title()` on one word: a run of CASED letters starts upper case (an uncased letter, a digit or a mark ends a run). */
function pyTitle(w: string): string {
  return w.toLowerCase().replace(/\p{Cased}+/gu, (r) => r.charAt(0).toUpperCase() + r.slice(1));
}

export interface TeamLiveStage { key: string; short: string; scope_label?: string | null }
export interface TeamReport {
  id: number | string;
  name: string;
  meta?: string | null;
  done?: boolean;
  scope_locked?: boolean;
  behalf?: boolean;
  on_behalf?: boolean;
}

/** `_journey_team_next_stage` (app.py 85664): the part after this one, in order, or null at the end. */
export function journeyTeamNextStage(live: readonly { key: string }[], activeStage: string | null): string | null {
  const keys = live.map((x) => x.key);
  const i = activeStage === null ? -1 : keys.indexOf(activeStage);
  if (i >= 0) return i + 1 < keys.length ? keys[i + 1] : null;
  return keys.length ? keys[0] : null;
}

/** `_team_all_done` (app.py 80315): a scope's lock when the report has one, else the person's own done. */
export function teamAllDone(reports: readonly TeamReport[]): boolean {
  return reports.every((r) => Boolean('scope_locked' in r ? r.scope_locked : r.done));
}

// ---- the stage task's facts (what `_journey_team_*_data` and the calibration systems hand back)
export interface PmLine {
  id: Json; kpi: Json; report_value: Json; unit: Json; report_band: Json; mod_band: Json;
  locked: Json; actionable: Json; big_move: Json; band_change: Json;
  rating_line?: boolean; nr?: { reason?: string | null } | null;
}
export interface PmData {
  lines: readonly PmLine[];
  managerRemark: string | null;
  myLocked: boolean;
  remarkRequired: boolean;
  overallSelfBand: string | null;
  overallModBand: string | null;
  aiSummary: string | null;
  submittedRemark: string | null; // `_pm_submitted_remark(db, report_id)`
  /** How many of this person's KPIs the viewer approves when another approver holds the rest; 0 = all of them. Their figures
   *  are then "Your KPI", never the person's Overall. */
  ownKpis: number;
}
export interface TmItem { id: Json; title: Json; report_answer_label: Json; mod_answer_label: Json; actionable: Json }
export interface TmData {
  groups: readonly { items: readonly TmItem[] }[];
  canApprove: boolean;
  reviewed: boolean;
  status: string | null;
  band: string | null;
  selfBand: string | null;
  verdict: string | null;
  verdictWhy: string | null;
  aiSummary: string | null;
  reportRemark: string | null;
  managerRemark: string | null;
  remarkRequired: boolean;
}
export interface PlanGoal { area: Json; target_date: Json; experience: Json; exposure: Json; education: Json }
export interface PlanInsight { verdictLabel?: string | null; verdictWhy?: string | null; scores?: string | null; discuss?: readonly string[] | null }
export interface PlanData {
  goals: readonly PlanGoal[];
  aiSummary: string | null;
  summaryData: PlanInsight | null; // the cached insight; null or empty = not cached yet
  remarkMine: boolean;
  missed: boolean;
  status: string | null;
  managerComment: string | null;
  career: Record<string, Json> | null;
}
/** The `_idp_fit_*` fallback, read only when the insight is not cached: null when `_idp_fit_source` has no source. */
export interface FitFallback { verdict: string; why: string; discuss: readonly string[]; scores: string; plain: string }
export interface TeamStageFacts {
  talentBoxSystem?: string;
  calibration?: { system: string } | null;
  calibrationPot?: { system: string } | null;
  pm?: PmData | null;
  tm?: TmData | null;
  plan?: PlanData | null;
  fit?: FitFallback | null;
}

const MCHAT_SCOPED = source.mchatScopedStages as string[];
const PROFILE_FIELDS = source.teamProfileFields as unknown as ReadonlyArray<readonly [keyof TeamProfileRow, string]>;
/** `_TEAM_DIRECT_STAGES`: the parts on which the caller's profile read also takes the manager's direct reports
 *  (`with_direct`, app.py 86862). The read is the caller's; the list is exported so it reads OneHR's own. */
export const TEAM_DIRECT_STAGES: readonly string[] = source.teamDirectStages as string[];
const PROFILE_TOOL_TIERS = source.profileToolTiers as string[];
const BU_TBOX = source.buTboxStage as string;
const NR_MGR_RULE = source.nrMgrRule as string;
const RATING_LINE_MGR_RULE = source.ratingLineMgrRule as string;
const VERDICT_LABEL = source.perfVerdictLabel as Record<string, string>;
const FIT_LABEL = source.idpFitLabel as Record<string, string>;
const VIEW_TIER = source.viewTier as Record<string, string>;

function pmStage(rname: string, d: PmData): string {
  const lines = d.lines.map((l) => ({
    kpi_id: l.id, kpi: l.kpi, their_result: l.report_value, unit: l.unit, their_rating: l.report_band,
    what_stands: l.mod_band, locked: l.locked, actionable: l.actionable, big_move: l.big_move, band_change: l.band_change,
    ...(l.rating_line ? { rating_line: true } : {}),
    ...(l.nr ? { not_counted: T.notCounted + or(l.nr.reason, '').slice(0, 300) } : {}),
  }));
  const remark = d.managerRemark;
  // `%d`: both of OneHR's texts carry it, open or locked
  const ownRule = d.ownKpis ? T.pmOwnKpis.replace('%d', String(d.ownKpis)) : '';
  const ratingRule = d.lines.some((l) => l.rating_line) ? RATING_LINE_MGR_RULE : '';
  if (d.myLocked) {
    const final = d.lines.map((l) => ({
      kpi: l.kpi, their_result: l.report_value, unit: l.unit, their_rating: l.report_band, what_stands: l.mod_band,
    }));
    return pyFmt(T.pmLocked, rname, rname, ownRule, dumpsAscii(or(remark, T.none)), jsonDumps(final as Json), rname,
      dumpsAscii(or(d.submittedRemark, T.noneWritten)), dumpsAscii(or(d.aiSummary, T.notGenerated))) + NR_MGR_RULE;
  }
  return pyFmt(T.pmModerate, rname, or(d.overallSelfBand, T.na), or(d.overallModBand, T.na),
    d.remarkRequired ? T.required : T.optional, ownRule, dumpsAscii(or(remark, '')), jsonDumps(lines as Json), rname,
    dumpsAscii(or(d.submittedRemark, T.noneWritten)), dumpsAscii(or(d.aiSummary, T.notGenerated))) + ratingRule + NR_MGR_RULE;
}

function tmStage(rname: string, d: TmData): string {
  const comps = d.groups.flatMap((g) => g.items).map((it) => ({
    assignment_id: it.id, competency: it.title, their_answer: it.report_answer_label, your_call: it.mod_answer_label,
    actionable: it.actionable,
  }));
  const state = d.canApprove && !d.reviewed ? T.stateReady : d.reviewed ? T.stateApproved : T.stateNotRated;
  if (d.status !== 'submitted' && d.status !== 'reviewed') return pyFmt(T.tmNotSubmitted, rname);
  const verdictPart = d.verdict ? pyFmt(T.verdict, VERDICT_LABEL[d.verdict] ?? '', or(d.verdictWhy, '')) : '';
  const bands = pyFmt(T.tmBands, or(d.band, T.na), or(d.selfBand, T.na),
    dumpsAscii(or(verdictPart + or(d.aiSummary, ''), T.notGenerated)), dumpsAscii(or(d.reportRemark, T.none)));
  if (d.reviewed) {
    const final = comps.map((c) => ({ competency: c.competency, their_answer: c.their_answer, your_call: c.your_call }));
    return pyFmt(T.tmApproved, rname) + bands + T.tmApprovedTail + jsonDumps(final as Json);
  }
  return pyFmt(T.tmActive, rname, or(d.status, T.notSubmitted), state) + bands +
    pyFmt(T.tmOverride, d.remarkRequired ? T.required : T.optional,
      d.remarkRequired ? T.tmRemarkMoves : T.tmRemarkStays, dumpsAscii(or(d.managerRemark, T.noneWritten))) +
    jsonDumps(comps as Json);
}

/** The plan part's first name (app.py 86485): `(rname or "").split()[0].title()`, else "them". `split()` is Python's whitespace set (`pySplit`), not JS's `\s`. Slice 12b-i's fit fallback reads it too. */
export function teamFirstName(rawName: string | null | undefined): string {
  const words = pySplit(rawName ?? '');
  return words.length ? pyTitle(words[0]) : T.them;
}

function planStage(rname: string, rawName: string, d: PlanData, fit: FitFallback | null | undefined): string {
  const first = teamFirstName(rawName);
  const goals = d.goals.map((g) => ({
    area: g.area, by: planDay(g.target_date), on_the_job: g.experience, from_others: g.exposure, formal: g.education,
  }));
  let summary = d.aiSummary;
  let ins: PlanInsight | null = d.summaryData && Object.keys(d.summaryData).length ? d.summaryData : null;
  if (!ins && fit) {
    ins = { verdictLabel: FIT_LABEL[fit.verdict] ?? null, verdictWhy: fit.why, discuss: fit.discuss, scores: fit.scores };
    summary = summary || fit.plain;
  }
  const insight = ins
    ? pyFmt(T.planInsight, or(ins.verdictLabel, '-'), or(ins.verdictWhy, ''), or(ins.scores, '-'),
      or((ins.discuss ?? []).join('; '), '-'))
    : '';
  const comment = d.managerComment;
  if (d.missed) return pyFmt(T.planMissed, rname);
  if (!d.goals.length && d.status !== 'shared' && !comment) return pyFmt(T.planNotShared, rname);
  if (d.status === 'closed') {
    return pyFmt(T.planClosed, rname, jsonDumps(or(comment, '')), jsonDumps(or(summary, '')));
  }
  if (!d.remarkMine) return pyFmt(T.planLmWrites, rname, jsonDumps(or(comment, '')), jsonDumps(or(summary, '')));
  if ((comment ?? '').trim()) return pyFmt(T.planSaved, rname, jsonDumps(comment as string), jsonDumps(or(summary, '')));
  const career: Record<string, Json> = {};
  for (const [k, v] of Object.entries(d.career ?? {})) if (k !== 'career_actionable') career[k] = v;
  return pyFmt(T.planMain, rname, or(d.status, 'None'), first, insight ? insight + '\n' : '', jsonDumps(or(comment, '')),
    jsonDumps(or(summary, '')), jsonDumps(goals as Json), jsonDumps(career));
}

/** `_journey_team_stage_task` (app.py 86352): the current part's task and the focused person's data. */
export function journeyTeamStageTask(
  activeStage: string, reportId: number | string | null, reportName: string | null, facts: TeamStageFacts,
): string {
  if (activeStage === 'talent_box' || activeStage === 'group_calib' || activeStage === BU_TBOX) {
    return facts.talentBoxSystem ?? '';
  }
  if (activeStage === 'calibration') {
    return facts.calibration ? T.calibHead + facts.calibration.system : T.noCalibScope;
  }
  if (activeStage === 'calibration_pot') {
    return facts.calibrationPot ? facts.calibrationPot.system : T.noPotScope;
  }
  if (reportId === null) return T.noReport;
  const rname = reportName === null ? 'None' : reportName; // Python prints a missing name as None
  if (activeStage === 'pm_review') return facts.pm ? pmStage(rname, facts.pm) : '';
  if (activeStage === 'tm_review') return facts.tm ? tmStage(rname, facts.tm) : '';
  if (activeStage === 'plan_review') return facts.plan ? planStage(rname, reportName ?? '', facts.plan, facts.fit) : '';
  return '';
}

/** One row of `_journey_team_profiles`' read (app.py 86561): the caller's ONE batched query over this review's people (plus
 *  the manager's direct reports on the Team view's own parts, `_TEAM_DIRECT_STAGES`), ordered by full name, these columns
 *  only. There is no talent-status or KPI-score column, and `journeyTeamProfiles` copies only `_TEAM_PROFILE_FIELDS`. */
export interface TeamProfileRow {
  full_name?: string | null; employee_id?: string | null; job_title?: string | null; job_grade?: string | number | null;
  department?: string | null; company?: string | null; business_group?: string | null; employment_type?: string | null;
  joined_date?: string | null; confirmation_date?: string | null; years_of_service?: number | string | null;
  position_start_date?: string | null; work_location?: string | null; line_manager?: string | null;
}

/** `_journey_team_profiles`' projection (app.py 86561-86577): each field under its prompt label, in `_TEAM_PROFILE_FIELDS`
 *  order, left out when None or "". Note: a whole-number REAL years_of_service prints "6.0" in Python, "6" here. */
export function journeyTeamProfiles(rows: readonly TeamProfileRow[]): Array<Record<string, string | number>> {
  return rows.map((r) => {
    const out: Record<string, string | number> = {};
    for (const [col, label] of PROFILE_FIELDS) {
      const v = r[col];
      if (v !== null && v !== undefined && v !== '') out[label] = v;
    }
    return out;
  });
}

export interface TeamPromptInput {
  firstName: string | null; // welcome_identity(u).first_name
  liveStages: readonly TeamLiveStage[];
  reports: readonly TeamReport[];
  profiles: readonly TeamProfileRow[];
  reqView: string | null;
  viewTier: string | null;
  talentBoxScope: readonly string[] | null;
  activeStage: string;
  reportId: number | string | null;
  reportName: string | null;
  isOpener: boolean;
  mode: string | null;
  stage: TeamStageFacts;
}

/** `_journey_team_agent_system` (app.py 86747). */
export function buildTeamPrompt(i: TeamPromptInput): string {
  const first = or(i.firstName, 'there');
  const live = i.liveStages;
  const reports = i.reports;
  const active = i.activeStage;
  const rmap = reports.map((r) => ({ name: r.name, focus: r.id === i.reportId, status: r.meta ?? null }));
  const stageMap = live.map((x) => ({ part: x.short, current: x.key === active }));
  const activeLabel = live.find((x) => x.key === active)?.short ?? T.reviewWord;
  const movable = live.map((x) => x.key);
  let rname: string | null = i.reportId ? i.reportName : null;
  const summaryMode = i.mode === 'summary' && !MCHAT_SCOPED.includes(active);
  if (summaryMode) rname = null;
  const lead = i.reqView !== null && Object.prototype.hasOwnProperty.call(VIEW_TIER, i.reqView);
  const dept = i.viewTier === 'hod';
  const scopeLbl = or(live.find((x) => x.scope_label)?.scope_label, T.deptDefault);
  const tierName: Record<string, string> = { hod: T.tierHod, buceo: T.tierBuceo, bgceo: T.tierBgceo, group: T.tierGroup };
  const intro = dept
    ? pyFmt(T.introDept, first, scopeLbl)
    : lead
      ? pyFmt(T.introLead, first, (i.viewTier !== null && tierName[i.viewTier]) || T.tierOther,
        or(live.find((x) => x.scope_label)?.scope_label, T.scopeDefault))
      : pyFmt(T.introMgr, first, movable.includes('calibration') ? T.introMgrCalib : '');
  const parts: string[] = [
    intro,
    T.voice,
    (dept ? T.peopleDept : lead ? T.peopleLead : T.peopleMgr) + jsonDumps(rmap as Json),
    T.partsHead.replace('%d', String(stageMap.length)) + jsonDumps(stageMap as Json) +
      pyFmt(T.partsTail, activeLabel, rname ? rname : T.nobodyPicked, movable.join(', ')),
  ];
  parts.push(summaryMode ? T.summaryScreen : pyFmt(T.ownTable, rname ? rname : T.focusedPerson));
  parts.push(T.lockPermanent, T.overview);
  parts.push((active === 'talent_box' && PROFILE_TOOL_TIERS.includes((i.talentBoxScope ?? [''])[0] ?? ''))
    ? T.profilesTool
    : T.profilesList + jsonDumps(journeyTeamProfiles(i.profiles) as Json));
  parts.push(pyFmt(T.partHead, activeLabel) + journeyTeamStageTask(active, i.reportId, i.reportName, i.stage));
  const nxt = journeyTeamNextStage(live, active);
  if (reports.length && teamAllDone(reports)) {
    const nlabel = nxt ? live.find((x) => x.key === nxt)?.short ?? null : null;
    parts.push(nlabel ? pyFmt(T.allDoneNext, activeLabel, nlabel, nlabel, nxt) : pyFmt(T.allDoneLast, activeLabel));
  }
  if (i.isOpener) parts.splice(parts.length - 1, 0, pyFmt(T.opening, first, rname ? rname : T.yourTeam, activeLabel));
  if (!(lead || dept) && reports.some((r) => r.behalf || r.on_behalf)) parts.push(MGR_BEHALF_RULE);
  if (lead && i.viewTier === 'buceo') parts.push(T.afterLocks);
  if (lead && !dept && (active === 'calibration' || active === 'calibration_pot')) parts.push(CALIB_OPEN_PERSON_LINE);
  parts.push(STAR_COACH, LIST_REPLY_RULE, T.cross, WIDGET_HERE_LINE, AGENT_SCOPE_GUARD, T.scopeTail);
  return parts.join('\n\n');
}
