/**
 * Correct hire details: the later records the form names are the ones that will show the corrected value.
 *
 * Some records keep their own job details (a Promotion to another position). Others only show the ones in force on their date
 * (a Confirmation, a Job Grade change). Both change with a correction of the hire, so both are named. For every field the
 * form is read first, the correction is saved, and every row of Employment History and its own page is compared with what it
 * showed before: the rows that show another value are the ones the form named. Fictional fixtures only.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createBusinessUnit, createDepartment, createJobGrade, createPosition } from '../core/admin';
import { setCompensation } from '../core/comp';
import { correctHireDetails, type HireCorrectionView } from '../core/hire-correction';
import { createMovementEvent, hireCorrectionFormView, movementDetail, movementHistory, reverseMovementEvent } from '../core/movement';
import { hireEmployee } from '../core/org';
import { rehireEmployment } from '../core/rehire';
import { setLabelGlobal } from '../core/system-labels';
import type { SessionContext } from '../db/client';
import * as s from '../db/schema';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { day } from './helpers/movement-historical-fixture';

const HIRED = '2025-01-01', LAST_DAY = '2025-06-30';
const SOON = day(60), LATER = day(90);
type Field = keyof HireCorrectionView['informationLater'] | HireCorrectionView['fields'][number]['field'];
type Move = Parameters<typeof createMovementEvent>[1];

let b: Base, ctx: SessionContext, harbour: string, warehouse: string, senior: string, lead: string, retail: string, marine: string, grade: string, superiors: string[];

const hire = async (more: Record<string, unknown> = {}) => {
  const { employmentId } = await hireEmployee(ctx, {
    person: { fullName: 'Fictional Nadia Rahman', primaryEmail: `nadia-${randomUUID().slice(0, 8)}@fixture.invalid` },
    companyId: b.companyId, departmentId: b.deptA, positionId: b.positionId, businessUnitId: retail, employmentType: 'full_time', hiredOn: HIRED, ...more,
  } as never);
  await setCompensation(ctx, { employmentId, basicSalary: 4000, effectiveFrom: HIRED });
  return employmentId;
};
const record = (employmentId: string, kind: string, effectiveDate: string, more: Partial<Move> = {}) =>
  createMovementEvent(ctx, { employmentId, kind, effectiveDate, ...more } as Move);

/** What the form names for a field. */
const named = async (employmentId: string, field: Field) => {
  const view = await hireCorrectionFormView(ctx, employmentId);
  const { carriesInto } = field === 'companyId' || field === 'employmentType' ? view.informationLater[field] : view.fields.find((one) => one.field === field)!;
  return carriesInto.map((one) => [one.kind, one.effectiveDate]);
};
/** What every row after Hired shows for a field, in the list and on its own page. */
const shown = async (employmentId: string, field: Field) => {
  const rows = (await movementHistory(ctx, employmentId)).filter((row) => row.kind !== 'hired');
  return Promise.all(rows.map(async (row) => {
    const { after } = (await movementDetail(ctx, employmentId, row.id))!;
    const values: Partial<Record<Field, unknown[]>> = {
      companyId: [row.company, after.company], employmentType: [after.employmentType], departmentId: [row.department, after.department], positionId: [row.jobTitle, after.position],
      businessUnitId: [after.businessUnit], managerEmploymentId: [row.superiorOnDate?.superior ?? null, after.manager],
    };
    return { record: [row.kind, row.effectiveDate], reversed: !!row.reversed, status: row.status, value: JSON.stringify(values[field]) };
  }));
};
const save = (employmentId: string, field: Field, value: string) => correctHireDetails(ctx, {
  employmentId, reason: 'Fictional original details were keyed incorrectly',
  ...(field === 'companyId' || field === 'employmentType' ? { changes: {}, hireInformation: { [field]: value } } : { changes: { [field]: value } }),
});
/** Saves the correction and gives the rows that show another value than before. */
const changedBy = async (employmentId: string, field: Field, value: string) => {
  const before = await shown(employmentId, field);
  await save(employmentId, field, value);
  const after = await shown(employmentId, field);
  expect(after.map((row) => row.record), 'the same rows').toEqual(before.map((row) => row.record));
  return after.filter((row, i) => row.value !== before[i].value);
};

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  ctx = adminCtx(b);
  const { companyId } = b;
  await owner.db.update(s.company).set({ country: 'MY' }).where(eq(s.company.id, companyId));
  [{ id: harbour }] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: 'Fictional Harbour Logistics Sdn Bhd', country: 'MY' }).returning({ id: s.company.id });
  ({ id: warehouse } = await createDepartment(ctx, { companyId, name: 'Fictional Warehouse' }));
  ({ id: senior } = await createPosition(ctx, { companyId, title: 'Fictional Senior Executive' }));
  ({ id: lead } = await createPosition(ctx, { companyId, title: 'Fictional Lead Executive' }));
  ({ id: retail } = await createBusinessUnit(ctx, { companyId, code: 'RETAIL', name: 'Fictional Retail' }));
  ({ id: marine } = await createBusinessUnit(ctx, { companyId, code: 'MARINE', name: 'Fictional Marine' }));
  ({ id: grade } = await createJobGrade(ctx, { code: 'G2', name: 'Fictional Grade Two' }));
  for (const [kind, ids] of [['department', [b.deptA, b.deptB, warehouse]], ['position', [b.positionId, senior, lead]], ['business_unit', [retail, marine]]] as const)
    for (const labelId of ids) await setLabelGlobal(ctx, { kind, labelId, isGlobal: true });
  superiors = [];
  for (const fullName of ['Fictional Superior Amir', 'Fictional Superior Mei', 'Fictional Superior Ravi']) superiors.push(await hire({ person: { fullName, primaryEmail: `${randomUUID().slice(0, 8)}@fixture.invalid` } }));
});

describe('the later records named for a corrected hire', () => {
  /** Two records with job details of their own among others that only show them, a Direct Superior change, one that was rolled
   *  back and two that have not taken effect. */
  const career = async () => {
    const id = await hire({ reportingManagerEmploymentId: superiors[0] });
    await record(id, 'confirmation', '2025-02-01');
    await record(id, 'promotion', '2025-03-01', { positionId: senior });
    await record(id, 'promotion', '2025-04-01', { gradeId: grade });
    const wrong = (await movementHistory(ctx, id)).find((row) => row.effectiveDate === '2025-04-01')!;
    await reverseMovementEvent(ctx, { employmentId: id, movementId: wrong.id, reason: 'Fictional record keyed for another employee' });
    await record(id, 'transfer', '2025-05-01', { gradeId: grade });
    await record(id, 'transfer', '2025-06-01', { departmentId: b.deptB });
    await record(id, 'salaryAdjustment', '2025-07-01', { basicSalary: 4500 });
    await record(id, 'reportingLineChange', '2025-08-01', { managerEmploymentId: superiors[1] });
    await record(id, 'orgAssignmentChange', '2025-09-01', { orgDivision: 'Fictional North' });
    await record(id, 'transfer', SOON, { departmentId: warehouse });
    await record(id, 'salaryAdjustment', LATER, { basicSalary: 5000 });
    return id;
  };
  const toTransfer = [['confirmation', '2025-02-01'], ['promotion', '2025-03-01'], ['transfer', '2025-05-01']];
  const toSuperior = [...toTransfer, ['transfer', '2025-06-01'], ['salaryAdjustment', '2025-07-01']];
  const everyOne = [...toSuperior, ['reportingLineChange', '2025-08-01'], ['orgAssignmentChange', '2025-09-01'], ['transfer', SOON], ['salaryAdjustment', LATER]];

  it.each<[Field, () => string, string[][]]>([
    ['companyId', () => harbour, everyOne],
    ['employmentType', () => 'part_time', everyOne],
    ['businessUnitId', () => marine, everyOne],
    ['departmentId', () => warehouse, toTransfer],
    ['positionId', () => lead, toTransfer.slice(0, 1)],
    ['managerEmploymentId', () => superiors[2], toSuperior],
  ])('%s: every record that will show it, in date order, and no other', async (field, value, expected) => {
    const id = await career();
    const names = await named(id, field);
    const changed = await changedBy(id, field, value());
    // A record that was rolled back is no longer the employee's, and one still to come that sets the field itself will not take it.
    const live = changed.filter((row) => !row.reversed && !(row.status === 'pending' && field === 'departmentId'));
    expect(live.map((row) => row.record), 'what Employment History shows after the correction').toEqual(expected);
    expect(names, 'what the form named before it').toEqual(expected);
  });

  it('a Cost Centre is on no record, so only the records with job details of their own are named', async () => {
    expect(await named(await career(), 'costCenterId')).toEqual([['promotion', '2025-03-01'], ['transfer', '2025-06-01']]);
  });

  it('a record of the day the value was set again shows that one, and is not named', async () => {
    const id = await hire();
    await record(id, 'confirmation', '2025-06-01');
    await record(id, 'transfer', '2025-06-01', { departmentId: b.deptB });
    const both = [['confirmation', '2025-06-01'], ['transfer', '2025-06-01']];
    expect(await named(id, 'departmentId')).toEqual([]);
    expect(await named(id, 'companyId')).toEqual(both);
    expect(await changedBy(id, 'departmentId', warehouse)).toEqual([]);
    expect((await changedBy(id, 'companyId', harbour)).map((row) => row.record)).toEqual(both);
  });

  it.each<[Field, () => string]>([['departmentId', () => warehouse], ['managerEmploymentId', () => superiors[2]]])('%s of an employee who left: the last record keeps it too', async (field, value) => {
    const id = await hire();
    await record(id, 'confirmation', '2025-02-01');
    await record(id, 'termination', LAST_DAY, { endDate: LAST_DAY, terminationReasonCode: 'resignation', resignationDate: LAST_DAY } as Partial<Move>);
    const names = await named(id, field);
    const changed = (await changedBy(id, field, value())).map((row) => row.record);
    expect(changed).toEqual([['confirmation', '2025-02-01'], ['termination', LAST_DAY]]);
    expect(names).toEqual(changed);
  });

  it('an employee who came back: the Rehired record of the first day is named, and nothing of the earlier period', async () => {
    const left = await hire(), back = day(-5);
    await record(left, 'confirmation', '2025-02-01');
    await record(left, 'termination', LAST_DAY, { endDate: LAST_DAY, terminationReasonCode: 'resignation', resignationDate: LAST_DAY } as Partial<Move>);
    const { employmentId } = await rehireEmployment(ctx, { fromEmploymentId: left, effectiveDate: back, employeeIdMode: 'keep', companyId: b.companyId, departmentId: b.deptA, positionId: b.positionId, employmentType: 'full_time', basicSalary: 5200, currency: 'MYR' });
    const names = await named(employmentId, 'departmentId');
    expect((await changedBy(employmentId, 'departmentId', warehouse)).map((row) => row.record)).toEqual([['rehire', back]]);
    expect(names).toEqual([['rehire', back]]);
  });

  it('nothing recorded since the hire: nothing is named', async () => {
    const view = await hireCorrectionFormView(ctx, await hire());
    for (const one of [...view.fields, ...Object.values(view.informationLater)]) expect(one.carriesInto).toEqual([]);
  });

  it('a person who may not maintain the company reads none of it', async () => {
    const id = await career(), userId = await createAppUser(b.tenantId, null, 'hr_admin');
    await owner.db.update(s.roleAssignment).set({ companyId: harbour }).where(eq(s.roleAssignment.appUserId, userId));
    await expect(hireCorrectionFormView({ ...ctx, userId, grants: [{ role: 'hr_admin', companyId: harbour }] }, id)).rejects.toThrow('Employment not found');
  });
});
