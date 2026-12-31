/**
 * Board fed8129b: A CORRECTION SAVED IN THE MOMENT A RUN READS WHO NEEDS REVIEW. The engine keeps its own guard and refuses; the run
 * leaves that employee out and goes on with the others. And THE ENGINE IS NEVER ASKED WITH AN EMPTY LIST, which it reads as everyone:
 * when nobody of the selection is left, nobody outside it is given a day. On a real database, with real corrections, saved after the
 * run has read who needs review and before it asks the engine again. All names are invented.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const moment = vi.hoisted(() => ({ reads: 0, then: [] as (() => Promise<unknown>)[] }));
vi.mock('../db/client', async (importOriginal) => {
  const client = await importOriginal<typeof import('../db/client')>();
  const withTenant = async (...args: Parameters<typeof client.withTenant>) => {
    const answer = await client.withTenant(...args);
    if (!String(args[1]).includes('informationLeaveReviewEmploymentIdsTx')) return answer;
    moment.reads += 1;
    await moment.then.shift()?.();
    return answer;
  };
  return { ...client, withTenant };
});

import { INFORMATION_LEAVE_REVIEW_MESSAGE } from '../core/leave';
import { previewLeaveGeneration, runLeaveGeneration, type LeaveGenerationResult } from '../core/leave-generation';
import { closeAll, migrateTestDb, resetDb, seedBase, type Base } from './harness';
import { generationPeopleWorld, type GenerationPeopleWorld } from './helpers/generation-people-world';
import { NOW, everyone } from './helpers/until-month-world';

let b: Base;
let w: GenerationPeopleWorld;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  w = generationPeopleWorld(b);
  vi.setSystemTime(NOW);
});
afterEach(() => { vi.useRealTimers(); });
afterAll(closeAll);

/** From here on, each time a run has read who needs review one more of these employees is corrected. */
const thenCorrect = (...employmentIds: string[]) => {
  moment.reads = 0;
  moment.then = employmentIds.map((id) => async () => { await w.correct(id); });
};
const statusOf = (r: LeaveGenerationResult, id: string) => r.employees.find((e) => e.employmentId === id)?.person;

describe.each([['the preview', previewLeaveGeneration], ['the run', runLeaveGeneration]] as const)('%s', (what, ask) => {
  const given = what === 'the run' ? ['14 on 2026-01-01 accrual'] : [];

  it('with nobody to review: the run asks the engine and reads nothing more, the preview reads once as it always did', async () => {
    const care = await w.upFront('FICT_CARE', 'Care Leave', 3);
    const aina = await w.hire('Fictional Aina');
    thenCorrect();
    const result = await ask(w.ctx, everyone(undefined, { leaveTypeIds: [care] }));
    expect([moment.reads, result.people]).toEqual([what === 'the run' ? 0 : 1, { total: 1, ready: 1, granted: 0, notEligible: 0, needsReview: 0 }]);
    expect(await w.rows(aina, care)).toEqual(what === 'the run' ? ['3 on 2026-01-01 accrual'] : []);
  }, 240_000);

  it('leaves out who was corrected in that moment, and goes on with the others', async () => {
    const { sick, aina, dayang, emir } = await w.mixed();
    thenCorrect(emir);
    const result = await ask(w.ctx, everyone(undefined, { leaveTypeIds: [sick] }));
    expect(moment.reads, 'read again after the refusal').toBe(2);
    expect(result.people).toEqual({ total: 5, ready: 1, granted: 1, notEligible: 1, needsReview: 2 });
    expect([statusOf(result, aina), statusOf(result, dayang), statusOf(result, emir)]).toEqual(['ready', 'needs_review', 'needs_review']);
    expect([await w.rows(aina, sick), await w.rows(dayang, sick), await w.rows(emir, sick)]).toEqual([given, [], []]);
  }, 240_000);

  it('gives nobody else a day when every selected employee needs review, from the start or from that moment', async () => {
    const { sick, dayang, emir } = await w.mixed();
    const before = await w.ledger();
    thenCorrect();
    const alone = await ask(w.ctx, { year: 2026, leaveTypeIds: [sick], targetMode: 'individual', employmentIds: [dayang] });
    expect([moment.reads, alone.people]).toEqual([1, { total: 1, ready: 0, granted: 0, notEligible: 0, needsReview: 1 }]);
    thenCorrect(emir);
    const both = await ask(w.ctx, { year: 2026, leaveTypeIds: [sick], targetMode: 'individual', employmentIds: [dayang, emir] });
    expect([moment.reads, both.people]).toEqual([2, { total: 2, ready: 0, granted: 0, notEligible: 0, needsReview: 2 }]);
    // Aina has nothing yet, and would be the first to be given days by a run for everyone.
    expect(await w.ledger()).toEqual(before);
  }, 240_000);

  it('gives up, with nothing written, when the records keep changing', async () => {
    const { sick, aina, badrul, chitra, emir } = await w.mixed();
    const farid = await w.hire('Fictional Farid');
    await w.hire('Fictional Gita');
    const before = [await w.ledger(), await w.stored()];
    thenCorrect(aina, badrul, chitra, emir, farid);
    await expect(ask(w.ctx, everyone(undefined, { leaveTypeIds: [sick] }))).rejects.toThrow(INFORMATION_LEAVE_REVIEW_MESSAGE);
    expect(moment.reads).toBe(5);
    expect([await w.ledger(), await w.stored()]).toEqual(before);
  }, 240_000);
});
