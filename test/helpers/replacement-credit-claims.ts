/**
 * 29246f3d Point 2 — an employee's Replacement Credit request takes its times from attendance, so a test that sends one
 * records the hours first, through the ordinary check-in and check-out.
 */
import { and, eq } from 'drizzle-orm';
import * as schema from '../../db/schema';
import type { SessionContext } from '../../db/client';
import { checkIn, checkOut } from '../../core/attendance';
import { owner } from '../harness';

export type WorkedLine = { workedDate: string; days?: number; fromTime?: string; toTime?: string; claimStart?: string; claimEnd?: string };

/** The clocks that earn what a line declares: its own window, or 8 hours for a day and 4 for half of one. */
export function clocksFor(line: WorkedLine): { in: string; out: string } {
  return {
    in: line.fromTime ?? line.claimStart ?? '08:00',
    out: line.toTime ?? line.claimEnd ?? (line.days === 0.5 ? '12:00' : '16:00'),
  };
}

/** `admin` records them; a date that already has an attendance row is left as the test wrote it. */
export async function recordWorkedHours(admin: SessionContext, employmentId: string, lines: readonly WorkedLine[]) {
  for (const line of lines) {
    const [row] = await owner.db.select({ id: schema.attendance.id }).from(schema.attendance)
      .where(and(eq(schema.attendance.employmentId, employmentId), eq(schema.attendance.attendanceDate, line.workedDate))).limit(1);
    if (row) continue;
    const clocks = clocksFor(line);
    await checkIn(admin, { employmentId, date: line.workedDate, time: `${clocks.in.slice(0, 5)}:00` });
    await checkOut(admin, { employmentId, date: line.workedDate, time: `${clocks.out.slice(0, 5)}:00` });
  }
}

/** What an approved attendance correction leaves behind: the date's clocks changed (or cleared) in place. */
export async function correctClocks(employmentId: string, workedDate: string, clocks: { in?: string | null; out?: string | null }) {
  const changed = await owner.db.update(schema.attendance)
    .set({ ...('in' in clocks ? { checkInAt: clocks.in } : {}), ...('out' in clocks ? { checkOutAt: clocks.out } : {}) })
    .where(and(eq(schema.attendance.employmentId, employmentId), eq(schema.attendance.attendanceDate, workedDate)))
    .returning({ id: schema.attendance.id });
  if (changed.length !== 1) throw new Error(`No attendance to correct on ${workedDate}`);
}

export type TypedLine = {
  workedDate: string;
  sourceType: 'non_working_day' | 'extended_hours';
  workedDayKind: 'workday' | 'rest_day' | 'off_day' | 'holiday';
  /** Absent on a request older still, which declared a number of days and no times. */
  fromTime?: string;
  toTime?: string;
  days: number;
  minutes: number;
  shiftEnd?: string | null;
  actualClockOut?: string | null;
};

/**
 * A pending request exactly as it was written BEFORE Point 2: the times are the ones the employee typed, the submitted
 * event has its seven keys, and nothing says the times came from attendance.
 */
export async function insertRequestSentBeforeAttendanceTimes(p: {
  tenantId: string;
  employmentId: string;
  submittedOn: string;
  firstScheduleConsent?: boolean;
  lines: TypedLine[];
}): Promise<string> {
  const totalDays = p.lines.reduce((sum, line) => sum + line.days, 0);
  const totalHours = Math.round((p.lines.reduce((sum, line) => sum + line.minutes, 0) / 60) * 100) / 100;
  return owner.db.transaction(async (tx) => {
    const [header] = await tx.insert(schema.replacementLeaveRequest).values({
      tenantId: p.tenantId, employmentId: p.employmentId, unit: 'day', totalDays: totalDays.toFixed(2), totalHours: totalHours.toFixed(2),
      reason: 'Sent before the change', submittedOn: p.submittedOn, status: 'pending', firstScheduleConsent: p.firstScheduleConsent ?? null,
    }).returning({ id: schema.replacementLeaveRequest.id });
    await tx.insert(schema.replacementLeaveRequestDate).values(p.lines.map((line) => ({
      tenantId: p.tenantId, requestId: header.id, subjectEmploymentId: p.employmentId, workedDate: line.workedDate,
      days: line.days.toFixed(2), hours: (line.minutes / 60).toFixed(2), fromTime: line.fromTime ?? null, toTime: line.toTime ?? null,
      sourceType: line.sourceType, workedDayKind: line.workedDayKind, shiftEnd: line.shiftEnd ?? null,
      actualClockOut: line.actualClockOut ?? null, eligibleMinutes: line.fromTime ? line.minutes : null,
    })));
    await tx.insert(schema.domainEvent).values({
      tenantId: p.tenantId, aggregateType: 'replacement-leave-request', aggregateId: header.id,
      eventType: 'replacement-leave-request.submitted', actorType: 'user', subjectEmploymentId: p.employmentId,
      payload: {
        unit: 'day', totalDays, totalHours, dates: p.lines.map((line) => line.workedDate), submittedOn: p.submittedOn, nonWorkingDayDates: [],
        extendedHoursDates: p.lines.filter((line) => line.sourceType === 'extended_hours')
          .map((line) => ({ workedDate: line.workedDate, eligibleMinutes: line.minutes, days: line.days })),
      },
    });
    return header.id;
  });
}
