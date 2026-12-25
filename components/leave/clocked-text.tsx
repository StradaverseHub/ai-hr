'use client';
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { clockTimeText, dayRowTimes } from '@/lib/clock-records';
import { DAY_DASH } from '@/lib/day-format';
import { enteredTimes, type AttendanceConcern } from '@/lib/leave-credit-grant';

export const strong = (chunks: ReactNode) => <strong className="font-semibold tabular-nums">{chunks}</strong>;

/**
 * 3f49a779 · the day's first clock-in and last clock-out, or what is missing or does not fit. Said once, for the line under a date
 * on Add Replacement Credit and for that date in View Attendance Records.
 */
export function ClockedText({
  concern,
  clocked,
  entered,
  shiftEnd,
}: {
  concern: AttendanceConcern | null;
  clocked: { clockIn: string | null; clockOut: string | null } | null;
  entered: { start: string; end: string };
  shiftEnd: string | null;
}) {
  const t = useTranslations('admin.leaveCredit');
  const times = dayRowTimes(clocked?.clockIn ?? null, clocked?.clockOut ?? null);
  const nextDay = (time: string) => t('page.nextDay', { time });
  const clockIn = clockTimeText(times.clockIn, nextDay) ?? DAY_DASH;
  const clockOut = clockTimeText(times.clockOut, nextDay) ?? DAY_DASH;
  const end = clockTimeText(enteredTimes(entered).clockOut, nextDay) ?? DAY_DASH;
  if (concern) return <span data-testid="leave-credit-attendance-alert">{t.rich(`page.${concern}`, { clockIn, clockOut, end, b: strong })}</span>;
  return (
    <span data-testid="leave-credit-recorded-times">
      {t.rich('page.attendance', { clockIn, clockOut, b: strong })}
      {shiftEnd && <> {t.rich('page.shiftEnds', { time: shiftEnd.slice(0, 5), b: strong })}</>}
    </span>
  );
}
