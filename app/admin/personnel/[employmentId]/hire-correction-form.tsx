'use client';
import {HIRE_INFORMATION_FORM_IDS,HIRE_INFORMATION_FORM_FIELDS} from '@/lib/hire-information-form-contract';
import {DateField} from '@/components/ui/date-field';
import {EMPLOYMENT_INFORMATION_ROW,EMPLOYMENT_INFORMATION_HEADER} from '@/lib/employment-information-layout';
import {PaymentMethodField} from '@/components/payment-method-field';
import type {HireEmploymentInformationField} from '@/core/hire-employment-information';
import type {PaymentMethod} from '@/lib/payment-methods';
import {DerivedOrganisationFields,useDerivedOrganisation} from '@/components/derived-organisation-fields';
import {BusinessGroupBox} from '@/components/business-group-field';
import {businessGroupState} from '@/lib/business-group-state';
import {cn} from '@/lib/utils';
import {ChoiceSelect} from '@/components/ui/choice-select';
import {legacyChoice} from '@/components/ui/choice-options';

// c063eea9 — client half of "Correct hire details" on the Hired row.
//
// Every value, option list and later-record label is resolved and translated by the server page
// (core/hire-correction.ts hireCorrectionView); this island owns only the selections, the reason and the
// confirmation. It posts ONLY the fields HR changed — an untouched select has no `name`, so it cannot
// overwrite a value somebody else corrected after this form was rendered — and the service reads only the
// six allow-listed field names in any case.
import { useMemo, useRef, useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { personnelControl, personnelCarry, personnelWorkflowCarry, personnelWorkflowInput, personnelWorkflowControl, personnelFormWidget, personnelFormField, personnelFormLabel, personnelFormRequired } from '@/lib/personnel-form-contract';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { correctHireDetailsAction,saveMovementPageAction } from './actions';

const HIRE_FORM_IDS = {
  "businessUnitId": "employment.organisation_assignment.businessunitname",
  "departmentId": "employment.organisation_assignment.departmentname",
  "positionId": "employment.organisation_assignment.positionname",
  "costCenterId": "employment_history.original_hire_details_and_corrections.costcenterid",
  "locationId": "attendance.work_location_and_shift_arrangement.locationid",
  "managerEmploymentId": "employment.direct_superior_and_history.superioremploymentid"
} as const;
const hireField=(name:keyof typeof HIRE_FORM_IDS)=>HIRE_FORM_IDS[name];
export type HireCorrectionOption = { id: string; name: string };

export type HireCorrectionFormField = {
  /** The form name — one of core/hire-correction.ts HIRE_CORRECTION_FIELDS. */
  field: keyof typeof HIRE_FORM_IDS;
  label: string;
  /** Department cannot be cleared (it is NOT NULL on the assignment). */
  required: boolean;
  currentId: string | null;
  currentLabel: string | null;
  originalLabel: string | null;
  options: HireCorrectionOption[];
  /** Later records that carried this field forward, already labelled ("Promotion 2025-01-01"). */
  carriesInto: string[];
  /** The later record that set this field explicitly, already labelled; the correction stops before it. */
  stoppedBy: string | null;
  /** The employee's current record still holds the hire value, so it changes too. */
  reachesCurrent: boolean;
};

export type HireInformationControl={field:HireEmploymentInformationField;label:string;value:string|null;display:string;type:'date'|'select'|'number'|'text';required?:boolean;fieldId?:string;options?:HireCorrectionOption[]};

const selectCls =
  'flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-sm shadow-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20';
/** As tall as the box beside it, once the columns stand side by side (44 px on a touch screen, app/globals.css). */
const BESIDE_A_BOX = 'sm:flex sm:min-h-9 sm:items-center sm:pointer-coarse:min-h-11';
const btnPrimary =
  'inline-flex h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary/90 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50';
const btnGhost =
  'inline-flex h-9 items-center justify-center gap-2 rounded-md border border-border bg-transparent px-4 py-2 text-sm font-medium transition hover:bg-accent';

export function HireCorrectionForm({
  employmentId,
  heading,
  fields,
  salaryAtHire,
  information=[],
  contextFields=[],
  paymentMethodAtHire,
  endDate:savedEndDate,
  cancelHref,
  pageContext,
}: {
  employmentId: string;
  /** "Hired · 2024-03-01" */
  heading: string;
  fields: HireCorrectionFormField[];
  salaryAtHire?: { amount: string; currency: string };
  information?:HireInformationControl[];
  contextFields?:{field:string;label:string;value:string|null}[];
  paymentMethodAtHire?:PaymentMethod|null;
  /** 2260a06b — the current Employee Type's end date (Contract End Date / Internship End Date). */
  endDate?: { field: 'contractEndDate' | 'internshipEndDate'; value: string | null };
  cancelHref: string;
  pageContext?:import('@/lib/personnel-movement-navigation').MovementPageContext;
}) {
  const [informationValues,setInformationValues]=useState<Record<string,string>>(()=>Object.fromEntries(information.map(field=>[field.field,field.value??''])));
  const informationChanged=information.filter(field=>(informationValues[field.field]||null)!==field.value);
  const informationLabel=(field:HireInformationControl,value:string|null)=>field.options?.find(option=>option.id===value)?.name??value??'—';
  const derivedOrganisation=useDerivedOrganisation({employmentId,companyId:informationValues.companyId||undefined,asOf:informationValues.hiredOn||undefined});
  // The Business Group row is there from the first paint and keeps its place whatever Group structure answers. The last
  // answer stays while a new date is read: it is about this employment, so another date only asks the same question again.
  const groupRead=derivedOrganisation.loading?derivedOrganisation.last??{data:undefined,failed:false}:derivedOrganisation;
  const businessGroup=businessGroupState(groupRead);
  const editableFields=fields.filter(field=>field.field!=='businessUnitId'||businessGroup.kind==='choose');
  const t = useTranslations('people.detail.movement.hireCorrection');
  const tOrganisation = useTranslations('derivedOrganisation');
  const tRoot=useTranslations();
  const fieldLabel=(field:keyof typeof HIRE_FORM_IDS)=>personnelFormLabel(hireField(field),(key,fallback)=>tRoot.has(key)?tRoot(key):fallback);
  const reasonLabel=personnelFormLabel('employment_history.original_hire_details_and_corrections.reason',(key,fallback)=>tRoot.has(key)?tRoot(key):fallback);
  const formRef = useRef<HTMLFormElement>(null);
  const [pageError,pageAction,pagePending]=useActionState(saveMovementPageAction,null);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.field, f.currentId ?? ''])),
  );
  const [reason, setReason] = useState('');
  const [paymentMethod,setPaymentMethod]=useState<string>(paymentMethodAtHire??'');
  const methodChanged=paymentMethod!==(paymentMethodAtHire??'');
  const [salary, setSalary] = useState(salaryAtHire?.amount ?? '');
  const salaryChanged = !!salaryAtHire && salary !== '' && Number(salary) !== Number(salaryAtHire.amount);
  const salaryLabel = tRoot('people.detail.movement.field.basicSalary');
  const chosenType=informationValues.employmentType;
  const endField=chosenType==='contract'?'contractEndDate':chosenType==='intern'?'internshipEndDate':chosenType?null:savedEndDate?.field;
  const endDate=endField?{field:endField,value:savedEndDate?.field===endField?savedEndDate.value:null}:undefined;
  const endDateId = endDate?.field === 'contractEndDate' ? 'employment.employment_dates_and_service.contractenddate' : 'employment.draft_only_employment_fields.internshipenddate';
  const [endValues,setEndValues]=useState<Record<string,string>>(()=>savedEndDate?{[savedEndDate.field]:savedEndDate.value??''}:{});
  const endValue=endField?endValues[endField]??'':'';
  const setEndValue=(value:string)=>{if(endField)setEndValues(previous=>({...previous,[endField]:value}));};
  const endChanged = !!endDate && (endValue || null) !== endDate.value;
  const endLabel = endDate ? personnelFormLabel(endDateId,(key,fallback)=>tRoot.has(key)?tRoot(key):fallback) : '';

  const changed = useMemo(
    () => editableFields.filter((f) => (values[f.field] || null) !== f.currentId),
    [fields, values, businessGroup.kind],
  );

  /** Option label for an id, falling back to the field's own current label (an archived / out-of-scope value). */
  const labelOf = (f: HireCorrectionFormField, id: string | null): string => {
    if (!id) return t('noneValue');
    return f.options.find((o) => o.id === id)?.name ?? (id === f.currentId ? (f.currentLabel ?? id) : id);
  };

  /** Later records that take the correction, grouped so one record lists every field it takes. */
  const alsoChanges = useMemo(() => {
    const byRecord = new Map<string, string[]>();
    for (const f of changed) {
      for (const r of f.carriesInto) byRecord.set(r, [...(byRecord.get(r) ?? []), fieldLabel(f.field)]);
    }
    return [...byRecord.entries()].map(([record, labels]) => t('recordFields', { record, fields: labels.join(', ') }));
  }, [changed, t]);

  // Whether a chosen Business Group is saved depends on the answer for the date on screen: wait for it.
  const groupPending = derivedOrganisation.loading && changed.some((f) => f.field === 'businessUnitId');
  const canReview = (changed.length > 0 || informationChanged.length>0 || salaryChanged || endChanged || methodChanged) && reason.trim().length > 0 && !groupPending;

  return (
    <form ref={formRef} aria-busy={pagePending} action={pageContext?pageAction:correctHireDetailsAction}>
      {pageContext&&<><input type="hidden" name="movementPage" value="correct-hire"/><input type="hidden" name="showCorrected" value={pageContext.showCorrected??''}/><input type="hidden" name="from" value={pageContext.from??''}/></>}
      {pageError&&<p role="alert" className="px-4 py-3 text-sm text-destructive">{pageError}</p>}
      <input type="hidden" name="employmentId" value={employmentId} />
      <input {...personnelCarry('employment_history.original_hire_details_and_corrections.reason')} value={reason} />
      {HIRE_INFORMATION_FORM_FIELDS.map(field=>informationChanged.some(item=>item.field===field)&&<input key={field} {...personnelWorkflowCarry(HIRE_INFORMATION_FORM_IDS[field],'hireInformation')} value={informationValues[field]??''}/>)}
      {/* ONLY the changed fields are posted. An untouched select carries no name. */}
      {changed.map((f) => (
        <input key={f.field} {...personnelWorkflowCarry(hireField(f.field),'hireCorrection')} value={values[f.field] ?? ''} />
      ))}

      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-border px-4 py-3">
        <span className="text-sm text-muted-foreground">{heading}</span>
      </div>

      <div className={EMPLOYMENT_INFORMATION_HEADER}>
        <div className="font-medium">{t('colField')}</div>
        <div className="font-medium">{tRoot('people.detail.movement.detail.beforeChanges')}</div>
        <div className="font-medium">{tRoot('people.detail.movement.detail.afterChanges')}</div>
      </div>

      <div className="divide-y divide-border">
        {HIRE_INFORMATION_FORM_FIELDS.map(key=>{
          const field=information.find(item=>item.field===key);if(!field)return null;
          const fieldId=HIRE_INFORMATION_FORM_IDS[key];
          const choice=personnelFormWidget(fieldId)==='choice',date=personnelFormField(fieldId).type==='date';
          const caption = key === 'hiredOn'
            ? `${tRoot('people.informationCorrection.effectiveDate')} (${field.label})`
            : personnelFormLabel(fieldId,(label,fallback)=>tRoot.has(label)?tRoot(label):fallback);
          // Controlled values carry no form name. Only the changed hidden facts above are submitted.
          return <div key={key} className={EMPLOYMENT_INFORMATION_ROW}>
            <label htmlFor={'hire-information-'+key} className="text-sm text-muted-foreground">{caption}</label>
            <div className="text-sm">{field.display}</div>
            {date?<DateField {...personnelWorkflowControl(fieldId,'hireInformation','draft')} id={'hire-information-'+key} value={informationValues[key]??''} label={caption} onChange={event=>setInformationValues(previous=>({...previous,[key]:event.target.value}))} className={selectCls}/>:!choice?<input {...personnelWorkflowInput(fieldId,'hireInformation','draft')} id={'hire-information-'+key} value={informationValues[key]??''} onChange={event=>setInformationValues(previous=>({...previous,[key]:event.target.value}))} className={selectCls}/>:
            // 9d152a92 — the 5-choice rule: fewer than 5 options is a plain select, 5 or more opens with a search box.
            // The None row and a stored value the list no longer offers are shown but not counted.
            <ChoiceSelect {...personnelWorkflowControl(fieldId,'hireInformation','draft')} id={'hire-information-'+key} value={informationValues[key]??''} onChange={next=>setInformationValues(previous=>({...previous,[key]:next}))} className={selectCls}
              blank={field.required?null:t('none')}
              legacy={legacyChoice(field.value,(field.options??[]).map(option=>({value:option.id,label:option.name})),()=>field.display)}
              options={(field.options??[]).map(option=>({value:option.id,label:option.name}))}/>}
          </div>;
        })}
      </div>
      <div className="divide-y divide-border border-t border-border">
        {fields.map((f) => {
          const isChanged = changed.includes(f);
          const value = values[f.field] ?? '';
          const known = !value || f.options.some((o) => o.id === value);
          // This row has a caption under its box: the two texts beside it line up with the box, not with the middle.
          const isGroup = f.field === 'businessUnitId';
          // 9d152a92 — the 5-choice rule; None and the "unavailable" current row are not counted.
          const list = (
            <ChoiceSelect {...personnelControl(hireField(f.field),'draft')}
              aria-label={fieldLabel(f.field)}
              value={value}
              onChange={(next) => setValues((prev) => ({ ...prev, [f.field]: next }))}
              className={selectCls}
              blank={personnelFormRequired(hireField(f.field),'record') ? null : t('none')}
              legacy={known ? null : { value, label: t('unavailable', { name: f.currentLabel ?? value }) }}
              options={f.options.map((o) => ({ value: o.id, label: o.name }))}
            />
          );
          return (
            <div
              key={f.field}
              className={cn(EMPLOYMENT_INFORMATION_ROW, isGroup && 'sm:items-start', isChanged && 'bg-primary/5')}
            >
              <div className={cn('flex items-center gap-2 text-sm text-muted-foreground', isGroup && BESIDE_A_BOX)}>
                <span>{fieldLabel(f.field)}</span>
                {isChanged && (
                  <span className="rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-primary">
                    {t('changed')}
                  </span>
                )}
              </div>
              <div className={cn('text-sm text-foreground', isGroup && BESIDE_A_BOX)}>{f.currentLabel ?? '—'}</div>
              {isGroup ? (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <BusinessGroupBox state={businessGroup} stored={f.currentLabel} chooseCaption={tOrganisation('preparation')}>{list}</BusinessGroupBox>
                </div>
              ) : list}
            </div>
          );
        })}
      </div>

      {changed.length > 0 && (
        <div className="mx-4 mt-4 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="font-semibold">{t('laterTitle')}</p>
          {changed.every((f) => f.carriesInto.length === 0 && !f.stoppedBy) ? (
            <p className="mt-1">{t('laterNone')}</p>
          ) : (
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {changed.flatMap((f) => [
                ...f.carriesInto.map((r, i) => (
                  <li key={`${f.field}-c-${i}`}>{t('laterCarries', { record: r, field: fieldLabel(f.field) })}</li>
                )),
                ...(f.stoppedBy
                  ? [
                      <li key={`${f.field}-s`} className="opacity-80">
                        {t('laterStops', { record: f.stoppedBy, field: fieldLabel(f.field) })}
                      </li>,
                    ]
                  : []),
              ])}
            </ul>
          )}
        </div>
      )}

      {!!contextFields.length&&<div className="divide-y divide-border border-t border-border">{contextFields.filter(field=>field.field!==endField).map(field=><div key={field.field} className={EMPLOYMENT_INFORMATION_ROW}>
        <div className="text-sm text-muted-foreground">{field.label}</div><div className="text-sm">{field.value??'—'}</div><div className="text-sm text-muted-foreground">{field.value??'—'}</div>
      </div>)}</div>}
      {paymentMethodAtHire!==undefined&&<div className={EMPLOYMENT_INFORMATION_ROW}>
        <div className="text-sm text-muted-foreground">{tRoot('people.detail.paymentMethod')}</div>
        <div className="text-sm">{paymentMethodAtHire?tRoot('people.detail.paymentMethod_'+paymentMethodAtHire):'—'}</div>
        <div><PaymentMethodField mode="controlled" value={paymentMethod} onChange={setPaymentMethod}/>{methodChanged&&<input {...personnelWorkflowCarry('payroll.payment_method_and_payroll_policy.paymentmethod','hireCorrection')} value={paymentMethod}/>}</div>
      </div>}

      <label className="block px-4 pt-4">
        <span className="mb-1 block text-sm font-medium text-foreground">
          {reasonLabel} <span className="text-destructive">{t('required')}</span>
        </span>
        <textarea {...personnelControl('employment_history.original_hire_details_and_corrections.reason','draft')}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          maxLength={500}
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring dark:bg-input/30"
        />
      </label>

      {salaryAtHire && <label className="mx-4 mt-4 block space-y-1 text-sm">
        <span>{salaryLabel} ({salaryAtHire.currency})</span>
        <input {...personnelWorkflowInput('payroll.basic_salary_and_salary_history.basicsalary', 'hireCorrection')}
          name={salaryChanged ? 'hireBasicSalary' : undefined}
          className={selectCls} value={salary} onChange={event => setSalary(event.target.value)} />
      </label>}

      {endDate && <label className="mx-4 mt-4 block space-y-1 text-sm">
        <span>{endLabel}</span>
        {/* Posted only when changed, like every other field on this form. */}
        <input {...personnelWorkflowInput(endDateId, 'hireCorrection')}
          name={endChanged ? endDate.field : undefined}
          className={selectCls} value={endValue} onChange={event => setEndValue(event.target.value)} />
      </label>}

      <div className="mt-4 flex items-center justify-end gap-2 border-t border-border p-4">
        <a href={cancelHref} className={btnGhost}>
          {t('cancel')}
        </a>
        <AlertDialog.Root>
          <AlertDialog.Trigger asChild>
            <button type="button" className={btnPrimary} disabled={!canReview}>
              {t('review')}
            </button>
          </AlertDialog.Trigger>
          <AlertDialog.Portal>
            <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
            <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg">
              <AlertDialog.Title className="text-base font-semibold">{t('confirmTitle')}</AlertDialog.Title>
              <p className="mt-1 text-sm font-medium text-foreground">{heading}</p>
              <AlertDialog.Description asChild>
                <div className="mt-4 divide-y divide-border rounded-md border border-border text-sm">
                  {informationChanged.map(field=><div key={field.field} className="px-3 py-2">{field.label} · {field.display} → {informationLabel(field,informationValues[field.field]||null)}</div>)}
                  {methodChanged&&<div className="px-3 py-2">{tRoot('people.detail.paymentMethod')} · {paymentMethodAtHire?tRoot('people.detail.paymentMethod_'+paymentMethodAtHire):'—'} → {paymentMethod?tRoot('people.detail.paymentMethod_'+paymentMethod):'—'}</div>}
                  {salaryChanged && salaryAtHire && <div className="px-3 py-2">
                    {salaryLabel} ({salaryAtHire.currency}) · {salaryAtHire.amount} → {salary}
                  </div>}
                  {endChanged && endDate && <div className="px-3 py-2">
                    {endLabel} · {endDate.value ?? '—'} → {endValue || '—'}
                  </div>}
                  {changed.map((f) => (
                    <div key={f.field} className="px-3 py-2">
                      <span className="text-muted-foreground">{fieldLabel(f.field)}:</span>{' '}
                      <span>{labelOf(f, f.currentId)}</span> <span aria-hidden>→</span>{' '}
                      <span className="font-semibold">{labelOf(f, values[f.field] || null)}</span>
                    </div>
                  ))}
                  <div className="px-3 py-2">
                    <span className="text-muted-foreground">{t('alsoChanges')}</span>{' '}
                    {alsoChanges.length ? alsoChanges.join('; ') : t('alsoChangesNone')}
                  </div>
                  <div className="px-3 py-2">
                    <p className="text-muted-foreground">{t('currentInfo')}</p>
                    <ul className="mt-1 space-y-0.5">
                      {changed.map((f) => (
                        <li key={f.field}>
                          {f.reachesCurrent
                            ? t('currentChanges', { field: fieldLabel(f.field) })
                            : f.stoppedBy
                              ? t('currentUnchanged', { field: fieldLabel(f.field), record: f.stoppedBy })
                              : t('currentUnchangedPlain', { field: fieldLabel(f.field) })}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </AlertDialog.Description>
              <p className="mt-3 text-sm text-muted-foreground">{t('confirmNote')}</p>
              <div className="mt-5 flex justify-end gap-2">
                <AlertDialog.Cancel asChild>
                  <button type="button" className={btnGhost}>
                    {t('cancel')}
                  </button>
                </AlertDialog.Cancel>
                <AlertDialog.Action asChild>
                  <button type="button" className={btnPrimary} onClick={() => formRef.current?.requestSubmit()}>
                    {t('save')}
                  </button>
                </AlertDialog.Action>
              </div>
            </AlertDialog.Content>
          </AlertDialog.Portal>
        </AlertDialog.Root>
      </div>
      {/* The parent company, the reference date and the version. Folded, and there before the answer: its height is not
          known until then, and another card with fields of its own stands below this one. */}
      <details className="border-t border-border px-4 py-3 text-sm">
        <summary className="cursor-pointer">{tOrganisation('title')}</summary>
        <div className="mt-2">
          <DerivedOrganisationFields state={{data:groupRead.data,failed:groupRead.failed,loading:businessGroup.kind==='waiting'}}/>
        </div>
      </details>
    </form>
  );
}
