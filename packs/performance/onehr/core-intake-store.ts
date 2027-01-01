/**
 * Performance Core slice F — the Drizzle side of intake, run on a real Postgres by test/onehr-core-read-budget.test.ts.
 *
 * `loadIntakeSnapshot` reads the HR master once per request: ONE query per table, each with an explicit tenant filter
 * on top of RLS and each limited to what is live today (MYT, `todayInKualaLumpur`). `core-intake.ts` then resolves
 * every reach from the snapshot in memory, so no population read is a query a person (docs/SCALE-AND-RELEASE-RULES.md).
 *
 * `loadCoreImport` writes `scripts/onehr-core-extract.ts`'s import file into slice B's tables in one transaction:
 * batched inserts, idempotent on each table's unique keys (a re-run updates nothing it already holds).
 */
import { and, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import type { Column } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { onehrKpiLine, onehrResultHistory } from '../../../db/onehr-core-schema';
import {
  assignment, calibrationGroup, calibrationGroupMember, company, department, employment, hodAssignment, leaderSeat, person, reportingLine,
} from '../../../db/schema';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import type { CoreScope } from './core-permissions';
import type { CorePerson, ReachBasis } from './core-read-service';
import type { IntakeGrant, IntakeSeatType, IntakeSnapshot } from './core-intake';
import { hodHasRole } from './core-seats';
import { ADMIN_GRANT_ROLES, createIntake, SCOPE_ROLE } from './core-intake';
import type { CoreImportFile } from './core-intake-import';
import { onehrInstant } from './core-intake-import';

const SEAT_TYPES: ReadonlySet<string> = new Set<IntakeSeatType>(['bu_ceo', 'bg_ceo', 'group_chief']);

/** The HR master, live on `today` (YYYY-MM-DD, MYT), for one tenant: seven queries, none a person. */
export async function loadIntakeSnapshot(tx: Tx, tenantId: string, today: string): Promise<IntakeSnapshot> {
  const validOn = (from: Column, to: Column) => and(lte(from, today), or(isNull(to), gt(to, today)));

  const companies = await tx.select({ id: company.id, name: company.legalName, parentId: company.parentCompanyId })
    .from(company).where(eq(company.tenantId, tenantId));

  const emps = await tx.select({
    id: employment.id, personId: employment.personId, employeeCode: employment.employeeCode, companyId: employment.companyId,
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
      tenantId, id: e.id, personId: e.personId, employeeCode: e.employeeCode, name: e.name, companyId: e.companyId,
      departmentId: deptOf.get(e.id)?.departmentId ?? null, departmentName: deptOf.get(e.id)?.departmentName ?? null,
      terminated: e.terminatedOn !== null && e.terminatedOn <= today,
    })),
    lmLines: lm.map((l) => ({ tenantId, ...l })),
    hodLinks: hod.map((h) => ({ tenantId, ...h })),
    seats: seats.filter((s) => SEAT_TYPES.has(s.seatType)).map((s) => ({ tenantId, ...s, seatType: s.seatType as IntakeSeatType })),
    groupMembers: members.map((m) => ({ tenantId, ...m })),
  };
}

/** A session's grants. As db/client.ts: a context with only `roles` reads them as group-wide grants (companyId null). */
export const sessionGrants = (s: SessionContext): IntakeGrant[] =>
  [...(s.grants ?? (s.roles ?? []).map((role) => ({ role, companyId: null as string | null })))];

/**
 * The grants OneHR reads for the signed-in person. Admin reach is the super admin's tenant-wide grant, or the companies in
 * OneHR's own scope table (`app.onehr_my_scope`, 17503). Any other Core admin grant is left out: it gives nothing here.
 */
export async function onehrGrants(tx: Tx, s: SessionContext): Promise<IntakeGrant[]> {
  const core = sessionGrants(s).filter((g) => !ADMIN_GRANT_ROLES.has(g.role) || (g.role === 'super_admin' && g.companyId === null));
  const scope = await tx.execute<{ companyId: string }>(sql`SELECT c AS "companyId" FROM app.onehr_my_scope() AS c`);
  return [...core, ...[...scope].map((r) => ({ role: SCOPE_ROLE, companyId: r.companyId }))];
}

/**
 * What an admin's reach needs, and no more: the companies and the viewer's own employment (two queries, whatever the
 * size of the group). `createIntake` over it answers the grants and `adminCompanyIds`; it holds nobody else, so it gives
 * no leader role and no population.
 */
export async function loadAdminScopeSnapshot(tx: Tx, tenantId: string, viewerEmploymentId: string, today: string): Promise<IntakeSnapshot> {
  const companies = await tx.select({ id: company.id, name: company.legalName, parentId: company.parentCompanyId })
    .from(company).where(eq(company.tenantId, tenantId));
  const own = await tx.select({
    id: employment.id, personId: employment.personId, employeeCode: employment.employeeCode, companyId: employment.companyId, terminatedOn: employment.terminatedOn,
  }).from(employment).where(and(eq(employment.tenantId, tenantId), eq(employment.id, viewerEmploymentId)));
  return {
    tenantId,
    companies: companies.map((c) => ({ tenantId, ...c })),
    employments: own.map((e) => ({
      tenantId, id: e.id, personId: e.personId, employeeCode: e.employeeCode, name: '', companyId: e.companyId,
      departmentId: null, departmentName: null, terminated: e.terminatedOn !== null && e.terminatedOn <= today,
    })),
    lmLines: [], hodLinks: [], seats: [], groupMembers: [],
  };
}

/** OneHR `hod_has_role` for the viewer, under any employment of theirs: a calibrator or CEO holds no HOD role. */
export async function viewerHoldsNoHodRole(tx: Tx, s: SessionContext): Promise<boolean> {
  const snap = await loadIntakeSnapshot(tx, s.tenantId, todayInKualaLumpur());
  const world = createIntake(snap).seatWorld();
  return snap.employments.some((e) => e.tenantId === s.tenantId && e.personId === s.personId && !e.terminated && !hodHasRole(world, e.id));
}

/** The live resolver for one session: the people a viewer reaches, and the viewer's Core roles. */
export async function intakeForSession(tx: Tx, s: SessionContext): Promise<{
  rolesOf(viewerEmploymentId: string): ReturnType<ReturnType<typeof createIntake>['viewerRolesOf']>;
  peopleInReach(viewerEmploymentId: string, reach: CoreScope, basis: ReachBasis): Promise<CorePerson[]>;
}> {
  const intake = createIntake(await loadIntakeSnapshot(tx, s.tenantId, todayInKualaLumpur()));
  const grants = await onehrGrants(tx, s);
  return {
    rolesOf: (v) => intake.viewerRolesOf(v, grants),
    peopleInReach: async (v, reach, basis) => intake.peopleInReach(v, reach, grants, basis),
  };
}

/** Rows an INSERT: Postgres takes at most 65,535 parameters a statement, and a KPI line has 15. */
const LOAD_BATCH = 1000;
const batches = <T>(rows: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(rows.length / LOAD_BATCH) }, (_, i) => rows.slice(i * LOAD_BATCH, (i + 1) * LOAD_BATCH));

/**
 * Load an extract file (scripts/onehr-core-extract.ts) into slice B's tables, in batches inside the caller's transaction.
 * A row already held is left as it is: a history row by person, cycle and kind; a KPI line by its OneHR source, so a line
 * the super admin has moved is not loaded a second time. A new line whose place another line holds is not skipped: the
 * database refuses it and the whole load stops, so no line is ever lost unseen. Held IDs never reach this function.
 */
export async function loadCoreImport(tx: Tx, tenantId: string, file: CoreImportFile): Promise<{ history: number; kpiLines: number }> {
  let history = 0;
  let kpiLines = 0;
  for (const rows of batches(file.history)) {
    const r = await tx.insert(onehrResultHistory).values(rows.map((h) => ({
      tenantId, employmentId: h.employmentId, cycleLabel: h.cycleLabel, kind: h.kind, band: h.band, stage: h.stage,
      scoreValid: h.scoreValid ? 1 : 0, kpiTotal: null,
      releasedToPersonAt: onehrInstant(h.releasedToPersonAt), releasedToLeadersAt: onehrInstant(h.releasedToLeadersAt), sourceRef: h.sourceRef,
    }))).onConflictDoNothing({ target: [onehrResultHistory.tenantId, onehrResultHistory.employmentId, onehrResultHistory.cycleLabel, onehrResultHistory.kind] })
      .returning({ id: onehrResultHistory.id });
    history += r.length;
  }
  for (const rows of batches(file.kpiLines)) {
    const r = await tx.insert(onehrKpiLine).values(rows.map((l) => ({
      tenantId, employmentId: l.employmentId, year: l.year, position: l.position, kpiName: l.kpiName, description: l.description,
      method: l.method, unit: l.unit, weight: l.weight, midYearTarget: l.midYearTarget, yearEndTarget: l.yearEndTarget,
      buKpiRef: l.buKpiRef, csfLabel: l.csfLabel, sourceRef: l.sourceRef, approvedAt: onehrInstant(l.approvedAt),
    }))).onConflictDoNothing({ target: [onehrKpiLine.tenantId, onehrKpiLine.employmentId, onehrKpiLine.year, onehrKpiLine.sourceRef] })
      .returning({ id: onehrKpiLine.id });
    kpiLines += r.length;
  }
  return { history, kpiLines };
}
