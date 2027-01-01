/**
 * Board db45b286 — the two ORP totals through the product: entry, preview, import, the run, reprocessing, Pay Formula
 * Builder, the deduction for unpaid leave, joiners and leavers, and closed months.
 *
 * Writes go through the screen's own server actions where there is one (only the session and scope are mocked).
 * Fictional data only. EXPECTED FIGURES ARE HAND-WORKED LITERALS from the approved plan, never read back from the code:
 *   Basic 3,000; Travel 500 recurring (both boxes); Commission 300 (unpaid leave only) and Telephone 100 (overtime only),
 *   both entered for October 2026 only. Unpaid Leave ORP 3,800; Overtime ORP 3,600.
 *   Overtime at 1.5 for ten hours = total / 26 / 8 × 1.5 × 10 = total × 15 / 208, cut after two decimals (Exact, 80728604):
 *     3,000 → 216.34 · 3,500 → 252.40 · 3,600 → 259.61 · 3,700 → 266.82 · 3,800 → 274.03 · 4,000 → 288.46
 * October 2026 has 31 days.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { scope } = vi.hoisted(() => ({ scope: { s: null as unknown, scopeIds: [] as string[] } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('@/lib/scope', () => ({ scopedAdmin: vi.fn(async () => scope) }));
vi.mock('next-intl/server', () => ({ getTranslations: vi.fn(async () => (key: string) => key) }));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { createCompany } from '../core/admin';
import { hireEmployee, terminateEmployment } from '../core/org';
import { setCompensation } from '../core/comp';
import { setCompanyStatutoryMY } from '../localization/my/company-statutory';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { PayRuleInvalidError, previewPayRule, seedPayComponentCatalog, setEmploymentPayComponent, updatePayComponent, upsertPayComponent, type PayComponentInput } from '../core/pay-components';
import type { PayRule } from '../core/pay-rule';
import { payFormulaOptions, savePayFormula, testPayFormula } from '../core/pay-formula';
import { seedPayrollCycleCatalog, listPayrollCycles } from '../core/payroll-cycle';
import { closeBatch, createBatch, generatePayslips, reprocessSelectedEmployees, type ReprocessJobResult } from '../core/payroll';
import { deleteIndividualTxn, updateIndividualTxn } from '../core/payroll-individual-txn';
import { confirmIndividualImport, validateIndividualImport } from '../core/individual-txn-import';
import { INDIVIDUAL_IMPORT_HEADERS } from '../lib/payroll-txn-import-schema';
import { toCsv } from '../lib/csv';
import { createIndividualTxnAction, previewTxnAmountAction } from '../app/payroll/transactions/individual/actions';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

const PERIOD = '2026-10', DATE = '2026-10-15';
const n = (value: number) => ({ ref: 'number' as const, value });
type Formula = Extract<PayRule, { kind: 'formula' }>;
const formula = (start: Formula['start'], terms: Formula['terms'] = []): PayRule => ({ kind: 'formula', start, terms });
const perHour: Formula['terms'] = [{ op: '/', operand: n(26) }, { op: '/', operand: n(8) }, { op: '*', operand: n(1.5) }, { op: '*', operand: { ref: 'hours' } }];
const OT15 = formula({ ref: 'overtime_orp' }, perHour);
const OT_OLD = formula({ ref: 'basic' }, [{ op: '+', operand: { ref: 'fixed_allowances' } }, ...perHour]);
const item = (code: string, extra: Partial<PayComponentInput> = {}): PayComponentInput => ({
  code, name: `Fictional ${code}`, label: `Fictional ${code}`, kind: 'allowance', includedInEpf: false, includedInSocsoEis: false, includedInPcb: false,
  includedInHrdfBase: false, isNonPayable: false, prorates: false, roundingMethod: 'none', rule: null, orpOvertime: false, orpUnpaidLeave: false, ...extra,
});

let base: Base, ctx: SessionContext, monthly: string, otherCycle: string;
const ids: Record<string, string> = {};
const save = async (code: string, extra: Partial<PayComponentInput> = {}) => (ids[code] = (await upsertPayComponent(ctx, item(code, extra))).id);
/** An edit of a saved item, through the service the Pay Items form uses: it marks the open payrolls the change makes stale. */
const edit = (code: string, extra: Partial<PayComponentInput> = {}) => updatePayComponent(ctx, item(code, extra));

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
  await setModule(base.tenantId, 'typed_pay_components', 'active');
  await setModule(base.tenantId, 'multi_cycle_payroll', 'active');
  await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
  ctx = await entitledCtx(base);
  scope.s = ctx;
  scope.scopeIds = [base.companyId];
  await seedPayrollCycleCatalog(ctx, base.companyId);
  const cycles = await listPayrollCycles(ctx, base.companyId);
  monthly = cycles.find((c) => c.runType === 'regular')!.id;
  otherCycle = cycles.find((c) => c.runType !== 'regular')!.id;
  await seedPayComponentCatalog(ctx);
  await save('TRAVEL', { orpOvertime: true, orpUnpaidLeave: true });
  await save('COMMISSION_X', { orpUnpaidLeave: true });
  await save('TELEPHONE', { orpOvertime: true });
  await save('OT15', { rule: OT15 });
}, 120_000);

let icSeq = 0;
async function hire(p: { basic?: number; hiredOn?: string; travel?: number | null; pay?: { payMode: string; rateAmount: number } } = {}) {
  const hiredOn = p.hiredOn ?? '2024-01-01';
  const e = await hireEmployee(ctx, {
    person: { fullName: `Fictional Worker ${++icSeq}`, primaryEmail: `${randomUUID()}@orp-totals.test` },
    companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn,
  });
  await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: p.basic ?? 3000, monthlyAllowance: 0, effectiveFrom: hiredOn, ...p.pay });
  await setStatutoryProfileMY(ctx, { personId: e.personId, icNumber: `90010101${String(7000 + icSeq)}` });
  if (p.travel !== null) await setEmploymentPayComponent(ctx, { employmentId: e.employmentId, componentId: ids.TRAVEL, amount: p.travel ?? 500, effectiveFrom: hiredOn });
  return e.employmentId;
}
/** `run`: the payroll the entry is added to, as the screen sends it when that month has one. `builder`: an item of Pay Formula Builder. */
type Entry = { amount?: number; hours?: number; date?: string; period?: string; cycleId?: string; run?: string; builder?: boolean };
async function enter(employmentId: string, code: string, e: Entry): Promise<string> {
  const before = new Set((await ledger(employmentId)).map((r) => r.id));
  const result = await createIndividualTxnAction({
    employmentId, companyId: base.companyId, payPeriod: e.period ?? PERIOD, batchId: e.run ?? '', intendedCycleId: e.cycleId ?? monthly, kind: 'earning', componentId: ids[code],
    txnDate: e.date ?? `${e.period ?? PERIOD}-15`, notes: null, amount: e.amount ?? 0, quantity: e.hours ?? null, unit: e.hours == null ? 'amount' : 'hours',
    ...(e.builder ? { calculationMethod: 'formula' as const } : {}),
  } as Parameters<typeof createIndividualTxnAction>[0]);
  expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
  return (await ledger(employmentId)).find((r) => !before.has(r.id))!.id;
}
const shown = async (employmentId: string, hours = 10) => {
  const p = await previewTxnAmountAction({ componentId: ids.OT15, employmentId, companyId: base.companyId, payPeriod: PERIOD, quantity: hours, unit: 'hours', cycleId: monthly, txnDate: DATE });
  expect(p, JSON.stringify(p)).toMatchObject({ ok: true, derived: true });
  return (p as { amount: string }).amount;
};
const ledger = (employmentId: string) => owner.db.select().from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.employmentId, employmentId)).orderBy(asc(schema.payrollIndividualTxn.createdAt));
const amountOf = async (id: string) => (await owner.db.select().from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.id, id)))[0].amount;
const slipOf = async (batchId: string, employmentId: string) => (await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId))))[0];
const runOf = async (batchId: string) => (await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, batchId)))[0];
const line = async (batchId: string, employmentId: string, code: string) =>
  ((await slipOf(batchId, employmentId)).statutory as { componentLines: { code: string; amount: number }[] }).componentLines.filter((l) => l.code === code).map((l) => l.amount);
async function processed(period = PERIOD) {
  const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: period, payrollCycleId: monthly });
  await generatePayslips(ctx, { batchId });
  return batchId;
}
async function reprocess(batchId: string, employmentId: string) {
  const key = randomUUID();
  await reprocessSelectedEmployees(ctx, { batchId, employmentIds: [employmentId], idempotencyKey: key });
  const [job] = await owner.db.select().from(schema.payrollReprocessJob).where(eq(schema.payrollReprocessJob.idempotencyKey, key));
  return (job.result as ReprocessJobResult).outcomes[0];
}
const marked = async (batchId: string, employmentId: string) => { const r = await runOf(batchId); return r.needsRecalcAt !== null && (r.recalcEmploymentIds ?? []).includes(employmentId); };
async function unpaidLeave(employmentId: string, from: string, to: string, days: number) {
  const code = `LT${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
  const [lt] = await owner.db.insert(schema.leaveType).values({ tenantId: base.tenantId, code, name: code, paid: false }).returning({ id: schema.leaveType.id });
  await owner.db.insert(schema.leaveRequest).values({ tenantId: base.tenantId, employmentId, leaveTypeId: lt.id, startDate: from, endDate: to, days: String(days), durationType: 'full_day', status: 'approved' });
}
const context = (employmentId: string, input = '10') => ({ companyId: base.companyId, employmentId, period: PERIOD, cycleId: monthly, asOf: '2026-10-31', currentCode: 'FB_READER', input });
const total = (basic: number, parts: [string, number][], sum: number) => ({ basic, parts: parts.map(([code, amount]) => ({ code, amount })), total: sum });

describe('db45b286 — the figures of the approved plan, the same everywhere', () => {
  it('3,800 and 3,600 for one employee: entry, both previews, Pay Formula Builder and the run', async () => {
    const e = await hire();
    expect(await shown(e), 'Basic 3,000 + Travel 500').toBe('252.40');
    await enter(e, 'COMMISSION_X', { amount: 300 });
    expect(await shown(e), 'an item for unpaid leave only changes no overtime').toBe('252.40');
    await enter(e, 'TELEPHONE', { amount: 100 });
    expect(await shown(e)).toBe('259.61');
    const ot = await enter(e, 'OT15', { hours: 10 });
    expect(await amountOf(ot)).toBe('259.61');

    const ask = (ref: 'unpaid_leave_orp' | 'overtime_orp') => previewPayRule(ctx, { code: 'NEW_ITEM', rule: formula({ ref }), kind: 'allowance', prorates: false, employmentId: e, periodStart: '2026-10-01', periodEnd: '2026-10-31' });
    expect(await ask('unpaid_leave_orp')).toMatchObject({ ok: true, amount: 3800, orpTotals: { unpaid_leave_orp: total(3000, [['COMMISSION_X', 300], ['TRAVEL', 500]], 3800) } });
    expect(await ask('overtime_orp')).toMatchObject({ ok: true, amount: 3600, orpTotals: { overtime_orp: total(3000, [['TELEPHONE', 100], ['TRAVEL', 500]], 3600) } });

    await save('FB_READER');
    const saved = await savePayFormula(ctx, { formulaId: 'BOTH_TOTALS', description: 'Fictional reader', method: 'write', source: 'Return {#UnpaidLeaveORP} * 10000 + {#OvertimeORP}' });
    const test = await testPayFormula(ctx, { ...saved, context: context(e) });
    expect(test.error).toBeNull();
    expect(test.amount).toBe('38003600');
    expect(test.orpTotals).toEqual({ unpaid_leave_orp: total(3000, [['COMMISSION_X', 300], ['TRAVEL', 500]], 3800), overtime_orp: total(3000, [['TELEPHONE', 100], ['TRAVEL', 500]], 3600) });

    const batchId = await processed();
    expect(await line(batchId, e, 'OT15')).toEqual([259.61]);
    expect(await amountOf(ot)).toBe('259.61');
  }, 120_000);

  it('nothing entered counts as nothing, and another month, another cycle and another employee do not count', async () => {
    const e = await hire({ travel: null }), other = await hire({ travel: 900 });
    await enter(e, 'TELEPHONE', { amount: 100, period: '2026-11' });
    await enter(e, 'TELEPHONE', { amount: 100, period: '2026-09' });
    await enter(e, 'TELEPHONE', { amount: 100, cycleId: otherCycle });
    await enter(other, 'TELEPHONE', { amount: 100 });
    expect(await shown(e), 'Basic Salary alone').toBe('216.34');
    const ot = await enter(e, 'OT15', { hours: 10 });
    const batchId = await processed();
    expect(await line(batchId, e, 'OT15')).toEqual([216.34]);
    expect(await amountOf(ot)).toBe('216.34');
  }, 120_000);

  it('several entries of one item add up, and an item worked out by a formula counts at its amount', async () => {
    const e = await hire();
    await enter(e, 'TELEPHONE', { amount: 60 });
    await enter(e, 'TELEPHONE', { amount: 40, date: '2026-10-20' });
    // Attendance bonus: 50 an hour for 4 hours = 200, ticked for overtime. 3,000 + 500 + 100 + 200 = 3,800.
    await save('ATT_BONUS', { orpOvertime: true, rule: { kind: 'per_hour', rate: 50 } });
    await enter(e, 'ATT_BONUS', { hours: 4 });
    expect(await shown(e)).toBe('274.03');
    await enter(e, 'OT15', { hours: 10 });
    expect(await line(await processed(), e, 'OT15')).toEqual([274.03]);
  }, 120_000);
});

describe('db45b286 — entries, ticks and reprocessing (D7)', () => {
  it('overtime entered first is worked out again when payroll is processed, so the order of entry does not matter', async () => {
    const e = await hire();
    const ot = await enter(e, 'OT15', { hours: 10 });
    expect(await amountOf(ot)).toBe('252.40');
    await enter(e, 'TELEPHONE', { amount: 100 });
    expect(await amountOf(ot), 'the stored entry does not move by itself').toBe('252.40');
    const batchId = await processed();
    expect(await amountOf(ot)).toBe('259.61');
    expect(await line(batchId, e, 'OT15')).toEqual([259.61]);
  }, 120_000);

  it('adding, changing and deleting an entry of a ticked item, and changing a tick, each ask for the open payroll again', async () => {
    const e = await hire();
    await enter(e, 'OT15', { hours: 10 });
    const batchId = await processed();
    expect(await line(batchId, e, 'OT15')).toEqual([252.4]);
    const pay = async () => { expect(await marked(batchId, e)).toBe(true); expect((await reprocess(batchId, e)).status).toBe('reprocessed'); expect(await marked(batchId, e)).toBe(false); return (await line(batchId, e, 'OT15'))[0]; };

    const telephone = await enter(e, 'TELEPHONE', { amount: 100, run: batchId });
    expect(await pay()).toBe(259.61);
    await updateIndividualTxn(ctx, { id: telephone, amount: 200 });
    expect(await pay()).toBe(266.82);
    await deleteIndividualTxn(ctx, { id: telephone });
    expect(await pay()).toBe(252.4);
    // Untick Travel for overtime: Basic Salary alone.
    await edit('TRAVEL', { orpUnpaidLeave: true });
    expect(await pay()).toBe(216.34);
  }, 180_000);

  it('an import confirms the amounts its check showed, and processing counts the whole file', async () => {
    const e = await hire();
    const [person] = await owner.db.select({ code: schema.employment.employeeCode, name: schema.person.fullName }).from(schema.employment).innerJoin(schema.person, eq(schema.person.id, schema.employment.personId)).where(eq(schema.employment.id, e));
    const cycle = (await listPayrollCycles(ctx, base.companyId)).find((c) => c.id === monthly)!;
    const rows = [
      [person.code!, person.name, PERIOD, cycle.code, 'TELEPHONE', '2026-10-05', 'amount', '', '100', ''],
      [person.code!, person.name, PERIOD, cycle.code, 'OT15', '2026-10-06', 'hours', '10', '', ''],
    ];
    const checked = await validateIndividualImport(ctx, { operationId: randomUUID(), sourceName: 'fictional.xlsx', csv: toCsv([[...INDIVIDUAL_IMPORT_HEADERS.monthly], ...rows]), method: 'monthly', scopeIds: [base.companyId] });
    const written = await confirmIndividualImport(ctx, { id: checked.id, scopeIds: [base.companyId] });
    expect(written.outcomes.map((o) => o.state), JSON.stringify(written.outcomes)).toEqual(['imported', 'imported']);
    const ot = (await ledger(e)).find((r) => r.componentId === ids.OT15)!;
    expect(ot.amount, 'the figure of the check, before the file was written').toBe('252.40');
    const batchId = await processed();
    expect(await line(batchId, e, 'OT15')).toEqual([259.61]);
    expect(await amountOf(ot.id)).toBe('259.61');
  }, 120_000);

  it('a closed month stays the same byte for byte after its ticks, entries and pay change', async () => {
    const e = await hire();
    await enter(e, 'TELEPHONE', { amount: 100 });
    await enter(e, 'OT15', { hours: 10 });
    const batchId = await processed();
    await closeBatch(ctx, { batchId });
    const state = async () => JSON.stringify([await slipOf(batchId, e), await runOf(batchId), await ledger(e)]);
    const before = await state();
    await edit('TRAVEL');
    await edit('COMMISSION_X', { orpOvertime: true, orpUnpaidLeave: true });
    await setCompensation(ctx, { employmentId: e, basicSalary: 9000, monthlyAllowance: 0, effectiveFrom: '2026-11-01' });
    await createBatch(ctx, { companyId: base.companyId, payPeriod: '2026-11', payrollCycleId: monthly }).then((r) => generatePayslips(ctx, { batchId: r.batchId }));
    expect(await state()).toBe(before);
  }, 180_000);
});

describe('db45b286 — existing formulas do not change (D1)', () => {
  it('"Basic salary + All fixed allowances" still leaves out a ticked one-month entry', async () => {
    const e = await hire();
    await save('OT_OLD', { rule: OT_OLD });
    await enter(e, 'TELEPHONE', { amount: 100 });
    const old = await enter(e, 'OT_OLD', { hours: 10 });
    const batchId = await processed();
    // 3,000 + Travel 500 = 3,500, exactly as before; the Telephone 100 of this month stays out.
    expect(await amountOf(old)).toBe('252.40');
    expect(await line(batchId, e, 'OT_OLD')).toEqual([252.4]);
  }, 120_000);
});

describe('db45b286 — the deduction for unpaid leave (D2)', () => {
  it('a ticked one-month entry raises the daily rate for that month, and the contributions follow the smaller wage', async () => {
    await setCompanyStatutoryMY(ctx, { companyId: base.companyId, epfEmployerNo: 'EPF-FICTIONAL-1', hrdfStatus: 'mandatory' });
    const all = { includedInEpf: true, includedInSocsoEis: true, includedInPcb: true, includedInHrdfBase: true, pcbRemunerationType: 'normal' as const, pcbExemptionCode: 'PCB_TAXABLE' };
    await save('INCENTIVE', { ...all, orpUnpaidLeave: true });
    await save('INCENTIVE_OUT', all);
    const counted = await hire({ basic: 6100, travel: null }), notTicked = await hire({ basic: 6100, travel: null }), twin = await hire({ basic: 5800, travel: null });
    // January, so that the whole year's pay is in front of the income tax: with October alone it would come to nothing.
    for (const e of [counted, notTicked]) await unpaidLeave(e, '2026-01-05', '2026-01-06', 2);
    await enter(counted, 'INCENTIVE', { amount: 100, period: '2026-01' });
    await enter(notTicked, 'INCENTIVE_OUT', { amount: 100, period: '2026-01' });
    const batchId = await processed('2026-01');
    // (6,100 + 100) / 31 × 2 = 400.00. Without the tick: 6,100 / 31 × 2 = 393.55.
    const a = await slipOf(batchId, counted), b = await slipOf(batchId, notTicked), t = await slipOf(batchId, twin);
    expect(a.otherDeductions).toBe('400.00');
    expect(b.otherDeductions).toBe('393.55');
    // Wage for the contributions: 6,100 + 100 − 400 = 5,800. The twin earns exactly 5,800 and took no leave.
    const statutory = (s: typeof a) => s.statutory as Record<'epfEmployee' | 'epfEmployer' | 'socsoEmployee' | 'socsoEmployer' | 'eisEmployee' | 'eisEmployer' | 'pcb' | 'hrdf', number>;
    const contributions = (s: typeof a) => { const c = statutory(s); return [c.epfEmployee, c.epfEmployer, c.socsoEmployee, c.socsoEmployer, c.eisEmployee, c.eisEmployer, c.pcb, c.hrdf]; };
    expect(contributions(a)).toEqual(contributions(t));
    // EPF on the band up to 5,800: 11 % = 638 and 12 % = 696. The band above it, up to 5,900: 649 and 708. HRDF 1 % of 5,800.
    expect([statutory(a).epfEmployee, statutory(a).epfEmployer, statutory(a).hrdf].map(Number)).toEqual([638, 696, 58]);
    expect([statutory(b).epfEmployee, statutory(b).epfEmployer].map(Number)).toEqual([649, 708]);
    expect(statutory(a).pcb).toBeGreaterThan(0);
  }, 180_000);
});

describe('db45b286 — part months and other pay (D5)', () => {
  it('a joiner and a leaver in the month use the full Basic Salary and the full recurring amount', async () => {
    const joiner = await hire({ basic: 3100, hiredOn: '2026-10-16' }), leaver = await hire({ basic: 3100 });
    await terminateEmployment(ctx, { employmentId: leaver, terminationDate: '2026-10-15' });
    for (const [e, date] of [[joiner, '2026-10-20'], [leaver, '2026-10-10']] as const) {
      await enter(e, 'TELEPHONE', { amount: 100, date });
      expect(await amountOf(await enter(e, 'OT15', { hours: 10, date })), '3,100 + 500 + 100 = 3,700').toBe('266.82');
    }
    const batchId = await processed();
    for (const e of [joiner, leaver]) expect(await line(batchId, e, 'OT15')).toEqual([266.82]);
    // The salary itself is paid for the days worked: 3,100 × 16 / 31 and 3,100 × 15 / 31.
    expect([(await slipOf(batchId, joiner)).basicSalary, (await slipOf(batchId, leaver)).basicSalary]).toEqual(['1600.00', '1500.00']);
  }, 180_000);

  it('a month with two Basic Salaries uses the two weighted by their days, as the unpaid leave deduction does', async () => {
    const e = await hire({ travel: null });
    await setCompensation(ctx, { employmentId: e, basicSalary: 4000, monthlyAllowance: 0, effectiveFrom: '2026-10-17' });
    await enter(e, 'TELEPHONE', { amount: 100 });
    // 3,000 × 16 / 31 + 4,000 × 15 / 31 = 3,483.87; + 100 = 3,583.87; × 15 / 208 = 258.45.
    expect(await amountOf(await enter(e, 'OT15', { hours: 10 }))).toBe('258.45');
    await save('TELEPHONE', { orpOvertime: true, orpUnpaidLeave: true });
    await unpaidLeave(e, '2026-10-05', '2026-10-06', 2);
    const batchId = await processed();
    expect(await line(batchId, e, 'OT15')).toEqual([258.45]);
    // 3,583.87 / 31 × 2 = 231.22.
    expect((await slipOf(batchId, e)).otherDeductions).toBe('231.22');
  }, 180_000);

  it('a daily paid employee: Basic Salary in the total is what the days earned', async () => {
    const e = await hire({ basic: 0, travel: null, pay: { payMode: 'daily', rateAmount: 100 } });
    await enter(e, 'TELEPHONE', { amount: 100 });
    await enter(e, 'OT15', { hours: 10 });
    const batchId = await processed();
    const earned = Number((await slipOf(batchId, e)).basicSalary);
    expect(earned).toBeGreaterThan(0);
    expect(await line(batchId, e, 'OT15')).toEqual([Math.floor(((earned + 100) * 15 * 100) / 208) / 100]);
  }, 120_000);
});

describe('db45b286 — an item worked out from a total, and circles (D4)', () => {
  it('overtime ticked for overtime does not raise its own rate', async () => {
    const e = await hire();
    await save('OT15', { rule: OT15, orpOvertime: true });
    await enter(e, 'OT15', { hours: 10 });
    await enter(e, 'OT15', { hours: 2, date: '2026-10-20' });
    // 252.40 for ten hours, 50.48 for two; neither counts in the other's rate.
    expect((await line(await processed(), e, 'OT15')).sort()).toEqual([252.4, 50.48]);
    const { orpItems } = await payFormulaOptions(ctx);
    expect(orpItems.overtime_orp.leftOut.map((i) => i.code)).toContain('OT15');
    expect(orpItems.overtime_orp.counted.map((i) => i.code)).toEqual(expect.arrayContaining(['TELEPHONE', 'TRAVEL']));
    expect(orpItems.overtime_orp.counted.map((i) => i.code)).not.toContain('OT15');
    expect(orpItems.unpaid_leave_orp.counted.map((i) => i.code)).toEqual(['COMMISSION_X', 'TRAVEL']);
  }, 120_000);

  it('an item worked out from the overtime item does not raise the overtime rate, with or without a row of that item', async () => {
    // Half of Overtime 1.5, ticked for overtime. The overtime item decides whether it may count, and it reads the total.
    await save('HALF_OT', { orpOvertime: true, orpUnpaidLeave: true, rule: { kind: 'percent_of', base: 'component', componentCode: 'OT15', pct: 50 } });
    const withRow = await hire(), without = await hire();
    // The saved amount is never paid: the rule replaces it.
    for (const e of [withRow, without]) await setEmploymentPayComponent(ctx, { employmentId: e, componentId: ids.HALF_OT, amount: 1, effectiveFrom: '2024-01-01' });
    await enter(withRow, 'OT15', { hours: 10 });
    const batchId = await processed();
    // 3,500 / 26 / 8 × 1.5 × 10 = 252.40, and half of it 126.20.
    expect([await line(batchId, withRow, 'OT15'), await line(batchId, withRow, 'HALF_OT')]).toEqual([[252.4], [126.2]]);
    expect([await line(batchId, without, 'OT15'), await line(batchId, without, 'HALF_OT')].flat().filter((amount) => amount !== 0)).toEqual([]);
  }, 120_000);

  it('a circle through the other total is refused when the rule is saved and when a tick would close it, naming both items', async () => {
    const refused = async (work: Promise<unknown>) => { const error = await work.then(() => null, (e: unknown) => e); expect(error).toBeInstanceOf(PayRuleInvalidError); return error as PayRuleInvalidError; };
    await save('FROM_UL', { rule: formula({ ref: 'unpaid_leave_orp' }), orpOvertime: true });
    const byRule = await refused(upsertPayComponent(ctx, item('FROM_OT', { rule: formula({ ref: 'overtime_orp' }), orpUnpaidLeave: true })));
    expect(byRule.code).toBe('CYCLE');
    expect([...byRule.path].sort()).toEqual(['FROM_OT', 'FROM_UL']);
    await save('FROM_OT', { rule: formula({ ref: 'overtime_orp' }) });
    const byTick = await refused(upsertPayComponent(ctx, item('FROM_OT', { rule: formula({ ref: 'overtime_orp' }), orpUnpaidLeave: true })));
    expect(byTick.code).toBe('CYCLE');
    const [row] = await owner.db.select().from(schema.payComponent).where(eq(schema.payComponent.code, 'FROM_OT'));
    expect(row.orpUnpaidLeave, 'the refused tick was not saved').toBe(false);
  }, 120_000);
});

describe('db45b286 — Pay Formula Builder', () => {
  const ORP_SOURCE = 'Return {#OvertimeORP} / 26 / 8 * 1.5 * {#Input}';
  it('a saved formula still works after a tick changes, pays in the run, and leaves its own item out', async () => {
    const e = await hire();
    const saved = await savePayFormula(ctx, { formulaId: 'OT_ORP', description: 'Fictional overtime', method: 'write', source: ORP_SOURCE });
    await save('FB_READER', { rule: { kind: 'formula_builder', formulaId: 'OT_ORP', dependencies: [] }, orpOvertime: true });
    await enter(e, 'TELEPHONE', { amount: 100 });
    const ot = await enter(e, 'FB_READER', { hours: 10, builder: true });
    expect(await amountOf(ot)).toBe('259.61');
    // Tick Commission for overtime as well, with 100 entered: 3,700.
    await enter(e, 'COMMISSION_X', { amount: 100 });
    await edit('COMMISSION_X', { orpOvertime: true, orpUnpaidLeave: true });
    // The formula is not asked to be saved again: its text did not change, and saving it writes no second version.
    expect(await savePayFormula(ctx, { id: saved.id, expectedRevisionId: saved.revisionId, formulaId: 'OT_ORP', description: 'Fictional overtime', method: 'write', source: ORP_SOURCE })).toEqual(saved);
    const test = await testPayFormula(ctx, { ...saved, context: context(e) });
    expect(test.error).toBeNull();
    expect(test.orpTotals!.overtime_orp).toEqual(total(3000, [['COMMISSION_X', 100], ['TELEPHONE', 100], ['TRAVEL', 500]], 3700));
    const batchId = await processed();
    expect(await line(batchId, e, 'FB_READER')).toEqual([266.82]);
    expect(await amountOf(ot)).toBe('266.82');
  }, 120_000);
});

describe('db45b286 — who may see a total', () => {
  it('a payroll administrator of another company, and an employee, get "not available" and no smaller total', async () => {
    const e = await hire();
    const other = await createCompany(ctx, { legalName: 'Fictional other employer', country: 'MY' });
    const [user] = await owner.db.insert(schema.appUser).values({ tenantId: base.tenantId, workosUserId: `orp-${randomUUID()}` }).returning({ id: schema.appUser.id });
    const grants = [{ role: 'hr_admin' as const, companyId: other.id }];
    await owner.db.insert(schema.roleAssignment).values(grants.map((g) => ({ tenantId: base.tenantId, appUserId: user.id, ...g })));
    const outsider: SessionContext = { tenantId: base.tenantId, userId: user.id, personId: null, roles: ['hr_admin'], grants, entitlements: ctx.entitlements };
    for (const reader of [outsider, await entitledCtx(base, ['employee'])]) {
      const result = await previewPayRule(reader, { code: 'NEW_ITEM', rule: formula({ ref: 'overtime_orp' }), kind: 'allowance', prorates: false, employmentId: e, periodStart: '2026-10-01', periodEnd: '2026-10-31' });
      expect(result).toEqual({ ok: false, code: 'ORP_TOTAL_UNAVAILABLE' });
    }
  }, 120_000);
});
