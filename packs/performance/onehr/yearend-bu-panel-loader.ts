/**
 * Reads what OneHR's BU tier needs for a set of people, in a fixed number of queries however many are asked for, inside
 * the caller's `withTenant` transaction. Every query also filters by tenant. The band itself is `buPanelCall`, which
 * needs the person's running band and so belongs to the caller.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import * as y from '../../../db/onehr-yearend-schema';
import { buCalParts, type BuPart, type BuSessionRow } from './yearend-bu-panel';
import {
  buGroupsOfPerson, buScopeKey, buildBuGroups, hodHasRole, hodSeatKinds, type BuGroupsWorld,
} from './yearend-calibration-group-service';
import { requireYearendSuper } from './yearend-super-gate';

export interface BuPanelRows {
  /** The person's calibrators' group ids. */
  groupIds: number[];
  buScopeKey: string | null;
  buShared: boolean;
  /** Whether their HOD still holds the HOD role (`hod_has_role`). */
  hodHasRole: boolean;
  pm: BuPart[];
  pot: BuPart[];
}

/** Keyed by person id; a person the tenant does not hold is absent. */
/** `reasons` false leaves out what a calibrator typed, for a caller that may not read it. */
export async function loadBuPanels(tx: Tx, tenantId: string, cycleId: number, subjectIds: readonly number[], reasons = true): Promise<Map<number, BuPanelRows>> {
  await requireYearendSuper(tx, tenantId, 'the BU calibration');
  const ids = [...new Set(subjectIds)];
  if (!ids.length) return new Map();
  const P = y.onehrYePerson, C = y.onehrYeCycle, G = y.onehrYeCalibBuGroup, U = y.onehrYeCalibBuGroupUnit;
  const GP = y.onehrYeCalibBuGroupPerson, L = y.onehrYeCalibBuGroupLeft, O = y.onehrYeCalibBuGroupOut;
  const PN = y.onehrYeCalibBuPanel, W = y.onehrYeCalibBuPanelWeight, BS = y.onehrYeBuceoSeat, PG = y.onehrYePmGroup;
  const S = y.onehrYeCalibSession, A = y.onehrYeCalibAdjustment;

  // Named columns: the calculation's login (migration 12030) may not read a person's email or Employee ID.
  const people = await tx.select({ id: P.id, role: P.role, fullName: P.fullName, company: P.company, businessGroup: P.businessGroup,
    department: P.department, bgceoBg: P.bgceoBg, buceoCompany: P.buceoCompany, leftAt: P.leftAt, jobTitle: P.jobTitle, hodId: P.hodId }).from(P).where(eq(P.tenantId, tenantId));
  const cycles = await tx.select().from(C).where(eq(C.tenantId, tenantId));
  const groups = await tx.select().from(G).where(eq(G.tenantId, tenantId)).orderBy(asc(G.id));
  const units = await tx.select().from(U).where(eq(U.tenantId, tenantId));
  const groupPeople = await tx.select().from(GP).where(eq(GP.tenantId, tenantId));
  const left = await tx.select().from(L).where(eq(L.tenantId, tenantId));
  const out = await tx.select().from(O).where(eq(O.tenantId, tenantId));
  const panels = await tx.select().from(PN).where(eq(PN.tenantId, tenantId));
  const weights = await tx.select().from(W).where(eq(W.tenantId, tenantId));
  const seats = await tx.select().from(BS).where(eq(BS.tenantId, tenantId));
  const pmGroups = await tx.select().from(PG).where(eq(PG.tenantId, tenantId));
  // Every BU-level session, not this cycle's only: whether a calibrator keeps their own people reads an older lock.
  const sessions: BuSessionRow[] = await tx.select().from(S).where(and(eq(S.tenantId, tenantId), eq(S.tier, 'buceo'))).orderBy(asc(S.id));
  const adjustments = await tx.select({ axis: A.axis, id: A.id, sessionId: A.sessionId, subjectId: A.subjectId, adjustedBand: A.adjustedBand,
    justification: reasons ? A.justification : sql<string | null>`null`, gpSet: A.gpSet }).from(A).where(and(eq(A.tenantId, tenantId), inArray(A.subjectId, ids)));

  const sessionsOf = (axis: string) => sessions.filter((s) => s.axis === axis).map((s) => ({
    id: s.id, cycle_id: s.cycleId, tier: s.tier, scope_key: s.scopeKey, business_group: s.businessGroup || null, scope_label: null,
    locked_at: s.lockedAt, locked_by: s.lockedBy,
  }));
  const world: BuGroupsWorld = {
    users: people.map((p) => ({
      id: p.id, role: p.role, admin_bg: null, full_name: p.fullName, company: p.company, business_group: p.businessGroup,
      department: p.department, bgceo_bg: p.bgceoBg, buceo_company: p.buceoCompany, left_at: p.leftAt,
    })),
    calib_bu_groups: groups.map((g) => ({
      id: g.id, name: g.name, calibrator_id: g.calibratorId, business_group: g.businessGroup, company: g.company,
      active: g.active, panel_id: g.panelId,
    })),
    calib_bu_panels: panels.map((p) => ({ id: p.id, tag: p.tag, active: p.active })),
    calib_bu_group_units: units.map((u) => ({ group_id: u.groupId, company: u.company, department: u.department })),
    calib_bu_group_people: groupPeople.map((r) => ({ group_id: r.groupId, user_id: r.userId, business_group: r.businessGroup })),
    calib_bu_group_left: left.map((r) => ({ group_id: r.groupId, company: r.company })),
    calib_bu_group_out: out.map((r) => ({ group_id: r.groupId, user_id: r.userId })),
    cycles: cycles.map((c) => ({ id: c.id, is_active: c.isActive })),
    pm_calibration_sessions: sessionsOf('pm'),
    calibration_sessions: sessionsOf('pot'),
    buceo_seats: seats.map((s) => ({ user_id: s.userId })),
    pm_calibration_groups: pmGroups.map((g) => ({ id: g.id, name: '', calibrator_id: g.calibratorId })),
  };
  const index = buildBuGroups(world);
  const seatKinds = hodSeatKinds(world, index);
  const byId = new Map(people.map((p) => [p.id, p]));
  const calibrators = new Map(people.map((p) => [p.id, { id: p.id, fullName: p.fullName, jobTitle: p.jobTitle }]));

  const result = new Map<number, BuPanelRows>();
  for (const id of ids) {
    const p = byId.get(id);
    if (!p) continue;
    const subject = { id, business_group: p.businessGroup, company: p.company, department: p.department };
    const own = buGroupsOfPerson(index, subject);
    const parts = (axis: 'pm' | 'pot') => buCalParts({
      axis, cycleId, groups: own, panels, weights, calibrators, sessions, adjustments: adjustments.filter((a) => a.subjectId === id),
    });
    result.set(id, {
      groupIds: own.map((g) => g.id),
      buScopeKey: buScopeKey(index, subject),
      buShared: own.length > 1,
      hodHasRole: hodHasRole(seatKinds, p.hodId ?? 0),
      pm: parts('pm'),
      pot: parts('pot'),
    });
  }
  return result;
}
