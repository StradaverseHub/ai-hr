/**
 * Board 85115f2d — Hiring Default Templates against a real database (core/hiring-templates.ts, core/employee-draft.ts,
 * migration 10630).
 *
 * What would hurt if it broke, and is therefore asked here and not only read in the source:
 *   · one person's details never travel, from a forged save or from a row written another way;
 *   · with the switch off, or no template chosen, creating an employee is what it was;
 *   · what HR typed wins, and a refused template takes no Employee ID and leaves no draft;
 *   · a company's administrator cannot read, use or write another company's template, nor write an all-companies one, at
 *     the service AND at the table; nor can another tenant;
 *   · after the draft exists nothing links the two;
 *   · no value of a template is written to the audit trail or handed to the create form.
 * All names, numbers and salaries are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { previewAccessConfiguration, saveAccessConfiguration } from '../core/access-configuration';
import { accessConfigurationStore } from '../core/access-configuration-store';
import { createEmployeeDraftWithReservedCode, discardEmployeeDraft, getEmployeeDraft, saveAndCompleteEmployeeDraft, saveEmployeeDraft } from '../core/employee-draft';
import { createConfig } from '../core/employee-id-config';
import {
  createHiringTemplate, deleteHiringTemplate, getHiringTemplate, HiringTemplateError, HIRING_TEMPLATES_SETTING, hiringTemplateOwners,
  listHiringTemplateChoices, listHiringTemplates, recordHiringTemplateUseTx, setHiringTemplateActive, updateHiringTemplate, type HiringTemplateProblem,
} from '../core/hiring-templates';
import { settingEnabledOrDefault } from '../core/entitlements';
import { hireEmployee } from '../core/org';
import { createProfileOption } from '../core/profile-options';
import { pgSqlState } from '../lib/db-error';
import { withEmploymentDefaults, type EmployeeDraftData } from '../lib/employee-draft-schema';
import { parseKeysetPageQuery } from '../lib/pagination';
import { onboardingContext, onboardingList, onboardingSaveConfig, onboardingSetup } from '../packs/lifecycle/service';
import { listPayComponents, seedPayComponentCatalog } from '../packs/payroll/service';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

let b: Base, group: SessionContext, adminA: SessionContext, adminB: SessionContext, employee: SessionContext;
let A: string, B: string, managerId: string, gradeId: string, allowanceId: string, onlyBPosition: string, deptB: string;
const page = parseKeysetPageQuery({});
const BRANCH = 'Fictional Harbour Branch';
const SECRET = { salary: '4321.55', ic: '900101019999', bank: '99887766554433', address: '77 Fictional Lane' };

async function scopedAdmin(companyId: string): Promise<SessionContext> {
  const userId = await createAppUser(b.tenantId, null, 'hr_admin');
  await owner.db.update(schema.roleAssignment).set({ companyId }).where(eq(schema.roleAssignment.appUserId, userId));
  return { ...adminCtx(b), userId, grants: [{ role: 'hr_admin', companyId }] };
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'payroll', 'active');
  await setSetting(b.tenantId, HIRING_TEMPLATES_SETTING, true);
  group = { ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: null }] };
  A = b.companyId;
  [{ id: B }] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Other Sdn Bhd' }).returning({ id: schema.company.id });
  [{ id: deptB }] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: B, name: 'Fictional Other Department' }).returning({ id: schema.department.id });
  [{ id: onlyBPosition }] = await owner.db.insert(schema.position).values({ tenantId: b.tenantId, companyId: B, title: 'Fictional Other Position' }).returning({ id: schema.position.id });
  [{ id: gradeId }] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: 'G1', name: 'Fictional Grade' }).returning({ id: schema.jobGrade.id });
  await createConfig(group, { companyId: A, prefix: 'HDT', startNumber: 1, numberLength: 5, increment: 1, allowManualOverride: true });
  await createConfig(group, { companyId: B, prefix: 'OTH', startNumber: 1, numberLength: 5, increment: 1, allowManualOverride: true });
  await createProfileOption(group, { category: 'branch', value: BRANCH });
  await seedPayComponentCatalog(group);
  allowanceId = (await listPayComponents(group, { readyOnly: true })).find((c) => c.code === 'ALLOWANCE')!.id;
  const manager = await hireEmployee(group, { companyId: A, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2020-01-01', person: { fullName: 'Fictional Manager', primaryEmail: 'manager@fixture.invalid' } });
  managerId = manager.employmentId;
  adminA = await scopedAdmin(A);
  adminB = await scopedAdmin(B);
  employee = { ...adminCtx(b), userId: await createAppUser(b.tenantId, manager.personId, 'employee'), personId: manager.personId, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
}, 180_000);
beforeEach(async () => {
  await owner.db.delete(schema.employeeDraft).where(eq(schema.employeeDraft.tenantId, b.tenantId));
  await owner.db.delete(schema.hiringDefaultTemplate).where(eq(schema.hiringDefaultTemplate.tenantId, b.tenantId));
});
afterAll(closeAll);

const email = () => `hire.${randomUUID().slice(0, 8)}@fixture.invalid`;
const create = (ctx: SessionContext, hiringTemplateId?: string, over: Partial<Parameters<typeof createEmployeeDraftWithReservedCode>[1]> = {}) =>
  createEmployeeDraftWithReservedCode(ctx, { companyId: A, fullName: 'Fictional New Hire', primaryEmail: email(), ...(hiringTemplateId ? { hiringTemplateId } : {}), ...over });
const template = async (data: EmployeeDraftData, companyId: string | null = A, name = `Fictional template ${randomUUID().slice(0, 6)}`) =>
  (await createHiringTemplate(group, { name, companyId, data })).id;
async function problemOf(work: Promise<unknown>): Promise<HiringTemplateProblem | string> {
  try { await work; } catch (e) { return e instanceof HiringTemplateError ? e.problem : (e as Error).name === 'WorkforceAccessError' ? 'no_access' : (pgSqlState(e) ?? String(e)); }
  return 'nothing was refused';
}
const stored = async (id: string) => (await owner.db.select().from(schema.hiringDefaultTemplate).where(eq(schema.hiringDefaultTemplate.id, id)))[0];
/** What is kept beside a draft about the template that filled it in. */
const lineOf = async (draftId: string) => (await owner.db.select().from(schema.employeeDraftHiringTemplate).where(eq(schema.employeeDraftHiringTemplate.draftId, draftId)))[0];
const draftsOf = async () => (await owner.db.select({ id: schema.employeeDraft.id }).from(schema.employeeDraft).where(eq(schema.employeeDraft.tenantId, b.tenantId))).length;
/** The last number issued by company A's Employee ID setup. */
const counter = async () => (await owner.db.execute<{ n: number }>(sql`select current_running_number::int as n from employee_id_config where tenant_id = ${b.tenantId}::uuid and company_id = ${A}::uuid`))[0].n;
const events = async (id: string) => Array.from(await owner.db.execute<{ type: string; payload: Record<string, unknown> }>(sql`select event_type as type, payload from domain_event
  where tenant_id = ${b.tenantId}::uuid and aggregate_id = ${id}::uuid order by occurred_at, id`));

/** Everything a template for one company may hold, one recognisable value per tab and list. */
const full = (): EmployeeDraftData => ({
  profile: { gender: 'female', maritalStatus: 'single', nationality: 'Malaysian', permanentAddressLine1: SECRET.address, permanentCity: 'Fictional City' },
  employment: { employmentType: 'full_time', hiredOn: '2027-01-04', probationValue: '6', probationUnit: 'month', departmentId: b.deptA, positionId: b.positionId, gradeId, reportingManagerEmploymentId: managerId, orgBranch: BRANCH },
  statutory: { taxResidency: 'resident', socsoCategory: 'first', subjectToHrdf: 'no', subjectToSkbbk: 'no' },
  payroll: { basicSalary: SECRET.salary, payMode: 'monthly', paymentMethod: 'cash' },
  emergencyContacts: [{ key: 'c', fullName: 'Fictional Hostel Warden', mobilePhone: '+60120000009', priority: 'primary' }],
  qualifications: [{ key: 'q', qualification: 'Diploma', institute: 'Fictional College', isHighest: true }],
  payItems: [{ key: 'p', componentId: allowanceId, amount: '150', effectiveFrom: '2027-01-04' }],
  costAllocations: [{ key: 'a', costCenterId: b.costCenterId, percentage: '100' }],
});
/** The same person's details in every place the draft has for them. */
const personal = {
  profile: { fullName: 'Fictional Copied Person', firstName: 'Copied', primaryEmail: 'copied@fixture.invalid', personalEmail: 'private@fixture.invalid', phone: '+60129990000', homePhone: '+6039990000',
    dateOfBirth: '1990-01-01', icNumber: SECRET.ic, passportNumber: 'X9999999', passportExpiryDate: '2030-01-01', employeeCode: 'COPIED1', employeeIdMode: 'manual' },
  employment: { companyId: '00000000-0000-4000-8000-000000000000' },
  statutory: { bankAccountNo: SECRET.bank, customHolderName: 'Fictional Copied Person', customHolderId: SECRET.ic, epfNumber: '91919191', socsoNumber: '92929292', taxNumber: 'SG93939393', numChildren: '4', childReliefTable_under_18_full: '3' },
  family: [{ key: 'f', name: 'Fictional Copied Child', icNumber: SECRET.ic }],
};
const PERSONAL = /Copied|copied@|private@|6012999|6039999|90010101|X9999999|99887766|91919191|92929292|93939393|childReliefTable|numChildren|dateOfBirth|passport/;

describe('the switch', () => {
  it('is Off by default, and while Off the dropdown is empty and every service refuses', async () => {
    const other = await seedBase();
    expect(settingEnabledOrDefault(adminCtx(other), HIRING_TEMPLATES_SETTING)).toBe(false);
    const id = await template(full());
    await setSetting(b.tenantId, HIRING_TEMPLATES_SETTING, false);
    const off = adminCtx(b);
    try {
      expect(settingEnabledOrDefault(off, HIRING_TEMPLATES_SETTING)).toBe(false);
      expect(await listHiringTemplateChoices(off)).toEqual([]);
      const before = [await counter(), await draftsOf()];
      for (const work of [() => listHiringTemplates(off, { page }), () => getHiringTemplate(off, id), () => hiringTemplateOwners(off), () => createHiringTemplate(off, { name: 'x', companyId: A, data: {} }),
        () => updateHiringTemplate(off, { id, version: 1, name: 'x', data: {} }), () => setHiringTemplateActive(off, { id, active: false }), () => deleteHiringTemplate(off, { id }), () => create(off, id)])
        expect(await problemOf(work())).toBe('off');
      expect([await counter(), await draftsOf()], 'no Employee ID and no draft').toEqual(before);
      // Without a template the create is today's, Off or On.
      const plain = await create(off);
      expect((await getEmployeeDraft(off, plain.id))!.hiringTemplate).toBeNull();
    } finally { await setSetting(b.tenantId, HIRING_TEMPLATES_SETTING, true); }
    const back = await getHiringTemplate(adminCtx(b), id);
    expect(back?.data.payroll?.basicSalary, 'the saved template is still there').toBe(SECRET.salary);
  });

  it('no template chosen leaves the draft exactly as the create path has always written it', async () => {
    const made = await create(group, undefined, { fullName: 'Fictional Plain Hire', primaryEmail: 'plain@fixture.invalid' });
    const [row] = await owner.db.select().from(schema.employeeDraft).where(eq(schema.employeeDraft.id, made.id));
    expect(row.data).toEqual({ creationDefaultsVersion: 1, employment: { companyId: A }, statutory: { subjectToSkbbk: 'yes' },
      profile: { fullName: 'Fictional Plain Hire', primaryEmail: 'plain@fixture.invalid', employeeCode: made.employeeCode } });
    expect(await lineOf(made.id), 'no line beside it').toBeUndefined();
    const [event] = await events(made.id);
    expect(event.type).toBe('employee-draft.created');
    expect(Object.keys(event.payload).sort()).toEqual(['companyId', 'hasLabel', 'mode', 'reservedEmployeeCode']);
  });
});

describe('one person\'s details never travel', () => {
  it('a forged save stores none of them', async () => {
    const forged = { ...full(), ...personal, profile: { ...full().profile, ...personal.profile }, employment: { ...full().employment, ...personal.employment }, statutory: { ...full().statutory, ...personal.statutory } };
    const id = (await createHiringTemplate(group, { name: 'Fictional forged', companyId: A, data: forged })).id;
    const text = JSON.stringify((await stored(id)).data);
    expect(text).not.toMatch(PERSONAL);
    expect(text).toContain('Fictional Hostel Warden');
    await updateHiringTemplate(group, { id, version: 1, name: 'Fictional forged again', data: forged });
    expect(JSON.stringify((await stored(id)).data)).not.toMatch(PERSONAL);
  });

  it('and a row that holds them anyway fills in none of them', async () => {
    const [{ id }] = await owner.db.insert(schema.hiringDefaultTemplate).values({ tenantId: b.tenantId, companyId: A, name: 'Fictional older row', data: { ...personal, payroll: { remarks: 'Kept' } } as never }).returning({ id: schema.hiringDefaultTemplate.id });
    const made = await create(group, id);
    const data = (await getEmployeeDraft(group, made.id))!.data;
    expect(JSON.stringify({ ...data, profile: { ...data.profile, fullName: '', primaryEmail: '' } })).not.toMatch(PERSONAL);
    expect(data.employment?.companyId).toBe(A);
    expect(data.payroll?.remarks).toBe('Kept');
    expect(JSON.stringify((await getHiringTemplate(group, id))!.data)).not.toMatch(PERSONAL);
  });

  it('an all-companies template cannot hold what differs by company', async () => {
    const id = await template(full(), null);
    const data = (await stored(id)).data as EmployeeDraftData;
    expect(data.employment).toEqual({ employmentType: 'full_time', hiredOn: '2027-01-04', probationValue: '6', probationUnit: 'month', orgBranch: BRANCH });
    expect([data.payItems, data.costAllocations]).toEqual([undefined, undefined]);
    expect(data.payroll?.basicSalary, 'the salary is allowed; the form asks to leave it out').toBe(SECRET.salary);
  });
});

describe('creating an employee with a template', () => {
  it('every tab reaches the draft and then the employee; what HR typed wins', async () => {
    const id = await template(full());
    const typed = { fullName: 'Fictional Templated Hire', primaryEmail: email() };
    const made = await create(adminA, id, typed);
    const draft = (await getEmployeeDraft(adminA, made.id))!;
    expect(draft.hiringTemplate).toEqual({ name: (await stored(id)).name, unfilled: [] });
    expect(draft.data.profile).toEqual({ ...full().profile, ...typed, employeeCode: made.employeeCode });
    expect(draft.data.employment).toEqual({ ...full().employment, companyId: A });
    expect(draft.data.statutory).toEqual(full().statutory);
    expect(draft.data.payroll).toEqual(full().payroll);
    expect(draft.data.payItems).toEqual([{ ...full().payItems![0], key: expect.any(String) }]);
    expect(draft.data.payItems![0].key).not.toBe('p');
    expect(draft.data.costAllocations).toEqual([{ ...full().costAllocations![0], key: expect.any(String) }]);
    expect(draft.data.emergencyContacts?.[0]).toMatchObject({ fullName: 'Fictional Hostel Warden' });

    // Activated by the group administrator: Activate locks the draft's grade, and the grade table lets only a group
    // administrator lock a grade shared by all companies. That is so for every draft with one, template or not.
    const { employmentId } = await saveAndCompleteEmployeeDraft(group, { id: made.id, data: draft.data, currentStep: 4 });
    const [emp] = await owner.db.select().from(schema.employment).where(eq(schema.employment.id, employmentId));
    expect(emp).toMatchObject({ employeeCode: made.employeeCode, companyId: A, hiredOn: '2027-01-04', orgBranch: BRANCH, gradeId });
    const [who] = await owner.db.select().from(schema.person).where(eq(schema.person.id, emp.personId));
    expect(who).toMatchObject({ fullName: 'Fictional Templated Hire', primaryEmail: typed.primaryEmail, gender: 'female', nationality: 'Malaysian', permanentAddressLine1: SECRET.address });
    const [place] = await owner.db.select().from(schema.assignment).where(eq(schema.assignment.employmentId, employmentId));
    expect(place).toMatchObject({ departmentId: b.deptA, positionId: b.positionId });
    const [pay] = await owner.db.execute<{ salaries: number; items: number; methods: number; skills: number; contacts: number }>(sql`select
      (select count(*)::int from compensation where employment_id = ${employmentId}::uuid and basic_salary = 4321.55) as salaries,
      (select count(*)::int from employment_pay_component where employment_id = ${employmentId}::uuid and component_id = ${allowanceId}::uuid) as items,
      (select count(*)::int from employment_payment_method_history where employment_id = ${employmentId}::uuid and effective_on = '2027-01-04' and payment_method = 'cash' and superseded_at is null) as methods,
      (select count(*)::int from employee_qualification where tenant_id = ${b.tenantId}::uuid and institute = 'Fictional College') as skills,
      (select count(*)::int from person_emergency_contact where person_id = ${emp.personId}::uuid) as contacts`);
    // The payment method starts on the join date, as for every employee (the employment row shows it from that day on).
    expect(pay).toEqual({ salaries: 1, items: 1, methods: 1, skills: 1, contacts: 1 });
    // The draft is gone; the list still counts the employee.
    expect((await listHiringTemplates(group, { page })).rows.find((r) => r.id === id)?.used).toBe(1);
  }, 90_000);

  it('a field the template leaves empty stays absent: the company\'s own probation, and SKBBK as before', async () => {
    const silent = await template({ employment: { orgBranch: BRANCH } });
    const data = (await getEmployeeDraft(group, (await create(group, silent)).id))!.data;
    expect(data.employment).toEqual({ companyId: A, orgBranch: BRANCH });
    expect(Object.hasOwn(data, 'payroll')).toBe(false);
    expect(data.statutory, 'the creation default is the one of a draft without a template').toEqual({ subjectToSkbbk: 'yes' });
    expect(withEmploymentDefaults(data, { hiredOn: '2027-02-01', probationMonths: 3 }).employment).toMatchObject({ probationValue: '3', probationUnit: 'month', hiredOn: '2027-02-01' });

    const said = await template({ employment: { probationValue: '45', probationUnit: 'day' }, statutory: { subjectToSkbbk: 'no' } });
    const filled = (await getEmployeeDraft(group, (await create(group, said)).id))!.data;
    expect(filled.statutory?.subjectToSkbbk).toBe('no');
    expect(withEmploymentDefaults(filled, { hiredOn: '2027-02-01', probationMonths: 3 }).employment).toMatchObject({ probationValue: '45', probationUnit: 'day', hiredOn: '2027-02-01' });
  });

  it('a choice that is gone leaves its field empty and named, and the employee is still created', async () => {
    const [{ id: gone }] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: A, name: 'Fictional Closing Department' }).returning({ id: schema.department.id });
    const [{ id: moved }] = await owner.db.insert(schema.position).values({ tenantId: b.tenantId, companyId: A, title: 'Fictional Moving Position' }).returning({ id: schema.position.id });
    const leaver = await hireEmployee(group, { companyId: A, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2020-01-01', person: { fullName: 'Fictional Leaving Manager', primaryEmail: email() } });
    const option = await createProfileOption(group, { category: 'branch', value: 'Fictional Closed Branch' });
    const id = await template({ profile: { gender: 'male' }, employment: { departmentId: gone, positionId: moved, reportingManagerEmploymentId: leaver.employmentId, orgBranch: 'Fictional Closed Branch', employmentType: 'full_time' } });
    expect((await listHiringTemplates(group, { page })).rows[0].attention).toEqual([]);

    await owner.db.update(schema.department).set({ archivedAt: new Date() }).where(eq(schema.department.id, gone));
    // The position now belongs to company B alone: an assignment is replaced, never pointed at another company (0550).
    await owner.db.execute(sql`insert into label_company_assignment (tenant_id, label_kind, label_id, company_id) values (${b.tenantId}::uuid, 'position', ${moved}::uuid, ${B}::uuid)`);
    await owner.db.execute(sql`delete from label_company_assignment where tenant_id = ${b.tenantId}::uuid and label_kind = 'position' and label_id = ${moved}::uuid and company_id = ${A}::uuid`);
    await owner.db.update(schema.employment).set({ terminatedOn: '2024-01-31' }).where(eq(schema.employment.id, leaver.employmentId));
    await owner.db.update(schema.profileOption).set({ isActive: false }).where(eq(schema.profileOption.id, option.id));
    const fields = ['employment.departmentId', 'employment.positionId', 'employment.reportingManagerEmploymentId', 'employment.orgBranch'];
    const made = await create(group, id);
    const draft = (await getEmployeeDraft(group, made.id))!;
    expect(draft.hiringTemplate?.unfilled.slice().sort()).toEqual(fields.slice().sort());
    expect(draft.data.employment).toEqual({ companyId: A, employmentType: 'full_time' });
    expect(draft.data.profile?.gender).toBe('male');
    // The list says which template needs attention, the form opens without the choices, and saving them again is refused.
    expect((await listHiringTemplates(group, { page })).rows[0].attention.slice().sort()).toEqual(fields.slice().sort());
    const opened = (await getHiringTemplate(group, id))!;
    expect(opened.attention).toHaveLength(4);
    expect(opened.data.employment).toEqual({ employmentType: 'full_time' });
    const again = await updateHiringTemplate(group, { id, version: 1, name: 'x', data: (await stored(id)).data }).then(() => null, (e: HiringTemplateError) => e);
    expect(again?.problem).toBe('unavailable_values');
    expect([...again!.unavailable].sort()).toEqual(fields.slice().sort());
  }, 60_000);

  it('a company that cannot use an all-companies label gets the draft with that field empty', async () => {
    await createProfileOption(group, { category: 'branch', value: 'Fictional Branch of the Other', scopeCompanyIds: [B] });
    const id = await template({ employment: { orgBranch: 'Fictional Branch of the Other', employmentType: 'contract' } }, null);
    expect((await getEmployeeDraft(group, (await create(group, id)).id))!.hiringTemplate?.unfilled).toEqual(['employment.orgBranch']);
    const inB = await create(adminB, id, { companyId: B });
    expect((await getEmployeeDraft(adminB, inB.id))!.data.employment).toMatchObject({ orgBranch: 'Fictional Branch of the Other', employmentType: 'contract', companyId: B });
  });

  it('a template deactivated, deleted or of another company is refused before an Employee ID is taken', async () => {
    const id = await template(full()), other = await template({ profile: { gender: 'male' } }, B);
    await create(group); // the counter exists and moves
    const before = [await counter(), await draftsOf()];
    await setHiringTemplateActive(group, { id, active: false });
    expect(await problemOf(create(group, id))).toBe('inactive');
    expect(await problemOf(create(group, other))).toBe('other_company');
    await deleteHiringTemplate(group, { id });
    expect(await problemOf(create(group, id))).toBe('not_found');
    expect(await problemOf(create(group, 'not-an-id'))).toBe('not_found');
    expect([await counter(), await draftsOf()]).toEqual(before);
    expect((await events(other)).map((e) => e.type)).toEqual(['hiring-template.created']);
  });
});

describe('who may do what', () => {
  const OTHER = { employment: { employmentType: 'full_time' } } satisfies EmployeeDraftData;
  it('an administrator of one company neither reads, uses nor changes another company\'s template', async () => {
    const own = await template(OTHER, A, 'Fictional own'), other = await template(OTHER, B, 'Fictional other'), all = await template(OTHER, null, 'Fictional all');
    expect((await listHiringTemplates(adminA, { page })).rows.map((r) => [r.name, r.editable])).toEqual([['Fictional all', false], ['Fictional own', true]]);
    expect((await listHiringTemplates(adminA, { page, companyIds: [B] })).rows.map((r) => r.name)).toEqual(['Fictional all']);
    expect((await listHiringTemplateChoices(adminA)).map((r) => r.id).sort()).toEqual([own, all].sort());
    expect(await getHiringTemplate(adminA, other)).toBeNull();
    expect((await getHiringTemplate(adminA, all))?.editable).toBe(false);
    expect((await getHiringTemplate(adminA, own))?.editable).toBe(true);
    expect(await hiringTemplateOwners(adminA)).toEqual({ companyIds: [A], allCompanies: false });
    expect((await hiringTemplateOwners(group)).allCompanies).toBe(true);
    for (const [target, problem] of [[other, 'not_found'], [all, 'group_admin_required']] as const) {
      expect(await problemOf(updateHiringTemplate(adminA, { id: target, version: 1, name: 'Taken over', data: OTHER }))).toBe(problem);
      expect(await problemOf(setHiringTemplateActive(adminA, { id: target, active: false }))).toBe(problem);
      expect(await problemOf(deleteHiringTemplate(adminA, { id: target }))).toBe(problem);
      expect(await stored(target)).toMatchObject({ active: true, version: 1 });
    }
    expect(await problemOf(createHiringTemplate(adminA, { name: 'x', companyId: B, data: OTHER }))).toBe('no_access');
    expect(await problemOf(createHiringTemplate(adminA, { name: 'x', companyId: null, data: OTHER }))).toBe('group_admin_required');
    expect(await problemOf(create(adminA, other))).toBe('not_found');
    expect((await create(adminA, all)).employeeCode).toMatch(/^HDT/);
  });

  it('the table itself refuses the same, whatever the application asks', async () => {
    const own = await template(OTHER, A), other = await template(OTHER, B), all = await template(OTHER, null);
    const seen = (ctx: SessionContext) => withTenant(ctx, async (tx) => (await tx.select({ id: schema.hiringDefaultTemplate.id }).from(schema.hiringDefaultTemplate)).map((r) => r.id).sort());
    expect(await seen(adminA)).toEqual([own, all].sort());
    expect(await seen(group)).toEqual([own, other, all].sort());
    expect(await seen(employee), 'an employee reads nothing').toEqual([]);
    const foreign = await seedBase();
    expect(await seen(adminCtx(foreign)), 'another tenant reads nothing').toEqual([]);
    const insert = (ctx: SessionContext, companyId: string | null, tenantId = b.tenantId) => withTenant(ctx, (tx) => tx.insert(schema.hiringDefaultTemplate).values({ tenantId, companyId, name: randomUUID(), data: {} }));
    for (const work of [() => insert(adminA, B), () => insert(adminA, null), () => insert(employee, A), () => insert(adminCtx(foreign), A), () => insert(adminCtx(foreign), null)])
      expect(await problemOf(work())).toBe('42501');
    for (const id of [other, all]) {
      const [changed, removed] = await withTenant(adminA, async (tx) => [
        await tx.update(schema.hiringDefaultTemplate).set({ name: 'Taken over' }).where(eq(schema.hiringDefaultTemplate.id, id)).returning({ id: schema.hiringDefaultTemplate.id }),
        await tx.delete(schema.hiringDefaultTemplate).where(eq(schema.hiringDefaultTemplate.id, id)).returning({ id: schema.hiringDefaultTemplate.id }),
      ]);
      expect([changed, removed]).toEqual([[], []]);
    }
    expect(await problemOf(withTenant(adminA, (tx) => tx.update(schema.hiringDefaultTemplate).set({ companyId: B }).where(eq(schema.hiringDefaultTemplate.id, own)))), 'nor hand its own over').toBe('42501');
    const [rules] = await owner.db.execute<{ forced: boolean; open: boolean }>(sql`select c.relrowsecurity and c.relforcerowsecurity as forced,
      exists (select 1 from aclexplode(c.relacl) g where g.grantee = 0) as open from pg_class c where c.oid = 'public.hiring_default_template'::regclass`);
    expect(rules).toEqual({ forced: true, open: false });
  });

  it('someone who is not an administrator, and an administrator of another tenant, get nothing from the service', async () => {
    const id = await template(OTHER);
    expect(await problemOf(listHiringTemplates(employee, { page }))).toBe('admin_required');
    expect(await problemOf(deleteHiringTemplate(employee, { id }))).toBe('admin_required');
    expect(await listHiringTemplateChoices(employee)).toEqual([]);
    const foreignBase = await seedBase();
    await setSetting(foreignBase.tenantId, HIRING_TEMPLATES_SETTING, true);
    const foreign = adminCtx(foreignBase);
    expect(await getHiringTemplate(foreign, id)).toBeNull();
    expect((await listHiringTemplates(foreign, { page })).rows).toEqual([]);
    expect(await problemOf(deleteHiringTemplate(foreign, { id }))).toBe('not_found');
    expect(await problemOf(create(foreign, id, { companyId: foreignBase.companyId, employeeIdMode: 'manual', employeeCode: 'FRN001' }))).toBe('not_found');
    expect(await stored(id)).toBeTruthy();
  });
});

describe('saving a template', () => {
  it('two people editing at once: the second is told, and nothing of theirs overwrites the first', async () => {
    const id = await template({ profile: { gender: 'female' } }, A, 'Fictional shared');
    const save = (name: string) => updateHiringTemplate(group, { id, version: 1, name, data: { profile: { gender: 'male' } } });
    const results = await Promise.allSettled([save('Fictional first'), save('Fictional second')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ problem: 'stale' });
    expect((await stored(id)).version).toBe(2);
    expect(await problemOf(save('Fictional third'))).toBe('stale');
    // Deactivating does not make an open form stale.
    await setHiringTemplateActive(group, { id, active: false });
    await updateHiringTemplate(group, { id, version: 2, name: 'Fictional fourth', data: { profile: { gender: 'male' } } });
    expect(await stored(id)).toMatchObject({ name: 'Fictional fourth', active: false, version: 3 });
  });

  it('a name is needed, bounded, and used once for the same company whatever the capital letters', async () => {
    await template({}, A, 'Fictional Driver');
    const add = (name: string, companyId: string | null = A) => createHiringTemplate(group, { name, companyId, data: {} });
    expect(await problemOf(add('  '))).toBe('name_required');
    expect(await problemOf(add('x'.repeat(121)))).toBe('name_too_long');
    expect(await problemOf(add(' fictional   DRIVER '))).toBe('name_taken');
    await add('Fictional Driver', B);
    await add('Fictional Driver', null);
    expect(await problemOf(add('FICTIONAL DRIVER', null))).toBe('name_taken');
  });

  it('a wrong value and a choice of another company are refused by field, and too much is refused', async () => {
    const refused = (data: unknown) => createHiringTemplate(group, { name: randomUUID(), companyId: A, data }).then(() => null, (e: HiringTemplateError) => e);
    const wrong = await refused({ payroll: { basicSalary: '-5' }, employment: { hiredOn: '2027-02-31' } });
    expect(wrong?.problem).toBe('wrong_values');
    expect(new Set(wrong!.issues.map((i) => i.tab))).toEqual(new Set(['job', 'payroll']));
    expect(`${wrong!.message}${JSON.stringify(wrong!.issues)}`, 'the refusal does not repeat the value').not.toMatch(/-5|02-31/);
    const elsewhere = await refused({ employment: { departmentId: deptB, positionId: onlyBPosition } });
    expect([elsewhere?.problem, elsewhere?.unavailable]).toEqual(['unavailable_values', ['employment.departmentId', 'employment.positionId']]);
    expect((await refused({ payroll: { remarks: 'x'.repeat(70_000) } }))?.problem).toBe('too_large');
    expect((await owner.db.select({ id: schema.hiringDefaultTemplate.id }).from(schema.hiringDefaultTemplate).where(eq(schema.hiringDefaultTemplate.tenantId, b.tenantId)))).toEqual([]);
  });

  it('after the draft exists nothing links the two', async () => {
    const id = await template({ profile: { gender: 'female' }, employment: { employmentType: 'full_time' } }, A, 'Fictional linked');
    const made = await create(group, id);
    const before = await stored(id), draft = (await getEmployeeDraft(group, made.id))!;
    await saveEmployeeDraft(group, { id: made.id, data: { ...draft.data, profile: { ...draft.data.profile, gender: 'male' } }, currentStep: 2 });
    expect(await stored(id), 'saving the draft leaves the template alone').toEqual(before);
    await updateHiringTemplate(group, { id, version: 1, name: 'Fictional renamed', data: { profile: { gender: 'female', maritalStatus: 'married' } } });
    const after = (await getEmployeeDraft(group, made.id))!;
    expect([after.data.profile?.gender, after.data.profile?.maritalStatus, after.hiringTemplate?.name]).toEqual(['male', undefined, 'Fictional linked']);
    expect(await deleteHiringTemplate(group, { id })).toEqual({ name: 'Fictional renamed' });
    expect(await getEmployeeDraft(group, made.id)).toEqual(after);
    expect(await lineOf(made.id)).toMatchObject({ hiringTemplateId: null, templateName: 'Fictional linked' });
  });

  it('a used template is deleted whoever may change its drafts, and no draft is written', async () => {
    const id = await template({ profile: { gender: 'female' }, payroll: { basicSalary: SECRET.salary } }, null, 'Fictional shared');
    const made = await create(group, id, { companyId: B });
    // Another group administrator, who is refused the employee records of company B.
    const userId = await createAppUser(b.tenantId, null, 'hr_admin');
    const refused: SessionContext = { ...group, userId };
    const draftRow = async () => (await owner.db.execute<Record<string, unknown>>(sql`select xmin::text as "writtenBy", d.* from employee_draft d where id = ${made.id}::uuid`))[0];
    await owner.db.execute(sql`update access_capability set supported = true, bindings = '[{"owner":"hiring-template-fixture","operation":"read-write"}]'::jsonb where id in ('workforce.view', 'workforce.maintain')`);
    try {
      const current = await withTenant(group, (tx) => accessConfigurationStore.loadCurrent(tx, group));
      const input = { expectedRevision: current.snapshot.revision, command: { kind: 'setOverride' as const, userId, capabilityId: 'workforce.maintain', companyId: B, effect: 'deny' as const } };
      const preview = await previewAccessConfiguration(group, input, accessConfigurationStore);
      await saveAccessConfiguration(group, { ...input, previewFingerprint: preview.fingerprint }, accessConfigurationStore);
      const draft = (await getEmployeeDraft(group, made.id))!;
      expect(await problemOf(saveEmployeeDraft(refused, { id: made.id, data: draft.data, currentStep: 1 })), 'the refusal is real: this administrator cannot save the draft').not.toBe('nothing was refused');

      const before = await draftRow(), line = await lineOf(made.id);
      expect(line).toMatchObject({ hiringTemplateId: id, templateName: 'Fictional shared', unfilled: [] });
      expect(await deleteHiringTemplate(refused, { id })).toEqual({ name: 'Fictional shared' });
      expect(await stored(id)).toBeUndefined();
      expect(await draftRow(), 'the draft is not even written').toEqual(before);
      expect(await lineOf(made.id), 'only the link is emptied').toEqual({ ...line, hiringTemplateId: null });
      expect((await events(id)).map((e) => e.type)).toEqual(['hiring-template.created', 'hiring-template.used', 'hiring-template.deleted']);
    } finally {
      await owner.db.execute(sql`update access_capability set supported = false, bindings = '[]'::jsonb where id in ('workforce.view', 'workforce.maintain')`);
    }
    expect((await getEmployeeDraft(group, made.id))!).toMatchObject({ hiringTemplate: { name: 'Fictional shared', unfilled: [] }, data: { profile: { gender: 'female' }, payroll: { basicSalary: SECRET.salary } } });
  });

  it('the line beside a draft is seen where the draft is, names only a template of its company or of all, and is never changed', async () => {
    const L = schema.employeeDraftHiringTemplate;
    const inA = await template({}, A), inB = await template({}, B);
    const filled = await create(group, inB, { companyId: B }), plain = await create(group);
    const seen = (ctx: SessionContext) => withTenant(ctx, async (tx) => (await tx.select({ id: L.draftId }).from(L)).map((r) => r.id));
    expect([await seen(adminB), await seen(adminA), await seen(employee)]).toEqual([[filled.id], [], []]);
    const write = (ctx: SessionContext, draftId: string, hiringTemplateId: string | null) => withTenant(ctx, (tx) => tx.insert(L).values({ draftId, tenantId: b.tenantId, hiringTemplateId, templateName: 'Fictional forged' }));
    expect(await problemOf(write(adminA, plain.id, inB)), "another company's template").toBe('42501');
    expect(await problemOf(write(group, plain.id, inB)), 'not of this draft\'s company, whoever writes').toBe('42501');
    expect(await problemOf(write(adminA, plain.id, null)), 'a line without a template').toBe('42501');
    expect(await problemOf(write(adminA, filled.id, inA)), "another company's draft").toBe('42501');
    expect(await problemOf(withTenant(adminB, (tx) => tx.update(L).set({ templateName: 'Fictional forged' }).where(eq(L.draftId, filled.id))))).toBe('42501');
    expect(await problemOf(withTenant(adminB, (tx) => tx.delete(L).where(eq(L.draftId, filled.id))))).toBe('42501');
    // A template that goes away between the reading and the writing: the sentence, not a database error.
    const vanished = { id: randomUUID(), name: 'Fictional vanished', data: {}, unfilled: [] };
    expect(await problemOf(withTenant(group, (tx) => recordHiringTemplateUseTx(tx, group, { template: vanished, companyId: A, draftId: plain.id })))).toBe('not_found');
    expect(await lineOf(plain.id)).toBeUndefined();
    await discardEmployeeDraft(adminB, filled.id);
    expect(await lineOf(filled.id), 'it goes with its draft').toBeUndefined();
  });

  it('events say what happened and never a value; the dropdown carries no value but the join date', async () => {
    const id = await template(full(), A, 'Fictional audited');
    const made = await create(group, id);
    await updateHiringTemplate(group, { id, version: 1, name: 'Fictional audited', data: { ...full(), payroll: { ...full().payroll, basicSalary: '8765.43' } } });
    await setHiringTemplateActive(group, { id, active: false });
    await setHiringTemplateActive(group, { id, active: true });
    await updateHiringTemplate(group, { id, version: 2, name: 'Fictional audited', data: { ...full(), payroll: { ...full().payroll, basicSalary: '8765.43' } } });
    await deleteHiringTemplate(group, { id });
    const trail = await events(id);
    expect(trail.map((e) => e.type), 'a save that changes nothing writes nothing').toEqual(['created', 'used', 'updated', 'deactivated', 'activated', 'deleted'].map((v) => `hiring-template.${v}`));
    expect(trail[2].payload).toMatchObject({ fields: ['payroll.basicSalary'] });
    const text = JSON.stringify([...trail, ...(await events(made.id))]);
    for (const value of [SECRET.salary, '8765.43', SECRET.address, 'Fictional Hostel Warden', '+60120000009', b.deptA, managerId]) expect(text, value).not.toContain(value);
    const offered = await template(full(), A, 'Fictional offered');
    expect(await listHiringTemplateChoices(group)).toEqual([{ id: offered, name: 'Fictional offered', companyId: A, hiredOn: '2027-01-04' }]);
    expect(JSON.stringify((await listHiringTemplates(group, { page })).rows)).not.toMatch(/4321|Fictional Lane|Warden/);
  });

  it('the list filters, pages by name and counts every employee created, discarded drafts included', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 27; i += 1) ids.push(await template({}, i % 2 ? B : A, `Fictional row ${String(i).padStart(2, '0')}`));
    const made = [await create(group, ids[0]), await create(group, ids[0])];
    await discardEmployeeDraft(group, made[1].id);
    await setHiringTemplateActive(group, { id: ids[2], active: false });
    const small = parseKeysetPageQuery({ size: '25' });
    const first = await listHiringTemplates(group, { page: small });
    expect([first.rows.length, first.hasPrev, first.hasNext, first.total]).toEqual([25, false, true, { count: 27, capped: false }]);
    expect(first.rows[0]).toMatchObject({ id: ids[0], used: 2, active: true, company: 'Acme Sdn Bhd' });
    const next = await listHiringTemplates(group, { page: parseKeysetPageQuery({ size: '25', page: '1', after: first.rows[24].id }) });
    expect(next.rows.map((r) => r.id)).toEqual([ids[25], ids[26]]);
    expect((await listHiringTemplates(group, { page, status: 'inactive' })).rows.map((r) => r.id)).toEqual([ids[2]]);
    expect((await listHiringTemplates(group, { page, companyIds: [B] })).rows).toHaveLength(13);
    expect((await listHiringTemplates(group, { page, q: 'ROW 07' })).rows.map((r) => r.id)).toEqual([ids[7]]);
    expect((await listHiringTemplates(group, { page, q: '%' })).rows, 'a percent sign is a letter, not a wildcard').toEqual([]);
  });
});

it('Onboarding starts from the filled-in draft', async () => {
  await setModule(b.tenantId, 'lifecycle', 'active');
  const admin = await entitledCtx(b);
  await onboardingSetup(admin);
  const context = await onboardingContext(admin);
  await onboardingSaveConfig(admin, context.revision, structuredClone(context.config));
  const id = await template({ employment: { departmentId: b.deptA, employmentType: 'contract', hiredOn: '2027-03-01' } });
  const made = await create(admin, id, { fullName: 'Fictional Onboarded Hire' });
  const found = (await onboardingList(admin)).find((r) => r.case.sourceDraftId === made.id);
  expect(found?.case.source).toMatchObject({ fullName: 'Fictional Onboarded Hire', joinDate: '2027-03-01', employmentType: 'contract', employeeId: made.employeeCode });
}, 60_000);

it('nothing above left a row in another tenant', async () => {
  const tenants = await owner.db.select({ id: schema.hiringDefaultTemplate.tenantId }).from(schema.hiringDefaultTemplate).where(and(inArray(schema.hiringDefaultTemplate.companyId, [A, B])));
  expect(tenants.every((t) => t.id === b.tenantId)).toBe(true);
});
