/** Boards e19d105a / 112d05a0 — the Data check's browser-safe vocabulary: filters, blocker and reason codes, where
 *  each problem is fixed, and the page shape returned by app.reward_data_check (migration 7970). No money anywhere. */

import type { RewardDataSyncStatus } from './data-sync-model';

export const REWARD_DATA_CHECK_PAGE_SIZE = 50;
export const REWARD_DATA_CHECK_FILTERS = ['all', 'out', 'tag', 'blockers', 'cases'] as const;
export type RewardDataCheckFilter = typeof REWARD_DATA_CHECK_FILTERS[number];

/** Blocker codes in the order the blockers list explains them. */
export const REWARD_DATA_BLOCKERS = ['grade', 'basic', 'hire', 'confirmation', 'department', 'branch', 'costCentre',
  'gradeCode', 'departmentCode', 'branchCode', 'costCentreCode', 'duplicate', 'case'] as const;
export type RewardDataBlocker = typeof REWARD_DATA_BLOCKERS[number];
/** Where each problem is fixed: Employee Core (the person's record), System Labels, or the Data check itself. */
/** Where a blocker is fixed, as an in-app address (null: on this page). */
export function rewardDataBlockerHref(code: RewardDataBlocker, employmentId: string): string | null {
  const fix = REWARD_DATA_BLOCKER_FIX[code];
  return fix === 'employee' ? `/admin/personnel/${employmentId}` : fix === 'labels' || fix === 'jobGrades' ? '/admin/settings/system-labels' : fix === 'duplicate' ? '/admin/personnel/duplicates' : null;
}
export const REWARD_DATA_BLOCKER_FIX: Record<RewardDataBlocker, 'employee' | 'labels' | 'jobGrades' | 'decide' | 'duplicate'> = {
  grade: 'employee', basic: 'employee', hire: 'employee', confirmation: 'employee', department: 'employee', branch: 'employee', costCentre: 'employee',
  gradeCode: 'jobGrades', departmentCode: 'labels', branchCode: 'labels', costCentreCode: 'labels', duplicate: 'duplicate', case: 'decide',
};
/** The engine's increment and bonus reasons (packs/rewards/engine.ts), as stable codes. */
export const REWARD_INCREMENT_REASONS = ['left', 'senior', 'notice', 'joined', 'confirmed', 'confirmationPay', 'payWindow', 'noTalent', 'irErCase', 'erCase', 'pipCase', 'nil'] as const;
export const REWARD_BONUS_REASONS = ['left', 'senior', 'notice', 'irErCase', 'erCase', 'confirmed', 'noPerformance', 'belowMinimum'] as const;
export type RewardIncrementReason = typeof REWARD_INCREMENT_REASONS[number];
export type RewardBonusReason = typeof REWARD_BONUS_REASONS[number];
/** The engine's own wording for each code, so the SQL mirror can be compared with calculateRewards one to one. */
export const REWARD_INCREMENT_REASON_TEXT: Record<RewardIncrementReason, string> = {
  left: 'Left or moved out', senior: 'Senior leadership plan', notice: 'Serving notice', joined: 'Joined after the increment cutoff',
  confirmed: 'Not confirmed by the cutoff', confirmationPay: 'Confirmation included a pay change', payWindow: 'Pay change in the exclusion window',
  noTalent: 'No talent rating', irErCase: 'IR / ER case', erCase: 'IR / ER case held or awaiting decision', pipCase: 'PIP confirmed or awaiting decision', nil: 'Nil increment rating',
};
export const REWARD_BONUS_REASON_TEXT: Record<RewardBonusReason, string> = {
  left: 'Left or moved out', senior: 'Senior leadership plan', notice: 'Serving notice', irErCase: 'IR / ER case', erCase: 'IR / ER case (Data check mark)',
  confirmed: 'Not confirmed by the cutoff', noPerformance: 'No performance rating', belowMinimum: 'Below the minimum bonus rating',
};

export type RewardDataCheckRow = {
  entryId: string; unitId: string; revision: number; companyId: string; company: string; employeeCode: string; name: string; grade: string;
  talent: string | null; performance: string | null; incrementReason: RewardIncrementReason | null; bonusReason: RewardBonusReason | null;
  joinedBefore: string | null; confirmedBy: string | null; left: boolean; opened: boolean;
  /** 5932fc04: `irEr` an active IR / ER case on the case list (the Data check shows it, never its details); `er` only
   *  the earlier mark on a review the case list does not govern. */
  flags: { pip: boolean; er: boolean; irEr?: boolean; notice: boolean; senior: boolean; bgDirect: boolean; ecDirect: boolean };
  case: { er: boolean; pip: boolean; erDecision: 'pending' | 'in' | 'out'; pipDecision: 'pending' | 'lift' | 'confirm'; reason: string | null;
    decidedAt: string | null; decidedByName: string | null; agreedWith: string | null };
  blockers: RewardDataBlocker[];
};
export type RewardDataCertificationState = { blockers: number; digest: string; certified: boolean; certifiedAt: string | null; certifiedByName: string | null;
  cleared: 'refresh' | 'recertified' | 'data-changed' | null };
export type RewardDataCheck = {
  cycles: { id: string; name: string; year: number }[]; cycleId: string | null; canAct: boolean;
  /** 5932fc04: the viewer may open Data Centre › IR / ER cases (Group Rewards, HR Admin, the Group ER contact). */
  erCases?: boolean;
  companies: { unitId: string; companyId: string; company: string; businessUnitId: string; businessUnit: string; opened: boolean; revision: number;
    headcount: number; blockers: number; pbps: { userId: string; name: string | null }[] }[];
  tiles: { incrementEligible: number; incrementNil: number; notInIncrement: number; bonusEligible: number; bonusOut: number; flagged: number;
    pip: number; er: number; senior: number; blockerPeople: number; blockers: number; people: number };
  cases: { total: number; decided: number; due: string | null };
  filters: Record<RewardDataCheckFilter, number>; total: number; rows: RewardDataCheckRow[];
  blockers: { entryId: string; unitId: string; company: string; employeeCode: string; name: string; code: RewardDataBlocker; employmentId: string }[];
  sets: { people: number; companies: number; businessUnits: number; rated: number; snapshot: string | null };
  digest: string | null; certification: RewardDataCertificationState | null; page: number; pageSize: number;
  /** Board 88e26a6f: the reward year's employee-data sync status line (null before the first read of a cycle). */
  sync?: RewardDataSyncStatus | null;
};

/** The increment pill: Eligible, Nil (IMPRO / PIP or PIP stands), Decide (an undecided case) or Not eligible. */
/** 5932fc04 rev 2: the Data sets tab's year-scoped read (app.reward_data_sets, migration 9070). It does not depend on a
 *  running annual review: the salary structure is maintained before a review exists. `years` are this year and the 2
 *  previous years (Kuala Lumpur); `reviews` counts the year's live annual reviews; ratings are counts only. */
export type RewardDataSets = { year: number; years: number[]; canAct: boolean; erCases: boolean; reviews: number; companies: number; people: number; rated: number };
/** The reward year asked for in the address, when it is a four-digit year (the read clamps it to its window). */
export function rewardDataSetsYear(raw: unknown): number | null {
  return typeof raw === 'string' && /^\d{4}$/.test(raw) ? Number(raw) : null;
}

export function rewardIncrementState(row: Pick<RewardDataCheckRow, 'incrementReason' | 'case'>): 'eligible' | 'nil' | 'decide' | 'out' {
  if (row.case.er && row.case.erDecision === 'pending' || row.case.pip && row.case.pipDecision === 'pending') return 'decide';
  if (!row.incrementReason) return 'eligible';
  if (row.incrementReason === 'nil' || row.incrementReason === 'pipCase' && row.case.pipDecision === 'confirm') return 'nil';
  return 'out';
}
/** The decision strip: decided of total, whole days left to the PIP / ER decision date, and the overdue state. */
export function rewardCaseStrip(cases: RewardDataCheck['cases'], today: string) {
  const open = Math.max(0, cases.total - cases.decided);
  const daysLeft = cases.due ? Math.round((Date.parse(`${cases.due.slice(0, 10)}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : null;
  return { ...cases, open, daysLeft, overdue: daysLeft !== null && daysLeft < 0 && open > 0 };
}
/** Readiness D07 "Run and certify the data check": done when no data blocker is left and the current data is certified. */
export function rewardDataCheckD07(state: Pick<RewardDataCertificationState, 'blockers' | 'certified'> | null | undefined) {
  if (!state) return null;
  return { blockers: state.blockers, certified: state.certified, done: state.blockers === 0 && state.certified };
}
