import * as baseModel from '../../packs/performance/onehr/yearend-late-pass-model';
import {
  type LateEnv, type LatePassRow, type LateStore, type ScopePeople,
} from '../../packs/performance/onehr/yearend-late-pass-model';
import { parseWhen as parseWhenR2 } from '../../packs/performance/onehr/yearend-tbox-round2-model';
import { whenDisp } from '../../packs/performance/onehr/midyear-checkin-model';

// Year-End slice 4a part 2: the world -> store adapter and the case runner shared by the replay (test/onehr-yearend-4a.test.ts) and, in part 3, the TS
// mutant sweep. No vitest import. The world is the oracle's (scripts/onehr-parity/yearend_4a.py): users, cycles, buceo_seats, calib_bu_groups,
// calib_bu_group_people, pm_calibration_group_members, cycle_windows, late_passes, the four release tables and calib_unit_joins.
// THE TWINS of OneHR's SQL (the oracle runs the live text over the live DDL): calib_pool_sql (ONEHR_CALIBU off: business_group=? AND company=?),
// buceo_box_sql (NOT a BU CEO seated over their own unit, NOT a BG CFO), bu_group_member_sql / _bu_group_member_on (the group exists, its calibrator is
// not the person unless kept, and the group's people name them). The worlds hold no calib_bu_group_units / _out / _left, no panels and no calibration
// sessions, so the department and "everyone left" tiers, the keep-locked rule and the BG CFO exception read nothing: they are false here by absence.
// `_late_released` has no model function (the model reaches it through `lateLapsed`), so its 12 cases exercise this memory twin directly (review NIT-4).
export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Call { fn?: string; args?: unknown[]; me?: number; method?: string; noRequest?: boolean; noSession?: boolean; exec?: string; kw?: Record<string, unknown> }
export interface Stubs { now?: string; reopen?: boolean; added?: boolean; quick_start?: boolean; kpi_runs?: boolean; active_cycle?: number | null; gh_lm?: { company: string | null }[]; gh_hod?: { company: string | null }[] }
export interface Case { id: string; guards: string[]; world: Record<string, Row[]>; stubs: Stubs; calls: Call[] }
export const DEFAULT_NOW = '2026-12-10 12:00:00';
export const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
export const norm = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

const PASS_DEFAULTS: Row = { subject_id: null, scope_key: null, tier: null, business_group: null, until_at: null, reason: null, given_by: null, given_at: null, parent_id: null, closed_at: null, closed_by: null, close_kind: null, emailed_at: null };
const PASS_COLS = ['id', 'cycle_id', 'user_id', 'cell', 'subject_id', 'scope_key', 'tier', 'business_group', 'until_at', 'reason', 'given_by', 'given_at', 'parent_id', 'closed_at', 'closed_by', 'close_kind', 'emailed_at'];
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** 'YYYY-MM-DD HH:MM:SS' of an epoch-ms wall clock. */
export const fmtSec = (t: number): string => { const d = new Date(t); return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`; };
const HOUR = 3600_000;

export class MemoryLateStore implements LateStore {
  t: Record<string, Row[]> = {};
  constructor(world: Record<string, Row[]>, private activeCycle: () => number | null) {
    for (const [k, v] of Object.entries(world)) this.t[k] = copy(v);
    this.t.late_passes = (this.t.late_passes ?? []).map((r) => { const o: Row = {}; for (const c of PASS_COLS) o[c] = c in r ? r[c] : PASS_DEFAULTS[c] ?? null; return o; });
  }
  rows(n: string): Row[] { return this.t[n] ?? []; }
  private cid(c: number | null): number | null { return c || this.activeCycle(); }
  async released(cid: number, sid: number, who: 'employee' | 'leader'): Promise<boolean> {
    const tabs = who === 'employee' ? ['result_releases', 'talent_releases'] : ['result_releases', 'talent_releases', 'leader_releases'];
    return tabs.some((n) => this.rows(n).some((r) => r.cycle_id === cid && r.subject_id === sid));
  }
  /** bu_group_member_sql / _bu_group_member_on for one group id over users `u`. */
  private groupMember(u: Row, gid: number): boolean {
    const g = this.rows('calib_bu_groups').find((x) => x.id === gid);
    if (!g || g.calibrator_id === null || g.calibrator_id === undefined || g.calibrator_id === u.id) return false; // `<>`: NULL is not true; kept (_bu_kept_sql) reads no sessions here
    return this.rows('calib_bu_group_people').some((p) => p.group_id === gid && p.user_id === u.id);
  }
  private inPeople(u: Row, p: ScopePeople): boolean {
    switch (p.kind) {
      case 'gc': return this.rows('pm_calibration_group_members').some((m) => m.group_id === p.gid && m.subject_id === u.id);
      case 'hod': return u.hod_id !== null && u.hod_id !== undefined && u.hod_id === p.hid;
      case 'bg': return p.bg !== null && u.business_group === p.bg;
      case 'grp': return p.bg !== null && u.business_group === p.bg && this.groupMember(u, p.gid);
      case 'unit': {
        if (p.bg === null || p.scope === null || u.business_group !== p.bg || u.company !== p.scope) return false;
        return !this.rows('buceo_seats').some((s) => s.user_id === u.id && s.business_group === u.business_group && s.company === u.company); // buceo_box_sql; the BG CFO exception reads no panels
      }
    }
  }
  async leaderReleased(cid: number, people: ScopePeople): Promise<boolean> {
    const users = this.rows('users');
    return this.rows('leader_releases').some((l) => l.cycle_id === cid && users.some((u) => u.id === l.subject_id && this.inPeople(u, people)));
  }
  async passRows(q: Parameters<LateStore['passRows']>[0]): Promise<LatePassRow[]> {
    if (q.scopes !== null && !q.scopes.length) throw new Error('IN () is rejected by Postgres: the model must return [] first'); // the model's empty-scope early return is what the real store relies on
    const out = this.rows('late_passes').filter((p) => {
      if (p.cycle_id !== q.cycleId || !q.cells.includes(p.cell) || p.user_id !== q.userId || p.closed_at !== null) return false;
      if (p.until_at === null || !(p.until_at > q.nowUtc)) return false; // string compare, as SQLite
      const s = q.subjectId;
      if (s?.kind === 'eq' && p.subject_id !== s.id) return false;
      if (s?.kind === 'gradeh' && !(p.subject_id === null || p.subject_id === p.user_id || (s.id !== null && p.subject_id === s.id))) return false;
      if (q.scopes !== null && !(p.scope_key !== null && q.scopes.includes(p.scope_key))) return false;
      return true;
    });
    return copy(out.sort((a, b) => b.id - a.id)) as LatePassRow[];
  }
  async ghReleasedUnits(cid: number, units: readonly string[]): Promise<ReadonlySet<string>> {
    return new Set(this.rows('gradeh_releases').filter((r) => r.cycle_id === cid && units.includes(r.unit)).map((r) => r.unit as string));
  }
  async userCompany(id: number): Promise<string | null | undefined> { const u = this.rows('users').find((x) => x.id === id); return u ? u.company ?? null : undefined; }
  async windowDates(cycleId: number | null, cell: string): Promise<[string | null, string | null]> {
    const cid = this.cid(cycleId);
    const r = cid ? this.rows('cycle_windows').find((w) => w.cycle_id === cid && w.cell === cell) : undefined;
    return [r?.opens_at || null, r?.closes_at || null];
  }
  async cycleOpensByDate(cycleId: number | null): Promise<boolean> {
    const cid = this.cid(cycleId);
    return !!cid && !!this.rows('cycles').find((c) => c.id === cid)?.open_by_date;
  }
  async calibJoinMembers(cid: number, bg: string, company: string): Promise<readonly string[] | null> {
    const js = this.rows('calib_unit_joins').filter((j) => j.cycle_id === cid && j.business_group === bg);
    const me = js.find((j) => j.company === company);
    if (!me) return null;
    const mem = js.filter((j) => j.lead === me.lead).map((j) => j.company as string).sort();
    const all = [me.lead as string, ...mem.filter((m) => m !== me.lead)];
    return all.length > 1 ? all : null;
  }
  async cycleById(cycleId: number): Promise<unknown | null> { return this.rows('cycles').find((c) => c.id === cycleId) ?? null; }
}

/** The sp-* cases compare a SQL text: the three short branches exactly, the long two by their branch (the SQL text itself is OneHR's, not ported). */
export const SP_GRP = '<grp: business_group + bu_group_member_sql>';
export const SP_UNIT = '<unit: calib_pool_sql single + buceo_box_sql>';
export function spRet(p: ScopePeople): [string, unknown[]] {
  switch (p.kind) {
    case 'gc': return ['u.id IN (SELECT subject_id FROM pm_calibration_group_members WHERE group_id=?)', [p.gid]];
    case 'hod': return ['u.hod_id=?', [p.hid]];
    case 'bg': return ['u.business_group=?', [p.bg]];
    case 'grp': return [SP_GRP, [p.bg, p.gid]];
    case 'unit': return [SP_UNIT, [p.bg, p.scope]];
  }
}
export function normExpectedSp(x: unknown): unknown {
  if (Array.isArray(x) && x.length === 2 && typeof x[0] === 'string' && Array.isArray(x[1])) {
    if (x[0].startsWith('u.business_group=? AND u.id IN (SELECT u_.id FROM')) return [SP_GRP, x[1]];
    if (x[0].startsWith('u.business_group=? AND u.company=? AND (NOT EXISTS')) return [SP_UNIT, x[1]];
  }
  return x;
}

export interface RunOpts { env?: (e: LateEnv) => LateEnv; model?: typeof baseModel; store?: (s: LateStore) => LateStore }
export async function run(c: Case, opts: RunOpts | ((e: LateEnv) => LateEnv) = {}): Promise<unknown> {
  const o: RunOpts = typeof opts === 'function' ? { env: opts } : opts;
  const m = o.model ?? baseModel;
  const mutateEnv = o.env;
  const st = c.stubs;
  const activeCycle = (): number | null => ('active_cycle' in st ? (st.active_cycle as number | null) : 8);
  const mem = new MemoryLateStore(c.world, activeCycle);
  const store: LateStore = o.store ? o.store(mem) : mem;
  const users = new Map<number, Row>((c.world.users ?? []).map((u) => [u.id, u]));
  let hooks: unknown[][] = [];
  let me: Row | null = null;
  let call: Call = {};
  const cl_me = (): number | null => call.me ?? null; // the SESSION's user id, which may name no user row
  const nowMyt = () => st.now ?? DEFAULT_NOW;
  const env0: LateEnv = {
    activeCycleId: async () => activeCycle(),
    nowMyt,
    nowUtc: () => fmtSec((parseWhenR2(nowMyt()) as number) - 8 * HOUR),
    hasRequestContext: () => !call.noRequest,
    sessionUserId: () => (cl_me() && !call.noSession ? cl_me() : null),
    currentUser: async () => (me ? { id: me.id, isSuper: me.role === 'admin' && !me.admin_bg } : null),
    requestMethod: () => call.method ?? 'GET',
    activeCycle: async () => ({ id: activeCycle(), name: 'Synthetic' }),
    kpiSettingRuns: () => st.kpi_runs ?? true,
    reopenPass: async (cell, cid, sid) => { hooks.push(['reopenPass', cell, cid, sid]); return st.reopen ?? false; },
    addedPass: async (cell, cid, sid) => { hooks.push(['addedPass', cell, cid, sid]); return st.added ?? false; },
    quickStartPass: async (cell, cid, sid, scope) => { hooks.push(['quickStart', cell, cid, sid, scope]); return st.quick_start ?? false; },
    pinEnsure: async (cell, cid, sid, by) => { hooks.push(['pinEnsure', cell, cid, sid, by]); },
    ghLmPeople: async () => copy(st.gh_lm ?? []),
    ghHodScope: async () => copy(st.gh_hod ?? []),
    whenDisp: (raw) => whenDisp(raw),
  };
  const env = mutateEnv ? mutateEnv(env0) : env0;
  const out: unknown[] = [];
  for (const cl of c.calls) {
    call = cl; hooks = [];
    me = cl.me ? users.get(cl.me) ?? null : null;
    const args: any[] = (cl.args ?? []).map((a) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      if (a && typeof a === 'object' && !Array.isArray(a) && Object.keys(a as object).length === 1) {
        const k = Object.keys(a as object)[0];
        const v = (a as Record<string, unknown>)[k];
        if (k === '$db') return null;
        if (k === '$user') return users.get(v as number) ?? null;
        if (k === '$datetime') return parseWhenR2(v as string);
      }
      return copy(a);
    });
    const hasDb = !!(cl.args ?? [])[0] && typeof (cl.args ?? [])[0] === 'object' && '$db' in ((cl.args ?? [])[0] as object);
    const a = hasDb ? args.slice(1) : args;
    let res: Record<string, unknown>;
    try {
      let ret: unknown;
      switch (cl.fn) {
        case '_late_scopes': ret = m.lateScopes(a[0]); break;
        case '_late_released': ret = await store.released(a[0], a[1], a[2]); break;
        case '_late_scope_people': ret = spRet(m.lateScopePeople(a[0], a[1], a[2])); break;
        case '_late_leader_out': ret = await m.lateLeaderOut(store, a[0], a[1], a[2], a[3]); break;
        case '_late_lapsed': ret = await m.lateLapsed(store, env, a[0]); break;
        case '_late_held_rows': ret = await m.lateHeldRows(store, env, a[0], a[1], a[2], a[3], a[4]); break;
        case '_late_pass': ret = await m.latePass(store, env, a[0], a[1], a[2], a[3]); break;
        case '_late_ctx_scopes': ret = m.lateCtxScopes(a[0]); break;
        case '_late_unit_scopes': ret = await m.lateUnitScopes(store, a[0], a[1], a[2]); break;
        case '_late_refusal': ret = await m.lateRefusal(store, env, a[0], a[1], a[2], a[3], a[4], a[5]); break;
        case 'window_closed': ret = await m.windowClosed(store, env, a[0], a[1], a[2], a[3], a[4], a[5]); break;
        case 'window_closed_tier': ret = await m.windowClosedTier(store, env, a[0], a[1], a[2], a[3]); break;
        default: throw new Error(`unknown fn ${cl.fn}`);
      }
      res = { ret };
    } catch (e) {
      const n = (e as Error).name;
      if (!['KeyError', 'ValueError', 'TypeError', 'ZeroDivisionError', 'AttributeError'].includes(n)) throw e;
      res = { raised: n };
    }
    res.hooks = hooks;
    res.txOpen = false;
    const tables: Record<string, Row[]> = {};
    if (mem.t.late_passes.length) tables.late_passes = [...mem.t.late_passes].sort((x, y) => x.id - y.id);
    res.tables = tables;
    out.push(norm(res));
  }
  return { calls: out };
}
