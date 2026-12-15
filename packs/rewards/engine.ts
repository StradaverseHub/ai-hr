import {rewardArchitectureFlags} from './architecture-parity';
import { type RewardEntry, type RewardPolicy, type Plan, type RewardFlag, type RewardGradeCheck, type RewardPromotionOption, rewardDataChangeUnchecked, performances, policySchema, factsSchema, recommendationSchema, isSeniorPlanMember, REWARD_BUSINESS_CASE_MIN, rewardCalibrationNominated, rewardSuccessorRequired, rewardGradeLabelFor, rewardGradeValid, rewardUpgrading, rewardIrErActive, rewardNormalisedGrade, rewardLumpPlanOn, type RewardGradeLabel } from './model';
import { baselineRewardLimits, limitFlagText, limitNumber, limitSeverity, limitValue, type RewardLimits } from './limit-controls-model';
import { rewardPoolAdjustments, rewardTransferFlagMessage } from './budget-sharing-model';

/** BigInt intermediates prevent precision loss while keeping JSON outputs as safe integers. */
export function ratio(n: number, a: number, b: number, round: 'floor' | 'nearest' = 'floor'): number {
  if (![n, a, b].every(Number.isSafeInteger) || n < 0 || a < 0 || b <= 0) throw new Error('Invalid reward arithmetic input.');
  const den = BigInt(b), numerator = BigInt(n) * BigInt(a);
  const value = Number((numerator + (round === 'nearest' ? den / BigInt(2) : BigInt(0))) / den);
  if (!Number.isSafeInteger(value)) throw new Error('Reward calculation exceeds the supported amount.');
  return value;
}
// The reference rounds increases to whole RM and floors bonus awards to whole RM.
export const increase = (cents: number, bp: number) => ratio(cents, bp, 1_000_000, 'nearest') * 100;
export const sum = (values: number[]) => values.reduce((a, b) => { const n = a + b; if (!Number.isSafeInteger(n)) throw new Error('Reward total exceeds the supported amount.'); return n; }, 0);
const dateNumber = (s: string) => Date.parse(`${s}T00:00:00Z`) / 86_400_000;

export type CalculatedEntry = RewardEntry & {
  activeInReview:boolean; plan: Plan; incrementEligible: boolean; bonusEligible: boolean; lumpEligible: boolean;
  incrementReason: string; bonusReason: string; meritBp: number; promotionBp: number; specialBp: number;
  meritCents: number; promotionCents: number; specialCents: number; newBasicCents: number;
  bonusCents: number; standardBonusCents: number; lumpCents: number; bonusMultiplierBp: number;
  /** 37f82412 — the bonus months this person is awarded, in basis points of a month: the bonus matrix months
   *  for their grade and rating times their applied multiplier (before pro-rating for a part year). Display only. */
  bonusMonthsBp: number;
  suggestedMeritBp: number; suggestedPromotionBp: number; suggestedSpecialBp: number; suggestedSpecialCents: number;
  suggestedMultiplierBp: number; suggestedLumpCents: number; rangePosition: 'below' | 'in' | 'above';
  allowedPromotionGrades: string[];
  /** 4f76a39f — the grade (current, or the nominated one) has no salary range in this review: no merit, promotion or
   *  special adjustment is worked out and nothing is drawn from the salary pools until the range is set up. The person's
   *  basic still counts toward the pool size; bonus and lump sum are unaffected. DATA-03 is the only flag it raises. */
  rangeMissing: boolean;
  /** 045cfc16 — the current grade as System Labels › Job Grade names it ("Senior Executive"), when the grade list was read. */
  gradeLabel: string | null;
  /** 045cfc16 — the current grade is not an active System Labels grade for the company (GRADE-01). In a review in
   *  preparation nothing is worked out for the person (no increase, bonus or lump sum, nothing drawn from any pool). */
  gradeInvalid: boolean;
  /** 045cfc16 rev 2 — why the grade is invalid: no System Labels row with that code ('unknown'), the row is archived
   *  ('archived'), or it is limited to other companies ('scope'). Null when valid or unchecked. */
  gradeInvalidReason: 'unknown' | 'archived' | 'scope' | null;
  /** 045cfc16 — the New grade choices (all shown; only those with a salary range can be picked: allowedPromotionGrades). */
  promotionOptions: RewardPromotionOption[];
  /** 045cfc16 — a successor is required: the current grade is at or above Limit Controls' promotion.successorFrom. */
  successorRequired: boolean;
  /** Paid bonus divided by its actual basic, distinct from matrix months before prorating. */
  paidBonusMonthsBp: number;
  /** 8ad87ae8 — the latest basic-salary change inside the exclusion window, and whether Group Rewards kept the
   *  person eligible anyway. `bonusBasicCents` is the basic the bonus is worked on: the adjusted basic after
   *  such a change, otherwise the snapshot basic. */
  payChange: { on: string; kind: string | null } | null; payWindowKept: boolean; bonusBasicCents: number;
};
/** 8ad87ae8 — the increment reasons that mean "salary adjusted inside the exclusion window". */
export const payWindowReasons = ['Confirmation included a pay change', 'Pay change in the exclusion window'];
/** 189d139a: `ownPools` / `ownBonusPoolCents` are the plan's pools before budget-sharing transfers; set only for a review
 *  in a Business Unit with a budget-sharing exemption (limits.transfers), where `pools` / `bonusPoolCents` are after them. */
export type PlanBudget = { ownPools?: number[]; ownBonusPoolCents?: number; excludedCount: number; excludedPayrollCents: number; irErCount: number; irErPayrollCents: number; payrollCents: number; pools: number[]; used: number[]; bonusPayrollCents: number; bonusPoolCents: number; bonusUsedCents: number; standardBonusCents: number; increasesCents: number; reductionsCents: number; lumpCents: number; lumpCount: number; balanceCents: number };
export const blankBudget = (): PlanBudget => ({ excludedCount: 0, excludedPayrollCents: 0, irErCount: 0, irErPayrollCents: 0, payrollCents: 0, pools: [0, 0, 0], used: [0, 0, 0], bonusPayrollCents: 0, bonusPoolCents: 0, bonusUsedCents: 0, standardBonusCents: 0, increasesCents: 0, reductionsCents: 0, lumpCents: 0, lumpCount: 0, balanceCents: 0 });

/** 328ebe84 — defensive invariant: a salary review never lowers basic salary. Every component is >= 0
 *  today, so this only fires on a forged or corrupted row; any block flag refuses submit, approval and posting. */
export const salaryReductionFlags = (rows: Pick<CalculatedEntry, 'id' | 'source' | 'newBasicCents'>[]): RewardFlag[] =>
  rows.filter(x => x.newBasicCents < x.source.basicCents).map(x => ({ severity: 'block', code: 'SAL-01', message: 'Salary reductions are not allowed in the salary review.', entryId: x.id }));

export type RewardMultiplierSuggestion = ReturnType<typeof calculateRewards>['suggestion'];
/** `limits` are the review's confirmed Limit Controls (board fc804e8c). Absent means the baseline: the engine
 *  constants with pools and lump-sum settings from the policy, which is exactly the behaviour before Limit Controls. */
export type RewardCalculationControls = { bonusPools?:{standard:number;h:number}; poolStatus?: 'not-set' | 'provisional' | 'final' | 'legacy'; seniorAwards?: Record<string,{newBasicCents:number;bonusCents:number}>; limits?: RewardLimits;
  /** 5cbc73b6 — the company's Bonus structure from Organisation & route (board ae15b9d4), when that flag is read. */
  bonusStructure?: 'standard' | 'branch' | null;
  /** e87723c4 — STAR / SSTAR below the CR floor. 'flag' (the default, owner plan of 2 December 2026): each is flagged
   *  CATCHUP-01 as a catch-up candidate and no catch-up amount is added; the top-up to the range minimum stays.
   *  'cohort': the earlier special-pool cohort catch-up, kept only for reviews released before that change
   *  (reward_catch_up_legacy, migration 8130) so their amounts never move. */
  catchUp?: 'flag' | 'cohort';
  /** 045cfc16 — System Labels › Job Grade (one tenant-wide read). Absent: no grade check and the earlier allowed list
   *  (the numbered grades with a salary range), which off-cycle and older callers keep. */
  grades?: RewardGradeCheck };
/** 5cbc73b6 — the one accessor for "is this company on the branch-factor bonus structure". Pricing follows the
 *  company's Bonus structure chosen on Organisation & route, never the company's name. That flag is owned by the
 *  Organisation & route lane (ae15b9d4) and is not on this base yet: until a caller passes it, the review's own
 *  structure (the type of its bound bonus library) is used, which is today's behaviour. */
export function rewardBonusStructure(policy: Pick<RewardPolicy, 'bonusStructure'>, companyStructure?: 'standard' | 'branch' | null): 'standard' | 'branch' {
  return companyStructure ?? policy.bonusStructure;
}
export function calculateRewards(entries: RewardEntry[], input: RewardPolicy, controls:RewardCalculationControls = {}) {
  const parsed = policySchema.parse(input);
  const limits = controls.limits ?? baselineRewardLimits(parsed);
  // A Limit Controls version owns the pools and lump-sum settings; the stored policy keeps its own values unchanged.
  const pool = (plan: 'standard' | 'h') => (['merit', 'promotion', 'special'] as const).map(name => limitNumber(limits, `pool.${plan}.${name}`)) as [number, number, number];
  const policy: RewardPolicy = limits.source === 'version'
    ? { ...parsed, standardPools: pool('standard'), hPools: pool('h'), lumpShareBp: limitNumber(limits, 'lump.share'), lumpStepCents: limitNumber(limits, 'lump.step'), lumpCapCents: limitValue(limits, 'lump.cap') }
    : parsed;
  const versioned = limits.source === 'version';
  const promotionIncrementBp = limitNumber(limits, 'promotion.increment'), maxGrades = limitNumber(limits, 'promotion.maxGrades'), maxGrade = limitNumber(limits, 'promotion.maxGrade');
  const successorFrom = limitNumber(limits, 'promotion.successorFrom');
  const gradeCheck = controls.grades;
  /** 045cfc16: people whose invalid grade means nothing is worked out (a review in preparation only). */
  const zeroed = new Set<string>();
  const crFloorBp = limitNumber(limits, 'catchUp.crFloor'), withoutPromotionBp = limitNumber(limits, 'increase.withoutPromotion'), withPromotionBp = limitNumber(limits, 'increase.withPromotion');
  const poolCapBp = limitNumber(limits, 'bonus.poolCap'), underUseBp = limitNumber(limits, 'bonus.underUse'), ceilingMonthsBp = limitNumber(limits, 'bonus.individualCeiling');
  const flags: RewardFlag[] = [];
  const add = (severity: RewardFlag['severity'], code: string, message: string, entryId?: string) => flags.push({ severity, code, message, ...(entryId ? { entryId } : {}) });
  // 08405a0f: the performance year bounds proration; absent, the calendar year (today's rule).
  const start = policy.performanceYearFrom ?? `${policy.year}-01-01`, end = policy.performanceYearTo ?? `${policy.year}-12-31`, yearDays = dateNumber(end) - dateNumber(start) + 1;
  // 08405a0f: confirmed on or after this date with a pay change: no increment; absent, the exclusion window start (today's rule).
  const confirmationPayChangeFrom = policy.confirmationPayChangeFrom ?? policy.blockedFrom;
  const branchStructure = rewardBonusStructure(policy, controls.bonusStructure) === 'branch';
  const cohortCatchUp = controls.catchUp === 'cohort';
  /** 045cfc16 rev 2 — the ranked ladder: active System Labels grades available to the company with a rank above 0, in rank
   *  order (code breaks ties), one row per code. Built once per calculation. */
  const ladder: { g: RewardGradeLabel; code: string }[] = [];
  if (gradeCheck) {
    const seen = new Set<string>();
    for (const item of gradeCheck.list.filter(g => g.rank > 0 && rewardGradeValid(g, gradeCheck.companyId)).map(g => ({ g, code: rewardNormalisedGrade(g.code) }))
      .sort((a, b) => a.g.rank - b.g.rank || a.code.localeCompare(b.code))) if (!seen.has(item.code)) { seen.add(item.code); ladder.push(item); }
  }
  /** The New grade choices. With System Labels: every ladder grade ranked above the current grade, whatever the plan, with its
   *  distance in ranked grades (`steps`) and whether it moves a JG H person into a numbered grade (`crossPlan`). Jumps over
   *  promotion.maxGrades and grades above promotion.maxGrade are flagged (PRO-01), never hidden. An invalid or unranked
   *  current grade has none. Without the list: the numbered grades that have a salary range (the earlier rule, off-cycle too). */
  const promotionOptions = (grade: string, gradeRow: RewardGradeLabel | null): RewardPromotionOption[] => {
    if (!gradeCheck) {
      if (!/^\d+$/.test(grade.trim())) return [];
      const allowedStep = (to: string) => { const jump = Number(to) - Number(grade); return /^\d+$/.test(to) && Number.isInteger(jump) && jump >= 1 && jump <= maxGrades && (!versioned || Number(to) <= maxGrade); };
      return Object.keys(policy.ranges).filter(allowedStep).sort((a, b) => Number(a) - Number(b)).map(to => ({ grade: to, label: null, upgrading: rewardUpgrading(grade, to), hasRange: true }));
    }
    if (!gradeRow || !rewardGradeValid(gradeRow, gradeCheck.companyId) || !(gradeRow.rank > 0)) return [];
    const current = rewardNormalisedGrade(gradeRow.code), at = ladder.findIndex(x => x.code === current);
    if (at < 0) return [];
    return ladder.slice(at + 1).filter(x => x.g.rank > gradeRow.rank).map(({ g, code }) => ({ grade: code, label: g.label, upgrading: rewardUpgrading(current, code), hasRange: !!policy.ranges[code],
      steps: ladder.findIndex(x => x.code === code) - at, crossPlan: current === 'H' && code !== 'H' }));
  };
  const rows: CalculatedEntry[] = entries.map(e => {
    const f = factsSchema.parse(e.facts), stored = recommendationSchema.parse(e.recommendation), s = e.source;
    // 5932fc04: an active IR / ER case (public.reward_er_case, projected onto reward_entry.case_effects by migration
    // 8410) applies automatically. With the projection present the case list governs and the older erCase / erDecision marks are ignored.
    const irEr = e.caseEffects ?? null, legacyEr = !irEr && f.erCase;
    const r = irEr?.promotion && stored.promotionGrade ? { ...stored, promotionGrade: null, promotionBp: null } : stored;
    // IRER-01 (not ELIG-02): the Company CEO and BU CEO see these lines (no case details); ELIG-02 lines are the PIP decision's.
    if (irEr?.promotion && stored.promotionGrade) add('review', 'IRER-01', 'Nomination removed – IR / ER case', e.id);
    flags.push(...rewardArchitectureFlags(e.id,s));
    if (!Number.isSafeInteger(s.basicCents) || s.basicCents < 0) throw new Error('Invalid salary snapshot.');
    const plan: Plan = f.confidentiality === 'ec' ? 'ec' : s.grade === 'H' ? 'h' : 'standard';
    if (!f.reviewed) add('block', 'DATA-01', 'Validate the reward classification and ratings before submission.', e.id);
    if (!s.compensationId || s.basicCents <= 0 || s.currency !== 'MYR' || !['monthly', 'custom_period'].includes(s.payMode)) add('block', 'DATA-02', 'A positive MYR monthly salary record is required for this reward policy.', e.id);
    // 40bf44f7: a leaver keeps the entry and recommendation, but nothing is awarded or pooled.
    const left = !!s.leftOn && (!policy.activeAsOf||s.leftOn<=policy.activeAsOf);
    if (!left && rewardIrErActive(irEr)) add('review', 'IRER-01', 'Not eligible – IR / ER case', e.id);
    // fc1ce5ce: the sync changed the grade, salary, company or an exclusion after a recommendation was entered (DATA-06,
    // until "Checked – keep recommendation" or an edit); a person who left the review is listed (DATA-07).
    if (!left && rewardDataChangeUnchecked(f)) add('block', 'DATA-06', 'Data changed since recommendation: check it or edit it.', e.id);
    if (left) add('review', 'DATA-07', `Left on ${s.leftOn}`, e.id);
    // 8ad87ae8: every in-window change when the snapshot carries the history; older snapshots only know the
    // salary record in effect on the snapshot date.
    const kept = !!policy.payWindowKeep?.[s.employmentId];
    const inWindow = (on: string) => on >= policy.blockedFrom && on <= policy.blockedTo;
    const windowChange = s.payChanges ? s.payChanges.filter(c => inWindow(c.on)).at(-1) ?? null
      : s.lastPayChange && inWindow(s.lastPayChange) ? { on: s.lastPayChange, basicCents: s.basicCents, kind: null } : null;
    const payChange = kept ? null : windowChange;
    let incrementReason = '';
    if (left) incrementReason = 'Left or moved out';
    else if (isSeniorPlanMember(policy,f,s.grade)) incrementReason = 'Senior leadership plan';
    else if (s.notice) incrementReason = 'Serving notice';
    else if (s.hiredOn >= policy.joinedBefore) incrementReason = 'Joined after the increment cutoff';
    else if (!s.confirmedOn || s.confirmedOn > policy.confirmedBy) incrementReason = 'Not confirmed by the cutoff';
    else if (!kept && s.confirmationPayChange && s.confirmedOn >= confirmationPayChangeFrom) incrementReason = 'Confirmation included a pay change';
    else if (payChange) incrementReason = 'Pay change in the exclusion window';
    else if (!f.talent) incrementReason = 'No talent rating';
    else if (irEr?.increment) incrementReason = 'IR / ER case';
    else if (legacyEr && f.erDecision !== 'in') incrementReason = 'IR / ER case held or awaiting decision';
    else if (f.pipCase && f.pipDecision !== 'lift') incrementReason = 'PIP confirmed or awaiting decision';
    else if (f.talent === 'IMPRO' || f.talent === 'PIP') incrementReason = 'Nil increment rating';
    if ((legacyEr && f.erDecision === 'pending') || (f.pipCase && f.pipDecision === 'pending')) add('block', 'ELIG-02', 'Record the BU CEO and PBP case decision.', e.id);
    if ((legacyEr && f.erDecision !== 'pending' || f.pipCase && f.pipDecision !== 'pending') && f.caseReason.length < 10) add('block', 'ELIG-02', 'Record the reason for the case decision.', e.id);
    const incrementEligible = !incrementReason;
    const senior = isSeniorPlanMember(policy, f, s.grade);
    const bonusReason = left ? 'Left or moved out' : senior ? 'Senior leadership plan' : s.notice && policy.excludeNotice !== false ? 'Serving notice' : irEr?.bonus ? 'IR / ER case' : legacyEr && policy.excludeErCase !== false ? 'IR / ER case (Data check mark)' : !s.confirmedOn || s.confirmedOn > policy.confirmedBy ? 'Not confirmed by the cutoff' : !f.performance ? 'No performance rating' : policy.minimumBonusRating!==undefined&&performances.indexOf(f.performance) < performances.indexOf(policy.minimumBonusRating) ? 'Below the minimum bonus rating' : '';
    const bonusEligible = !bonusReason;
    const range = policy.ranges[r.promotionGrade ?? s.grade];
    // 045cfc16: the current grade must be an active System Labels grade available to the company.
    const gradeRow = gradeCheck ? rewardGradeLabelFor(gradeCheck.list, s) : null;
    const gradeInvalid = !!gradeCheck && !left && !senior && plan !== 'ec' && !rewardGradeValid(gradeRow, gradeCheck.companyId);
    if (gradeInvalid) { add('block', 'GRADE-01', 'The job grade is not an active System Labels job grade for this company.', e.id); if (!gradeCheck.frozen) zeroed.add(e.id); }
    const rangeMissing = !range && incrementEligible && plan !== 'ec' && !gradeInvalid;
    if (rangeMissing) add('block', 'DATA-03', 'Configure the salary range for this grade.', e.id);
    // 4f76a39f / 045cfc16: no range, or an invalid grade in preparation, means no increase is worked out.
    const noIncrease = rangeMissing || zeroed.has(e.id);
    if (bonusEligible && !gradeInvalid && !policy.bonusMatrix[s.grade] && plan !== 'ec') add('block', 'DATA-04', 'Configure the bonus matrix for this grade.', e.id);
    const pos = range ? s.basicCents < range[0] ? 0 : s.basicCents > range[2] ? 2 : 1 : 1;
    const meritDefault = incrementEligible && f.talent && !noIncrease ? policy.meritMatrix[f.talent][pos] : 0;
    const meritBp = left || noIncrease || irEr?.increment ? 0 : plan === 'ec' ? r.meritBp ?? meritDefault : incrementEligible ? r.meritBp ?? meritDefault : 0;
    const promotionBp = !left && !noIncrease && !irEr?.increment && (incrementEligible || plan === 'ec') && r.promotionGrade ? r.promotionBp ?? promotionIncrementBp : 0;
    const successorRequired = rewardSuccessorRequired(s.grade, successorFrom);
    const options = promotionOptions(s.grade, gradeRow);
    if (r.promotionGrade && !left) {
      if (!incrementEligible && plan !== 'ec' && !irEr?.increment) add('block', 'PRO-03', 'This employee is not eligible for an annual promotion award.', e.id);
      if (gradeCheck) {
        // 045cfc16 rev 2: the jump is measured in ranked System Labels grades, not by the code's number. Over
        // promotion.maxGrades, or a numbered grade above promotion.maxGrade, is PRO-01 at its Limit Controls type.
        const target = rewardNormalisedGrade(r.promotionGrade), chosen = options.find(o => o.grade === target);
        const overSteps = !chosen || (chosen.steps ?? 0) > maxGrades, overTop = /^\d+$/.test(target) && Number(target) > maxGrade;
        if (overSteps || overTop) { const severity = limitSeverity(limits, overSteps ? 'promotion.maxGrades' : 'promotion.maxGrade'); add(severity, 'PRO-01', limitFlagText('This promotion is outside the allowed grade range', severity, 'change the promoted grade'), e.id); }
      } else {
        const jump = Number(r.promotionGrade) - Number(s.grade);
        // The highest-grade check belongs to Limit Controls versions; the baseline keeps the earlier grade-step check only.
        if (!Number.isInteger(jump) || jump < 1 || jump > maxGrades || versioned && Number(r.promotionGrade) > maxGrade) { const severity = limitSeverity(limits, jump > maxGrades || !Number.isInteger(jump) || jump < 1 ? 'promotion.maxGrades' : 'promotion.maxGrade'); add(severity, 'PRO-01', limitFlagText('This promotion is outside the allowed grade range', severity, 'change the promoted grade'), e.id); }
      }
      // 045cfc16 rev 2: a JG H person nominated into a numbered grade. The plan stays JG H for this year, so the JG H
      // promotion pool funds it; Group Rewards sees it as an exception.
      if (rewardNormalisedGrade(s.grade) === 'H' && rewardNormalisedGrade(r.promotionGrade) !== 'H') add('exception', 'PRO-06', 'Cross-plan promotion: a JG H person nominated into a numbered grade.', e.id);
      // 6cf6ad1c (v42 PRO-02 / successor rule): the business case is needed only outside talent calibration, and a role at
      // JG 16 or above needs a successor (PRO-04). Both read only the entry; amounts are unchanged.
      if (r.reason.length < REWARD_BUSINESS_CASE_MIN && !rewardCalibrationNominated(s)) add('block', 'PRO-02', 'A promotion needs a business case of at least 30 characters.', e.id);
      if (successorRequired && !r.successorEmploymentId) add('block', 'PRO-04', `A promotion from JG ${successorFrom} or above needs a successor for the current role.`, e.id);
      // 045cfc16: a nomination outside talent calibration is an exception that travels with the pack.
      if (!rewardCalibrationNominated(s) && r.promotionSource !== 'calibration') add('exception', 'PRO-05', 'Promotion nominated outside talent calibration.', e.id);
    }
    if (!left && !noIncrease && r.meritBp != null && r.meritBp !== meritDefault && plan !== 'ec') add('exception', 'POOL-05', 'Individual merit differs from the matrix.', e.id);
    if (!left && !noIncrease && r.promotionBp != null && r.promotionBp !== promotionIncrementBp && r.promotionGrade) { const severity = limitSeverity(limits, 'promotion.increment'); add(severity, 'POOL-05', limitFlagText('Promotion increment differs from the standard', severity, 'use the standard promotion increment'), e.id); }
    return { ...e, facts: f, recommendation: r, suggestedMeritBp: meritDefault, suggestedPromotionBp: promotionIncrementBp, suggestedSpecialBp: 0, suggestedSpecialCents: 0, suggestedMultiplierBp: 0, suggestedLumpCents: 0, rangePosition: (['below', 'in', 'above'] as const)[pos], rangeMissing, gradeLabel: gradeRow?.label ?? null, gradeInvalid, gradeInvalidReason: !gradeInvalid ? null : !gradeRow ? 'unknown' : !gradeRow.active ? 'archived' : 'scope', promotionOptions: irEr?.promotion ? [] : options, successorRequired, allowedPromotionGrades: irEr?.promotion ? [] : options.filter(o => o.hasRange).map(o => o.grade), paidBonusMonthsBp: 0, activeInReview:!left, plan, incrementEligible, bonusEligible, lumpEligible: !left && !bonusEligible && !senior && plan !== 'ec' && !legacyEr && !irEr?.bonus && !zeroed.has(e.id) && rewardLumpPlanOn(policy, plan), incrementReason, bonusReason, meritBp, promotionBp, specialBp: 0, payChange: windowChange && { on: windowChange.on, kind: windowChange.kind }, payWindowKept: kept && !!windowChange, bonusBasicCents: payChange ? payChange.basicCents : s.basicCents, meritCents: increase(s.basicCents, meritBp), promotionCents: increase(s.basicCents, promotionBp), specialCents: 0, newBasicCents: s.basicCents, bonusCents: 0, standardBonusCents: 0, lumpCents: 0, bonusMultiplierBp: 0, bonusMonthsBp: 0 };
  });
  const budgets = { standard: blankBudget(), h: blankBudget(), ec: blankBudget() };
  // 189d139a: approved budget-sharing transfers move money between companies of one Business Unit, within one budget,
  // plan and pool. Every check below (POOL-03, BUD-01, the lump-sum and multiplier suggestions, the off-cycle remainder
  // frozen at posting) then uses each company's pool after transfers. A review outside such a Business Unit has no
  // transfers, so nothing changes for it.
  const sharing = limits.transfers ?? null, adjustments = rewardPoolAdjustments(sharing?.transfers);
  const inPool = (x: CalculatedEntry) => x.incrementEligible || ['Nil increment rating', 'PIP confirmed or awaiting decision'].includes(x.incrementReason) && !(x.facts.pipCase && x.facts.pipDecision === 'pending');
  for (const plan of ['standard', 'h', 'ec'] as const) {
    const group = rows.filter(x => x.plan === plan && !isSeniorPlanMember(policy,x.facts,x.source.grade)), b = budgets[plan];
    b.payrollCents = sum(group.filter(inPool).map(x => x.source.basicCents));
    const percentages = plan === 'h' ? policy.hPools : policy.standardPools;
    b.pools = percentages.map(bp => ratio(b.payrollCents, bp, 10000));
    if (sharing && plan !== 'ec') { b.ownPools = [...b.pools]; b.pools = b.pools.map((amount, i) => sum([amount, adjustments[plan].salary[i]])); }
    b.bonusPayrollCents = sum(group.filter(x => x.bonusEligible).map(x => x.bonusBasicCents));
    const excluded = group.filter(x => payWindowReasons.includes(x.incrementReason));
    b.excludedCount = excluded.length; b.excludedPayrollCents = sum(excluded.map(x => x.source.basicCents));
    // 5932fc04: people an active IR / ER case takes out of the salary-increase pool base or the eligible bonus payroll.
    const irErOut = group.filter(x => x.activeInReview && (x.caseEffects?.increment || x.caseEffects?.bonus));
    b.irErCount = irErOut.length; b.irErPayrollCents = sum(irErOut.map(x => x.source.basicCents));
    b.bonusPoolCents = plan!=='ec'&&controls.bonusPools ? controls.bonusPools[plan] : ratio(ratio(b.bonusPayrollCents, policy.patActual, policy.patTarget), policy.targetMonthsBp, 10000);
    if (sharing && plan !== 'ec') { b.ownBonusPoolCents = b.bonusPoolCents; b.bonusPoolCents = sum([b.bonusPoolCents, adjustments[plan].bonus]); }
    // STAR / SSTAR below the CR floor. Cohort mode (reviews released before e87723c4 only): the special pool funds the
    // same half-percent catch-up cohort as the reference, within each plan. Flag mode: candidates only.
    const stars = group.filter(x => x.incrementEligible && !zeroed.has(x.id) && ['STAR', 'SSTAR'].includes(x.facts.talent ?? '') && policy.ranges[x.recommendation.promotionGrade ?? x.source.grade] && x.source.basicCents * 10000 < policy.ranges[x.recommendation.promotionGrade ?? x.source.grade][1] * crFloorBp);
    const starPayroll = sum(stars.map(x => x.source.basicCents));
    const maximumNeed = Math.max(0, ...stars.map(x => Math.max(0, ratio(Math.max(0, ratio(policy.ranges[x.recommendation.promotionGrade ?? x.source.grade][1], crFloorBp, 10000) - x.source.basicCents - x.meritCents - x.promotionCents), 10000, x.source.basicCents))));
    const cohortBp = starPayroll > 0 ? Math.floor(Math.min(ratio(Math.max(0, b.pools[2]), 10000, starPayroll), maximumNeed) / 50) * 50 : 0;
    for (const x of group) {
      const r = x.recommendation, range = policy.ranges[r.promotionGrade ?? x.source.grade];
      // e87723c4: a catch-up candidate is only flagged; the Company CEO keys any catch-up as a special adjustment.
      if (!cohortCatchUp && stars.includes(x) && x.activeInReview) add('review', 'CATCHUP-01', `Catch-up candidate: ${x.facts.talent} below CR ${(crFloorBp / 10000).toFixed(2)}. No catch-up is added automatically.`, x.id);
      const catchUp = cohortCatchUp && stars.includes(x) ? increase(x.source.basicCents, x.promotionBp ? cohortBp : Math.min(cohortBp, Math.max(0, 1000 - x.meritBp))) : 0;
      const topUp = range && x.incrementEligible && !zeroed.has(x.id) ? Math.max(0, Math.ceil((range[0] - x.source.basicCents - x.meritCents - x.promotionCents - catchUp) / 100) * 100) : 0;
      x.suggestedSpecialCents = catchUp + topUp;
      x.suggestedSpecialBp = x.source.basicCents ? ratio(x.suggestedSpecialCents, 10000, x.source.basicCents, 'nearest') : 0;
      x.specialCents = !x.activeInReview || x.rangeMissing || zeroed.has(x.id) || isSeniorPlanMember(policy,x.facts,x.source.grade) ? 0 : plan === 'ec' ? increase(x.source.basicCents, r.specialBp ?? 0) : x.incrementEligible ? r.specialBp != null ? increase(x.source.basicCents, r.specialBp) : catchUp + topUp : 0;
      x.specialBp = x.source.basicCents ? ratio(x.specialCents, 10000, x.source.basicCents, 'nearest') : 0;
      if (r.withhold?.increase && x.activeInReview && !isSeniorPlanMember(policy,x.facts,x.source.grade)) {
        x.meritBp = 0; x.promotionBp = 0; x.specialBp = 0; x.meritCents = 0; x.promotionCents = 0; x.specialCents = 0;
        add('exception', 'WITHHOLD-01', `Withheld: ${r.withhold.increase}`, x.id);
      }
      x.newBasicCents = sum([x.source.basicCents, x.meritCents, x.promotionCents, x.specialCents]);
      if (!x.source.leftOn && !x.rangeMissing && !zeroed.has(x.id) && r.specialBp != null && x.specialCents !== catchUp + topUp && plan !== 'ec') add('exception', 'POOL-05', 'Special adjustment differs from the calculated amount.', x.id);
      if (plan !== 'ec' && (x.recommendation.promotionGrade ? (x.newBasicCents - x.source.basicCents) * 10000 >= x.source.basicCents * withPromotionBp : (x.newBasicCents - x.source.basicCents) * 10000 > x.source.basicCents * withoutPromotionBp)) { const severity = limitSeverity(limits, x.recommendation.promotionGrade ? 'increase.withPromotion' : 'increase.withoutPromotion'); add(severity, 'INC-01', limitFlagText('This increase is above the individual review threshold', severity, 'reduce the increase'), x.id); }
      if (range && x.newBasicCents > range[2]) add('review', 'RANGE-01', 'New salary is above the range maximum.', x.id);
    }
  }
  const bonusBase = (x: CalculatedEntry) => {
    if (!x.bonusEligible || !x.facts.performance || zeroed.has(x.id)) return 0;
    const months = policy.bonusMatrix[x.source.grade]?.[performances.indexOf(x.facts.performance)] ?? 0;
    const days = Math.max(0, Math.min(yearDays, dateNumber(end) - Math.max(dateNumber(start), dateNumber(x.source.hiredOn)) + 1));
    return ratio(ratio(x.bonusBasicCents, months, 10000), days, yearDays);
  };
  // A single unit multiplier must fit BOTH independently funded plans. EC never consumes either pot.
  const affordableBy = Object.fromEntries((['standard', 'h'] as const).map(plan => { const cost = sum(rows.filter(x => x.plan === plan).map(bonusBase)); return [plan, cost > 0 ? ratio(Math.max(0, budgets[plan].bonusPoolCents), 10000, cost) : null]; })) as Record<'standard' | 'h', number | null>;
  const affordable = Object.values(affordableBy).filter((bp): bp is number => bp != null);
  const suggestedMultiplierBp = affordable.length ? Math.floor(Math.min(...affordable) / 100) * 100 : 0;
  // bcd7cc0f: the inputs of the suggestion, as rates only (no money beyond the budget tab's own figures).
  const suggestion = { patActualMissing: policy.patActual === 0, achievementBp: ratio(policy.patActual, 10000, policy.patTarget), targetMonthsBp: policy.targetMonthsBp,
    poolMultiplierBp: ratio(policy.patActual, policy.targetMonthsBp, policy.patTarget), affordableBp: affordableBy };
  for (const x of rows) {
    const r = x.recommendation;
    let multiplier = policy.multiplierBp ?? suggestedMultiplierBp;
    if (branchStructure) {
      // 5cbc73b6: as v42, the branch rating picks the column of the segment's factors, UA included (v42 PPF0 gives
      // Non-sales and Non-exec a factor at branch UA); a branch without a rating or a person without a segment is PPCH-01.
      const rating = policy.branchRatings[x.facts.branch], factors = policy.branchFactors[x.facts.segment];
      multiplier = rating && factors ? factors[performances.indexOf(rating)] : 0;
      if (x.bonusEligible && (!rating || !factors) && x.plan !== 'ec') add('block', 'PPCH-01', 'Set the branch rating and bonus segment factor.', x.id);
    }
    x.suggestedMultiplierBp = multiplier;
    x.standardBonusCents = Math.floor(ratio(bonusBase(x), multiplier, 10000) / 100) * 100;
    x.bonusMultiplierBp = r.multiplierBp ?? multiplier;
    x.bonusCents = !x.activeInReview || x.caseEffects?.bonus ? 0 : x.plan === 'ec' && r.bonusCents != null ? r.bonusCents : Math.floor(ratio(bonusBase(x), x.bonusMultiplierBp, 10000) / 100) * 100;
    x.bonusMonthsBp = x.activeInReview && x.bonusEligible && x.facts.performance ? ratio(policy.bonusMatrix[x.source.grade]?.[performances.indexOf(x.facts.performance)] ?? 0, x.bonusMultiplierBp, 10000, 'nearest') : 0;
    if (r.withhold?.bonus && x.activeInReview && !isSeniorPlanMember(policy,x.facts,x.source.grade)) { x.bonusCents = 0; x.bonusMonthsBp = 0; add('exception', 'WITHHOLD-02', `Withheld: ${r.withhold.bonus}`, x.id); }
    x.paidBonusMonthsBp = x.bonusBasicCents ? ratio(x.bonusCents, 10000, x.bonusBasicCents, 'nearest') : 0;
    if (zeroed.has(x.id)) x.bonusMonthsBp = 0;
    if (r.multiplierBp != null && r.multiplierBp !== multiplier && x.bonusEligible && x.plan !== 'ec' && !zeroed.has(x.id)) { const severity = limitSeverity(limits, 'bonus.individualMultiplier'); add(severity, 'BUD-02', limitFlagText('Individual bonus differs from the unit multiplier', severity, 'use the unit multiplier'), x.id); }
    // The individual ceiling is a Limit Controls check; the baseline keeps the earlier check set.
    if (versioned && x.activeInReview && x.plan !== 'ec' && x.bonusBasicCents > 0 && x.bonusCents * 10000 > x.bonusBasicCents * ceilingMonthsBp) { const severity = limitSeverity(limits, 'bonus.individualCeiling'); add(severity, 'BUD-03', limitFlagText('Bonus for this person is above the individual bonus ceiling', severity, 'reduce the bonus'), x.id); }
  }
  const lumpWorking = (['standard', 'h'] as const).flatMap(plan => {
    const group = rows.filter(x => x.plan === plan && !isSeniorPlanMember(policy,x.facts,x.source.grade)), count = group.filter(x => x.lumpEligible).length;
    const balanceCents = Math.max(0, budgets[plan].bonusPoolCents - sum(group.map(x => x.bonusCents)));
    const available = ratio(balanceCents, policy.lumpShareBp, 10000);
    return count ? [{ plan, count, balanceCents, perPersonCents: ratio(available, 1, count * policy.lumpStepCents) * policy.lumpStepCents }] : [];
  });
  const suggestedLumpCents = lumpWorking.length ? Math.min(...lumpWorking.map(x => x.perPersonCents), policy.lumpCapCents ?? Number.MAX_SAFE_INTEGER) : 0;
  const lumpUnitCents = policy.lumpUnitCents ?? suggestedLumpCents;
  // 251eb59b rev 2: with both plans switched off no lump sum is paid, so the unit amount is not checked against the budget.
  if (lumpUnitCents > suggestedLumpCents && (rewardLumpPlanOn(policy, 'standard') || rewardLumpPlanOn(policy, 'h'))) { const severity = limitSeverity(limits, 'lump.aboveSuggestion'); add(severity, 'BUD-05', limitFlagText('The unit lump sum is more than the remaining budget supports', severity, 'reduce the unit lump sum')); }
  if (lumpUnitCents === 0 && rows.some(x => x.lumpEligible)) add('review', 'BUD-05', `The unit lump-sum provision is withheld (RM 0)${policy.lumpReason ? `: ${policy.lumpReason}` : '.'}`);
  for (const x of rows) {
    x.suggestedLumpCents = lumpUnitCents;
    x.lumpCents = !x.activeInReview || x.caseEffects?.bonus ? 0 : x.plan === 'ec' ? x.recommendation.lumpCents ?? 0 : x.lumpEligible ? x.recommendation.lumpCents ?? lumpUnitCents : 0;
    if (x.recommendation.withhold?.lump && x.activeInReview && !isSeniorPlanMember(policy,x.facts,x.source.grade) && rewardLumpPlanOn(policy, x.plan)) { x.lumpCents = 0; add('exception', 'WITHHOLD-03', `Withheld: ${x.recommendation.withhold.lump}`, x.id); }
    if (x.lumpEligible && x.recommendation.lumpCents != null && x.lumpCents !== lumpUnitCents) { const severity = limitSeverity(limits, 'lump.individualAmendment'); add(severity, 'BUD-05', limitFlagText('Individual lump sum differs from the unit amount (RM 0 means withheld)', severity, 'use the unit amount'), x.id); }
  }
  for (const plan of ['standard', 'h', 'ec'] as const) {
    const b = budgets[plan], group = rows.filter(x => x.plan === plan);
    b.used = [sum(group.map(x => x.meritCents)), sum(group.map(x => x.promotionCents)), sum(group.map(x => x.specialCents))];
    b.standardBonusCents = sum(group.map(x => x.standardBonusCents));
    b.increasesCents = sum(group.map(x => Math.max(0, x.bonusCents - x.standardBonusCents)));
    b.reductionsCents = sum(group.map(x => Math.max(0, x.standardBonusCents - x.bonusCents)));
    b.lumpCents = sum(group.map(x => x.lumpCents)); b.lumpCount = group.filter(x => x.lumpCents > 0).length;
    b.bonusUsedCents = sum(group.map(x => x.bonusCents + x.lumpCents));
    b.balanceCents = b.bonusPoolCents - b.bonusUsedCents;
    if (plan === 'ec') continue;
    // An exemption relaxes budget caps only (the salary pools and the bonus pool cap), never any other check. Board
    // ce856fee: the company's exemption for the cycle (Configuration › Exemptions) decides when it has a row there;
    // otherwise the review's earlier own exemption applies.
    const exempt = limits.budgetExemption ?? !!policy.exemptReason, code = exempt ? 'CFG-01' : 'POOL-03', label = plan === 'h' ? 'JG H' : 'Standard';
    b.used.forEach((used, index) => { if (used > b.pools[index]) { const severity = exempt ? 'review' : limitSeverity(limits, `pool.${plan}.${(['merit', 'promotion', 'special'] as const)[index]}`); add(severity, code, limitFlagText(`${label} ${['merit', 'promotion', 'special adjustment'][index]} increases are over their separate pool${exempt ? ' (budget-cap exemption)' : ''}`, severity, 'reduce the increases')); } });
    // Compare amounts, not a ratio: positive spend against a zero pool MUST block (a cap of 0% also blocks any spend).
    if (b.bonusUsedCents * 10000 > b.bonusPoolCents * poolCapBp) { const severity = controls.poolStatus === 'final' ? 'block' : exempt ? 'review' : limitSeverity(limits, 'bonus.poolCap'); add(severity, exempt ? 'CFG-01' : 'BUD-01', limitFlagText(`${label} bonus pool is over budget${exempt && severity !== 'block' ? ' (budget-cap exemption)' : ''}`, severity, 'reduce amounts')); }
    if (b.bonusPoolCents > 0 && b.bonusUsedCents * 10000 < b.bonusPoolCents * underUseBp) { const severity = limitSeverity(limits, 'bonus.underUse'); add(severity, 'BUD-07', limitFlagText(`${label} bonus budget is under-used`, severity, 'use more of the bonus budget')); }
  }
  for(const row of rows.filter(row=>isSeniorPlanMember(policy,row.facts,row.source.grade))) {
    // Offline-confirmed Senior awards never enter any standard budget or token calculation.
    row.meritBp=0;row.promotionBp=0;row.specialBp=0;row.bonusMonthsBp=0;row.meritCents=0;row.promotionCents=0;row.specialCents=0;row.standardBonusCents=0;row.lumpCents=0;
    const award=controls.seniorAwards?.[row.id];
    row.newBasicCents=!row.activeInReview?row.source.basicCents:award?.newBasicCents??row.source.basicCents;
    row.bonusCents=!row.activeInReview?0:award?.bonusCents??0;
    row.paidBonusMonthsBp = row.bonusBasicCents ? ratio(row.bonusCents, 10000, row.bonusBasicCents, 'nearest') : 0;
  }
  // 189d139a: each approved transfer is an exception on both reviews (POOL-11), so it reaches the approval pack.
  for (const x of sharing?.transfers ?? []) if (x.status === 'approved') add('exception', 'POOL-11', rewardTransferFlagMessage(x));
  if(controls.poolStatus==='not-set') add('block','PAT-01','Enter a valid unit PAT and target before calculating the bonus pool.');
  flags.push(...salaryReductionFlags(rows));
  return { rows, budgets, flags, poolStatus:controls.poolStatus??'legacy', suggestedMultiplierBp, suggestion, suggestedLumpCents, lumpUnitCents, lumpWorking };
}
