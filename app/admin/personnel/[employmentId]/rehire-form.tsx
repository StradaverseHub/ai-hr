'use client';
// Board 511aa74a — New Event → Rehired. The previous period's values start the form; HR changes only what is
// different. Saving starts a NEW employment for the same person (core/rehire.ts); the previous period is not
// changed. Every option list is pre-loaded and pre-translated by the server page; the service re-checks all.
// Board a1412a3d — the Employee ID is a choice: Keep existing Employee ID (the default; the previous ID, read-only)
// or Use new Employee ID (a box, required; read-only with the next running number when the company's numbering
// forbids manual entry). The choice and the typed ID are React state, so they survive a refused Save and a switch
// back and forth; a refusal about the Employee ID is shown under it.
import { useActionState, useState, type KeyboardEvent } from 'react';
import { useTranslations } from 'next-intl';
import { ActionButton } from '@/components/ui/action-button';
import { DateField } from '@/components/ui/date-field';
import { CurrencySelect } from '@/components/currency-select';
import { ChoiceSelect, type ChoiceSelectOption } from '@/components/ui/choice-select';
import { formatDmy } from '@/lib/date-display';
import { personnelFormLabel, personnelInput, personnelWorkflowCarry, personnelWorkflowControl, personnelWorkflowInput } from '@/lib/personnel-form-contract';
import { MOVEMENT_FORM_IDS } from '@/lib/movement-form-contract';
import type { EmployeeIdRule } from '@/lib/employee-id-mode';
import { normalizeEmployeeCode } from '@/lib/employee-code';
import { rehireEmploymentAction, type RehireActionState } from './rehire-actions';

type Option = { id: string; name: string };
type OrgScope = { departments: Option[]; positions: Option[]; businessUnits: Option[] };

export type RehireFormValues = {
  companyId: string;
  departmentId: string | null;
  positionId: string | null;
  businessUnitId: string | null;
  employmentType: string;
  gradeId: string | null;
  basicSalary: string | null;
  currency: string | null;
  managerEmploymentId: string | null;
};

export type RehireFormProps = {
  /** The previous (resigned) period this event is recorded on. */
  employmentId: string;
  /** The Rehired catalogue code posted as the event type. */
  kindCode: string;
  personName: string;
  previousEmployeeCode: string | null;
  previousStart: string;
  previousEnd: string | null;
  /** The effective date must be after this date. */
  notOnOrBefore: string | null;
  defaults: RehireFormValues;
  companies: Option[];
  orgByCompany: Record<string, OrgScope>;
  grades: Option[];
  managers: (Option & { companyId: string })[];
  employmentTypes: { value: string; label: string }[];
  employeeIdRules: Record<string, EmployeeIdRule>;
  cancelHref: string;
};

const inputCls =
  'flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-sm shadow-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 read-only:bg-muted/40';
const btnPrimary =
  'inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary/90 active:scale-[0.98] disabled:opacity-50';
const btnGhost =
  'inline-flex h-9 items-center justify-center gap-2 rounded-md border border-border bg-transparent px-4 py-2 text-sm font-medium transition hover:bg-accent';
const movementField = (name: keyof typeof MOVEMENT_FORM_IDS) => MOVEMENT_FORM_IDS[name];
type EmployeeIdChoice = 'keep' | 'new';
const EMPLOYEE_CODE_FIELD = 'profile.personal_details.employeecode';
const GROUP_JOIN_DATE_FIELD = 'employment.employment_dates_and_service.hiredon';

/** The day after a 'YYYY-MM-DD' date (pure UTC arithmetic). */
function dayAfter(d: string): string {
  const ms = Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return new Date(ms + 86_400_000).toISOString().slice(0, 10);
}

export function RehireEventForm(props: RehireFormProps) {
  const t = useTranslations('people.detail.movement.rehire');
  const tPay = useTranslations('people.detail');
  const label = (id: string) => personnelFormLabel(id, (key, fallback) => key.startsWith('people.detail.') && tPay.has(key.slice(14)) ? tPay(key.slice(14)) : fallback);
  const [failure, action, pending] = useActionState<RehireActionState, FormData>(rehireEmploymentAction, null);
  const error = failure && failure.field === null ? failure.message : null;
  // The refusal under the Employee ID stays until HR changes the choice or the typed ID (or saves again).
  const [answered, setAnswered] = useState<RehireActionState>(null);
  const employeeIdError = failure?.field === 'employeeCode' && answered !== failure ? failure.message : null;
  const firstDay = props.notOnOrBefore ? dayAfter(props.notOnOrBefore) : '';
  const [effectiveDate, setEffectiveDate] = useState(firstDay);
  const [companyId, setCompanyId] = useState(props.defaults.companyId);
  const scope: OrgScope = props.orgByCompany[companyId] ?? { departments: [], positions: [], businessUnits: [] };
  const rule = props.employeeIdRules[companyId];
  const codeEditable = !rule?.hasConfig || rule.allowManualOverride;
  // Keep is the default whenever the previous period has an Employee ID to keep.
  const canKeep = !!props.previousEmployeeCode;
  const [choice, setChoice] = useState<EmployeeIdChoice>(canKeep ? 'keep' : 'new');
  const keepId = canKeep && choice === 'keep';
  // What HR typed for Use new. Kept while Keep is selected, so switching back shows it again.
  const [typedCode, setTypedCode] = useState('');
  const newCode = codeEditable ? typedCode : (rule?.sampleCode ?? '');
  const employeeIdMode = keepId ? 'keep' : codeEditable ? 'manual' : 'auto';
  const willUse = keepId ? props.previousEmployeeCode : normalizeEmployeeCode(newCode) || null;
  const choose = (next: EmployeeIdChoice) => { if (next === 'keep' && !canKeep) return; if (next !== choice) setAnswered(failure); setChoice(next); };
  const arrows = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key) || !canKeep) return;
    event.preventDefault();
    const next: EmployeeIdChoice = choice === 'keep' ? 'new' : 'keep';
    choose(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-employee-id-choice="${next}"]`)?.focus();
  };
  const optionCls = (on: boolean) =>
    'flex w-full items-start gap-3 rounded-md border px-3 py-2.5 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-60 ' +
    (on ? 'border-primary bg-primary/5' : 'border-border bg-card hover:bg-muted/40');
  const dot = (on: boolean) => (
    <span aria-hidden className={'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ' + (on ? 'border-primary' : 'border-muted-foreground/60')}>
      {on && <span className="h-2 w-2 rounded-full bg-primary" />}
    </span>
  );
  const keep = (options: Option[], value: string | null) => (value && options.some((o) => o.id === value) ? value : '');
  // 9d152a92 — every list here follows the 5-choice rule: fewer than 5 choices is a plain select, 5 or more opens
  // with a search box. The company-scoped lists keep their per-company key, so each company's list decides afresh.
  const rows = (options: Option[]): ChoiceSelectOption[] => options.map((o) => ({ value: o.id, label: o.name }));
  const managers = props.managers.filter((m) => m.companyId === companyId || companyId === props.defaults.companyId);

  return (
    <form action={action} aria-busy={pending} className="space-y-0">
      <input type="hidden" name="employmentId" value={props.employmentId} />
      <input {...personnelWorkflowCarry(movementField('kind'), 'movement')} value={props.kindCode} />
      <input type="hidden" name="employeeIdMode" value={employeeIdMode} />
      {error && <p role="alert" className="border-b border-border bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}
      <p data-testid="rehire-intro" className="m-4 rounded-md border border-primary/30 bg-primary/5 px-4 py-3 text-sm text-foreground">
        {t('intro', {
          name: props.personName,
          code: props.previousEmployeeCode ?? '—',
          start: formatDmy(props.previousStart),
          end: props.previousEnd ? formatDmy(props.previousEnd) : '—',
        })}
      </p>
      <div className="grid grid-cols-1 gap-3 px-4 pb-4 sm:grid-cols-3">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t('effectiveDate')}
          <DateField
            {...personnelWorkflowControl(movementField('effectiveDate'), 'movement', 'record')}
            defaultValue={firstDay}
            onChange={(event) => setEffectiveDate(event.target.value)}
            className={inputCls}
            label={t('effectiveDate')}
          />
          {props.notOnOrBefore && <span>{t('effectiveDateHint', { date: formatDmy(props.notOnOrBefore) })}</span>}
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t('groupJoinDate')}
          <input
            {...personnelInput(GROUP_JOIN_DATE_FIELD, 'edit')}
            key={effectiveDate}
            defaultValue={effectiveDate}
            className={inputCls}
          />
          <span>{t('groupJoinDateHint')}</span>
        </label>
        <fieldset data-testid="rehire-employee-id" className="flex flex-col gap-2 rounded-md border border-border p-3 sm:col-span-3"
          aria-describedby={employeeIdError ? 'rehire-employee-id-error' : undefined}>
          <legend id="rehire-employee-id-title" className="px-1 text-sm font-semibold text-foreground">{t('employeeIdTitle')}</legend>
          <div role="radiogroup" aria-labelledby="rehire-employee-id-title" onKeyDown={arrows} className="flex flex-col gap-2">
            <div className={optionCls(keepId)}>
              <button type="button" role="radio" aria-checked={keepId} data-employee-id-choice="keep" disabled={!canKeep}
                tabIndex={keepId || !canKeep ? 0 : -1} onClick={() => choose('keep')}
                className="flex flex-1 items-start gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed">
                {dot(keepId)}
                <span className="flex flex-col gap-1">
                  <span className="font-medium text-foreground">{t('keepOption')}</span>
                  <span className="text-xs text-muted-foreground">{canKeep ? t('keepHint') : t('keepUnavailable')}</span>
                  {canKeep && <code data-testid="rehire-previous-employee-id" className="w-fit rounded border border-border bg-muted/50 px-2 py-0.5 font-mono text-xs text-foreground">{props.previousEmployeeCode}</code>}
                </span>
              </button>
            </div>
            <div className={optionCls(!keepId)}>
              <div className="flex flex-1 flex-col gap-2">
                <button type="button" role="radio" aria-checked={!keepId} data-employee-id-choice="new"
                  tabIndex={!keepId ? 0 : -1} onClick={() => choose('new')}
                  className="flex items-start gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
                  {dot(!keepId)}
                  <span className="flex flex-col gap-1">
                    <span className="font-medium text-foreground">{t('newOption')}</span>
                    <span className="text-xs text-muted-foreground">{t('newHint')}</span>
                  </span>
                </button>
                {!keepId && (
                  <label className="ml-7 flex flex-col gap-1 text-xs text-muted-foreground">
                    {t('employeeCode')}
                    <input
                      {...personnelInput(EMPLOYEE_CODE_FIELD, 'record', { manualEmployeeCode: codeEditable })}
                      value={newCode}
                      readOnly={!codeEditable}
                      placeholder={t('newIdPlaceholder')}
                      aria-invalid={employeeIdError ? true : undefined}
                      aria-describedby={employeeIdError ? 'rehire-employee-id-error' : undefined}
                      onChange={(event) => { setTypedCode(event.target.value); setAnswered(failure); }}
                      className={inputCls + (employeeIdError ? ' border-destructive' : '')}
                    />
                    <span>{!rule?.hasConfig ? t('employeeCodeManualHint') : codeEditable ? t('employeeCodeHint') : t('employeeCodeAutoHint')}</span>
                  </label>
                )}
              </div>
            </div>
          </div>
          {employeeIdError && <p id="rehire-employee-id-error" role="alert" className="text-xs text-destructive">{employeeIdError}</p>}
          {willUse && !employeeIdError && (
            <p data-testid="rehire-will-use" className="rounded-md border border-emerald-600/30 bg-emerald-600/10 px-3 py-2 text-xs text-foreground">
              {t.rich(keepId || codeEditable ? 'willUse' : 'willUseNext', { code: willUse, b: (chunks) => <strong className="font-mono">{chunks}</strong> })}
            </p>
          )}
        </fieldset>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {label(movementField('companyId'))}
          <ChoiceSelect {...personnelWorkflowControl(movementField('companyId'), 'movement', 'edit')} value={companyId} onChange={setCompanyId} className={inputCls}
            options={rows(props.companies)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {label(movementField('businessUnitId'))}
          <ChoiceSelect key={`bu-${companyId}`} {...personnelWorkflowControl(movementField('businessUnitId'), 'movement', 'edit')} defaultValue={keep(scope.businessUnits, props.defaults.businessUnitId)} className={inputCls}
            blank={t('none')} options={rows(scope.businessUnits)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {label(movementField('departmentId'))}
          <ChoiceSelect key={`dept-${companyId}`} {...personnelWorkflowControl(movementField('departmentId'), 'movement', 'edit')} defaultValue={keep(scope.departments, props.defaults.departmentId)} className={inputCls}
            blank={t('selectPlaceholder')} options={rows(scope.departments)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {label(movementField('positionId'))}
          <ChoiceSelect key={`pos-${companyId}`} {...personnelWorkflowControl(movementField('positionId'), 'movement', 'edit')} defaultValue={keep(scope.positions, props.defaults.positionId)} className={inputCls}
            blank={t('none')} options={rows(scope.positions)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {label(movementField('gradeId'))}
          <ChoiceSelect {...personnelWorkflowControl(movementField('gradeId'), 'movement', 'edit')} defaultValue={keep(props.grades, props.defaults.gradeId)} className={inputCls}
            blank={t('none')} options={rows(props.grades)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {label(movementField('employmentType'))}
          <ChoiceSelect {...personnelWorkflowControl(movementField('employmentType'), 'movement', 'edit')} defaultValue={props.defaults.employmentType} className={inputCls}
            options={props.employmentTypes} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {label(movementField('basicSalary'))}
          <input {...personnelWorkflowInput(movementField('basicSalary'), 'movement', 'edit')} defaultValue={props.defaults.basicSalary ?? ''} className={inputCls} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {label(movementField('currency'))}
          <CurrencySelect name={personnelWorkflowControl(movementField('currency'), 'movement', 'edit').name} value={props.defaults.currency} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {label(movementField('managerEmploymentId'))}
          <ChoiceSelect key={`mgr-${companyId}`} {...personnelWorkflowControl(movementField('managerEmploymentId'), 'movement', 'edit')} defaultValue={keep(managers, props.defaults.managerEmploymentId)} className={inputCls}
            blank={t('none')} options={rows(managers)} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground sm:col-span-3">
          {label(movementField('remarks'))}
          <input {...personnelWorkflowInput(movementField('remarks'), 'movement', 'edit')} maxLength={200} className={inputCls} />
        </label>
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-border p-4">
        <a href={props.cancelHref} className={btnGhost}>{t('cancel')}</a>
        <ActionButton actionKind="saving" className={btnPrimary}>{t('save')}</ActionButton>
      </div>
    </form>
  );
}
