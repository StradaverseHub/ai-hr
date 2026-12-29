import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { seatKinds, type SeatWorld } from '../../packs/performance/onehr/core-seats';
import * as hodModel from '../../packs/performance/onehr/yearend-calibration-hod-model';
import * as baseResolve from '../../packs/performance/onehr/yearend-calibration-resolve-service';
import type { ResolveOut, ResolveUser } from '../../packs/performance/onehr/yearend-calibration-resolve-service';
import { Abort } from '../../packs/performance/onehr/yearend-calibration-group-service';
import { groupScopeKey } from '../../packs/performance/onehr/yearend-calibration-group-model';
import { leaderTierAbility } from '../../packs/performance/onehr/yearend-permissions';
import { leaderCan, type TalentMoveHooks } from '../../packs/performance/onehr/yearend-talent-move-service';
import { gradeAtLeast, populationFacts, inPopulation, type PopulationTables } from '../../packs/performance/onehr/yearend-tbox-round2-read-service';
import { parseWhen } from '../../packs/performance/onehr/yearend-tbox-round2-model';

// Year-End slice 4c part 2: the world -> store adapter and the case runner shared by the replay (test/onehr-yearend-4c.test.ts) and the TS mutant
// sweep (test/onehr-yearend-4c-mutants.test.ts). No vitest import. The world is the oracle's (scripts/onehr-parity/yearend_4c.py): the live seed
// (cycle 1 active, Full / Basic roles) plus the case's rows; `sql` / `exec` statements change it between calls (a tiny interpreter for exactly the
// statements the cases use). Seams as the oracle: pm_final_overalls (recorded), unit_out (stubs.unit_out), no chair view, no default-off keys.
// The request cache (`_req_cache`, `g._leader_off`): per request, never outside one (noRequest), kept across calls with sameRequest.
export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Call { fn?: string; args?: unknown[]; kw?: Record<string, unknown>; me?: number | null; method?: string; endpoint?: string | null; noRequest?: boolean; noAppContext?: boolean; sameRequest?: boolean; exec?: string }
export interface Case { id: string; guards: string[]; world: Record<string, Row[]>; stubs?: { now?: string; no_period?: boolean; unit_out?: string; overalls?: Record<string, string> }; sql?: string[]; calls: Call[] }
export const PERIOD_ID = 7;
const PAR = join(__dirname, '..', '..', 'scripts', 'onehr-parity');
export const loadCases = (): Case[] => JSON.parse(readFileSync(join(PAR, 'cases-yearend-4c.json'), 'utf8')).cases;
export const loadFixture = (): { seed: Record<string, Row[]>; results: { id: string; expected: { calls: Row[] } }[] } => JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-4c-cc994df2.json'), 'utf8'));
const copy = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
export const norm = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
export const DEFAULT_NOW = '2026-12-10 12:00:00';
const HOUR = 3600_000;
const DEFAULT_CONFIRMED = '2020-01-01';

/** The tables of one case: the live seed plus the world's rows (a world with user_roles replaces the two seeded roles and their modules). */
export function buildTables(c: Case, seed: Record<string, Row[]>): Record<string, Row[]> {
  const t: Record<string, Row[]> = {};
  const w = c.world;
  t.cycles = [...copy(seed.cycles), ...copy(w.cycles ?? [])];
  if (!(w.user_roles ?? []).length) { t.user_roles = copy(seed.user_roles); t.user_role_modules = [...copy(seed.user_role_modules), ...copy(w.user_role_modules ?? [])]; } else { t.user_roles = copy(w.user_roles); t.user_role_modules = copy(w.user_role_modules ?? []); }
  for (const [k, v] of Object.entries(w)) if (!(k in t)) t[k] = copy(v);
  // users.job_grade is an INTEGER column: SQLite's affinity turns a whole-number text ('12') into 12; any other text stays text
  const affinity = (g: unknown): unknown => (typeof g === 'string' && /^\s*[+-]?[0-9]+\s*$/.test(g) ? Number(g) : g);
  t.users = copy(w.users ?? []).map((r) => ({ ...r, ...('job_grade' in r ? { job_grade: affinity(r.job_grade) } : {}), ...(!('confirmation_date' in r) && !('user_role_id' in r) ? { confirmation_date: DEFAULT_CONFIRMED } : {}) }));
  t.calib_bu_groups = (t.calib_bu_groups ?? []).map((g) => ({ active: 1, ...g })); // the live DDL's DEFAULT 1
  for (const k of ['buceo_seats', 'calib_bu_groups', 'pm_calibration_groups', 'pm_calibration_sessions', 'pm_kpi_targets', 'leader_role_access', 'cycle_exclusions', 'offline_results', 'cycle_participants', 'app_settings']) t[k] = t[k] ?? [];
  return t;
}
const lit = (x: string): unknown => (/^'.*'$/.test(x) ? x.slice(1, -1) : x === 'NULL' ? null : Number(x));
/** The statements the cases use: INSERT .. VALUES, UPDATE cycles SET a=v[, b=v] WHERE id=N, DELETE FROM pm_kpi_targets WHERE subject_id=N, SELECT 1. */
export function execSql(t: Record<string, Row[]>, q: string): void {
  let m: RegExpMatchArray | null;
  if (q === 'SELECT 1') return;
  if ((m = q.match(/^INSERT INTO (\w+)\(([^)]*)\) VALUES \((.*)\)$/))) {
    const cols = m[2].split(',').map((x) => x.trim()); const vals = m[3].split(',').map((x) => lit(x.trim()));
    (t[m[1]] ??= []).push(Object.fromEntries(cols.map((cn, i) => [cn, vals[i]]))); return;
  }
  if ((m = q.match(/^UPDATE cycles SET (.*) WHERE id=(\d+)$/))) {
    const row = t.cycles.find((r) => r.id === Number(m![2]));
    if (row) for (const a of m[1].split(',')) { const [k, v] = a.split('=').map((x) => x.trim()); row[k] = lit(v); }
    return;
  }
  if ((m = q.match(/^DELETE FROM pm_kpi_targets WHERE subject_id=(\d+)$/))) { t.pm_kpi_targets = t.pm_kpi_targets.filter((r) => r.subject_id !== Number(m![1])); return; }
  throw new Error(`unsupported statement: ${q}`);
}

const POP_COLS = ['id', 'full_name', 'business_group', 'company', 'department', 'hod_id', 'job_grade'];
const SESSION_COLS = ['id', 'cycle_id', 'tier', 'scope_key', 'business_group', 'scope_label', 'locked_at', 'locked_by'];
const pick = (r: Row, cols: readonly string[]): Row => Object.fromEntries(cols.map((k) => [k, r[k] ?? null]));
const sortedNums = (s: Iterable<string>): number[] => [...s].map(Number).sort((a, b) => a - b);
const sqlShape = (prefix: string) => { const p = prefix ? `${prefix}.` : ''; return { binds: 1, head: `(${p}left_at IS NULL AND UPPER`.slice(0, 24), demo: `${p}is_demo=0` }; };

export interface Mods { resolve: typeof baseResolve; hod: typeof hodModel }
export interface RunOpts { mods?: Partial<Mods>; leaderCan?: typeof leaderCan }
export async function run(c: Case, opts: RunOpts = {}): Promise<unknown> {
  const R = opts.mods?.resolve ?? baseResolve; const H = opts.mods?.hod ?? hodModel; const lc = opts.leaderCan ?? leaderCan;
  const seed = loadFixture().seed;
  const t = buildTables(c, seed);
  const st = c.stubs ?? {};
  for (const q of c.sql ?? []) execSql(t, q);
  const nowMyt = st.now ?? DEFAULT_NOW;
  const nowMs = (parseWhen(nowMyt) as number) - 8 * HOUR; // epoch ms whose +8 h is the MYT wall clock
  const world = { users: t.users, pm_calibration_groups: t.pm_calibration_groups, pm_calibration_sessions: t.pm_calibration_sessions, leader_role_access: t.leader_role_access, app_settings: t.app_settings, calib_bu_groups: [] as Row[] } as never;
  let hooks: unknown[][] = [];
  const mem = R.createMemoryResolveStore(world, () => '2099-01-01 00:00:00', PERIOD_ID, 1, { noPeriod: st.no_period, overalls: st.overalls, hod: { tables: t as never, nowMs: () => nowMs } });
  const req: { on: boolean; seats?: SeatWorld; off?: Set<string> } = { on: true };
  let call: Call = {};
  const seats = async (): Promise<SeatWorld> => {
    if (req.on && req.seats) return req.seats;
    const w = await mem.resolve.seatWorld(); if (req.on) req.seats = w; return w;
  };
  const base = { ...mem.base, async leaderOff() { if (req.on && req.off) return req.off; const o = await mem.base.leaderOff(); if (req.on) req.off = o; return o; } };
  const resolve = { ...mem.resolve, base, seatWorld: seats, hasAppContext: () => !call.noAppContext,
    async overalls(pid: number, ids: readonly number[]) { hooks.push(['finalOveralls', pid, [...ids]]); return mem.resolve.overalls(pid, ids); } };
  const moveHooks = { unitOut: async () => (st.unit_out ? { label: st.unit_out } : null), activeCycleName: async () => '2026 Year-End' } as unknown as TalentMoveHooks;
  const userOf = (id: number | null | undefined): Row | null => (id ? t.users.find((u) => u.id === id) ?? null : null);
  const facts = (modules: readonly string[]) => populationFacts(t as unknown as PopulationTables, nowMs, modules);
  const out: unknown[] = [];
  for (const cl of c.calls) {
    call = cl; hooks = [];
    if (!cl.sameRequest) { req.seats = undefined; req.off = undefined; }
    req.on = !cl.noRequest;
    const args = (cl.args ?? []).map((a) => (a && typeof a === 'object' && !Array.isArray(a) && '$user' in (a as object) ? userOf((a as Row).$user) : a && typeof a === 'object' && !Array.isArray(a) && '$db' in (a as object) ? '$db' : copy(a)));
    const a = args.filter((x) => x !== '$db');
    let res: Row;
    try {
      let ret: unknown;
      if ('exec' in cl) { execSql(t, cl.exec as string); ret = 'exec'; } else {
        switch (cl.fn) {
          case '_pm_calib_resolve': {
            const u = args[1] as ResolveUser;
            const r: ResolveOut = await R.calibResolve(resolve as never, moveHooks, u, a[1] as string, (cl.kw ?? {}) as never, cl.noRequest ? 'GET' : cl.method ?? 'GET', cl.endpoint as string); // no request: `_leader_classic_post` is false, as a read
            ret = { period: r.period, population: r.population.map((p) => pick(p as Row, POP_COLS)), session: r.session ? pick(r.session as Row, SESSION_COLS) : null,
              overalls: Object.fromEntries([...r.overalls].map(([k, v]) => [String(k), v])), scope_key: r.scopeKey, scope_label: r.scopeLabel, business_group: r.businessGroup, actor_id: r.actorId, scope_where: r.scopeWhere };
            break;
          }
          case 'is_hod_of': ret = await H.isHodOf(a[0] as never, a[1] as never, cl.noAppContext ? null : seats); break;
          case 'hod_has_role': ret = await H.hodRole(seats, a[0] as never); break;
          case 'gradeh_hod_has_role': ret = await H.gradeHHodRole(seats, a[0] as never); break;
          case '_hod_review_skip_sql': ret = (await H.hodReviewSkip(seats, a[0] as never)) ? [H.HOD_SKIP_SQL, []] : ['', []]; break;
          case '_hod_seat_kinds': { const k = seatKinds(await seats()); ret = [sortedNums(k.ceo), sortedNums(k.calibrator)]; break; }
          case '_hod_review_holders': { const k = seatKinds(await seats()); ret = sortedNums(new Set([...k.ceo, ...k.calibrator])); break; }
          case 'leader_can': ret = a[0] ? await lc(base as never, moveHooks, a[0] as never, a[1] as string | null) : true; break;
          case 'leader_tier_ability': ret = leaderTierAbility(a[0] as string, a[1] as string, a[2] ?? null); break;
          case '_pm_calib_scope_key': {
            const kw = (cl.kw ?? {}) as Row; const tier = a[0] as string;
            ret = tier === 'hod' ? H.hodScopeKey(kw.hod_id) : tier === 'buceo' ? (kw.grp ? groupScopeKey(kw.grp) : kw.company) : tier === 'group' ? String(kw.group_id) : kw.bg;
            break;
          }
          case 'pm_calibration_population_sql': ret = sqlShape((a[0] as string) ?? ''); break;
          case '_pp_grade': ret = gradeAtLeast(a[0], facts(['pm'])) ? 1 : 0; break;
          case '_pp_ids': {
            const f = facts(['pm']); const targets = new Set(t.pm_kpi_targets.filter((r) => r.cycle_id === a[1]).map((r) => r.subject_id));
            ret = t.users.filter((u) => inPopulation(u, f, { bgceoBox: false }) && targets.has(u.id)).map((u) => u.id).sort((x, y) => x - y); break;
          }
          default: throw new Error(`unknown fn ${cl.fn}`);
        }
      }
      res = { ret };
    } catch (e) {
      if (e instanceof Abort) res = { aborted: e.code }; else if ((e as Error).name === 'KeyError') res = { raised: 'KeyError' }; else throw e;
    }
    res.hooks = hooks; res.txOpen = false;
    res.tables = t.pm_calibration_sessions.length ? { pm_calibration_sessions: [...t.pm_calibration_sessions].sort((x, y) => x.id - y.id).map((r) => pick(r, SESSION_COLS)) } : {};
    out.push(norm(res));
  }
  return { calls: out };
}
