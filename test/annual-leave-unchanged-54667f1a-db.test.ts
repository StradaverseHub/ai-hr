/**
 * Board 54667f1a, part 1: ANNUAL LEAVE IS EXACTLY AS IT WAS. The story of test/helpers/annual-leave-comparison.ts, told by the
 * code of today and compared, step by step, with what the code before this item wrote: every figure, every message a run answers,
 * every ledger row and event, and the number of statements each step sends. A step that differs is printed in full.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import before from './fixtures/annual-leave-before-54667f1a.json';
import { closeAll, migrateTestDb, resetDb, seedBase, type Base } from './harness';
import { LEDGER, STORIES, kept, tellStory, type Kept } from './helpers/annual-leave-comparison';

let b: Base;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
});
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

describe('Annual Leave before and after other leave types could earn', () => {
  it.each(STORIES)('$name', async (story) => {
    const was = (before as Kept[]).filter(([name]) => name === story.name);
    const told = await tellStory(b, story);
    const now = told.map((s) => kept(story.name, s));
    // Not an empty comparison: the ledger the story wrote holds days, in both years.
    const ledger = JSON.parse(told.find((s) => s.step === LEDGER)!.answer) as string[];
    expect(ledger.filter((r) => / on 2026-/.test(r)).length, 'days given in 2026').toBeGreaterThan(4);
    expect(told.every((s) => s.step === LEDGER || !s.answer.includes('"refused"')), 'no step was refused').toBe(true);
    const different = now.filter((row, i) => JSON.stringify(row) !== JSON.stringify(was[i]));
    for (const [, step] of different) console.info(`DIFFERENT ${story.name} | ${step}\n${told.find((s) => s.step === step)!.answer}`);
    expect(now).toEqual(was);
    // Board fed8129b: the four previews and the four runs also give each employee one status, and count the employees by it.
    const runs = told.filter((s) => / (preview|Generate Entitlement)/.test(s.step));
    expect(runs.map((s) => s.since !== undefined)).toEqual(Array(8).fill(true));
    for (const { step, since } of runs) {
      const having = (status: string) => since!.statuses.filter((s) => s === status).length;
      const counted = { ready: having('ready'), granted: having('granted'), notEligible: having('not_eligible'), needsReview: having('needs_review') };
      const total = since!.statuses.length;
      expect(total, step).toBeGreaterThan(3);
      expect(Object.values(counted).reduce((n, one) => n + one, 0), step).toBe(total);
      expect(since!.people, step).toEqual({ total, ...counted });
    }
  }, 240_000);
});
