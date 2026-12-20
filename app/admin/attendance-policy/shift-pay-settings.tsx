import { ActionButton } from '@/components/ui/action-button';
import { getTranslations } from 'next-intl/server';
import type { listShiftOtWindows, listShiftsForTenant } from '@/core/roster';
import { ShiftOtWindowFields, type OtWindowRow } from '@/components/shift-ot-window-fields';
import { Field, inputCls, btnPrimary } from '@/components/ui';
import { SectionCard } from '@/components/ui/section-card';
import { saveShiftPayAction } from '../attendance/shift-actions';

type Shift = Awaited<ReturnType<typeof listShiftsForTenant>>[number];
type OtWindow = Awaited<ReturnType<typeof listShiftOtWindows>>[number];
const text = (n: number | null) => (n == null ? '' : String(n));

/** "Overtime and pay for this shift", section 4 of the shift's own page since board a7d320fa (it was a list of every
 * shift on Attendance › Settings › Work Schedule & Overtime Rates). A form of its own, outside the shift form: each save
 * writes only its own fields (core/roster.ts saveShiftPay), so a basic shift edit still cannot clear a premium. */
export async function ShiftPaySettings({ shift, otWindows }: { shift: Pick<Shift, 'id' | 'differential'>; otWindows: OtWindow[] }) {
  const t = await getTranslations('admin.attendancePolicy'), tb = await getTranslations('boardSchedule');
  const rows: OtWindowRow[] = otWindows.map((w) => ({
    id: w.id, label: w.label ?? '', startTime: w.startTime.slice(0, 5), endTime: w.endTime.slice(0, 5), endNextDay: w.endNextDay,
    minMinutes: text(w.minMinutes), maxMinutes: text(w.maxMinutes),
    adjustAfterMinutes: text(w.adjustAfterMinutes), adjustDeltaMinutes: text(w.adjustDeltaMinutes),
  }));
  return (
    <SectionCard id="shift-pay" index={4} title={t('shiftOvertimePayLegend')} description={tb('payHint')} className="scroll-mt-6">
      {/* Keyed by what is stored: after a save the form starts again from the saved rows, so it never reads as unsaved. */}
      <form key={JSON.stringify([rows, shift.differential])} action={saveShiftPayAction} className="space-y-4">
        <input type="hidden" name="shiftId" value={shift.id} />
        <ShiftOtWindowFields defaultRows={rows} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('diffLabel')}>
            <select name="differentialKind" defaultValue={shift.differential?.kind ?? ''} className={inputCls}>
              <option value="">{t('diffNone')}</option>
              <option value="percent">{t('diffPercent')}</option>
              <option value="flat_hourly">{t('diffFlatHourly')}</option>
              <option value="flat_per_shift">{t('diffPerShift')}</option>
            </select>
          </Field>
          <Field label={t('diffValue')}>
            <input name="differentialValue" type="number" min="0" step="0.01" defaultValue={shift.differential?.value ?? ''} className={inputCls} />
          </Field>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="confirmClear" value="1" className="mt-1 accent-primary" />
          {tb('confirmClear')}
        </label>
        <ActionButton actionKind="saving" className={btnPrimary}>{t('saveShiftPay')}</ActionButton>
      </form>
    </SectionCard>
  );
}
