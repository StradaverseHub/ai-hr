/**
 * The link to OneHR's people, read side: who is this person, who is their manager, what may they see.
 *
 * ai-hr's staff records are the people; OneHR's Employee ID is `employment.employee_code`, matched exactly
 * (core-intake.ts `employeeIdIndex`). Every relation and role comes from Performance Core's intake, so a module
 * reading this cannot answer differently from the Core views. One batched load per request, then pure reads.
 *
 * Loaded under the caller's own session, so row-level security applies, with one addition: the people the viewer's
 * own HOD links, seats and Group Chief group cover (`app.onehr_seat_people`, directory facts only). Anyone else the
 * session may not read is null. A covered person's line manager stays hidden unless the session may read it. `relationTo` answers what the viewer is to a person; what that relation
 * may do is the calling module's own permission table.
 */
import { and, eq, sql } from 'drizzle-orm';
import { myEmploymentsTx } from '../../../core/read';
import type { SessionContext, Tx } from '../../../db/client';
import { employment, jobGrade } from '../../../db/schema';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { createIntake, employeeIdIndex, employmentOfCode, type IntakeGrant, type IntakeSnapshot } from './core-intake';
import { loadIntakeSnapshot, sessionGrants } from './core-intake-store';
import type { CoreRole, LeaderRelation } from './core-permissions';
import { hodHasRole } from './core-seats';

export interface LinkedPerson {
  employmentId: string;
  employeeNo: string;
  name: string;
  businessGroup: string | null;
  company: string | null;
  department: string | null;
  jobGrade: string | null;
}

export interface PeopleLink {
  readonly me: LinkedPerson | null;
  readonly roles: CoreRole[];
  person(employmentId: string): LinkedPerson | null;
  /** Exact and case-sensitive. An Employee ID held by two live employments answers nobody. */
  byEmployeeId(code: string): LinkedPerson | null;
  /** The administrative reporting line. */
  managerOf(employmentId: string): LinkedPerson | null;
  /** Null also when the named head holds no head-of-department role (a CEO or calibrator, OneHR rule). */
  hodOf(employmentId: string): LinkedPerson | null;
  reports(): LinkedPerson[];
  relationTo(employmentId: string): 'self' | LeaderRelation | null;
}

/** Pure: the answers for one viewer over one snapshot. */
export function createPeopleLink(
  snap: IntakeSnapshot, viewerId: string | null, grants: readonly IntakeGrant[], gradeOf: ReadonlyMap<string, string> = new Map(),
): PeopleLink {
  const intake = createIntake(snap);
  const companies = new Map(snap.companies.filter((c) => c.tenantId === snap.tenantId).map((c) => [c.id, c.name]));
  const people = new Map(snap.employments
    .filter((e) => e.tenantId === snap.tenantId && !e.terminated && companies.has(e.companyId))
    .map((e) => [e.id, e]));
  const index = employeeIdIndex([...people.values()]);

  const linked = (id: string | null | undefined): LinkedPerson | null => {
    const e = id ? people.get(id) : undefined;
    if (!e) return null;
    return {
      employmentId: e.id, employeeNo: e.employeeCode ?? '', name: e.name,
      businessGroup: companies.get(intake.businessGroupOf(e.companyId)) ?? null,
      company: companies.get(e.companyId) ?? null, department: e.departmentName, jobGrade: gradeOf.get(e.id) ?? null,
    };
  };
  const first = (links: readonly { subject: string; other: string }[], subject: string) =>
    links.find((l) => l.subject === subject && people.has(l.other))?.other ?? null;
  const lm = snap.lmLines.filter((l) => l.tenantId === snap.tenantId).map((l) => ({ subject: l.subordinateId, other: l.managerId }));
  const hods = snap.hodLinks.filter((l) => l.tenantId === snap.tenantId).map((l) => ({ subject: l.subjectId, other: l.hodId }));

  const me = linked(viewerId);
  return {
    me,
    roles: me ? intake.viewerRolesOf(me.employmentId, grants) : [],
    person: linked,
    byEmployeeId: (code) => linked(employmentOfCode(index, code)),
    managerOf: (id) => (people.has(id) ? linked(first(lm, id)) : null),
    hodOf: (id) => {
      const hod = people.has(id) ? first(hods, id) : null;
      return hod && hodHasRole(intake.seatWorld(), hod) ? linked(hod) : null;
    },
    reports: () => (me ? intake.peopleInReach(me.employmentId, 'reports', grants, 'leader') : [])
      .map((p) => linked(p.employmentId)).filter((p): p is LinkedPerson => p !== null),
    relationTo: (id) => {
      const subject = people.get(id);
      if (!me || !subject) return null;
      // Themself under any of their employments.
      if (subject.personId === people.get(me.employmentId)!.personId) return 'self';
      return intake.leaderRelationOf(me.employmentId, id, grants);
    },
  };
}

/** One person a seat of the viewer covers (`app.onehr_seat_people`, migration 10990). */
export interface SeatPersonRow extends Record<string, unknown> {
  employment_id: string; person_id: string; employee_code: string | null; full_name: string; company_id: string;
  department_id: string | null; department_name: string | null; grade_name: string | null;
  hod_viewer_ids: string[]; chief_group_ids: string[];
}

/** Pure: adds the people row security hides from a seat holder, never changing a row the session could read. */
export function withSeatPeople(snap: IntakeSnapshot, rows: readonly SeatPersonRow[]): IntakeSnapshot {
  const tenantId = snap.tenantId;
  const known = new Set(snap.employments.map((e) => e.id));
  const linkedHeads = new Set(snap.hodLinks.map((l) => `${l.subjectId}/${l.hodId}`));
  const linkedMembers = new Set(snap.groupMembers.map((m) => `${m.groupId}/${m.employmentId}`));
  return {
    ...snap,
    employments: [...snap.employments, ...rows.filter((r) => !known.has(r.employment_id)).map((r) => ({
      tenantId, id: r.employment_id, personId: r.person_id, employeeCode: r.employee_code, name: r.full_name,
      companyId: r.company_id, departmentId: r.department_id, departmentName: r.department_name, terminated: false,
    }))],
    hodLinks: [...snap.hodLinks, ...rows.flatMap((r) => r.hod_viewer_ids
      .filter((hodId) => !linkedHeads.has(`${r.employment_id}/${hodId}`))
      .map((hodId) => ({ tenantId, subjectId: r.employment_id, hodId })))],
    groupMembers: [...snap.groupMembers, ...rows.flatMap((r) => r.chief_group_ids
      .filter((groupId) => !linkedMembers.has(`${groupId}/${r.employment_id}`))
      .map((groupId) => ({ tenantId, groupId, employmentId: r.employment_id })))],
  };
}

/** The live link for one session: the HR master once, the grades once, the viewer's own employment and seats' people. */
export async function peopleLink(tx: Tx, session: SessionContext): Promise<PeopleLink> {
  const own = await myEmploymentsTx(tx, session);
  const snap = await loadIntakeSnapshot(tx, session.tenantId, todayInKualaLumpur());
  const grades = await tx.select({ employmentId: employment.id, name: jobGrade.name }).from(employment)
    .innerJoin(jobGrade, and(eq(jobGrade.id, employment.gradeId), eq(jobGrade.tenantId, session.tenantId)))
    .where(eq(employment.tenantId, session.tenantId));
  const seated = await tx.execute<SeatPersonRow>(sql`select * from app.onehr_seat_people()`);
  const gradeOf = new Map(grades.map((g) => [g.employmentId, g.name]));
  for (const r of seated) if (r.grade_name && !gradeOf.has(r.employment_id)) gradeOf.set(r.employment_id, r.grade_name);
  return createPeopleLink(withSeatPeople(snap, seated), own[0]?.employmentId ?? null, sessionGrants(session), gradeOf);
}
