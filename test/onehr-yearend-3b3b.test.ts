import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as read from '../packs/performance/onehr/yearend-tbox-round2-read-service';
import type { JoinRow, R2Row } from '../packs/performance/onehr/yearend-tbox-round2-model';

// Year-End slice 3b-3 part 2a: Talent Box Round 2's READ MODEL (OneHR app.py @ cc994df2), held to OneHR's own Python
// (scripts/onehr-parity/yearend_3b3b.py derives the fixture; synthetic rows only). Every case of the cases file replays through a
// world -> store adapter; the Flask objects and the 13 seams are stubbed exactly as the oracle stubs them.
// WHICH CYCLE: the oracle reads cycle 1 (the live is_active=1 cycle) for the population rule and the `active_cycle_id` port (stub 8) for
// everything else. OneHR has one active cycle; here both come from the one world, which is loaded the way the fixture's `seed` + `world` say.
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface Call { fn?: string; args?: unknown[]; me?: number; values?: Record<string, string>; noRequest?: boolean; sameRequest?: boolean; cache?: Record<string, unknown>; pin?: number[]; kw?: Record<string, unknown>; exec?: string }
interface Stubs { assist?: boolean; tm_on?: boolean; quick_start?: boolean; window_msg?: string | null; units?: number; scope_tier?: string; no_period?: boolean; active_cycle?: number | null; ability_off?: unknown; resolve_abort_at?: number; company_short?: Record<string, string> }
interface Case { id: string; guards: string[]; world: Record<string, Row[]>; ctx: any; stubs: Stubs; calls: Call[] } // eslint-disable-line @typescript-eslint/no-explicit-any
const PAR = join(__dirname, '..', 'scripts', 'onehr-parity');
const CASES: Case[] = JSON.parse(readFileSync(join(PAR, 'cases-yearend-3b3b.json'), 'utf8')).cases;
const FIX = JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-3b3b-cc994df2.json'), 'utf8'));
const EXPECTED = new Map<string, any>(FIX.results.map((r: { id: string; expected: unknown }) => [r.id, r.expected])); // eslint-disable-line @typescript-eslint/no-explicit-any
const DEFAULT_NOW = '2026-12-10 12:00:00';
const DEFAULT_CONFIRMED = '2020-01-01';
const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const norm = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

const COLS: Record<string, string[]> = {
  tb_rounds: ['id', 'period_id', 'cycle_id', 'business_group', 'company', 'forecast_pct', 'actual_pct', 'curve_before', 'curve_after', 'r1_taken_at', 'actual_set_at', 'actual_set_by',
    'actual_remark', 'mode', 'opened_at', 'opened_by', 'remark', 'due_at', 'cleared_bg_lock', 'emailed_at', 'reminded_at', 'locked_at', 'locked_by'],
  tb_round1_marks: ['round_id', 'subject_id', 'perf_band', 'pot_band', 'category'],
  talent_box_bu_locks: ['id', 'period_id', 'cycle_id', 'business_group', 'company', 'locked_at', 'locked_by'],
};
const full = (cols: string[], r: Row): Row => Object.fromEntries(cols.map((c) => [c, r[c] !== undefined ? r[c] : c === 'cleared_bg_lock' ? 0 : null]));
const byCompany = (a: Row, b: Row): number => (a.company < b.company ? -1 : a.company > b.company ? 1 : 0);

/** The in-memory world: SQLite's rows, read through the store's batched questions. */
class MemoryReadStore implements read.ReadStore {
  t: Record<string, Row[]> = {};
  constructor(world: Record<string, Row[]>, private seed: Record<string, Row[]>) {
    for (const n of ['users', 'cycles', 'calib_unit_joins', 'app_settings', 'pm_pbt_achievement', 'pm_calibration_sessions', 'calibration_sessions', 'leader_releases', 'result_releases',
      'talent_releases', 'cycle_exclusions', 'offline_results', 'cycle_participants', 'cycle_windows', 'user_roles', 'user_role_modules']) this.t[n] = [...(seed[n] ?? []), ...(world[n] ?? [])].map((r) => ({ ...r }));
    for (const n of Object.keys(COLS)) this.t[n] = (world[n] ?? []).map((r) => full(COLS[n], r));
    for (const u of this.t.users) { if (u.is_demo === undefined) u.is_demo = 0; if (!("confirmation_date" in u) && !("user_role_id" in u)) u.confirmation_date = DEFAULT_CONFIRMED; }
    this.fillIds('tb_rounds'); this.fillIds('talent_box_bu_locks');
  }
  fillIds(n: string): void { let top = Math.max(0, ...this.t[n].map((r) => (typeof r.id === 'number' ? r.id : 0))); for (const r of this.t[n]) if (r.id === null) r.id = ++top; }
  async populationCounts(bg: string): Promise<ReadonlyMap<string, number>> {
    const t = this.t;
    const act = t.cycles.filter((c) => c.is_active === 1).sort((a, b) => a.id - b.id)[0];
    const roleModules = new Map<number, Set<string>>();
    for (const m of t.user_role_modules) { if (!roleModules.has(m.role_id)) roleModules.set(m.role_id, new Set()); roleModules.get(m.role_id)!.add(m.module); }
    const opens = new Set<number>([...roleModules].filter(([, ms]) => read.UROLE_REVIEW_MODULES.some((x) => ms.has(x))).map(([id]) => id));
    const firstOf = (b: string): number | null => t.user_roles.filter((r) => r.builtin === b).sort((x, y) => x.id - y.id)[0]?.id ?? null;
    const cp = (mode: string): Set<number | string> => new Set(t.cycle_participants.filter((r) => act && r.cycle_id === act.id && r.mode === mode).map((r) => r.subject_id));
    const f: read.PopulationFacts = {
      minJobGrade: act ? act.min_job_grade ?? null : null, hasCycle: !!act, exclusions: act ? t.cycle_exclusions.filter((x) => x.cycle_id === act.id) : [],
      offline: new Set(t.offline_results.filter((r) => act && r.cycle_id === act.id && r.scope === 'pmtm' && r.status === 'current').map((r) => r.subject_id)),
      added: cp('add'), removed: cp('remove'), roleOpens: opens, fullRole: firstOf('full'), basicRole: firstOf('basic'),
      serviceSwitchOn: t.app_settings.some((s) => s.key === read.UROLE_SERVICE_KEY && s.value === '1'), todayMyt: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10),
    };
    const n = new Map<string, number>();
    for (const u of t.users) {
      if (u.business_group !== bg || u.role === 'admin' || !(u.company ?? '') || !read.inPopulation(u, f)) continue;
      n.set(u.company, (n.get(u.company) ?? 0) + 1);
    }
    return n;
  }
  async patByCompany(pid: number, bg: string): Promise<ReadonlyMap<string, number | null>> {
    const m = new Map<string, number | null>();
    for (const r of this.t.pm_pbt_achievement) if (r.cycle_id === pid && r.business_group === bg && (r.company ?? '') !== '') m.set(r.company, r.achievement_pct);
    return m;
  }
  async roundsOfBg(pid: number, bg: string): Promise<readonly R2Row[]> { return this.t.tb_rounds.filter((r) => r.period_id === pid && r.business_group === bg).sort(byCompany) as R2Row[]; }
  async anyBgceoRound(pid: number, bg: string): Promise<boolean> { return this.t.tb_rounds.some((r) => r.period_id === pid && r.business_group === bg && r.mode === 'bgceo'); }
  async wholeLocked(pid: number, cid: number | null, bg: string): Promise<boolean> {
    const lk = (tbl: string, c: number | null): boolean => c !== null && this.t[tbl].some((r) => r.cycle_id === c && r.tier === 'bgceo' && r.scope_key === bg && r.locked_at !== null && r.locked_at !== undefined);
    return lk('pm_calibration_sessions', pid) && lk('calibration_sessions', cid);
  }
  async releasedCompanies(pid: number, cid: number | null, bg: string): Promise<ReadonlySet<string>> {
    const ids = new Set<number>();
    for (const tbl of ['leader_releases', 'result_releases', 'talent_releases']) for (const r of this.t[tbl]) if ((r.cycle_id === pid || (cid !== null && r.cycle_id === cid)) && this.t.users.some((u) => u.id === r.subject_id && u.business_group === bg)) ids.add(r.subject_id);
    return new Set(this.t.users.filter((u) => ids.has(u.id)).map((u) => u.company || ''));
  }
  async roundsById(ids: readonly number[]): Promise<readonly R2Row[]> { return this.t.tb_rounds.filter((r) => ids.includes(r.id)) as R2Row[]; }
  async marksOf(ids: readonly number[]): Promise<readonly read.Mark[]> { return this.t.tb_round1_marks.filter((m) => ids.includes(m.round_id)) as read.Mark[]; }
  async joinRows(): Promise<readonly JoinRow[]> { return this.t.calib_unit_joins as JoinRow[]; }
  async buLockCompanies(pid: number, bg: string): Promise<readonly string[]> { return this.t.talent_box_bu_locks.filter((r) => r.period_id === pid && r.business_group === bg).map((r) => r.company); }
  async settings(keys: readonly string[]): Promise<Readonly<Record<string, string | null>>> {
    return Object.fromEntries(keys.map((k) => [k, this.t.app_settings.find((s) => s.key === k)?.value ?? null]));
  }
  async windowRow(cid: number, cell: string): Promise<{ opens_at: string | null; closes_at: string | null } | null> {
    const rows = this.t.cycle_windows.filter((r) => r.cycle_id === cid && r.cell === cell);
    return rows.length ? rows[rows.length - 1] as never : null;
  }
  async cycleOpenByDate(cid: number): Promise<boolean> { const c = this.t.cycles.find((x) => x.id === cid); return !!(c && c.open_by_date); }
  exec(sql: string): void {
    if (sql === 'DELETE FROM tb_rounds') { this.t.tb_rounds = []; return; }
    const m = /^INSERT INTO tb_rounds\((.*?)\) VALUES \((.*)\)$/.exec(sql);
    if (!m) throw new Error(`unsupported exec: ${sql}`);
    const cols = m[1].split(',').map((s) => s.trim());
    const vals = m[2].split(/,\s*(?=(?:[^']*'[^']*')*[^']*$)/).map((s) => (s.startsWith("'") ? s.slice(1, -1) : Number(s)));
    this.t.tb_rounds.push(full(COLS.tb_rounds, Object.fromEntries(cols.map((c, i) => [c, vals[i]]))));
  }
}

const REQ_FREE = (): read.Req => ({ on: true, values: {}, cache: new Map() });
async function run(c: Case, mutateEnv?: (e: read.ReadEnv) => read.ReadEnv): Promise<unknown> {
  const st = c.stubs;
  const store = new MemoryReadStore(c.world, FIX.seed);
  const users = new Map<number, Row>(store.t.users.map((u) => [u.id, { ...u, is_demo: u.is_demo ?? 0 }]));
  let hooks: unknown[][] = [];
  let resolves = 0;
  let me: Row | null = null;
  const env0: read.ReadEnv = {
    nowMyt: () => DEFAULT_NOW, activeCycleId: () => ('active_cycle' in st ? st.active_cycle : 8) as number, activePmPeriod: () => (st.no_period ? null : { id: 7 }),
    companyShort: (co) => (st as { company_short?: Record<string, string> }).company_short?.[co] ?? null, displayCompany: (_b, co) => co,
    assistOn: (u) => { hooks.push(['assistOn', u.id]); return st.assist ?? true; },
    moduleOn: (k) => { hooks.push(['moduleOn', k]); return st.tm_on ?? true; },
    quickStartPass: (cell) => { hooks.push(['quickStart', cell]); return st.quick_start ?? false; },
    windowClosed: (cell) => { hooks.push(['windowClosed', cell]); return st.window_msg ?? null; },
    tierOf: (u) => { hooks.push(['tierOf', u.id]); return st.scope_tier === 'bgceo' ? [['bgceo', 'BGA']] : st.scope_tier === 'buceo' ? [['buceo', 'CoA']] : []; },
    resolve: (_u, bg) => { resolves += 1; hooks.push(['talentBoxResolve', 'bgceo', false, bg]); return st.resolve_abort_at === resolves ? null : copy(c.ctx); },
    fitOff: (u) => { hooks.push(['abilityOff', u.id, 'bg.fit']); return !!st.ability_off; },
    calibScopeUnits: (k, p) => { hooks.push(['calibScopeUnits', k, p]); return st.units ?? 1; },
    urlFor: (n) => `/${n}`, currentUser: () => me as never,
  };
  const env = mutateEnv ? mutateEnv(env0) : env0;
  let req = REQ_FREE();
  const out: unknown[] = [];
  for (const call of c.calls) {
    hooks = [];
    if (!call.sameRequest) req = REQ_FREE();
    req.on = !call.noRequest;
    for (const [k, v] of Object.entries(call.cache ?? {})) req.cache.set(k, copy(v));
    req.values = { ...(call.values ?? {}) };
    const who = call.me ?? ((call.args ?? []).find((a) => a && typeof a === 'object' && Object.keys(a as object).length === 1 && '$user' in (a as object)) as { $user: number } | undefined)?.$user;
    me = who ? users.get(who) ?? null : null;
    const args = (call.args ?? []).map((a): any => { // eslint-disable-line @typescript-eslint/no-explicit-any
      if (a && typeof a === 'object' && !Array.isArray(a) && Object.keys(a as object).length === 1) {
        const k = Object.keys(a as object)[0];
        if (k === '$db') return null;
        if (k === '$ctx') return copy(c.ctx);
        if (k === '$user') return users.get((a as Record<string, number>).$user) ?? null;
        if (k === '$marks') return Object.fromEntries(Object.entries((a as Record<string, Record<string, unknown>>).$marks).map(([i, v]) => [Number(i), v]));
      }
      return copy(a);
    });
    const hasDb = !!(call.args ?? [])[0] && typeof (call.args ?? [])[0] === "object" && "$db" in ((call.args ?? [])[0] as object);
    const a = hasDb ? args.slice(1) : args; // drop the $db slot
    let res: Record<string, unknown>;
    try {
      if (call.exec) { store.exec(call.exec); res = { ret: 'exec' }; } else {
        let ret: unknown;
        const rule = (): Promise<read.CalibRule> => read.loadCalibRule(store);
        switch (call.fn) {
          case '_tb_rounds_for_bg': ret = await read.tbRoundsForBg(store, env, a[0], a[1]); break;
          case '_tb_round_open_pushed': ret = await read.tbRoundOpenPushed(store, env, a[0], a[1]); break;
          case '_tb_round1_view': ret = await read.tbRound1View(store, a[0]); break;
          case '_tb_round_day': ret = read.tbRoundDay(a[0], a[1]); break;
          case '_tb_round_pushed': ret = await read.tbRoundPushed(store, env, req, a[0], a[1]); break;
          case '_tb_round_unit_view': ret = read.tbRoundUnitView(args[0]); break;
          case '_tb_round_bg_view': ret = await read.tbRoundBgView(store, env, req, a[0], a[1], a[2]); break;
          case '_tb_round_steps': ret = await read.tbRoundSteps(store, env, req, a[0]); break;
          case '_journey_talent_box_scope': ret = await read.journeyTalentBoxScope(store, env, req, a[0], false, !!call.kw?.exists); break;
          case '_tb_round_perf_curve': ret = read.tbRoundPerfCurve(await rule(), args[0], args[1], args[2]); break;
          case '_tb_round_pat_words': ret = read.tbRoundPatWords(args[0]); break;
          case '_tb_round_brief': ret = read.tbRoundBrief(args[0]); break;
          case '_tb_round_say': ret = read.tbRoundSay(args[0]); break;
          case '_tb_r2_curve_dict': ret = read.tbR2CurveDict(await rule(), args[0], args[1], args[2], args[3], args[4], args[5]); break;
          case '_tb_initials': ret = read.tbInitials(args[0]); break;
          case '_tb_r2_as_round1': read.tbR2AsRound1(await rule(), args[0], args[1], args[2]); ret = null; break;
          case '_journey_talent_box_company': ret = await read.journeyTalentBoxCompany(store, env, req); break;
          case 'window_state': ret = await read.windowState(store, env, a[0]); break;
          default: throw new Error(`unknown fn ${call.fn}`);
        }
        res = { ret: call.fn === '_tb_r2_as_round1' ? null : ret };
        if (call.fn === '_tb_r2_as_round1') res = { ret: null };
        for (const i of call.pin ?? []) (res.after ??= [] as unknown[]) && (res.after as unknown[]).push(norm(args[i]));
      }
    } catch (e) {
      const n = (e as Error).name;
      if (!['KeyError', 'ValueError', 'TypeError', 'ZeroDivisionError', 'AttributeError'].includes(n)) throw e;
      res = { raised: n };
    }
    res.hooks = hooks;
    res.txOpen = false;
    const tables: Record<string, Row[]> = {};
    const dump: [string, (a: Row, b: Row) => number][] = [['tb_rounds', (x, y) => x.id - y.id], ['tb_round1_marks', (x, y) => x.round_id - y.round_id || x.subject_id - y.subject_id], ['talent_box_bu_locks', (x, y) => x.id - y.id]];
    for (const [n, cmp] of dump) if (store.t[n].length) tables[n] = [...store.t[n]].sort(cmp);
    res.tables = tables;
    out.push(norm(res));
  }
  return { calls: out };
}

describe('Year-End 3b-3 2a: Round 2 read model parity', () => {
  it('has every case in the fixture', () => { expect(EXPECTED.size).toBe(CASES.length); expect(CASES.length).toBe(241); });
  for (const c of CASES) {
    it(c.id, async () => {
      const got = (await run(c)) as { calls: Record<string, unknown>[] };
      const want = copy(EXPECTED.get(c.id));
      // The oracle's tb_round1 dump of an exec'd world is the committed table: both sides read the same rows.
      expect(norm(got)).toEqual(want);
    });
  }
});
