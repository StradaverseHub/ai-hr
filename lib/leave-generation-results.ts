/**
 * 9e2b2778 (revision 2) — GENERATE ENTITLEMENT, RESULTS BY EMPLOYEE: the rules every screen reads them by.
 *
 * ── WHY THIS FILE EXISTS ──────────────────────────────────────────────────────────────────────────────
 * Step ③ (before the run) and the run history's "View results" (after it) both say, per employee, what the
 * run does for them and WHY, per leave type. The reasons are the generation service's own verdicts
 * (`LeaveYearGrantOutcome`, core/leave.ts, plus the display-only details the engine attaches to a line). This
 * module decides nothing about entitlement: it holds
 *   · `generationLinePasses` — THE one predicate for "this line counts as passed". core/leave-generation.ts
 *     counts `employeesPassed` with it;
 *   · `generationLineVerdict` and `notIncludedVerdict` (fed8129b) — what a line, or being left out, came to, for
 *     `generationPersonStatus` (lib/leave-generation-status.ts): THE one rule for the four statuses that step 3, the result, the
 *     records, View Results and the log count employees by;
 *   · `generationLineReason` — the engine verdict → i18n key + where to fix it, beside the figures of the calculation. Display only
 *     (the sentence of an employee's own row is lib/leave-generation-people.ts);
 *   · `notIncludedReason` — why a selected employment was never handed to the engine, from the SAME two
 *     dated selections `planLeaveGeneration` makes (1 January and the year's late edge) and the engine's own
 *     year window.
 *
 * DEPENDENCY-FREE (types only), so the client form, the server page and a plain unit test all import it.
 * Importing core/leave-generation.ts from a client island would drag the database into the bundle.
 */
import type { LeaveGenerationLine, LeaveGenerationLineSummary, LeaveYearGrantFigures } from '../core/leave-generation';
import { GENERATION_RUN_STATUSES, type GenerationExecutionType, type GenerationRunStatus } from './leave-generation-status';

/**
 * Does this line count as PASSED for its employee? granted, already granted this year, or an earned Annual
 * Leave line the same run's earned accrual reached. An employee passes when ANY of their lines does.
 * (The `already_open` and accrual rules are explained where they were decided: core/leave-generation.ts.)
 */
export function generationLinePasses(l: Pick<LeaveGenerationLine, 'outcome' | 'earnedAccrual'>): boolean {
  return l.outcome === 'granted' || l.outcome === 'already_open' || l.earnedAccrual != null;
}

/** a90db304 — why no entitlement is due on a line that did not pass, as a run's summary counts it: the engine's outcome, or the
 *  detail it gave with it. */
export function notGrantedCode(l: { outcome: string; noEntitlementDetail?: string; earnedMethodNotAnnualLeave: boolean }): string {
  return l.noEntitlementDetail ?? (l.earnedMethodNotAnnualLeave ? 'unconfigured_method' : l.outcome);
}

/** fed8129b — what one line came to, as `generationPersonStatus` reads it: why it failed, 'added', 'up_to_date', or why nothing is due. */
export function generationLineVerdict(l: Parameters<typeof notGrantedCode>[0] & Pick<LeaveGenerationLine, 'outcome' | 'earnedAccrual' | 'days' | 'failure'>): string {
  if (l.failure) return l.failure;
  if (!generationLinePasses(l)) return notGrantedCode(l);
  return (l.outcome === 'granted' && l.days > 0) || l.earnedAccrual === 'topped_up' ? 'added' : 'up_to_date';
}

/** 470dbc9d — the same, as `generationResultGroup` reads it: where no days were due because of a table, which of its causes it was. */
export function generationResultVerdict(l: Parameters<typeof generationLineVerdict>[0] & Pick<LeaveGenerationLine, 'noEntitlementReason'>): string {
  const verdict = generationLineVerdict(l);
  return verdict === 'no_band' || verdict === 'no_entitlement' ? (l.noEntitlementReason?.kind ?? verdict) : verdict;
}

/**
 * fed8129b — WHAT A RUN KEEPS OF ONE LINE, as its outcome: the engine's, or, where the engine's stands for more than one reason, the
 * reason itself (an earning method that is not in use, a share that works out to 0 days). A record says what was so when it was
 * made: a method that HR chooses afterwards must not give an old line another reason. 'no_band' is what 'no_entitlement' says.
 */
export function storedOutcome(l: Parameters<typeof notGrantedCode>[0] & Pick<LeaveGenerationLine, 'outcome' | 'earnedAccrual'>): string {
  const code = generationLinePasses(l) ? l.outcome : notGrantedCode(l);
  return code === 'no_band' ? 'no_entitlement' : code;
}

/** fed8129b — the same for an employee the run was asked for and the engine never saw. A correction waits for HR; the other reasons
 *  are rules (the dates of the employment, or no leave type to give). */
export const notIncludedVerdict = (reason: NotIncludedReason): string => (reason === 'information_correction_review' ? 'information_correction' : 'not_eligible');

/** Where a reason can be fixed. Fixed admin addresses; the screen renders them as links. */
export const GENERATION_FIX_LINKS = {
  entitlementTables: '/admin/leave-config/entitlement-tables',
  leaveTypes: '/admin/leave-config/types',
  earnedAccrual: '/admin/leave-config/earned-accrual',
  leaveAdjustments: '/admin/leave-config/adjustments/new',
} as const;
export type GenerationFixLink = keyof typeof GENERATION_FIX_LINKS;

/** One reason, as the screen prints it: an `admin.leave` key, the day the sentence names (`{date}`), if any, and, where there is
 *  one, the page to fix it on. */
export type GenerationReason = { key: string; date?: string; fix: GenerationFixLink | null };

/**
 * The engine's verdict on ONE (employee, leave type) line, in words. Display only: every branch below reads a
 * value the engine set; none re-asks the question. Lines that pass return null (nothing to explain).
 */
export function generationLineReason(
  l: Pick<LeaveGenerationLine, 'outcome' | 'earnedAccrual' | 'earnedMethodNotAnnualLeave' | 'joinedAfterMonth'> & {
    noEntitlementDetail?: LeaveGenerationLine['noEntitlementDetail'];
  },
): GenerationReason | null {
  if (generationLinePasses(l)) return null;
  // 790f6fbc — the engine names the day only on a line the chosen month left without days.
  if (l.joinedAfterMonth) return { key: 'generateReason_joined_after_month', date: l.joinedAfterMonth, fix: null };
  switch (l.outcome) {
    case 'no_entitlement':
      if (l.noEntitlementDetail === 'no_band') return { key: 'generateReason_no_band', fix: 'entitlementTables' };
      if (l.noEntitlementDetail === 'prorated_to_zero') return { key: 'generateReason_prorated_to_zero', fix: null };
      // A line logged before the detail existed (the run history) keeps the engine's general sentence.
      return { key: 'generateOutcome_no_entitlement', fix: 'entitlementTables' };
    case 'not_eligible':
      return { key: 'generateOutcome_not_eligible', fix: 'leaveTypes' };
    case 'follows_replacement_credit':
      return { key: 'generateOutcome_follows_replacement_credit', fix: 'leaveTypes' };
    case 'no_balance':
      return { key: 'generateOutcome_no_balance', fix: 'leaveTypes' };
    case 'unconfigured_method':
      return { key: 'generateOutcome_unconfigured_method', fix: 'leaveTypes' };
    case 'earned_method':
      return l.earnedMethodNotAnnualLeave
        ? { key: 'generateOutcomeEarnedMethodNotAnnualLeave', fix: 'leaveTypes' }
        : { key: 'generateOutcome_earned_method', fix: 'earnedAccrual' };
    case 'frozen':
      return { key: 'generateOutcome_frozen', fix: null };
    case 'pack_blocked':
      return { key: 'generateOutcome_pack_blocked', fix: null };
    default:
      return { key: `generateOutcome_${l.outcome}`, fix: null };
  }
}

/** Why somebody the run was asked for was never handed to the engine. A manual run keeps it as the outcome of their lines (fed8129b). */
export const NOT_INCLUDED_REASONS = [
  'joined_after_year', 'left_before_year', 'not_started_yet', 'joined_and_left_in_year', 'no_leave_type', 'not_reached', 'information_correction_review',
] as const;
export type NotIncludedReason = (typeof NOT_INCLUDED_REASONS)[number];

/**
 * WHY A CHOSEN EMPLOYMENT NEVER REACHED THE ENGINE.
 *
 * `planLeaveGeneration` selects as at 1 January and as at the year's late edge (`asOfLate`: today for the
 * current year, 31 December otherwise), each requiring "hired by then and not gone before then" — and only
 * what it selects is handed to the engine. So, for an employee who was CHOSEN (picked or pasted) but not
 * selected, the selection's own two conditions say why, checked in this order:
 *   · joins after 31 December                                      → 'joined_after_year'
 *   · left before 1 January                                        → 'left_before_year'
 *   · joins after the late edge (later this year than today)       → 'not_started_yet'
 *   · joined after 1 January and left before the late edge         → 'joined_and_left_in_year'
 *     (the gap `planLeaveGeneration` documents: their entitlement was granted at hire)
 * For an employee who WAS selected but has no line, the engine visited no leave type for this run
 * ('no_leave_type': none of the chosen types is one this sweep grants). Anything else is 'not_reached'
 * rather than a guess.
 */
export function notIncludedReason(
  e: { hiredOn: string; terminatedOn: string | null },
  p: { year: number; asOfLate: string; selected: boolean; engineVisitedAnyType: boolean },
): NotIncludedReason {
  if (p.selected) return p.engineVisitedAnyType ? 'not_reached' : 'no_leave_type';
  const yearStart = `${p.year}-01-01`;
  const yearEnd = `${p.year}-12-31`;
  if (e.hiredOn > yearEnd) return 'joined_after_year';
  if (e.terminatedOn != null && e.terminatedOn < yearStart) return 'left_before_year';
  if (e.hiredOn > p.asOfLate) return 'not_started_yet';
  if (e.terminatedOn != null && e.terminatedOn < p.asOfLate) return 'joined_and_left_in_year';
  return 'not_reached';
}

/** The address of the screen, the address of its History Log (fed8129b revision 2), and the query parameters of that list
 *  (ae9af453): the run whose results are open, the page of records, and what the records are narrowed to (a90db304). The list was
 *  part of the screen before, so the names never mix with `job` and `error`. */
export const GENERATE_HREF = '/admin/leave-config/generate';
export const GENERATION_RUNS_HREF = `${GENERATE_HREF}/history`;
export const GENERATION_RUN_PARAM = 'results';
export const GENERATION_RUNS_PARAMS = {
  page: 'runsPage', after: 'runsAfter', before: 'runsBefore', executionType: 'runsExecution', status: 'runsStatus', leaveType: 'runsLeaveType',
} as const;

/** a90db304 — what the records are narrowed to, as the address holds it. Anything the address cannot mean is left out. */
export type GenerationRunsNarrowing = { executionType?: GenerationExecutionType; status?: GenerationRunStatus; leaveTypeId?: string };
export function readGenerationRunsNarrowing(one: (key: string) => string | undefined): GenerationRunsNarrowing {
  const executionType = one(GENERATION_RUNS_PARAMS.executionType);
  const status = GENERATION_RUN_STATUSES.find((x) => x === one(GENERATION_RUNS_PARAMS.status));
  const leaveTypeId = one(GENERATION_RUNS_PARAMS.leaveType);
  return {
    ...(executionType === 'manual' || executionType === 'scheduler' ? { executionType } : {}),
    ...(status ? { status } : {}),
    ...(leaveTypeId && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(leaveTypeId) ? { leaveTypeId } : {}),
  };
}
/** The records narrowed so, from the first page; `cursor` for another one. */
export function generationRunsHref(to: GenerationRunsNarrowing, cursor: Record<string, string | number | undefined> = {}): string {
  const query = new URLSearchParams();
  const put = (key: string, value: string | number | undefined) => { if (value !== undefined && value !== '') query.set(key, String(value)); };
  put(GENERATION_RUNS_PARAMS.executionType, to.executionType);
  put(GENERATION_RUNS_PARAMS.status, to.status);
  put(GENERATION_RUNS_PARAMS.leaveType, to.leaveTypeId);
  for (const [key, value] of Object.entries(cursor)) put(key, value);
  const text = query.toString();
  return text ? `${GENERATION_RUNS_HREF}?${text}` : GENERATION_RUNS_HREF;
}
/** fed8129b — where an address of the screen that means its list belongs since the list has a page of its own, or null for one that
 *  means the screen: a page of the list, a filter of it, or a run opened from it. The run beside `job` is the one just made, whose
 *  results open over the steps. */
export function generationRunsMovedTo(one: (key: string) => string | undefined): string | null {
  const names = [...Object.values(GENERATION_RUNS_PARAMS), GENERATION_RUN_PARAM].filter((name) => one(name));
  if (names.length === 0 || (names.length === 1 && names[0] === GENERATION_RUN_PARAM && one('job'))) return null;
  return `${GENERATION_RUNS_HREF}?${new URLSearchParams(names.map((name) => [name, one(name)!]))}`;
}

/** 790f6fbc — one leave type's row of the table at the top of an employee's details. */
export type GenerationSummaryLine = { leaveTypeId: string; leaveTypeName: string; summary: LeaveGenerationLineSummary };

/** a4c7243d stage 3 — one leave type's figures as the results list prints them. */
export type GenerationFigureLine = {
  leaveTypeId: string;
  leaveTypeName: string;
  reason: GenerationReason | null;
  figures: LeaveYearGrantFigures;
};

/**
 * a4c7243d stage 3 — a tier as HR reads it: "2 to less than 5 years", "10 years onwards". The bounds are the
 * band's own (from included, to excluded — `bandFor`'s half-open match); this only picks the sentence.
 */
export function tierLabelParts(tier: { fromYears: number; toYears: number | null }):
  | { key: 'generateFigureTierRange'; values: { from: number; to: number } }
  | { key: 'generateFigureTierOpen'; values: { from: number } } {
  return tier.toYears == null
    ? { key: 'generateFigureTierOpen', values: { from: tier.fromYears } }
    : { key: 'generateFigureTierRange', values: { from: tier.fromYears, to: tier.toYears } };
}
