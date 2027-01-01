/**
 * Back Pay and pay items worked out by a saved Pay Formula Builder formula.
 *
 * THE FAULT. Back Pay resolved the month's pay items twice (old salary, new salary) without the formula source the
 * payroll run gives the same evaluator, so the first employee with such an item threw. Nothing caught it: the whole
 * calculation stopped, for every employee, and HR saw "Something went wrong. Please try again."
 *
 * THE RULE NOW. The item is calculated from the sources of the paid month, and only when the calculation at the OLD
 * salary gives back what that payroll run saved: the same formula revision, the same values read, the same amount.
 * Otherwise the item is listed for review with a reason and no amount. Everything else is still calculated.
 *
 * Every month here is a real payroll run, closed before the salary change is keyed. The expected figures are worked
 * out by hand from the salaries and the formula text, never read back from the code under test.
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
import { calculateBackPayAction } from '../app/payroll/back-pay/actions';
import { GET as exportBackPay } from '../app/payroll/back-pay/export/route';
import BackPayPage from '../app/payroll/back-pay/page';
import { approveAndPostBackPay, backPayRunDetail, calculateBackPay, listBackPayRuns, cancelBackPayRun } from '../core/back-pay';
import { setCompensation } from '../core/comp';
import { hireEmployee } from '../core/org';
import { seedPayComponentCatalog, setEmploymentPayComponent, upsertPayComponent, type PayComponentInput } from '../core/pay-components';
import { savePayFormula } from '../core/pay-formula';
import { closeBatch, createBatch, generatePayslips } from '../core/payroll';
import { createIndividualTxnsBulk } from '../core/payroll-individual-txn';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';
import { resolveServerTree } from './helpers/server-tree';
import { observeStatements } from './helpers/statement-observer';

const FEBRUARY = '2026-02', MARCH = '2026-03', APRIL = '2026-04';

describe('Back Pay with a pay item worked out by a saved formula', () => {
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

  async function hire(fullName: string, basicSalary: number, hiredOn = '2026-01-01') {
    const e = await hireEmployee(ctx, {
      person: { fullName, primaryEmail: `${randomUUID()}@back-pay-formula.test` },
      companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn,
    });
    await setCompensation(ctx, { employmentId: e.employmentId, basicSalary, monthlyAllowance: 0, effectiveFrom: hiredOn });
    icSeq += 1;
    await setStatutoryProfileMY(ctx, { personId: e.personId, icNumber: `9001010${String(icSeq).padStart(5, '0')}` });
    return e.employmentId;
  }
  /** A pay item. Outside every statutory base and not prorated unless a test says so: only its own amount matters here. */
  const item = async (code: string, rule: PayComponentInput['rule'], over: Partial<PayComponentInput> = {}) =>
    (await upsertPayComponent(ctx, {
      code, name: `Fictional ${code}`, label: `Fictional ${code}`, kind: 'allowance', includedInEpf: false, includedInSocsoEis: false,
      includedInPcb: false, includedInHrdfBase: false, isNonPayable: false, prorates: false, roundingMethod: 'none', rule, ...over,
    })).id;
  const saveFormula = (formulaId: string, source: string, previous?: { id: string; revisionId: string }) =>
    savePayFormula(ctx, { formulaId, description: `Fictional ${formulaId}`, method: 'write', source, ...(previous ? { id: previous.id, expectedRevisionId: previous.revisionId } : {}) });
  const byFormula = (formulaId: string) => ({ kind: 'formula_builder' as const, formulaId, dependencies: [] });
  const give = (employmentId: string, componentId: string, amount = 0, effectiveFrom = '2026-01-01') =>
    setEmploymentPayComponent(ctx, { employmentId, componentId, amount, effectiveFrom, allowZeroAmount: true });
  async function runAndClose(period: string, payrollCycleId?: string) {
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: period, payrollCycleId });
    await generatePayslips(ctx, { batchId });
    await closeBatch(ctx, { batchId });
    return batchId;
  }
  const payslips = (batchId: string) => owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId)).orderBy(schema.payslip.id);
  const paidLine = async (batchId: string, employmentId: string, code: string) => {
    const [slip] = await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId)));
    return (slip.statutory as { componentLines: { code: string; amount: number }[] }).componentLines.find((l) => l.code === code)?.amount;
  };
  const raise = (employmentId: string, basicSalary: number, effectiveFrom = `${MARCH}-01`) =>
    setCompensation(ctx, { employmentId, basicSalary, effectiveFrom });
  async function calculate() {
    const { runId, total } = await calculateBackPay(ctx, { companyId: base.companyId, targetPayPeriod: APRIL });
    const detail = (await backPayRunDetail(ctx, runId))!;
    return { runId, total, detail, row: (employmentId: string, code: string) => detail.rows.find((r) => r.employmentId === employmentId && r.payCode === code) };
  }

  /** One pay item's row on the Back Pay page: the Pay Item, a cell for each month, then the total. */
  async function shownRow(runId: string, payItemName: string) {
    const page = await resolveServerTree(await BackPayPage({ searchParams: Promise.resolve({ company: base.companyId, run: runId }) }));
    const html = renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: 'en', messages, timeZone: 'Asia/Kuala_Lumpur' } as never, page));
    const row = html.split('<tr').find((r) => r.includes(payItemName)) ?? '';
    return [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].slice(1).map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim());
  }
  /** The same row in the downloaded sheet: each month, Total, Needs Review, Reason, Original and Reworked. */
  async function exportedRow(runId: string, payItemName: string) {
    const sheet = await (await exportBackPay(new Request(`http://localhost/payroll/back-pay/export?run=${runId}&format=csv`))).text();
    return (sheet.split(/\r?\n/).find((l) => l.includes(payItemName)) ?? '').replaceAll('"', '').split(',').slice(3);
  }

  it('calculates the item at the old and the new salary, for everybody in the run, and leaves the paid month alone', async () => {
    await saveFormula('SKILL_RATE', 'Return {#Basic} * 0.1');
    const skill = await item('SKILL', byFormula('SKILL_RATE'));
    const half = await item('SKILL_HALF', { kind: 'percent_of', base: 'component', componentCode: 'SKILL', pct: 50 });
    const ann = await hire('Fictional Formula Ann', 5000), carl = await hire('Fictional Plain Carl', 4000);
    await give(ann, skill);
    await give(ann, half);
    const march = await runAndClose(MARCH);
    expect(await paidLine(march, ann, 'SKILL')).toBe(500);
    const paid = await payslips(march), evidence = await owner.db.select().from(schema.payFormulaEvaluation);
    await raise(ann, 6000);
    await raise(carl, 4400);

    const { runId, total, detail, row } = await calculate();
    expect(row(ann, 'BASIC')?.byPeriod[MARCH]).toMatchObject({ old: 5000, new: 6000, diff: 1000 });
    expect(row(ann, 'SKILL')).toMatchObject({ needsReview: false, reviewReason: null });
    expect(row(ann, 'SKILL')?.byPeriod[MARCH]).toMatchObject({ old: 500, new: 600, diff: 100 });
    // Half of the formula item follows it, as it does in the payroll run.
    expect(row(ann, 'SKILL_HALF')?.byPeriod[MARCH]).toMatchObject({ old: 250, new: 300, diff: 50 });
    expect(row(carl, 'BASIC')?.byPeriod[MARCH]).toMatchObject({ old: 4000, new: 4400, diff: 400 });
    expect([total, detail.total, detail.run.needsReviewCount]).toEqual([1550, 1550, 0]);
    expect((await approveAndPostBackPay(ctx, { runId })).total).toBe(1550);

    // The closed payslips are untouched, and back pay writes no payroll calculation evidence of its own.
    expect(await payslips(march)).toEqual(paid);
    expect(await owner.db.select().from(schema.payFormulaEvaluation)).toEqual(evidence);
  });

  it('opens the calculated run on the Back Pay page instead of "Something went wrong"', async () => {
    await saveFormula('SKILL_RATE', 'Return {#Basic} * 0.1');
    const ann = await hire('Fictional Formula Ann', 5000);
    await give(ann, await item('SKILL', byFormula('SKILL_RATE')));
    await runAndClose(MARCH);
    await raise(ann, 6000);

    const form = new FormData();
    form.set('companyId', base.companyId);
    form.set('targetPayPeriod', APRIL);
    const shown = await calculateBackPayAction(form).then(() => 'no redirect', (e: { url?: string }) => e.url ?? String(e));
    const [run] = await owner.db.select({ id: schema.backPayRun.id }).from(schema.backPayRun);
    expect(shown).toBe(`/payroll/back-pay?company=${base.companyId}&run=${run?.id}`);
  });

  it('prorates the item for a joiner by the days that month paid', async () => {
    await saveFormula('SKILL_RATE', 'Return {#Basic} * 0.1');
    const skill = await item('SKILL', byFormula('SKILL_RATE'), { prorates: true });
    const joan = await hire('Fictional Joiner Joan', 5000, `${MARCH}-10`);
    await give(joan, skill, 0, `${MARCH}-10`);
    const march = await runAndClose(MARCH);
    // 22 of 31 days: 500 × 22 / 31 = 354.838…, and 600 × 22 / 31 = 425.806…; the item is on Exact, which cuts after two decimals.
    expect(await paidLine(march, joan, 'SKILL')).toBe(354.83);
    await raise(joan, 6000, `${MARCH}-10`);

    const { row } = await calculate();
    expect(row(joan, 'SKILL')).toMatchObject({ needsReview: false });
    expect(row(joan, 'SKILL')?.byPeriod[MARCH]).toMatchObject({ old: 354.83, new: 425.8, diff: 70.97 });
  });

  it('prorates the item by its own days when it started in the middle of the month', async () => {
    await saveFormula('SKILL_RATE', 'Return {#Basic} * 0.1');
    const skill = await item('SKILL', byFormula('SKILL_RATE'), { prorates: true });
    const ann = await hire('Fictional Formula Ann', 5000);
    await give(ann, skill, 0, `${MARCH}-10`);
    const march = await runAndClose(MARCH);
    // Basic Salary is paid in full; the item for its own 22 of 31 days.
    expect(await paidLine(march, ann, 'SKILL')).toBe(354.83);
    await raise(ann, 6000);

    const { row, total } = await calculate();
    expect(row(ann, 'SKILL')?.byPeriod[MARCH]).toMatchObject({ old: 354.83, new: 425.8, diff: 70.97 });
    expect(total).toBe(1070.97);
  });

  /** 80728604 — the month as a payroll before the single rounding saved it: the same calculation, another sen or ringgit. */
  async function savedAs(batchId: string, code: string, from: string, to: string) {
    await owner.client.begin(async (sql) => {
      await sql`set local session_replication_role = replica`;
      const changed = await sql`update pay_formula_evaluation set amount = ${to} where batch_id = ${batchId}::uuid and component_code = ${code} and amount = ${from} returning id`;
      expect(changed).toHaveLength(1);
      await sql`update payslip set statutory = jsonb_set(statutory, '{componentLines}', (select jsonb_agg(case when l->>'code' = ${code} then jsonb_set(l, '{amount}', to_jsonb(${to}::numeric)) else l end order by n)
        from jsonb_array_elements(statutory->'componentLines') with ordinality as x(l, n))) where batch_id = ${batchId}::uuid`;
    });
  }

  it.each([
    // [Rounding, what the run pays now, what a run before the single rounding saved, the new salary's amount]
    ['none', 354.83, '354.84', 425.8],
    // 500.4996 was rounded to 500.50 first, and from there to 501.
    ['nearest', 500, '501', 600],
  ] as const)('80728604 — on %s, reads back a month whose amount was rounded twice, and refuses an amount it cannot explain', async (roundingMethod, now, earlier, raised) => {
    const exact = roundingMethod === 'none';
    await saveFormula('SKILL_RATE', exact ? 'Return {#Basic} * 0.1' : 'Return {#Basic} * 0.1 + 0.4996');
    const skill = await item('SKILL', byFormula('SKILL_RATE'), { prorates: exact, roundingMethod });
    const from = exact ? `${MARCH}-10` : '2026-01-01';
    const ann = await hire('Fictional Formula Ann', 5000, from);
    await give(ann, skill, 0, from);
    const march = await runAndClose(MARCH);
    expect(await paidLine(march, ann, 'SKILL')).toBe(now);
    await savedAs(march, 'SKILL', String(now), earlier);
    expect(await paidLine(march, ann, 'SKILL')).toBe(Number(earlier));
    await raise(ann, 6000, exact ? from : `${MARCH}-01`);

    // Both amounts are worked out the way payroll does now, so the difference is the salary change and nothing else.
    const { row, runId } = await calculate();
    expect(row(ann, 'SKILL')).toMatchObject({ needsReview: false, reviewReason: null });
    expect(row(ann, 'SKILL')?.byPeriod[MARCH]).toMatchObject({ old: now, new: raised });

    // Ten sen away is not the same calculation: no amount is claimed.
    await cancelBackPayRun(ctx, { runId });
    await savedAs(march, 'SKILL', earlier, (Number(earlier) + 0.1).toFixed(2));
    expect((await calculate()).row(ann, 'SKILL')).toMatchObject({ needsReview: true, reviewReason: 'formulaNotReadBack' });
  });

  it('counts a one-off entry and an ORP total in the formula as that month did', async () => {
    const tips = await item('TIPS', { kind: 'fixed' });
    const meal = await item('MEAL', { kind: 'fixed' }, { orpUnpaidLeave: true });
    await saveFormula('WITH_TIPS', 'Return {#Basic} * 0.1 + {#PayItemInput}("TIPS")');
    await saveFormula('FROM_ORP', 'Return {#UnpaidLeaveORP} * 0.1');
    const ann = await hire('Fictional Formula Ann', 5000);
    await give(ann, meal, 300);
    await give(ann, await item('BONUSX', byFormula('WITH_TIPS')));
    await give(ann, await item('ORPX', byFormula('FROM_ORP')));
    await createIndividualTxnsBulk(ctx, { companyId: base.companyId, payPeriod: MARCH, employmentIds: [ann],
      rows: [{ kind: 'earning', componentId: tips, txnDate: `${MARCH}-10`, amount: 50 }] });
    const march = await runAndClose(MARCH);
    // 5,000 × 10% + 50 = 550, and (5,000 + 300) × 10% = 530.
    expect([await paidLine(march, ann, 'BONUSX'), await paidLine(march, ann, 'ORPX')]).toEqual([550, 530]);
    await raise(ann, 6000);

    const { row, total } = await calculate();
    expect(row(ann, 'BONUSX')?.byPeriod[MARCH]).toMatchObject({ old: 550, new: 650, diff: 100 });
    expect(row(ann, 'ORPX')?.byPeriod[MARCH]).toMatchObject({ old: 530, new: 630, diff: 100 });
    // The one-off itself and the fixed allowance do not follow the salary.
    expect([row(ann, 'TIPS'), row(ann, 'MEAL'), total]).toEqual([undefined, undefined, 1200]);
  });

  it('lists the item for review when its formula changed after the month was paid, and still calculates the rest', async () => {
    const first = await saveFormula('SKILL_RATE', 'Return {#Basic} * 0.1');
    const skill = await item('SKILL', byFormula('SKILL_RATE'));
    const half = await item('SKILL_HALF', { kind: 'percent_of', base: 'component', componentCode: 'SKILL', pct: 50 });
    const duty = await item('DUTY', { kind: 'percent_of', base: 'basic', pct: 2 });
    const ann = await hire('Fictional Formula Ann', 5000), carl = await hire('Fictional Plain Carl', 4000);
    await give(ann, skill);
    await give(ann, half);
    await give(ann, duty);
    await runAndClose(MARCH);
    await saveFormula('SKILL_RATE', 'Return {#Basic} * 0.2', first);
    await raise(ann, 6000);
    await raise(carl, 4400);

    const { runId, total, detail, row } = await calculate();
    // What the payslip paid is shown; no reworked amount and no difference is claimed.
    expect(row(ann, 'SKILL')).toMatchObject({ needsReview: true, reviewReason: 'formulaNotReadBack', total: 0 });
    expect(row(ann, 'SKILL')?.byPeriod[MARCH]).toMatchObject({ old: 500, new: null, diff: 0 });
    // So does an item worked out from it.
    expect(row(ann, 'SKILL_HALF')).toMatchObject({ needsReview: true, reviewReason: 'formulaNotReadBack' });
    expect(row(ann, 'SKILL_HALF')?.byPeriod[MARCH]).toMatchObject({ old: 250, new: null, diff: 0 });
    // Basic Salary +1,000 and 2% duty +20 for Ann, +400 for Carl.
    expect(row(ann, 'BASIC')?.byPeriod[MARCH].diff).toBe(1000);
    expect(row(ann, 'DUTY')?.byPeriod[MARCH].diff).toBe(20);
    expect(row(carl, 'BASIC')?.byPeriod[MARCH].diff).toBe(400);
    expect([total, detail.total, detail.run.needsReviewCount]).toEqual([1420, 1420, 2]);
    expect((await approveAndPostBackPay(ctx, { runId })).total).toBe(1420);
  });

  it('lists the item for review when the month was paid before it had a formula', async () => {
    const skill = await item('SKILL', { kind: 'fixed' });
    const ann = await hire('Fictional Formula Ann', 5000);
    await give(ann, skill, 300);
    await runAndClose(MARCH);
    await saveFormula('SKILL_RATE', 'Return {#Basic} * 0.1');
    await item('SKILL', byFormula('SKILL_RATE'));
    await raise(ann, 6000);

    const { row, total } = await calculate();
    expect(row(ann, 'SKILL')).toMatchObject({ needsReview: true, reviewReason: 'formulaNotReadBack' });
    expect(row(ann, 'SKILL')?.byPeriod[MARCH]).toMatchObject({ old: 300, new: null, diff: 0 });
    expect(total).toBe(1000);
  });

  it('lists the item for review when an amount the formula read was corrected after the month was processed', async () => {
    const site = await item('SITE', { kind: 'fixed' });
    await saveFormula('WITH_SITE', 'Return {#Basic} * 0.1 + {#PayItemInput}("SITE")');
    const ann = await hire('Fictional Formula Ann', 5000);
    await give(ann, site, 200);
    await give(ann, await item('SITEX', byFormula('WITH_SITE')));
    // Processed and not yet closed: a closed month refuses the correction below, and Back Pay covers both.
    const { batchId: march } = await createBatch(ctx, { companyId: base.companyId, payPeriod: MARCH });
    await generatePayslips(ctx, { batchId: march });
    expect(await paidLine(march, ann, 'SITEX')).toBe(700);
    await give(ann, site, 300);
    await raise(ann, 6000);

    const { row, total } = await calculate();
    // March's payslip was worked out with 200, so neither 6,000 × 10% + 300 nor a mix of the two amounts is offered.
    expect(row(ann, 'SITEX')).toMatchObject({ needsReview: true, reviewReason: 'formulaNotReadBack' });
    expect(row(ann, 'SITEX')?.byPeriod[MARCH]).toMatchObject({ old: 700, new: null, diff: 0 });
    expect(total).toBe(1000);
  });

  it('lists the item for review when the new salary makes the formula read a figure that month never read', async () => {
    const site = await item('SITE', { kind: 'fixed' });
    await saveFormula('BY_LEVEL', 'If {#Basic} > 5500 Then\n Return {#PayItemInput}("SITE") * 4\nElse\n Return {#Basic} * 0.1\nEnd If');
    const ann = await hire('Fictional Formula Ann', 5000);
    await give(ann, site, 200);
    await give(ann, await item('LEVEL', byFormula('BY_LEVEL')));
    await runAndClose(MARCH);
    await raise(ann, 6000);

    const { row, total } = await calculate();
    expect(row(ann, 'LEVEL')).toMatchObject({ needsReview: true, reviewReason: 'formulaNotReadBack' });
    expect(total).toBe(1000);
  });

  it('lists the item for review when its formula reads a month whose own salary changes in the same back pay', async () => {
    const [cycle] = await owner.db.insert(schema.payrollCycle)
      .values({ tenantId: base.tenantId, companyId: base.companyId, name: 'Fictional Regular', code: 'REG', runType: 'regular' }).returning();
    const ann = await hire('Fictional Formula Ann', 5000), bea = await hire('Fictional Formula Bea', 5000);
    await runAndClose(FEBRUARY, cycle.id);
    await saveFormula('FROM_LAST', `Return {#Basic} * 0.1 + {#AnotherPayItems}("BASIC", "${FEBRUARY}", "REG", "1") * 0.01`);
    const last = await item('LAST', byFormula('FROM_LAST'));
    for (const e of [ann, bea]) await give(e, last, 0, `${MARCH}-01`);
    const march = await runAndClose(MARCH, cycle.id);
    expect([await paidLine(march, ann, 'LAST'), await paidLine(march, bea, 'LAST')]).toEqual([550, 550]);
    await raise(ann, 6000, `${FEBRUARY}-01`);
    await raise(bea, 6000, `${MARCH}-01`);

    const { row, total } = await calculate();
    // February's payslip says 5,000 and is never rewritten, but Ann's February salary is now 6,000.
    expect(row(ann, 'LAST')).toMatchObject({ needsReview: true, reviewReason: 'formulaNotReadBack' });
    expect(row(ann, 'LAST')?.byPeriod[MARCH]).toMatchObject({ old: 550, new: null, diff: 0 });
    // Bea's February did not change: 6,000 × 10% + 5,000 × 1% = 650.
    expect(row(bea, 'LAST')?.byPeriod[MARCH]).toMatchObject({ old: 550, new: 650, diff: 100 });
    expect(total).toBe(3100);
  });

  it('calculates a formula item that paid nothing that month and earns an amount at the new salary', async () => {
    await saveFormula('ABOVE', 'If {#Basic} > 5500 Then\n Return {#Basic} * 0.05\nElse\n Return 0\nEnd If');
    const ann = await hire('Fictional Formula Ann', 5000);
    await give(ann, await item('ABOVEX', byFormula('ABOVE')));
    const march = await runAndClose(MARCH);
    expect(await paidLine(march, ann, 'ABOVEX')).toBeUndefined();
    await raise(ann, 6000);

    const { row } = await calculate();
    expect(row(ann, 'ABOVEX')?.byPeriod[MARCH]).toMatchObject({ old: 0, new: 300, diff: 300 });
  });

  it('leaves out a formula item that does not follow the salary', async () => {
    await saveFormula('DOUBLE', 'Return {#Input} * 2');
    const ann = await hire('Fictional Formula Ann', 5000);
    await give(ann, await item('DOUBLED', byFormula('DOUBLE')), 40);
    await runAndClose(MARCH);
    await raise(ann, 6000);
    const { row, total } = await calculate();
    expect([row(ann, 'DOUBLED'), total]).toEqual([undefined, 1000]);
  });

  it('shows the total it will post when one month of the item needs review and another does not', async () => {
    const first = await saveFormula('SKILL_RATE', 'Return {#Basic} * 0.1');
    const ann = await hire('Fictional Formula Ann', 5000);
    await give(ann, await item('SKILL', byFormula('SKILL_RATE')));
    await runAndClose(FEBRUARY);
    await saveFormula('SKILL_RATE', 'Return {#Basic} * 0.2', first);
    await runAndClose(MARCH);
    await raise(ann, 6000, `${FEBRUARY}-01`);

    const { runId, total, detail, row } = await calculate();
    const skill = row(ann, 'SKILL')!;
    expect(skill).toMatchObject({ needsReview: true, reviewReason: 'formulaNotReadBack', total: 200 });
    expect(skill.byPeriod[FEBRUARY]).toMatchObject({ old: 500, new: null, diff: 0, needsReview: true });
    expect(skill.byPeriod[MARCH]).toMatchObject({ old: 1000, new: 1200, diff: 200, needsReview: false });
    // Basic Salary +1,000 twice and March's item +200: the page, the list of runs and the posting agree.
    const [listed] = await listBackPayRuns(ctx, { companyIds: [base.companyId] });
    expect([total, detail.total, detail.perEmployee[0].total, listed.total]).toEqual([2200, 2200, 2200, 2200]);
    // On the page and in the downloaded sheet: February asks for a figure, March shows one, and the total is March's.
    const [name, february, march, rowTotal] = await shownRow(runId, 'Fictional SKILL');
    expect(name).toBe(`Fictional SKILL ${messages.payroll.backPay.review.formulaNotReadBack}`);
    expect([february, march, rowTotal]).toEqual(['Needs your figure', '+200.00', '+200.00']);
    expect(await exportedRow(runId, 'Fictional SKILL')).toEqual(['', '200.00', '200.00', 'Yes', 'formulaNotReadBack', '1500.00', '']);
    expect((await approveAndPostBackPay(ctx, { runId })).total).toBe(2200);
  });

  it('reads the sources of a paid month once for both salaries', async () => {
    await saveFormula('SKILL_RATE', 'Return {#Basic} * 0.1');
    const ann = await hire('Fictional Formula Ann', 5000);
    await give(ann, await item('SKILL', byFormula('SKILL_RATE')));
    await runAndClose(MARCH);
    await raise(ann, 6000);
    const { statements } = await observeStatements(() => calculateBackPay(ctx, { companyId: base.companyId, targetPayPeriod: APRIL }));
    console.log(`back pay, one employee, one month, one formula item: ${statements.length} statements`);
    expect(statements.filter((s) => s.sql.includes('select * from app.pay_formula_saved('))).toHaveLength(1);
  });
});
