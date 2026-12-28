import { createHash } from 'node:crypto';
import {remainingDatedToilCredit,calculateDatedToilCredit,toilMeasuredCreditDays,TOIL_STANDARD_DAY_MINUTES,type DatedToilCreditEvidence} from '../lib/toil-dated-credit';
/**
 * Leave-in-lieu (TOIL) — ADR-0033. A contractual replacement-leave engine: elected+approved rest-day /
 * holiday / OT work becomes a REPLACEMENT-type leave credit, mutually exclusive with OT pay. Gated by
 * the per-tenant `toil` MODULE ENTITLEMENT as of ADR-0077 slice 3 — not the TOIL_ENABLED env flag, and
 * NOT uniformly: ACCRUAL and configuration refuse without it, while the two WIND-DOWN sweeps
 * (`runToilExpiry`, `closeReplacementLeaveYear`) deliberately do not, because a lapsed entitlement must
 * not strand a settlement the employer already owes. Those two are admin-gated instead — see
 * `ToilSweepForbiddenError`, which replaced the check the entitlement gate had been doing by accident.
 * The statutory boundary is
 * welded in: a First-Schedule-eligible (≤ wage ceiling) employee can only accrue TOIL when the company
 * policy's allowFirstScheduleEligible toggle is on, and then only with a compliance warning + the intent
 * to convert unused TOIL to pay on expiry (never lapse). The same worked day is cash XOR TOIL — the OT-pay
 * prefill (core/payroll.ts) excludes any day with a non-lapsed accrual.
 */
import { and, asc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { anyUuid, uuidArrayParam } from '../db/sql-arrays';
import { actorOf, appendEvent, appendEvents } from '../db/events';
import { assertCanDecide } from './approvals';
import { earnedCycleStart } from './leave';
import { lockAccessConfigurationWriteTx, accessLockModeHeldTx } from './access-configuration-lock';
import { lockLeaveDependenciesTx, lockLeaveDependencyConfigurationTx, lockLeaveDependencyReadConfigurationTx, LeaveDependencyUnavailable } from './leave-dependency-lock';
import {
  attendance,
  company,
  compensation,
  domainEvent,
  employment,
  leaveLedger,
  leaveRequest,
  leaveRequestDate,
  leaveType,
  payrollBatch,
  payrollInput,
  person,
  replacementLeaveRequest,
  replacementLeaveRequestDate,
  toilAccrual,
  toilPolicy,
  type ReplacementRequestEligibility,
  type ToilAccrualBasis,
  type ToilAccrualSource,
  type ToilAccrualStatus,
  type ToilExpiryAction,
  type ToilExpiryBasis,
  type ToilExpiryUnit,
  type ToilReplacementLeaveFrom,
  type ToilWorkedDayKind,
} from '../db/schema';
// 29246f3d stage 2 · the expiry date arithmetic (addMonths, resolveExpiry, expiryAnchor) lives in
// lib/replacement-credit-expiry.ts, unchanged, so HR's Add form shows the same date in the browser without a second
// copy of the rules. Re-exported here: every server caller and the Leave facade keep their names.
import { expiryAnchor, isRealMonthDay, recordedExpiryRule, resolveExpiry, TOIL_EXPIRY_BASES, TOIL_EXPIRY_UNITS } from '../lib/replacement-credit-expiry';
export { addMonths, expiryAnchor, resolveExpiry, TOIL_EXPIRY_BASES } from '../lib/replacement-credit-expiry';
import { hoursText } from '../lib/replacement-credit-settings';
import { cleanReplacementEligibility } from './replacement-eligibility';
import { packFor } from '../localization/registry';
import { creditHeldReasonTx, firstScheduleStandingTx } from './first-schedule-protection';
// 3fb1a611 (r299) — `assertModuleEnabled` is BACK: setToilPolicy is gated on the `toil` entitlement again
// (see its header for why 1cf5b37c's removal was reversed), and so is the HR grant. `isModuleEnabled` still
// gates both accrual paths.
import { assertModuleEnabled, isModuleEnabled, ModuleNotEnabledError } from './entitlements';
import { isAttendanceTrace, type AttendanceTraceV1 } from './attendance-trace';
import { todayInKualaLumpur } from '../lib/hr-date';
import { leaveCategoryFor } from '../lib/leave-category';
import { isAdmin } from '../lib/authz-model';
import { creditRegisterFigures, projectCreditUsage, frozenCreditDates, type CreditRegisterStatus, type CreditUsageDate } from '../lib/leave-credit-register';
// r406 952129bb — HR's row-grant: the roster adjudication (pure) and the approved-overtime read the employee's
// form already shows. Neither module imports this file, so both are static.
import { adjudicateDayTypes, isLeaveCreditDayType } from '../lib/leave-credit-day-type';
import { approvedOvertimeForDateTx, assertNoPendingClaimForGrantTx, type ApprovedOvertimeOnDate } from './credit-ot-overlap';
import type { ExtendedHoursTiers } from '../lib/extended-hours';
import type { LeaveCreditRowInput } from './leave-credit-request';
import {OvertimePatternError} from '../lib/overtime-pattern-model';
import type {LeaveCreditDayFactsUnavailable} from '../lib/leave-credit-day-facts-result';
import type {LeaveCreditClaimReview,LeaveCreditFormulaReason} from '../lib/leave-credit-claim-review';
import { seededLeaveTypeAiSensitive } from './ai-sensitive-names';
import { isStatementTimeout, pgSqlState } from '../lib/db-error';
import type { AttendanceDayRecords, WorkedDaySchedule } from '../packs/attendance/service';

/** Translate formula evidence refusals into the existing TOIL eligibility contract. */
async function provenToilDurationTx(tx:Tx,ctx:SessionContext,employmentId:string,date:string,claimWindow?:{start:string;end:string}) {
  const {resolveOvertimeToilDurationTx,OvertimeToilEligibilityError,OvertimeOwnerError}=await import('../packs/attendance/service');
  try{return await resolveOvertimeToilDurationTx(tx,ctx,{employmentId,date,claimWindow});}
  catch(error){if(error instanceof OvertimeToilEligibilityError||error instanceof OvertimeOwnerError||error instanceof OvertimePatternError)throw new ToilNotEligibleError(error.message,error instanceof OvertimeToilEligibilityError?error.code:error instanceof OvertimeOwnerError&&error.code==='stale'?'stale':'unavailable');throw error;}
}


/** The dated reader uses the same refusal contract as the existing uniform reader.
 * Unknown/stale/cash-conflicted proof remains unavailable; it never becomes legacy. */
async function provenDatedToilQualificationTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;date:string;mixedOnly?:boolean;claimWindow?:{start:string;end:string}}){
  const {resolveOvertimePolicyDatedToilQualificationTx,OvertimeToilEligibilityError,OvertimeOwnerError}=await import('../packs/attendance/service');
  try{return await resolveOvertimePolicyDatedToilQualificationTx(tx,ctx,p);}
  catch(error){if(error instanceof OvertimeToilEligibilityError||error instanceof OvertimeOwnerError||error instanceof OvertimePatternError)
    throw new ToilNotEligibleError(error.message,error instanceof OvertimeToilEligibilityError?error.code:error instanceof OvertimeOwnerError&&error.code==='stale'?'stale':'unavailable');throw error;}
}


/**
 * 3f49a779 · did the database fail to READ, as opposed to refuse? Only these mean "attendance could not be read": broken or
 * undecodable data, no room or a limit reached, a system or internal fault, a lock wait or a statement that ran out of time.
 * Everything else (no permission, a rule, a missing table, a deadlock, a cancelled request, a lost connection, any error that is
 * not the database's) is not an answer about attendance, so the caller must let it through and the credit is refused.
 */
function isStorageReadFailure(error: unknown): boolean {
  const state = pgSqlState(error);
  return state !== undefined && (/^(22|53|54|58|XX)/.test(state) || state === '55P03' || isStatementTimeout(error));
}

/** Whether a current overtime calculation, or a live reservation for cash or for leave, stands behind this day. */
async function overtimeBoundTx(tx: Tx, ctx: SessionContext, p: { employmentId: string; date: string }): Promise<boolean> {
  const { readOvertimeSettlementForDayTx } = await import('../packs/attendance/service');
  const held = await readOvertimeSettlementForDayTx(tx, ctx, p);
  return held !== null && (held.source.currentCalculationId !== null || held.settlement !== null);
}

/**
 * 3f49a779 (owner decision D3) · IS THIS DAY'S ATTENDANCE ROW UNREADABLE, WITH NO CALCULATED OVERTIME BEHIND IT? Only then
 * may HR's row-grant go on without it. A calculation that is there but out of date or incomplete, or a day reserved for cash,
 * is not "unreadable": those days keep their own refusals (D9). Found here, on the server, inside the grant's transaction, and
 * never taken from the form. The employment's overtime lock is taken first, so the answer cannot change before the credit is
 * written; the read runs in a savepoint, so its failure does not spoil the transaction.
 */
async function attendanceUnreadableTx(tx: Tx, ctx: SessionContext, p: { employmentId: string; date: string }): Promise<boolean> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ctx.tenantId + ':' + p.employmentId},0))`);
  if (await overtimeBoundTx(tx, ctx, p)) return false;
  // The driver never releases the savepoint it opens for a nested transaction. Released around it here, or everything the grant
  // writes next would belong to a sub-transaction, and a reviewed credit accepts only an event of its own transaction
  // (core/assistant-actions/hr-prepared-sources.ts, `currentEvent`).
  await tx.execute(sql`savepoint attendance_row_probe`);
  const unreadable = await tx
    .transaction((probe) =>
      // Every column the grant's own readers take from the row: a row that reads here reads there.
      probe
        .select({ calcTrace: attendance.calcTrace, dayType: attendance.dayType, checkInAt: attendance.checkInAt, checkOutAt: attendance.checkOutAt, otMinutes: attendance.otMinutes })
        .from(attendance)
        .where(and(eq(attendance.employmentId, p.employmentId), eq(attendance.attendanceDate, p.date)))
        .limit(1),
    )
    .then(
      () => false,
      (error: unknown) => {
        if (isStorageReadFailure(error)) return true;
        throw error;
      },
    );
  await tx.execute(sql`release savepoint attendance_row_probe`);
  return unreadable;
}

function formulaAfterShiftMinutes(formula:Extract<Awaited<ReturnType<typeof provenToilDurationTx>>,{kind:'formula'}>):number {
  const minutes=formula.afterShiftMinutes;
  if(minutes===null)throw new ToilNotEligibleError('Recorded formula clock placement and shift end are required.');
  return minutes;
}

function recordedToilDayFacts(formula:Extract<Awaited<ReturnType<typeof provenToilDurationTx>>,{kind:'formula'}>) {
  if(formula.recordedWorkedDayKind==='workday'&&formula.afterShiftMinutes===null)throw new ToilNotEligibleError('Recorded formula clock placement and shift end are required.');
  return {kind:formula.recordedWorkedDayKind,scheduleName:null,shiftCode:null,shiftName:null,attendanceRecordPresent:true,...formula.recordedDay,measuredExtendedMinutes:formula.recordedWorkedDayKind==='workday'?formulaAfterShiftMinutes(formula):0};
}


export class ToilDisabledError extends Error {
  constructor(msg = 'Time off in lieu is not enabled.') {
    super(msg);
    this.name = 'ToilDisabledError';
  }
}
export class ToilNotEligibleError extends Error {
  constructor(msg: string,readonly formulaReason?:LeaveCreditFormulaReason) {
    super(msg);
    this.name = 'ToilNotEligibleError';
  }
}
/** Courtesy date-fact actions share this exact owner projection. No message matching or legacy
 * fallback; unrecognized errors (including module/permission/storage errors) keep their retry path. */
export function leaveCreditDayFactsUnavailable(error:unknown):LeaveCreditDayFactsUnavailable|null {
  if(!(error instanceof ToilNotEligibleError))return null;
  switch(error.formulaReason){
    case 'cashConflict':case 'stale':case 'fractional':case 'unavailable':
      return {state:'unavailable',reason:error.formulaReason};
    case undefined:return {state:'unavailable',reason:'unavailable'};
    default:return null;
  }
}
/**
 * Phase-B #14: a First-Schedule (≤ ceiling) election was refused because explicit per-election consent was not
 * supplied (the company toggle alone must not be a blanket default). Extends `ToilNotEligibleError` so existing
 * not-eligible handling (auto-accrual swallowing, the elect-button surface) still treats it correctly, while the
 * roster action can detect it specifically and prompt the user to record the employee's agreement.
 */
export class ToilFirstScheduleConsentRequiredError extends ToilNotEligibleError {
  constructor(
    msg = 'This employee is within the First Schedule (statutory overtime pay applies). Banking time in lieu instead of the statutory cash premium requires the employee’s explicit prior agreement; record per-election consent to proceed.',
  ) {
    super(msg);
    this.name = 'ToilFirstScheduleConsentRequiredError';
  }
}
/**
 * 3fb1a611 (r299) · the date asked for is an ORDINARY WORKING DAY for this employee, so it cannot earn a
 * Leave Credit. Only a rest day, an off day or a public holiday can. Extends `ToilNotEligibleError` so every
 * existing not-eligible handler treats it the same way; carries the dates so a screen can name them.
 */
export class ToilOrdinaryWorkingDayError extends ToilNotEligibleError {
  readonly dates: string[];
  constructor(dates: string[]) {
    super(
      `Only a rest day, off day or public holiday can earn a Replacement Credit. ${dates.join(', ')} ${
        dates.length === 1 ? 'is an ordinary working day' : 'are ordinary working days'
      } for this employee.`,
    );
    this.name = 'ToilOrdinaryWorkingDayError';
    this.dates = dates;
  }
}
/**
 * r334 · 928f0454 — the day IS an ordinary working day, the company HAS switched extended hours on, and the
 * employee still did not stay late enough to earn anything. A different fact from
 * `ToilOrdinaryWorkingDayError` (which says the DAY cannot qualify at all), and it must be its own type
 * because the two are answered on screen with different sentences: one tells HR to pick another date, the
 * other tells them how far short the day fell.
 *
 * Extends `ToilNotEligibleError` so `maybeAutoAccrueOnApprovalTx` keeps swallowing it — a workday correction
 * that did not clear the half-day threshold must never block the approval it rode in on.
 */
export class ToilExtendedHoursBelowThresholdError extends ToilNotEligibleError {
  readonly countedMinutes: number;
  readonly halfDayMinutes: number;
  constructor(date: string, countedMinutes: number, halfDayMinutes: number) {
    super(
      `${date} is an ordinary working day. Extended hours after the scheduled shift end earn a Replacement Credit only from ${hoursText(halfDayMinutes)} hours; this day counted ${hoursText(countedMinutes)}.`,
    );
    this.name = 'ToilExtendedHoursBelowThresholdError';
    this.countedMinutes = countedMinutes;
    this.halfDayMinutes = halfDayMinutes;
  }
}
export class ToilNoOvertimeError extends Error {
  constructor(msg = 'No overtime was recorded for that day to bank in lieu.') {
    super(msg);
    this.name = 'ToilNoOvertimeError';
  }
}
export class ToilAlreadyAccruedError extends Error {
  constructor(msg = 'Time in lieu has already been banked for that day.') {
    super(msg);
    this.name = 'ToilAlreadyAccruedError';
  }
}
/**
 * A non-admin tried to run one of the two statutory sweeps (`runToilExpiry`,
 * `closeReplacementLeaveYear`).
 *
 * WHY THIS EXISTS AT ALL, AND WHY IT ARRIVED WITH ADR-0077 SLICE 3. Both sweeps are mutating,
 * tenant-scoped and reachable as bare POSTs — `app/admin/actions.ts` exports them as server actions,
 * and until slice 3 the FIRST line of each service was `if (!toilEnabled()) throw`. That gate was
 * doing double duty as the only check on the path, and since `TOIL_ENABLED` is set in no tracked env
 * file (packs/catalog.ts), it refused everyone on every deployment. Slice 3 removed it on purpose —
 * a lapsed entitlement must not be able to strand a settlement the employer already owes — which
 * left two statutory sweeps in front of an ordinary `getSession()`.
 *
 * Checked in the SERVICE and not only at the surface because the surface is one `redirect()` away
 * from being bypassed by a direct action POST, and because `closeReplacementLeaveYear` writes a
 * marker that `domain_event` REVOKEs UPDATE/DELETE on: there is no in-product undo for a wrong one.
 */
export class ToilSweepForbiddenError extends Error {
  constructor(msg = 'Only an HR administrator may run the replacement-leave sweeps.') {
    super(msg);
    this.name = 'ToilSweepForbiddenError';
  }
}

/**
 * Is this caller an admin, for a context that may carry EITHER shape?
 *
 * `isAdmin` reads `s.roles` only, and a real company-scoped session carries `grants` with no `roles`
 * array at all — `withTenant` normalises the two (`ctx.roles ?? grants.map(g => g.role)`) and
 * `core/audit-chain.ts` does the same. Checking `roles` alone would refuse exactly the delegated
 * hr_admin the per-company marker below exists to support, which is the opposite of the intent.
 */
function isAdminCtx(ctx: SessionContext): boolean {
  return isAdmin({ ...ctx, roles: ctx.roles ?? (ctx.grants ?? []).map((g) => g.role) });
}

const STD_DAY_MINUTES = TOIL_STANDARD_DAY_MINUTES; // 8h — the ORP/standard-day convention (wages / 26 / 8) used across payroll
const round2 = (n: number) => Math.round(n * 100) / 100;
const addDays = (date: string, n: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);


const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "01-Jun", with the year added when it differs from the reference year ("01-Jun-2025"). */
function shortDay(date: string, referenceYear: string): string {
  const [y, m, d] = date.split('-');
  return `${d}-${SHORT_MONTHS[Number(m) - 1]}${y === referenceYear ? '' : `-${y}`}`;
}

/**
 * 29246f3d stage 2 · owner decision D2 (21 December 2026): a credit whose expiry, counted from the company's basis,
 * falls BEFORE the day it is approved is not granted. Nothing is written, so the day's overtime stays payable exactly
 * as for any rejected credit. HR can still add it by hand from Add Replacement Credit: owner option (a), 21 December
 * 2026, makes HR's multi-row Add warn instead of refuse (`allowExpiredOnGrant`), and records that it did.
 *
 * Extends `ToilNotEligibleError`, so `maybeAutoAccrueOnApprovalTx` swallows it (an attendance approval is never
 * blocked by its credit) and every existing not-eligible surface shows the sentence. Carries every expired date, so
 * an approval covering several dates can be refused as a whole naming all of them (no partial grant).
 */
export class ToilCreditExpiredOnApprovalError extends ToilNotEligibleError {
  readonly expired: readonly { workedDate: string; expiresOn: string }[];
  readonly approvedOnDate: string;
  constructor(
    expired: readonly { workedDate: string; expiresOn: string }[],
    approvedOnDate: string,
    /** Name each worked date even when only one expired: the grant covered several dates. */
    opts: { listDates?: boolean } = {},
  ) {
    const year = approvedOnDate.slice(0, 4);
    const one = expired.length === 1;
    super(
      one && !opts.listDates
        ? `Under this company's rule this credit expired on ${shortDay(expired[0].expiresOn, year)}. Reject it, or HR can add it by hand from Add Replacement Credit.`
        : `Under this company's rule the ${one ? 'credit' : 'credits'} for ${expired
            .map((e) => `${shortDay(e.workedDate, year)} (expired on ${shortDay(e.expiresOn, year)})`)
            .join(', ')} ${one ? 'has' : 'have'} already expired, so nothing in this request is granted. Reject it, or HR can add ${
            one ? 'it' : 'them'
          } by hand from Add Replacement Credit.`,
    );
    this.name = 'ToilCreditExpiredOnApprovalError';
    this.expired = expired.map((e) => ({ ...e }));
    this.approvedOnDate = approvedOnDate;
  }
}
/**
 * Run one grant per date and refuse the whole set when any of them had already expired on approval: every expired
 * date is collected first, then one error names them all. Only `ToilCreditExpiredOnApprovalError` is collected (it is
 * thrown before the executor writes anything); every other refusal still stops at once. The caller's transaction rolls
 * back on the throw, so nothing from the other dates survives either.
 */
export async function grantEachOrRefuseExpired<T, R>(
  items: readonly T[],
  grant: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  const expired: { workedDate: string; expiresOn: string }[] = [];
  let approvedOnDate = '';
  for (const item of items) {
    try {
      results.push(await grant(item));
    } catch (e) {
      if (!(e instanceof ToilCreditExpiredOnApprovalError)) throw e;
      expired.push(...e.expired);
      approvedOnDate = e.approvedOnDate;
    }
  }
  if (expired.length > 0)
    throw new ToilCreditExpiredOnApprovalError(expired, approvedOnDate, { listDates: items.length > 1 });
  return results;
}
// premium_equivalent banks the worked time uplifted by the day-type OT multiplier (itself contractual for
// TOIL; the exact EA ½/1-day rest-day rule governs cash pay, not in-lieu banking).

/**
 * TOIL is now a per-TENANT entitlement, not a deployment flag (ADR-0077 slice 3). Same shape as the
 * env read it replaces — a free synchronous check — because the snapshot rides on the session
 * (core/entitlements.ts explains why that is session-scoped rather than per-transaction).
 */
const toilEnabled = (ctx: SessionContext) => isModuleEnabled(ctx, 'toil');

/**
 * 2a237f5f — THE READ-ONLY HALF OF `ensureReplacementLeaveType`, extracted so it can be called, named and
 * tested on its own. This IS the canonical resolution of "which leave type is this tenant's replacement
 * one"; `ensureReplacementLeaveType` is now literally this plus an insert on a miss.
 *
 * It exists because the miss branch is the dangerous one. `ensure` is not `find`: it INSERTS a leave type,
 * which is right at approval time and is not acceptable as a side effect of drawing a screen. A caller
 * that only needs to NAME the type — the employee's Leave Credit request form, which fixes its leave-type
 * box to this type — calls this one and renders nothing when it answers null.
 *
 * `core/ess-view.ts` `pickReplacementLeaveType` is the in-memory twin of this query, for callers that have
 * already loaded the catalogue; the precedence below is stated there in the same words, and
 * test/replacement-leave-type-resolver.test.ts asserts the two agree on the same rows.
 */
export async function findReplacementLeaveTypeIdTx(tx: Tx, tenantId: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: leaveType.id })
    .from(leaveType)
    .where(
      and(
        eq(leaveType.tenantId, tenantId),
        sql`(${leaveType.role} = 'replacement' or (coalesce(${leaveType.role}, '') = '' and lower(${leaveType.code}) = 'replacement'))`,
        isNull(leaveType.archivedAt),
      ),
    )
    .orderBy(sql`case when ${leaveType.role} = 'replacement' then 0 else 1 end`)
    .limit(1);
  return row?.id ?? null;
}

/**
 * Idempotent: the tenant's replacement leave type (created on first need; paid, working-day counted).
 *
 * 5ff7daff — MATCHES ON `leave_type.role` FIRST, and that is a defect fix, not a tidy-up. This function
 * used to ask `lower(code) = 'replacement'` only. Production's catalogue was not seeded: the customer's own
 * replacement type is coded `RL` with `role = 'replacement'`, so the code match found nothing and this
 * function CREATED A SECOND TYPE — "Replacement Leave (in lieu)" — the instant replacement leave was
 * switched on. Every approved credit then landed on the auto-created type while the type carrying the
 * customer's own name read zero forever. Same class as EMERGENCY vs production's `EL`, which is what
 * `leaveTypeIs` (core/leave.ts) exists for; TOIL had simply never adopted the marker.
 *
 * Precedence is `leaveTypeIs`': a row with a role wins, an UNCLASSIFIED row falls back to the seeded code —
 * so a tenant nobody has classified behaves exactly as before. The ORDER BY makes that precedence explicit
 * rather than leaving it to the planner when a tenant somehow has both.
 */
const REPLACEMENT_LEAVE_NAME = 'Replacement Leave (in lieu)';
async function ensureReplacementLeaveType(tx: Tx, tenantId: string): Promise<string> {
  const find = () => findReplacementLeaveTypeIdTx(tx, tenantId);
  const existing = await find();
  if (existing) return existing;
  // Creating the type is a catalogue write. A clocking transaction runs on the shared lock only after
  // finding the type present; if it has since been removed, refuse for a retry instead of writing here.
  if (await accessLockModeHeldTx(tx, tenantId) === 'S') throw new LeaveDependencyUnavailable('busy');
  const [created] = await tx
    .insert(leaveType)
    // ADR-0077 slice 5 — `country` is left to the column default ON PURPOSE, and this is a known seam.
    // TOIL creates this type for a TENANT, and a tenant has no single country once slice 6 wires more
    // than one pack; the right answer is the country of the company the accrual belongs to, which this
    // function does not receive. Picking one here would be inventing a rule slice 6 has to live with.
    // Harmless today (one pack), and the unique index makes a wrong guess collide rather than hide.
    // AI-native S6b: a standard type the product creates is marked by the frozen word-list rule (core/ai-sensitive-names.ts).
    // 030d6d8d: and placed in its category by the one rule (lib/leave-category.ts): Operational, by "replacement".
    .values({ tenantId, code: 'REPLACEMENT', name: REPLACEMENT_LEAVE_NAME, paid: true, counting: 'working_days',
      aiSensitive: seededLeaveTypeAiSensitive(REPLACEMENT_LEAVE_NAME, null),
      category: leaveCategoryFor({ role: null, name: REPLACEMENT_LEAVE_NAME }) })
    .onConflictDoNothing()
    .returning({ id: leaveType.id });
  if (created) return created.id;
  const again = await find(); // lost an insert race — re-read
  return again!;
}

// ─── policy ────────────────────────────────────────────────────────────────────────────────────────
export type ToilPolicyInput = {
  companyId: string;
  /** Whether the company uses Replacement Credit. cc6006e7: OMITTED = KEEP the stored value (a new row starts off). The
   *  configuration page never sends it: Start and Stop (core/replacement-credit-settings.ts) are their own actions, so
   *  an ordinary save can neither start nor stop a company. */
  enabled?: boolean;
  accrualBasis: ToilAccrualBasis;
  expiryDays: number;
  onExpiry: ToilExpiryAction;
  allowFirstScheduleEligible: boolean;
  // RL Control Engine (0113): opt-in (default false) — approving a rest-day/holiday attendance correction
  // auto-banks the RL credit (no manual roster election). Triggered ONLY by decideAttendanceCorrection.
  // cc6006e7: OMITTED = KEEP the stored value. The switch left the configuration page; a company that has it on keeps it.
  autoAccrueOnApproval?: boolean;
  // RL Control Engine (0113): opt-in (default false) — an accrual survives the year-end close sweep instead
  // of being expired. FROZEN onto each accrual at accrual time so a mid-year flip cannot change a banked
  // entitlement's fate.
  // 29246f3d revision 3: OMITTED = KEEP the stored value (a new row starts off). The switch left the configuration page and
  // no credit granted since then reads it: every one ends on its own expiry date (`bankToilCreditTx`).
  carryForwardAtYearEnd?: boolean;
  // ── 296fc027 · the Replacement Leave configuration page's four new settings ──────────────────────────
  //
  // ALL OPTIONAL, and that is a compatibility decision rather than a modelling one. `setToilPolicy` is a
  // FULL REPLACE (it always writes every column), and `ToilPolicyInput` is constructed literally by eight
  // test files and by the module-install path. Making these required would break every one of those call
  // sites into a compile error for no behavioural gain, and each has a default that reproduces today's
  // behaviour exactly — so an omitting caller gets the pre-296fc027 policy, which is what it meant.
  //
  // The form always posts all four, so the only callers that omit them are ones that genuinely do not
  // care. A caller that DOES omit them resets them to the defaults below; that is the documented meaning
  // of a full-replace upsert and matches how `enabled`/`onExpiry` already behave.
  /** 'days' (default, today's behaviour), 'months' (calendar-month addition) or 'fixed_date' (a day and a month). */
  expiryUnit?: ToilExpiryUnit;
  /** The count when the unit is 'months'. Ignored — but preserved — when the unit is 'days'. */
  expiryMonths?: number;
  /** cc6006e7 stage 3: the month (1 to 12) and the day of a 'fixed_date' rule; required then, and not kept with any other
   *  unit (the table allows them only together with it). */
  expiryFixedMonth?: number | null;
  expiryFixedDay?: number | null;
  /** 29246f3d stage 2: the date the period is counted from. Omitted ⇒ the stored basis is kept (a new row gets
   *  'approval_date', today's rule). */
  expiryBasis?: ToilExpiryBasis;
  /** Employee-submitted requests. OFF by default; enforced server-side, never only in the UI. */
  employeeRequestEnabled?: boolean;
  /** RECORDED ONLY — nothing validates against it and the page says so on screen. */
  replacementLeaveFrom?: ToilReplacementLeaveFrom;
  /** Who may submit, in the shape used before "Select Eligible Employees" (cc6006e7). null ⇒ everyone. OMITTED = KEEP
   *  the stored choice, whichever shape it has: the configuration page saves that choice through its own panel
   *  (core/replacement-credit-settings.ts). A caller that passes it replaces the choice, a newer one included. */
  requestEligibility?: ReplacementRequestEligibility | null;
  /** cc6006e7: the `version` the caller's screen was drawn from (`ToilPolicyView`). When it is no longer the stored one,
   *  someone else saved in between and nothing is written (`ToilPolicyStaleError`). Omitted ⇒ no check. */
  expectedVersion?: string;
  // ── r334 928f0454 · "Extended hours on working day" ────────────────────────────────────────────────
  //
  // ALL OPTIONAL, for the reason 296fc027 already recorded above: `setToilPolicy` is a FULL REPLACE and this
  // type is constructed literally by a dozen test files and by the module-install path. Every default below
  // reproduces the pre-r334 policy exactly, so an omitting caller gets the behaviour it meant — and because
  // the switch itself defaults to OFF, an omitting caller can never move money.
  /** Master switch. OFF ⇒ a workday election is refused with the pre-r334 message, byte for byte. */
  extendedHoursEnabled?: boolean;
  /** Counted minutes past shift end that earn 0.5 day (default 240 = 4h). */
  extendedHalfDayMinutes?: number;
  /** Counted minutes that earn 1.0 day, which is the per-day cap (default 480 = 8h). */
  extendedFullDayMinutes?: number;
  /** Unpaid break taken AFTER shift end, deducted before the tiers are tested (default 0 ⇒ no-op). */
  extendedBreakMinutes?: number;
  /** The first N minutes past shift end do not count at all (default 0 ⇒ no-op). */
  extendedGraceMinutes?: number;
};

type ToilPolicyRow = typeof toilPolicy.$inferSelect;

/** cc6006e7: the settings changed after the caller's screen was drawn. Nothing was written, in any company. */
export class ToilPolicyStaleError extends Error {
  /** `companies`: by name, the ones somebody else saved in between, when several were being saved together. */
  constructor(readonly companies: readonly string[] = []) {
    super(`${companies.length ? `The settings of ${companies.join(', ')}` : 'These settings'} were changed after you opened this page, so nothing was saved. Reload the page and make your change again.`);
    this.name = 'ToilPolicyStaleError';
  }
}

/** The settings of one company as an event records them: every column an administrator can change, nothing derived. */
function policySettingsOf(r: ToilPolicyRow) {
  return {
    enabled: r.enabled,
    accrualBasis: r.accrualBasis,
    expiryUnit: r.expiryUnit,
    expiryDays: r.expiryDays,
    expiryMonths: r.expiryMonths,
    expiryFixedMonth: r.expiryFixedMonth,
    expiryFixedDay: r.expiryFixedDay,
    expiryBasis: r.expiryBasis,
    onExpiry: r.onExpiry,
    carryForwardAtYearEnd: r.carryForwardAtYearEnd,
    employeeRequestEnabled: r.employeeRequestEnabled,
    allowFirstScheduleEligible: r.allowFirstScheduleEligible,
    autoAccrueOnApproval: r.autoAccrueOnApproval,
    extendedHoursEnabled: r.extendedHoursEnabled,
    extendedHalfDayMinutes: r.extendedHalfDayMinutes,
    extendedFullDayMinutes: r.extendedFullDayMinutes,
    extendedBreakMinutes: r.extendedBreakMinutes,
    extendedGraceMinutes: r.extendedGraceMinutes,
    replacementLeaveFrom: r.replacementLeaveFrom,
    requestEligibility: r.requestEligibility ?? null,
  };
}

/**
 * cc6006e7: WHICH SETTINGS A SCREEN WAS DRAWN FROM, as a digest of the values the page's Save writes plus `enabled` (a
 * company stopped meanwhile is a changed page). A digest rather than a counter, because three writers exist and one
 * (module activation) is not a save. The employee selection has its own version: its panel saves separately.
 * `carryForwardAtYearEnd` left the page and stays in the digest: taking it out would refuse the first save of every page
 * opened before the change.
 */
function toilPolicyVersion(r: ToilPolicyRow | undefined): string {
  if (!r) return 'none';
  const v = policySettingsOf(r);
  return createHash('sha256')
    .update(JSON.stringify([
      v.enabled, v.accrualBasis, v.expiryUnit, v.expiryDays, v.expiryMonths, v.expiryBasis, v.onExpiry, v.carryForwardAtYearEnd,
      v.employeeRequestEnabled, v.allowFirstScheduleEligible, v.extendedHoursEnabled, v.extendedHalfDayMinutes,
      v.extendedFullDayMinutes, v.extendedBreakMinutes, v.extendedGraceMinutes, v.expiryFixedMonth, v.expiryFixedDay,
    ]))
    .digest('hex');
}

/**
 * Upsert one company's TOIL policy (admin-gated by RLS). Enabling ensures the REPLACEMENT leave type.
 *
 * ENTITLEMENT-GATED as of ADR-0077 slice 3 (review r2). This was the one exported TOIL entry point with
 * no `toil` check — `accrueToil` and `maybeAutoAccrueOnApprovalTx` had one, this did not — so a tenant
 * with no `toil` row could still tick "enabled", choose an accrual basis, set the expiry action and
 * allow First-Schedule staff, and have all of it written and audited. No capability leaked (both accrual
 * paths still refuse), but the customer was configuring a module they had not bought, and every field
 * here is FROZEN onto each accrual at accrual time — so the settings would take effect verbatim the
 * moment the module was later purchased.
 *
 * NOT covered by the D3 wind-down argument, which is deliberately narrow. Ungating `runToilExpiry` and
 * `closeReplacementLeaveYear` was about SETTLING a debt already incurred: an eligible employee's banked
 * days must convert to pay and may never lapse, and both sweeps read the per-accrual `expiryAction` /
 * `carryForwardAtYearEnd` frozen at accrual, not this policy. Winding down needs the ledger and the two
 * sweeps; it does not need to re-tune FUTURE accrual, which is precisely what the entitlement governs.
 *
 * ── 1cf5b37c (2026-08-05) — THE ENTITLEMENT GATE ABOVE WAS REMOVED FROM THIS WRITER, DELIBERATELY ────
 *
 * Everything the paragraphs above say is still true, so read this before putting it back.
 *
 * The reporter's complaint was that Leave Config → Replacement Leave looks like an unfinished
 * placeholder: every control disabled, no Save. It is not a placeholder — it is a complete editor that
 * the `toil` entitlement renders read-only, and `toil` is not in `tenant_module` for the tenant
 * (verified on production 2026-08-05; `toil_policy` also holds ZERO rows). The approved plan's
 * instruction is to let the new Leave Config screen become editable WITHOUT switching `toil` on, because
 * that same flag also lights up the legacy app/admin/toil page the reporter told us to leave alone.
 *
 * WHAT THIS DOES NOT DO, and it is the reason the change is safe: it does not let anybody accrue
 * anything. Saving a policy here writes CONFIGURATION and nothing else. Every path that can actually
 * bank a day still checks the entitlement on its own —
 *   • `accrueToil` (:757) throws ToilDisabledError when the module is off;
 *   • `maybeAutoAccrueOnApprovalTx` (:838) returns false before it reads the policy at all;
 *   • the employee request path is gated the same way.
 * So a tenant without `toil` can now describe how replacement leave WOULD work and cannot cause a single
 * accrual, and the two settlement sweeps are untouched in both states. That is exactly the constraint the
 * plan sets: the new screen's gate must not change sweep behaviour.
 *
 * THE ORIGINAL CONCERN SURVIVES IN ONE RESPECT and is now the customer's to hold rather than the code's:
 * these fields are FROZEN onto each accrual at accrual time, so a policy configured today takes effect
 * verbatim the day `toil` is purchased. The screen says so on its face. That was a commercial argument
 * for the gate, not a data-integrity one, and the owner has approved letting the customer configure ahead
 * of purchase. `assertAdminCtx` still applies, so this is admin-only, never employee-reachable.
 */
export async function setToilPolicy(ctx: SessionContext, p: ToilPolicyInput): Promise<ToilPolicyWritten> {
  p = { ...p, requestEligibility: p.requestEligibility == null ? p.requestEligibility : structuredClone(p.requestEligibility) };
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  // Own message — the default one talks about running the sweeps, which is not what this refuses.
  if (!isAdminCtx(ctx))
    throw new ToilSweepForbiddenError('Only an HR administrator may change the replacement-leave settings.');
  // ── 3fb1a611 (r299) — THE ENTITLEMENT GATE IS BACK, and 1cf5b37c's paragraph above is superseded ──────
  // 1cf5b37c ungated this writer so a tenant without the add-on could configure ahead of purchase. r281
  // (8a494721) found the cost of that: the reporter spent days in August filling in a form that could never
  // take effect, and the Company Rules section was gated away. With the rules now living on the Leave Credit
  // screen's Rules tab (Leave > Settings > Replacement Credit Configuration since 75bdb706) — itself gated on `toil` — an ungated writer would be the one door left open behind
  // a closed screen: a direct action POST could still write configuration for a module the tenant has not
  // bought. The approved plan (3fb1a611 rev 3, gap 6) puts the check back. Saved rows are untouched: the
  // eligibility entered in August is still there for the Rules tab to show once the module is on.
  assertModuleEnabled(ctx, 'toil');
  checkedToilPolicy(p);
  return withTenant(ctx, async (tx) => {
    const stored = await lockedToilPoliciesTx(tx, ctx, [p.companyId]);
    if (p.expectedVersion !== undefined && staleToilPolicies(stored, [{ companyId: p.companyId, version: p.expectedVersion }]).length) throw new ToilPolicyStaleError();
    return (await writeToilPoliciesTx(tx, ctx, stored, [p]))[0];
  });
}

/** The settings rows of some companies, by company. A company that never had settings has none. */
export type StoredToilPolicies = ReadonlyMap<string, ToilPolicyRow>;

/**
 * THE ROWS A SAVE REPLACES: read in one statement under the two configuration locks every writer of this table takes, each
 * taken once whatever the number of companies.
 */
export async function lockedToilPoliciesTx(tx: Tx, ctx: SessionContext, companyIds: readonly string[]): Promise<StoredToilPolicies> {
  await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
  await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
  const rows = await tx.select().from(toilPolicy).where(inArray(toilPolicy.companyId, [...companyIds]));
  return new Map(rows.map((r) => [r.companyId, r]));
}

/** The companies whose settings are no longer the ones the caller's screen was drawn from. */
export const staleToilPolicies = (stored: StoredToilPolicies, drawn: readonly { companyId: string; version: string }[]): string[] =>
  drawn.filter((d) => d.version !== toilPolicyVersion(stored.get(d.companyId))).map((d) => d.companyId);

/** One settings row as it was written. `version` is what the next save of the same screen sends back. */
export type ToilPolicyWritten = { id: string; companyId: string; version: string; premiumEquivalentWarning: string | undefined };

/** Every value of one company's settings, checked. Throws the refusal in words; returns what the row will hold. */
function checkedToilPolicy(p: ToilPolicyInput) {
  if (!Number.isInteger(p.expiryDays) || p.expiryDays < 1 || p.expiryDays > 730)
    throw new Error('Expiry days must be a whole number between 1 and 730.');
  // 296fc027: the months count gets its OWN bound rather than sharing the days one. 24 months is the same
  // horizon 730 days expresses; validating it against 1..730 would have accepted "500 months".
  const expiryMonths = p.expiryMonths ?? 3;
  if (!Number.isInteger(expiryMonths) || expiryMonths < 1 || expiryMonths > 24)
    throw new Error('Expiry months must be a whole number between 1 and 24.');
  const expiryUnit = p.expiryUnit ?? 'days';
  if (!TOIL_EXPIRY_UNITS.includes(expiryUnit))
    throw new Error('Choose how a credit expires: days, months or a fixed calendar date.');
  // cc6006e7 stage 3: a real day of a real month, 29 February included. With any other unit the two are cleared, so one
  // settings row never holds a date that is not in use (migration 10590's CHECK holds the same).
  const fixedDate = expiryUnit === 'fixed_date';
  if (fixedDate && !isRealMonthDay(p.expiryFixedMonth, p.expiryFixedDay))
    throw new Error('Choose a real day and month for the fixed expiry date, such as 31 December.');
  const expiryFixed = { expiryFixedMonth: fixedDate ? p.expiryFixedMonth! : null, expiryFixedDay: fixedDate ? p.expiryFixedDay! : null };
  if (p.expiryBasis !== undefined && !TOIL_EXPIRY_BASES.includes(p.expiryBasis))
    throw new Error('Choose an expiry date basis: Approval Date, Overtime Date or Submitted Date.');
  // ── r334 928f0454 · the extended-hours thresholds, VALIDATED HERE because this is the only writer ────
  //
  // Bounded at one calendar day (1440) rather than at an OT-hours ceiling: the figure being described is a
  // clock span past a shift end, and a cross-midnight shift makes anything up to a full day representable.
  const extendedHalfDayMinutes = p.extendedHalfDayMinutes ?? 240;
  const extendedFullDayMinutes = p.extendedFullDayMinutes ?? 480;
  const extendedBreakMinutes = p.extendedBreakMinutes ?? 0;
  const extendedGraceMinutes = p.extendedGraceMinutes ?? 0;
  if (!Number.isInteger(extendedHalfDayMinutes) || extendedHalfDayMinutes < 1 || extendedHalfDayMinutes > 1440)
    throw new Error('Half a day must need from 0.02 to 24 hours.');
  if (!Number.isInteger(extendedFullDayMinutes) || extendedFullDayMinutes < 1 || extendedFullDayMinutes > 1440)
    throw new Error('A full day must need from 0.02 to 24 hours.');
  // NOT a tidy-up: with full <= half the 0.5-day tier is UNREACHABLE — every qualifying day would jump
  // straight to a full day, silently doubling the credit (and so the overtime pay it suppresses) against
  // what the administrator typed. Refused rather than normalised, because there is no way to guess which of
  // the two numbers they meant.
  if (extendedFullDayMinutes <= extendedHalfDayMinutes)
    throw new Error('A full day must need more hours than half a day, or no day could ever earn half a day.');
  if (!Number.isInteger(extendedBreakMinutes) || extendedBreakMinutes < 0 || extendedBreakMinutes > 1440)
    throw new Error('The break must be from 0 to 24 hours.');
  if (!Number.isInteger(extendedGraceMinutes) || extendedGraceMinutes < 0 || extendedGraceMinutes > 1440)
    throw new Error('The grace period must be from 0 to 24 hours.');
  return {
    expiryMonths,
    expiryUnit,
    ...expiryFixed,
    extendedHalfDayMinutes,
    extendedFullDayMinutes,
    extendedBreakMinutes,
    extendedGraceMinutes,
  };
}

/**
 * THE ONE WRITER of `toil_policy`'s settings, for one company or for many (29246f3d stage 2), in the transaction that holds
 * `stored` locked (`lockedToilPoliciesTx`): all of them are saved, or none. One statement writes every row and one appends an
 * event per company, old values beside new, so the cost does not grow with the companies. No company may be named twice.
 *
 * The caller has asked who may do this and compared the versions: `setToilPolicy` above, and
 * core/replacement-credit-settings.ts for the page.
 */
export async function writeToilPoliciesTx(tx: Tx, ctx: SessionContext, stored: StoredToilPolicies, inputs: readonly ToilPolicyInput[]): Promise<ToilPolicyWritten[]> {
  const writes = inputs.map((p) => {
    const before = stored.get(p.companyId);
    return {
      p,
      before,
      row: {
        tenantId: ctx.tenantId,
        companyId: p.companyId,
        ...checkedToilPolicy(p),
        accrualBasis: p.accrualBasis,
        expiryDays: p.expiryDays,
        onExpiry: p.onExpiry,
        allowFirstScheduleEligible: p.allowFirstScheduleEligible,
        // `?? false` on the switches is what makes a caller that predates them write the policy it meant.
        employeeRequestEnabled: p.employeeRequestEnabled ?? false,
        extendedHoursEnabled: p.extendedHoursEnabled ?? false,
        // KEPT WHEN OMITTED: settings the page does not hold (cc6006e7, 29246f3d), a basis an older caller does not know
        // (29246f3d stage 2) and "Replacement leave from", which nothing shows any more (3fb1a611). A new row starts with
        // the three switches off, Approval Date and the column default.
        enabled: p.enabled ?? before?.enabled ?? false,
        autoAccrueOnApproval: p.autoAccrueOnApproval ?? before?.autoAccrueOnApproval ?? false,
        carryForwardAtYearEnd: p.carryForwardAtYearEnd ?? before?.carryForwardAtYearEnd ?? false,
        expiryBasis: p.expiryBasis ?? before?.expiryBasis ?? 'approval_date',
        replacementLeaveFrom: p.replacementLeaveFrom ?? before?.replacementLeaveFrom ?? 'overtime',
        // cc6006e7: a choice passed here is the older shape, so it replaces a newer one; one left out changes nothing. Cleaned,
        // so the column holds one representation of "no restriction" (NULL) and never a list of empty lists.
        ...(p.requestEligibility === undefined
          ? { requestEligibility: before?.requestEligibility ?? null, requestSelectionMode: before?.requestSelectionMode ?? null, requestCriteria: before?.requestCriteria ?? null }
          : { requestEligibility: cleanReplacementEligibility(p.requestEligibility), requestSelectionMode: null, requestCriteria: null }),
      },
    };
  });
  if (writes.length === 0) return [];
  // The update set is built from the row itself: a column that is inserted and not updated is dropped on every save after the
  // first, the mistake 0113, 296fc027 and r334 each warned about here. Every value above is already the stored one where the
  // caller left it out.
  const written = await tx
    .insert(toilPolicy)
    .values(writes.map((w) => w.row))
    .onConflictDoUpdate({
      target: toilPolicy.companyId,
      set: Object.fromEntries(
        Object.keys(writes[0].row)
          .filter((name) => name !== 'tenantId' && name !== 'companyId')
          .map((name) => [name, sql`excluded.${sql.identifier(toilPolicy[name as keyof (typeof writes)[number]['row']].name)}`]),
      ),
    })
    .returning();
  const after = new Map(written.map((r) => [r.companyId, r]));
  if (writes.some((w) => w.row.enabled)) await ensureReplacementLeaveType(tx, ctx.tenantId);
  const saved = writes.map(({ p, before, row: values }) => {
    const { expectedVersion: _sent, ...settings } = p;
    // Phase-B #14: premium_equivalent banking combined with allowing First-Schedule staff can over/under-bank
    // vs the exact s.60(3) split-rule cash — surface a warning at policy save so the risk is visible (the
    // convert-to-pay path still reconciles to the exact statutory entitlement; this flags the banking choice).
    const premiumEquivalentWarning =
      p.accrualBasis === 'premium_equivalent' && p.allowFirstScheduleEligible ? PREMIUM_EQUIVALENT_FS_WARNING : undefined;
    const row = after.get(values.companyId)!;
    return {
      result: { id: row.id, companyId: row.companyId, version: toilPolicyVersion(row), premiumEquivalentWarning },
      event: {
        tenantId: ctx.tenantId,
        aggregateType: 'toil-policy',
        aggregateId: row.id,
        eventType: 'toil-policy.updated',
        actor: actorOf(ctx),
        // cc6006e7: the values before this save beside the new ones, for Change history. null = the company had no settings
        // row. Events written before this change carry the new values only.
        payload: {
          ...settings,
          expiryFixedMonth: values.expiryFixedMonth,
          expiryFixedDay: values.expiryFixedDay,
          enabled: values.enabled,
          autoAccrueOnApproval: values.autoAccrueOnApproval,
          carryForwardAtYearEnd: values.carryForwardAtYearEnd,
          previous: before ? policySettingsOf(before) : null,
          ...(premiumEquivalentWarning ? { premiumEquivalentWarning: true } : {}),
        },
      },
    };
  });
  await appendEvents(tx, saved.map((x) => x.event));
  return saved.map((x) => x.result);
}

/**
 * The READ shape. 296fc027 makes the five new settings REQUIRED here even though they are optional on the
 * write shape, and the asymmetry is deliberate: a caller writing a policy may legitimately not care about
 * a setting, but a caller RENDERING one must be handed a concrete value rather than an `undefined` it
 * would have to re-default (and would eventually re-default differently from `POLICY_DEFAULTS`).
 */
export type ToilPolicyView = Omit<
  ToilPolicyInput,
  | 'enabled'
  | 'autoAccrueOnApproval'
  | 'carryForwardAtYearEnd'
  | 'expectedVersion'
  | 'expiryUnit'
  | 'expiryMonths'
  | 'expiryFixedMonth'
  | 'expiryFixedDay'
  | 'expiryBasis'
  | 'employeeRequestEnabled'
  | 'replacementLeaveFrom'
  | 'requestEligibility'
  | 'extendedHoursEnabled'
  | 'extendedHalfDayMinutes'
  | 'extendedFullDayMinutes'
  | 'extendedBreakMinutes'
  | 'extendedGraceMinutes'
> & {
  isDefault: boolean;
  /** cc6006e7: what to send back as `expectedVersion`. */
  version: string;
  enabled: boolean;
  autoAccrueOnApproval: boolean;
  carryForwardAtYearEnd: boolean;
  expiryUnit: ToilExpiryUnit;
  expiryMonths: number;
  /** Null unless the unit is 'fixed_date'. */
  expiryFixedMonth: number | null;
  expiryFixedDay: number | null;
  expiryBasis: ToilExpiryBasis;
  employeeRequestEnabled: boolean;
  replacementLeaveFrom: ToilReplacementLeaveFrom;
  requestEligibility: ReplacementRequestEligibility | null;
  // r334 — RESOLVED, never optional, for the same reason as the five above: the Rules tab renders a control
  // per field and an `undefined` default would make the checkbox and the numbers disagree with what a save
  // would write.
  extendedHoursEnabled: boolean;
  extendedHalfDayMinutes: number;
  extendedFullDayMinutes: number;
  extendedBreakMinutes: number;
  extendedGraceMinutes: number;
};
const POLICY_DEFAULTS = {
  enabled: false,
  accrualBasis: 'hours_worked' as ToilAccrualBasis,
  expiryDays: 90,
  onExpiry: 'convert_to_pay' as ToilExpiryAction,
  allowFirstScheduleEligible: false,
  autoAccrueOnApproval: false,
  carryForwardAtYearEnd: false,
  // 296fc027 — these MUST match the column defaults in migration 0380, or a company with no saved policy
  // would render one thing and save another.
  expiryUnit: 'days' as ToilExpiryUnit,
  expiryMonths: 3,
  expiryFixedMonth: null as number | null,
  expiryFixedDay: null as number | null,
  // 29246f3d stage 2 — MUST match the column default in migration 10310.
  expiryBasis: 'approval_date' as ToilExpiryBasis,
  employeeRequestEnabled: false,
  replacementLeaveFrom: 'overtime' as ToilReplacementLeaveFrom,
  requestEligibility: null as ReplacementRequestEligibility | null,
  // r334 — these MUST match the column defaults in migration 0486, or a company with no saved policy would
  // render one thing and save another. OFF is what keeps an unconfigured company's payslips unchanged.
  extendedHoursEnabled: false,
  extendedHalfDayMinutes: 240,
  extendedFullDayMinutes: 480,
  extendedBreakMinutes: 0,
  extendedGraceMinutes: 0,
};

/** Each requested company's TOIL policy, falling back to the (disabled) defaults where none is saved. */
export function listToilPolicies(ctx: SessionContext, companyIds: string[]): Promise<ToilPolicyView[]> {
  return withTenant(ctx, async (tx) => {
    if (companyIds.length === 0) return [];
    const rows = await tx.select().from(toilPolicy);
    const byCompany = new Map(rows.map((r) => [r.companyId, r]));
    return companyIds.map((companyId) => {
      const r = byCompany.get(companyId);
      return r
        ? {
            companyId,
            enabled: r.enabled,
            accrualBasis: r.accrualBasis,
            expiryDays: r.expiryDays,
            onExpiry: r.onExpiry,
            allowFirstScheduleEligible: r.allowFirstScheduleEligible,
            autoAccrueOnApproval: r.autoAccrueOnApproval,
            carryForwardAtYearEnd: r.carryForwardAtYearEnd,
            expiryUnit: r.expiryUnit,
            expiryMonths: r.expiryMonths,
            expiryFixedMonth: r.expiryFixedMonth,
            expiryFixedDay: r.expiryFixedDay,
            expiryBasis: r.expiryBasis,
            employeeRequestEnabled: r.employeeRequestEnabled,
            replacementLeaveFrom: r.replacementLeaveFrom,
            requestEligibility: r.requestEligibility ?? null,
            // r334 · the extended-hours block, straight off the row.
            extendedHoursEnabled: r.extendedHoursEnabled,
            extendedHalfDayMinutes: r.extendedHalfDayMinutes,
            extendedFullDayMinutes: r.extendedFullDayMinutes,
            extendedBreakMinutes: r.extendedBreakMinutes,
            extendedGraceMinutes: r.extendedGraceMinutes,
            isDefault: false,
            version: toilPolicyVersion(r),
          }
        : { companyId, ...POLICY_DEFAULTS, isDefault: true, version: toilPolicyVersion(undefined) };
    });
  });
}

// ─── accrual ───────────────────────────────────────────────────────────────────────────────────────
export type AccrueToilResult = {
  accrualId: string;
  daysCredited: number;
  expiresOn: string;
  /** true ⇒ a First-Schedule-eligible employee: unused TOIL must convert to pay on expiry (floor protection). */
  forcedConvertOnExpiry: boolean;
  complianceWarning?: string;
  /** Phase-B #14: set when premium_equivalent banking is used for a First-Schedule employee — the banked
   *  credit may not reproduce the exact s.60(3)/s.60D(3) statutory cash (over/under-banks vs the split-rule). */
  premiumEquivalentWarning?: string;
};

// Phase-B #14: the premium_equivalent basis uplifts the banked time by the day-type OT multiplier, which does
// NOT reproduce the EA s.60(3) ½/1-day split-rule cash. For a First-Schedule employee the banked credit can
// therefore diverge from the exact statutory entitlement — surface this so the risk is visible (the
// convert-to-pay path still reconciles to the exact statutory cash; this warns at the banking decision).
const PREMIUM_EQUIVALENT_FS_WARNING =
  'Premium-equivalent banking uplifts time by the day-type multiplier and may not reproduce the exact statutory cash (EA s.60(3)/s.60D(3)) for this First-Schedule employee. Unused credit converts to pay at the exact statutory entitlement on expiry.';

// RL Control Engine (0113): only work on a Rest Day or Public Holiday is eligible for replacement leave.
// A plain workday's OT is cash-only (PREMIUM_MULT carries a 'workday' key for the multiplier, but banking a
// workday is not permitted). This is the "only RL for Rest Day/PH; block if no eligible attendance" rule.
//
// ── r334 928f0454 · DO NOT ADD 'workday' TO THIS SET, and the reason is not stylistic ────────────────────
//
// r334 lets extended hours on an ordinary working day earn a credit, and it is implemented as a SEPARATE,
// TIERED path gated on `toil_policy.extended_hours_enabled` (default OFF) rather than by widening the
// membership here. Widening the set would have changed FOUR things at once and only one of them was asked
// for: this set is the eligibility rule for the roster election AND the attendance auto-accrual AND — as
// the day-type that gets stamped onto the accrual — the input to the expiry sweep's exact-statutory-cash
// valuation (`convertAmountFor`). A 'workday' member would have priced an extended-hours credit through
// `overtimePay({ dayType: 'workday', minutes: otMinutes })`, i.e. at 1.5x the FULL measured minutes, while
// the credit actually banked is a tier ROUNDED DOWN from those minutes — the same over-valuation r299's
// fix pass found and closed with `dayType: null` (see `accrueSelfDeclaredToilTx`). It would also have
// applied `PREMIUM_MULT.workday = 1.5` to the credit under the `premium_equivalent` basis, contradicting
// the reporter's "1.0 day (cap per day)".
//
// So this set keeps meaning exactly what it has always meant — "which day types accrue from measured OT
// through the basis" — and the tiers below own the workday answer instead. The set is UPDATED, not
// loosened: the `has()` calls that guard it now sit behind an explicit `extendedWorkdayCreditTx` fork that
// reproduces this refusal byte for byte whenever the company switch is off.
const RL_ELIGIBLE_DAY_TYPES: ReadonlySet<'rest_day' | 'holiday'> = new Set(['rest_day', 'holiday']);

/** The pre-r334 refusal, as one string, so the roster path and its test cannot drift apart. */
const WORKDAY_CASH_ONLY_MESSAGE = 'Replacement leave can only be banked for work on a rest day or public holiday.';

/**
 * r336 cbfa8b0b · THE TWO SECTION REFUSALS OF THE LEAVE CREDIT REQUEST SCREEN, as exact strings.
 *
 * The screen holds both kinds of claim in one modal, so the only useful thing to tell someone who filed a
 * date in the wrong section is WHICH SECTION IT BELONGS IN. These are the reporter's own words for that,
 * and they are constants for the reason `WORKDAY_CASH_ONLY_MESSAGE` is: the submit-time refusal, the
 * approval-time refusal and the test that pins them read one string.
 *
 * DELIBERATELY NOT `ToilOrdinaryWorkingDayError`'s message. That error is r299's and it says something
 * different and still true for the paths that have no Section B at all ("only a rest day, off day or public
 * holiday can earn a Leave Credit"); rewording it would have changed what the HR grant screen and the
 * roster path say in order to fix a sentence on a screen neither of them draws. It is untouched.
 */
export const SECTION_A_WORKING_DAY_MESSAGE = 'This date is a working day. Use Extended ordinary-day work instead.';
export const SECTION_B_NON_WORKING_DAY_MESSAGE = 'This date is not a working day. Use Non-working-day work instead.';

/** r336 · a Section A line whose date the roster resolves as an ordinary working day. Carries the dates so
 *  the screen can mark the offending rows rather than the whole form. */
export class LeaveCreditSectionMismatchError extends ToilNotEligibleError {
  readonly dates: string[];
  readonly section: 'A' | 'B';
  constructor(section: 'A' | 'B', dates: string[]) {
    super(section === 'A' ? SECTION_A_WORKING_DAY_MESSAGE : SECTION_B_NON_WORKING_DAY_MESSAGE);
    this.name = 'LeaveCreditSectionMismatchError';
    this.section = section;
    this.dates = dates;
  }
}

/** r334 · the five policy fields the extended-hours arithmetic reads, and nothing else. */
export type ExtendedHoursPolicy = {
  extendedHoursEnabled: boolean;
  extendedHalfDayMinutes: number;
  extendedFullDayMinutes: number;
  extendedBreakMinutes: number;
  extendedGraceMinutes: number;
};

/**
 * r334 928f0454 · EXTENDED HOURS PAST THE SCHEDULED SHIFT END, FROM THE FIGURE THAT ALREADY OWNS THEM.
 *
 * ⚠️ THIS FUNCTION DELIBERATELY DOES NOT MEASURE ANYTHING. The reporter defines extended hours as
 * "actual clock-out − scheduled shift end (after Recompute Attendance adjustments)", and that figure
 * ALREADY EXISTS and is already stored: `attendance.ot_minutes` on a workday with a resolved shift is
 * literally `max(0, outAbs − max(inAbs, endAbs))` — see core/attendance.ts's `window` OT basis, whose own
 * comment says "workday OT is the time worked BEYOND the shift's time-out". Recomputing it here from raw
 * punch times would put a SECOND owner on one business fact, and the two would diverge the first time a
 * shift's OT rule, its rounding band, its daily cap or a cross-midnight anchor moved — while payroll kept
 * paying the first one. So the ONE input is `otMinutes`, and everything below is an ADJUSTMENT to it.
 *
 * THE ONE ADJUSTMENT THAT IS NOT A POLICY SETTING is early clock-in. The reporter is explicit that arriving
 * before shift start must contribute nothing, and on the `window` basis it already contributes nothing —
 * that basis counts only minutes past the END. But a company whose attendance rule sets `applyToEarlyOt`
 * has its PRE-SHIFT minutes folded INTO `ot_minutes` (core/attendance.ts, "the rule's opt-in folds them in
 * HERE"), and for such a company `ot_minutes` is no longer purely post-shift-end time. The engine records
 * exactly what it folded (`calc_trace.overtime.earlyMinutes` / `earlyIncluded`), so this takes it back out
 * rather than re-deriving the day. A trace that is absent, of another version, or from a non-`window` basis
 * reports `earlyIncluded: false` and nothing is subtracted, which is the pre-r334 arithmetic.
 */
export function extendedMinutesAfterShiftEnd(p: { otMinutes: number | null; calcTrace: unknown }): number {
  const ot = Math.max(0, p.otMinutes ?? 0);
  const trace: AttendanceTraceV1 | null = isAttendanceTrace(p.calcTrace) ? p.calcTrace : null;
  const folded = trace?.overtime?.earlyIncluded === true ? Math.max(0, trace.overtime.earlyMinutes) : 0;
  return Math.max(0, ot - folded);
}

// r336 cbfa8b0b — `extendedHoursCreditDays` and `eligibleExtendedMinutes` MOVED to lib/extended-hours.ts,
// unchanged, and are re-exported here so every existing importer of this module is unaffected. The move is
// not cosmetic: Section B of the Leave Credit request shows the employee the eligible minutes and the credit
// as they type, so the arithmetic has to run in the browser too, and this file is server-only (db/client).
// A second copy in the component would have been the alternative, and two implementations of "240 minutes is
// half a day, rounded down, capped at one" agree only until a company changes a threshold. See that file.
import { attendanceClaimWindow, extendedHoursCreditDays, leaveCreditWindowCredit } from '../lib/extended-hours';
import { actorDisplayNameSql, actorDisplayNamesTx } from './actor-display-names';
import { CREDIT_EMPLOYEES, inCreditScope } from './replacement-credit-scope';
// r406 — `leaveCreditWindowCredit` joins the re-export: the one Leave Credit row window → days step.
export { eligibleExtendedMinutes, extendedHoursCreditDays, leaveCreditWindowCredit } from '../lib/extended-hours';

/** r336 · the extended-hours policy a company has, with r334's defaults for a company that has no row. */
export async function extendedHoursPolicyForCompanyTx(tx: Tx, companyId: string): Promise<ExtendedHoursPolicy> {
  const [row] = await tx.select().from(toilPolicy).where(eq(toilPolicy.companyId, companyId)).limit(1);
  return {
    extendedHoursEnabled: row?.extendedHoursEnabled ?? false,
    extendedHalfDayMinutes: row?.extendedHalfDayMinutes ?? 240,
    extendedFullDayMinutes: row?.extendedFullDayMinutes ?? 480,
    extendedBreakMinutes: row?.extendedBreakMinutes ?? 0,
    extendedGraceMinutes: row?.extendedGraceMinutes ?? 0,
  };
}

/**
 * RL Control Engine (0113) · shared accrual executor (runs inside an open tx). Reads the day's `otMinutes`,
 * `dayType` and the company policy, applies the eligibility gates (no-attendance / no-OT / non-rest/PH day),
 * writes a `toil_accrual` row + a signed `leave_ledger` credit, freezes `expiryAction` and
 * `carryForwardAtYearEnd`, and appends `toil.accrued`. The OT-pay prefill excludes this day thereafter.
 *
 * `requireDecideAuth` controls the authorisation model:
 *  - true (manual election from the roster): runs `assertCanDecide` — manager/admin authority, self-grant ban.
 *  - false (auto path from an APPROVED attendance correction): does NOT run `assertCanDecide`. Authority is
 *    already established by the correction approver who passed `assertCanDecide` inside
 *    `decideAttendanceCorrection`; re-checking on the SYSTEM-less ctx would hard-throw on the manager.
 */
export async function accrueToilTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    employmentId: string;
    workedDate: string;
    requireDecideAuth: boolean;
    viaAutoApproval?: boolean;
    /** Phase-B #14: explicit per-election consent to substitute TOIL for the statutory cash OT premium. Only
     *  meaningful for a First-Schedule-eligible (≤ ceiling) employee — required (with the company toggle) before
     *  such an accrual is permitted; moot for > ceiling staff. */
    firstScheduleConsent?: boolean;
    /** 00307068: the approval instant, INJECTED — the date the expiry period is now counted from. Omitted ⇒
     *  now, which is what both production paths pass (reaching this function IS the approval). Present only
     *  so the suite can assert an expiry date rather than recompute one, the same convention `runToilExpiry`
     *  and `closeReplacementLeaveYear` already follow with `today` / `asOf`. */
    approvedOn?: Date;
    /** 00307068: the date the employee ASKED for this credit (YYYY-MM-DD). Supplied by the auto path from
     *  the attendance correction being approved — the only caller that has a real request to point at.
     *  Omitted ⇒ the worked date, which is the honest answer for a manager's roster election. */
    requestedOn?: string;
  },
): Promise<AccrueToilResult> {
  if (p.requireDecideAuth) await assertCanDecide(tx, ctx, p.employmentId, 'time off in lieu');

  const dated=await provenDatedToilQualificationTx(tx,ctx,{employmentId:p.employmentId,date:p.workedDate,mixedOnly:true});
  if(dated){
    const [entity]=await tx.select({country:company.country}).from(company).where(eq(company.id,dated.companyId)).limit(1);
    if(!entity)throw new ToilNotEligibleError('The proven source employer is unavailable.');
    return bankToilCreditTx(tx,ctx,{employmentId:p.employmentId,workedDate:p.workedDate,companyId:dated.companyId,country:entity.country,
      dayType:null,workedDayKind:null,otMinutes:dated.minutes,datedPolicyElection:'roster',approvedOn:p.approvedOn,requestedOn:p.requestedOn,
      firstScheduleConsent:p.firstScheduleConsent,viaAutoApproval:p.viaAutoApproval,source:p.viaAutoApproval?'auto_approval':'roster'});
  }

  const formula=await provenToilDurationTx(tx,ctx,p.employmentId,p.workedDate);

  // 1 · the worked day + its company/country (one attendance row per employee per day).
  const [att] = await tx
    .select({
      otMinutes: attendance.otMinutes,
      dayType: attendance.dayType,
      companyId: employment.companyId,
      country: company.country,
      // r334: the engine's own working, so the extended-hours path can take back any PRE-SHIFT minutes the
      // company's attendance rule folded into ot_minutes instead of re-deriving the day. See
      // `extendedMinutesAfterShiftEnd`.
      calcTrace: attendance.calcTrace,
    })
    .from(attendance)
    .innerJoin(employment, eq(employment.id, attendance.employmentId))
    .innerJoin(company, eq(company.id, employment.companyId))
    .where(and(eq(attendance.employmentId, p.employmentId), eq(attendance.attendanceDate, p.workedDate)))
    .limit(1);
  // "block if no eligible attendance": no approved attendance row, or no OT recorded ⇒ nothing to bank.
  if (!att || !att.dayType || (formula.kind==='formula'?formula.minutes:(att.otMinutes ?? 0)) <= 0) throw new ToilNoOvertimeError();
  if(formula.kind==='formula'){att.companyId=formula.companyId;att.country=formula.country;}
  const otMinutes = formula.kind==='formula'?formula.minutes:att.otMinutes ?? 0;
  const dayType = att.dayType;

  // 1b · "only RL for Rest Day/PH": a plain workday's OT is cash-only, never banked — UNLESS the company
  // has switched r334's extended-hours path on. Read the comment above RL_ELIGIBLE_DAY_TYPES before
  // touching either branch: the set is not widened, a second path is opened beside it.
  if (!RL_ELIGIBLE_DAY_TYPES.has(dayType as 'rest_day' | 'holiday')) {
    return extendedWorkdayCreditTx(tx, ctx, {
      employmentId: p.employmentId,
      workedDate: p.workedDate,
      companyId: att.companyId,
      country: att.country,
      dayType,
      otMinutes,
      calcTrace: att.calcTrace,
      approvedOn: p.approvedOn,
      requestedOn: p.requestedOn,
      firstScheduleConsent: p.firstScheduleConsent,
      viaAutoApproval: p.viaAutoApproval,
      source: p.viaAutoApproval ? 'auto_approval' : 'roster',
    });
  }

  // 2..6 · everything from here is SHARED with the employee-request path, which reaches it without an
  // attendance row at all. See `bankToilCreditTx`.
  return bankToilCreditTx(tx, ctx, {
    employmentId: p.employmentId,
    workedDate: p.workedDate,
    companyId: att.companyId,
    country: att.country,
    dayType,
    // 3fb1a611: the roster and auto paths only ever reach here on a rest day or public holiday (1b above),
    // and the attendance row's day type IS the kind of day that earned the credit.
    workedDayKind: dayType as ToilWorkedDayKind,
    otMinutes,
    approvedOn: p.approvedOn,
    requestedOn: p.requestedOn,
    firstScheduleConsent: p.firstScheduleConsent,
    viaAutoApproval: p.viaAutoApproval,
    source: p.viaAutoApproval ? 'auto_approval' : 'roster',
  });
}

/**
 * r334 928f0454 · THE EXTENDED-HOURS FORK — an ordinary working day, reached only from `accrueToilTx`'s
 * step 1b, i.e. only when `RL_ELIGIBLE_DAY_TYPES` has already said no.
 *
 * ── THE SWITCH IS THE WHOLE FEATURE ─────────────────────────────────────────────────────────────────────
 * With `extended_hours_enabled` off — which is every company on release, and every company with no saved
 * policy at all — this throws the pre-r334 refusal BYTE FOR BYTE (`WORKDAY_CASH_ONLY_MESSAGE`) and nothing
 * else in this function runs. That ordering is deliberate and is itself pinned: the refusal used to be
 * raised at step 1b BEFORE step 2's "is the policy enabled" check, so a company with a DISABLED policy saw
 * the day-type message rather than `ToilDisabledError`, and it still does.
 *
 * ── AN OFF DAY IS NOT A WORKING DAY, AND `attendance.day_type` CANNOT TELL THEM APART ────────────────────
 * MEASURED, not assumed: `attendance_day_type` is a THREE-value enum ('workday','rest_day','holiday'), and
 * `scheduleFor` resolves an off day (the default shift's own rest day) as `dayType:'workday'` with
 * `scheduledMinutes: 0` and `source:'default-shift-rest'` (core/attendance.ts:1007). So the row this fork
 * receives says "workday" for BOTH a real working day and an off day, and on an off day `ot_minutes` is the
 * WHOLE worked span — running the tiers on it would hand out a full day's credit for an off day that the
 * roster path refuses outright today. The true kind therefore comes from `resolveWorkedDayKindTx`, the same
 * ladder the HR add and the employee request already use, and an off day keeps the pre-r334 refusal. Note
 * what that records: the roster election has never been able to bank an OFF day, even though the reporter
 * believes it can — that is a pre-existing divergence between this path and the other two, and r334
 * deliberately does not close it (rest-day / off-day / holiday behaviour is pinned byte-identical).
 *
 * ── THE TIERS AND `premium_equivalent` ARE TWO ANSWERS TO ONE QUESTION; ONLY THE TIERS RUN HERE ──────────
 * `accrualBasis` continues to govern a rest-day / off-day / holiday credit exactly as before, untouched —
 * so BOTH remain selectable per company, which is what the approved plan promised. They simply price
 * different things now. The basis is PROPORTIONAL (worked minutes over a standard day, optionally uplifted
 * by the day-type multiplier); the tiers are ABSOLUTE and round DOWN to 0.5 or 1.0 with one day as the cap.
 * Composing them would contradict the reporter's own spec in both directions: `premium_equivalent` would
 * multiply a 1.0-day tier by `PREMIUM_MULT.workday = 1.5` and breach "1.0 day (cap per day)", and
 * `hours_worked` would re-derive a proportional figure that ignores the tiers entirely. So the tier is
 * passed as `declaredDays`, which `bankToilCreditTx` already documents as the one input the multiplier is
 * never applied to.
 *
 * ── ⚠️ MONEY · WHY `dayType` IS NULL ON THE ROW ─────────────────────────────────────────────────────────
 * `convertAmountFor` (the expiry sweep) prices a First-Schedule employee's unused credit as the EXACT
 * statutory cash for the stored `day_type` over the stored `ot_minutes`. Stamping 'workday' here would
 * value the credit at s.60A OT on the FULL counted minutes while the credit actually banked is a tier
 * rounded DOWN from them — 7h59m of extended work banks 0.5 day but would cash out as nearly eight hours of
 * overtime. That is the identical over-valuation r299's fix pass found on the self-declared path and closed
 * with `dayType: null`; the same answer is the right one here, and `worked_day_kind = 'workday'` is
 * recorded beside it so a person can still reconcile what earned the credit.
 *
 * The First-Schedule consent gate is NOT bypassed and is not re-implemented: everything below goes through
 * `bankToilCreditTx`, where step 4 refuses an at-or-below-ceiling employee without the company override AND
 * their own recorded agreement. A workday credit for such an employee without consent is refused, switch on
 * or not.
 */
async function extendedWorkdayCreditTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    employmentId: string;
    workedDate: string;
    companyId: string;
    country: string | null;
    dayType: 'workday' | 'rest_day' | 'holiday';
    otMinutes: number;
    calcTrace: unknown;
    approvedOn?: Date;
    requestedOn?: string;
    firstScheduleConsent?: boolean;
    viaAutoApproval?: boolean;
    source: ToilAccrualSource;
  },
): Promise<AccrueToilResult> {
  const [policy] = await tx.select().from(toilPolicy).where(eq(toilPolicy.companyId, p.companyId)).limit(1);
  // The switch, first and alone: off (or no policy row) ⇒ the pre-r334 sentence, unchanged.
  if (!policy?.extendedHoursEnabled) throw new ToilNotEligibleError(WORKDAY_CASH_ONLY_MESSAGE);
  // An off day is not an ordinary working day — see the header. Same sentence as before r334.
  const formula=await provenToilDurationTx(tx,ctx,p.employmentId,p.workedDate);
  const kind = formula.kind==='formula'?formula.recordedWorkedDayKind:await resolveWorkedDayKindTx(tx, p.employmentId, p.workedDate);
  if (kind !== 'workday') throw new ToilNotEligibleError(WORKDAY_CASH_ONLY_MESSAGE);
  if(formula.kind==='formula'&&formula.afterShiftMinutes===null)throw new ToilNotEligibleError('Recorded clock placement and scheduled shift end are required to bank extended ordinary-day formula overtime.');
  const extendedMinutes = formula.kind==='formula'?formulaAfterShiftMinutes(formula):extendedMinutesAfterShiftEnd({ otMinutes: p.otMinutes, calcTrace: p.calcTrace });
  const { countedMinutes, days } = extendedHoursCreditDays(extendedMinutes, policy);
  if (days <= 0) throw new ToilExtendedHoursBelowThresholdError(p.workedDate, countedMinutes, policy.extendedHalfDayMinutes);

  return bankToilCreditTx(tx, ctx, {
    employmentId: p.employmentId,
    workedDate: p.workedDate,
    companyId: p.companyId,
    country: p.country,
    // ⚠️ MONEY — NULL on purpose. See the header: the tier rounds DOWN from the measured minutes, so the
    // exact-statutory branch of `convertAmountFor` would pay out for time this credit never banked.
    dayType: null,
    workedDayKind: 'workday',
    // The COUNTED figure, not the raw one: it is the number the tier was decided from, so the register row
    // and the audit event explain the credit beside it rather than leaving a reader to re-derive it.
    otMinutes: countedMinutes,
    declaredDays: days,
    approvedOn: p.approvedOn,
    requestedOn: p.requestedOn,
    firstScheduleConsent: p.firstScheduleConsent,
    viaAutoApproval: p.viaAutoApproval,
    source: p.source,
  });
}

/**
 * 296fc027 · THE SHARED ACCRUAL EXECUTOR — steps 2 to 6, and nothing above them.
 *
 * WHY THIS SPLIT EXISTS. `accrueToilTx` cannot be reused as-is for the employee-request path, and the two
 * reasons are both hard requirements of the manager route that the employee route explicitly does not
 * have. Step 1 demands an `attendance` row with `otMinutes > 0` (`ToilNoOvertimeError`); step 1b restricts
 * the day to rest_day/holiday (`RL_ELIGIBLE_DAY_TYPES`). The approved request states that there is NO
 * attendance, timesheet or overtime validation in this phase — the employee DECLARES the dates they
 * worked. So the employee path must skip 1 and 1b.
 *
 * IT MUST NOT SKIP ANYTHING ELSE, and that is what this function is for. Duplicating the write would have
 * been the obvious shortcut and the wrong one: everything below is either a legal control or a
 * double-payment control, and a second copy of it is a second copy that can drift out of step.
 *   · step 2 — the company policy must be enabled;
 *   · step 3 — the DOUBLE-BANK GUARD. An employee cannot claim a worked date a manager already banked for
 *     them, and a banked date stays excluded from overtime pay (core/payroll.ts reads `toil_accrual`
 *     per-day). Unchanged, including the unique index behind it;
 *   · step 4 — the FIRST SCHEDULE GATE. A legal one: an employee at or below the statutory overtime
 *     protection threshold is entitled to overtime CASH rather than banked time, and may bank only when
 *     the company has switched the override on AND their own agreement is recorded. A self-service button
 *     must not become a way around that, so the gate lives HERE, below the fork, where neither path can
 *     miss it;
 *   · steps 5 and 6 — the frozen expiry, the ledger credit and the register row.
 *
 * THE ONE THING THE FORK CHANGES BELOW IT is where `daysCredited` comes from. The manager path derives it
 * from measured `otMinutes` × the policy basis. The employee path DECLARES it (`declaredDays`), because
 * there is no measurement to derive it from — that is precisely what "no overtime validation in this
 * phase" means. Everything else reads identically on both paths.
 */
export async function bankToilCreditTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    employmentId: string;
    workedDate: string;
    companyId: string;
    country: string | null;
    /**
     * NULL ⇒ SELF-DECLARED: there is no attendance row, so the day type is genuinely unknown. It is
     * recorded as NULL rather than guessed at, because a guessed 'workday' would flow into the expiry
     * sweep's exact-statutory-cash calculation and produce a wrong convert-to-pay figure for a
     * First-Schedule employee. See `convertAmountFor`, which falls back to the contractual ORP basis and
     * says so on the event when the day type is unknown.
     */
    dayType: 'workday' | 'rest_day' | 'holiday' | null;
    /** 3fb1a611: the kind of day that earned the credit (rest / off / public holiday — and, since r334 and
     *  only behind the company's extended-hours switch, an ordinary working day). Recorded, never guessed. */
    workedDayKind?: ToilWorkedDayKind | null;
    otMinutes: number;
    /** Employee path: the credit is this many days verbatim. Omitted ⇒ derived from otMinutes × basis. */
    declaredDays?: number;
    approvedOn?: Date;
    requestedOn?: string;
    firstScheduleConsent?: boolean;
    viaAutoApproval?: boolean;
    source: ToilAccrualSource;
    /** Actual entered claim window; the canonical adapter proves its overlap, never a supplied proof. */
    formulaClaimWindow?:{start:string;end:string};
    datedPolicyElection?:'roster'|'claim';
    /** 3fb1a611: HR's stated reason and optional remarks on a hand-added credit. */
    note?: string;
    remarks?: string;
    /**
     * 3fb1a611: an expiry HR typed on the Add Leave Credit form, overriding the policy's period. The caller
     * validates it (never before the date worked); omitted ⇒ `resolveExpiry` from the approval, as before.
     */
    expiresOnOverride?: string;
    /** 29246f3d stage 2, owner option (a), 21 December 2026 · HR's multi-row Add ONLY (grantLeaveCreditRowsTx): a
     *  credit already expired on the day it is granted is saved anyway (the form warned), and the audit says so.
     *  Every approval path leaves this unset and keeps the D2 refusal. */
    allowExpiredOnGrant?: boolean;
    /**
     * r406 952129bb · AUDIT ONLY — the evidence behind an HR row-grant (`grantLeaveCreditRows`): the window HR
     * entered, the counted minutes the tier was decided from, and the overtime minutes this credit suppresses.
     * Written onto the `toil.accrued` payload and read by nothing that computes; the register has no window
     * columns, and a credit that cannot say what it was derived from cannot be reconciled.
     * 3f49a779: overtime that could not be read is NULL, never 0, and `attendanceChecked: false` says why. A credit whose
     * attendance was read carries neither, so events written before this read as they did.
     */
    auditDetail?: { claimStart: string; claimEnd: string; eligibleMinutes: number }
      & ({ overtimeSuppressedMinutes: number } | { overtimeSuppressedMinutes: null; attendanceChecked: false });
    /** 3f49a779 · HR's row-grant ONLY: `attendanceUnreadableTx` found, in this transaction and under the lock taken below, that
     *  this day's attendance row cannot be read. Never a value a request carried. */
    attendanceUnreadable?: boolean;
  },
): Promise<AccrueToilResult> {
  // Same lock order as Attendance calculation and Payroll source reservation, before any ledger write.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ctx.tenantId+':'+p.employmentId},0))`);

  const dated=p.datedPolicyElection?await provenDatedToilQualificationTx(tx,ctx,{employmentId:p.employmentId,date:p.workedDate,claimWindow:p.datedPolicyElection==='claim'?p.formulaClaimWindow:undefined}):null;
  if(p.datedPolicyElection==='claim'&&!p.formulaClaimWindow)throw new ToilNotEligibleError('The dated claim requires its complete submitted window.');
  if(p.datedPolicyElection&&!dated)throw new ToilNotEligibleError('Complete current dated policy credit is required.');
  if(dated&&(p.companyId!==dated.companyId||p.otMinutes!==dated.minutes||p.dayType!==null||p.workedDayKind!=null||p.declaredDays!==undefined))
    throw new ToilNotEligibleError('A dated credit election must use its complete proven source and independently calculated credit.');
  if(dated){const [entity]=await tx.select({country:company.country}).from(company).where(eq(company.id,dated.companyId)).limit(1);
    if(!entity||entity.country!==p.country)throw new ToilNotEligibleError('The dated source country changed.');}
  // A day with a calculation or a reservation behind it is proven, whatever the caller found: never banked unread.
  if(p.attendanceUnreadable&&(dated||await overtimeBoundTx(tx,ctx,{employmentId:p.employmentId,date:p.workedDate})))
    throw new ToilNotEligibleError('This day has calculated overtime, which must be read before a Replacement Credit is added.');
  const formula=dated||p.attendanceUnreadable?{kind:'legacy' as const}:await provenToilDurationTx(tx,ctx,p.employmentId,p.workedDate,p.formulaClaimWindow);
  if(formula.kind==='formula'&&p.workedDayKind!==formula.recordedWorkedDayKind)throw new ToilNotEligibleError('Replacement Credit day classification must match the recorded Attendance calculation.');
  if(formula.kind==='formula'&&(p.companyId!==formula.companyId||!Number.isSafeInteger(p.otMinutes)||p.otMinutes<0||p.otMinutes>formula.minutes))throw new ToilNotEligibleError('The Replacement Credit must use the proven source company and a reviewed subset of its current formula duration.');
  if(formula.kind==='formula'&&p.workedDayKind==='workday'&&(formula.afterShiftMinutes===null||p.otMinutes>formula.afterShiftMinutes))throw new ToilNotEligibleError('Extended Replacement Credit must be a reviewed subset of the recorded post-shift formula duration.');
  // Counted subsets already passed through the canonical break/grace/tier owner. Never expand them here.
  if(formula.kind==='formula'&&await payrollStartedForDatesTx(tx,[p.workedDate,
    ...(formula.audit.datedAllocations??[]).filter(part=>part.minutes>0).map(part=>part.date)]))
    throw new ToilNotEligibleError('Payroll for this worked period has already started. Release and remove an unfinalized draft run before electing Replacement Credit; closed Payroll cannot be changed.');

  if(dated&&await payrollStartedForDatesTx(tx,[p.workedDate,...dated.parts.map(part=>part.date)]))
    throw new ToilNotEligibleError('Payroll for this worked period has already started. Release and remove an unfinalized draft run before electing Replacement Credit; closed Payroll cannot be changed.');

  // 2 · the company policy must be enabled.
  const [policy] = await tx.select().from(toilPolicy).where(eq(toilPolicy.companyId, p.companyId)).limit(1);
  if (!policy || !policy.enabled) throw new ToilDisabledError('Time off in lieu is not enabled for this company.');

  // 3 · no double-banking (the unique index also guards; this is the friendly error).
  //
  // Recorded sources now reserve cash XOR TOIL under the shared employment advisory. Legacy payroll
  // aggregates without per-day sources retain their existing caller-side payroll-started protections.
  // 3fb1a611: a REVERSED credit does not count — it was never banked (payroll agrees, see
  // EXCLUDE_TOIL_BANKED_DAYS), and migration 0469 made the unique index skip it for the same reason.
  const [dupe] = await tx
    .select({ id: toilAccrual.id })
    .from(toilAccrual)
    .where(
      and(
        eq(toilAccrual.employmentId, p.employmentId),
        eq(toilAccrual.workedDate, p.workedDate),
        ne(toilAccrual.status, 'reversed'),
      ),
    )
    .limit(1);
  if (dupe) throw new ToilAlreadyAccruedError();

  // 4 · First-Schedule eligibility gate, the same answer for every caller (core/first-schedule-protection.ts). cc6006e7:
  // with no salary on record nobody can say whether statutory OT pay applies, so nothing is banked and it stays payable.
  const standing = await firstScheduleStandingTx(tx, { employmentId: p.employmentId, country: p.country, asOf: p.workedDate });
  if (standing === 'unknown') throw new ToilNotEligibleError(await creditHeldReasonTx(tx, p.employmentId));
  const eligible = standing === 'protected'; // First-Schedule: statutory OT pay normally applies
  if (eligible && !policy.allowFirstScheduleEligible) {
    throw new ToilNotEligibleError(
      'Statutory overtime pay applies to this employee (within the First Schedule), so time in lieu is not permitted under the current policy. To allow it, switch on "Allow employees within the First Schedule" in Leave > Settings > Replacement Credit Configuration.',
    );
  }
  // Phase-B #14 (safer default): the company toggle alone must NOT be a blanket default. Substituting TOIL for
  // a First-Schedule employee's statutory cash OT (EA s.60(3)/s.60A/s.60D(3)) is lawful only by explicit prior
  // agreement, so an eligible accrual also requires per-election consent — even with the toggle ON.
  if (eligible && policy.allowFirstScheduleEligible && p.firstScheduleConsent !== true) {
    throw new ToilFirstScheduleConsentRequiredError();
  }

  // 5 · days credited + expiry.
  //
  // 296fc027 · THE ONE PLACE THE TWO PATHS DIVERGE. The manager path derives the credit from MEASURED
  // overtime uplifted by the policy basis. The employee path DECLARES it, because there is no measurement
  // to derive it from — no attendance row was required to get here. The premium multiplier is not applied
  // to a declared figure: it keys off the day type, and a self-declared credit has none, so applying it
  // would mean picking a multiplier at random.
  if(dated&&dated.parts.some(part=>part.dayClass==='normal')&&!policy.extendedHoursEnabled)
    throw new ToilNotEligibleError(WORKDAY_CASH_ONLY_MESSAGE);
  if(dated&&p.datedPolicyElection==='roster'&&dated.parts.some(part=>part.dayClass==='off'))
    throw new ToilNotEligibleError('Off-day roster TOIL is unavailable under the existing credit rule.');
  const assessed=dated?calculateDatedToilCredit(dated.parts,policy,p.datedPolicyElection!):null;
  if(assessed&&assessed.days<=0)throw new ToilExtendedHoursBelowThresholdError(p.workedDate,assessed.countedMinutes,policy.extendedHalfDayMinutes);
  const datedCredit:DatedToilCreditEvidence|null=dated&&assessed?{v:1,sourceDate:p.workedDate,calculationId:dated.calculationId,
    sourceRevision:dated.sourceRevision,durationDigest:dated.durationDigest,path:p.datedPolicyElection!,...(p.datedPolicyElection==='claim'?{claimWindow:{...p.formulaClaimWindow!}}:{}),consumptionOrder:'earliestDateFirst',sourceMinutes:dated.minutes,
    countedMinutes:assessed.countedMinutes,days:assessed.days,parts:assessed.parts}:null;
  const dayType = p.dayType;
  const otMinutes = assessed?.countedMinutes??p.otMinutes;
  const daysCredited = assessed?.days??(p.declaredDays != null ? round2(p.declaredDays) : toilMeasuredCreditDays(otMinutes,dayType,policy.accrualBasis));

  // 00307068 · THE EXPIRY ANCHOR MOVES FROM THE WORKED DAY TO THE APPROVAL. This is a behaviour change, not
  // a display one, and it is the reason the item is Large. Reaching this line IS the approval: the manual
  // roster path has already run assertCanDecide above, and the auto path runs inside
  // decideAttendanceCorrection's transaction, where the correction's approver passed the same check. So
  // "now" is the decision instant on both paths and there is no third path that could disagree.
  //
  // It can only ever LENGTHEN a credit's life: approval never precedes the day worked, so approvedOn::date
  // is always on or after workedDate and the resulting expiry is always on or after the old one. Nobody
  // loses a day. Migration 0354 applies the same one-way rule to rows already banked, via GREATEST.
  // 29246f3d stage 2: that holds for the default basis, Approval Date. A company that chooses Overtime Date or Applied
  // Date counts from an earlier day on purpose, and a credit already expired on approval is refused below.
  //
  // 296fc027 · the period is now a NUMBER PLUS A UNIT (or, since cc6006e7 stage 3, a day and a month), and
  // `resolveExpiry` is the only reader of the columns that carry it. Still frozen onto the accrual below and
  // never re-derived, so changing the rule later moves nothing already banked.
  const approvedOn = p.approvedOn ?? new Date();
  // r299 fix pass — a date from an instant goes through todayInKualaLumpur (CLAUDE.md §8): the UTC date froze
  // an expiry one day early for any approval between midnight and 08:00 in Malaysia.
  const approvedOnDate = todayInKualaLumpur(approvedOn);

  // 00307068 · the REQUEST date, which is a different question with two honest answers.
  //  • auto path — the employee really did ask: the attendance correction they filed IS the request, so its
  //    creation date is the request date. It is PASSED IN by decideAttendanceCorrection rather than looked
  //    up here, and that is not a stylistic preference. A lookup would have to guess which correction for
  //    that (employment, date) produced this credit, and it would guess WRONG: the hook runs BEFORE the
  //    status flips to 'approved' (core/attendance.ts writes the status after calling it), so the row being
  //    approved is still 'pending' at this moment. The caller already holds the exact row; asking it is the
  //    only answer that cannot be wrong.
  //  • roster path — there is NO employee request. A manager elects a worked day directly off the roster
  //    (there is no submission anywhere to date), so the worked day is the only date in evidence, and
  //    inventing a "requested on" that nobody typed would be a fabrication on a screen the employee reads.
  //  • 296fc027 employee path — there IS a request, and it is the replacement-leave request the employee
  //    filed. Its submission date is passed in, for the same reason the auto path passes its own.
  const requestedOn = p.requestedOn ?? p.workedDate;
  // 3fb1a611: HR may type the expiry on the Add Replacement Credit form (validated by the caller); every other path
  // resolves it from the policy. 29246f3d stage 2: counted from the company's Expiry Date Basis (`expiryAnchor`);
  // 'approval_date', every company's setting on release, is the approval day exactly as before.
  const expiryAnchorOn = expiryAnchor(policy, { workedDate: p.workedDate, requestedOn, approvedOnDate });
  const expiresOn = p.expiresOnOverride ?? resolveExpiry(expiryAnchorOn, policy);
  // Owner decision D2: a credit already expired on its approval day is refused before anything is written, so the
  // day's overtime stays payable. Never reached under 'approval_date' (a period is at least one day, and a fixed calendar
  // date is the next one on or after that day). HR's typed expiry is HR's own decision and is not second-guessed here.
  const expiredOnGrant = p.expiresOnOverride === undefined && expiresOn < approvedOnDate;
  if (expiredOnGrant && p.allowExpiredOnGrant !== true)
    throw new ToilCreditExpiredOnApprovalError([{ workedDate: p.workedDate, expiresOn }], approvedOnDate);
  // Phase-B #14: premium_equivalent banking for a First-Schedule employee can over/under-bank vs the exact
  // s.60(3) split-rule cash — flag the risk (the convert-to-pay path still reconciles to the exact statutory
  // entitlement; this surfaces the divergence at the banking decision).
  const premiumEquivalentWarning = eligible && policy.accrualBasis === 'premium_equivalent';

  // 6 · the leave-ledger credit (balance = Σ days, so this just works) + the register row.
  const replacementTypeId = await ensureReplacementLeaveType(tx, ctx.tenantId);
  const [ledger] = await tx
    .insert(leaveLedger)
    .values({
      tenantId: ctx.tenantId,
      employmentId: p.employmentId,
      leaveTypeId: replacementTypeId,
      entryType: 'in_lieu_accrual',
      days: daysCredited.toFixed(2),
      effectiveOn: p.workedDate,
    })
    .returning({ id: leaveLedger.id });
  const note = p.note?.trim() || null;
  const remarks = p.remarks?.trim() || null;
  const [acc] = await tx
    .insert(toilAccrual)
    .values({
      tenantId: ctx.tenantId,
      employmentId: p.employmentId,
      workedDate: p.workedDate,
      dayType,
      workedDayKind: p.workedDayKind ?? null,
      datedCredit,
      note,
      remarks,
      otMinutes,
      daysCredited: daysCredited.toFixed(2),
      accrualBasis: policy.accrualBasis,
      // 00307068: the two dates the employee's Replacement Leave table shows, recorded at the moment they
      // are known rather than re-derived later from a row that no longer remembers.
      requestedOn,
      approvedOn,
      expiresOn,
      // cc6006e7 stage 3: which rule gave that date. The table refuses a credit under a fixed date that does not say.
      expiryRule: p.expiresOnOverride === undefined ? policy.expiryUnit : 'typed',
      status: 'active',
      // Floor protection: an eligible employee's unused TOIL always converts to pay, never lapses.
      expiryAction: eligible ? 'convert_to_pay' : policy.onExpiry,
      // 0113: the year-end close sweep reads this per-accrual flag. 29246f3d revision 3: always true, whatever the
      // company has stored. The setting is gone, a credit ends on its own expiry date and nothing ends it early; a
      // company that wants every credit to end at year end chooses a fixed calendar date. Only credits granted before
      // that can still carry false, and the year-end close exists for those.
      carryForwardAtYearEnd: true,
      // Phase-B #14: record the explicit per-election consent for a First-Schedule election (true only when
      // eligible — moot/NULL for > ceiling staff who need no statutory-floor substitution agreement).
      firstScheduleConsent: eligible ? true : null,
      // 296fc027: WHICH PATH minted this credit. NULL on every legacy row — a credit banked before this
      // column existed genuinely does not know, and back-filling a guess would make the audit trail claim
      // a precision it does not have. The expiry sweep reads `dayType IS NULL` rather than this, because
      // the valuation question is "do we know the day type", not "where did it come from".
      source: p.source,
      policyId: policy.id,
      ledgerEntryId: ledger.id,
    })
    .returning({ id: toilAccrual.id });

  const {readOvertimeSettlementForDayTx,reserveOvertimeSettlementTx}=await import('../packs/attendance/service');
  const recordedSource=await readOvertimeSettlementForDayTx(tx,ctx,{employmentId:p.employmentId,date:p.workedDate});
  if(recordedSource)await reserveOvertimeSettlementTx(tx,ctx,{employmentId:p.employmentId,date:p.workedDate,mode:'toil',toilAccrualId:acc.id});

  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'toil-accrual',
    aggregateId: acc.id,
    eventType: 'toil.accrued',
    actor: actorOf(ctx),
    subjectEmploymentId: p.employmentId,
    payload: {
      workedDate: p.workedDate,
      dayType,
      otMinutes,
      daysCredited,
      ...(datedCredit?{datedCredit}:{}),
      ...(formula.kind==='formula'?{overtimePattern:{...formula.audit,qualificationBasis:p.workedDayKind==='workday'?'postShiftWindow':'workedDayDuration',qualifyingMinutes:p.workedDayKind==='workday'?formula.afterShiftMinutes:formula.minutes,consumedMinutes:otMinutes}}:{}),
      accrualBasis: policy.accrualBasis,
      // cc6006e7 · AUDIT ONLY: the company's conversion rule as it was when this credit was granted, and where the days came
      // from, for the Replacement Credit details panel. Nothing computes from it. Credits granted before this have none,
      // and the panel says "Not recorded" for them.
      conversionRule: {
        v: 1,
        days: assessed ? 'dated' : p.declaredDays != null ? 'given' : 'measured',
        halfDayMinutes: policy.extendedHalfDayMinutes,
        fullDayMinutes: policy.extendedFullDayMinutes,
        breakMinutes: policy.extendedBreakMinutes,
        graceMinutes: policy.extendedGraceMinutes,
      },
      eligible,
      forcedConvertOnExpiry: eligible,
      expiresOn,
      // 29246f3d stage 2 · AUDIT ONLY: the basis the expiry was counted from and the date it picked (absent when HR
      // typed the expiry, which then owes nothing to either). cc6006e7 stage 3: and the rule that turned that date into the
      // expiry, for the details panel. Credits granted before it have none, and the panel says "Not recorded".
      expiryBasis: policy.expiryBasis,
      ...(p.expiresOnOverride === undefined
        ? { expiryAnchorOn, expiryRule: recordedExpiryRule(policy) }
        : { expiresOnTypedByHr: true }),
      // Owner option (a): HR saved a credit already past its expiry on the day it was granted (the form warned).
      ...(expiredOnGrant ? { expiredOnGrant: true, expiredOnGrantOn: approvedOnDate } : {}),
      carryForwardAtYearEnd: true,
      // 3fb1a611: which path minted it, the day that earned it, the ledger row it wrote and — for a
      // hand-added credit — the reason HR gave.
      source: p.source,
      workedDayKind: p.workedDayKind ?? null,
      ledgerEntryId: ledger.id,
      ...(note ? { note } : {}),
      ...(remarks ? { remarks } : {}),
      // Phase-B #14: stamp the consent + premium-equivalent-risk flags onto the audit record.
      ...(eligible ? { firstScheduleConsent: true } : {}),
      ...(premiumEquivalentWarning ? { premiumEquivalentWarning: true } : {}),
      ...(p.viaAutoApproval ? { viaAutoApproval: true } : {}),
      ...(p.auditDetail ? { hrGrant: p.auditDetail } : {}),
    },
  });

  return {
    accrualId: acc.id,
    daysCredited,
    expiresOn,
    forcedConvertOnExpiry: eligible,
    complianceWarning: eligible
      ? 'This employee is within the First Schedule (statutory overtime pay normally applies). Unused time in lieu will convert to pay on expiry and is never forfeited.'
      : undefined,
    premiumEquivalentWarning: premiumEquivalentWarning ? PREMIUM_EQUIVALENT_FS_WARNING : undefined,
  };
}

/**
 * Bank time in lieu for one worked day (an elected, approved grant — `assertCanDecide` enforces manager/admin
 * authority and bans self-grant). Thin wrapper over `accrueToilTx` for the manual roster-election path.
 */
export async function accrueToil(
  ctx: SessionContext,
  p: { employmentId: string; workedDate: string; firstScheduleConsent?: boolean; approvedOn?: Date },
): Promise<AccrueToilResult> {
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  p = { employmentId: p.employmentId, workedDate: p.workedDate, firstScheduleConsent: p.firstScheduleConsent,
    approvedOn: p.approvedOn ? new Date(p.approvedOn.getTime()) : undefined };
  if (!toilEnabled(ctx)) throw new ToilDisabledError();
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    await lockLeaveDependenciesTx(tx, ctx.tenantId, [p.employmentId]);
    const [credit] = await tx.execute<{ acquired: boolean }>(sql`select pg_try_advisory_xact_lock(hashtextextended(${ctx.tenantId + ':' + p.employmentId},0)) as acquired`);
    if (credit?.acquired !== true) throw new LeaveDependencyUnavailable();
    return accrueToilTx(tx, ctx, { ...p, requireDecideAuth: true });
  });
}

/**
 * 296fc027 · SELF-DECLARED accrual — the employee-request path's grant, run inside the approval's tx.
 *
 * Skips exactly two things `accrueToilTx` does and nothing else: the attendance lookup (step 1) and the
 * rest-day/holiday restriction (step 1b). Both are refused for the same reason — the approved request
 * states there is no attendance, timesheet or overtime validation in this phase, so there is no attendance
 * row to read and no day type to restrict on. Everything that follows is `bankToilCreditTx`, shared
 * verbatim with the manager route: the double-bank guard, the First Schedule gate, the frozen expiry, the
 * ledger credit and the register row.
 *
 * NO `assertCanDecide` HERE, and that is not a gap. This function is only ever reached from
 * `decideReplacementLeaveRequest`, which has already run `assertCanDecide` against the same employment —
 * the identical arrangement `maybeAutoAccrueOnApprovalTx` relies on, and for the identical reason:
 * re-checking inside the approval's own transaction would hard-throw on the very manager who just passed.
 *
 * `otMinutes` is DECLARED, not measured. It is recorded so the register row is complete and so the
 * employee's Replacement Leave table can show what was claimed, but nothing computes a statutory
 * entitlement from it — the null `dayType` is what tells the expiry sweep that (see `convertAmountFor`).
 */
/**
 * 3fb1a611 (r299) · the kind of day an employee's date is — workday / rest_day / off_day / holiday — through
 * the attendance pack's own schedule resolver (see `workedDayKindForTx` there for why it is the same ladder
 * Daily Attendance and the clocking path use).
 *
 * A DYNAMIC import of the attendance facade, deliberately. That pack's engine already imports this file
 * (auto-accrual on an approved correction), so a static import here would close a module cycle through a
 * star re-export — the shape a transpiler can evaluate before its names exist. core/leave-adjustment.ts
 * reaches for core/leave the same way for the same reason.
 */
/** A real server context opts into recorded formula classification; legacy dates retain the schedule owner. */
export async function resolveWorkedDayKindTx(tx: Tx, employmentId: string, date: string,ctx?:SessionContext): Promise<ToilWorkedDayKind> {
  if(ctx){
    const dated=await provenDatedToilQualificationTx(tx,ctx,{employmentId,date,mixedOnly:true});
    if(dated)return dated.sourceDayKind;
    const formula=await provenToilDurationTx(tx,ctx,employmentId,date);if(formula.kind==='formula')return formula.recordedWorkedDayKind;}
  const { workedDayKindForTx } = await import('../packs/attendance/service');
  return workedDayKindForTx(tx, employmentId, date);
}

/**
 * r336 cbfa8b0b · the four read-only facts Section B of the Leave Credit request shows for one date —
 * through the SAME dynamic facade import `resolveWorkedDayKindTx` above uses, and for the same reason
 * (a static import here closes a module cycle through the attendance pack's star re-export).
 */
export async function extendedHoursDayForEmploymentTx(
  tx: Tx,
  employmentId: string,
  date: string,
  ctx?:SessionContext,
): Promise<{
  kind: ToilWorkedDayKind;
  // r365 — `shiftStart` and `actualClockIn` are DISPLAY-ONLY additions for the Leave Credit request's
  // Attendance panel; nothing in this file or in lib/extended-hours.ts reads either. See the view's own
  // doc in core/attendance.ts for why the SHIFT pair is printed and never the SCHEDULED pair.
  scheduleName: string | null;
  shiftCode: string | null;
  shiftName: string | null;
  attendanceRecordPresent: boolean;
  shiftStart: string | null;
  shiftEnd: string | null;
  /** 29246f3d Point 2 · the company's standard end of work, only where no shift is assigned (core/attendance.ts). */
  scheduledEnd?: string | null;
  /** 29246f3d Point 2 · the day's work falls under more than one day class and each part is credited by its own rule. */
  mixedClasses?: true;
  actualClockIn: string | null;
  actualClockOut: string | null;
  measuredExtendedMinutes: number;
}> {
  // Formula views use captured clocks and classification; absent historical names stay unknown.
  if(ctx){
    const dated=await provenDatedToilQualificationTx(tx,ctx,{employmentId,date,mixedOnly:true});
    if(dated){
      const [day]=await tx.select({checkIn:attendance.checkInAt,checkOut:attendance.checkOutAt}).from(attendance)
        .where(and(eq(attendance.tenantId,ctx.tenantId),eq(attendance.employmentId,employmentId),eq(attendance.attendanceDate,date))).limit(1);
      return {kind:dated.sourceDayKind,scheduleName:null,shiftCode:null,shiftName:null,attendanceRecordPresent:day!==undefined,
        shiftStart:null,shiftEnd:null,mixedClasses:true,actualClockIn:day?.checkIn??null,actualClockOut:day?.checkOut??null,
        measuredExtendedMinutes:dated.parts.reduce((n,part)=>n+(part.afterShiftMinutes??0),0)};
    }
    const formula=await provenToilDurationTx(tx,ctx,employmentId,date);if(formula.kind==='formula')return recordedToilDayFacts(formula);}
  const { extendedHoursDayForTx } = await import('../packs/attendance/service');
  return extendedHoursDayForTx(tx, employmentId, date);
}

/**
 * The attendance-vocabulary day type a credit is VALUED from on expiry, for a resolved day kind.
 *
 * Rest day and public holiday map straight across, so a convert-to-pay reconciles to the exact statutory
 * cash for that day (`convertAmountFor`). An OFF day maps to NULL, deliberately: this repo's verified
 * statutory source (docs/architecture/STATUTORY-SOURCES.md §6) states the rest-day, public-holiday and
 * normal-workday rules and says nothing about an off day, so no exact figure is claimed for one — it stays
 * on the existing ORP fallback, with the kind recorded beside it (`worked_day_kind`) so a person can
 * reconcile it.
 *
 * r334 — A WORKING DAY CAN NOW REACH HERE, and the sentence that used to end this comment ("a working day
 * never reaches here: it cannot earn a credit") is no longer true. It maps to NULL for the same reason an
 * off day does, and one stronger: an extended-hours credit is a TIER rounded DOWN from the measured minutes,
 * so the exact s.60A workday-OT branch would cash out more time than was ever banked. See
 * `extendedWorkdayCreditTx`.
 */

export async function accrueSelfDeclaredToilTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    employmentId: string;
    workedDate: string;
    /** The credit, in days, exactly as the employee declared it. */
    declaredDays: number;
    /** The declared minutes behind that figure (days × the standard day, or the hours claimed). */
    declaredMinutes: number;
    approvedOn: Date;
    requestedOn: string;
    firstScheduleConsent?: boolean;
  },
): Promise<AccrueToilResult> {
  const formula=await provenToilDurationTx(tx,ctx,p.employmentId,p.workedDate);
  // The company + country the First-Schedule ceiling is resolved from. `accrueToilTx` gets these off the
  // attendance join; with no attendance row they come straight off the employment.
  const [emp] = await tx
    .select({ companyId: employment.companyId, country: company.country })
    .from(employment)
    .innerJoin(company, eq(company.id, employment.companyId))
    .where(eq(employment.id, p.employmentId))
    .limit(1);
  if (!emp) throw new ToilNotEligibleError('No employment on record for this request.');
  if(formula.kind==='formula'){emp.companyId=formula.companyId;emp.country=formula.country;}
  // 3fb1a611 (r299) — THE DAY-TYPE GATE THIS PATH NEVER HAD. The roster and auto paths have always refused
  // anything but a rest day or public holiday (RL_ELIGIBLE_DAY_TYPES); this one accepted any date, so an
  // employee could claim a credit for an ordinary working day. Resolved HERE, at approval — the binding
  // moment, inside the transaction that mints the credit — as well as at submission (the courtesy half in
  // core/replacement-request.ts), because a roster can change between the two.
  const kind = formula.kind==='formula'?formula.recordedWorkedDayKind:await resolveWorkedDayKindTx(tx, p.employmentId, p.workedDate);
  if (kind === 'workday') throw new ToilOrdinaryWorkingDayError([p.workedDate]);
  return bankToilCreditTx(tx, ctx, {
    employmentId: p.employmentId,
    workedDate: p.workedDate,
    companyId: emp.companyId,
    country: emp.country,
    // r299 fix pass (3fb1a611) — STILL NULL, deliberately. The day KIND is resolved and stored (worked_day_kind,
    // below) so the screens and the gate can name it, but `day_type` is what the convert-to-pay valuation keys
    // on, and its exact statutory branch prices the WHOLE `otMinutes` figure — which on this path is a
    // declaration (days × 480 for a request in days), and which ignores how much of the credit was already
    // used. Stamping it turned a part-used 1-day credit into a full day's statutory cash and a 3-day claim on
    // one rest day into 384.76 where the remaining-days basis gives 230.76 (r299 verifier). The honest
    // basis for a self-declared credit remains the ORP × remaining days fallback, as 296fc027 decided.
    dayType: null,
    workedDayKind: kind,
    otMinutes: Math.max(0, Math.round(p.declaredMinutes)),
    declaredDays: p.declaredDays,
    approvedOn: p.approvedOn,
    requestedOn: p.requestedOn,
    firstScheduleConsent: p.firstScheduleConsent,
    source: 'employee_request',
  });
}

/**
 * r336 cbfa8b0b · SECTION B'S APPROVAL PATH — an EMPLOYEE-CLAIMED extended-hours credit on an ordinary
 * working day, minted when the line manager approves the Leave Credit request.
 *
 * ── WHY IT IS NOT `accrueSelfDeclaredToilTx` ────────────────────────────────────────────────────────────
 * That function refuses `kind === 'workday'` outright (r299's day-type gate), which is correct and stays:
 * a Section A claim on a working day must still be refused at the binding moment. Section B is the exact
 * opposite claim — it REQUIRES a working day — so it needs its own entry point rather than a boolean that
 * turns r299's gate off, which would be one `true` away from reopening the hole r299 closed.
 *
 * ── WHY IT IS NOT `extendedWorkdayCreditTx` EITHER ──────────────────────────────────────────────────────
 * That is r334's ROSTER fork and it is reached from `accrueToilTx` step 1b, i.e. only after step 1 has
 * demanded an attendance row with `otMinutes > 0` and read the day's `day_type` off it. It is untouched by
 * this round. This path shares the two things that must never diverge — `extendedHoursCreditDays` (the
 * tiers, the break and grace deductions, the one-day cap) and `bankToilCreditTx` (the double-bank guard,
 * the First Schedule gate, the frozen expiry, the ledger credit and the register row) — and differs only in
 * that the minutes are the employee's CLAIMED WINDOW rather than the whole measured figure. There is no
 * second copy of the arithmetic.
 *
 * ⚠️ r353 cbfa8b0b — THIS SENTENCE USED TO READ "the employee's CLAIMED window NARROWED BY THE MEASURED
 * FIGURE". It no longer is: the owner reversed the rule and `eligibleExtendedMinutes` no longer caps the
 * claim at `measuredExtendedMinutes` nor clips it to the clock-out. Gate 3 below therefore re-reads the
 * attendance row for the SHIFT END (the floor, which is kept) and for the clock-out it shows the approver —
 * not for a ceiling. The check this removed is now the approver's, on the approvals queue.
 *
 * 29246f3d Point 2 (owner decision D4, 22 December 2026) NARROWED THAT AGAIN, in the caller: the window an employee's
 * request is banked on is read from attendance at approval, so it cannot run past the clock-out. Only a request sent
 * before the change still brings a typed window here.
 *
 * ── EVERY GATE IS RE-RUN HERE, because this is the binding moment and submission was the courtesy ────────
 *  1. the company switch (`extended_hours_enabled`) — off ⇒ r334's byte-identical pre-r334 sentence;
 *  2. the day kind — a date that is no longer an ordinary working day is refused (a roster can move between
 *     submission and approval, which is exactly why r299 put its own gate down here);
 *  3. the measurement — re-read from the live attendance row, so a corrected clock-out between submission
 *     and approval changes the answer rather than the stored claim winning;
 *  4. the threshold — below the half-day figure earns nothing, with r334's own error naming the shortfall.
 *
 * ── ⚠️ MONEY · `dayType: null`, AND `otMinutes` IS THE COUNTED FIGURE ────────────────────────────────────
 * Identical to r334's fork and for the identical reason, restated because this is a second caller of
 * `bankToilCreditTx` that could get it wrong: `convertAmountFor` prices a First-Schedule employee's unused
 * credit as exact statutory cash over the stored `ot_minutes` for the stored `day_type`, while the credit
 * actually banked is a tier ROUNDED DOWN from those minutes. Stamping 'workday' would cash out time that
 * was never banked — measured at RM86.52 of s.60A cash against a RM57.69 credit when r334 checked. NULL is
 * what routes the sweep to the ORP × remaining-days fallback, and `worked_day_kind = 'workday'` is recorded
 * beside it so a person can still reconcile what earned the credit.
 */
export async function accrueExtendedWorkdayToilTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    employmentId: string;
    workedDate: string;
    /** The claimed window: attendance's, read by the caller at this approval (29246f3d Point 2), or the one the
     *  employee typed on a request sent before that. */
    claimStart: string;
    claimEnd: string;
    approvedOn: Date;
    requestedOn: string;
    firstScheduleConsent?: boolean;
  },
): Promise<AccrueToilResult & { eligibleMinutes: number; shiftEnd: string | null; actualClockOut: string | null }> {

  const dated=await provenDatedToilQualificationTx(tx,ctx,{employmentId:p.employmentId,date:p.workedDate,mixedOnly:true,
    claimWindow:{start:p.claimStart,end:p.claimEnd}});
  if(dated){
    const [entity]=await tx.select({country:company.country}).from(company).where(eq(company.id,dated.companyId)).limit(1);
    if(!entity)throw new ToilNotEligibleError('The dated source employer is unavailable.');
    const [policy]=await tx.select().from(toilPolicy).where(eq(toilPolicy.companyId,dated.companyId)).limit(1);
    if(!policy)throw new ToilDisabledError('Time off in lieu is not enabled for this company.');
    const credit=calculateDatedToilCredit(dated.parts,policy,'claim');
    const result=await bankToilCreditTx(tx,ctx,{employmentId:p.employmentId,workedDate:p.workedDate,companyId:dated.companyId,country:entity.country,
      dayType:null,workedDayKind:null,otMinutes:dated.minutes,datedPolicyElection:'claim',formulaClaimWindow:{start:p.claimStart,end:p.claimEnd},
      approvedOn:p.approvedOn,requestedOn:p.requestedOn,firstScheduleConsent:p.firstScheduleConsent,source:'employee_request'});
    return {...result,eligibleMinutes:credit.countedMinutes,shiftEnd:null,actualClockOut:null};
  }
  const formula=await provenToilDurationTx(tx,ctx,p.employmentId,p.workedDate,{start:p.claimStart,end:p.claimEnd});
  const [emp] = await tx
    .select({ companyId: employment.companyId, country: company.country })
    .from(employment)
    .innerJoin(company, eq(company.id, employment.companyId))
    .where(eq(employment.id, p.employmentId))
    .limit(1);
  if (!emp) throw new ToilNotEligibleError('No employment on record for this request.');
  if(formula.kind==='formula'){emp.companyId=formula.companyId;emp.country=formula.country;}

  const policy = await extendedHoursPolicyForCompanyTx(tx, emp.companyId);
  // Gate 1 — the switch, first and alone, with r334's pre-r334 sentence unchanged.
  if (!policy.extendedHoursEnabled) throw new ToilNotEligibleError(WORKDAY_CASH_ONLY_MESSAGE);

  const day = formula.kind==='formula'?recordedToilDayFacts(formula):await extendedHoursDayForEmploymentTx(tx, p.employmentId, p.workedDate);
  // Gate 2 — Section B is for ORDINARY WORKING DAYS. A rest day, off day or public holiday belongs in
  // Section A, and the message says exactly that.
  if (day.kind !== 'workday') throw new LeaveCreditSectionMismatchError('B', [p.workedDate]);

  // Gate 3 — re-derived from the LIVE attendance row, never from what the claim line stored at submission,
  // so a shift end corrected between submission and approval still moves the floor. NO CAP IS APPLIED HERE
  // AND NONE IS APPLIED BELOW: `eligibleExtendedMinutes` is the whole of the arithmetic (r353, see its
  // header), and re-applying a ceiling of this path's own would be the reversed rule coming back in one
  // file out of three.
  // Gate 4 — the tiers. `extendedHoursCreditDays` is r334's, unmodified: break and grace come off first,
  // then 0.5 from the half-day figure and 1.0 from the full-day figure, rounded down, one day the cap.
  // r406 — Gates 3 and 4 run through `leaveCreditWindowCredit`, the one window → days step the employee
  // submit and HR's `grantLeaveCreditRows` share; Gate 2 above is what makes `ordinaryWorkingDay` true.
  if(formula.kind==='formula'&&formula.afterShiftMinutes===null)throw new ToilNotEligibleError('The claimed window requires recorded formula clock placement and shift end.');
  const { countedMinutes, days } = formula.kind==='formula'?extendedHoursCreditDays(formulaAfterShiftMinutes(formula),policy):leaveCreditWindowCredit({
    ordinaryWorkingDay: true,
    claimStart: p.claimStart,
    claimEnd: p.claimEnd,
    shiftEnd: day.shiftEnd,
    actualClockOut: day.actualClockOut,
    tiers: policy,
  });
  if (days <= 0) throw new ToilExtendedHoursBelowThresholdError(p.workedDate, countedMinutes, policy.extendedHalfDayMinutes);

  const res = await bankToilCreditTx(tx, ctx, {
    employmentId: p.employmentId,
    workedDate: p.workedDate,
    companyId: emp.companyId,
    country: emp.country,
    // ⚠️ MONEY — NULL on purpose. See the header.
    dayType: null,
    workedDayKind: 'workday',
    otMinutes: countedMinutes,
    declaredDays: days,
    approvedOn: p.approvedOn,
    requestedOn: p.requestedOn,
    firstScheduleConsent: p.firstScheduleConsent,
    source: 'employee_request',
    formulaClaimWindow:{start:p.claimStart,end:p.claimEnd},
  });
  return { ...res, eligibleMinutes: countedMinutes, shiftEnd: day.shiftEnd, actualClockOut: day.actualClockOut };
}

/**
 * RL Control Engine (0113) · auto-accrual on attendance approval. Called from `decideAttendanceCorrection`
 * inside the same tx when a rest-day/holiday correction is approved and the company opted in
 * (`autoAccrueOnApproval`). Authority is already established by the correction approver, so `requireDecideAuth`
 * is false. Eligibility refusals are swallowed (never block the approval); a hard error still propagates.
 * Returns whether a credit was minted. No-op (returns false) when TOIL is gated off.
 */
export async function maybeAutoAccrueOnApprovalTx(
  tx: Tx,
  ctx: SessionContext,
  p: {
    employmentId: string;
    workedDate: string;
    dayType: string | null;
    /** 00307068: the approved correction's own creation date — the employee's request date for the credit
     *  this approval banks. See the note in accrueToilTx for why it is passed rather than looked up. */
    requestedOn?: string;
  },
): Promise<boolean> {
  if (!toilEnabled(ctx)) return false;
  // A mixed policy source has no single credit classification. Its independently
  // replayed dated parts decide eligibility; the legacy label remains a legacy precheck.
  let eligibleDayType = RL_ELIGIBLE_DAY_TYPES.has(p.dayType as 'rest_day' | 'holiday');
  let dated:Awaited<ReturnType<typeof provenDatedToilQualificationTx>>=null;
  // Resolve the company policy gate (enabled + opted-in). RLS already scopes the row to this tenant.
  const [att] = await tx
    .select({ companyId: employment.companyId })
    .from(employment)
    .where(eq(employment.id, p.employmentId))
    .limit(1);
  if (!att) return false;
  try {
    dated=await provenDatedToilQualificationTx(tx,ctx,{employmentId:p.employmentId,date:p.workedDate,mixedOnly:true});
    if(dated)att.companyId=dated.companyId;
    else{
      if(!p.dayType)return false;
      const formula=await provenToilDurationTx(tx,ctx,p.employmentId,p.workedDate);
      if(formula.kind==='formula'){att.companyId=formula.companyId;eligibleDayType=RL_ELIGIBLE_DAY_TYPES.has(formula.recordedWorkedDayKind as 'rest_day'|'holiday');}
    }
  }catch(error){if(error instanceof ToilNotEligibleError)return false;throw error;}
  const [policy] = await tx.select().from(toilPolicy).where(eq(toilPolicy.companyId, att.companyId)).limit(1);
  if (!policy || !policy.enabled || !policy.autoAccrueOnApproval) return false;
  // r334 · THE DAY-TYPE PRE-FILTER MOVED BELOW THE POLICY READ, and only because it had to. It used to
  // return false for a workday before this function had any idea what the company's settings were, which
  // made the extended-hours switch unreachable from the auto path however it was set. Below the read, the
  // filter asks the honest question: a non-eligible day type is still refused outright UNLESS this company
  // has switched extended hours on, in which case `accrueToilTx` decides — and its own fork re-checks the
  // same flag, resolves an off day properly and applies the tiers. Byte-identical for every company with
  // the switch off, which is every company on release.
  if (!dated && !eligibleDayType && !policy.extendedHoursEnabled) return false;
  try {
    await accrueToilTx(tx, ctx, {
      employmentId: p.employmentId,
      workedDate: p.workedDate,
      requireDecideAuth: false,
      viaAutoApproval: true,
      requestedOn: p.requestedOn,
    });
    return true;
  } catch (e) {
    // Swallow the expected eligibility/duplicate refusals so auto-accrual never blocks an approval; rethrow
    // anything unexpected (a real failure should not be silently lost).
    if (
      e instanceof ToilNotEligibleError ||
      e instanceof ToilAlreadyAccruedError ||
      e instanceof ToilNoOvertimeError ||
      e instanceof ToilDisabledError
    ) {
      return false;
    }
    throw e;
  }
}

// ─── consumption → register (RL Control Engine, 0113) ────────────────────────────────────────────────
export type ConsumeReplacementResult = {
  /** days actually allocated against active accrual rows (≤ need; a shortfall logs an event, not a throw). */
  allocated: number;
  /** accruals that flipped fully to 'taken'. */
  fullyConsumed: number;
  /** the boundary accrual that took a partial debit and stayed active (at most one). */
  partiallyConsumed: number;
  /** need − allocated when there were not enough active accrual rows to cover the consumed days. */
  shortfall: number;
};

/**
 * RL Control Engine (0113) · decrement `toil_accrual` when a REPLACEMENT leave request is approved. Allocates
 * the consumed `need` days against `status='active'` rows FIFO by `expiresOn` then `workedDate`, summing
 * `daysCredited − daysTaken` until covered. Fully-consumed accruals flip to `'taken'` (and record
 * `takenByRequestId`); the boundary accrual stays `active` with its `daysTaken` incremented so the active
 * bucket nets correctly. This makes the register the authoritative active/expired source (the leave_ledger
 * debit is posted by the caller; this only updates the register). A shortfall (positive ledger balance but no
 * active rows to cover it — a legacy/ghost credit) allocates what exists and logs `toil.consumption.shortfall`
 * rather than throwing — the caller's ledger balance check already gated the request.
 */
export async function consumeReplacementLeaveTx(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; requestId: string; need: number; effectiveOn: string },
): Promise<ConsumeReplacementResult> {
  let remaining = round2(p.need);
  let allocated = 0;
  let fullyConsumed = 0;
  let partiallyConsumed = 0;
  if (remaining <= 0) return { allocated: 0, fullyConsumed: 0, partiallyConsumed: 0, shortfall: 0 };
  // r300 (3fb1a611) — AN EMPLOYEE WHO NEVER HELD A CREDIT HAS NO REGISTER TO KEEP IN STEP, so nothing is read,
  // written or flagged: the shortfall event below exists for a register that COULD NOT cover the leave, not for
  // one that was never used. Since finalizeLeaveApproval reads the type's role, every Replacement Leave approval
  // on a role-classified type reaches here — on a tenant without Leave Credit that is every one of them, and
  // main never ran this at all for such a type. The same probe gates restoreReplacementLeaveTx.
  if (!(await employmentHoldsCreditsTx(tx, ctx.tenantId, p.employmentId))) {
    return { allocated: 0, fullyConsumed: 0, partiallyConsumed: 0, shortfall: remaining };
  }

  const active = await tx
    .select({
      id: toilAccrual.id,
      daysCredited: toilAccrual.daysCredited,
      daysTaken: toilAccrual.daysTaken,
      workedDate: toilAccrual.workedDate,
      expiresOn: toilAccrual.expiresOn,
    })
    .from(toilAccrual)
    .where(and(eq(toilAccrual.employmentId, p.employmentId), eq(toilAccrual.status, 'active')))
    .orderBy(asc(toilAccrual.expiresOn), asc(toilAccrual.workedDate), asc(toilAccrual.id));

  for (const a of active) {
    if (remaining <= 0) break;
    const credited = Number(a.daysCredited);
    const alreadyTaken = Number(a.daysTaken);
    const free = round2(credited - alreadyTaken);
    if (free <= 0) continue;
    const take = round2(Math.min(free, remaining));
    const newTaken = round2(alreadyTaken + take);
    const fully = newTaken >= credited - 1e-9; // float-safe: this accrual is now fully consumed
    // r299 fix pass — guarded on the state just read, the mirror of reverseLeaveCredit's guard: an approval
    // racing an HR reversal must not flip a REVERSED credit back to taken. A lot that changed underneath is
    // skipped and the next lot (or the shortfall event) covers the leave.
    const consumedRow = await tx
      .update(toilAccrual)
      .set({
        daysTaken: newTaken.toFixed(2),
        ...(fully ? { status: 'taken' as ToilAccrualStatus, takenByRequestId: p.requestId } : {}),
      })
      .where(and(eq(toilAccrual.id, a.id), eq(toilAccrual.status, 'active'), eq(toilAccrual.daysTaken, a.daysTaken)))
      .returning({ id: toilAccrual.id });
    if (consumedRow.length !== 1) continue;
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'toil-accrual',
      aggregateId: a.id,
      eventType: 'toil.consumed',
      actor: actorOf(ctx),
      subjectEmploymentId: p.employmentId,
      payload: { requestId: p.requestId, daysConsumed: take, daysTaken: newTaken, fullyConsumed: fully, workedDate: a.workedDate, effectiveOn: p.effectiveOn },
    });
    allocated = round2(allocated + take);
    remaining = round2(remaining - take);
    if (fully) fullyConsumed += 1;
    else partiallyConsumed += 1;
  }

  const shortfall = round2(Math.max(0, remaining));
  if (shortfall > 0) {
    // A positive REPLACEMENT ledger balance with no active accrual to back it (legacy/ghost credit). The
    // ledger debit already covered the leave; we only flag the register bookkeeping gap, never throw.
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'toil-accrual',
      aggregateId: p.requestId,
      eventType: 'toil.consumption.shortfall',
      actor: actorOf(ctx),
      subjectEmploymentId: p.employmentId,
      payload: { requestId: p.requestId, need: p.need, allocated, shortfall, effectiveOn: p.effectiveOn },
    });
  }
  return { allocated, fullyConsumed, partiallyConsumed, shortfall };
}

// ─── cancellation give-back: the inverse of consumption (3fb1a611, r299) ───────────────────────────────

/**
 * A cancellation that would have to give a credit back to a lot that can no longer hold one — it expired,
 * was paid out, or was reversed since the leave used it. Typed so core/leave.ts can re-type it onto
 * `LeaveCancellationNotAllowedError` and the reason reaches the person cancelling.
 */
export type RestoreBlock = {
  /** The credit's date worked (null when the credit itself could not be read). */
  workedDate: string | null;
  expiresOn: string | null;
  state: 'expired' | 'paid_out' | 'reversed' | 'missing' | 'unreadable';
};
export class ReplacementLeaveRestoreBlockedError extends Error {
  /** Every credit that blocks the give-back, so a screen can name each one in the reader's language. */
  readonly blocked: RestoreBlock[];
  constructor(msg: string, blocked: RestoreBlock[] = []) {
    super(msg);
    this.name = 'ReplacementLeaveRestoreBlockedError';
    this.blocked = blocked;
  }
}

export type RestoreReplacementResult = {
  /** days actually given back to the register (≤ need). */
  restored: number;
  /** credit lots that took some of it back. */
  lotsRestored: number;
  /** of those, the ones that flipped 'taken' back to 'active'. */
  reactivated: number;
  /** need − restored: days the LEDGER gives back that the register never held (a ghost credit was spent). */
  shortfall: number;
};

/**
 * The request a Replacement Leave's consumption was RECORDED against.
 *
 * Consumption runs once, at final approval, against the request being approved (finalizeLeaveApproval —
 * per-date partial approval is refused for replacement leave, so there is exactly one such request). A
 * partial cancellation later SPLITS that request: the original row id is reused for the first segment and
 * the other segments become new rows. Since 3fb1a611 each new row's `leave-request.split` event names the
 * row it was split from (`splitFromRequestId`), so following that chain from any surviving segment arrives
 * back at the request the `toil.consumed` events carry. Replacement leave could not be cancelled at all
 * before this round, so no replacement split exists without that field.
 */
/**
 * Has this employment ever held a Leave Credit that could have been used? A REVERSED credit cannot have been
 * (reverseLeaveCredit refuses a used one), so it is excluded — which is also exactly the predicate of the partial
 * toil_accrual_emp_date_uq index (tenant_id, employment_id, worked_date) WHERE status <> 'reversed', so this is
 * one index probe rather than a scan.
 */
export async function employmentHoldsCreditsTx(tx: Tx, tenantId: string, employmentId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: toilAccrual.id })
    .from(toilAccrual)
    .where(and(eq(toilAccrual.tenantId, tenantId), eq(toilAccrual.employmentId, employmentId), ne(toilAccrual.status, 'reversed')))
    .limit(1);
  return row != null;
}

/**
 * The request a (possibly split) leave row descends from: follow each `leave-request.split` event's
 * `splitFromRequestId` back until a row that was not cut from another. EXPORTED for r301 (83511d3b): a
 * cancellation of a split survivor copies the approval chain of that same root request (core/leave.ts
 * requestLeaveCancellation) — one lineage walk, not two.
 */
export async function consumptionRootRequestIdTx(tx: Tx, ctx: SessionContext, requestId: string): Promise<string> {
  let current = requestId;
  // Bounded: a split chain is one hop per cancellation, and a cycle is impossible (a new row cannot be split
  // from itself), but a loop that trusts data to terminate is a loop that one day will not.
  for (let hop = 0; hop < 64; hop++) {
    const [ev] = await tx
      .select({ from: sql<string | null>`${domainEvent.payload} ->> 'splitFromRequestId'` })
      .from(domainEvent)
      .where(
        and(
          eq(domainEvent.tenantId, ctx.tenantId),
          eq(domainEvent.eventType, 'leave-request.split'),
          eq(domainEvent.aggregateId, current),
        ),
      )
      .orderBy(asc(domainEvent.sequence))
      .limit(1);
    if (!ev?.from) return current;
    current = ev.from;
  }
  return current;
}

type RestoreLot = {
  id: string;
  daysCredited: string;
  daysTaken: string;
  status: ToilAccrualStatus;
  expiresOn: string;
  workedDate: string;
};

/**
 * THE READ-ONLY HALF of `restoreReplacementLeaveTx`: which lots would take the credit back, and a refusal —
 * naming every blocking credit and its expiry date — if any of them no longer can. Writes nothing.
 *
 * Ported from build/r279-credit (13d9e3bb, cross-check 8aafa414) and changed in one respect: the allocation
 * is read against the CONSUMPTION ROOT (see `consumptionRootRequestIdTx`), not the request id handed in, so
 * a segment that survived an earlier partial cancellation gives back what its original request took.
 *
 * WHERE THE ALLOCATION COMES FROM. Consumption records the FIFO split in one place only: one `toil.consumed`
 * event per lot, `{ requestId, daysConsumed }`, the lot as aggregate. The register cannot answer "how much
 * did THIS request take from THIS lot" (`taken_by_request_id` is set only on a lot consumed in full), so the
 * events are read; `domain_event` is append-only and carries `sequence` for a deterministic order.
 *
 * REVERSE FIFO: consumption walks earliest-expiry first, the give-back walks the same list backwards, so the
 * employee gets back the credit with the most life left in it.
 */
async function planReplacementLeaveRestore(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; requestId: string; need: number; asOf: string },
): Promise<{ root: string; plan: { accrualId: string; take: number }[]; byId: Map<string, RestoreLot> }> {
  // r299 fix pass — AN EMPLOYEE WHO NEVER HELD A CREDIT HAS NOTHING TO GIVE BACK, so nothing below is read. The
  // event reads that follow filter domain_event by event type and JSON payload, which no index serves, and since
  // finalizeLeaveApproval reads the type's ROLE every cancellation of a role-classified Replacement Leave reaches
  // here — including on a tenant without the module, where the register is empty.
  if (!(await employmentHoldsCreditsTx(tx, ctx.tenantId, p.employmentId))) {
    return { root: p.requestId, plan: [], byId: new Map() };
  }
  const root = await consumptionRootRequestIdTx(tx, ctx, p.requestId);

  // 1 · what the root request took, per lot, in the order it took it.
  const consumed = await tx
    .select({
      accrualId: domainEvent.aggregateId,
      days: sql<string>`${domainEvent.payload} ->> 'daysConsumed'`,
      seq: domainEvent.sequence,
    })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.tenantId, ctx.tenantId),
        eq(domainEvent.eventType, 'toil.consumed'),
        sql`${domainEvent.payload} ->> 'requestId' = ${root}`,
      ),
    )
    .orderBy(asc(domainEvent.sequence));

  // 2 · what earlier give-backs of the same root already returned (partial cancellation is iterative).
  const restoredAlready = await tx
    .select({ accrualId: domainEvent.aggregateId, days: sql<string>`${domainEvent.payload} ->> 'daysRestored'` })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.tenantId, ctx.tenantId),
        eq(domainEvent.eventType, 'toil.restored'),
        sql`${domainEvent.payload} ->> 'requestId' = ${root}`,
      ),
    );
  const backBy = new Map<string, number>();
  for (const r of restoredAlready) backBy.set(r.accrualId, round2((backBy.get(r.accrualId) ?? 0) + Number(r.days ?? 0)));

  // 2b · THE CROSS-CHECK (8aafa414). A caller who can see the register but not the events would find no
  // allocation, restore nothing and hand the ledger credit back with no lot behind it — the ghost credit this
  // function exists to prevent. `taken_by_request_id` is the independent witness: a lot stamped with the
  // root that the events did not account for means the event record could not be read whole, so refuse.
  const stamped = await tx
    .select({ id: toilAccrual.id, workedDate: toilAccrual.workedDate })
    .from(toilAccrual)
    .where(eq(toilAccrual.takenByRequestId, root));
  const seen = new Set(consumed.map((c) => c.accrualId));
  const unaccounted = stamped.filter((r) => !seen.has(r.id));
  if (unaccounted.length > 0) {
    throw new ReplacementLeaveRestoreBlockedError(
      `this replacement leave cannot be given back: the record of which credits it used could not be read in full (${unaccounted
        .map((r) => r.workedDate)
        .join(', ')}). An HR administrator can cancel it.`,
      unaccounted.map((r) => ({ workedDate: r.workedDate, expiresOn: null, state: 'unreadable' as const })),
    );
  }

  // 3 · the plan, built whole before any write so the refusal names every blocking lot at once.
  const plan: { accrualId: string; take: number }[] = [];
  const byId = new Map<string, RestoreLot>();
  let remaining = round2(p.need);
  for (let i = consumed.length - 1; i >= 0 && remaining > 0; i--) {
    const c = consumed[i];
    const available = round2(Number(c.days ?? 0) - (backBy.get(c.accrualId) ?? 0));
    if (available <= 0) continue;
    const take = round2(Math.min(available, remaining));
    plan.push({ accrualId: c.accrualId, take });
    // Consumed twice from the same lot is not possible (one event per lot per approval), but the running
    // back-off keeps a duplicate from being planned twice if it ever were.
    backBy.set(c.accrualId, round2((backBy.get(c.accrualId) ?? 0) + take));
    remaining = round2(remaining - take);
  }

  if (plan.length > 0) {
    const rows = await tx
      .select({
        id: toilAccrual.id,
        daysCredited: toilAccrual.daysCredited,
        daysTaken: toilAccrual.daysTaken,
        status: toilAccrual.status,
        expiresOn: toilAccrual.expiresOn,
        workedDate: toilAccrual.workedDate,
      })
      .from(toilAccrual)
      .where(inArray(toilAccrual.id, plan.map((x) => x.accrualId)));
    for (const r of rows) byId.set(r.id, r as RestoreLot);

    // 3b · THE REFUSAL, per lot, with the date. Three ways a lot stops being able to hold a credit: swept to
    // 'lapsed', settled to 'converted_to_pay', or past its frozen expiry and not yet swept (the sweep is a
    // manual admin action). Re-crediting an expired lot for a First-Schedule employee would hand the next
    // sweep a day to convert to CASH — a cancellation silently creating a payroll liability.
    const blocked: string[] = [];
    const blocks: RestoreBlock[] = [];
    for (const step of plan) {
      const row = byId.get(step.accrualId);
      if (!row) {
        blocked.push('a credit behind this leave no longer exists');
        blocks.push({ workedDate: null, expiresOn: null, state: 'missing' });
        continue;
      }
      if (row.status === 'lapsed' || row.status === 'converted_to_pay') {
        blocked.push(
          `the credit earned on ${row.workedDate} ${row.status === 'lapsed' ? 'expired' : 'was paid out when it expired'} on ${row.expiresOn}`,
        );
        blocks.push({ workedDate: row.workedDate, expiresOn: row.expiresOn, state: row.status === 'lapsed' ? 'expired' : 'paid_out' });
        continue;
      }
      if (row.status === 'reversed') {
        blocked.push(`the credit earned on ${row.workedDate} has been reversed`);
        blocks.push({ workedDate: row.workedDate, expiresOn: row.expiresOn, state: 'reversed' });
        continue;
      }
      if (row.expiresOn < p.asOf) {
        blocked.push(`the credit earned on ${row.workedDate} expired on ${row.expiresOn}`);
        blocks.push({ workedDate: row.workedDate, expiresOn: row.expiresOn, state: 'expired' });
      }
    }
    if (blocked.length > 0) {
      throw new ReplacementLeaveRestoreBlockedError(
        `this replacement leave cannot be given back: ${[...new Set(blocked)].join('; ')}`,
        blocks,
      );
    }
  }
  return { root, plan, byId };
}

/**
 * "Could this Replacement Leave be given back today?" — the read-only gate the employee's cancellation
 * REQUEST runs, so the refusal lands on the employee's own screen rather than days later under a manager's
 * approval button. Throws `ReplacementLeaveRestoreBlockedError`; returns silently otherwise, including when
 * the register holds nothing to give back (a ghost credit is cancellable: the ledger gave, the ledger takes back).
 */
export async function assertReplacementLeaveRestorableTx(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; requestId: string; need: number; asOf: string },
): Promise<void> {
  if (round2(p.need) <= 0) return;
  await planReplacementLeaveRestore(tx, ctx, p);
}

/**
 * 3fb1a611 (r299) · GIVE THE CREDIT BACK when an approved Replacement Leave is cancelled — the inverse of
 * `consumeReplacementLeaveTx`, and the reason approved replacement leave could not be cancelled at all
 * before this round (core/leave.ts refused it three times over, correctly: giving the DAY back through the
 * ledger without giving the CREDIT back to the register leaves a balance with no lot behind it).
 *
 * The caller has already written the ledger give-back; this updates the register only. A lot that was fully
 * consumed returns to 'active' and releases `taken_by_request_id`. Refuses the whole give-back, naming every
 * blocking credit and its expiry date, rather than half-restoring (see `planReplacementLeaveRestore`).
 * No register rows to give back is NOT an error: it logs `toil.restore.shortfall`, mirroring consumption.
 */
export async function restoreReplacementLeaveTx(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; requestId: string; need: number; effectiveOn: string; asOf: string },
): Promise<RestoreReplacementResult> {
  const need = round2(p.need);
  if (need <= 0) return { restored: 0, lotsRestored: 0, reactivated: 0, shortfall: 0 };
  // r299 fix pass — no register, no shortfall to record: the leave was never paid for with credits.
  if (!(await employmentHoldsCreditsTx(tx, ctx.tenantId, p.employmentId))) {
    return { restored: 0, lotsRestored: 0, reactivated: 0, shortfall: need };
  }
  const { root, plan, byId } = await planReplacementLeaveRestore(tx, ctx, { ...p, need });

  let restored = 0;
  let reactivated = 0;
  // Several steps can land on one lot only through a duplicate event; track the live tally so a second step
  // subtracts from what the first left, never from the stale read.
  const takenNow = new Map<string, number>();
  for (const step of plan) {
    const row = byId.get(step.accrualId)!;
    const before = takenNow.get(row.id) ?? Number(row.daysTaken);
    const newTaken = round2(Math.max(0, before - step.take));
    takenNow.set(row.id, newTaken);
    const wasTaken = row.status === 'taken';
    await tx
      .update(toilAccrual)
      .set({
        daysTaken: newTaken.toFixed(2),
        ...(wasTaken ? { status: 'active' as ToilAccrualStatus, takenByRequestId: null } : {}),
        updatedAt: new Date(),
      })
      .where(eq(toilAccrual.id, row.id));
    if (wasTaken) {
      row.status = 'active';
      reactivated += 1;
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'toil-accrual',
      aggregateId: row.id,
      eventType: 'toil.restored',
      actor: actorOf(ctx),
      subjectEmploymentId: p.employmentId,
      payload: {
        // The CONSUMPTION ROOT, so a later give-back of another segment of the same leave subtracts this one.
        requestId: root,
        cancelledRequestId: p.requestId,
        daysRestored: step.take,
        daysTaken: newTaken,
        reactivated: wasTaken,
        workedDate: row.workedDate,
        expiresOn: row.expiresOn,
        effectiveOn: p.effectiveOn,
      },
    });
    restored = round2(restored + step.take);
  }

  const shortfall = round2(Math.max(0, need - restored));
  if (shortfall > 0) {
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'toil-accrual',
      aggregateId: p.requestId,
      eventType: 'toil.restore.shortfall',
      actor: actorOf(ctx),
      subjectEmploymentId: p.employmentId,
      payload: { requestId: root, cancelledRequestId: p.requestId, need, restored, shortfall, effectiveOn: p.effectiveOn },
    });
  }
  return { restored, lotsRestored: plan.length, reactivated, shortfall };
}

// ─── Leave Credit: HR adds, previews and reverses credits (3fb1a611, r299) ─────────────────────────────

/** A Leave Credit action refused for a reason the screen should show as-is. */
export class LeaveCreditError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'LeaveCreditError';
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Is the caller an administrator FOR THIS EMPLOYEE'S COMPANY? (`app.can_admin_employment`, migration 0016.)
 *
 * Asked explicitly by the three HR actions below because migration 0469 WIDENED the register's write policy to
 * admit a non-self line manager (so approvals can write it). `isAdminCtx` only says "an admin somewhere": an
 * hr_admin scoped to company A who also manages someone in company B would otherwise pass it AND the widened
 * RLS for that B employee. Adding, previewing and reversing a credit are HR powers for the employee's own
 * company, so they are refused here in the service rather than left to a policy that now answers a different
 * question.
 */
async function assertAdminForEmploymentTx(tx: Tx, employmentId: string, action: string): Promise<void> {
  const res = await tx.execute(sql`SELECT app.can_admin_employment(${employmentId}::uuid) AS ok`);
  if (!(res as unknown as { ok: boolean }[])[0]?.ok) {
    throw new ToilSweepForbiddenError(`Only an HR administrator for this employee's company may ${action}.`);
  }
}

/**
 * r300 (3fb1a611) — HAS PAYROLL BEEN STARTED, ANYWHERE IN THE TENANT, FOR THE DATE'S MONTH OR THE NEXT?
 *
 * A credit and that day's overtime pay are mutually exclusive, but payroll honours that only at PREFILL time:
 * `payroll_input.overtime_amount` is a per-batch aggregate with no per-day attribution, a re-run prefill updates
 * only employees who still have overtime rows (it never zeroes a stale figure), a processed run is not
 * re-prefilled and a closed one cannot be written. The r300 verifier measured every shape of the r299 draft
 * allowance paying the day twice (add after a prefill) or not at all (reverse after one), and a transferred
 * employee's OLD company paying overtime the new company then suppressed. So HR's add and reverse are REFUSED on
 * a date with recorded overtime once any run exists for the date's month or the next (a cut-off schedule can
 * carry late-month overtime forward) — draft included, any company. Conservative by design: it can refuse a
 * sister company's employee, and HR's remedy is to act before payroll starts or delete a draft first.
 *
 * Asked through app.payroll_run_exists_for_periods (migration 0470, SECURITY DEFINER): payroll_batch RLS shows a
 * run only to an admin for its company, so asking under RLS would let a company-scoped admin miss a sister
 * company's run. The function answers yes/no for the caller's tenant and reveals nothing else.
 */
async function payrollStartedForDateTx(tx: Tx, workedDate: string): Promise<boolean> {
  return payrollStartedForDatesTx(tx,[workedDate]);
}

/** Each proven dated quantity can fall in its own month or the following cutoff run.
 * Ask the existing tenant-wide owner once for their union; the source label alone can
 * miss a next-month allocation carried into the run after that. No Payroll rows leak. */
async function payrollStartedForDatesTx(tx:Tx,dates:readonly string[]):Promise<boolean>{
  const periods=new Set<string>();
  for(const date of dates){
    const [year,month]=date.slice(0,7).split('-').map(Number);
    periods.add(date.slice(0,7));
    periods.add(month===12?`${year+1}-01`:`${year}-${String(month+1).padStart(2,'0')}`);
  }
  const ordered=[...periods].sort();
  const res=await tx.execute(sql`SELECT app.payroll_run_exists_for_periods(
    ARRAY[${sql.join(ordered.map(period=>sql`${period}`),sql`, `)}]::text[]) AS started`);
  return (res as unknown as {started:boolean}[])[0]?.started===true;
}

/**
 * r299 fix pass — HR may not add or reverse a Leave Credit on THEIR OWN record. Cancelling leave (core/leave.ts)
 * and approvals already refuse the self case; a credit is worse, because for an employee within the First
 * Schedule it becomes cash on expiry and the HR form ticks the consent box. Refused in the service, whatever
 * RLS would allow.
 */
function assertNotOwnRecord(ctx: SessionContext, employeePersonId: string | null | undefined, action: string): void {
  if (ctx.personId && employeePersonId && ctx.personId === employeePersonId) {
    throw new ToilSweepForbiddenError(`You cannot ${action} on your own record. Another HR administrator must do it.`);
  }
}

/** Recorded overtime on one attendance day (0 when there is no row). */
async function overtimeMinutesOnTx(tx: Tx, employmentId: string, date: string): Promise<number> {
  const [att] = await tx
    .select({ otMinutes: attendance.otMinutes })
    .from(attendance)
    .where(and(eq(attendance.employmentId, employmentId), eq(attendance.attendanceDate, date)))
    .limit(1);
  return Math.max(0, att?.otMinutes ?? 0);
}

/**
 * r334 · what an ordinary working day would earn under this company's extended-hours settings, from the day's
 * OWN stored figures. Returns `null` when there is no attendance row at all — a day nobody clocked has no
 * extended hours to measure, which is a different answer from "measured, and it earned nothing".
 *
 * One reader, two callers (the Add form's preview and its save), so the form can never show a tier the save
 * would then disagree with. The arithmetic itself lives in the two pure functions above.
 */
async function extendedHoursOnTx(
  tx: Tx,
  employmentId: string,
  date: string,
  policy: ExtendedHoursPolicy,
): Promise<{ extendedMinutes: number; countedMinutes: number; days: number } | null> {
  const [att] = await tx
    .select({ otMinutes: attendance.otMinutes, calcTrace: attendance.calcTrace })
    .from(attendance)
    .where(and(eq(attendance.employmentId, employmentId), eq(attendance.attendanceDate, date)))
    .limit(1);
  if (!att) return null;
  const extendedMinutes = extendedMinutesAfterShiftEnd(att);
  return { extendedMinutes, ...extendedHoursCreditDays(extendedMinutes, policy) };
}

export type LeaveCreditPreview = {
  workedDayKind: ToilWorkedDayKind;
  /**
   * false ⇒ this date cannot earn a credit and the Add form refuses it.
   *
   * r334 — no longer simply "not a working day". An ordinary working day IS eligible when the company has
   * switched extended hours on AND the day actually cleared the half-day threshold; `extendedHoursDays`
   * below says which, so the form can tell "wrong kind of day" from "not enough extended hours" and say the
   * right sentence for each.
   */
  eligibleDay: boolean;
  /** r334 · the company's "Extended hours on working day" switch. Only meaningful on a workday. */
  extendedHoursEnabled: boolean;
  /** r334 · minutes past the scheduled shift end that COUNT, after the break and grace deductions. NULL
   *  when the date is not an ordinary working day, the switch is off, or nothing was clocked. */
  extendedHoursMinutes: number | null;
  /** r334 · the tier those minutes earn (0.5 / 1). NULL when nothing is earned — the form then says how far
   *  short the day fell rather than offering a Save the service would refuse. The Add form PINS the credit
   *  amount to this figure, and `grantLeaveCredit` refuses any other. */
  extendedHoursDays: number | null;
  /** ⚠️ MONEY: overtime already recorded on the date. A credit suppresses its pay (EXCLUDE_TOIL_BANKED_DAYS). */
  overtimeMinutes: number;
  /** The policy's expiry counted from today — what the form pre-fills. NULL when the company has no enabled policy. */
  defaultExpiresOn: string | null;
  policyEnabled: boolean;
  /** Within the First Schedule: a credit needs the company override AND the employee's recorded agreement. */
  firstSchedule: boolean;
  /** cc6006e7 · no current salary on record: no credit until HR adds it. */
  salaryMissing: boolean;
  allowFirstSchedule: boolean;
  /** An unreversed credit already exists for this employee and date. */
  alreadyCredited: boolean;
};

/**
 * What the Add Leave Credit form shows BEFORE save, for one employee and date: the kind of day, whether
 * overtime is already recorded on it (and so would stop being paid), the default expiry, and whether the
 * statutory floor applies. Read-only; admin-only because it reads a wage-derived fact.
 */
export async function previewLeaveCredit(
  ctx: SessionContext,
  p: { employmentId: string; workedDate: string; approvedOn?: Date },
): Promise<LeaveCreditPreview> {
  if (!isAdminCtx(ctx)) throw new ToilSweepForbiddenError('Only an HR administrator may add a Replacement Credit.');
  if (!ISO_DATE.test(p.workedDate)) throw new LeaveCreditError('Enter a valid date worked.');
  return withTenant(ctx, async (tx) => {
    await assertAdminForEmploymentTx(tx, p.employmentId, 'add a Replacement Credit');
    const [emp] = await tx
      .select({ companyId: employment.companyId, country: company.country, personId: employment.personId })
      .from(employment)
      .innerJoin(company, eq(company.id, employment.companyId))
      .where(eq(employment.id, p.employmentId))
      .limit(1);
    if (!emp) throw new LeaveCreditError('That employee could not be found.');
    assertNotOwnRecord(ctx, emp.personId, 'add a Replacement Credit');
    const formula=await provenToilDurationTx(tx,ctx,p.employmentId,p.workedDate);
    if(formula.kind==='formula'){emp.companyId=formula.companyId;emp.country=formula.country;}
    const kind = formula.kind==='formula'?formula.recordedWorkedDayKind:await resolveWorkedDayKindTx(tx, p.employmentId, p.workedDate);
    const [policy] = await tx.select().from(toilPolicy).where(eq(toilPolicy.companyId, emp.companyId)).limit(1);
    const approvedOnDate = todayInKualaLumpur(p.approvedOn ?? new Date());
    const [dupe] = await tx
      .select({ id: toilAccrual.id })
      .from(toilAccrual)
      .where(
        and(
          eq(toilAccrual.employmentId, p.employmentId),
          eq(toilAccrual.workedDate, p.workedDate),
          ne(toilAccrual.status, 'reversed'),
        ),
      )
      .limit(1);
    // r334 · only ever measured for an ordinary working day whose company has the switch on. A rest day, an
    // off day and a public holiday are unchanged: they answer null here and stay eligible on their own rule.
    const extended =
      kind === 'workday' && policy?.extendedHoursEnabled
        ? formula.kind==='formula'?(formula.afterShiftMinutes===null?null:extendedHoursCreditDays(formula.afterShiftMinutes,policy)):await extendedHoursOnTx(tx, p.employmentId, p.workedDate, policy)
        : null;
    const standing = await firstScheduleStandingTx(tx, { employmentId: p.employmentId, country: emp.country, asOf: p.workedDate });
    return {
      workedDayKind: kind,
      eligibleDay: kind !== 'workday' || (extended != null && extended.days > 0),
      extendedHoursEnabled: policy?.extendedHoursEnabled === true,
      extendedHoursMinutes: extended?.countedMinutes ?? null,
      extendedHoursDays: extended != null && extended.days > 0 ? extended.days : null,
      overtimeMinutes: formula.kind==='formula'?formula.minutes:await overtimeMinutesOnTx(tx, p.employmentId, p.workedDate),
      // The same arithmetic bankToilCreditTx applies on save (approval instant → resolveExpiry), so the date
      // the form pre-fills is the date an untouched save freezes.
      // 29246f3d stage 2: counted from the company's basis; nobody applied for an HR-added credit, so Submitted Date is the
      // date worked here, as on save.
      defaultExpiresOn: policy?.enabled
        ? resolveExpiry(expiryAnchor(policy, { workedDate: p.workedDate, requestedOn: p.workedDate, approvedOnDate }), policy)
        : null,
      policyEnabled: policy?.enabled === true,
      firstSchedule: standing === 'protected',
      salaryMissing: standing === 'unknown',
      allowFirstSchedule: policy?.allowFirstScheduleEligible === true,
      alreadyCredited: dupe != null,
    };
  });
}

export type GrantLeaveCreditResult = AccrueToilResult & {
  workedDayKind: ToilWorkedDayKind;
  /** ⚠️ MONEY: the overtime minutes on the worked date whose pay this credit has just suppressed (0 if none). */
  overtimeSuppressedMinutes: number;
};

/**
 * 3fb1a611 (r299) · + ADD LEAVE CREDIT — HR adds a credit for a day an employee worked and never claimed.
 * Ported from build/r279-credit's grantToilCreditManually (13d9e3bb, 07a0a69a), with the approved plan's rules:
 *
 *  · ADMIN, for the employee's company. `isAdminCtx` here; the register INSERT's RLS (`can_admin_employment`
 *    or a non-self line manager, migration 0469) is the company-scoped check underneath, and an hr_admin
 *    scoped to another company cannot see the employment at all.
 *  · MODULE-GATED. Adding a credit is accrual — a new obligation — so it sits with `accrueToil`, not with the
 *    two settlement sweeps.
 *  · A DATE WORKED IS REQUIRED, not in the future, and it must be a REST DAY, OFF DAY OR PUBLIC HOLIDAY for
 *    that employee — the same rule the employee's own request now meets. An ordinary working day is refused.
 *  · THE FIRST SCHEDULE FLOOR IS NOT BYPASSED. Everything below goes through `bankToilCreditTx`, the executor
 *    every earning path shares: an employee at or below the wage ceiling needs the company override AND their
 *    own recorded agreement (`firstScheduleConsent`), exactly as on the request path.
 *  · EXPIRY defaults to the policy's period counted from today; HR may type another, never before the date
 *    worked.
 *  · ⚠️ MONEY: if the date carries recorded overtime, this credit SUPPRESSES that overtime's pay
 *    (core/payroll.ts EXCLUDE_TOIL_BANKED_DAYS, both reads, unconditional). The form says so before save
 *    (`previewLeaveCredit`); the figure comes back here too so the banner can repeat it.
 */
export async function grantLeaveCredit(
  ctx: SessionContext,
  p: {
    employmentId: string;
    workedDate: string;
    days: number;
    reason: string;
    remarks?: string;
    /** Typed by HR; omitted ⇒ the policy's period counted from the approval (today). */
    expiresOn?: string;
    firstScheduleConsent?: boolean;
    /** Injected for tests; the tenant-local date the "not in the future" check is judged against. */
    today?: string;
    approvedOn?: Date;
  },
): Promise<GrantLeaveCreditResult> {
  p=structuredClone(p);
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  if (!isAdminCtx(ctx)) throw new ToilSweepForbiddenError('Only an HR administrator may add a Replacement Credit.');
  assertModuleEnabled(ctx, 'toil');
  const today = p.today ?? todayInKualaLumpur();
  const days = round2(Number(p.days));
  if (!Number.isFinite(days) || days <= 0 || days > 366)
    throw new LeaveCreditError('The credit amount must be more than 0 and no more than 366 days.');
  const reason = p.reason?.trim();
  if (!reason) throw new LeaveCreditError('A reason is required when adding a Replacement Credit.');
  if (!ISO_DATE.test(p.workedDate ?? '')) throw new LeaveCreditError('Enter the date worked.');
  if (p.workedDate > today) throw new LeaveCreditError('The date worked cannot be in the future.');
  const expiresOn = p.expiresOn?.trim() || undefined;
  if (expiresOn !== undefined) {
    if (!ISO_DATE.test(expiresOn)) throw new LeaveCreditError('Enter a valid expiry date.');
    if (expiresOn < p.workedDate) throw new LeaveCreditError('The expiry date cannot be before the date worked.');
  }

  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
    await assertAdminForEmploymentTx(tx, p.employmentId, 'add a Replacement Credit');
    // This command can create the replacement catalogue type as well as bank credit.
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLeaveDependenciesTx(tx,ctx.tenantId,[p.employmentId]);
    const [emp] = await tx
      .select({
        companyId: employment.companyId,
        country: company.country,
        personId: employment.personId,
        hiredOn: employment.hiredOn,
        terminatedOn: employment.terminatedOn,
      })
      .from(employment)
      .innerJoin(company, eq(company.id, employment.companyId))
      .where(eq(employment.id, p.employmentId))
      .limit(1);
    if (!emp) throw new LeaveCreditError('That employee could not be found.');
    assertNotOwnRecord(ctx, emp.personId, 'add a Replacement Credit');
    // r299 fix pass — a credit is for a day the employee WORKED for this employment.
    if (p.workedDate < emp.hiredOn || (emp.terminatedOn != null && p.workedDate > emp.terminatedOn)) {
      throw new LeaveCreditError(`The date worked must fall within this employee's service (${emp.hiredOn} onwards${emp.terminatedOn ? `, until ${emp.terminatedOn}` : ''}).`);
    }
    const formula=await provenToilDurationTx(tx,ctx,p.employmentId,p.workedDate);
    if(formula.kind==='formula'){emp.companyId=formula.companyId;emp.country=formula.country;}
    const kind = formula.kind==='formula'?formula.recordedWorkedDayKind:await resolveWorkedDayKindTx(tx, p.employmentId, p.workedDate);
    // ── r334 928f0454 · AN ORDINARY WORKING DAY, BEHIND THE SWITCH ──────────────────────────────────────
    //
    // Switch off (and every company with no saved policy) ⇒ `ToilOrdinaryWorkingDayError`, byte for byte as
    // before. Switch on ⇒ the day is measured, and HR's typed credit must EQUAL the tier the day earned.
    //
    // WHY THE TYPED FIGURE IS CHECKED RATHER THAN OVERWRITTEN. This form lets HR type any amount from 0.5 to
    // 366 days, and on a rest day that freedom is the point — there is no measurement to contradict. On a
    // working day there IS one, and the reporter's rule is "tiers, rounded DOWN, no partial credit, cap per
    // day". Silently replacing what HR typed with the tier would move a number on a form that suppresses
    // overtime pay without saying so; accepting what they typed would let a 4-hour day be banked as three.
    // Refusing and NAMING the tier is the only one of the three that neither hides nor invents. The Add
    // dialog pins the field to the same figure, so this fires only on a bypass or a stale form.
    let extendedCounted: number | null = null;
    if (kind === 'workday') {
      const [policy] = await tx.select().from(toilPolicy).where(eq(toilPolicy.companyId, emp.companyId)).limit(1);
      if (!policy?.extendedHoursEnabled) throw new ToilOrdinaryWorkingDayError([p.workedDate]);
      if(formula.kind==='formula'&&formula.afterShiftMinutes===null)throw new ToilNotEligibleError('Recorded formula clock placement and shift end are required.');
      const extended = formula.kind==='formula'?extendedHoursCreditDays(formulaAfterShiftMinutes(formula),policy):await extendedHoursOnTx(tx, p.employmentId, p.workedDate, policy);
      if (!extended || extended.days <= 0) {
        throw new ToilExtendedHoursBelowThresholdError(p.workedDate, extended?.countedMinutes ?? 0, policy.extendedHalfDayMinutes);
      }
      if (days !== extended.days) {
        throw new LeaveCreditError(
          `${p.workedDate} is an ordinary working day: its extended hours earn exactly ${extended.days} day. A Replacement Credit for a working day cannot be more or less than the hours worked past the scheduled shift end allow.`,
        );
      }
      extendedCounted = extended.countedMinutes;
    }
    const overtime = formula.kind==='formula'?formula.minutes:await overtimeMinutesOnTx(tx, p.employmentId, p.workedDate);
    if (overtime > 0 && (await payrollStartedForDateTx(tx, p.workedDate))) {
      throw new LeaveCreditError(
        `${p.workedDate} has overtime recorded, and payroll for that month has already been started. A credit for a day with overtime can only be added before its payroll is started, or it could pay the day twice — as overtime and as leave. If that payroll is still a draft, delete it, add the credit, then start the payroll again.`,
      );
    }
    const result = await bankToilCreditTx(tx, ctx, {
      employmentId: p.employmentId,
      workedDate: p.workedDate,
      companyId: emp.companyId,
      country: emp.country,
      // r299 fix pass — NULL for the same reason as the request path: the valuation must not price HR's typed
      // credit from the day's overtime minutes (0.5 day with 8h overtime was valued as a full day's cash).
      dayType: null,
      workedDayKind: kind,
      // The measured overtime when the day has any (what a statutory convert-to-pay should be valued from);
      // otherwise the declared credit in standard-day minutes, the request path's convention.
      // r334 — on a working day it is the COUNTED extended figure instead: the minutes the tier was decided
      // from, which is what explains this credit. (`dayType` is null on every path through here, so this
      // figure never reaches `convertAmountFor`'s exact-statutory branch.)
      otMinutes: extendedCounted ?? (overtime > 0 ? overtime : Math.round(days * STD_DAY_MINUTES)),
      declaredDays: days,
      approvedOn: p.approvedOn,
      // There is no employee request behind a hand-added credit; the worked day is the only date in evidence,
      // the same answer the roster election gives.
      requestedOn: p.workedDate,
      firstScheduleConsent: p.firstScheduleConsent === true,
      source: 'hr_manual_grant',
      note: reason,
      remarks: p.remarks,
      expiresOnOverride: expiresOn,
    });
    return { ...result, workedDayKind: kind, overtimeSuppressedMinutes: overtime };
  });
}

/**
 * r406 952129bb · THE ROSTER'S DAY KIND FOR EACH DATE, INSIDE A TRANSACTION THE CALLER ALREADY HOLDS.
 * `leaveCreditRosterKinds` (core/leave-credit-request.ts) is this in its own transaction; HR's row-grant needs
 * the same answer inside the ONE transaction that also mints the credits, so the loop lives here once.
 */
export async function leaveCreditRosterKindsTx(
  tx: Tx,
  employmentId: string,
  dates: readonly string[],
  ctx?:SessionContext,
): Promise<Map<string, ToilWorkedDayKind>> {
  const out = new Map<string, ToilWorkedDayKind>();
  for (const d of new Set(dates)){
    if(ctx){
      const dated=await provenDatedToilQualificationTx(tx,ctx,{employmentId,date:d,mixedOnly:true});
      if(dated){out.set(d,dated.sourceDayKind);continue;}}
    const formula=ctx?await provenToilDurationTx(tx,ctx,employmentId,d):null;
    out.set(d,formula?.kind==='formula'?formula.recordedWorkedDayKind:await resolveWorkedDayKindTx(tx, employmentId, d));
  }
  return out;
}

/** r406 · what HR's Add Leave Credit form needs once an employee is picked. Courtesy only; the grant re-checks. */
export type LeaveCreditGrantContext = {
  /** The company's tier ladder — the figures every row's credit is derived from. */
  tiers: ExtendedHoursTiers;
  /** The extended-hours switch: whether an ORDINARY working day can earn a credit at all. */
  ordinaryDayAllowed: boolean;
  policyEnabled: boolean;
  firstSchedule: boolean;
  /** cc6006e7 · no current salary on record: no credit until HR adds it. */
  salaryMissing: boolean;
  allowFirstSchedule: boolean;
  /** The picked employee is the signed-in HR person. The grant refuses it; the form says so first. */
  ownRecord: boolean;
  /** 29246f3d stage 2, owner option (a) · the company's expiry rule, so the form can warn per row (through
   *  lib/replacement-credit-expiry.ts `hrGrantExpiry`, the same arithmetic the grant uses) when a credit would
   *  already be past its expiry on the day it is granted. NULL when the company has no policy row. */
  expiry: { basis: ToilExpiryBasis; unit: ToilExpiryUnit; days: number; months: number; fixedMonth: number | null; fixedDay: number | null } | null;
};

export async function leaveCreditGrantContext(
  ctx: SessionContext,
  p: { employmentId: string; today?: string },
): Promise<LeaveCreditGrantContext> {
  if (!isAdminCtx(ctx)) throw new ToilSweepForbiddenError('Only an HR administrator may add a Replacement Credit.');
  return withTenant(ctx, (tx) => leaveCreditGrantContextTx(tx, ctx, p));
}

/** The same context in a caller-owned transaction, with the same administrator check. */
export async function leaveCreditGrantContextTx(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; today?: string },
): Promise<LeaveCreditGrantContext> {
  if (!isAdminCtx(ctx)) throw new ToilSweepForbiddenError('Only an HR administrator may add a Replacement Credit.');
  const today = p.today ?? todayInKualaLumpur();
  {
    await assertAdminForEmploymentTx(tx, p.employmentId, 'add a Replacement Credit');
    const [emp] = await tx
      .select({ companyId: employment.companyId, country: company.country, personId: employment.personId })
      .from(employment)
      .innerJoin(company, eq(company.id, employment.companyId))
      .where(eq(employment.id, p.employmentId))
      .limit(1);
    if (!emp) throw new LeaveCreditError('That employee could not be found.');
    const [row] = await tx.select().from(toilPolicy).where(eq(toilPolicy.companyId, emp.companyId)).limit(1);
    const tiers = await extendedHoursPolicyForCompanyTx(tx, emp.companyId);
    const standing = await firstScheduleStandingTx(tx, { employmentId: p.employmentId, country: emp.country, asOf: today });
    return {
      tiers: {
        extendedHalfDayMinutes: tiers.extendedHalfDayMinutes,
        extendedFullDayMinutes: tiers.extendedFullDayMinutes,
        extendedBreakMinutes: tiers.extendedBreakMinutes,
        extendedGraceMinutes: tiers.extendedGraceMinutes,
      },
      ordinaryDayAllowed: tiers.extendedHoursEnabled,
      policyEnabled: row?.enabled === true,
      firstSchedule: standing === 'protected',
      salaryMissing: standing === 'unknown',
      allowFirstSchedule: row?.allowFirstScheduleEligible === true,
      ownRecord: ctx.personId != null && emp.personId != null && ctx.personId === emp.personId,
      expiry: row
        ? { basis: row.expiryBasis, unit: row.expiryUnit, days: row.expiryDays, months: row.expiryMonths, fixedMonth: row.expiryFixedMonth, fixedDay: row.expiryFixedDay }
        : null,
    };
  }
}

type ClaimReviewInput={employmentId:string;workedDate:string;claimStart?:string;claimEnd?:string;timesFrom?:'attendance'};
/**
 * Canonical duration-only review; no ledger, request, pricing or source mutation.
 *
 * 29246f3d Point 2 · `timesFrom: 'attendance'` marks an employee's claim, whose window is attendance's. With no window
 * given it is read here (never from the client). The clocks span more than the recorded overtime pays, for example an
 * unpaid break, and the employee cannot shorten the window to fit, so the credit is counted on the proven minutes instead
 * of being refused with `exceedsBound`. A typed window, HR's manual grant or a request sent before the change, keeps
 * that refusal. Neither can earn more than the proven minutes; `bankToilCreditTx` checks it again.
 */
export async function leaveCreditClaimReviewTx(tx:Tx,ctx:SessionContext,p:ClaimReviewInput):Promise<LeaveCreditClaimReview> {
  if(!ISO_DATE.test(p.workedDate)||[p.claimStart,p.claimEnd].some(value=>value&&!/^([01]\d|2[0-3]):[0-5]\d(?::00)?$/.test(value)))return {basis:'unavailable',reason:'unavailable'};
  const [visible]=await tx.select({id:employment.id}).from(employment).where(eq(employment.id,p.employmentId)).limit(1);
  if(!visible)return {basis:'unavailable',reason:'unavailable'};
  try {
    let window=p.claimStart&&p.claimEnd?{start:p.claimStart,end:p.claimEnd}:undefined;
    if(!window&&p.timesFrom==='attendance'){
      const claim=attendanceClaimWindow(await extendedHoursDayForEmploymentTx(tx,p.employmentId,p.workedDate,ctx));
      if(claim.state==='ready')window={start:claim.claimStart,end:claim.claimEnd};
    }

    const dated=await provenDatedToilQualificationTx(tx,ctx,{employmentId:p.employmentId,date:p.workedDate,mixedOnly:true,claimWindow:window});
    if(dated){
      const base={basis:'formula' as const,datedClassScope:true as const,workedDayKind:dated.sourceDayKind,boundMinutes:dated.minutes,calculationId:dated.calculationId,sourceRevision:dated.sourceRevision};
      if(!window)return {...base,status:'incomplete',reason:null,claimedMinutes:null,eligibleMinutes:null,creditDays:null};
      const [policy]=await tx.select().from(toilPolicy).where(eq(toilPolicy.companyId,dated.companyId)).limit(1);
      if(!policy?.enabled)return {basis:'unavailable',reason:'unavailable'};
      if(!policy.extendedHoursEnabled&&dated.parts.some(part=>part.dayClass==='normal'))return {...base,status:'refused',reason:'ordinaryDisabled',claimedMinutes:null,eligibleMinutes:null,creditDays:null};
      const credit=calculateDatedToilCredit(dated.parts,policy,'claim');
      return {...base,status:credit.days>0?'ready':'refused',reason:credit.days>0?null:'belowThreshold',
        claimedMinutes:credit.parts.reduce((n,part)=>n+part.qualifyingMinutes,0),eligibleMinutes:credit.countedMinutes,
        creditDays:credit.days>0?credit.days:null,datedParts:credit.parts};
    }
    const formula=await provenToilDurationTx(tx,ctx,p.employmentId,p.workedDate,window);
    if(formula.kind==='legacy')return {basis:'legacy'};
    const base={basis:'formula' as const,workedDayKind:formula.recordedWorkedDayKind,boundMinutes:formula.minutes,calculationId:formula.calculationId,sourceRevision:formula.sourceRevision};
    if(!window)return {...base,status:'incomplete',reason:null,claimedMinutes:null,eligibleMinutes:null,creditDays:null};
    const tiers=await extendedHoursPolicyForCompanyTx(tx,formula.companyId);
    const ordinary=formula.recordedWorkedDayKind==='workday';
    const claimed=leaveCreditWindowCredit({ordinaryWorkingDay:ordinary,claimStart:window.start,claimEnd:window.end,shiftEnd:formula.recordedDay.shiftEnd,actualClockOut:formula.recordedDay.actualClockOut,tiers});
    if(ordinary&&!tiers.extendedHoursEnabled)return {...base,status:'refused',reason:'ordinaryDisabled',claimedMinutes:claimed.countedMinutes,eligibleMinutes:null,creditDays:null};
    if(ordinary&&formula.afterShiftMinutes===null)return {basis:'unavailable',reason:'unavailable'};
    const assessed=ordinary?extendedHoursCreditDays(formulaAfterShiftMinutes(formula),tiers)
      :p.timesFrom==='attendance'&&claimed.countedMinutes>formula.minutes
        // The break and grace deductions already came off `claimed`; only the tiers are asked again.
        ?extendedHoursCreditDays(formula.minutes,{...tiers,extendedBreakMinutes:0,extendedGraceMinutes:0}):claimed;
    if(assessed.countedMinutes>formula.minutes)return {...base,status:'refused',reason:'exceedsBound',claimedMinutes:claimed.countedMinutes,eligibleMinutes:null,creditDays:null};
    if(assessed.days<=0)return {...base,status:'refused',reason:'belowThreshold',claimedMinutes:claimed.countedMinutes,eligibleMinutes:assessed.countedMinutes,creditDays:null};
    return {...base,status:'ready',reason:null,claimedMinutes:claimed.countedMinutes,eligibleMinutes:assessed.countedMinutes,creditDays:assessed.days};
  }catch(error){
    // Retained pending requests must remain reviewable/rejectable after module removal.
    // This courtesy projection cannot grant a legacy basis or bypass a financial write gate.
    if(error instanceof ModuleNotEnabledError)return {basis:'unavailable',reason:'unavailable'};
    if(error instanceof ToilNotEligibleError)return {basis:'unavailable',reason:error.formulaReason??'unavailable'};
    throw error;
  }
}
export function leaveCreditClaimReview(ctx:SessionContext,p:ClaimReviewInput) {
  if(!ISO_DATE.test(p.workedDate))return Promise.resolve<LeaveCreditClaimReview>({basis:'unavailable',reason:'unavailable'});
  return withTenant(ctx,tx=>leaveCreditClaimReviewTx(tx,ctx,p));
}
export function leaveCreditGrantClaimReview(ctx:SessionContext,p:{employmentId:string;workedDate:string;claimStart?:string;claimEnd?:string}) {
  if(!isAdminCtx(ctx))throw new ToilSweepForbiddenError('Only an HR administrator may add a Replacement Credit.');
  if(!ISO_DATE.test(p.workedDate))return Promise.resolve<LeaveCreditClaimReview>({basis:'unavailable',reason:'unavailable'});
  return withTenant(ctx,async tx=>{await assertAdminForEmploymentTx(tx,p.employmentId,'review a Replacement Credit');return leaveCreditClaimReviewTx(tx,ctx,p);});
}

/**
 * r406 · ONE DATE'S FACTS FOR HR's FORM, for the PICKED employee — the same view the employee's own form reads
 * (roster kind, shift, clock-in/out, approved overtime), plus the two HR-only facts: ⚠️ MONEY the overtime
 * minutes already recorded (a credit stops them being paid) and whether the date already holds a credit.
 * Admin for the employee's company only; read-only, and NOT the control.
 */
export type LeaveCreditGrantDayFacts = Awaited<ReturnType<typeof extendedHoursDayForEmploymentTx>> & {
  approvedOtPlan: ApprovedOvertimeOnDate | null;
  overtimeMinutes: number;
  alreadyCredited: boolean;
};

export async function leaveCreditGrantDayFacts(
  ctx: SessionContext,
  p: { employmentId: string; workedDate: string },
): Promise<LeaveCreditGrantDayFacts> {
  if (!isAdminCtx(ctx)) throw new ToilSweepForbiddenError('Only an HR administrator may add a Replacement Credit.');
  if (!ISO_DATE.test(p.workedDate)) throw new LeaveCreditError('Enter a valid date worked.');
  return withTenant(ctx, (tx) => leaveCreditGrantDayFactsTx(tx, ctx, p));
}

/** The same facts in a caller-owned transaction, with the same administrator check. */
export async function leaveCreditGrantDayFactsTx(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; workedDate: string },
): Promise<LeaveCreditGrantDayFacts> {
  if (!isAdminCtx(ctx)) throw new ToilSweepForbiddenError('Only an HR administrator may add a Replacement Credit.');
  if (!ISO_DATE.test(p.workedDate)) throw new LeaveCreditError('Enter a valid date worked.');
  {
    await assertAdminForEmploymentTx(tx, p.employmentId, 'add a Replacement Credit');

    const dated=await provenDatedToilQualificationTx(tx,ctx,{employmentId:p.employmentId,date:p.workedDate,mixedOnly:true});
    const formula=dated?{kind:'legacy' as const}:await provenToilDurationTx(tx,ctx,p.employmentId,p.workedDate);
    const day = formula.kind==='formula'?recordedToilDayFacts(formula):await extendedHoursDayForEmploymentTx(tx,p.employmentId,p.workedDate,ctx);
    if(formula.kind==='formula'&&day.kind==='workday'&&formula.afterShiftMinutes===null)throw new ToilNotEligibleError('Recorded formula clock placement and shift end are required.');
    return {
      ...day,
      ...(formula.kind==='formula'?{measuredExtendedMinutes:day.kind==='workday'?formulaAfterShiftMinutes(formula):formula.minutes}:{}),
      approvedOtPlan: await approvedOvertimeForDateTx(tx, p.employmentId, p.workedDate),
      overtimeMinutes: dated?.minutes??(formula.kind==='formula'?formula.minutes:await overtimeMinutesOnTx(tx, p.employmentId, p.workedDate)),
      alreadyCredited: await holdsCreditOnTx(tx, p.employmentId, p.workedDate),
    };
  }
}

/** Whether this date already holds a credit that has not been reversed. */
async function holdsCreditOnTx(tx: Tx, employmentId: string, workedDate: string): Promise<boolean> {
  const [held] = await tx
    .select({ id: toilAccrual.id })
    .from(toilAccrual)
    .where(and(eq(toilAccrual.employmentId, employmentId), eq(toilAccrual.workedDate, workedDate), ne(toilAccrual.status, 'reversed')))
    .limit(1);
  return held !== undefined;
}

/**
 * 3f49a779 · THE PART OF A DATE HR'S PAGE CANNOT DO WITHOUT, and none of it from the attendance row: the day type and shift the
 * roster and the calendar give, the approved overtime plan, and whether the date already holds a credit. The clocks and the
 * recorded overtime come from `leaveCreditGrantDayFacts`, read separately, so attendance failing to load does not stop HR.
 */
export type LeaveCreditGrantDay = WorkedDaySchedule & { approvedOtPlan: ApprovedOvertimeOnDate | null; alreadyCredited: boolean };

/** The checks both of the page's per-date reads make: an administrator, the module, a real date. The company is asked in the read. */
function assertMayReadGrantDate(ctx: SessionContext, workedDate: string): void {
  if (!isAdminCtx(ctx)) throw new ToilSweepForbiddenError('Only an HR administrator may add a Replacement Credit.');
  assertModuleEnabled(ctx, 'toil');
  if (!ISO_DATE.test(workedDate)) throw new LeaveCreditError('Enter a valid date worked.');
}

export async function leaveCreditGrantDay(ctx: SessionContext, p: { employmentId: string; workedDate: string }): Promise<LeaveCreditGrantDay> {
  assertMayReadGrantDate(ctx, p.workedDate);
  return withTenant(ctx, async (tx) => {
    await assertAdminForEmploymentTx(tx, p.employmentId, 'add a Replacement Credit');
    const { workedDayScheduleForTx } = await import('../packs/attendance/service');
    return {
      ...(await workedDayScheduleForTx(tx, p.employmentId, p.workedDate)),
      approvedOtPlan: await approvedOvertimeForDateTx(tx, p.employmentId, p.workedDate),
      alreadyCredited: await holdsCreditOnTx(tx, p.employmentId, p.workedDate),
    };
  });
}

/** 3f49a779 · one date in the View Attendance Records panel. For reference only: nothing here is counted or written. */
export type LeaveCreditAttendanceRecords = AttendanceDayRecords & {
  employee: { name: string; code: string | null; companyName: string };
  schedule: WorkedDaySchedule;
  approvedOtPlan: ApprovedOvertimeOnDate | null;
};

export async function leaveCreditAttendanceRecords(
  ctx: SessionContext,
  p: { employmentId: string; workedDate: string },
): Promise<LeaveCreditAttendanceRecords> {
  assertMayReadGrantDate(ctx, p.workedDate);
  return withTenant(ctx, async (tx) => {
    await assertAdminForEmploymentTx(tx, p.employmentId, "read this employee's attendance for a Replacement Credit");
    const [employee] = await tx
      .select({ name: person.fullName, code: employment.employeeCode, companyName: company.legalName })
      .from(employment)
      .innerJoin(person, eq(person.id, employment.personId))
      .innerJoin(company, eq(company.id, employment.companyId))
      .where(eq(employment.id, p.employmentId))
      .limit(1);
    if (!employee) throw new LeaveCreditError('That employee could not be found.');
    const { attendanceDayRecordsTx, workedDayScheduleForTx } = await import('../packs/attendance/service');
    return {
      employee,
      ...(await attendanceDayRecordsTx(tx, p.employmentId, p.workedDate)),
      schedule: await workedDayScheduleForTx(tx, p.employmentId, p.workedDate),
      approvedOtPlan: await approvedOvertimeForDateTx(tx, p.employmentId, p.workedDate),
    };
  });
}

export type GrantLeaveCreditRowsResult = {
  rows: {
    workedDate: string;
    accrualId: string;
    workedDayKind: ToilWorkedDayKind;
    daysCredited: number;
    eligibleMinutes: number;
    /** ⚠️ MONEY: overtime minutes on this date whose pay this credit has just suppressed (0 if none; null when the day's
     *  attendance could not be read, so nobody knows). */
    overtimeSuppressedMinutes: number | null;
  }[];
  totalDays: number;
  /** ⚠️ MONEY: the sum over every row whose overtime is known. */
  overtimeSuppressedMinutes: number;
  /** The dates whose overtime this grant suppressed, ascending. */
  overtimeDates: string[];
  /** 3f49a779 · the dates whose attendance could not be read, ascending: their overtime could not be checked. */
  attendanceUncheckedDates: string[];
  expiresOn: string;
};

/**
 * 3f49a779 · one row of HR's grant. `shownDays` is the credit HR's page showed for it (null when it showed none): it is only
 * compared with the credit worked out here, never credited. Left out by a caller that shows no figure.
 */
export type GrantLeaveCreditRowInput = LeaveCreditRowInput & { shownDays?: number | null };

export type LeaveCreditShownFigure = { workedDate: string; claimStart: string; claimEnd: string; minutes: number; days: number };
/** The credit HR saw is not the credit the save works out. Nothing is saved; the page shows these figures and HR decides again. */
export class LeaveCreditShownDaysChangedError extends LeaveCreditError {
  constructor(readonly figures: readonly LeaveCreditShownFigure[]) {
    super(`The credit for ${figures.map((f) => f.workedDate).join(', ')} is not the figure shown. Nothing was added. Check the credit and add it again.`);
    this.name = 'LeaveCreditShownDaysChangedError';
  }
}

/**
 * r406 952129bb · + ADD LEAVE CREDIT, AS ROWS — HR enters the employee's own Leave Credit form, and the credit
 * is granted DIRECTLY (source `hr_manual_grant`, HR as the actor), not submitted on the employee's behalf and
 * self-approved.
 *
 * WHY DIRECT, NOT SUBMIT-ON-BEHALF. The employee path is a REQUEST: it is gated on the employee-request switch
 * and on the request-eligibility criteria, and it waits for a line manager. HR is the approver. Routing HR
 * through it would refuse HR in every company with employee requests off (one of the three enabled companies
 * on production), and would record the employee as the requester of a claim they never made.
 *
 * WHAT IS SHARED WITH THE EMPLOYEE PATH, AND IS THE POINT. Every row's credit comes from
 * `leaveCreditWindowCredit` — the same function the employee's submit, the ordinary-day approval and the screen
 * run — against the employee's own company tiers. For identical rows HR banks exactly what the employee would
 * have been approved for (test/r406-hr-leave-credit-rows.test.ts pins that parity and its non-vacuity). r334's
 * old HR rule — "an ordinary working day's credit must EQUAL the measured tier" — is NOT applied: the owner's
 * rule (r353/r358) is that the entered window is the claim, and the attendance is shown beside each date.
 *
 * THE REFUSALS, all before anything is written and all in ONE transaction (a refusal on any row grants none):
 *  · admin, for the employee's company (`assertAdminForEmploymentTx`), never on their own record;
 *  · the `toil` module (adding a credit is a new obligation);
 *  · a reason; at least one row; each row a valid date not in the future, a day type, a non-empty window;
 *    no date twice;
 *  · every date inside the employment's service;
 *  · the posted day type equals the roster's (`adjudicateDayTypes`) — the form fills it from the roster, so a
 *    mismatch is a stale or tampered post;
 *  · an ordinary working day only behind the company's extended-hours switch;
 *  · a window below the half-day threshold earns nothing and is refused, naming the shortfall;
 *  · a date that already holds an unreversed credit;
 *  · ⚠️ MONEY — a date with recorded overtime once payroll for its month (or the next) has started: the credit
 *    would suppress overtime a run may already have paid (`payrollStartedForDateTx`, as `grantLeaveCredit`);
 *  · ⚠️ MONEY (3f49a779, D8) — the same when that overtime cannot be READ: unknown overtime is not none;
 *  · a credit other than the one HR's page showed (`shownDays`, 3f49a779), with the figure worked out here;
 *  · and, inside `bankToilCreditTx`, the policy switch, the double-bank guard and the First Schedule floor.
 *
 * NOT CHECKED, deliberately and like `grantLeaveCredit`: the employee-request switch and the request
 * eligibility criteria (those govern the employee's REQUEST, not HR), and an open overtime CLAIM on the date
 * (`assertNoOvertimeClaimForDatesTx`) — payroll's EXCLUDE_TOIL_BANKED_DAYS excludes a credited day's overtime
 * whatever its origin, and HR is warned of recorded overtime before saving.
 *
 * ⚠️ MONEY · `dayType: null` and `otMinutes` = the COUNTED minutes, exactly as both employee paths bank them:
 * `convertAmountFor` then values an unused credit on the ORP × remaining-days fallback rather than pricing a
 * rounded-down tier as exact statutory cash. Expiry always follows the company rule from the approval instant
 * (no typed override on this form).
 */
export async function grantLeaveCreditRows(
  ctx: SessionContext,
  p: {
    employmentId: string;
    rows: readonly GrantLeaveCreditRowInput[];
    reason: string;
    firstScheduleConsent?: boolean;
    /** Injected for tests; the tenant-local date the "not in the future" check is judged against. */
    today?: string;
    approvedOn?: Date;
  },
): Promise<GrantLeaveCreditRowsResult> {
  return withTenant(ctx, (tx) => grantLeaveCreditRowsTx(tx, ctx, p));
}

/** The same grant in a caller-owned transaction (ADR-0151: an HR-prepared Leave Credit commits its review
 *  receipt with the credit). Identical refusals, locks, derivation and effects. */
export async function grantLeaveCreditRowsTx(
  tx: Tx,
  ctx: SessionContext,
  p: Parameters<typeof grantLeaveCreditRows>[1],
): Promise<GrantLeaveCreditRowsResult> {
  p=structuredClone(p);
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  if (!isAdminCtx(ctx)) throw new ToilSweepForbiddenError('Only an HR administrator may add a Replacement Credit.');
  assertModuleEnabled(ctx, 'toil');
  const today = p.today ?? todayInKualaLumpur();
  const reason = p.reason?.trim();
  if (!reason) throw new LeaveCreditError('A reason is required when adding a Replacement Credit.');
  if (!p.rows || p.rows.length === 0) throw new LeaveCreditError('Add at least one date worked.');
  for (const r of p.rows) {
    if (!ISO_DATE.test(r.workedDate ?? '')) throw new LeaveCreditError('Enter the date worked for every row.');
    if (r.workedDate > today) throw new LeaveCreditError(`The date worked cannot be in the future (${r.workedDate}).`);
    if (!isLeaveCreditDayType(r.dayType)) throw new LeaveCreditError(`Choose a day type for ${r.workedDate}.`);
    if (!r.claimStart || !r.claimEnd) throw new LeaveCreditError(`Enter the start and end time worked on ${r.workedDate}.`);
    // The employee path's rule, for its reason: an end before the start is a night shift, not a typo, but an
    // empty window is nothing at all (lib/extended-hours.ts — a zero window must never roll to 1440 minutes).
    if (r.claimStart === r.claimEnd) throw new LeaveCreditError(`The start and end time for ${r.workedDate} are the same.`);
  }
  const dates = p.rows.map((r) => r.workedDate);
  const repeated = [...new Set(dates.filter((d, i) => dates.indexOf(d) !== i))];
  if (repeated.length > 0) throw new LeaveCreditError(`Each date can be entered only once: ${repeated.join(', ')}.`);
  const approvedOn = p.approvedOn ?? new Date();

  {
    await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
    await assertAdminForEmploymentTx(tx, p.employmentId, 'add a Replacement Credit');
    // This command can create the replacement catalogue type as well as bank credit.
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    await lockLeaveDependenciesTx(tx,ctx.tenantId,[p.employmentId]);
    const [emp] = await tx
      .select({
        companyId: employment.companyId,
        country: company.country,
        personId: employment.personId,
        hiredOn: employment.hiredOn,
        terminatedOn: employment.terminatedOn,
      })
      .from(employment)
      .innerJoin(company, eq(company.id, employment.companyId))
      .where(eq(employment.id, p.employmentId))
      .limit(1);
    if (!emp) throw new LeaveCreditError('That employee could not be found.');
    assertNotOwnRecord(ctx, emp.personId, 'add a Replacement Credit');
    const outside = dates.filter((d) => d < emp.hiredOn || (emp.terminatedOn != null && d > emp.terminatedOn));
    if (outside.length > 0) {
      throw new LeaveCreditError(
        `The date worked must fall within this employee's service (${emp.hiredOn} onwards${emp.terminatedOn ? `, until ${emp.terminatedOn}` : ''}): ${outside.join(', ')}.`,
      );
    }

    // 3f49a779 · the dates whose attendance row cannot be read and which have no calculated overtime: the roster answers the day
    // type, the entered times the credit, and the overtime stays unknown. Asked before anything that reads the row.
    const unreadable = new Set<string>();
    for (const date of dates) if (await attendanceUnreadableTx(tx, ctx, { employmentId: p.employmentId, date })) unreadable.add(date);

    // Captured formula classification (or the legacy roster) adjudicates the posted day type.
    const kinds = new Map([
      ...(await leaveCreditRosterKindsTx(tx, p.employmentId, dates.filter((d) => !unreadable.has(d)), ctx)),
      ...(await leaveCreditRosterKindsTx(tx, p.employmentId, [...unreadable])),
    ]);
    const mismatches = adjudicateDayTypes(
      p.rows.map((r) => ({ workedDate: r.workedDate, dayType: r.dayType })),
      kinds,
    );
    if (mismatches.length > 0) {
      // Dynamic, for the reason `resolveWorkedDayKindTx` imports the attendance facade dynamically: a static
      // import of core/leave-credit-request here would close a module cycle (it imports this file).
      const { LeaveCreditDayTypeMismatchError } = await import('./leave-credit-request');
      throw new LeaveCreditDayTypeMismatchError(mismatches);
    }

    const tiers = await extendedHoursPolicyForCompanyTx(tx, emp.companyId);

    // ── THE DERIVATION — `leaveCreditWindowCredit`, shared with the employee paths. Nothing typed is a figure.
    const derived: { row: GrantLeaveCreditRowInput; kind: ToilWorkedDayKind; countedMinutes: number; days: number; companyId:string;country:string|null;datedSourceMinutes?:number }[] = [];
    for (const r of p.rows) {
      const kind = kinds.get(r.workedDate)!;
      const unread = unreadable.has(r.workedDate);

      const dated=unread?null:await provenDatedToilQualificationTx(tx,ctx,{employmentId:p.employmentId,date:r.workedDate,mixedOnly:true,
        claimWindow:{start:r.claimStart!,end:r.claimEnd!}});
      if(dated){
        if(kind!==dated.sourceDayKind)throw new ToilNotEligibleError('The source-date classification changed.');
        const [policy]=await tx.select().from(toilPolicy).where(eq(toilPolicy.companyId,dated.companyId)).limit(1);
        const [entity]=await tx.select({country:company.country}).from(company).where(eq(company.id,dated.companyId)).limit(1);
        if(!policy?.enabled||!entity)throw new ToilDisabledError('Time off in lieu is not enabled for this company.');
        const credit=calculateDatedToilCredit(dated.parts,policy,'claim');
        if(credit.days<=0)throw new ToilExtendedHoursBelowThresholdError(r.workedDate,credit.countedMinutes,policy.extendedHalfDayMinutes);
        derived.push({row:r,kind,countedMinutes:credit.countedMinutes,days:credit.days,companyId:dated.companyId,country:entity.country,datedSourceMinutes:dated.minutes});
        continue;
      }
      const workingDay = kind === 'workday';
      const formula=unread?{kind:'legacy' as const}:await provenToilDurationTx(tx,ctx,p.employmentId,r.workedDate,workingDay?{start:r.claimStart!,end:r.claimEnd!}:undefined);
      const datedTiers=formula.kind==='formula'?await extendedHoursPolicyForCompanyTx(tx,formula.companyId):tiers;
      if(workingDay&&!datedTiers.extendedHoursEnabled)throw new ToilOrdinaryWorkingDayError([r.workedDate]);
      if(workingDay&&formula.kind==='formula'&&formula.afterShiftMinutes===null)throw new ToilNotEligibleError('The claimed window requires recorded formula clock placement and shift end.');
      // The credit needs only the shift's end, so it comes from the schedule: no attendance row, readable or not.
      const { workedDayScheduleForTx } = await import('../packs/attendance/service');
      const day = workingDay ? formula.kind==='formula'?recordedToilDayFacts(formula):await workedDayScheduleForTx(tx, p.employmentId, r.workedDate) : null;
      const { countedMinutes, days } = workingDay&&formula.kind==='formula'?extendedHoursCreditDays(formulaAfterShiftMinutes(formula),datedTiers):leaveCreditWindowCredit({
        ordinaryWorkingDay: workingDay,
        claimStart: r.claimStart!,
        claimEnd: r.claimEnd!,
        shiftEnd: day?.shiftEnd ?? null,
        // Never part of the credit: a clock-out only decides the warning beside the row.
        actualClockOut: null,
        tiers:datedTiers,
      });
      if (days <= 0) throw new ToilExtendedHoursBelowThresholdError(r.workedDate, countedMinutes, datedTiers.extendedHalfDayMinutes);
      derived.push({ row: r, kind, countedMinutes, days,companyId:formula.kind==='formula'?formula.companyId:emp.companyId,country:formula.kind==='formula'?formula.country:emp.country });
    }

    // The duplicate guard, every offending date at once (bankToilCreditTx re-checks per row).
    const already = await tx
      .select({ workedDate: toilAccrual.workedDate })
      .from(toilAccrual)
      .where(
        and(eq(toilAccrual.employmentId, p.employmentId), inArray(toilAccrual.workedDate, dates), ne(toilAccrual.status, 'reversed')),
      )
      .orderBy(asc(toilAccrual.workedDate));
    if (already.length > 0) {
      throw new LeaveCreditError(`This employee already has a Replacement Credit for ${already.map((a) => a.workedDate).join(', ')}.`);
    }

    // ⚠️ MONEY (r406 verify D1/D3) — a pending overtime claim or pending Leave Credit request on these dates.
    await assertNoPendingClaimForGrantTx(tx, p.employmentId, dates);

    // ⚠️ MONEY — the overtime each credit will suppress, and the payroll-started refusal, per row.
    const overtimeByDate = new Map<string, number>();
    const payrollBlocked: string[] = [];
    const uncheckedInPayroll: string[] = [];
    for (const r of p.rows) {
      // Unknown overtime is not none (D8): with payroll started it may already have been paid.
      if (unreadable.has(r.workedDate)) {
        if (await payrollStartedForDateTx(tx, r.workedDate)) uncheckedInPayroll.push(r.workedDate);
        continue;
      }
      const datedRow=derived.find(row=>row.row.workedDate===r.workedDate&&row.datedSourceMinutes!==undefined);
      if(datedRow){overtimeByDate.set(r.workedDate,datedRow.datedSourceMinutes!);continue;}
      const formula=await provenToilDurationTx(tx,ctx,p.employmentId,r.workedDate);
      const ot = formula.kind==='formula'?formula.minutes:await overtimeMinutesOnTx(tx, p.employmentId, r.workedDate);
      overtimeByDate.set(r.workedDate, ot);
      if (ot > 0 && (await payrollStartedForDateTx(tx, r.workedDate))) payrollBlocked.push(r.workedDate);
    }
    if (payrollBlocked.length > 0) {
      throw new LeaveCreditError(
        `${payrollBlocked.join(', ')} ${payrollBlocked.length === 1 ? 'has' : 'have'} overtime recorded, and payroll for that month has already been started. A credit for a day with overtime can only be added before its payroll is started, or it could pay the day twice — as overtime and as leave. If that payroll is still a draft, delete it, add the credit, then start the payroll again.`,
      );
    }
    if (uncheckedInPayroll.length > 0) {
      throw new LeaveCreditError(
        `The attendance for ${uncheckedInPayroll.join(', ')} could not be read, so any overtime recorded that day could not be checked, and payroll for that month has already been started. A credit could pay the day twice — as overtime and as leave. Try again when attendance can be read.`,
      );
    }

    // 3f49a779 · last, so a refusal is never hidden behind a figure: HR adds the credit HR saw, or nothing.
    const changed = derived.filter((d) => d.row.shownDays !== undefined && (d.row.shownDays === null || round2(d.row.shownDays) !== round2(d.days)));
    if (changed.length > 0)
      throw new LeaveCreditShownDaysChangedError(
        changed.map((d) => ({ workedDate: d.row.workedDate, claimStart: d.row.claimStart!, claimEnd: d.row.claimEnd!, minutes: d.countedMinutes, days: round2(d.days) })),
      );

    const out: GrantLeaveCreditRowsResult['rows'] = [];
    let expiresOn = '';
    for (const d of derived) {
      const unread = unreadable.has(d.row.workedDate);
      const overtime = unread ? null : overtimeByDate.get(d.row.workedDate) ?? 0;
      const res = await bankToilCreditTx(tx, ctx, {
        employmentId: p.employmentId,
        workedDate: d.row.workedDate,
        companyId: d.companyId,
        country: d.country,
        // ⚠️ MONEY — NULL, as both employee paths: see the header.
        dayType: null,
        workedDayKind: d.datedSourceMinutes!==undefined?null:d.kind,
        otMinutes: d.datedSourceMinutes??d.countedMinutes,
        ...(d.datedSourceMinutes!==undefined?{datedPolicyElection:'claim' as const}:{declaredDays:d.days}),
        approvedOn,
        // No employee request behind an HR credit; the worked day is the only date in evidence.
        requestedOn: d.row.workedDate,
        // 29246f3d stage 2, owner option (a): HR's Add warns about a credit already past its expiry and saves it
        // anyway; the D2 refusal stays on every approval path.
        allowExpiredOnGrant: true,
        firstScheduleConsent: p.firstScheduleConsent === true,
        source: 'hr_manual_grant',
        formulaClaimWindow:d.datedSourceMinutes!==undefined||d.kind==='workday'?{start:d.row.claimStart!,end:d.row.claimEnd!}:undefined,
        note: reason,
        auditDetail: {
          claimStart: d.row.claimStart!,
          claimEnd: d.row.claimEnd!,
          eligibleMinutes: d.countedMinutes,
          ...(overtime === null ? { overtimeSuppressedMinutes: null, attendanceChecked: false as const } : { overtimeSuppressedMinutes: overtime }),
        },
        ...(unread ? { attendanceUnreadable: true } : {}),
      });
      expiresOn = res.expiresOn;
      out.push({
        workedDate: d.row.workedDate,
        accrualId: res.accrualId,
        workedDayKind: d.kind,
        daysCredited: res.daysCredited,
        eligibleMinutes: d.countedMinutes,
        overtimeSuppressedMinutes: overtime,
      });
    }
    const overtimeDates = out.filter((r) => (r.overtimeSuppressedMinutes ?? 0) > 0).map((r) => r.workedDate).sort();
    return {
      rows: out,
      totalDays: round2(out.reduce((s, r) => s + r.daysCredited, 0)),
      overtimeSuppressedMinutes: out.reduce((s, r) => s + (r.overtimeSuppressedMinutes ?? 0), 0),
      overtimeDates,
      attendanceUncheckedDates: [...unreadable].sort(),
      expiresOn,
    };
  }
}

export type ReverseLeaveCreditResult = {
  accrualId: string;
  employmentId: string;
  workedDate: string;
  daysReversed: number;
  reversalLedgerEntryId: string;
  /** ⚠️ MONEY: overtime minutes on the worked date that are payable again (0 if none was recorded). */
  overtimeRestoredMinutes: number;
};

/**
 * 3fb1a611 (r299) · REVERSE A CREDIT — WITHOUT DELETING ANYTHING.
 *
 * The reporter: "the original line stays, marked Reversed, and a reversal line is added beside it". So:
 *   · an offsetting `leave_ledger` debit for the whole credit, dated the day of the reversal (the balance
 *     authority nets to zero for this credit and keeps both rows);
 *   · the register row's status → 'reversed', with when, why, and the id of that debit. The row is NOT
 *     deleted — build/r279-credit's reverseToilCredit deleted it, which the plan rejects, and it would have
 *     been the first delete path under 0314's RLS;
 *   · `toil.reversed` on the audit log, naming the actor.
 *
 * ⚠️ MONEY. core/payroll.ts EXCLUDE_TOIL_BANKED_DAYS skips a 'reversed' credit, so the worked day's overtime
 * is payable again from the next prefill. That is the point of reversing, and it is pinned by a test.
 *
 * ONLY AN UNUSED, UNEXPIRED CREDIT, of ANY source (earned through a request, the roster, attendance, or added
 * by HR — the approved mockup offers Reverse on both). A used or partly used credit is refused with "cancel
 * the leave that used it first"; an expired, paid-out or already reversed one is refused naming its state.
 *
 * NOT module-gated, like the settlement sweeps and for their reason: undoing a wrong credit must not become
 * unreachable because the add-on lapsed. Admin-only, in the service.
 */
export async function reverseLeaveCredit(
  ctx: SessionContext,
  p: { accrualId: string; reason: string; today?: string },
): Promise<ReverseLeaveCreditResult> {
  p=structuredClone(p);
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  if (!isAdminCtx(ctx)) throw new ToilSweepForbiddenError('Only an HR administrator may reverse a Replacement Credit.');
  const reason = p.reason?.trim();
  if (!reason) throw new LeaveCreditError('A reason is required when reversing a Replacement Credit.');
  const today = p.today ?? todayInKualaLumpur();

  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
    // Legacy fallback may create the replacement catalogue type. Own configuration first.
    await lockLeaveDependencyConfigurationTx(tx,ctx.tenantId);
    const [initial] = await tx.select({id:toilAccrual.id,employmentId:toilAccrual.employmentId}).from(toilAccrual).where(eq(toilAccrual.id, p.accrualId)).limit(1);
    if (!initial) throw new LeaveCreditError('That Replacement Credit could not be found.');
    await assertAdminForEmploymentTx(tx,initial.employmentId,'reverse a Replacement Credit');
    await lockLeaveDependenciesTx(tx,ctx.tenantId,[initial.employmentId]);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ctx.tenantId+':'+initial.employmentId},0))`);
    const [acc] = await tx.select().from(toilAccrual).where(eq(toilAccrual.id, initial.id)).limit(1).for('update');
    if (!acc) throw new LeaveCreditError('That Replacement Credit could not be found.');
    if(acc.employmentId!==initial.employmentId)throw new LeaveDependencyUnavailable();
    await assertAdminForEmploymentTx(tx, acc.employmentId, 'reverse a Replacement Credit');
    const [owner] = await tx
      .select({ personId: employment.personId })
      .from(employment)
      .where(eq(employment.id, acc.employmentId))
      .limit(1);
    assertNotOwnRecord(ctx, owner?.personId, 'reverse a Replacement Credit');
    if (acc.status === 'reversed') throw new LeaveCreditError('That Replacement Credit has already been reversed.');
    if (acc.status === 'taken' || (acc.status === 'active' && Number(acc.daysTaken) > 0)) {
      throw new LeaveCreditError(
        'That Replacement Credit has been used by Replacement Leave, so it cannot be reversed. Cancel the leave that used it first.',
      );
    }
    if (acc.status === 'lapsed') throw new LeaveCreditError(`That Replacement Credit expired on ${acc.expiresOn} and cannot be reversed.`);
    if (acc.status === 'converted_to_pay')
      throw new LeaveCreditError(`That Replacement Credit was paid out when it expired on ${acc.expiresOn} and cannot be reversed.`);
    if (acc.expiresOn < today) throw new LeaveCreditError(`That Replacement Credit expired on ${acc.expiresOn} and cannot be reversed.`);
    // r299 fix pass — a reversal only puts the overtime back if payroll has not already worked that date out
    // without it. See payrollRunHoldingOvertimeTx.
    const {readOvertimeSettlementForDayTx,readOvertimeToilSettlementDatesTx,releaseOvertimeSettlementTx}=await import('../packs/attendance/service');
    const recordedSource=await readOvertimeSettlementForDayTx(tx,ctx,{employmentId:acc.employmentId,date:acc.workedDate});
    const protectedDates=recordedSource?.settlement?.coverageKind==='policyPhysical'
      ?await readOvertimeToilSettlementDatesTx(tx,ctx,{employmentId:acc.employmentId,date:acc.workedDate,toilAccrualId:acc.id})
      :[acc.workedDate];
    if (((await overtimeMinutesOnTx(tx, acc.employmentId, acc.workedDate)) > 0||recordedSource?.source.currentCalculationId||recordedSource?.settlement) && (await payrollStartedForDatesTx(tx, protectedDates))) {
      throw new LeaveCreditError(
        `${acc.workedDate} has overtime recorded, and payroll for that month has already been started without it. Reversing the credit now could leave that overtime unpaid. If that payroll is still a draft, delete it, reverse the credit, then start the payroll again.`,
      );
    }

    const days = round2(Number(acc.daysCredited));
    // The ledger row the credit wrote tells us which leave type it sits on; fall back to the tenant's
    // replacement type for a legacy row with no link.
    const [orig] = acc.ledgerEntryId
      ? await tx.select({ leaveTypeId: leaveLedger.leaveTypeId }).from(leaveLedger).where(eq(leaveLedger.id, acc.ledgerEntryId)).limit(1)
      : [];
    const leaveTypeId = orig?.leaveTypeId ?? (await ensureReplacementLeaveType(tx, ctx.tenantId));
    const [debit] = await tx
      .insert(leaveLedger)
      .values({
        tenantId: ctx.tenantId,
        employmentId: acc.employmentId,
        leaveTypeId,
        entryType: 'debit',
        days: (-days).toFixed(2),
        effectiveOn: today,
      })
      .returning({ id: leaveLedger.id });

    // Guarded on the state just checked, so a consumption racing this reversal cannot be overwritten.
    const updated = await tx
      .update(toilAccrual)
      .set({
        status: 'reversed',
        reversedAt: new Date(),
        reversalReason: reason,
        reversalLedgerEntryId: debit.id,
        updatedAt: new Date(),
      })
      .where(and(eq(toilAccrual.id, acc.id), eq(toilAccrual.status, 'active'), eq(toilAccrual.daysTaken, acc.daysTaken)))
      .returning({ id: toilAccrual.id });
    if (updated.length !== 1) throw new LeaveCreditError('That Replacement Credit changed while it was being reversed. Reload and try again.');
    // Release only this exact TOIL owner after the canonical accrual is actually reversed in this transaction.
    if(recordedSource?.settlement?.mode==='toil'){
      if(recordedSource.settlement.toilAccrualId!==acc.id)throw new LeaveCreditError('The recorded overtime claim belongs to another Replacement Credit.');
      await releaseOvertimeSettlementTx(tx,ctx,{settlementId:recordedSource.settlement.id,expectedRevision:recordedSource.settlement.revision,reason});
    }

    const overtime = await overtimeMinutesOnTx(tx, acc.employmentId, acc.workedDate);
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'toil-accrual',
      aggregateId: acc.id,
      eventType: 'toil.reversed',
      actor: actorOf(ctx),
      subjectEmploymentId: acc.employmentId,
      payload: {
        reason,
        workedDate: acc.workedDate,
        workedDayKind: acc.workedDayKind,
        daysReversed: days,
        expiresOn: acc.expiresOn,
        source: acc.source,
        ledgerEntryId: debit.id,
        creditLedgerEntryId: acc.ledgerEntryId,
        // ⚠️ MONEY, on the audit record: the worked day's overtime is payable again.
        overtimeRestoredMinutes: overtime,
      },
    });
    return {
      accrualId: acc.id,
      employmentId: acc.employmentId,
      workedDate: acc.workedDate,
      daysReversed: days,
      reversalLedgerEntryId: debit.id,
      overtimeRestoredMinutes: overtime,
    };
  });
}

/** 3fb1a611 (dd3af33d on build/r279-credit) — "Expiring soon" means within this many days, inclusive. */
export const EXPIRING_SOON_DAYS = 30;

/**
 * The unused Replacement Leave credit that expires within `EXPIRING_SOON_DAYS` of `today` — the Apply form's
 * "Expiring soon" figure. Only active credits, only their REMAINING part (a partly used credit counts what is
 * left), and not one already past its date (that is expired, not expiring).
 */
export async function replacementExpiringSoonTx(tx: Tx, employmentId: string, today: string): Promise<number> {
  const [row] = await tx
    .select({ days: sql<string>`coalesce(sum(${toilAccrual.daysCredited} - ${toilAccrual.daysTaken}), 0)` })
    .from(toilAccrual)
    .where(
      and(
        eq(toilAccrual.employmentId, employmentId),
        eq(toilAccrual.status, 'active'),
        gte(toilAccrual.expiresOn, today),
        lte(toilAccrual.expiresOn, addDays(today, EXPIRING_SOON_DAYS)),
      ),
    );
  return round2(Math.max(0, Number(row?.days ?? 0)));
}

// ─── Leave Credit history: DERIVED from the ledger (3fb1a611, r299) ────────────────────────────────────

export const LEAVE_CREDIT_MOVEMENTS = [
  'earned_request',
  'earned_roster',
  'earned_attendance',
  'earned_other',
  'added_hr',
  'used',
  'returned',
  'reversed',
  'expired',
  'paid_out',
  'other',
] as const;
export type LeaveCreditMovement = (typeof LEAVE_CREDIT_MOVEMENTS)[number];
export type LeaveCreditStatus = 'available' | 'used' | 'reversed' | 'expired' | 'paid_out';

export type LeaveCreditMovementRow = {
  ledgerEntryId: string;
  employmentId: string;
  employeeName: string;
  employeeCode: string | null;
  leaveTypeId: string;
  /** The ledger row's effective date — the DATE column. */
  effectiveOn: string;
  /** When the row was written (ISO instant) — the "when" beside who did it. */
  recordedAt: string;
  movement: LeaveCreditMovement;
  accrualId: string | null;
  workedDate: string | null;
  workedDayKind: ToilWorkedDayKind | null;
  balanceBefore: number;
  days: number;
  balanceAfter: number;
  expiresOn: string | null;
  reason: string | null;
  actorName: string | null;
  actorIsSystem: boolean;
  status: LeaveCreditStatus | null;
  /** The Reverse action is offered: an unused, unexpired, unreversed credit line. */
  reversible: boolean;
};

const round2Days = (n: string | number) => round2(Number(n));

/**
 * 3fb1a611 (r299) · EVERY LEAVE CREDIT MOVEMENT, with balance before and after — DERIVED, not stored.
 *
 * ONE LEDGER. The rows are the Replacement Leave type's `leave_ledger` rows (the balance authority), and
 * nothing here is written anywhere. Each row is described by what it links to:
 *   · toil_accrual.ledger_entry_id          → the credit itself: earned through a request / the roster /
 *                                             attendance, or added by HR (source);
 *   · toil_accrual.reversal_ledger_entry_id → a reversal line;
 *   · toil_accrual.settled_ledger_entry_id  → the expiry sweep's line: expired, or paid out;
 *   · leave_ledger.source_request_id        → Replacement Leave: used (negative) or returned on cancellation
 *                                             (positive);
 *   · none of the above                     → other (a Leave Adjustment from before this round, an import,
 *                                             or an expiry swept before the settlement link existed).
 *
 * THE RUNNING TOTAL'S ORDER, stated because a backdated row changes "before" for every later row by design:
 * per (employee, leave type), `effective_on`, then `created_at`, then `id`. The last row's "after" equals
 * `leaveBalance` for that pair; every row's "after" is the balance of the rows up to and including it in that
 * order. The DISPLAY order is newest first; the arithmetic is not affected by it or by the filters, which are
 * applied after the totals are taken over the employee's whole history.
 *
 * WHO. `leave_ledger` has no created-by column, so the actor is the `domain_event` written IN THE SAME
 * TRANSACTION for the same employee: both default to `now()`, which is the transaction's start instant, so
 * `occurred_at = created_at` identifies it exactly. Every writer of these rows appends such an event.
 */
export async function listLeaveCreditMovements(
  ctx: SessionContext,
  p: {
    companyIds?: string[];
    employmentId?: string;
    movement?: LeaveCreditMovement;
    from?: string;
    to?: string;
    today?: string;
    limit?: number;
  } = {},
): Promise<{ rows: LeaveCreditMovementRow[]; matched: number; truncated: boolean }> {
  const today = p.today ?? todayInKualaLumpur();
  const limit = p.limit ?? 500;
  return withTenant(ctx, async (tx) => {
    if (p.companyIds && p.companyIds.length === 0) return { rows: [], matched: 0, truncated: false };
    const types = await tx
      .select({ id: leaveType.id })
      .from(leaveType)
      .where(
        sql`(${leaveType.role} = 'replacement' or (coalesce(${leaveType.role}, '') = '' and upper(${leaveType.code}) = 'REPLACEMENT'))`,
      );
    if (types.length === 0) return { rows: [], matched: 0, truncated: false };

    const ledger = await tx
      .select({
        id: leaveLedger.id,
        employmentId: leaveLedger.employmentId,
        leaveTypeId: leaveLedger.leaveTypeId,
        days: leaveLedger.days,
        effectiveOn: leaveLedger.effectiveOn,
        createdAt: leaveLedger.createdAt,
        sourceRequestId: leaveLedger.sourceRequestId,
        ledgerReason: leaveLedger.reason,
        employeeName: person.fullName,
        employeeCode: employment.employeeCode,
        actorType: sql<string | null>`(
          select de.actor_type::text from domain_event de
           where de.tenant_id = ${leaveLedger.tenantId}
             and de.subject_employment_id = ${leaveLedger.employmentId}
             and de.occurred_at = ${leaveLedger.createdAt}
           order by de.sequence limit 1)`,
        actorId: sql<string | null>`(
          select de.actor_id::text from domain_event de
           where de.tenant_id = ${leaveLedger.tenantId}
             and de.subject_employment_id = ${leaveLedger.employmentId}
             and de.occurred_at = ${leaveLedger.createdAt}
           order by de.sequence limit 1)`,
      })
      .from(leaveLedger)
      .innerJoin(employment, eq(employment.id, leaveLedger.employmentId))
      .innerJoin(person, eq(person.id, employment.personId))
      .where(
        and(
          inArray(leaveLedger.leaveTypeId, types.map((t) => t.id)),
          p.companyIds && p.companyIds.length ? inArray(employment.companyId, p.companyIds) : undefined,
          p.employmentId ? eq(leaveLedger.employmentId, p.employmentId) : undefined,
        ),
      )
      .orderBy(
        asc(leaveLedger.employmentId),
        asc(leaveLedger.leaveTypeId),
        asc(leaveLedger.effectiveOn),
        asc(leaveLedger.createdAt),
        asc(leaveLedger.id),
      );
    if (ledger.length === 0) return { rows: [], matched: 0, truncated: false };

    const empIds = [...new Set(ledger.map((r) => r.employmentId))];
    const accruals = await tx
      .select({
        id: toilAccrual.id,
        workedDate: toilAccrual.workedDate,
        workedDayKind: toilAccrual.workedDayKind,
        dayType: toilAccrual.dayType,
        datedCredit: toilAccrual.datedCredit,
        expiresOn: toilAccrual.expiresOn,
        status: toilAccrual.status,
        source: toilAccrual.source,
        daysTaken: toilAccrual.daysTaken,
        note: toilAccrual.note,
        reversalReason: toilAccrual.reversalReason,
        ledgerEntryId: toilAccrual.ledgerEntryId,
        reversalLedgerEntryId: toilAccrual.reversalLedgerEntryId,
        settledLedgerEntryId: toilAccrual.settledLedgerEntryId,
      })
      .from(toilAccrual)
      .where(inArray(toilAccrual.employmentId, empIds));
    type Acc = (typeof accruals)[number];
    const byCredit = new Map<string, Acc>();
    const byReversal = new Map<string, Acc>();
    const bySettled = new Map<string, Acc>();
    for (const a of accruals) {
      if (a.ledgerEntryId) byCredit.set(a.ledgerEntryId, a);
      if (a.reversalLedgerEntryId) byReversal.set(a.reversalLedgerEntryId, a);
      if (a.settledLedgerEntryId) bySettled.set(a.settledLedgerEntryId, a);
    }

    // The employee's stated reason on an earned-through-a-request credit.
    const requestReasonByAccrual = new Map<string, string | null>();
    if (accruals.length) {
      const reqs = await tx
        .select({ accrualId: replacementLeaveRequestDate.accrualId, reason: replacementLeaveRequest.reason })
        .from(replacementLeaveRequestDate)
        .innerJoin(replacementLeaveRequest, eq(replacementLeaveRequest.id, replacementLeaveRequestDate.requestId))
        .where(inArray(replacementLeaveRequestDate.accrualId, accruals.map((a) => a.id)));
      for (const r of reqs) if (r.accrualId) requestReasonByAccrual.set(r.accrualId, r.reason ?? null);
    }
    // The leave's own reason on a used / returned line.
    const requestIds = [...new Set(ledger.map((r) => r.sourceRequestId).filter((x): x is string => x != null))];
    const leaveReasonById = new Map<string, string | null>();
    if (requestIds.length) {
      const lrs = await tx
        .select({ id: leaveRequest.id, reason: leaveRequest.reason })
        .from(leaveRequest)
        .where(inArray(leaveRequest.id, requestIds));
      for (const r of lrs) leaveReasonById.set(r.id, r.reason ?? null);
    }
    // Actor names: app_user → person.
    const userIds = [...new Set(ledger.map((r) => r.actorId).filter((x): x is string => x != null))];
    // 0bf0b3f9 D3 option A: names through app.actor_display_names, not the reader's own person rows.
    const nameByUser = await actorDisplayNamesTx(tx, userIds);

    const statusOf = (a: Acc): LeaveCreditStatus =>
      a.status === 'taken'
        ? 'used'
        : a.status === 'lapsed'
          ? 'expired'
          : a.status === 'converted_to_pay'
            ? 'paid_out'
            : a.status === 'reversed'
              ? 'reversed'
              : 'available';
    const kindOf = (a: Acc): ToilWorkedDayKind | null => a.workedDayKind ?? (a.dayType as ToilWorkedDayKind | null) ?? null;

    const all: LeaveCreditMovementRow[] = [];
    let runKey = '';
    let running = 0;
    for (const r of ledger) {
      const key = `${r.employmentId}|${r.leaveTypeId}`;
      if (key !== runKey) {
        runKey = key;
        running = 0;
      }
      const days = round2Days(r.days);
      const before = running;
      running = round2(running + days);

      let movement: LeaveCreditMovement = 'other';
      let acc: Acc | undefined;
      let reason: string | null = null;
      let status: LeaveCreditStatus | null = null;
      let reversible = false;
      if ((acc = byCredit.get(r.id))) {
        movement =
          acc.source === 'employee_request'
            ? 'earned_request'
            : acc.source === 'hr_manual_grant'
              ? 'added_hr'
              : acc.source === 'roster'
                ? 'earned_roster'
                : acc.source === 'auto_approval'
                  ? 'earned_attendance'
                  : 'earned_other';
        reason = acc.source === 'hr_manual_grant' ? acc.note : (requestReasonByAccrual.get(acc.id) ?? null);
        status = statusOf(acc);
        reversible = acc.status === 'active' && Number(acc.daysTaken) === 0 && acc.expiresOn >= today;
      } else if ((acc = byReversal.get(r.id))) {
        movement = 'reversed';
        reason = acc.reversalReason;
        status = 'reversed';
      } else if ((acc = bySettled.get(r.id))) {
        movement = acc.status === 'converted_to_pay' ? 'paid_out' : 'expired';
        status = acc.status === 'converted_to_pay' ? 'paid_out' : 'expired';
      } else if (r.sourceRequestId) {
        movement = days < 0 ? 'used' : 'returned';
        reason = leaveReasonById.get(r.sourceRequestId) ?? null;
        status = days < 0 ? 'used' : null;
      } else {
        // A machine code (`sys:…`) is not a reason a person gave.
        reason = r.ledgerReason && !r.ledgerReason.startsWith('sys:') ? r.ledgerReason : null;
      }
      all.push({
        ledgerEntryId: r.id,
        employmentId: r.employmentId,
        employeeName: r.employeeName,
        employeeCode: r.employeeCode ?? null,
        leaveTypeId: r.leaveTypeId,
        effectiveOn: r.effectiveOn,
        recordedAt: r.createdAt.toISOString(),
        movement,
        accrualId: acc?.id ?? null,
        workedDate: acc?.workedDate ?? null,
        workedDayKind: acc ? kindOf(acc) : null,
        balanceBefore: before,
        days,
        balanceAfter: running,
        expiresOn: movement === 'reversed' || movement === 'used' || movement === 'returned' ? null : (acc?.expiresOn ?? null),
        reason,
        actorName: r.actorId ? (nameByUser.get(r.actorId) ?? null) : null,
        actorIsSystem: r.actorType === 'system',
        status,
        reversible,
      });
    }

    const filtered = all.filter(
      (row) =>
        (!p.movement || row.movement === p.movement) &&
        (!p.from || row.effectiveOn >= p.from) &&
        (!p.to || row.effectiveOn <= p.to),
    );
    // Newest first for reading; ties broken the same way the running total is, reversed.
    filtered.sort((a, b) =>
      a.effectiveOn !== b.effectiveOn
        ? b.effectiveOn.localeCompare(a.effectiveOn)
        : a.recordedAt !== b.recordedAt
          ? b.recordedAt.localeCompare(a.recordedAt)
          : b.ledgerEntryId.localeCompare(a.ledgerEntryId),
    );
    return { rows: filtered.slice(0, limit), matched: filtered.length, truncated: filtered.length > limit };
  });
}

export type EarnedLeaveCreditRow = {
  accrualId:string;employmentId:string;employeeName:string;employeeCode:string|null;
  workedDate:string;workedDayKind:ToilWorkedDayKind|null;expiresOn:string;
  earned:number;used:number;available:number;expired:number;status:CreditRegisterStatus;reversible:boolean;
  reason:string|null;actorName:string|null;actorIsSystem:boolean;recordedAt:string;
  usage:CreditUsageDate[];unattributedUsed:number;settled:boolean;reversalReason:string|null;
  datedCredits?:{sequence:number;date:string;dayClass:DatedToilCreditEvidence['parts'][number]['dayClass'];countedMinutes:number;earned:number;used:number;available:number;expired:number}[];
};

/** 939767d3 — the figures of ALL the filtered credits, not of one page of them: the list's own columns added up, with the days
 * paid out and the earliest date on which something still available expires. */
export type CreditRegisterSummary = {
  earned:number;used:number;expired:number;available:number;paidOut:number;
  /** Several employees may lose credit on the same day: `days` is theirs together, and `employeeName` is given for one only. */
  nextExpiry:{on:string;days:number;employees:number;employeeName:string|null}|null;
};
type EarnedCreditRegister = {
  rows:EarnedLeaveCreditRow[];matched:number;truncated:boolean;summary:CreditRegisterSummary;
  /** The page read. One past the end answers with the last. */
  page:number;
};
type CreditRegisterFilters = { status?:CreditRegisterStatus; from?:string; to?:string; today?:string };
/** `page` (from 1, of `limit` rows) or `offset`, never both. */
type CreditRegisterRead = CreditRegisterFilters & { companyIds?:string[]; employmentId?:string; limit?:number; offset?:number; page?:number };

/** One row per actual earned lot; its ledger and allocation events remain the audit authority.
 * HR and personal entry points share every accounting projection, but never share their authorization. */
export async function listEarnedLeaveCredits(ctx:SessionContext,p:CreditRegisterRead={}) {
  if(!isAdminCtx(ctx))throw new ToilSweepForbiddenError('Only HR administrators may view the earned credit register.');
  return withTenant(ctx,tx=>earnedCreditRegisterTx(tx,ctx,p,'hr'),{readOnlySnapshot:true});
}

export async function listOwnEarnedLeaveCredits(ctx:SessionContext,p:CreditRegisterFilters & {limit?:number;offset?:number}={}) {
  // This entry point cannot be redirected to another subject, even by a manager or HR operator.
  const allowed=new Set(['status','from','to','today','limit','offset']);
  if(Object.keys(p).some(key=>!allowed.has(key)))throw new ToilSweepForbiddenError('A personal credit register cannot select another employee.');
  return withTenant(ctx,tx=>earnedCreditRegisterTx(tx,ctx,p,'own'),{readOnlySnapshot:true});
}

/** `creditRegisterFigures` (lib/leave-credit-register.ts) over the columns of `lot`, so credits can be filtered, counted and added
 * up without reading every one of them. test/replacement-credit-register-939767d3.test.ts holds the two rules equal over every
 * stored state, use and expiry date. */
const creditStatusSql=(today:string)=>sql`case
    when lot.state='reversed' then 'reversed' when lot.state='converted_to_pay' then 'paid_out' when lot.remaining=0 then 'fully_used'
    when lot.state='lapsed' or lot.expires_on<${today}::date then 'expired' when lot.used>0 then 'partially_used' else 'available' end`;

type RegisterPageRow={matched:number;earned:string;used:string;expired:string;available:string;paid_out:string;
  next_on:string|null;next_days:string|null;next_employees:number;next_name:string|null;position:number|null;id:string|null};

async function earnedCreditRegisterTx(tx:Tx,ctx:SessionContext,p:CreditRegisterRead,audience:'hr'|'own'):Promise<EarnedCreditRegister> {
    const today=p.today??todayInKualaLumpur();
    const requestedLimit=Number.isFinite(p.limit)?Math.trunc(p.limit!):500;
    const limit=Math.max(1,Math.min(audience==='own'?2000:500,requestedLimit));
    const skip=Number.isSafeInteger(p.offset)&&(p.offset??0)>0?p.offset!:0;
    const askedPage=Number.isSafeInteger(p.page)&&p.page!>0?p.page!-1:null;
    const empty:EarnedCreditRegister={rows:[],matched:0,truncated:false,summary:{earned:0,used:0,expired:0,available:0,paidOut:0,nextExpiry:null},page:1};
    if(p.companyIds?.length===0||(audience==='own'&&!ctx.personId))return empty;
    // WHICH credits, how many, and their totals: one statement over every filtered credit, whatever the number of employees.
    const whose=audience==='own'?sql`e.person_id=${ctx.personId}::uuid`:inCreditScope(p);
    const page=Array.from(await tx.execute<RegisterPageRow>(sql`
      with lot as (
        select a.id,a.employment_id,p.full_name as name,a.worked_date,a.created_at,a.expires_on,a.status::text as state,
            a.days_credited as earned,a.days_taken as used,greatest(a.days_credited-a.days_taken,0) as remaining
          from ${CREDIT_EMPLOYEES} join toil_accrual a on a.employment_id=e.id
         where ${whose}
      ),credit as (select lot.*,${creditStatusSql(today)} as status from lot
      ),matched as materialized (
        select c.*,row_number() over (order by c.worked_date desc,c.created_at desc,c.id desc)::int as position,
            case when c.status in ('available','partially_used') then c.remaining else 0 end as available,
            case when c.status='expired' then c.remaining else 0 end as expired,
            case when c.status='paid_out' then c.remaining else 0 end as paid_out
          from credit c
         where true ${p.status?sql`and c.status=${p.status}`:sql``}
           ${p.from?sql`and c.worked_date>=${p.from}::date`:sql``} ${p.to?sql`and c.worked_date<=${p.to}::date`:sql``}
      ),total as (
        select count(*)::int as matched,coalesce(sum(earned),0) as earned,coalesce(sum(used),0) as used,coalesce(sum(expired),0) as expired,
            coalesce(sum(available),0) as available,coalesce(sum(paid_out),0) as paid_out,min(expires_on) filter (where available>0) as next_on
          from matched
      ),soonest as (
        select sum(m.available) as days,count(distinct m.employment_id)::int as employees,min(m.name) as name
          from matched m join total t on m.expires_on=t.next_on where m.available>0
      )
      select t.matched,t.earned::text,t.used::text,t.expired::text,t.available::text,t.paid_out::text,t.next_on::text,
          s.days::text as next_days,s.employees as next_employees,s.name as next_name,m.position,m.id
        from total t cross join soonest s left join matched m on
          m.position>${askedPage===null?sql`${skip}::bigint`:sql`${limit}::bigint*least(${askedPage}::bigint,greatest(t.matched-1,0)/${limit}::bigint)`}
          and m.position<=${limit}::bigint+${askedPage===null?sql`${skip}::bigint`:sql`${limit}::bigint*least(${askedPage}::bigint,greatest(t.matched-1,0)/${limit}::bigint)`}
       order by m.position`));
    const total=page[0],matched=total.matched,first=page[0].position,sum=(value:string)=>round2(Number(value));
    const summary:CreditRegisterSummary={earned:sum(total.earned),used:sum(total.used),expired:sum(total.expired),available:sum(total.available),paidOut:sum(total.paid_out),
      nextExpiry:total.next_on?{on:total.next_on,days:sum(total.next_days!),employees:total.next_employees,employeeName:total.next_employees===1?total.next_name:null}:null};
    const lotIds=page.flatMap(row=>row.id?[row.id]:[]);
    if(first===null)return {...empty,matched,summary,page:askedPage===null?Math.floor(skip/limit)+1:1};
    // WHAT THE PAGE SAYS about each of its credits. Everything below is read for these credits, or for their employees, only.
    const facts=await tx.select({lot:toilAccrual,name:person.fullName,code:employment.employeeCode,recordedAt:sql`coalesce(leave_ledger.created_at,toil_accrual.created_at)`.mapWith(toilAccrual.createdAt),
        claimReason:sql<string|null>`(select r.reason from replacement_leave_request_date d join replacement_leave_request r on r.id=d.request_id
          where d.subject_employment_id=toil_accrual.employment_id and d.accrual_id=toil_accrual.id order by d.id limit 1)`,
        // 0bf0b3f9 D3 option A: the acting login's name through app.actor_display_names. The event of the grant itself first; a
        // credit from before that event named it takes the one its ledger row was written with.
        grant:sql<{id:string;type:string;name:string|null}|null>`(select json_build_object('id',g.id,'type',g.actor_type,'name',${actorDisplayNameSql(sql`g.actor_id`)})
          from (select de.id,de.actor_type,de.actor_id from domain_event de
             where de.tenant_id=toil_accrual.tenant_id and de.subject_employment_id=toil_accrual.employment_id
               and date_trunc('milliseconds',de.occurred_at)=date_trunc('milliseconds',coalesce(leave_ledger.created_at,toil_accrual.created_at))
               and (de.aggregate_id=toil_accrual.id or leave_ledger.id is not null)
             order by (de.aggregate_id=toil_accrual.id) desc,de.sequence limit 1) g)`})
      .from(toilAccrual).innerJoin(employment,eq(employment.id,toilAccrual.employmentId)).innerJoin(person,eq(person.id,employment.personId))
      .leftJoin(leaveLedger,eq(leaveLedger.id,toilAccrual.ledgerEntryId))
      .where(anyUuid(toilAccrual.id,lotIds));
    const byId=new Map(facts.map(row=>[row.lot.id,row]));
    const empIds=[...new Set(facts.map(row=>row.lot.employmentId))];
    // Every credit of these employees, in the consuming writer's FEFO order: event sequence is per aggregate, so it cannot order
    // different credit lots.
    const lotOrder=await tx.select({id:toilAccrual.id}).from(toilAccrual).where(anyUuid(toilAccrual.employmentId,empIds))
      .orderBy(asc(toilAccrual.expiresOn),asc(toilAccrual.workedDate),asc(toilAccrual.id));
    const lotRank=new Map(lotOrder.map((row,index)=>[row.id,index]));
    const events=await tx.select({aggregateId:domainEvent.aggregateId,eventType:domainEvent.eventType,sequence:domainEvent.sequence,
      payload:sql<Record<string,unknown>>`jsonb_build_object('requestId', ${domainEvent.payload}->'requestId', 'daysConsumed', ${domainEvent.payload}->'daysConsumed', 'daysRestored', ${domainEvent.payload}->'daysRestored', 'splitFromRequestId', ${domainEvent.payload}->'splitFromRequestId', 'creditDates', ${domainEvent.payload}->'creditDates')`})
      .from(domainEvent).where(and(eq(domainEvent.tenantId,ctx.tenantId),anyUuid(domainEvent.subjectEmploymentId,empIds),
        inArray(domainEvent.eventType,['toil.consumed','toil.restored','leave-request.split','leave-request.credit-dates.frozen'])))
      .orderBy(asc(domainEvent.sequence));
    const net=new Map<string,{accrualId:string;requestId:string;days:number;seq:number}>();
    const roots=new Map<string,string>();
    const frozenDates=new Map<string,{date:string;days:number}[]>();
    for(const event of events){
      const payload=event.payload as Record<string,unknown>;
      if(event.eventType==='leave-request.credit-dates.frozen'){const rows=frozenCreditDates(payload.creditDates);if(rows&&!frozenDates.has(event.aggregateId))frozenDates.set(event.aggregateId,rows);}
      if(event.eventType==='leave-request.split'&&typeof payload.splitFromRequestId==='string')roots.set(event.aggregateId,payload.splitFromRequestId);
      if((event.eventType==='toil.consumed'||event.eventType==='toil.restored')&&lotRank.has(event.aggregateId)&&typeof payload.requestId==='string'){
        const key=event.aggregateId+'|'+payload.requestId,old=net.get(key);
        const amount=Number(event.eventType==='toil.consumed'?payload.daysConsumed:payload.daysRestored)*(event.eventType==='toil.consumed'?1:-1);
        if(Number.isFinite(amount))net.set(key,{accrualId:event.aggregateId,requestId:payload.requestId,days:round2((old?.days??0)+amount),seq:old?.seq??Number(event.sequence)});
      }
    }
    const rootOf=(id:string)=>{const seen=new Set<string>();while(roots.has(id)&&!seen.has(id)){seen.add(id);id=roots.get(id)!;}return id;};
    // Only the leave that used one of these credits, and the parts it was split into.
    const usedBy=new Set([...net.values()].map(x=>x.requestId));
    const wanted=[...new Set([...usedBy,...roots.keys()])].filter(id=>usedBy.has(rootOf(id)));
    const requests=await tx.select({id:leaveRequest.id,startDate:leaveRequest.startDate,endDate:leaveRequest.endDate,status:leaveRequest.status,days:leaveRequest.days})
      .from(leaveRequest).where(and(anyUuid(leaveRequest.id,wanted),anyUuid(leaveRequest.employmentId,empIds))).orderBy(asc(leaveRequest.startDate),asc(leaveRequest.id));
    const dates=await tx.select({leaveRequestId:leaveRequestDate.leaveRequestId,leaveDate:leaveRequestDate.leaveDate,days:leaveRequestDate.days,status:leaveRequestDate.status})
      .from(leaveRequestDate).where(anyUuid(leaveRequestDate.leaveRequestId,requests.map(x=>x.id))).orderBy(asc(leaveRequestDate.leaveDate),asc(leaveRequestDate.id));
    const usageByLot=new Map<string,CreditUsageDate[]>();
    for(const root of usedBy){
      const approved:CreditUsageDate[]=[];
      for(const request of requests.filter(x=>rootOf(x.id)===root)){
        const stored=dates.filter(x=>x.leaveRequestId===request.id);
        if(stored.length)for(const date of stored.filter(x=>x.status==='approved'))approved.push({requestId:request.id,date:date.leaveDate,days:Number(date.days)});
        else if(request.status==='approved') {
          const frozen=frozenDates.get(rootOf(request.id))?.filter(row=>row.date>=request.startDate&&row.date<=request.endDate);
          if(frozen && frozen.reduce((sum,row)=>sum+Math.round(row.days*100),0)===Math.round(Number(request.days)*100))
            approved.push(...frozen.map(row=>({...row,requestId:request.id})));
          else if(request.startDate===request.endDate)approved.push({requestId:request.id,date:request.startDate,days:Number(request.days)});
        }
      }
      approved.sort((a,b)=>a.date.localeCompare(b.date)||a.requestId.localeCompare(b.requestId));
      const split=projectCreditUsage([...net.values()].filter(x=>x.requestId===root&&x.days>0).sort((a,b)=>(lotRank.get(a.accrualId)??Infinity)-(lotRank.get(b.accrualId)??Infinity)||a.accrualId.localeCompare(b.accrualId)),approved);
      for(const [id,rows]of split)usageByLot.set(id,[...(usageByLot.get(id)??[]),...rows]);
    }
    // The employee can read their grant event, but RLS deliberately hides the HR actor's person row.
    // The name-only reader independently checks login ownership of each lot, and returns only the same
    // grant event selected above. It does not make that actor's profile readable.
    const ownActorRows=audience==='own'?await tx.execute(sql`
      SELECT event_id, actor_name FROM app.own_earned_credit_actors(${uuidArrayParam(lotIds)})
    `) as unknown as {event_id:string;actor_name:string|null}[]:[];
    const ownActorNames=new Map(ownActorRows.map(row=>[row.event_id,row.actor_name]));
    const rows:EarnedLeaveCreditRow[]=lotIds.flatMap(id=>byId.get(id)??[]).map(({lot,name,code,recordedAt,claimReason,grant})=>{
      const facts=creditRegisterFigures({earned:Number(lot.daysCredited),taken:Number(lot.daysTaken),state:lot.status,expiresOn:lot.expiresOn,today});
      const usage=usageByLot.get(lot.id)??[];
      const datedCredits=lot.datedCredit?remainingDatedToilCredit(lot.datedCredit,round2(Math.max(0,facts.earned-facts.used))).map(part=>({
        sequence:part.sequence,date:part.date,dayClass:part.dayClass,countedMinutes:part.countedMinutes,
        earned:part.days,used:round2(part.days-part.remainingDays),
        available:facts.status==='available'||facts.status==='partially_used'?part.remainingDays:0,
        expired:facts.status==='expired'?part.remainingDays:0,
      })):undefined;
      if(datedCredits&&(round2(datedCredits.reduce((n,part)=>n+part.earned,0))!==facts.earned
        ||round2(datedCredits.reduce((n,part)=>n+part.used,0))!==facts.used
        ||round2(datedCredits.reduce((n,part)=>n+part.available,0))!==facts.available
        ||round2(datedCredits.reduce((n,part)=>n+part.expired,0))!==facts.expired))
        throw new ToilNotEligibleError('The recorded dated credit balance does not match its earned lot.');
      return {accrualId:lot.id,employmentId:lot.employmentId,employeeName:name,employeeCode:code,workedDate:lot.workedDate,
        workedDayKind:lot.workedDayKind??lot.dayType,expiresOn:lot.expiresOn,...facts,reason:lot.note??claimReason,
        actorName:grant?(audience==='own'?ownActorNames.get(grant.id)??null:grant.name):null,actorIsSystem:grant?.type==='system',recordedAt:recordedAt.toISOString(),
        ...(datedCredits?{datedCredits}:{}),usage,unattributedUsed:round2(Math.max(0,facts.used-usage.reduce((sum,x)=>sum+x.days,0))),settled:lot.settledLedgerEntryId!=null,reversalReason:lot.reversalReason};
    });
    const last=first+rows.length-1;
    return {rows,matched,truncated:matched>last,summary,page:Math.floor((first-1)/limit)+1};
}

// ─── expiry sweep (ADR-0033 33-4) ────────────────────────────────────────────────────────────────────
const ORP_DIVISOR = 26; // EA-1955 ordinary rate of pay: monthly wages / 26 per day

export type ToilExpiryResult = {
  processed: number;
  converted: number;
  lapsed: number;
  convertedDays: number;
  convertedAmount: number;
  /**
   * Accruals that were DUE and VISIBLE to this caller but that `SETTLEABLE_BY_CALLER` left behind
   * because the caller cannot administer their company (review r3). Zero for a platform-wide admin.
   *
   * Reported rather than inferred because the alternative is indistinguishable from success. Narrowing
   * the read to the write set is what stops a dual-scoped operator rolling the whole transaction back —
   * but it also turns "three employees' statutory convert-to-pay obligations were skipped" into the same
   * `processed: 0` an admin sees when nothing was due. `closeReplacementLeaveYear` has never had this
   * problem: it writes a per-company `replacement-leave-year.closed` marker naming exactly what it
   * swept, so a partial run is legible in the event log. This is that signal, for the sweep that
   * discharges an already-incurred statutory liability.
   *
   * WHAT IT DELIBERATELY DOES NOT COUNT, because a figure that overstated its own reach would be worse
   * than no figure. The counting query runs inside the same `withTenant` transaction as the sweep, so
   * both are bounded by `toil_accrual`'s base READ policy. It therefore measures exactly the rows
   * `SETTLEABLE_BY_CALLER` removes ON TOP of what the caller could already see — the predicate slice 3
   * added, and the only new blindness. Rows the base policy hides (an hr_admin scoped to company A
   * simply cannot see company B's accruals at all) were never visible to this sweep before slice 3
   * either; counting them would require a privilege this session does not hold, and pretending to
   * would be the reassuring-figure failure this slice keeps finding. So: non-zero means "you can see
   * work you may not do"; zero means "nothing was hidden from you by the settle predicate", NOT
   * "nothing is outstanding anywhere in the tenant".
   */
  skippedOutOfScope: number;
};

/** One accrual to sweep. `remaining` = daysCredited − daysTaken (only the still-unspent in-lieu days).
 *  Phase-B #14 adds the worked-day shape (`dayType`, `otMinutes`) so a First-Schedule convert-to-pay can
 *  reconcile to the EXACT s.60(3)/s.60D(3) cash for that day-type rather than a generic ORP × banked-days. */
type SweepRow = {
  datedCredit?:DatedToilCreditEvidence|null;
  id: string;
  employmentId: string;
  remaining: number;
  expiryAction: ToilExpiryAction;
  workedDate: string;
  /** 296fc027: NULL on a self-declared (employee-request) credit — no attendance row, so no day type. */
  dayType: 'workday' | 'rest_day' | 'holiday' | null;
  otMinutes: number;
  /** 3fb1a611: the kind of day that earned it — lets the valuation note name an OFF day rather than call it unknown. */
  workedDayKind?: ToilWorkedDayKind | null;
};

/**
 * RL Control Engine (0113) · shared sweep executor. For each row: debit the replacement-leave credit by the
 * REMAINING `daysCredited − daysTaken` (never the already-consumed portion — those days flipped to 'taken' on
 * consumption and must not be re-debited), follow the FROZEN `expiryAction` (convert_to_pay records the owed
 * ORP as an event with NO auto-disbursement; lapse forfeits), set the terminal status, and append
 * `toil.converted`/`toil.lapsed`. ORP is valued from CURRENT wages with `asOf` noted on the payload (the admin
 * reconciles to the correct period at pay time — no silent contemporaneous-wage assumption). Shared by
 * `runToilExpiry` (natural expiry) and `closeReplacementLeaveYear` (year-end forfeit); only the SELECT differs.
 */
async function expireAccrualsTx(
  tx: Tx,
  ctx: SessionContext,
  rows: SweepRow[],
  asOf: string,
): Promise<ToilExpiryResult> {
  if (rows.length === 0)
    return { processed: 0, converted: 0, lapsed: 0, convertedDays: 0, convertedAmount: 0, skippedOutOfScope: 0 };

  // Current s.2 wages for the employees whose TOIL converts to pay (ORP = wages / 26 per day).
  const convertEmpIds = [...new Set(rows.filter((d) => d.expiryAction === 'convert_to_pay').map((d) => d.employmentId))];
  const wagesBy = new Map<string, number>();
  // Phase-B #14: the employee's company/country so a First-Schedule (≤ ceiling) convert can reconcile to the
  // exact s.60(3)/s.60D(3) cash for the worked day-type via the localization OT math (not a generic ORP×days).
  const countryBy = new Map<string, string | null>();
  if (convertEmpIds.length) {
    const comps = await tx
      .select({
        employmentId: compensation.employmentId,
        basic: compensation.basicSalary,
        allowance: compensation.monthlyAllowance,
        country: company.country,
      })
      .from(compensation)
      .innerJoin(employment, eq(employment.id, compensation.employmentId))
      .innerJoin(company, eq(company.id, employment.companyId))
      .where(and(inArray(compensation.employmentId, convertEmpIds), isNull(compensation.validTo), isNull(compensation.supersededAt)));
    for (const c of comps) {
      wagesBy.set(c.employmentId, round2(Number(c.basic) + Number(c.allowance ?? 0)));
      countryBy.set(c.employmentId, c.country);
    }
  }
  const replacementTypeId = await ensureReplacementLeaveType(tx, ctx.tenantId);

  // Phase-B #14: resolve the OT body per distinct country once (the eligibility ceiling + the two configurable
  // excess-hours multipliers). The exact statutory entitlement only governs a First-Schedule employee (wages ≤
  // ceiling); above it, OT comp is contractual and the generic ORP × banked-days basis is kept unchanged.
  type OtBody = { wageCeiling: number; restDayExcessMultiplier?: number; holidayExcessMultiplier?: number };
  const otByCountry = new Map<string | null, OtBody>();
  for (const country of new Set(countryBy.values())) {
    const pack = packFor(country);
    const ot = pack ? (await pack.payroll.loadRuleset(tx, { asOf })).ot : { wageCeiling: 4000 };
    otByCountry.set(country, ot);
  }

  /**
   * The cash a convert-to-pay row owes. For a First-Schedule employee (wages ≤ ceiling) this is the EXACT
   * s.60(3)/s.60D(3) statutory entitlement for the original worked day-type — reusing the localization
   * `overtimePay` math — NOT the generic `daysCredited × ORP` (which over/under-pays under premium_equivalent
   * banking). Above the ceiling (no statutory floor), the generic ORP × banked-days basis is preserved.
   * Returns the amount + which basis was used (recorded on the event for auditability).
   */
  const convertAmountFor = (a: SweepRow): { amount: number; basis: 'statutory_exact' | 'generic_orp' | 'dated_classes'; datedValuation?:unknown } => {
    const wages = wagesBy.get(a.employmentId) ?? 0;
    const country = countryBy.get(a.employmentId) ?? null;
    const ot = otByCountry.get(country) ?? { wageCeiling: 4000 };
    const ceiling = ot.wageCeiling;
    const pack = packFor(country);
    if(a.datedCredit){
      const retained=remainingDatedToilCredit(a.datedCredit,a.remaining);
      const datedValuation=retained.map(part=>{
        let amount=0,basis:'statutory_exact'|'generic_orp'='generic_orp';
        // Tier/claim credits keep their original ORP valuation. Measured rest/holiday
        // credits retain that dated statutory shape, scaled only by their unused credit.
        if(part.remainingDays>0&&part.days>0&&['measuredRestDay','measuredHoliday'].includes(part.rule)&&pack&&wages>0&&wages<=ceiling){
          const entitlement=pack.payroll.overtimePay({monthlyWages:wages,
            days:[{dayType:part.rule==='measuredRestDay'?'rest_day':'holiday',minutes:part.sourceMinutes}],wageCeiling:ceiling,
            restDayExcessMultiplier:ot.restDayExcessMultiplier,holidayExcessMultiplier:ot.holidayExcessMultiplier});
          if(!entitlement.eligible)throw new ToilNotEligibleError('The recorded dated statutory credit cannot be valued.');
          amount=round2(entitlement.total*part.remainingDays/part.days);basis='statutory_exact';
        }else amount=round2(part.remainingDays*(wages/ORP_DIVISOR));
        return {sequence:part.sequence,date:part.date,dayClass:part.dayClass,rule:part.rule,originalDays:part.days,
          remainingDays:part.remainingDays,amount,basis};
      });
      return {amount:round2(datedValuation.reduce((n,part)=>n+part.amount,0)),basis:'dated_classes',datedValuation};
    }
    // 296fc027 · AN UNKNOWN DAY TYPE CANNOT BE VALUED STATUTORILY, so it is not pretended otherwise. A
    // self-declared credit (the employee-request path) has no attendance row behind it and therefore no
    // day type, and the exact s.60(3)/s.60D(3) cash is a FUNCTION of the day type — rest day and public
    // holiday pay at different multiples. Guessing one would produce a confident, wrong statutory figure
    // on a legal obligation. Falling back to the contractual ORP × banked-days basis is the honest answer,
    // and `valuationNote` on the event says the day type was self-declared so the admin reconciles it by
    // hand at pay time rather than trusting a number the system could not derive.
    if (a.dayType != null && pack && wages > 0 && wages <= ceiling) {
      // Exact statutory cash for the worked day-type (s.60(3) rest day, s.60D(3) holiday, s.60A workday OT).
      // The two configurable excess-hours multipliers (ADR-0019 ot ruleset) are threaded so TOIL cash-out
      // never diverges from what the same day would earn in payroll.
      const otp = pack.payroll.overtimePay({
        monthlyWages: wages,
        days: [{ dayType: a.dayType, minutes: a.otMinutes }],
        wageCeiling: ceiling,
        restDayExcessMultiplier: ot.restDayExcessMultiplier,
        holidayExcessMultiplier: ot.holidayExcessMultiplier,
      });
      if (otp.eligible) return { amount: round2(otp.total), basis: 'statutory_exact' };
    }
    // Not First-Schedule (or no pack): contractual ORP × remaining banked days.
    return { amount: round2(a.remaining * (wages / ORP_DIVISOR)), basis: 'generic_orp' };
  };

  let converted = 0;
  let lapsed = 0;
  let convertedDays = 0;
  let convertedAmount = 0;
  for (const a of rows) {
    const days = round2(a.remaining);
    if (days <= 0) continue; // nothing left to forfeit (fully consumed already) — defensive, SELECT filters it
    const convert = a.expiryAction === 'convert_to_pay';
    // Debit the replacement-leave credit either way — the unused in-lieu day is gone (paid out or forfeited).
    // 3fb1a611: the debit's id is recorded on the credit (`settled_ledger_entry_id`) so the Leave Credit
    // history can say which credit an Expired / Paid out line belongs to.
    const [settled] = await tx
      .insert(leaveLedger)
      .values({
        tenantId: ctx.tenantId,
        employmentId: a.employmentId,
        leaveTypeId: replacementTypeId,
        entryType: 'debit',
        days: (-days).toFixed(2),
        effectiveOn: asOf,
      })
      .returning({ id: leaveLedger.id });
    // Phase-B #14: exact s.60(3)/s.60D(3) cash for a First-Schedule employee (statutory_exact); generic
    // ORP × banked-days for > ceiling staff (generic_orp). Basis is recorded on the event for auditability.
    const owed = convert ? convertAmountFor(a) : { amount: 0, basis: 'generic_orp' as const };
    const amount = owed.amount;
    await tx
      .update(toilAccrual)
      .set({ status: convert ? 'converted_to_pay' : 'lapsed', settledLedgerEntryId: settled.id })
      .where(eq(toilAccrual.id, a.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'toil-accrual',
      aggregateId: a.id,
      eventType: convert ? 'toil.converted' : 'toil.lapsed',
      actor: actorOf(ctx),
      subjectEmploymentId: a.employmentId,
      payload: {
        workedDate: a.workedDate,
        daysCredited: days,
        asOf,
        ledgerEntryId: settled.id,
        ...(a.workedDayKind ? { workedDayKind: a.workedDayKind } : {}),
        ...(convert
          ? {
              amountOwed: amount,
              orpDivisor: ORP_DIVISOR,
              // Phase-B #14: 'statutory_exact' ⇒ reconciled to the exact EA s.60(3)/s.60D(3) cash for the
              // worked day-type (First Schedule); 'generic_orp' ⇒ contractual ORP × banked days (> ceiling).
              valuationBasis: owed.basis,
              ...('datedValuation' in owed?{datedValuation:owed.datedValuation,creditConsumptionOrder:'earliestDateFirst'}:{}),
              dayType: a.dayType,
              valuationNote:
                owed.basis === 'dated_classes'
                  ? 'Each recorded dated class retains its credit and valuation rule; earlier dated credits were used first. Only each remaining dated balance is valued.'
                  : owed.basis === 'statutory_exact'
                  ? 'Exact s.60(3)/s.60D(3) cash for the worked day-type, valued at close-run wages; reconcile to the correct pay period.'
                  : a.workedDayKind === 'off_day'
                    ? // 3fb1a611: an OFF day IS recorded, but this repo's verified statutory sources
                      // (docs/architecture/STATUTORY-SOURCES.md §6) state no rule for off-day work, so no
                      // exact figure is claimed — ORP basis, named as an off day for the person reconciling.
                      'Off day: ORP computed at close-run wages. No exact statutory figure for off-day work is recorded in this system — verify before paying.'
                    : a.dayType == null
                      ? // 296fc027: a self-declared credit. The day type was never recorded, so the exact
                        // statutory cash for it cannot be computed — this is the contractual ORP basis and
                        // needs a human to reconcile it if the employee is within the First Schedule.
                        'Self-declared replacement leave with no recorded day type: ORP computed at close-run wages. The exact statutory overtime cash could not be derived — verify the worked day before paying.'
                      : 'ORP computed at close-run wages; reconcile to the correct pay period.',
            }
          : {}),
      },
    });
    if (convert) {
      converted += 1;
      convertedDays = round2(convertedDays + days);
      convertedAmount = round2(convertedAmount + amount);
    } else {
      lapsed += 1;
    }
  }
  // `skippedOutOfScope: 0` — this helper is handed the rows to sweep and knows nothing about which ones
  // a caller could not see. `runToilExpiry` owns that question and overlays the real figure.
  return { processed: converted + lapsed, converted, lapsed, convertedDays, convertedAmount, skippedOutOfScope: 0 };
}

/**
 * SELECT WHAT YOU MAY WRITE. Both statutory sweeps below read a set of `status='active'` accruals and
 * then UPDATE every row they got back, i.e. they assume visibility implies writability. On
 * `toil_accrual` those are two DIFFERENT predicates and always have been: the read side is
 * `app.can_see_employment` (admin-for-company OR SELF OR the recursive administrative-manager chain,
 * 0109) while the write side is `app.can_admin_employment` (admin-for-company only, 0016), and 0314
 * adds `app.can_admin_payroll_employment` to the read side as well.
 *
 * So a caller who clears `isAdminCtx` but holds hr_admin in company A while ALSO being an employee of,
 * or a manager in, or a payroll partner for, company B selects B's rows and cannot update them. The
 * UPDATE does not skip those rows — it raises "new row violates row-level security policy" and rolls
 * the whole transaction back, taking company A's settlement with it. G5 claims the TOIL statutory floor
 * is reachable when the module is revoked; for a dual-scoped operator it would not have been reachable
 * at all, and the failure is an unhandled 500 rather than a partial result.
 *
 * Slice 3 is what makes this live, exactly as with the payroll-partner read gap: both functions used to
 * open with `if (!toilEnabled()) throw`, and TOIL_ENABLED is set in no tracked env file, so the path
 * refused everyone. Adding the write predicate to the read makes the two sets identical, so a row this
 * caller cannot settle is never picked up and the companies they CAN settle still settle.
 */
const SETTLEABLE_BY_CALLER = sql`app.can_admin_employment(${toilAccrual.employmentId})`;

type ToilSweepSubject = { id: string; employmentId: string };
/** The sweep owner already holds Access and exclusive configuration before nomination. Capture the
 * complete ordered subject set before any wait, then join the existing Attendance/Payroll credit key
 * without waiting or retries. Partial acquisition requires the enclosing sweep transaction rollback.
 */
async function lockToilSweepSubjectsTx(tx: Tx, ctx: SessionContext, nominated: readonly ToilSweepSubject[]) {
  const employees = [...new Set(nominated.map(row => row.employmentId))].sort();
  if (!employees.length) return;
  await lockLeaveDependenciesTx(tx, ctx.tenantId, employees);
  for (const employmentId of employees) {
    const [row] = await tx.execute<{ acquired: boolean }>(sql`select pg_try_advisory_xact_lock(hashtextextended(${ctx.tenantId + ':' + employmentId},0)) as acquired`);
    if (row?.acquired !== true) throw new LeaveDependencyUnavailable();
  }
}
function assertToilSweepSubjectsUnchanged(nominated: readonly ToilSweepSubject[], fresh: readonly ToilSweepSubject[]) {
  const keys = (rows: readonly ToilSweepSubject[]) => rows.map(row => `${row.employmentId}:${row.id}`).sort();
  if (JSON.stringify(keys(nominated)) !== JSON.stringify(keys(fresh))) throw new LeaveDependencyUnavailable();
}
/** NOWAIT refusal and database error bodies never escape as raw row/query details. */
async function lockedToilSweepRows<T>(read: () => PromiseLike<T>): Promise<T> {
  try { return await read(); } catch { throw new LeaveDependencyUnavailable(); }
}

/**
 * The expiry sweep's due accruals, nominated, locked and re-read exactly as `runToilExpiry` always did:
 * status 'active', expiry date reached, settleable by this caller; every subject's leave-dependency and credit
 * lock; then the same rows FOR UPDATE NOWAIT, refused if the set moved. `employmentIds` narrows all three reads
 * to one batch of employees (the background job, core/toil-sweep-worker.ts); null reads the whole tenant. The
 * caller already holds the Access lock and a leave-dependency configuration lock.
 */
async function lockedDueToilAccrualsTx(tx: Tx, ctx: SessionContext, today: string, employmentIds: readonly string[] | null): Promise<SweepRow[]> {
  const batch = employmentIds ? inArray(toilAccrual.employmentId, [...employmentIds]) : undefined;
  const nominated = await tx.select({ id: toilAccrual.id, employmentId: toilAccrual.employmentId }).from(toilAccrual)
    .where(and(eq(toilAccrual.status, 'active'), lte(toilAccrual.expiresOn, today), SETTLEABLE_BY_CALLER, batch));
  await lockToilSweepSubjectsTx(tx, ctx, nominated);
  const due = await lockedToilSweepRows(() => tx
    .select({
      id: toilAccrual.id,
      employmentId: toilAccrual.employmentId,
      daysCredited: toilAccrual.daysCredited,
      daysTaken: toilAccrual.daysTaken,
      expiryAction: toilAccrual.expiryAction,
      workedDate: toilAccrual.workedDate,
      // Phase-B #14: the worked-day shape so a First-Schedule convert reconciles to the exact statutory cash.
      dayType: toilAccrual.dayType,
      datedCredit: toilAccrual.datedCredit,
      otMinutes: toilAccrual.otMinutes,
      workedDayKind: toilAccrual.workedDayKind,
    })
    .from(toilAccrual)
    .where(and(eq(toilAccrual.status, 'active'), lte(toilAccrual.expiresOn, today), SETTLEABLE_BY_CALLER, batch))
    .orderBy(asc(toilAccrual.employmentId), asc(toilAccrual.id))
    .for('update', { of: toilAccrual, noWait: true }));
  assertToilSweepSubjectsUnchanged(nominated, due);
  return due.map((d) => ({
    id: d.id,
    employmentId: d.employmentId,
    remaining: round2(Number(d.daysCredited) - Number(d.daysTaken)),
    expiryAction: d.expiryAction,
    workedDate: d.workedDate,
    dayType: d.dayType as 'workday' | 'rest_day' | 'holiday',
    otMinutes: d.otMinutes,
    workedDayKind: d.workedDayKind,
    datedCredit: d.datedCredit,
  }));
}

/** A sweep's admin assertion, for the whole-tenant functions and for every unit of their background jobs. */
export function assertToilSweepAuthority(ctx: SessionContext): void {
  if (!isAdminCtx(ctx)) throw new ToilSweepForbiddenError();
}

/**
 * The configuration lock a BATCH of either sweep takes. The whole-tenant sweeps take it exclusively because the
 * shared executor `expireAccrualsTx` may create the tenant's REPLACEMENT leave type (`ensureReplacementLeaveType`
 * inserts on a miss). A batch takes it SHARED and first resolves that type with `findReplacementLeaveTypeIdTx`, the
 * same read `ensureReplacementLeaveType` begins with. Every writer that can remove or reclassify a leave type
 * (archive, rules, delete: core/admin.ts) takes this lock exclusively, so while the batch holds it shared the type it
 * found is still the one `ensureReplacementLeaveType` finds later in the same transaction: a batch with the type
 * present never creates it. The job ensures the type once, before any batch (`ensureReplacementLeaveTypeForSweepTx`);
 * only if it was archived or deleted after that does a batch find none, and only then does it take the lock
 * exclusively (a non-waiting try, so a busy refusal retries) and let the executor create it, as the old sweep did.
 */
async function lockToilSweepBatchConfigurationTx(tx: Tx, tenantId: string): Promise<'shared' | 'exclusive'> {
  await lockLeaveDependencyReadConfigurationTx(tx, tenantId);
  if (await findReplacementLeaveTypeIdTx(tx, tenantId)) return 'shared';
  await lockLeaveDependencyConfigurationTx(tx, tenantId);
  return 'exclusive';
}

/**
 * The sweeps' one configuration write, made once before a background run's batches: the tenant's REPLACEMENT
 * leave type, under the Access lock and the configuration lock EXCLUSIVELY (what the whole-tenant sweep held while
 * `expireAccrualsTx` created it). The job calls it only when its plan has an accrual to settle, which is exactly
 * when the whole-tenant sweep reached `ensureReplacementLeaveType`. Idempotent.
 */
export async function ensureReplacementLeaveTypeForSweepTx(tx: Tx, ctx: SessionContext): Promise<string> {
  assertToilSweepAuthority(ctx);
  await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
  await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
  return ensureReplacementLeaveType(tx, ctx.tenantId);
}


/**
 * Expire active TOIL accruals whose expiry date has arrived. Each follows its FROZEN expiry_action via
 * `expireAccrualsTx`. Only the still-unspent remainder (`daysCredited − daysTaken`) is debited — consumed days
 * already flipped to 'taken' on consumption. Idempotent — only `status='active'` rows are touched, so
 * re-running is safe. `today` is injected for deterministic tests.
 *
 * UNGATED as of ADR-0077 slice 3 (F15), deliberately, and for the same reason as payroll's
 * `excludeToilDays`. This sweep is how an ALREADY-INCURRED liability gets discharged: for a
 * First-Schedule-eligible employee, unused TOIL must convert to pay and may never lapse (see
 * ELIGIBLE_FLOOR / `onExpiry: 'convert_to_pay'` above) — that is statutory, not a product feature.
 *
 * Gating it on the entitlement would have meant a tenant whose TOIL module lapses (trial end,
 * downgrade, non-payment) can no longer settle the days its employees already banked: the sweep
 * throws, and app/admin/toil/page.tsx hides the button that calls it, so the obligation becomes
 * unreachable through every path while the debt stays on the books. Under the old deployment flag
 * that took an operator editing .env; a per-tenant entitlement makes it an ordinary commercial event.
 *
 * What the entitlement still governs is NEW accrual and the UI — you can stop banking TOIL, you
 * cannot strand what was already banked. Safe when the module is off and always was: with no accrual
 * rows there is nothing due and this returns zeros.
 *
 * UNGATED IS NOT UNGUARDED. Removing the entitlement check removed the only check that was on this
 * path, so an explicit admin assertion replaces it — see `ToilSweepForbiddenError`. The two are
 * different questions ("did this tenant buy TOIL?" vs. "may this caller settle it?") and only the
 * second one should have been answered here all along.
 */
export async function runToilExpiry(ctx: SessionContext, p: { today: string }): Promise<ToilExpiryResult> {
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  p = { today: p.today };
  if (!isAdminCtx(ctx)) throw new ToilSweepForbiddenError();
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    // The shared executor may create the replacement catalogue entry, so this owner is exclusive.
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    const rows = await lockedDueToilAccrualsTx(tx, ctx, p.today, null);
    // THE RESIDUE, COUNTED (review r3). Identical predicate MINUS `SETTLEABLE_BY_CALLER`, so the
    // difference is exactly the accruals that were due and that this caller's company scope hid. Both
    // reads run inside the same `withTenant` transaction, so tenant RLS still applies to both and this
    // can never count another tenant's rows. Without it a company-scoped admin sees the same
    // `processed: 0` for "nothing was due" and for "someone else's statutory convert-to-pay obligations
    // are three days overdue and I am not allowed to settle them" — and a sweep that silently settles a
    // subset should say which subset.
    const [dueAll] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(toilAccrual)
      .where(and(eq(toilAccrual.status, 'active'), lte(toilAccrual.expiresOn, p.today)));
    const result = await expireAccrualsTx(tx, ctx, rows, p.today);
    return { ...result, skippedOutOfScope: Math.max(0, Number(dueAll?.n ?? 0) - rows.length) };
  });
}

// ─── year-end rollover (RL Control Engine, 0113) ─────────────────────────────────────────────────────

/**
 * 29246f3d revision 3: whether the year-end close still has a credit to end for this caller, so its button is shown only
 * then. A credit granted since that release ends on its own expiry date and the close leaves it alone; what is left are the
 * older active credits whose frozen `carryForwardAtYearEnd` is false. The same credits the run may settle, one `exists`.
 */
export function hasCreditsEndingAtYearClose(ctx: SessionContext): Promise<boolean> {
  return withTenant(ctx, async (tx) => {
    const [row] = Array.from(
      await tx.execute<{ any: boolean }>(
        sql`select exists (select 1 from ${toilAccrual} where ${toilAccrual.status} = 'active' and not ${toilAccrual.carryForwardAtYearEnd} and ${SETTLEABLE_BY_CALLER}) as "any"`,
      ),
    );
    return row.any === true;
  });
}

export type CloseReplacementYearResult = ToilExpiryResult & {
  /** true ⇒ this boundary was already closed (idempotent re-fire); nothing was swept. */
  alreadyClosed: boolean;
  /** accruals that survived because their frozen carryForwardAtYearEnd is true. */
  carriedForward: number;
};

/**
 * Year-end rollover for replacement leave (gated). For the credits granted before 29246f3d revision 3, which kept the rule
 * they were given with: each `status='active'` accrual whose FROZEN `carryForwardAtYearEnd` is false is ended at the cycle boundary (via the shared
 * `expireAccrualsTx`, debiting only the unspent remainder and following the frozen expiryAction); accruals with
 * carry-forward true survive untouched. Kept OUT of `openLeaveYear` (REPLACEMENT is register-backed, matching
 * the earned-leave precedent), and MUST run before `openLeaveYear` for the same boundary.
 *
 * Boundary, not a calendar constant: `asOf` is the calendar close date (`${year}-12-31` for calendar tenants);
 * for `anniversary` leave-cycle tenants each employment's boundary is computed from `earnedCycleStart` so RL
 * expiry stays in sync with the rest of that employee's balance roll.
 *
 * Idempotency beyond "no active rows left": a `replacement-leave-year.closed` marker event per
 * (boundary, COMPANY) makes a re-fire (or a race against `runToilExpiry`) a true no-op rather than
 * incidentally safe.
 */
/**
 * UNGATED for the same reason as `runToilExpiry` — the year-end floor settles an incurred statutory
 * liability, so a lapsed entitlement must not be able to strand it. See that function's note. And
 * ADMIN-ONLY for the same reason too: the entitlement gate was the only check on this path, so removing
 * it needed an authorization check to replace it, not nothing.
 *
 * THE MARKER IS PER COMPANY, AND THE GRAIN IS THE WHOLE POINT (ADR-0077 slice 3 review). It used to be
 * one tenant-wide marker keyed on `payload->>'asOf'` alone, while the accrual SELECT below runs under
 * `toil_accrual_rls` → `can_see_employment` → `is_admin_for(company)`, which is COMPANY-SCOPED. Those
 * two grains do not match, and the mismatch is not academic: an hr_admin delegated to one company of a
 * group swept only that company's accruals and wrote a marker that claimed the entire tenant. Every
 * later close for that boundary — including the group admin's — returned `alreadyClosed: true` and
 * settled nothing, and `domain_event` has UPDATE/DELETE REVOKEd from `ai_hr_app`, so there is no way
 * back through the product. The First-Schedule convert-to-pay obligation that ungating this function
 * exists to protect would have been permanently unreachable for every other company in the group.
 *
 * So a marker now claims exactly what it swept: one per company that had visible active accruals at
 * this boundary, carrying `companyId` in the payload. A marker with NO `companyId` is a pre-slice-3
 * tenant-wide one and is still honoured as closing everything, so an already-closed boundary on a live
 * deployment does not silently re-open.
 */
export async function closeReplacementLeaveYear(
  ctx: SessionContext,
  p: { asOf: string },
): Promise<CloseReplacementYearResult> {
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map(grant => ({ ...grant })) };
  p = { asOf: p.asOf };
  if (!isAdminCtx(ctx)) throw new ToilSweepForbiddenError();
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    const empty: CloseReplacementYearResult = {
      processed: 0, converted: 0, lapsed: 0, convertedDays: 0, convertedAmount: 0, skippedOutOfScope: 0,
      alreadyClosed: false, carriedForward: 0,
    };

    const markers = await replacementYearMarkersTx(tx, ctx, p.asOf);
    if (markers.closedTenantWide) return { ...empty, alreadyClosed: true };

    const active = await lockedActiveToilAccrualsTx(tx, ctx, null);

    // Companies this caller can actually see accruals for. A company with no visible active accrual is
    // NOT in scope and gets no marker — that is what stops a partial sweep from claiming the group.
    const inScope = active.filter((a) => !markers.closedCompanies.has(a.companyId));
    const scopeCompanies = [...new Set(inScope.map((a) => a.companyId))].sort();
    // Everything this caller could close at this boundary already carries a marker ⇒ a genuine
    // idempotent re-fire.
    //
    // DECIDED FROM THE MARKERS, NOT FROM THE LEFTOVER ACCRUALS (slice 3 review r2). This used to read
    // `active.length > 0 && scopeCompanies.length === 0`, which silently skipped the ORDINARY re-fire:
    // once a close has actually settled everything, `expireAccrualsTx` has flipped every row to
    // 'converted_to_pay'/'lapsed', so `active` is EMPTY, the condition never fires, no marker is
    // consulted, and the function returns `alreadyClosed: false` — the marker guard this docblock calls
    // "a true no-op rather than incidentally safe" was back to being incidentally safe on the one path
    // that matters. app/admin/toil/page.tsx branches on exactly this field, so a re-run of a completed
    // close reported "closed 0 accruals" instead of "already closed".
    if (markers.count > 0 && scopeCompanies.length === 0) return { ...empty, alreadyClosed: true };

    const { agg, carriedForward, perCompany } = await sweepReplacementYearTx(tx, ctx, p.asOf, inScope);

    // ONE MARKER PER COMPANY SWEPT; the per-accrual toil.converted/toil.lapsed rows are the audit (mirrors
    // the leave-year.opened skip comment).
    for (const companyId of scopeCompanies) {
      const ofCompany = inScope.filter((a) => a.companyId === companyId);
      await appendReplacementYearClosedTx(tx, ctx, {
        asOf: p.asOf,
        companyId,
        leaveCycle: ofCompany[0]?.leaveCycle ?? null,
        carriedForward: ofCompany.filter((a) => a.carryForwardAtYearEnd).length,
        subtotal: perCompany.get(companyId) ?? emptyToilExpiryResult(),
      });
    }
    return { ...agg, alreadyClosed: false, carriedForward };
  });
}

/** Zero, and the per-company / run total arithmetic of the close (also how a background run adds its batches). */
export const emptyToilExpiryResult = (): ToilExpiryResult => ({ processed: 0, converted: 0, lapsed: 0, convertedDays: 0, convertedAmount: 0, skippedOutOfScope: 0 });
export const addToilExpiryResults = (x: ToilExpiryResult, y: ToilExpiryResult): ToilExpiryResult => ({
  processed: x.processed + y.processed,
  converted: x.converted + y.converted,
  lapsed: x.lapsed + y.lapsed,
  convertedDays: round2(x.convertedDays + y.convertedDays),
  convertedAmount: round2(x.convertedAmount + y.convertedAmount),
  // Always 0 on the close, and that is a statement rather than an oversight: that sweep already
  // reports its scope truthfully, by writing one `replacement-leave-year.closed` marker per company
  // it actually swept. `runToilExpiry` has no such marker, which is why it needs the count.
  skippedOutOfScope: x.skippedOutOfScope + y.skippedOutOfScope,
});

/** The boundary's close markers, as the close always read them before deciding anything. */
async function replacementYearMarkersTx(tx: Tx, ctx: SessionContext, asOf: string) {
  // Idempotency guard beyond "no active rows left": a prior close marker for this exact boundary ⇒ true
  // no-op (so a re-fire, or a race against runToilExpiry, is genuinely idempotent, not incidentally safe).
  // Read ALL of them, not `limit(1)`, because the grain is per company now.
  const markers = await tx
    .select({ companyId: sql<string | null>`${domainEvent.payload} ->> 'companyId'` })
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.tenantId, ctx.tenantId),
        eq(domainEvent.eventType, 'replacement-leave-year.closed'),
        sql`${domainEvent.payload} ->> 'asOf' = ${asOf}`,
      ),
    );
  const closedCompanies = new Set(markers.map((m) => m.companyId).filter((c): c is string => c != null));
  // A legacy marker (no companyId) closed the whole tenant. Honour it verbatim rather than re-opening
  // a boundary an earlier release already recorded as closed.
  const closedTenantWide = markers.some((m) => m.companyId == null);
  return { count: markers.length, closedCompanies, closedTenantWide };
}

/**
 * The close's active accruals, nominated, locked and re-read exactly as `closeReplacementLeaveYear` always did;
 * `employmentIds` narrows the three reads to one batch of employees (null: the whole tenant).
 */
async function lockedActiveToilAccrualsTx(tx: Tx, ctx: SessionContext, employmentIds: readonly string[] | null) {
  const batch = employmentIds ? inArray(toilAccrual.employmentId, [...employmentIds]) : undefined;
  // The leave cycle drives the boundary, and it is PER-COMPANY: a mixed-cycle tenant must sweep each
  // company at its OWN boundary. Join `company` so each accrual carries its own employment's leave cycle
  // (the previous single-company SELECT applied one arbitrary company's cycle tenant-wide — bug #19).
  const nominated = await tx.select({ id: toilAccrual.id, employmentId: toilAccrual.employmentId }).from(toilAccrual)
    .where(and(eq(toilAccrual.status, 'active'), SETTLEABLE_BY_CALLER, batch));
  await lockToilSweepSubjectsTx(tx, ctx, nominated);
  const active = await lockedToilSweepRows(() => tx
    .select({
      id: toilAccrual.id,
      employmentId: toilAccrual.employmentId,
      daysCredited: toilAccrual.daysCredited,
      daysTaken: toilAccrual.daysTaken,
      expiryAction: toilAccrual.expiryAction,
      carryForwardAtYearEnd: toilAccrual.carryForwardAtYearEnd,
      workedDate: toilAccrual.workedDate,
      // Phase-B #14: the worked-day shape so a First-Schedule convert reconciles to the exact statutory cash.
      dayType: toilAccrual.dayType,
      datedCredit: toilAccrual.datedCredit,
      otMinutes: toilAccrual.otMinutes,
      workedDayKind: toilAccrual.workedDayKind,
      hiredOn: employment.hiredOn,
      companyId: employment.companyId,
      leaveCycle: company.leaveCycle,
    })
    .from(toilAccrual)
    .innerJoin(employment, eq(employment.id, toilAccrual.employmentId))
    .innerJoin(company, eq(company.id, employment.companyId))
    .where(and(eq(toilAccrual.status, 'active'), SETTLEABLE_BY_CALLER, batch))
    .orderBy(asc(toilAccrual.employmentId), asc(toilAccrual.id))
    .for('update', { of: toilAccrual, noWait: true }));
  assertToilSweepSubjectsUnchanged(nominated, active);
  return active;
}
type ActiveCloseRow = Awaited<ReturnType<typeof lockedActiveToilAccrualsTx>>[number];
type ReplacementYearLeaveCycle = ActiveCloseRow['leaveCycle'];

/** Forfeit (or carry forward) the in-scope accruals at their boundaries, with the run and per-company totals. */
async function sweepReplacementYearTx(tx: Tx, ctx: SessionContext, asOf: string, inScope: readonly ActiveCloseRow[]) {
  let carriedForward = 0;
  // Each row carries its own per-company boundary; calendar rows resolve to `asOf`, anniversary rows to the
  // employee's own cycle start. We branch per row so a mixed-cycle tenant closes every company correctly.
  const rows: (SweepRow & { boundary: string; companyId: string })[] = [];
  for (const a of inScope) {
    if (a.carryForwardAtYearEnd) {
      carriedForward += 1;
      continue; // survives the close — frozen opt-in carry-forward
    }
    const boundary = a.leaveCycle === 'anniversary' ? earnedCycleStart(a.hiredOn, asOf, 'anniversary') : asOf;
    rows.push({
      id: a.id,
      employmentId: a.employmentId,
      companyId: a.companyId,
      remaining: round2(Number(a.daysCredited) - Number(a.daysTaken)),
      expiryAction: a.expiryAction,
      workedDate: a.workedDate,
      dayType: a.dayType as 'workday' | 'rest_day' | 'holiday',
      otMinutes: a.otMinutes,
      workedDayKind: a.workedDayKind,
      datedCredit: a.datedCredit,
      boundary,
    });
  }

  // Sweep each row at its own per-company boundary, accumulating a PER-COMPANY subtotal as well as the
  // run total: the marker each company gets must describe what was settled for THAT company, or it is the
  // same overstatement one grain down.
  let agg = emptyToilExpiryResult();
  const perCompany = new Map<string, ToilExpiryResult>();
  for (const r of rows) {
    const part = await expireAccrualsTx(tx, ctx, [r], r.boundary);
    agg = addToilExpiryResults(agg, part);
    perCompany.set(r.companyId, addToilExpiryResults(perCompany.get(r.companyId) ?? emptyToilExpiryResult(), part));
  }
  return { agg, carriedForward, perCompany };
}

/** One company's close marker. */
async function appendReplacementYearClosedTx(tx: Tx, ctx: SessionContext, m: ReplacementYearCloseCompany & { asOf: string }) {
  // `aggregateId` is the COMPANY, so the event log reads as "this company's replacement-leave year was
  // closed" — which is the fact, and which the previous version's tenant aggregateId overstated.
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'replacement-leave-year',
    aggregateId: m.companyId,
    eventType: 'replacement-leave-year.closed',
    actor: actorOf(ctx),
    // leaveCycle is per-company (bug #19), so with the marker per company it is a single value rather
    // than a set. `companyId` is the idempotency key alongside `asOf`.
    payload: {
      asOf: m.asOf,
      companyId: m.companyId,
      leaveCycle: m.leaveCycle,
      carriedForward: m.carriedForward,
      ...m.subtotal,
    },
  });
}

// ─── the two sweeps in batches of employees (background jobs, core/toil-sweep-worker.ts) ─────────────
// Each accrual's settlement depends only on that accrual, its employee's wages and hire date and its company's
// leave cycle and country, so a batch of employees settles exactly what the whole-tenant sweep settled for them.
// A batch is one short transaction under the same locks the sweep took, for that batch's employees only (the
// configuration lock shared: see lockToilSweepBatchConfigurationTx). The whole-run decisions are made once before
// any batch (the plans below) and the close markers once after the last.

/** What a background expiry run settles, read once with no lock held (each batch re-reads its own employees under
 * their locks): the employees with a due accrual this caller may settle, in the sweep's order, with how many each
 * has, and `skippedOutOfScope` counted as `runToilExpiry` counts it (due and visible, minus settleable), in one
 * snapshot. */
export type ToilSweepEmployee = { employmentId: string; credits: number };
export type ToilExpiryPlan = { employees: ToilSweepEmployee[]; due: number; skippedOutOfScope: number };
export async function planToilExpiryTx(tx: Tx, ctx: SessionContext, p: { today: string }): Promise<ToilExpiryPlan> {
  assertToilSweepAuthority(ctx);
  const rows = await tx
    .select({ employmentId: toilAccrual.employmentId, settleable: sql<boolean>`${SETTLEABLE_BY_CALLER}` })
    .from(toilAccrual)
    .where(and(eq(toilAccrual.status, 'active'), lte(toilAccrual.expiresOn, p.today)))
    .orderBy(asc(toilAccrual.employmentId), asc(toilAccrual.id));
  const settleable = rows.filter((r) => r.settleable);
  const credits = new Map<string, number>();
  for (const r of settleable) credits.set(r.employmentId, (credits.get(r.employmentId) ?? 0) + 1);
  return {
    employees: [...credits].map(([employmentId, n]) => ({ employmentId, credits: n })),
    due: settleable.length,
    skippedOutOfScope: Math.max(0, rows.length - settleable.length),
  };
}

/** One batch of `runToilExpiry`, inside the caller's transaction. `skippedOutOfScope` is 0: the run counts it once. */
export async function runToilExpiryBatchTx(tx: Tx, ctx: SessionContext, p: { today: string }, employmentIds: readonly string[]): Promise<ToilExpiryResult> {
  assertToilSweepAuthority(ctx);
  if (!employmentIds.length) return emptyToilExpiryResult();
  await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
  await lockToilSweepBatchConfigurationTx(tx, ctx.tenantId);
  const rows = await lockedDueToilAccrualsTx(tx, ctx, p.today, employmentIds);
  return expireAccrualsTx(tx, ctx, rows, p.today);
}

/** The year-end close's whole-run decisions, made once before any batch exactly as `closeReplacementLeaveYear`
 * makes them: the markers of this boundary, the legacy tenant-wide marker, and "already closed". Otherwise the
 * employees with an in-scope active accrual (each with its company, in the sweep's order) and whether any of those
 * accruals is forfeited at all (only then does the sweep need the REPLACEMENT leave type). Read with no lock held. */
export type ReplacementYearClosePlan =
  | { alreadyClosed: true }
  | { alreadyClosed: false; closedCompanies: string[]; employees: (ToilSweepEmployee & { companyId: string })[]; settles: boolean };
export async function planReplacementYearCloseTx(tx: Tx, ctx: SessionContext, p: { asOf: string }): Promise<ReplacementYearClosePlan> {
  assertToilSweepAuthority(ctx);
  const markers = await replacementYearMarkersTx(tx, ctx, p.asOf);
  if (markers.closedTenantWide) return { alreadyClosed: true };
  const active = await tx
    .select({ employmentId: toilAccrual.employmentId, companyId: employment.companyId, carryForwardAtYearEnd: toilAccrual.carryForwardAtYearEnd })
    .from(toilAccrual)
    .innerJoin(employment, eq(employment.id, toilAccrual.employmentId))
    .innerJoin(company, eq(company.id, employment.companyId))
    .where(and(eq(toilAccrual.status, 'active'), SETTLEABLE_BY_CALLER))
    .orderBy(asc(toilAccrual.employmentId), asc(toilAccrual.id));
  const inScope = active.filter((a) => !markers.closedCompanies.has(a.companyId));
  if (markers.count > 0 && inScope.length === 0) return { alreadyClosed: true };
  const employees = new Map<string, ToilSweepEmployee & { companyId: string }>();
  for (const a of inScope) {
    const seen = employees.get(a.employmentId);
    if (seen) seen.credits += 1;
    else employees.set(a.employmentId, { employmentId: a.employmentId, companyId: a.companyId, credits: 1 });
  }
  return {
    alreadyClosed: false,
    closedCompanies: [...markers.closedCompanies].sort(),
    employees: [...employees.values()],
    settles: inScope.some((a) => !a.carryForwardAtYearEnd),
  };
}

/** One company's part of a close: what its marker states. */
export type ReplacementYearCloseCompany = { companyId: string; leaveCycle: ReplacementYearLeaveCycle | null; carriedForward: number; subtotal: ToilExpiryResult };
export type ReplacementYearCloseBatch = { result: CloseReplacementYearResult; companies: ReplacementYearCloseCompany[] };

/** One batch of `closeReplacementLeaveYear` (the run's `closedCompanies` decided before any batch), inside the
 * caller's transaction: the sweep and each of its companies' subtotals. No marker: the run writes those once. */
export async function closeReplacementLeaveYearBatchTx(
  tx: Tx,
  ctx: SessionContext,
  p: { asOf: string; closedCompanies: readonly string[] },
  employmentIds: readonly string[],
): Promise<ReplacementYearCloseBatch> {
  assertToilSweepAuthority(ctx);
  if (!employmentIds.length) return { result: { ...emptyToilExpiryResult(), alreadyClosed: false, carriedForward: 0 }, companies: [] };
  await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
  await lockToilSweepBatchConfigurationTx(tx, ctx.tenantId);
  const closed = new Set(p.closedCompanies);
  const inScope = (await lockedActiveToilAccrualsTx(tx, ctx, employmentIds)).filter((a) => !closed.has(a.companyId));
  const { agg, carriedForward, perCompany } = await sweepReplacementYearTx(tx, ctx, p.asOf, inScope);
  const companies = [...new Set(inScope.map((a) => a.companyId))].sort().map((companyId) => {
    const ofCompany = inScope.filter((a) => a.companyId === companyId);
    return {
      companyId,
      leaveCycle: ofCompany[0]?.leaveCycle ?? null,
      carriedForward: ofCompany.filter((a) => a.carryForwardAtYearEnd).length,
      subtotal: perCompany.get(companyId) ?? emptyToilExpiryResult(),
    };
  });
  return { result: { ...agg, alreadyClosed: false, carriedForward }, companies };
}

/** A whole run from its batches, in batch order: the run total and, per company (sorted, as the markers are
 * written), the subtotal, carried-forward count and leave cycle the whole-tenant close computed for it. */
export function combineReplacementYearCloseBatches(batches: readonly ReplacementYearCloseBatch[]): ReplacementYearCloseBatch {
  let total = emptyToilExpiryResult();
  let carriedForward = 0;
  const companies = new Map<string, ReplacementYearCloseCompany>();
  for (const b of batches) {
    total = addToilExpiryResults(total, b.result);
    carriedForward += b.result.carriedForward;
    for (const c of b.companies) {
      const seen = companies.get(c.companyId);
      companies.set(c.companyId, seen
        ? { ...seen, leaveCycle: seen.leaveCycle ?? c.leaveCycle, carriedForward: seen.carriedForward + c.carriedForward, subtotal: addToilExpiryResults(seen.subtotal, c.subtotal) }
        : { ...c, subtotal: { ...c.subtotal } });
    }
  }
  return {
    result: { ...total, alreadyClosed: false, carriedForward },
    companies: [...companies.values()].sort((x, y) => (x.companyId < y.companyId ? -1 : x.companyId > y.companyId ? 1 : 0)),
  };
}

/**
 * A background close's markers, written once after its last batch for the companies it closed (the caller leaves
 * out every company with an employee in a batch that could not be written: a marker there would strand the rest).
 * Under the Access lock and the configuration lock shared, the boundary's markers are read again so a company is
 * never closed twice (the whole-tenant close held the configuration lock exclusively for that). Returns the
 * companies it wrote a marker for.
 */
export async function appendReplacementYearClosedMarkersTx(tx: Tx, ctx: SessionContext, p: { asOf: string }, companies: readonly ReplacementYearCloseCompany[]): Promise<string[]> {
  assertToilSweepAuthority(ctx);
  if (!companies.length) return [];
  await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
  await lockLeaveDependencyReadConfigurationTx(tx, ctx.tenantId);
  const markers = await replacementYearMarkersTx(tx, ctx, p.asOf);
  if (markers.closedTenantWide) return [];
  const written: string[] = [];
  for (const c of companies) {
    if (markers.closedCompanies.has(c.companyId)) continue;
    await appendReplacementYearClosedTx(tx, ctx, { ...c, asOf: p.asOf });
    written.push(c.companyId);
  }
  return written;
}


/** Attendance cannot rewrite the evidence of a credit still owned by Leave Credits. */
export async function assertNoDependentAttendanceCreditTx(tx:Tx,employmentId:string,date:string){
  const [credit]=await tx.select({id:toilAccrual.id}).from(toilAccrual).where(and(eq(toilAccrual.employmentId,employmentId),eq(toilAccrual.workedDate,date),ne(toilAccrual.status,'reversed'))).limit(1);
  if(credit)throw new Error('This day has a dependent Replacement Credit. Review and reverse that credit through Replacement Credits before correcting this attendance day.');
}
