/**
 * Board 9f7e15ef, stage 2 — one overtime application for several dates (docs/adr/2026-12-23-overtime-application-several-dates.md).
 *
 * Every date is, and stays, an ordinary overtime request of its own: this file decides nothing about a date that the single
 * request does not decide. It adds the table before Submit, the all-or-nothing Submit, and withdrawing what is left of an
 * application.
 *
 * ONE EVALUATOR. `applicationRowsTx` reads the facts of the range and lib/overtime-application.ts gives each date its answer.
 * The preview runs it in a read-only snapshot, with no lock. Submit runs the same function again after it holds the employee's
 * keys, and only then writes. What the person saw comes back with each date (`seen`) and can only make Submit refuse.
 *
 * WHO. The employee for themselves, or a person who may request on behalf (core/attendance-on-behalf.ts). Both are proved here
 * again on every call; the screen and the action do not decide it.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../db/client';
import { attendanceCorrection, employment } from '../../db/schema';
import {
  AttendanceCorrectionPendingError,
  cancelPlannedOvertime,
  lockOvertimeDatesTx,
  newScheduleMemo,
  otPlanCalendarRangeTx,
  overtimeDateStandingsTx,
  OvertimeAlreadyCountedError,
  OvertimePlanAlreadyApprovedError,
  OvertimePlanWithdrawNotAllowedError,
  submitOvertimeDatesTx,
  withOvertimeDatesWrite,
  type ScheduleMemo,
} from '../../core/attendance';
import { AttendanceClosedError, closedAttendanceDatesTx, isAttendanceClosedRefusal } from '../../core/attendance-close-guard';
import { AttendanceOnBehalfError, attendanceOnBehalfSubjectTx } from '../../core/attendance-on-behalf';
import { ClaimOverlapError } from '../../core/credit-ot-overlap';
import { withAttendanceTenant } from '../../core/module-gate';
import { OvertimeBackdateNotAllowedError } from '../../lib/overtime-backdate';
import { OvertimeClaimNotAllowedError, overtimePayRefusal, type OvertimeClaim } from '../../lib/overtime-claim';
import { plannedOvertimeMinutes } from '../../lib/overtime-duration';
import {
  overtimeApplicationDates,
  overtimeDateCheck,
  overtimeDateSeen,
  overtimeDateSelectable,
  positionedOvertime,
  type OvertimeApplicationDateInput,
  type OvertimeApplicationRow,
} from '../../lib/overtime-application';
import { addDaysIso } from '../../lib/roster-month';
import { closedOvertimeDatesTx } from '../payroll/service';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export type OvertimeApplicationSubject = {
  employmentId: string;
  /** Someone else files it for the employee (Request On Behalf). */
  onBehalf: boolean;
};
export type OvertimeApplicationInput = OvertimeApplicationSubject & {
  /** The range as chosen in the form. Every sent date lies inside it. */
  from: string;
  to: string;
  dates: readonly OvertimeApplicationDateInput[];
  reason: string;
  remark?: string | null;
  workflowFingerprint?: string;
  attachment?: { fileName: string; mimeType: string; content: Buffer } | null;
};
export type OvertimeApplicationResult =
  | { state: 'submitted'; applicationId: string; correctionIds: string[] }
  /** Nothing was saved. `changed` are the sent dates that no longer pass; `rows` is the whole range as it stands now. */
  | { state: 'refused'; changed: string[]; rows: OvertimeApplicationRow[] };

/** The table for a range of 1 to 14 dates; null when the range is not one, or the employee is not the caller's to apply for. */
export function overtimeApplicationPreview(ctx: SessionContext, p: OvertimeApplicationSubject & { from: string; to: string }): Promise<OvertimeApplicationRow[] | null> {
  const dates = overtimeApplicationDates(p.from, p.to);
  if (!dates) return Promise.resolve(null);
  return withAttendanceTenant(ctx, async (tx) => (await mayApplyTx(tx, ctx, p)) ? (await applicationRowsTx(tx, ctx, p.employmentId, dates)).rows : null, { readOnlySnapshot: true });
}

/** Saves every sent date, or none of them. */
export async function submitOvertimeApplication(ctx: SessionContext, input: OvertimeApplicationInput): Promise<OvertimeApplicationResult> {
  const p = { ...input, dates: input.dates.map((row) => ({ ...row })) };
  const range = overtimeApplicationDates(p.from, p.to);
  if (!range || p.dates.length === 0 || p.dates.some((row, i) => !range.includes(row.date) || (i > 0 && row.date <= p.dates[i - 1].date)
    || plannedOvertimeMinutes(row.start, row.end) === null)) throw new Error('Choose the dates again.');
  try {
    return await withOvertimeDatesWrite(ctx, async (tx): Promise<OvertimeApplicationResult> => {
      if (!await mayApplyTx(tx, ctx, p)) throw new AttendanceOnBehalfError('notAllowed');
      await lockOvertimeDatesTx(tx, ctx, { employmentId: p.employmentId, dates: p.dates.map((row) => row.date) });
      const schedules = await newScheduleMemo(tx, { employmentIds: [p.employmentId], from: p.from, to: addDaysIso(p.to, 1) });
      const { rows, claims } = await applicationRowsTx(tx, ctx, p.employmentId, range, schedules);
      const changed = changedDates(rows, p.dates);
      if (changed.length > 0) return { state: 'refused', changed, rows };
      // The database stamps who sent it on every row of this transaction (trigger attendance_correction_submitter_guard).
      if (p.onBehalf) await onBehalfSubmissionTx(tx, `${p.employmentId}:${ctx.userId}`);
      const saved = await submitOvertimeDatesTx(tx, ctx, { ...p, schedules, claims });
      if (p.onBehalf) await onBehalfSubmissionTx(tx, '');
      return { state: 'submitted', ...saved };
    });
  } catch (error) {
    if (!isDateRefusal(error)) throw error;
    // The owner of a single request, or the database, refused one of the dates and everything was rolled back. The table says
    // which one; when it cannot, the refusal's own sentence is the answer.
    const rows = await overtimeApplicationPreview(ctx, p), changed = rows ? changedDates(rows, p.dates) : [];
    if (!rows || changed.length === 0) throw error;
    return { state: 'refused', changed, rows };
  }
}

/**
 * Withdraws every date of one application that can still be withdrawn, each through the owner of a single withdrawal and in a
 * transaction of its own. A date that was decided against, worked or counted keeps its state and is counted in `kept`.
 */
export async function withdrawOvertimeApplication(ctx: SessionContext, p: { applicationId: string; today?: string }): Promise<{ withdrawn: number; kept: number }> {
  const { applicationId, today } = p, personId = ctx.personId;
  if (!personId || !UUID.test(applicationId)) throw new OvertimePlanWithdrawNotAllowedError('overtime application not found (or not visible)');
  const rows = await withAttendanceTenant(ctx, (tx) => tx.select({ id: attendanceCorrection.id })
    .from(attendanceCorrection)
    .innerJoin(employment, and(eq(employment.id, attendanceCorrection.employmentId), eq(employment.personId, personId)))
    .where(and(eq(attendanceCorrection.overtimeApplicationId, applicationId), inArray(attendanceCorrection.status, ['pending', 'approved'])))
    .orderBy(asc(attendanceCorrection.attendanceDate), asc(attendanceCorrection.id)), { readOnlySnapshot: true });
  let withdrawn = 0, kept = 0, closed: AttendanceClosedError | null = null;
  for (const { id } of rows) {
    try {
      await cancelPlannedOvertime(ctx, { correctionId: id, today });
      withdrawn++;
    } catch (error) {
      // 77cc26d7 — a date whose attendance is closed keeps its request; the others are withdrawn.
      if (error instanceof AttendanceClosedError) closed = error;
      else if (!(error instanceof OvertimePlanWithdrawNotAllowedError)) throw error;
      kept++;
    }
  }
  if (withdrawn === 0 && closed) throw closed;
  if (withdrawn === 0) throw new OvertimePlanWithdrawNotAllowedError('No date of this application can be withdrawn any more.');
  return { withdrawn, kept };
}

/** The caller's own employment, or one they may request on behalf of right now. */
async function mayApplyTx(tx: Tx, ctx: SessionContext, p: OvertimeApplicationSubject): Promise<boolean> {
  if (!ctx.userId || !ctx.personId || !UUID.test(p.employmentId)) return false;
  if (p.onBehalf) return (await attendanceOnBehalfSubjectTx(tx, ctx, 'request', p.employmentId)) !== null;
  const [own] = await tx.select({ id: employment.id }).from(employment).where(and(
    eq(employment.id, p.employmentId), eq(employment.tenantId, ctx.tenantId), eq(employment.personId, ctx.personId),
    sql`app.principal_snapshot_current() and app.is_self_person(${employment.personId})`)).limit(1);
  return !!own;
}
/** The setting core/attendance-on-behalf.ts uses for a single request; it ends with the transaction. */
const onBehalfSubmissionTx = (tx: Tx, value: string) => tx.execute(sql`select set_config('app.attendance_on_behalf_submission',${value},true)`);

const isDateRefusal = (error: unknown) => error instanceof AttendanceCorrectionPendingError || error instanceof OvertimePlanAlreadyApprovedError
  || error instanceof OvertimeAlreadyCountedError || error instanceof OvertimeBackdateNotAllowedError || error instanceof ClaimOverlapError
  || error instanceof OvertimeClaimNotAllowedError || isAttendanceClosedRefusal(error);

/** The sent dates that may not be applied for any more, or whose day is another one than the person saw. */
function changedDates(rows: readonly OvertimeApplicationRow[], sent: readonly OvertimeApplicationDateInput[]): string[] {
  const now = new Map(rows.map((row) => [row.date, row])), oneDate = rows.length === 1;
  return sent.filter(({ date, seen }) => {
    const row = now.get(date);
    return !row || row.seen !== seen || !overtimeDateSelectable(row, oneDate);
  }).map(({ date }) => date);
}

/** The evaluator. A fixed number of statements for 1 to 14 dates; the day after the range is read for the overlap warning. */
async function applicationRowsTx(tx: Tx, ctx: SessionContext, employmentId: string, dates: readonly string[], schedules?: ScheduleMemo): Promise<{
  rows: OvertimeApplicationRow[];
  /** What each date may be claimed as (OT Claimable Condition). Recorded on Submit and never shown: the rows say only yes or no. */
  claims: ReadonlyMap<string, OvertimeClaim>;
}> {
  const from = dates[0], after = addDaysIso(dates[dates.length - 1], 1), all = [...dates, after];
  const [calendar, standings, closed, attendanceClosed] = await Promise.all([
    otPlanCalendarRangeTx(tx, employmentId, from, after),
    overtimeDateStandingsTx(tx, ctx, { employmentId, dates: all, claimDates: dates, schedules }),
    closedOvertimeDatesTx(tx, employmentId, dates),
    closedAttendanceDatesTx(tx, employmentId, dates),
  ]);
  const days = new Map(calendar.map((day) => [day.date, day]));
  const shiftOf = (date: string) => ({ start: days.get(date)?.scheduleStart ?? null, end: days.get(date)?.scheduleEnd ?? null });
  const claims = new Map(dates.flatMap((date) => { const claim = standings.get(date)?.claim; return claim ? [[date, claim] as const] : []; }));
  const rows = dates.map((date, i) => {
    const next = all[i + 1], day = days.get(date), standing = standings.get(date)!;
    const following = days.get(next), followingStanding = standings.get(next)!;
    const kind = standing.employed ? (day?.kind ?? null) : null;
    const planStarts = followingStanding.plans.flatMap((plan) => {
      const at = plan.start && plan.end ? positionedOvertime({ start: plan.start, end: plan.end }, shiftOf(next)) : null;
      return at ? [at.from + 1440] : [];
    });
    const row = {
      date, kind, ...(kind && day?.dayUse ? { dayUse: day.dayUse } : {}),
      shiftCode: day?.shiftCode ?? null, shiftName: day?.shiftName ?? null, shiftStart: day?.scheduleStart ?? null, shiftEnd: day?.scheduleEnd ?? null,
      onLeave: standing.onLeave,
      check: overtimeDateCheck({ ...standing, kind, tooLate: standing.tooLate !== null, claim: standing.claim && overtimePayRefusal(standing.claim),
        attendanceClosed: attendanceClosed.includes(date) }),
      existing: standing.plans[0] ?? null,
      backdate: standing.tooLate,
      payrollClosed: closed.has(date),
      nextShiftStart: following?.kind === 'workday' && following.scheduleStart && !followingStanding.onLeave ? minutesOf(following.scheduleStart) + 1440 : null,
      nextPlanStart: planStarts.length > 0 ? Math.min(...planStarts) : null,
    };
    return { ...row, seen: overtimeDateSeen(row) };
  });
  return { rows, claims };
}
