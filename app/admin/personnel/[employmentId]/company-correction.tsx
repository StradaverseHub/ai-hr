'use client';

// Board 9464bd56, moved here by f15cbbcc — correct the company an employee was hired into BY MISTAKE, while there is no
// activity yet. It used to sit on the Employment tab, the one control left in a section that is view only.
//
// Why it stands beside Correct hire details and is not one of its fields: `changeEmploymentCompany` can move an employee
// to a company in another country, asks for a Department of the new company, ends the reporting line to the old company's
// manager and starts the new company's tax selection. Correct hire details does none of the four.
//
// Two steps, as before. Step 1 is an address: the page reads the chosen company's own lists and draws step 2. Nothing is
// written until "Move … and save", and the service checks the gate, the permission and every choice again.
import Form from 'next/form';
import Link from 'next/link';
import { startTransition, useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { BusinessGroupBox } from '@/components/business-group-field';
import { PersonnelField } from '@/components/personnel-field';
import { btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { ChoiceSelect, type ChoiceSelectOption } from '@/components/ui/choice-select';
import type { BusinessGroupState } from '@/lib/business-group-state';
import { ORGANISATION_ASSIGNMENT_GRID, ORGANISATION_TEXT_BOX } from '@/lib/organisation-assignment-layout';
import { personnelControl, personnelWorkflowCarry } from '@/lib/personnel-form-contract';
import { movementPageHref, type MovementPageContext } from '@/lib/personnel-movement-navigation';
import { firstDirtyGuard } from '@/lib/unsaved-changes';
import { saveMovementPageAction } from './actions';
import { PerformanceMoves } from '../performance-moves';
import type { PerformanceMovesView } from '@/packs/performance/onehr/profile-change-preview-service';

export type CompanyCorrectionStep =
  | { step: 'choose'; companyId: string; companies: ChoiceSelectOption[] }
  | {
      step: 'move'; company: { id: string; name: string }; businessGroup: BusinessGroupState;
      departments: ChoiceSelectOption[]; businessUnits: ChoiceSelectOption[]; positions: ChoiceSelectOption[]; locations: ChoiceSelectOption[];
      performance: PerformanceMovesView;
    };
type Props = { employmentId: string; context: MovementPageContext };

export function CompanyCorrection({ employmentId, context, state }: Props & { state: CompanyCorrectionStep }) {
  return state.step === 'choose'
    ? <ChooseCompany employmentId={employmentId} context={context} state={state} />
    : <MoveCompany key={state.company.id} employmentId={employmentId} context={context} state={state} />;
}

function ChooseCompany({ employmentId, context, state }: Props & { state: Extract<CompanyCorrectionStep, { step: 'choose' }> }) {
  const t = useTranslations('people.detail.employmentInfo');
  return (
    // An in-app address change: what is already typed in Correct hire details below stays as it is.
    <Form action={movementPageHref(employmentId, 'correct-hire')} scroll={false} prefetch={false} className="space-y-4 p-4">
      {context.showCorrected === '1' && <input type="hidden" name="showCorrected" value="1" />}
      {context.from === 'org' && <input type="hidden" name="from" value="org" />}
      <div className={ORGANISATION_ASSIGNMENT_GRID}>
        <PersonnelField fieldId="employment.organisation_assignment.companyname" mode="record">
          {/* The page reads `companyChange`; the field's own name would be ignored, and Continue would do nothing. */}
          <ChoiceSelect {...personnelControl('employment.organisation_assignment.companyname', 'record')} name="companyChange"
            defaultValue={state.companyId} className={inputCls} options={state.companies} />
        </PersonnelField>
      </div>
      <button className={btnGhost}>{t('companyChangeContinue')}</button>
    </Form>
  );
}

function MoveCompany({ employmentId, context, state }: Props & { state: Extract<CompanyCorrectionStep, { step: 'move' }> }) {
  const t = useTranslations('people.detail');
  const [error, save, saving] = useActionState(saveMovementPageAction, null);
  // Held here, so a refusal leaves every choice as HR made it.
  const [choice, setChoice] = useState({ departmentId: '', businessUnitId: '', positionId: '', locationId: '' });
  const choose = (field: keyof typeof choice) => (value: string) => setChoice((now) => ({ ...now, [field]: value }));
  const none = t('employmentInfo.positionNone');
  return (
    <form aria-busy={saving} className="space-y-4 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const send = () => startTransition(() => save(data));
        // Saving leaves the page. Ask first when Correct hire details below holds something that is not saved.
        const unsaved = firstDirtyGuard();
        if (unsaved) unsaved.prompt(send); else send();
      }}>
      <input type="hidden" name="movementPage" value="company-correction" />
      <input type="hidden" name="showCorrected" value={context.showCorrected ?? ''} />
      <input type="hidden" name="from" value={context.from ?? ''} />
      <input type="hidden" name="employmentId" value={employmentId} />
      <input {...personnelWorkflowCarry('employment.organisation_assignment.companyname', 'companyCorrection')} value={state.company.id} />
      <div className={ORGANISATION_ASSIGNMENT_GRID}>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">{t('employmentInfo.companyCorrectionMovingTo')}</span>
          <span className={ORGANISATION_TEXT_BOX}><span className="min-w-0 break-words">{state.company.name}</span></span>
        </div>
        <PersonnelField fieldId="employment.organisation_assignment.departmentname" mode="record">
          <ChoiceSelect {...personnelControl('employment.organisation_assignment.departmentname', 'record')} className={inputCls}
            value={choice.departmentId} onChange={choose('departmentId')} blank={none} options={state.departments} />
        </PersonnelField>
        <PersonnelField fieldId="employment.organisation_assignment.businessunitname" mode="edit">
          <BusinessGroupBox state={state.businessGroup} settled>
            <ChoiceSelect {...personnelControl('employment.organisation_assignment.businessunitname', 'edit')} className={inputCls}
              value={choice.businessUnitId} onChange={choose('businessUnitId')} blank={none} options={state.businessUnits} />
          </BusinessGroupBox>
        </PersonnelField>
        <PersonnelField fieldId="employment.organisation_assignment.positionname" mode="edit">
          <ChoiceSelect {...personnelControl('employment.organisation_assignment.positionname', 'edit')} className={inputCls}
            value={choice.positionId} onChange={choose('positionId')} blank={none} options={state.positions} />
        </PersonnelField>
        <PersonnelField fieldId="attendance.work_location_and_shift_arrangement.locationid" mode="record">
          <ChoiceSelect {...personnelControl('attendance.work_location_and_shift_arrangement.locationid', 'record')} className={inputCls}
            value={choice.locationId} onChange={choose('locationId')} blank={t('locationNone')} options={state.locations} />
        </PersonnelField>
      </div>
      <PerformanceMoves view={state.performance} />
      <div className="flex flex-wrap items-center gap-3">
        <button className={btnPrimary} disabled={saving}>{t('employmentInfo.companyChangeSave')}</button>
        <Link href={movementPageHref(employmentId, 'correct-hire', undefined, context)} scroll={false} data-unsaved-guard="ignore" className="text-sm text-primary underline">
          {t('employmentInfo.companyChangeCancel')}
        </Link>
        {error && <p role="alert" className="min-w-0 break-words text-sm text-destructive">{error}</p>}
      </div>
    </form>
  );
}
