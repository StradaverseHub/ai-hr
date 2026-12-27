// Mid-Year slice 12a: the team chat's fact READERS, ported from OneHR's app.py at cc994df2, level with
// 1be8eeee (read-only; Python is the oracle; line numbers are cc994df2's).
//
// Slice 9a built the line manager's / leader's team prompt and took `PmData` / `TmData` / `PlanData` / `TeamProfileRow` as its
// inputs. These are the functions that PRODUCE those inputs in OneHR:
//   `_journey_team_pm_data`      app.py 80753-80875   -> readPm
//   `_pm_submitted_remark`       app.py 83274-83284   -> readSubmittedRemark
//   `_journey_team_tm_data`      app.py 81204-81306   -> readTm
//   `_journey_team_plan_data`    app.py 84567-84651   -> readPlan
//   `_journey_team_profiles`     app.py 86573-86592   -> readTeamProfiles (the ids and the one batched row read)
// plus the small pure helpers they call: `pm_band_distance` (42137), `_pm_line_actionable_by` (58635), `_pm_approver_done`
// (99691), `_idp_visible_to_manager` (81323), `_idp_remark_owner` (81330).
//
// Every database read, and every OneHR helper that reads one (the member previews, the summaries, the competency rows and
// band, the potential view, the IDP and the career profile, the "part closed" window), is an injected typed hook returning
// rows; the logic AROUND each read is ported line for line. A population read (the profile rows) is ONE batched hook.
//
// Privacy held, as in OneHR: a draft overall remark is never read (the filter is ported, not left to the hook); the
// employee's competency answers and remark reach the manager only once SHARED (or when saved on their behalf); a plan's goals
// only once the employee shared it (`_idp_visible_to_manager`); the direct reports join the profile read only on the Team
// view's own parts (`TEAM_DIRECT_STAGES`); no rater name and no past-talent field is read anywhere here.
import { pyStrip } from './midyear-kpi-import-model';
import {
  TEAM_DIRECT_STAGES,
  type Json,
  type PlanData,
  type PlanGoal,
  type PlanInsight,
  type PmData,
  type PmLine,
  type TeamProfileRow,
  type TmData,
  type TmItem,
} from './midyear-team-prompt';

// ---- OneHR's own small constants (the fixture asserts each equals the real one)
/** `PM_BAND_ORDER` (app.py 40585). */
export const PM_BAND_ORDER: readonly string[] = ['UA', 'BE', 'ME', 'AE', 'OU'];
/** `PM_CAREER_MOBILITY` (app.py 59562): the label the manager sees for the employee's mobility key. */
export const PM_CAREER_MOBILITY: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'current_role', label: 'Happy where I am' },
  { key: 'same_company', label: 'Open to another role in my business unit' },
  { key: 'within_bg', label: 'Open to another company in my BG' },
  { key: 'across_bg', label: 'Open to another Business Group' },
  { key: 'relocate', label: 'Open to relocating' },
];
/** `TC_ANSWER_LABELS` (app.py 73501). */
export const TC_ANSWER_LABELS: Readonly<Record<string, string>> = { yes: 'Demonstrate', no: 'Developing' };
export { TEAM_DIRECT_STAGES };

/** `TC_ANSWER_LABELS.get(x)`: own keys only (a plain-object lookup would also find `toString` and the like). */
function tcLabel(ans: string): string | null {
  return Object.hasOwn(TC_ANSWER_LABELS, ans) ? TC_ANSWER_LABELS[ans] : null;
}

/** Python truthiness of an object result: None and {} are both falsy. */
function pyObj(o: object | null | undefined): boolean {
  return o !== null && o !== undefined && Object.keys(o).length > 0;
}

// ---- the small pure helpers
/** `pm_band_distance` (app.py 42137): bands apart, 0 when either is not a known band. */
export function pmBandDistance(from: string | null | undefined, to: string | null | undefined): number {
  const a = from == null ? -1 : PM_BAND_ORDER.indexOf(from);
  const b = to == null ? -1 : PM_BAND_ORDER.indexOf(to);
  if (a < 0 || b < 0) return 0;
  return Math.abs(b - a);
}

export interface PmScore { label?: string | null; value?: number | null }
export interface PmTarget {
  id: Json;
  kpi_name: Json;
  unit?: Json;
  result: { actual_value?: number | null } | null;
  on_behalf?: boolean | null;
  self_score?: PmScore | null;
  score?: PmScore | null;
  locked: boolean | null;
  next_approver: { approver_id: number } | null;
  approvals?: ReadonlyArray<{ acted_by?: number | null }> | null;
  nr?: { reason?: string | null } | null;
}

/** `_pm_line_actionable_by` (app.py 58635): submitted (or assessed on their behalf), not locked, and this person's turn. */
export function pmLineActionableBy(t: PmTarget, meId: number): boolean {
  return (pyObj(t.result) || Boolean(t.on_behalf)) && !t.locked && pyObj(t.next_approver) &&
    (t.next_approver as { approver_id: number }).approver_id === meId;
}

/** `_pm_approver_done` (app.py 99691): this approver acted on a step and has nothing left actionable. */
export function pmApproverDone(userId: number, mine: readonly PmTarget[]): boolean {
  const acted = mine.some((t) => (t.approvals ?? []).some((a) => a.acted_by === userId));
  return mine.length > 0 && acted && !mine.some((t) => pmLineActionableBy(t, userId));
}

/** `_idp_visible_to_manager` (app.py 81323): the employee has SHARED this plan (a draft is private to its author). */
export function idpVisibleToManager(idp: { status?: string | null; shared_at?: string | null } | null | undefined): boolean {
  const st = idp?.status;
  return st === 'shared' || (st === 'closed' && Boolean(idp?.shared_at));
}

// ---- the performance (KPI) review
export interface PmOverall { value?: number | null; label?: string | null }
export interface PmReadHooks {
  /** `active_pm_period(db)`. */
  activePeriod(): { id: number } | null;
  /** `_report_takes_part(db, report_id, "pm")`. */
  takesPart(reportId: number): boolean;
  /** `_pm_nr_draft_overrides` then `_pm_member_previews(...)`: this approver's view of the report's lines (with their draft
   *  moderation applied in memory, never written) and the two overall previews (the report's own, the moderated). */
  memberPreviews(reportId: number, periodId: number, userId: number):
    { mine: readonly PmTarget[]; minePrev: PmOverall | null; selfPrev: PmOverall | null };
  /** `SELECT subject_id, COUNT(*) AS n FROM pm_kpi_targets WHERE cycle_id=? AND subject_id IN (..)`: how many KPIs each person
   *  has. ONE batched read for everyone asked; a person with none is left out. */
  kpiCounts(periodId: number, subjectIds: readonly number[]): ReadonlyMap<number, number>;
  /** `kpi_is_rating_line` through `_rating_line_payload(t)`. */
  isRatingLine(t: PmTarget): boolean;
  /** `SELECT remark FROM pm_manager_remarks WHERE cycle_id=? AND subject_id=? AND submitted_by=?`: the remark, null with no row. */
  managerRemark(periodId: number, reportId: number, userId: number): string | null;
  /** `_pm_perf_summary_for(db, u, report_id, generate=False)` .get("summary"): the cache only, never generated in a turn. */
  aiSummary(reportId: number): string | null;
  /** `_pm_remark_applies(db, u, report_id)`. */
  remarkApplies(reportId: number): boolean;
  /** The report's overall remark rows this period, drafts included: `SELECT remark, draft FROM pm_overall_remarks WHERE
   *  cycle_id=? AND subject_id=?` (one batched read; the draft filter is ported below, not trusted to the hook). */
  overallRemarks(periodId: number, reportId: number): ReadonlyArray<{ remark: string | null; draft: number | boolean | null }>;
}

/** SQLite's `TRIM(x)` removes spaces only (OneHR quirk kept: a remark of only a newline passes the filter, then `.strip()` empties it). */
function sqlTrimSpaces(s: string): string {
  return s.replace(/^ +/, '').replace(/ +$/, '');
}

/** `_pm_submitted_remark` (app.py 83274): the employee's SUBMITTED overall remark this period (draft=0, non-blank), or "". A draft is private. */
export function readSubmittedRemark(h: PmReadHooks, reportId: number): string {
  const period = h.activePeriod();
  if (!period) return '';
  const rm = h.overallRemarks(period.id, reportId)
    .find((r) => (r.draft === 0 || r.draft === false) && sqlTrimSpaces(r.remark ?? '') !== '');
  return pyStrip(rm ? (rm.remark ?? '') : '');
}

/** `_pm_partial_counts`: for each person who has more KPIs than this approver holds, how many this approver holds. A matrix
 *  manager's figures cover their own lines only, so they read "Your KPI", never the person's result. Never says how many others
 *  there are. `held` = the lines this approver holds, by person; a person with none is not asked about. */
export function pmPartialCounts(h: Pick<PmReadHooks, 'kpiCounts'>, periodId: number, held: ReadonlyMap<number, number>): Map<number, number> {
  const ids = [...held].filter(([, n]) => n).map(([s]) => s);
  const out = new Map<number, number>();
  if (!ids.length) return out;
  const all = h.kpiCounts(periodId, ids);
  for (const s of ids) {
    const mine = held.get(s) as number;
    if ((all.get(s) ?? 0) > mine) out.set(s, mine);
  }
  return out;
}

/** `_journey_team_pm_data` (app.py 80753): one report's KPI table, as 9a's `PmData`. Out of Performance (or no period): no lines. */
export function readPm(h: PmReadHooks, userId: number, reportId: number): PmData {
  const submittedRemark = readSubmittedRemark(h, reportId);
  const period = h.activePeriod();
  if (!period || !h.takesPart(reportId)) {
    return { lines: [], managerRemark: null, myLocked: false, remarkRequired: false, ownKpis: 0, overallSelfBand: null, overallModBand: null,
      aiSummary: null, submittedRemark };
  }
  const { mine, minePrev, selfPrev } = h.memberPreviews(reportId, period.id, userId);
  const lines: PmLine[] = mine.map((t) => {
    // (`t.result ?` would be equivalent here: an empty result has no actual_value either; pyObj kept to read as OneHR.)
    const rv = pyObj(t.result) ? (t.result as { actual_value?: number | null }).actual_value ?? null : null;
    const keyed = rv !== null;   // a rating shows only once a real result is keyed
    const ob = Boolean(t.on_behalf);
    const ss = t.self_score ?? {};
    const ms = t.score ?? {};
    const sl = ss.label ?? null;
    const ml = ms.label ?? null;
    const both = keyed && sl !== null && PM_BAND_ORDER.includes(sl) && ml !== null && PM_BAND_ORDER.includes(ml);
    return {
      id: t.id,
      kpi: t.kpi_name,
      nr: t.nr ?? null,
      unit: t.unit || '',
      rating_line: h.isRatingLine(t),
      report_value: rv,
      report_band: keyed ? sl : null,
      mod_band: keyed || ob ? ml : null,
      locked: Boolean(t.locked),
      actionable: pmLineActionableBy(t, userId),
      big_move: keyed ? pmBandDistance(sl, ml) >= 2 : false,
      band_change: Boolean(both && ml !== sl),
    };
  });
  const managerRemark = h.managerRemark(period.id, reportId, userId);
  const aiSummary = h.aiSummary(reportId);
  const myLocked = pmApproverDone(userId, mine);
  const sLabel = selfPrev?.label ?? null;
  const mLabel = minePrev?.label ?? null;
  const remarkRequired = Boolean(selfPrev && minePrev && sLabel !== null && PM_BAND_ORDER.includes(sLabel) &&
    mLabel !== null && PM_BAND_ORDER.includes(mLabel) && sLabel !== mLabel && h.remarkApplies(reportId));
  return {
    lines, managerRemark, myLocked, remarkRequired,
    ownKpis: pmPartialCounts(h, period.id, new Map([[reportId, mine.length]])).get(reportId) ?? 0,
    overallSelfBand: selfPrev ? sLabel : null,
    overallModBand: minePrev ? mLabel : null,
    aiSummary, submittedRemark,
  };
}

// ---- the competency (TM) review
export interface TcRow {
  assignment_id?: Json; title?: string | null; answer?: string | null; manager_answer?: string | null;
  remark?: string | null; effective?: unknown;
}
export interface TmReadHooks {
  /** `active_cycle_id(db)`. */
  cycleId(): number | null;
  /** `SELECT id, status, on_behalf FROM tc_assessments WHERE subject_id=? AND cycle_id=?`. */
  assessment(reportId: number, cycleId: number | null): { id: number; status: string | null; on_behalf?: boolean | number | null } | null;
  /** `_tc_behalf_state(db, u, cid, report_id, status)`: null when the manager may assess on their behalf (open), else why not. */
  behalfState(userId: number, cycleId: number | null, reportId: number, status: string | null): string | null;
  /** `_tc_rows(db, cid, report_id, aid)`: the flat rows and the same rows grouped by category. */
  rows(cycleId: number | null, reportId: number, assessmentId: number | null): { rows: readonly TcRow[]; groups: ReadonlyArray<{ rows: readonly TcRow[] }> };
  /** `SELECT overall_remark, manager_overall_remark FROM tc_assessments WHERE id=?`. */
  remarks(assessmentId: number): { overall_remark: string | null; manager_overall_remark: string | null } | null;
  /** `_tc_summary_for(db, report_id, generate=False)`: the cache only. */
  summary(reportId: number): { summary?: string | null; data?: { verdict?: string | null; verdict_why?: string | null } | null };
  /** `SELECT * FROM users WHERE id=?`: the report's row, null when absent (an opaque token handed to `potential`). */
  reportUser(reportId: number): object | null;
  /** `_lm_potential_view(db, u, cid, rep, a)`: their potential as the lock will make it; null for a cycle without potential. */
  potential(userId: number, cycleId: number | null, rep: object, assessment: object | null): { remark_required: boolean } | null;
  /** `_tc_competency_band(db, report_id, cid, which)`. */
  band(reportId: number, cycleId: number | null, which: 'self' | 'effective'): string | null;
}

/** `_journey_team_tm_data` (app.py 81204): one report's competency table, as 9a's `TmData`. */
export function readTm(h: TmReadHooks, userId: number, reportId: number): TmData {
  const cid = h.cycleId();
  const a = h.assessment(reportId, cid);
  const aid = a ? a.id : null;
  const status = a ? a.status : null;
  const ob = Boolean(a && a.on_behalf);
  const unsub = status !== 'submitted' && status !== 'reviewed';
  const behalfWhy = unsub ? h.behalfState(userId, cid, reportId, status) : null;
  const behalfOpen = unsub && behalfWhy === null;
  // Text fields below use `x || ''` as Python's `x or ""`; on a string | null field `??` would be equivalent (mutation sweep).
  const actionable = status === 'submitted' || behalfOpen;
  // The employee's answers reach the manager only once SHARED (submitted, not on their behalf), or as saved-on-behalf.
  const shared = (status === 'submitted' || status === 'reviewed') && !ob;
  const saved = behalfOpen || ob;
  const { rows, groups } = h.rows(cid, reportId, aid);
  const outGroups = groups.map((g) => ({
    items: g.rows.map((r): TmItem => {
      const ans = shared || saved ? (r.answer ?? null) : null;
      return {
        id: r.assignment_id ?? null,
        title: r.title || '',
        report_answer_label: ans ? tcLabel(ans) : null,
        mod_answer_label: r.manager_answer ? tcLabel(r.manager_answer) : null,
        actionable,
      };
    }),
  }));
  const rem = aid ? h.remarks(aid) : null;
  const summ = h.summary(reportId);
  const rep = h.reportUser(reportId);
  const pot = rep ? h.potential(userId, cid, rep, a) : null;
  let req: boolean;
  if (pot === null && shared) {   // a cycle without potential: the competency band's move still asks for a remark
    const frm = h.band(reportId, cid, 'self');
    const to = h.band(reportId, cid, 'effective');
    req = Boolean(frm && to && frm !== to);
  } else {
    req = Boolean(pot && pot.remark_required);
  }
  const sd = summ.data;
  return {
    groups: outGroups,
    canApprove: (status === 'submitted' && rows.length > 0 && rows.every((r) => Boolean(r.effective))) ||
      (behalfOpen && rows.length > 0 && rows.every((r) => r.manager_answer === 'yes' || r.manager_answer === 'no')),
    reviewed: status === 'reviewed',
    status,
    band: h.band(reportId, cid, 'effective'),
    selfBand: h.band(reportId, cid, 'self'),
    verdict: sd?.verdict ?? null,
    verdictWhy: sd?.verdict_why ?? null,
    aiSummary: summ.summary ?? null,
    reportRemark: rem && shared ? (rem.overall_remark || '') : '',
    managerRemark: rem ? (rem.manager_overall_remark || '') : '',
    remarkRequired: req || behalfOpen,
  };
}

// ---- the development plan review
export interface IdpGoal {
  area?: string | null; target_date?: string | null; action_experience?: string | null;
  action_exposure?: string | null; action_education?: string | null;
}
export interface Idp {
  status?: string | null; shared_at?: string | null; manager_comment?: string | null; goals?: readonly IdpGoal[] | null;
}
export interface CareerProfile {
  aspiration_now?: string | null; aspiration_mid?: string | null; aspiration_long?: string | null; strengths?: string | null;
  mobility?: string | null; mobility_note?: string | null; preferences?: string | null; mentor?: string | null;
  manager_comment?: string | null;
}
export interface PlanReadHooks {
  /** `active_pm_period(db)`. */
  activePeriod(): { id: number } | null;
  /** `pm_idp_plan_year(period)`. */
  planYear(period: { id: number }): number | string | null;
  /** `pm_idp_for(db, yr, report_id)`. */
  idpFor(year: number | string, reportId: number): Idp | null;
  /** `pm_career_profile_for(db, report_id)`. */
  careerProfile(reportId: number): CareerProfile | null;
  /** `_idp_summary_for(db, report_id, generate=False, viewer=u)`: the cache only. */
  summary(reportId: number, viewerId: number):
    { summary?: string | null; data?: { verdict_label?: string | null; verdict_why?: string | null; scores?: string | null; discuss?: readonly string[] | null } | null };
  /** `SELECT m.id FROM users s JOIN users m ON m.id=s.manager_id WHERE s.id=? AND m.left_at IS NULL`: the active line manager's id. */
  lineManagerId(reportId: number): number | null;
  /** `_idp_is_reviewer_of(db, {"id": manager}, report_id, period_id)`. */
  isReviewerOf(managerId: number, reportId: number, periodId: number): boolean;
  /** `_behalf_part_closed(db, "idp_self", period_id, report_id)`. */
  behalfPartClosed(periodId: number, reportId: number): boolean;
}

/** `_idp_remark_owner` (app.py 81330): the line manager who writes the ONE overall plan remark; null = any approver may. */
export function idpRemarkOwner(h: PlanReadHooks, reportId: number): number | null {
  const manager = h.lineManagerId(reportId);
  if (manager === null) return null;
  const period = h.activePeriod();
  if (!period || !h.isReviewerOf(manager, reportId, period.id)) return null;
  return manager;
}

/** `_journey_team_plan_data` (app.py 84567): one report's development plan, as 9a's `PlanData`. */
export function readPlan(h: PlanReadHooks, userId: number, reportId: number): PlanData {
  const period = h.activePeriod();
  const yr = period ? h.planYear(period) : null;
  const idp = yr ? h.idpFor(yr, reportId) : null;
  const status = idp?.status ?? null;
  // A draft (or a plan closed from a draft) is private to its author: the manager sees no goals until it was SHARED.
  const goals: PlanGoal[] = idpVisibleToManager(idp)
    ? (idp?.goals ?? []).map((g) => ({
      area: g.area || '', target_date: g.target_date || '', experience: g.action_experience || '',
      exposure: g.action_exposure || '', education: g.action_education || '',
    }))
    : [];
  const prof: CareerProfile = h.careerProfile(reportId) ?? {};
  const mob = prof.mobility;
  const mobLabel = mob ? (PM_CAREER_MOBILITY.find((m) => m.key === mob)?.label ?? mob) : '';
  const career: Record<string, Json> = {
    aspiration_now: prof.aspiration_now || '',
    aspiration_mid: prof.aspiration_mid || '',
    aspiration_long: prof.aspiration_long || '',
    strengths: prof.strengths || '',
    mobility: mobLabel,
    mobility_note: prof.mobility_note || '',
    preferences: prof.preferences || '',
    mentor: prof.mentor || '',
    career_comment: prof.manager_comment || '',
    career_actionable: true,
  };
  const summ = h.summary(reportId, userId);
  const owner = idpRemarkOwner(h, reportId);
  const mine = owner === null || owner === userId;
  const missed = status !== 'shared' && status !== 'closed' && Boolean(period) && h.behalfPartClosed((period as { id: number }).id, reportId);
  const sd = summ.data;
  const summaryData: PlanInsight | null = sd && Object.keys(sd).length > 0
    ? { verdictLabel: sd.verdict_label ?? null, verdictWhy: sd.verdict_why ?? null, scores: sd.scores ?? null, discuss: sd.discuss ?? null }
    : null;
  return {
    goals, aiSummary: summ.summary ?? null, summaryData, remarkMine: mine, missed, status,
    managerComment: idp?.manager_comment || '', career,
  };
}

// ---- the profile read
export interface ProfileReadHooks {
  /** `SELECT id FROM users WHERE manager_id=? AND left_at IS NULL`: the caller's active direct reports. */
  directReportIds(userId: number): readonly number[];
  /** ONE batched read: `... FROM users x LEFT JOIN users m ON m.id=x.manager_id WHERE x.id IN (...) ORDER BY x.full_name`,
   *  these columns only (no talent-status, no KPI score, no rater). `ids` arrive sorted ascending. */
  profileRows(ids: readonly number[]): readonly TeamProfileRow[];
}

/** `with_direct=active_stage in _TEAM_DIRECT_STAGES` (app.py 86831): the direct reports join only the Team view's own parts. */
export function teamProfilesWithDirect(activeStage: string | null | undefined): boolean {
  return activeStage != null && TEAM_DIRECT_STAGES.includes(activeStage);
}

/** Python `int(i)` for one report id: an int or bool as is; a float truncated, NaN a ValueError and an infinity an OverflowError; a
 *  string stripped (Python's whitespace) and then an optional sign and digits, single underscores allowed BETWEEN digits ("1_0" is 10,
 *  "_1", "1__0", "5.0", "" and "abc" are ValueErrors); None or anything else a TypeError. (Non-ASCII decimal digits, which Python
 *  also reads, are refused here: a report id is never one.) */
export function pyInt(i: unknown): number {
  if (typeof i === 'boolean') return i ? 1 : 0;
  if (typeof i === 'number') {
    if (Number.isNaN(i)) throw new Error('ValueError: cannot convert float NaN to integer');
    if (!Number.isFinite(i)) throw new Error('OverflowError: cannot convert float infinity to integer');
    return Math.trunc(i);
  }
  if (typeof i === 'string') {
    const t = pyStrip(i);
    if (!/^[+-]?\d+(?:_\d+)*$/.test(t)) throw new Error(`ValueError: invalid literal for int(): ${JSON.stringify(i)}`);
    return Number(t.replace(/_/g, ''));
  }
  throw new Error("TypeError: int() argument must be a string, a bytes-like object or a real number");
}

/** `_journey_team_profiles`' read (app.py 86573-86585): this review's people, plus the caller's direct reports when `withDirect`;
 *  no one else. Empty = no query. The rows then go through 9a's `journeyTeamProfiles` projection. */
export function readTeamProfiles(h: ProfileReadHooks, userId: number, reportIds: readonly unknown[] | null,
  withDirect = true): readonly TeamProfileRow[] {
  const ids = new Set<number>((reportIds ?? []).map(pyInt));
  if (withDirect) for (const id of h.directReportIds(userId)) ids.add(id);
  if (ids.size === 0) return [];
  return h.profileRows([...ids].sort((x, y) => x - y));
}
