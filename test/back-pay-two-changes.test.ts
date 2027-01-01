/**
 * Back Pay: a paid month is worked out once, and an item worked out from salary and hours is listed for review.
 *
 * FAULT 1. Back Pay worked the whole month out from the full salary history once for EACH backdated change. Two changes
 * that reach one paid month were paid twice, and so was a change keyed after an earlier back pay had paid that month.
 * THE RULE NOW. What a month still owes is what it should have paid, less what its payslip and every earlier back pay
 * already paid. Each ticked change carries its own share, so each stays behind the guard that stops a change from being
 * paid again. A change HR leaves out is not counted and stays on the list.
 *
 * FAULT 2. Hours are not kept on a payslip, so an item worked out from salary and hours cannot be reworked. It was meant
 * to be listed for review, and was left out without a word.
 *
 * Every month here is a real payroll run, closed before the salary changes are keyed. The expected figures are worked
 * out by hand, never read back from the code under test.
 */
import { randomUUID } from 'node:crypto';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { and, eq } from 'drizzle-orm';
import { NextIntlClientProvider } from 'next-intl';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: null as unknown, scopeIds: [] as string[] }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(new Error(`redirect ${url}`), { url }); },
  useRouter: () => ({ push: () => undefined }), usePathname: () => '/payroll/back-pay', useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', async () => {
  const react = await import('react');
  return { default: ({ href, children }: { href: string; children?: ReactNode }) => react.createElement('a', { href }, children), useLinkStatus: () => ({ pending: false }) };
});
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return {
    getTranslations: async (ns?: string) => createTranslator({ locale: 'en', messages, namespace: ns as never, onError: (e: Error) => { throw e; } }),
    getLocale: async () => 'en',
  };
});
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('@/lib/session', () => ({ getSession: async () => state.session }));
vi.mock('@/lib/authz', () => ({ requireAdmin: async () => state.session, isAdmin: () => true }));
vi.mock('@/lib/scope', () => ({ scopedAdmin: async () => ({ s: state.session, scopeIds: state.scopeIds }) }));

import messages from '../messages/en.json';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { GET as exportBackPay } from '../app/payroll/back-pay/export/route';
import BackPayPage from '../app/payroll/back-pay/page';
import {
  approveAndPostBackPay, backPayRunDetail, BackPayNothingToCalculateError, calculateBackPay, cancelBackPayRun, detectArrears, listBackPayRuns,
} from '../core/back-pay';
import { setCompensation } from '../core/comp';
import { hireEmployee } from '../core/org';
import { seedPayComponentCatalog, setEmploymentPayComponent, upsertPayComponent, type PayComponentInput } from '../core/pay-components';
import { savePayFormula } from '../core/pay-formula';
import { closeBatch, createBatch, generatePayslips } from '../core/payroll';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';
import { resolveServerTree } from './helpers/server-tree';

const FEBRUARY = '2026-02', MARCH = '2026-03', APRIL = '2026-04';

describe('Back Pay works a paid month out once', () => {
  let base: Base;
  let ctx: SessionContext;
  let icSeq = 0;
  beforeAll(migrateTestDb);
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    await setModule(base.tenantId, 'typed_pay_components', 'active');
    await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
    ctx = await entitledCtx(base);
    state.session = ctx;
    state.scopeIds = [base.companyId];
    await seedPayComponentCatalog(ctx);
  });
  afterAll(closeAll);

  async function hire(fullName = 'Fictional Ann', basicSalary = 5000) {
    const e = await hireEmployee(ctx, {
      person: { fullName, primaryEmail: `${randomUUID()}@back-pay-two-changes.test` },
      companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2026-01-01',
    });
    await setCompensation(ctx, { employmentId: e.employmentId, basicSalary, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
    icSeq += 1;
    await setStatutoryProfileMY(ctx, { personId: e.personId, icNumber: `9001010${String(icSeq).padStart(5, '0')}` });
    return e.employmentId;
  }
  /** A pay item outside every statutory base and not prorated: only its own amount matters here. */
  const item = async (code: string, rule: PayComponentInput['rule'], over: Partial<PayComponentInput> = {}) =>
    (await upsertPayComponent(ctx, {
      code, name: `Fictional ${code}`, label: `Fictional ${code}`, kind: 'allowance', includedInEpf: false, includedInSocsoEis: false,
      includedInPcb: false, includedInHrdfBase: false, isNonPayable: false, prorates: false, roundingMethod: 'none', rule, ...over,
    })).id;
  const give = (employmentId: string, componentId: string) =>
    setEmploymentPayComponent(ctx, { employmentId, componentId, amount: 0, effectiveFrom: '2026-01-01', allowZeroAmount: true });
  async function runAndClose(period: string) {
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: period });
    await generatePayslips(ctx, { batchId });
    await closeBatch(ctx, { batchId });
    return batchId;
  }
  const payslips = (batchId: string) => owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId)).orderBy(schema.payslip.id);
  const paidLine = async (batchId: string, employmentId: string, code: string) => {
    const [slip] = await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId)));
    return (slip.statutory as { componentLines: { code: string; amount: number }[] }).componentLines.find((l) => l.code === code)?.amount;
  };
  const change = async (employmentId: string, basicSalary: number, effectiveFrom: string) =>
    (await setCompensation(ctx, { employmentId, basicSalary, effectiveFrom })).compensationId;
  const waiting = async () => (await detectArrears(ctx, { companyId: base.companyId })).map((c) => c.compensationId);
  /** Calculate, for the ticked changes only when they are named. */
  async function calculate(ticked?: string[]) {
    const { runId, total } = await calculateBackPay(ctx, { companyId: base.companyId, targetPayPeriod: APRIL, compensationIds: ticked });
    const detail = (await backPayRunDetail(ctx, runId))!;
    return { runId, total, detail, row: (employmentId: string, code: string) => detail.rows.find((r) => r.employmentId === employmentId && r.payCode === code) };
  }
  const post = async (runId: string) => (await approveAndPostBackPay(ctx, { runId })).total;
  /** What reached April's payroll for one employee: earnings less deductions. */
  const posted = async (employmentId: string) =>
    (await owner.db.select().from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.employmentId, employmentId)))
      .map((t) => (t.kind === 'deduction' ? -1 : 1) * Number(t.amount));

  async function shownPage(runId: string) {
    const page = await resolveServerTree(await BackPayPage({ searchParams: Promise.resolve({ company: base.companyId, run: runId }) }));
    return renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: 'en', messages, timeZone: 'Asia/Kuala_Lumpur' } as never, page));
  }
  const cellsOf = (html: string, text: string) =>
    [...(html.split('<tr').find((r) => r.includes(text)) ?? '').matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)]
      .map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim());
  /** The downloaded sheet, by pay item: each month, Total, Needs Review, Reason, Original and Reworked. */
  async function sheet(runId: string) {
    const csv = await (await exportBackPay(new Request(`http://localhost/payroll/back-pay/export?run=${runId}&format=csv`))).text();
    const lines = csv.split(/\r?\n/).map((l) => l.replaceAll('"', '').split(','));
    return (payItemName: string) => lines.find((l) => l[2] === payItemName || l[1] === payItemName)?.slice(3);
  }

  // 5,500 for 15 days and 6,000 for 16 of March's 31: 5,758.06, so 758.06 is owed on 5,000.

  it('pays two changes in one paid month once, and shows the same total everywhere', async () => {
    const ann = await hire();
    await give(ann, await item('DUTY', { kind: 'percent_of', base: 'basic', pct: 10 }));
    const march = await runAndClose(MARCH);
    const paid = await payslips(march);
    const first = await change(ann, 5500, `${MARCH}-01`), second = await change(ann, 6000, `${MARCH}-16`);

    const { runId, total, detail, row } = await calculate();
    expect(row(ann, 'BASIC')).toMatchObject({ total: 758.06, needsReview: false });
    expect(row(ann, 'BASIC')?.byPeriod[MARCH]).toMatchObject({ old: 5000, new: 5758.06, diff: 758.06 });
    // 10% of the salary: 575.81 less 500.
    expect(row(ann, 'DUTY')?.byPeriod[MARCH]).toMatchObject({ old: 500, new: 575.81, diff: 75.81 });
    expect(row(ann, 'DUTY')?.total).toBe(75.81);

    const [listed] = await listBackPayRuns(ctx, { companyIds: [base.companyId] });
    expect([total, detail.total, detail.perEmployee[0].total, listed.total]).toEqual([833.87, 833.87, 833.87, 833.87]);
    const html = await shownPage(runId);
    expect(cellsOf(html, 'Basic Salary').slice(1)).toEqual(['Basic Salary', '+758.06', '+758.06']);
    expect(cellsOf(html, 'Grand total').at(-1)).toBe('+833.87');
    const downloaded = await sheet(runId);
    expect(downloaded('Basic Salary')).toEqual(['758.06', '758.06', 'No', '', '5000.00', '5758.06']);
    expect(downloaded('TOTAL')?.slice(0, 2)).toEqual(['', '833.87']);
    expect(await post(runId)).toBe(833.87);
    expect(await posted(ann)).toEqual([833.87]);

    // Both changes are carried by the run, so neither can be paid again. March's payslip is as it was.
    const lines = await owner.db.select().from(schema.backPayLine).where(and(eq(schema.backPayLine.runId, runId), eq(schema.backPayLine.payCode, 'BASIC')));
    expect(new Map(lines.map((l) => [l.sourceCompensationId, l.difference]))).toEqual(new Map([[first, '500.00'], [second, '258.06']]));
    expect(await waiting()).toEqual([]);
    await expect(calculate()).rejects.toBeInstanceOf(BackPayNothingToCalculateError);
    expect(await payslips(march)).toEqual(paid);
  });

  it.each([
    // The first alone: 5,500 for the whole month. Then the second adds what is left.
    { name: 'the first', ticked: 0, now: 500, later: 258.06 },
    // The second alone: 5,000 for 15 days and 6,000 for 16, which is 5,516.13. Then the first adds what is left.
    { name: 'the second', ticked: 1, now: 516.13, later: 241.93 },
  ])('pays only $name change when HR ticks only that one, and the other one later, 758.06 in all', async ({ ticked, now, later }) => {
    const ann = await hire();
    await runAndClose(MARCH);
    const changes = [await change(ann, 5500, `${MARCH}-01`), await change(ann, 6000, `${MARCH}-16`)];

    const one = await calculate([changes[ticked]]);
    expect([one.total, one.detail.total]).toEqual([now, now]);
    // The change left out is still waiting.
    expect(await waiting()).toEqual([changes[1 - ticked]]);
    expect(await post(one.runId)).toBe(now);

    const other = await calculate();
    expect([other.total, other.detail.total]).toEqual([later, later]);
    // What was paid so far is the payslip and the first back pay.
    expect(other.row(ann, 'BASIC')?.byPeriod[MARCH]).toMatchObject({ old: 5000 + now, new: 5758.06, diff: later });
    expect(await post(other.runId)).toBe(later);
    expect((await posted(ann)).sort()).toEqual([now, later].sort());
    expect(await waiting()).toEqual([]);
  });

  it('pays a change corrected on the same date once', async () => {
    const ann = await hire();
    await runAndClose(MARCH);
    await change(ann, 5500, `${MARCH}-01`);
    await change(ann, 6000, `${MARCH}-01`);
    const { total, row } = await calculate();
    expect([total, row(ann, 'BASIC')?.byPeriod[MARCH].diff]).toEqual([1000, 1000]);
    expect(await waiting()).toEqual([]);
  });

  it('pays two changes that start in different paid months once in the month both reach', async () => {
    const ann = await hire();
    await runAndClose(FEBRUARY);
    await runAndClose(MARCH);
    await change(ann, 5500, `${FEBRUARY}-01`);
    await change(ann, 6000, `${MARCH}-01`);
    const { runId, total, row } = await calculate();
    // February at 5,500 and March at 6,000.
    expect(row(ann, 'BASIC')?.byPeriod).toMatchObject({ [FEBRUARY]: { diff: 500 }, [MARCH]: { old: 5000, new: 6000, diff: 1000 } });
    expect(total).toBe(1500);
    expect(await post(runId)).toBe(1500);
  });

  it('takes off what an earlier back pay paid when another change for that month is keyed later', async () => {
    const ann = await hire();
    await give(ann, await item('DUTY', { kind: 'percent_of', base: 'basic', pct: 10 }));
    await give(ann, await item('UNION', { kind: 'percent_of', base: 'basic', pct: 2 }, { kind: 'deduction' }));
    await runAndClose(MARCH);
    await change(ann, 5500, `${MARCH}-01`);
    const first = await calculate();
    // Basic +500, 10% +50, and a 2% deduction that takes 10 more.
    expect(await post(first.runId)).toBe(540);

    await change(ann, 6000, `${MARCH}-16`);
    const { runId, total, row } = await calculate();
    expect(row(ann, 'BASIC')?.byPeriod[MARCH]).toMatchObject({ old: 5500, new: 5758.06, diff: 258.06 });
    expect(row(ann, 'DUTY')?.byPeriod[MARCH]).toMatchObject({ old: 550, new: 575.81, diff: 25.81 });
    // 2% of 5,758.06 is 115.16, and 110 was taken so far.
    expect(row(ann, 'UNION')?.byPeriod[MARCH]).toMatchObject({ old: 110, new: 115.16, diff: -5.16 });
    expect(total).toBe(278.71);
    expect(await post(runId)).toBe(278.71);
  });

  it('takes back what an earlier back pay paid when the salary is put back', async () => {
    const ann = await hire();
    await runAndClose(MARCH);
    await change(ann, 5500, `${MARCH}-01`);
    expect(await post((await calculate()).runId)).toBe(500);
    await change(ann, 5000, `${MARCH}-01`);
    const { runId } = await calculate();
    expect(await post(runId)).toBe(-500);
    expect((await posted(ann)).sort()).toEqual([-500, 500].sort());
  });

  it('pays the first change in full again after its own back pay is cancelled, and not the second with it', async () => {
    const ann = await hire();
    await runAndClose(MARCH);
    const first = await change(ann, 5500, `${MARCH}-01`);
    const cancelled = await calculate();
    await change(ann, 6000, `${MARCH}-16`);
    const second = await calculate();
    expect(second.total).toBe(258.06);
    await cancelBackPayRun(ctx, { runId: cancelled.runId });
    expect(await waiting()).toEqual([first]);
    const again = await calculate();
    // 5,758.06 less the payslip's 5,000 and the 258.06 that still stands.
    expect(again.total).toBe(500);
  });

  it('works a saved formula out once for two changes', async () => {
    await savePayFormula(ctx, { formulaId: 'SKILL_RATE', description: 'Fictional SKILL_RATE', method: 'write', source: 'Return {#Basic} * 0.1' });
    const ann = await hire();
    await give(ann, await item('SKILL', { kind: 'formula_builder', formulaId: 'SKILL_RATE', dependencies: [] }));
    await runAndClose(MARCH);
    await change(ann, 5500, `${MARCH}-01`);
    await change(ann, 6000, `${MARCH}-16`);
    const { total, row } = await calculate();
    expect(row(ann, 'SKILL')?.byPeriod[MARCH]).toMatchObject({ old: 500, new: 575.81, diff: 75.81, needsReview: false });
    expect(total).toBe(833.87);
  });

  it('lists a month that cannot be worked out once, and keeps both changes behind the guard', async () => {
    const ann = await hire();
    const [unpaid] = await owner.db.insert(schema.leaveType)
      .values({ tenantId: base.tenantId, code: 'UNPAID_ARREARS', name: 'Unpaid Leave', paid: false }).returning({ id: schema.leaveType.id });
    await owner.db.insert(schema.leaveRequest).values({
      tenantId: base.tenantId, employmentId: ann, leaveTypeId: unpaid.id, startDate: `${MARCH}-10`, endDate: `${MARCH}-10`, days: '1', status: 'approved',
    });
    await runAndClose(MARCH);
    await change(ann, 5500, `${MARCH}-01`);
    await change(ann, 6000, `${MARCH}-16`);
    const { detail } = await calculate();
    expect(detail.rows).toHaveLength(1);
    expect(detail.rows[0]).toMatchObject({ payCode: 'UNPAID', needsReview: true, reviewReason: 'unpaidLeaveInPeriod' });
    expect([detail.total, detail.run.needsReviewCount]).toEqual([0, 1]);
    expect(await waiting()).toEqual([]);
  });

  describe('an item worked out from hours', () => {
    const HOURS = { op: '*', operand: { ref: 'hours' } } as const;
    const per208 = { op: '/', operand: { ref: 'number', value: 208 } } as const;
    /** Ten hours of attendance in March. */
    const tenHours = (employmentId: string) => owner.db.insert(schema.attendance).values({
      tenantId: base.tenantId, employmentId, attendanceDate: `${MARCH}-10`, status: 'present', dayType: 'workday', workedMinutes: 600, otMinutes: 0,
    });

    it('is listed for review with what the payslip paid when it also reads the salary', async () => {
      const ann = await hire();
      await give(ann, await item('HOURLY_X', { kind: 'formula', start: { ref: 'basic' }, terms: [per208, HOURS] }));
      // Half of it follows it, and so does an item worked out from the Overtime ORP.
      await give(ann, await item('HOURLY_HALF', { kind: 'percent_of', base: 'component', componentCode: 'HOURLY_X', pct: 50 }));
      await give(ann, await item('HOURLY_ORP', { kind: 'formula', start: { ref: 'overtime_orp' }, terms: [per208, HOURS] }));
      // 0.2% of the salary for each hour, and RM 7 that reads neither: the payslip paid both parts.
      await give(ann, await item('MIXED', { kind: 'formula', start: { ref: 'basic' }, terms: [{ op: '*', operand: { ref: 'number', value: 0.002 } }, HOURS, { op: '+', operand: { ref: 'number', value: 7 } }] }));
      await tenHours(ann);
      const march = await runAndClose(MARCH);
      // 5,000 / 208 x 10 = 240.38, half of it 120.19, and 5,000 x 0.002 x 10 + 7 = 107.
      const paid = { HOURLY_X: 240.38, HOURLY_HALF: 120.19, HOURLY_ORP: 240.38, MIXED: 107 };
      for (const [code, amount] of Object.entries(paid)) expect(await paidLine(march, ann, code), code).toBe(amount);
      await change(ann, 6000, `${MARCH}-01`);

      const { runId, total, detail, row } = await calculate();
      for (const [code, amount] of Object.entries(paid)) {
        expect(row(ann, code), code).toMatchObject({ needsReview: true, reviewReason: 'hoursNotStored', hasFigure: false });
        expect(row(ann, code)?.byPeriod[MARCH], code).toMatchObject({ old: amount, new: null, diff: 0 });
      }
      expect([total, detail.total, detail.run.needsReviewCount]).toEqual([1000, 1000, 4]);
      const html = await shownPage(runId);
      expect(cellsOf(html, 'Fictional HOURLY_X').slice(1)).toEqual([`Fictional HOURLY_X ${messages.payroll.backPay.review.hoursNotStored}`, 'Needs your figure', '—']);
      expect((await sheet(runId))('Fictional HOURLY_X')).toEqual(['', '', 'Yes', 'hoursNotStored', '240.38', '']);
      expect(await post(runId)).toBe(1000);
    });

    it('is not listed when its rule does not read the salary', async () => {
      const ann = await hire();
      await give(ann, await item('SHIFT', { kind: 'per_hour', rate: 8 }));
      await give(ann, await item('SHIFT_HALF', { kind: 'percent_of', base: 'component', componentCode: 'SHIFT', pct: 50 }));
      await give(ann, await item('SHIFT_PLUS', { kind: 'formula', start: { ref: 'hours' }, terms: [{ op: '*', operand: { ref: 'number', value: 3 } }] }));
      await tenHours(ann);
      const march = await runAndClose(MARCH);
      expect([await paidLine(march, ann, 'SHIFT'), await paidLine(march, ann, 'SHIFT_HALF'), await paidLine(march, ann, 'SHIFT_PLUS')]).toEqual([80, 40, 30]);
      await change(ann, 6000, `${MARCH}-01`);
      const { total, detail } = await calculate();
      expect([total, detail.rows.map((r) => r.payCode)]).toEqual([1000, ['BASIC']]);
    });

    it('is not listed for a month without hours, where the payslip paid nothing for it', async () => {
      const ann = await hire();
      await give(ann, await item('HOURLY_X', { kind: 'formula', start: { ref: 'basic' }, terms: [per208, HOURS] }));
      // This one starts to pay above 5,500, so the payslip's nothing does not show that there were no hours.
      await give(ann, await item('ABOVE', { kind: 'formula', start: { ref: 'basic' }, terms: [{ op: '-', operand: { ref: 'number', value: 5500 } }, HOURS] }));
      const march = await runAndClose(MARCH);
      expect([await paidLine(march, ann, 'HOURLY_X'), await paidLine(march, ann, 'ABOVE')]).toEqual([undefined, undefined]);
      await change(ann, 6000, `${MARCH}-01`);
      const { detail, row } = await calculate();
      expect(detail.rows.map((r) => r.payCode)).toEqual(['ABOVE', 'BASIC']);
      expect(row(ann, 'ABOVE')).toMatchObject({ needsReview: true, reviewReason: 'hoursNotStored' });
    });
  });
});
