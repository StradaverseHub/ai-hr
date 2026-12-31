/**
 * Board 1472380d — WHAT THE CREATION PAGE SAYS BESIDE A TIER IS WHAT THE SAVE WOULD SAY. `tierProblems` judges boxes as they are
 * typed; `validateServiceBands` is the save's own judge, through `toStoredBands`, the reader of the same boxes. Over every small
 * combination of values the two agree: no problem beside a box exactly when the save takes the table.
 */
import { describe, expect, it } from 'vitest';
import { tierProblems, type TierProblem } from '../app/admin/leave/entitlements/templates/entitlement-tier-display';
import { toStoredBands } from '../components/leave/entitlement-bands-editor';
import { validateServiceBands } from '../core/leave-compute';

type Typed = { fromYears: string; toYears: string; days: string };
const tier = (fromYears: string, toYears: string, days: string): Typed => ({ fromYears, toYears, days });
const refused = (tiers: Typed[]): string | null => {
  try {
    validateServiceBands(toStoredBands(tiers.map((x) => ({ ...x, carryForwardDays: '', maxBalanceDays: '' }))) as never);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
};
const said = (p: TierProblem | null) => (p ? [p.field, p.code, ...(p.years === undefined ? [] : [p.years])].join(' ') : null);

describe('1472380d: the problem beside a tier', () => {
  it.each<[string, Typed[], (string | null)[]]>([
    ['the approved picture: tier 2 starts before tier 1 ends', [tier('0', '2', '8'), tier('1', '5', '12'), tier('5', '', '16')], [null, 'fromYears overlap 2', null]],
    ['put right', [tier('0', '2', '8'), tier('2', '5', '12'), tier('5', '', '16')], [null, null, null]],
    ['a gap', [tier('0', '2', '8'), tier('3', '', '12')], [null, 'fromYears gap 2']],
    ['the first tier not from 0', [tier('1', '', '8')], ['fromYears firstNotZero 0']],
    ['the last tier with an end', [tier('0', '2', '8'), tier('2', '5', '12')], [null, 'toYears lastNotOpen']],
    ['an end that is not after its start', [tier('0', '2', '8'), tier('2', '2', '12'), tier('2', '', '12')], [null, 'toYears above 2', null]],
    ['half a year', [tier('0', '1.5', '8'), tier('1.5', '', '8')], ['toYears above 0', 'fromYears whole']],
    ['days that are no days, and half a day, which is one', [tier('0', '2', '-1'), tier('2', '5', '8.25'), tier('5', '', '8.5')], ['days days', 'days days', null]],
    ['a blank form', [tier('0', '', '')], ['days missing']],
    ['a tier just added', [tier('0', '', '8'), tier('', '', '')], ['toYears missing', 'fromYears missing']],
    ['a fault above a tier that is not typed yet', [tier('0', '2', '8'), tier('1', '5', '12'), tier('', '', '')], [null, 'fromYears overlap 2', 'fromYears missing']],
  ])('%s', (_, tiers, expected) => {
    expect(tierProblems(tiers).map(said)).toEqual(expected);
  });

  it('says nothing exactly when the save takes the table, over every small combination', () => {
    const years = ['', '0', '1', '2', '1.5', '-1'];
    const days = ['', '0', '8.5', '-1'];
    const first = years.flatMap((from) => years.flatMap((to) => days.map((d) => tier(from, to, d))));
    const second = years.flatMap((from) => ['', '1', '2', '3'].map((to) => tier(from, to, '4')));
    const seen = { taken: 0, refused: 0 };
    const disagree: string[] = [];
    const judge = (tiers: Typed[]) => {
      const clean = tierProblems(tiers).every((p) => p === null);
      const why = refused(tiers);
      seen[why === null ? 'taken' : 'refused']++;
      // The boxes ask for a first year; the reader of the boxes takes an empty one for 0.
      if (clean !== (why === null) && !tiers.some((x) => x.fromYears === '')) disagree.push(`${JSON.stringify(tiers)}: ${why ?? 'taken'}`);
      if (clean) expect(why).toBeNull();
    };
    for (const a of first) {
      judge([a]);
      for (const b of second) judge([a, b]);
    }
    expect(disagree).toEqual([]);
    expect(seen.taken).toBeGreaterThan(5);
    expect(seen.refused).toBeGreaterThan(500);
  });
});
