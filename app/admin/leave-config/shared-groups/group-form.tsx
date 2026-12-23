'use client';

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button, buttonVariants, inputCls } from '@/components/ui';
import { FormRow, SectionCard, typeHelpCls, typeSectionCls } from '@/components/ui/section-card';
import { useUnsavedBackGuard, useUnsavedChangesGuard } from '@/components/ui/unsaved-changes';
import { useDatabaseErrorText } from '@/components/database-error-text';
import { ESS_PLACEMENTS, type EssPlacement } from '@/lib/leave-groups';
import {
  parseGroupDays,
  sharedGroupIssues,
  SHARED_GROUP_DESCRIPTION_MAX,
  SHARED_GROUP_ISSUE_MAX,
  SHARED_GROUP_NAME_MAX,
  type SharedGroupField,
} from '@/lib/leave-shared-group-rules';
import { cn } from '@/lib/utils';
import type { SaveSharedGroupResult, SharedGroupErrors } from './actions';
import { sharedGroupsHref, sharedGroupsRoot } from './navigation';
import { SharedGroupTypePicker, type SharedGroupTypeChoice } from './type-picker';

/**
 * 0fad018e — Create and Edit Shared Leave Group, one form on a page of its own.
 *
 * WHAT IT SENDS. Every field, every time: the group as it should be, not a patch. An empty maximum is the real answer "no
 * extra limit" (parseGroupDays), and where employees see the group is always one of the three choices, Hidden included.
 *
 * MISTAKES go beside the field they are about, from the same rules the service applies (lib/leave-shared-group-rules.ts);
 * what only the database knows, a name or a leave type already taken, comes back from the save against the same fields.
 * Everything typed stays. Each field keeps a line free for its message, and the summary, the counts and the notes keep
 * their places, so nothing moves while the form is filled in.
 *
 * LEAVING with unsaved changes asks first: links, Cancel, reload, closing the tab and the browser's Back button.
 */
export type SharedGroupFormValues = {
  name: string;
  description: string;
  totalLimitDays: string;
  maxDaysPerApplication: string;
  essPlacement: EssPlacement;
  leaveTypeIds: string[];
};

const key = (values: SharedGroupFormValues) => JSON.stringify([
  values.name, values.description, values.totalLimitDays, values.maxDaysPerApplication, values.essPlacement, [...values.leaveTypeIds].sort(),
]);

export function SharedGroupForm({
  groupId,
  initial,
  leaveTypes,
  applications,
  saveAction,
}: {
  /** null on Create. */
  groupId: string | null;
  initial: SharedGroupFormValues;
  leaveTypes: SharedGroupTypeChoice[];
  /** Pending or approved applications, this year or later, that count towards the group now. */
  applications: number;
  saveAction: (fd: FormData) => Promise<SaveSharedGroupResult>;
}) {
  const t = useTranslations('admin.leave.sharedGroup');
  const errorText = useDatabaseErrorText();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [opened] = useState(initial);
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<SharedGroupErrors>({});
  const [focusOn, setFocusOn] = useState<SharedGroupField | null>(null);
  const [savedTo, setSavedTo] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const inFlight = useRef(false);

  const unsaved = !savedTo && key(values) !== key(opened);
  const leaveQuestion = t('leaveUnsaved');
  useUnsavedChangesGuard(unsaved, leaveQuestion);
  const extraEntry = useUnsavedBackGuard(unsaved, leaveQuestion);

  useEffect(() => {
    if (!savedTo) return;
    // Take the place of the extra Back entry, so Back from the list does not reopen this form twice.
    if (extraEntry.current) router.replace(savedTo);
    else router.push(savedTo);
  }, [savedTo, router, extraEntry]);

  // After the fields are enabled again: a field that is disabled while saving cannot take the focus.
  useEffect(() => {
    if (focusOn === null || pending) return;
    formRef.current?.querySelector<HTMLElement>(`[data-shared-group-field="${focusOn}"]`)?.focus();
    setFocusOn(null);
  }, [focusOn, pending]);

  const set = <K extends keyof SharedGroupFormValues>(field: K, value: SharedGroupFormValues[K]) => {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined }));
  };

  const totalLimitDays = parseGroupDays(values.totalLimitDays);
  const maxDaysPerApplication = parseGroupDays(values.maxDaysPerApplication);

  const refuse = (next: SharedGroupErrors) => {
    setErrors(next);
    setFocusOn(FIELD_ORDER.find((field) => next[field]) ?? null);
  };

  const save = () => {
    if (inFlight.current || savedTo) return;
    const issues = sharedGroupIssues({ ...values, totalLimitDays, maxDaysPerApplication });
    if (issues.length > 0) {
      refuse(Object.fromEntries(issues.map(({ field, reason }) => [field, t(`issue.${reason}`, { max: SHARED_GROUP_ISSUE_MAX[reason] ?? 0 })])));
      return;
    }
    inFlight.current = true;
    start(async () => {
      try {
        const fd = new FormData();
        if (groupId) fd.set('id', groupId);
        fd.set('name', values.name);
        fd.set('description', values.description);
        fd.set('totalLimitDays', values.totalLimitDays);
        fd.set('maxDaysPerApplication', values.maxDaysPerApplication);
        fd.set('essPlacement', values.essPlacement);
        for (const id of values.leaveTypeIds) fd.append('leaveTypeIds', id);
        const result = await saveAction(fd);
        if (result.ok) setSavedTo(sharedGroupsHref({ saved: result.id }));
        else refuse(result.errors);
      } catch {
        refuse({ form: t('requestFailed') });
      } finally {
        inFlight.current = false;
      }
    });
  };

  const field = (name: SharedGroupField, help?: string) => ({
    id: `shared-group-${name}`,
    name,
    'data-shared-group-field': name,
    'aria-invalid': errors[name] ? true : undefined,
    'aria-describedby': help ? `shared-group-${name}-error ${help}` : `shared-group-${name}-error`,
  });
  const fieldCls = (name: SharedGroupField) => cn(inputCls, errors[name] && 'border-destructive');
  const limitsChanged =
    values.totalLimitDays !== opened.totalLimitDays ||
    values.maxDaysPerApplication !== opened.maxDaysPerApplication ||
    [...values.leaveTypeIds].sort().join() !== [...opened.leaveTypeIds].sort().join();
  const fieldError = FIELD_ORDER.some((name) => errors[name]);

  return (
    <form
      ref={formRef}
      noValidate
      aria-label={groupId ? t('editTitle', { name: opened.name }) : t('createTitle')}
      onSubmit={(event) => { event.preventDefault(); save(); }}
    >
      <fieldset disabled={pending || !!savedTo} className="min-w-0 space-y-5">
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0 space-y-5">
            <SectionCard title={`1. ${t('section.info')}`}>
              <FormRow label={t('nameLabel')} htmlFor="shared-group-name" required>
                <input {...field('name')} required maxLength={SHARED_GROUP_NAME_MAX} autoComplete="off" className={fieldCls('name')}
                  value={values.name} placeholder={t('namePlaceholder')} onChange={(event) => set('name', event.target.value)} />
                <FieldError name="name" message={errors.name} />
              </FormRow>
              <FormRow label={t('descriptionLabel')} htmlFor="shared-group-description">
                <input {...field('description')} maxLength={SHARED_GROUP_DESCRIPTION_MAX} autoComplete="off" className={fieldCls('description')}
                  value={values.description} placeholder={t('descriptionPlaceholder')} onChange={(event) => set('description', event.target.value)} />
                <FieldError name="description" message={errors.description} />
              </FormRow>
            </SectionCard>

            <SectionCard title={`2. ${t('section.allowance')}`} description={t('allowanceHelp')}>
              <FormRow label={t('totalLimitLabel')} htmlFor="shared-group-totalLimitDays" required>
                <DaysBox unit={t('daysUnit')}>
                  <input {...field('totalLimitDays', 'shared-group-total-help')} required inputMode="decimal" autoComplete="off"
                    className={cn(fieldCls('totalLimitDays'), 'w-28')} value={values.totalLimitDays} onChange={(event) => set('totalLimitDays', event.target.value)} />
                </DaysBox>
                <FieldError name="totalLimitDays" message={errors.totalLimitDays} />
                <p id="shared-group-total-help" className={typeHelpCls}>{t('totalLimitHelp')}</p>
              </FormRow>
              <FormRow label={t('maxPerApplicationLabel')} htmlFor="shared-group-maxDaysPerApplication">
                <DaysBox unit={t('daysUnit')}>
                  <input {...field('maxDaysPerApplication', 'shared-group-max-help')} inputMode="decimal" autoComplete="off"
                    className={cn(fieldCls('maxDaysPerApplication'), 'w-28')} value={values.maxDaysPerApplication} onChange={(event) => set('maxDaysPerApplication', event.target.value)} />
                </DaysBox>
                <FieldError name="maxDaysPerApplication" message={errors.maxDaysPerApplication} />
                <p id="shared-group-max-help" className={typeHelpCls}>{t('maxPerApplicationHelp')}</p>
              </FormRow>
            </SectionCard>

            <SectionCard title={`3. ${t('section.types')}`} description={t('typesHelp')}>
              <SharedGroupTypePicker options={leaveTypes} selected={values.leaveTypeIds} onChange={(ids) => set('leaveTypeIds', ids)}
                describedBy="shared-group-leaveTypeIds-error" invalid={!!errors.leaveTypeIds} />
              <FieldError name="leaveTypeIds" message={errors.leaveTypeIds} />
            </SectionCard>

            <SectionCard title={`4. ${t('section.display')}`} description={t('placementHelp')}>
              <div role="radiogroup" aria-label={t('placementLabel')} className="divide-y divide-border">
                {ESS_PLACEMENTS.map((placement) => (
                  <label key={placement} className="flex cursor-pointer items-start gap-3 py-3 text-sm">
                    <input type="radio" name="essPlacement" value={placement} checked={values.essPlacement === placement}
                      aria-describedby={`shared-group-placement-${placement}`} onChange={() => set('essPlacement', placement)} className="mt-0.5 size-4 shrink-0" />
                    <span className="min-w-0">
                      <span className="block font-medium">{t(`placementOption.${placement}`)}</span>
                      <span id={`shared-group-placement-${placement}`} className={cn(typeHelpCls, 'mt-0.5 block')}>{t(`placementOptionHelp.${placement}`)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </SectionCard>
          </div>

          <aside className="min-w-0 space-y-4 lg:sticky lg:top-4">
            <div role="region" aria-label={t('summary.title')} data-testid="shared-group-summary"
              className="rounded-[1.25rem] border border-border bg-card p-5 monolith:rounded-none monolith:border-ink monolith:bg-transparent">
              <h2 className={typeSectionCls}>{t('summary.title')}</h2>
              <dl className="mt-2 divide-y divide-border">
                <SummaryItem label={t('nameLabel')}>{values.name.trim() || t('summary.notEntered')}</SummaryItem>
                <SummaryItem label={t('summary.allowance')}>
                  {totalLimitDays === null || Number.isNaN(totalLimitDays) ? t('summary.notEntered') : t('summary.perEmployee', { days: totalLimitDays })}
                </SummaryItem>
                <SummaryItem label={t('summary.maximum')}>
                  {maxDaysPerApplication === null
                    ? t('maxPerApplicationBlank')
                    : Number.isNaN(maxDaysPerApplication) ? t('summary.notEntered') : t('summary.days', { days: maxDaysPerApplication })}
                </SummaryItem>
                <SummaryItem label={t('summary.types', { count: values.leaveTypeIds.length })}>
                  {values.leaveTypeIds.length === 0 ? t('typesNone') : (
                    <ul className="max-h-60 space-y-1 overflow-y-auto">
                      {leaveTypes.filter((type) => values.leaveTypeIds.includes(type.id)).map((type) => <li key={type.id}>{type.name}</li>)}
                    </ul>
                  )}
                </SummaryItem>
                <SummaryItem label={t('placementLabel')}>{t(`placementOption.${values.essPlacement}`)}</SummaryItem>
              </dl>
              <p className={cn(typeHelpCls, 'mt-3')}>{t('summary.live')}</p>
            </div>
            {/* Always shown on a group that leave counts towards; it stands out once a change would matter to that leave. */}
            {applications > 0 && (
              <p role="note" data-testid="shared-group-applications" data-changed={limitsChanged || undefined}
                className={cn('rounded-md border p-4 text-sm', limitsChanged
                  ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-200'
                  : 'border-border text-muted-foreground')}>
                {t('applicationsNote', { count: applications })}
              </p>
            )}
          </aside>
        </div>

        <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background/95 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <div className="min-w-0 flex-1 text-sm">
            {errors.form || fieldError
              ? <p role="alert" className="text-destructive">{errors.form ? errorText(errors.form) : t('checkFields')}</p>
              : <p role="status" className="text-muted-foreground">{unsaved ? t('unsaved') : ''}</p>}
          </div>
          <div className="flex items-center gap-3">
            <Link href={sharedGroupsRoot} className={buttonVariants({ variant: 'outline' })}>{t('cancel')}</Link>
            <Button type="submit" aria-busy={pending} disabled={pending || !!savedTo}>{pending || savedTo ? t('saving') : t('save')}</Button>
          </div>
        </div>
      </fieldset>
    </form>
  );
}

const FIELD_ORDER: SharedGroupField[] = ['name', 'description', 'totalLimitDays', 'maxDaysPerApplication', 'leaveTypeIds'];

/** The line under a field. It is there before there is anything to say, so a message pushes nothing down. */
function FieldError({ name, message }: { name: SharedGroupField; message?: string }) {
  return <p id={`shared-group-${name}-error`} className="mt-1 min-h-5 text-xs leading-5 text-destructive [overflow-wrap:anywhere]">{message}</p>;
}

function DaysBox({ unit, children }: { unit: string; children: ReactNode }) {
  return <div className="flex items-center gap-3">{children}<span className="text-sm">{unit}</span></div>;
}

function SummaryItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="py-2.5">
      <dt className={typeHelpCls}>{label}</dt>
      <dd className="mt-0.5 text-sm font-medium [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}
