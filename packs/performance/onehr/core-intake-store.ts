/**
 * Performance Core slice F — the Drizzle side of intake. NEEDS A DATABASE: typechecked, not run in the no-DB suite.
 *
 * `loadIntakeSnapshot` reads the HR master once per request: ONE query per table, each with an explicit tenant filter
 * on top of RLS and each limited to what is live today (MYT, `todayInKualaLumpur`). `core-intake.ts` then resolves
 * every reach from the snapshot in memory, so no population read is a query a person (docs/SCALE-AND-RELEASE-RULES.md).
 *
 * `loadCoreImport` writes `scripts/onehr-core-extract.ts`'s import file into slice B's tables in one transaction:
 * one batched insert a table, idempotent on each table's unique key (a re-run updates nothing it already holds).
 */
import { and, eq, gt, isNull, lte, or } from 'drizzle-orm';
import type { Column } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { onehrKpiLine, onehrResultHistory } from '../../../db/onehr-core-schema';
import {
  assignment, calibrationGroup, calibrationGroupMember, company, department, employment, hodAssignment, leaderSeat, person, reportingLine,
} from '../../../db/schema';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import type { CoreScope } from './core-permissions';
import type { CorePerson } from './core-read-service';
import type { IntakeSeatType, IntakeSnapshot } from './core-intake';
import { createIntake } from './core-intake';
import type { CoreImportFile } from './core-intake-import';

const SEAT_TYPES: ReadonlySet<string> = new Set<IntakeSeatType>(['bu_ceo', 'bg_ceo', 'group_chief']);

/** The HR master, live on `today` (YYYY-MM-DD, MYT), for one tenant: seven queries, none a person. */
export async function loadIntakeSnapshot(tx: Tx, tenantId: string, today: string): Promise<IntakeSnapshot> {
  const validOn = (from: Column, to: Column) => and(lte(from, today), or(isNull(to), gt(to, today)));

  const companies = await tx.select({ id: company.id, name: company.legalName, parentId: company.parentCompanyId })
    .from(company).where(eq(company.tenantId, tenantId));

  const emps = await tx.select({
    id: employment.id, employeeCode: employment.employeeCode, companyId: employment.companyId,
    name: person.fullName, terminatedOn: employment.terminatedOn,
  }).from(employment).innerJoin(person, eq(person.id, employment.personId)).where(eq(employment.tenantId, tenantId));

  const depts = await tx.select({ employmentId: assignment.employmentId, departmentId: assignment.departmentId, departmentName: department.name })
    .from(assignment).leftJoin(department, eq(department.id, assignment.departmentId))
    .where(and(eq(assignment.tenantId, tenantId), isNull(assignment.supersededAt), validOn(assignment.validFrom, assignment.validTo)));
  const deptOf = new Map(depts.map((d) => [d.employmentId, d]));

  const lm = await tx.select({ subordinateId: reportingLine.subordinateEmploymentId, managerId: reportingLine.managerEmploymentId })
    .from(reportingLine)
    .where(and(eq(reportingLine.tenantId, tenantId), eq(reportingLine.lineType, 'administrative'), isNull(reportingLine.supersededAt),
      validOn(reportingLine.validFrom, reportingLine.validTo)));

  const hod = await tx.select({ subjectId: hodAssignment.subjectEmploymentId, hodId: hodAssignment.hodEmploymentId })
    .from(hodAssignment)
    .where(and(eq(hodAssignment.tenantId, tenantId), isNull(hodAssignment.endedAt), validOn(hodAssignment.validFrom, hodAssignment.validTo)));

  const seats = await tx.select({
    seatType: leaderSeat.seatType, companyId: leaderSeat.companyId, calibrationGroupId: leaderSeat.calibrationGroupId, holderId: leaderSeat.holderEmploymentId,
  }).from(leaderSeat)
    .where(and(eq(leaderSeat.tenantId, tenantId), isNull(leaderSeat.endedAt), validOn(leaderSeat.validFrom, leaderSeat.validTo)));

  const members = await tx.select({ groupId: calibrationGroupMember.groupId, employmentId: calibrationGroupMember.employmentId })
    .from(calibrationGroupMember).innerJoin(calibrationGroup, eq(calibrationGroup.id, calibrationGroupMember.groupId))
    .where(and(eq(calibrationGroupMember.tenantId, tenantId), isNull(calibrationGroupMember.endedAt), isNull(calibrationGroup.retiredAt),
      validOn(calibrationGroupMember.validFrom, calibrationGroupMember.validTo)));

  return {
    tenantId,
    companies: companies.map((c) => ({ tenantId, ...c })),
    employments: emps.map((e) => ({
      tenantId, id: e.id, employeeCode: e.employeeCode, name: e.name, companyId: e.companyId,
      departmentId: deptOf.get(e.id)?.departmentId ?? null, departmentName: deptOf.get(e.id)?.departmentName ?? null,
      terminated: e.terminatedOn !== null && e.terminatedOn <= today,
    })),
    lmLines: lm.map((l) => ({ tenantId, ...l })),
    hodLinks: hod.map((h) => ({ tenantId, ...h })),
    seats: seats.filter((s) => SEAT_TYPES.has(s.seatType)).map((s) => ({ tenantId, ...s, seatType: s.seatType as IntakeSeatType })),
    groupMembers: members.map((m) => ({ tenantId, ...m })),
  };
}

/** The live resolver for one session: the people a viewer reaches, and the viewer's Core roles. */
export async function intakeForSession(tx: Tx, s: SessionContext): Promise<{
  rolesOf(viewerEmploymentId: string): ReturnType<ReturnType<typeof createIntake>['viewerRolesOf']>;
  peopleInReach(viewerEmploymentId: string, reach: CoreScope): Promise<CorePerson[]>;
}> {
  const intake = createIntake(await loadIntakeSnapshot(tx, s.tenantId, todayInKualaLumpur()));
  // As db/client.ts: a context with only `roles` reads them as group-wide grants (companyId null).
  const grants = s.grants ?? (s.roles ?? []).map((role) => ({ role, companyId: null as string | null }));
  return {
    rolesOf: (v) => intake.viewerRolesOf(v, grants),
    peopleInReach: async (v, reach) => intake.peopleInReach(v, reach, grants),
  };
}

/**
 * Load an extract file (scripts/onehr-core-extract.ts) into slice B's tables. One insert a table; a row already held
 * (same unique key) is left as it is, so a repeated load changes nothing. Held IDs never reach this function.
 */
export async function loadCoreImport(tx: Tx, tenantId: string, file: CoreImportFile): Promise<{ history: number; kpiLines: number }> {
  let history = 0;
  let kpiLines = 0;
  if (file.history.length) {
    const r = await tx.insert(onehrResultHistory).values(file.history.map((h) => ({
      tenantId, employmentId: h.employmentId, cycleLabel: h.cycleLabel, kind: h.kind, band: h.band, stage: h.stage,
      scoreValid: h.scoreValid ? 1 : 0, kpiTotal: null,
      releasedToPersonAt: h.releasedToPersonAt ? new Date(h.releasedToPersonAt) : null,
      releasedToLeadersAt: h.releasedToLeadersAt ? new Date(h.releasedToLeadersAt) : null, sourceRef: h.sourceRef,
    }))).onConflictDoNothing().returning({ id: onehrResultHistory.id });
    history = r.length;
  }
  if (file.kpiLines.length) {
    const r = await tx.insert(onehrKpiLine).values(file.kpiLines.map((l) => ({
      tenantId, employmentId: l.employmentId, year: l.year, position: l.position, kpiName: l.kpiName, description: l.description,
      method: l.method, unit: l.unit, weight: l.weight, midYearTarget: l.midYearTarget, yearEndTarget: l.yearEndTarget,
      buKpiRef: l.buKpiRef, csfLabel: l.csfLabel, sourceRef: l.sourceRef,
      approvedAt: l.approvedAt ? new Date(l.approvedAt) : null,
    }))).onConflictDoNothing().returning({ id: onehrKpiLine.id });
    kpiLines = r.length;
  }
  return { history, kpiLines };
}
