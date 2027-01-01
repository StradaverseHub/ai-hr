// Year-End step 6b-i: the `LiveRows` of `liveSnapshots` for a list of people in one cycle, read through the onehr_ye_*
// tables as OneHR 1b5dee4a reads them (calibration_group_of, calib_group_mode_for, _result_pin, result_released,
// _late_band_pin, _chair_locks, the sessions, adjustments and locks of the cycle, pm_final_overalls). The query count
// does not depend on how many people are asked. Reads only, mounted nowhere.
import { and, asc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import type { Band } from './core-bands';
import { chairOn, type LiveRows } from './core-live-result';
import { loadBuPanels } from './yearend-bu-panel-loader';
import {
  calibGroupMode, calibGroupModeFor, calibGroupModeKey, calibHasNoBgceo, calibNobgceoKey,
} from './yearend-calibration-group-model';
import type { overallData } from './yearend-overalls';
import { yearendOverallsPorts } from './yearend-overalls-ports';
import { requireYearendSuper } from './yearend-super-gate';

/** The 360 side of the potential result (OneHR `subject_band`, unpinned): no TypeScript home yet. */
export type Pot360Port = (cycleId: number, subjectIds: readonly number[]) => Promise<LiveRows['pot360']>;

export interface LiveLoaderDeps {
  /** The org display names the overall's band rules read; they have no table and stay the caller's code. */
  names: Parameters<typeof overallData>[1];
  /** ONEHR_CHAIR and ONEHR_CALIBU, as the deployment sets them. With ONEHR_CALIBU on the loader refuses to load. */
  env: Readonly<Record<string, string | undefined>>;
  /** Seam, asked once per batch. Required, so that no caller gets an empty potential by leaving it out. */
  pot360: Pot360Port;
  /** The line manager's overall; default `yearendOverallsPorts(...).pmFinalOveralls`. */
  overalls?: (cycleId: number, subjectIds: readonly number[]) => Promise<ReadonlyMap<number, { label: string | null } | null>>;
  /** false: load a calibrator's move without the reason they typed. No band rule reads it. */
  reasons?: boolean;
}

type Axis = 'pm' | 'pot';

/** SQLite TRIM(x): spaces only. */
const sqlTrim = (s: string | null): string => (s ?? '').replace(/^ +| +$/g, '');

/**
 * `tx` must be a `withTenant` transaction: RLS walls the tenant, and every query also names it. A person with no row in
 * the tenant is left out. `buPanels` stays empty: the panel travels as `buParts` (`loadBuPanels`). Pins are the rows as
 * they stand; `finalResult` and its per-request cache are yearend-final-result.ts.
 */
export async function loadLiveRows(tx: Tx, tenantId: string, cycleId: number, subjectIds: readonly number[], deps: LiveLoaderDeps): Promise<LiveRows & { overallHeld: ReadonlySet<number> }> {
  // loadBuPanels reads the plain business group and company, so with the calibration unit on it would answer for the
  // wrong unit. Refused until that is ported.
  if (deps.env.ONEHR_CALIBU === '1') {
    throw new Error('loadLiveRows: ONEHR_CALIBU is on, and the calibration unit is not ported to the BU panel loader yet');
  }
  // Only the super admin reads the pins. For anyone else RLS gives none, and a pinned person would get a live band.
  await requireYearendSuper(tx, tenantId, 'the live results');
  const ids = [...new Set(subjectIds)];

  const c = y.onehrYeCycle;
  const [cycle] = await tx.select({ half: c.half, noPotential: c.noPotential }).from(c).where(and(eq(c.tenantId, tenantId), eq(c.id, cycleId)));

  const u = y.onehrYePerson;
  const users = await tx.select({ id: u.id, businessGroup: u.businessGroup, company: u.company, hodId: u.hodId })
    .from(u).where(and(eq(u.tenantId, tenantId), inArray(u.id, ids))).orderBy(asc(u.id));
  const panels = await loadBuPanels(tx, tenantId, cycleId, ids, deps.reasons);

  // calibration_group_of: the highest group id wins
  const m = y.onehrYePmGroupMember;
  const members = await tx.select({ subjectId: m.subjectId, groupId: m.groupId }).from(m)
    .where(and(eq(m.tenantId, tenantId), inArray(m.subjectId, ids))).orderBy(asc(m.groupId));
  const groupOf = new Map(members.map((r) => [r.subjectId, r.groupId]));
  const gids = [...new Set(groupOf.values())];
  const s = y.onehrYeAppSetting;
  const settings = new Map((await tx.select({ key: s.key, value: s.value }).from(s)
    .where(and(eq(s.tenantId, tenantId), inArray(s.key, gids.flatMap((g) => [calibGroupModeKey(g), calibNobgceoKey(g)])))))
    .map((r) => [r.key, r.value]));
  // _bgceo_seats_by_bg
  const seats = new Map<string, Set<number>>();
  for (const r of await tx.select({ id: u.id, bg: u.bgceoBg }).from(u)
    .where(and(eq(u.tenantId, tenantId), isNull(u.leftAt), ne(u.role, 'admin')))) {
    const bg = sqlTrim(r.bg);
    if (bg) seats.set(bg, (seats.get(bg) ?? new Set()).add(r.id));
  }
  const groups = users.flatMap((p) => {
    const gid = groupOf.get(p.id);
    if (!gid) return [];
    const mode = calibGroupModeFor(gid, calibGroupMode(settings.get(calibGroupModeKey(gid))),
      settings.get(calibNobgceoKey(gid)) === '1', calibHasNoBgceo(seats, p.businessGroup ?? '', p.id)).mode;
    return [{ subjectId: p.id, groupId: gid, mode }];
  });

  const rr = y.onehrYeResultRelease;
  const releases = await tx.select({ subjectId: rr.subjectId, kind: rr.kind }).from(rr)
    .where(and(eq(rr.tenantId, tenantId), eq(rr.cycleId, cycleId), inArray(rr.subjectId, ids)));
  const rp = y.onehrYeResultPin;
  const pins = await tx.select({ subjectId: rp.subjectId, kind: rp.kind, band: rp.band, stage: rp.stage, detail: rp.detail }).from(rp)
    .where(and(eq(rp.tenantId, tenantId), eq(rp.cycleId, cycleId), inArray(rp.subjectId, ids)));

  const cs = y.onehrYeCalibSession;
  const sessions = await tx.select({ axis: cs.axis, id: cs.id, tier: cs.tier, scopeKey: cs.scopeKey, businessGroup: cs.businessGroup, lockedAt: cs.lockedAt }).from(cs)
    .where(and(eq(cs.tenantId, tenantId), eq(cs.cycleId, cycleId))).orderBy(asc(cs.id));
  const ca = y.onehrYeCalibAdjustment;
  const adjustments = await tx.select({ axis: ca.axis, sessionId: ca.sessionId, subjectId: ca.subjectId, band: ca.adjustedBand,
    justification: deps.reasons === false ? sql<string | null>`null` : ca.justification }).from(ca)
    .where(and(eq(ca.tenantId, tenantId), inArray(ca.subjectId, ids))).orderBy(asc(ca.id));
  const gl = y.onehrYeGroupLock;
  const groupLocks = await tx.select({ axis: gl.axis, groupId: gl.groupId, subjectId: gl.subjectId, lockedAt: gl.lockedAt }).from(gl)
    .where(and(eq(gl.tenantId, tenantId), eq(gl.cycleId, cycleId), inArray(gl.subjectId, ids))).orderBy(asc(gl.id));
  // talent_box_bu_locks is one table: the pm axis reads it by period_id, the potential axis by cycle_id
  const bl = y.onehrYeBuLock;
  const buLockRows = await tx.select({ periodId: bl.periodId, cycleId: bl.cycleId, businessGroup: bl.businessGroup, company: bl.company,
    lockedAt: bl.lockedAt }).from(bl)
    .where(and(eq(bl.tenantId, tenantId), or(eq(bl.periodId, cycleId), eq(bl.cycleId, cycleId)))).orderBy(asc(bl.id));
  const buLocks = buLockRows.flatMap(({ periodId, cycleId: own, ...lock }) => [
    ...(periodId === cycleId ? [{ axis: 'pm' as const, ...lock }] : []),
    ...(own === cycleId ? [{ axis: 'pot' as const, ...lock }] : []),
  ]);
  const lp = y.onehrYeLateBandPin;
  const latePins = await tx.select({ subjectId: lp.subjectId, axis: lp.axis, band: lp.band, locks: lp.locks }).from(lp)
    .where(and(eq(lp.tenantId, tenantId), eq(lp.cycleId, cycleId), inArray(lp.subjectId, ids)));
  const ch = y.onehrYeChairLock;
  const chairLocks = chairOn(deps.env)
    ? await tx.select({ cycleId: ch.cycleId, subjectId: ch.subjectId, axis: ch.axis, band: ch.band, lockedAt: ch.lockedAt }).from(ch)
      .where(and(eq(ch.tenantId, tenantId), eq(ch.cycleId, cycleId), inArray(ch.subjectId, ids)))
    : [];

  const overalls = await (deps.overalls ?? yearendOverallsPorts(tx, tenantId, deps.names).pmFinalOveralls)(cycleId, ids);
  const pot360 = await deps.pot360(cycleId, ids);

  return {
    // cycle_is_mid_year and cycle_has_potential; a cycle with no row is a year-end one with a potential result
    cycle: { id: cycleId, midYear: cycle?.half === 1, hasPotential: !cycle?.noPotential },
    people: users.map((p) => {
      const panel = panels.get(p.id);
      return { id: p.id, businessGroup: p.businessGroup, company: p.company, hodId: p.hodId,
        buScopeKey: panel?.buScopeKey ?? null, buShared: panel?.buShared ?? false, hodHasRole: panel?.hodHasRole ?? false };
    }),
    groups,
    releases: releases.map((r) => ({ subjectId: r.subjectId, kind: r.kind as Axis })),
    pins: pins.map((r) => ({ ...r, kind: r.kind as Axis, band: r.band as Band | null })),
    sessions: sessions.map((r) => ({ ...r, axis: r.axis as Axis, tier: r.tier as LiveRows['sessions'][number]['tier'] })),
    adjustments: adjustments.map((r) => ({ ...r, axis: r.axis as Axis, band: r.band as Band | null })),
    groupLocks: groupLocks.map((r) => ({ ...r, axis: r.axis as Axis })),
    buLocks,
    latePins: latePins.map((r) => ({ ...r, axis: r.axis as Axis, band: r.band as Band | null })),
    lmOverall: users.map((p) => ({ subjectId: p.id, label: (overalls.get(p.id)?.label ?? null) as Band | null })),
    // who has an overall at all: talent_status_for asks that apart from the label
    overallHeld: new Set(users.filter((p) => overalls.get(p.id)).map((p) => p.id)),
    chairLocks: chairLocks.map((r) => ({ ...r, axis: r.axis as Axis, band: r.band as Band })),
    buPanels: [],
    pot360,
    buParts: users.flatMap((p) => (['pm', 'pot'] as const).flatMap((axis) => {
      const parts = panels.get(p.id)?.[axis];
      const panel = panels.get(p.id);
      return parts && (parts.length || panel?.buShared) ? [{ subjectId: p.id, axis, parts }] : [];
    })),
  };
}
