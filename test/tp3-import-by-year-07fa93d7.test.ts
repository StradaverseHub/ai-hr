/**
 * 07fa93d7, stage 2 — THE FORM TP3 IMPORT, ONE TEMPLATE PER YEAR'S FORM, on the shared bulk-job kernel and the database.
 *
 * `D7` is RM1,000 of breastfeeding equipment in a 2026 file and RM3,000 of childcare in a 2027 file, so a file has to be
 * read with the form it was made for, and a row of another year has to be refused instead of reinterpreted.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { confirmTp3Import, queueTp3ImportCheck, readTp3Import, tp3ImportCatalogue, tp3ImportJobHandler } from '../core/tp3-import-job';
import { bulkJobActive } from '../lib/bulk-job';
import { tp3ImportColumns, tp3ImportHeading } from '../lib/tp3-import-columns';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base, a: SessionContext, scope: string[];
const people: Record<string, string> = {};

/** A file as the year's own template lays it out: every column of that form, the values keyed by box. */
function fileOf(form: 2026 | 2027, rows: Record<string, string>[]) {
  const columns = tp3ImportColumns(tp3ImportCatalogue(form));
  for (const row of rows) for (const key of Object.keys(row)) expect(columns.map((column) => column.key), `${key} is a column of the ${form} file`).toContain(key);
  return [columns.map((column) => tp3ImportHeading(column, null)), ...rows.map((row) => columns.map((column) => row[column.key] ?? ''))].map((cells) => cells.join(',')).join('\n') + '\n';
}
async function settle(id: string) {
  let job = await readTp3Import(a, id, scope);
  for (let tick = 0; tick < 60 && bulkJobActive(job.state); tick++) {
    await runBulkJobTick(owner.client, { handlers: [tp3ImportJobHandler] });
    job = await readTp3Import(a, id, scope);
  }
  return job;
}
const check = async (csv: string) => settle(await queueTp3ImportCheck(a, { csv, fileName: 'form-tp3.xlsx', operationKey: randomUUID(), companyIds: scope }));
const save = async (checkJobId: string, csv: string) => settle(await confirmTp3Import(a, { checkJobId, csv, fileName: 'form-tp3.xlsx', companyIds: scope }));
const outcomes = (job: Awaited<ReturnType<typeof settle>>) => job.rows.map(({ employeeId, year, state, reason, field, detail }) => [employeeId, year, state, reason, field, detail]);
const forms = (personId: string) => owner.db.select().from(schema.employeeTp3).where(eq(schema.employeeTp3.personId, personId)).orderBy(schema.employeeTp3.assessmentYear);
const stored = (personId: string, assessmentYear: number, sectionD: Record<string, { amount: number }>) => owner.db.insert(schema.employeeTp3).values({
  tenantId: b.tenantId, personId, assessmentYear, previousEmployers: [], payload: { form: 'tp3-2026', sectionC: { c1: { amount: 100 } }, sectionD },
});

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  a = await entitledCtx(b);
  scope = [b.companyId];
  for (const [index, code] of ['C0101', 'C0102', 'C0103'].entries()) {
    const e = await hireEmployee(a, { person: { fullName: `Fictional ${code}`, primaryEmail: `${code.toLowerCase()}-${randomUUID().slice(0, 8)}@fixture.test` },
      companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2026-01-05', employeeCode: code });
    await setStatutoryProfileMY(a, { personId: e.personId, icNumber: `9001010${String(31_000 + index)}` });
    people[code] = e.personId;
  }
});

describe('the file names its form', () => {
  it('a 2027 file saves 2027 rows on the 2027 form, against the 2027 limits, and refuses rows of other years', async () => {
    const csv = fileOf(2027, [
      { employeeId: 'C0101', assessmentYear: '2027', C1: '24000', C5: '310', D7: '3000', 'D3(b)': '1500', 'D13(b)': '150' },
      { employeeId: 'C0102', assessmentYear: '2027', C1: '5000', 'D13(b)': '150.01' },
      { employeeId: 'C0103', assessmentYear: '2026', C1: '5000', D7: '900' },
    ]);
    const checked = await check(csv);
    expect(outcomes(checked)).toEqual([
      ['C0101', 2027, 'ready', undefined, undefined, undefined],
      ['C0102', 2027, 'problem', 'overLimit', 'D13(b)', { limit: '150.00' }],
      ['C0103', 2026, 'problem', 'otherForm', 'assessmentYear', { year: '2026', current: '2026' }],
    ]);
    expect(await save(checked.id, csv)).toMatchObject({ saved: 1, failed: 2 });
    const [form] = await forms(people.C0101);
    expect(form).toMatchObject({ assessmentYear: 2027, payload: { form: 'tp3-2027', sectionD: { c7: { amount: 3_000 }, c3: { amount: 1_500, subItems: { b: 1_500 } }, c13: { amount: 150, subItems: { b: 150 } } } } });
    const [statutory] = await owner.db.select().from(schema.employeeStatutoryMy).where(eq(schema.employeeStatutoryMy.personId, people.C0101));
    expect(statutory).toMatchObject({ tp3Year: 2027, tp3Lp: '4650.00' });
    expect(await forms(people.C0103)).toEqual([]);
  });

  it('the 2026 file still works for 2026 and refuses a 2027 row, whatever its boxes hold', async () => {
    const csv = fileOf(2026, [
      { employeeId: 'C0101', assessmentYear: '2026', C1: '24000', D7: '1000', D17: '900' },
      { employeeId: 'C0102', assessmentYear: '2027', C1: '5000', D7: '900' },
      { employeeId: 'C0103', assessmentYear: '2027', C1: '5000' },
    ]);
    const checked = await check(csv);
    expect(outcomes(checked)).toEqual([
      ['C0101', 2026, 'ready', undefined, undefined, undefined],
      ['C0102', 2027, 'problem', 'otherForm', 'assessmentYear', { year: '2027', current: '2027' }],
      ['C0103', 2027, 'problem', 'otherForm', 'assessmentYear', { year: '2027', current: '2027' }],
    ]);
    await save(checked.id, csv);
    expect((await forms(people.C0101)).map((form) => form.payload?.form)).toEqual(['tp3-2026']);
    expect([await forms(people.C0102), await forms(people.C0103)]).toEqual([[], []]);
  });

  it('a file whose heading and columns belong to different forms is refused whole', async () => {
    const header = (heading: string, box: string) => `Employee ID,${heading},${box}\nC0101,2027,10\n`;
    expect(await check(header('Assessment Year 2027', 'D17'))).toMatchObject({ state: 'failed', error: 'unknownColumn', fileDetail: { column: 'D17' } });
    expect(await check(header('Assessment Year', 'D13(b)'))).toMatchObject({ state: 'failed', error: 'unknownColumn', fileDetail: { column: 'D13(b)' } });
    expect(await check(header('Assessment Year 2028', 'D7'))).toMatchObject({ state: 'failed', error: 'unknownColumn', fileDetail: { column: 'Assessment Year 2028' } });
  });
});

describe('a record the previous version stored on the 2026 form', () => {
  it('for 2027 is never replaced by an import while it holds reliefs; its 2026 neighbour does not matter', async () => {
    await stored(people.C0101, 2027, { c7: { amount: 950 } });
    await stored(people.C0102, 2027, { c7: { amount: 0 } });
    await stored(people.C0103, 2026, { c7: { amount: 950 } });
    const csv = fileOf(2027, ['C0101', 'C0102', 'C0103'].map((employeeId) => ({ employeeId, assessmentYear: '2027', C1: '5000' })));
    const checked = await check(csv);
    expect(outcomes(checked)).toEqual([
      ['C0101', 2027, 'problem', 'replacesOtherForm', undefined, { year: '2027', form: '2026', current: '2027' }],
      ['C0102', 2027, 'ready', undefined, undefined, undefined],
      ['C0103', 2027, 'ready', undefined, undefined, undefined],
    ]);
    await save(checked.id, csv);
    expect((await forms(people.C0101)).map((form) => form.payload)).toEqual([{ form: 'tp3-2026', sectionC: { c1: { amount: 100 } }, sectionD: { c7: { amount: 950 } } }]);
    expect((await forms(people.C0102)).map((form) => form.payload?.form)).toEqual(['tp3-2027']);
    expect((await forms(people.C0103)).map((form) => [form.assessmentYear, form.payload?.form])).toEqual([[2026, 'tp3-2026'], [2027, 'tp3-2027']]);
  });

  it('is found by the save too, when it appeared after the check', async () => {
    const csv = fileOf(2027, [{ employeeId: 'C0101', assessmentYear: '2027', C1: '5000' }]);
    const checked = await check(csv);
    expect(checked.ready).toBe(1);
    await stored(people.C0101, 2027, { c7: { amount: 950 } });
    const saved = await save(checked.id, csv);
    expect(saved).toMatchObject({ saved: 0, failed: 1 });
    expect(saved.rows[0]).toMatchObject({ reason: 'replacesOtherForm' });
    expect((await forms(people.C0101))[0].payload?.sectionD).toEqual({ c7: { amount: 950 } });
  });

  it('a step queued before the release names no form: its columns were 2026’s, so 2026 saves and 2027 is refused', async () => {
    const csv = fileOf(2026, [{ employeeId: 'C0101', assessmentYear: '2026', C1: '5000', D7: '800' }]);
    const checked = await check(csv);
    const job = { id: checked.id, company_ids: scope } as never;
    const step = (assessmentYear: number) => withTenant(a, (tx) => tp3ImportJobHandler.applyStepTx!(tx, a, job, { payload: {
      rowNum: 2, employeeId: 'C0101', personId: people.C0101,
      input: { assessmentYear, deductionMonth: null, previousEmployers: [], sectionC: { c1: { amount: 5_000 } }, sectionD: { c7: { amount: 800 } }, remarks: null },
    } } as never, new Map()));
    await expect(step(2027)).rejects.toThrow(/^otherForm /);
    await step(2026);
    expect((await forms(people.C0101)).map((form) => form.payload)).toMatchObject([{ form: 'tp3-2026', sectionD: { c7: { amount: 800 } } }]);
    const events = await owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.eventType, 'employee.tp3form.updated'), sql`${schema.domainEvent.payload}->>'personId' = ${people.C0101}`));
    expect(events).toHaveLength(1);
  });
});
