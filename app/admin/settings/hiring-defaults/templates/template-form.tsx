'use client';

/**
 * Board 85115f2d: Create, View and Edit a Hiring Default Template.
 *
 * THE FIELDS ARE THE DRAFT EMPLOYEE'S OWN FORM (`DraftFormTabs`, app/admin/personnel/new/wizard.tsx) in template mode, so a
 * new employee field or System Label appears here without a change. This file adds the name, who the template is for, and
 * Save. What a template may hold is decided once, in lib/hiring-template-schema.ts: grey here, dropped again on the server.
 *
 * MISTAKES are named with their tab in the bar at the foot, which stays in view, so no field moves when a save is refused.
 * Everything typed stays. LEAVING with unsaved changes asks first: links, Cancel, reload and the browser's Back button.
 */
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { DraftFormTabs, type DraftFormCatalogs } from '@/app/admin/personnel/new/wizard';
import { newRowKey } from '@/app/admin/personnel/new/draft-register';
import { useDatabaseErrorText } from '@/components/database-error-text';
import { Button, Card, Field, buttonVariants, inputCls } from '@/components/ui';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { SameSpace } from '@/components/ui/same-space';
import { useUnsavedBackGuard, useUnsavedChangesGuard } from '@/components/ui/unsaved-changes';
import { draftActivationFieldLabels } from '@/lib/draft-activation-presentation';
import type { DraftTabKey, EmployeeDraftData } from '@/lib/employee-draft-schema';
import {
  HIRING_TEMPLATE_NAME_MAX,
  hiringTemplateFieldLabelKey,
  hiringTemplateFieldTab,
  sanitizeHiringTemplate,
  withFreshRowKeys,
} from '@/lib/hiring-template-schema';
import type { HiringTemplateCatalogsResult, SaveHiringTemplateResult } from './actions';
import { editHiringTemplateHref, hiringDefaultsHref } from './navigation';

/** The value of the "For" list that means all companies; a company's own id is a UUID. */
const ALL = 'all';

export type HiringTemplateFormValues = {
  /** null on Create. */
  id: string | null;
  version: number;
  name: string;
  /** null = all companies. */
  companyId: string | null;
  companyName: string | null;
  data: EmployeeDraftData;
  /** Fields whose choice can no longer be used; already empty in `data`. */
  attention: string[];
};
type Refusal = Extract<SaveHiringTemplateResult, { ok: false }>;

/** The company is on the data only so that the form can work the organisation out; it is never saved with a template. */
const forCompany = (data: EmployeeDraftData, companyId: string | null): EmployeeDraftData =>
  companyId ? { ...data, employment: { ...data.employment, companyId } } : data;

export function HiringTemplateForm({
  initial,
  owners,
  catalogs: openedCatalogs,
  today,
  readOnly = false,
  editable = false,
  saveAction,
  catalogsAction,
}: {
  initial: HiringTemplateFormValues;
  /** Who a new template may be for. */
  owners: { allCompanies: boolean; companies: { id: string; label: string }[] };
  catalogs: DraftFormCatalogs;
  today: string;
  /** The View page. */
  readOnly?: boolean;
  /** View only: this administrator may also edit it. */
  editable?: boolean;
  saveAction: (p: { id: string | null; version: number; name: string; companyId: string | null; data: EmployeeDraftData }) => Promise<SaveHiringTemplateResult>;
  catalogsAction: (companyId: string | null) => Promise<HiringTemplateCatalogsResult>;
}) {
  const t = useTranslations('hiringDefaults.templateForm');
  const tRoot = useTranslations();
  const errorText = useDatabaseErrorText();
  const router = useRouter();
  const nameRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(initial.name);
  const [companyId, setCompanyId] = useState(initial.companyId);
  const [catalogs, setCatalogs] = useState(openedCatalogs);
  const [data, setData] = useState<EmployeeDraftData>(() => forCompany(initial.data, initial.companyId));
  const [tab, setTab] = useState<DraftTabKey>('profile');
  const selectTabRef = useRef<((key: DraftTabKey) => void) | null>(null);

  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [forError, setForError] = useState<string | null>(null);
  const [focusName, setFocusName] = useState(false);
  /** The choice in "For" while its lists are read; the form stays on the old one until they are here. */
  const [nextFor, setNextFor] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const inFlight = useRef(false);
  const busy = pending || nextFor !== null || saved;

  const scope = companyId ? 'company' : 'all';
  /** Exactly what would be saved, so typing something and removing it again is not a change. */
  const toSave = useMemo(() => sanitizeHiringTemplate(data, scope), [data, scope]);
  const [opened] = useState(() => JSON.stringify([initial.name.trim(), initial.companyId, sanitizeHiringTemplate(initial.data, initial.companyId ? 'company' : 'all')]));
  const unsaved = !readOnly && !saved && JSON.stringify([name.trim(), companyId, toSave]) !== opened;
  const leaveQuestion = t('leaveUnsaved');
  useUnsavedChangesGuard(unsaved, leaveQuestion);
  const extraEntry = useUnsavedBackGuard(unsaved, leaveQuestion);

  useEffect(() => {
    if (!saved) return;
    // Take the place of the extra Back entry, so Back from the list does not reopen this form.
    if (extraEntry.current) router.replace(hiringDefaultsHref);
    else router.push(hiringDefaultsHref);
  }, [saved, router, extraEntry]);

  // Once the field is enabled again: a disabled field cannot take the focus.
  useEffect(() => {
    if (!focusName || busy) return;
    nameRef.current?.focus();
    setFocusName(false);
  }, [focusName, busy]);

  const edited = () => setRefusal(null);

  const changeFor = (value: string) => {
    const next = value === ALL ? null : value;
    if (!value || next === companyId || busy || inFlight.current) return;
    inFlight.current = true;
    setNextFor(value);
    setForError(null);
    edited();
    start(async () => {
      try {
        const result = await catalogsAction(next);
        if (!result.ok) { setForError(errorText(result.message)); return; }
        setCompanyId(next);
        setCatalogs(result.catalogs);
        // What belongs to the company before is emptied; everything else that was filled in stays.
        setData((current) => {
          let row = 0;
          return forCompany(withFreshRowKeys(sanitizeHiringTemplate(current, 'all'), () => newRowKey(row++)), next);
        });
      } catch {
        setForError(t('choicesFailed'));
      } finally {
        inFlight.current = false;
        setNextFor(null);
      }
    });
  };

  const refuse = (result: Refusal) => {
    if (result.problem === 'name_required' || result.problem === 'name_too_long' || result.problem === 'name_taken') {
      setNameError(result.message);
      setFocusName(true);
    } else setRefusal(result);
  };

  const save = () => {
    if (inFlight.current || busy) return;
    setRefusal(null);
    setNameError(null);
    if (!name.trim()) { setNameError(tRoot('hiringDefaults.templates.problem.name_required')); setFocusName(true); return; }
    inFlight.current = true;
    start(async () => {
      try {
        const result = await saveAction({ id: initial.id, version: initial.version, name, companyId, data: toSave });
        if (result.ok) { toast.success(t('saved')); setSaved(true); }
        else refuse(result);
      } catch {
        refuse({ ok: false, problem: null, message: t('saveFailed'), issues: [], unavailable: [] });
      } finally {
        inFlight.current = false;
      }
    });
  };

  const label = (key: string, fallback: string) => (tRoot.has(key) ? tRoot(key) : fallback);
  const fieldName = (id: string) => { const key = hiringTemplateFieldLabelKey(id); return key ? label(key, id) : id; };
  const tabName: Record<DraftTabKey, string> = {
    profile: tRoot('people.wizard.tabs.profile'),
    job: tRoot('people.wizard.tabs.job'),
    bankStatutory: tRoot('people.wizard.tabs.bankStatutory'),
    payroll: tRoot('people.wizard.tabs.payroll'),
    qualification: tRoot('people.wizard.tabs.qualification'),
    family: tRoot('people.wizard.tabs.family'),
  };
  const refusedFields: { tab: DraftTabKey; label: string }[] = refusal
    ? [...draftActivationFieldLabels(refusal.issues, label, data.employment?.employmentType ?? ''), ...refusal.unavailable.map((id) => ({ tab: hiringTemplateFieldTab(id), label: fieldName(id) }))]
    : [];

  const allLabel = tRoot('hiringDefaults.templates.allCompanies');
  const companyName = companyId ? (owners.companies.find((c) => c.id === companyId)?.label ?? initial.companyName ?? '') : allLabel;
  const fixedOwner = readOnly || initial.id !== null;

  return (
    <div className="space-y-6" data-hiring-template-form>
      {initial.attention.length > 0 && (
        <div role="note" data-template-attention className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          {t(readOnly ? 'attentionView' : 'attentionEdit', { fields: initial.attention.map((id) => `${tabName[hiringTemplateFieldTab(id)]}: ${fieldName(id)}`).join(', ') })}
        </div>
      )}

      <Card className="p-5">
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
          <Field label={tRoot('hiringDefaults.templates.colName')} required={!readOnly} requiredAriaLabel={tRoot('people.detail.requiredField')}>
            <input ref={nameRef} name="templateName" autoComplete="off" maxLength={HIRING_TEMPLATE_NAME_MAX} disabled={readOnly || busy}
              aria-invalid={nameError ? true : undefined} aria-describedby="hiring-template-name-error"
              className={`${inputCls} ${nameError ? 'border-destructive' : ''}`} value={name}
              onChange={(event) => { setName(event.target.value); setNameError(null); edited(); }} />
            <p id="hiring-template-name-error" role={nameError ? 'alert' : undefined} className="mt-1 min-h-10 text-xs leading-5 text-destructive [overflow-wrap:anywhere]">{nameError ? errorText(nameError) : null}</p>
          </Field>
          <Field label={tRoot('hiringDefaults.templates.colFor')} required={!fixedOwner} requiredAriaLabel={tRoot('people.detail.requiredField')}>
            {fixedOwner ? (
              <input name="templateFor" className={`${inputCls} bg-muted/50`} value={companyName} readOnly disabled />
            ) : (
              <ChoiceSelect name="templateFor" className={inputCls} value={nextFor ?? companyId ?? ALL} disabled={busy} onChange={changeFor}
                options={[...(owners.allCompanies ? [{ value: ALL, label: allLabel }] : []), ...owners.companies.map((c) => ({ value: c.id, label: c.label }))]} />
            )}
            <p aria-live="polite" className={`mt-1 min-h-10 text-xs leading-5 ${forError ? 'text-destructive' : 'text-muted-foreground'}`}>
              {forError ?? (fixedOwner ? t(companyId === null ? 'forAllHint' : 'forFixedHint') : (
                <SameSpace show={nextFor !== null ? 'loading' : companyId === null ? 'all' : 'company'}
                  options={[{ key: 'loading', text: t('loadingChoices') }, { key: 'all', text: t('forAllHint') }, { key: 'company', text: t('forHint') }]} />
              ))}
            </p>
          </Field>
        </div>
        <p className="mt-2 rounded-lg border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-sm text-blue-800 dark:text-blue-300">{t('greyNote')}</p>
      </Card>

      <fieldset disabled={!readOnly && busy} className="min-w-0 border-0 p-0" aria-busy={nextFor !== null}>
        {/* Opened again for another company, on the tab it was on: its own lists start afresh. */}
        <DraftFormTabs
          key={companyId ?? ALL}
          mode="template"
          templateScope={scope}
          templateCompany={companyName}
          readOnly={readOnly}
          today={today}
          data={data}
          setData={setData}
          onEdit={edited}
          openingKey={tab}
          selectTabRef={selectTabRef}
          onTabChange={setTab}
          {...catalogs}
        />
      </fieldset>

      <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background/95 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="min-w-0 flex-1 text-sm">
          {refusal ? (
            <div role="alert" className="text-destructive">
              <p>{errorText(refusal.message)}</p>
              {refusedFields.length > 0 && (
                <ul className="mt-1 max-h-32 space-y-1 overflow-y-auto">
                  {refusedFields.map((field) => (
                    <li key={`${field.tab}:${field.label}`}>
                      <button type="button" className="text-left underline underline-offset-2" onClick={() => selectTabRef.current?.(field.tab)}>{tabName[field.tab]}: {field.label}</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : <p role="status" className="text-muted-foreground">{unsaved ? t('unsaved') : ''}</p>}
        </div>
        <div className="flex items-center gap-3">
          <Link href={hiringDefaultsHref} className={buttonVariants({ variant: 'outline' })}>{readOnly ? t('close') : tRoot('hiringDefaults.cancel')}</Link>
          {readOnly
            ? editable && initial.id !== null && <Link href={editHiringTemplateHref(initial.id)} className={buttonVariants()}>{tRoot('hiringDefaults.edit')}</Link>
            // Both words take the same space, so Cancel stays where it is while the form is saved.
            : <Button type="button" className="min-w-28" aria-busy={pending && nextFor === null} disabled={busy} onClick={save}>{(pending && nextFor === null) || saved ? t('saving') : tRoot('hiringDefaults.save')}</Button>}
        </div>
      </div>
    </div>
  );
}
