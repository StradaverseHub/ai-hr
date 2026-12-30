/**
 * Board fed8129b: THE ENGINE IS NEVER ASKED WITH AN EMPTY LIST, which it reads as everyone, AND ITS OWN GUARD STILL HAS THE LAST WORD.
 * On a real database, with the engine and the reader of corrections watched. The reader answers as if a correction were saved in the
 * moment after it read: the engine refuses, writes nothing, and the run leaves that employee out and goes on. All names are invented.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../core/leave', async (importOriginal) => {
  const leave = await importOriginal<typeof import('../core/leave')>();
  return { ...leave, openLeaveYear: vi.fn(leave.openLeaveYear), informationLeaveReviewEmploymentIdsTx: vi.fn(leave.informationLeaveReviewEmploymentIdsTx) };
});

import { INFORMATION_LEAVE_REVIEW_MESSAGE, informationLeaveReviewEmploymentIdsTx, openLeaveYear } from '../core/leave';
import { previewLeaveGeneration, runLeaveGeneration, type LeaveGenerationResult } from '../core/leave-generation';
import { closeAll, migrateTestDb, resetDb, seedBase, type Base } from './harness';
import { generationPeopleWorld, type GenerationPeopleWorld } from './helpers/generation-people-world';
import { NOW, everyone } from './helpers/until-month-world';

const engine = vi.mocked(openLeaveYear);
const reader = vi.mocked(informationLeaveReviewEmploymentIdsTx);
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

/** Who the engine was asked for, in each call for the run itself. */
const askedFor = () => engine.mock.calls.filter(([, p]) => !p.prePass).map(([, p]) => [...(p.employmentIds ?? [])].sort());
const watch = () => { engine.mockClear(); reader.mockClear(); };
const never = () => { for (const [, p] of engine.mock.calls) expect(p.employmentIds?.length ?? 0, 'an empty list means everyone').toBeGreaterThan(0); };
const statusOf = (r: LeaveGenerationResult, id: string) => r.employees.find((e) => e.employmentId === id)?.person;

describe.each([['the preview', previewLeaveGeneration], ['the run', runLeaveGeneration]] as const)('%s', (what, ask) => {
  it('leaves out who was corrected in that moment, and goes on with the others', async () => {
    const { sick, aina, badrul, chitra, dayang, emir } = await w.mixed();
    watch();
    reader.mockResolvedValueOnce([]);
    const result = await ask(w.ctx, everyone(undefined, { leaveTypeIds: [sick] }));
    expect(reader).toHaveBeenCalledTimes(2);
    expect(askedFor()).toEqual([[aina, badrul, chitra, dayang, emir].sort(), [aina, badrul, chitra, emir].sort()]);
    expect(result.people).toEqual({ total: 5, ready: 2, granted: 1, notEligible: 1, needsReview: 1 });
    expect(statusOf(result, dayang)).toBe('needs_review');
    expect(await w.rows(dayang, sick)).toEqual([]);
    expect(await w.rows(aina, sick)).toEqual(what === 'the run' ? ['14 on 2026-01-01 accrual'] : []);
    never();
  }, 240_000);

  it('asks nothing of the engine when every selected employee needs review', async () => {
    const { sick, dayang } = await w.mixed();
    const before = await w.ledger();
    watch();
    const result = await ask(w.ctx, { year: 2026, leaveTypeIds: [sick], targetMode: 'individual', employmentIds: [dayang] });
    expect(askedFor()).toEqual([]);
    expect(result.people).toEqual({ total: 1, ready: 0, granted: 0, notEligible: 0, needsReview: 1 });
    expect(await w.ledger()).toEqual(before);
    never();
  }, 240_000);

  it('gives up without writing anything when the records keep changing', async () => {
    const { sick } = await w.mixed();
    const before = [await w.ledger(), await w.stored()];
    watch();
    for (let i = 0; i < 5; i += 1) reader.mockResolvedValueOnce([]);
    await expect(ask(w.ctx, everyone(undefined, { leaveTypeIds: [sick] }))).rejects.toThrow(INFORMATION_LEAVE_REVIEW_MESSAGE);
    expect(reader).toHaveBeenCalledTimes(5);
    expect([await w.ledger(), await w.stored()]).toEqual(before);
    never();
  }, 240_000);
});
