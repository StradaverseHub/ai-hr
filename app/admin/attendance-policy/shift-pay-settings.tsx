import { ActionButton } from '@/components/ui/action-button';
import { getTranslations } from 'next-intl/server';
import type { listShiftsForTenant } from '@/core/roster';
import { Field, inputCls, btnPrimary } from '@/components/ui';
import { SectionCard } from '@/components/ui/section-card';
import { saveShiftPayAction } from '../attendance/shift-actions';

type Shift = Awaited<ReturnType<typeof listShiftsForTenant>>[number];

/** "Shift premium (pay)", section 4 of the shift's own page (board cd72cebb; until then "Overtime and pay for this shift",
 * which also held the overtime windows, now read-only in ../attendance/shift-overtime-windows.tsx). Not an overtime rule:
 * payroll fills the Shift differential pay item from it. A form of its own, outside the shift form: each save writes only its
 * own field (core/roster.ts saveShiftPay), so a basic shift edit still cannot clear a premium. */
export async function ShiftPaySettings({ shift }: { shift: Pick<Shift, 'id' | 'differential'> }) {
  const t = await getTranslations('admin.attendancePolicy'), tb = await getTranslations('boardSchedule');
  return (
    <SectionCard id="shift-pay" index={4} title={t('shiftPremiumLegend')} description={tb('payHint')} className="scroll-mt-6">
      {/* Keyed by what is stored: after a save the form starts again from the saved premium, so it never reads as unsaved. */}
      <form key={JSON.stringify(shift.differential)} action={saveShiftPayAction} className="space-y-4">
        <input type="hidden" name="shiftId" value={shift.id} />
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
        {shift.differential && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="confirmClear" value="1" className="mt-1 accent-primary" />
            {tb('confirmClear')}
          </label>
        )}
        <ActionButton actionKind="saving" className={btnPrimary}>{t('saveShiftPremium')}</ActionButton>
      </form>
    </SectionCard>
  );
}
