/**
 * Board 45febbb2 — WHAT ONE TICK CHANGES in the employees of an entitlement table (lib/entitlement-employee-choice.ts). HR sees the
 * tick at once and the server hears only what is posted, so the two must mean the same: what is undone is no change, nobody is on
 * both lists, and the same choice is always the same text. What the server does with it is proven against Postgres in
 * test/entitlement-take-out-45febbb2.test.ts. Names are fictional.
 */
import { describe, expect, it } from 'vitest';
import { choiceText, choosesNobody, namesOfGroup, narrows, NO_TICKS, tickInGroup, withoutUndone, type GroupTicks, type TableEmployeeChoice } from '../lib/entitlement-employee-choice';
import type { SelectionOp } from '../packs/leave/service';

const TODAY = '2027-01-02';
const inside = { employmentId: 'a' };
const out = { employmentId: 'b', takenOut: { from: '2026-12-01', puttingBack: false } };
const outLater = { employmentId: 'c', takenOut: { from: '2027-02-01', puttingBack: false } };
const tick = (ticks: GroupTicks, ...steps: [typeof inside | typeof out | typeof outLater, boolean][]) => steps.reduce((now, [row, on]) => tickInGroup(now, row, on, TODAY), ticks);

describe('a tick in a group', () => {
  it('takes an employee out, and ticked again leaves no trace', () => {
    expect(tick(NO_TICKS, [inside, false])).toEqual({ putBack: [], takeOut: ['a'] });
    expect(tick(NO_TICKS, [inside, false], [inside, true])).toEqual(NO_TICKS);
    expect(tick(NO_TICKS, [inside, false], [inside, false]).takeOut, 'once').toEqual(['a']);
  });

  it('puts back somebody HR took out before, and unticked again leaves them out as they were', () => {
    expect(tick(NO_TICKS, [out, true])).toEqual({ putBack: ['b'], takeOut: [] });
    expect(tick(NO_TICKS, [out, true], [out, false])).toEqual(NO_TICKS);
  });

  it('somebody who is out only from a later day is in the group today, so the untick takes them out', () => {
    expect(tick(NO_TICKS, [outLater, false])).toEqual({ putBack: [], takeOut: ['c'] });
    expect(tick(NO_TICKS, [outLater, false], [outLater, true])).toEqual(NO_TICKS);
  });

  it('after everybody is put back one of them can be unticked, and ticked again', () => {
    const all: GroupTicks = { putBack: 'all', takeOut: [] };
    expect(tick(all, [out, false])).toEqual({ putBack: 'all', takeOut: ['b'] });
    expect(tick(all, [out, false], [out, true])).toEqual(all);
  });
});

describe('from a group to names', () => {
  const criteria = { gradeIds: ['g1'] };
  it('everyone of the group, without the ones who are out of it now', () => {
    expect(namesOfGroup(criteria, NO_TICKS)).toEqual([{ kind: 'addFiltered', filter: { criteria } }, { kind: 'removeTakenOut', except: [] }]);
    expect(namesOfGroup(criteria, { putBack: ['b'], takeOut: ['a'] })).toEqual([
      { kind: 'addFiltered', filter: { criteria } }, { kind: 'removeTakenOut', except: ['b'] }, { kind: 'remove', employmentIds: ['a'] },
    ]);
    expect(namesOfGroup(criteria, { putBack: 'all', takeOut: ['a'] })).toEqual([{ kind: 'addFiltered', filter: { criteria } }, { kind: 'remove', employmentIds: ['a'] }]);
  });
});

describe('ticks by name', () => {
  const stored = new Map([['a', true], ['b', false], ['c', false]]);
  const add = (...employmentIds: string[]): SelectionOp => ({ kind: 'add', employmentIds });
  const remove = (...employmentIds: string[]): SelectionOp => ({ kind: 'remove', employmentIds });

  it('a tick that only says what is stored is none', () => {
    expect(withoutUndone([add('a', 'b'), remove('c')], stored)).toEqual([add('b')]);
    expect(withoutUndone([add('a'), remove('b')], stored)).toEqual([]);
    expect(withoutUndone([add('unknown')], stored)).toEqual([add('unknown')]);
  });

  it('after a change of everybody at once every tick counts', () => {
    for (const all of [{ kind: 'clear' }, { kind: 'addFiltered', filter: { search: '' } }] as SelectionOp[]) expect(withoutUndone([all, add('a')], stored)).toEqual([all, add('a')]);
  });
});

describe('the whole choice', () => {
  const group = (over: Partial<Extract<TableEmployeeChoice, { mode: 'criteria' }>> = {}): TableEmployeeChoice => ({ mode: 'criteria', criteria: {}, everyone: false, ...over });

  it('nobody: no filter without "All active employees", or no name ticked where none is stored', () => {
    expect([narrows({}), narrows({ gradeIds: ['g1'] })]).toEqual([false, true]);
    expect([choosesNobody(group()), choosesNobody(group({ everyone: true })), choosesNobody(group({ criteria: { gradeIds: ['g1'] } }))]).toEqual([true, false, false]);
    expect([[], [{ kind: 'clear' }], [{ kind: 'remove', employmentIds: ['a'] }]].map((ops) => choosesNobody({ mode: 'named', ops: ops as SelectionOp[] }))).toEqual([true, true, true]);
    expect(choosesNobody({ mode: 'named', ops: [] }, true), 'the stored names stand').toBe(false);
    expect(choosesNobody({ mode: 'named', ops: [{ kind: 'clear' }, { kind: 'add', employmentIds: ['a'] }] })).toBe(false);
  });

  it('the same choice is the same text, in whatever order it was made, and nothing empty is written', () => {
    const one = choiceText(group({ criteria: { gradeIds: ['g2', 'g1'], companyIds: ['c1'] }, putBack: ['b', 'a'], takeOut: ['d', 'c'] }));
    expect(one).toBe(choiceText(group({ criteria: { companyIds: ['c1'], gradeIds: ['g1', 'g2'] }, putBack: ['a', 'b'], takeOut: ['c', 'd'] })));
    expect(JSON.parse(one)).toEqual({ mode: 'criteria', criteria: { companyIds: ['c1'], gradeIds: ['g1', 'g2'] }, everyone: false, putBack: ['a', 'b'], takeOut: ['c', 'd'] });
    expect(choiceText(group({ ...NO_TICKS, criteria: { gradeIds: ['g1'] } }))).toBe(JSON.stringify({ mode: 'criteria', criteria: { gradeIds: ['g1'] }, everyone: false }));
    expect(JSON.parse(choiceText(group({ everyone: true, putBack: 'all' })))).toMatchObject({ everyone: true, putBack: 'all' });
  });
});
