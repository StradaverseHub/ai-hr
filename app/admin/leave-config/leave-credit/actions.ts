'use server';

/**
 * 3fb1a611 (r299) · Leave Config › Leave Credit — the actions this screen owns.
 *
 * Kept beside the page rather than in app/admin/actions.ts because two of them MOVE MONEY and the reasoning
 * belongs next to them: adding a credit takes that worked day's overtime out of payroll
 * (core/payroll.ts EXCLUDE_TOIL_BANKED_DAYS, both reads, unconditional) and reversing one puts it back. The
 * figure each moved is carried back to the page so the banner SAYS it.
 *
 * NOTHING IS DECIDED HERE. The services enforce the whole rule set — admin-only, the `toil` entitlement (for
 * adding), the rest/off/holiday day gate, the double-credit guard, the First Schedule floor, the expiry rule
 * and the unused/unexpired rule for reversal. `requireAdmin` is this surface's own guard, not the authority:
 * a server action is one POST away from being called directly.
 *
 * The policy (Leave › Settings › Replacement Credit Configuration) has its own actions in ./rules/actions.ts, and the two
 * settlement sweeps still post `runToilExpiryAction` / `closeReplacementLeaveYearAction` in app/admin/actions.ts; their
 * return addresses were repointed at this page in the same commit.
 */

import type {LeaveCreditDayFactsUnavailable} from '@/lib/leave-credit-day-facts-result';
import { publicErrorMessage } from '@/lib/public-error';
import { leaveLockRefusal } from '../leave-busy-text';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/authz';
import { ModuleNotEnabledError } from '@/core/entitlements';
import { pgSqlState } from '@/lib/db-error';
import {
  REPLACEMENT_CREDIT_HREF as PAGE,
  shownDaysFrom,
  type AttendanceRecordsView,
  type CreditDateView,
  type DeclaredCreditRowInput,
  type LeaveCreditGrantAnswer,
  type LeaveCreditGrantDayView,
} from '@/lib/leave-credit-grant';
import { isUuid } from '@/lib/audit-fields';
import { isCalendarDate } from '@/lib/calendar-date';
import {
  isLeaveCreditMovement,
  type CreditEmployee,
  type CreditHistoryQuestion,
  type LeaveCreditHistoryLine,
  type NumberedPage,
  type ScreenAnswer,
} from '@/lib/leave-credit-movements';
import { datesReversed } from '@/lib/replacement-credit-list';
import {
  grantDeclaredLeaveCredits,
  grantLeaveCreditRows,
  leaveCreditDates,
  leaveCreditDayFactsUnavailable,
  isLeaveCreditDayType,
  replacementCreditDetails,
  leaveCreditGrantContext,
  leaveCreditAttendanceRecords,
  leaveCreditGrantDay,
  leaveCreditGrantDayFacts,
  leaveCreditGrantClaimReview,
  listLeaveCreditMovements,
  searchCreditEmployees,
  LeaveCreditShownDaysChangedError,
  replacementCreditDaysFrom,
  reverseLeaveCredit,
  type DeclaredLeaveCreditsResult,
  type GrantLeaveCreditRowInput,
  type LeaveCreditGrantContext,
  type ReplacementCreditDetails,
} from '@/packs/leave/service';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { replacementCreditCompanies } from './scope';

const str = (v: FormDataEntryValue | null) => String(v ?? '').trim();

/**
 * r406 952129bb — `previewLeaveCreditAction` and `grantLeaveCreditAction` STOOD HERE: the one-date, typed-days
 * Add form (components/leave/leave-credit-add-dialog.tsx, deleted with them). The kernel functions they called
 * (`previewLeaveCredit`, `grantLeaveCredit`) stay: the suite drives them directly.
 *
 * 3f49a779 — the actions below feed HR's page, `./new`. A date is read in two parts: `readReplacementCreditDayAction` (day type and
 * shift, without attendance), which the row cannot do without, and `leaveCreditGrantDayFactsAction` (attendance and recorded
 * overtime) with the claim review, which it can: a REJECTED call there means "could not be loaded" and stops nothing on the
 * page. So a refusal must be RETURNED, never thrown: `refusedRead` below. The save decides again on its own reads.
 */

/** A read that was refused rather than one that failed: the known overtime refusals, the module being off, no permission. */
function refusedRead(error: unknown): LeaveCreditDayFactsUnavailable | null {
  const refusal = leaveCreditDayFactsUnavailable(error);
  if (refusal) return refusal;
  return error instanceof ModuleNotEnabledError || pgSqlState(error) === '42501' ? { state: 'unavailable', reason: 'unavailable' } : null;
}

/** After HR picks the employee: that employee's company tiers, switches and statutory floor. Best-effort. */
export async function leaveCreditGrantContextAction(employmentId: string): Promise<LeaveCreditGrantContext | null> {
  const s = await requireAdmin();
  if (!employmentId) return null;
  try {
    return await leaveCreditGrantContext(s, { employmentId, today: todayInKualaLumpur() });
  } catch {
    return null;
  }
}

/**
 * One date's facts for the PICKED employee — the employee form's own view, plus the overtime already recorded
 * (⚠️ MONEY: a credit stops it being paid) and whether the date already holds a credit. Listed field by field:
 * this is the server→client boundary (test/server-client-boundary.test.ts). Rejects rather than returning
 * null on an unexpected server failure, so retry remains available. Canonical business refusals return
 * the same finite unavailable variant as the employee action; no private error message crosses.
 */
export async function leaveCreditGrantClaimReviewAction(workedDate:string,claimStart:string,claimEnd:string,employmentId?:string) {
  const session=await requireAdmin();
  if(!employmentId)return {basis:'unavailable' as const,reason:'unavailable' as const};
  try{return await leaveCreditGrantClaimReview(session,{employmentId,workedDate,claimStart,claimEnd});}
  catch(error){const refusal=refusedRead(error);if(refusal)return {basis:'unavailable' as const,reason:refusal.reason};throw error;}
}

/** One date's day type and shift, whether it already holds a credit, and the approved overtime plan. No attendance is read. */
export async function readReplacementCreditDayAction(workedDate: string, employmentId: string): Promise<LeaveCreditGrantDayView> {
  const s = await requireAdmin();
  const day = await leaveCreditGrantDay(s, { employmentId: String(employmentId ?? ''), workedDate: String(workedDate ?? '') });
  return {
    kind: day.kind,
    scheduleName: day.scheduleName,
    shiftCode: day.shiftCode,
    shiftName: day.shiftName,
    shiftStart: day.shiftStart,
    shiftEnd: day.shiftEnd,
    approvedOtPlan: day.approvedOtPlan,
    alreadyCredited: day.alreadyCredited,
  };
}

/** View Attendance Records: one day's clock records, read when HR opens that date. A failed read is a rejected call. */
export async function readReplacementCreditAttendanceAction(workedDate: string, employmentId: string): Promise<AttendanceRecordsView> {
  const s = await requireAdmin();
  const day = await leaveCreditAttendanceRecords(s, { employmentId: String(employmentId ?? ''), workedDate: String(workedDate ?? '') });
  return {
    employee: { name: day.employee.name, code: day.employee.code, companyName: day.employee.companyName },
    recordPresent: day.recordPresent,
    clockIn: day.clockIn,
    clockOut: day.clockOut,
    records: day.records.map((record) => ({ at: record.at, direction: record.direction, place: record.place, nextDay: record.nextDay })),
    kind: day.schedule.kind,
    shiftCode: day.schedule.shiftCode,
    shiftName: day.schedule.shiftName,
    shiftStart: day.schedule.shiftStart,
    shiftEnd: day.schedule.shiftEnd,
    approvedOtPlan: day.approvedOtPlan,
  };
}

/**
 * 08baa4ba — what attendance holds for the dates of the form, all of them in one question: the figures and notes beside the days HR
 * enters. A date that could not be read says so (`read: false`), and a rejected call means none could; neither stops HR.
 */
export async function readReplacementCreditDatesAction(dates: string[], employmentId: string): Promise<CreditDateView[]> {
  const s = await requireAdmin();
  const asked = Array.isArray(dates) ? dates.map(String) : [];
  const views = await leaveCreditDates(s, { employmentId: String(employmentId ?? ''), dates: asked });
  return views.map((day) =>
    day.read
      ? { workedDate: day.workedDate, read: true, clockIn: day.clockIn, clockOut: day.clockOut, overtime: day.overtime, overtimeClaimed: day.overtimeClaimed }
      : { workedDate: day.workedDate, read: false },
  );
}

export async function leaveCreditGrantDayFactsAction(workedDate: string, employmentId?: string) {
  const s = await requireAdmin();
  if (!employmentId || !/^\d{4}-\d{2}-\d{2}$/.test(workedDate)) return null;
  let day:Awaited<ReturnType<typeof leaveCreditGrantDayFacts>>;
  try{day=await leaveCreditGrantDayFacts(s, { employmentId, workedDate });}
  catch(error){const refusal=refusedRead(error);if(refusal)return refusal;throw error;}
  return {
    kind: day.kind,
    scheduleName: day.scheduleName,
    shiftCode: day.shiftCode,
    shiftName: day.shiftName,
    attendanceRecordPresent: day.attendanceRecordPresent,
    shiftStart: day.shiftStart,
    shiftEnd: day.shiftEnd,
    actualClockIn: day.actualClockIn,
    actualClockOut: day.actualClockOut,
    measuredExtendedMinutes: day.measuredExtendedMinutes,
    approvedOtPlan: day.approvedOtPlan,
    overtimeMinutes: day.overtimeMinutes,
    alreadyCredited: day.alreadyCredited,
  };
}

/**
 * Add credit — the rows of HR's page, granted DIRECTLY (`grantLeaveCreditRows`). The five row lists are zipped BY
 * INDEX, exactly as `submitLeaveCreditRequestAction` does, for that action's reason: the page posts them from
 * hidden inputs present on every row. The consent is read as the checkbox's default value, `'on'`.
 *
 * 3f49a779 — it ANSWERS instead of redirecting, so a refusal keeps HR on the page with everything typed, and the page opens
 * the list by itself after a save. `shownDays` is the credit the page showed: the service compares it and never credits it.
 *
 * 08baa4ba — where HR enters the days themselves, the rows carry those instead of times. Which of the two is never the request's to say:
 * rows of the other kind come from a page that was open while this was switched, and nothing they hold is read.
 */
export async function grantLeaveCreditRowsAction(formData: FormData): Promise<LeaveCreditGrantAnswer> {
  const s = await requireAdmin();
  const daysByHr = replacementCreditDaysFrom(s) === 'hr';
  if ((daysByHr ? ['claimStart', 'claimEnd', 'shownDays'] : ['creditedDays']).some((field) => formData.has(field)))
    return { error: (await getTranslations('admin.leaveCredit'))('page.formChanged') };
  if (daysByHr) return addEnteredDays(s, formData);
  const dates = formData.getAll('workedDate').map(String);
  const dayTypes = formData.getAll('dayType').map(String);
  const starts = formData.getAll('claimStart').map(String);
  const ends = formData.getAll('claimEnd').map(String);
  const shown = formData.getAll('shownDays');
  const rows: GrantLeaveCreditRowInput[] = dates
    .map((workedDate, i) => {
      const raw = (dayTypes[i] ?? '').trim();
      return {
        workedDate: workedDate.trim(),
        dayType: (isLeaveCreditDayType(raw) ? raw : '') as GrantLeaveCreditRowInput['dayType'],
        claimStart: (starts[i] ?? '').trim() || undefined,
        claimEnd: (ends[i] ?? '').trim() || undefined,
        shownDays: shownDaysFrom(shown[i]),
      };
    })
    .filter((r) => r.workedDate !== '');
  let granted: Awaited<ReturnType<typeof grantLeaveCreditRows>>;
  try {
    granted = await grantLeaveCreditRows(s, {
      employmentId: str(formData.get('employmentId')),
      rows,
      reason: str(formData.get('reason')),
      firstScheduleConsent: str(formData.get('firstScheduleConsent')) === 'on',
      today: todayInKualaLumpur(),
    });
  } catch (e) {
    if (e instanceof LeaveCreditShownDaysChangedError)
      return { figures: e.figures.map((f) => ({ workedDate: f.workedDate, claimStart: f.claimStart, claimEnd: f.claimEnd, minutes: f.minutes, days: f.days })) };
    return { error: publicErrorMessage(await leaveLockRefusal(e)) };
  }
  return { navigate: listAfterAdding(granted) };
}

/** Each row is a date, its day type and the days as HR typed them. They go to the service as they came, which takes or refuses them. */
async function addEnteredDays(s: Awaited<ReturnType<typeof requireAdmin>>, formData: FormData): Promise<LeaveCreditGrantAnswer> {
  const [dates, dayTypes, days] = ['workedDate', 'dayType', 'creditedDays'].map((name) => formData.getAll(name).map((value) => String(value).trim()));
  const rows = Array.from({ length: Math.max(dates.length, days.length) }, (_, i): DeclaredCreditRowInput => {
    const dayType = dayTypes[i];
    return { workedDate: dates[i] ?? '', dayType: isLeaveCreditDayType(dayType) ? dayType : '', creditedDays: days[i] ?? '' };
  }).filter((row) => row.workedDate !== '' || row.creditedDays !== '');
  try {
    return {
      navigate: listAfterAdding(
        await grantDeclaredLeaveCredits(s, {
          employmentId: str(formData.get('employmentId')),
          rows,
          reason: str(formData.get('reason')),
          firstScheduleConsent: str(formData.get('firstScheduleConsent')) === 'on',
          today: todayInKualaLumpur(),
        }),
      ),
    };
  } catch (e) {
    return { error: publicErrorMessage(await leaveLockRefusal(e)) };
  }
}

/** The list, with what was added in its address for the banner. */
function listAfterAdding(granted: DeclaredLeaveCreditsResult): string {
  const q = new URLSearchParams({ granted: String(granted.totalDays) });
  if (granted.overtimeSuppressedMinutes > 0) {
    // ⚠️ MONEY, carried to the banner: every date whose overtime this grant suppressed, and the total.
    q.set('otDate', granted.overtimeDates.join(','));
    q.set('otMinutes', String(granted.overtimeSuppressedMinutes));
  }
  // The dates whose attendance could not be read: nobody knows what overtime they hold, and the banner says so.
  if (granted.attendanceUncheckedDates.length > 0) q.set('unchecked', granted.attendanceUncheckedDates.join(','));
  return `${PAGE}?${q.toString()}`;
}

/** cc6006e7 — one credit's details panel: its counted hours, the rule used, where it came from and the approver's remarks.
 *  A credit that does not exist and one outside the administrator's companies are answered alike. */
export async function readReplacementCreditDetailsAction(input: {
  accrualId: string;
}): Promise<{ ok: true; value: ReplacementCreditDetails } | { ok: false; error: string }> {
  const s = await requireAdmin();
  try {
    const value = await replacementCreditDetails(s, { accrualId: String(input?.accrualId ?? '') });
    if (value) return { ok: true, value };
    const t = await getTranslations('admin.leaveCredit.details');
    return { ok: false, error: t('notFound') };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}

/** 939767d3 — the Employee filter of the list and of Audit History: a few employees of the administrator's companies, by name or ID. */
export async function searchReplacementCreditEmployeesAction(search: string): Promise<ScreenAnswer<{ rows: CreditEmployee[]; more: boolean }>> {
  const s = await requireAdmin();
  const text = typeof search === 'string' ? search.trim() : '';
  if (text === '') return { ok: true, value: { rows: [], more: false } };
  try {
    const { rows, more } = await searchCreditEmployees(s, { companyIds: await replacementCreditCompanies(s), search: text });
    return { ok: true, value: { rows: rows.map((e) => ({ id: e.id, name: e.name, employeeCode: e.employeeCode })), more } };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}

/**
 * 939767d3 — one page of Audit History. READ ONLY. Everything posted is checked again here: a filter that is no employee id, no
 * movement or no date is refused, never widened to "no filter", and an employee of another company is answered as one who does
 * not exist. Listed field by field: this is the server→client boundary.
 */
export async function readReplacementCreditHistoryAction(asked: CreditHistoryQuestion): Promise<ScreenAnswer<NumberedPage<LeaveCreditHistoryLine>>> {
  const s = await requireAdmin();
  const { employee, movement, from, to, page } = asked ?? {};
  const date = (value: unknown) => value === '' || (typeof value === 'string' && isCalendarDate(value));
  if (!((employee === '' || isUuid(employee)) && (movement === '' || isLeaveCreditMovement(movement)) && date(from) && date(to) && Number.isSafeInteger(page) && page > 0))
    return { ok: false, error: '' };
  if (datesReversed(from, to)) return { ok: false, error: (await getTranslations('admin.leaveCredit'))('audit.datesReversed') };
  try {
    const read = await listLeaveCreditMovements(s, {
      companyIds: await replacementCreditCompanies(s),
      employmentId: employee || undefined,
      movement: movement || undefined,
      from: from || undefined,
      to: to || undefined,
      page,
      today: todayInKualaLumpur(),
    });
    return {
      ok: true,
      value: {
        matched: read.matched,
        page: read.page,
        rows: read.rows.map((r) => ({
          ledgerEntryId: r.ledgerEntryId,
          employeeName: r.employeeName,
          employeeCode: r.employeeCode,
          effectiveOn: r.effectiveOn,
          recordedAt: r.recordedAt,
          movement: r.movement,
          workedDate: r.workedDate,
          workedDayKind: r.workedDayKind,
          balanceBefore: r.balanceBefore,
          days: r.days,
          balanceAfter: r.balanceAfter,
          expiresOn: r.expiresOn,
          reason: r.reason,
          actorName: r.actorName,
          actorIsSystem: r.actorIsSystem,
          status: r.status,
        })),
      },
    };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e) };
  }
}

/** Reverse one unused, unexpired credit. Nothing is deleted. */
export async function reverseLeaveCreditAction(formData: FormData) {
  const s = await requireAdmin();
  let out: Awaited<ReturnType<typeof reverseLeaveCredit>>;
  try {
    out = await reverseLeaveCredit(s, {
      accrualId: str(formData.get('accrualId')),
      reason: str(formData.get('reason')),
      today: todayInKualaLumpur(),
    });
  } catch (e) {
    redirect(`${PAGE}?error=${encodeURIComponent(publicErrorMessage(await leaveLockRefusal(e)))}`);
  }
  revalidatePath(PAGE);
  const q = new URLSearchParams({ reversed: String(out.daysReversed) });
  if (out.overtimeRestoredMinutes > 0) {
    q.set('otBackDate', out.workedDate);
    q.set('otBackMinutes', String(out.overtimeRestoredMinutes));
  }
  redirect(`${PAGE}?${q.toString()}`);
}
