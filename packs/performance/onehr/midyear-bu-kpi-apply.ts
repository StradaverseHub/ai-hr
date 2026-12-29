/**
 * Mid-Year slice 13c-ii-b: the BU KPI apply (OneHR app.py @ cc994df2). `_bu_kpi_apply` (54819), `_bu_fill_carry` (54964),
 * `_bu_line_locked`, `_bu_line_unit_fill`, `_bu_line_release`, `_bu_kpi_back_to_moderation`, `_bu_kpi_notice`, `_admin_kpi_insert`,
 * `_pm_kpi_moderator` (with the Chairman's two tests), `_bu_meaning`, `_bu_num`, `setup_released_many` (43258),
 * `_confirmation_set_aside_ids` (120917), `_reopen_pm_seed` (135872), `_pm_nr_unlock` (59252), `_kpi_note_person`, `_mchat_scope`,
 * `_eid_resolve` / `_eid_resolve_many` and `_person_route_word`.
 *
 * Reused, never copied: 13c-i's `dbRun`, `buTouch`, `buKpiCovers`, `redoCollect`, `pmSetModerator`; 13c-ii-a's `buCols`, `buKpiWeight`,
 * `leaderLog` (the one audit insert `log_activity` makes too) and `BU_MID_COLS`.
 * The Chairman's state, the redo bucket and its withhold rule, the rating-record refresh and the pre-run event are typed hooks.
 * Every write goes through `dbRun` (a transaction opens when none is); the caller commits or rolls back.
 */
import { BU_SCALE_COLS, PyFloat, fmtG, pyStr, pyStrip, type Rec } from './midyear-kpi-import-model';
import { buKpiCovers, buTouch, col, dbRun, pmSetModerator, redoCollect, type ApplyHooks, type RedoBucket, type Touched } from './midyear-kpi-import-apply';
import { BU_MID_COLS, buCols, buKpiWeight, leaderLog, type BuApplyOpts, type BuDb, type BuHooks } from './midyear-bu-kpi-writers';
import { PyError, getJ, pyJsonDumps, pyJsonLoads, truthyJ } from './midyear-py-json';
import { pyFloatParse } from './midyear-py-text';
import { kpiUnitNormalise } from './kpi-unit-model';
import { pyTruthy } from './source-rules';

/** What the apply needs of its caller beyond the 13c-ii-a hooks (its own `buKpiApply` is this module). */
export type BuApplyHooks = Omit<BuHooks, 'buKpiApply'> & {
  /** `chair_on()`. */
  chairOn(): boolean;
  /** `_chair_state(db)`: may throw `PyError('RuntimeError')` outside an app context. */
  chairState(db: BuDb): { chair: number | null; ticks: { moderate: boolean }; delegate: number | null };
  /** `_redo_bucket()`. */
  redoBucket(): RedoBucket;
  /** `_redo_withhold(db, act, p, actor_id)`: not the real rule; whether the person's queued redo email is withheld. */
  redoWithhold(db: BuDb, act: Rec, p: Rec, actorId: unknown): boolean;
  /** `_rating_record_refresh(db, cycle_id, subject_ids, event, actor_id=, commit=)`. */
  ratingRecordRefresh(db: BuDb, cycleId: unknown, sids: number[], event: string, actorId: unknown, commit: boolean): void;
  /** `_prerun_on_event(db, cycle_id, subject_ids, event)`. */
  prerunOnEvent(db: BuDb, cycleId: unknown, sids: number[], event: string): void;
};

const full = (h: BuApplyHooks): BuHooks => h as unknown as BuHooks;

export const BU_PREV_COLS = ['weightage', 'method', 'unit', 'category', 'library_id', 'kpi_name', 'focus', 'description', ...BU_SCALE_COLS] as const;
export const ADMIN_KPI_COLS = ['category', 'description', 'weightage', 'unit', 'method', 'rate1', 'rate2', 'rate3', 'rate4', 'rate5', 'threshold', 'target', 'multiple', 'excellence'] as const;
export const REDO_NOT_EMAILED = '; not emailed (unticked)';
const STAGE_SELF = 'account';
const STAGE_MOD = 'pm_review';
const MCHAT_SCOPED_STAGES = ['calibration', 'calibration_pot', 'talent_box', 'group_calib', 'bu_tbox'];
/** pm_kpi_targets' REAL columns: SQLite hands back a JS number, Python a float (a whole one prints "5.0" in a JSON hash). */
const REAL_COLS = new Set(['weightage', ...BU_SCALE_COLS.filter((c) => c !== 'multiple'), ...BU_MID_COLS.filter((c) => c !== 'mid_multiple')]);

const typeErr = (m: string): PyError => new PyError('TypeError', m);
/** A value out of OneHR's JSON or rows, as loose as `pyJsonLoads` hands it back. */
type Py = ReturnType<typeof pyJsonLoads>;
const ownGet = (r: Py, k: string): Py => (r !== null && r !== undefined && Object.hasOwn(r, k) ? r[k] : null);
/** A value Python's sqlite3 would bind: a float is its number, a bool its int. */
const bv = (v: unknown): unknown => (v instanceof PyFloat ? v.v : typeof v === 'boolean' ? Number(v) : v === undefined ? null : v);
const bvs = (xs: unknown[]): unknown[] => xs.map(bv);
const isJsonLoadError = (e: unknown): boolean => e instanceof PyError && (e.name === 'JSONDecodeError' || e.name === 'ValueError'); // JSONDecodeError is a ValueError; so is a >4300-digit int

// ---- _bu_line_locked / _bu_line_unit_fill / _bu_num / _bu_meaning ---------------------------------------------------------

/** A line somebody has acted on: a moderation, a result or a check-in. */
export function buLineLocked(db: BuDb, tid: unknown): boolean {
  return Boolean(db.get('SELECT 1 FROM pm_kpi_approvals WHERE kpi_target_id=? UNION SELECT 1 FROM pm_kpi_results WHERE kpi_target_id=? UNION SELECT 1 FROM pm_checkins WHERE kpi_target_id=? LIMIT 1', bvs([tid, tid, tid])));
}

/** The line's only result is the unit's own, filled for them, and no moderation has touched it. */
export function buLineUnitFill(db: BuDb, tid: unknown): boolean {
  const r = db.all('SELECT admin_filled, COALESCE(draft,0) AS draft FROM pm_kpi_results WHERE kpi_target_id=?', bvs([tid]));
  return r.length === 1 && pyTruthy(r[0]!.admin_filled) && !pyTruthy(r[0]!.draft) && !db.get('SELECT 1 FROM pm_kpi_approvals WHERE kpi_target_id=? LIMIT 1', bvs([tid]));
}

/** `float(v)` where it reads, else `v` itself. */
export function buNum(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof PyFloat) return v.v;
  if (typeof v === 'string') {
    try {
      return pyFloatParse(v);
    } catch (e) {
      if (e instanceof Error && e.message === 'ValueError') return v;
      throw e;
    }
  }
  return v;
}

/** What a line measures: its method (trimmed, lower case) and its unit normalised. */
export function buMeaning(method: unknown, unit: unknown): [string, string] {
  const m = pyTruthy(method) ? pyStr(method) : '';
  return [pyStrip(m).toLowerCase(), kpiUnitNormalise(unit as string | null) || ''];
}

// ---- _eid_resolve_many / _eid_resolve -------------------------------------------------------------------------------------

/** Employee IDs to `[user row, via a linked ID]`; a main ID wins over a linked one, the first row over a later. */
export function eidResolveMany(db: BuDb, eids: unknown[]): Map<string, [Rec, boolean]> {
  const ids = [...new Set(eids.map((x) => (typeof x === 'string' ? pyStrip(x) : x)).filter((e) => pyTruthy(e)))] as string[];
  const out = new Map<string, [Rec, boolean]>();
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    for (const r of db.all(`SELECT * FROM users WHERE employee_id IN (${part.map(() => '?').join(',')}) ORDER BY id`, part)) {
      if (!out.has(r.employee_id)) out.set(r.employee_id, [r, false]);
    }
  }
  const rest = ids.filter((e) => !out.has(e));
  for (let i = 0; i < rest.length; i += 500) {
    const part = rest.slice(i, i + 500);
    for (const r of db.all(`SELECT u.*, l.employee_id AS linked_eid FROM user_employee_ids l JOIN users u ON u.id=l.user_id WHERE l.removed_at IS NULL AND l.employee_id IN (${part.map(() => '?').join(',')})`, part)) {
      if (!out.has(r.linked_eid)) out.set(r.linked_eid, [r, true]);
    }
  }
  return out;
}

/** One Employee ID (stripped) to `[user row or null, via a linked ID]`. */
export function eidResolve(db: BuDb, eid: unknown): [Rec | null, boolean] {
  if (pyTruthy(eid) && typeof eid !== 'string') throw new PyError('AttributeError', `'${typeof eid}' object has no attribute 'strip'`);
  const e = pyStrip(pyTruthy(eid) ? (eid as string) : '');
  return e ? (eidResolveMany(db, [e]).get(e) ?? [null, false]) : [null, false];
}

// ---- the Executive Chairman's two tests and _pm_kpi_moderator -------------------------------------------------------------

function chairUnmodId(h: BuApplyHooks, db: BuDb): number | null {
  if (!h.chairOn()) return null;
  let st;
  try {
    st = h.chairState(db);
  } catch (e) {
    if (e instanceof PyError && e.name === 'RuntimeError') return null;
    throw e;
  }
  return st.chair !== null && !st.ticks.moderate ? st.chair : null;
}

export function pmChairUnmoderated(h: BuApplyHooks, db: BuDb, subjectId: unknown, managerId: unknown): boolean {
  const cid = chairUnmodId(h, db);
  return cid !== null && pyTruthy(managerId) && managerId === cid && subjectId !== cid;
}

export function pmChairDelegateBarred(h: BuApplyHooks, db: BuDb, subjectManagerId: unknown, uid: unknown): boolean {
  const cid = chairUnmodId(h, db);
  return cid !== null && pyTruthy(subjectManagerId) && subjectManagerId === cid && pyTruthy(uid) && h.chairState(db).delegate === uid;
}

/** Who moderates a KPI line: `[{approver_ids, route, moderator_name}, null]` or `[null, why]`. */
export function pmKpiModerator(db: BuDb, h: BuApplyHooks, subject: Rec, mmEid: unknown, kpiName: unknown): [Rec | null, string | null] {
  if (pyTruthy(mmEid)) {
    let mm: Rec | null = eidResolve(db, mmEid)[0];
    if (mm !== null && mm.role === 'admin') mm = null;
    if (mm === null || pyTruthy(mm.left_at)) return [null, `'${pyStr(kpiName)}' matrix manager '${pyStr(mmEid)}' is not an active employee.`];
    if (mm.id === col(subject, 'id')) return [null, `'${pyStr(kpiName)}' names them as their own matrix manager; nobody moderates their own KPI.`];
    const lm = mm.id === col(subject, 'manager_id');
    if ((lm && pmChairUnmoderated(h, db, subject.id, mm.id)) || (!lm && pmChairDelegateBarred(h, db, subject.manager_id, mm.id))) {
      return [{ approver_ids: [], route: 'chair', moderator_name: null }, null];
    }
    return [{ approver_ids: [mm.id], route: lm ? 'lm' : 'matrix', moderator_name: mm.full_name }, null];
  }
  if (pyTruthy(col(subject, 'manager_id'))) {
    if (pmChairUnmoderated(h, db, subject.id, subject.manager_id)) return [{ approver_ids: [], route: 'chair', moderator_name: null }, null];
    return [{ approver_ids: [subject.manager_id], route: 'lm', moderator_name: null }, null];
  }
  return [{ approver_ids: [], route: 'none', moderator_name: null }, null];
}

/** The words for who moderates, in an audit line. */
export function personRouteWord(mod: Rec): string {
  const route = col(mod, 'route');
  if (route === 'matrix') return `${pyStr(col(mod, 'moderator_name'))} (matrix manager)`;
  if (route === 'lm') return 'the line manager';
  if (route === 'chair') return 'nobody (the Executive Chairman sets their bands)';
  return 'nobody yet';
}

// ---- _admin_kpi_insert ----------------------------------------------------------------------------------------------------

function pctG(v: unknown): string {
  if (typeof v === 'number') return fmtG(v);
  if (v instanceof PyFloat) return fmtG(v.v);
  if (typeof v === 'boolean') return fmtG(Number(v));
  throw typeErr(`must be real number, not ${typeof v === 'string' ? 'str' : 'NoneType'}`);
}

/** An option that defaults to True when absent; an explicit null (Python None) or false is off. */
const optOn = (v: boolean | null | undefined): boolean => (v === undefined ? true : pyTruthy(v));

export type AdminInsertOpts = { how?: string; buKpiId?: number | null; log?: boolean | null; redo?: boolean | null; notify?: boolean | null };

/** Add a KPI line for a person: the row, its moderator, the queued redo and (when asked) the audit line. The new line's id. */
export function adminKpiInsert(db: BuDb, h: BuApplyHooks, me: Rec, p: Rec, act: Rec, name: unknown, vals: Rec, mod: Rec, lib: Rec | null, o: AdminInsertOpts = {}): number {
  let how = o.how ?? '';
  const buKpiId = o.buKpiId ?? null;
  const cols = ADMIN_KPI_COLS;
  const cur = dbRun(
    db,
    `INSERT INTO pm_kpi_targets(cycle_id, subject_id, kpi_name, ${cols.join(', ')}, business_group, company, department, library_id, created_by, bu_kpi_id, focus) VALUES (?,?,?,${cols.map(() => '?').join(',')},?,?,?,?,?,?,?)`,
    bvs([col(act, 'id'), col(p, 'id'), name, ...cols.map((c) => col(vals, c)), col(p, 'business_group'), col(p, 'company'), col(p, 'department'), lib !== null ? col(lib, 'id') : null, col(me, 'id'), buKpiId, ownGet(vals, 'focus')]),
  );
  const tid = Number(cur.lastInsertRowid);
  pmSetModerator(db, tid, col(mod, 'approver_ids'));
  if (optOn(o.redo)) {
    redoCollect({ redoBucket: () => h.redoBucket() } as unknown as ApplyHooks, act, p, { kind: 'kpi', tid, name });
    if (!optOn(o.notify) && h.redoWithhold(db, act, p, me.id)) how += REDO_NOT_EMAILED;
  }
  if (optOn(o.log)) {
    leaderLog(db, full(h), me.id, 'pm_kpi_add', `${pyStr(col(act, 'name'))}: '${pyStr(name)}' added (${pctG(col(vals, 'weightage'))}%)${lib !== null ? ' from the library' : ''}, moderated by ${personRouteWord(mod)}${how}`, p.id);
  }
  return tid;
}

// ---- setup_released_many / _confirmation_set_aside_ids --------------------------------------------------------------------

/** `{subject id: when their result went out, else null}`: a result release, or a leaders' release of that kind or of 'talent'; 400 a read. */
export function setupReleasedMany(db: BuDb, subjectIds: unknown[], cycleId: unknown, kind: unknown): Map<number, string | null> {
  const ids = [...new Set(subjectIds.filter((x) => pyTruthy(x)).map((x) => Number(x)))];
  const out = new Map<number, string | null>(ids.map((i) => [i, null]));
  if (!pyTruthy(cycleId)) return out;
  for (let k = 0; k < ids.length; k += 400) {
    const part = ids.slice(k, k + 400);
    const ph = part.map(() => '?').join(',');
    for (const r of db.all(
      `SELECT sid, MIN(t) AS rel FROM (SELECT subject_id sid, released_at t FROM result_releases WHERE cycle_id=? AND kind=? AND subject_id IN (${ph}) UNION ALL SELECT subject_id, released_at FROM leader_releases WHERE cycle_id=? AND kind IN (?, 'talent') AND subject_id IN (${ph})) GROUP BY sid`,
      bvs([cycleId, kind, ...part, cycleId, kind, ...part]),
    )) {
      if (pyTruthy(r.rel)) out.set(r.sid, r.rel);
    }
  }
  return out;
}

/** Who the Confirmations import set aside in this cycle and who still holds that rating line. 900 a read. */
export function confirmationSetAsideIds(db: BuDb, cycleId: unknown, ids0: unknown[]): Set<number> {
  const ids = ids0.map((i) => Number(i));
  const out = new Set<number>();
  for (let i = 0; i < ids.length; i += 900) {
    const part = ids.slice(i, i + 900);
    for (const r of db.all(
      `SELECT DISTINCT a.subject_id FROM pm_kpi_set_aside a WHERE a.cycle_id=? AND a.source='confirmations' AND a.subject_id IN (${part.map(() => '?').join(',')}) AND EXISTS (SELECT 1 FROM pm_kpi_targets t WHERE t.cycle_id=a.cycle_id AND t.subject_id=a.subject_id AND t.rating_line=1)`,
      bvs([cycleId, ...part]),
    )) out.add(r.subject_id);
  }
  return out;
}

// ---- _pm_nr_unlock / _reopen_pm_seed --------------------------------------------------------------------------------------

/** A reopen of the moderation lifts the line manager's Not-relevant lock (the events stay). */
export function pmNrUnlock(db: BuDb, tids: number[], approverId: number | null = null, linesOnly = false): void {
  if (!tids.length) return;
  const ph = tids.map(() => '?').join(',');
  for (const r of db.all(`SELECT DISTINCT t.cycle_id, t.subject_id, u.manager_id FROM pm_kpi_targets t JOIN users u ON u.id=t.subject_id WHERE t.id IN (${ph})`, bvs([...tids]))) {
    if (approverId !== null && approverId !== r.manager_id) continue;
    dbRun(
      db,
      `UPDATE pm_kpi_nr SET locked_at=NULL, locked_by=NULL WHERE cycle_id=? AND subject_id=? AND undone_at IS NULL AND locked_at IS NOT NULL${linesOnly ? ` AND kpi_target_id IN (${ph})` : ''}`,
      bvs([r.cycle_id, r.subject_id, ...(linesOnly ? tids : [])]),
    );
  }
}

/** Lift moderations off these lines, each kept as its moderator's draft. `{approver id: lines}`. */
export function reopenPmSeed(db: BuDb, tids: number[], approverId: number | null = null, linesOnly = false): Map<number, number> {
  if (!tids.length) return new Map();
  const ph = tids.map(() => '?').join(',');
  const rows = db.all(
    `SELECT a.kpi_target_id tid, a.seq, a.action, a.adjusted_value, a.justification, a.acted_by, ta.approver_id FROM pm_kpi_approvals a LEFT JOIN pm_kpi_target_approvers ta ON ta.kpi_target_id=a.kpi_target_id AND ta.seq=a.seq WHERE a.kpi_target_id IN (${ph}) ORDER BY a.kpi_target_id, a.seq`,
    bvs([...tids]),
  );
  const cut = new Map<number, number>();
  for (const r of rows) {
    if (approverId === null) {
      if (!cut.has(r.tid)) cut.set(r.tid, r.seq);
    } else if ((pyTruthy(r.approver_id) ? r.approver_id : r.acted_by) === approverId && !cut.has(r.tid)) cut.set(r.tid, r.seq);
  }
  if (cut.size) pmNrUnlock(db, [...cut.keys()], approverId, linesOnly);
  const moved = new Map<number, number>();
  for (const r of rows) {
    if (!cut.has(r.tid) || r.seq < cut.get(r.tid)!) continue;
    const who = pyTruthy(r.approver_id) ? r.approver_id : r.acted_by;
    dbRun(
      db,
      "INSERT OR REPLACE INTO pm_kpi_moderation_drafts(kpi_target_id, approver_id, adjusted_value, justification, updated_at) VALUES (?,?,?,?,datetime('now'))",
      bvs([r.tid, who, r.action === 'adjust' ? r.adjusted_value : null, r.justification]),
    );
    moved.set(who, (moved.get(who) ?? 0) + 1);
  }
  for (const [tid, seq] of cut) dbRun(db, 'DELETE FROM pm_kpi_approvals WHERE kpi_target_id=? AND seq>=?', [tid, seq]);
  return moved;
}

// ---- _kpe_note_person / _mchat_scope / _bu_kpi_notice ---------------------------------------------------------------------

/** One in-app note from the agent to the person. */
export function kpiNotePerson(db: BuDb, act: Rec, personId: unknown, text: string): void {
  dbRun(db, "INSERT INTO pm_review_chat(subject_id, cycle_id, role, content, stage) VALUES (?,?,'agent',?,?)", bvs([personId, col(act, 'id'), text, STAGE_SELF]));
}

/** The manager-chat thread scope: none for the BU stages; the leader tier of a calibration or Talent Box part needs a request (not in this port). */
export function mchatScope(stage: string): string | null {
  if (!MCHAT_SCOPED_STAGES.includes(stage)) return null;
  throw new PyError('Unsupported', `_mchat_scope(${stage}) needs the leader view's request context`);
}

/** Tell the person their target changed, and each moderator whose moderation was lifted. */
export function buKpiNotice(db: BuDb, act: Rec, person: Rec, names: string[], lifted: string[], approverIds: number[]): void {
  const q = (ns: string[]): string => ns.map((n) => `“${pyStr(n)}”`).join(', ');
  const many = names.length > 1;
  let txt = `The target for your KPI${many ? 's' : ''} ${q(names)} changed in your unit's BU KPI setup. Your result${many ? 's' : ''} and your note stay as you entered them.`;
  if (lifted.length) txt += ` ${q(lifted)} ${lifted.length > 1 ? 'are' : 'is'} being moderated again.`;
  kpiNotePerson(db, act, col(person, 'id'), txt);
  const lm = lifted.length > 1;
  for (const aid of approverIds) {
    dbRun(
      db,
      "INSERT INTO pm_manager_chat(reviewer_id, cycle_id, report_id, stage, role, content, scope) VALUES (?,?,?,?,'agent',?,?)",
      bvs([
        aid,
        col(act, 'id'),
        col(person, 'id'),
        STAGE_MOD,
        `The target for ${pyStr(col(person, 'full_name'))}'s KPI${lm ? 's' : ''} ${q(lifted)} changed in their unit's BU KPI setup, so your moderation of ${lm ? 'them' : 'it'} is lifted and ${lm ? 'they are' : 'it is'} back with you to moderate again. Their result${lm ? 's are' : ' is'} unchanged; what you wrote is kept as your starting point.`,
        mchatScope(STAGE_MOD),
      ]),
    );
  }
}

// ---- _bu_kpi_back_to_moderation -------------------------------------------------------------------------------------------

/** Lines whose target moved under a result: back to their moderators (or kept, once the Department Review has started). */
export function buKpiBackToModeration(db: BuDb, h: BuApplyHooks, me: Rec, act: Rec, changed: [Rec, Rec][], out: Rec, touched: Touched | null = null, keep = false): void {
  const sids = [...new Set(changed.map(([p]) => col(p, 'id') as number))].sort((a, b) => a - b);
  if (!sids.length) return;
  const tids = changed.map(([, t]) => col(t, 'id') as number);
  const had = new Set(db.all(`SELECT DISTINCT kpi_target_id FROM pm_kpi_approvals WHERE kpi_target_id IN (${tids.map(() => '?').join(',')})`, bvs(tids)).map((r) => r.kpi_target_id));
  const byPerson = new Map<number, [Rec, Rec[]]>();
  for (const [p, t] of changed) {
    if (!byPerson.has(p.id)) byPerson.set(p.id, [p, []]);
    byPerson.get(p.id)![1].push(t);
  }
  for (const sid of sids) {
    const [p, lines] = byPerson.get(sid)!;
    let mine = lines.filter((t) => had.has(t.id));
    let moved: Map<number, number>;
    if (keep) {
      moved = new Map();
      out.kept_moderated = col(out, 'kept_moderated') + mine.length;
      mine = [];
    } else {
      moved = mine.length ? reopenPmSeed(db, mine.map((t) => t.id)) : new Map();
      out.remoderated = col(out, 'remoderated') + mine.length;
    }
    buKpiNotice(db, act, p, lines.map((t) => col(t, 'kpi_name')), mine.map((t) => col(t, 'kpi_name')), [...moved.keys()].sort((a, b) => a - b));
  }
  if (touched !== null) for (const sid of sids) buTouch(touched, sid, true);
  else h.ratingRecordRefresh(db, col(act, 'id'), sids, 'bu_kpi_retarget', me.id, false);
}

// ---- _bu_line_release -----------------------------------------------------------------------------------------------------

/** Take a line back off the setup: delete one the setup added, else put back what the person had. "removed" or "returned". */
export function buLineRelease(db: BuDb, me: Rec, t: Rec): 'removed' | 'returned' {
  let prev: Py;
  try {
    const raw = ownGet(t, 'bu_prev_json');
    const j = pyJsonLoads(pyTruthy(raw) ? raw : '{}');
    prev = truthyJ(j) ? j : new Map();
  } catch (e) {
    if (!isJsonLoadError(e)) throw e;
    prev = new Map();
  }
  if (truthyJ(getJ(prev, 'added'))) {
    dbRun(db, 'DELETE FROM pm_kpi_targets WHERE id=?', [col(t, 'id')]);
    return 'removed';
  }
  const back = [...BU_PREV_COLS, ...BU_MID_COLS].filter((c) => prev.has(c));
  dbRun(db, `UPDATE pm_kpi_targets SET ${back.map((c) => `${c}=?, `).join('')}bu_kpi_id=NULL, bu_prev_json=NULL, updated_at=datetime('now'), updated_by=? WHERE id=?`, bvs([...back.map((c) => prev.get(c)), me.id, t.id]));
  return 'returned';
}

// ---- _bu_fill_carry -------------------------------------------------------------------------------------------------------

/** A line that joins the setup takes the unit's filled result along. How many it carried. */
export function buFillCarry(db: BuDb, h: BuApplyHooks, me: Rec, act: Rec, s: Rec, tids0: unknown[]): number {
  const tids = tids0.filter((x) => pyTruthy(x)).map((x) => Number(x));
  if (!tids.length) return 0;
  const src = db.get(
    `SELECT r.actual_value, r.note, r.submitted_by, r.submitted_at, t.id AS src_tid FROM pm_kpi_results r JOIN pm_kpi_targets t ON t.id=r.kpi_target_id WHERE t.cycle_id=? AND t.bu_kpi_id=? AND r.admin_filled=1 AND COALESCE(r.draft,0)=0 AND t.id NOT IN (${tids.map(() => '?').join(',')}) ORDER BY r.submitted_at DESC, r.id DESC LIMIT 1`,
    bvs([col(act, 'id'), col(s, 'id'), ...tids]),
  );
  if (!src) return 0;
  const sids = new Set<number>();
  let n = 0;
  for (const tid of tids) {
    const t = db.get('SELECT id, subject_id FROM pm_kpi_targets WHERE id=? AND cycle_id=? AND bu_kpi_id=?', bvs([tid, col(act, 'id'), col(s, 'id')]));
    if (!t || buLineLocked(db, tid)) continue;
    dbRun(db, 'INSERT INTO pm_kpi_results(kpi_target_id, actual_value, note, submitted_by, submitted_at, admin_filled, draft) VALUES (?,?,?,?,?,1,0)', bvs([tid, src.actual_value, src.note, src.submitted_by, src.submitted_at]));
    leaderLog(db, full(h), me.id, 'pm_bu_fill', `setup ${s.id}, line ${tid}: the unit's filled result carried on joining (copied from line ${src.src_tid})`, t.subject_id);
    sids.add(t.subject_id);
    n += 1;
  }
  if (sids.size) h.prerunOnEvent(db, col(act, 'id'), [...sids], 'pm_bu_fill');
  return n;
}

// ---- _bu_kpi_apply --------------------------------------------------------------------------------------------------------

/** A value as the apply compares it: a number or bool is a float, None stays, text stays. */
const norm = (v: unknown): unknown => (v === null || v === undefined ? null : typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : typeof v === 'bigint' ? Number(v) : v instanceof PyFloat ? v.v : v);

/** What `json.dumps` of a captured line value prints: a REAL column is a float (a whole one "5.0"). */
const capture = (c: string, v: unknown): unknown => (typeof v === 'number' && (REAL_COLS.has(c) || !Number.isInteger(v)) ? new PyFloat(v) : v);

/** Put a BU KPI setup's line on the unit's people (or take it off): the counts of what it did. */
export function buKpiApply(db: BuDb, h: BuApplyHooks, me: Rec, act: Rec, s: Rec, people: Rec[], o: BuApplyOpts = {}): Rec {
  const only = o.only ?? null;
  const remove = o.remove ?? false;
  const lockedOk = o.lockedOk ?? false;
  const touched = o.touched ?? null;
  const late = o.late ?? false;
  const out: Rec = { added: 0, updated: 0, removed: 0, returned: 0, held: 0, own: 0, with_results: 0, remoderated: 0, differs: 0, carried: 0, released: 0, kept_moderated: 0, set_aside: 0 };
  const scale = buCols(db, full(h), act);
  const midOn = scale.length !== BU_SCALE_COLS.length;
  const joined: number[] = [];
  const pool = people.filter((p) => only === null || col(p, 'id') === only);
  if (!pool.length) return out;
  const poolIds = pool.map((p) => p.id as number);
  const rel = lockedOk ? setupReleasedMany(db, poolIds, col(act, 'id'), 'pm') : new Map<number, string | null>();
  const aside = confirmationSetAsideIds(db, col(act, 'id'), poolIds);
  const retarget: [Rec, Rec, boolean][] = [];
  const have = new Map<unknown, Rec>();
  for (const r of db.all(
    `SELECT * FROM pm_kpi_targets WHERE cycle_id=? AND subject_id IN (${pool.map(() => '?').join(',')}) AND (bu_kpi_id=? OR lower(kpi_name)=lower(?)) ORDER BY (bu_kpi_id IS NULL), id`,
    bvs([col(act, 'id'), ...poolIds, col(s, 'id'), col(s, 'kpi_name')]),
  )) {
    if (!have.has(r.subject_id)) have.set(r.subject_id, { ...r });
  }
  const lib = pyTruthy(col(s, 'library_id')) ? { id: s.library_id } : null;
  for (const p of pool) {
    const t = have.get(p.id) ?? null;
    if (late && (!t || ownGet(t, 'bu_kpi_id') !== s.id || ownGet(t, 'weightage') === null)) continue;
    if (aside.has(p.id)) {
      if (!remove && buKpiCovers(s, p)) out.set_aside += 1;
      continue;
    }
    if (pyTruthy(rel.get(p.id))) {
      if (t || buKpiCovers(s, p)) out.released += 1;
      continue;
    }
    if (t && pyTruthy(ownGet(t, 'bu_keep_own')) && ownGet(t, 'bu_kpi_id') !== s.id) {
      out.own += 1;
      continue;
    }
    const w: Py = late ? col(t, 'weightage') : remove || !buKpiCovers(s, p) ? null : buKpiWeight(s, p, t);
    if (w === null || w === undefined) {
      if (t && ownGet(t, 'bu_kpi_id') === s.id) {
        if (buLineLocked(db, t.id)) out.held += 1;
        else {
          out[buLineRelease(db, me, t)] += 1;
          buTouch(touched, p.id);
        }
      }
      continue;
    }
    const vals: Rec = {};
    for (const c of scale) vals[c] = col(s, c);
    Object.assign(vals, { weightage: w, method: col(s, 'method'), unit: col(s, 'unit'), category: col(s, 'category') });
    if (t) {
      const locked = buLineLocked(db, t.id);
      if (locked && !lockedOk) {
        out.held += 1;
        continue;
      }
      if (locked) {
        const a = buMeaning(col(t, 'method'), ownGet(t, 'unit'));
        const b = buMeaning(col(s, 'method'), col(s, 'unit'));
        if ((a[0] !== b[0] || a[1] !== b[1]) && !buLineUnitFill(db, t.id)) {
          out.held += 1;
          out.differs += 1;
          continue;
        }
      }
      const cur = [col(t, 'kpi_name'), col(t, 'weightage'), col(t, 'method'), ownGet(t, 'bu_kpi_id'), ownGet(t, 'library_id'), ownGet(t, 'unit'), pyTruthy(ownGet(t, 'focus')) ? t.focus : null, pyTruthy(ownGet(t, 'description')) ? t.description : null, ...scale.map((c) => col(t, c))];
      const nw = [col(s, 'kpi_name'), w, col(s, 'method'), s.id, col(s, 'library_id'), col(s, 'unit'), null, null, ...scale.map((c) => vals[c])];
      if (cur.some((v, i) => norm(v) !== norm(nw[i]))) {
        let prev: Py = ownGet(t, 'bu_kpi_id') !== null ? ownGet(t, 'bu_prev_json') : null;
        if (!pyTruthy(prev)) {
          prev = pyJsonDumps(new Map([...BU_PREV_COLS, ...(midOn ? BU_MID_COLS : [])].map((c) => [c, capture(c, ownGet(t, c))])));
        } else {
          let pd: Py;
          try {
            const j = pyJsonLoads(prev);
            pd = truthyJ(j) ? j : new Map();
          } catch (e) {
            if (!isJsonLoadError(e)) throw e;
            pd = new Map();
          }
          if (!truthyJ(getJ(pd, 'added')) && ['focus', 'description'].some((c) => !pd.has(c))) {
            for (const c of ['focus', 'description']) if (!pd.has(c)) pd.set(c, ownGet(t, c));
            prev = pyJsonDumps(pd);
          }
        }
        dbRun(
          db,
          `UPDATE pm_kpi_targets SET kpi_name=?, weightage=?, method=?, unit=?, category=?, ${scale.map((c) => `${c}=?`).join(', ')}, focus=NULL, description=NULL, bu_kpi_id=?, library_id=?, bu_prev_json=?, updated_at=datetime('now'), updated_by=? WHERE id=?`,
          bvs([col(s, 'kpi_name'), w, col(s, 'method'), col(s, 'unit'), col(s, 'category'), ...scale.map((c) => vals[c]), s.id, col(s, 'library_id'), prev, me.id, t.id]),
        );
        out.updated += 1;
        buTouch(touched, p.id);
        if (ownGet(t, 'bu_kpi_id') !== s.id) joined.push(t.id);
        if (locked) {
          out.with_results += 1;
          retarget.push([p, t, BU_SCALE_COLS.some((c) => buNum(col(t, c)) !== buNum(vals[c]))]);
        }
      }
      continue;
    }
    vals.description = null;
    const [mod] = pmKpiModerator(db, h, p, '', col(s, 'kpi_name'));
    const tid = adminKpiInsert(db, h, me, p, act, col(s, 'kpi_name'), vals, pyTruthy(mod) ? mod! : { approver_ids: [] }, lib, { buKpiId: s.id, log: false });
    dbRun(db, 'UPDATE pm_kpi_targets SET bu_prev_json=? WHERE id=?', [pyJsonDumps(new Map([['added', 1]])), tid]);
    if (midOn) dbRun(db, `UPDATE pm_kpi_targets SET ${BU_MID_COLS.map((c) => `${c}=?`).join(', ')} WHERE id=?`, bvs([...BU_MID_COLS.map((c) => col(s, c)), tid]));
    out.added += 1;
    buTouch(touched, p.id);
    joined.push(tid);
  }
  if (retarget.length) buKpiBackToModeration(db, h, me, act, retarget.filter(([, , moved]) => moved).map(([p, t]) => [p, t] as [Rec, Rec]), out, touched, late);
  if (joined.length) out.carried = buFillCarry(db, h, me, act, s, joined);
  return out;
}

// ---- 13c-i's hooks --------------------------------------------------------------------------------------------------------

/** The two `ApplyHooks` members this slice provides (`buKpiApply`, `buFillCarry`), bound to one db and one set of hooks. */
export function bindBuApply(db: BuDb, h: BuApplyHooks): Pick<ApplyHooks, 'buKpiApply' | 'buFillCarry'> {
  return {
    buKpiApply: (me, act, s, people, only, touched) => buKpiApply(db, h, me, act, s, people, { only, touched }),
    buFillCarry: (me, act, s, tids) => void buFillCarry(db, h, me, act, s, tids),
  };
}

/** The `BuHooks.buKpiApply` member (13c-ii-a's writers call it with the db they were given). */
export const buKpiApplyHook = (h: BuApplyHooks): BuHooks['buKpiApply'] => (db, me, act, s, people, o) => buKpiApply(db, h, me, act, s, people, o);
