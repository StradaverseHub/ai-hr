/**
 * The invented people of people.json as ai-hr's HR master: companies, departments, grades, people, employments,
 * line managers, sign-ins and admin grants. Heads of department and seats are NOT made here: the people link
 * loads those from OneHR (packs/performance/onehr/people-link-load.ts). One transaction on the owner connection.
 */
import * as s from '../../../db/schema';
import type { createDb } from '../../../db/client';
import people from './people.json';

export type PeopleFixture = typeof people;
export const PEOPLE_FIXTURE: PeopleFixture = people;
export interface LoadedPerson { employmentId: string; personId: string; userId: string; companyId: string }
export interface LoadedPeople { companies: Map<string, string>; people: Map<string, LoadedPerson> }

const HIRED = '2020-01-01';

export async function loadPeopleIntoAiHr(owner: ReturnType<typeof createDb>, tenantId: string, fixture: PeopleFixture = people): Promise<LoadedPeople> {
  return owner.db.transaction(async (tx) => {
    const companies = new Map<string, string>();
    const company = async (legalName: string, parentCompanyId: string | null) => {
      const [c] = await tx.insert(s.company).values({ tenantId, legalName, parentCompanyId }).returning({ id: s.company.id });
      companies.set(legalName, c.id);
      return c.id;
    };
    for (const group of fixture.businessGroups) {
      const id = await company(group.name, null);
      for (const unit of group.units) await company(unit, id);
    }
    const departments = new Map<string, string>();
    const grades = new Map<string, string>();
    const loaded = new Map<string, LoadedPerson>();
    for (const p of fixture.people) {
      const companyId = companies.get(p.unit)!;
      const departmentKey = `${p.unit}/${p.department}`;
      if (!departments.has(departmentKey)) {
        const [d] = await tx.insert(s.department).values({ tenantId, companyId, name: p.department }).returning({ id: s.department.id });
        departments.set(departmentKey, d.id);
      }
      if (!grades.has(p.grade)) {
        const [g] = await tx.insert(s.jobGrade).values({ tenantId, code: `FX${p.grade}`, name: p.grade }).returning({ id: s.jobGrade.id });
        grades.set(p.grade, g.id);
      }
      const email = `${p.code.toLowerCase()}@people-link.test`;
      const [person] = await tx.insert(s.person).values({ tenantId, fullName: p.name, primaryEmail: email }).returning({ id: s.person.id });
      const [job] = await tx.insert(s.employment).values({
        tenantId, personId: person.id, companyId, employeeCode: p.code, gradeId: grades.get(p.grade)!, hiredOn: HIRED,
      }).returning({ id: s.employment.id });
      await tx.insert(s.assignment).values({ tenantId, employmentId: job.id, departmentId: departments.get(departmentKey)!, employmentType: 'full_time', validFrom: HIRED });
      const [user] = await tx.insert(s.appUser).values({ tenantId, personId: person.id, workosUserId: `people-link:${p.code}` }).returning({ id: s.appUser.id });
      loaded.set(p.code, { employmentId: job.id, personId: person.id, userId: user.id, companyId });
    }
    const managers = new Set(fixture.people.map((p) => p.manager));
    for (const p of fixture.people) {
      const me = loaded.get(p.code)!;
      if (p.manager) {
        await tx.insert(s.reportingLine).values({ tenantId, subordinateEmploymentId: me.employmentId, managerEmploymentId: loaded.get(p.manager)!.employmentId, lineType: 'administrative', validFrom: HIRED });
      }
      await tx.insert(s.roleAssignment).values({ tenantId, appUserId: me.userId, companyId: null, role: managers.has(p.code) ? 'manager' : 'employee' });
    }
    for (const a of fixture.admins) {
      await tx.insert(s.roleAssignment).values({
        tenantId, appUserId: loaded.get(a.code)!.userId, companyId: a.unit ? companies.get(a.unit)! : null,
        role: a.scope === 'tenant' ? 'super_admin' : 'hr_admin',
      });
    }
    return { companies, people: loaded };
  });
}
