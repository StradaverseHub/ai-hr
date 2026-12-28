'use client';
import { useTranslations } from 'next-intl';
import { Badge, tableDateCls } from '@/components/ui';
import { formatDmy } from '@/lib/date-display';
import { attendanceDeductionNotCounted, type AttendanceDeductionLine } from '@/lib/attendance-deduction';

/** 9f9e4adb — a line that payroll wrote from attendance, on Payroll Transaction Entry: where it came from, that it cannot be
 * changed here, and the dates and minutes behind it. */
export function AttendanceLineBadge() {
  const t = useTranslations('payroll.attendanceDeduction');
  return <Badge variant="success">{t('source')}</Badge>;
}

export function AttendanceLineNote({ className = '' }: { className?: string }) {
  const t = useTranslations('payroll.attendanceDeduction');
  return <p className={`text-xs text-muted-foreground ${className}`} data-attendance-line-note="">{t('readOnly')}</p>;
}

export function AttendanceLineDays({ line }: { line: AttendanceDeductionLine }) {
  const t = useTranslations('payroll.attendanceDeduction');
  const minutes = line.kind === 'late_early';
  const total = line.days.reduce((sum, day) => sum + day.counted, 0);
  const th = 'px-2 py-1.5 font-medium';
  const num = 'px-2 py-1.5 text-right tabular-nums';
  return (
    <section className="mt-4 space-y-2" data-attendance-line-days={line.kind}>
      <h4 className="text-sm font-semibold text-foreground">{t(minutes ? 'daysTitle' : 'absentDaysTitle')}</h4>
      <div className="max-h-80 overflow-auto rounded-md border border-border">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-muted text-left text-muted-foreground">
            <tr>
              <th className={th}>{t('date')}</th>
              {minutes && (
                <>
                  <th className={`${th} text-right`}>{t('lateIn')}</th>
                  <th className={`${th} text-right`}>{t('earlyOut')}</th>
                  <th className={th}>{t('notCounted')}</th>
                </>
              )}
              <th className={`${th} text-right`}>{t('counted')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {line.days.map((day) => (
              <tr key={day.date}>
                <td className={`px-2 py-1.5 ${tableDateCls}`}>{formatDmy(day.date)}</td>
                {minutes && (
                  <>
                    <td className={num}>{day.lateIn ?? 0}</td>
                    <td className={num}>{day.earlyOut ?? 0}</td>
                    <td className="px-2 py-1.5 text-muted-foreground">
                      {attendanceDeductionNotCounted(day).map((row) => (
                        <span key={row.reason} className="block">{t(`why.${row.reason}`, { n: row.minutes })}</span>
                      ))}
                    </td>
                  </>
                )}
                <td className={num}>{day.counted}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-border font-semibold text-foreground">
              <td className="px-2 py-1.5" colSpan={minutes ? 4 : 1}>{t(minutes ? 'totalMinutes' : 'totalDays')}</td>
              <td className={num}>{total}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
