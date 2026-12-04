/** Board 045cfc16 (Rewards › Team Review): the current grade is checked against System Labels › Job Grade and named from it,
 * an invalid grade works nothing out in preparation (flag only once submitted), the New grade ladder follows System Labels
 * and Limit Controls, the successor threshold is Limit Controls' promotion.successorFrom, a nomination outside talent
 * calibration is an exception, going back to "No promotion" clears the promotion, and the calibration import pre-selects
 * the confirmed grade. Pure: the deterministic engine, the cell rules and the desk model on fictional fixtures; no database. */
import { describe, expect, it } from 'vitest';
import { calculateRewards } from '../packs/rewards/engine';
import { defaultPolicy, emptyFacts, emptyRecommendation, rewardCalibrationPreselect, rewardUpgrading, type RewardEntry, type RewardGradeLabel } from '../packs/rewards/model';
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
  it('lists active company grades 1 to 3 above, in order, with names, Upgrading steps and whether a range exists', () => {
    const at = (code: string, grades = list) => run([entry('p', code)], false, grades).rows[0];
    expect(at('14').promotionOptions).toEqual([
      { grade: '15', label: 'Fictional Senior Executive', upgrading: false, hasRange: true },
      { grade: '16', label: 'Fictional Assistant Manager', upgrading: false, hasRange: true },
      { grade: '17', label: 'Fictional Manager', upgrading: true, hasRange: true },
    ]);
    // JG 18 has no range: listed, not allowed; JG 20 belongs to another company; JG 21 does not exist.
    const sixteen = at('16');
    expect(sixteen.promotionOptions.map(o => [o.grade, o.hasRange])).toEqual([['17', true], ['18', false], ['19', true]]);
    expect(sixteen.allowedPromotionGrades).toEqual(['17', '19']);
    expect(at('12').promotionOptions.find(o => o.grade === '13')!.upgrading).toBe(true);
    // The highest grade is Limit Controls' promotion.maxGrade (JG 23): JG 24 is never offered.
    expect(at('22').promotionOptions.map(o => o.grade)).toEqual(['23']);
    // JG H and other unnumbered grades have no promotion option here.
    expect(at('H', [...list, grade('H', 'Fictional H grade')]).promotionOptions).toEqual([]);
    expect(rewardUpgrading('16', '18')).toBe(true); expect(rewardUpgrading('13', '15')).toBe(false); expect(rewardUpgrading('H', '13')).toBe(false);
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
