import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as unlockSvc from '../../packs/performance/onehr/yearend-calibration-unlock-service';
import * as buSvc from '../../packs/performance/onehr/yearend-calibration-unlock-buceo-service';
import * as r1Svc from '../../packs/performance/onehr/yearend-tbox-r1-undo-service';
import type { R1Move, R1Adjustment, R1Store } from '../../packs/performance/onehr/yearend-tbox-r1-undo-service';
import { Abort, buildBuGroups } from '../../packs/performance/onehr/yearend-calibration-group-service';
import type { TalentMoveHooks } from '../../packs/performance/onehr/yearend-talent-move-service';
import { unlockLateHooks } from '../../packs/performance/onehr/yearend-late-pass-hooks';
import type { LateEnv } from '../../packs/performance/onehr/yearend-late-pass-model';
import { whenDisp } from '../../packs/performance/onehr/midyear-checkin-model';
import { parseWhen, type R2Ctx, type R2Person, type R2Ports, type R2Row, type R2User } from '../../packs/performance/onehr/yearend-tbox-round2-model';
import { populationFacts, inPopulation, type PopulationTables } from '../../packs/performance/onehr/yearend-tbox-round2-read-service';
import { createBgClosedBoth, groupUnitsOf, potScopePopulationOf } from '../../packs/performance/onehr/yearend-unlock-reads';
import { MemoryLateStore, fmtSec } from './yearend-4a-world';
import { buildTables, norm, DEFAULT_NOW, PERIOD_ID, type Row, type Call } from './yearend-4d-world';

// Year-End slice 4e part 2: the world -> store adapter and the case runner for the Unlock's Round 1 undo (tier bugrp), shared by the replay
// (test/onehr-yearend-4e.test.ts) and the TS mutant sweep. No vitest import. The world is the oracle's (scripts/onehr-parity/yearend_4e.py).
export type { Row, Call };
export interface Case { id: string; guards: string[]; world: Record<string, Row[]>; stubs?: Record<string, any>; super_remark?: string; calls: Call[] } // eslint-disable-line @typescript-eslint/no-explicit-any
export const CYCLE_ID = 8;
const PAR = join(__dirname, '..', '..', 'scripts', 'onehr-parity');
// `suite`: '4e' (the Round 1 undo of a calibration group) or '3d' (slice 3d-1: the buceo-tier Unlock; same world and runner, its own cases and fixture)
let defaultSuite = '4e';
export const setSuite = (suite: string): void => { defaultSuite = suite; (globalThis as unknown as { __YE_SUITE?: string }).__YE_SUITE = suite; }; // a test file of another slice picks its own cases and fixture once (each vitest file has its own module copy)
export const loadCases = (suite = defaultSuite): Case[] => JSON.parse(readFileSync(join(PAR, `cases-yearend-${suite}.json`), 'utf8')).cases;
export const loadFixture = (suite = defaultSuite): { seed: Record<string, Row[]>; results: { id: string; expected: { calls: Row[] } }[] } => JSON.parse(readFileSync(join(PAR, 'fixtures', `yearend-${suite}-cc994df2.json`), 'utf8'));
export { norm };
const HOUR = 3600_000;
const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const namedError = (name: string): Error => Object.assign(new Error(name), { name });
const R2_COLS = ['id', 'period_id', 'cycle_id', 'business_group', 'company', 'forecast_pct', 'actual_pct', 'curve_before', 'curve_after', 'r1_taken_at', 'actual_set_at', 'actual_set_by', 'actual_remark', 'mode', 'opened_at', 'opened_by', 'remark', 'due_at', 'cleared_bg_lock', 'emailed_at', 'reminded_at', 'locked_at', 'locked_by'];
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const EXTRA_TABLES = ['tb_r1_fit_done', 'tb_r1_autofit_moves', 'pm_calibration_adjustments', 'calibration_adjustments', 'talent_box_bu_locks', 'tb_rounds', 'talent_releases', 'leader_releases', 'result_releases', 'late_passes', 'cycle_windows', 'activity_log', 'calib_tbox_locks', 'calib_tbox_moves', 'calib_tbox_writes'];

export interface Mods { unlock: typeof unlockSvc; r1: typeof r1Svc }
export interface RunOpts { mods?: Partial<Mods> }
export async function run(c: Case, opts: RunOpts = {}): Promise<unknown> {
  const U = opts.mods?.unlock ?? unlockSvc; const R = opts.mods?.r1 ?? r1Svc;
  const seed = loadFixture().seed;
  const t = buildTables(c as never, seed);
  for (const k of EXTRA_TABLES) t[k] = t[k] ?? [];
  const missing = new Set<string>(); // tables the case dropped
  const st = c.stubs ?? {};
  const nowMyt = st.now ?? DEFAULT_NOW;
  const nowMs = (parseWhen(nowMyt) as number) - 8 * HOUR;
  const nowUtc = fmtSec(nowMs);
  let hooks: unknown[][] = [];
  let call: Call = {};
  const userOf = (id: number | null | undefined): Row | null => (id ? t.users.find((u) => u.id === id) ?? null : null);

  // ---- R2Ports over the world ----
  const live = (name: string): Row[] => (missing.has(name) ? [] : t[name]);
  const r2row = (r: Row): R2Row => Object.fromEntries(R2_COLS.map((k) => [k, r[k] ?? null])) as unknown as R2Row;
  const rounds = (): R2Row[] => t.tb_rounds.map(r2row);
  const facts = () => populationFacts(t as unknown as PopulationTables, nowMs);
  const ports: R2Ports = {
    nowMyt: () => nowMyt,
    hasRequestContext: () => !call.noRequest,
    joinRows: () => t.calib_unit_joins.map((r) => ({ curve_of: null, ...r })) as never,
    rounds: (pid) => rounds().filter((r) => r.period_id === pid).sort((a, b) => cmp(String(a.business_group), String(b.business_group)) || cmp(String(a.company), String(b.company))),
    roundById: (id) => rounds().find((r) => r.id === id) ?? null,
    cycleRounds: (id) => rounds().filter((r) => r.period_id === id || r.cycle_id === id),
    lockCompanies: (pid, bg) => t.talent_box_bu_locks.filter((r) => r.period_id === pid && r.business_group === bg).map((r) => r.company as string),
    released: (ids, cycleIds) => {
      const set = new Set(ids.map(String)); const cy = new Set(cycleIds);
      return ['leader_releases', 'result_releases', 'talent_releases'].some((n) => t[n].some((r) => cy.has(r.cycle_id) && set.has(String(r.subject_id))));
    },
    activeCycleId: () => CYCLE_ID,
    companyShort: (co) => st.company_short?.[co] ?? null,
    displayBg: (bg) => st.bg_names?.[bg] ?? bg,
    displayCompany: (bg, co) => st.co_names?.[`${bg}|${co}`] ?? co,
    orgMap: () => { const m: Record<string, string[]> = {}; for (const u of t.users) if (u.business_group && u.company) { const l = (m[u.business_group] ??= []); if (!l.includes(u.company)) l.push(u.company); } return m; },
    activePeriod: () => (st.no_period ? null : { id: PERIOD_ID }),
    resolve: (u: R2User | null, bg: string): R2Ctx | null => {
      if (!u || st.no_period) return null;
      const isSuper = u.role === 'admin' && !u.admin_bg;
      const ok = u.bgceo_bg === bg || isSuper || (u.role === 'admin' && u.admin_bg === bg);
      if (!ok) return null;
      const f = facts();
      const pop = t.users.filter((x) => x.business_group === bg && x.bgceo_bg !== bg && x.role !== 'admin' && inPopulation(x, f, { bgceoBox: false }) && x.is_demo !== 1);
      if (!pop.length) return null;
      const pm = t.pm_calibration_sessions.find((s) => s.cycle_id === PERIOD_ID && s.tier === 'bgceo' && s.scope_key === bg) ?? null;
      const pot = t.calibration_sessions.find((s) => s.cycle_id === CYCLE_ID && s.tier === 'bgceo' && s.scope_key === bg) ?? null;
      return { business_group: bg, period: { id: PERIOD_ID }, cycle_id: CYCLE_ID, scope_key: bg, tier: 'bgceo',
        population: pop.map((x) => ({ id: x.id, company: x.company, business_group: x.business_group }) as unknown as R2Person), pm_session: pm, pot_session: pot } as unknown as R2Ctx;
    },
    superRemark: () => c.super_remark ?? null,   // the undo's audit line appends the super admin's box remark itself (`_leader_log`)
  };

  // ---- the R1 store over the tables ----
  const REV = fmtSec(nowMs);
  const adjTable = (axis: string): string => (axis === 'perf' ? 'pm_calibration_adjustments' : 'calibration_adjustments');
  let activityRef: Row[] | null = null;
  const groups = () => buildBuGroups(t as never);
  const r1store: R1Store = {
    async autoFits(pid, bg) { return live('tb_r1_fit_done').filter((r) => r.period_id === pid && r.business_group === bg && r.auto === 1 && !r.reverted_at).map((r) => r.company as string); },
    async fitExists(pid, bg, company) { return live('tb_r1_fit_done').some((r) => r.period_id === pid && r.business_group === bg && r.company === company && r.auto === 1 && !r.reverted_at); },
    async groupUnits(gid) { return groupUnitsOf(groups(), gid); },
    async pendingMoves(pid, bg, company) {
      return live('tb_r1_autofit_moves').filter((r) => r.period_id === pid && r.business_group === bg && r.company === company && !r.reverted_at).sort((a, b) => a.id - b.id)
        .map((r) => ({ id: r.id, axis: r.axis, subject_id: r.subject_id, band_to: r.band_to }) as R1Move);
    },
    async adjustment(axis, sessionId, subjectId) {
      const r = t[adjTable(axis)].find((x) => x.session_id === sessionId && x.subject_id === subjectId);
      return r ? ({ id: r.id, adjusted_by: r.adjusted_by ?? null, adjusted_band: r.adjusted_band }) as R1Adjustment : null;
    },
    async deleteAdjustment(axis, id) { t[adjTable(axis)] = t[adjTable(axis)].filter((x) => x.id !== id); },
    async markMove(id, by, kept) { const r = t.tb_r1_autofit_moves.find((x) => x.id === id); if (r) { r.reverted_at = REV; r.reverted_by = by; r.kept = kept ? 1 : 0; } },
    async markFit(pid, bg, company, by, reason) {
      // Python: WHERE period_id, business_group, company: every matching row, not the first
      for (const r of t.tb_r1_fit_done.filter((x) => x.period_id === pid && x.business_group === bg && x.company === company)) { r.reverted_at = REV; r.reverted_by = by; r.revert_reason = reason; }
    },
    async log(userId, action, detail) { (activityRef ?? t.activity_log).push({ user_id: userId, action, detail, target_user_id: null }); },
    commit() { dirty = false; },
  } as unknown as R1Store;
  // A write opens the transaction (Python's sqlite3 conn.in_transaction); only a commit or rollback closes it, so a dropped commit() leaves txOpen true.
  let dirty = false;
  for (const k of ['deleteAdjustment', 'markMove', 'markFit', 'log'] as const) {
    const orig = (r1store as unknown as Record<string, (...x: unknown[]) => Promise<unknown>>)[k];
    (r1store as unknown as Record<string, (...x: unknown[]) => Promise<unknown>>)[k] = async (...x) => { dirty = true; return orig(...x); };
  }
  const r1hooks = { preRun: async (pid: number, ids: readonly number[], event: string) => { hooks.push(['preRun', pid, [...ids], event]); if (st.prerun_raises) throw namedError('RuntimeError'); } };
  const ops = R.createR1Ops(ports, r1store, r1hooks);

  // ---- the unlock store: its transaction also covers the r1 tables ----
  const world = t as unknown as unlockSvc.UnlockWorld;
  const mem = U.createMemoryUnlockStore(world, () => nowUtc, PERIOD_ID, CYCLE_ID);
  activityRef = mem.tables.activity as unknown as Row[];
  const R1T = ['pm_calibration_adjustments', 'calibration_adjustments', 'tb_r1_autofit_moves', 'tb_r1_fit_done'];
  let snap: Record<string, Row[]> | null = null; let actLen = 0;
  const origBegin = mem.begin.bind(mem); const origRollback = mem.rollback.bind(mem); const origCommit = mem.commit.bind(mem);
  mem.begin = () => { snap = Object.fromEntries(R1T.map((k) => [k, copy(t[k])])); actLen = (mem.tables.activity as unknown[]).length; origBegin(); };
  mem.rollback = () => { if (snap) { for (const k of R1T) t[k] = snap[k]; (mem.tables.activity as unknown[]).length = actLen; snap = null; } dirty = false; origRollback(); };
  mem.commit = () => { snap = null; dirty = false; origCommit(); };

  // ---- hooks ----
  const lateStore = new MemoryLateStore(t as never, () => CYCLE_ID);
  // a BU group's members are the people of its units (bu_group_member_sql), not a people table
  (lateStore as unknown as { groupMember: (u: Row, gid: number) => boolean }).groupMember = (u, gid) => {
    const g = t.calib_bu_groups.find((x) => x.id === gid);
    if (!g || g.calibrator_id === null || g.calibrator_id === undefined || g.calibrator_id === u.id) return false;
    return t.calib_bu_group_units.some((x) => x.group_id === gid && x.business_group === u.business_group && x.company === u.company && x.department === u.department);
  };
  const lateEnv: LateEnv = {
    activeCycleId: async () => CYCLE_ID, nowMyt: () => nowMyt, nowUtc: () => nowUtc,
    hasRequestContext: () => !call.noRequest, sessionUserId: () => (call.me ?? null),
    currentUser: async () => { const m = userOf(call.me); return m ? { id: m.id, isSuper: m.role === 'admin' && !m.admin_bg } : null; },
    requestMethod: () => call.method ?? 'GET', activeCycle: async () => ({ id: CYCLE_ID, name: 'Synthetic' }), kpiSettingRuns: () => true,
    reopenPass: async () => false, addedPass: async () => false, quickStartPass: async () => false, pinEnsure: async () => {},
    ghLmPeople: async () => [], ghHodScope: async () => [], whenDisp: (raw: unknown) => whenDisp(raw as never),
  } as unknown as LateEnv;
  const lateHooks = unlockLateHooks(lateStore, lateEnv);
  const win = (cell: string): Row | undefined => t.cycle_windows.find((w) => w.cycle_id === CYCLE_ID && w.cell === cell);
  const stampSecs = (x: number): string => fmtSec(x);
  const bgClosedBoth = createBgClosedBoth(ports, {
    buLock: (id, bg, company) => t.talent_box_bu_locks.some((r) => (r.period_id === id || r.cycle_id === id) && r.business_group === bg && r.company === company),
    bgSessionLocked: (axis, id, bg) => t[axis === 'pm' ? 'pm_calibration_sessions' : 'calibration_sessions'].some((x) => x.cycle_id === id && x.tier === 'bgceo' && x.scope_key === bg && x.locked_at),
  }, groups);
  const hk = {
    move: { unitOut: async () => null, activeCycleName: async () => '2026 Year-End', storedTextRefusal: () => null, superRemarkNow: () => null, prerunOnEvent: async () => {} } as unknown as TalentMoveHooks,
    r1: ops,
    potScopePopulation: async (bg: string | null, _co: string, gid: number) => { const f = facts(); return potScopePopulationOf(groups(), t.users as never, bg, gid, (u) => inPopulation(u as never, f, { bgceoBox: false })); },
    async windowState(cell: string) {
      if (st.no_period) throw new Abort(404);
      const w = win(cell); return w && w.closes_at && (parseWhen(w.closes_at) as number) <= (parseWhen(nowMyt) as number) ? 'closed' : 'open';
    },
    windowCloseDate: (cell: string) => win(cell)?.closes_at ?? null,
    daysUntilMyt: (n: number) => stampSecs(nowMs + 8 * HOUR + n * 86400_000).replace(/ \d\d:\d\d:\d\d$/, ' 23:59:59'),
    lateHeldRows: lateHooks.lateHeldRows, lateLeaderOut: lateHooks.lateLeaderOut,
    lateCheck: async (leader: unlockSvc.UnlockLeader, cell: string, key: string) => { hooks.push(['lateCheck', leader.id, cell, key, true]); return { c: { cell }, why: st.late_why?.[String(leader.id)] ?? null }; },
    lateInsert: async (_me: unknown, leader: unlockSvc.UnlockLeader, cc: { cell: string }, until: string | null, reason: string | null) => {
      hooks.push(['lateInsert', leader.id, cc.cell, until ? until.slice(0, 16) : null, reason]);
      const ms = until ? parseWhen(until.length === 16 ? `${until}:00` : until) as number : null;
      return { id: 500 + leader.id, user_id: leader.id, cell: cc.cell, reason, until_at: ms === null ? null : stampSecs(ms - 8 * HOUR) } as unknown as unlockSvc.LateRow;
    },
    lateNoteLands: async (row: unlockSvc.LateRow) => { hooks.push(['lateNote', row.user_id]); return st.note_lands ?? true; },
    latePostNote: async (row: unlockSvc.LateRow) => { hooks.push((globalThis as unknown as { __YE_SUITE?: string }).__YE_SUITE === '3d' ? ['lateNoteIn', row.user_id, (row as Row).fresh, (row as Row).part, (row as Row).until_at, (row as Row).reason] : ['lateNoteIn', row.user_id, (row as Row).fresh, (row as Row).part]); return true; },
    lateEmail: async (row: unlockSvc.LateRow, leader: unlockSvc.UnlockLeader) => { void row; hooks.push(['lateEmail', leader.id]); return st.emails?.[String(leader.id)] ?? 'Emailed them.'; },
    chatSectionMark: async (uid: number, cid: number, tier: string, key: string) => { hooks.push(['chatMark', uid, cid, tier, key]); },
    recordRefreshAxes: async (pid: number, ids: number[], what: string, uid: number, axes: string[]) => { hooks.push(['ratingRefresh', pid, [...ids].sort((a, b) => a - b), what, uid, axes?.length ? [...axes] : null]); },
    bgClosedBoth: (pid: number, bg: string | null, key: string) => bgClosedBoth(pid, bg, key),
  } as unknown as unlockSvc.UnlockHooks;

  const ADJ = ['justification', 'seen_band', 'pinned', 'gp_set', 'gp_prev'];
  const FILL: Record<string, Row> = {
    pm_calibration_adjustments: Object.fromEntries(ADJ.map((k) => [k, null])), calibration_adjustments: Object.fromEntries(ADJ.map((k) => [k, null])),
    late_passes: { business_group: null, tier: null, given_by: null, parent_id: null, closed_at: null, closed_by: null, close_kind: null, emailed_at: null },
    talent_box_bu_locks: { locked_by: null },
    tb_r1_autofit_moves: { reverted_at: null, reverted_by: null, kept: 0 },
    tb_r1_fit_done: { reverted_at: null, reverted_by: null, revert_reason: null, note_dismissed_at: null },
  };
  const dump = (): Row => {
    const SHOWN: [string, () => Row[], string[]][] = [
      ['pm_calibration_adjustments', () => t.pm_calibration_adjustments, ['id']],
      ['calibration_adjustments', () => t.calibration_adjustments, ['id']],
      ['tb_r1_autofit_moves', () => t.tb_r1_autofit_moves, ['id']],
      ['tb_r1_fit_done', () => t.tb_r1_fit_done, ['period_id', 'business_group', 'company']],
      ['pm_calibration_sessions', () => mem.tables.sessions.perf as unknown as Row[], ['id']],
      ['calibration_sessions', () => mem.tables.sessions.pot as unknown as Row[], ['id']],
      ['calib_tbox_locks', () => mem.tables.locks as unknown as Row[], ['cycle_id', 'scope_key']],
      ['calib_tbox_moves', () => mem.tables.moves as unknown as Row[], ['cycle_id', 'scope_key', 'subject_id']],
      ['calib_tbox_writes', () => mem.tables.writes as unknown as Row[], ['axis', 'session_id']],
      ['talent_box_bu_locks', () => t.talent_box_bu_locks, ['id']],
      ['late_passes', () => t.late_passes, ['id']],
      ['activity_log', () => (mem.tables.activity as unknown as Row[]).map((r, i) => ({ id: i + 1, user_id: r.user_id, action: r.action, detail: r.detail, target_user_id: r.target_user_id ?? null })), ['id']],
    ];
    const out: Row = {};
    for (const [name, rows, key] of SHOWN) {
      if (missing.has(name)) { out[name] = [{ missing: true }]; continue; }
      const rs = [...rows()].sort((a, b) => { for (const k of key) { const x = a[k], y = b[k]; if (x !== y) return typeof x === 'number' && typeof y === 'number' ? x - y : cmp(String(x), String(y)); } return 0; });
      if (rs.length) out[name] = rs.map((r) => { const { created_at: _c, ...rest } = { ...(FILL[name] ?? {}), ...r }; void _c; return rest; });
    }
    return out;
  };

  const out: unknown[] = [];
  for (const cl of c.calls) {
    call = cl; hooks = [];
    const args = (cl.args ?? []).map((a) => (a && typeof a === 'object' && !Array.isArray(a) && '$user' in (a as object) ? userOf((a as Row).$user) : a && typeof a === 'object' && !Array.isArray(a) && '$db' in (a as object) ? '$db' : copy(a)));
    const a = args.filter((x) => x !== '$db');
    const kw = (cl.kw ?? {}) as Row;
    let res: Row;
    // OneHR's wrapper commits only at its end: an exception inside it leaves nothing written (the request's connection is rolled back).
    const pre = Object.fromEntries(R1T.map((k) => [k, copy(t[k])])); const preActs = (mem.tables.activity as unknown[]).length;
    try {
      let ret: unknown;
      if ('exec' in cl) {
        if (cl.exec === 'DROP TABLE tb_r1_fit_done') missing.add('tb_r1_fit_done'); else throw new Error(`unsupported statement: ${cl.exec}`);
        ret = 'exec';
      } else {
        switch (cl.fn) {
          case '_tb_r1_late_units': ret = await ops.lateUnits(a[0] as string, a[1] as string); break;
          case '_tb_r1_autofit_revert': ret = await R.autofitRevert(ops, r1store, a[0] as never, a[1] as string, a[2] as string, a[3] as string); break;
          case '_unlock_scope': {
            if (a[1] === 'buceo') {   // slices 3d-1 / 3d-2: the BU CEO's own calibration (no fresh; r1_units = the Round 1 undo ticks)
              const [bg, co] = a[2] as [string, string];
              const holderOf = (b: string, lead: string): unlockSvc.UnlockLeader | null => {
                const seat = t.buceo_seats.find((x) => x.business_group === b && x.company === lead); const m = seat ? userOf(seat.user_id) : null;
                return m ? { id: m.id, full_name: m.full_name, left_at: m.left_at ?? null, employee_id: m.employee_id ?? null } : null;
              };
              const bf = st.no_period ? null : buSvc.buceoFacts(ports, holderOf, PERIOD_ID, bg, co);
              const bhk = Object.assign(hk, {
                unitsPopulation: async (b: string, units: readonly string[]) => { const f = facts(); return t.users.filter((x) => x.business_group === b && units.includes(x.company) && x.role !== 'admin' && inPopulation(x as never, f, { bgceoBox: false })).map((x) => ({ id: x.id })); },
                displayCompany: (b: string, unit: string) => ports.displayCompany(b, unit),
                superRemarkNow: () => c.super_remark ?? null,
              }) as unknown as buSvc.BuceoHooks;
              ret = await buSvc.unlockBuceo(mem, bhk, a[0] as never, bf, PERIOD_ID, CYCLE_ID, kw.days as string, kw.remark as string, kw.parts, kw.r1_units as string[] | undefined);
              break;
            }
            const [bg, , gid] = a[2] as [string, string, number];
            const g = groups().all.get(gid);
            if (!g) throw new Error('unknown group');
            ret = await U.unlockBugrp(mem, hk, a[0] as never, g as never, PERIOD_ID, CYCLE_ID, kw.days as string, kw.remark as string, undefined, false, kw.r1_units as string[] | undefined, bg);
            break;
          }
          default: throw new Error(`unknown fn ${cl.fn}`);
        }
      }
      res = { ret };
    } catch (e) {
      if (e instanceof Abort) res = { raised: 'Abort', code: e.code };
      else if (['KeyError', 'TypeError', 'ValueError', 'ZeroDivisionError', 'AttributeError', 'RuntimeError'].includes((e as Error).name)) {
        res = { raised: (e as Error).name };
        if (snap === null) { for (const k of R1T) t[k] = pre[k]; (mem.tables.activity as unknown[]).length = preActs; } // Python's db.rollback() before the dump
      } else throw e;
    }
    res.hooks = hooks; res.txOpen = snap !== null || dirty; res.tables = dump();
    out.push(norm(res));
  }
  return { calls: out };
}
