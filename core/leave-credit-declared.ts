/**
 * 08baa4ba · HR DECIDES HOW MANY DAYS A REPLACEMENT CREDIT IS. Attendance is shown beside the date for reference; it never decides,
 * limits, fills in or blocks the number.
 *
 * ITS OWN PATH beside the one that works the credit out from typed times (core/toil.ts `grantLeaveCreditRowsTx`). Both write through
 * `bankToilCreditTx`, so the company's switch, the one credit a date, the First Schedule rule, the expiry, the ledger and the event
 * are the same. Which of the two HR gets is decided in one place, `replacementCreditDaysFrom` below.
 *
 * WHAT THE CREDIT RECORDS. The days as HR typed them, marked `declared` on the `toil.accrued` event: they come from a person, not from
 * a rule or a table. The row must also hold minutes, and holds those days at 480 a day; they are not time worked, and no screen
 * shows them.
 *
 * ⚠️ MONEY · THE CREDIT TAKES THE PLACE OF THAT DATE'S OVERTIME PAY, whatever its size. So the overtime is looked at, for that alone:
 *  · already reserved for pay: refused;
 *  · recorded, or not known, and payroll for its month or the next has started: refused, because it may be in that payroll;
 *  · otherwise the credit is added, and the event says which overtime it took the place of, or that it is not known.
 */
import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { company, employment, toilAccrual, type ToilWorkedDayKind } from '../db/schema';
import { isUuid } from '../lib/audit-fields';
import { isAdmin } from '../lib/authz-model';
import { isCalendarDate } from '../lib/calendar-date';
import { todayInKualaLumpur } from '../lib/hr-date';
import { CREDIT_DATES_MAX, creditedDaysFrom, type CreditDateView, type CreditDaysFrom, type DeclaredCreditRowInput } from '../lib/leave-credit-grant';
import { adjudicateDayTypes, isLeaveCreditDayType } from '../lib/leave-credit-day-type';
import { TOIL_STANDARD_DAY_MINUTES } from '../lib/toil-dated-credit';
import { lockAccessConfigurationWriteTx } from './access-configuration-lock';
import { assertNoPendingClaimForGrantTx } from './credit-ot-overlap';
import { assertModuleEnabled } from './entitlements';
import { lockLeaveDependenciesTx, lockLeaveDependencyConfigurationTx } from './leave-dependency-lock';
import {
  assertAdminForEmploymentTx,
  assertNotOwnRecord,
  bankToilCreditTx,
  extendedHoursPolicyForCompanyTx,
  LeaveCreditError,
  leaveCreditRosterKindsTx,
  overtimeClaimedForPayMessage,
  payrollStartedForDatesTx,
  ToilOrdinaryWorkingDayError,
  ToilSweepForbiddenError,
  type GrantLeaveCreditRowsResult,
} from './toil';

/** The most customers the setting may list; longer is read as a mistake. */
const MAX_TENANTS = 200;

/**
 * How HR adds a Replacement Credit: from the times HR types ('times'), or with the days HR enters ('hr'). THE ONE PLACE it is decided.
 * The page, its save and the Assistant all ask here, with the session or the transaction's own context, so a request can never choose.
 *
 * OFF ('times') UNLESS AN OPERATOR LISTS THE CUSTOMER in the server setting AIHR_REPLACEMENT_CREDIT_HR_DAYS_TENANTS: tenant ids, comma
 * separated. Unset, empty or one entry that is no id is off for everybody, as with AIHR_OWN_TEAMS_COMPANIES (core/teams/own-teams.ts).
 *  · The owner decided on 31 December 2026 to switch it on on staging. Production stays off until the owner decides after the
 *    employment-law review, and no screen offers it, because HR could then switch it on before that.
 *  · By customer, not by company: HR chooses the employee inside the form, and the form must not change with that choice.
 *
 * It decides how a credit is ADDED and nothing else. Whoever reads a credit goes by what its event recorded (`daysEnteredByHr`), so the
 * credits HR added stay as they are, on every screen and in payroll, when a customer is taken off the list.
 */
export function replacementCreditDaysFrom({ tenantId }: Pick<SessionContext, 'tenantId'>): CreditDaysFrom {
  // Read by its literal name (test/module-catalog-drift.test.ts checks every process.env lookup by name).
  const listed = (process.env.AIHR_REPLACEMENT_CREDIT_HR_DAYS_TENANTS ?? '').split(',').map((id) => id.trim().toLowerCase());
  return listed.length <= MAX_TENANTS && listed.every(isUuid) && listed.includes(tenantId.toLowerCase()) ? 'hr' : 'times';
}

export type DeclaredLeaveCreditsInput = {
  employmentId: string;
  rows: readonly DeclaredCreditRowInput[];
  reason: string;
  firstScheduleConsent?: boolean;
  /** Injected for tests; the tenant-local date the "not in the future" check is judged against. */
  today?: string;
  approvedOn?: Date;
};

/** What was added. The same shape as the other path's answer, without counted minutes: there are none. */
export type DeclaredLeaveCreditsResult = Omit<GrantLeaveCreditRowsResult, 'rows'> & {
  rows: Omit<GrantLeaveCreditRowsResult['rows'][number], 'eligibleMinutes'>[];
};

/** Before anything is read: an HR administrator, in a tenant that has the module. The employee's company is asked in the transaction. */
function assertMayAdd(ctx: SessionContext): void {
  if (!isAdmin({ ...ctx, roles: ctx.roles ?? (ctx.grants ?? []).map((g) => g.role) }))
    throw new ToilSweepForbiddenError('Only an HR administrator may add a Replacement Credit.');
  assertModuleEnabled(ctx, 'toil');
}

/** Add the credits of one save. All of them, or none. */
export async function grantDeclaredLeaveCredits(ctx: SessionContext, p: DeclaredLeaveCreditsInput): Promise<DeclaredLeaveCreditsResult> {
  return withTenant(ctx, (tx) => grantDeclaredLeaveCreditsTx(tx, ctx, p));
}

/** The same in a caller-owned transaction, with every check. */
export async function grantDeclaredLeaveCreditsTx(tx: Tx, ctx: SessionContext, p: DeclaredLeaveCreditsInput): Promise<DeclaredLeaveCreditsResult> {
  p = structuredClone(p);
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map((grant) => ({ ...grant })) };
  assertMayAdd(ctx);
  // Whoever calls: no such credit is added for a customer this is not switched on for.
  if (replacementCreditDaysFrom(ctx) !== 'hr') throw new LeaveCreditError('The days of a Replacement Credit cannot be entered here. Open the page again and enter the credit there.');
  const today = p.today ?? todayInKualaLumpur();
  const reason = p.reason?.trim();
  if (!reason) throw new LeaveCreditError('A reason is required when adding a Replacement Credit.');
  if (!p.rows || p.rows.length === 0) throw new LeaveCreditError('Add at least one date worked.');
  const rows = p.rows.map(({ workedDate, dayType, creditedDays }) => {
    if (!isCalendarDate(workedDate ?? '')) throw new LeaveCreditError('Enter the date worked for every row.');
    if (workedDate > today) throw new LeaveCreditError(`The date worked cannot be in the future (${workedDate}).`);
    if (!isLeaveCreditDayType(dayType)) throw new LeaveCreditError(`The day type for ${workedDate} is missing. Choose the date again.`);
    const days = creditedDaysFrom(creditedDays);
    if (days === null) throw new LeaveCreditError(`Enter the credited days for ${workedDate} in half days, from 0.5 to 31.`);
    return { workedDate, dayType, days };
  });
  const dates = rows.map((r) => r.workedDate);
  const repeated = [...new Set(dates.filter((d, i) => dates.indexOf(d) !== i))];
  if (repeated.length > 0) throw new LeaveCreditError(`Each date can be entered only once: ${repeated.join(', ')}.`);
  const approvedOn = p.approvedOn ?? new Date();

  await lockAccessConfigurationWriteTx(tx, ctx.tenantId);
  await assertAdminForEmploymentTx(tx, p.employmentId, 'add a Replacement Credit');
  // The first credit of a tenant also creates its Replacement Leave type.
  await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
  await lockLeaveDependenciesTx(tx, ctx.tenantId, [p.employmentId]);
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
  if (outside.length > 0)
    throw new LeaveCreditError(
      `The date worked must fall within this employee's service (${emp.hiredOn} onwards${emp.terminatedOn ? `, until ${emp.terminatedOn}` : ''}): ${outside.join(', ')}.`,
    );

  // The day type is the roster's and the holiday calendar's. A posted one that differs is an old page, or not from the page.
  const kinds = await leaveCreditRosterKindsTx(tx, p.employmentId, dates);
  const mismatches = adjudicateDayTypes(rows, kinds);
  if (mismatches.length > 0) {
    // Dynamic: core/leave-credit-request.ts imports core/toil.ts, which this file imports too.
    const { LeaveCreditDayTypeMismatchError } = await import('./leave-credit-request');
    throw new LeaveCreditDayTypeMismatchError(mismatches);
  }
  const ordinary = dates.filter((d) => kinds.get(d) === 'workday');
  if (ordinary.length > 0 && !(await extendedHoursPolicyForCompanyTx(tx, emp.companyId)).extendedHoursEnabled) throw new ToilOrdinaryWorkingDayError(ordinary);

  const already = await tx
    .select({ workedDate: toilAccrual.workedDate })
    .from(toilAccrual)
    .where(and(eq(toilAccrual.employmentId, p.employmentId), inArray(toilAccrual.workedDate, dates), ne(toilAccrual.status, 'reversed')))
    .orderBy(asc(toilAccrual.workedDate));
  if (already.length > 0) throw new LeaveCreditError(`This employee already has a Replacement Credit for ${already.map((a) => a.workedDate).join(', ')}.`);
  await assertNoPendingClaimForGrantTx(tx, p.employmentId, dates);

  // ⚠️ MONEY. Under the lock that moving overtime into payroll takes too, so neither can slip past the other.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${ctx.tenantId}:${p.employmentId}`},0))`);
  const { overtimeOnDatesTx } = await import('../packs/attendance/service');
  const attendance = await overtimeOnDatesTx(tx, ctx, { employmentId: p.employmentId, dates });
  const claimed = dates.filter((d) => attendance.get(d)?.claimedForPay);
  if (claimed.length > 0) throw new LeaveCreditError(overtimeClaimedForPayMessage(claimed));
  const recordedInPayroll: string[] = [];
  const unknownInPayroll: string[] = [];
  for (const date of dates) {
    const day = attendance.get(date);
    if (day?.overtime === 'none') continue;
    if (await payrollStartedForDatesTx(tx, day?.dates ?? [date])) (day?.overtime === 'recorded' ? recordedInPayroll : unknownInPayroll).push(date);
  }
  if (recordedInPayroll.length > 0)
    throw new LeaveCreditError(
      `${recordedInPayroll.join(', ')} ${recordedInPayroll.length === 1 ? 'has' : 'have'} overtime recorded, and payroll for that month has already been started. A credit for a day with overtime can only be added before its payroll is started, or it could pay the day twice — as overtime and as leave. If that payroll is still a draft, delete it, add the credit, then start the payroll again.`,
    );
  if (unknownInPayroll.length > 0)
    throw new LeaveCreditError(
      `The overtime for ${unknownInPayroll.join(', ')} is not known, because the attendance is incomplete or could not be read, and payroll for that month has already been started. A credit could pay the day twice — as overtime and as leave. If that payroll is still a draft, delete it, add the credit, then start the payroll again.`,
    );

  const added: DeclaredLeaveCreditsResult['rows'] = [];
  let expiresOn = '';
  for (const { workedDate, days } of rows) {
    const day = attendance.get(workedDate);
    const kind: ToilWorkedDayKind = kinds.get(workedDate)!;
    const credit = await bankToilCreditTx(tx, ctx, {
      employmentId: p.employmentId,
      workedDate,
      companyId: emp.companyId,
      country: emp.country,
      // ⚠️ MONEY — null, as on every credit that is not measured: an unused one is then paid by its days, never by its minutes.
      dayType: null,
      workedDayKind: kind,
      otMinutes: days * TOIL_STANDARD_DAY_MINUTES,
      declaredDays: days,
      declaredByHr: true,
      approvedOn,
      requestedOn: workedDate,
      allowExpiredOnGrant: true,
      firstScheduleConsent: p.firstScheduleConsent === true,
      source: 'hr_manual_grant',
      note: reason,
      auditDetail: day ? { declaredDays: days, overtimeSuppressedMinutes: day.minutes } : { declaredDays: days, overtimeSuppressedMinutes: null, attendanceChecked: false },
    });
    expiresOn = credit.expiresOn;
    added.push({ workedDate, accrualId: credit.accrualId, workedDayKind: kind, daysCredited: credit.daysCredited, overtimeSuppressedMinutes: day?.minutes ?? null });
  }
  return {
    rows: added,
    totalDays: added.reduce((sum, r) => sum + r.daysCredited, 0),
    overtimeSuppressedMinutes: added.reduce((sum, r) => sum + (r.overtimeSuppressedMinutes ?? 0), 0),
    overtimeDates: added.filter((r) => (r.overtimeSuppressedMinutes ?? 0) > 0).map((r) => r.workedDate).sort(),
    attendanceUncheckedDates: dates.filter((d) => !attendance.get(d)).sort(),
    expiresOn,
  };
}

/** What a prepared credit for one date has to say before HR confirms it. The overtime is null when it is not known; that stops nobody. */
export async function declaredCreditDayTx(tx: Tx, ctx: SessionContext, p: { employmentId: string; workedDate: string }): Promise<{ dayType: ToilWorkedDayKind; alreadyCredited: boolean; overtimeMinutes: number | null }> {
  assertMayAdd(ctx);
  await assertAdminForEmploymentTx(tx, p.employmentId, 'add a Replacement Credit');
  const { overtimeOnDatesTx } = await import('../packs/attendance/service');
  const [held] = await tx
    .select({ id: toilAccrual.id })
    .from(toilAccrual)
    .where(and(eq(toilAccrual.employmentId, p.employmentId), eq(toilAccrual.workedDate, p.workedDate), ne(toilAccrual.status, 'reversed')))
    .limit(1);
  return {
    dayType: (await leaveCreditRosterKindsTx(tx, p.employmentId, [p.workedDate])).get(p.workedDate)!,
    alreadyCredited: held !== undefined,
    overtimeMinutes: (await overtimeOnDatesTx(tx, ctx, { employmentId: p.employmentId, dates: [p.workedDate] })).get(p.workedDate)?.minutes ?? null,
  };
}

/** The form never waits longer than this for figures it can do without. */
const ATTENDANCE_WAIT_MS = 5_000;

/** What attendance holds for the dates of the form, for the figures and notes beside them. One statement for all of them. */
export async function leaveCreditDates(ctx: SessionContext, p: { employmentId: string; dates: readonly string[] }): Promise<CreditDateView[]> {
  assertMayAdd(ctx);
  const dates = [...new Set(p.dates)];
  if (dates.length === 0 || dates.length > CREDIT_DATES_MAX || !dates.every(isCalendarDate)) throw new LeaveCreditError('Enter a valid date worked.');
  return withTenant(ctx, async (tx) => {
    await assertAdminForEmploymentTx(tx, p.employmentId, "read this employee's attendance for a Replacement Credit");
    // A tighter limit that is already there stays.
    await tx.execute(sql`select set_config('statement_timeout', least(coalesce(nullif(setting::int, 0), ${ATTENDANCE_WAIT_MS}), ${ATTENDANCE_WAIT_MS})::text, true)
      from pg_catalog.pg_settings where name = 'statement_timeout'`);
    const { overtimeOnDatesTx } = await import('../packs/attendance/service');
    const attendance = await overtimeOnDatesTx(tx, ctx, { employmentId: p.employmentId, dates });
    return dates.map((workedDate): CreditDateView => {
      const day = attendance.get(workedDate);
      return day
        ? { workedDate, read: true, clockIn: day.clockIn, clockOut: day.clockOut, overtime: day.overtime, overtimeClaimed: day.claimedForPay }
        : { workedDate, read: false };
    });
  });
}
