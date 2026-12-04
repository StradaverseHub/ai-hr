/** Board 4f76a39f (Rewards › Team Review): no salary range means no increase and no pool use, a stored figure equal to the
 * calculated one is not an override, and the history years follow the review's own reward year. Pure: the deterministic
 * engine, the cell rules and the desk model on fictional fixtures; no database. */
import { describe, expect, it } from 'vitest';
import { calculateRewards } from '../packs/rewards/engine';
import { defaultPolicy, emptyFacts, emptyRecommendation, type RewardEntry } from '../packs/rewards/model';
import { rewardCellSuggestion } from '../packs/rewards/review-cell';
import { rewardReviewYears } from '../packs/rewards/team-review-model';
import { deskRow, type RewardView } from '../app/rewards/[unitId]/desk/desk-model';

const entry = (id: string, grade = '14', over: Partial<RewardEntry['recommendation']> = {}): RewardEntry => ({
  id, recommendation: { ...emptyRecommendation(), ...over }, facts: { ...emptyFacts(), reviewed: true, talent: 'SSTAR', performance: 'OU' },
  source: { employmentId: `emp-${id}`, personId: `person-${id}`, compensationId: `comp-${id}`, employeeCode: `E-${id}`, name: `Fictional ${id}`, grade, gradeId: null, basicCents: 731300, currency: 'MYR', payMode: 'monthly', hiredOn: '2020-01-01', confirmedOn: '2020-06-01', notice: false, lastPayChange: null, confirmationPayChange: false, performanceReviewId: null, performanceRating: null },
});
const ranges = { '14': [400000, 600000, 900000] as [number, number, number] };
const policy = (extra: Record<string, [number, number, number]> = {}) => ({ ...defaultPolicy(2026), patActual: 100, patTarget: 100, multiplierBp: 10000, ranges: { ...ranges, ...extra } });
const view = (entries: RewardEntry[], p = policy()): RewardView => {
  const calc = calculateRewards(entries, p);
  const rows = calc.rows.map(r => ({ ...r, crBeforeBp: null, crAfterBp: null, totalIncreaseBp: r.meritBp + r.promotionBp + r.specialBp }));
  return { unit: { id: 'unit', kind: 'annual', status: 'draft', revision: 1, policy: p }, roles: ['bu'], canEdit: true, uploaded: false, approvalStageEdit: false, seniorAmountsVisible: false, route: ['bu', 'bg', 'gr', 'ctro', 'ec'],
    rows, flags: calc.flags, budgets: { standard: calc.budgets.standard, h: calc.budgets.h }, suggestedMultiplierBp: calc.suggestedMultiplierBp, suggestedLumpCents: calc.suggestedLumpCents, lumpUnitCents: calc.lumpUnitCents } as unknown as RewardView;
};

describe('4f76a39f no salary range, no increase', () => {
  it('works out no merit, promotion or special adjustment and draws nothing from the pools, with DATA-03 as the only flag', () => {
    // JG 13 has a bonus matrix but no salary range in this review; the merit matrix would give SSTAR a merit in range.
    const missing = entry('am', '13', { meritBp: 800, specialBp: 300 });
    const calc = calculateRewards([entry('a'), missing], policy());
    const row = calc.rows.find(r => r.id === 'am')!;
    expect(row).toMatchObject({ rangeMissing: true, meritBp: 0, promotionBp: 0, specialBp: 0, meritCents: 0, promotionCents: 0, specialCents: 0, newBasicCents: 731300, suggestedMeritBp: 0 });
    expect(calc.flags.filter(f => f.entryId === 'am').map(f => f.code)).toEqual(['DATA-03']);
    expect(calc.flags.some(f => f.code === 'POOL-03' || f.code === 'POOL-05')).toBe(false);
    // The pools are used by the person with a range only; the missing-range basic still sizes the pool.
    const ranged = calc.rows.find(r => r.id === 'a')!;
    expect(ranged.rangeMissing).toBe(false);
    expect(calc.budgets.standard.used).toEqual([ranged.meritCents, 0, ranged.specialCents]);
    expect(calc.budgets.standard.payrollCents).toBe(731300 * 2);
    // Bonus and lump sum are unaffected.
    const control = calculateRewards([entry('a'), entry('am', '13')], policy({ '13': [400000, 600000, 900000] }));
    expect(row.bonusCents).toBe(control.rows.find(r => r.id === 'am')!.bonusCents);
    expect(row.bonusCents).toBeGreaterThan(0);
  });
  it('works merit out again once the range is set up', () => {
    const before = calculateRewards([entry('am', '13')], policy()).rows[0];
    const after = calculateRewards([entry('am', '13')], policy({ '13': [400000, 600000, 900000] })).rows[0];
    expect(before.meritCents).toBe(0);
    expect(after.rangeMissing).toBe(false);
    expect(after.meritBp).toBe(defaultPolicy(2026).meritMatrix.SSTAR[1]);
    expect(after.meritCents).toBeGreaterThan(0);
  });
  it('treats a nominated grade without a range the same way, and leaves the EC plan and ineligible people alone', () => {
    const nominated = calculateRewards([entry('p', '14', { promotionGrade: '15', reason: 'Fictional business case of more than thirty characters.' })], policy()).rows[0];
    expect(nominated).toMatchObject({ rangeMissing: true, meritCents: 0, promotionCents: 0 });
    const ec = entry('ec', 'AM', { meritBp: 500 }); ec.facts.confidentiality = 'ec';
    expect(calculateRewards([ec], policy()).rows[0]).toMatchObject({ rangeMissing: false, meritBp: 500 });
    const notice = entry('n', 'AM'); notice.source.notice = true;
    const calc = calculateRewards([notice], policy());
    expect(calc.rows[0].rangeMissing).toBe(false);
    expect(calc.flags.some(f => f.code === 'DATA-03')).toBe(false);
  });
  it('closes the increase cells and marks the row in the desk model', () => {
    const v = view([entry('a'), entry('am', '13')]);
    const row = deskRow(v, v.rows.find(r => r.id === 'am')!, v.flags);
    expect(row.rangeMissing).toBe(true);
    expect(row.editable.increase).toBe(false);
    expect(row.editable.bonus).toBe(true);
    expect(deskRow(v, v.rows.find(r => r.id === 'a')!, v.flags)).toMatchObject({ rangeMissing: false, editable: { increase: true } });
  });
});

describe('4f76a39f Reset only on a changed value', () => {
  it('a stored figure equal to the calculated one is not an override; a different one is', () => {
    const suggested = defaultPolicy(2026).meritMatrix.SSTAR[1];
    const v = view([entry('same', '14', { meritBp: suggested }), entry('diff', '14', { meritBp: suggested + 100 }), entry('none')]);
    const row = (id: string) => deskRow(v, v.rows.find(r => r.id === id)!, v.flags);
    expect(row('same').overrides.meritBp).toBe(false);
    expect(row('diff').overrides.meritBp).toBe(true);
    expect(row('none').overrides.meritBp).toBe(false);
    expect(v.flags.filter(f => f.code === 'POOL-05').map(f => f.entryId)).toEqual(['diff']);
  });
  it('names the calculated value each numeric cell follows, so a typed equal value is saved as no change', () => {
    const calc = calculateRewards([entry('a')], policy()).rows[0];
    expect(rewardCellSuggestion(calc, 'meritBp')).toBe(calc.suggestedMeritBp);
    expect(rewardCellSuggestion(calc, 'promotionBp')).toBe(calc.suggestedPromotionBp);
    expect(rewardCellSuggestion(calc, 'specialBp')).toBe(calc.suggestedSpecialBp);
    expect(rewardCellSuggestion(calc, 'multiplierBp')).toBe(calc.suggestedMultiplierBp);
    expect(rewardCellSuggestion(calc, 'lumpCents')).toBe(calc.suggestedLumpCents);
    expect(rewardCellSuggestion(calc, 'note')).toBeUndefined();
    expect(rewardCellSuggestion(calc, 'promotionGrade')).toBeUndefined();
  });
});

describe('4f76a39f history years follow the review', () => {
  it('shows the reward year last and the two before it, moving forward with a new reward year', () => {
    expect(rewardReviewYears(2026)).toEqual([2024, 2025, 2026]);
    expect(rewardReviewYears(2027)).toEqual([2025, 2026, 2027]);
    expect(rewardReviewYears(2025)).toEqual([2023, 2024, 2025]);
    expect(() => rewardReviewYears(2026.5)).toThrow();
  });
});
