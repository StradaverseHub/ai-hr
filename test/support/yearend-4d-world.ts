import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { seatKinds, type SeatWorld } from '../../packs/performance/onehr/core-seats';
import * as hodModel from '../../packs/performance/onehr/yearend-calibration-hod-model';
import * as baseResolve from '../../packs/performance/onehr/yearend-calibration-resolve-service';
import type { ResolveOut, ResolveUser } from '../../packs/performance/onehr/yearend-calibration-resolve-service';
import { Abort } from '../../packs/performance/onehr/yearend-calibration-group-service';
import { leaderTierAbility } from '../../packs/performance/onehr/yearend-permissions';
import { leaderCan, type TalentMoveHooks } from '../../packs/performance/onehr/yearend-talent-move-service';
import { gradeAtLeast, populationFacts, inPopulation, type PopulationTables } from '../../packs/performance/onehr/yearend-tbox-round2-read-service';
import { parseWhen } from '../../packs/performance/onehr/yearend-tbox-round2-model';
import * as U from '../../packs/performance/onehr/yearend-calibration-unit-model';
import type { UnitEnv, UnitWorld } from '../../packs/performance/onehr/yearend-calibration-unit-model';
import { properName } from '../../packs/performance/onehr/source-guards';
import { buildBuGroups } from '../../packs/performance/onehr/yearend-calibration-group-service';

// Year-End slice 4d part 2 (extends the 4c runner: the unit model, the plain BU CEO unit and the BG CEO tier). Slice 4c part 2: the world -> store adapter and the case runner shared by the replay (test/onehr-yearend-4c.test.ts) and the TS mutant
// sweep (test/onehr-yearend-4c-mutants.test.ts). No vitest import. The world is the oracle's (scripts/onehr-parity/yearend_4c.py): the live seed
// (cycle 1 active, Full / Basic roles) plus the case's rows; `sql` / `exec` statements change it between calls (a tiny interpreter for exactly the
// statements the cases use). Seams as the oracle: pm_final_overalls (recorded), unit_out (stubs.unit_out), no chair view, no default-off keys.
// The request cache (`_req_cache`, `g._leader_off`): per request, never outside one (noRequest), kept across calls with sameRequest.
export type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Call { fn?: string; args?: unknown[]; kw?: Record<string, unknown>; me?: number | null; method?: string; endpoint?: string | null; noRequest?: boolean; noAppContext?: boolean; sameRequest?: boolean; exec?: string }
export interface Case { id: string; calibu?: boolean; guards: string[]; world: Record<string, Row[]>; stubs?: { now?: string; no_period?: boolean; unit_out?: string; overalls?: Record<string, string> }; sql?: string[]; calls: Call[] }
export const PERIOD_ID = 7;
const PAR = join(__dirname, '..', '..', 'scripts', 'onehr-parity');
export const loadCases = (): Case[] => JSON.parse(readFileSync(join(PAR, 'cases-yearend-4d.json'), 'utf8')).cases;
export const loadFixture = (): { seed: Record<string, Row[]>; results: { id: string; expected: { calls: Row[] } }[] } => JSON.parse(readFileSync(join(PAR, 'fixtures', 'yearend-4d-cc994df2.json'), 'utf8'));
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
  // trg_buceo_cols_ins: a user stored with both BU CEO columns takes that seat (INSERT OR REPLACE on (business_group, company)), users first, then the world's own seat rows
  const colSeats: Row[] = [];
  for (const u of t.users) if (u.buceo_bg && u.buceo_company) { const at = colSeats.findIndex((r) => r.business_group === u.buceo_bg && r.company === u.buceo_company); if (at >= 0) colSeats.splice(at, 1); colSeats.push({ business_group: u.buceo_bg, company: u.buceo_company, user_id: u.id }); }
  t.buceo_seats = [...colSeats.filter((r) => !(t.buceo_seats ?? []).some((x) => x.business_group === r.business_group && x.company === r.company)), ...copy(t.buceo_seats ?? [])];
  t.calib_bu_groups = (t.calib_bu_groups ?? []).map((g) => ({ active: 1, ...g })); // the live DDL's DEFAULT 1
  for (const k of ['buceo_seats', 'calib_bu_groups', 'pm_calibration_groups', 'pm_calibration_sessions', 'pm_kpi_targets', 'leader_role_access', 'cycle_exclusions', 'offline_results', 'cycle_participants', 'app_settings', 'calib_bu_panels', 'calib_bu_group_units', 'calib_bu_group_people', 'calib_bu_group_left', 'calib_bu_group_out', 'calib_unit_joins', 'org_bg_display', 'org_units', 'calibration_sessions']) t[k] = t[k] ?? [];
  return t;
}
const lit = (x: string): unknown => (/^'.*'$/.test(x) ? x.slice(1, -1) : x === 'NULL' ? null : Number(x));
/** The statements the cases use: INSERT .. VALUES, UPDATE cycles SET a=v[, b=v] WHERE id=N, DELETE FROM pm_kpi_targets WHERE subject_id=N, SELECT 1. */
export function execSql(t: Record<string, Row[]>, q: string): void {
  let m: RegExpMatchArray | null;
  if (q === 'SELECT 1') return;
  if ((m = q.match(/^INSERT INTO (\w+)\(([^)]*)\) VALUES \((.*)\)$/))) {
    const cols = m[2].split(',').map((x) => x.trim()); const vals = m[3].split(',').map((x) => lit(x.trim()));
    const row = Object.fromEntries(cols.map((cn, i) => [cn, vals[i]]));
    if (!('id' in row) && (m[1] === 'pm_calibration_sessions' || m[1] === 'calibration_sessions')) row.id = Math.max(0, ...(t[m[1]] ?? []).map((r) => r.id as number)) + 1; // INTEGER PRIMARY KEY AUTOINCREMENT
    (t[m[1]] ??= []).push(row); return;
  }
  if ((m = q.match(/^UPDATE cycles SET (.*) WHERE id=(\d+)$/))) {
    const row = t.cycles.find((r) => r.id === Number(m![2]));
    if (row) for (const a of m[1].split(',')) { const [k, v] = a.split('=').map((x) => x.trim()); row[k] = lit(v); }
    return;
  }
  if ((m = q.match(/^DELETE FROM pm_kpi_targets WHERE subject_id=(\d+)$/))) { t.pm_kpi_targets = t.pm_kpi_targets.filter((r) => r.subject_id !== Number(m![1])); return; }
  if ((m = q.match(/^DELETE FROM buceo_seats WHERE user_id\s*(?:IN \(([^)]*)\)|=\s*(\d+))$/))) {
    const ids = (m[1] ?? m[2]).split(',').map((x) => Number(x.trim())); t.buceo_seats = t.buceo_seats.filter((r) => !ids.includes(r.user_id)); return;
  }
  if (q === 'DELETE FROM calib_unit_joins') { t.calib_unit_joins = []; return; }
  if ((m = q.match(/^UPDATE org_bg_display SET preferred_name=('.*') WHERE business_group=('.*')$/))) {
    for (const r of t.org_bg_display) if (r.business_group === lit(m[2])) r.preferred_name = lit(m[1]); return;
  }
  if ((m = q.match(/^UPDATE org_units SET preferred_name=('[^']*') WHERE business_group=('[^']*') AND company=('[^']*')$/))) {
    for (const r of t.org_units) if (r.business_group === lit(m[2]) && r.company === lit(m[3])) r.preferred_name = lit(m[1]); return;
  }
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
  const world = { users: t.users, pm_calibration_groups: t.pm_calibration_groups, pm_calibration_sessions: t.pm_calibration_sessions, leader_role_access: t.leader_role_access, app_settings: t.app_settings, calib_bu_groups: t.calib_bu_groups, calib_bu_panels: t.calib_bu_panels, calib_bu_group_units: t.calib_bu_group_units, calib_bu_group_people: t.calib_bu_group_people,
    calib_bu_group_left: t.calib_bu_group_left, calib_bu_group_out: t.calib_bu_group_out, cycles: t.cycles, calibration_sessions: t.calibration_sessions } as never;
  let hooks: unknown[][] = [];
  const facts = (modules: readonly string[]) => populationFacts(t as unknown as PopulationTables, nowMs, modules);
  const reqMap = new Map<string, unknown>();
  let call: Call = {};
  // the plain-unit tiers' reads: the live tables, the Calibration BU flag, this call's request cache; `pop` is the period population (pm module + a KPI target row)
  const unitEnv = (): UnitEnv => ({ w: t as unknown as UnitWorld, calibu: !!c.calibu, cache: call.noRequest ? null : reqMap });
  const targets = (cid: unknown = PERIOD_ID) => new Set(t.pm_kpi_targets.filter((r) => r.cycle_id === cid).map((r) => r.subject_id)); // the oracle's own direct bu_unit_others / _pp_ids calls take any cycle; the resolver's own population is the port's (the memory store)
  const pmPopOf = (cid: unknown) => U.pmPopulation(facts(['pm']), targets(cid));
  const unit = { get env() { return unitEnv(); } } as never;
  const mem = R.createMemoryResolveStore(world, () => '2099-01-01 00:00:00', PERIOD_ID, 1, { noPeriod: st.no_period, overalls: st.overalls, hod: { tables: t as never, nowMs: () => nowMs }, unit });
  const req: { on: boolean; seats?: SeatWorld; off?: ReadonlySet<string> } = { on: true };
  const seats = async (): Promise<SeatWorld> => {
    if (req.on && req.seats) return req.seats;
    const w = await mem.resolve.seatWorld(); if (req.on) req.seats = w; return w;
  };
  const base = { ...mem.base, async leaderOff() { if (req.on && req.off) return req.off; const o = await mem.base.leaderOff(); if (req.on) req.off = o; return o; } };
  const resolve = { ...mem.resolve, base, seatWorld: seats, hasAppContext: () => !call.noAppContext,
    async overalls(pid: number, ids: readonly number[]) { hooks.push(['finalOveralls', pid, [...ids]]); return mem.resolve.overalls(pid, ids); } };
  const moveHooks = { unitOut: async () => (st.unit_out ? { label: st.unit_out } : null), activeCycleName: async () => '2026 Year-End' } as unknown as TalentMoveHooks;
  const userOf = (id: number | null | undefined): Row | null => (id ? t.users.find((u) => u.id === id) ?? null : null);
  const potPop = (users: readonly Row[]): Row[] => { const f = populationFacts(t as unknown as PopulationTables, nowMs); return users.filter((u) => inPopulation(u, f, { bgceoBox: false }) && u.is_demo !== 1); };
  const tier = (a: unknown[]): string => a[1] as string;
  const bag = (xs: unknown[]) => [...xs].sort((x, y) => (typeof x < typeof y ? -1 : typeof x > typeof y ? 1 : String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0));
  const buGroups = () => buildBuGroups(world as never);
  const grpDict = (g: Row): Row => !(g.depts instanceof Set) ? g : ({ created_by: null, updated_by: null, updated_at: null, split: 100, ...Object.fromEntries(Object.entries(g).filter(([k]) => !['depts', 'people', 'left', 'out', 'selfIn', 'units', 'roleTag'].includes(k))),
    role_tag: g.roleTag, depts: [...(g.depts as Set<string>)].map((d) => d.split('\u0000')), people: Object.fromEntries([...(g.people as Map<number, string>)].map(([k, v]) => [String(k), v])), left: [...(g.left as Set<string>)], out: [...(g.out as Set<number>)], self_in: g.selfIn, units: g.units });
  const scopeWhere = (r: ResolveOut): Row => {
    const [kind, ps] = r.scopeWhere as [string, (string | number)[]];
    if (kind === 'unit') return { params: bag(c.calibu ? [...ps, ...ps] : ps), ids: r.scopeIds };
    if (kind === 'bg') return { params: bag(ps), ids: r.scopeIds };
    const gid = ps[1] as number;
    return { params: bag(ps), ids: U.groupPeople(unitEnv(), ps[0] as string, gid).map((u) => u.id).sort((x, y) => x - y) };
  };
  const out: unknown[] = [];
  for (const cl of c.calls) {
    call = cl; hooks = [];
    if (!cl.sameRequest) { req.seats = undefined; req.off = undefined; reqMap.clear(); }
    req.on = !cl.noRequest;
    const args = (cl.args ?? []).map((a) => (a && typeof a === 'object' && !Array.isArray(a) && '$user' in (a as object) ? userOf((a as Row).$user) : a && typeof a === 'object' && !Array.isArray(a) && '$db' in (a as object) ? '$db' : a && typeof a === 'object' && !Array.isArray(a) && '$dict' in (a as object) ? { $dict: copy((a as Row).$dict) } : copy(a)));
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
              overalls: Object.fromEntries([...r.overalls].map(([k, v]) => [String(k), v])), scope_key: r.scopeKey, scope_label: r.scopeLabel, business_group: r.businessGroup, actor_id: r.actorId,
              scope_where: scopeWhere(r), ...(tier(a) !== 'buceo' ? {} : { grp: r.grp ? grpDict(r.grp as never) : null, others: (r.others ?? []).map((p) => pick(p as Row, POP_COLS)) }),
              ...(r.join ? { join: r.join, member_sessions: Object.fromEntries(Object.entries(r.memberSessions ?? {}).map(([k, v]) => [k, v ? pick(v as Row, SESSION_COLS) : null])), read_only: r.readOnly } : {}) };
            if (tier(a) === 'hod' || tier(a) === 'group') (ret as Row).scope_where = r.scopeWhere;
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
            ret = U.calibScopeKey(tier, kw);
            break;
          }
          case 'pm_calibration_population_sql': ret = sqlShape((a[0] as string) ?? ''); break;
          case '_pp_grade': ret = gradeAtLeast(a[0], facts(['pm'])) ? 1 : 0; break;
          case '_pp_ids': {
            const f = facts(['pm']); const targets = new Set(t.pm_kpi_targets.filter((r) => r.cycle_id === a[1]).map((r) => r.subject_id));
            ret = t.users.filter((u) => inPopulation(u, f, { bgceoBox: false }) && targets.has(u.id)).map((u) => u.id).sort((x, y) => x - y); break;
          }
          case 'calib_join': ret = U.calibJoin(unitEnv(), a[0] as number, a[1] as string, a[2] as string); break;
          case '_join_label': { ret = U.joinLabel(U.displayMapOf(unitEnv()), a[0] as string, a[1] as string[]); break; }
          case 'bu_unit_others': {
            const kw = (cl.kw ?? {}) as Row; const pop = kw.axis === 'pot' ? potPop : pmPopOf(a[0]);
            ret = U.buUnitOthers(unitEnv(), a[1] as string, a[2] as string[], pop as never).map((p) => pick(p, POP_COLS)); void a[0]; break;
          }
          case 'bu_group_label': ret = U.buGroupLabelShown(U.displayMapOf(unitEnv()), a[0] as string, a[1] as never); break;
          case 'bu_group': { const raw = U.buGroupOf(unitEnv(), a[0]); const g = raw ? buGroups().all.get(raw.id as number) : undefined; ret = g ? grpDict(g) : raw; break; } // a non-row answer passes through, so {} is told from null
          case 'bu_group_member_sql': ret = { sql: 'text not recorded' }; break;
          case 'buceo_seats': ret = U.buceoSeats(unitEnv(), a[0] as number); break;
          case 'is_buceo_of': {
            const u = a[0] as Row | null;
            if (u && '$dict' in u) { const d = (u as Row).$dict as Row; if (!('id' in d) && !cl.noAppContext) throw namedError('KeyError'); ret = U.isBuceoOf(unitEnv(), d, a[1] as string, a[2] as string, !cl.noAppContext); break; }
            ret = U.isBuceoOf(unitEnv(), u, a[1] as string, a[2] as string, !cl.noAppContext); break;
          }
          case 'is_bgceo_of': { const u = a[0] as Row | null; const row = u && '$dict' in u ? ((u as Row).$dict as Row) : u; ret = U.isBgceoOf(row ? { ...row, bgceo_bg: row.bgceo_bg ?? null } : row, (a[1] ?? null) as string); break; }
          case 'proper_name': ret = properName(a[0]); break;
          case 'display_bg': ret = U.displayBg(U.displayMapOf(unitEnv()), a[0] as string); break;
          case 'display_company': ret = U.displayCompany(U.displayMapOf(unitEnv()), a[0] as string, a[1] as string); break;
          case 'calib_pool_sql': { const units = (a[1] as string[]) ?? []; const one = [a[0], ...units]; ret = { params: bag(c.calibu ? [...one, ...one] : one) }; break; }
          case '_val': {
            const f = a[0] === 'calib_bg_sql' ? U.calibBgOf : U.calibUnitOf;
            ret = [...t.users].sort((x, y) => x.id - y.id).map((u) => [u.id, f(unitEnv(), u)]); break;
          }
          case '_sel': {
            const env = unitEnv(); const i = U.unitIndex(env); const kw = (cl.kw ?? {}) as Row; const name = a[0] as string;
            const f: (u: Row) => boolean = name === 'bu_grouped_sql' ? (u) => U.buGrouped(i, u) : name === 'buceo_box_sql' ? (u) => U.buceoBox(i, u)
              : name === 'bgceo_box_sql' ? U.bgceoBox : name === 'bgcfo_to_bgceo_sql' ? (u) => U.bgcfoToBgceo(i, u) : name === '_bu_left_tier_sql' ? (u) => U.buLeftTier(i, u)
              : name === 'calib_pool_sql' ? U.calibPool(env, a[1] as string, a[2] as string[]) : name === 'bu_group_member_sql' ? (u) => U.buGroupMember(i, (kw.binds as number[])[0], u)
              : (() => { throw new Error(`unknown predicate ${name}`); })();
            ret = { ids: t.users.filter(f).map((u) => u.id).sort((x, y) => x - y) }; break;
          }
          default: throw new Error(`unknown fn ${cl.fn}`);
        }
      }
      res = { ret };
    } catch (e) {
      if (e instanceof Abort) res = { aborted: e.code }; else if (['KeyError', 'IndexError'].includes((e as Error).name)) res = { raised: (e as Error).name }; else throw e;
    }
    res.hooks = hooks; res.txOpen = false;
    res.tables = t.pm_calibration_sessions.length ? { pm_calibration_sessions: [...t.pm_calibration_sessions].sort((x, y) => x.id - y.id).map((r) => pick(r, SESSION_COLS)) } : {};
    out.push(norm(res));
  }
  return { calls: out };
}

const namedError = (name: string): Error => Object.assign(new Error(name), { name });
