import { z, ZodError } from 'zod';

export const rewardRoles = ['bu', 'bg', 'gr', 'ctro', 'ec', 'pbp', 'payroll'] as const;
export type RewardRole = typeof rewardRoles[number];
/** Board 5785648f: the roles that can be held for a single review. Group Rewards is whole-group only
 *  (reward_group_role_grant); per-review Group Rewards seats from the old set-up can only be removed. */
export const rewardSeatRoles = rewardRoles.filter((role): role is Exclude<RewardRole, 'gr'> => role !== 'gr');
export const rewardStages = ['draft', 'bg', 'gr', 'ctro', 'ec', 'approved', 'posted', 'rejected', 'withdrawn'] as const;
export type RewardStage = typeof rewardStages[number];
export const talents = ['SSTAR', 'STAR', 'SCORE', 'IMPRO', 'PIP'] as const;
/** 179539d1 — merit matrix rows in talent order. A stored policy is jsonb, which keeps object keys
 *  sorted by length (PIP, STAR, IMPRO, SCORE, SSTAR), so its own key order is never a display order. */
export const meritMatrixRows = <T,>(matrix: Record<(typeof talents)[number], T>) => talents.map(talent => [talent, matrix[talent]] as const);
export const performances = ['UA', 'BE', 'ME', 'AE', 'OU'] as const;
export const centsSchema = z.number().int().min(0).max(100_000_000_000);
export const bpSchema = z.number().int().min(0).max(100_000);
export const isoDateSchema = z.iso.date();
const triplet = z.tuple([bpSchema, bpSchema, bpSchema]);
const five = z.tuple([bpSchema, bpSchema, bpSchema, bpSchema, bpSchema]);
type Three = [number, number, number];
type Five = [number, number, number, number, number];
export type RewardPolicy = {
  year: number; effectiveFrom: string; joinedBefore: string; confirmedBy: string; blockedFrom: string; blockedTo: string;
  unitGovernanceDigest?: string; activeAsOf?: string; minimumBonusRating?: typeof performances[number]; excludeNotice?: boolean; excludeErCase?: boolean;
  standardPools: Three; hPools: Three; meritMatrix: Record<typeof talents[number], Three>;
  bonusMatrix: Record<string, Five>; ranges: Record<string, Three>; seniorGrades: string[];
  // Absence means the persisted legacy grade rule. Never default old snapshots on parse.
  seniorMembershipMode?: 'legacy-grades' | 'named-members';
  patActual: number; patTarget: number; targetMonthsBp: number; multiplierBp: number | null;
  bonusStructure: 'standard' | 'branch'; branchFactors: Record<string, Five>; branchRatings: Record<string, typeof performances[number]>;
  lumpStepCents: number; lumpShareBp: number; lumpCapCents: number | null; lumpUnitCents: number | null; exemptReason: string;
  /** 4e3e1af7 — why the unit lump sum was set or withheld (required to withhold). Absent on older reviews. */
  lumpReason?: string;
  /** 251eb59b rev 2 — per plan, whether a lump sum is paid at all (Group Rewards, CTRO or HR Admin switch it on the Lump
   *  sum tile). Absent, or a plan absent, means on: every review keeps today's figures until a plan is switched off. */
  lumpPlans?: { standard?: boolean; h?: boolean };
  /** 8ad87ae8 — employments Group Rewards kept eligible despite a pay change in the exclusion window, with the reason.
   *  Unit-specific: never part of a shared configuration. */
  payWindowKeep?: Record<string, string>;
  /** 08405a0f — Eligibility & dates. Absent means today's rule: the confirmation-with-pay-change date is the start of
   *  the exclusion window (blockedFrom), and the performance year (bonus proration) is the calendar year. Written only
   *  when a cycle's settings differ from those defaults (app.reward_cycle_setting_save, migration 7960). */
  confirmationPayChangeFrom?: string; performanceYearFrom?: string; performanceYearTo?: string;
};
export type RewardFacts = {
  talent: typeof talents[number] | null; performance: typeof performances[number] | null;
  confidentiality: 'standard' | 'bg' | 'ec'; seniorPlan: boolean; erCase: boolean; pipCase: boolean;
  erDecision: 'pending' | 'in' | 'out'; pipDecision: 'pending' | 'lift' | 'confirm';
  caseReason: string; segment: string; branch: string; reviewed: boolean;
  /** 112d05a0 — who recorded the PIP / ER decision on the Data check and when, and the PBP it was agreed with. Set only
   *  by recordRewardCaseDecision (Group Rewards, before release); absent on older entries and on undecided cases. */
  caseDecidedBy?: string; caseDecidedAt?: string; caseAgreedWithUserId?: string | null; caseAgreedWithName?: string;
  /** 182c7136 — set when the 31 December data (or a late "Refresh 31 Dec data") changed this person on a review already
   *  released or with an approver: "Changed in 31 Dec data". Verification is kept; absent elsewhere. */
  dataUpdate?: { runId: string; asOf: string; categories: string[];
    /** fc1ce5ce — whether the person already had a recommendation when the update changed them, and when (and by whom)
     *  the reviewer checked it ("Checked – keep recommendation", or an edit of the recommendation). */
    recommended?: boolean; checkedAt?: string; checkedBy?: string; checkedHow?: 'kept' | 'edited' };
};
/** 5932fc04 — what an active IR / ER case removes: a promotion, the year-end bonus (and lump sum), the salary increment. */
export type RewardIrErEffects = { promotion: boolean; bonus: boolean; increment: boolean };
export const rewardIrErActive = (effects: RewardIrErEffects | null | undefined): boolean => !!(effects && (effects.promotion || effects.bonus || effects.increment));
export type Recommendation = {
  meritBp: number | null; promotionGrade: string | null; promotionBp: number | null; specialBp: number | null;
  multiplierBp: number | null; bonusCents: number | null; lumpCents: number | null; reason: string;
  currentRoleSummary: string; proposedRoleSummary: string;
  /** 37f82412 — a short reviewer note shown in the person panel beside the business case. Absent on older entries. */
  note?: string;
  /** Explicit award withholding; reasons remain in the submitted digest and audit. */
  withhold?: { increase?: string; bonus?: string; lump?: string };
  /** 6cf6ad1c — the successor for the role a promotion nominee holds now: an active employment in the review's
   *  business unit at the snapshot date (checked by the service). Absent on older entries; null when cleared. */
  successorEmploymentId?: string | null;
  /** 606b13aa (Reward Desk v42 Off-Cycle): the reason category of an off-cycle increment. Absent on older entries. */
  reasonCategory?: typeof offcycleReasonCategories[number];
  /** 606b13aa: this recommendation's own effective date (mid-year sets). Absent = the request's policy.effectiveFrom. */
  effectiveFrom?: string;
  /** 606b13aa: the single role change summary of an off-cycle promotion, written by the requester (no model drafts it).
   * Only this summary is kept, never the job descriptions. Absent on older entries, which keep the two summaries above. */
  roleChange?: RewardRoleChange;
  /** 045cfc16 — the new grade was pre-selected from the talent calibration result (Group Rewards' import). Absent when a
   *  reviewer chose it or on older entries. */
  promotionSource?: 'calibration';
  /** 045cfc16 — a reviewer chose "No promotion": the next calibration import does not pre-select a grade again. */
  promotionDeclined?: boolean;
};
/** 606b13aa: v42 OC_REASONS, stored as codes and displayed through Messages. */
export const offcycleReasonCategories = ['retention', 'market', 'role', 'equity', 'other'] as const;
export type RewardRoleChange = { fromTitle: string; toTitle: string; whatChanges: string; newInRole: string };
export const roleChangeSchema = z.object({
  fromTitle: z.string().trim().max(200), toTitle: z.string().trim().min(1).max(200),
  whatChanges: z.string().trim().max(4000), newInRole: z.string().trim().max(4000),
}).strict();
export const policySchema: z.ZodType<RewardPolicy> = z.object({
  year: z.number().int().min(2000).max(2200),
  effectiveFrom: isoDateSchema,
  unitGovernanceDigest:z.string().regex(/^[a-f0-9]{64}$/).optional(), activeAsOf: isoDateSchema.optional(), minimumBonusRating:z.enum(performances).optional(), excludeNotice:z.boolean().optional(), excludeErCase:z.boolean().optional(),
  joinedBefore: isoDateSchema,
  confirmedBy: isoDateSchema,
  blockedFrom: isoDateSchema,
  blockedTo: isoDateSchema,
  standardPools: triplet,
  hPools: triplet,
  meritMatrix: z.object({ SSTAR: triplet, STAR: triplet, SCORE: triplet, IMPRO: triplet, PIP: triplet }),
  bonusMatrix: z.record(z.string().min(1).max(30), five),
  ranges: z.record(z.string().min(1).max(30), z.tuple([centsSchema, centsSchema, centsSchema]).refine(v => v[0] > 0 && v[0] <= v[1] && v[1] <= v[2], 'Salary ranges must have 0 < minimum <= midpoint <= maximum')),
  seniorGrades: z.array(z.string()).max(50),
  seniorMembershipMode: z.enum(['legacy-grades', 'named-members']).optional(),
  patActual: centsSchema,
  patTarget: centsSchema.refine(v => v > 0, 'PAT target must be positive'),
  targetMonthsBp: bpSchema,
  multiplierBp: bpSchema.nullable(),
  bonusStructure: z.enum(['standard', 'branch']),
  branchFactors: z.record(z.string().min(1).max(80), five),
  branchRatings: z.record(z.string().min(1).max(100), z.enum(performances)),
  lumpStepCents: centsSchema.refine(v => v >= 1000 && v % 1000 === 0, 'Rounding must be at least RM 10, in RM 10 steps'),
  lumpShareBp: z.number().int().min(0).max(10000),
  lumpCapCents: centsSchema.nullable(),
  lumpUnitCents: centsSchema.nullable(),
  exemptReason: z.string().trim().max(2000).refine(v => !v || v.length >= 10, 'Explain the exemption in at least 10 characters'),
  lumpReason: z.string().trim().max(1000).optional(),
  lumpPlans: z.object({ standard: z.boolean().optional(), h: z.boolean().optional() }).strict().optional(),
  payWindowKeep: z.record(z.string().min(1).max(64), z.string().trim().min(10).max(1000)).optional(),
  confirmationPayChangeFrom: isoDateSchema.optional(), performanceYearFrom: isoDateSchema.optional(), performanceYearTo: isoDateSchema.optional(),
}).strict().refine(p => p.blockedFrom <= p.blockedTo, 'Invalid off-cycle exclusion window')
  .refine(p => (p.performanceYearFrom === undefined) === (p.performanceYearTo === undefined) && (!p.performanceYearFrom || p.performanceYearFrom <= p.performanceYearTo!), 'Invalid performance year');

/** All monetary inputs are integer cents. Rates are integer basis points. */
export const factsSchema: z.ZodType<RewardFacts> = z.object({
  talent: z.enum(talents).nullable(), performance: z.enum(performances).nullable(),
  confidentiality: z.enum(['standard', 'bg', 'ec']), seniorPlan: z.boolean(),
  erCase: z.boolean(), pipCase: z.boolean(),
  erDecision: z.enum(['pending', 'in', 'out']), pipDecision: z.enum(['pending', 'lift', 'confirm']),
  caseReason: z.string().trim().max(3000),
  segment: z.string().trim().max(80), branch: z.string().trim().max(100),
  reviewed: z.boolean(),
  caseDecidedBy: z.uuid().optional(), caseDecidedAt: z.iso.datetime({ offset: true }).optional(),
  caseAgreedWithUserId: z.uuid().nullable().optional(), caseAgreedWithName: z.string().trim().min(1).max(200).optional(),
  dataUpdate: z.object({ runId: z.uuid(), asOf: z.iso.date(), categories: z.array(z.string().max(40)).max(20),
    recommended: z.boolean().optional(), checkedAt: z.iso.datetime({ offset: true }).optional(), checkedBy: z.uuid().optional(), checkedHow: z.enum(['kept', 'edited']).optional() }).strict().optional(),
}).strict();
/** 37f82412 — the person-panel note length cap. */
export const REWARD_NOTE_MAX = 2000;
export const recommendationSchema: z.ZodType<Recommendation> = z.object({
  meritBp: bpSchema.nullable(), promotionGrade: z.string().trim().max(30).nullable(),
  promotionBp: bpSchema.nullable(), specialBp: bpSchema.nullable(),
  multiplierBp: bpSchema.nullable(), bonusCents: centsSchema.nullable(), lumpCents: centsSchema.nullable(),
  reason: z.string().trim().max(4000),
  currentRoleSummary: z.string().trim().max(8000).default(''), proposedRoleSummary: z.string().trim().max(8000).default(''),
  note: z.string().trim().max(REWARD_NOTE_MAX).optional(),
  withhold: z.object({ increase: z.string().trim().min(10).max(1000).optional(), bonus: z.string().trim().min(10).max(1000).optional(), lump: z.string().trim().min(10).max(1000).optional() }).strict().optional(),
  successorEmploymentId: z.uuid().nullable().optional(),
  reasonCategory: z.enum(offcycleReasonCategories).optional(),
  effectiveFrom: isoDateSchema.optional(),
  roleChange: roleChangeSchema.optional(),
  promotionSource: z.literal('calibration').optional(),
  promotionDeclined: z.boolean().optional(),
}).strict();
/** 328ebe84 — a negative increase or award is a salary reduction attempt, not a technical range error. */
const reductionFields = ['meritBp', 'promotionBp', 'specialBp', 'bonusCents', 'lumpCents'];
export const isSalaryReductionAttempt = (e: unknown) => e instanceof ZodError && e.issues.some(i => i.code === 'too_small' && reductionFields.includes(String(i.path[0])));
export const emptyFacts = (): RewardFacts => ({ talent: null, performance: null, confidentiality: 'standard', seniorPlan: false, erCase: false, pipCase: false, erDecision: 'pending', pipDecision: 'pending', caseReason: '', segment: '', branch: '', reviewed: false });
export const emptyRecommendation = (): Recommendation => ({ meritBp: null, promotionGrade: null, promotionBp: null, specialBp: null, multiplierBp: null, bonusCents: null, lumpCents: null, reason: '', currentRoleSummary: '', proposedRoleSummary: '' });
/** fc1ce5ce — a recommendation someone has entered (any figure, nomination or reason), as opposed to an empty one. */
export const rewardRecommendationEntered = (r: Partial<Recommendation> | null | undefined): boolean => !!r && (
  [r.meritBp, r.promotionGrade, r.promotionBp, r.specialBp, r.multiplierBp, r.bonusCents, r.lumpCents].some(v => v !== null && v !== undefined)
  || [r.reason, r.currentRoleSummary, r.proposedRoleSummary].some(v => typeof v === 'string' && v.trim() !== ''));
/** fc1ce5ce — the recommendation figures whose edit counts as checking a data change (DATA-06). */
export const REWARD_DATA_CHECK_FIGURES = ['meritBp', 'promotionGrade', 'promotionBp', 'specialBp', 'multiplierBp', 'bonusCents', 'lumpCents'] as const;
/** fc1ce5ce — the data changes that can make an earlier recommendation no longer fit (DATA-06). */
export const REWARD_DATA_CHANGE_CHECKED = ['grade', 'salary', 'joined', 'exclusion'] as const;
/** fc1ce5ce — DATA-06: the sync changed this person's grade, salary, company or exclusion after a recommendation was
 *  entered, and nobody has checked it yet. */
export const rewardDataChangeUnchecked = (f: Pick<RewardFacts, 'dataUpdate'>): boolean => !!f.dataUpdate?.recommended && !f.dataUpdate.checkedAt
  && f.dataUpdate.categories.some(c => (REWARD_DATA_CHANGE_CHECKED as readonly string[]).includes(c));

/** Approved position metadata frozen with the review; it never substitutes an employee grade. */
export type RewardArchitectureSource = {
  positionId:string;mappingRevision:number;catalogueRevision:number;
  jobUnitId:string;jobUnitTitle:string;classification:string[];gradeId:string;gradeCode:string;
};
export type RewardSource = {
  architecture?:RewardArchitectureSource|null;
  assignmentId?:string;positionId?:string|null;
  employmentId: string; personId: string; compensationId: string | null;
  /** 606b13aa: the posted annual review a mid-year recommendation is funded from, when it differs from the set's parent. */
  fundingUnitId?: string;
  employeeCode: string; name: string; grade: string; gradeId: string | null;
  basicCents: number; currency: string; payMode: string;
  hiredOn: string; confirmedOn: string | null; notice: boolean;
  lastPayChange: string | null; confirmationPayChange: boolean;
  /** 8ad87ae8 — every change of basic salary effective in the reward year or the year after (including dates
   *  after the snapshot), oldest first. A record re-saved with the same basic (a lateral transfer) is not a change.
   *  `kind` is the movement behaviour recorded with it, when there was one. Absent on older snapshots. */
  payChanges?: { on: string; basicCents: number; kind: string | null }[];
  performanceReviewId: string | null; performanceRating: number | null;
  /** 40bf44f7 — set by a confirmed source refresh when the person left the company or moved out of the unit.
   *  The entry and its recommendation are retained for the record; the engine awards nothing. */
  leftOn?: string; leftReason?: 'terminated' | 'moved' | 'deleted';
  /** 6fd08f37 — derived from an administrative reporting line to the BG CEO or EC seat holder (see confidentiality.ts). */
  confidentialityFloor?: 'bg' | 'ec'; confidentialityReason?: { seat: 'bg' | 'ec'; managerEmploymentId: string };
  onehrFactImport?: { resultId: string; digest: string; importedAt: string };
  onehr?: { id: string; reviewId: string; cycleId: string; digest: string; frozenAt: string;
    performance: typeof performances[number] | null; potential: 'Low'|'Mid'|'High'|null;
    talent: 'PIP/Improvement'|'Solid Core'|'Star'|'Super Star'|null;
    pip: boolean; promotion: boolean; specialReward: boolean; policyDigest: string; confirmedGrade?:string; confirmedTitle?:string; pipReason?:string; promotionReason?:string; specialRewardReason?:string } | null;
};
/** 5932fc04: `caseEffects` is reward_entry.case_effects, the database's projection of the person's IR / ER cases for
 *  the review's reward year (public.reward_er_case, migration 8410), kept while the review is open and frozen after.
 *  Present (even all false), the case list governs and the earlier erCase / erDecision marks are ignored; absent (older
 *  and posted reviews, off-cycle requests), the earlier marks apply. The application never writes it. */
export type RewardEntry = { id: string; source: RewardSource; facts: RewardFacts; recommendation: Recommendation; caseEffects?: RewardIrErEffects | null };
export type Plan = 'standard' | 'h' | 'ec';
export type RewardFlag = { severity: 'block' | 'exception' | 'warning' | 'review'; code: string; message: string; entryId?: string };

export function defaultPolicy(year: number): RewardPolicy {
  const bonusMatrix: RewardPolicy['bonusMatrix'] = { H: [0, 5000, 10000, 15000, 20000] };
  for (let g = 12; g <= 22; g++) bonusMatrix[String(g)] = g <= 15 ? [0, 5000, 15000, 22500, 30000] : g <= 19 ? [0, 5000, 25000, 35000, 45000] : g <= 21 ? [0, 5000, 30000, 40000, 50000] : [0, 5000, 40000, 50000, 60000];
  return {
    year,activeAsOf:`${year}-12-31`,minimumBonusRating:'BE',excludeNotice:true,excludeErCase:true, effectiveFrom: `${year + 1}-01-01`, joinedBefore: `${year}-10-01`, confirmedBy: `${year}-12-31`,
    blockedFrom: `${year}-10-01`, blockedTo: `${year}-12-31`,
    standardPools: [500, 100, 100], hPools: [500, 100, 100],
    meritMatrix: { SSTAR: [1000, 800, 800], STAR: [800, 600, 600], SCORE: [600, 450, 300], IMPRO: [0, 0, 0], PIP: [0, 0, 0] },
    bonusMatrix, ranges: {}, seniorGrades: [], seniorMembershipMode: 'named-members', patActual: 0, patTarget: 100,
    targetMonthsBp: 20000, multiplierBp: null, bonusStructure: 'standard', branchFactors: {}, branchRatings: {},
    lumpStepCents: 5000, lumpShareBp: 10000, lumpCapCents: null, lumpUnitCents: null, exemptReason: '',
  };
}

/** 70d5e7c5 — a salary-increase exclusion window that does not fall inside the review's own year (for example
 *  a 2026 review still carrying 1 Oct – 31 Dec 2025). It is flagged in set-up as a blocking check; live
 *  reviews are never silently re-dated. */
export function exclusionWindowOutsideYear(policy: Pick<RewardPolicy, 'year' | 'blockedFrom' | 'blockedTo'>): boolean {
  const year = String(policy.year);
  return policy.blockedFrom.slice(0, 4) !== year || policy.blockedTo.slice(0, 4) !== year;
}
/** The dated policy fields that move with the review year when a configuration is based on an earlier year. */
export const REWARD_POLICY_DATE_FIELDS = ['effectiveFrom', 'joinedBefore', 'confirmedBy', 'blockedFrom', 'blockedTo', 'activeAsOf'] as const;
/** Move one ISO date by whole years, keeping the day (29 February becomes 28 February in a common year). */
export function shiftIsoDateYears(date: string, years: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const year = y + years, last = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return `${String(year).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
/** 70d5e7c5 — when a new year's configuration starts from an earlier year's, every dated field that still holds
 *  the earlier configuration's value moves into the new year. A date the user changed is kept as typed. */
export function rollRewardPolicyDates<T extends Pick<RewardPolicy, typeof REWARD_POLICY_DATE_FIELDS[number]>>(next: T, base: Pick<RewardPolicy, 'year' | typeof REWARD_POLICY_DATE_FIELDS[number]>, year: number): T {
  const years = year - base.year;
  if (!years) return next;
  const out = { ...next };
  for (const field of REWARD_POLICY_DATE_FIELDS) {
    const before = base[field], value = next[field];
    if (before && value === before) (out as Record<string, string | undefined>)[field] = shiftIsoDateYears(before, years);
  }
  return out;
}

/** Existing policy snapshots retain their historical grade rule until explicitly converted. */
/** 112d05a0 — a PIP or ER case still to decide on the Data check: no outcome yet, or an outcome without a reason of
 *  10 characters. The same rule as the engine's ELIG-02 and the Data check blocker "case" (migration 7970). */
export function rewardCaseUndecided(f: Pick<RewardFacts, 'erCase' | 'pipCase' | 'erDecision' | 'pipDecision' | 'caseReason'>, caseEffects?: RewardIrErEffects | null): boolean {
  // 5932fc04: an IR / ER case on the case list needs no decision; only the earlier ER mark (no case effects) still does.
  const er = f.erCase && !caseEffects;
  return (er && f.erDecision === 'pending') || (f.pipCase && f.pipDecision === 'pending') || ((er || f.pipCase) && f.caseReason.trim().length < 10);
}
export function isSeniorPlanMember(policy: RewardPolicy, facts: RewardFacts, grade: string): boolean {
  return facts.seniorPlan || policy.seniorMembershipMode !== 'named-members' && policy.seniorGrades.includes(grade);
}

/** 6fd08f37 — confidentiality markings ordered from least to most restricted. */
export const confidentialityRank: Record<RewardFacts['confidentiality'], number> = { standard: 0, bg: 1, ec: 2 };
export const belowConfidentialityFloor = (facts: Pick<RewardFacts, 'confidentiality'>, source: Pick<RewardSource, 'confidentialityFloor'>) =>
  confidentialityRank[facts.confidentiality] < confidentialityRank[source.confidentialityFloor ?? 'standard'];
/** The effective marking when the floor moves: a manual marking stricter than the old floor is kept; one equal to
 *  it is taken to be the derived marking, so it follows the new floor (up or down). Never below the new floor. */
export function applyConfidentialityFloor(current: RewardFacts['confidentiality'], oldFloor: RewardSource['confidentialityFloor'], newFloor: RewardSource['confidentialityFloor']): RewardFacts['confidentiality'] {
  const manual = confidentialityRank[current] > confidentialityRank[oldFloor ?? 'standard'] ? current : 'standard', floor = newFloor ?? 'standard';
  return confidentialityRank[manual] >= confidentialityRank[floor] ? manual : floor;
}
export function withConfidentialityFloor(source: RewardSource, floor: { level: 'bg' | 'ec'; reason: NonNullable<RewardSource['confidentialityReason']> } | null): RewardSource {
  const { confidentialityFloor: _floor, confidentialityReason: _reason, ...rest } = source;
  return floor ? { ...rest, confidentialityFloor: floor.level, confidentialityReason: floor.reason } : rest;
}

export function visibleEntry(entry: RewardEntry & { groupEcDirectReport?: boolean; restrictedHidden?: boolean }, roles: readonly RewardRole[], personId?: string | null): boolean {
  if (entry.source.personId === personId) return false;
  if (!entry.facts.reviewed && !roles.includes('gr')) return false;
  // restrictedHidden: the viewer's Role permissions row for restricted (EC) direct reports is "—" (board db14e49c).
  if (entry.groupEcDirectReport || entry.facts.confidentiality === 'ec') return !entry.restrictedHidden && roles.some(r => ['gr', 'ctro', 'ec'].includes(r));
  if (entry.facts.confidentiality === 'bg' && roles.every(r => r === 'bu' || r === 'pbp')) return false;
  return true;
}
export function canEditStage(stage: RewardStage, roles: readonly RewardRole[]): boolean {
  return stage === 'draft' ? roles.some(r => r === 'bu' || r === 'gr') : ['bg', 'gr', 'ctro', 'ec'].includes(stage) && roles.includes(stage as RewardRole);
}
/** 6cf6ad1c — where a return sends an annual review. Group Rewards, CTRO and the Executive Chairman may return it to
 *  the BU CEO ('bg') instead of the Company CEO ('bu', the draft). The BU CEO's own return always goes to the draft. */
export type RewardReturnTarget = 'bu' | 'bg';
export function transition(stage: RewardStage, roles: readonly RewardRole[], action: 'submit' | 'approve' | 'return', returnTo: RewardReturnTarget = 'bu'): RewardStage {
  if (action === 'return' && returnTo === 'bg') {
    if (['gr', 'ctro', 'ec'].includes(stage) && roles.includes(stage as RewardRole)) return 'bg';
    throw new Error('Only Group Rewards, the CTRO or the Executive Chairman can return a review to the BU CEO.');
  }
  if (action === 'submit' && stage === 'draft' && roles.includes('bu')) return 'bg';
  if (action === 'return' && stage === 'approved' && roles.some(r => ['gr', 'ctro', 'ec'].includes(r))) return 'draft';
  if (action === 'return' && ['bg', 'gr', 'ctro', 'ec'].includes(stage) && roles.includes(stage as RewardRole)) return 'draft';
  if (action === 'approve' && ['bg', 'gr', 'ctro', 'ec'].includes(stage) && roles.includes(stage as RewardRole)) return rewardStages[rewardStages.indexOf(stage) + 1];
  throw new Error('You cannot perform this action at the current approval stage.');
}

/** Assessment classification is evidence for a human review, never a pay or disciplinary decision. */
export function factsFromOnehr(source: NonNullable<RewardSource['onehr']>, existing: RewardFacts): RewardFacts {
  const talent: RewardFacts['talent'] = source.pip ? 'PIP' : source.talent === 'Super Star' ? 'SSTAR' : source.talent === 'Star' ? 'STAR' : source.talent === 'Solid Core' ? 'SCORE' : source.talent === 'PIP/Improvement' ? 'IMPRO' : existing.talent;
  return { ...existing, performance: source.performance ?? existing.performance, talent, pipCase: source.pip || existing.pipCase, reviewed: false };
}

/** The seat a returned review waits on: the BU CEO, or the BG CEO for a BG-originated off-cycle request. */
export type RewardReturnSeat = 'bu' | 'bg';
export type RewardDecisionFact = { action: string; fromStage: string; toStage: string; reason: string; actorId: string; createdAt: Date | string };
export type RewardReturnedState = { reason: string; actorId: string; at: string; fromStage: string; toSeat: RewardReturnSeat };
/**
 * "Returned" is DERIVED, never a stored stage (RW-131): a draft whose LATEST decision is a return.
 * `latest` must be the newest decision by (created_at DESC, id DESC). A resubmission moves the unit out
 * of draft, so the state clears itself; a later non-return decision on a draft also clears it.
 */
export function returnedState(status: RewardStage, latest: RewardDecisionFact | null | undefined, bgOrigin: boolean): RewardReturnedState | null {
  if (status !== 'draft' || !latest || latest.action !== 'return' || latest.toStage !== 'draft') return null;
  return { reason: latest.reason, actorId: latest.actorId, at: new Date(latest.createdAt).toISOString(), fromStage: latest.fromStage, toSeat: bgOrigin ? 'bg' : 'bu' };
}
/** Which of the actor's unit roles signed a decision; used only when the viewer cannot read the actor's name. */
export function decisionActorRole(fromStage: string, actorRoles: readonly RewardRole[]): RewardRole | null {
  if (actorRoles.includes(fromStage as RewardRole)) return fromStage as RewardRole;
  const order: RewardRole[] = fromStage === 'approved' ? ['gr', 'ctro', 'ec'] : fromStage === 'draft' ? ['bu', 'bg', 'gr'] : [];
  return order.find(r => actorRoles.includes(r)) ?? null;
}

/** 6cf6ad1c — promotion rules on the person card. A successor is required when the role the nominee holds now is
 *  JG 16 or above (JG H and other non-numeric grades count as below 16). */
export const REWARD_SUCCESSOR_FROM_GRADE = 16;
/** 045cfc16: the threshold is the review's Limit Controls setting promotion.successorFrom (16 in the baseline). */
export const rewardSuccessorRequired = (grade: string, from = REWARD_SUCCESSOR_FROM_GRADE) => /^\d+$/.test(grade.trim()) && Number(grade) >= from;

/** 045cfc16 — one System Labels › Job Grade row as the engine reads it: `code` without its "JG " prefix (as the review
 *  snapshot stores grades), the label people read, the rank, whether it is active, and the companies it is limited to
 *  (empty: every company). One tenant-wide read per calculation (service.ts gradeLabelsSql). */
export type RewardGradeLabel = { id: string; code: string; label: string; rank: number; active: boolean; scope: string[] };
/** The review's grade facts: the System Labels list, the review's company and whether amounts are frozen (after Submit a
 *  grade that turns invalid only blocks the next approval; it does not change submitted figures). */
export type RewardGradeCheck = { list: readonly RewardGradeLabel[]; companyId: string; frozen: boolean };
/** One New grade choice. 045cfc16 rev 2: every active, ranked System Labels grade available to the company ranked above the
 *  current one, in rank order, whatever the plan (JG H into executive grades included). `hasRange` false: shown, but cannot be
 *  picked until the review has its salary range. `steps`: how many ranked grades up (more than promotion.maxGrades is PRO-01,
 *  an exception by default, never a hidden choice). `crossPlan`: a JG H person into a numbered grade (PRO-06). */
export type RewardPromotionOption = { grade: string; label: string | null; upgrading: boolean; hasRange: boolean; steps?: number; crossPlan?: boolean };
/** 045cfc16 — the agreed design's "Upgrading" steps (fixed): a move across JG 12 → 13 or JG 16 → 17. */
export const REWARD_UPGRADING_STEPS: readonly (readonly [number, number])[] = [[12, 13], [16, 17]];
export const rewardUpgrading = (from: string, to: string) => /^\d+$/.test(from) && /^\d+$/.test(to)
  && REWARD_UPGRADING_STEPS.some(([low, high]) => Number(from) <= low && Number(to) >= high);
/** A grade code as review snapshots store it: without "JG ", upper case. */
export const rewardNormalisedGrade = (code: string) => code.trim().replace(/^JG\s*/i, '').toUpperCase();
const normalisedGrade = rewardNormalisedGrade;
/** The System Labels row of a snapshot grade: by the snapshot's grade id when it has one, otherwise the active row with
 *  the same code (the Data check's rule, migration 7970 gradeCode). */
export function rewardGradeLabelFor(list: readonly RewardGradeLabel[], source: Pick<RewardSource, 'grade' | 'gradeId'>): RewardGradeLabel | null {
  if (source.gradeId) return list.find(g => g.id === source.gradeId) ?? null;
  const code = normalisedGrade(source.grade ?? '');
  // An active grade first; otherwise an archived one of the same code, so the review can say "archived" (045cfc16).
  return code ? list.find(g => g.active && normalisedGrade(g.code) === code) ?? list.find(g => normalisedGrade(g.code) === code) ?? null : null;
}
/** A grade is valid when it is an active System Labels grade available to the review's company. */
/** 045cfc16 rev 2 — the System Labels name worth showing beside "JG {grade}": none when the name only repeats the code
 *  (System Labels names grades "15", "16"…), so the screen reads "JG 15", not "JG 15 · 15". */
export const rewardGradeLabelShown = (grade: string, label: string | null | undefined): string | null => {
  const text = label?.trim() ?? '';
  return text && rewardNormalisedGrade(text) !== rewardNormalisedGrade(grade) ? text : null;
};
export const rewardGradeValid = (row: RewardGradeLabel | null, companyId: string) => !!row && row.active && (!row.scope.length || row.scope.includes(companyId));
/** 045cfc16 — the New grade Group Rewards' calibration import pre-selects: the calibration's confirmed grade, when the person
 *  was nominated, the grade is allowed for them, and no reviewer has chosen a grade or "No promotion". Otherwise null. */
export function rewardCalibrationPreselect(recommendation: Pick<Recommendation, 'promotionGrade' | 'promotionDeclined'>, onehr: { promotion: boolean; confirmedGrade?: string } | null | undefined, allowed: readonly string[]): string | null {
  if (!onehr?.promotion || recommendation.promotionGrade || recommendation.promotionDeclined) return null;
  const grade = normalisedGrade(onehr.confirmedGrade ?? '');
  return grade && allowed.includes(grade) ? grade : null;
}
/** The nomination came from talent calibration (Performance & Talent): the frozen calibrated result marks a promotion. */
export const rewardCalibrationNominated = (source: Pick<RewardSource, 'onehr'>) => source.onehr?.promotion === true;
/** v42 business case length for a nomination outside talent calibration. */
export const REWARD_BUSINESS_CASE_MIN = 30;

/** 251eb59b rev 2 — whether a plan pays a lump sum: on unless Group Rewards, the CTRO or HR Admin switched it off. */
export function rewardLumpPlanOn(policy: Pick<RewardPolicy, 'lumpPlans'>, plan: string): boolean {
  if (plan === 'standard') return policy.lumpPlans?.standard !== false;
  if (plan === 'h') return policy.lumpPlans?.h !== false;
  return true;
}

/** 251eb59b rev 2 — who may switch a plan's lump sum on or off: Group Rewards or the CTRO on the review, or HR Admin
 *  (Rewards) for its company, who also edit that company's Rewards configuration (the switch is recorded in its change
 *  log). Annual reviews only, from draft until approved, never an uploaded review. */
export const REWARD_LUMP_PLAN_STAGES = ['draft', 'bg', 'gr', 'ctro', 'ec'] as const;
export function rewardLumpPlanSwitchAllowed(input: { kind: string; status: string; uploaded: boolean; roles: readonly string[]; rewardAdmin: boolean; configEditor: boolean }): boolean {
  return input.kind === 'annual' && (REWARD_LUMP_PLAN_STAGES as readonly string[]).includes(input.status) && !input.uploaded
    && (input.roles.includes('gr') || input.roles.includes('ctro') || input.rewardAdmin) && input.configEditor;
}
