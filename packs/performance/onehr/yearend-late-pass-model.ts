// Year-End slice 4a (TS port): the LATE-PASS READS, ported from OneHR app.py @ cc994df2 (_late_scopes L137327, _late_released L137352,
// _late_scope_people L137361, _late_leader_out L137387, _late_lapsed L137394, _late_held_rows L137410, _late_pass L137440,
// _late_ctx_scopes L137572, _late_unit_scopes L137581, _late_refusal L137587, _late_gh_* L138481-138513, window_closed L17089,
// window_closed_tier L17132). Every database read goes through `LateStore` (one batched query each; the memory store and the Postgres store
// implement the same interface); everything OneHR's other slices own is a `LateEnv` seam.
// THE TWO CLOCKS (review M1/M2): WINDOWS compare the MYT wall clock `env.nowMyt()` with the stored opens_at / closes_at, strict both ways;
// PASS EXPIRY is `until_at > UTC now` (a pass ends AT its until_at), the UTC clock being `env.nowUtc()` = MYT now minus 8 h, formatted the stored way.
// THE ACTING USER (review M3) is the SESSION user: `lateRefusal(u, ...)` never reads `u`.
import { parseWhen } from './yearend-tbox-round2-model';

export const LATE_CELL_ALIAS: Readonly<Record<string, readonly string[]>> = {
  pm_buceo: ['pm_buceo', 'pot_buceo'], pot_buceo: ['pm_buceo', 'pot_buceo'], pm_hod: ['pm_hod', 'pot_hod'], pot_hod: ['pm_hod', 'pot_hod'],
};
export const LATE_LEADER_CELLS = ['pm_buceo', 'pot_buceo', 'tb_bgceo', 'pm_hod', 'pot_hod'] as const;
export const LATE_SUBJECT_CELLS = ['pm_results', 'tc_self', 'idp_self', 'pm_approve', 'tc_approve', 'idp_review'] as const;
export const GH_LATE_CELLS = ['gradeh_lm', 'gradeh_hod_pot', 'gradeh_hod_perf', 'gradeh_buceo'] as const;
export const GC_SCOPE_PREFIX = 'gc:';
export const BU_GROUP_PREFIX = 'grp:';
/** _WINDOW_SUBJECT: cell -> the sentence's subject (WINDOW_CELLS[4]). */
export const WINDOW_SUBJECT: Readonly<Record<string, string>> = {
  pm_setting: 'KPI setting', pm_setting_approve: 'KPI setting approval', pm_results: 'The results check-in', pm_approve: 'Results approval',
  tc_self: 'The competency self-assessment', tc_approve: 'Competency approval', f360: '360 feedback', idp_self: 'The development plan',
  idp_review: 'The development plan review', pm_hod: 'The department review', pot_hod: 'The department review', pm_buceo: 'Performance calibration',
  pot_buceo: 'Potential calibration', tb_bgceo: 'The Talent Box', gradeh_kpi: 'KPI achievement', gradeh_lm: "The line manager's appraisal",
  gradeh_ack: 'Acknowledging the appraisal', gradeh_hod_pot: 'The Grade H potential review', gradeh_hod_perf: 'The Grade H performance review',
  gradeh_buceo: 'The Grade H sign-off',
};
const TIER_PM: Readonly<Record<string, string>> = { hod: 'pm_hod', buceo: 'pm_buceo', bgceo: 'tb_bgceo', group: 'tb_bgceo' };
const TIER_POT: Readonly<Record<string, string>> = { hod: 'pot_hod', buceo: 'pot_buceo', bgceo: 'tb_bgceo', group: 'tb_bgceo' };
const PIN_AXIS: Readonly<Record<string, string>> = { pm_approve: 'pm', tc_approve: 'pot' };
export const KPI_SETTING_ELSEWHERE = 'KPI setting runs in the Early Year cycle, after the Year-End closes.';

export interface LatePassRow {
  id: number; cycle_id: number; cell: string; user_id: number; subject_id: number | null; scope_key: string | null; business_group: string | null;
  until_at: string | null; closed_at: string | null;
}
/** What `_late_scope_people` picks: the people of a leader pass's scope. `unit` is a calibration unit (calib_pool_sql single + buceo_box_sql). */
export type ScopePeople =
  | { kind: 'gc'; gid: number } | { kind: 'hod'; hid: number } | { kind: 'bg'; bg: string | null }
  | { kind: 'grp'; bg: string | null; gid: number } | { kind: 'unit'; bg: string | null; scope: string | null };

export interface LateStore {
  /** `_late_released`: any row of these release tables for the cycle and subject (LIMIT 1 each). */
  released(cycleId: number, subjectId: number, who: 'employee' | 'leader'): Promise<boolean>;
  /** `_late_leader_out`'s read: a leader_releases row for anyone in the scope's people (ONE query). */
  leaderReleased(cycleId: number, people: ScopePeople): Promise<boolean>;
  /** The open, unexpired passes (closed_at IS NULL AND until_at > `nowUtc`), newest first (id DESC); `scopes` null = any, else `IN` (never empty here). */
  passRows(q: { cycleId: number; cells: readonly string[]; userId: number; subjectId?: { kind: 'eq'; id: number } | { kind: 'gradeh'; id: number | null }; scopes: readonly string[] | null; nowUtc: string }): Promise<LatePassRow[]>;
  /** gradeh_releases: released units among these (cycle, unit). */
  ghReleasedUnits(cycleId: number, units: readonly string[]): Promise<ReadonlySet<string>>;
  userCompany(userId: number): Promise<string | null | undefined>; // undefined = no such user
  /** window_dates: [opens_at, closes_at] of the cell for the cycle (null, null when no row). */
  windowDates(cycleId: number | null, cell: string): Promise<[string | null, string | null]>;
  cycleOpensByDate(cycleId: number | null): Promise<boolean>;
  /** calib_join(db, cid, bg, company): the members of the unit's calibrated-together group, or null. */
  calibJoinMembers(cycleId: number, bg: string, company: string): Promise<readonly string[] | null>;
  /** `SELECT * FROM cycles WHERE id=?` as far as kpi_setting_runs reads it. */
  cycleById(cycleId: number): Promise<unknown | null>;
}
export interface SessionUser { id: number; isSuper: boolean }
export interface LateEnv {
  activeCycleId(): Promise<number | null>;
  /** The MYT wall clock, 'YYYY-MM-DD HH:MM:SS'. */
  nowMyt(): string;
  /** UTC now = nowMyt minus 8 h, 'YYYY-MM-DD HH:MM:SS' (the format of the stored until_at). */
  nowUtc(): string;
  hasRequestContext(): boolean;
  sessionUserId(): number | null;
  currentUser(): Promise<SessionUser | null>;
  requestMethod(): string;
  activeCycle(): Promise<unknown | null>;
  kpiSettingRuns(cycle: unknown): boolean;
  reopenPass(cell: string, cid: number | null, sid: number | null): Promise<boolean>;
  addedPass(cell: string, cid: number | null, sid: number | null): Promise<boolean>;
  quickStartPass(cell: string, cid: number | null, sid: number | null, scope: string | string[] | null): Promise<boolean>;
  pinEnsure(cell: string, cid: number | null, sid: number, by: number | null): Promise<void>;
  ghLmPeople(userId: number, cid: number): Promise<readonly { company: string | null }[]>;
  ghHodScope(userId: number, cid: number): Promise<readonly { company: string | null }[]>;
  whenDisp(raw: string | null): string; // _when_disp
}

/** Python truthiness of a loose value (0, '', null, undefined, false, empty list are falsy). */
const truthy = (x: unknown): boolean => !(x === null || x === undefined || x === 0 || x === '' || x === false || (Array.isArray(x) && x.length === 0));
/** Own-key lookup (review LOW-2): a Python dict has no `constructor` / `toString`; a plain object does. `undefined` for any key that is not the table's own. */
function own<T>(table: Readonly<Record<string, T>>, key: unknown): T | undefined {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}
/** Python `int(str)` for a scope key (ASCII digits only: a fullwidth or Arabic-Indic digit, or a `\x1c`-`\x1f` space, which Python's int() takes, gives 0 here; scope keys are app-written ASCII, review NIT-3): optional sign, digits with single underscores between digits, outer whitespace; else ValueError -> 0 (the callers' fallback). */
export function pyIntOr0(s: string): number {
  if (!/^\s*[+-]?\d+(?:_\d+)*\s*$/.test(s)) return 0;
  return Number(s.trim().replace(/_/g, ''));
}
/** `str(x)` of a scope value as Python prints it (None -> 'None'). */
const pyStr = (x: unknown): string => (x === null || x === undefined ? 'None' : String(x));

/** _late_scopes: null = no scope asked (any pass for the cell); else the keys a writer accepts; [] matches nothing. */
export function lateScopes(scope: unknown): string[] | null {
  if (scope === null || scope === undefined) return null;
  if (typeof scope === 'string') return [scope];
  return (scope as unknown[]).filter(truthy).map(pyStr);
}

/** _late_scope_people: which people a leader pass's scope stands for. */
export function lateScopePeople(cell: string, scope: string | null, bg: string | null): ScopePeople {
  const sc = scope ?? '';
  if (String(truthy(scope) ? scope : '').startsWith(GC_SCOPE_PREFIX)) return { kind: 'gc', gid: pyIntOr0(String(scope).slice(GC_SCOPE_PREFIX.length)) };
  if (cell === 'pm_hod' || cell === 'pot_hod') return { kind: 'hod', hid: pyIntOr0(pyStr(scope)) };
  if (cell === 'tb_bgceo') return { kind: 'bg', bg: scope };
  if (String(sc).startsWith(BU_GROUP_PREFIX)) return { kind: 'grp', bg, gid: pyIntOr0(String(scope).slice(BU_GROUP_PREFIX.length)) };
  return { kind: 'unit', bg, scope };
}
/** _late_leader_out: have results gone to leaders for anyone in this scope. */
export async function lateLeaderOut(s: LateStore, cell: string, cid: number, scope: string | null, bg: string | null): Promise<boolean> {
  return s.leaderReleased(cid, lateScopePeople(cell, scope, bg));
}
async function ghUnits(s: LateStore, env: LateEnv, cid: number, cell: string, userId: number, scope: string): Promise<string[]> {
  if (cell === 'gradeh_buceo') return scope ? [scope] : [];
  if ((await s.userCompany(userId)) === undefined) return [];
  const rows = cell === 'gradeh_lm' ? await env.ghLmPeople(userId, cid) : await env.ghHodScope(userId, cid);
  return [...new Set(rows.map((r) => r.company).filter((c): c is string => !!c))].sort();
}
async function ghReleased(s: LateStore, env: LateEnv, cid: number, cell: string, userId: number, scope: string): Promise<boolean> {
  const units = await ghUnits(s, env, cid, cell, userId, scope);
  if (!units.length) return false;
  const out = await s.ghReleasedUnits(cid, units);
  return cell === 'gradeh_lm' ? units.every((u) => out.has(u)) : units.some((u) => out.has(u));
}
async function ghPersonReleased(s: LateStore, cid: number, userId: number): Promise<boolean> {
  const comp = await s.userCompany(userId);
  return !!comp && (await s.ghReleasedUnits(cid, [comp])).has(comp);
}
const EMPLOYEE_CELLS = ['pm_results', 'tc_self', 'idp_self', 'pm_approve', 'tc_approve', 'idp_review'];
/** _late_lapsed: a pass whose results are out no longer counts. */
export async function lateLapsed(s: LateStore, env: LateEnv, r: LatePassRow): Promise<boolean> {
  const cell = r.cell;
  if (EMPLOYEE_CELLS.includes(cell)) return s.released(r.cycle_id, r.subject_id as number, 'leader');
  if ((LATE_LEADER_CELLS as readonly string[]).includes(cell)) return lateLeaderOut(s, cell, r.cycle_id, r.scope_key, r.business_group);
  if (cell === 'gradeh_lm' && truthy(r.subject_id) && r.subject_id !== r.user_id) return ghPersonReleased(s, r.cycle_id, r.subject_id as number);
  if ((GH_LATE_CELLS as readonly string[]).includes(cell)) return ghReleased(s, env, r.cycle_id, cell, r.user_id, r.scope_key || '');
  return false;
}
/** _late_held_rows: the open, unexpired passes this person holds (newest first). `[]` for an empty scope list (Postgres rejects `IN ()`). */
export async function lateHeldRows(s: LateStore, env: LateEnv, userId: number | null, cell: string, cycleId: number | null = null, subjectId: number | null = null, scope: unknown = null): Promise<LatePassRow[]> {
  const cid = cycleId || (await env.activeCycleId());
  if (!cid || !userId) return [];
  const cells = own(LATE_CELL_ALIAS, cell) ?? [cell];
  let subj: { kind: 'eq'; id: number } | { kind: 'gradeh'; id: number | null } | undefined;
  if (subjectId !== null && subjectId !== undefined && (LATE_SUBJECT_CELLS as readonly string[]).includes(cell)) subj = { kind: 'eq', id: subjectId };
  else if (cell === 'gradeh_lm') subj = { kind: 'gradeh', id: subjectId ?? null };
  const scopes = lateScopes(scope);
  if (scopes !== null && !scopes.length) return [];
  const rows = await s.passRows({ cycleId: cid, cells, userId, subjectId: subj, scopes, nowUtc: env.nowUtc() });
  const out: LatePassRow[] = [];
  for (const r of rows) if (!(await lateLapsed(s, env, r))) out.push(r);
  return out;
}
/** _late_pass: the session user holds an open, unexpired pass. No request context = false. */
export async function latePass(s: LateStore, env: LateEnv, cell: string, cycleId: number | null = null, subjectId: number | null = null, scope: unknown = null): Promise<boolean> {
  if (!env.hasRequestContext() || !truthy(env.sessionUserId())) return false;
  const me = await env.currentUser();
  if (!me) return false;
  return (await lateHeldRows(s, env, me.id, cell, cycleId, subjectId, scope)).length > 0;
}
/** _late_ctx_scopes: a calibration ctx's own scope key and each unit calibrated with it. */
export function lateCtxScopes(ctx: { scope_key?: unknown; join?: { members?: readonly unknown[] } | null } | null | undefined): string[] {
  if (!ctx) return [];
  const keys = [ctx.scope_key, ...(ctx.join?.members ?? [])];
  return keys.filter(truthy).map(pyStr);
}
/** _late_unit_scopes: the unit and each unit calibrated with it. */
export async function lateUnitScopes(s: LateStore, cid: number, bg: string, company: string): Promise<string[]> {
  const members = (cid && bg && company ? await s.calibJoinMembers(cid, bg, company) : null) ?? [];
  return [company, ...members.filter((m) => m !== company)];
}

/** window_state: 'not_open' | 'open' | 'closed'. `nowMytWallMs` (review NIT-5) is the MYT WALL clock read as if it were UTC epoch ms (`parseWhen('YYYY-MM-DD HH:MM:SS')`, never `Date.now()`); it beats the clock. Strict both ways. */
export async function windowState(s: LateStore, env: LateEnv, cell: string, cycleId: number | null = null, nowMytWallMs: number | null = null): Promise<'not_open' | 'open' | 'closed'> {
  const [opens, closes] = await s.windowDates(cycleId, cell);
  const n = nowMytWallMs ?? (parseWhen(env.nowMyt()) as number);
  const o = parseWhen(opens), c = parseWhen(closes);
  if (o !== null && n < o) return 'not_open';
  if (c !== null && n > c) return 'closed';
  if (o === null && (await s.cycleOpensByDate(cycleId))) return 'not_open';
  return 'open';
}
/** window_closed: null while this role may write, else the sentence why. */
export async function windowClosed(s: LateStore, env: LateEnv, cell: string, cycleId: number | null = null, nowMytWallMs: number | null = null, subjectId: number | null = null, scope: unknown = null, allowAdded = true): Promise<string | null> {
  if (own(WINDOW_SUBJECT, cell) === undefined) return null;
  if (cell === 'pm_setting' || cell === 'pm_setting_approve') {
    const cyc = cycleId ? await s.cycleById(cycleId) : await env.activeCycle();
    if (cyc && !env.kpiSettingRuns(cyc)) return KPI_SETTING_ELSEWHERE;
  }
  const st = await windowState(s, env, cell, cycleId, nowMytWallMs);
  if (st === 'open') return null;
  const sc = (scope === null || scope === undefined ? null : scope) as string | string[] | null;
  if (st === 'not_open' && (await env.quickStartPass(cell, cycleId, subjectId, sc))) return null;
  if (st === 'closed' && (await env.reopenPass(cell, cycleId, subjectId))) return null;
  if (st === 'closed' && (await latePass(s, env, cell, cycleId, subjectId, scope))) {
    if (truthy(subjectId) && own(PIN_AXIS, cell) !== undefined && env.requestMethod() === 'POST') await env.pinEnsure(cell, cycleId, subjectId as number, env.sessionUserId());
    return null;
  }
  if (allowAdded && st === 'closed' && (await env.addedPass(cell, cycleId, subjectId))) return null;
  const [opens, closes] = await s.windowDates(cycleId, cell);
  const subj = own(WINDOW_SUBJECT, cell);
  if (st === 'not_open' && parseWhen(opens) === null) return `${subj} isn't open yet.`;
  return `${subj} ${st === 'not_open' ? 'opens' : 'closed'} on ${env.whenDisp(st === 'not_open' ? opens : closes)}.`;
}
/** window_closed_tier: window_closed for a calibration tier's write on one axis ('pm' | 'pot' | 'both'). The Group Chief's pass is its group's alone. */
export async function windowClosedTier(s: LateStore, env: LateEnv, tier: string, axis: string, cycleId: number | null = null, scope: unknown = null): Promise<string | null> {
  let sc = scope;
  if (tier === 'group') {
    if (env.hasRequestContext() && truthy(env.sessionUserId()) && (await env.currentUser())?.isSuper) return null;
    sc = scope === null || scope === undefined ? null
      : (typeof scope === 'string' ? [scope] : (scope as unknown[])).filter(truthy).map((x) => (String(x).startsWith(GC_SCOPE_PREFIX) ? pyStr(x) : GC_SCOPE_PREFIX + pyStr(x)));
  }
  const cells = [...(axis === 'pm' || axis === 'both' ? [own(TIER_PM, tier)] : []), ...(axis === 'pot' || axis === 'both' ? [own(TIER_POT, tier)] : [])];
  for (const c of cells) {
    const msg = c ? await windowClosed(s, env, c, cycleId, null, null, sc) : null;
    if (msg) return msg;
  }
  return null;
}
/** _late_refusal: the writer's re-ask. `u` is NEVER read: the acting user is the session user (review M3). */
export async function lateRefusal(s: LateStore, env: LateEnv, _u: unknown, tier: string, axis: string, cycleId: number | null, ctx: Parameters<typeof lateCtxScopes>[0] = null, scope: unknown = null): Promise<string | null> {
  return windowClosedTier(s, env, tier, axis, cycleId, scope !== null && scope !== undefined ? scope : lateCtxScopes(ctx));
}
