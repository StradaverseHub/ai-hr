/**
 * The host of the Department Review and calibration table screens: fills DeptDeps and TableDeps for the
 * signed-in viewer. Strict where a reader is not ported yet: no dates means no change, no late pass,
 * no lock without the lock gate. Anyone without the seat gets null (the page shows not found).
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
  buceoSeats, buGroupOf, calibJoin, calibPool, groupPeople, pmPopulation, type UnitEnv,
} from './yearend-calibration-unit-model';
import { groupScopeKey } from './yearend-calibration-group-model';
import { populationFacts } from './yearend-tbox-round2-read-service';
import { round2Refusal } from './yearend-tbox-round2-gate';
import type { DeptDeps } from './yearend-dept-review-service';
import type { TableDeps } from './yearend-calib-table-service';

export type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];
export type Row = Record<string, any>;

export const NO_DATES = "This part can't be changed yet: its dates aren't set up here.";
export const NO_LOCK = "Locking isn't available here yet.";
export const RELEASED = "Results are already released, so this can't be changed here.";
export const BAD_TEXT = "That remark can't be saved. Please reword it.";

/** Readers not ported yet, passed in as they arrive. */
export interface CalibWiring {
  windowClosed?: (part: string) => Promise<string | null>;
  latePass?: (part: string) => Promise<boolean>;
  curveRefusal?: TableDeps['curveRefusal'];
}

/** A leader picks a unit (company) or a calibration group; the super admin may pick any. */
export type SeatPick = { seat: 'bu'; company?: string } | { seat: 'cg'; groupId?: number };

export interface SeatOption { key: string; label: string; pick: SeatPick }

const TABLES = [
  'onehr_ye_person', 'onehr_ye_cycle', 'onehr_ye_user_role', 'onehr_ye_user_role_module',
  'onehr_ye_cycle_exclusion', 'onehr_ye_cycle_participant', 'onehr_ye_offline_result',
  'onehr_ye_app_setting', 'onehr_ye_buceo_seat', 'onehr_ye_calib_unit_join', 'onehr_ye_kpi_target',
  'onehr_ye_pm_group', 'onehr_ye_calib_bu_group', 'onehr_ye_calib_bu_group_unit',
  'onehr_ye_calib_bu_group_person', 'onehr_ye_calib_bu_group_left', 'onehr_ye_calib_bu_group_out',
  'onehr_ye_result_release', 'onehr_ye_talent_release',
] as const;

async function readWorld(tx: Tx, tenantId: string) {
  const t = {} as Record<(typeof TABLES)[number], Row[]>;
  for (const name of TABLES) {
    const res = await tx.execute(sql`SELECT * FROM ${sql.identifier(name)} WHERE tenant_id = ${tenantId}`);
    t[name] = ((res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])) as Row[];
  }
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
  return { tenantId, access, viewerId, users, w, cycle: cycleRef, facts, targets, env, live, textRefusal, calcTx };
}

export type Host = NonNullable<Awaited<ReturnType<typeof host>>>;

/** One transaction as the app, one as the calculation login; a missing calculation login fails closed. */
export async function withHost<T>(fn: (tx: Tx, h: Host) => Promise<T | null>): Promise<T | null> {
  const { s } = await scopedSession();
  return withTenant(s, async (tx) =>
    yearendCalcDb().withTenant({ tenantId: s.tenantId }, async (calcTx) => {
      const h = await host(tx, calcTx as unknown as Tx, s);
      return h ? fn(tx, h) : null;
    }));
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
        module: (k: 'pm' | 'calibration') => h.access.module(k),
        leaderRefusal: (a: 'hod.move', c: { name: string | null; unitOut: null }) => h.access.leaderRefusal(a, c),
      },
      windowClosed: (cell: string) => wiring.windowClosed ? wiring.windowClosed(cell) : Promise.resolve(NO_DATES),
      latePass: (cell: string) => wiring.latePass ? wiring.latePass(cell) : Promise.resolve(false),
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
      calib_bu_group_left: h.w.onehr_ye_calib_bu_group_left, calib_bu_group_out: h.w.onehr_ye_calib_bu_group_out,
    },
    calibu: h.env.ONEHR_CALIBU === '1', cache: new Map(),
  } as unknown as UnitEnv;
}

/** The seats this viewer may open: their own, or every one for the super admin. */
function seats(h: Host, env: UnitEnv, seat: 'bu' | 'cg'): (SeatOption & { bg: string; company: string; gid: number })[] {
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

/** The BU CEO's or calibrator's table. Null without that seat for the unit or group asked. */
export function withTableDeps<T>(
  pick: SeatPick, wiring: CalibWiring,
  fn: (tx: Tx, deps: TableDeps, options: SeatOption[]) => Promise<T>,
): Promise<T | null> {
  return withHost(async (tx, h) => {
    const env = unitEnv(h);
    const options = seats(h, env, pick.seat);
    const wanted = pick.seat === 'cg' ? (pick.groupId == null ? null : String(pick.groupId)) : (pick.company ?? null);
    const chosen = wanted === null ? options[0] : options.find((o) => o.key === wanted);
    if (!chosen) return null;
    let scopeKey: string;
    let memberKeys: readonly string[];
    let pool: Row[];
    const inPopulation = pmPopulation(h.facts as never, h.targets as never) as unknown as (u: Row[]) => Row[];
    if (pick.seat === 'cg') {
      if (!buGroupOf(env, chosen.gid)) return null;
      scopeKey = groupScopeKey(chosen.gid);
      memberKeys = [scopeKey];
      pool = inPopulation(groupPeople(env, chosen.bg, chosen.gid) as Row[]);
    } else {
      const join = calibJoin(env, h.cycle.id, chosen.bg, chosen.company);
      const units = join ? join.members : [chosen.company];
      scopeKey = join ? join.lead : chosen.company;
      memberKeys = units;
      const inPool = calibPool(env, chosen.bg, units as never) as unknown as (u: Row) => boolean;
      pool = inPopulation(h.users.filter(inPool));
    }
    const people = pool.sort(byName).map(asPerson);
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
    const deps = {
      tenantId: h.tenantId, cycle: h.cycle, calcTx: h.calcTx, live: h.live, facts: loadCalibFacts,
      access: {
        isSuper: h.access.isSuper, viewerId: h.viewerId,
        module: (k: 'pm' | 'calibration') => h.access.module(k),
        leaderRefusal: (a: 'bu.move' | 'cg.move', c: { name: string | null; unitOut: null }) => h.access.leaderRefusal(a, c),
      },
      seatHeld: true, seat: pick.seat, scopeKey, memberKeys, people, pat: null,
      businessGroup: pick.seat === 'cg' ? undefined : chosen.bg,
      // Read afresh in this transaction, for the page and the writers alike; the database refuses the write too.
      closedByBg: async (axis: string, person?: { id: number }) => {
        const reached = person ? [person] : people;
        if (!reached.length) return null;
        return round2Refusal({ seat: pick.seat, reach: await reachOf(axis, reached.map((p) => p.id)) });
      },
      closedEach: async (axis: string, those: { id: number }[]) => new Map(those.length
        ? (await reachOf(axis, those.map((p) => p.id))).map((r) => [r.id, round2Refusal({ seat: pick.seat, reach: [r] })])
        : []),
      windowClosed: (axis: string) => wiring.windowClosed ? wiring.windowClosed(axis) : Promise.resolve(NO_DATES),
      joinReadOnly: null,
      // Strict: any release for anyone on the table stops a reset.
      releasedRefusal: () => Promise.resolve(
        [...h.w.onehr_ye_result_release, ...h.w.onehr_ye_talent_release].some((r) =>
          Number(r.cycle_id) === h.cycle.id && people.some((p) => p.id === Number(r.subject_id))) ? RELEASED : null),
      waitingOn: () => Promise.resolve([]),
      lockedOnTalentBox: false,
      curveRefusal: wiring.curveRefusal ?? (() => Promise.resolve(NO_LOCK)),
      textRefusal: h.textRefusal,
    } as unknown as TableDeps;
    return fn(tx, deps, options.map(({ key, label, pick: p }) => ({ key, label, pick: p })));
  });
}
