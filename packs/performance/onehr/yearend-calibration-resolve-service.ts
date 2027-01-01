import { buGroupLabel, type Flash, type Reply } from './yearend-calibration-lock-service';
import { groupScopeKey } from './yearend-calibration-group-model';
import {
  Abort, createMemoryGroupStore, groupLockPeople, type BuGroup, type GroupLockCtx, type GroupLockHooks, type GroupLockStore, type GroupUser, type GroupWorld,
} from './yearend-calibration-group-service';
import { leaderTierAbility } from './yearend-permissions';
import type { SeatWorld } from './core-seats';
import { hodIdNum, hodPopulation, hodReviewSkip, hodScopeKey, HOD_SKIP_SQL, isHodOf, seatWorldFrom, type HodId, type Obj } from './yearend-calibration-hod-model';
import { populationFacts, type PopulationTables } from './yearend-tbox-round2-read-service';
import { KeyError } from './yearend-tbox-enforce-model';
import {
  bgWhere, buGroupLabelShown, buGroupOf, buUnitOthers, calibJoin, displayBg, displayCompany, isBgceoOf, isBuceoOf, calibScopeKey, displayMapOf, groupPeople, pmPopulation, populationOf, unitWhere,
  type CalibJoin, type PopFilter, type UnitEnv,
} from './yearend-calibration-unit-model';
import { isSuper } from './yearend-talent-move-model';
import { leaderCan, type CalibSession, type TalentMoveHooks, type TalentMoveStore } from './yearend-talent-move-service';

/**
 * Slice 2c-3: `_pm_calib_resolve` (L100105, OneHR app.py at cc994df2) for tier "group" and tier "buceo" with a calibration group (`grp`),
 * and the route gates of `pm_calibration_group_lock_people` (L105231). The hod, plain buceo (the unit join) and bgceo branches arrive
 * with slice 4. Held to OneHR's own Python by scripts/onehr-parity/yearend_2c3.py and test/onehr-yearend-2c3.test.ts.
 */
export type ResolveScope = { kind: 'grp'; bg: string; gid: number } | { kind: 'group'; gid: number } | { kind: 'hod'; hodId: HodId; skip: boolean };
export interface CalibGroupRow { id: number; name: string; calibrator_id: number | null }
export interface ResolveStore {
  base: TalentMoveStore;
  activePeriod(): Promise<{ id: number } | null>; // active_pm_period
  buGroup(id: number): Promise<BuGroup | null>; // bu_group (active groups only)
  groupLabel?(bg: string, g: BuGroup): string; // bu_group_label with display names (4d); the lock service's plain label when absent
  group(id: number): Promise<CalibGroupRow | null>; // SELECT * FROM pm_calibration_groups WHERE id=?
  /** The scope's own people: `role != 'admin'`, in the period population, ORDER BY full_name. ONE read. */
  population(scope: ResolveScope): Promise<GroupUser[]>;
  /** `_hod_seat_kinds`: the seat rows, ONE batched read, cached per request (never outside one). core-seats.ts reads them. */
  seatWorld(): Promise<SeatWorld>;
  /** False when there is no app context (OneHR's `get_db()` raises): `is_hod_of` then answers true. Absent = true. */
  hasAppContext?(): boolean;
  /** pm_final_overalls(db, period, ids): ONE read for the whole population; a person with no overall is absent, one with an overall but no label is null. */
  overalls(periodId: number, ids: readonly number[]): Promise<Map<number, string | null>>;
  /** Slice 4d (the plain BU CEO unit and the BG CEO tier): the world rows, the Calibration BU flag, the per-request cache and the period-population filter. */
  unit?(): Promise<UnitReads>;
}
export interface UnitReads { env: UnitEnv; pop: PopFilter }
export interface ResolveOut {
  period: { id: number }; population: GroupUser[]; session: CalibSession | null; overalls: ReadonlyMap<number, string | null>;
  scopeKey: string; scopeLabel: string; businessGroup: string | null; actorId: number; scopeWhere: [string, (string | number)[]];
  grp?: BuGroup | null; others?: Obj[];
  /** The where-set's ids (wider than the population), tiers plain buceo and bgceo. */
  scopeIds?: number[];
  /** Plain buceo with a join: the joined units, each member's own buceo session, and whether this viewer is read-only. */
  join?: CalibJoin; memberSessions?: Record<string, CalibSession | null>; readOnly?: boolean;
}
export interface ResolveUser { id: number; role: string | null; admin_bg: string | null; full_name: string | null; company: string | null }
export type ResolveKw = { group_id?: number; bg?: string; company?: string; grp?: number; hod_id?: HodId };

/** _leader_classic_post (L14793): a POST to a calibration page's own move / reset / lock route (not a chat, not its history). */
export const leaderClassicPost = (endpoint: string): boolean =>
  ['pm_calibration_', 'calibration_', 'talent_box_'].some((p) => endpoint.startsWith(p)) && !endpoint.includes('chat');
/** _leader_req_kind (L14799): view on a GET, lock on a `_lock` / `_lock_people` route, else a move. */
export const leaderReqKind = (method: string, endpoint: string): string =>
  method === 'GET' ? 'view' : endpoint.endsWith('_lock') || endpoint.endsWith('_lock_people') ? 'lock' : 'move';

/**
 * _pm_calib_resolve (L100105). Order as OneHR: no active period 404; the seat's view ability (and, on a classic POST, its lock / move
 * ability) else 403; the scope's own checks (404 for a wrong group, 403 for anyone but its calibrator or the super admin); an empty
 * population 403. The `calib_unit_live()` business-group branch is dead (the calibration BU is dark), so the group is the first person's.
 * The `method == "POST"` test before `_leader_classic_post` never decides (a GET already answers "view"); ported as-is.
 */
export async function calibResolve(s: ResolveStore, h: TalentMoveHooks, u: ResolveUser, tier: string, kw: ResolveKw, method: string, endpoint0: string | null | undefined): Promise<ResolveOut> {
  const endpoint = endpoint0 ?? ''; // a request with no endpoint (a 404) is no classic POST
  const period = await s.activePeriod();
  if (!period) throw new Abort(404);
  if (!(await leaderCan(s.base, h, u, leaderTierAbility(tier, 'view', kw)))
    || (method === 'POST' && leaderClassicPost(endpoint) && !(await leaderCan(s.base, h, u, leaderTierAbility(tier, leaderReqKind(method, endpoint), kw))))) throw new Abort(403);
  if ((tier === 'buceo' && !kw.grp) || !(tier === 'hod' || tier === 'buceo' || tier === 'group')) return calibResolveUnit(s, u, tier, kw, period);
  let scope: ResolveScope; let where: string; let params: (string | number)[]; let label: string; let grp: BuGroup | null = null;
  if (tier === 'hod') {
    if (!('hod_id' in kw)) throw new KeyError('hod_id');
    const hodId = kw.hod_id as HodId;
    if (!((await isHodOf(u, hodId, s.hasAppContext?.() === false ? null : () => s.seatWorld())) || isSuper(u))) throw new Abort(403);
    const skip = await hodReviewSkip(() => s.seatWorld(), hodId); // a calibrator is no HOD: nobody (2026-10-30)
    scope = { kind: 'hod', hodId, skip };
    where = `hod_id=?${skip ? HOD_SKIP_SQL : ''}`; params = [hodId as string | number];
    const n = hodIdNum(hodId); // `WHERE id=?`: a whole-number text reads as that number
    const hod = n === null ? null : await s.base.user(n);
    label = hod ? (hod.full_name as string) : hodId === null ? 'None' : String(hodId);
  } else if (tier === 'buceo') {
    const bg = kw.bg as string; const company = kw.company as string;
    grp = await s.buGroup(kw.grp as number);
    if (!grp || grp.business_group !== bg || grp.company !== company) throw new Abort(404);
    if (!(u.id === grp.calibrator_id || isSuper(u))) throw new Abort(403);
    scope = { kind: 'grp', bg, gid: grp.id };
    where = 'business_group=? AND id IN (SELECT user_id FROM calib_bu_group_people WHERE group_id=?)'; params = [bg, grp.id]; label = buGroupLabel(grp); if (s.groupLabel) label = s.groupLabel(bg, grp);
  } else if (tier === 'group') {
    const gid = kw.group_id as number;
    const group = await s.group(gid);
    if (!group) throw new Abort(404);
    if (!(u.id === group.calibrator_id || isSuper(u))) throw new Abort(403);
    scope = { kind: 'group', gid };
    where = 'id IN (SELECT subject_id FROM pm_calibration_group_members WHERE group_id=?)'; params = [gid]; label = group.name;
  } else throw new Error(`_pm_calib_resolve tier ${tier} is read by calibResolveUnit`); // unreachable: the unit tiers returned above
  const population = await s.population(scope);
  if (!population.length) throw new Abort(403);
  const scopeKey = tier === 'hod' ? hodScopeKey(kw.hod_id as HodId) : tier === 'buceo' ? groupScopeKey(grp!.id) : String(kw.group_id);
  const session = await s.base.session('perf', period.id, tier, scopeKey);
  const overalls = await s.overalls(period.id, population.map((p) => p.id));
  const out: ResolveOut = { period, population, session, overalls, scopeKey, scopeLabel: label, businessGroup: population[0].business_group, actorId: u.id, scopeWhere: [where, [...params]] };
  if (tier === 'buceo') { out.grp = grp!; out.others = []; }
  return out;
}

/**
 * _pm_calib_resolve, plain tier buceo (the unit, a falsy group id too) and tier bgceo (anything that is not hod / group / buceo reads as bgceo),
 * after the view ability check. Slice 4d (OneHR L100105+): the unit's seat (or any joined member's) or the super admin; where-set = the
 * calibration pool of the unit(s) that no calibration group holds and without the BU CEO's own seat; the BG CEO's is the group's people
 * but its own seat holder. scopeWhere = [kind, [bg, ...units]]; the where-set's ids are `scopeIds`.
 */
async function calibResolveUnit(s: ResolveStore, u: ResolveUser, tier: string, kw: ResolveKw, period: { id: number }): Promise<ResolveOut> {
  if (!s.unit) throw new Error('calibResolve: the store has no unit() reads, the plain unit tiers need them');
  const ur = await s.unit(); const env = ur.env;
  const me = env.w.users.find((x) => x.id === u.id) ?? null; // is_buceo_of / is_bgceo_of read the signed-in user's row
  const bg = kw.bg as string; const company = kw.company as string;
  const dm = displayMapOf(env);
  let join: CalibJoin | null = null; let whereSet: Obj[]; let label: string; let kind: string; let units: string[] = [];
  if (tier === 'buceo') {
    join = calibJoin(env, period.id, bg, company);
    units = join ? join.members : [company];
    const hasCtx = s.hasAppContext?.() !== false;
    if (!(units.some((c) => isBuceoOf(env, me, bg, c, hasCtx)) || isSuper(u))) throw new Abort(403);
    whereSet = unitWhere(env, bg, units);
    label = join ? join.label : (displayCompany(dm, bg, company) as string);
    kind = 'unit';
  } else {
    if (!(isBgceoOf(me, bg) || isSuper(u))) throw new Abort(403);
    whereSet = bgWhere(env, bg);
    label = displayBg(dm, bg) as string;
    kind = 'bg';
  }
  const population = populationOf(whereSet, ur.pop) as GroupUser[];
  if (population.length === 0) throw new Abort(403);
  const scopeKey = calibScopeKey(tier === 'buceo' ? 'buceo' : 'bg', { company: join ? join.lead : company, bg }) as string; // a plain unit: its lead, or its name; a group: the group
  const asGiven: string = tier; const session = await s.base.session('perf', period.id, asGiven, scopeKey); // the oracle looks up the tier as given, so an unknown tier finds no session
  const readFinal = (ids: number[]) => s.overalls(period.id, ids);
  const overalls = await readFinal(population.map((x) => x.id));
  const businessGroup = tier === 'buceo' && bg && env.calibu ? bg : population[0].business_group; // calib_unit_live(): the unit's own group
  const out: ResolveOut = {
    period, population, session, overalls,
    scopeKey,
    businessGroup,
    actorId: Number(u.id),
    scopeWhere: [kind, [bg, ...units]],
    scopeIds: whereSet.map((x) => x.id as number).sort((p, q) => p - q),
    scopeLabel: label };
  if (tier !== 'buceo') return out;
  out.grp = null;
  out.others = buUnitOthers(env, bg, units, ur.pop);
  if (join) {
    out.join = join;
    const ms: Record<string, CalibSession | null> = {};
    for (const m of join.members) ms[m] = await s.base.session('perf', period.id, 'buceo', m);
    out.memberSessions = ms;
    out.readOnly = !(isBuceoOf(env, me, bg, join.lead, s.hasAppContext?.() !== false) || isSuper(u));
  }
  return out;
}

// ---- pm_calibration_group_lock_people (L105231) ----
export type RouteForm = Readonly<Record<string, string | string[] | undefined>>;
export interface RouteStore { resolve: ResolveStore; lock: GroupLockStore }
export interface RouteRequest { method: string; endpoint: string; headers: Readonly<Record<string, string | undefined>>; form: RouteForm }
const pyStrip = (x: string): string => x.replace(/^\s+|\s+$/g, '');
const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v); // request.form.get
const many = (v: string | string[] | undefined): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]); // request.form.getlist

/** The Group Chief locks the people they ticked, or a whole department of their scope: the calibrator or the super admin only. */
export async function groupLockPeopleRoute(s: RouteStore, h: GroupLockHooks, u: ResolveUser, gid: number, req: RouteRequest): Promise<Reply> {
  let ctx: ResolveOut;
  try { ctx = await calibResolve(s.resolve, h.move, u, 'group', { group_id: gid }, req.method, req.endpoint); } catch (e) {
    if (e instanceof Abort) return { ret: { aborted: e.code }, flash: [] };
    throw e;
  }
  const back: Reply['ret'] = { redirect: `/pm_calibration_group_view/group_id=${gid}` };
  const xhr = req.headers['X-Requested-With'] === 'XMLHttpRequest' || one(req.form.ajax) === '1';
  const err = (msg: string, extra: Record<string, unknown> = {}): Reply => (xhr ? { ret: { ok: false, error: msg, ...extra }, flash: [] } : { ret: back, flash: [[msg, 'error'] as Flash] });
  const w = await h.windowClosedGroup(gid);
  if (w) return err(w, { window_closed: true });
  const dept = one(req.form.dept);
  let sids: number[];
  if (dept !== undefined) {
    const dbg = one(req.form.dept_bg) || ''; const dbu = one(req.form.dept_bu);
    sids = ctx.population.filter((p) => pyStrip(p.department ?? '') === pyStrip(dept) && (p.business_group ?? '') === dbg && (dbu === undefined || (p.company ?? '') === dbu)).map((p) => p.id);
  } else sids = many(req.form.sid).filter((x) => /^[0-9]+$/.test(x)).map((x) => parseInt(x, 10));
  if (!sids.length) return err('Tick the people to lock, or choose a department.');
  const lctx: GroupLockCtx = { period: ctx.period, business_group: ctx.businessGroup, scope_label: ctx.scopeLabel, session: ctx.session, overalls: ctx.overalls, population: ctx.population };
  const [done, skipped] = await groupLockPeople(s.lock, h, u, lctx, gid, sids);
  const msg = (done.length ? `${done.length} locked: their calls go to the super admin for the final band.` : 'Nobody was locked.')
    + (skipped.length ? ` Skipped: ${skipped.slice(0, 5).join('; ')}.` : '');
  if (xhr) return { ret: { ok: done.length > 0, locked: done.length, message: msg, error: done.length ? null : msg }, flash: [] };
  return { ret: back, flash: [[msg, done.length ? 'ok' : 'error']] };
}

// ---- in-memory store, for the parity tests ----
/** What the tier hod's memory population reads beyond the group world: the participant rule's tables, the KPI targets and the clock (epoch ms). */
export interface HodMemory { tables: Partial<PopulationTables> & { pm_kpi_targets?: Obj[]; buceo_seats?: Obj[]; calib_bu_groups?: Obj[]; pm_calibration_groups?: Obj[] }; nowMs: () => number }
export function createMemoryResolveStore(world: GroupWorld, now: () => string, periodId: number, cycleId: number, opts: { noPeriod?: boolean; overalls?: Record<string, string | null>; hod?: HodMemory; unit?: { readonly env: UnitEnv } } = {}) {
  const g = createMemoryGroupStore(world, now, periodId, cycleId);
  const reads = { population: 0, overalls: 0 };
  /** The unit tiers' reads: the live world and its request cache (`opts.unit.env`), and the period population: the pm module ONLY and a `pm_kpi_targets` row in this cycle (as tier hod reads it). */
  const unitReads = (): UnitReads => {
    if (!opts.unit || !opts.hod) throw new Error('the unit world is not set');
    const h = opts.hod.tables;
    const facts = populationFacts({ cycles: h.cycles ?? [], cycle_exclusions: h.cycle_exclusions ?? [], offline_results: h.offline_results ?? [], cycle_participants: h.cycle_participants ?? [],
      user_roles: h.user_roles ?? [], user_role_modules: h.user_role_modules ?? [], app_settings: world.app_settings ?? [] }, opts.hod.nowMs(), ['pm']);
    return { env: opts.unit.env, pop: pmPopulation(facts, new Set((h.pm_kpi_targets ?? []).filter((t) => periodId === t.cycle_id).map((t) => t.subject_id))) };
  };
  const resolve: ResolveStore = {
    base: g.base,
    async activePeriod() { return opts.noPeriod ? null : { id: periodId }; },
    async buGroup(id) { const raw = opts.unit ? buGroupOf(opts.unit.env, id) : null; return g.idx.all.get(opts.unit ? (raw ? (raw.id as number) : NaN) : id) ?? null; }, // 4d: an id text that is a whole number reads as that number
    groupLabel: opts.unit ? (bg: string, grp: BuGroup) => buGroupLabelShown(displayMapOf(opts.unit!.env), bg, grp) : undefined,
    async group(id) { return (world.pm_calibration_groups ?? []).find((x) => x.id === id) ?? null; },
    async seatWorld() { return seatWorldFrom({ users: world.users, buceo_seats: opts.hod?.tables.buceo_seats, calib_bu_groups: opts.hod?.tables.calib_bu_groups, pm_calibration_groups: world.pm_calibration_groups }); },
    async population(scope) {
      reads.population++;
      if (scope.kind === 'hod') {
        const h = opts.hod!.tables;
        const facts = populationFacts({ cycles: h.cycles ?? [], cycle_exclusions: h.cycle_exclusions ?? [], offline_results: h.offline_results ?? [], cycle_participants: h.cycle_participants ?? [],
          user_roles: h.user_roles ?? [], user_role_modules: h.user_role_modules ?? [], app_settings: world.app_settings ?? [] }, opts.hod!.nowMs(), ['pm']); // the pm module ONLY
        const targets = new Set((h.pm_kpi_targets ?? []).filter((t) => t.cycle_id === periodId).map((t) => t.subject_id as number));
        return hodPopulation(world.users, facts, targets, scope.hodId, scope.skip) as GroupUser[];
      }
      if (scope.kind === 'grp' && opts.unit) { // 4d: the group's people are bu_group_member_sql (the unit model) in the group's own business group, then the period population
        const ur = unitReads();
        return populationOf(groupPeople(ur.env, scope.bg, scope.gid), ur.pop) as GroupUser[];
      }
      const member = scope.kind === 'grp'
        ? new Set((world.calib_bu_group_people ?? []).filter((r) => r.group_id === scope.gid).map((r) => r.user_id))
        : new Set((world.pm_calibration_group_members ?? []).filter((r) => r.group_id === scope.gid).map((r) => r.subject_id));
      return world.users.filter((x) => x.role !== 'admin' && member.has(x.id) && (scope.kind !== 'grp' || x.business_group === scope.bg))
        .sort((a, b) => ((a.full_name ?? '') < (b.full_name ?? '') ? -1 : (a.full_name ?? '') > (b.full_name ?? '') ? 1 : 0));
    },
    async unit() { return unitReads(); },
    async overalls(_pid, ids) {
      reads.overalls++;
      return new Map(ids.filter((i) => opts.overalls?.[String(i)] !== undefined).map((i) => [i, opts.overalls![String(i)]] as const));
    },
  };
  return { ...g, resolve, route: { resolve, lock: g.lockStore } as RouteStore, reads };
}
