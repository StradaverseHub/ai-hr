/** Board 045cfc16 (Rewards › Team Review): the current grade is checked against System Labels › Job Grade and named from it,
 * an invalid grade works nothing out in preparation (flag only once submitted), the New grade ladder follows System Labels
 * and Limit Controls, the successor threshold is Limit Controls' promotion.successorFrom, a nomination outside talent
 * calibration is an exception, going back to "No promotion" clears the promotion, and the calibration import pre-selects
 * the confirmed grade. Pure: the deterministic engine, the cell rules and the desk model on fictional fixtures; no database. */
import { describe, expect, it } from 'vitest';
import { calculateRewards } from '../packs/rewards/engine';
import { defaultPolicy, emptyFacts, emptyRecommendation, rewardCalibrationPreselect, rewardGradeLabelShown, rewardUpgrading, type RewardEntry, type RewardGradeLabel } from '../packs/rewards/model';
import { applyRewardCell } from '../packs/rewards/review-cell';
import { baselineRewardLimits } from '../packs/rewards/limit-controls-model';
import { flagText } from '../app/rewards/[unitId]/desk/flag-text';
import { deskRow, type RewardView } from '../app/rewards/[unitId]/desk/desk-model';

const company = 'company-a';
const range = [400000, 600000, 900000] as [number, number, number];
const grade = (code: string, label: string, over: Partial<RewardGradeLabel> = {}): RewardGradeLabel => ({ id: `g-${code}`, code: `JG ${code}`, label, rank: 0, active: true, scope: [], ...over });
const list: RewardGradeLabel[] = [
  grade('12', 'Fictional Officer'), grade('13', 'Fictional Senior Officer'), grade('14', 'Fictional Executive'), grade('15', 'Fictional Senior Executive'),
  grade('16', 'Fictional Assistant Manager'), grade('17', 'Fictional Manager'), grade('18', 'Fictional Senior Manager'), grade('19', 'Fictional Head'),
  grade('22', 'Fictional Director'), grade('23', 'Fictional Senior Director'), grade('24', 'Fictional Chief'),
  grade('AM', 'Fictional retired grade', { active: false }), grade('20', 'Fictional other company grade', { scope: ['company-b'] }),
];
const entry = (id: string, code = '14', over: Partial<RewardEntry['recommendation']> = {}, gradeId: string | null = null): RewardEntry => ({
  id, recommendation: { ...emptyRecommendation(), ...over }, facts: { ...emptyFacts(), reviewed: true, talent: 'SSTAR', performance: 'OU' },
  source: { employmentId: `emp-${id}`, personId: `person-${id}`, compensationId: `comp-${id}`, employeeCode: `E-${id}`, name: `Fictional ${id}`, grade: code, gradeId, basicCents: 731300, currency: 'MYR', payMode: 'monthly', hiredOn: '2020-01-01', confirmedOn: '2020-06-01', notice: false, lastPayChange: null, confirmationPayChange: false, performanceReviewId: null, performanceRating: null },
});
const policy = () => ({ ...defaultPolicy(2026), patActual: 100, patTarget: 100, multiplierBp: 10000,
  ranges: Object.fromEntries(['12', '13', '14', '15', '16', '17', '19', '22', '23', '24', 'AM', '20'].map(code => [code, range])) });
const run = (entries: RewardEntry[], frozen = false, grades: readonly RewardGradeLabel[] = list, limits = baselineRewardLimits(policy())) =>
  calculateRewards(entries, policy(), { limits, grades: { list: grades, companyId: company, frozen } });
const view = (entries: RewardEntry[], calc = run(entries)): RewardView => {
  const rows = calc.rows.map(r => ({ ...r, crBeforeBp: null, crAfterBp: null, totalIncreaseBp: r.meritBp + r.promotionBp + r.specialBp }));
  return { unit: { id: 'unit', kind: 'annual', status: 'draft', revision: 1, policy: policy() }, roles: ['bu'], canEdit: true, uploaded: false, approvalStageEdit: false, seniorAmountsVisible: false, route: ['bu', 'bg', 'gr', 'ctro', 'ec'],
    rows, flags: calc.flags, budgets: { standard: calc.budgets.standard, h: calc.budgets.h }, suggestedMultiplierBp: calc.suggestedMultiplierBp, suggestedLumpCents: calc.suggestedLumpCents, lumpUnitCents: calc.lumpUnitCents } as unknown as RewardView;
};
const codes = (calc: ReturnType<typeof run>, id: string) => calc.flags.filter(f => f.entryId === id).map(f => f.code);

describe('045cfc16 current grade from System Labels', () => {
  it('names a valid grade from System Labels, by grade id first and otherwise by code without "JG "', () => {
    const calc = run([entry('a', '14'), entry('b', '15', {}, 'g-15')]);
    expect(calc.rows.map(r => [r.gradeLabel, r.gradeInvalid])).toEqual([['Fictional Executive', false], ['Fictional Senior Executive', false]]);
    expect(calc.flags.some(f => f.code === 'GRADE-01')).toBe(false);
  });
  it('an unknown, archived or other-company grade is invalid: GRADE-01 and nothing worked out in preparation', () => {
    const control = run([entry('ok', '14')]).rows[0];
    expect(control.meritCents).toBeGreaterThan(0); expect(control.bonusCents).toBeGreaterThan(0);
    const calc = run([entry('ok', '14'), entry('unknown', 'ZZ'), entry('archived', 'AM'), entry('scoped', '20'), entry('archivedId', '14', {}, 'g-AM')]);
    for (const id of ['unknown', 'archived', 'scoped', 'archivedId']) {
      const row = calc.rows.find(r => r.id === id)!;
      expect(row).toMatchObject({ gradeInvalid: true, meritBp: 0, meritCents: 0, promotionCents: 0, specialCents: 0, bonusCents: 0, bonusMonthsBp: 0, lumpEligible: false, rangeMissing: false });
      expect(row.newBasicCents).toBe(row.source.basicCents);
      expect(codes(calc, id)).toEqual(['GRADE-01']);
    }
    // Only the valid person draws on the pools.
    const ok = calc.rows.find(r => r.id === 'ok')!;
    expect(calc.budgets.standard.used).toEqual([ok.meritCents, ok.promotionCents, ok.specialCents]);
    expect(calc.flags.find(f => f.code === 'GRADE-01')!.severity).toBe('block');
  });
  it('after Submit an invalid grade only blocks: submitted figures do not move', () => {
    const before = calculateRewards([entry('x', 'ZZ')], { ...policy(), ranges: { ...policy().ranges, ZZ: range } }, { limits: baselineRewardLimits(policy()) }).rows[0];
    const frozen = run([entry('x', 'ZZ')], true);
    expect(frozen.rows[0].gradeInvalid).toBe(true);
    expect(codes(frozen, 'x')).toContain('GRADE-01');
    expect(frozen.rows[0].bonusCents).toBe(before.bonusCents);
    expect(frozen.rows[0].meritCents).toBe(before.meritCents);
  });
  it('without a System Labels list the earlier rules apply and nobody is invalid', () => {
    const calc = calculateRewards([entry('x', 'ZZ')], policy(), { limits: baselineRewardLimits(policy()) });
    expect(calc.rows[0]).toMatchObject({ gradeInvalid: false, gradeLabel: null });
  });
  it('the desk row closes every amount input for an invalid grade and keeps the System Labels name', () => {
    const v = view([entry('ok', '14'), entry('bad', 'ZZ')]);
    const bad = deskRow(v, v.rows.find(r => r.id === 'bad')!, v.flags), ok = deskRow(v, v.rows.find(r => r.id === 'ok')!, v.flags);
    expect(bad).toMatchObject({ gradeInvalid: true, editable: { increase: false, bonus: false, lump: false } });
    expect(ok).toMatchObject({ gradeInvalid: false, gradeLabel: 'Fictional Executive', editable: { increase: true, bonus: true } });
    expect(flagText({ code: 'GRADE-01', message: '' })).toEqual({ key: 'invalidGrade' });
  });
});

describe('045cfc16 New grade ladder', () => {
  // Rev 2 (8 December 2026): the ladder is System Labels' rank order (rank > 0), whatever the code's number or the plan.
  const ranked: RewardGradeLabel[] = [
    grade('H', 'Fictional H grade', { rank: 11 }), grade('12', '12', { rank: 40 }), grade('13', 'Fictional Senior Officer', { rank: 41 }),
    grade('14', 'Fictional Executive', { rank: 42 }), grade('15', 'Fictional Senior Executive', { rank: 43 }), grade('16', 'Fictional Assistant Manager', { rank: 44 }),
    grade('17', 'Fictional Manager', { rank: 45 }), grade('18', 'Fictional Senior Manager', { rank: 46 }), grade('19', 'Fictional Head', { rank: 47 }),
    // Ranked below JG 12 on purpose (as on staging): rank order, not the number, decides.
    grade('21', 'Fictional Low-ranked', { rank: 39 }),
    // No rank: left out of the ladder until one is set.
    grade('22', 'Fictional Director'), grade('23', 'Fictional Senior Director'),
    grade('AM', 'Fictional retired grade', { active: false, rank: 41 }), grade('20', 'Fictional other company grade', { scope: ['company-b'], rank: 48 }),
  ];
  it('lists every active, ranked company grade above the current one, in rank order, with the steps up', () => {
    const at = (code: string, grades = ranked) => run([entry('p', code)], false, grades).rows[0];
    expect(at('17').promotionOptions).toEqual([
      { grade: '18', label: 'Fictional Senior Manager', upgrading: false, hasRange: false, steps: 1, crossPlan: false },
      { grade: '19', label: 'Fictional Head', upgrading: false, hasRange: true, steps: 2, crossPlan: false },
    ]);
    // Not limited to three grades: JG 12 sees every ranked grade above it; JG 21 (rank 39) is below it; unranked and
    // archived grades and another company's grade are never offered.
    const twelve = at('12');
    expect(twelve.promotionOptions.map(o => [o.grade, o.steps])).toEqual([['13', 1], ['14', 2], ['15', 3], ['16', 4], ['17', 5], ['18', 6], ['19', 7]]);
    expect(twelve.allowedPromotionGrades).toEqual(['13', '14', '15', '16', '17', '19']);
    expect(twelve.promotionOptions.find(o => o.grade === '13')!.upgrading).toBe(true);
    expect(at('21').promotionOptions[0]).toMatchObject({ grade: '12', steps: 1 });
    // JG H staff can be nominated into executive grades: every option is cross-plan.
    const h = at('H');
    expect(h.promotionOptions.map(o => o.grade)).toEqual(['21', '12', '13', '14', '15', '16', '17', '18', '19']);
    expect(h.promotionOptions.every(o => o.crossPlan)).toBe(true);
    // An unranked or invalid current grade has no choices.
    expect(at('22').promotionOptions).toEqual([]);
    expect(at('AM').promotionOptions).toEqual([]);
    expect(at('ZZ').promotionOptions).toEqual([]);
    expect(rewardUpgrading('16', '18')).toBe(true); expect(rewardUpgrading('13', '15')).toBe(false); expect(rewardUpgrading('H', '13')).toBe(false);
  });
  it('flags more than promotion.maxGrades ranked steps as PRO-01, an exception by default, measured by rank not by number', () => {
    const reason = 'Fictional business case of more than thirty characters.';
    const base = baselineRewardLimits(policy());
    expect(base.values['promotion.maxGrades'].type).toBe('exception'); expect(base.values['promotion.maxGrade'].type).toBe('exception');
    const three = run([entry('a', '12', { promotionGrade: '15', reason })], false, ranked);
    expect(codes(three, 'a')).not.toContain('PRO-01');
    const four = run([entry('b', '12', { promotionGrade: '16', reason })], false, ranked);
    expect(four.flags.find(f => f.code === 'PRO-01' && f.entryId === 'b')).toMatchObject({ severity: 'exception' });
    // JG 21 → JG 12 is one ranked step although the number goes down.
    expect(codes(run([entry('c', '21', { promotionGrade: '12', reason })], false, ranked), 'c')).not.toContain('PRO-01');
    // Above promotion.maxGrade (a Limit Controls value) is PRO-01 too; Group Rewards can still choose to block.
    const capped = { ...base, values: { ...base.values, 'promotion.maxGrade': { value: 18, type: 'block' as const } } };
    expect(run([entry('d', '17', { promotionGrade: '19', reason })], false, ranked, capped).flags.find(f => f.code === 'PRO-01')).toMatchObject({ severity: 'block', entryId: 'd' });
    expect(flagText({ code: 'PRO-01', message: '' })).toEqual({ key: 'promotionSteps' });
  });
  it('a JG H person nominated into a numbered grade is a cross-plan exception (PRO-06) funded by the JG H plan', () => {
    const reason = 'Fictional business case of more than thirty characters.';
    const calc = run([entry('h', 'H', { promotionGrade: '13', reason }), entry('s', '14', { promotionGrade: '15', reason })], false, ranked);
    expect(calc.flags.filter(f => f.code === 'PRO-06').map(f => [f.entryId, f.severity])).toEqual([['h', 'exception']]);
    const row = calc.rows.find(r => r.id === 'h')!;
    expect(row.plan).toBe('h');
    expect(row.promotionCents).toBeGreaterThan(0);
    expect(calc.budgets.h.used[1]).toBe(row.promotionCents);
    expect(flagText({ code: 'PRO-06', message: '' })).toEqual({ key: 'crossPlan' });
  });
  it('says why a grade is invalid: archived, limited to another company or unknown', () => {
    const calc = run([entry('a', 'AM'), entry('s', '20'), entry('u', 'ZZ'), entry('ok', '14')], false, ranked);
    expect(Object.fromEntries(calc.rows.map(r => [r.id, r.gradeInvalidReason]))).toEqual({ a: 'archived', s: 'scope', u: 'unknown', ok: null });
    const v = view([entry('a', 'AM')], calc);
    expect(deskRow(v, v.rows[0], v.flags).gradeInvalidReason).toBe('archived');
  });
  it('shows a System Labels name only when it says more than the code', () => {
    expect(rewardGradeLabelShown('15', '15')).toBeNull();
    expect(rewardGradeLabelShown('15', 'JG 15')).toBeNull();
    expect(rewardGradeLabelShown('15', ' Senior Executive ')).toBe('Senior Executive');
    expect(rewardGradeLabelShown('15', null)).toBeNull();
  });
  it('a grade chosen outside calibration is an exception (PRO-05); one from calibration is not', () => {
    const reason = 'Fictional business case of more than thirty characters.';
    const outside = run([entry('o', '14', { promotionGrade: '15', reason })]);
    expect(outside.flags.find(f => f.code === 'PRO-05')).toMatchObject({ severity: 'exception', entryId: 'o' });
    expect(flagText({ code: 'PRO-05', message: '' })).toEqual({ key: 'outsideCalibration' });
    const calibrated = entry('c', '14', { promotionGrade: '15' }); calibrated.source.onehr = { promotion: true } as never;
    const fromImport = entry('i', '14', { promotionGrade: '15', promotionSource: 'calibration', reason });
    const calc = run([calibrated, fromImport]);
    expect(calc.flags.some(f => f.code === 'PRO-05')).toBe(false);
    expect(codes(calc, 'c')).not.toContain('PRO-02');
    // Choosing a grade adds the standard increment from Limit Controls.
    expect(outside.rows[0].promotionBp).toBe(1000);
  });
  it('requires a successor from Limit Controls\' promotion.successorFrom, not a fixed JG 16', () => {
    const reason = 'Fictional business case of more than thirty characters.';
    const base = baselineRewardLimits(policy());
    const at = (from: number) => run([entry('s', '15', { promotionGrade: '16', reason })], false, list, { ...base, values: { ...base.values, 'promotion.successorFrom': { ...base.values['promotion.successorFrom'], value: from } } });
    expect(base.values['promotion.successorFrom'].value).toBe(16);
    expect(at(16).rows[0].successorRequired).toBe(false); expect(codes(at(16), 's')).not.toContain('PRO-04');
    const lower = at(15);
    expect(lower.rows[0].successorRequired).toBe(true);
    expect(lower.flags.find(f => f.code === 'PRO-04')!.message).toBe('A promotion from JG 15 or above needs a successor for the current role.');
    const v = view([entry('s', '15', { promotionGrade: '16', reason })], lower);
    expect(deskRow(v, v.rows[0], v.flags).successorRequired).toBe(true);
  });
});

describe('045cfc16 No promotion and calibration pre-selection', () => {
  it('going back to "No promotion" removes the increment, successor and business case and remembers the choice', () => {
    const e = entry('p', '16', { promotionGrade: '17', promotionBp: 1200, reason: 'Fictional business case of more than thirty characters.', successorEmploymentId: '00000000-0000-4000-8000-000000000001', promotionSource: 'calibration' });
    const cleared = applyRewardCell(e, 'promotionGrade', null).recommendation;
    expect(cleared).toMatchObject({ promotionGrade: null, promotionBp: null, reason: '', successorEmploymentId: null, promotionDeclined: true });
    expect(cleared.promotionSource).toBeUndefined();
    // Picking a grade again is a reviewer's own choice: no longer "From calibration", no longer declined.
    const chosen = applyRewardCell({ ...e, recommendation: cleared }, 'promotionGrade', '18').recommendation;
    expect(chosen).toMatchObject({ promotionGrade: '18', promotionBp: null });
    expect(chosen.promotionDeclined).toBeUndefined(); expect(chosen.promotionSource).toBeUndefined();
  });
  it('pre-selects the calibration grade only when nominated, allowed and not already chosen or declined', () => {
    const blank = emptyRecommendation();
    expect(rewardCalibrationPreselect(blank, { promotion: true, confirmedGrade: 'JG 15' }, ['15', '16'])).toBe('15');
    expect(rewardCalibrationPreselect(blank, { promotion: false, confirmedGrade: 'JG 15' }, ['15'])).toBeNull();
    expect(rewardCalibrationPreselect(blank, { promotion: true, confirmedGrade: 'JG 18' }, ['15', '16'])).toBeNull();
    expect(rewardCalibrationPreselect(blank, { promotion: true, confirmedGrade: '' }, ['15'])).toBeNull();
    expect(rewardCalibrationPreselect({ ...blank, promotionGrade: '16' }, { promotion: true, confirmedGrade: '15' }, ['15', '16'])).toBeNull();
    expect(rewardCalibrationPreselect({ ...blank, promotionDeclined: true }, { promotion: true, confirmedGrade: '15' }, ['15'])).toBeNull();
    expect(rewardCalibrationPreselect(blank, null, ['15'])).toBeNull();
  });
  it('marks a pre-selected grade "From calibration" in the desk row until a reviewer changes it', () => {
    const v = view([entry('c', '14', { promotionGrade: '15', promotionSource: 'calibration' }), entry('r', '14', { promotionGrade: '15', reason: 'Fictional business case of more than thirty characters.' })]);
    expect(deskRow(v, v.rows[0], v.flags).fromCalibration).toBe(true);
    expect(deskRow(v, v.rows[1], v.flags).fromCalibration).toBe(false);
  });
});
