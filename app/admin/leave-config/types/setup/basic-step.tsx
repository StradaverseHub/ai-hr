'use client';

/**
 * 16282297 phase B — STEP 1, BASIC LEAVE INFO, of the new leave type's set-up.
 *
 * The fields of the leave type's first tab in two columns: on the left Name, Code, Paid and Description; on the right
 * Icon, Colour, Leave Cycle (with the event quota numbers), "Employees can apply" and "Send to payroll". The category is
 * not asked: it came from the "+ Add New Leave" button that created the type (030d6d8d). The rarely changed settings
 * of that tab ("More settings") stay on the tab.
 *
 * NEXT CHECKS, THEN SAVES, THEN MOVES ON, and nothing is kept in the browser:
 *   1. required fields and the code's shape, here, so a blank Name never reaches the server;
 *   2. the code against every other leave type (`checkLeaveTypeCodeAction`, the unique index's own rule), so the
 *      refusal names the type that has it ("The code AL is already used by Annual Leave");
 *   3. the four cards through `saveLeaveTypeTabAction`, the same tab writer and the same card entries the first tab's
 *      Save posts (identity + visual, yearCycle, visibility, payrollImpact), in one transaction;
 *   4. only then the next step's address. Back on Step 2 reads the saved type, so nothing entered is lost, and leaving
 *      part-way keeps the type as saved so far.
 */
import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Field, btnPrimary, inputCls } from '@/components/ui';
import { cn } from '@/lib/utils';
import { LEAVE_COLOR_TOKENS, LEAVE_ICON_KEYS, type LeaveColorToken, type LeaveIconKey } from '@/lib/leave-visual';
import { saveLeaveTypeTabAction, type LeaveTypeTabCard } from '@/app/admin/actions';
import { checkLeaveTypeCodeAction } from '@/app/admin/leave/entitlements/templates/selection-actions';
import { LeaveColourPicker, LeaveIconPicker } from '../leave-type-sub-forms';

export type BasicStepType = {
  id: string;
  code: string;
  country: string;
  name: string;
  description: string | null;
  paid: boolean;
  icon: string | null;
  color: string | null;
  yearCycleOverride: string | null;
  eventDaysPerEvent: string | null;
  eventMaxEvents: number | null;
  eventMaxTotalDays: string | null;
  employeeCanApply: boolean;
  sendToPayroll: boolean;
};

/** The shape `leave_type_code_shape` enforces, asked before Next so the refusal is a sentence and not a database error. */
const CODE_SHAPE = /^[A-Z][A-Z0-9_]{1,31}$/;
/** The same tidying `createLeaveType` / `updateLeaveType` apply before they write (core/admin.ts). */
export const tidyLeaveTypeCode = (raw: string) => raw.trim().toUpperCase().replace(/ /g, '_');

const asIconKey = (v: string | null): LeaveIconKey | '' =>
  v && (LEAVE_ICON_KEYS as readonly string[]).includes(v) ? (v as LeaveIconKey) : '';
const asColorToken = (v: string | null): LeaveColorToken | '' =>
  v && (LEAVE_COLOR_TOKENS as readonly string[]).includes(v) ? (v as LeaveColorToken) : '';

export function LeaveTypeSetupBasicStep({
  type,
  codeLocked,
  eventCycleRefused,
  employeeCanApplyLocked,
  nextHref,
}: {
  type: BasicStepType;
  /** A seeded statutory code is never renamed (the leave and payroll engines match on it); shown, never posted. */
  codeLocked: boolean;
  /** Event / Lifetime Quota is refused for the statutory roles; decided on the server. */
  eventCycleRefused: boolean;
  /** A statutory-entitlement type can never have applications blocked (lib/leave-statutory.ts); posted as on. */
  employeeCanApplyLocked: boolean;
  nextHref: string;
}) {
  const t = useTranslations('admin.leave');
  const ts = useTranslations('admin.leaveTypeSetup');
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [selIcon, setSelIcon] = useState<LeaveIconKey | ''>(asIconKey(type.icon));
  const [selColor, setSelColor] = useState<LeaveColorToken | ''>(asColorToken(type.color));
  const initialCycle = useMemo(
    () => (['a2a', 'a2c', 'c2c', 'event'].includes(type.yearCycleOverride ?? '') ? (type.yearCycleOverride as string) : ''),
    [type.yearCycleOverride],
  );
  const [cycle, setCycle] = useState(initialCycle);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; code?: string; form?: string[] }>({});

  async function next() {
    const form = formRef.current;
    if (!form) return;
    const fd = new FormData(form);
    const name = String(fd.get('name') ?? '').trim();
    const code = codeLocked ? type.code : tidyLeaveTypeCode(String(fd.get('code') ?? ''));
    const found: typeof errors = {};
    if (!name) found.name = ts('nameRequired');
    if (!code) found.code = ts('codeRequired');
    else if (!CODE_SHAPE.test(code)) found.code = ts('codeShape');
    setErrors(found);
    if (found.name || found.code) return;
    // The rest (the event quota numbers) by the browser's own constraints, shown where the field is.
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }

    setBusy(true);
    try {
      if (!codeLocked) {
        const check = await checkLeaveTypeCodeAction({ code, country: type.country, excludeLeaveTypeId: type.id });
        if (!check.ok) {
          setErrors({ form: [check.error] });
          return;
        }
        if (check.taken) {
          setErrors({ code: check.message ?? ts('codeTaken', { code: check.taken.code, name: check.taken.name }) });
          return;
        }
      }
      const entries = (keys: readonly string[]): [string, string][] =>
        keys.flatMap((k) => (fd.has(k) ? [[k, String(fd.get(k))] as [string, string]] : []));
      const cards: LeaveTypeTabCard[] = [
        {
          kind: 'type',
          entries: [
            ['id', type.id],
            ['identity', '1'],
            ['visual', '1'],
            ['name', name],
            ...(codeLocked ? [] : ([['code', code]] as [string, string][])),
            ...entries(['paid', 'description', 'icon', 'color']),
          ],
        },
        {
          kind: 'type',
          entries: [
            ['id', type.id],
            ['name', name],
            ['yearCycle', '1'],
            ...entries(['yearCycleValue', 'eventDaysPerEvent', 'eventMaxEvents', 'eventMaxTotalDays']),
          ],
        },
        {
          kind: 'type',
          entries: [
            ['id', type.id],
            ['name', name],
            ['visibility', '1'],
            ...(employeeCanApplyLocked ? ([['employeeCanApply', 'on']] as [string, string][]) : entries(['employeeCanApply'])),
          ],
        },
        { kind: 'type', entries: [['id', type.id], ['name', name], ['payrollImpact', '1'], ...entries(['sendToPayroll'])] },
      ];
      const res = await saveLeaveTypeTabAction({ leaveTypeId: type.id, cards, tab: 'identity' });
      if (!res.ok) {
        setErrors({ form: res.errors.map((e) => e.error) });
        return;
      }
      router.push(nextHref);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      ref={formRef}
      data-testid="setup-basic-form"
      // Name and Code are checked by Next itself, with a sentence under the field; the browser checks the rest.
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void next();
      }}
      className="space-y-4"
    >
      {errors.form?.length ? (
        <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-200">
          {errors.form.map((m, i) => (
            <p key={i}>{m}</p>
          ))}
        </div>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Left column: who the type is. */}
        <div className="space-y-3">
          <Field label={t('nameLabel')} required requiredAriaLabel={ts('required')}>
            <input
              name="name"
              defaultValue={type.name}
              required
              maxLength={200}
              aria-invalid={errors.name ? true : undefined}
              className={cn(inputCls, errors.name && 'border-destructive')}
            />
          </Field>
          {errors.name ? <p className="text-xs text-destructive" data-testid="setup-name-error">{errors.name}</p> : null}
          <Field label={t('codeLabel')} required requiredAriaLabel={ts('required')}>
            {codeLocked ? (
              <input value={type.code} readOnly title={t('codeReadOnlyHint')} className={cn(inputCls, 'cursor-not-allowed opacity-70')} />
            ) : (
              <input
                name="code"
                defaultValue={type.code}
                required
                maxLength={32}
                title={t('codeEditableHint')}
                aria-invalid={errors.code ? true : undefined}
                className={cn(inputCls, 'uppercase', errors.code && 'border-destructive')}
              />
            )}
          </Field>
          {errors.code ? <p className="text-xs text-destructive" data-testid="setup-code-error">{errors.code}</p> : null}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="paid" defaultChecked={type.paid} className="size-4 rounded" />
            {t('paidLabel')}
          </label>
          <Field label={t('descriptionLabel')}>
            <textarea
              name="description"
              defaultValue={type.description ?? ''}
              placeholder={t('descriptionPlaceholder')}
              rows={3}
              className={cn(inputCls, 'h-auto min-h-[4.5rem] resize-y')}
            />
          </Field>
        </div>
        {/* Right column: how it looks, its cycle, and who sees it. */}
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <LeaveIconPicker t={t} value={selIcon} onChange={setSelIcon} color={selColor} code={type.code} />
            <LeaveColourPicker t={t} value={selColor} onChange={setSelColor} />
          </div>
          <Field label={t('subStep.yearTypeLabel')}>
            <select name="yearCycleValue" value={cycle} onChange={(e) => setCycle(e.target.value)} className={inputCls}>
              <option value="">{t('subStep.yearTypeCompanyDefault')}</option>
              <option value="c2c">{t('subStep.yearTypeC2c')}</option>
              <option value="a2a">{t('subStep.yearTypeA2a')}</option>
              <option value="a2c">{t('subStep.yearTypeA2c')}</option>
              <option value="event" disabled={eventCycleRefused && cycle !== 'event'}>
                {t('subStep.yearTypeEvent')}
              </option>
            </select>
          </Field>
          {cycle === 'event' ? (
            <div data-testid="setup-event-quota-fields" className="grid gap-2 sm:grid-cols-3">
              <Field label={t('subStep.eventDaysPerEvent')} required requiredAriaLabel={ts('required')}>
                <input type="number" name="eventDaysPerEvent" min="0.5" max="366" step="0.5" required defaultValue={type.eventDaysPerEvent ?? ''} className={inputCls} />
              </Field>
              <Field label={t('subStep.eventMaxEvents')}>
                <input type="number" name="eventMaxEvents" min="1" max="999" step="1" defaultValue={type.eventMaxEvents ?? ''} placeholder={t('subStep.eventNoLimit')} className={inputCls} />
              </Field>
              <Field label={t('subStep.eventMaxTotalDays')}>
                <input type="number" name="eventMaxTotalDays" min="0.5" max="9999" step="0.5" defaultValue={type.eventMaxTotalDays ?? ''} placeholder={t('subStep.eventNoLimit')} className={inputCls} />
              </Field>
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">{t('subStep.yearTypeHelp')}</p>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="employeeCanApply"
              defaultChecked={employeeCanApplyLocked || type.employeeCanApply}
              disabled={employeeCanApplyLocked}
              className="size-4 rounded disabled:opacity-60"
            />
            {t('visibility.employeeCanApply')}
          </label>
          {employeeCanApplyLocked ? <p className="text-xs text-amber-600 dark:text-amber-500">{t('visibility.statutoryLocked')}</p> : null}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="sendToPayroll" defaultChecked={type.sendToPayroll} className="size-4 rounded" />
            {t('sendToPayrollLabel')}
          </label>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{ts('basicMoreSettingsNote')}</p>
      <div className="flex justify-end">
        <button type="submit" className={btnPrimary} disabled={busy} data-testid="setup-next">
          {busy ? ts('saving') : ts('next')}
        </button>
      </div>
    </form>
  );
}
