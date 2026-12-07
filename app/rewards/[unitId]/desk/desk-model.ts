import type { getRewardUnit } from '@/packs/rewards/service';
import { isSeniorPlanMember, rewardCalibrationNominated, rewardDataChangeUnchecked, rewardLumpPlanOn, rewardSuccessorRequired, rewardUpgrading, type RewardFlag, type RewardPromotionOption, type Recommendation } from '@/packs/rewards/model';
import { rewardHistoryValues } from '@/packs/rewards/person-history-model';
import { payWindowReasons, sum } from '@/packs/rewards/engine';

/**
 * 37f82412 — the Review tab's People table, worked out on the server.
 *
 * Every figure here is copied from the calculated review projection (getRewardUnit): this module only picks
 * fields, filters and adds up integer cents for the Total row. It runs in server components and server
 * actions, so the client grid never calculates pay; it shows what the server returned after each save.
 */
export type RewardView = Awaited<ReturnType<typeof getRewardUnit>>;
type ViewRow = RewardView['rows'][number];

/** Quick filters above the table. They live in the address so the server filters the whole review. */
export type DeskFilters = { q?: string; f?: 'flags' | 'promotion' | 'lump'; talent?: string; perf?: string; jg?: string; plan?: 'standard' | 'h'; dept?: string; loc?: string; cc?: string };
/** v42 adds Department, Location and Cost centre (filtered on the page with the People facts) and the Lump sum chip. */
export const DESK_FILTER_KEYS = ['q', 'f', 'talent', 'perf', 'jg', 'plan', 'dept', 'loc', 'cc'] as const;
const short = (value: unknown, max = 80) => typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : undefined;
export function parseDeskFilters(raw: Partial<Record<string, unknown>>): DeskFilters {
  const f = raw.f === 'flags' || raw.f === 'promotion' || raw.f === 'lump' ? raw.f : undefined;
  const plan = raw.plan === 'standard' || raw.plan === 'h' ? raw.plan : undefined;
  return { ...(short(raw.q, 200) ? { q: short(raw.q, 200) } : {}), ...(f ? { f } : {}), ...(short(raw.talent, 10) ? { talent: short(raw.talent, 10) } : {}),
    ...(short(raw.perf, 10) ? { perf: short(raw.perf, 10) } : {}), ...(short(raw.jg, 30) ? { jg: short(raw.jg, 30) } : {}), ...(plan ? { plan } : {}),
    ...(short(raw.dept, 200) ? { dept: short(raw.dept, 200) } : {}), ...(short(raw.loc, 200) ? { loc: short(raw.loc, 200) } : {}), ...(short(raw.cc, 200) ? { cc: short(raw.cc, 200) } : {}) };
}
export function filterDeskRows<T extends Pick<ViewRow, 'id' | 'plan' | 'source' | 'facts' | 'recommendation'> & { lumpEligible?: boolean }>(rows: readonly T[], flags: readonly Pick<RewardFlag, 'entryId'>[], filters: DeskFilters, facts?: Readonly<Record<string, { department: string | null; location: string | null; costCentre: string | null }>>): T[] {
  const flagged = new Set(flags.map(flag => flag.entryId).filter(Boolean));
  const q = filters.q?.toLowerCase();
  return rows.filter(row => (!q || `${row.source.name} ${row.source.employeeCode}`.toLowerCase().includes(q))
    && (filters.f !== 'flags' || flagged.has(row.id))
    && (filters.f !== 'promotion' || !!row.recommendation.promotionGrade)
    && (filters.f !== 'lump' || !!row.lumpEligible)
    && (!filters.dept || facts?.[row.id]?.department === filters.dept)
    && (!filters.loc || facts?.[row.id]?.location === filters.loc)
    && (!filters.cc || facts?.[row.id]?.costCentre === filters.cc)
    && (!filters.talent || row.facts.talent === filters.talent)
    && (!filters.perf || row.facts.performance === filters.perf)
    && (!filters.jg || row.source.grade === filters.jg)
    && (!filters.plan || row.plan === filters.plan));
}

export type DeskFlagMark = 'block' | 'warn' | null;
/** One People-table row: values for display plus which cells the viewer may change. */
export type DeskRow = {
  id: string; name: string; employeeCode: string; grade: string; promotionGrade: string | null;
  /** 182c7136: marked "Changed in 31 Dec data" (the final data or a late refresh changed this person on a released review). */
  dataUpdated?: boolean;
  /** fc1ce5ce: joined in a sync update ("New"), and flagged "Data changed since recommendation" (DATA-06, unchecked). */
  dataNew?: boolean; dataUnchecked?: boolean;
  talent: string | null; performance: string | null; plan: 'standard' | 'h' | 'ec';
  basicCents: number; crBeforeBp: number | null;
  meritBp: number | null; promotionBp: number | null; specialBp: number | null; totalIncreaseBp: number | null;
  newBasicCents: number | null; crAfterBp: number | null;
  bonusMonthsBp: number | null; multiplierBp: number | null; bonusCents: number | null; lumpCents: number;
  /** Which values are this person's own overrides (highlighted, with Reset): stored AND different from the calculated
   *  value (4f76a39f), so a stored figure equal to the calculation is not shown as changed. */
  overrides: { meritBp: boolean; promotionBp: boolean; specialBp: boolean; multiplierBp: boolean; lumpCents: boolean; promotionGrade: boolean };
  /** The stored overrides themselves, for the edit inputs. */
  inputs: { meritBp: number | null; promotionBp: number | null; specialBp: number | null; multiplierBp: number | null; lumpCents: number | null; promotionGrade: string | null };
  editable: { increase: boolean; bonus: boolean; lump: boolean };
  promotionGrades: string[];
  /** 045cfc16 — the New grade choices in order, with System Labels names, "Upgrading" steps and whether each can be
   *  picked (a salary range exists in this review). promotionGrades lists the pickable ones. */
  promotionOptions: RewardPromotionOption[];
  /** 045cfc16 — System Labels › Job Grade name of the current grade, and whether the grade is invalid there. */
  gradeLabel: string | null; gradeInvalid: boolean;
  /** 045cfc16 rev 2 — why the grade is invalid (archived, limited to other companies, or unknown), for the hint. */
  gradeInvalidReason: 'unknown' | 'archived' | 'scope' | null;
  /** 045cfc16 — the New grade was pre-selected from talent calibration. */
  fromCalibration: boolean;
  suggested: { meritBp: number | null; promotionBp: number | null; specialBp: number | null; multiplierBp: number | null; lumpCents: number | null };
  differences: { meritBp: number | null; promotionBp: number | null; specialBp: number | null; multiplierBp: number | null; lumpCents: number | null };
  rangePosition: 'below' | 'in' | 'above';
  /** 4f76a39f — no salary range for the grade in this review: "Range missing", no increase, nothing to edit. */
  rangeMissing: boolean; bonusBasicCents: number | null; paidBonusMonthsBp: number | null; historyIncreaseBp: number | null;
  meritCents: number | null; promotionCents: number | null; specialCents: number | null; incrementCents: number | null;
  incrementReason: string; bonusReason: string; businessCase: string; note: string; withhold: NonNullable<Recommendation['withhold']>;
  erCase: boolean; pipCase: boolean; erDecision: string; pipDecision: string; caseReason: string;
  notesEditable: boolean; casesEditable: boolean; viewOnlyStage: string | null;
  /** 6cf6ad1c promotion rules: nominated in talent calibration (no business case needed); successor required from Limit
   *  Controls' promotion.successorFrom (045cfc16; JG 16 by default). */
  calibrated: boolean; successorRequired: boolean; successorEmploymentId: string | null;
  /** v42 tags: EC direct report (outside every company budget), BU CEO direct report, JG H plan, senior leadership plan. */
  tags: ('ecDr' | 'buDr' | 'jgh' | 'senior')[]; lumpEligible: boolean;
  flag: DeskFlagMark; flagCount: number; unverified: boolean; leftOn: string | null;
};

/** Whether this viewer may change recommendations in the table at the review's current step. The review
 *  owner (saveRewardEntry) still decides every save; this only decides which cells offer an input. */
export function deskCellsEditable(v: Pick<RewardView, 'uploaded' | 'canEdit' | 'roles' | 'approvalStageEdit'> & { unit: Pick<RewardView['unit'], 'kind' | 'status'> }) {
  if (v.uploaded || v.unit.kind !== 'annual' || !v.canEdit) return false;
  return v.unit.status === 'draft' || (v.unit.status === 'bg' && v.roles.includes('bg')) || !!v.approvalStageEdit;
}

/** 4f76a39f — a stored value is an override only when it differs from the calculated one. */
const differs = (stored: number | null | undefined, calculated: number) => stored != null && stored !== calculated;
export function deskRow(v: RewardView, r: ViewRow, flags: readonly RewardFlag[]): DeskRow {
  const senior = isSeniorPlanMember(v.unit.policy, r.facts, r.source.grade);
  const hidden = senior && !v.seniorAmountsVisible;
  const permitted = deskCellsEditable(v) && !senior && !r.restrictedReadOnly && !r.source.leftOn;
  const cells = permitted && r.plan !== 'ec';
  const own = flags.filter(flag => flag.entryId === r.id);
  const rec = r.recommendation;
  const history = hidden ? null : rewardHistoryValues(r);
  const grades = r.allowedPromotionGrades ?? [];
  const gradeInvalid = !!r.gradeInvalid;
  return {
    id: r.id, name: r.source.name, employeeCode: r.source.employeeCode, grade: r.source.grade, promotionGrade: rec.promotionGrade,
    dataUpdated: !!r.facts.dataUpdate,
    dataNew: !!r.facts.dataUpdate?.categories.includes('joined'), dataUnchecked: rewardDataChangeUnchecked(r.facts),
    talent: r.facts.talent, performance: r.facts.performance, plan: r.plan,
    basicCents: r.source.basicCents, crBeforeBp: r.crBeforeBp ?? null,
    meritBp: hidden ? null : r.meritBp, promotionBp: hidden ? null : r.promotionBp, specialBp: hidden ? null : r.specialBp,
    totalIncreaseBp: hidden ? null : r.totalIncreaseBp ?? null,
    newBasicCents: hidden ? null : r.newBasicCents, crAfterBp: r.crAfterBp ?? null,
    bonusMonthsBp: hidden ? null : r.bonusMonthsBp ?? null, multiplierBp: hidden ? null : r.bonusMultiplierBp, bonusCents: hidden ? null : r.bonusCents, lumpCents: r.lumpCents,
    overrides: { meritBp: differs(rec.meritBp, r.suggestedMeritBp), promotionBp: differs(rec.promotionBp, r.suggestedPromotionBp), specialBp: differs(rec.specialBp, r.suggestedSpecialBp), multiplierBp: differs(rec.multiplierBp, r.suggestedMultiplierBp), lumpCents: differs(rec.lumpCents, r.suggestedLumpCents), promotionGrade: !!rec.promotionGrade },
    inputs: { meritBp: rec.meritBp, promotionBp: rec.promotionBp, specialBp: rec.specialBp, multiplierBp: rec.multiplierBp, lumpCents: rec.lumpCents, promotionGrade: rec.promotionGrade },
    editable: {
      increase: cells && !r.rangeMissing && !gradeInvalid && !(r.payChange && payWindowReasons.includes(r.incrementReason)),
      bonus: cells && r.bonusEligible && !gradeInvalid,
      lump: cells && r.lumpEligible && !gradeInvalid,
    },
    promotionGrades: grades,
    promotionOptions: r.promotionOptions ?? grades.map(grade => ({ grade, label: null, upgrading: rewardUpgrading(r.source.grade, grade), hasRange: true })),
    gradeLabel: r.gradeLabel ?? null, gradeInvalid, gradeInvalidReason: gradeInvalid ? r.gradeInvalidReason ?? 'unknown' : null, fromCalibration: rec.promotionSource === 'calibration' && !!rec.promotionGrade,
    suggested: { meritBp: hidden ? null : r.suggestedMeritBp, promotionBp: hidden ? null : r.suggestedPromotionBp, specialBp: hidden ? null : r.suggestedSpecialBp, multiplierBp: hidden ? null : r.suggestedMultiplierBp, lumpCents: hidden ? null : r.suggestedLumpCents },
    differences: { meritBp: hidden ? null : r.meritBp - r.suggestedMeritBp, promotionBp: hidden ? null : r.promotionBp - r.suggestedPromotionBp, specialBp: hidden ? null : r.specialBp - r.suggestedSpecialBp, multiplierBp: hidden ? null : r.bonusMultiplierBp - r.suggestedMultiplierBp, lumpCents: hidden ? null : r.lumpCents - r.suggestedLumpCents },
    rangePosition: r.rangePosition ?? 'in', rangeMissing: !!r.rangeMissing, bonusBasicCents: hidden ? null : r.bonusBasicCents, paidBonusMonthsBp: history?.bonusMonthsBp ?? null, historyIncreaseBp: history?.totalIncreaseBp ?? null,
    meritCents: hidden ? null : r.meritCents, promotionCents: hidden ? null : r.promotionCents, specialCents: hidden ? null : r.specialCents, incrementCents: hidden ? null : r.newBasicCents - r.source.basicCents,
    incrementReason: r.incrementReason, bonusReason: r.bonusReason, businessCase: hidden ? '' : rec.reason, note: hidden ? '' : rec.note ?? '', withhold: hidden ? {} : rec.withhold ?? {},
    // 112d05a0: the case reason is shown to Group Rewards, the PBP, the CTRO and EC; the Company CEO and BU CEO see the outcome only.
    erCase: !!r.facts.erCase, pipCase: !!r.facts.pipCase, erDecision: r.facts.erDecision, pipDecision: r.facts.pipDecision, caseReason: hidden || !v.roles.some(role => role === 'gr' || role === 'pbp' || role === 'ctro' || role === 'ec') ? '' : r.facts.caseReason,
    notesEditable: permitted && v.capabilities?.notesAdd !== false,
    // 112d05a0: PIP and ER cases are decided by Group Rewards with the PBP; the form shows the outcome read-only to everyone else.
    casesEditable: permitted && v.unit.status === 'draft' && v.roles.includes('gr') && v.capabilities?.casesDecide !== false,
    viewOnlyStage: deskCellsEditable(v) ? null : v.unit.status === 'draft' ? v.route[0] : v.unit.status === 'approved' ? 'payroll' : v.unit.status,
    flag: own.some(flag => flag.severity === 'block') ? 'block' : own.length ? 'warn' : null, flagCount: own.length,
    unverified: !r.facts.reviewed, leftOn: r.source.leftOn ?? null,
    calibrated: rewardCalibrationNominated(r.source), successorRequired: r.successorRequired ?? rewardSuccessorRequired(r.source.grade), successorEmploymentId: hidden ? null : rec.successorEmploymentId ?? null,
    tags: [...(r.plan === 'ec' || (r as { restrictedReadOnly?: boolean }).restrictedReadOnly ? ['ecDr' as const] : []), ...(r.facts.confidentiality === 'bg' ? ['buDr' as const] : []), ...(r.plan === 'h' ? ['jgh' as const] : []), ...(senior ? ['senior' as const] : [])],
    lumpEligible: !!r.lumpEligible,
  };
}

export type DeskTotals = { people: number; basicCents: number; newBasicCents: number; bonusCents: number; lumpCents: number };
export function deskTotals(rows: readonly DeskRow[]): DeskTotals {
  return { people: rows.length, basicCents: sum(rows.map(r => r.basicCents)), newBasicCents: sum(rows.map(r => r.newBasicCents ?? r.basicCents)),
    bonusCents: sum(rows.map(r => r.bonusCents ?? 0)), lumpCents: sum(rows.map(r => r.lumpCents)) };
}

export type DeskPlanBudget = { salaryUsedCents: number; salaryPoolCents: number; bonusUsedCents: number; bonusPoolCents: number;
  /** 6cf6ad1c Section 1: merit, promotion and special adjustment use and pools, and the eligible payroll they are measured on. */
  used?: number[]; pools?: number[]; payrollCents?: number; people?: number; categoryPeople?: number[];
  /** a96e7457: distinct people with any salary increase in the plan, from the same rows as categoryPeople. */
  totalPeople?: number;
  /** a96e7457: the bonus pool's use by type, eligible payroll and balance, copied from the calculated budget, and the
   *  projection's bonus counts (null where the plan holds a record this viewer may not see). */
  bonusPayrollCents?: number; balanceCents?: number;
  bonusByType?: { standardBonusCents: number; increasesCents: number; reductionsCents: number; lumpCents: number };
  bonusCounts?: { eligible: number; increases: number; reductions: number; lump: number } | null };
/** The three summary tiles. Pools and use come straight from the calculated budgets. */
export type DeskSummary = {
  plans: Record<'standard' | 'h', DeskPlanBudget>;
  /** The unit multiplier applied (value only), or null under branch factors. */
  multiplierBp: number | null;
  lump: { perPersonCents: number; people: number; totalCents: number; mode: 'auto' | 'set' | 'withhold';
    /** 251eb59b rev 2 — people paid a lump sum and the total, per plan, from the calculated budgets. */
    byPlan?: Record<'standard' | 'h', { people: number; totalCents: number }> };
  /** 251eb59b rev 2 — which plans pay a lump sum (absent or a missing plan: on), and whether this viewer may switch them. */
  lumpPlans?: Record<'standard' | 'h', boolean>;
  canSwitchLumpPlans?: boolean;
  blocks: number; warnings: number; flags: number;
  /** 045cfc16 rev 2 — the review has salary ranges (Data Centre › Salary structure); without any, no New grade can be picked. */
  rangesConfigured?: boolean;
  /** 045cfc16 rev 2 — Group Rewards only: where "Refresh source records" is (the review set-up's Data step). */
  sourceRefreshHref?: string | null;
};
export function deskSummary(v: RewardView): DeskSummary {
  // Counting people per category is display only; every amount is the calculated budget's.
  const inPlan = (p: 'standard' | 'h') => v.rows.filter(r => r.plan === p);
  const plan = (p: 'standard' | 'h'): DeskPlanBudget => ({ salaryUsedCents: sum(v.budgets[p].used), salaryPoolCents: sum(v.budgets[p].pools), bonusUsedCents: v.budgets[p].bonusUsedCents, bonusPoolCents: v.budgets[p].bonusPoolCents,
    used: [...v.budgets[p].used], pools: [...v.budgets[p].pools], payrollCents: v.budgets[p].payrollCents, people: inPlan(p).filter(r => r.incrementEligible).length,
    categoryPeople: [inPlan(p).filter(r => r.meritCents > 0).length, inPlan(p).filter(r => r.promotionCents > 0).length, inPlan(p).filter(r => r.specialCents > 0).length],
    totalPeople: inPlan(p).filter(r => r.meritCents > 0 || r.promotionCents > 0 || r.specialCents > 0).length,
    bonusPayrollCents: v.budgets[p].bonusPayrollCents, balanceCents: v.budgets[p].balanceCents,
    bonusByType: { standardBonusCents: v.budgets[p].standardBonusCents, increasesCents: v.budgets[p].increasesCents, reductionsCents: v.budgets[p].reductionsCents, lumpCents: v.budgets[p].lumpCents },
    bonusCounts: v.bonusCounts?.[p] ?? null });
  const policy = v.unit.policy;
  return {
    plans: { standard: plan('standard'), h: plan('h') },
    multiplierBp: policy.bonusStructure === 'branch' ? null : policy.multiplierBp ?? v.suggestedMultiplierBp,
    lump: { perPersonCents: v.lumpUnitCents ?? v.suggestedLumpCents, people: v.budgets.standard.lumpCount + v.budgets.h.lumpCount,
      totalCents: v.budgets.standard.lumpCents + v.budgets.h.lumpCents, mode: policy.lumpUnitCents == null ? 'auto' : policy.lumpUnitCents === 0 ? 'withhold' : 'set',
      byPlan: { standard: { people: v.budgets.standard.lumpCount, totalCents: v.budgets.standard.lumpCents }, h: { people: v.budgets.h.lumpCount, totalCents: v.budgets.h.lumpCents } } },
    lumpPlans: { standard: rewardLumpPlanOn(policy, 'standard'), h: rewardLumpPlanOn(policy, 'h') },
    canSwitchLumpPlans: !!(v as { canSwitchLumpPlans?: boolean }).canSwitchLumpPlans,
    blocks: v.flags.filter(f => f.severity === 'block').length,
    warnings: v.flags.filter(f => f.severity === 'exception' || f.severity === 'warning').length,
    flags: v.flags.length,
    rangesConfigured: Object.keys(policy.ranges ?? {}).length > 0,
    sourceRefreshHref: v.roles.includes('gr') ? `/admin/rewards/review-setup/${encodeURIComponent(v.unit.id)}?step=data` : null,
  };
}
