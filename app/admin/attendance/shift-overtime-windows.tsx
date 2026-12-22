import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { SectionCard } from '@/components/ui/section-card';
import type { ShiftWindowRow } from '@/core/shift-ot-window-retirement';
import { formatDmy } from '@/lib/date-display';
import { todayInKualaLumpur } from '@/lib/hr-date';

/** The page that checks and ends a shift's overtime windows (./[shiftId]/overtime-windows). */
export const shiftWindowsPath = (shiftId: string) => `/admin/attendance/${encodeURIComponent(shiftId)}/overtime-windows`;

/** Whether the windows apply, until when, or since when they no longer do. Every window of a shift has the same date. */
export async function ShiftWindowsState({ retiredFrom }: { retiredFrom: string | null }) {
  const t = await getTranslations('admin.shiftWindows');
  return (
    <p className="text-sm font-medium" data-shift-windows-state>
      {retiredFrom === null ? t('stateApplies') : retiredFrom > todayInKualaLumpur() ? t('stateEnds', { date: formatDmy(retiredFrom) }) : t('stateEnded', { date: formatDmy(retiredFrom) })}
    </p>
  );
}

/** A shift's overtime windows as they are stored (shift_ot_window), in grid order. Read-only: they are no longer edited. */
export async function ShiftWindowsTable({ windows }: { windows: ShiftWindowRow[] }) {
  const t = await getTranslations('admin.shiftWindows');
  const tp = await getTranslations('admin.attendancePolicy');
  const number = (value: number | null) => value ?? '—';
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-shift-windows>
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="py-1 pr-3 font-medium">{tp('otWindowSeq')}</th>
            <th scope="col" className="py-1 pr-3 font-medium">{tp('otWindowLabel')}</th>
            <th scope="col" className="py-1 pr-3 font-medium">{tp('otWindowStart')}</th>
            <th scope="col" className="py-1 pr-3 font-medium">{tp('otWindowEnd')}</th>
            <th scope="col" className="py-1 pr-3 text-right font-medium">{tp('otWindowMin')}</th>
            <th scope="col" className="py-1 pr-3 text-right font-medium">{tp('otWindowMax')}</th>
            <th scope="col" className="py-1 pr-3 text-right font-medium">{tp('otWindowAdjustAfter')}</th>
            <th scope="col" className="py-1 text-right font-medium">{tp('otWindowAdjustDelta')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border tabular-nums">
          {windows.map((row, index) => (
            <tr key={row.id}>
              <td className="py-1.5 pr-3 text-muted-foreground">{index + 1}</td>
              <td className="py-1.5 pr-3">{row.label ?? '—'}</td>
              <td className="py-1.5 pr-3">{row.startTime.slice(0, 5)}</td>
              <td className="py-1.5 pr-3">{row.endNextDay ? t('endNextDay', { time: row.endTime.slice(0, 5) }) : row.endTime.slice(0, 5)}</td>
              <td className="py-1.5 pr-3 text-right">{number(row.minMinutes)}</td>
              <td className="py-1.5 pr-3 text-right">{number(row.maxMinutes)}</td>
              <td className="py-1.5 pr-3 text-right">{number(row.adjustAfterMinutes)}</td>
              <td className="py-1.5 text-right">{number(row.adjustDeltaMinutes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Board cd72cebb — the shift page's last section, only on a shift that has overtime windows: they stay in view while they
 *  decide pay, and afterwards as history. */
export async function ShiftOvertimeWindows({ index, shiftId, windows }: { index: number; shiftId: string; windows: ShiftWindowRow[] }) {
  const t = await getTranslations('admin.shiftWindows'), retiredFrom = windows[0]?.retiredFrom ?? null;
  return (
    <SectionCard id="overtime-windows" index={index} title={t('title')} description={t('description')} className="scroll-mt-6" bodyClassName="space-y-4">
      <ShiftWindowsState retiredFrom={retiredFrom} />
      <ShiftWindowsTable windows={windows} />
      <Link href={shiftWindowsPath(shiftId)} className="inline-block text-sm text-primary hover:underline">{retiredFrom === null ? t('openCheck') : t('openHistory')}</Link>
    </SectionCard>
  );
}
