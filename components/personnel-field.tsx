'use client';
import { createContext, useContext, type ComponentProps, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Field, inputCls } from '@/components/ui';
import { personnelDisplay, personnelFormLabel, personnelFormRequired, type PersonnelFormContext, type PersonnelFormMode } from '@/lib/personnel-form-contract';

/**
 * Board 85115f2d: the draft form is also the form of a Hiring Default Template. `null` (every other screen) changes
 * nothing. On a template no field is required, an unset choice reads "Not set", and `lockNote` names the fields a template
 * cannot fill in: those show a grey box with the reason. The server drops such a value whatever this form shows
 * (lib/hiring-template-schema.ts owns the rule; components/hiring-template-fields.tsx provides this context).
 */
export type TemplateFormValue = { lockNote: (fieldId: string) => string | null };
export const TemplateFormContext = createContext<TemplateFormValue | null>(null);
export const useTemplateForm = () => useContext(TemplateFormContext);

const LockedBox = ({ fieldId, note }: { fieldId: string; note: string }) => (
  <input {...personnelDisplay(fieldId)} data-template-locked className={`${inputCls} bg-muted/50 text-muted-foreground`} value={note} readOnly disabled />
);

/** For a control that draws its own label: the grey box in its place on a template that cannot fill it in, else null. */
export function useLockedTemplateField(fieldId: string): ReactNode {
  const t = useTranslations();
  const note = useTemplateForm()?.lockNote(fieldId);
  if (!note) return null;
  return <Field label={personnelFormLabel(fieldId, (key, fallback) => (t.has(key) ? t(key) : fallback))}><LockedBox fieldId={fieldId} note={note} /></Field>;
}

/** A tick box has no third state, so a template asks the same question with "Not set", "Yes" and "No". */
export function TemplateYesNoField({ fieldId, value, onChange, hint }: { fieldId: string; value: string | undefined; onChange: (value: string) => void; hint?: string }) {
  const t = useTranslations();
  return (
    <Field label={personnelFormLabel(fieldId, (key, fallback) => (t.has(key) ? t(key) : fallback))}>
      <select {...personnelDisplay(fieldId)} className={inputCls} title={hint} value={value === 'yes' || value === 'no' ? value : ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t('people.detail.optionNotSet')}</option>
        <option value="yes">{t('people.wizard.yes')}</option>
        <option value="no">{t('people.wizard.no')}</option>
      </select>
    </Field>
  );
}

/** The existing layout and children stay intact; presentation comes from the same descriptor as imports. */
/** `labelKey` names a category-specific caption for the same field (b6dbadc5: the Top-up rate boxes). */
export function PersonnelField({fieldId,mode='edit',context,labelKey,...props}:Omit<ComponentProps<typeof Field>,'label'|'required'> & {fieldId:string;mode?:PersonnelFormMode;context?:PersonnelFormContext;labelKey?:string}) {
  const t=useTranslations();
  const template=useTemplateForm();
  const label=labelKey&&t.has(labelKey)?t(labelKey):personnelFormLabel(fieldId,(key,fallback)=>t.has(key)?t(key):fallback);
  const locked=template?.lockNote(fieldId);
  if(locked)return <Field className={props.className} label={label}><LockedBox fieldId={fieldId} note={locked} /></Field>;
  return <Field {...props} requiredAriaLabel={props.requiredAriaLabel ?? t('people.detail.requiredField')} label={label} required={!template&&personnelFormRequired(fieldId,mode,context)} />;
}
