/**
 * The link to OneHR's people, read side: who is this person, who is their manager, what may they see.
 *
 * ai-hr's staff records are the people; OneHR's Employee ID is `employment.employee_code`, matched exactly
 * (core-intake.ts `employeeIdIndex`). Every relation and role comes from Performance Core's intake, so a module
 * reading this cannot answer differently from the Core views. One batched load per request, then pure reads.
 *
 * Loaded under the caller's own session, so row-level security applies: a person the session may not read is
 * null, never filled in another way. `relationTo` answers what the viewer is to a person; what that relation
 * may do is the calling module's own permission table.
 */
import { and, eq } from 'drizzle-orm';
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

/** The live link for one session: the HR master once, the grades once, the viewer's own employment. */
export async function peopleLink(tx: Tx, session: SessionContext): Promise<PeopleLink> {
  const own = await myEmploymentsTx(tx, session);
  const snap = await loadIntakeSnapshot(tx, session.tenantId, todayInKualaLumpur());
  const grades = await tx.select({ employmentId: employment.id, name: jobGrade.name }).from(employment)
    .innerJoin(jobGrade, and(eq(jobGrade.id, employment.gradeId), eq(jobGrade.tenantId, session.tenantId)))
    .where(eq(employment.tenantId, session.tenantId));
  return createPeopleLink(snap, own[0]?.employmentId ?? null, sessionGrants(session), new Map(grades.map((g) => [g.employmentId, g.name])));
}
