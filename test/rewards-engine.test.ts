import { describe, expect, it } from 'vitest';
import { calculateRewards, salaryReductionFlags } from '../packs/rewards/engine';
import { isSalaryReductionAttempt, recommendationSchema, defaultPolicy, policySchema, emptyFacts, emptyRecommendation, transition, visibleEntry, type RewardEntry } from '../packs/rewards/model';

const policy = () => ({ ...defaultPolicy(2026), patActual: 100, patTarget: 100, ranges: { '12': [300000, 500000, 700000] as [number, number, number], H: [100000, 200000, 300000] as [number, number, number] } });
const entry = (id = 'a'): RewardEntry => ({ id, source: { employmentId: id, personId: `person-${id}`, compensationId: `comp-${id}`, gradeId: null, employeeCode: id, name: id, grade: '12', basicCents: 500000, currency: 'MYR', payMode: 'monthly', hiredOn: '2020-01-01', confirmedOn: '2020-04-01', notice: false, lastPayChange: null, confirmationPayChange: false, performanceReviewId: null, performanceRating: null }, facts: { ...emptyFacts(), reviewed: true, talent: 'SCORE', performance: 'ME' }, recommendation: emptyRecommendation() });

describe('Reward Desk deterministic calculation and confidentiality', () => {
  it('prices matrix merit and bonus within independent pools', () => {
    const r = calculateRewards([entry()], policy());
    expect(r.rows[0].meritCents).toBe(22500);
    expect(r.budgets.standard.pools).toEqual([25000, 5000, 5000]);
    expect(r.rows[0].bonusCents).toBe(997500);
    expect(r.flags.filter(f => f.severity === 'block')).toEqual([]);
  });
  it('matches the attached Reward Desk v3.3 reference on a shared, fictional standard-plan calculation', () => {
    const star = entry('star'); star.source.basicCents = 400000; star.facts.talent = 'STAR';
    const nominee = entry('nominee'); nominee.recommendation.promotionGrade = '13';
    nominee.recommendation.reason = 'Fictional business case for a sustained increase in role scope.';
    const outside = entry('outside'); outside.source.notice = true;
    const baseline = policy();
    const ranges = { ...baseline.ranges, '13': [300000, 600000, 900000] as [number, number, number] };
    // Reference inputs: RM 9,000 eligible payroll, PAT 100%, two months, and 1.5 matrix months.
    // The offline reference rounds cohort catch-up down to 0.5 percentage points and the lump to RM 50.
    // e87723c4: the reference's cohort catch-up is kept only for reviews released before that change ('cohort').
    const calculated = calculateRewards([star, nominee, outside], { ...baseline, ranges, multiplierBp: 10000 }, { catchUp: 'cohort' });
    expect(calculated.budgets.standard).toMatchObject({ payrollCents: 900000, pools: [45000, 9000, 9000],
      used: [46500, 50000, 8000], bonusPoolCents: 1800000, bonusUsedCents: 1800000 });
    expect(calculated.suggestedMultiplierBp).toBe(13300);
    expect(calculated.suggestedLumpCents).toBe(450000);
    expect(calculated.rows[0]).toMatchObject({ meritCents: 24000, specialCents: 8000, newBasicCents: 432000, bonusCents: 600000 });
    expect(calculated.rows[1]).toMatchObject({ meritCents: 22500, promotionCents: 50000, newBasicCents: 572500, bonusCents: 750000 });
    expect(calculated.rows[2]).toMatchObject({ bonusCents: 0, lumpCents: 450000 });
    expect(calculated.flags.filter(flag => flag.code === 'POOL-03' && flag.severity === 'block')).toHaveLength(2);
  });
  it('positive bonus on a zero budget blocks instead of dividing to zero', () => {
    const p = { ...policy(), patActual: 0, multiplierBp: 10000 };
    const r = calculateRewards([entry()], p);
    expect(r.budgets.standard.bonusPoolCents).toBe(0);
    expect(r.budgets.standard.bonusUsedCents).toBeGreaterThan(0);
    expect(r.flags).toContainEqual(expect.objectContaining({ code: 'BUD-01', severity: 'block' }));
  });
  it('budget exemptions lift only budget caps', () => {
    const e = entry(); e.facts.pipCase = true;
    const r = calculateRewards([e], { ...policy(), patActual: 0, multiplierBp: 10000, exemptReason: 'Acquisition integration' });
    expect(r.flags).toContainEqual(expect.objectContaining({ code: 'CFG-01', severity: 'review' }));
    expect(r.flags).toContainEqual(expect.objectContaining({ code: 'ELIG-02', severity: 'block' }));
  });
  it('does not use EC salary or bonus in standard or H budgets', () => {
    const ec = entry('ec'); ec.facts.confidentiality = 'ec'; ec.recommendation.bonusCents = 9999999; ec.recommendation.meritBp = 9000;
    const r = calculateRewards([entry(), ec], policy());
    expect(r.budgets.standard.payrollCents).toBe(500000);
    expect(r.budgets.ec.bonusUsedCents).toBe(9999999);
    expect(r.flags.some(f => f.code === 'INC-01' && f.entryId === ec.id)).toBe(false);
  });
  it('separates H increment pools while applying the same merit matrix', () => {
    const h = entry('h'); h.source.grade = 'H'; h.source.basicCents = 200000;
    const r = calculateRewards([entry(), h], policy());
    expect(r.budgets.h.pools).toEqual([10000, 2000, 2000]);
    expect(r.rows[1].meritBp).toBe(r.rows[0].meritBp);
  });
  it('chooses the limiting bonus multiplier across the independent plans', () => {
    const h = entry('h'); h.source.grade = 'H'; h.source.basicCents = 200000; h.facts.performance = 'OU';
    const r = calculateRewards([entry(), h], policy());
    expect(r.suggestedMultiplierBp).toBe(10000);
    expect(r.budgets.h.bonusUsedCents).toBeLessThanOrEqual(r.budgets.h.bonusPoolCents);
  });
  it('distributes a BU-specific balance equally, with zero and individual deviations explicit', () => {
    const a = entry('a'), b = entry('b'); a.source.notice = true; b.source.notice = true;
    const p = { ...policy(), multiplierBp: 10000 };
    const r = calculateRewards([entry(), a, b], p);
    expect(r.suggestedLumpCents).toBe(125000);
    expect(r.rows.slice(1).map(x => x.lumpCents)).toEqual([125000, 125000]);
    a.recommendation.lumpCents = 0;
    const overridden = calculateRewards([entry(), a, b], p);
    expect(overridden.rows[1].lumpCents).toBe(0);
    expect(overridden.flags).toContainEqual(expect.objectContaining({ severity: 'exception', code: 'BUD-05', entryId: 'a' }));
    expect(overridden.budgets.standard.bonusUsedCents).toBe(875000);
  });
  it('lump sum takes the minimum across the two plans, not money from another plan', () => {
    const a = entry('a'); a.source.notice = true;
    const h = entry('h'); h.source.grade = 'H'; h.source.basicCents = 200000;
    const hl = entry('hl'); hl.source.grade = 'H'; hl.source.notice = true;
    const r = calculateRewards([entry(), a, h, hl], { ...policy(), multiplierBp: 10000 });
    expect(r.suggestedLumpCents).toBe(200000);
    expect(r.rows.filter(x => x.lumpEligible).map(x => x.lumpCents)).toEqual([200000, 200000]);
  });
  it('named Senior Plan membership does not exclude an unselected employee of the same grade', () => {
    const selected = entry('selected'), ordinary = entry('ordinary');
    for (const row of [selected, ordinary]) row.source.grade = '21';
    selected.facts.seniorPlan = true;
    const result = calculateRewards([selected, ordinary], { ...policy(), seniorMembershipMode: 'named-members', seniorGrades: ['21'] });
    expect(result.rows[0].bonusEligible).toBe(false);
    expect(result.rows[0].lumpEligible).toBe(false);
    expect(result.rows[1].bonusEligible).toBe(true);
    expect(result.rows[0].incrementEligible).toBe(false);
    expect(result.rows[1].incrementEligible).toBe(true);
  });
  it('preserves a saved legacy grade rule until conversion is explicitly adopted', () => {
    const row = entry('legacy'); row.source.grade = '21';
    const saved = { ...policy(), seniorGrades: ['21'] }; delete saved.seniorMembershipMode;
    expect(policySchema.parse(saved)).toEqual(saved);
    expect(policySchema.parse(saved)).not.toHaveProperty('seniorMembershipMode');
    const historical = calculateRewards([row], saved);
    expect(historical.rows[0].bonusEligible).toBe(false);
    expect(historical.rows[0].bonusReason).toBe('Senior leadership plan');
    expect(calculateRewards([row], { ...saved, seniorMembershipMode: 'named-members' }).rows[0].bonusEligible).toBe(true);
  });
  it('fc1ce5ce: a data change after a recommendation blocks (DATA-06) until it is checked or edited', () => {
    const changed = entry('changed'), checked = entry('checked'), plain = entry('plain');
    const update = { runId: '00000000-0000-4000-8000-000000000001', asOf: '2026-12-06', categories: ['grade'] as string[], recommended: true };
    changed.facts.dataUpdate = update as never;
    checked.facts.dataUpdate = { ...update, checkedAt: '2026-12-06T03:00:00Z', checkedHow: 'kept' } as never;
    plain.facts.dataUpdate = { ...update, recommended: undefined } as never;
    const r = calculateRewards([changed, checked, plain], policy());
    expect(r.flags.filter(f => f.code === 'DATA-06').map(f => [f.entryId, f.severity])).toEqual([['changed', 'block']]);
  });
  it('40bf44f7: a leaver keeps the recommendation but gets no increase, bonus or lump and leaves every pool', () => {
    const stay = entry('stay'), left = entry('left'), ec = entry('ec');
    left.source.leftOn = '2026-11-01'; left.source.leftReason = 'moved';
    left.recommendation = { ...left.recommendation, meritBp: 800, promotionGrade: '13', promotionBp: 1000, reason: 'A retained business case for the record only' };
    ec.facts.confidentiality = 'ec'; ec.source.leftOn = '2026-11-01'; ec.source.leftReason = 'terminated';
    ec.recommendation = { ...ec.recommendation, meritBp: 900, bonusCents: 500000, lumpCents: 10000, specialBp: 100 };
    const alone = calculateRewards([stay], policy()), r = calculateRewards([stay, left, ec], policy());
    for (const x of r.rows.filter(x => x.id !== 'stay')) {
      expect(x).toMatchObject({ incrementEligible: false, bonusEligible: false, lumpEligible: false, incrementReason: 'Left or moved out', bonusReason: 'Left or moved out', meritCents: 0, promotionCents: 0, specialCents: 0, bonusCents: 0, lumpCents: 0 });
      expect(x.newBasicCents).toBe(x.source.basicCents);
    }
    expect(r.rows.find(x => x.id === 'left')!.recommendation.meritBp).toBe(800);
    expect(r.budgets.standard.payrollCents).toBe(alone.budgets.standard.payrollCents);
    expect(r.budgets.standard.bonusPayrollCents).toBe(alone.budgets.standard.bonusPayrollCents);
    // fc1ce5ce: a leaver raises only the DATA-07 "Left the review" note (review, never a block).
    expect(r.flags.filter(f => f.entryId === 'left' || f.entryId === 'ec').map(f => [f.entryId, f.code, f.severity, f.message])).toEqual([['left', 'DATA-07', 'review', 'Left on 2026-11-01'], ['ec', 'DATA-07', 'review', 'Left on 2026-11-01']]);
  });
  it('keeps ER, senior leadership and EC out of the ordinary lump sum', () => {
    const er = entry('er'); er.facts.erCase = true;
    const senior = entry('senior'); senior.facts.seniorPlan = true;
    const ec = entry('ec'); ec.facts.confidentiality = 'ec'; ec.source.notice = true;
    expect(calculateRewards([er, senior, ec], policy()).rows.every(x => !x.lumpEligible)).toBe(true);
  });
  it('branch structure requires explicit segment and branch rating', () => {
    const e = entry(); const p = { ...policy(), bonusStructure: 'branch' as const };
    expect(calculateRewards([e], p).flags).toContainEqual(expect.objectContaining({ code: 'PPCH-01', severity: 'block' }));
    e.facts.branch = 'North'; e.facts.segment = 'Sales';
    p.branchRatings = { North: 'ME' }; p.branchFactors = { Sales: [0, 5000, 12000, 15000, 20000] };
    expect(calculateRewards([e], p).rows[0].bonusCents).toBe(900000);
  });
  it('supports leap years and never pays a negative joiner proration', () => {
    const e = entry(); e.source.hiredOn = '2024-12-31';
    expect(calculateRewards([e], { ...policy(), year: 2024, multiplierBp: 10000 }).rows[0].bonusCents).toBe(2000);
    e.source.hiredOn = '2025-01-01';
    expect(calculateRewards([e], { ...policy(), year: 2024, multiplierBp: 10000 }).rows[0].bonusCents).toBe(0);
  });
  it('rejects NaN, negative and fractional-cents inputs', () => {
    for (const n of [NaN, -1, .5, Infinity]) {
      const e = entry(); e.recommendation.lumpCents = n;
      expect(() => calculateRewards([e], policy())).toThrow();
    }
  });
  it('does not let an ineligible annual promotion change the employment grade', () => {
    const e = entry(); e.source.notice = true; e.recommendation.promotionGrade = '13'; e.recommendation.reason = 'Expanded responsibilities for the proposed role';
    expect(calculateRewards([e], policy()).flags).toContainEqual(expect.objectContaining({ code: 'PRO-03', severity: 'block' }));
  });
  it('withholds own-person, confidential and unverified records at the server projection', () => {
    const e = entry(); expect(visibleEntry(e, ['gr'], e.source.personId)).toBe(false);
    e.facts.confidentiality = 'ec';
    for (const role of ['bu', 'bg', 'pbp', 'payroll'] as const) expect(visibleEntry(e, [role])).toBe(false);
    expect(visibleEntry(e, ['gr'])).toBe(true);
    e.facts.confidentiality = 'bg'; expect(visibleEntry(e, ['bu'])).toBe(false); expect(visibleEntry(e, ['bg'])).toBe(true);
    e.facts.reviewed = false; expect(visibleEntry(e, ['bg'])).toBe(false);
  });
  it('requires every approval stage, and never lets read-only roles submit', () => {
    let stage = transition('draft', ['bu'], 'submit');
    for (const r of ['bg', 'gr', 'ctro', 'ec'] as const) stage = transition(stage, [r], 'approve');
    expect(stage).toBe('approved');
    expect(() => transition('draft', ['pbp'], 'submit')).toThrow();
    expect(() => transition('bg', ['ec'], 'approve')).toThrow();
    expect(transition('ctro', ['ctro'], 'return')).toBe('draft');
  });
});

describe('328ebe84 no salary reduction', () => {
  it('flags a forged row whose new basic is below the snapshot basic as a blocking SAL-01 check', () => {
    const r = calculateRewards([entry('a'), entry('b')], policy());
    expect(r.flags.some(f => f.code === 'SAL-01')).toBe(false);
    const forged = r.rows.map(x => x.id === 'b' ? { ...x, newBasicCents: x.source.basicCents - 1 } : x);
    expect(salaryReductionFlags(forged)).toEqual([{ severity: 'block', code: 'SAL-01', message: 'Salary reductions are not allowed in the salary review.', entryId: 'b' }]);
    expect(salaryReductionFlags(r.rows.map(x => ({ ...x, newBasicCents: x.source.basicCents })))).toEqual([]);
  });
  it('recognises a negative merit, promotion, special or EC award as a reduction attempt, not other errors', () => {
    const attempt = (patch: Record<string, unknown>) => { try { recommendationSchema.parse({ ...emptyRecommendation(), ...patch }); return false; } catch (e) { return isSalaryReductionAttempt(e); } };
    for (const key of ['meritBp', 'promotionBp', 'specialBp', 'bonusCents', 'lumpCents']) expect(attempt({ [key]: -100 })).toBe(true);
    expect(attempt({ meritBp: 100_001 })).toBe(false);
    expect(attempt({ multiplierBp: -1 })).toBe(false);
    expect(isSalaryReductionAttempt(new Error('meritBp too small'))).toBe(false);
  });
});
