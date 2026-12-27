import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as baseModel from '../../packs/performance/onehr/yearend-late-close-model';
import type { CgGroup, CloseEnv, CloseQuery, CloseStore, SessionTable } from '../../packs/performance/onehr/yearend-late-close-model';
import { buildBuGroups, cgTboxState, hodSeatKinds, type BuGroupsWorld } from '../../packs/performance/onehr/yearend-calibration-group-service';
import { bgClosed, type HodSession, type HodWorld } from '../../packs/performance/onehr/midyear-hod-review-model';
import { inPopulation, populationFacts, type PopulationTables } from '../../packs/performance/onehr/yearend-tbox-round2-read-service';
import { myt, parseWhen, roundUnitOpen, type R2Ports } from '../../packs/performance/onehr/yearend-tbox-round2-model';
import type { CalibSession } from '../../packs/performance/onehr/yearend-talent-move-service';
import { buildTables, execSql, type Case as BaseCase } from './yearend-4d-world';

// Year-End slice 4b part 1: the world -> store adapter and the case runner for the late-pass CLOSE (scripts/onehr-parity/yearend_4b.py).
// No vitest import. The world is the oracle's: the 4d tables (live seed + the case's rows) plus late_passes, talent_box_bu_locks, calib_tbox_people,
// calib_tbox_locks and tb_rounds. THE TWINS of OneHR's SQL: calibration_population_sql / bgceo_box_sql / pm_calibration_population_sql through the
// 4a-4d population port (`inPopulation`), the seat holders through `hodSeatKinds`, `_bg_closed` through midyear-3's `bgClosed`. The caller commits:
// writes go to a working copy of late_passes, the call shows it (`tables`) and then it is rolled back (`committed`); an `exec` commits.
// Not wired into live services: the Postgres store and the lock hooks come with the later parts.
export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Call { fn?: string; args?: unknown[]; kw?: Record<string, unknown>; me?: number; noRequest?: boolean; sameRequest?: boolean; exec?: string }
export interface Stubs { now?: string; active_cycle?: number | null; pm_period?: number; no_period?: boolean; modules_off?: string[] }
export interface Case { id: string; guards: string[]; world: Record<string, Row[]>; stubs: Stubs; sql: string[]; calls: Call[] }
const PAR = join(__dirname, '..', '..', 'scripts', 'onehr-parity');
/** A JSON float with a whole value (the one `5.0` of al-hod-scope-int) reads as a JS integer: the reviver keeps its source text so the runner can hand `str(5.0)` to the port. */
class PyFloat { constructor(readonly source: string) {} }
const reviver = (_k: string, v: unknown, ctx?: { source?: string }): unknown => (typeof v === 'number' && ctx?.source && /^-?\d+\.\d+$/.test(ctx.source) && Number.isInteger(v) ? new PyFloat(ctx.source) : v);
export const loadCases = (): Case[] => (JSON.parse(readFileSync(join(PAR, 'cases-yearend-4b.json'), 'utf8'), reviver as never) as { cases: Case[] }).cases;
const unfloat = (v: unknown, asText: boolean): unknown => (v instanceof PyFloat ? (asText ? v.source : Number(v.source)) : Array.isArray(v) ? v.map((x) => unfloat(x, asText)) : v);
export const loadFixture = (): { seed: Record<string, Row[]>; results: { id: string; expected: { calls: Row[] } }[] } => JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-4b-cc994df2.json'), 'utf8'));
export const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
export const norm = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
export const DEFAULT_NOW = '2026-12-10 12:00:00';
const HOUR = 3600_000;
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const fmtSec = (t: number): string => { const d = new Date(t); return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`; };
const PASS_COLS = ['id', 'cycle_id', 'user_id', 'cell', 'subject_id', 'scope_key', 'tier', 'business_group', 'until_at', 'reason', 'given_by', 'given_at', 'parent_id', 'closed_at', 'closed_by', 'close_kind', 'emailed_at'];
const pass = (r: Row): Row => Object.fromEntries(PASS_COLS.map((c) => [c, c in r ? r[c] : null]));
const lit = (x: string): unknown => (/^'.*'$/.test(x) ? x.slice(1, -1) : x === 'NULL' ? null : Number(x));
const opErr = (m: string): Error => Object.assign(new Error(m), { name: 'OperationalError' });
const sCmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The statements 4b adds to 4d's: DROP TABLE, DELETE of the calibrator tables, UPDATE late_passes / calib_bu_groups; ids for the tables that number their rows. */
function exec4b(t: Record<string, Row[]>, dropped: Set<string>, q: string): void {
  let m: RegExpMatchArray | null;
  if ((m = q.match(/^DROP TABLE (\w+)$/))) { dropped.add(m[1]); return; }
  if ((m = q.match(/^DELETE FROM (calib_tbox_locks|calib_tbox_people)$/))) { t[m[1]] = []; return; }
  if ((m = q.match(/^UPDATE late_passes SET closed_at=('.*?'), closed_by=(\d+), close_kind=('.*?') WHERE cell=('.*?') AND user_id=(\d+)$/))) {
    for (const r of t.late_passes) if (r.cell === lit(m[4]) && r.user_id === Number(m[5])) { r.closed_at = lit(m[1]); r.closed_by = Number(m[2]); r.close_kind = lit(m[3]); }
    return;
  }
  if ((m = q.match(/^UPDATE calib_bu_groups SET active=0 WHERE id=(\d+)$/))) { for (const g of t.calib_bu_groups) if (g.id === Number(m[1])) g.active = 0; return; }
  execSql(t, q);
  if ((m = q.match(/^INSERT INTO (talent_box_bu_locks|calib_tbox_locks)\(/))) {
    const rows = t[m[1]]; const last = rows[rows.length - 1];
    if (last.id === undefined) last.id = Math.max(0, ...rows.slice(0, -1).map((r) => r.id as number)) + 1;
    if (m[1] === 'calib_tbox_locks' && last.locked_at === undefined) last.locked_at = '2000-01-01 00:00:00';
  }
}

export interface RunOpts { env?: (e: CloseEnv) => CloseEnv; model?: typeof baseModel; store?: (s: CloseStore) => CloseStore }
export async function run(c: Case, opts: RunOpts = {}): Promise<unknown> {
  const m = opts.model ?? baseModel;
  const seed = loadFixture().seed;
  const t = buildTables(c as unknown as BaseCase, seed);
  for (const k of ['late_passes', 'talent_box_bu_locks', 'calib_tbox_people', 'calib_tbox_locks', 'tb_rounds', 'pm_calibration_sessions', 'calibration_sessions', 'pm_calibration_groups']) t[k] = t[k] ?? [];
  t.late_passes = t.late_passes.map(pass);
  t.talent_box_bu_locks = t.talent_box_bu_locks.map((r, i) => ({ id: i + 1, ...r }));
  t.calib_tbox_locks = t.calib_tbox_locks.map((r, i) => ({ id: i + 1, ...r }));
  const dropped = new Set<string>();
  for (const q of c.sql) exec4b(t, dropped, q);
  const st = c.stubs;
  const nowMyt = st.now ?? DEFAULT_NOW;
  const nowMs = (parseWhen(nowMyt) as number) - 8 * HOUR;
  const activeCycle = (): number | null => ('active_cycle' in st ? (st.active_cycle as number | null) : 8);
  const period = (): number | null => (st.no_period ? null : st.pm_period ?? activeCycle());
  const users = (): Row[] => t.users;
  let hooks: unknown[][] = [];
  let call: Call = {};
  let reqCache = new Map<string, unknown>();
  let dirty = false;
  let work: Row[] = [];
  const idx = () => buildBuGroups(t as unknown as BuGroupsWorld);
  const facts = (modules?: readonly string[]) => populationFacts(t as unknown as PopulationTables, nowMs, modules);
  const sessTable = (tbl: SessionTable): Row[] => t[tbl];
  const ports = { cycleRounds: (id: number) => t.tb_rounds.filter((r) => r.period_id === id || r.cycle_id === id).map((r) => ({ ...r, mode: r.mode ?? null, locked_at: r.locked_at ?? null })) } as unknown as R2Ports; // the shipped roundUnitOpen reads only this
  const hodWorld = (cid: number): HodWorld => {
    const sessions: HodSession[] = [...t.pm_calibration_sessions.map((r) => ({ ...r, axis: 'pm' as const })), ...t.calibration_sessions.map((r) => ({ ...r, axis: 'pot' as const }))] as never;
    const groups = Object.fromEntries([...idx().all.values()].map((g) => [String(g.id), { name: g.name, units: g.units }]));
    return { ceo: [], cal: [], users: [], sessions, adjustments: [], tbLocks: t.talent_box_bu_locks as never,
      roundOpen: ports.cycleRounds(cid).filter((r) => roundUnitOpen(ports, cid, r.business_group, r.company)).map((r) => [r.business_group, r.company] as const),
      scopeKeys: {}, groups, pid: null, cid: null, modulesOn: [], windowClosed: () => null, latePass: () => false, overview: {}, liveStages: [], viewTier: null, reports: [], rows: {}, apply: () => null };
  };
  const mem: CloseStore = {
    markWrite() { dirty = true; }, // the CloseStore contract: an UPDATE ran (a real store's markWrite knows nothing of a missing table)
    async closeRows(q: CloseQuery) {
      if (dropped.has('late_passes')) throw opErr('no such table: late_passes');
      if (!q.cells.length) throw new Error('IN () is rejected by Postgres: the model must return first');
      dirty = true;
      let n = 0;
      for (const p of work) {
        if (p.cycle_id !== q.cycleId || p.user_id !== q.userId || !q.cells.includes(p.cell) || p.closed_at !== null) continue;
        if (q.running && !(p.until_at !== null && p.until_at > q.nowUtc)) continue;
        if (q.subjectIn !== null && !q.subjectIn.includes(p.subject_id)) continue;
        if (q.subjectEq !== null && p.subject_id !== q.subjectEq) continue;
        if (q.scopes !== null && !(p.scope_key !== null && q.scopes.includes(String(p.scope_key)))) continue;
        p.closed_at = q.nowUtc; p.closed_by = q.by; p.close_kind = q.kind; n++;
      }
      return n;
    },
    async closeScopes(q) {
      if (!q.scopes.length) throw new Error('IN () is rejected by Postgres: the model must return 0 first');
      if (dropped.has('late_passes')) throw opErr('no such table: late_passes');
      dirty = true;
      let n = 0;
      for (const p of work) {
        if (p.cycle_id !== q.cycleId || !q.cells.includes(p.cell) || p.closed_at !== null) continue;
        if (!(p.scope_key !== null && q.scopes.includes(String(p.scope_key)))) continue;
        if (!(p.until_at !== null && p.until_at > q.nowUtc)) continue;
        p.closed_at = q.nowUtc; p.closed_by = q.by; p.close_kind = 'used'; n++;
      }
      return n;
    },
    async sessLocked(tbl, cid, tier, key, bg) {
      return sessTable(tbl).some((r) => r.cycle_id === cid && r.tier === tier && String(r.scope_key) === key && bg !== null && r.business_group === bg && (r.locked_at ?? null) !== null);
    },
    async groupSessLocked(tbl, cid, key) {
      return sessTable(tbl).some((r) => r.cycle_id === cid && r.tier === 'group' && String(r.scope_key) === key && (r.locked_at ?? null) !== null);
    },
    async cycleNoPotential(cid) { return !!t.cycles.find((r) => r.id === cid)?.no_potential; },
    async bgUnits(bg) {
      const f = facts(); const n = new Map<string, number>();
      for (const u of users()) {
        if (bg === null || u.business_group !== bg || u.role === 'admin' || !(u.company ?? '') || !inPopulation(u, f)) continue;
        n.set(u.company, (n.get(u.company) ?? 0) + 1);
      }
      return [...n].sort((a, b) => sCmp(a[0], b[0])).map(([c, k]) => [c, String(k)] as const); // COUNT(*) as a Postgres bigint arrives: the model coerces
    },
    async buLocks(cid, bg) {
      return t.talent_box_bu_locks.filter((r) => (r.period_id === cid || r.cycle_id === cid) && bg !== null && r.business_group === bg).sort((a, b) => a.id - b.id).map((r) => ({ company: r.company, locked_at: r.locked_at ?? null }));
    },
    async hodsWithPeople(ids) {
      const f = facts();
      return new Set(users().filter((u) => u.hod_id !== null && u.hod_id !== undefined && ids.includes(u.hod_id) && u.role !== 'admin' && inPopulation(u, f, { bgceoBox: false })).map((u) => u.hod_id as number));
    },
    async hodsScored(ids, pid) {
      const f = facts(['pm']); const tg = new Set(t.pm_kpi_targets.filter((r) => r.cycle_id === pid).map((r) => r.subject_id));
      return new Set(users().filter((u) => u.hod_id !== null && u.hod_id !== undefined && ids.includes(u.hod_id) && u.role !== 'admin' && inPopulation(u, f, { bgceoBox: false }) && tg.has(u.id)).map((u) => u.hod_id as number));
    },
    async hodsLocked(axis, cyc, keys) {
      return new Set(sessTable(axis === 'pm' ? 'pm_calibration_sessions' : 'calibration_sessions').filter((r) => r.cycle_id === cyc && r.tier === 'hod' && (r.locked_at ?? null) !== null && keys.includes(String(r.scope_key))).map((r) => String(r.scope_key)));
    },
    async hodHolders() { const [ceo, cal] = hodSeatKinds(t as unknown as BuGroupsWorld, idx()); return new Set([...ceo, ...cal]); },
    async namedPeople() { return dropped.has('calib_tbox_people') ? new Set<number>() : new Set<number>(t.calib_tbox_people.map((r) => r.user_id)); },
    async namedOne(uid) { return !dropped.has('calib_tbox_people') && t.calib_tbox_people.some((r) => r.user_id === uid); },
    async tboxLock(cid, key) {
      if (dropped.has('calib_tbox_locks')) throw opErr('no such table: calib_tbox_locks');
      const r = t.calib_tbox_locks.find((x) => x.cycle_id === cid && x.scope_key === key);
      return r ? { locked_at: r.locked_at ?? null, locked_by: r.locked_by ?? null } : null;
    },
    async groups(): Promise<readonly CgGroup[]> {
      return [...idx().all.values()].map((g) => ({ id: g.id, business_group: g.business_group, calibrator_id: g.calibrator_id, company: g.company, units: g.units }));
    },
    async session(tbl, cid, tier, key) {
      const r = sessTable(tbl).filter((x) => x.cycle_id === cid && x.tier === tier && String(x.scope_key) === key).sort((a, b) => a.id - b.id)[0];
      return r ? ({ id: r.id, cycle_id: r.cycle_id, tier: r.tier, scope_key: r.scope_key, business_group: r.business_group ?? null, scope_label: r.scope_label ?? null, locked_at: r.locked_at ?? null, locked_by: r.locked_by ?? null } as CalibSession) : null;
    },
    async userName(id) { return (users().find((u) => u.id === id)?.full_name as string | undefined) ?? null; },
  };
  const store = opts.store ? opts.store(mem) : mem;
  const env0: CloseEnv = {
    activeCycleId: async () => activeCycle(),
    activePmPeriodId: async () => period(),
    cycleModuleOn: async (key) => { hooks.push(['moduleOn', key]); return !(st.modules_off ?? []).includes(key); },
    nowUtc: () => fmtSec(nowMs),
    cache: () => (call.noRequest ? new Map<string, unknown>() : reqCache),
    bgClosedBoth: async (cid, bg, company) => bgClosed(hodWorld(cid), 'both', cid, bg, company),
  };
  const env = opts.env ? opts.env(env0) : env0;
  const userOf = (id: number): Row | null => users().find((u) => u.id === id) ?? null;
  const dump = (rows: Row[]): Record<string, Row[]> => (dropped.has('late_passes') || !rows.length ? {} : { late_passes: [...rows].sort((a, b) => a.id - b.id) });
  const out: unknown[] = [];
  for (const cl of c.calls) {
    call = cl; hooks = []; dirty = false;
    if (!cl.sameRequest) reqCache = new Map();
    work = copy(t.late_passes);
    const args = (cl.args ?? []).filter((a) => !(a && typeof a === 'object' && !Array.isArray(a) && '$db' in (a as object))).map((a) => (a && typeof a === 'object' && !Array.isArray(a) && '$user' in (a as object) ? userOf((a as Row).$user) : a instanceof PyFloat ? a : copy(a)));
    const kw = (cl.kw ?? {}) as Row;
    for (let i = 0; i < args.length; i++) args[i] = unfloat(args[i], cl.fn === '_late_after_lock'); // str(5.0) is '5.0'; elsewhere a float is a number
    let res: Row;
    try {
      let ret: unknown;
      if ('exec' in cl) { exec4b(t, dropped, cl.exec as string); ret = 'exec'; } else {
        switch (cl.fn) {
          case '_late_close': ret = await m.lateClose(store, env, a0(args, 0) as number, args[1] as never, (args[2] ?? kw.kind ?? 'used') as string, { cycleId: (args[3] ?? kw.cycle_id) as number | null, subjectId: args[4] ?? kw.subject_id, scope: args[5] ?? kw.scope, by: (args[6] ?? kw.by ?? null) as number | null }); break;
          case '_late_close_scopes': ret = await m.lateCloseScopes(store, env, args[0] as string, args[1] as never, args[2] as number, (args[3] ?? null) as number | null); break;
          case '_late_sess_locked': ret = await m.lateSessLocked(store, args[0] as number, args[1] as SessionTable, args[2] as string, args[3] as string, args[4] as string | null); break;
          case '_late_scope_locked': ret = await m.lateScopeLocked(store, env, args[0] as number, args[1] as string, args[2] as string, args[3] as string | null); break;
          case 'cycle_has_potential': ret = await m.cycleHasPotential(store, env, args[0] as number | null); break;
          case '_late_group_locked': ret = await m.lateGroupLocked(store, env, args[0] as number, args[1] as never); break;
          case '_late_bg_units': { const [units, whole] = await m.lateBgUnits(store, env, args[0] as number, args[1] as string | null); ret = [units, whole]; break; }
          case '_st_day': ret = m.stDay(args[0]); break;
          case '_myt': ret = myt(args[0] as string); break;
          case 'hod_review_axes': { const r = await m.hodReviewAxes(store, env, args[0] as unknown[] | null); ret = Object.fromEntries([...r].map(([k, v]) => [String(k), v])); break; }
          case 'hod_review_submitted': ret = m.hodReviewSubmitted(args[0] as never); break;
          case 'cg_tbox_open_scopes': ret = Object.fromEntries((await m.cgTboxOpenScopes(store, env)).map((b) => [`${b.businessGroup}|${b.key}`, { calibrator_id: b.calibratorId, name: b.name, units: b.units }])); break;
          case '_bg_closed': ret = bgClosed(hodWorld(args[1] as number), args[0] as never, args[1] as number | null, args[2] as string, args[3] as string, (kw.who ?? 'buceo') as never); break;
          case 'cg_tbox_state': ret = await cgTboxState({ tboxLock: mem.tboxLock, calibTboxNamed: (uid) => baseModel.calibTboxNamed(mem, env, uid) }, { bgClosed: (ctx) => env.bgClosedBoth(ctx.period.id, ctx.business_group as string, ctx.scope_key) }, args[0] as never); break;
          case '_late_after_lock': ret = await m.lateAfterLock(store, env, args[0] as Row | null, args[1] as string, args[2] as string | null, args[3] as never, args[4] as never); break;
          default: throw new Error(`unknown fn ${cl.fn}`);
        }
      }
      res = { ret };
    } catch (e) {
      const n = (e as Error).name;
      if (!['KeyError', 'ValueError', 'TypeError', 'ZeroDivisionError', 'AttributeError', 'IndexError'].includes(n)) throw e;
      res = { raised: n };
    }
    res.hooks = hooks;
    res.txOpen = 'exec' in cl ? false : dirty;
    res.tables = 'exec' in cl ? dump(t.late_passes) : dump(work);
    res.committed = dump(t.late_passes);
    out.push(norm(res));
  }
  return { calls: out };
}
const a0 = (a: unknown[], i: number): unknown => a[i];

/**
 * KNOWN TS divergences from OneHR (3d, review of 3c M-1). `lateClose(s, env, uid, [])` calls `markWrite()` without any table access (Postgres rejects `IN ()`,
 * so the model returns first), while Python's empty UPDATE on a MISSING late_passes table raises before any transaction opens. A contract-true store cannot know
 * the table is missing, so TS shows `txOpen: true` where Python shows false. `lateCloseScopes([])` on a missing table differs more (Python raises, TS returns 0 after markWrite); no caller reaches it and no case runs it. late_passes always exists once migrated; not mirrored.
 * The replays compare against `wantFor(id, expected)`, which patches exactly this one observable (`txOpen`) and nothing else.
 */
export const KNOWN_TS_DIVERGENCE: Record<string, string> = {
  'cl-cells-empty-no-table': 'txOpen: Python false (the missing table raises before a transaction opens), TS true (markWrite is table-blind)',
};
export function wantFor(id: string, expected: unknown): unknown {
  if (!(id in KNOWN_TS_DIVERGENCE)) return expected;
  const e = copy(expected) as { calls: { txOpen: boolean; ret?: unknown }[] };
  for (const c of e.calls) { if (c.txOpen !== false) throw new Error(`${id}: expected a Python txOpen of false`); c.txOpen = true; }
  return e;
}
