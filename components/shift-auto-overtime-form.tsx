'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { Field, btnPrimary, inputCls } from '@/components/ui';
import { ActionButton } from '@/components/ui/action-button';
import { DateField } from '@/components/ui/date-field';
import type { ActionNavigation } from '@/lib/action-navigation';
import { formatMinutesToHM, plannedOvertimeMinutes } from '@/lib/overtime-duration';

/**
 * Board cd72cebb — the shift's Auto Pre-Planned Overtime setting (app/admin/attendance/auto-overtime-settings.tsx).
 * Start and End are asked for, and required, only while the box is ticked. The same rules are checked again by the service.
 * What was typed stays after a refusal. React resets a form after its action, and that reset puts a controlled checkbox back
 * to how it was first drawn, so the box keeps its own default in step with the state (the times and the date already do). The
 * page remounts the form (its key is the saved revision) once a save went through.
 */
export function ShiftAutoOvertimeForm({ action, shiftId, enabled, startTime, endTime, effectiveFrom, minDate, maxDate, approvedOvertimeGroups, fullPlanCompanies }: {
  action: (formData: FormData) => Promise<ActionNavigation>;
  shiftId: string;
  enabled: boolean;
  startTime: string;
  endTime: string;
  effectiveFrom: string;
  minDate: string;
  maxDate: string;
  /** Where an approved plan can pay its full planned time: Schedule Groups on the Approved Overtime method, and employers that
   *  count approved overtime as requested or as the greater figure. */
  approvedOvertimeGroups: string[];
  fullPlanCompanies: string[];
}) {
  const t = useTranslations('admin.autoOvertime');
  const [on, setOn] = useState(enabled), [start, setStart] = useState(startTime), [end, setEnd] = useState(endTime), [from, setFrom] = useState(effectiveFrom);
  const hint = useId();
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.defaultChecked = on;
  }, [on]);
  const minutes = start && end ? plannedOvertimeMinutes(start, end) : null;
  const equal = start !== '' && start === end;
  return (
    <ActionNavigateForm action={action} className="space-y-4">
      <input type="hidden" name="shiftId" value={shiftId} />
      <input type="hidden" name="enabled" value={on ? '1' : ''} />
      <label className="flex items-start gap-2 text-sm font-medium">
        <input ref={box} type="checkbox" checked={on} onChange={(event) => setOn(event.target.checked)} className="mt-0.5 size-4 accent-primary" />
        {t('title')}
      </label>
      {on && (approvedOvertimeGroups.length > 0 || fullPlanCompanies.length > 0) && (
        <div role="status" data-approved-overtime-warning className="space-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          {approvedOvertimeGroups.length > 0 && <p>{t('approvedMethodWarning', { groups: approvedOvertimeGroups.join(', ') })}</p>}
          {fullPlanCompanies.length > 0 && <p data-full-plan-companies>{t('fullPlanCompanyWarning', { companies: fullPlanCompanies.join(', ') })}</p>}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        {on && (
          <>
            <Field label={t('start')} required requiredAriaLabel={t('required')}>
              <input type="time" name="startTime" required value={start} onChange={(event) => setStart(event.target.value)} aria-describedby={hint} className={inputCls} />
            </Field>
            <Field label={t('end')} required requiredAriaLabel={t('required')}>
              <input type="time" name="endTime" required value={end} onChange={(event) => setEnd(event.target.value)} aria-describedby={hint} aria-invalid={equal || undefined} className={inputCls} />
            </Field>
          </>
        )}
        <Field label={on ? t('from') : t('offFrom')} required requiredAriaLabel={t('required')}>
          <DateField name="effectiveFrom" label={on ? t('from') : t('offFrom')} required min={minDate} max={maxDate} value={from} onChange={(event) => setFrom(event.target.value)} className={inputCls} />
        </Field>
      </div>
      {on && equal && <p role="alert" className="text-sm text-destructive">{t('refused.equalTimes')}</p>}
      {on && minutes !== null && (
        <p data-planned-duration className="text-sm tabular-nums">
          {t(end < start ? 'durationNextDay' : 'duration', { start, end, hours: formatMinutesToHM(minutes) })}
        </p>
      )}
      <p id={hint} className="text-xs text-muted-foreground">{on ? t('hint') : t('offHint')}</p>
      <ActionButton actionKind="saving" className={btnPrimary}>{t('save')}</ActionButton>
    </ActionNavigateForm>
  );
}
