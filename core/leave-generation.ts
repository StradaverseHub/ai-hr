/**
 * 93249794 — GENERATE ENTITLEMENT. The module that AIMS the existing engine; it computes nothing itself.
 *
 * ── WHAT THIS FILE IS, IN ONE SENTENCE ────────────────────────────────────────────────────────────────
 * It joins the ONE "who does this apply to" resolver (`core/org-criteria.ts`) to the ONE granting engine
 * (`openLeaveYear`, core/leave.ts), and writes down what happened. There is no entitlement arithmetic
 * anywhere below this line, and there must never be any.
 *
 * ── THE INVARIANT THAT GOVERNS EVERYTHING HERE ────────────────────────────────────────────────────────
 * ONE COMPOSITION. The item's build notes: "openLeaveYear, the hire grant, accrueEarnedLeave and the
 * recalc kernel must stay byte-identical in how they compose entitlement. A new generation path MUST call
 * the existing engine, not re-derive days. A second definition of entitlement is the single worst outcome
 * available here."
 *
 * So: `previewLeaveGeneration` and `runLeaveGeneration` call THE SAME FUNCTION with the same arguments and
 * differ in exactly one boolean — `dryRun`. Not "the same rules", not "the same formula": the same call.
 * The validation step cannot drift from the run because there is nothing for it to drift from. That is
 * also why there is no `validateLeaveGeneration` in this codebase: a second function answering "would this
 * employee get days?" would be the second definition the notes name as the worst outcome, and it would
 * pass every test on the day it was written and be wrong six months later.
 *
 *     previewLeaveGeneration  →  openLeaveYear({ …, dryRun: true  })   nothing is written
 *     runLeaveGeneration      →  openLeaveYear({ …, dryRun: false })   the ledger rows are written
 *
 * The verdicts the screen shows (`LeaveYearGrantOutcome`) are read off that one pass. Every value of it is
 * a LABEL on a branch openLeaveYear already had — see its declaration in core/leave.ts for the mapping
 * from the reporter's requested validation list, including the three items on that list that are NOT
 * reachable failures and are named as such rather than faked.
 *
 * ── AND THE SECOND ONE: NO SECOND CRITERIA ENGINE ─────────────────────────────────────────────────────
 * "Who does this apply to" is answered by `resolveOrgCriteriaTargets` — the same predicate, the same SQL
 * and the same as-at-a-date semantics that bulk Leave Adjustments (491c499f), the Notice Board (6e122302)
 * and the entitlement eligibility layer (6e9a126e) use. Nothing here re-implements, wraps or "extends" it.
 * The picker in front of it is `buildOrgCriteriaSections` (core/org-criteria-form.ts), also shared, because
 * a forked PICKER fails silently in a way a forked resolver does not: a control whose name is not a
 * criteria field renders, posts, and narrows nobody.
 *
 * If an axis is missing, it is added THERE, once, for all four consumers. That is exactly what 18103ba4
 * did, and the reason this item did not have to add anything at all.
 *
 * ── WHY THREE TRANSACTIONS AND NOT ONE ────────────────────────────────────────────────────────────────
 * `openLeaveYear` opens its own `withTenant`, and this repo's convention (core/benefit-scheme.ts's
 * reproject call, documented in place) is to SEQUENCE such services rather than nest them — a nested
 * `db.transaction()` takes a second pooled connection and cannot see the outer transaction's uncommitted
 * writes. So a run is: resolve the target set · run the engine · write the log.
 *
 * r301 (e5018593) MADE IT FOUR: resolve · year-open · EARNED ACCRUAL · log. The accrual is a second engine
 * (`accrueEarnedLeave`) aimed at the earned leave pairs the year-open skipped, in its own transaction
 * after the year-open has committed, and a failure there is returned on the result rather than thrown — the
 * same "the ledger is the truth" ordering stated below, one step further along. See the block in `generate`.
 *
 * ⚠️ THE ORDERING IS DELIBERATE AND ITS FAILURE MODE IS STATED. The grant commits BEFORE the log is
 * written, so a crash between them leaves entitlement granted and unlogged. That is the right way round:
 * the LEDGER is the truth about what an employee has, the log is a record about what an operator did, and
 * a bookkeeping failure must never roll back days people have been told they have. The inverse ordering
 * would make the log a gate on the grant — which is precisely the confusion 4b0e76ae had to clear up about
 * `leave_year_config`.
 *
 * ── GENERATE ENTITLEMENT UNTIL MONTH (790f6fbc) ───────────────────────────────────────────────────────
 * A chosen month is NOT a new calculation. For Annual Leave with Monthly Accrual it only changes the as-at
 * date the earned accrual is asked for: the last day of that month, or today when the month is not over
 * (lib/leave-generation-month.ts, the one rule for months). `accrueEarnedLeave` then answers what it answers
 * for that date, the preview through the same call. Every other earning method, the employee selection and the
 * year opening keep `asOfLate`, exactly as without a month; a lump-sum type is never cut to a month, because
 * the hire grant and the recalculation do not know one and would undo it.
 *
 * So a run makes at most TWO accrual calls (`leaveGenerationHandover`), each in its own transaction: a failure
 * of one is reported and the other's days stay. The accrual counts every day already given in the leave cycle,
 * later ones included, and posts only a shortfall: an earlier month chosen later adds nothing and removes
 * nothing. Without a month (`plan.month` absent) the plan, the calls and the stored rows are what they were.
 *
 * ── SOMEBODY WHO JOINED AND LEFT IN THE YEAR, PICKED BY NAME (ea0042b0) ───────────────────────────────
 * A call is asked once more for each last day of service among such employees (`accrualDaysOf`): what they earned is worked out as at
 * that day. Without one of them, which is every run by filters or by entitlement tables, a call is made once, as it always was.
 *
 * ── NOBODY STOPS A RUN FOR EVERYBODY ELSE (fed8129b) ──────────────────────────────────────────────────
 * An employee whose record has a correction HR must review first is LEFT OUT of the run, and the run says so. It used to be refused
 * whole, for everyone. The engines' own guard is untouched and still refuses anything that includes them: this file, the background
 * job and the automatic scheduler leave them out of what the engine processes, by the guard's own predicate. What a run did for each
 * employee is one of four statuses (lib/leave-generation-status.ts), decided once in `completeLeaveGeneration` for the preview, the
 * result, the record and the log. No calculation changed: whoever has the leave already is skipped by the engine, as before.
 *
 * ── WHAT IS DELIBERATELY NOT IN THIS RELEASE ──────────────────────────────────────────────────────────
 * RECALCULATE PREVIOUS YEAR. The approved plan calls it "the most sensitive thing in this request" and
 * puts it in release two, behind an explicit per-employee delta preview, its own separate confirmation,
 * compensating ADJUSTMENT rows (never an UPDATE of a ledger row) and a `sys:` reason prefix. Nothing in
 * this file rewrites a closed year, and `runLeaveGeneration` has no parameter that could be made to.
 *
 * PRORATE FOR NEW EMPLOYEES is not a toggle here because it is not a decision this sweep makes.
 * r193 CORRECTED THE REASON WITHOUT CHANGING THE ANSWER: `openLeaveYear` used to skip everyone hired
 * during the year outright (`hiredOn < yearStart`), which is the fault that round fixed. It now reaches
 * them and grants from their JOIN DATE, shaped by the same `hireYearGrantDays` the hire grant uses — so
 * proration is still automatic, still one definition, and still not something a checkbox here decides.
 * 80f9d462: HR decides it per leave type, for joiners and leavers, on Leave Policy (`leaveYearShare` in core/leave.ts).
 *
 * A PROGRESS BAR. Production carries 26 employments (measured 2026-08-05). A run is one transaction and
 * finishes before the response does, so a progress bar would be an animation of an already-completed
 * operation — and the honest version of it requires background-job infrastructure this repo does not have
 * and should not grow for 26 rows. The completion summary and the downloadable log ship instead, which is
 * what the plan's build notes ask for in as many words.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, notInArray, sql, type SQL } from 'drizzle-orm';

import { withTenant, type SessionContext, type Tx } from '../db/client';
import { appendEvent, actorOf } from '../db/events';
import { anyUuid, uuidArrayParam } from '../db/sql-arrays';
import {
  employment,
  leaveGenerationRun,
  leaveGenerationRunItem,
  leaveType,
  person
} from '../db/schema';
import { employmentsInEntitlementTablesTx, type InEntitlementTables } from './entitlement-table-people';
import { buildTemplateEntitlementResolver, countTemplatesForLeaveType, templateStartsWithinWindow } from './entitlement-template';
import { EVENT_CYCLE_OVERRIDE } from './leave-compute';
import {
  accrueEarnedLeave,
  asOfForLeaveYear,
  informationLeaveReviewEmploymentIdsTx,
  LeaveInformationCorrectionReviewError,
  isEarnedAccrualType,
  leaveEarningColumns,
  pairsWithLedgerRowsAfter,
  pairsWithNextCycleStarted,
  isAccrualUnconfigured,
  isEarnedMethod,
  openLeaveYear,
  type OpenLeaveYearResult,
  type EarnedAccrualResult,
  type EarnedAccrualWorking,
  type LeaveYearGrantFigures,
  type LeaveYearGrantOutcome,
  type LeaveYearGrantRow,
} from './leave';
// a4c7243d stage 3 — the figure types, for the results list (screens read them from here, not the leave pack).
export type { LeaveYearGrantFigures, LeaveYearGrantWarning } from './leave';
import { actorDisplayNameSql } from './actor-display-names';
import { orgCriteriaPredicate, resolveOrgCriteriaTargets, type OrgCriteria } from './org-criteria';
import { isAdmin } from '../lib/authz-model';
import { creditRunCovers, earnsOverYear, type LeaveEarningRow } from '../lib/leave-earning';
import { leaveTypeHasNoBalance } from '../lib/leave-entitlement-type';
import { formatPayPeriodMonth, todayInKualaLumpur } from '../lib/hr-date';
import { formatDmyTime } from '../lib/date-display';
import { csvSafeCell } from '../lib/csv';
import { accrualDaysOf } from '../lib/leave-generation-days';
import { assertGenerationMonth, generationMonthKey, untilMonthAsOf } from '../lib/leave-generation-month';
import { NOT_INCLUDED_REASONS, generationLinePasses, generationLineVerdict, generationResultVerdict, notIncludedReason, notIncludedVerdict, storedOutcome, type NotIncludedReason } from '../lib/leave-generation-results';
import {
  GENERATION_NOT_GRANTED_REASONS,
  countGenerationPairs,
  countPeople,
  employeesProcessed,
  generationFailureReason,
  generationPersonStatus,
  generationResultGroup,
  generationRunChoice,
  generationRunStatus,
  generationTargetMode,
  notGrantedReason,
  readGenerationTotals,
  resultCountOf,
  resultsSuccessful,
  resultsTotal,
  type GenerationEmployeeGroup,
  type GenerationExecutionType,
  type GenerationFailureReason,
  type GenerationNotGrantedReason,
  type GenerationPairResult,
  type GenerationPeople,
  type GenerationPersonStatus,
  type GenerationReasonDetail,
  type GenerationResultGroup,
  type GenerationResults,
  type GenerationRunStatus,
  type GenerationTargetMode,
} from '../lib/leave-generation-status';
import type { GenerationWhy } from '../lib/leave-generation-people';
import { generationFailureReasonOf, generationRunReference, logGenerationFailure } from './leave-generation-failure';
import { explainStoredLines, pairsHoldingDays, whyInLog } from './leave-generation-log';
import { leftOut, peopleColumns, shownCounts, storedPeople, type PeopleRow } from './leave-generation-people';
import { administersCompanyWhere, administersEveryCompany, callerAdministeredCompaniesSql } from './approvals';
import { LIST_COUNT_CAP, cappedTotal, keysetReadLimit, keysetSlice, type KeysetPageQuery, type KeysetRead, type ListTotal } from '../lib/pagination';

/** What the screen posts. `criteria` and `employmentIds` are alternatives, chosen by `targetMode`. */
export type LeaveGenerationRequest = {
  year: number;
  /** Empty ⇒ every leave type this sweep grants (the unscoped behaviour that has always existed). */
  leaveTypeIds?: string[];
  /** 470dbc9d: 'tables' takes neither filters nor people. Who they are is worked out here, whatever the browser sends with it. */
  targetMode: GenerationTargetMode;
  /** `{}` is legal and means EVERYONE — core/org-criteria.ts's own semantics. The screen must show the count. */
  criteria?: OrgCriteria;
  employmentIds?: string[];
  /**
   * 790f6fbc — the month of `year` (1 to 12) that Annual Leave with Monthly Accrual is generated until. ABSENT = the run as it
   * was before this field, which is also what a job queued before it asks for. Ignored, and not recorded, when no leave type
   * in the run uses Monthly Accrual.
   */
  untilMonth?: number;
};

/** 790f6fbc — the month a run applied: its as-at date, and the leave types it applies to. */
export type LeaveGenerationMonth = { untilMonth: number; asOf: string; leaveTypeIds: string[] };

/** One line of the preview / the stored log, with the names a human needs to act on it. */
export type LeaveGenerationLine = {
  employmentId: string;
  employeeName: string;
  leaveTypeId: string;
  leaveTypeName: string;
  outcome: LeaveYearGrantOutcome;
  days: number;
  carry: number;
  forfeit: number;
  belowStatutoryFloor: boolean;
  /** r299 (3de1453a) — the engine's own `LeaveYearGrantRow.earnedMethodNotAnnualLeave`, passed through: an
   *  `earned_method` line on a type whose stored method is not in use. The screen labels it. The run
   *  keeps such a line as `unconfigured_method` (`storedOutcome`, fed8129b), so a method chosen later does not change its reason. */
  earnedMethodNotAnnualLeave: boolean;
  /**
   * r301 (e5018593) — did the earned accrual this generation triggered REACH this line, and with what?
   *   'topped_up'   the accrual posted (or, on a preview, would post) days for this pair.
   *   'up_to_date'  the accrual reached the pair and nothing was outstanding.
   *   null          not reached: not a line of a type that earns over the year, a future year, a failed accrual, or an
   *                 employee the accrual resolved no earned entitlement for at its as-at date.
   * A reached line COUNTS AS PASSED and leaves the issues table. ⚠️ A DISPLAY flag and NOT stored: the run item keeps the
   * engine's `earned_method` for such a line (test E pins the outcome set), and the days that were added beside it.
   */
  earnedAccrual: 'topped_up' | 'up_to_date' | null;
  /** 9e2b2778 — the engine's `LeaveYearGrantRow.noEntitlementDetail`, passed through. The run keeps 'prorated_to_zero' as the
   *  line's outcome (`storedOutcome`, fed8129b). */
  noEntitlementDetail?: 'no_band' | 'prorated_to_zero';
  /** 470dbc9d — the engine's `LeaveYearGrantRow.noEntitlementReason`, passed through, and 'table_later' where `completeLeaveGeneration`
   *  found them in a table by the day of the run. Kept with the line. */
  noEntitlementReason?: GenerationReasonDetail;
  /**
   * a4c7243d stage 3 — the engine's `LeaveYearGrantRow.figures` (preview only), with `earnedToDate` filled
   * from the earned accrual's own pair where that accrual reached the line. Display only, NOT stored.
   */
  figures?: LeaveYearGrantFigures;
  /** 790f6fbc — this line's row of the table at the top of the employee's details. The preview only, NOT stored. */
  summary?: LeaveGenerationLineSummary;
  /** 790f6fbc — the joining date of an employee who joined after the chosen month, on a line that month left without days. */
  joinedAfterMonth?: string;
  /** fed8129b — the part of the run that adds this line's days failed, and why. Absent otherwise. */
  failure?: GenerationFailureReason;
};

/**
 * 790f6fbc — WHAT ONE LEAVE TYPE GIVES ONE EMPLOYEE IN THIS RUN, each figure as the engines gave it. The screen prints them and
 * works nothing out. Null = the run did not work the figure out for this line; the reason on the line says why.
 */
export type LeaveGenerationLineSummary = {
  /** The leave type's `accrual_method`, or `UP_FRONT_METHOD` for one that gives its leave up front. Null when HR has not chosen one. */
  earningMethod: string | null;
  /** The chosen month, on a line it applies to. Null = "Not used". */
  untilMonth: number | null;
  /** The entitlement up to the month, or for the year when leave is given up front. */
  earnedToDate: number | null;
  /** What the employee holds for the leave year before this run. */
  existing: number | null;
  /** What this run adds: 0 when they hold as much, or more. */
  additional: number;
  /** An earned line the accrual reached: how `earnedToDate` came about. */
  working: EarnedAccrualWorking | null;
};

/**
 * 9e2b2778 (revision 2) — ONE CHOSEN EMPLOYEE, AND WHAT THIS RUN DOES FOR THEM. Built by the service from its
 * own lines and its own selection; the screen lists these and recounts nothing.
 *
 *   'granted'          at least one line is granted (or topped up by the earned accrual): `days` is the total.
 *   'already_granted'  passed without new days: already granted this year, or earned accrual up to date.
 *   'not_granted'      reached by the engine, and no line passed — the lines say why, per leave type.
 *   'not_included'     chosen, but never handed to the engine; `notIncluded` says why.
 *
 * `employees.length` = `employeesPassed` + `employeesFailed` + `employeesNotIncluded`, always.
 */
export type LeaveGenerationEmployee = {
  employmentId: string;
  name: string;
  employeeCode: string | null;
  /** ae9af453 — the position they hold today, whatever year is generated. */
  position: string | null;
  status: 'granted' | 'already_granted' | 'not_granted' | 'not_included';
  /** fed8129b — the one status the screens, the record and the log count this employee under (`generationPersonStatus`). */
  person: GenerationPersonStatus;
  days: number;
  notIncluded: {
    /** 'information_correction_review': an information-only correction dated after 1 January needs a historical review first
     *  (`assertInformationLeavePeriodTx`), so the run leaves them out. */
    reason: NotIncludedReason;
    hiredOn: string;
    terminatedOn: string | null;
  } | null;
};

/**
 * r301 (e5018593) — THE EARNED HALF OF A GENERATION (Annual Leave and, since 54667f1a, every type that earns), present whenever the engine logged at least
 * one `earned_method` line (null when it logged none, which is every tenant with no earned type selected).
 *
 * Three figures, each read off the accrual engine's own counters and never re-derived:
 *   posted    = `granted` — pairs of employee and leave type topped up.
 *   upToDate  = Σ breakdown.employeeCount − posted — pairs reached with nothing outstanding.
 *   days      = Σ breakdown.entitlementGenerated.
 */
export type LeaveGenerationAccrual = {
  /** `earned_method` lines on a type that earns over the year — the pairs handed to (or, for a future year, held back from)
   *  accrual. The stored result keeps the field's first name. */
  annualLeaveLines: number;
  /** 54667f1a — among those lines is a leave type that is not Annual Leave, so the messages say "earned leave". Absent
   *  otherwise: a run of Annual Leave alone answers, and says, what it always did. */
  otherTypes?: true;
  /** r299 stranded lines: an earned method that is not in use (lib/leave-earning.ts). Never accrued, only counted. */
  notAnnualLeaveLines: number;
  /** The year has not started. Nothing is accrued in advance: earned days are earned as the year goes by. */
  skippedFutureYear: boolean;
  /**
   * r301 (parent hand-fix) — how many employees have a PAST-year pair NOT handed over because the FOLLOWING leave year has already started
   * for them on the ledger. Adding the old year's days now would land after that year's carry forfeit was fixed and
   * carry past the cap (r301 verifier, measured: carried 3 over a cap of 2).
   */
  heldBackNextYearStarted: number;
  /** Carry forfeits the accrual posted (or would post). Also folded into the run's `forfeits`, which the toast, the
   *  run log and the event report — the verifier found them posted and never mentioned. */
  forfeits: number;
  /** The as-at date the accrual ran at (the generation's late edge); null when it did not run. */
  asOf: string | null;
  posted: number;
  upToDate: number;
  days: number;
  /** One row per leave type the accrual reached — the preview's "Earned leave to add" table. */
  byLeaveType: { leaveTypeId: string; leaveTypeName: string; posted: number; upToDate: number; days: number }[];
  /** The accrual threw. The generation before it is ALREADY COMMITTED and stays so; this is the reason. */
  error: string | null;
  /**
   * 790f6fbc — only in a run until a month. `asOf` above is then the date of the types the month does not apply to, or the
   * month's own date when there are none.
   */
  month?: LeaveGenerationMonth;
  /** 790f6fbc — only in a run until a month, beside `error`: the leave types no earned days were added for. The figures above
   *  are those of the other earned types, whose days are kept. */
  failedLeaveTypes?: string[];
};

export type LeaveGenerationResult = {
  year: number;
  /** Employments the SELECTION resolved to, before the sweep's own year-boundary eligibility. */
  employeesSelected: number;
  /** Employments the sweep actually reached — selected AND active across the year boundary. */
  employeesReached: number;
  /** Employments with at least one granted line, and employments the run granted nothing for. */
  employeesPassed: number;
  employeesFailed: number;
  granted: number;
  skipped: number;
  forfeits: number;
  lines: LeaveGenerationLine[];
  /**
   * 6e9a126e — WHICH ELIGIBILITY RULE DECIDED THIS EMPLOYEE, per employment, for the FIRST selected leave
   * type. Empty whenever no entitlement template exists for that type, which is every tenant today: the
   * template layer shipped in 6e9a126e release one and NO granting engine reads it until release two.
   *
   * It is surfaced anyway, and labelled on screen as what it is, because the plan promises "the screen
   * tells you which rule won so it is never a guess" — and the moment release two re-points the engines,
   * this column becomes the explanation of the days beside it with no further change here.
   */
  decidedBy: { employmentId: string; ruleName: string | null; templateName: string; alsoMatched: number }[];
  /** r301 (e5018593) — the earned leave this generation added, or would add. See the type. */
  accrual: LeaveGenerationAccrual | null;
  /**
   * 9e2b2778 (revision 2) — every chosen employee with this run's result for them: the selection's matches
   * (By criteria) or the people picked and pasted (Pick individually), including those the selection or the
   * engine left out. Read by step ② (who the criteria picked) and step ③ (results by employee).
   */
  employees: LeaveGenerationEmployee[];
  /** Chosen employees the run never reached. `employees.length` = passed + failed + this. */
  employeesNotIncluded: number;
  /** fed8129b — the same employees by their one status (`person`). */
  people: GenerationPeople;
  /** 470dbc9d — the same employees as HR reads a run that has ended. Set by the run, never by a check with nothing written. */
  results?: GenerationResults;
  /** 790f6fbc — the month this run applied. Absent when none was sent, or no leave type in the run uses Monthly Accrual. */
  untilMonth?: number;
  /** Set only by `runLeaveGeneration` — the processing-log row this run wrote. */
  runId?: string;
};

/**
 * ④ VALIDATION & PREVIEW — a DRY RUN of the real thing, not a checklist beside it.
 *
 * Writes nothing: no ledger row, no domain event, no processing-log row. The counters and lines it returns
 * are what `runLeaveGeneration` will produce from the same inputs, because they come from the same call.
 */
export async function previewLeaveGeneration(
  ctx: SessionContext,
  p: LeaveGenerationRequest,
): Promise<LeaveGenerationResult> {
  return generate(ctx, p, true);
}

/**
 * ⑤ PROCESS — the real run, then the log.
 *
 * `openLeaveYear` is idempotent on its own `openedSet`, which is read from the LEDGER and never from a
 * configuration table. r193 re-keyed it from "an accrual row dated 1 January" to "an accrual row anywhere
 * in the leave year", because the grant is no longer always dated 1 January — see `yearOpenMarkerCond` in
 * core/leave.ts, which is the single most dangerous line in that change. Pressing Process twice still
 * reports the second pass as `already_open` and posts nothing, which is the guarantee this screen sells.
 */
export async function runLeaveGeneration(
  ctx: SessionContext,
  p: LeaveGenerationRequest,
): Promise<LeaveGenerationResult> {
  return generate(ctx, p, false);
}

/**
 * What one Generate Entitlement run is aimed at, read once before anything is written: the year, the selected
 * people (③), and the two facts the earned leave hand-over needs. Shared by the synchronous run and the
 * background job (core/leave-cohort-worker.ts), so both select exactly the same people.
 */
export type LeaveGenerationPlan = {
  year: number;
  leaveTypeIds: string[];
  targetMode: GenerationTargetMode;
  criteria: OrgCriteria;
  givenIds: string[];
  today: string;
  asOf: string;
  asOfLate: string;
  targets: string[];
  /**
   * ea0042b0 — the employees HR picked by name who joined and left inside the year, with their last day of service: the day the earned
   * accrual is asked for (`leaveGenerationHandover`). Absent when there are none, and in every other way of choosing.
   */
  leftInYear?: Record<string, string>;
  earnedAnnualTypeIds: string[];
  /** 54667f1a — those of them that are not Annual Leave. Absent when there are none. */
  otherEarningTypeIds?: string[];
  /** `employmentId|leaveTypeId` keys whose following year has already started (see below). */
  nextYearStarted: string[];
  /**
   * fed8129b — selected employments with an information-only correction dated after 1 January, which the engine's own guard
   * (`assertInformationLeavePeriodTx`) refuses to process for this year. The preview and the run leave them out of what the engine
   * processes and name them ('information_correction_review'). Set by whoever asked the engine: `generate`, or the background job from
   * what each of its batches left out.
   */
  needsReview?: string[];
  /** 790f6fbc — the month this run applies, when one was sent and a leave type in the run uses Monthly Accrual. */
  month?: LeaveGenerationMonth;
};

function generationYear(p: Pick<LeaveGenerationRequest, 'year'>): number {
  const year = Number(p.year);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) {
    // The same window openLeaveYearAction has always enforced, said once here so both the preview and the
    // run refuse it identically rather than the preview quietly returning an empty, encouraging result.
    throw new Error('Choose an entitlement year between 2020 and 2100.');
  }
  return year;
}

/** The companies an administrator of some companies is HR for; null for an administrator of every company, whom nothing narrows. */
async function ownCompaniesTx(tx: Tx, ctx: SessionContext): Promise<string[] | null> {
  if (administersEveryCompany(ctx)) return null;
  const own = callerAdministeredCompaniesSql(ctx);
  if (!own) return [];
  const [row] = await tx.execute<{ ids: string[] }>(sql`select to_json(${own}) as ids`);
  return row?.ids ?? [];
}

/** The employments a run is for, in the order of their ids: matched, picked and employed, or in a table of its leave types, on either
 *  of its two dates. fed8129b: an administrator of some companies generates for those companies only, whoever else row security
 *  shows them. 470dbc9d: `tables` is what the tables left out, for the screen. ea0042b0: and `leftInYear`, of the picked ones only. */
async function selectedEmploymentsTx(
  tx: Tx,
  ctx: SessionContext,
  p: Pick<LeaveGenerationPlan, 'targetMode' | 'leaveTypeIds' | 'criteria' | 'givenIds' | 'asOf' | 'asOfLate'>,
): Promise<{ targets: string[]; tables?: Omit<InEntitlementTables, 'employmentIds'>; leftInYear?: Record<string, string> }> {
  const withinCompanies = (await ownCompaniesTx(tx, ctx)) ?? undefined;
  if (p.targetMode === 'tables') {
    const { employmentIds, ...tables } = await employmentsInEntitlementTablesTx(tx, { leaveTypeIds: p.leaveTypeIds, dates: [p.asOf, p.asOfLate], withinCompanies });
    return { targets: employmentIds, tables };
  }
  const at = (on: string) =>
    p.targetMode === 'individual'
      ? // Even a typed list goes through the SHARED resolver, with an empty criteria object, so the
        // individual path inherits the identical active-on-`asOf` rule (hired by then, not already gone)
        // instead of a second hand-written one. `employmentIds` is a RESTRICTION on that predicate.
        resolveOrgCriteriaTargets(tx, { criteria: {}, asOf: on, employmentIds: p.givenIds, withinCompanies })
      : resolveOrgCriteriaTargets(tx, { criteria: p.criteria, asOf: on, withinCompanies });
  const early = await at(p.asOf);
  if (p.asOfLate === p.asOf) return { targets: early };
  const late = await at(p.asOfLate);
  const left = p.targetMode === 'individual' ? await pickedAndLeftInYearTx(tx, p, withinCompanies) : [];
  return {
    targets: [...new Set([...early, ...late, ...left.map((e) => e.id)])],
    ...(left.length ? { leftInYear: Object.fromEntries(left.map((e) => [e.id, e.lastDay])) } : {}),
  };
}

/**
 * ea0042b0 — OF THE EMPLOYEES HR PICKED BY NAME, those who joined in the year and left before its late edge. Neither of the two dates
 * finds them, and nobody else adds what they earned: the hire grant gives nothing for a leave type that earns (core/org.ts). The
 * shared predicate is asked as at each one's own joining date, so it stays the one definition of "employed", inside the same companies.
 * Only for a run by name. Filters and entitlement tables never reach somebody who has come and gone. Nor does the Automatic
 * Entitlement Scheduler through here: it asks for the last day itself, which is its late edge.
 */
async function pickedAndLeftInYearTx(
  tx: Tx,
  p: Pick<LeaveGenerationPlan, 'givenIds' | 'asOf' | 'asOfLate'>,
  withinCompanies: string[] | undefined,
): Promise<{ id: string; lastDay: string }[]> {
  // ⚠️ An empty list is no restriction to the predicate, and here it has to be nobody.
  if (p.givenIds.length === 0) return [];
  return tx
    .select({ id: employment.id, lastDay: sql<string>`${employment.terminatedOn}::text` })
    .from(employment)
    .where(and(
      orgCriteriaPredicate({ criteria: {}, asOf: sql`${employment.hiredOn}`, employmentIds: p.givenIds, withinCompanies }),
      gte(employment.hiredOn, p.asOf),
      lt(employment.terminatedOn, p.asOfLate),
    ))
    .orderBy(employment.id);
}

/** fed8129b, 470dbc9d — everybody a run would be asked for, with nothing worked out: who is selected, and who was picked and is not.
 *  The same people, by the same two dates, as the plan below and the results of the run. In the order of their ids. */
export async function leaveGenerationSelectionTx(
  tx: Tx,
  ctx: SessionContext,
  p: LeaveGenerationRequest,
  today: string = todayInKualaLumpur(),
): Promise<{ employmentIds: string[]; tables?: Omit<InEntitlementTables, 'employmentIds'> }> {
  const targetMode = generationTargetMode(p.targetMode);
  const givenIds = targetMode === 'individual' ? dedupe(p.employmentIds) : [];
  if (targetMode === 'individual' && givenIds.length === 0) return { employmentIds: [] };
  const year = generationYear(p);
  const { targets, tables } = await selectedEmploymentsTx(tx, ctx, {
    targetMode, leaveTypeIds: dedupe(p.leaveTypeIds), criteria: p.criteria ?? {}, givenIds, asOf: `${year}-01-01`, asOfLate: asOfForLeaveYear(year, today),
  });
  const known = new Set(targets);
  const others = givenIds.filter((id) => !known.has(id));
  const picked = others.length ? await readChosenEmployments(tx, ctx, others) : [];
  return { employmentIds: [...targets, ...picked.map((e) => e.employmentId)].sort(), ...(tables ? { tables } : {}) };
}

/** `today` is the run's own date: now, or the date an automatic run stands for (core/leave-entitlement-scheduler.ts). */
export async function planLeaveGeneration(
  ctx: SessionContext,
  p: LeaveGenerationRequest,
  today: string = todayInKualaLumpur(),
): Promise<{ plan: LeaveGenerationPlan; empty?: undefined } | { empty: LeaveGenerationResult; plan?: undefined }> {
  const year = generationYear(p);
  // r301: `today` is read ONCE and shared by the month check, the selection's late edge and the earned accrual below, so no two
  // of them can straddle a midnight.
  assertGenerationMonth({ year, untilMonth: p.untilMonth }, today);
  const leaveTypeIds = dedupe(p.leaveTypeIds);
  const targetMode = generationTargetMode(p.targetMode);
  const criteria = targetMode === 'criteria' ? (p.criteria ?? {}) : {};
  const givenIds = targetMode === 'individual' ? dedupe(p.employmentIds) : [];

  // ── ③ EMPLOYEE SELECTION ────────────────────────────────────────────────────────────────────────────
  // AS AT 1 JANUARY of the entitlement year, which is the date the sweep itself grants on. Resolving the
  // criteria "as of today" while the engine grants as of the year start would select the people who are in
  // Finance NOW for a year they spent somewhere else — and a target set nobody can reproduce is exactly
  // what core/org-criteria.ts's header warns about.
  const asOf = `${year}-01-01`;
  // ⚠️ r193 — A FOURTH GATE, AND IT IS IN THIS FILE, NOT THE ENGINE.
  //
  // `resolveOrgCriteriaTargets` excludes any employment with `hired_on > asOf`. Selecting at 1 January
  // therefore drops every mid-year joiner BEFORE `openLeaveYear` is even called — 18 of the reporting
  // account's 40 active employments. Fixing the engine's own `hiredOn` filter without fixing this one
  // would have left the Generate Entitlement screen, which is the reporter's only way in, behaving exactly
  // as it does today. The round's plan named three faults; this was not one of them.
  //
  // ONE asOf CANNOT EXPRESS THE ANSWER, because the sweep now grants each employment from the LATER of
  // 1 January and their join date — a different date per person. So the selection is the UNION of two
  // dated resolutions of the SAME criteria through the SAME resolver, which is still no second criteria
  // engine:
  //   • 1 JANUARY — everyone employed at the year boundary, INCLUDING people who left during the year.
  //     This is the pass that already existed and it is kept whole, so nobody who is selected today stops
  //     being selected.
  //   • THE YEAR'S LATE EDGE — `asOfForLeaveYear` (core/leave.ts), the one existing definition of "an
  //     asOf inside this leave year": today for the current year, 31 December for a past or future one.
  //     This is the pass that sees the joiners, and it reads their department / position as at then.
  //
  // The union only ever ADDS people, and every one it adds is re-tested by `openLeaveYear`'s own
  // year-boundary conditions, so this widens WHO IS CONSIDERED and never what is granted.
  //
  // ea0042b0 — SOMEBODY WHO JOINED AND LEFT INSIDE THE YEAR, both before the late edge, is in neither pass. Leave given up front was
  // given when they joined; leave that is earned over the year was not, and only HR can say that it is still due. So they are in the
  // run when HR picks them by name, and in no other (`pickedAndLeftInYearTx`).
  const asOfLate = asOfForLeaveYear(year, today);
  // 470dbc9d — for a run over the entitlement tables this is where its employees are worked out: when it starts, by the server.
  const { targets, leftInYear } = await withTenant(ctx, (tx) => selectedEmploymentsTx(tx, ctx, { targetMode, leaveTypeIds, criteria, givenIds, asOf, asOfLate }));

  // ⚠️⚠️ AN EMPTY TARGET SET MUST NOT MEAN "EVERYONE" — AND THE GUARD MUST SIT *BEFORE* THE ENGINE CALL.
  //
  // `openLeaveYear` reads an empty `employmentIds` as NO RESTRICTION. That is correct for the unscoped
  // year-open and catastrophic here, where an empty set means the operator's criteria matched NOBODY.
  //
  // THE FIRST CUT OF THIS FUNCTION GOT IT WRONG IN THE WORST POSSIBLE WAY, and the test caught it: it
  // called the engine anyway and then zeroed the RETURNED counters, so `granted: 0` and `lines: []` were
  // reported to the screen while the sweep had already written an accrual row for every employment in
  // the tenant. A preview that under-reports what it just did is worse than no preview, and the
  // corresponding real run would have silently granted the whole company off a criteria set that matched
  // nobody. `test/leave-generation.test.ts` asserts on the LEDGER, not on the return value, which is the
  // only reason this was visible at all.
  //
  // So: return before the engine is ever asked. Nothing to compute, nothing to write, and — stated as a
  // decision rather than left as an oversight — NO processing-log row either. A run that reached nobody
  // changed nothing, so there is nothing for a log to explain; and the screen never offers Generate in
  // that state anyway, so this path is a mis-aimed form rather than an operation somebody performed.
  // (fed8129b: a selection whose employees ALL need review is another matter. It matched people, so it is recorded; the
  // engine is not asked then either, for the reason above. 470dbc9d: leave types whose tables hold nobody are the same: nobody is
  // processed, and never everybody.)
  //
  // NOTE THE ASYMMETRY, WHICH IS DELIBERATE: an empty `leaveTypeIds` is the OPPOSITE — it legitimately
  // means "every type this sweep grants", because that is exactly what the plain Generate button this
  // screen replaces has always done. Empty PEOPLE is a mistake; empty TYPES is a choice.
  if (targets.length === 0) {
    // 9e2b2778 — nothing reaches the engine, but the people who were PICKED are still named, each with the
    // selection's reason for leaving them out. One bounded read of the picked ids; By criteria has none.
    const chosen = givenIds.length ? await withTenant(ctx, (tx) => readChosenEmployments(tx, ctx, givenIds)) : [];
    const employees = chosen.map((e) => notIncludedEmployee(e, notIncludedReason(e, { year, asOfLate, selected: false, engineVisitedAnyType: false })));
    return { empty: {
      year,
      employeesSelected: 0,
      employeesReached: 0,
      employeesPassed: 0,
      employeesFailed: 0,
      granted: 0,
      skipped: 0,
      forfeits: 0,
      lines: [],
      decidedBy: [],
      accrual: null,
      employees,
      employeesNotIncluded: employees.length,
      people: countPeople(employees.map((e) => e.person)),
    } };
  }

  // r301 (parent hand-fix), 54667f1a — which leave types in scope EARN OVER THE YEAR (lib/leave-earning.ts), read BEFORE the year-open so the
  // two engines stay strictly sequenced with no transaction of this module's between them (§5's guard). Used below
  // to hand `already_open` pairs on those types to the accrual too.
  const earningTypes = (
    await withTenant(ctx, (tx) =>
      tx
        .select({
          id: leaveType.id,
          ...leaveEarningColumns,
          accrualMethod: leaveType.accrualMethod,
          accrualUnconfigured: leaveType.accrualUnconfigured,
          archivedAt: leaveType.archivedAt,
        })
        .from(leaveType)
        .where(leaveTypeIds.length ? inArray(leaveType.id, leaveTypeIds) : undefined),
    )
  ).filter(earnsOverYear);
  // The field keeps its name in the plan a background job has stored: these are Annual Leave and any other type that earns.
  const earnedAnnualTypeIds = new Set<string>(earningTypes.map((t) => t.id));
  const otherEarningTypeIds = earningTypes.filter((t) => !isEarnedAccrualType(t)).map((t) => t.id);

  // 790f6fbc — a month means something to leave types with Monthly Accrual only. With none in the run it is dropped here, so
  // it changes nothing and is not recorded.
  const monthlyTypeIds = p.untilMonth === undefined ? [] : earningTypes.filter((t) => t.archivedAt === null && usesMonthlyAccrual(t)).map((t) => t.id);
  const month: LeaveGenerationMonth | undefined =
    p.untilMonth !== undefined && monthlyTypeIds.length > 0
      ? { untilMonth: p.untilMonth, asOf: untilMonthAsOf(year, p.untilMonth, today), leaveTypeIds: monthlyTypeIds }
      : undefined;

  // r301 (parent hand-fix) — for a PAST year, which (employee, earning leave type) pairs already have ANY ledger
  // row dated after that year: their following year has started, so its carry has been (or is being) worked out on a
  // balance that did not include the old year's missing days. Read before the year-open, like the lookup above.
  const toYearEnd = [...earnedAnnualTypeIds].filter((id) => !month?.leaveTypeIds.includes(id));
  const nextYearStarted =
    today > `${year}-12-31` && toYearEnd.length > 0 && targets.length > 0
      ? await pairsWithLedgerRowsAfter(ctx, { employmentIds: targets, leaveTypeIds: toYearEnd, after: `${year}-12-31` })
      : new Set<string>();
  // 790f6fbc — the types a month applies to are held back by the employee's OWN leave year, which may end before December.
  if (month) for (const key of await pairsWithNextCycleStarted(ctx, { employmentIds: targets, leaveTypeIds: month.leaveTypeIds, asOf: month.asOf, today })) nextYearStarted.add(key);
  return { plan: { year, leaveTypeIds, targetMode, criteria, givenIds, today, asOf, asOfLate, targets, ...(leftInYear ? { leftInYear } : {}), earnedAnnualTypeIds: [...earnedAnnualTypeIds], nextYearStarted: [...nextYearStarted], ...(month ? { month } : {}), ...(otherEarningTypeIds.length ? { otherEarningTypeIds } : {}) } };
}

/** 790f6fbc — does "Generate Entitlement Until Month" apply to this leave type? One that earns by the month (54667f1a: Annual
 *  Leave or any other), with its earning method chosen. The screen's options carry this answer. */
export function usesMonthlyAccrual(t: LeaveEarningRow & { accrualUnconfigured?: Date | string | null }): boolean {
  return earnsOverYear(t) && t.accrualMethod === 'earned_monthly' && !isAccrualUnconfigured(t);
}

/** 790f6fbc — one accrual call of a run. 'rest' is the only one without a month. ea0042b0: `lastDays` are its employees whose leave is
 *  worked out for their last day of service instead, which is never after `asOf`. Absent when there are none. */
export type LeaveGenerationAccrualCall = { part: 'rest' | 'monthly'; asOf: string; leaveTypeIds: string[]; employmentIds: string[]; lastDays?: Record<string, string> };

/** r301 — which year-open lines the SAME generation hands to the earned accrual (see the notes in `generate`). */
export function leaveGenerationHandover(plan: Pick<LeaveGenerationPlan, 'year' | 'today' | 'asOfLate' | 'leftInYear' | 'earnedAnnualTypeIds' | 'otherEarningTypeIds' | 'nextYearStarted' | 'month'>, engineRows: readonly LeaveYearGrantRow[]) {
  const { year, today } = plan;
  const earnedAnnualTypeIds = new Set(plan.earnedAnnualTypeIds);
  const nextYearStarted = new Set(plan.nextYearStarted);
  const earnedLines = engineRows.filter((r) => r.outcome === 'earned_method');
  const openAnnualLeaveLines = engineRows.filter(
    (r) => r.outcome === 'already_open' && earnedAnnualTypeIds.has(r.leaveTypeId),
  );
  const annualLeaveLines = [...earnedLines.filter((r) => !r.earnedMethodNotAnnualLeave), ...openAnnualLeaveLines];
  const handedLines = annualLeaveLines.filter((r) => !nextYearStarted.has(`${r.employmentId}|${r.leaveTypeId}`));
  const handedPairs = new Set(handedLines);
  const skippedFutureYear = today < `${year}-01-01`;
  const accrualStart = (): LeaveGenerationAccrual | null => earnedLines.length > 0 || openAnnualLeaveLines.length > 0 ? {
      annualLeaveLines: annualLeaveLines.length,
      ...(annualLeaveLines.some((r) => plan.otherEarningTypeIds?.includes(r.leaveTypeId)) ? { otherTypes: true as const } : {}),
      notAnnualLeaveLines: earnedLines.filter((r) => r.earnedMethodNotAnnualLeave).length,
      skippedFutureYear,
      // Employees, as the notice says: one may be held back for several leave types.
      heldBackNextYearStarted: skippedFutureYear ? 0 : new Set(annualLeaveLines.filter((r) => !handedPairs.has(r)).map((r) => r.employmentId)).size,
      forfeits: 0,
      asOf: null,
      posted: 0,
      upToDate: 0,
      days: 0,
      byLeaveType: [],
      error: null,
    } : null;
  /** The accrual calls the hand-over makes: none when there is nothing to hand over (or a future year), and one otherwise. A
   *  run until a month has a second one, for the leave types the month applies to, as at that month (790f6fbc). */
  const { month } = plan;
  const callFor = (part: LeaveGenerationAccrualCall['part'], until: string, rows: readonly LeaveYearGrantRow[]): LeaveGenerationAccrualCall[] => {
    if (rows.length === 0 || skippedFutureYear) return [];
    const employmentIds = [...new Set(rows.map((r) => r.employmentId))];
    // ea0042b0 — a run only for people who have left is worked out for the last of their last days, and says that date.
    const left = Object.entries(plan.leftInYear ?? {}).filter(([id, lastDay]) => lastDay < until && employmentIds.includes(id));
    const asOf = left.length < employmentIds.length ? until : left.map(([, lastDay]) => lastDay).sort()[left.length - 1];
    return [{ part, asOf, leaveTypeIds: [...new Set(rows.map((r) => r.leaveTypeId))], employmentIds, ...(left.length ? { lastDays: Object.fromEntries(left) } : {}) }];
  };
  const byMonth = (r: LeaveYearGrantRow) => month !== undefined && month.leaveTypeIds.includes(r.leaveTypeId);
  const calls = [
    ...callFor('rest', plan.asOfLate, handedLines.filter((r) => !byMonth(r))),
    ...(month ? callFor('monthly', month.asOf, handedLines.filter(byMonth)) : []),
  ];
  return { earnedLines, openAnnualLeaveLines, annualLeaveLines, handedLines, accrualStart, calls };
}

/** 790f6fbc — before a run's accrual calls are made: the date they work leave out for, and the month. */
export function startGenerationAccrual(accrual: LeaveGenerationAccrual, plan: Pick<LeaveGenerationPlan, 'month'>, calls: readonly LeaveGenerationAccrualCall[]): void {
  accrual.asOf = calls[0]?.asOf ?? null;
  if (plan.month) accrual.month = plan.month;
}

/** Adds to the accrual half of the result what the accrual engine returned for one call's handed-over pairs, and
 * returns the pairs it reached. The caller decides when the engine ran and records its error if it failed. */
export function applyGenerationAccrual(
  accrual: LeaveGenerationAccrual,
  handover: Pick<ReturnType<typeof leaveGenerationHandover>, 'handedLines'>,
  acc: { pairs: EarnedAccrualResult['pairs']; forfeits: number; breakdown: readonly { leaveTypeId: string; leaveTypeName: string }[] },
): EarnedAccrualResult['pairs'] {
  const { handedLines } = handover;
  // The engine scopes by employee LIST × type LIST, which can include a held-back pair when one employee has
  // several types; keep only the pairs handed over.
  const handed = new Set(handedLines.map((r) => `${r.employmentId}|${r.leaveTypeId}`));
  const accrued = acc.pairs.filter((p) => handed.has(`${p.employmentId}|${p.leaveTypeId}`));
  // r301 (parent hand-fix) — counted from the PAIRS, not breakdown.employeeCount, which also counted pairs with
  // no entitlement to earn.
  accrual.posted += accrued.filter((p) => p.days > 0).length;
  accrual.upToDate += accrued.filter((p) => p.days <= 0).length;
  accrual.days = round2(accrued.reduce((n, p) => n + p.days, accrual.days));
  // The calls of one run have different leave types, so their rows never meet. ea0042b0: the days of one call have the same ones.
  for (const row of summariseByLeaveType({ ...acc, pairs: accrued })) {
    const same = accrual.byLeaveType.find((r) => r.leaveTypeId === row.leaveTypeId);
    if (!same) accrual.byLeaveType = [...accrual.byLeaveType, row];
    else Object.assign(same, { posted: same.posted + row.posted, upToDate: same.upToDate + row.upToDate, days: round2(same.days + row.days) });
  }
  accrual.byLeaveType.sort((a, b) => a.leaveTypeName.localeCompare(b.leaveTypeName));
  accrual.forfeits += acc.forfeits;
  return accrued;
}

/**
 * ④/⑤ THE ENGINE, ASKED IN ONE PLACE. `dryRun` is the only difference between the preview and the run.
 * ⚠️ An EMPTY `employmentIds` means EVERYONE to the engine (see `planLeaveGeneration`), so it is never sent one: with nobody left to
 * ask for, the caller stops before this. fed8129b.
 */
async function askEngine(
  ctx: SessionContext,
  plan: LeaveGenerationPlan,
  employmentIds: string[],
  dryRun: boolean,
  { generationRunId, prePass }: { generationRunId?: string; prePass?: boolean } = {},
): Promise<OpenLeaveYearResult> {
  if (employmentIds.length === 0) throw new Error('Leave generation was asked for nobody.');
  return openLeaveYear(ctx, { year: plan.year, leaveTypeIds: plan.leaveTypeIds, employmentIds, generationRunId, dryRun, prePass });
}

/** How often the employees under review are read at most: again when a correction is saved between reading them and asking the engine. */
const REVIEW_READS = 5;

async function generate(
  ctx: SessionContext,
  p: LeaveGenerationRequest,
  dryRun: boolean,
): Promise<LeaveGenerationResult> {
  const planned = await planLeaveGeneration(ctx, p);
  if (planned.empty) return planned.empty;
  let plan = planned.plan;
  const { targets } = plan;
  // a90db304 — the run's id is known before its first row, so every ledger row can carry it; the record takes it at the end.
  const startedAt = new Date();
  const runId = randomUUID();
  const generationRunId = dryRun ? undefined : runId;

  // fed8129b — whoever needs a review first is left out of the engine's call, in the preview and in the run alike, and named
  // afterwards. The guard is still the engine's, under its own locks and before it writes anything: when it refuses, they are read
  // (again, when a correction was saved since) and the engine is asked for the others. The preview reads them first, as it always
  // did; the run asks the engine first, so one in which nobody needs review sends no statement more. When every selected employee
  // needs review the engine is not asked again.
  let res: Pick<OpenLeaveYearResult, 'rows' | 'granted' | 'skipped' | 'forfeits'> | null = null;
  for (let attempt = dryRun ? 1 : 0; res === null; attempt += 1) {
    const needsReview = attempt === 0 ? [] : await withTenant(ctx, (tx) => informationLeaveReviewEmploymentIdsTx(tx, plan.asOf, targets));
    const review = new Set(needsReview);
    const engineTargets = review.size ? targets.filter((id) => !review.has(id)) : targets;
    plan = review.size ? { ...planned.plan, needsReview } : planned.plan;
    if (engineTargets.length === 0) {
      res = { rows: [], granted: 0, skipped: 0, forfeits: 0 };
      break;
    }
    try {
      res = await askEngine(ctx, plan, engineTargets, dryRun, { generationRunId });
    } catch (e) {
      if (!(e instanceof LeaveInformationCorrectionReviewError) || attempt >= REVIEW_READS) throw e;
    }
  }
  const engineRows = res.rows;
  const counts = { granted: res.granted, skipped: res.skipped, forfeits: res.forfeits };

  // r301 (e5018593) — the earned leave lines, handed to the accrual in its OWN transaction after the year-open
  // committed (see `leaveGenerationHandover`), the SAME `dryRun`, and a failure RECORDED, never thrown: the
  // entitlement above is written and stays written, and so are the days of the run's other accrual call.
  const handover = leaveGenerationHandover(plan, engineRows);
  const accrual = handover.accrualStart();
  let accrued: EarnedAccrualResult['pairs'] = [];
  const failed: FailedAccrualCall[] = [];
  if (accrual) {
    startGenerationAccrual(accrual, plan, handover.calls);
    // ea0042b0 — once for each day a call is made for: one, unless HR picked somebody who joined and left in the year.
    for (const call of handover.calls.flatMap((c) => accrualDaysOf(c).map((day) => ({ ...c, ...day })))) {
      try {
        const acc = await accrueEarnedLeave(ctx, { asOf: call.asOf, leaveTypeIds: call.leaveTypeIds, employmentIds: call.employmentIds, generationRunId, dryRun });
        accrued = [...accrued, ...applyGenerationAccrual(accrual, handover, acc)];
        counts.forfeits += acc.forfeits;
      } catch (e) {
        accrual.error = accrual.error ?? ((e as Error).message || 'Earned accrual failed.');
        failed.push({ ...call, reason: generationFailureReasonOf(e) });
        if (!dryRun) logGenerationFailure(runId, e);
      }
    }
  }
  return completeLeaveGeneration(ctx, plan, engineRows, counts, { accrual, accrued, failed }, dryRun, { runId, startedAt });
}

/** a90db304 — an accrual call that failed, and why, as the record's code. */
export type FailedAccrualCall = LeaveGenerationAccrualCall & { reason?: GenerationFailureReason };
/** What a run's accrual calls came to: the figures, the pairs they reached, and the calls that failed. */
export type LeaveGenerationAccrualOutcome = { accrual: LeaveGenerationAccrual | null; accrued: EarnedAccrualResult['pairs']; failed: readonly FailedAccrualCall[] };

/**
 * a90db304 — ONE RUN, PAIR BY PAIR, as its record counts it. A pair handed to an accrual call that failed is a failure: its days
 * were not added, whatever the year opening said of it. Every other pair reads as the screen reads its line
 * (`generationLineVerdict`), with the days the engines gave.
 */
function generationPairResults(lines: readonly LeaveGenerationLine[], accruedBy: ReadonlyMap<string, number>): GenerationPairResult[] {
  return lines.map((l): GenerationPairResult => {
    const pair = { employmentId: l.employmentId, leaveTypeId: l.leaveTypeId };
    const verdict = generationLineVerdict(l);
    if (l.failure) return { ...pair, result: 'failed' };
    if (verdict === 'up_to_date') return { ...pair, result: verdict };
    if (verdict !== 'added') return { ...pair, result: 'not_granted', reason: verdict };
    return { ...pair, result: 'added', days: l.outcome === 'granted' ? l.days : (accruedBy.get(`${l.employmentId}|${l.leaveTypeId}`) ?? 0) };
  });
}

/** The pairs handed to an accrual call that failed, with the reason. Somebody who joined after the chosen month had nothing to lose. */
function failedPairs(
  plan: LeaveGenerationPlan,
  engineRows: readonly LeaveYearGrantRow[],
  lines: readonly LeaveGenerationLine[],
  failed: readonly FailedAccrualCall[],
): ReadonlyMap<string, GenerationFailureReason> {
  const failureOf = new Map<string, GenerationFailureReason>();
  if (!failed.length) return failureOf;
  const nothingDue = new Set(lines.filter((l) => l.joinedAfterMonth !== undefined).map((l) => `${l.employmentId}|${l.leaveTypeId}`));
  const askedFor = failed.map((call) => ({ ...call, people: new Set(call.employmentIds) }));
  for (const row of leaveGenerationHandover(plan, engineRows).handedLines) {
    const call = askedFor.find((c) => c.leaveTypeIds.includes(row.leaveTypeId) && c.people.has(row.employmentId));
    if (call && !nothingDue.has(`${row.employmentId}|${row.leaveTypeId}`)) failureOf.set(`${row.employmentId}|${row.leaveTypeId}`, call.reason ?? 'engine_error');
  }
  return failureOf;
}

/** fed8129b — the leave types of a run the engine was not asked for, because every employee was left out of it: what the engine
 *  itself would visit, asked with a dry run over a few of them. */
async function leaveTypesInScope(ctx: SessionContext, plan: LeaveGenerationPlan): Promise<string[]> {
  const some = (plan.needsReview ?? []).slice(0, 25);
  if (some.length === 0) return [];
  const { rows } = await askEngine(ctx, plan, some, true, { prePass: true });
  return [...new Set(rows.map((r) => r.leaveTypeId))];
}

/** 470dbc9d — of the leave types HR chose and the engine did not visit, the ones it leaves out because no entitlement table is in
 *  force in the year (`openLeaveYear`). An archived type, one whose days come per event and a No Balance one (paid or unpaid) are not
 *  generated at all, so a table is not what they lack. */
async function chosenWithoutTables(ctx: SessionContext, year: number, leaveTypeIds: string[]): Promise<string[]> {
  if (leaveTypeIds.length === 0) return [];
  return withTenant(ctx, async (tx) => {
    const tabled = await templateStartsWithinWindow(tx, { windowStart: `${year}-01-01`, windowEnd: `${year}-12-31`, leaveTypeIds });
    const types = await tx
      .select({ id: leaveType.id, yearCycleOverride: leaveType.yearCycleOverride, entitlementType: leaveType.entitlementType })
      .from(leaveType)
      .where(and(inArray(leaveType.id, leaveTypeIds), isNull(leaveType.archivedAt)));
    return types.filter((t) => !tabled.has(t.id) && t.yearCycleOverride !== EVENT_CYCLE_OVERRIDE && !leaveTypeHasNoBalance(t)).map((t) => t.id).sort();
  });
}

/** ③–⑤'s ending: name the lines, count passed and failed, and — on a real run — write the processing log. The
 * year-open and accrual engines have already committed their own ledger rows and summary events. `logTx` runs
 * inside the log's own transaction (the background job records that it finished in the same commit). */
export async function completeLeaveGeneration(
  ctx: SessionContext,
  plan: LeaveGenerationPlan,
  engineRows: LeaveYearGrantRow[],
  counts: { granted: number; skipped: number; forfeits: number },
  { accrual, accrued, failed }: LeaveGenerationAccrualOutcome,
  dryRun: boolean,
  /** The id the run's ledger rows already carry, and when it started. A start the database wrote needs an end by the database's own
   *  clock: two clocks can disagree by enough to end a short run before it began. */
  record: { runId: string; startedAt: Date; finishedAt?: SQL },
  logTx?: (tx: Tx, runId: string, result: LeaveGenerationResult) => Promise<void>,
): Promise<LeaveGenerationResult> {
  const { year, leaveTypeIds, targetMode, criteria, givenIds, targets, asOf, today, month } = plan;
  const earnedAnnualTypeIds = new Set(plan.earnedAnnualTypeIds);
  // Which engine lines the accrual reached. Only an `earned_method` line of a type that earns can be — the accrual was
  // scoped to exactly those pairs — and the guard says so rather than trusting the scope to have held.
  const accruedBy = new Map(accrued.map((a) => [`${a.employmentId}|${a.leaveTypeId}`, a.days]));
  const earnedAccrualOf = (r: LeaveYearGrantRow): LeaveGenerationLine['earnedAccrual'] => {
    const openAnnual = r.outcome === 'already_open' && earnedAnnualTypeIds.has(r.leaveTypeId);
    if (!openAnnual && (r.outcome !== 'earned_method' || r.earnedMethodNotAnnualLeave)) return null;
    const days = accruedBy.get(`${r.employmentId}|${r.leaveTypeId}`);
    if (days === undefined) return null;
    return days > 0 ? 'topped_up' : 'up_to_date';
  };

  // 9e2b2778 — ONE read of every chosen employment (the selected targets plus any picked id the selection left
  // out): names and Employee IDs for the lines and the per-employee list, and the two dates a left-out
  // employee's reason needs. Bounded by the selection; no per-employee query.
  const chosen = await withTenant(ctx, (tx) => readChosenEmployments(tx, ctx, [...new Set([...targets, ...givenIds])]));
  const chosenById = new Map(chosen.map((e) => [e.employmentId, e]));
  // a4c7243d stage 3 — the earned accrual's own figures (preview only) onto the line it reached.
  const pairBy = new Map(accrued.map((a) => [`${a.employmentId}|${a.leaveTypeId}`, a]));
  const typeIds = engineRows.length || dryRun ? [...new Set(engineRows.map((r) => r.leaveTypeId))] : await leaveTypesInScope(ctx, plan);
  const untabled = dryRun || targetMode === 'tables' ? [] : await chosenWithoutTables(ctx, year, leaveTypeIds.filter((id) => !typeIds.includes(id)));
  /** The leave types this run keeps lines of. */
  const recorded = [...typeIds, ...untabled];
  const named = await withTenant(ctx, (tx) => nameLines(tx, year, recorded, engineRows, earnedAccrualOf, chosenById));
  const drafted = named.lines.map(({ heldForYear, ...l }): LeaveGenerationLine => {
    const pair = pairBy.get(`${l.employmentId}|${l.leaveTypeId}`);
    const earnedToDate = pair?.earnedToDate;
    const byMonth = month !== undefined && month.leaveTypeIds.includes(l.leaveTypeId);
    const hiredOn = chosenById.get(l.employmentId)?.hiredOn;
    return {
      ...l,
      ...(l.figures && earnedToDate !== undefined ? { figures: { ...l.figures, earnedToDate } } : {}),
      ...(dryRun && !NO_SUMMARY.has(l.outcome)
        ? {
            summary: lineSummary(l, {
              pair,
              heldForYear,
              earnedAnnual: earnedAnnualTypeIds.has(l.leaveTypeId),
              earningMethod: named.earningMethodOf.get(l.leaveTypeId) ?? null,
              untilMonth: byMonth ? month.untilMonth : null,
            }),
          }
        : {}),
      ...(byMonth && !pair && l.outcome === 'earned_method' && hiredOn !== undefined && hiredOn > month.asOf ? { joinedAfterMonth: hiredOn } : {}),
    };
  });
  const failureOf = failedPairs(plan, engineRows, drafted, failed);
  const laterOf = dryRun ? new Map<string, GenerationReasonDetail>() : await tablesSince(ctx, plan, drafted, chosenById);
  const lines = failureOf.size + laterOf.size === 0 ? drafted : drafted.map((l) => {
    const failure = failureOf.get(`${l.employmentId}|${l.leaveTypeId}`);
    const noEntitlementReason = laterOf.get(`${l.employmentId}|${l.leaveTypeId}`);
    return failure || noEntitlementReason ? { ...l, ...(failure ? { failure } : {}), ...(noEntitlementReason ? { noEntitlementReason } : {}) } : l;
  });
  if (accrual?.month && failed.length > 0) {
    const names = new Map(lines.map((l) => [l.leaveTypeId, l.leaveTypeName]));
    accrual.failedLeaveTypes = [...new Set(failed.flatMap((call) => call.leaveTypeIds))].map((id) => names.get(id) ?? id).sort((a, b) => a.localeCompare(b));
  }
  const reached = new Set(engineRows.map((r) => r.employmentId));
  // ⚠️ `already_open` COUNTS AS PASSED, and getting this wrong makes the summary actively misleading.
  // The reporter's figures are "235 Successful / 3 Failed", per EMPLOYEE. On a re-run — which is the
  // normal way this screen is used, because the sweep is idempotent — every pair comes back
  // `already_open`, and counting those as failures would report the entire company as failed while their
  // entitlement sits correctly in the ledger. "Failed" here means the employee ended the run with no
  // entitlement for any selected type, which is the only reading an operator can act on.
  //
  // r301 — …and so does an earned leave line the accrual REACHED, topped up or already up to date:
  // that employee's entitlement for the type is on the ledger. A line it did not reach stays exactly as it
  // was, including a future year's, whose days have not been earned yet.
  //
  // 9e2b2778 — the rule is `generationLinePasses` (lib/leave-generation-results.ts), over the named lines whose
  // `earnedAccrual` is `earnedAccrualOf(r)`: the SAME predicate the screen uses to choose which lines to explain.
  const passed = new Set(lines.filter(generationLinePasses).map((l) => l.employmentId));
  const employeesPassed = passed.size;
  const employeesFailed = reached.size - employeesPassed;
  const employees = generationEmployees({ plan, lines, chosen, reached, passed, accruedBy });
  const employeesNotIncluded = employees.filter((e) => e.status === 'not_included').length;

  const workedOutOn = month?.leaveTypeIds.includes(leaveTypeIds[0]) ? month.asOf : plan.asOfLate;
  const decidedBy = await withTenant(ctx, (tx) =>
    resolveDecidedBy(tx, { employmentIds: [...reached].sort(), leaveTypeId: leaveTypeIds[0], asOf, on: today < asOf ? asOf : workedOutOn }),
  );

  const result: LeaveGenerationResult = {
    year,
    employeesSelected: targets.length,
    employeesReached: reached.size,
    employeesPassed,
    employeesFailed,
    ...counts,
    lines,
    decidedBy,
    accrual,
    employees,
    employeesNotIncluded,
    people: countPeople(employees.map((e) => e.person)),
    ...(month ? { untilMonth: month.untilMonth } : {}),
  };
  if (dryRun) return result;

  // a90db304 — how the run ended. The three counts are of employees and never overlap; with nothing gone wrong they are the
  // `employeesPassed` and `employeesFailed` above, and the run is Completed.
  // 470dbc9d — a leave type HR chose that has no entitlement table is one the engine never looks at. Everybody the run took gets a
  // line that says so; no figure of the engine's, and no status, comes from it.
  const taken = (e: LeaveGenerationEmployee): boolean => !e.notIncluded || (untabled.length > 0 && e.notIncluded.reason === 'no_leave_type');
  const untabledLines = employees.filter(taken).flatMap((e) => untabled.map((leaveTypeId) => ({ employmentId: e.employmentId, leaveTypeId })));
  const ended = countGenerationPairs([
    ...generationPairResults(lines, accruedBy),
    ...untabledLines.map((l): GenerationPairResult => ({ ...l, result: 'not_granted', reason: 'no_entitlement' })),
  ]);
  // fed8129b — the employees left out before processing have a line for each leave type too, with the reason as its outcome.
  const absentLines = employees.flatMap((e) => (e.notIncluded && !taken(e) ? recorded.map((leaveTypeId) => ({ employmentId: e.employmentId, reason: e.notIncluded!.reason, leaveTypeId })) : []));
  const failedFor = new Set([...failureOf.keys()].map((key) => key.split('|')[0]));
  // 470dbc9d — and whether they have the leave, HR has something to correct, or nothing is due.
  const choice = generationRunChoice({ automatic: false, targetMode, leaveTypes: leaveTypeIds.length });
  const cameTo = new Map<string, string[]>();
  for (const l of lines) cameTo.set(l.employmentId, [...(cameTo.get(l.employmentId) ?? []), generationResultVerdict(l)]);
  const people = storedPeople(
    employees.map((e) => ({
      employmentId: e.employmentId,
      companyId: chosenById.get(e.employmentId)!.companyId,
      status: e.person,
      ended: !taken(e) ? null : e.person === 'ready' || e.person === 'granted' ? 'successful' : failedFor.has(e.employmentId) ? 'failed' : 'notGranted',
      result: resultCountOf(e.notIncluded && !taken(e) ? [e.notIncluded.reason] : [...(cameTo.get(e.employmentId) ?? []), ...untabled.map(() => 'no_tables')], choice),
      logged: recorded.length > 0,
    })),
  );

  const complete: LeaveGenerationResult = { ...result, results: people.results };

  // ── THE PROCESSING LOG, after the grant has committed. See the header for why that way round. ───────
  const runId = await withTenant(ctx, async (tx) => {
    const [run] = await tx
      .insert(leaveGenerationRun)
      .values({
        id: record.runId,
        tenantId: ctx.tenantId,
        actorUserId: ctx.userId ?? null,
        leaveYear: year,
        untilMonth: month?.untilMonth ?? null,
        leaveTypeIds,
        targetMode,
        criteria,
        employmentIds: givenIds,
        employeesSelected: targets.length,
        granted: counts.granted,
        skipped: counts.skipped,
        forfeits: counts.forfeits,
        employeesPassed: ended.counts.successful,
        employeesFailed: ended.counts.notGranted,
        employeesErrored: ended.counts.failed,
        status: generationRunStatus({ processed: lines.some((l) => !l.failure), error: ended.counts.failed > 0 || failed.length > 0 }),
        failureReason: failed[0]?.reason ?? (failed.length ? 'engine_error' : null),
        startedAt: record.startedAt,
        finishedAt: record.finishedAt ?? new Date(),
        summary: { ...ended.totals, people },
      })
      .returning({ id: leaveGenerationRun.id });
    // In statements of at most 1,000 lines, in the same transaction: one statement for every line exceeded the
    // database's 65,535 bind parameters at about 7,300 lines (3,000 employees with three leave types), which
    // failed the log after the grants had committed.
    for (let at = 0; at < lines.length; at += 1000) {
      await tx.insert(leaveGenerationRunItem).values(
        lines.slice(at, at + 1000).map((r) => ({
          tenantId: ctx.tenantId,
          runId: run.id,
          employmentId: r.employmentId,
          leaveTypeId: r.leaveTypeId,
          outcome: storedOutcome(r),
          days: r.days.toFixed(2),
          carry: r.carry.toFixed(2),
          forfeit: r.forfeit.toFixed(2),
          belowStatutoryFloor: r.belowStatutoryFloor,
          earningMethod: named.earningMethodOf.get(r.leaveTypeId) ?? null,
          earnedDays: accruedBy.get(`${r.employmentId}|${r.leaveTypeId}`)?.toFixed(2) ?? null,
          failureReason: r.failure ?? null,
          reasonDetail: storedOutcome(r) === 'no_entitlement' ? (r.noEntitlementReason ?? null) : null,
        })),
      );
    }
    for (let at = 0; at < untabledLines.length; at += 1000) {
      await tx.insert(leaveGenerationRunItem).values(
        untabledLines.slice(at, at + 1000).map((r) => ({
          tenantId: ctx.tenantId,
          runId: run.id,
          employmentId: r.employmentId,
          leaveTypeId: r.leaveTypeId,
          outcome: 'no_entitlement' as const,
          earningMethod: named.earningMethodOf.get(r.leaveTypeId) ?? null,
          reasonDetail: { kind: 'no_tables', on: `${year}-01-01` } satisfies GenerationReasonDetail,
        })),
      );
    }
    for (let at = 0; at < absentLines.length; at += 1000) {
      await tx.insert(leaveGenerationRunItem).values(
        absentLines.slice(at, at + 1000).map((r) => ({
          tenantId: ctx.tenantId,
          runId: run.id,
          employmentId: r.employmentId,
          leaveTypeId: r.leaveTypeId,
          outcome: r.reason,
          earningMethod: named.earningMethodOf.get(r.leaveTypeId) ?? null,
          failureReason: r.reason === 'information_correction_review' ? ('information_correction' as const) : null,
        })),
      );
    }
    // ⚠️ THE CRITERIA GO IN THE TABLE, NOT IN THE EVENT. `domain_event` is append-only and immutable
    // (REVOKE UPDATE/DELETE), and a criteria object can carry `religions` / `races` / `nationalities` —
    // PDPA s.40 sensitive demographics that ADR-0030 Layer 0 forbids inlining into a payload that can
    // never be erased. The axis NAMES are logged instead, which is what b4682879 established: log the
    // field, never the value.
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-generation-run',
      aggregateId: run.id,
      eventType: 'leave-generation.run',
      actor: actorOf(ctx),
      // r301 — the earned half rides the same event as COUNTS and a failed flag: the accrual engine appends
      // its own `leave.earned-accrual.run` with the scope, and an error message is free text that has no
      // business in an immutable log.
      payload: { year, ...(month ? { untilMonth: month.untilMonth } : {}), leaveTypeIds, targetMode, criteriaAxes: Object.keys(criteria), employeesSelected: targets.length, granted: counts.granted, skipped: counts.skipped, forfeits: counts.forfeits, employeesPassed, employeesFailed, ...(plan.needsReview?.length ? { leftOutForReview: plan.needsReview.length } : {}), earnedAccrual: accrual ? { posted: accrual.posted, upToDate: accrual.upToDate, days: accrual.days, skippedFutureYear: accrual.skippedFutureYear, failed: accrual.error !== null } : null },
    });
    await logTx?.(tx, run.id, complete);
    return run.id;
  });
  return { ...complete, runId };
}

/**
 * 470dbc9d — of the pairs no table held on the day the engine worked them out for, the ones a table holds by the day of the run. HR
 * can put somebody into a table from a day on, never into the past (core/entitlement-selection.ts), so such a pair is not helped by
 * another run: the record says which table, and leads to Leave Adjustments. Asked for those pairs alone, and nothing it says
 * reaches the engine.
 */
async function tablesSince(
  ctx: SessionContext,
  plan: Pick<LeaveGenerationPlan, 'asOfLate'>,
  lines: readonly LeaveGenerationLine[],
  chosenById: ReadonlyMap<string, ChosenEmployment>,
): Promise<ReadonlyMap<string, GenerationReasonDetail>> {
  const out = new Map<string, GenerationReasonDetail>();
  const open = lines.flatMap((l) => {
    const e = chosenById.get(l.employmentId);
    const employed = e && e.hiredOn <= plan.asOfLate && (e.terminatedOn === null || e.terminatedOn >= plan.asOfLate);
    return employed && l.noEntitlementReason?.kind === 'no_table' && l.noEntitlementReason.on < plan.asOfLate ? [{ line: l, on: l.noEntitlementReason.on }] : [];
  });
  if (open.length === 0) return out;
  const resolver = await withTenant(ctx, (tx) =>
    buildTemplateEntitlementResolver(tx, {
      employmentIds: [...new Set(open.map((o) => o.line.employmentId))],
      leaveTypeIds: [...new Set(open.map((o) => o.line.leaveTypeId))],
      asOf: plan.asOfLate,
    }),
  );
  for (const { line, on } of open) {
    const table = resolver.winnerFor(line.employmentId, line.leaveTypeId, null) ?? resolver.winnerFor(line.employmentId, line.leaveTypeId, plan.asOfLate);
    if (table) out.set(`${line.employmentId}|${line.leaveTypeId}`, { kind: 'table_later', on, tableId: table.templateLineageId, tableName: table.templateName });
  }
  return out;
}

/**
 * 6e9a126e's resolver, asked once for every employment of the run and ONE leave type.
 *
 * Short-circuits to [] when the type carries no entitlement template, so an unconfigured type costs one COUNT.
 * 7ee0135e revision 3 — the tables are those of `asOf`, the opening day. Of an employee with a leave benefit date the one in
 * force `on` the day the run works out is named, as in the line beside it.
 */
async function resolveDecidedBy(
  tx: Tx,
  p: { employmentIds: string[]; leaveTypeId: string | undefined; asOf: string; on: string },
): Promise<LeaveGenerationResult['decidedBy']> {
  if (!p.leaveTypeId || p.employmentIds.length === 0) return [];
  if ((await countTemplatesForLeaveType(tx, p.leaveTypeId)) === 0) return [];
  const { leaveTypeId } = p;
  const resolver = await buildTemplateEntitlementResolver(tx, { employmentIds: p.employmentIds, leaveTypeIds: [leaveTypeId], asOf: p.asOf });
  const out: LeaveGenerationResult['decidedBy'] = [];
  for (const employmentId of p.employmentIds) {
    const resolved = resolver.winnerFor(employmentId, leaveTypeId, p.on);
    if (!resolved) continue;
    out.push({
      employmentId,
      ruleName: resolved.ruleName,
      templateName: resolved.templateName,
      // The COUNT of other rules that matched, not their names: the screen's job here is to say "this was
      // not the only candidate, go and look", and a list of names in a table cell is unreadable at width.
      alsoMatched: resolved.alsoMatched.length,
    });
  }
  return out;
}

/**
 * r301 — the "Earned leave to add" rows, one per leave type, read off the accrual's own pairs (which
 * are its breakdown unrolled — see `EarnedAccrualResult.pairs`). The name comes from the breakdown the same
 * engine returned, so this reads no table of its own.
 */
function summariseByLeaveType(acc: { breakdown: readonly { leaveTypeId: string; leaveTypeName: string }[]; pairs: EarnedAccrualResult['pairs'] }): LeaveGenerationAccrual['byLeaveType'] {
  const nameOf = new Map(acc.breakdown.map((g) => [g.leaveTypeId, g.leaveTypeName]));
  const byType = new Map<string, LeaveGenerationAccrual['byLeaveType'][number]>();
  for (const p of acc.pairs) {
    let row = byType.get(p.leaveTypeId);
    if (!row) {
      row = { leaveTypeId: p.leaveTypeId, leaveTypeName: nameOf.get(p.leaveTypeId) ?? p.leaveTypeId, posted: 0, upToDate: 0, days: 0 };
      byType.set(p.leaveTypeId, row);
    }
    if (p.days > 0) {
      row.posted += 1;
      row.days = round2(row.days + p.days);
    } else {
      row.upToDate += 1;
    }
  }
  return [...byType.values()].sort((a, b) => a.leaveTypeName.localeCompare(b.leaveTypeName));
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** 790f6fbc — what a run records as the earning method of a leave type that gives its leave up front. */
export const UP_FRONT_METHOD = 'grant_on_hire_prorated';

/** 790f6fbc — lines the run could not have given days on, whatever the employee's service: their reason is the whole answer. */
const NO_SUMMARY: ReadonlySet<LeaveYearGrantOutcome> = new Set(['not_eligible', 'pack_blocked', 'follows_replacement_credit', 'no_balance']);

/**
 * 790f6fbc — one line's row of the preview's table, from the engine that decided the line: the earned accrual's own pair, or the
 * year opening's own days beside what the employee already holds for the year. An earned line the accrual did not reach has no
 * figure to show.
 */
function lineSummary(
  l: Pick<LeaveGenerationLine, 'outcome' | 'days'>,
  p: { pair: EarnedAccrualResult['pairs'][number] | undefined; heldForYear: number | undefined; earnedAnnual: boolean; earningMethod: string | null; untilMonth: number | null },
): LeaveGenerationLineSummary {
  const { pair, earningMethod, untilMonth } = p;
  if (pair) return { earningMethod, untilMonth, earnedToDate: pair.earnedToDate ?? null, existing: pair.already ?? null, additional: pair.days, working: pair.working ?? null };
  if (l.outcome === 'earned_method' || (l.outcome === 'already_open' && p.earnedAnnual)) {
    return { earningMethod, untilMonth, earnedToDate: null, existing: null, additional: 0, working: null };
  }
  const existing = round2(p.heldForYear ?? 0);
  const additional = l.outcome === 'granted' ? l.days : 0;
  const known = l.outcome !== 'frozen' && l.outcome !== 'unconfigured_method';
  return { earningMethod, untilMonth, earnedToDate: known ? round2(existing + additional) : null, existing, additional, working: null };
}

/** Attach the employee and leave-type names the error table and the CSV need. IDs stay, names are added. 790f6fbc: and each
 *  leave type's earning method as it is now, for the log and the preview's table. */
async function nameLines(
  tx: Tx,
  year: number,
  typeIds: readonly string[],
  rows: LeaveYearGrantRow[],
  earnedAccrualOf: (r: LeaveYearGrantRow) => LeaveGenerationLine['earnedAccrual'],
  chosenById: ReadonlyMap<string, ChosenEmployment>,
): Promise<{ lines: (LeaveGenerationLine & Pick<LeaveYearGrantRow, 'heldForYear'>)[]; earningMethodOf: ReadonlyMap<string, string | null> }> {
  if (typeIds.length === 0) return { lines: [], earningMethodOf: new Map() };
  // 9e2b2778 — the employee names come from the one chosen-employment read (`readChosenEmployments`), which
  // covers every engine row: the engine only visits the selected targets.
  const types = await tx
    .select({ id: leaveType.id, name: leaveType.name, accrualMethod: leaveType.accrualMethod, accrualUnconfigured: leaveType.accrualUnconfigured })
    .from(leaveType)
    .where(inArray(leaveType.id, [...typeIds]));
  const onlyMarked = await rowsOnlyMarked(tx, year, rows, new Set(types.filter(isAccrualUnconfigured).map((t) => t.id)), earnedAccrualOf);
  const empName = new Map([...chosenById.values()].map((e) => [e.employmentId, e.name]));
  const typeName = new Map(types.map((t) => [t.id, t.name]));
  const lines = rows.map((r) => ({
    ...r,
    outcome: onlyMarked.has(r) ? ('unconfigured_method' as const) : r.outcome,
    // An id rather than a blank when a name is unreadable: RLS can legitimately hide a row from an admin
    // scoped to one company, and a nameless line in an error table is a line nobody can act on.
    employeeName: empName.get(r.employmentId) ?? r.employmentId,
    leaveTypeName: typeName.get(r.leaveTypeId) ?? r.leaveTypeId,
    earnedAccrual: earnedAccrualOf(r),
  }));
  // Leave given up front is stored several ways (nothing, 'none', the hire grant); a record says the one that names it.
  const earningMethodOf = new Map(types.map((t) => [t.id, isAccrualUnconfigured(t) ? null : isEarnedMethod(t.accrualMethod) ? t.accrualMethod : UP_FRONT_METHOD]));
  return { lines, earningMethodOf };
}

/**
 * fed8129b — "already open" on a leave type WITHOUT an earning method, for somebody who holds no day of it this year. The year
 * opening marks such a pair with a row of 0 days (bc36c768), and reads the mark as open the next time; nothing was ever given, so
 * the line says again what it said the first time. One read, and only when a run has such a pair.
 */
async function rowsOnlyMarked(
  tx: Tx,
  year: number,
  rows: readonly LeaveYearGrantRow[],
  unconfigured: ReadonlySet<string>,
  earnedAccrualOf: (r: LeaveYearGrantRow) => LeaveGenerationLine['earnedAccrual'],
): Promise<ReadonlySet<LeaveYearGrantRow>> {
  const open = unconfigured.size === 0 ? [] : rows.filter((r) => r.outcome === 'already_open' && unconfigured.has(r.leaveTypeId) && earnedAccrualOf(r) === null);
  if (open.length === 0) return new Set();
  const holds = await pairsHoldingDays(tx, year, open);
  return new Set(open.filter((r) => !holds.has(`${r.employmentId}|${r.leaveTypeId}`)));
}

/** 9e2b2778 — one chosen employment, as the results need it. */
type ChosenEmployment = {
  employmentId: string;
  companyId: string;
  name: string;
  employeeCode: string | null;
  position: string | null;
  hiredOn: string;
  terminatedOn: string | null;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 9e2b2778 — every chosen employment in ONE statement. A pasted token that is not an id at all (r289: it is
 * reported on screen and passed through) is skipped here, because `IN (…)` against a uuid column would reject
 * the whole statement; it simply names nobody, which is what the screen already says about it.
 */
async function readChosenEmployments(tx: Tx, ctx: SessionContext, ids: readonly string[]): Promise<ChosenEmployment[]> {
  const valid = [...new Set(ids.filter((id) => UUID_RE.test(id)))];
  if (valid.length === 0) return [];
  // ae9af453 — today's position, in the employee picker's words. One row for each employment at most, so an employee with two
  // assignments in force is still listed once.
  const today = todayInKualaLumpur();
  const held = sql`(select distinct on (a.employment_id) a.employment_id,
      coalesce(nullif(trim(po.label), ''), nullif(trim(po.description), ''), po.title) as title
    from assignment a join position po on po.id = a.position_id
    where ${anyUuid(sql`a.employment_id`, valid)} and a.superseded_at is null and a.valid_from <= ${today}::date
      and (a.valid_to is null or a.valid_to >= ${today}::date)
    order by a.employment_id, a.valid_from desc) held`;
  return tx
    .select({
      employmentId: employment.id,
      companyId: employment.companyId,
      name: person.fullName,
      employeeCode: employment.employeeCode,
      position: sql<string | null>`held.title`,
      hiredOn: employment.hiredOn,
      terminatedOn: employment.terminatedOn,
    })
    .from(employment)
    .innerJoin(person, eq(person.id, employment.personId))
    .leftJoin(held, sql`held.employment_id = ${employment.id}`)
    .where(and(inArray(employment.id, valid), administersCompanyWhere(ctx, sql`${employment.companyId}`)));
}

function notIncludedEmployee(e: ChosenEmployment, reason: NotIncludedReason): LeaveGenerationEmployee {
  return {
    employmentId: e.employmentId,
    name: e.name,
    employeeCode: e.employeeCode,
    position: e.position,
    status: 'not_included',
    person: generationPersonStatus([notIncludedVerdict(reason)]),
    days: 0,
    notIncluded: { reason, hiredOn: e.hiredOn, terminatedOn: e.terminatedOn },
  };
}

/**
 * 9e2b2778 — THE PER-EMPLOYEE RESULT, from this run's own lines and selection. In selection order for the
 * targets, then any picked employee the selection left out. Nothing here re-decides a verdict: `passed` is the
 * set `completeLeaveGeneration` counted, and the days are the lines' own plus the earned accrual's own.
 */
function generationEmployees(p: {
  plan: Pick<LeaveGenerationPlan, 'year' | 'asOfLate' | 'targets' | 'givenIds' | 'needsReview'>;
  lines: readonly LeaveGenerationLine[];
  chosen: readonly ChosenEmployment[];
  reached: ReadonlySet<string>;
  passed: ReadonlySet<string>;
  accruedBy: ReadonlyMap<string, number>;
}): LeaveGenerationEmployee[] {
  const { plan, lines, reached, passed, accruedBy } = p;
  const chosenById = new Map(p.chosen.map((e) => [e.employmentId, e]));
  const granting = new Map<string, number>();
  const verdicts = new Map<string, string[]>();
  for (const l of lines) {
    verdicts.set(l.employmentId, [...(verdicts.get(l.employmentId) ?? []), generationLineVerdict(l)]);
    const add =
      l.outcome === 'granted' ? l.days : l.earnedAccrual === 'topped_up' ? (accruedBy.get(`${l.employmentId}|${l.leaveTypeId}`) ?? 0) : null;
    if (add === null) continue;
    granting.set(l.employmentId, round2((granting.get(l.employmentId) ?? 0) + add));
  }
  const targetSet = new Set(plan.targets);
  const needsReview = new Set(plan.needsReview ?? []);
  const engineVisitedAnyType = lines.length > 0;
  const out: LeaveGenerationEmployee[] = [];
  const ordered = [...plan.targets, ...plan.givenIds.filter((id) => !targetSet.has(id))];
  for (const id of new Set(ordered)) {
    const e = chosenById.get(id);
    if (!e) continue; // not an employment this session can read: the screen names unread references itself
    if (!reached.has(id)) {
      const reason = needsReview.has(id)
        ? 'information_correction_review'
        : notIncludedReason(e, { year: plan.year, asOfLate: plan.asOfLate, selected: targetSet.has(id), engineVisitedAnyType });
      out.push(notIncludedEmployee(e, reason));
      continue;
    }
    const days = granting.get(id);
    out.push({
      employmentId: id,
      name: e.name,
      employeeCode: e.employeeCode,
      position: e.position,
      status: !passed.has(id) ? 'not_granted' : days !== undefined ? 'granted' : 'already_granted',
      person: generationPersonStatus(verdicts.get(id) ?? []),
      days: days ?? 0,
      notIncluded: null,
    });
  }
  return out;
}

// ── Reading the log back ─────────────────────────────────────────────────────────────────────────────

export type LeaveGenerationRunSummary = {
  id: string;
  /** a90db304 — how the run ended, and who started it: a person, or the leave type's schedule. */
  status: string;
  executionType: string;
  leaveYear: number;
  targetMode: string;
  employeesSelected: number;
  employeesPassed: number;
  employeesFailed: number;
  granted: number;
  skipped: number;
  forfeits: number;
  createdAt: Date;
};

/** The most recent runs, newest first — the "download the processing log" list on the screen. */
export async function listLeaveGenerationRuns(
  ctx: SessionContext,
  p?: { limit?: number },
): Promise<LeaveGenerationRunSummary[]> {
  const limit = Math.min(Math.max(p?.limit ?? 10, 1), 100);
  return withTenant(ctx, async (tx) =>
    tx
      .select({
        id: leaveGenerationRun.id,
        status: leaveGenerationRun.status,
        executionType: leaveGenerationRun.executionType,
        leaveYear: leaveGenerationRun.leaveYear,
        targetMode: leaveGenerationRun.targetMode,
        employeesSelected: leaveGenerationRun.employeesSelected,
        employeesPassed: leaveGenerationRun.employeesPassed,
        employeesFailed: leaveGenerationRun.employeesFailed,
        granted: leaveGenerationRun.granted,
        skipped: leaveGenerationRun.skipped,
        forfeits: leaveGenerationRun.forfeits,
        createdAt: leaveGenerationRun.createdAt,
      })
      .from(leaveGenerationRun)
      .orderBy(desc(leaveGenerationRun.createdAt))
      .limit(limit),
  );
}

/**
 * ae9af453 — one past run, as the History Log and View Results show it: the figures stored when it was made, never
 * counted again. a90db304: a manual run and an automatic one alike.
 *
 * THE FOUR COUNTS OF EMPLOYEES. Processed is always Successful plus Not Granted plus Failed. They are null, and the screen
 * prints a dash, for a run that is still going, for one that stopped before any employee, and where they would tell an
 * administrator of some companies about the others (`shownCounts`, core/leave-generation-people.ts).
 */
export type LeaveGenerationRunRecord = {
  id: string;
  /** An ISO instant. */
  createdAt: string;
  executionType: GenerationExecutionType;
  /** An automatic run only. */
  employeeGroup: GenerationEmployeeGroup | null;
  status: GenerationRunStatus;
  /** Why the run stopped, or why a part of it failed. */
  failureReason: GenerationFailureReason | null;
  /** It ended before any employee was processed. */
  stopped: boolean;
  /** Null when the login names nobody any more, and for an automatic run. */
  runBy: string | null;
  leaveYear: number;
  /** 790f6fbc — the month Monthly Accrual was generated until; for an automatic run, the month of its date when a type builds up.
   *  Null for a run without one, and for every run before it. */
  untilMonth: number | null;
  /** An archived type keeps its name. Null when none was chosen, which covers every leave type. */
  leaveTypes: string[] | null;
  targetMode: GenerationTargetMode;
  /** By criteria, with no filter chosen: it was made for all employees. */
  everyone: boolean;
  /** Everyone the run was asked for. Null where the counts below are not shown for the reader's companies. */
  employeesSelected: number | null;
  /** 470dbc9d — the three that follow are `results` for a run that kept them, and add up to everyone it was asked for. For an older
   *  run they are what it stored: employees reached, and the failures of the calculation alone. */
  employeesProcessed: number | null;
  employeesPassed: number | null;
  /** NOT GRANTED: no entitlement is due. */
  employeesFailed: number | null;
  /** FAILED: something went wrong for the employee, or HR has something to correct. */
  employeesErrored: number | null;
  /** Selected and left out before processing, for a run without `results`. */
  employeesNotIncluded: number;
  /** 470dbc9d — successful (given now, or already there), failed and not applicable. Null for a run made before they were kept;
   *  `leaveGenerationRunResults` works them out from the lines of one that kept everybody. */
  results: GenerationResults | null;
  /** fed8129b — the employees by their one status: together they are `employeesSelected`. Null with the counts above, and for a run
   *  made before this was kept, which is said and never worked out afterwards. */
  people: GenerationPeople | null;
  /** Employees who got leave: `people.ready`, or for a manual run made before it, what its own log says. */
  employeesGiven: number | null;
  /** Null as well for a run that covered companies the reader does not have: they cannot be told apart by company. */
  granted: number | null;
  forfeits: number | null;
};
/** a90db304 — what the list is narrowed to. The leave type comes with a link from its own page. */
export type LeaveGenerationRunsFilter = { executionType?: GenerationExecutionType; status?: GenerationRunStatus; leaveTypeId?: string };
export type LeaveGenerationRunsPage = KeysetRead & {
  rows: LeaveGenerationRunRecord[];
  /** The leave type of the filter, by name. Null without that filter, or for one this tenant does not have. */
  leaveType: { id: string; name: string } | null;
};

/** Runs on one page of the History Log. */
export const GENERATION_RUNS_PAGE = 10;

/** The records and View Results, for an HR administrator only; row security keeps them to the tenant, and the employees named to
 *  the ones this administrator may see. */
function readRunsAsHr<T>(ctx: SessionContext, read: (tx: Tx) => Promise<T>): Promise<T> {
  if (!isAdmin(ctx)) throw new Error('Only an HR administrator can see past Generate Entitlement runs.');
  return withTenant(ctx, read, { readOnlySnapshot: true });
}

type RunRow = {
  id: string; made_at: string; run_by: string | null; leave_year: number; until_month: number | null; every_type: boolean; types: string[]; target_mode: string; everyone: boolean;
  selected: number; passed: number; failed: number; granted: number; forfeits: number;
  execution_type: string; employee_group: string | null; status: string; failure_reason: string | null; errored: number;
} & PeopleRow;
const instant = (column: SQL) => sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
/** `page` picks rows of leave_generation_run; who ran each, and the names of its leave types, are read for those rows alone. */
const runRows = (ctx: SessionContext, page: SQL, order: SQL, more: SQL = sql``) => sql`select r.id, r.leave_year, r.until_month, r.target_mode, r.target_mode = 'criteria' and r.criteria = '{}'::jsonb as everyone, r.granted, r.forfeits,
    ${instant(sql`r.created_at`)} as made_at,
    r.employees_selected as selected, r.employees_passed as passed, r.employees_failed as failed, r.employees_errored as errored,
    r.execution_type, r.employee_group, r.status, r.failure_reason,
    ${actorDisplayNameSql(sql`r.actor_user_id`)} as run_by, jsonb_array_length(r.leave_type_ids) = 0 as every_type,
    (select coalesce(json_agg(lt.name order by lt.name), '[]'::json) from leave_type lt
      where lt.id in (select chosen::uuid from jsonb_array_elements_text(r.leave_type_ids) chosen)) as types ${peopleColumns(ctx)} ${more}
  from (${page}) r order by ${order}`;
const runRecordOf = (ctx: SessionContext) => (r: RunRow): LeaveGenerationRunRecord => {
  const executionType: GenerationExecutionType = r.execution_type === 'scheduler' ? 'scheduler' : 'manual';
  const status = r.status as GenerationRunStatus;
  const counts = { successful: r.passed, notGranted: r.failed, failed: r.errored };
  const stopped = status === 'failed' && employeesProcessed(counts) === 0;
  const run = { ...r, automatic: executionType === 'scheduler', counts };
  const known = shownCounts(ctx, run);
  const shown = status === 'running' || stopped ? null : known;
  const results = shown && shown.results;
  return {
    id: r.id,
    createdAt: r.made_at,
    executionType,
    employeeGroup: r.employee_group === 'existing' || r.employee_group === 'new_joiner' ? r.employee_group : null,
    status,
    failureReason: generationFailureReason(r.failure_reason),
    stopped,
    runBy: r.run_by,
    leaveYear: r.leave_year,
    untilMonth: r.until_month,
    leaveTypes: r.every_type ? null : r.types,
    targetMode: generationTargetMode(r.target_mode),
    everyone: r.everyone,
    employeesSelected: known && known.selected,
    ...(results
      ? { employeesProcessed: resultsTotal(results), employeesPassed: resultsSuccessful(results), employeesFailed: results.notApplicable, employeesErrored: results.failed }
      : {
          employeesProcessed: shown && employeesProcessed(shown.counts),
          employeesPassed: shown && shown.counts.successful,
          employeesFailed: shown && shown.counts.notGranted,
          employeesErrored: shown && shown.counts.failed,
        }),
    // An automatic run takes everyone of its group; nobody chose them, so nobody was left out of a choice.
    employeesNotIncluded: shown && !results && executionType === 'manual' ? leftOut(shown) : 0,
    results,
    people: shown && shown.people,
    employeesGiven: shown && shown.given,
    granted: shown?.whole ? r.granted : null,
    forfeits: shown?.whole ? r.forfeits : null,
  };
};

/**
 * ae9af453 — RECENT GENERATION RECORDS: every run this tenant has made, newest first, ten at a time. Two statements, the page
 * and the count (to 1,000), however many runs there are. Runs made in the same instant keep one order, by id.
 * a90db304 — manual and automatic runs in one list, narrowed by how a run was started, how it ended, and a leave type, which the
 * count names. A run of every leave type is a run of that one too.
 */
export async function listLeaveGenerationRunsPage(
  ctx: SessionContext,
  at: Pick<KeysetPageQuery, 'after' | 'before'>,
  filter: LeaveGenerationRunsFilter = {},
): Promise<LeaveGenerationRunsPage> {
  const typeId = filter.leaveTypeId && UUID_RE.test(filter.leaveTypeId) ? filter.leaveTypeId.toLowerCase() : undefined;
  const own = sql`g.tenant_id = ${ctx.tenantId}::uuid
    ${filter.executionType ? sql`and g.execution_type = ${filter.executionType}` : sql``}
    ${filter.status ? sql`and g.status = ${filter.status}` : sql``}
    ${typeId ? sql`and (g.leave_type_ids @> jsonb_build_array(${typeId}::text) or g.leave_type_ids = '[]'::jsonb)` : sql``}`;
  const anchor = (id: string) => sql`(select a.created_at, a.id from leave_generation_run a where a.id = ${id}::uuid)`;
  const place = { limit: GENERATION_RUNS_PAGE, last: false };
  return readRunsAsHr(ctx, async (tx) => {
    const read = async ({ after, before }: typeof at) => {
      const from = after
        ? sql`and (g.created_at, g.id) < ${anchor(after)}`
        : before ? sql`and (g.created_at, g.id) > ${anchor(before)}` : sql``;
      const order = (run: SQL) => (before && !after ? sql`${run}.created_at asc, ${run}.id asc` : sql`${run}.created_at desc, ${run}.id desc`);
      return [...(await tx.execute<RunRow>(runRows(
        ctx,
        sql`select * from leave_generation_run g where ${own} ${from} order by ${order(sql`g`)} limit ${keysetReadLimit(place)}`,
        order(sql`r`),
      )))];
    };
    let used = at;
    let found = await read(used);
    let anchorFound = true;
    if (!found.length && (used.after || used.before)) {
      // The run the address names is gone, or was never this tenant's: open the first page.
      anchorFound = false;
      used = {};
      found = await read(used);
    }
    // `place` last: an address query carries a page size of its own, and this list has one size.
    const { rows, hasPrev, hasNext } = keysetSlice(found, { ...used, ...place }, anchorFound);
    const [count] = await tx.execute<{ seen: number; type_name: string | null }>(sql`select count(*)::int as seen,
        ${typeId ? sql`(select lt.name from leave_type lt where lt.id = ${typeId}::uuid)` : sql`null::text`} as type_name
      from (select 1 from leave_generation_run g where ${own} limit ${LIST_COUNT_CAP + 1}) counted`);
    return { rows: rows.map(runRecordOf(ctx)), total: cappedTotal(Number(count?.seen ?? 0), LIST_COUNT_CAP), hasPrev, hasNext, anchorFound, leaveType: typeId && count?.type_name ? { id: typeId, name: count.type_name } : null };
  });
}

/** a90db304 — the same records again, by id, while one of them is still running. At most a page of them, in no order. */
export async function readLeaveGenerationRuns(ctx: SessionContext, runIds: readonly string[]): Promise<LeaveGenerationRunRecord[]> {
  const ids = [...new Set(runIds.filter((id) => UUID_RE.test(id)))].slice(0, GENERATION_RUNS_PAGE);
  if (!ids.length) return [];
  return readRunsAsHr(ctx, async (tx) =>
    [...(await tx.execute<RunRow>(runRows(
      ctx,
      sql`select * from leave_generation_run g where g.tenant_id = ${ctx.tenantId}::uuid and g.id = any(${uuidArrayParam(ids)})`,
      sql`r.created_at desc, r.id desc`,
    )))].map(runRecordOf(ctx)),
  );
}

/**
 * 9e2b2778 (revision 2) — "VIEW RESULTS" ON A PAST RUN: who it did not grant, per leave type, from the run's
 * STORED log, read back as it was written (never recomputed against today's configuration — the same rule the
 * run line's counts follow).
 *
 * WHO IS LISTED: every employee in the run with no item that was granted, already open or reached by the earned accrual — the
 * stored log's reading of "not granted". A run made before fed8129b kept the engine's outcome only, and none of the details a preview
 * shows (which `no_entitlement`, whether an earned method is in use), so these reasons are the ones logged at the time. "Not included" is a COUNT here. Since fed8129b a
 * manual run has a line for somebody it left out as well, with that reason as its outcome: `leaveGenerationRunEmployees`
 * (core/leave-generation-list.ts) lists everybody of such a run, a page at a time, and this read leaves them out.
 *
 * ONE STATEMENT for the items (a NOT IN over the same run's passing items), capped at `limit` lines, inside the
 * tenant's own transaction and filtered to the tenant explicitly as well. A run id from another tenant reads
 * as "not found". ae9af453: the run's own facts come with it, so its panel opens from a link as well as from its row.
 *
 * a90db304 — FAILED EMPLOYEES come first (`failures`), then what the run came to for each leave type and the reasons nothing was
 * due, from the summary stored with it. An automatic run has a line for a failure only, so it names nobody who was not granted;
 * a run from before the summary has neither, and shows what it always did. An administrator of some companies is given the names
 * of their own employees, and no totals of an automatic run.
 */
export type LeaveGenerationRunResults = LeaveGenerationRunRecord & {
  /** ISO instants. Null for a run from before a90db304, and `finishedAt` for one that is still going. */
  startedAt: string | null;
  finishedAt: string | null;
  /** What support finds the run by, when an error stopped it or a part of it. */
  reference: string | null;
  failures: { employmentId: string; name: string; employeeCode: string | null; leaveTypeId: string; leaveTypeName: string; reason: GenerationFailureReason }[];
  /** Null when there is no summary to show. By leave type name; the reasons in the order HR can act on them. */
  totals: {
    types: { leaveTypeId: string; leaveTypeName: string; added: number; days: number; upToDate: number; notGranted: number; failed: number }[];
    notGranted: { reason: GenerationNotGrantedReason; employees: number }[];
  } | null;
  employees: {
    employmentId: string;
    name: string;
    employeeCode: string | null;
    /**
     * `earnedMethodNotAnnualLeave` is the SERVER's decision (`creditRunCovers`, lib/leave-earning.ts), made here because
     * the stored item keeps only the outcome. It reads the type as it is now, which is what the r299 notice is about
     * (nothing will add this type's days); the screen never restates the predicate.
     */
    lines: { leaveTypeId: string; leaveTypeName: string; outcome: LeaveYearGrantOutcome; earnedMethodNotAnnualLeave: boolean }[];
  }[];
  /** More not-granted or failed lines exist than were read. */
  truncated: boolean;
};

export async function leaveGenerationRunResults(
  ctx: SessionContext,
  /** `listed`: whoever asks lists the employees of a run that keeps them from `leaveGenerationRunEmployees`, so they are not read here. */
  p: { runId: string; limit?: number; listed?: boolean },
): Promise<LeaveGenerationRunResults | null> {
  if (!UUID_RE.test(p.runId)) return null;
  const limit = Math.min(Math.max(p.limit ?? 2000, 1), 5000);
  return readRunsAsHr(ctx, async (tx) => {
    const [run] = await tx.execute<RunRow & { started: string | null; finished: string | null; summary: unknown; type_names: Record<string, string> | null }>(
      runRows(
        ctx,
        sql`select * from leave_generation_run g where g.id = ${p.runId}::uuid and g.tenant_id = ${ctx.tenantId}::uuid`,
        sql`r.id`,
        sql`, ${instant(sql`r.started_at`)} as started, ${instant(sql`r.finished_at`)} as finished, r.summary,
          (select json_object_agg(lt.id, lt.name) from leave_type lt
            where lt.id::text in (select x ->> 'leaveTypeId' from jsonb_array_elements(r.summary -> 'types') x)) as type_names`,
      ),
    );
    if (!run) return null;
    const record = runRecordOf(ctx)(run);
    const ofRun = and(
      eq(leaveGenerationRunItem.tenantId, ctx.tenantId),
      eq(leaveGenerationRunItem.runId, run.id),
      notInArray(leaveGenerationRunItem.outcome, [...NOT_INCLUDED_REASONS]),
    );
    const passing = tx
      .select({ employmentId: leaveGenerationRunItem.employmentId })
      .from(leaveGenerationRunItem)
      .where(
        and(
          ofRun,
          // With an earned amount, the accrual reached the pair (790f6fbc stores it); with a failure, it is listed for that.
          sql`(${inArray(leaveGenerationRunItem.outcome, ['granted', 'already_open'])} or ${leaveGenerationRunItem.earnedDays} is not null
            or ${leaveGenerationRunItem.failureReason} is not null)`,
        ),
      );
    // The failures first, then who was not granted, by name within each.
    const found = await tx
      .select({
        employmentId: leaveGenerationRunItem.employmentId,
        name: person.fullName,
        employeeCode: employment.employeeCode,
        leaveTypeId: leaveGenerationRunItem.leaveTypeId,
        leaveTypeName: leaveType.name,
        type: { ...leaveEarningColumns, accrualMethod: leaveType.accrualMethod },
        outcome: leaveGenerationRunItem.outcome,
        failure: leaveGenerationRunItem.failureReason,
      })
      .from(leaveGenerationRunItem)
      .innerJoin(employment, eq(employment.id, leaveGenerationRunItem.employmentId))
      .innerJoin(person, eq(person.id, employment.personId))
      .innerJoin(leaveType, eq(leaveType.id, leaveGenerationRunItem.leaveTypeId))
      .where(
        and(
          ofRun,
          administersCompanyWhere(ctx, sql`${employment.companyId}`),
          p.listed && record.people
            ? isNotNull(leaveGenerationRunItem.failureReason)
            : sql`(${leaveGenerationRunItem.failureReason} is not null or ${notInArray(leaveGenerationRunItem.employmentId, passing)})`,
        ),
      )
      .orderBy(sql`${leaveGenerationRunItem.failureReason} is null`, asc(person.fullName), asc(leaveGenerationRunItem.employmentId), asc(leaveType.name))
      .limit(limit + 1);
    const shown = found.slice(0, limit);
    const failed = shown.filter((i) => i.failure !== null);
    const byEmployee = new Map<string, LeaveGenerationRunResults['employees'][number]>();
    for (const i of shown) {
      if (i.failure !== null) continue;
      let row = byEmployee.get(i.employmentId);
      if (!row) {
        row = { employmentId: i.employmentId, name: i.name, employeeCode: i.employeeCode, lines: [] };
        byEmployee.set(i.employmentId, row);
      }
      row.lines.push({
        leaveTypeId: i.leaveTypeId,
        leaveTypeName: i.leaveTypeName,
        outcome: i.outcome as LeaveYearGrantOutcome,
        earnedMethodNotAnnualLeave:
          i.outcome === 'earned_method' && !creditRunCovers(i.type),
      });
    }
    // No totals where the run's own counts are not shown: they are of every company it covered.
    const stored = record.granted === null ? null : readGenerationTotals(run.summary);
    return {
      ...record,
      startedAt: run.started,
      finishedAt: run.finished,
      reference: record.failureReason === 'engine_error' || failed.some((f) => generationFailureReason(f.failure) === 'engine_error') ? generationRunReference(run.id) : null,
      failures: failed.map((f) => ({
        employmentId: f.employmentId,
        name: f.name,
        employeeCode: f.employeeCode,
        leaveTypeId: f.leaveTypeId,
        leaveTypeName: f.leaveTypeName,
        reason: generationFailureReason(f.failure) ?? 'engine_error',
      })),
      totals: stored && {
        types: stored.types
          .map(({ notGranted, ...x }) => ({
            ...x,
            leaveTypeName: run.type_names?.[x.leaveTypeId] ?? '—',
            notGranted: Object.values(notGranted).reduce((n, count) => n + count, 0),
          }))
          .sort((a, b) => a.leaveTypeName.localeCompare(b.leaveTypeName)),
        notGranted: notGrantedInOrder(stored.notGranted),
      },
      employees: [...byEmployee.values()],
      truncated: found.length > limit,
    };
  });
}

function notGrantedInOrder(stored: Readonly<Record<string, number>>): { reason: GenerationNotGrantedReason; employees: number }[] {
  const by = new Map<GenerationNotGrantedReason, number>();
  for (const [code, employees] of Object.entries(stored)) by.set(notGrantedReason(code), (by.get(notGrantedReason(code)) ?? 0) + employees);
  return GENERATION_NOT_GRANTED_REASONS.filter((reason) => (by.get(reason) ?? 0) > 0).map((reason) => ({ reason, employees: by.get(reason)! }));
}

/**
 * a90db304 — WHAT ONE RUN ADDED: one line or more per employee and leave type. An automatic run keeps no line for it (3,000 employees by
 * 17 types by 365 days would be 18 million a year), so it is read from the ledger rows the run wrote. A manual run keeps its lines, and
 * they also answer for a run from before the ledger named it.
 */
const addedByRun = (run: { id: string; tenantId: string; executionType: string }): SQL =>
  run.executionType === 'scheduler'
    ? sql`select l.employment_id, l.leave_type_id, l.days from leave_ledger l
        where l.tenant_id = ${run.tenantId}::uuid and l.generation_run_id = ${run.id}::uuid and l.entry_type = 'accrual' and l.days > 0`
    : sql`select i.employment_id, i.leave_type_id, (case when i.outcome = 'granted' then i.days else 0 end) + coalesce(i.earned_days, 0) as days
        from leave_generation_run_item i where i.tenant_id = ${run.tenantId}::uuid and i.run_id = ${run.id}::uuid
          and (case when i.outcome = 'granted' then i.days else 0 end) + coalesce(i.earned_days, 0) > 0`;

/** Employees on a page of "Leave added in this run". */
export const GENERATION_ADDED_PAGE = 50;
export type LeaveGenerationAddedPage = {
  rows: { employmentId: string; name: string; employeeCode: string | null; days: number; leaveTypes: { name: string; days: number }[] }[];
  /** The next page starts after this employee. Null on the last page. */
  next: string | null;
  total: ListTotal;
};

/** a90db304 — the employees who got leave in one run, by name, fifty at a time, or those a name or an Employee ID finds. */
export async function leaveGenerationRunAdded(
  ctx: SessionContext,
  p: { runId: string; search?: string; after?: string | null },
): Promise<LeaveGenerationAddedPage> {
  const none: LeaveGenerationAddedPage = { rows: [], next: null, total: { count: 0, capped: false } };
  if (!UUID_RE.test(p.runId)) return none;
  const typed = (p.search ?? '').trim().slice(0, 100);
  const like = `%${typed.replace(/[\\%_]/g, '\\$&')}%`;
  const after = p.after && UUID_RE.test(p.after) ? p.after : null;
  return readRunsAsHr(ctx, async (tx) => {
    const [run] = await tx
      .select({ id: leaveGenerationRun.id, tenantId: leaveGenerationRun.tenantId, executionType: leaveGenerationRun.executionType })
      .from(leaveGenerationRun)
      .where(and(eq(leaveGenerationRun.id, p.runId), eq(leaveGenerationRun.tenantId, ctx.tenantId)));
    if (!run) return none;
    // The run's lines are read once. Who is in them is found and counted without adding anything up; the days are, for the page only.
    const read = await tx.execute<{ id: string; name: string; code: string | null; days: string; types: { name: string; days: number }[]; total: number }>(sql`
      with lines as materialized (${addedByRun(run)}),
      matching as materialized (
        select employment.id, person.full_name as name, employment.employee_code as code
        from employment join person on person.id = employment.person_id
        where employment.id in (select lines.employment_id from lines)
          and ${administersCompanyWhere(ctx, sql`employment.company_id`) ?? sql`true`}
          ${typed ? sql`and (person.full_name ilike ${like} or employment.employee_code ilike ${like})` : sql``}),
      page as materialized (
        select m.* from matching m
        ${after ? sql`where (m.name, m.id) > (select a.name, a.id from matching a where a.id = ${after}::uuid)` : sql``}
        order by m.name, m.id limit ${GENERATION_ADDED_PAGE + 1}),
      given as (
        select lines.employment_id, lines.leave_type_id, sum(lines.days) as days from lines
        where lines.employment_id in (select page.id from page) group by lines.employment_id, lines.leave_type_id)
      select page.id, page.name, page.code, sum(g.days)::text as days, (select count(*)::int from matching) as total,
        json_agg(json_build_object('name', t.name, 'days', g.days) order by t.name) as types
      from page join given g on g.employment_id = page.id join leave_type t on t.id = g.leave_type_id
      group by page.id, page.name, page.code order by page.name, page.id`);
    const rows = [...read].map((r) => ({
      employmentId: r.id,
      name: r.name,
      employeeCode: r.code,
      days: Number(r.days),
      leaveTypes: r.types.map((x) => ({ name: x.name, days: Number(x.days) })),
    }));
    return {
      rows: rows.slice(0, GENERATION_ADDED_PAGE),
      next: rows.length > GENERATION_ADDED_PAGE ? rows[GENERATION_ADDED_PAGE - 1].employmentId : null,
      total: { count: [...read][0]?.total ?? 0, capped: false },
    };
  });
}

/** RFC 4180 enough for a spreadsheet: quote everything, double the quotes inside. */
// Security (assessment 2026-09, finding M6). Route every cell through csvSafeCell first: quote-doubling
// alone does NOT stop CSV/formula injection (the spreadsheet strips the transport quotes and still
// evaluates a leading =,+,-,@). employeeName/leaveTypeName come from imported/self-service data, so a
// name like =HYPERLINK(...) would otherwise execute when HR opens the run report. Matches every other
// export, which uses lib/csv toCsv.
const csvCell = (v: unknown): string => `"${csvSafeCell(String(v ?? '')).replace(/"/g, '""')}"`;

/** 790f6fbc — the earning methods in the log's own language, English like the rest of it. An unknown value stays as stored. */
const EARNING_METHOD_IN_LOG: Readonly<Record<string, string>> = {
  [UP_FRONT_METHOD]: 'Yearly Accrual on the 1st day of the year',
  earned_monthly: 'Monthly Accrual',
  earned_quarterly: 'Quarterly Accrual',
  earned_daily: 'Daily Accrual',
  earned_yearly: 'Yearly Accrual (on each joining anniversary)',
  earned_yearly_end: 'Yearly Accrual on the last day of the year',
};

/** a90db304 — the run's own facts in the log, in its own language like the rest of it. */
const STATUS_IN_LOG: Readonly<Record<GenerationRunStatus, string>> = { running: 'Running', completed: 'Completed', partial: 'Partially Completed', failed: 'Failed' };
const FAILURE_IN_LOG: Readonly<Record<GenerationFailureReason, string>> = {
  information_correction: 'A correction to the employee record must be reviewed first',
  timeout: 'The calculation took too long',
  access_lost: 'The person who started the run may no longer make it',
  engine_error: 'The calculation stopped with an error',
};

type LogLine = {
  employmentId: string; employeeName: string; leaveTypeName: string; outcome: string; days: string; carry: string; forfeit: string;
  belowStatutoryFloor: boolean; earningMethod: string | null; earnedDays: string | null; namesMonth: boolean; failureReason: string | null;
  /** fed8129b — the employee's one status, and why this line is what it is. Null where the run did not keep them. */
  status: GenerationPersonStatus | null; why: GenerationWhy | null;
};

/** 470dbc9d — what the run came to for the employee, in the same words as the counts beside it. */
const RESULT_IN_LOG: Readonly<Record<GenerationResultGroup, string>> = { successful: 'Successful', failed: 'Failed', not_applicable: 'Not applicable' };
/** fed8129b — the four statuses as the log says them of a run that has ended. */
const PERSON_IN_LOG: Readonly<Record<GenerationPersonStatus, string>> = { ready: 'New entitlement', granted: 'Already granted', not_eligible: 'Not eligible', needs_review: 'Needs review' };
const NOT_RECORDED_IN_LOG = 'Not recorded';
const GROUP_IN_LOG: Readonly<Record<GenerationTargetMode, string>> = { criteria: 'By criteria', individual: 'Picked individually', tables: 'Entitlement tables' };

/** A manual run's lines, as they were stored: one for each employee and leave type, those it left out included. */
async function manualLogLines(
  tx: Tx,
  ctx: SessionContext,
  run: Pick<LeaveGenerationRunRecord, 'id' | 'leaveYear' | 'untilMonth' | 'createdAt' | 'people'>,
): Promise<LogLine[]> {
  const stored = await tx
    .select({
      employmentId: leaveGenerationRunItem.employmentId,
      leaveTypeId: leaveGenerationRunItem.leaveTypeId,
      outcome: leaveGenerationRunItem.outcome,
      days: leaveGenerationRunItem.days,
      carry: leaveGenerationRunItem.carry,
      forfeit: leaveGenerationRunItem.forfeit,
      belowStatutoryFloor: leaveGenerationRunItem.belowStatutoryFloor,
      earningMethod: leaveGenerationRunItem.earningMethod,
      earnedDays: leaveGenerationRunItem.earnedDays,
      failureReason: leaveGenerationRunItem.failureReason,
      reasonDetail: leaveGenerationRunItem.reasonDetail,
      employeeName: person.fullName,
      hiredOn: employment.hiredOn,
      terminatedOn: employment.terminatedOn,
      leaveTypeName: leaveType.name,
      type: { ...leaveEarningColumns, accrualMethod: leaveType.accrualMethod },
    })
    .from(leaveGenerationRunItem)
    .innerJoin(employment, eq(employment.id, leaveGenerationRunItem.employmentId))
    .innerJoin(person, eq(person.id, employment.personId))
    .innerJoin(leaveType, eq(leaveType.id, leaveGenerationRunItem.leaveTypeId))
    .where(and(eq(leaveGenerationRunItem.tenantId, ctx.tenantId), eq(leaveGenerationRunItem.runId, run.id), administersCompanyWhere(ctx, sql`${employment.companyId}`)))
    .orderBy(person.fullName, leaveType.name);
  const explained = run.people === null ? null : await explainStoredLines(tx, { ...run, tenantId: ctx.tenantId }, stored);
  return stored.map((i, at) => ({
    ...i,
    // The month applies to Monthly Accrual only, so only those lines name it: Annual Leave, and any other type the run
    // reached (54667f1a: a method that was not in use was never reached, so its line has no earned days).
    namesMonth: i.earnedDays !== null || (i.outcome !== 'unconfigured_method' && isEarnedAccrualType(i.type)),
    status: explained?.statusOf(i.employmentId) ?? null,
    why: explained?.why[at] ?? null,
  }));
}

/** An automatic run's lines: the failures it stored, and the leave it added, which its ledger rows hold (`addedByRun`). */
async function automaticLogLines(tx: Tx, ctx: SessionContext, run: { id: string; tenantId: string }): Promise<LogLine[]> {
  const rows = await tx.execute<{
    id: string; name: string; type: string; role: string | null; code: string | null; method: string | null; unconfigured: string | null;
    days: string | null; forfeit: string | null; reason: string | null;
  }>(sql`
    with lines as (
      select l.employment_id, l.leave_type_id, coalesce(sum(l.days) filter (where l.entry_type = 'accrual'), 0) as days,
        coalesce(-sum(l.days) filter (where l.entry_type = 'adjustment'), 0) as forfeit, null::text as reason
      from leave_ledger l where l.tenant_id = ${run.tenantId}::uuid and l.generation_run_id = ${run.id}::uuid
      group by l.employment_id, l.leave_type_id
      union all
      select i.employment_id, i.leave_type_id, null, null, i.failure_reason from leave_generation_run_item i
      where i.tenant_id = ${run.tenantId}::uuid and i.run_id = ${run.id}::uuid and i.failure_reason is not null)
    select employment.id, person.full_name as name, t.name as type, t.role, t.code, t.accrual_method as method, t.accrual_unconfigured::text as unconfigured,
      lines.days::numeric(8,2)::text as days, lines.forfeit::numeric(8,2)::text as forfeit, lines.reason
    from lines join employment on employment.id = lines.employment_id join person on person.id = employment.person_id
      join leave_type t on t.id = lines.leave_type_id
    where (lines.reason is not null or lines.days > 0 or lines.forfeit > 0) and ${administersCompanyWhere(ctx, sql`employment.company_id`) ?? sql`true`}
    order by (lines.reason is null), person.full_name, employment.id, t.name`);
  // Every failure and every day given is a line here, so an employee's own lines say their status, by the one rule.
  const verdicts = new Map<string, string[]>();
  for (const r of rows) {
    const verdict = r.reason ? (generationFailureReason(r.reason) ?? 'engine_error') : Number(r.days) > 0 ? 'added' : null;
    if (verdict) verdicts.set(r.id, [...(verdicts.get(r.id) ?? []), verdict]);
  }
  return [...rows].map((r): LogLine => {
    const earns = isEarnedMethod(r.method);
    const mine = verdicts.get(r.id);
    const code = r.reason ? (generationFailureReason(r.reason) ?? 'engine_error') : Number(r.days) > 0 ? 'added' : null;
    return {
      status: mine ? generationPersonStatus(mine) : null,
      why: code && { leaveTypeId: null, leaveTypeName: r.type, code, ...(code === 'added' ? { days: Number(r.days) } : {}) },
      employmentId: r.id,
      employeeName: r.name,
      leaveTypeName: r.type,
      outcome: r.reason ? 'failed' : 'granted',
      days: earns || r.reason ? '0.00' : (r.days ?? '0.00'),
      carry: '0.00',
      forfeit: r.forfeit ?? '0.00',
      belowStatutoryFloor: false,
      earningMethod: r.unconfigured ? null : earns ? r.method : UP_FRONT_METHOD,
      earnedDays: earns && !r.reason ? (r.days ?? '0.00') : null,
      namesMonth: earns,
      failureReason: r.reason,
    };
  });
}

/**
 * THE DOWNLOADABLE PROCESSING LOG.
 *
 * Read-only, and it appends no event — downloading is not a domain fact (the same documented skip the
 * Leave Audit and entitlement-archive exports take). The header row is in English on purpose: this file is
 * opened in a spreadsheet and mailed around, and a localised header makes two people's copies of "the same
 * log" un-mergeable. The `outcome` column carries the stored value verbatim rather than a
 * translation, for exactly the same reason — it is the value stored in the row, and a support question
 * about it has to be answerable by grepping.
 *
 * a90db304 — an automatic run has a line for each employee who failed or got leave, and every line carries the run's own facts, so
 * the counts, the status and the group are in the file too. An administrator of some companies gets the lines of their own
 * employees, and no totals of an automatic run.
 */
export async function leaveGenerationRunCsv(
  ctx: SessionContext,
  p: { runId: string },
): Promise<{ filename: string; content: string }> {
  return withTenant(ctx, async (tx) => {
    const [run] = !UUID_RE.test(p.runId) ? [] : await tx.execute<RunRow>(runRows(
      ctx,
      sql`select * from leave_generation_run g where g.id = ${p.runId}::uuid and g.tenant_id = ${ctx.tenantId}::uuid`,
      sql`r.id`,
    ));
    if (!run) throw new Error('That generation run could not be found.');
    const record = runRecordOf(ctx)(run);
    const automatic = record.executionType === 'scheduler';
    const items = automatic ? await automaticLogLines(tx, ctx, { id: run.id, tenantId: ctx.tenantId }) : await manualLogLines(tx, ctx, record);
    const header = [
      'Employee',
      'Employment ID',
      'Leave Type',
      'Outcome',
      'Days Granted',
      'Carried Forward',
      'Forfeited',
      'Below Statutory Floor',
      // 790f6fbc — new columns go at the end. Empty for a run made before they were recorded.
      'Earning Method',
      'Generated Until',
      'Earned Days Added',
      // a90db304 — why the line failed, then the run's own facts, the same on every line.
      'Failure Reason',
      'Execution Type',
      'Execution Date and Time',
      'Leave Year',
      'Month',
      'Employee Group',
      'Status',
      'Employees Processed',
      'Successful',
      'Not Granted',
      'Failed',
      'Not Included',
      'Records Granted',
      'Forfeits',
      // fed8129b — the employee's one status and the reason, then the counts of employees by status, the same on every line.
      'Employee Status',
      'Reason',
      'Employees Selected',
      'New Entitlement',
      'Already Granted',
      'Not Eligible',
      'Needs Review',
      // 470dbc9d — the employee's result, and the counts of employees by result, the same on every line.
      'Employee Result',
      'Given Now',
      'Already There',
      'Not Applicable',
    ];
    const until = record.untilMonth === null ? '' : formatPayPeriodMonth(generationMonthKey(record.leaveYear, record.untilMonth), 'en');
    const counted = record.employeesProcessed !== null;
    const ofTheRun = [
      automatic ? 'Automatic Scheduler' : 'Manual',
      formatDmyTime(record.createdAt),
      record.leaveYear,
      until,
      automatic ? (record.employeeGroup === 'new_joiner' ? 'New Joiner' : 'Existing Employee') : GROUP_IN_LOG[record.targetMode],
      STATUS_IN_LOG[record.status] ?? record.status,
      record.employeesProcessed ?? '',
      record.employeesPassed ?? '',
      record.employeesFailed ?? '',
      record.employeesErrored ?? '',
      counted ? record.employeesNotIncluded : '',
      record.granted ?? '',
      record.forfeits ?? '',
    ];
    // A run made before the counts were kept says so; one whose counts this reader is not shown has none to say it of.
    const people = record.people;
    const byStatus = !counted
      ? ['', '', '', '', '']
      : [
          record.employeesSelected ?? '',
          record.employeesGiven ?? NOT_RECORDED_IN_LOG,
          ...(people ? [people.granted, people.notEligible, people.needsReview] : [NOT_RECORDED_IN_LOG, NOT_RECORDED_IN_LOG, NOT_RECORDED_IN_LOG]),
        ];
    const results = record.results;
    const byResult = !counted ? ['', '', ''] : results ? [results.given, results.already, results.notApplicable] : [NOT_RECORDED_IN_LOG, NOT_RECORDED_IN_LOG, NOT_RECORDED_IN_LOG];
    // Every line of an employee is here, so their own lines say their result, by the one rule.
    const choice = generationRunChoice({ automatic, targetMode: record.targetMode, leaveTypes: run.every_type ? 0 : 1 });
    const cameTo = new Map<string, string[]>();
    for (const i of items) if (i.why) cameTo.set(i.employmentId, [...(cameTo.get(i.employmentId) ?? []), i.why.code]);
    const resultOf = (id: string) => (results && cameTo.has(id) ? RESULT_IN_LOG[generationResultGroup(cameTo.get(id)!, choice)] : '');
    const failureOf = (code: string | null) => (code === null ? '' : FAILURE_IN_LOG[generationFailureReason(code) ?? 'engine_error']);
    const body = items.map((i) => [
      i.employeeName,
      i.employmentId,
      i.leaveTypeName,
      i.outcome,
      i.days,
      i.carry,
      i.forfeit,
      i.belowStatutoryFloor ? 'yes' : 'no',
      i.earningMethod === null ? '' : (EARNING_METHOD_IN_LOG[i.earningMethod] ?? i.earningMethod),
      i.earningMethod === 'earned_monthly' && i.namesMonth ? until : '',
      i.earnedDays ?? '',
      failureOf(i.failureReason),
      ...ofTheRun,
      i.status === null ? '' : PERSON_IN_LOG[i.status],
      i.why === null ? '' : whyInLog(i.why, record.leaveYear),
      ...byStatus,
      resultOf(i.employmentId),
      ...byResult,
    ]);
    // A run with no line still says what it did: it stopped before any employee, or nothing was due that day.
    if (!body.length) body.push([...Array.from({ length: 11 }, () => ''), failureOf(record.failureReason), ...ofTheRun, '', '', ...byStatus, '', ...byResult]);
    const stamp = record.createdAt.slice(0, 10);
    const group = automatic ? (record.employeeGroup === 'new_joiner' ? '-new-joiner' : '-existing-employee') : '';
    return {
      filename: `leave-generation-${record.leaveYear}-${stamp}${group}.csv`,
      content: [header, ...body].map((line) => line.map(csvCell).join(',')).join('\n') + '\n',
    };
  });
}

const dedupe = (v: string[] | undefined): string[] => [...new Set((v ?? []).filter(Boolean))];
