/** Board 251eb59b rev 2 (Rewards › Team Review, Lump sum plans): a plan switched off pays no lump sum. Its people are not
 * eligible, the suggestion and the bonus pool leave it out, amounts already typed stay stored and come back when the plan
 * is switched on again; absent switches mean both plans on (today's figures). Who may switch, and the per-plan figures the
 * Lump sum tile reads. Pure: the deterministic engine, the policy schema and the desk model on fictional fixtures. */
import { describe, expect, it } from 'vitest';
import { calculateRewards } from '../packs/rewards/engine';
import { defaultPolicy, emptyFacts, emptyRecommendation, policySchema, rewardLumpPlanOn, rewardLumpPlanSwitchAllowed, type RewardEntry, type RewardPolicy } from '../packs/rewards/model';
import { deskSummary, type RewardView } from '../app/rewards/[unitId]/desk/desk-model';

const policy = (over: Partial<RewardPolicy> = {}): RewardPolicy => ({ ...defaultPolicy(2026), patActual: 100, patTarget: 100, multiplierBp: 10000, ranges: { '12': [300000, 500000, 700000] as [number, number, number], H: [100000, 200000, 300000] as [number, number, number] }, ...over });
const entry = (id = 'a'): RewardEntry => ({ id, source: { employmentId: id, personId: `person-${id}`, compensationId: `comp-${id}`, gradeId: null, employeeCode: id, name: id, grade: '12', basicCents: 500000, currency: 'MYR', payMode: 'monthly', hiredOn: '2020-01-01', confirmedOn: '2020-04-01', notice: false, lastPayChange: null, confirmationPayChange: false, performanceReviewId: null, performanceRating: null }, facts: { ...emptyFacts(), reviewed: true, talent: 'SCORE', performance: 'ME' }, recommendation: emptyRecommendation() });
// Serving notice: not bonus-eligible, so the lump sum applies (as today).
const leaver = (id: string, grade = '12', lumpCents: number | null = null) => { const x = entry(id); x.source.notice = true; x.source.grade = grade; x.recommendation = { ...x.recommendation, lumpCents }; return x; };
const people = () => [entry('s'), leaver('sl'), leaver('sl2', '12', 123400), (() => { const h = entry('h'); h.source.grade = 'H'; h.source.basicCents = 200000; return h; })(), leaver('hl', 'H')];

describe('251eb59b rev 2 lump-sum plan switches in the engine', () => {
  it('absent switches mean both plans pay, exactly as before', () => {
    const before = calculateRewards(people(), policy());
    const on = calculateRewards(people(), policy({ lumpPlans: { standard: true, h: true } }));
    expect(on.rows.map(r => [r.id, r.lumpEligible, r.lumpCents])).toEqual(before.rows.map(r => [r.id, r.lumpEligible, r.lumpCents]));
    expect(on.suggestedLumpCents).toBe(before.suggestedLumpCents);
    expect(before.rows.filter(r => r.lumpEligible).map(r => r.id)).toEqual(['sl', 'sl2', 'hl']);
    expect(before.lumpWorking.map(w => w.plan)).toEqual(['standard', 'h']);
  });
  it('a plan switched off pays nothing: no eligibility, no lump sum, out of the pool use, the suggestion and the working', () => {
    const before = calculateRewards(people(), policy());
    const off = calculateRewards(people(), policy({ lumpPlans: { h: false } }));
    const hl = off.rows.find(r => r.id === 'hl')!;
    expect(hl).toMatchObject({ lumpEligible: false, lumpCents: 0 });
    expect(off.budgets.h).toMatchObject({ lumpCents: 0, lumpCount: 0 });
    expect(off.budgets.h.bonusUsedCents).toBe(before.budgets.h.bonusUsedCents - before.budgets.h.lumpCents);
    expect(off.lumpWorking.map(w => w.plan)).toEqual(['standard']);
    // The suggestion is the Standard plan's own figure, no longer the minimum with JG H.
    expect(off.suggestedLumpCents).toBe(before.lumpWorking.find(w => w.plan === 'standard')!.perPersonCents);
    // Standard is untouched.
    expect(off.rows.filter(r => r.plan === 'standard').map(r => [r.id, r.lumpEligible])).toEqual([['s', false], ['sl', true], ['sl2', true]]);
    expect(off.rows.find(r => r.id === 'sl2')!.lumpCents).toBe(123400);
  });
  it('keeps a typed amount while its plan is off and restores it when switched back on', () => {
    const off = calculateRewards(people(), policy({ lumpPlans: { standard: false } }));
    const typed = off.rows.find(r => r.id === 'sl2')!;
    expect(typed.lumpCents).toBe(0); expect(typed.lumpEligible).toBe(false);
    expect(typed.recommendation.lumpCents).toBe(123400);
    // No individual-amendment flag for a plan that pays nothing.
    expect(off.flags.some(f => f.entryId === 'sl2' && f.code === 'BUD-05')).toBe(false);
    const on = calculateRewards(people(), policy({ lumpPlans: { standard: true } }));
    expect(on.rows.find(r => r.id === 'sl2')!.lumpCents).toBe(123400);
  });
  it('a withheld lump sum on a plan that is off raises no withhold exception', () => {
    const rows = people(); rows[1].recommendation = { ...rows[1].recommendation, withhold: { lump: 'Fictional reason for withholding the lump sum' } };
    expect(calculateRewards(rows, policy()).flags.some(f => f.code === 'WITHHOLD-03' && f.entryId === 'sl')).toBe(true);
    expect(calculateRewards(rows, policy({ lumpPlans: { standard: false } })).flags.some(f => f.code === 'WITHHOLD-03' && f.entryId === 'sl')).toBe(false);
  });
  it('with both plans off, a set unit amount is not checked against the budget and nobody is paid', () => {
    const off = calculateRewards(people(), policy({ lumpPlans: { standard: false, h: false }, lumpUnitCents: 999900 }));
    expect(off.rows.every(r => r.lumpCents === 0 && !r.lumpEligible)).toBe(true);
    expect(off.suggestedLumpCents).toBe(0);
    expect(off.flags.some(f => f.code === 'BUD-05' && !f.entryId)).toBe(false);
    // With a plan on, the same amount is still checked.
    expect(calculateRewards(people(), policy({ lumpUnitCents: 999900 })).flags.some(f => f.code === 'BUD-05' && !f.entryId)).toBe(true);
  });
  it('stores the switches in the review policy and refuses anything else', () => {
    expect(policySchema.parse(policy({ lumpPlans: { h: false } })).lumpPlans).toEqual({ h: false });
    expect(policySchema.parse(policy()).lumpPlans).toBeUndefined();
    expect(() => policySchema.parse({ ...policy(), lumpPlans: { ec: false } })).toThrow();
    expect(() => policySchema.parse({ ...policy(), lumpPlans: { h: 'no' } })).toThrow();
    expect([rewardLumpPlanOn({}, 'standard'), rewardLumpPlanOn({ lumpPlans: { h: false } }, 'h'), rewardLumpPlanOn({ lumpPlans: { h: false } }, 'standard'), rewardLumpPlanOn({ lumpPlans: { standard: false } }, 'ec')]).toEqual([true, false, true, true]);
  });
});

describe('251eb59b rev 2 who may switch a plan', () => {
  const base = { kind: 'annual', status: 'draft', uploaded: false, roles: [] as string[], rewardAdmin: false, configEditor: true };
  it.each([
    ['Group Rewards', { roles: ['gr'] }, true], ['the CTRO', { roles: ['ctro'] }, true], ['HR Admin (Rewards)', { rewardAdmin: true }, true],
    ['the Company CEO', { roles: ['bu'] }, false], ['the BU CEO', { roles: ['bg'] }, false], ['the Executive Chairman', { roles: ['ec'] }, false], ['PBP', { roles: ['pbp'] }, false],
    ['Group Rewards without configuration rights', { roles: ['gr'], configEditor: false }, false],
  ] as const)('%s', (_label, over, allowed) => expect(rewardLumpPlanSwitchAllowed({ ...base, ...over })).toBe(allowed));
  it('until approved, on annual reviews that are not uploaded', () => {
    for (const status of ['draft', 'bg', 'gr', 'ctro', 'ec']) expect(rewardLumpPlanSwitchAllowed({ ...base, roles: ['gr'], status })).toBe(true);
    for (const status of ['approved', 'posted', 'withdrawn', 'rejected']) expect(rewardLumpPlanSwitchAllowed({ ...base, roles: ['gr'], status })).toBe(false);
    expect(rewardLumpPlanSwitchAllowed({ ...base, roles: ['gr'], kind: 'adhoc' })).toBe(false);
    expect(rewardLumpPlanSwitchAllowed({ ...base, roles: ['gr'], uploaded: true })).toBe(false);
  });
});

describe('251eb59b rev 2 Lump sum tile figures come from the calculated budgets', () => {
  it('gives people and total per plan and the switch state, with no arithmetic in the renderer', () => {
    const calc = calculateRewards(people(), policy({ lumpPlans: { h: false } }));
    const v = { unit: { id: 'unit', kind: 'annual', status: 'draft', revision: 1, policy: policy({ lumpPlans: { h: false } }) }, roles: ['gr'], rows: calc.rows, flags: calc.flags,
      budgets: { standard: calc.budgets.standard, h: calc.budgets.h }, suggestedLumpCents: calc.suggestedLumpCents, lumpUnitCents: calc.lumpUnitCents, suggestedMultiplierBp: calc.suggestedMultiplierBp, canSwitchLumpPlans: true } as unknown as RewardView;
    const summary = deskSummary(v);
    expect(summary.lumpPlans).toEqual({ standard: true, h: false });
    expect(summary.canSwitchLumpPlans).toBe(true);
    expect(summary.lump.byPlan).toEqual({ standard: { people: calc.budgets.standard.lumpCount, totalCents: calc.budgets.standard.lumpCents }, h: { people: 0, totalCents: 0 } });
    expect(summary.lump.totalCents).toBe(calc.budgets.standard.lumpCents);
    expect(deskSummary({ ...v, canSwitchLumpPlans: undefined } as unknown as RewardView).canSwitchLumpPlans).toBe(false);
  });
});
