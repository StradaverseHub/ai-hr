import {withPersonnelRead} from './personnel-read-bounds';
import {assertWorkforceEmploymentTx} from './workforce-access';
import {isCalendarDate} from '../lib/calendar-date';
import {contractCompensationAuthorityTx} from './contract-record-authority';
import {assertContractPostingHistoryWriteTx} from './contract-posting-history-source';
/**
 * Compensation — generic, jurisdiction-neutral, effective-dated (ADR-0008 #5).
 * Salary is comp *history*: a change CLOSE + INSERTs a new version. Amounts are tenant data.
 */
import { and, desc, eq, gt, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { type SessionContext, type Tx } from '../db/client';
import { withPayrollHistoryTenant as withTenant,tryLockPayrollHistoryReadTx } from './payroll-history-lock';
import {randomUUID} from 'node:crypto';
import { actorOf, appendEvent, type MovementTag } from '../db/events';
import { hasClosedPayrollCorrectionAuthorityTx } from './closed-payroll-correction-authority';
import {
  compensation,
  domainEvent,
  employment,
  payrollBatch,
  payrollPolicyTypeEnum,
  payslip,
  person,
  tenantCounter,
  type PayrollFrequency,
} from '../db/schema';
import { PAYROLL_FREQUENCIES } from './payroll-policy-config';
import { isCurrencyCode } from '../lib/currencies';
import {lockLeaveDependenciesWaitTx} from './leave-dependency-lock';
import {lockAccessConfigurationTx} from './access-configuration-lock';
import {lockPayrollInputsTx} from './payroll-inputs-lock';
import { actorDisplayNamesTx } from './actor-display-names';

/** The existing compensation WITH CHECK authority precedes subject resource ownership; this adds
 * no Workforce/Payroll role. Access→configuration→employment→payroll inputs is held before any
 * pay/history facts. A busy/partial interval must roll back the WHOLE supplied transaction.
 *
 * Shared Access (reader/writer wave 4): salary writers for different employees overlap. The
 * employment's leave-dependency lock serialises writers of one employee and waits with the bound
 * instead of refusing, and the payroll inputs key makes a change wait for an in-flight run of the
 * employee's company, so the run either reads it or is marked for recalculation below. */
async function ownCompensationDependenciesTx(tx:Tx,ctx:SessionContext,employmentId:string,contractAuthority=false,contractHistory=false){
 await lockAccessConfigurationTx(tx,ctx.tenantId);
 // Same barrier rows as before (a stale REPEATABLE READ writer still refuses), in shared mode.
 await tx.execute(sql`select app.access_workforce_write_lock()`);
 const [row]=await tx.execute<{allowed:boolean}>(sql`select exists(select 1 from public.employment e where e.id=${employmentId}::uuid and e.tenant_id=${ctx.tenantId}::uuid and (app.can_admin_employment(e.id) or app.can_admin_perfcomp_employment(e.id))) as allowed`);
 if(contractHistory)await assertContractPostingHistoryWriteTx(tx,employmentId);
 else if(row?.allowed!==true&&!contractAuthority)throw new Error('Salary record or permission is unavailable');
 await lockLeaveDependenciesWaitTx(tx,ctx.tenantId,[employmentId]);
 await lockPayrollInputsTx(tx,{employmentIds:[employmentId]});
}


const money = (n: number | string): string => (typeof n === 'number' ? n.toFixed(2) : String(n));

/** 297ae65a — salary currency must be a real ISO 4217 code (lib/currencies.ts master). Throws on any
 *  other value so a crafted post can never store a junk currency on a salary record. */
function normalizeCurrency(v: string): string {
  const c = v.trim().toUpperCase();
  if (!isCurrencyCode(c)) throw new Error('Unknown currency');
  return c;
}

// ─────────────── Employee-specific salary structure (feedback 642ecc55 / ADR-0078) ───────────────
// pay_mode reuses the payroll_policy_type enum values; payment_term is validated against the
// PayrollFrequency TS union (mirroring core/payroll-policy-config.ts cleanFrequency — no second pg enum).
export const PAY_MODES = payrollPolicyTypeEnum.enumValues;
export type PayMode = (typeof PAY_MODES)[number];

/** ADR-0078 D4 — a Pay Mode change is only valid on a pay-period boundary (the 1st of a month). The engine
 *  reads ONE period-effective compensation row for the whole period and the increment-proration path day-weight-blends
 *  two straddling rows — a blend across two different pay modes is meaningless, so mid-period conversions
 *  are rejected at the service. Salary AMOUNT changes keep today's mid-period behaviour untouched. */
export class PayModePeriodBoundaryError extends Error {
  constructor(message = 'A pay-mode change must take effect on the first day of a pay period') {
    super(message);
    this.name = 'PayModePeriodBoundaryError';
  }
}

const isPeriodBoundary = (d: string): boolean => /^\d{4}-\d{2}-01$/.test(d);

function normalizePayMode(v: string): PayMode {
  if (!PAY_MODES.includes(v as PayMode)) throw new Error('Unknown pay mode');
  return v as PayMode;
}

function normalizePaymentTerm(v: string): PayrollFrequency {
  if (!PAYROLL_FREQUENCIES.includes(v as PayrollFrequency)) throw new Error('Unknown payment term');
  return v as PayrollFrequency;
}

/** Daily/hourly pay is rate × days / rate × hours — a missing rate would silently pay 0. Fail at write. */
function assertRateForMode(payMode: PayMode, rateAmount: string | null): void {
  if ((payMode === 'daily' || payMode === 'hourly') && (rateAmount == null || !(Number(rateAmount) > 0))) {
    throw new Error('A daily or hourly pay mode requires a rate greater than zero');
  }
}

/**
 * r369 — WHICH AMOUNT THIS SALARY RECORD FAILS TO NAME. One predicate, three readers.
 *
 * `assertRateForMode` above answers the daily/hourly half of the same question and predates this; the two
 * are siblings on purpose. This one is the whole question, as a VALUE rather than a throw, because the
 * two legs have opposite consequences and used to share one:
 *
 *   • 'missing_rate'     — daily/hourly with no positive `rate_amount`. Pay IS rate × time, so there is
 *                          nothing else that could ever pay this person and the days would come out as
 *                          nothing. STILL A BLOCKER at pre-flight (`zeroBasic`), still a throw at write.
 *   • 'no_monthly_basic' — every other mode with `basic_salary <= 0`. NO LONGER A BLOCKER (item
 *                          eb949191): a Director paid fees quarterly has no monthly basic, and refusing
 *                          the zero forced HR to invent a figure. Payroll SKIPS such a person in a period
 *                          where nothing else is payable instead of blocking the whole company's run.
 *
 * FLAG-FREE AND AMOUNT-ONLY, DELIBERATELY. It reads the two columns that name money on the record and
 * nothing else — not the module entitlements, not `monthly_allowance`, not any transaction table. That is
 * what lets `setCompensation` (a write, no run in sight), `updateCompensation` and `preProcessChecksTx`
 * (a read over a pay period) share it and never drift. Everything that depends on WHAT A RUN WILL PAY —
 * the legacy `monthly_allowance` leg, the nine transaction doors — is the caller's addition, and
 * `preProcessChecksTx` / `generatePayslips` each say in place which additions they make and why.
 *
 * THE IDENTIFIER `zeroBasic` IS NOT RENAMED anywhere downstream even though it now means only the rate
 * leg: test/4ca06dea-process-blocker-parity.test.ts extracts the blocker-count expressions from three
 * source files by name and evaluates them as a bitmask, so a rename would churn that guard across three
 * files to say the same four terms. The SENTENCE the operator reads was reworded instead.
 */
export type UnpayableSalaryLeg = 'missing_rate' | 'no_monthly_basic' | null;
export function unpayableSalaryLeg(
  payMode: PayMode | string,
  basicSalary: number | string | null | undefined,
  rateAmount: number | string | null | undefined,
): UnpayableSalaryLeg {
  if (payMode === 'daily' || payMode === 'hourly') {
    return Number(rateAmount ?? 0) > 0 ? null : 'missing_rate';
  }
  return Number(basicSalary ?? 0) > 0 ? null : 'no_monthly_basic';
}

/**
 * r369 — A SALARY AMOUNT THAT IS NOT A FINITE NUMBER IS REFUSED AT THE SERVICE, NOT COERCED.
 *
 * `money()` above is `typeof n === 'number' ? n.toFixed(2) : String(n)`, so `money(NaN)` is the STRING
 * "NaN" — and Postgres `numeric` ACCEPTS NaN. A single NaN basic therefore stores silently and poisons
 * every figure derived from it: gross, every statutory base, the payslip, the bank file and the agency
 * returns, with no error anywhere. `core/employee-draft.ts` already computes
 * `Number((pay.basicSalary ?? '').replace(/[,_]/g, ''))`, which is NaN for a blank; only a schema refusal
 * one layer up makes it unreachable today.
 *
 * SO THE REFUSAL SITS HERE, INSIDE THE SERVICE, and not on the five forms that reach it
 * (core/performance.ts, core/movement.ts, core/employee-draft.ts, core/import.ts and the Personnel
 * action). One guard covers all five regardless of which round relieves which form first, and it is a
 * NO-OP for every caller that passes a real number.
 */
export class NonFiniteSalaryAmountError extends Error {
  constructor(field: string) {
    super(`${field} must be a number — a blank or unparseable amount cannot be stored on a salary record`);
    this.name = 'NonFiniteSalaryAmountError';
  }
}
const assertFinite = (field: string, v: number | null | undefined): void => {
  if (v == null) return;
  if (!Number.isFinite(v)) throw new NonFiniteSalaryAmountError(field);
};

/**
 * r374 — A NEGATIVE BASIC SALARY IS REFUSED. Found while planning item 7dbaf677, and it belongs with it.
 *
 * `unpayableSalaryLeg` above returns `no_monthly_basic` for ANY non-positive amount, so once r369 made
 * that leg survivable-with-a-remark, a basic of −100 WITH a remark stored silently. No form offered it
 * then, because every basic input carried a floor — and this round deliberately lowers two of those
 * floors to zero and drops `required` from them, so the service has to be the one that says no.
 *
 * BLANK AND ZERO ARE LEGITIMATE; NEGATIVE NEVER IS. A negative monthly wage has no meaning in any pay
 * arrangement the reporter described, and it would flow straight into every statutory base, the payslip
 * and the agency returns as a negative figure. `min="0"` stays on all three inputs so the browser
 * refuses first; this is the authority behind it. `core/movement.ts` already refused `dSalary < 0` on its
 * own path, so this makes the two writers agree rather than inventing a new rule.
 */
export class NegativeSalaryAmountError extends Error {
  constructor(field: string) {
    super(`${field} cannot be negative. Leave it blank or zero for an employee with no basic amount.`);
    this.name = 'NegativeSalaryAmountError';
  }
}
const assertNotNegative = (field: string, v: number | null | undefined): void => {
  if (v == null) return;
  if (Number.isFinite(v) && v < 0) throw new NegativeSalaryAmountError(field);
};

/**
 * 03877e — A NEW SALARY CANNOT START BEFORE THE CURRENT ONE DOES.
 *
 * setCompensation closes the open record at the new record's start. When that start is EARLIER than the open
 * record's own start, the closed record would end before it begins, and the database refused it with a bare
 * range error that reached HR as "one of the values is not allowed here" (production, 5 Nov 2026: six
 * attempts at a Transfer dated 1 Jan 2024 against a salary record that started later). Refusing here, with
 * the date, tells HR exactly what to change. A start ON the current record's start day is still allowed —
 * it is the existing closed-payroll correction path just below.
 */
export class SalaryBeforeCurrentRecordError extends Error {
  constructor(readonly currentStart: string) {
    super(
      `The effective date is before this employee's current salary starts (${currentStart}). ` +
        'Use a date on or after that day, or correct the salary history on the Salary tab.',
    );
    this.name = 'SalaryBeforeCurrentRecordError';
  }
}

/**
 * r369 — THE CONFIRMATION GESTURE, AND THE ONLY THING LEFT OF THE REFUSAL THE REPORTER REJECTED.
 *
 * We proposed refusing a basic salary of zero outright. The reporter rejected that: a Director paid fees
 * quarterly genuinely has no monthly basic. What they specified instead (item 7dbaf677, expected_behavior
 * 3-5) is that saving a salary with no basic amount makes Remarks mandatory. A mistyped zero and a
 * deliberate one are indistinguishable on the day they are saved, months before any run, and this one
 * sentence of explanation is what tells them apart.
 *
 * WHY REMARKS AND NOT A COLUMN. `compensation.remarks` already exists and this service already accepts
 * it, so there is no second source of truth to keep in step with the remark that explains it — which a
 * `no_monthly_basic` boolean would be. And note what the kernel does with it: NOTHING. `generatePayslips`
 * decides whether to skip somebody by reading MONEY (item eb949191's predicate), never this text. A
 * business rule derived from free text is exactly what this is not; the text is a gesture at the point of
 * entry and a sentence the operator reads on the readiness panel, and that is all.
 */
export class SalaryRemarkRequiredError extends Error {
  constructor() {
    super(
      'A salary record with no basic amount needs a remark saying why (for example: paid by quarterly ' +
        "director's fees). Payroll will leave this employee out of any month with nothing payable.",
    );
    this.name = 'SalaryRemarkRequiredError';
  }
}

/** First day of the month AFTER a 'YYYY-MM' pay period — the exclusive end of its date range. */
export const nextMonthStart = (period: string): string => {
  const [y, m] = period.split('-').map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
};

/**
 * Does the date window [from, to) (to = null ⇒ open-ended) overlap any of the given CLOSED 'YYYY-MM'
 * payroll periods? Pure helper shared by the delete/date-edit guards and the page's per-row "deletable"
 * flag, so the UI affordance and the service rule cannot drift apart. Date strings compare lexically.
 */
export function overlapsClosedPeriod(closedPeriods: string[], from: string, to: string | null): boolean {
  return closedPeriods.some((p) => `${p}-01` < (to ?? '9999-12-31') && from < nextMonthStart(p));
}

/**
 * c063eea9 (2) — the payslips that make a Group Join Date / Join Date move unsafe.
 *
 * A payslip is "between" the old and the new date when its PAY PERIOD MONTH or its COVERAGE overlaps the
 * days whose employed status the move changes — `[min(old,new), max(old,new))`. Both are asked because each
 * misses a case on its own: a joiner prorated from the 15th has coverage starting on the 15th, so moving the
 * date back to the 1st changes a payslip whose coverage never touched the 1st–14th (the month catches it);
 * and a payroll cycle can cover days outside its period month (the coverage catches it). ANY batch status
 * counts — "payslips already exist" is the rule the reporter was promised, and a draft run is still a run
 * somebody has to deal with before the employment's first day moves under it.
 *
 * Returns the distinct 'YYYY-MM' periods, sorted; empty when the move touches no payslip.
 */
export async function payslipPeriodsBetweenTx(
  tx: Tx,
  employmentId: string,
  oldDate: string,
  newDate: string,
  // Board 4604dccc r3 — 'closed' lists only closed payroll (the months HR confirms stay as paid).
  only?: 'closed',
): Promise<string[]> {
  if (oldDate === newDate) return [];
  const lo = oldDate < newDate ? oldDate : newDate;
  const hi = oldDate < newDate ? newDate : oldDate;
  const rows = await tx
    .select({ period: payrollBatch.payPeriod, coverageFrom: payslip.coverageFrom, coverageTo: payslip.coverageTo })
    .from(payslip)
    .innerJoin(payrollBatch, eq(payrollBatch.id, payslip.batchId))
    .where(only === 'closed' ? and(eq(payslip.employmentId, employmentId), eq(payrollBatch.status, 'closed')) : eq(payslip.employmentId, employmentId));
  const hit = new Set<string>();
  for (const r of rows) {
    const monthOverlaps = `${r.period}-01` < hi && lo < nextMonthStart(r.period);
    // coverage_to is INCLUSIVE; the window is half-open [lo, hi).
    const coverageOverlaps = !!r.coverageFrom && !!r.coverageTo && r.coverageFrom < hi && r.coverageTo >= lo;
    if (monthOverlaps || coverageOverlaps) hit.add(r.period);
  }
  return [...hit].sort();
}

/** 'YYYY-MM' periods of CLOSED payroll batches that produced a payslip for this employment (tx-level).
 *  Exported for 66a63bd6: a Movement correction must refuse on exactly the periods the Basic Salary card
 *  already protects, so there is ONE definition of "payroll evidence" rather than two that can drift. */
export async function closedPeriodsTx(tx: Tx, employmentId: string): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ period: payrollBatch.payPeriod })
    .from(payslip)
    .innerJoin(payrollBatch, eq(payrollBatch.id, payslip.batchId))
    .where(and(eq(payslip.employmentId, employmentId), eq(payrollBatch.status, 'closed')));
  return rows.map((r) => r.period);
}

/** 'YYYY-MM' periods of PROCESSED-or-CLOSED batches that paid this employment (ADR-0078 D4): an in-place
 *  pay-mode edit on a row whose window such a run already relied on would retroactively change how that
 *  period was computed on any reprocess (mode from record A, money from record B). */
export async function processedPeriodsTx(tx: Tx, employmentId: string): Promise<string[]> {
  const rows = await tx
    .selectDistinct({ period: payrollBatch.payPeriod })
    .from(payslip)
    .innerJoin(payrollBatch, eq(payrollBatch.id, payslip.batchId))
    .where(and(eq(payslip.employmentId, employmentId), inArray(payrollBatch.status, ['processed', 'closed'])));
  return rows.map((r) => r.period);
}

/** Movement history needs both payroll protection sets from the same observation. */
export async function movementPayrollPeriodsTx(tx: Tx, employmentId: string) {
  const rows = await tx
    .selectDistinct({ period: payrollBatch.payPeriod, status: payrollBatch.status })
    .from(payslip)
    .innerJoin(payrollBatch, eq(payrollBatch.id, payslip.batchId))
    .where(and(eq(payslip.employmentId, employmentId), inArray(payrollBatch.status, ['processed', 'closed'])));
  return {
    closed: rows.filter(row => row.status === 'closed').map(row => row.period),
    processed: [...new Set(rows.map(row => row.period))],
  };
}

/**
 * 'YYYY-MM' periods of CLOSED payroll runs that paid this employment. The Basic Salary card uses this
 * (with `overlapsClosedPeriod`) to decide which history rows are deletable — a record whose window a
 * closed run relied on is payroll evidence and must stay.
 */
export function closedPayrollPeriodsFor(ctx: SessionContext, employmentId: string): Promise<string[]> {
  return withTenant(ctx, (tx) => closedPeriodsTx(tx, employmentId));
}

/**
 * 3244584c — the payroll facade's run marker, loaded at call time: the payroll kernel imports this module,
 * so a static import of the facade would evaluate the two in a cycle.
 */
async function markPayrollRunsForCompensationTx(
  tx: Tx,
  ctx: SessionContext,
  p: Parameters<typeof import('../packs/payroll/service').markRunsAffectedByEmploymentChangeTx>[2],
) {
  const { markRunsAffectedByEmploymentChangeTx } = await import('../packs/payroll/service');
  return markRunsAffectedByEmploymentChangeTx(tx, ctx, p);
}

/** First physical payroll day after closed evidence overlapping [from,to); no closed month returns null. */
export async function firstOpenDayAfterClosedTx(tx:Tx,employmentId:string,from:string,to:string|null):Promise<string|null>{
 const closed=(await closedPeriodsTx(tx,employmentId)).filter(period=>overlapsClosedPeriod([period],from,to)).sort();
 return closed.length?nextMonthStart(closed[closed.length-1]):null;
}

/** Correct the salary asserted at hire. Consumed closed records remain physical payroll evidence;
 * a correction applies only over its remaining open interval, bounded by the next intentional salary.
 * A wholly closed interval keeps a superseded reference as information evidence, never a payroll input. */
export async function correctHireBasicSalaryTx(tx:Tx,ctx:SessionContext,input:{employmentId:string;hireDate:string;basicSalary:number;reason:string}){
 if(!Number.isFinite(input.basicSalary)||input.basicSalary<0||input.basicSalary>9_999_999_999.99)throw Error('Enter a valid Basic Salary amount.');
 await ownCompensationDependenciesTx(tx,ctx,input.employmentId);
 const [previous]=await tx.select().from(compensation).where(and(eq(compensation.tenantId,ctx.tenantId),eq(compensation.employmentId,input.employmentId),or(eq(compensation.validFrom,input.hireDate),sql`${compensation.id}=(select (h.payload->'salaryKept'->>'compensationId')::uuid from domain_event h where h.tenant_id=${ctx.tenantId}::uuid and h.subject_employment_id=${input.employmentId}::uuid and h.event_type='employment.history.start.aligned' and h.payload->'alignedStart'->>'to'=${input.hireDate} and h.payload->'salaryKept'->>'compensationId' is not null order by h.sequence desc limit 1)`),isNull(compensation.supersededAt))).for('update');
 if(!previous)throw Error('The dated salary at hire is unavailable.');
 const [prior]=await tx.select({payload:domainEvent.payload,terms:compensation}).from(domainEvent).innerJoin(compensation,eq(compensation.id,domainEvent.aggregateId))
  .where(and(eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.subjectEmploymentId,input.employmentId),eq(domainEvent.eventType,'compensation.hire-corrected'))).orderBy(desc(domainEvent.sequence)).limit(1);
 const semantic=prior?.terms??previous,amount=money(input.basicSalary);
 if(semantic.basicSalary===amount)return null;
 const paid=await processedPeriodsTx(tx,input.employmentId);
 if(overlapsClosedPeriod(paid,input.hireDate,previous.validTo)&&!hasClosedPayrollCorrectionAuthorityTx(tx,input.employmentId))throw Error('Payroll already used this salary. Use the payroll adjustment process to amend the result.');
 const priorPayload=(prior?.payload??{}) as {until?:string|null};
 const recordedUntil=Object.hasOwn(priorPayload,'until')?priorPayload.until??null:previous.validTo;
 const [nextIntent]=await tx.select({from:compensation.validFrom}).from(compensation).where(and(eq(compensation.employmentId,input.employmentId),isNull(compensation.supersededAt),gt(compensation.validFrom,input.hireDate),ne(compensation.id,previous.id),sql`not exists(select 1 from domain_event h where h.tenant_id=${ctx.tenantId}::uuid and h.subject_employment_id=${input.employmentId}::uuid and h.event_type='compensation.hire-corrected' and h.aggregate_id=${compensation.id})`)).orderBy(compensation.validFrom).limit(1);
 const until=nextIntent&&(recordedUntil===null||nextIntent.from<recordedUntil)?nextIntent.from:recordedUntil;
 const protectedUntil=await firstOpenDayAfterClosedTx(tx,input.employmentId,input.hireDate,until);
 const payrollFrom=protectedUntil&&protectedUntil>input.hireDate?protectedUntil:input.hireDate;
 const informationOnly=until!==null&&payrollFrom>=until;
 let supersededId:string|null=null;
 if(!informationOnly){
  const [cover]=await tx.select().from(compensation).where(and(eq(compensation.employmentId,input.employmentId),isNull(compensation.supersededAt),sql`${compensation.validFrom}<=${payrollFrom}::date`,sql`(${compensation.validTo} is null or ${compensation.validTo}>${payrollFrom}::date)`)).for('update');
  if(cover){
   if(cover.validFrom===payrollFrom){await tx.update(compensation).set({supersededAt:new Date()}).where(eq(compensation.id,cover.id));supersededId=cover.id;}
   else await tx.update(compensation).set({validTo:payrollFrom}).where(eq(compensation.id,cover.id));
  }
 }
 const [replacement]=await tx.insert(compensation).values({tenantId:semantic.tenantId,employmentId:semantic.employmentId,basicSalary:amount,currency:semantic.currency,monthlyAllowance:semantic.monthlyAllowance,
  payMode:semantic.payMode,paymentTerm:semantic.paymentTerm,rateAmount:semantic.rateAmount,validFrom:informationOnly?input.hireDate:payrollFrom,validTo:until,
  ...(informationOnly?{supersededAt:new Date()}:{}),remarks:input.reason}).returning({id:compensation.id});
 await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'compensation',aggregateId:replacement.id,eventType:'compensation.hire-corrected',actor:actorOf(ctx),subjectEmploymentId:input.employmentId,
  payload:{supersededId,sourceId:previous.id,hireDate:input.hireDate,effectiveFrom:input.hireDate,payrollEffectiveFrom:informationOnly?null:payrollFrom,until,informationOnly,paidSourcePreserved:protectedUntil!==null,fieldsChanged:['basicSalary']}});
 if(!informationOnly)await markPayrollRunsForCompensationTx(tx,ctx,{employmentIds:[input.employmentId],category:'compensation',from:payrollFrom,until});
 return{supersededId,sourceId:previous.id,replacementId:replacement.id,validFrom:input.hireDate,payrollFrom:informationOnly?null:payrollFrom,until,informationOnly};
}

/** Salary History amendment over one recorded interval. Later salary decisions retain their own
 * windows. Closed outputs retain their physical source; a wholly paid interval gets an information
 * reference. The canonical compensation validators and dependency owner are shared with normal set/edit. */
export async function amendDatedCompensationTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;effectiveFrom:string;basicSalary:number;currency?:string;payMode?:string;paymentTerm?:string;rateAmount?:number|null;remarks?:string;reason:string}){
 if(!hasClosedPayrollCorrectionAuthorityTx(tx,p.employmentId))throw new Error('Salary amendment requires the canonical preservation owner.');
 if(!isCalendarDate(p.effectiveFrom))throw new Error('Enter a valid salary Effective Date.');
 await ownCompensationDependenciesTx(tx,ctx,p.employmentId);
 const [subject]=await tx.select({hiredOn:employment.hiredOn}).from(employment).where(eq(employment.id,p.employmentId));
 if(!subject||p.effectiveFrom<subject.hiredOn)throw new Error('The salary Effective Date must be on or after Group Join Date.');
 const [source]=await tx.select().from(compensation).where(and(eq(compensation.employmentId,p.employmentId),isNull(compensation.supersededAt),lte(compensation.validFrom,p.effectiveFrom),or(isNull(compensation.validTo),gt(compensation.validTo,p.effectiveFrom)))).for('update');
 if(!source)throw new Error('No recorded salary covers this Effective Date. Correct the salary history gap before amending it.');
 const [prior]=await tx.select({terms:compensation,payload:domainEvent.payload}).from(domainEvent).innerJoin(compensation,eq(compensation.id,domainEvent.aggregateId)).where(and(eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.subjectEmploymentId,p.employmentId),eq(domainEvent.eventType,'compensation.amended'),sql`${domainEvent.payload}->>'effectiveFrom'=${p.effectiveFrom}`)).orderBy(desc(domainEvent.sequence)).limit(1);
 const semantic=prior?.terms??source;
 const priorUntil=(prior?.payload as {until?:string|null}|undefined)?.until;
 let until=prior?priorUntil??null:source.validTo;
 const [nextIntent]=await tx.select({from:compensation.validFrom}).from(compensation).where(and(eq(compensation.employmentId,p.employmentId),isNull(compensation.supersededAt),gt(compensation.validFrom,p.effectiveFrom),ne(compensation.id,source.id),sql`not exists(select 1 from domain_event a where a.tenant_id=${ctx.tenantId}::uuid and a.subject_employment_id=${p.employmentId}::uuid and a.event_type='compensation.amended' and a.aggregate_id=${compensation.id} and a.payload->>'effectiveFrom'=${p.effectiveFrom})`)).orderBy(compensation.validFrom).limit(1);
 if(nextIntent&&(until===null||nextIntent.from<until))until=nextIntent.from;
 const amount=money(p.basicSalary),currency=p.currency===undefined?semantic.currency:normalizeCurrency(p.currency),mode=p.payMode===undefined?semantic.payMode:normalizePayMode(p.payMode),term=p.paymentTerm===undefined?semantic.paymentTerm:normalizePaymentTerm(p.paymentTerm),rate=p.rateAmount===undefined?semantic.rateAmount:p.rateAmount===null?null:money(p.rateAmount);
 assertFinite('Basic salary',p.basicSalary);assertNotNegative('Basic salary',p.basicSalary);assertFinite('Rate',p.rateAmount??null);assertRateForMode(mode as PayMode,rate);
 const remarks=p.remarks?.trim()||p.reason.trim();
 if(unpayableSalaryLeg(mode as PayMode,p.basicSalary,rate)==='no_monthly_basic'&&!remarks)throw new SalaryRemarkRequiredError();
 if(mode!==source.payMode&&!isPeriodBoundary(p.effectiveFrom))throw new PayModePeriodBoundaryError();
 if(amount===semantic.basicSalary&&currency===semantic.currency&&mode===semantic.payMode&&term===semantic.paymentTerm&&rate===semantic.rateAmount)return{compensationId:semantic.id,sourceId:source.id,changed:false,payrollFrom:null,until,informationOnly:prior?.payload!=null&&(prior.payload as {informationOnly?:boolean}).informationOnly===true};
 const protectedUntil=await firstOpenDayAfterClosedTx(tx,p.employmentId,p.effectiveFrom,until),payrollFrom=protectedUntil??p.effectiveFrom;
 const informationOnly=until!==null&&payrollFrom>=until;
 if(!informationOnly){
  const [physical]=await tx.select().from(compensation).where(and(eq(compensation.employmentId,p.employmentId),isNull(compensation.supersededAt),lte(compensation.validFrom,payrollFrom),or(isNull(compensation.validTo),gt(compensation.validTo,payrollFrom)))).for('update');
  if(!physical)throw new Error('The open salary interval needs reconciliation before amendment.');
  if(physical.validFrom===payrollFrom)await tx.update(compensation).set({supersededAt:new Date()}).where(eq(compensation.id,physical.id));
  else await tx.update(compensation).set({validTo:payrollFrom}).where(eq(compensation.id,physical.id));
 }
 const [revision]=await tx.insert(compensation).values({tenantId:ctx.tenantId,employmentId:p.employmentId,basicSalary:amount,currency,monthlyAllowance:source.monthlyAllowance,payMode:mode,paymentTerm:term,rateAmount:rate,remarks,validFrom:informationOnly?p.effectiveFrom:payrollFrom,validTo:until,supersededAt:informationOnly?new Date():null}).returning({id:compensation.id});
 await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'compensation',aggregateId:revision.id,eventType:'compensation.amended',actor:actorOf(ctx),subjectEmploymentId:p.employmentId,
  payload:{sourceId:source.id,effectiveFrom:p.effectiveFrom,payrollEffectiveFrom:informationOnly?null:payrollFrom,until,informationOnly,reason:p.reason.trim()}});
 if(!informationOnly)await markPayrollRunsForCompensationTx(tx,ctx,{employmentIds:[p.employmentId],category:'compensation',from:payrollFrom,until});
 return{compensationId:revision.id,sourceId:source.id,changed:true,payrollFrom:informationOnly?null:payrollFrom,until,informationOnly};
}

export function setCompensation(ctx:SessionContext,p:Parameters<typeof setCompensationBody>[1],outerTx?:Tx){return setCompensationBody(ctx,p,outerTx);}
/** Replays an existing immutable canonical salary decision; never accepts a Contract pay proposal. */
export async function replayContractPostingCompensationTx(ctx:SessionContext,p:Parameters<typeof setCompensationBody>[1],tx:Tx){
 await assertContractPostingHistoryWriteTx(tx,p.employmentId);
 return setCompensationBody(ctx,p,tx,true);
}
async function setCompensationBody(
  ctx: SessionContext,
  p: {
    employmentId: string;
    basicSalary: number;
    /** ISO 4217 code (297ae65a), validated against lib/currencies.ts. Omit to CARRY FORWARD the current
     *  record's currency (MYR for a brand-new first record) — a basic-only revision must never silently
     *  reset an SGD salary to MYR. */
    currency?: string;
    /** Omit to CARRY FORWARD the current record's allowance — a basic-salary-only revision must NOT wipe
     *  the monthly allowance (it feeds the OT ORP wage basis). Pass an explicit number (including 0) to set
     *  it; import / backfill paths pass explicit values. Allowances are now maintained via Pay Components. */
    monthlyAllowance?: number;
    /** Free-text reason for the change (Basic Salary screen, feedback 87c82b18). */
    remarks?: string;
    /** ADR-0078 — employee-specific salary structure. Omit any of the three to CARRY FORWARD the current
     *  record's value (same semantics as monthlyAllowance), so a basic-only revision never resets the
     *  structure. Defaults for a brand-new first record: monthly / monthly / no rate. A pay-mode CHANGE
     *  must take effect on a period boundary (D4); daily/hourly require a positive rateAmount. */
    payMode?: string;
    paymentTerm?: string;
    /** Per-day / per-hour rate (RM). Pass null to clear it (only valid for monthly/custom_period). */
    rateAmount?: number | null;
    effectiveFrom: string;
    /** 78853b97 — optional movement classification tag. Only the structural keys are merged into the
     *  event payload (`type`, `secondary`, `groupId`):
     *  the tag NEVER carries pay or remark text for comp events (ADR-0030 redact-to-reference — remarks
     *  live on the compensation row and are reconstructed at read time). */
    movement?: MovementTag;
  },
  /** Optional caller transaction — pass it to make this write participate in an enclosing
   *  transaction (e.g. the performance pay-seam enact) so it commits/rolls back atomically. */
  outerTx?: Tx,
  contractHistory=false,
) {
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  p={...p,...(p.movement?{movement:{...p.movement}}:{})};
  const run = async (tx: Tx) => {
    await ownCompensationDependenciesTx(tx,ctx,p.employmentId,contractCompensationAuthorityTx(tx,p),contractHistory);
    const [cur] = await tx
      .select()
      .from(compensation)
      .where(
        and(
          eq(compensation.employmentId, p.employmentId),
          isNull(compensation.validTo),
          isNull(compensation.supersededAt),
        ),
      )
      .limit(1);
    if (cur && p.effectiveFrom < cur.validFrom) throw new SalaryBeforeCurrentRecordError(cur.validFrom);
    if (cur) {
      // 646355e5 — inside an acknowledged Movement correction, a salary clamped to the first open day can
      // land on the very day the restored record starts; that record is replaced rather than left empty.
      if (cur.validFrom === p.effectiveFrom && hasClosedPayrollCorrectionAuthorityTx(tx, p.employmentId)) {
        await tx.update(compensation).set({ supersededAt: new Date() }).where(eq(compensation.id, cur.id));
      } else {
        await tx.update(compensation).set({ validTo: p.effectiveFrom }).where(eq(compensation.id, cur.id));
      }
    }
    const { values, fieldsChanged } = compensationRevisionTerms(p, cur);
    const [row] = await tx
      .insert(compensation)
      .values({ tenantId: ctx.tenantId, ...values })
      .returning({ id: compensation.id });
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'compensation',
      aggregateId: row.id,
      eventType: 'compensation.set',
      actor: actorOf(ctx),
      subjectEmploymentId: p.employmentId,
      payload: compensationSetEventPayload(p, fieldsChanged),
    });
    // 3244584c — a processed run that paid this employee for a month from the effective date on is stale.
    // A November revision never marks October.
    await markPayrollRunsForCompensationTx(tx, ctx, { employmentIds: [p.employmentId], category: 'compensation', from: p.effectiveFrom });
    return { compensationId: row.id };
  };
  return outerTx ? run(outerTx) : withTenant(ctx, run);
}

type CompensationRevisionInput = Omit<Parameters<typeof setCompensationBody>[1], 'movement'> & { movement?: MovementTag };
/** The new salary record's terms and the fields its event names, from the request and the record it supersedes
 * (`cur`; undefined for a first record). Pure: the same refusals, in the same order, as before it was lifted out of
 * setCompensationBody, which the employee import's set path (core/employee-import-set.ts) shares. */
export function compensationRevisionTerms(p: CompensationRevisionInput, cur: { monthlyAllowance: string | null; payMode: string; paymentTerm: string; rateAmount: string | null; currency: string } | undefined) {
    // Carry-forward semantics: undefined allowance keeps the prior figure (or 0 for a brand-new record);
    // an explicit value (incl. 0) sets it. This stops a basic-only revision from silently zeroing allowance.
    const allowanceProvided = p.monthlyAllowance !== undefined;
    const effectiveAllowance = allowanceProvided
      ? (p.monthlyAllowance as number)
      : Number(cur?.monthlyAllowance ?? 0);
    // ADR-0078 — pay structure with the SAME carry-forward semantics as monthlyAllowance: an omitted field
    // keeps the prior record's value (monthly/monthly/null for a brand-new first record), so a basic-only
    // revision never resets the structure. An explicit value sets it (rateAmount: null clears the rate).
    const payModeProvided = p.payMode !== undefined;
    const payMode: PayMode = payModeProvided
      ? normalizePayMode(p.payMode as string)
      : ((cur?.payMode as PayMode | undefined) ?? 'monthly');
    const paymentTermProvided = p.paymentTerm !== undefined;
    const paymentTerm: PayrollFrequency = paymentTermProvided
      ? normalizePaymentTerm(p.paymentTerm as string)
      : ((cur?.paymentTerm as PayrollFrequency | undefined) ?? 'monthly');
    const rateProvided = p.rateAmount !== undefined;
    const rateAmount: string | null = rateProvided
      ? p.rateAmount == null
        ? null
        : money(p.rateAmount)
      : (cur?.rateAmount ?? null);
    // 297ae65a — currency with the same carry-forward semantics: omitted keeps the prior record's currency
    // (MYR for a brand-new first record — the column default), so pre-currency callers (import, movement,
    // performance enact) stay byte-identical; a provided value is validated against the ISO 4217 master.
    const currencyProvided = p.currency !== undefined;
    const currency = currencyProvided ? normalizeCurrency(p.currency as string) : (cur?.currency ?? 'MYR');
    assertRateForMode(payMode, rateAmount);
    // r369 — the NaN trap, refused before anything is written. See NonFiniteSalaryAmountError.
    assertFinite('Basic salary', p.basicSalary);
    assertFinite('Monthly allowance', effectiveAllowance);
    assertFinite('Rate', p.rateAmount ?? null);
    // r374 — and it may not be NEGATIVE. See NegativeSalaryAmountError.
    assertNotNegative('Basic salary', p.basicSalary);
    // r369 — no basic amount ⇒ Remarks is mandatory. Remarks are NOT carried forward by this service (each
    // revision carries its own reason), so the gesture is required on the revision that removes the basic,
    // which is exactly the moment the operator can still say why.
    if (unpayableSalaryLeg(payMode, p.basicSalary, rateAmount) === 'no_monthly_basic' && !p.remarks?.trim()) {
      throw new SalaryRemarkRequiredError();
    }
    // D4 — a pay-mode CHANGE (relative to the record it supersedes) only takes effect on a period boundary.
    // The first record of an employment carries no prior mode, so it may start on any date (e.g. mid-month
    // hire of a daily worker).
    if (cur && (cur.payMode as PayMode) !== payMode && !isPeriodBoundary(p.effectiveFrom)) {
      throw new PayModePeriodBoundaryError();
    }
    const values = {
      employmentId: p.employmentId,
      basicSalary: money(p.basicSalary),
      currency,
      monthlyAllowance: money(effectiveAllowance),
      payMode,
      paymentTerm,
      rateAmount,
      remarks: p.remarks ?? null,
      validFrom: p.effectiveFrom,
      validTo: null,
    };
    const fieldsChanged = ['basicSalary'];
    if (currencyProvided) fieldsChanged.push('currency');
    if (allowanceProvided) fieldsChanged.push('monthlyAllowance');
    if (payModeProvided) fieldsChanged.push('payMode');
    if (paymentTermProvided) fieldsChanged.push('paymentTerm');
    if (rateProvided) fieldsChanged.push('rateAmount');
    if (p.remarks) fieldsChanged.push('remarks');
    return { values, fieldsChanged };
}

/** The `compensation.set` payload. PDPA redact-to-reference (ADR-0030 Layer 0): the salary AND the remarks text live
 * on compensation[aggregateId]; the event keeps who/what/when + a reference, never cleartext pay or remark text in the
 * append-only log. The 78853b97 movement tag is stripped to its STRUCTURAL keys: `type` plus (08913328) `secondary`
 * and `groupId`, which carry no free text — a boolean and a random correlation id. Dropping those two made a pay leg
 * submitted as part of a Promotion render as a SECOND, contradictory history row; `remarks` and `endDate` stay
 * stripped. */
export function compensationSetEventPayload(p: Pick<CompensationRevisionInput, 'employmentId' | 'effectiveFrom' | 'movement'>, fieldsChanged: string[]) {
  return {
    employmentId: p.employmentId,
    effectiveFrom: p.effectiveFrom,
    fieldsChanged,
    ...(p.movement
      ? {
          movement: {
            type: p.movement.type,
            ...(p.movement.effectiveDate ? {effectiveDate:p.movement.effectiveDate} : {}),
            ...(p.movement.secondary ? { secondary: true } : {}),
            ...(p.movement.groupId ? { groupId: p.movement.groupId } : {}),
          },
        }
      : {}),
  };
}

/** The employee import's set path (core/employee-import-set.ts) reads the payroll run marker through this owner. */
export const markPayrollRunsForCompensationSetTx = (tx: Tx, ctx: SessionContext, p: { employmentIds: string[]; from: string }) =>
  markPayrollRunsForCompensationTx(tx, ctx, { employmentIds: p.employmentIds, category: 'compensation', from: p.from });

/**
 * Edit Salary Record (feedback 87c82b18, flow #4; widened for 7c7c2f80; currency added by 297ae65a).
 * Corrects the basic salary, currency, remarks and/or EFFECTIVE DATE of an EXISTING salary-history row
 * **in place** — used to fix the latest
 * (active) or a future-effective record before it takes effect. Business rule: only the OPEN row
 * (`validTo IS NULL`, not superseded) may be edited; historical (closed) rows are immutable, preserving
 * the audit chain.
 *
 * Effective-date move (7c7c2f80): moving `validFrom` must keep the temporal chain valid under the
 * compensation_no_overlap EXCLUDE constraint. The ADJACENT previous row (its validTo == this row's old
 * validFrom) is re-closed to the new date so the chain stays contiguous; any other collision, or a move
 * that would swallow the previous record entirely, is rejected with a clear message. A move whose span
 * crosses a CLOSED payroll period for this employment is refused — the closed run's payslips relied on
 * which record was in force in that window.
 *
 * Stamps `updatedAt` and appends a `compensation.updated` DomainEvent (the audit log the ticket asks
 * for). Substrate discipline: a write with its event, actor from ctx.
 */
export async function updateCompensation(
  ctx: SessionContext,
  p: {
    compensationId: string;
    employmentId: string;
    basicSalary?: number;
    /** ISO 4217 code (297ae65a) — edit the open row's salary currency in place; validated against
     *  lib/currencies.ts. Omitted or unchanged ⇒ no-op (nothing recorded). */
    currency?: string;
    remarks?: string | null;
    /** ADR-0078 — edit the open row's pay structure. A pay-mode change requires the row's effective date
     *  to be a period boundary AND rejects rows whose window a processed/closed run already relied on. */
    payMode?: string;
    paymentTerm?: string;
    /** Pass null to clear the rate (monthly/custom_period only — daily/hourly must keep a rate). */
    rateAmount?: number | null;
    /** New effective date (7c7c2f80) — open row only; overlap + closed-period rules apply. */
    validFrom?: string;
  },
  outerTx?:Tx,
) {
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  p={...p};
  const run=async(tx:Tx)=>{
    await ownCompensationDependenciesTx(tx,ctx,p.employmentId);
    const [row] = await tx
      .select()
      .from(compensation)
      .where(
        and(
          eq(compensation.id, p.compensationId),
          eq(compensation.employmentId, p.employmentId),
        ),
      )
      .limit(1);
    if (!row) throw new Error('Salary record not found');
    // Immutability guard: closed (historical) or superseded rows cannot be edited — only the open row
    // (latest active OR future-effective) is mutable. This is the audit guarantee the ticket relies on.
    if (row.validTo !== null || row.supersededAt !== null) {
      throw new Error('Only the latest or a future salary record can be edited');
    }
    const set: Record<string, unknown> = { updatedAt: new Date() };
    const fieldsChanged: string[] = [];
    if (p.basicSalary !== undefined) {
      set.basicSalary = money(p.basicSalary);
      fieldsChanged.push('basicSalary');
    }
    // 297ae65a — currency edit: validated, recorded only on a real change (the edit form always posts it).
    if (p.currency !== undefined) {
      const nextCurrency = normalizeCurrency(p.currency);
      if (nextCurrency !== row.currency) {
        set.currency = nextCurrency;
        fieldsChanged.push('currency');
      }
    }
    if (p.remarks !== undefined) {
      set.remarks = p.remarks && p.remarks.trim() ? p.remarks.trim() : null;
      fieldsChanged.push('remarks');
    }
    // ADR-0078 — pay-structure edits on the open row. The rate consistency check runs against the row's
    // RESULTING mode+rate pair, so a mode flip to daily without a rate (or a rate clear on a daily row)
    // is rejected as one invalid combination.
    const nextPayMode: PayMode =
      p.payMode !== undefined ? normalizePayMode(p.payMode) : (row.payMode as PayMode);
    const nextRate: string | null =
      p.rateAmount !== undefined ? (p.rateAmount == null ? null : money(p.rateAmount)) : row.rateAmount;
    assertRateForMode(nextPayMode, nextRate);
    // r369 — the NaN trap and the no-basic remark rule, on the in-place edit too. Both are evaluated
    // against the row's RESULTING state (an omitted field keeps the stored one), exactly as the rate check
    // above is, so "edit the basic to 0 while the row already carries a remark" is accepted and "clear the
    // remark on a row that has no basic" is refused. `assertFinite` is a no-op for an omitted field.
    assertFinite('Basic salary', p.basicSalary ?? null);
    assertFinite('Rate', p.rateAmount ?? null);
    // r374 — and it may not be NEGATIVE. A no-op for an omitted field, like `assertFinite`: a stored
    // negative from before this guard existed is not re-refused by an unrelated edit.
    assertNotNegative('Basic salary', p.basicSalary ?? null);
    const nextBasic = p.basicSalary !== undefined ? p.basicSalary : Number(row.basicSalary);
    const nextRemarks = p.remarks !== undefined ? (p.remarks ?? '') : (row.remarks ?? '');
    if (unpayableSalaryLeg(nextPayMode, nextBasic, nextRate) === 'no_monthly_basic' && !nextRemarks.trim()) {
      throw new SalaryRemarkRequiredError();
    }
    if (p.payMode !== undefined && nextPayMode !== (row.payMode as PayMode)) {
      // D4 — the (possibly moved) effective date must be a period boundary…
      const resultingFrom = p.validFrom !== undefined ? p.validFrom : row.validFrom;
      if (!isPeriodBoundary(resultingFrom)) throw new PayModePeriodBoundaryError();
      // …and a row whose window a PROCESSED/CLOSED run already relied on cannot change mode in place — a
      // reprocess would recompute that period under a different structure than the one that paid it.
      const processed = await processedPeriodsTx(tx, p.employmentId);
      if (overlapsClosedPeriod(processed, row.validFrom, row.validTo)) {
        throw new PayModePeriodBoundaryError(
          'This salary record was used by a processed payroll run — its pay mode can no longer be changed',
        );
      }
      set.payMode = nextPayMode;
      fieldsChanged.push('payMode');
    } else if (p.payMode !== undefined) {
      // Same mode re-submitted (the edit form always posts it) — not a change; nothing to record.
    }
    if (p.paymentTerm !== undefined) {
      const term = normalizePaymentTerm(p.paymentTerm);
      if (term !== (row.paymentTerm as PayrollFrequency)) {
        set.paymentTerm = term;
        fieldsChanged.push('paymentTerm');
      }
    }
    if (p.rateAmount !== undefined && nextRate !== row.rateAmount) {
      set.rateAmount = nextRate;
      fieldsChanged.push('rateAmount');
    }
    // Effective-date move. `prevAdjacent` is deliberately resolved BEFORE the main update so the
    // truncate/extend of the neighbour and the row's own move are ordered to satisfy the EXCLUDE
    // constraint at every intermediate statement (ranges are checked per-statement, not deferred).
    let prevAdjacent: { id: string; validFrom: string } | null = null;
    const newFrom = p.validFrom;
    if (newFrom !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(newFrom)) {
      throw new Error('A valid effective date is required');
    }
    if (newFrom !== undefined && newFrom !== row.validFrom) {
      // A move whose span touches a closed payroll period would rewrite which record was in force
      // during an already-finalized run. Blocked (plan decision: closed periods stay protected).
      const span: [string, string] =
        newFrom < row.validFrom ? [newFrom, row.validFrom] : [row.validFrom, newFrom];
      const closed = await closedPeriodsTx(tx, p.employmentId);
      if (overlapsClosedPeriod(closed, span[0], span[1])) {
        throw new Error('The effective date cannot be moved across a closed payroll period');
      }
      const siblings = await tx
        .select({ id: compensation.id, validFrom: compensation.validFrom, validTo: compensation.validTo })
        .from(compensation)
        .where(
          and(
            eq(compensation.employmentId, p.employmentId),
            isNull(compensation.supersededAt),
            ne(compensation.id, row.id),
          ),
        );
      const adjacent = siblings.find((s) => s.validTo === row.validFrom) ?? null;
      for (const s of siblings) {
        if (adjacent && s.id === adjacent.id) continue; // the neighbour is re-closed below, not a collision
        if (s.validFrom < (row.validTo ?? '9999-12-31') && newFrom < (s.validTo ?? '9999-12-31')) {
          throw new Error('The new effective date overlaps another salary record');
        }
      }
      if (adjacent && newFrom <= adjacent.validFrom) {
        throw new Error(
          'The new effective date must be after the previous salary record starts — delete that record instead',
        );
      }
      prevAdjacent = adjacent;
      set.validFrom = newFrom;
      fieldsChanged.push('validFrom');
      // Moving EARLIER shrinks the neighbour first (no overlap at any point); moving LATER moves this
      // row first, then extends the neighbour into the vacated window.
      if (prevAdjacent && newFrom < row.validFrom) {
        await tx.update(compensation).set({ validTo: newFrom }).where(eq(compensation.id, prevAdjacent.id));
      }
    }
    if (fieldsChanged.length === 0) return { compensationId: row.id };
    await tx.update(compensation).set(set).where(eq(compensation.id, row.id));
    if (prevAdjacent && newFrom !== undefined && newFrom > row.validFrom) {
      await tx.update(compensation).set({ validTo: newFrom }).where(eq(compensation.id, prevAdjacent.id));
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'compensation',
      aggregateId: row.id,
      eventType: 'compensation.updated',
      actor: actorOf(ctx),
      subjectEmploymentId: p.employmentId,
      // PDPA redact-to-reference (ADR-0030 Layer 0): no salary amount / remark text in the append-only
      // log; the corrected values live on compensation[aggregateId]. Only who/what-changed/when is logged.
      payload: { employmentId: p.employmentId, effectiveFrom: newFrom ?? row.validFrom, fieldsChanged },
    });
    // 3244584c — a remarks-only edit changes nothing payroll reads; anything else stales the runs from the
    // earlier of the old and the new effective date.
    if (fieldsChanged.some((f) => f !== 'remarks')) {
      const from = newFrom !== undefined && newFrom < row.validFrom ? newFrom : row.validFrom;
      await markPayrollRunsForCompensationTx(tx, ctx, { employmentIds: [p.employmentId], category: 'compensation', from });
    }
    return { compensationId: row.id };
  };
  return outerTx?run(outerTx):withTenant(ctx,run);
}

/**
 * Delete Salary Record (7c7c2f80) — a SOFT delete: sets `superseded_at` rather than issuing a DELETE.
 * Payslips snapshot the paid figure but carry NO FK back to compensation, so a true erase would leave a
 * closed payslip's amount unexplainable for audit; superseding hides the row from every read (history,
 * payroll resolution, the EXCLUDE constraint's scope) while the justification survives.
 *
 * Rules:
 *  - A record whose [validFrom, validTo) window overlaps a CLOSED payroll period for this employment
 *    cannot be removed (service check here + the 0277 DB trigger as backstop).
 *  - The ADJACENT previous record (validTo == this record's validFrom) is extended over the vacated
 *    window — deleting the newest record REOPENS the previous salary (validTo back to NULL), so the
 *    employee never loses their current salary for payroll generation.
 *  - RLS: the write is an UPDATE, so the compensation policy's WITH CHECK applies — admins (and
 *    perf-comp partners) only; a payroll partner or the employee themselves is refused by the DB.
 *
 * Appends a `compensation.superseded` DomainEvent (PDPA redact-to-reference: who/what/when + reference,
 * never the amount).
 */
export function supersedeCompensation(ctx:SessionContext,p:Parameters<typeof supersedeCompensationBody>[1],outerTx?:Tx){return supersedeCompensationBody(ctx,p,outerTx);}
export async function reverseContractPostingCompensationTx(ctx:SessionContext,p:Parameters<typeof supersedeCompensationBody>[1],tx:Tx){
 await assertContractPostingHistoryWriteTx(tx,p.employmentId);
 return supersedeCompensationBody(ctx,p,tx,true);
}
async function supersedeCompensationBody(
  ctx: SessionContext,
  p: { compensationId: string; employmentId: string },
  /** 66a63bd6 — optional caller transaction (the run(outerTx) pattern setCompensation already uses), so a
   *  Movement rollback removes the pay leg atomically with the assignment / grade / reporting-line legs. */
  outerTx?: Tx,
  contractHistory=false,
) {
  ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};
  p={...p};
  const run = async (tx: Tx) => {
    await ownCompensationDependenciesTx(tx,ctx,p.employmentId,false,contractHistory);
    const [row] = await tx
      .select()
      .from(compensation)
      .where(
        and(
          eq(compensation.id, p.compensationId),
          eq(compensation.employmentId, p.employmentId),
        ),
      )
      .limit(1);
    if (!row) throw new Error('Salary record not found');
    if (row.supersededAt !== null) throw new Error('This salary record has already been deleted');
    // 646355e5 — an acknowledged Movement correction may supersede it; the closed run keeps its payslip.
    const closed = hasClosedPayrollCorrectionAuthorityTx(tx, p.employmentId) ? [] : await closedPeriodsTx(tx, p.employmentId);
    if (overlapsClosedPeriod(closed, row.validFrom, row.validTo)) {
      throw new Error('This salary record was used by a closed payroll run and cannot be deleted');
    }
    // Supersede FIRST: the EXCLUDE constraint is scoped WHERE superseded_at IS NULL, so the row leaves
    // the overlap scope before the neighbour is extended into its window.
    await tx.update(compensation).set({ supersededAt: new Date() }).where(eq(compensation.id, row.id));
    const [prevAdjacent] = await tx
      .select({ id: compensation.id })
      .from(compensation)
      .where(
        and(
          eq(compensation.employmentId, p.employmentId),
          isNull(compensation.supersededAt),
          eq(compensation.validTo, row.validFrom),
        ),
      )
      .limit(1);
    if (prevAdjacent) {
      await tx.update(compensation).set({ validTo: row.validTo }).where(eq(compensation.id, prevAdjacent.id));
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'compensation',
      aggregateId: row.id,
      eventType: 'compensation.superseded',
      actor: actorOf(ctx),
      subjectEmploymentId: p.employmentId,
      // PDPA redact-to-reference (ADR-0030 Layer 0): the removed amounts stay on the (hidden) row;
      // the append-only log records who removed which record and when, never the pay figures.
      payload: { employmentId: p.employmentId, effectiveFrom: row.validFrom, fieldsChanged: ['supersededAt'] },
    });
    // 3244584c — removing a record hands its window back to the neighbour: runs from its start are stale.
    await markPayrollRunsForCompensationTx(tx, ctx, { employmentIds: [p.employmentId], category: 'compensation', from: row.validFrom });
    return { compensationId: row.id };
  };
  return outerTx ? run(outerTx) : withTenant(ctx, run);
}

/** The whole compensation revision effective on the payroll reference date. Compensation ranges
 * are [validFrom, validTo), and compensation_no_overlap guarantees at most one non-superseded row.
 * Keep the employment/tenant authorization predicate at each existing reader. A future open row is
 * not an applicable salary, and a genuine date gap must remain missing rather than falling forward.
 * Selecting the row selects basic, allowance, structure, rate and currency together. */
export function compensationEffectiveOn(referenceDate: string) {
  return and(
    isNull(compensation.supersededAt),
    lte(compensation.validFrom, referenceDate),
    or(isNull(compensation.validTo), gt(compensation.validTo, referenceDate)),
  );
}

/** Immutable selection evidence on newly processed payslips. Old slips have no stamp: their
 * historical selection contract stays unchanged. Consumers must refuse a present malformed stamp. */
export type PayrollSalaryBasis = {
  version: 1;
  referenceDate: string;
  compensationId: string;
  effectiveFrom: string;
  basicSalary: string;
  payMode: PayMode;
};

function canonicalSalaryBasisDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function readPayrollSalaryBasis(value: unknown, referenceDate: string): PayrollSalaryBasis | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.version !== 1 || v.referenceDate !== referenceDate ||
      typeof v.compensationId !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v.compensationId) ||
      typeof v.effectiveFrom !== 'string' || !canonicalSalaryBasisDate(v.effectiveFrom) || !canonicalSalaryBasisDate(referenceDate) || v.effectiveFrom > referenceDate ||
      typeof v.basicSalary !== 'string' || !/^\d+\.\d{2}$/.test(v.basicSalary) || !Number.isFinite(Number(v.basicSalary)) ||
      typeof v.payMode !== 'string' || !PAY_MODES.includes(v.payMode as PayMode)) return null;
  return v as PayrollSalaryBasis;
}

export function currentCompensation(ctx: SessionContext, employmentId: string) {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select()
      .from(compensation)
      .where(
        and(
          eq(compensation.employmentId, employmentId),
          isNull(compensation.validTo),
          isNull(compensation.supersededAt),
        ),
      )
      .limit(1);
    return row ?? null;
  });
}

export type EffectivePayStructure = {
  payMode: PayMode;
  paymentTerm: string;
  /** Per-day / per-hour rate; null for a monthly (or custom_period) employee. */
  rateAmount: string | null;
};

/**
 * ADR-0078 step 4 — the effective pay structure for an employment: pay mode, payment term and rate. Reads
 * the current Personnel revision for the current-record form contract. Payroll readers use
 * compensationEffectiveOn with their explicit period reference and take structure and money from that
 * same row. This undated administrative reader does not decide historical payroll applicability.
 * Null when the employment has no current salary record.
 */
export function effectivePayStructure(
  ctx: SessionContext,
  employmentId: string,
): Promise<EffectivePayStructure | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({
        payMode: compensation.payMode,
        paymentTerm: compensation.paymentTerm,
        rateAmount: compensation.rateAmount,
      })
      .from(compensation)
      .where(
        and(
          eq(compensation.employmentId, employmentId),
          isNull(compensation.validTo),
          isNull(compensation.supersededAt),
        ),
      )
      .limit(1);
    return row ? { payMode: row.payMode as PayMode, paymentTerm: row.paymentTerm, rateAmount: row.rateAmount } : null;
  });
}

export function compensationHistory(ctx: SessionContext, employmentId: string) {
  return withTenant(ctx, (tx) =>
    tx
      .select()
      .from(compensation)
      .where(and(eq(compensation.employmentId, employmentId), isNull(compensation.supersededAt)))
      .orderBy(desc(compensation.validFrom)),
  );
}

export type CompensationHistoryRow = {
  id: string;
  basicSalary: string;
  currency: string;
  monthlyAllowance: string;
  /** ADR-0078 — the salary structure in force for this record's window. */
  payMode: PayMode;
  paymentTerm: string;
  rateAmount: string | null;
  remarks: string | null;
  validFrom: string;
  validTo: string | null;
  recordedAt: Date;
  /** Last in-place edit (Edit Salary Record flow); null until the row is edited. */
  updatedAt: Date | null;
  /** Full name of the user who created the record (from the compensation.set event); null for
   *  SYSTEM / import / agent writes. No longer shown on the Basic Salary screen (7c7c2f80 — audit
   *  detail lives in the Audit Trail), but still resolved for audit consumers. */
  createdByName: string | null;
};

/**
 * Basic Salary history for the screen (feedback 87c82b18): every non-superseded revision, newest first,
 * LEFT JOINed to its `compensation.set` DomainEvent → appUser → person to surface the creating actor
 * (mirrors `employeeAudit`'s actor join in core/read.ts). Read-only; RLS scopes compensation to
 * admin-or-self. Increment amount/%/status are derived at render time from `validFrom`/`validTo` (no
 * stored columns). The former second query resolving "Last Updated By" was removed with the on-screen
 * audit columns (7c7c2f80) — that detail belongs to the Audit Trail (compensation.updated events).
 */
export type CompensationAmendmentHistoryRow={
 id:string;compensationId:string;basicSalary:string;currency:string;rateAmount:string|null;
 effectiveFrom:string;payrollFrom:string|null;until:string|null;informationOnly:boolean;reason:string|null;
};
/** HR business-date references are separate from physical paid salary windows. In particular, a wholly
 * closed amendment deliberately has a superseded native compensation reference: readers of paid salary
 * keep their unchanged basis, while HR can still see the correction. One subject-scoped bounded SQL page. */
export function compensationAmendmentHistory(ctx:SessionContext,employmentId:string,page=1){
 if(!Number.isSafeInteger(page)||page<1||page>100000)throw new Error('Invalid salary amendment page.');
 const pageSize=50;
 return withPersonnelRead(ctx,async tx=>{
  await assertWorkforceEmploymentTx(tx,ctx,employmentId,'view');
  const found=await tx.select({id:domainEvent.id,compensationId:compensation.id,basicSalary:compensation.basicSalary,
   currency:compensation.currency,rateAmount:compensation.rateAmount,
   effectiveFrom:sql<string>`${domainEvent.payload}->>'effectiveFrom'`,payrollFrom:sql<string|null>`${domainEvent.payload}->>'payrollEffectiveFrom'`,
   until:sql<string|null>`${domainEvent.payload}->>'until'`,informationOnly:sql<boolean>`${domainEvent.payload}->>'informationOnly'='true'`,
   reason:sql<string|null>`${domainEvent.payload}->>'reason'`})
   .from(domainEvent).innerJoin(compensation,and(eq(compensation.id,domainEvent.aggregateId),eq(compensation.tenantId,ctx.tenantId),eq(compensation.employmentId,employmentId)))
   .where(and(eq(domainEvent.tenantId,ctx.tenantId),eq(domainEvent.subjectEmploymentId,employmentId),eq(domainEvent.aggregateType,'compensation'),eq(domainEvent.eventType,'compensation.amended')))
   .orderBy(desc(domainEvent.sequence)).limit(pageSize+1).offset((page-1)*pageSize);
  return {page,hasMore:found.length>pageSize,rows:found.slice(0,pageSize)};
 });
}

export function compensationHistoryDetailed(
  ctx: SessionContext,
  employmentId: string,
): Promise<CompensationHistoryRow[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({
        id: compensation.id,
        basicSalary: compensation.basicSalary,
        currency: compensation.currency,
        monthlyAllowance: compensation.monthlyAllowance,
        payMode: compensation.payMode,
        paymentTerm: compensation.paymentTerm,
        rateAmount: compensation.rateAmount,
        remarks: compensation.remarks,
        validFrom: compensation.validFrom,
        validTo: compensation.validTo,
        recordedAt: compensation.recordedAt,
        updatedAt: compensation.updatedAt,
        createdById: domainEvent.actorId,
      })
      .from(compensation)
      .leftJoin(
        domainEvent,
        and(eq(domainEvent.aggregateId, compensation.id), eq(domainEvent.eventType, 'compensation.set')),
      )
      .where(and(eq(compensation.employmentId, employmentId), isNull(compensation.supersededAt)))
      .orderBy(desc(compensation.validFrom));
    // 0bf0b3f9 D3 option A: who recorded each row, named through app.actor_display_names once for the history.
    const names = await actorDisplayNamesTx(tx, rows.map((row) => row.createdById));
    return rows.map(({ createdById, ...row }) => ({ ...row, createdByName: createdById ? names.get(createdById) ?? null : null }));
  }) as Promise<CompensationHistoryRow[]>;
}

/** Next per-tenant employee code. Call INSIDE an existing transaction (e.g. during hire). */
export async function nextEmployeeCode(tx: Tx, tenantId: string): Promise<string> {
  return (await issueLegacyEmployeeCode(tx, tenantId)).code;
}

/**
 * The same issue, with the counter value it took (item 06f0cb8f).
 *
 * `nextEmployeeCode` is now a one-line wrapper over this. A hire only needs the string; a DRAFT that
 * HOLDS the code needs the number, because giving it back on discard is only safe while it is still the
 * counter's tip. Deriving the number by parsing "EMP-0007" back apart would work today and break the
 * first time the format moves — the value is right here, so it is returned rather than reconstructed.
 * The format itself stays pinned by test/employee-code-format.test.ts.
 */
export async function issueLegacyEmployeeCode(
  tx: Tx,
  tenantId: string,
): Promise<{ code: string; number: number }> {
  const [row] = await tx
    .insert(tenantCounter)
    .values({ tenantId, kind: 'employee_code', value: 1 })
    .onConflictDoUpdate({
      target: [tenantCounter.tenantId, tenantCounter.kind],
      set: { value: sql`${tenantCounter.value} + 1` },
    })
    .returning({ value: tenantCounter.value });
  return { code: `EMP-${String(row.value).padStart(4, '0')}`, number: row.value };
}

/** Human-reviewed compensation uses the SAME commands and transactional locks as Personnel.
 * All three writers and payroll stale marking are transaction-local database writes/events. There is
 * no provider, notification dispatch, outbox or independently committed transaction in this interval. */
export type ReviewedCompensationCommand=
 |{operation:'set';input:Parameters<typeof setCompensation>[1]}
 |{operation:'edit';input:Parameters<typeof updateCompensation>[1]}
 |{operation:'supersede';input:Parameters<typeof supersedeCompensation>[1]};
export async function withReviewedCompensationIntervalTx<T>(tx:Tx,ctx:SessionContext,employmentId:string,work:()=>Promise<T>):Promise<T>{
 await tx.execute(sql`select app.access_configuration_write_lock()`);
 // Assistant custody already owns Access: never wait for a History writer owning History→Access.
 await tryLockPayrollHistoryReadTx(tx,ctx.tenantId);await ownCompensationDependenciesTx(tx,ctx,employmentId);
 return work();
}
export type ReviewedCompensationFields={basicSalary:string;currency:string;monthlyAllowance:string;payMode:PayMode;paymentTerm:string;rateAmount:string|null;remarks:string|null;validFrom:string;validTo:string|null;superseded:boolean};
export type ReviewedCompensationRow={id:string;fields:ReviewedCompensationFields;revision:string};
export async function reviewedCompensationHistoryTx(tx:Tx,ctx:SessionContext,employmentId:string):Promise<ReviewedCompensationRow[]>{
 const rows=await tx.execute<{id:string;fields:ReviewedCompensationFields;revision:string}>(sql`select c.id,jsonb_build_object('basicSalary',c.basic_salary::text,'currency',c.currency,'monthlyAllowance',c.monthly_allowance::text,'payMode',c.pay_mode,'paymentTerm',c.payment_term,'rateAmount',c.rate_amount::text,'remarks',c.remarks,'validFrom',c.valid_from,'validTo',c.valid_to,'superseded',c.superseded_at is not null) as fields,c.xmin::text as revision from public.compensation c where c.tenant_id=${ctx.tenantId}::uuid and c.employment_id=${employmentId}::uuid order by c.valid_from,c.id limit 101`);
 if(rows.length>100)throw Error('Salary history exceeds the bounded review.');return Array.from(rows);
}
async function reviewedCompensationPayrollStateTx(tx:Tx,ctx:SessionContext,employmentId:string){
 // Retain these locks outside the preview savepoint. Status or stale-marker writers cannot replace
 // the source between preview and actual execution; NOWAIT refuses a busy payroll instead of deadlocking.
 const rows=await tx.execute<{id:string;period:string;status:string;revision:string;needsRecalc:string|null;employmentIds:string[]|null}>(sql`select b.id,b.pay_period as period,b.status::text,b.xmin::text as revision,b.needs_recalc_at::text as "needsRecalc",b.recalc_employment_ids as "employmentIds" from public.payroll_batch b where b.tenant_id=${ctx.tenantId}::uuid and exists(select 1 from public.payslip p where p.batch_id=b.id and p.tenant_id=b.tenant_id and p.employment_id=${employmentId}::uuid) order by b.id limit 101 for update nowait`);
 if(rows.length>100)throw Error('Payroll history exceeds the bounded review.');return Array.from(rows);
}
export async function executeReviewedCompensationCommandTx(tx:Tx,ctx:SessionContext,command:ReviewedCompensationCommand){
 const [boundary]=await tx.execute<{sequence:string}>(sql`select coalesce(max(sequence),0)::text as sequence from public.domain_event where tenant_id=${ctx.tenantId}::uuid and subject_employment_id=${command.input.employmentId}::uuid`);
 const result=command.operation==='set'?await setCompensation(ctx,{...command.input,movement:{type:'salaryAdjustment',groupId:randomUUID()}},tx):command.operation==='edit'?await updateCompensation(ctx,command.input,tx):await supersedeCompensation(ctx,command.input,tx);
 const eventType=command.operation==='set'?'compensation.set':command.operation==='edit'?'compensation.updated':'compensation.superseded';
 const events=await tx.execute<{eventId:string}>(sql`select id as "eventId" from public.domain_event where tenant_id=${ctx.tenantId}::uuid and aggregate_type='compensation' and aggregate_id=${result.compensationId}::uuid and event_type=${eventType} and subject_employment_id=${command.input.employmentId}::uuid and actor_type='user' and actor_id=${ctx.userId}::uuid and sequence>${boundary.sequence}::bigint`);
 // Savepoint previews use a subtransaction xmin. The fresh event boundary identifies the native
 // command's event here; the ledger completion independently requires outer-transaction xmin proof.
 if(events.length!==1)throw Error('The salary command produced no unique current transaction receipt.');return{...result,eventId:events[0].eventId};
}
export async function previewReviewedCompensationCommandTx(tx:Tx,ctx:SessionContext,command:ReviewedCompensationCommand){
 return withReviewedCompensationIntervalTx(tx,ctx,command.input.employmentId,async()=>{
  const before=await reviewedCompensationHistoryTx(tx,ctx,command.input.employmentId),payroll=await reviewedCompensationPayrollStateTx(tx,ctx,command.input.employmentId);
  await tx.execute(sql`savepoint ai_compensation_native_preview`);
  try{
   await executeReviewedCompensationCommandTx(tx,ctx,command);
   const after=await reviewedCompensationHistoryTx(tx,ctx,command.input.employmentId),afterPayroll=await reviewedCompensationPayrollStateTx(tx,ctx,command.input.employmentId);
   const recalculationPeriods=[...new Set(afterPayroll.filter(row=>row.revision!==payroll.find(old=>old.id===row.id)?.revision).map(row=>row.period))].sort();
   const changes=after.filter(row=>{const previous=before.find(old=>old.id===row.id);return !previous||JSON.stringify(previous.fields)!==JSON.stringify(row.fields);}).map(row=>{const previous=before.find(old=>old.id===row.id);return{id:previous?row.id:null,before:previous?.fields??null,after:row.fields};});
   if(changes.length===0||changes.length>2)throw Error('Salary command exceeds its reviewed history bound.');
   return{before,payroll,changes,recalculationPeriods};
  }finally{
   // Includes native failures: no compensation row/event/payroll marker from preparation can survive.
   await tx.execute(sql`rollback to savepoint ai_compensation_native_preview`);await tx.execute(sql`release savepoint ai_compensation_native_preview`);
  }
 });
}
