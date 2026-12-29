'use client';

/**
 * Board 59c30760: the Work email of an existing employee, with Generate Email beside it. The address changes only when HR
 * presses the button, and nothing is saved until HR presses Save Changes.
 *
 * The card's form reads its inputs from the page (components/tab-save-scope.tsx), so the box stays an ordinary input: the button
 * writes into it and says so with the same event typing gives. The hidden mark beside it travels with the save; the server
 * believes it only when the template and the name give that address. The name is the one on Personal Details, saved or not.
 */
import { useRef } from 'react';
import { PersonnelField } from '@/components/personnel-field';
import { useWorkEmail, WorkEmailRow } from '@/components/work-email-field';
import type { WorkEmailSuggestion } from '@/core/work-email-generator';
import { personnelInput } from '@/lib/personnel-form-contract';
import { WORK_EMAIL_GENERATED_FIELD } from '@/lib/work-email-rule';

const nameOnTheForm = () => document.querySelector<HTMLInputElement>('form[data-save-section="person"] input[name="fullName"]')?.value.trim() ?? '';

export function WorkEmailRecordField({ employmentId, value, suggest, className }: {
  employmentId: string;
  value: string;
  suggest: (p: { employmentId: string; fullName: string }) => Promise<WorkEmailSuggestion>;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const workEmail = useWorkEmail({
    about: nameOnTheForm,
    ask: () => suggest({ employmentId, fullName: nameOnTheForm() }),
    fill: (email) => {
      if (!input.current) return;
      input.current.value = email;
      input.current.dispatchEvent(new Event('input', { bubbles: true }));
    },
    typedAtFirst: true,
  });
  return (
    <WorkEmailRow className={className} workEmail={workEmail} hint="press">
      {(generator) => (
        <>
          <PersonnelField fieldId="profile.contact_and_permanent_address.primaryemail" mode="record">
            <input {...personnelInput('profile.contact_and_permanent_address.primaryemail', 'record')} ref={input} defaultValue={value} {...generator} onChange={workEmail.typed} />
          </PersonnelField>
          <input type="hidden" name={WORK_EMAIL_GENERATED_FIELD} value={workEmail.generated ? '1' : ''} readOnly />
        </>
      )}
    </WorkEmailRow>
  );
}
