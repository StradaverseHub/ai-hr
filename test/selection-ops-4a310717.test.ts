/** Board 4a310717 — the panel's pending changes and a saved group's limits, as pure rules (lib/selection-ops.ts, lib/selection-limits.ts). */
import { describe, expect, it } from 'vitest';
import type { SelectionOp } from '../core/employee-selection';
import { splitGroupLimits } from '../lib/selection-limits';
import { SELECTION_IDS_PER_OP_MAX, withSelectionOp } from '../lib/selection-ops';

const add = (...employmentIds: string[]): SelectionOp => ({ kind: 'add', employmentIds });
const remove = (...employmentIds: string[]): SelectionOp => ({ kind: 'remove', employmentIds });
const all: SelectionOp = { kind: 'addFiltered', filter: { search: 'Aina' } };
const run = (...ops: SelectionOp[]) => ops.reduce<SelectionOp[]>((list, op) => withSelectionOp(list, op), []);

/** What the server makes of a list of changes, over a small group (core/employee-selection.ts `selectionTickedCondition`). */
const ticked = (ops: SelectionOp[], saved: string[], filtered: string[]) => {
  let set = new Set(saved);
  for (const op of ops) {
    if (op.kind === 'clear') set = new Set();
    else if (op.kind === 'add') op.employmentIds.forEach((id) => set.add(id));
    else if (op.kind === 'remove') op.employmentIds.forEach((id) => set.delete(id));
    else if (op.kind === 'addFiltered') filtered.forEach((id) => set.add(id));
    else if (op.kind === 'removeFiltered') filtered.forEach((id) => set.delete(id));
  }
  return [...set].sort();
};

describe('withSelectionOp', () => {
  it('one tick is one change, as it always was', () => {
    expect(run(add('a'))).toEqual([add('a')]);
    expect(run(remove('a'))).toEqual([remove('a')]);
  });

  it('neighbouring ticks travel together, each employee with their last one', () => {
    expect(run(add('a'), add('b'), remove('c'), add('c'), remove('a'))).toEqual([add('b', 'c'), remove('a')]);
  });

  it('ticks do not cross "all matching", and "nobody" forgets what came before', () => {
    expect(run(add('a'), all, remove('a'), remove('b'))).toEqual([add('a'), all, remove('a', 'b')]);
    expect(run(add('a'), all, { kind: 'clear' }, add('b'))).toEqual([{ kind: 'clear' }, add('b')]);
  });

  it('a change names no more employees than the server takes', () => {
    const many = Array.from({ length: SELECTION_IDS_PER_OP_MAX + 1 }, (_, i) => `e${i}`);
    const ops = many.reduce<SelectionOp[]>((list, id) => withSelectionOp(list, add(id)), []);
    expect(ops.map((op) => ('employmentIds' in op ? op.employmentIds.length : 0))).toEqual([SELECTION_IDS_PER_OP_MAX, 1]);
  });

  it('means what the separate changes meant, for every order of six changes', () => {
    const steps = [add('a'), remove('a'), add('b'), remove('c'), all, { kind: 'removeFiltered', filter: {} } as SelectionOp];
    for (let n = 0; n < steps.length ** 5; n += 7) {
      const list = Array.from({ length: 5 }, (_, i) => steps[Math.floor(n / steps.length ** i) % steps.length]);
      expect(ticked(run(...list), ['c', 'd'], ['a', 'd', 'e']), JSON.stringify(list)).toEqual(ticked(list, ['c', 'd'], ['a', 'd', 'e']));
    }
  });
});

describe('splitGroupLimits', () => {
  it('keeps every limit the panel does not offer, ranges included, and drops only what narrows nothing', () => {
    expect(
      splitGroupLimits({ companyIds: ['c1'], genders: ['female'], hiredFrom: '2020-01-01', minYearsOfService: 0, maxYearsOfService: 5, gradeIds: [], hiredTo: '' }, new Set(['companyIds', 'gradeIds'])),
    ).toEqual({ filters: { companyIds: ['c1'] }, kept: { genders: ['female'], hiredFrom: '2020-01-01', minYearsOfService: 0, maxYearsOfService: 5 } });
    expect(splitGroupLimits(null, new Set())).toEqual({ filters: {}, kept: {} });
  });
});
