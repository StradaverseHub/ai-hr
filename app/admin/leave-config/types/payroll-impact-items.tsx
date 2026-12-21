import { getTranslations } from 'next-intl/server';

import { inputCls } from '@/components/ui';
import { Button } from '@/components/ui/button';
import type { UnpaidPayItemChoice } from '@/core/leave-unpaid-pay-item';
import { setLeaveTypeUnpaidPayItemAction } from './carry-and-payroll-actions';

/**
 * a32e894e Stage 3 — THE PAYROLL IMPACT TAB'S PAY ITEMS, composed on the server and handed to the tab as a node.
 *
 * Unpaid Leave: HR picks the deduction pay item the unpaid-leave deduction of this type is shown under on the payslip
 * and in the reports. Only deduction items are offered (the service refuses anything else). The screen says plainly
 * that the amount and its EPF, SOCSO, EIS and PCB treatment do not change.
 *
 * Taken Leave and Negative Leave: the owner decided payroll does nothing with them for now, so each is a read-only line,
 * "Not used by payroll today", with no choice to make.
 *
 * Its own plain form and its own Save, outside the tab's shared save bar: the pay item is not a column the leave type
 * card writer (`updateLeaveTypeAction`) owns, and it is audited on its own event.
 */
export async function PayrollImpactItems({
  typeId,
  current,
  choices,
}: {
  typeId: string;
  current: string | null;
  choices: UnpaidPayItemChoice[];
}) {
  const t = await getTranslations('admin.leaveConfigTypes.payrollItems');
  // A stored item that is no longer offered (archived, or no longer a deduction) is still named, so the screen never
  // shows a blank over a saved value; saving again asks HR to pick an offered one.
  const known = new Set(choices.map((c) => c.id));
  return (
    <div className="space-y-4" data-testid="payroll-items-section">
      <div className="space-y-1.5" data-testid="payroll-unpaid-item">
        <span className="text-sm font-medium text-foreground">{t('unpaidTitle')}</span>
        <form action={setLeaveTypeUnpaidPayItemAction} className="flex flex-wrap items-end gap-3 rounded-lg bg-background p-3">
          <input type="hidden" name="leaveTypeId" value={typeId} />
          <label className="block text-sm">
            <span className="mb-1 block text-muted-foreground">{t('unpaidLabel')}</span>
            <select className={inputCls} name="unpaidPayItemId" defaultValue={current ?? ''}>
              <option value="">{t('unpaidNone')}</option>
              {current && !known.has(current) ? <option value={current}>{t('unpaidUnavailable')}</option> : null}
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} {c.name}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" size="sm">
            {t('save')}
          </Button>
        </form>
        <p className="text-xs text-muted-foreground">{t('unpaidHelp')}</p>
        <p className="text-xs text-muted-foreground" data-testid="payroll-unpaid-treatment">
          {t('unpaidTreatment')}
        </p>
        {choices.length === 0 ? <p className="text-xs text-muted-foreground">{t('unpaidNoChoices')}</p> : null}
      </div>
      <div className="space-y-1" data-testid="payroll-taken-item">
        <span className="text-sm font-medium text-foreground">{t('takenTitle')}</span>
        <p className="text-sm text-muted-foreground">{t('notUsed')}</p>
      </div>
      <div className="space-y-1" data-testid="payroll-negative-item">
        <span className="text-sm font-medium text-foreground">{t('negativeTitle')}</span>
        <p className="text-sm text-muted-foreground">{t('notUsed')}</p>
      </div>
    </div>
  );
}
