import { buGroupLabel, type Flash, type Reply } from './yearend-calibration-lock-service';
import { groupScopeKey } from './yearend-calibration-group-model';
import {
  Abort, createMemoryGroupStore, groupLockPeople, type BuGroup, type GroupLockCtx, type GroupLockHooks, type GroupLockStore, type GroupUser, type GroupWorld,
} from './yearend-calibration-group-service';
import { leaderTierAbility } from './yearend-permissions';
import { isSuper } from './yearend-talent-move-model';
import { leaderCan, type CalibSession, type TalentMoveHooks, type TalentMoveStore } from './yearend-talent-move-service';

/**
 * Slice 2c-3: `_pm_calib_resolve` (L100105, OneHR app.py at cc994df2) for tier "group" and tier "buceo" with a calibration group (`grp`),
 * and the route gates of `pm_calibration_group_lock_people` (L105231). The hod, plain buceo (the unit join) and bgceo branches arrive
 * with slice 4. Held to OneHR's own Python by scripts/onehr-parity/yearend_2c3.py and test/onehr-yearend-2c3.test.ts.
 */
export type ResolveScope = { kind: 'grp'; bg: string; gid: number } | { kind: 'group'; gid: number };
export interface CalibGroupRow { id: number; name: string; calibrator_id: number | null }
export interface ResolveStore {
  base: TalentMoveStore;
  activePeriod(): Promise<{ id: number } | null>; // active_pm_period
  buGroup(id: number): Promise<BuGroup | null>; // bu_group (active groups only)
  group(id: number): Promise<CalibGroupRow | null>; // SELECT * FROM pm_calibration_groups WHERE id=?
  /** The scope's own people: `role != 'admin'`, in the period population, ORDER BY full_name. ONE read. */
  population(scope: ResolveScope): Promise<GroupUser[]>;
  /** pm_final_overalls(db, period, ids): ONE read for the whole population; a person with no overall is absent. */
  overalls(periodId: number, ids: readonly number[]): Promise<Map<number, string>>;
}
export interface ResolveOut {
  period: { id: number }; population: GroupUser[]; session: CalibSession | null; overalls: ReadonlyMap<number, string>;
  scopeKey: string; scopeLabel: string; businessGroup: string | null; actorId: number; scopeWhere: [string, (string | number)[]];
  grp?: BuGroup; others?: never[];
}
export interface ResolveUser { id: number; role: string | null; admin_bg: string | null; full_name: string | null; company: string | null }
export type ResolveKw = { group_id?: number; bg?: string; company?: string; grp?: number };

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
export async function calibResolve(s: ResolveStore, h: TalentMoveHooks, u: ResolveUser, tier: string, kw: ResolveKw, method: string, endpoint: string): Promise<ResolveOut> {
  const period = await s.activePeriod();
  if (!period) throw new Abort(404);
  if (!(await leaderCan(s.base, h, u, leaderTierAbility(tier, 'view', kw)))
    || (method === 'POST' && leaderClassicPost(endpoint) && !(await leaderCan(s.base, h, u, leaderTierAbility(tier, leaderReqKind(method, endpoint), kw))))) throw new Abort(403);
  let scope: ResolveScope; let where: string; let params: (string | number)[]; let label: string; let grp: BuGroup | null = null;
  if (tier === 'hod') throw new Error('_pm_calib_resolve tier hod arrives in slice 4');
  if (tier === 'buceo') {
    if (!kw.grp) throw new Error('_pm_calib_resolve tier buceo (the unit, no calibration group) arrives in slice 4');
    const bg = kw.bg as string; const company = kw.company as string;
    grp = await s.buGroup(kw.grp);
    if (!grp || grp.business_group !== bg || grp.company !== company) throw new Abort(404);
    if (!(u.id === grp.calibrator_id || isSuper(u))) throw new Abort(403);
    scope = { kind: 'grp', bg, gid: grp.id };
    where = 'business_group=? AND id IN (SELECT user_id FROM calib_bu_group_people WHERE group_id=?)'; params = [bg, grp.id]; label = buGroupLabel(grp);
  } else if (tier === 'group') {
    const gid = kw.group_id as number;
    const group = await s.group(gid);
    if (!group) throw new Abort(404);
    if (!(u.id === group.calibrator_id || isSuper(u))) throw new Abort(403);
    scope = { kind: 'group', gid };
    where = 'id IN (SELECT subject_id FROM pm_calibration_group_members WHERE group_id=?)'; params = [gid]; label = group.name;
  } else throw new Error(`_pm_calib_resolve tier ${tier} arrives in slice 4`);
  const population = await s.population(scope);
  if (!population.length) throw new Abort(403);
  const scopeKey = tier === 'buceo' ? groupScopeKey(grp!.id) : String(kw.group_id);
  const session = await s.base.session('perf', period.id, tier, scopeKey);
  const overalls = await s.overalls(period.id, population.map((p) => p.id));
  const out: ResolveOut = { period, population, session, overalls, scopeKey, scopeLabel: label, businessGroup: population[0].business_group, actorId: u.id, scopeWhere: [where, [...params]] };
  if (tier === 'buceo') { out.grp = grp!; out.others = []; }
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
export function createMemoryResolveStore(world: GroupWorld, now: () => string, periodId: number, cycleId: number, opts: { noPeriod?: boolean; overalls?: Record<string, string> } = {}) {
  const g = createMemoryGroupStore(world, now, periodId, cycleId);
  const reads = { population: 0, overalls: 0 };
  const resolve: ResolveStore = {
    base: g.base,
    async activePeriod() { return opts.noPeriod ? null : { id: periodId }; },
    async buGroup(id) { return g.idx.all.get(id) ?? null; },
    async group(id) { return (world.pm_calibration_groups ?? []).find((x) => x.id === id) ?? null; },
    async population(scope) {
      reads.population++;
      const member = scope.kind === 'grp'
        ? new Set((world.calib_bu_group_people ?? []).filter((r) => r.group_id === scope.gid).map((r) => r.user_id))
        : new Set((world.pm_calibration_group_members ?? []).filter((r) => r.group_id === scope.gid).map((r) => r.subject_id));
      return world.users.filter((x) => x.role !== 'admin' && member.has(x.id) && (scope.kind !== 'grp' || x.business_group === scope.bg))
        .sort((a, b) => ((a.full_name ?? '') < (b.full_name ?? '') ? -1 : (a.full_name ?? '') > (b.full_name ?? '') ? 1 : 0));
    },
    async overalls(_pid, ids) {
      reads.overalls++;
      return new Map(ids.filter((i) => opts.overalls?.[String(i)] != null).map((i) => [i, opts.overalls![String(i)]] as const));
    },
  };
  return { ...g, resolve, route: { resolve, lock: g.lockStore } as RouteStore, reads };
}
