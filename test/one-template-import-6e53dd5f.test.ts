/**
 * 6e53dd5f — ONE INDIVIDUAL TRANSACTION TEMPLATE, AND THE EFFECTIVE DATE IS PART OF AN EXACT DUPLICATE.
 *
 * The One Total for the Month layout is the only template offered and carries both monthly totals and day-by-day rows
 * (one row per Effective Date). An exact duplicate is a row whose Employee ID, Month and Year, Pay Cycle, Pay Item,
 * Effective Date, Input Type, Quantity and Amount all match, in the same file or against a saved transaction. A saved
 * transaction that matches everything except the Effective Date no longer refuses the row; it warns. The layout is read
 * from the file's headings, so a file prepared on the withdrawn Day by Day template is still processed with its rules.
 *
 * Fictional data only. EXPECTED FIGURES ARE HAND-COMPUTED: OT15 is per_hour at 15.00, so 2 hours pay 30.00, 3 hours
 * 45.00, 1 hour 15.00 and 40 hours 600.00. Input Type on a Formula Builder item (Amount and Qty of the same value are not
 * duplicates) is pinned in test/individual-txn-import-input-type-7b5b1665.test.ts.
 */
import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {and,asc,eq} from 'drizzle-orm';
import {createTranslator} from 'next-intl';
import en from '../messages/en.json';
import {adminCtx,closeAll,migrateTestDb,owner,resetDb,seedBase,type Base} from './harness';
import * as schema from '../db/schema';
import {hireEmployee} from '../core/org';
import {setCompensation} from '../core/comp';
import {seedPayComponentCatalog} from '../core/pay-components';
import {validateIndividualImport,confirmIndividualImport,readIndividualImport} from '../core/individual-txn-import';
import {submitIndividualImportJob,readIndividualImportJob,queueIndividualImportConfirmation} from '../core/individual-import-job';
import {runIndividualImportTick} from '../core/individual-import-worker';
import {INDIVIDUAL_IMPORT_HEADERS} from '../lib/payroll-txn-import-schema';
import {detectIndividualImportMethod} from '../lib/individual-txn-import-contract';
import {withDmyDate} from '../lib/date-display';
import {toCsv} from '../lib/csv';
import {buildXlsx} from '../lib/spreadsheet';

const reason = createTranslator({locale: 'en', messages: en, namespace: 'payroll.txnImport.reason'});
const warning = createTranslator({locale: 'en', messages: en, namespace: 'payroll.txnImport.warning'});

describe('one Individual Transaction template with dated duplicates (6e53dd5f)', () => {
  let base: Base, first: {id: string; code: string}, second: {id: string; code: string};
  beforeAll(migrateTestDb);
  afterAll(closeAll);
  beforeEach(async () => {
    await resetDb(); base = await seedBase(); const a = adminCtx(base);
    const hire = async (name: string) => {
      const e = await hireEmployee(a, {person: {fullName: name, primaryEmail: `one-template-${randomUUID()}@example.invalid`}, companyId: base.companyId,
        departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2026-01-01'});
      await setCompensation(a, {employmentId: e.employmentId, basicSalary: 5000, monthlyAllowance: 0, effectiveFrom: '2026-01-01'});
      const [row] = await owner.db.select({code: schema.employment.employeeCode}).from(schema.employment).where(eq(schema.employment.id, e.employmentId));
      return {id: e.employmentId, code: row.code!};
    };
    first = await hire('Fictional Worker One'); second = await hire('Fictional Worker Two');
    await seedPayComponentCatalog(a);
    await owner.db.update(schema.payComponent).set({code: 'OT15', rule: {kind: 'per_hour', rate: 15}})
      .where(and(eq(schema.payComponent.tenantId, base.tenantId), eq(schema.payComponent.code, 'BONUS')));
    await owner.db.insert(schema.payrollCycle).values([
      {tenantId: base.tenantId, companyId: base.companyId, name: 'Fictional Regular', code: 'REG', runType: 'regular'},
      {tenantId: base.tenantId, companyId: base.companyId, name: 'Fictional Second', code: 'REG2', runType: 'regular'},
    ]);
  });

  /** One row of the single template: Employee ID, Name, Month with Year, Pay Cycle, Pay Item, Effective Date, Input Type, Quantity, Amount, Remark. */
  const row = (o: {who?: {code: string}; month?: string; cycle?: string; date: string; hours: string; amount?: string}) =>
    [(o.who ?? first).code, '', o.month ?? '2026-11', o.cycle ?? 'REG', 'OT15', o.date, 'hours', o.hours, o.amount ?? '', 'fictional'];
  const csv = (rows: string[][]) => toCsv([[...INDIVIDUAL_IMPORT_HEADERS.monthly], ...rows]);
  // No method: the layout is read from the headings, exactly as the background import does.
  const validate = (rows: string[][]) => validateIndividualImport(adminCtx(base), {operationId: randomUUID(), sourceName: 'november.xlsx', csv: csv(rows), scopeIds: [base.companyId]});
  const confirm = (id: string) => confirmIndividualImport(adminCtx(base), {id, scopeIds: [base.companyId]});
  const saved = () => owner.db.select({employmentId: schema.payrollIndividualTxn.employmentId, txnDate: schema.payrollIndividualTxn.txnDate, payPeriod: schema.payrollIndividualTxn.payPeriod,
    quantity: schema.payrollIndividualTxn.quantity, unit: schema.payrollIndividualTxn.unit, amount: schema.payrollIndividualTxn.amount})
    .from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.tenantId, base.tenantId))
    .orderBy(asc(schema.payrollIndividualTxn.txnDate), asc(schema.payrollIndividualTxn.quantity));
  const verdicts = (preview: {rows: {ok: boolean; reason: string; amount: string; warnings?: {reason: string}[]}[]}) =>
    preview.rows.map(r => [r.ok, r.reason, r.amount, (r.warnings ?? []).map(w => w.reason)]);

  it('detects the layout from the headings and refuses a file that matches neither', () => {
    expect(detectIndividualImportMethod(csv([]))).toBe('monthly');
    expect(detectIndividualImportMethod(toCsv([[...INDIVIDUAL_IMPORT_HEADERS.daily]]))).toBe('daily');
    expect(detectIndividualImportMethod(toCsv([[...INDIVIDUAL_IMPORT_HEADERS.monthly].reverse()]))).toBeNull();
  });

  it('imports a monthly total unchanged', async () => {
    const input = await validate([row({date: '2026-11-30', hours: '40'})]);
    expect(input.method).toBe('monthly');
    expect(verdicts(input.preview)).toEqual([[true, '', '600.00', []]]);
    expect((await confirm(input.id)).written).toBe(1);
    expect(await saved()).toEqual([{employmentId: first.id, txnDate: '2026-11-30', payPeriod: '2026-11', quantity: '40.00', unit: 'hours', amount: '600.00'}]);
  });

  it("imports the reporter's dated rows, equal hours on different dates and a different quantity on the same date as separate transactions", async () => {
    const input = await validate([
      row({date: '2026-11-05', hours: '2', amount: '30.00'}),
      row({date: '2026-11-12', hours: '3', amount: '45.00'}),
      row({date: '2026-11-20', hours: '1', amount: '15.00'}),
      row({date: '2026-11-26', hours: '2'}),
      row({date: '2026-11-27', hours: '2'}),
      row({date: '2026-11-27', hours: '3'}),
    ]);
    // Rows of one file are ordinary day-by-day entry: none of them is warned about another.
    expect(verdicts(input.preview)).toEqual([
      [true, '', '30.00', []], [true, '', '45.00', []], [true, '', '15.00', []], [true, '', '30.00', []], [true, '', '30.00', []], [true, '', '45.00', []],
    ]);
    expect((await confirm(input.id)).written).toBe(6);
    expect((await saved()).map(r => [r.txnDate, r.quantity, r.amount])).toEqual([
      ['2026-11-05', '2.00', '30.00'], ['2026-11-12', '3.00', '45.00'], ['2026-11-20', '1.00', '15.00'],
      ['2026-11-26', '2.00', '30.00'], ['2026-11-27', '2.00', '30.00'], ['2026-11-27', '3.00', '45.00'],
    ]);
  });

  it('refuses an exact duplicate in the file and against a saved transaction, and warns about a saved one on another date', async () => {
    const earlier = await validate([row({date: '2026-11-05', hours: '2'})]);
    expect((await confirm(earlier.id)).written).toBe(1);
    const input = await validate([
      row({date: '2026-11-05', hours: '2'}),
      row({date: '2026-11-12', hours: '2'}),
      row({date: '2026-11-12', hours: '2'}),
      row({date: '2026-11-12', hours: '3'}),
    ]);
    expect(verdicts(input.preview)).toEqual([
      [false, 'duplicateInRunDated', '30.00', []],
      [true, '', '30.00', ['sameValueOtherDate']],
      [false, 'duplicateInFileDated', '30.00', []],
      [true, '', '45.00', []],
    ]);
    const [again, other, inFile] = input.preview.rows;
    expect(again.detail).toEqual({code: 'OT15', type: 'hours', value: '2.00', date: '2026-11-05'});
    expect(reason('duplicateInRunDated', withDmyDate(again.detail) as never))
      .toBe('The pay run already has OT15 as Hours 2.00 for this employee on 05-Nov-2026: every field matches a saved transaction');
    expect(reason('duplicateInFileDated', inFile.detail as never)).toBe('Exact duplicate of row 3 of this file: every field matches, including the Effective Date');
    expect(other.warnings).toEqual([{reason: 'sameValueOtherDate', detail: {code: 'OT15', type: 'hours', value: '2.00', date: '2026-11-05'}}]);
    expect(warning('sameValueOtherDate', withDmyDate(other.warnings![0].detail) as never))
      .toBe('OT15 as Hours 2.00 is already saved for this employee on 05-Nov-2026 in this run. Check this file has not been imported before.');
    // The warning does not stop the write; the refusals write nothing.
    expect((await confirm(input.id)).written).toBe(2);
    expect((await saved()).map(r => [r.txnDate, r.quantity])).toEqual([['2026-11-05', '2.00'], ['2026-11-12', '2.00'], ['2026-11-12', '3.00']]);
  });

  it('keeps rows for different employees, months and pay cycles apart', async () => {
    const input = await validate([
      row({date: '2026-11-05', hours: '2'}),
      row({who: second, date: '2026-11-05', hours: '2'}),
      row({month: '2026-12', date: '2026-11-05', hours: '2'}),
      row({cycle: 'REG2', date: '2026-11-05', hours: '2'}),
    ]);
    expect(verdicts(input.preview)).toEqual([[true, '', '30.00', []], [true, '', '30.00', []], [true, '', '30.00', []], [true, '', '30.00', []]]);
    expect((await confirm(input.id)).written).toBe(4);
    // Saved, each is still apart from the others: the same four rows again are four exact duplicates, not warnings.
    const again = await validate([
      row({date: '2026-11-05', hours: '2'}),
      row({who: second, date: '2026-11-05', hours: '2'}),
      row({month: '2026-12', date: '2026-11-05', hours: '2'}),
      row({cycle: 'REG2', date: '2026-11-05', hours: '2'}),
    ]);
    expect(verdicts(again.preview).map(v => v[1])).toEqual(['duplicateInRunDated', 'duplicateInRunDated', 'duplicateInRunDated', 'duplicateInRunDated']);
  });

  it('still refuses the very same file uploaded a second time', async () => {
    const rows = [row({date: '2026-11-05', hours: '2'}), row({date: '2026-11-12', hours: '2'})];
    expect((await confirm((await validate(rows)).id)).written).toBe(2);
    const twice = await validate(rows);
    expect(twice.preview).toMatchObject({valid: 0, invalid: 2});
    expect((await confirm(twice.id)).written).toBe(0);
    expect(await saved()).toHaveLength(2);
  });

  describe('through the background import', () => {
    const tick = () => runIndividualImportTick(owner.client, async session => ({...session, entitlements: adminCtx(base).entitlements}));
    const submit = async (headers: readonly string[], rows: string[][]) => {
      const id = randomUUID();
      await submitIndividualImportJob(adminCtx(base), {id, name: 'upload.xlsx', content: Buffer.from(await buildXlsx([...headers], rows)), scopeIds: [base.companyId]});
      return id;
    };

    it('records the layout it read: the single template as monthly, a Day by Day file as daily with its own rules', async () => {
      const monthly = await submit(INDIVIDUAL_IMPORT_HEADERS.monthly, [row({date: '2026-11-05', hours: '2'}), row({date: '2026-11-12', hours: '2'})]);
      expect((await readIndividualImportJob(adminCtx(base), monthly, [base.companyId]))?.method).toBe('monthly');
      await tick();
      expect(await readIndividualImportJob(adminCtx(base), monthly, [base.companyId])).toMatchObject({state: 'ready', method: 'monthly', total: 2, failed_rows: 0});

      // A Day by Day file keeps the Day by Day key and rules: a typed Amount is still refused there.
      const daily = await submit(INDIVIDUAL_IMPORT_HEADERS.daily, [
        [first.code, '', '2026-11', 'REG', 'OT15', '2026-11-20', 'hours', '2', 'daily'],
        [first.code, '', '2026-11', 'REG', 'OT15', '2026-11-21', 'amount', '30', 'daily'],
      ]);
      await tick();
      const job = await readIndividualImportJob(adminCtx(base), daily, [base.companyId]);
      expect(job).toMatchObject({state: 'ready', method: 'daily', total: 2, failed_rows: 1});
      const attempt = await readIndividualImport(adminCtx(base), job!.attempt_id!, [base.companyId]);
      expect(attempt.method).toBe('daily');
      expect(attempt.preview.rows.map(r => [r.ok, r.reason])).toEqual([[true, ''], [false, 'dailyAmountUseMonthly']]);
      await queueIndividualImportConfirmation(adminCtx(base), daily, [base.companyId]);
      await tick();
      expect(await readIndividualImportJob(adminCtx(base), daily, [base.companyId])).toMatchObject({state: 'completed', written: 1});
    });

    it('fails a workbook whose headings match neither layout, writing nothing', async () => {
      const id = await submit([...INDIVIDUAL_IMPORT_HEADERS.monthly].reverse(), [row({date: '2026-11-05', hours: '2'}).reverse()]);
      await tick();
      expect(await readIndividualImportJob(adminCtx(base), id, [base.companyId])).toMatchObject({state: 'failed', error: 'templateMismatch', written: 0});
      expect(await saved()).toHaveLength(0);
    });
  });
});
