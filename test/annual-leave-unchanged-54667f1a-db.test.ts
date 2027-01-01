/**
 * Board 54667f1a, part 1: ANNUAL LEAVE IS EXACTLY AS IT WAS. The story of test/helpers/annual-leave-comparison.ts, told by the
 * code of today and compared, step by step, with what the code before this item wrote: every figure, every message a run answers,
 * every ledger row and event, and the number of statements each step sends. A step that differs is printed in full.
 *
 * Board 80f9d462 changes one thing on purpose: a last day recorded AFTER that release. So the story is told twice.
 *  · With every last day recorded before the release it is what the file holds, for everybody, the two leavers included.
 *  · With the last days recorded now the two leavers get less, by the approved plan, and `NOW` states each figure and ledger row of
 *    theirs that moved. Whatever else moves, for them or for anybody, fails the test.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import before from './fixtures/annual-leave-before-54667f1a.json';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { EVENTS, LEDGER, PEOPLE, STORIES, kept, tellStory, type Kept, type Step } from './helpers/annual-leave-comparison';
import { figureOf, movedBetween } from './helpers/annual-leave-moved';

type Story = (typeof STORIES)[number];
const NAMES = PEOPLE.map(([name]) => name);
const LEAVERS = PEOPLE.filter(([, , lastDay]) => lastDay !== null).map(([name]) => name);

let b: Base;
beforeAll(migrateTestDb);
const fresh = async () => {
  vi.useRealTimers();
  await resetDb();
  b = await seedBase();
};
beforeEach(fresh);
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

/** The story with every last day recorded before the release of 80f9d462, as migration 11170 leaves the employees it finds. */
const told = new Map<string, Step[]>();
async function toldBefore(story: Story): Promise<Step[]> {
  const already = told.get(story.name);
  if (already) return already;
  const steps = await tellStory(b, story, () => owner.db.update(schema.employment).set({ endRecordedAt: null }));
  told.set(story.name, steps);
  await fresh();
  return steps;
}

/** When the days of an earning method are received, as Leave Details says it; null: a method HR can no longer choose. */
function receivedUnder(method: string | null | undefined, accrualDay: number | null | undefined) {
  const on = (word: string, day: number | null = null) => ({ on: word, day, next: null });
  switch (method) {
    case 'earned_monthly': return accrualDay === 1 ? on('month_start') : accrualDay === 31 ? on('month_end') : on('month_day', accrualDay);
    case 'earned_daily': return on('day');
    case 'earned_yearly_end': return on('year_end');
    case 'earned_quarterly': case 'earned_yearly': return null;
    default: return on('year_start');
  }
}

describe('Annual Leave before and after other leave types could earn', () => {
  it.each(STORIES)('$name', async (story) => {
    const was = (before as Kept[]).filter(([name]) => name === story.name);
    const steps = await toldBefore(story);
    const now = steps.map((s) => kept(story.name, s));
    // Not an empty comparison: the ledger the story wrote holds days, in both years.
    const ledger = JSON.parse(steps.find((s) => s.step === LEDGER)!.answer) as string[];
    expect(ledger.filter((r) => / on 2026-/.test(r)).length, 'days given in 2026').toBeGreaterThan(4);
    expect(steps.every((s) => s.step === LEDGER || !s.answer.includes('"refused"')), 'no step was refused').toBe(true);
    const different = now.filter((row, i) => JSON.stringify(row) !== JSON.stringify(was[i]));
    for (const [, step] of different) console.info(`DIFFERENT ${story.name} | ${step}\n${steps.find((s) => s.step === step)!.answer}`);
    expect(now).toEqual(was);
    // Board fed8129b: the four previews and the four runs also give each employee one status, and count the employees by it.
    const runs = steps.filter((s) => / (preview|Generate Entitlement)/.test(s.step));
    expect(runs.map((s) => s.since !== undefined)).toEqual(Array(8).fill(true));
    for (const { step, since } of runs) {
      const having = (status: string) => since!.statuses.filter((s) => s === status).length;
      const counted = { ready: having('ready'), granted: having('granted'), notEligible: having('not_eligible'), needsReview: having('needs_review') };
      const total = since!.statuses.length;
      expect(total, step).toBeGreaterThan(3);
      expect(Object.values(counted).reduce((n, one) => n + one, 0), step).toBe(total);
      expect(since!.people, step).toEqual({ total, ...counted });
      // Board 470dbc9d: a run, and no preview, also counts them by what came of it.
      expect(since!.results !== undefined, step).toBe(step.includes('Generate Entitlement'));
      if (since!.results === undefined) continue;
      const results = since!.results as Record<string, number>;
      expect(Object.keys(results).sort(), step).toEqual(['already', 'failed', 'given', 'notApplicable']);
      expect(Object.values(results).reduce((n, one) => n + one, 0), step).toBe(total);
      expect(results.failed, step).toBe(0);
    }
    // Board 80f9d462: the balances also say when the days are received, to everybody who is employed on that day.
    const balances = steps.filter((s) => s.received !== undefined);
    expect(balances.map((s) => s.step.slice(0, 10))).toEqual(['2026-03-10', '2026-03-10', '2026-08-10', '2026-12-31', '2027-02-28']);
    for (const { step, received } of balances) {
      const day = step.slice(0, 10);
      const words = day < '2026-08-10' ? receivedUnder(story.values.accrualMethod, story.values.accrualDay) : receivedUnder(story.then, 1);
      // Before the joining date only the leave type's one table already counts for the employee: a table given by a rule does not.
      const counts = ([, hiredOn, lastDay]: (typeof PEOPLE)[number]) => (hiredOn <= day || story.by === 'sole table') && (lastDay === null || day <= lastDay);
      expect(received, step).toEqual(Object.fromEntries(PEOPLE.map((one) => [one[0], counts(one) ? words : null])));
    }
  }, 240_000);
});

/**
 * WHAT THE APPROVED PLAN OF 80f9d462 TAKES FROM THE TWO LEAVERS, worked out by hand. `Left In September` is employed on 258 days of
 * 2026, to 15 September; `Leaves Next Year` on 31 days of 2027, to 31 January.
 *  · Days given for the whole year in one go: the year's days ÷ 365 × the days employed, to two decimals.
 *    12 ÷ 365 × 258 = 8.48. 16 ÷ 365 × 258 = 11.31, so the recalculation after the table went up adds 2.83 and no longer 4.
 *    10 ÷ 365 × 31 = 0.85.
 *  · Days earned over the year: nothing is given after the last day ("It will stop at the last day"). The ticks are grey there.
 *    Monthly on the 1st, 10 days a year, a half day up: 9 of 12 months = 7.5, so 8 and no longer 10; 1 of 12 = 0.83, so 1 and no
 *    longer 2 of 12 = 1.67, so 2. Both had been given already, so the credit run writes no row, and sends one statement less.
 *  · Yearly Accrual on the last day of the year: whoever left before it receives nothing, as before.
 * A balance is [entitlement, given this year, brought forward, forfeited, available]. A story without a line here moves no figure.
 */
type Figure = number | number[];
type Stated = {
  figures: [step: string, who: string, was: Figure, is: Figure][];
  ledger: { was: string[]; is: string[] };
  /** The totals of the whole company that hold such a figure. */
  totals?: [step: string, field: string, was: number, is: number][];
  statements?: [step: string, was: number, is: number][];
};
const SEPTEMBER = 'Left In September', JANUARY = 'Leaves Next Year';
const upFront = (forfeited: { was: number; is: number }): Stated => ({
  figures: [
    ['2026-03-10 balances before anything is given', SEPTEMBER, [12, 0, 0, 0, 0], [8.48, 0, 0, 0, 0]],
    ['2026-03-10 preview of the year', SEPTEMBER, 12, 8.48],
    ['2026-03-10 Generate Entitlement', SEPTEMBER, 12, 8.48],
    ['2026-03-10 balances', SEPTEMBER, [12, 12, 0, 0, 12], [8.48, 8.48, 0, 0, 8.48]],
    ['2026-07-05 recalculation after the table went up', SEPTEMBER, 4, 2.83],
    ['2026-08-10 balances after the method changed', SEPTEMBER, [16, 16, 0, 0, 16], [16, 11.31, 0, 0, 11.31]],
    ['2026-12-31 balances at the end of the year', SEPTEMBER, [0, 16, 0, 0, 16], [0, 11.31, 0, 0, 11.31]],
    ['2027-02-28 balances in the next year', SEPTEMBER, [0, 0, 16, forfeited.was, 16], [0, 0, 11.31, forfeited.is, 11.31]],
  ],
  ledger: {
    was: ['Left In September: 12.00 on 2026-01-01 accrual ', 'Left In September: 4.00 on 2026-07-05 adjustment sys:profile_recalc:Left In September'],
    is: ['Left In September: 2.83 on 2026-07-05 adjustment sys:profile_recalc:Left In September', 'Left In September: 8.48 on 2026-01-01 accrual '],
  },
});
const NOW: Record<string, Stated> = {
  'up front, calendar year, carries 5': upFront({ was: 11, is: 6.31 }),
  'up front, never set, by code': upFront({ was: 16, is: 11.31 }),
  'monthly on the 1st, up to 9 days': {
    figures: [
      // The method is up front from August: the entitlement shown is the part of the year. The 9 days earned until then stay.
      ['2026-08-10 balances after the method changed', SEPTEMBER, [16, 9, 0, 0, 9], [11.31, 9, 0, 0, 9]],
      ['2027-01-05 preview of the next year', JANUARY, 6, 0.85],
      ['2027-01-05 Generate Entitlement for the next year', JANUARY, 6, 0.85],
      ['2027-02-28 balances in the next year', JANUARY, [0, 6, 9, 6, 9], [0, 0.85, 9, 6, 3.85]],
    ],
    // It was 6 of the 10 days, up to the maximum balance of 9 beside the 3 brought forward.
    ledger: { was: ['Leaves Next Year: 6.00 on 2027-01-01 accrual '], is: ['Leaves Next Year: 0.85 on 2027-01-01 accrual '] },
  },
  'daily, rounded, one table only': {
    figures: [
      ['2026-12-31 credit run at the end of the year', SEPTEMBER, 2, 0],
      ['2026-12-31 balances at the end of the year', SEPTEMBER, [10, 10, 0, 0, 10], [10, 8, 0, 0, 8]],
      ['2027-02-28 credit run in the next year', JANUARY, 1, 0],
      ['2027-02-28 balances in the next year', SEPTEMBER, [10, 0, 10, 10, 10], [10, 0, 8, 8, 8]],
      ['2027-02-28 balances in the next year', JANUARY, [10, 2, 10, 10, 2], [10, 1, 10, 10, 1]],
    ],
    ledger: { was: ['Leaves Next Year: 1.00 on 2027-02-28 accrual ', 'Left In September: 2.00 on 2026-12-31 accrual '], is: [] },
    totals: [
      ['2026-12-31 credit run at the end of the year', 'breakdown.entitlementGenerated', 10, 8],
      ['2026-12-31 credit run at the end of the year', 'earnedToDateTotal', 51, 49],
      ['2026-12-31 credit run at the end of the year', 'granted', 5, 4],
      ['2027-02-28 credit run in the next year', 'breakdown.entitlementGenerated', 4, 3],
      ['2027-02-28 credit run in the next year', 'earnedToDateTotal', 8, 7],
      ['2027-02-28 credit run in the next year', 'granted', 4, 3],
      [EVENTS, 'payload.granted', 5, 4],
      [EVENTS, 'payload.granted', 4, 3],
    ],
    statements: [['2026-12-31 credit run at the end of the year', 25, 24], ['2027-02-28 credit run in the next year', 24, 23]],
  },
  'quarterly, no longer offered': {
    figures: [
      ['2026-08-10 balances after the method changed', SEPTEMBER, [16, 12, 0, 0, 12], [11.31, 12, 0, 0, 12]],
      ['2027-01-05 preview of the next year', JANUARY, 10, 0.85],
      ['2027-01-05 Generate Entitlement for the next year', JANUARY, 10, 0.85],
      ['2027-02-28 balances in the next year', JANUARY, [0, 10, 10, 10, 10], [0, 0.85, 10, 10, 0.85]],
    ],
    ledger: { was: ['Leaves Next Year: 10.00 on 2027-01-01 accrual '], is: ['Leaves Next Year: 0.85 on 2027-01-01 accrual '] },
  },
};
/** What may move without a figure: the part of the year that counts, and that the days earned do not change after the last day. */
const NO_FIGURE = ['derivation.entitlement.yearPart', 'derivation.earned.byRule.nextChangeOn'];
/** Where a figure of `NOW` appears in the answers: the same days as an entitlement, a balance, a credit, a total or an event. */
const FIGURES = [
  'balance', 'totalAvailable', 'totalEntitlement', 'currentYearEntitlement', 'currentYearEntitlementRounded', 'broughtForward', 'forfeited', 'monthlyAccruedToDate', 'otherAdjustments', 'totalDelta',
  ...['displayEntitlementDays', 'unroundedEntitlementDays', 'eligibleCalendarDays', 'daysInLeaveYear', 'prorated'].map((f) => `entitlement.${f}`),
  ...['asOf', 'figure', 'raw', 'periods.earned'].map((f) => `derivation.earned.byRule.${f}`),
  'derivation.earned.credits', 'derivation.earned.credits.days', 'transactions', 'transactions.days', 'employees.days', 'pairs.days',
  ...['days', 'figures.calculatedEntitlement', 'figures.finalBalance', 'figures.warnings', 'summary.additional', 'summary.earnedToDate', 'summary.existing', 'summary.working.beforeLimits', 'summary.working.periods'].map((f) => `lines.${f}`),
  'payload.before', 'payload.after', 'payload.delta',
];

describe('80f9d462: the same story with the last days recorded now', () => {
  it('states a story that exists, and people who leave', () => {
    expect(Object.keys(NOW).filter((name) => !STORIES.some((s) => s.name === name))).toEqual([]);
    expect([...new Set(Object.values(NOW).flatMap((s) => s.figures.map(([, who]) => who)))].sort()).toEqual([...LEAVERS].sort());
  });

  it.each(STORIES)('$name', async (story) => {
    const was = await toldBefore(story);
    const is = await tellStory(b, story);
    expect(is.map((s) => s.step)).toEqual(was.map((s) => s.step));
    const stated: Stated = NOW[story.name] ?? { figures: [], ledger: { was: [], is: [] } };
    const pairs = was.map((s, i) => ({ step: s.step, was: s, is: is[i]! }));
    const moved = pairs.flatMap(({ step, ...two }) => movedBetween(two.was.answer, two.is.answer, NAMES).map((m) => ({ step, ...m })));
    // Nobody else, and no total that is not stated.
    expect(moved.filter((m) => m.who !== null && !LEAVERS.includes(m.who)), 'only the two who leave').toEqual([]);
    expect(moved.filter((m) => m.who === null).map((m) => [m.step, m.field, m.was, m.is])).toEqual(stated.totals ?? []);
    // The leavers' ledger, row by row, and every figure HR reads of them.
    const rows = (side: 'was' | 'is') => moved.filter((m) => m.step === LEDGER && m[side] !== undefined).map((m) => m[side] as string).sort();
    expect({ was: rows('was'), is: rows('is') }).toEqual(stated.ledger);
    const figures = pairs.filter(({ step }) => step !== LEDGER && step !== EVENTS)
      .flatMap(({ step, ...two }) => LEAVERS.map((who) => [step, who, figureOf(two.was.answer, who), figureOf(two.is.answer, who)] as const))
      .filter(([, , a, c]) => JSON.stringify(a) !== JSON.stringify(c));
    expect(figures).toEqual(stated.figures);
    // Whatever else is written about them says the same days, or no figure at all.
    const allowed = stated.figures.length ? [...NO_FIGURE, ...FIGURES] : NO_FIGURE;
    expect([...new Set(moved.filter((m) => m.who !== null && m.step !== LEDGER).map((m) => m.field))].filter((field) => !allowed.includes(field))).toEqual([]);
    // No statement more; one less where a row is no longer written. The same people are ready, given or left out.
    expect(pairs.filter((p) => p.was.statements !== p.is.statements).map((p) => [p.step, p.was.statements, p.is.statements])).toEqual(stated.statements ?? []);
    const counts = (steps: Step[]) => steps.map((s) => [s.step, s.since?.people, s.since?.results, s.received]);
    expect(counts(is)).toEqual(counts(was));
  }, 240_000);
});
