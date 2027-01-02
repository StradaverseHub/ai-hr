'use client';
/**
 * The form of "+ Add Leave" (8cc268c4; Code, Name and Status since a32e894e). Saved, it goes on to the new leave type's first step.
 *
 * 2bea4d8e (owner-approved plan, D6) — HOW THE DAYS ARE COUNTED IS ASKED HERE, AND NOTHING IS CHOSEN BEFOREHAND. It can be changed in
 * Application Rules until the first application, and after that it is fixed, so HR decides it and no default does. The browser refuses
 * a Save without it, our words stand under the two choices, and the focus goes to them; the service refuses it again.
 *
 * NOTHING MOVES AND NOTHING IS LOST. The room of the message is kept from the start. The form has no `action`, as the holiday window
 * (app/admin/holidays/holiday-dialog.tsx, which says why): React empties a form it sends through `action`, also when the save was
 * refused, and the window must still hold what was typed.
 */
import { useEffect, useId, useRef, useState, useTransition, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { createLeaveTypeAction } from '@/app/admin/actions';
import { DatabaseErrorText } from '@/components/database-error-text';
import { AddLeaveTypeCancel } from '@/components/leave-type-add-dialog';
import { Field, btnPrimary, inputCls } from '@/components/ui';
import { RequiredMark } from '@/components/ui/section-card';
import { SteadySubmit } from '@/components/ui/steady-submit';
import { isHandledActionRedirect } from '@/lib/action-feedback-result';

const COUNTING = [
  { value: 'calendar_days', label: 'durationCalendar', example: 'countingCalendarExample' },
  { value: 'working_days', label: 'durationWorking', example: 'countingWorkingExample' },
] as const;

/** The first control of the form the browser refuses: the one it gives the focus to. */
const firstInvalid = (form: HTMLFormElement | null) =>
  form ? Array.from(form.elements).find((el) => (el as HTMLInputElement).willValidate && !(el as HTMLInputElement).validity.valid) : undefined;

export function LeaveTypeAddForm() {
  const t = useTranslations('admin.leave');
  const tTabs = useTranslations('admin.leaveConfigTypes');
  const tList = useTranslations('admin.leaveTypeList');
  const id = useId();
  const form = useRef<HTMLFormElement | null>(null);
  const running = useRef(false);
  const [saving, startSaving] = useTransition();
  const [missing, setMissing] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  // The button could not hold the focus while it was working. Back to it, unless HR went to a field meanwhile.
  useEffect(() => {
    if (saving || refused === null || form.current?.contains(document.activeElement)) return;
    form.current?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
  }, [saving, refused]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (running.current) return;
    running.current = true;
    const posted = new FormData(event.currentTarget);
    setRefused(null);
    startSaving(async () => {
      try {
        const result = await createLeaveTypeAction(posted);
        if (!result.ok) setRefused(result.error);
      } catch (e) {
        // Saved: the router is already on its way to the new leave type.
        if (!isHandledActionRedirect(e)) setRefused(tList('checkFailed'));
      } finally {
        running.current = false;
      }
    });
  };

  const notChosen = (event: FormEvent<HTMLInputElement>) => {
    event.preventDefault();
    setMissing(true);
    setRefused(null);
    // Without a Code or a Name the browser asks for that first, and takes the focus there.
    if (firstInvalid(event.currentTarget.form) === event.currentTarget) event.currentTarget.focus();
  };

  const required = t('countingRequired');
  return (
    <form ref={form} onSubmit={submit} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
      {/* a32e894e Stage 1 — Paid is not asked here (it is "This leave type is unpaid" on Leave Policy); a new type starts
          paid. No category, description or leave unit either: the database and the action fill them. */}
      <input type="hidden" name="paid" value="on" />
      <Field label={t('codeLabel')} required requiredAriaLabel={tTabs('step1Layout.required')}>
        <input name="code" required placeholder={t('codePlaceholder')} title={t('codeHint')} className={`${inputCls} uppercase`} />
      </Field>
      <Field label={t('nameLabel')} required requiredAriaLabel={tTabs('step1Layout.required')}>
        <input name="name" required placeholder={t('namePlaceholder')} className={inputCls} />
      </Field>
      <Field label={t('statusLabel')}>
        <select name="active" defaultValue="active" className={inputCls}>
          <option value="active">{t('statusActive')}</option>
          <option value="inactive">{t('statusInactive')}</option>
        </select>
      </Field>
      <fieldset
        role="radiogroup"
        aria-labelledby={`${id}-title`}
        aria-required="true"
        aria-invalid={missing || undefined}
        aria-describedby={missing ? `${id}-message` : undefined}
        className="col-span-full min-w-0"
        data-testid="leave-type-add-counting"
      >
        <legend id={`${id}-title`} className="mb-1.5 text-xs font-medium text-muted-foreground">
          {tTabs('step1Rules.durationTitle')}
          <RequiredMark />
        </legend>
        <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2">
          {COUNTING.map((option) => (
            <label
              key={option.value}
              className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-border p-3 transition-colors has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/50"
            >
              <input
                type="radio"
                name="counting"
                value={option.value}
                required
                aria-labelledby={`${id}-${option.value}`}
                aria-describedby={`${id}-${option.value}-example`}
                onInvalid={notChosen}
                onChange={() => setMissing(false)}
                className="mt-0.5 size-4 shrink-0 accent-primary outline-none"
              />
              <span className="min-w-0 break-words">
                <span id={`${id}-${option.value}`} className="block text-sm font-medium text-foreground">
                  {tTabs(`step1Rules.${option.label}`)}
                </span>
                <span id={`${id}-${option.value}-example`} className="mt-0.5 block text-xs text-muted-foreground">
                  {t(option.example)}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {/* What keeps the Save back: one place for both reasons, and its room is there before either of them. */}
      <div className="col-span-full -mt-1.5 grid min-h-8 text-xs font-medium text-destructive sm:min-h-4" data-testid="leave-type-add-message">
        <span aria-hidden="true" className="invisible col-start-1 row-start-1">{required}</span>
        <p id={`${id}-message`} role="alert" className="col-start-1 row-start-1 min-w-0 break-words">
          {missing ? required : refused !== null ? <DatabaseErrorText message={refused} /> : null}
        </p>
      </div>
      <div className="col-span-full mt-1 flex justify-end gap-2">
        <AddLeaveTypeCancel>{t('cancel')}</AddLeaveTypeCancel>
        <SteadySubmit className={btnPrimary} aria-busy={saving || undefined}>{t('save')}</SteadySubmit>
      </div>
    </form>
  );
}
