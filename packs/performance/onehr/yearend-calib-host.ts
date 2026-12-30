/**
 * The host of the Department Review and calibration table screens: fills DeptDeps and TableDeps for the
 * signed-in viewer. Dates come from the one part-dates reader (yearend-part-dates). Strict where a reader has no answer:
 * no change, no late pass, no lock without the lock gate. Anyone without the seat gets null (the page shows not found).
 */
import { sql } from 'drizzle-orm';
import { withTenant } from '@/db/client';
import { scopedSession } from '@/lib/scope';
import { yearendCalcDb } from '../../../db/yearend-calc';
import { loadAccess } from './access-store';
import { loadCalibFacts } from './yearend-calib-facts';
import { createPot360 } from './yearend-pot360-loader';
import { properName } from './source-guards';
import { storedTextRefusal } from './source-screen';
import { hodHasRole } from './core-seats';
import { hodPopulation, hodReviewSkip, seatWorldFrom } from './yearend-calibration-hod-model';
import {
  bgWhere, buceoSeats, buGroupOf, calibJoin, displayBg, displayMapOf, groupPeople, pmPopulation, populationOf, unitWhere, type UnitEnv,
} from './yearend-calibration-unit-model';
import { tableFor } from './yearend-calib-table-service';
import type { CalibAxis } from './yearend-released-band';
import { lockGate, type LockRow } from './yearend-calib-lock-gate';
import { loadStepState, tableLockRefusal } from './yearend-talent-box-step';
import { bgView } from './yearend-calib-bg-view';
import { groupScopeKey } from './yearend-calibration-group-model';
import { populationFacts } from './yearend-tbox-round2-read-service';
import { round2Refusal } from './yearend-tbox-round2-gate';
import { withConfirmed } from './yearend-confirmed';
import { yearendPartDates } from './yearend-part-dates';
import type { WindowCell } from './model';
import type { DeptDeps } from './yearend-dept-review-service';
import type { TableDeps } from './yearend-calib-table-service';
import type { GroupChiefDeps } from './yearend-calib-group-chief';

export type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];
export type Row = Record<string, any>;

export const NO_LOCK = "Locking isn't available here yet.";
export const RELEASED = "Results are already released, so this can't be changed here.";
export const UNIT_LOCKED = "This person's unit is already locked on the Talent Box, so their band can't be changed.";
export const BAD_TEXT = "That remark can't be saved. Please reword it.";

/** What a caller may put in the place of the host's own readers. */
export interface CalibWiring {
  windowClosed?: (part: string) => Promise<string | null>;
  latePass?: (part: string) => Promise<boolean>;
  curveRefusal?: TableDeps['curveRefusal'];
}

/**
 * A leader picks a unit (company) or a calibration group; the super admin may pick any. The BG CEO has the one
 * business group (only the super admin names another) and `company` filters what is shown.
 */
export type SeatPick = { seat: 'bu'; company?: string } | { seat: 'cg'; groupId?: number } | { seat: 'bg'; bg?: string; company?: string };

export interface SeatOption { key: string; label: string; pick: SeatPick }

const TABLES = [
  'onehr_ye_person', 'onehr_ye_cycle', 'onehr_ye_user_role', 'onehr_ye_user_role_module',
  'onehr_ye_cycle_exclusion', 'onehr_ye_cycle_participant', 'onehr_ye_offline_result',
  'onehr_ye_app_setting', 'onehr_ye_buceo_seat', 'onehr_ye_calib_unit_join', 'onehr_ye_kpi_target',
  'onehr_ye_pm_group', 'onehr_ye_calib_bu_group', 'onehr_ye_calib_bu_group_unit',
  'onehr_ye_calib_bu_group_person', 'onehr_ye_calib_bu_group_left', 'onehr_ye_calib_bu_group_out', 'onehr_ye_calib_bu_panel', 'onehr_ye_calib_session',
  'onehr_ye_result_release', 'onehr_ye_talent_release', 'onehr_ye_pbt_achievement',
  'onehr_ye_cycle_module', 'onehr_ye_bu_lock', 'onehr_ye_pm_group_member',
] as const;

async function readWorld(tx: Tx, tenantId: string) {
  const t = {} as Record<(typeof TABLES)[number], Row[]>;
  for (const name of TABLES) {
    const res = await tx.execute(sql`SELECT * FROM ${sql.identifier(name)} WHERE tenant_id = ${tenantId}`);
    t[name] = ((res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])) as Row[];
  }
  t.onehr_ye_person = await withConfirmed(tx, t.onehr_ye_person);
  return t;
}

export const byName = (a: Row, b: Row) => String(a.full_name).localeCompare(String(b.full_name));
export const asPerson = (u: Row) => ({ id: Number(u.id), name: String(u.full_name), company: String(u.company ?? '') });

async function host(tx: Tx, calcTx: Tx, s: Awaited<ReturnType<typeof scopedSession>>['s']) {
  const tenantId = s.tenantId;
  const access = await loadAccess(tx, s);
  const me = access.link.me;
  const w = await readWorld(tx, tenantId);
  const users = w.onehr_ye_person;
  const mine = me ? users.filter((u) => u.employee_id === me.employeeNo) : [];
  if (mine.length !== 1 && !access.isSuper) return null;
  const viewerId = mine.length === 1 ? Number(mine[0].id) : 0;
  const cycle = w.onehr_ye_cycle.filter((c) => Number(c.is_active) === 1)
    .sort((a, b) => Number(a.id) - Number(b.id))[0];
  if (!cycle) return null;
  const cycleRef = { id: Number(cycle.id), name: (cycle.name ?? null) as string | null };
  const facts = populationFacts({
    cycles: w.onehr_ye_cycle, cycle_exclusions: w.onehr_ye_cycle_exclusion,
    offline_results: w.onehr_ye_offline_result, cycle_participants: w.onehr_ye_cycle_participant,
    user_roles: w.onehr_ye_user_role, user_role_modules: w.onehr_ye_user_role_module,
    app_settings: w.onehr_ye_app_setting,
  } as never, Date.now(), ['pm']);
  const targets = new Set<number>(w.onehr_ye_kpi_target
    .filter((k) => Number(k.cycle_id) === cycleRef.id).map((k) => Number(k.subject_id)));
  const env = process.env;
  const names = {
    properName: (t: unknown) => String(properName(t as never)),
    displayCompany: (_bg: unknown, company: unknown) => String(properName(company as never)),
  };
  const live = { names, env, pot360: createPot360(calcTx, tenantId, { env, configCycleId: cycleRef.id }) } as unknown as DeptDeps['live'];
  const textRefusal = (text: string) => (storedTextRefusal(text) ? BAD_TEXT : null);
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const dates = yearendPartDates(tx as never, s, { year: num(cycle.year), half: num(cycle.half) }, me?.employeeNo ?? null);
  return { tenantId, access, viewerId, users, w, dates, cycle: cycleRef, facts, targets, env, live, textRefusal, calcTx };
}

export type Host = NonNullable<Awaited<ReturnType<typeof host>>>;

/**
 * OneHR asks the cycle's switch (cycle_module_on: no row = on) for both axes; performance also needs the
 * viewer's role module, and potential a cycle that has potential. 'calibration' is not a role module.
 */
export function partOn(h: Host, key: 'pm' | 'calibration') {
  const on = !h.w.onehr_ye_cycle_module.some((r) =>
    Number(r.cycle_id) === h.cycle.id && r.module_key === key && Number(r.active) === 0);
  if (key === 'pm') return on && h.access.module('pm');
  return on && !h.w.onehr_ye_cycle.some((c) => Number(c.id) === h.cycle.id && Number(c.no_potential));
}

/** The unit's profit-after-tax achievement this cycle; null when none is entered. */
export function patOf(h: Host, bg: string, company: string): number | null {
  const row = h.w.onehr_ye_pbt_achievement.find((r) =>
    Number(r.cycle_id) === h.cycle.id && r.business_group === bg && r.company === company);
  return row ? Number(row.achievement_pct) : null;
}

/** One transaction as the app, one as the calculation login; a missing calculation login fails closed. */
export async function withHost<T>(fn: (tx: Tx, h: Host) => Promise<T | null>): Promise<T | null> {
  const { s } = await scopedSession();
  return withTenant(s, async (tx) =>
    yearendCalcDb().withTenant({ tenantId: s.tenantId }, async (calcTx) => {
      const h = await host(tx, calcTx as unknown as Tx, s);
      return h ? fn(tx, h) : null;
    }));
}

/** The signed-in viewer's leader seats above the unit, read from the server's rows, never from the request. */
export interface LeaderSeats {
  /** The Year-End user id; 0 for a super admin with no record of their own. */
  viewerId: number;
  isSuper: boolean;
  /** The business group this viewer is BG CEO of (`bgceo_bg`), or null. */
  bgCeoOf: string | null;
  /** The calibration groups this viewer is Group Chief (calibrator) of. */
  groupChiefGroupIds: number[];
}
export function leaderSeatsOf(users: readonly Row[], pmGroups: readonly Row[], viewerId: number, isSuper: boolean): LeaderSeats {
  const me = viewerId ? users.find((u) => Number(u.id) === viewerId) : undefined;
  return {
    viewerId, isSuper, bgCeoOf: me?.bgceo_bg ? String(me.bgceo_bg) : null,
    groupChiefGroupIds: viewerId
      ? pmGroups.filter((g) => Number(g.calibrator_id) === viewerId).map((g) => Number(g.id)) : [],
  };
}
/** Null when the viewer has no Year-End record or there is no active cycle. */
export function withLeaderSeats<T>(fn: (tx: Tx, seats: LeaderSeats) => Promise<T>): Promise<T | null> {
  return withHost((tx, h) => fn(tx, leaderSeatsOf(h.users, h.w.onehr_ye_pm_group, h.viewerId, h.access.isSuper)));
}

/** The HOD's Department Review. Null without an HOD role (a calibrator holds none). */
export function withHodDeps<T>(wiring: CalibWiring, fn: (tx: Tx, deps: DeptDeps) => Promise<T>): Promise<T | null> {
  return withHost(async (tx, h) => {
    if (!h.viewerId) return null;
    const world = seatWorldFrom({
      users: h.users, buceo_seats: h.w.onehr_ye_buceo_seat,
      calib_bu_groups: h.w.onehr_ye_calib_bu_group, pm_calibration_groups: h.w.onehr_ye_pm_group,
    } as never);
    if (!hodHasRole(world, String(h.viewerId))) return null;
    const skip = await hodReviewSkip(world as never, h.viewerId as never);
    const people = hodPopulation(h.users as never, h.facts as never, h.targets, h.viewerId, skip as never)
      .map(asPerson);
    const deps = {
      tenantId: h.tenantId, cycle: h.cycle, calcTx: h.calcTx, live: h.live, people,
      access: {
        isSuper: h.access.isSuper, viewerId: h.viewerId,
        module: (k: 'pm' | 'calibration') => partOn(h, k),
        leaderRefusal: (a: 'hod.move', c: { name: string | null; unitOut: null }) => h.access.leaderRefusal(a, c),
      },
      windowClosed: (cell: string) => wiring.windowClosed ? wiring.windowClosed(cell) : h.dates.refusal(cell as WindowCell),
      latePass: (cell: string) => wiring.latePass ? wiring.latePass(cell) : h.dates.late(cell as WindowCell),
      textRefusal: h.textRefusal,
    } as unknown as DeptDeps;
    return fn(tx, deps);
  });
}

function unitEnv(h: Host): UnitEnv {
  return {
    w: {
      users: h.users, cycles: h.w.onehr_ye_cycle, buceo_seats: h.w.onehr_ye_buceo_seat,
      calib_unit_joins: h.w.onehr_ye_calib_unit_join, calib_bu_groups: h.w.onehr_ye_calib_bu_group,
      calib_bu_group_units: h.w.onehr_ye_calib_bu_group_unit, calib_bu_group_people: h.w.onehr_ye_calib_bu_group_person,
      calib_bu_group_left: h.w.onehr_ye_calib_bu_group_left, calib_bu_group_out: h.w.onehr_ye_calib_bu_group_out, calib_bu_panels: h.w.onehr_ye_calib_bu_panel,
      pm_calibration_sessions: h.w.onehr_ye_calib_session.filter((s) => s.axis === 'pm'),
      calibration_sessions: h.w.onehr_ye_calib_session.filter((s) => s.axis === 'pot'),
    },
    calibu: h.env.ONEHR_CALIBU === '1', cache: new Map(),
  } as unknown as UnitEnv;
}

/** The seats this viewer may open: their own, or every one for the super admin. */
function seats(h: Host, env: UnitEnv, seat: SeatPick['seat']): (SeatOption & { bg: string; company: string; gid: number })[] {
  if (seat === 'bg') {
    const own = leaderSeatsOf(h.users, h.w.onehr_ye_pm_group, h.viewerId, h.access.isSuper).bgCeoOf;
    const groups = h.access.isSuper
      ? [...new Set(h.users.map((u) => String(u.business_group ?? '')).filter(Boolean))].sort()
      : own ? [own] : [];
    return groups.map((bg) => ({
      key: bg, label: String(displayBg(displayMapOf(env), bg)), pick: { seat: 'bg' as const, bg }, bg, company: '', gid: 0,
    }));
  }
  if (seat === 'cg') {
    return h.w.onehr_ye_calib_bu_group
      .filter((g) => Number(g.active) === 1 && (h.access.isSuper || Number(g.calibrator_id) === h.viewerId))
      .map((g) => ({
        key: String(g.id), label: String(g.name), pick: { seat: 'cg' as const, groupId: Number(g.id) },
        bg: String(g.business_group), company: String(g.company ?? ''), gid: Number(g.id),
      }));
  }
  const pairs: [string, string][] = h.access.isSuper
    ? h.w.onehr_ye_buceo_seat.map((r) => [String(r.business_group), String(r.company)])
    : (buceoSeats(env, h.viewerId) as unknown as [string, string][]);
  const seen = new Set<string>();
  return pairs.filter(([bg, co]) => !seen.has(`${bg}\n${co}`) && !!seen.add(`${bg}\n${co}`))
    .map(([bg, co]) => ({
      key: co, label: co, pick: { seat: 'bu' as const, company: co }, bg, company: co, gid: 0,
    }));
}

/** The BU CEO's, calibrator's or BG CEO's table. Null without that seat for the unit or group asked. */
export function withTableDeps<T>(
  pick: SeatPick, wiring: CalibWiring,
  fn: (tx: Tx, deps: TableDeps, options: SeatOption[]) => Promise<T>,
): Promise<T | null> {
  return withHost(async (tx, h) => {
    const env = unitEnv(h);
    const options = seats(h, env, pick.seat);
    const wanted = pick.seat === 'cg' ? (pick.groupId == null ? null : String(pick.groupId))
      : pick.seat === 'bg' ? (pick.bg ?? null) : (pick.company ?? null);
    const chosen = wanted === null ? options[0] : options.find((o) => o.key === wanted);
    if (!chosen) return null;
    let scopeKey: string;
    let memberKeys: readonly string[];
    let pool: Row[];
    const inPopulation = pmPopulation(h.facts as never, h.targets as never) as unknown as (u: Row[]) => Row[];
    if (pick.seat === 'bg') {
      scopeKey = chosen.bg;
      memberKeys = [scopeKey];
      // The whole business group but its BG CEO.
      pool = populationOf(bgWhere(env, chosen.bg), inPopulation as never) as unknown as Row[];
    } else if (pick.seat === 'cg') {
      if (!buGroupOf(env, chosen.gid)) return null;
      scopeKey = groupScopeKey(chosen.gid);
      memberKeys = [scopeKey];
      pool = inPopulation(groupPeople(env, chosen.bg, chosen.gid) as Row[]);
    } else {
      const join = calibJoin(env, h.cycle.id, chosen.bg, chosen.company);
      const units = join ? join.members : [chosen.company];
      scopeKey = join ? join.lead : chosen.company;
      memberKeys = units;
      // The unit's calibration-group people, its BU CEO and a BGCFO calibrator are decided elsewhere, so they are not here.
      pool = populationOf(unitWhere(env, chosen.bg, units), inPopulation as never) as unknown as Row[];
    }
    const people = pool.sort(byName).map(asPerson);
    const patFor = (company: string) => patOf(h, chosen.bg, company);
    const followed = (company: string) => calibJoin(env, h.cycle.id, chosen.bg, company)?.curve_of ?? company;
    // The curve follows one unit: the calibration group's picked unit, the joined units' picked unit, or this one.
    // The BG CEO's curves are worked out per unit by `show`, so the whole table carries none.
    const pat = pick.seat === 'bg' ? null
      : patFor(pick.seat === 'cg' ? String(buGroupOf(env, chosen.gid)?.company ?? '') : followed(chosen.company));
    const settings: Parameters<typeof lockGate>[0]['store'] = {
      read: (keys, prefix) => Promise.resolve(h.w.onehr_ye_app_setting
        .map((r) => ({ key: String(r.key), value: (r.value ?? null) as string | null }))
        .filter((r) => keys.includes(r.key) || r.key.startsWith(prefix))),
      write: () => Promise.reject(new Error('Read only.')),
      remove: () => Promise.reject(new Error('Read only.')),
    };
    // The BG CEO's lock is checked at its own tier, where the gate also asks the talent status ratio and refuses until it is given.
    const curveGateFor = (rows: (a: CalibAxis) => Promise<readonly LockRow[]>, what?: string) => async (axis: CalibAxis) => {
      const units = new Set(people.filter((p) => axis === 'pot' || h.targets.has(p.id)).map((p) => p.company).filter(Boolean));
      return lockGate({
        tx, store: settings, cycleId: h.cycle.id, tier: pick.seat === 'bg' ? 'bgceo' : 'buceo', scopeKey, subjectIds: people.map((p) => p.id),
        rows, what, pat, groupUnits: pick.seat === 'cg' ? units.size : null, joinedUnits: memberKeys.length > 1 ? memberKeys : null,
        businessGroup: chosen.bg, unitLabel: (company) => String(properName(company as never)),
      })(axis);
    };
    const gate: TableDeps['curveRefusal'] = curveGateFor(async (a) => (await tableFor(tx, deps, a, null)).rows);
    // A person named on the Talent Box step list locks there; units calibrated together lock on the table.
    const step = pick.seat === 'bg' ? null : await loadStepState(tx, h.cycle.id, scopeKey, chosen.bg);
    const lockedOnTalentBox = !!step?.named && (pick.seat === 'cg' || memberKeys.length === 1);
    // The BG CEO's unit filter: a unit with nobody on the table is not found.
    const unit = pick.seat === 'bg' ? pick.company ?? null : null;
    if (unit !== null && !people.some((p) => p.company === unit)) return null;
    const lockedUnits = new Set(h.w.onehr_ye_bu_lock
      .filter((l) => (Number(l.cycle_id) === h.cycle.id || Number(l.period_id) === h.cycle.id) && l.business_group === chosen.bg)
      .map((l) => String(l.company)));
    const show: TableDeps['show'] = pick.seat !== 'bg' ? undefined : (axis, table) => bgView(axis, table, {
      unit, heading: `${chosen.label} overall`, patOf: (company) => patFor(followed(company)),
    });
    // One read for the page, the writers and the whole box.
    const reachOf = async (axis: string, ids: number[]) => {
      const rows = (await tx.execute(sql`SELECT c.subject_id AS id, c.reason
        FROM app.onehr_ye_calib_closed(${h.cycle.id}::integer, ${axis}::text, 'buceo'::text, ${ids}::integer[]) c`)) as unknown as Row[];
      const read = new Map(rows.map((r) => [Number(r.id), r.reason as string | null]));
      return ids.map((id) => {
        const u = h.users.find((x) => Number(x.id) === id);
        const bg = String(u?.business_group ?? ''), company = String(u?.company ?? '');
        return { id, unit: `${bg}\n${company}`, label: String(properName((company || bg) as never)), read: read.get(id) };
      });
    };
    const unitShut = (p: { company: string }) => (lockedUnits.has(p.company) ? UNIT_LOCKED : null);
    const deps: TableDeps = {
      show, tenantId: h.tenantId, cycle: h.cycle, calcTx: h.calcTx, live: h.live, facts: loadCalibFacts,
      access: {
        isSuper: h.access.isSuper, viewerId: h.viewerId,
        module: (k: 'pm' | 'calibration') => partOn(h, k),
        leaderRefusal: (a: 'bu.move' | 'cg.move' | 'bg.view' | 'bg.move' | 'bu.lock' | 'cg.lock', c: { name: string | null; unitOut: null }) => h.access.leaderRefusal(a, c),
      },
      seatHeld: true, seat: pick.seat, scopeKey, businessGroup: chosen.bg, name: pick.seat === 'bu' ? String(properName(followed(chosen.company) as never)) : chosen.label, memberKeys, people, pat,
      // Read afresh in this transaction, for the page and the writers alike; the database refuses the write too.
      closedByBg: async (axis: string, person?: { id: number; company: string }) => {
        // The BG CEO decides above the unit: a unit already locked on the Talent Box stays as it is.
        if (pick.seat === 'bg') return person ? unitShut(person) : null;
        const reached = person ? [person] : people;
        if (!reached.length) return null;
        return round2Refusal({ seat: pick.seat, reach: await reachOf(axis, reached.map((p) => p.id)) });
      },
      closedEach: async (axis: string, those: { id: number; company: string }[]) => {
        const seat = pick.seat;
        if (seat === 'bg') return new Map(those.map((p) => [p.id, unitShut(p)]));
        return new Map(those.length
          ? (await reachOf(axis, those.map((p) => p.id))).map((r) => [r.id, round2Refusal({ seat, reach: [r] })]) : []);
      },
      windowClosed: (axis: string) => wiring.windowClosed ? wiring.windowClosed(axis)
        : h.dates.refusal(pick.seat === 'bg' ? 'tb_bgceo' : axis === 'pm' ? 'pm_buceo' : 'pot_buceo'),
      joinReadOnly: null,
      // Strict: any release for anyone on the table stops a reset.
      releasedRefusal: () => Promise.resolve(
        [...h.w.onehr_ye_result_release, ...h.w.onehr_ye_talent_release].some((r) =>
          Number(r.cycle_id) === h.cycle.id && people.some((p) => p.id === Number(r.subject_id))) ? RELEASED : null),
      waitingOn: () => Promise.resolve([]),
      lockedOnTalentBox,
      tableLockRefusal: () => tableLockRefusal(tx, deps),
      boxCurve: (axis: CalibAxis, rows: readonly LockRow[]) => curveGateFor(() => Promise.resolve(rows), 'Talent Box')(axis),
      curveRefusal: wiring.curveRefusal ?? gate,
      textRefusal: h.textRefusal,
    } as unknown as TableDeps;
    return fn(tx, deps, options.map(({ key, label, pick: p }) => ({ key, label, pick: p })));
  });
}

/**
 * The Group Chief's table. The seat is the group's calibrator, read from the server's rows (the super admin may open any
 * group). A person in two groups belongs to the newest. Null without the seat.
 */
export function withGroupChiefDeps<T>(
  groupId: number | null, wiring: CalibWiring,
  fn: (tx: Tx, deps: GroupChiefDeps, options: { id: number; label: string }[]) => Promise<T>,
): Promise<T | null> {
  return withHost(async (tx, h) => {
    const own = leaderSeatsOf(h.users, h.w.onehr_ye_pm_group, h.viewerId, h.access.isSuper).groupChiefGroupIds;
    const options = h.w.onehr_ye_pm_group
      .filter((g) => h.access.isSuper || own.includes(Number(g.id)))
      .map((g) => ({ id: Number(g.id), label: String(g.name) }))
      .sort((a, b) => a.id - b.id);
    const chosen = groupId === null ? options[0] : options.find((o) => o.id === groupId);
    if (!chosen) return null;
    const newest = new Map<number, number>();
    for (const m of h.w.onehr_ye_pm_group_member) {
      newest.set(Number(m.subject_id), Math.max(Number(m.group_id), newest.get(Number(m.subject_id)) ?? 0));
    }
    const inPopulation = pmPopulation(h.facts as never, h.targets as never) as unknown as (u: Row[]) => Row[];
    const people = inPopulation(h.users.filter((u) =>
      newest.get(Number(u.id)) === chosen.id && u.role !== 'admin' && !u.left_at)).sort(byName).map(asPerson);
    const deps: GroupChiefDeps = {
      tenantId: h.tenantId, cycle: h.cycle, calcTx: h.calcTx, live: h.live, facts: loadCalibFacts,
      access: {
        isSuper: h.access.isSuper, viewerId: h.viewerId,
        module: (k) => partOn(h, k),
        leaderRefusal: (a, c) => h.access.leaderRefusal(a, c),
      },
      groupId: chosen.id, name: chosen.label, people,
      // The Group Chief works to the BG CEO's dates; the super admin, who may act on any group, is not held to them.
      windowClosed: (axis) => wiring.windowClosed ? wiring.windowClosed(axis)
        : h.access.isSuper ? Promise.resolve(null) : h.dates.refusal('tb_bgceo'),
      releasedRefusal: () => Promise.resolve(
        [...h.w.onehr_ye_result_release, ...h.w.onehr_ye_talent_release].some((r) =>
          Number(r.cycle_id) === h.cycle.id && people.some((p) => p.id === Number(r.subject_id))) ? RELEASED : null),
      textRefusal: h.textRefusal,
    };
    return fn(tx, deps, options);
  });
}
