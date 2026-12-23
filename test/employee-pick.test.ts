/** 864b2f2d / ae9af453: the two reads behind the employee picker (core/employee-selection.ts) on a real database.
 *  - WHO IS FOUND is who the save would accept: the population of core/read.ts `listEmployeePickOptions`, under the
 *    administrator's own company access, an archived company left out and a resigned employee kept.
 *  - A PASTED LIST means the same here as in the save (`mergeEmploymentSelection` over that population), read without
 *    fetching every employee. */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { EMPLOYEE_PICK_PAGE, EMPLOYEE_PICK_PASTE_MAX, resolvePastedEmployees, searchEmployeePicks, type EmployeePick } from '../core/employee-selection';
import { hireEmployee } from '../core/org';
import { listEmployeePickOptions } from '../core/read';
import { matchesEmployeeSearch } from '../lib/employee-search';
import { mergeEmploymentSelection, resolveEmploymentSelection } from '../lib/employment-selection';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
let second: { companyId: string; deptId: string };
let archived: { companyId: string; deptId: string };
const id: Record<string, string> = {};

async function addCompany(legalName: string) {
  const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName }).returning({ id: schema.company.id });
  const [d] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: c.id, name: 'Operations' }).returning({ id: schema.department.id });
  return { companyId: c.id, deptId: d.id };
}
async function hire(key: string, fullName: string, employeeCode: string, at = { companyId: b.companyId, deptId: b.deptA }, positionId?: string) {
  const e = await hireEmployee(adminCtx(b), {
    person: { fullName, primaryEmail: `pick_${randomUUID().slice(0, 8)}@t.local` },
    companyId: at.companyId, departmentId: at.deptId, positionId, employmentType: 'full_time', hiredOn: '2020-01-01', employeeCode,
  });
  id[key] = e.employmentId;
}
async function hrOf(...companyIds: string[]): Promise<SessionContext> {
  return hrWho(null, ...companyIds);
}
async function hrWho(personId: string | null, ...companyIds: string[]): Promise<SessionContext> {
  const userId = await createAppUser(b.tenantId, personId, 'hr_admin');
  await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId, userId));
  await owner.db.insert(schema.roleAssignment).values(companyIds.map((companyId) => ({ tenantId: b.tenantId, appUserId: userId, companyId, role: 'hr_admin' as const })));
  return { ...adminCtx(b), userId, grants: companyIds.map((companyId) => ({ role: 'hr_admin', companyId })) };
}
/** Every page, in the order the list shows them. */
async function everyPick(ctx: SessionContext, search = ''): Promise<EmployeePick[]> {
  const out: EmployeePick[] = [];
  let after: unknown = null;
  do {
    const page = await searchEmployeePicks(ctx, { search, after });
    out.push(...page.rows);
    after = page.next;
  } while (after);
  return out;
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  second = await addCompany('Fictional Second Sdn Bhd');
  archived = await addCompany('Fictional Closed Sdn Bhd');
  await hire('aina', 'Fictional Aina', 'EMP-0008', undefined, b.positionId);
  await hire('badrul', 'Fictional Badrul', 'EMP-0011');
  await hire('chong', 'Fictional Chong 100%_sure', 'EMP-0012');
  await hire('devi', 'Fictional Devi', 'SEC-0008', second);
  await hire('elena', 'Fictional Elena', 'EMP0014', second);
  await hire('resigned', 'Fictional Farid', 'EMP-0015');
  await hire('closed', 'Fictional Gone', 'EMP-0016', archived);
  // Two IDs that differ only by their separators: with them left out, neither can be told apart.
  await hire('twinA', 'Fictional Twin A', 'TW-01');
  await hire('twinB', 'Fictional Twin B', 'TW0-1', second);
  await owner.db.update(schema.employment).set({ terminatedOn: '2024-06-30' }).where(eq(schema.employment.id, id.resigned));
  await owner.db.update(schema.company).set({ archivedAt: new Date() }).where(eq(schema.company.id, archived.companyId));
}, 300_000);
afterAll(closeAll);

describe('searching for employees to pick', () => {
  it('finds exactly the employees a save would accept, by name', async () => {
    const found = await everyPick(adminCtx(b));
    const accepted = await listEmployeePickOptions(adminCtx(b));
    expect(found.map((e) => e.id).sort()).toEqual(accepted.map((e) => e.id).sort());
    expect(found.map((e) => e.id)).toContain(id.resigned);
    expect(found.map((e) => e.id)).not.toContain(id.closed);
    expect(found.map((e) => e.name)).toEqual([...found.map((e) => e.name)].sort());
    expect((await searchEmployeePicks(adminCtx(b), {})).total).toEqual({ count: accepted.length, capped: false });
  });

  it.each(['aina', 'emp0008', 'EMP 0008', '0008', 'emp-00', 'EMP0014', '%', '_', '100%', 'tw01', 'nobody', '  '])(
    'matches %j the way the house search does', async (query) => {
      const all = await everyPick(adminCtx(b));
      const found = await everyPick(adminCtx(b), query);
      expect(found.map((e) => e.id)).toEqual(all.filter((e) => matchesEmployeeSearch(e, query)).map((e) => e.id));
    });

  it('shows the position held today', async () => {
    const [aina] = (await searchEmployeePicks(adminCtx(b), { search: 'Aina' })).rows;
    expect(aina).toEqual({ id: id.aina, name: 'Fictional Aina', employeeCode: 'EMP-0008', position: 'Executive' });
    const [badrul] = (await searchEmployeePicks(adminCtx(b), { search: 'Badrul' })).rows;
    expect(badrul.position).toBeNull();
  });

  it('an HR administrator of one company finds, counts and resolves only its employees', async () => {
    const ctx = await hrOf(second.companyId);
    const found = await everyPick(ctx);
    expect(found.map((e) => e.id).sort()).toEqual([id.devi, id.elena, id.twinB].sort());
    expect((await searchEmployeePicks(ctx, { search: 'Fictional' })).total).toEqual({ count: 3, capped: false });
    expect((await searchEmployeePicks(ctx, { search: 'Aina' })).rows).toEqual([]);
    expect(await resolvePastedEmployees(ctx, `EMP-0008 SEC-0008 ${id.aina}`)).toMatchObject({
      ids: ['EMP-0008', id.devi, id.aina], unmatched: ['EMP-0008', id.aina], employees: [{ id: id.devi }],
    });
  });

  it('… and, where that administrator also manages somebody they are not the administrator of, that person too: what row security shows, no more', async () => {
    const third = await addCompany('Fictional Third Sdn Bhd');
    const under = await addCompany('Fictional Under Second Sdn Bhd');
    await owner.db.update(schema.company).set({ parentCompanyId: second.companyId }).where(eq(schema.company.id, under.companyId));
    await hire('hafiz', 'Fictional Hafiz', 'THI-0001', third);
    await hire('jaya', 'Fictional Jaya', 'UND-0001', under);
    // Devi works in the second company, and is the administrator of the third one only.
    const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, id.devi));
    const ctx = await hrWho(personId, third.companyId);
    const manages = (subordinateEmploymentId: string) => owner.db.insert(schema.reportingLine).values({
      tenantId: b.tenantId, managerEmploymentId: id.devi, subordinateEmploymentId, lineType: 'administrative', validFrom: '2020-01-01',
    });
    /** The picker's answer, by name, which has to be the answer of the list a save is checked against, itself under row security
     *  alone. */
    const answer = async () => {
      const found = (await everyPick(ctx)).map((e) => e.id).sort();
      expect(found).toEqual((await listEmployeePickOptions(ctx)).map((e) => e.id).sort());
      return found.map((one) => Object.keys(id).find((key) => id[key] === one) ?? one).sort();
    };
    // The employees of the company they administer, and themselves.
    expect(await answer()).toEqual(['devi', 'hafiz']);
    // Somebody who manages anybody also sees their own department: Elena and Twin B. A reporting line reaches no further than the
    // manager's own company and the companies under it, so a line into a company beside it does not show Badrul, in either list …
    await manages(id.badrul);
    expect(await answer()).toEqual(['devi', 'elena', 'hafiz', 'twinB']);
    // … and a line into a company under it shows Jaya.
    await manages(id.jaya);
    expect(await answer()).toEqual(['devi', 'elena', 'hafiz', 'jaya', 'twinB']);
    expect((await resolvePastedEmployees(ctx, 'UND-0001 EMP-0011 EMP-0008')).employees.map((e) => e.id)).toEqual([id.jaya]);
  });

  it('another customer finds nobody', async () => {
    const [t] = await owner.db.insert(schema.tenant).values({ workosOrgId: `org_${randomUUID()}`, name: 'Fictional Other Group' }).returning({ id: schema.tenant.id });
    const userId = await createAppUser(t.id, null, 'hr_admin');
    const other: SessionContext = { ...adminCtx(b), tenantId: t.id, userId };
    expect(await searchEmployeePicks(other, {})).toEqual({ rows: [], next: null, total: { count: 0, capped: false } });
    expect((await resolvePastedEmployees(other, 'EMP-0008')).employees).toEqual([]);
  });

  it('pages with a key, and "all" returns every match at once', async () => {
    for (let i = 0; i < EMPLOYEE_PICK_PAGE + 5; i++) await hire(`bulk${i}`, `Paged Person ${String(i).padStart(2, '0')}`, `PG-${100 + i}`);
    const first = await searchEmployeePicks(adminCtx(b), { search: 'Paged' });
    expect(first.rows).toHaveLength(EMPLOYEE_PICK_PAGE);
    expect(first.total).toEqual({ count: EMPLOYEE_PICK_PAGE + 5, capped: false });
    const rest = await searchEmployeePicks(adminCtx(b), { search: 'Paged', after: first.next });
    expect(rest.rows).toHaveLength(5);
    expect(rest.next).toBeNull();
    expect(new Set([...first.rows, ...rest.rows].map((e) => e.id)).size).toBe(EMPLOYEE_PICK_PAGE + 5);
    const all = await searchEmployeePicks(adminCtx(b), { search: 'Paged', all: true });
    expect(all.rows).toHaveLength(EMPLOYEE_PICK_PAGE + 5);
    expect(all.next).toBeNull();
  });

  it('refuses a key that is not one', async () => {
    await expect(searchEmployeePicks(adminCtx(b), { after: { name: 'x', id: "1' or 1=1" } })).rejects.toThrow('Choose valid search criteria.');
  });
});

describe('reading a pasted list', () => {
  it.each([
    'EMP-0008',
    'emp-0008, EMP_0008\nEMP0008',
    'EMP 0011',
    'EMP 0008 EMP 0011',
    'EMP.0012 emp_0012',
    'TW-01 tw0-1',
    'TW01',
    'TW 01 EMP-0008',
    'EMP-9999 EMP-0008 someone',
    'EMP-0016',
    '',
    ' , \n ',
  ])('%j names the same people as in the save', async (pasted) => {
    const known = await listEmployeePickOptions(adminCtx(b));
    const read = await resolvePastedEmployees(adminCtx(b), pasted);
    expect(read.ids).toEqual(mergeEmploymentSelection([], pasted, known));
    expect(read.unmatched).toEqual(resolveEmploymentSelection([], pasted, known).unmatched);
    expect(read.employees.map((e) => e.id).sort()).toEqual(read.ids.filter((x) => known.some((k) => k.id === x)).sort());
  });

  it('reads an internal reference too, and an archived company’s employee is not recognised', async () => {
    const read = await resolvePastedEmployees(adminCtx(b), `${id.aina} ${id.closed}`);
    expect(read.employees.map((e) => e.id)).toEqual([id.aina]);
    expect(read.unmatched).toEqual([id.closed]);
  });

  it('refuses a list longer than one paste may be', async () => {
    const tooMany = Array.from({ length: EMPLOYEE_PICK_PASTE_MAX + 1 }, (_, i) => `X${i}`).join(' ');
    await expect(resolvePastedEmployees(adminCtx(b), tooMany)).rejects.toThrow(/at a time/);
  });
});
