/**
 * ADR 0181 — read budgets of the three server actions behind Profile > Leave > Benefit Effective (board 7ee0135e revision 3), of
 * what the card reads with the page (52307561 revision 2), and the statements this item adds to the engines that ask for a benefit
 * date. Real service, real database; only the signed-in
 * session and Next's request plumbing are stubbed. No budget depends on how many employees the company has.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const edge = vi.hoisted(() => ({ session: null as unknown }));
vi.mock('../lib/authz', () => ({ requireAdmin: async () => edge.session }));
vi.mock('next/navigation', () => ({ unstable_rethrow: () => undefined, redirect: () => { throw new Error('NEXT_REDIRECT'); } }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const messages = (await import('../messages/en.json')).default;
  return { getTranslations: async (namespace?: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never }), getLocale: async () => 'en' };
});
vi.mock('../lib/hr-date', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/hr-date')>();
  return { ...real, todayInKualaLumpur: (at?: Date) => (at ? real.todayInKualaLumpur(at) : '2026-12-01') };
});

import '../core/movement';
import { readLeaveBenefitDateHistoryAction, previewLeaveBenefitDateAction, saveLeaveBenefitDateAction } from '../app/admin/personnel/[employmentId]/leave-benefit-date-actions';
import { accrueEarnedLeave, openLeaveYear } from '../core/leave';
import { leaveBenefitDateInUse } from '../core/leave-benefit-date';
import { closeAll, migrateTestDb, resetDb } from './harness';
import { BENEFIT_ON, REASON, aina, promoted, seedWorld, tick, type World } from './helpers/leave-benefit-date-fixture';
import { observeStatements } from './helpers/statement-observer';

/** Budgets only go down; raising one needs an ADR note. */
const BUDGET = {
  preview: { transactions: 1, statements: 24 },
  save: { transactions: 1, statements: 55 },
  untick: { transactions: 1, statements: 53 },
  history: { transactions: 2, statements: 22 },
  /** With the profile page: the identity, the time limit, the employment, the row and the movement projection's four reads. */
  opening: { transactions: 1, statements: 10 },
};

let w: World;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); w = await seedWorld(); edge.session = w.ctx; });
afterAll(closeAll);

const counted = async <T extends { status: string }>(expected: string, work: () => Promise<T>) => {
  const { result, statements, transactions } = await observeStatements(work);
  expect(result, JSON.stringify(result)).toMatchObject({ status: expected });
  return { result, cost: { transactions, statements: statements.length } };
};

/** The page opened, a date shown, saved, unticked, and View history opened. */
async function visit(code: string) {
  const employmentId = await aina(w, code);
  const first = await observeStatements(() => leaveBenefitDateInUse(w.ctx, employmentId));
  expect(first.result).toEqual({ inUse: null, gradeStartedOn: '2026-07-01', unavailable: null });
  const preview = await counted('ok', () => previewLeaveBenefitDateAction({ employmentId, benefitOn: BENEFIT_ON }));
  if (preview.result.status !== 'ok') throw new Error('no preview');
  const { set } = preview.result.preview;
  const save = await counted('saved', () => saveLeaveBenefitDateAction({ employmentId, ticked: true, benefitOn: BENEFIT_ON, reason: REASON, fingerprint: set!.fingerprint, confirmBelowZero: false }));
  const open = await previewLeaveBenefitDateAction({ employmentId });
  if (open.status !== 'ok') throw new Error('no preview');
  const untick = await counted('saved', () => saveLeaveBenefitDateAction({ employmentId, ticked: false, benefitOn: BENEFIT_ON, reason: REASON, fingerprint: open.preview.clear!.fingerprint, confirmBelowZero: false }));
  const history = await counted('ok', () => readLeaveBenefitDateHistoryAction(employmentId));
  return { preview: preview.cost, save: save.cost, untick: untick.cost, history: history.cost, opening: { transactions: first.transactions, statements: first.statements.length } };
}

describe('7ee0135e r3 · read budgets (ADR 0181)', () => {
  it('the first read, the preview, both saves and View history stay inside their budgets, whatever the number of employees', async () => {
    // The first call of a process also fills caches that belong to nobody's page.
    await visit('BUDGET-0');
    const alone = await visit('BUDGET-1');
    for (let i = 0; i < 6; i++) await tick(w, await promoted(w, `OTHER-${i}`));
    const among = await visit('BUDGET-2');
    console.log('READ_BUDGET_7EE0135E_R3 ' + JSON.stringify({ alone, among }));
    expect(among).toEqual(alone);
    for (const part of ['opening', 'preview', 'save', 'untick', 'history'] as const) {
      expect(alone[part].statements, part).toBeGreaterThan(0);
      expect(alone[part].statements, part).toBeLessThanOrEqual(BUDGET[part].statements);
      expect(alone[part].transactions, part).toBeLessThanOrEqual(BUDGET[part].transactions);
    }
  });

  it('the yearly and the daily run read the dates of their whole batch in one statement', async () => {
    const people: string[] = [];
    for (let i = 0; i < 4; i++) people.push(await promoted(w, `RUN-${i}`));
    const reads = async (work: () => Promise<unknown>) => (await observeStatements(work)).statements.filter((s) => /from "employment_leave_benefit_date"/.test(s.sql)).length;
    const year = await reads(() => openLeaveYear(w.ctx, { year: 2026, employmentIds: people.slice(0, 1) }));
    expect(year).toBeGreaterThan(0);
    expect(await reads(() => openLeaveYear(w.ctx, { year: 2027, employmentIds: people }))).toBe(year);
    const day = await reads(() => accrueEarnedLeave(w.ctx, { asOf: '2026-12-01', employmentIds: people.slice(0, 1) }));
    expect(await reads(() => accrueEarnedLeave(w.ctx, { asOf: '2026-12-01', employmentIds: people }))).toBe(day);
  });
});
