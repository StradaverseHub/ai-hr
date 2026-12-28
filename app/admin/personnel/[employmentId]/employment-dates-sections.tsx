// Board 14ea8ebd — what the Employment tab's one Save covers, in the order HR reads it: Employment Dates (view only),
// Probation & Notice Period (editable), Contract or Internship details for those employees (editable), and Resignation
// (a summary). The form element, its hidden employee id and the Save stay in page.tsx; this file only draws what is inside.
//
// The Extended Probation Period is not here on purpose. Typing it never extended a probation: Movement's Probation
// Extension does, and it writes the extended confirmation DATE, which shows as one line under Confirmation Date. The
// stored period keeps its value; Movement, the list filter, reports and imports still read it.
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ConfirmationDateField, EmploymentPeriodField } from '@/components/employment-period-fields';
import { PersonnelField } from '@/components/personnel-field';
import { inputCls } from '@/components/ui';
import { DateField } from '@/components/ui/date-field';
import type { ResignationInformation } from '@/core/movement';
import { formatDmy } from '@/lib/date-display';
import { personnelControl, personnelDisplay, personnelFormLabel, personnelInput } from '@/lib/personnel-form-contract';
import type { MovementPointer } from '@/lib/personnel-movement-navigation';
import { ResignationSourceNote } from './pending-exit-notice';

/** The heading of a section inside the Employment Information card. */
export const EMPLOYMENT_SECTION_HEADING = 'text-sm font-semibold text-foreground';
const LINK = 'text-primary underline';
const NOTE = 'text-xs text-muted-foreground';

type Period = number | null;
type Text = string | null;
export type EmploymentDatesValues = {
  hiredOn: Text; joinDate: Text;
  probationValue: Period; probationUnit: Text; probationMonths: Period;
  confirmationDate: Text; extendedConfirmationDate: Text;
  noticeBeforeConfirmationValue: Period; noticeBeforeConfirmationUnit: Text; resignationNoticeMonths: Period;
  noticeAfterConfirmationValue: Period; noticeAfterConfirmationUnit: Text; shortNoticeMonths: Period;
  contractNumber: number | null; contractStartDate: Text; contractEndDate: Text; contractRemark: Text;
  internshipEndDate: Text; provisionalEndOn: Text;
};

/** One short line and the link that opens for this viewer: a new event, or the history for HR who may only view.
 *  `children` follows the link, for a section with a second one. */
export function MovementPointerLine({ note, pointer, recordLabel, children }: { note: string; pointer: MovementPointer; recordLabel: string; children?: ReactNode }) {
  const t = useTranslations('people.detail');
  return (
    <p className={NOTE}>
      {note}{' '}
      <Link href={pointer.href} className={LINK}>
        {pointer.kind === 'record' ? recordLabel : t('employmentInfo.movementHistoryLink')}
      </Link>
      {children}
    </p>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-3 p-4">
      <h3 className={EMPLOYMENT_SECTION_HEADING}>{title}</h3>
      {children}
    </section>
  );
}

/** The field's own caption, from the descriptor every Personnel form uses. */
function usePersonnelLabel() {
  const tPersonnel = useTranslations();
  return (id: string) => personnelFormLabel(id, (key, fallback) => (tPersonnel.has(key) ? tPersonnel(key) : fallback));
}

/** A date nobody can type here, as text: the field's own label, the date, and what belongs right under it. */
function DateFact({ fieldId, value, children }: { fieldId: string; value: string | null | undefined; children?: ReactNode }) {
  const t = useTranslations('people.detail');
  const label = usePersonnelLabel();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <dt className="text-xs font-medium text-muted-foreground">{label(fieldId)}</dt>
      <dd {...personnelDisplay(fieldId)} className="text-sm text-foreground">
        {value ? formatDmy(value) : t('optionNotSet')}
      </dd>
      {children && <dd className={NOTE}>{children}</dd>}
    </div>
  );
}

type ResignationSource = ResignationInformation[keyof ResignationInformation]['source'];
/** `source` is set only when every recorded date has the same one; null means each date says its own. */
export type ResignationSummary = { kind: 'none' } | { kind: 'dates'; source: Exclude<ResignationSource, { kind: 'empty' }> | null };

/**
 * No recorded date is "No resignation recorded". Dates that all come from the same movement, or are all legacy values,
 * share one source line. A date that was not recorded has no source to compare: a Termination without a tender date is
 * still one movement, not two origins.
 */
export function resignationSummary(info: ResignationInformation | null): ResignationSummary {
  const sources = info ? Object.values(info).flatMap((date) => (date.value ? [date.source] : [])) : [];
  const [first] = sources;
  if (!first) return { kind: 'none' };
  const origin = (source: ResignationSource) => (source.kind === 'movement' || source.kind === 'scheduled' ? `${source.kind}:${source.movementId}` : source.kind);
  const same = sources.every((source) => origin(source) === origin(first));
  return { kind: 'dates', source: same && first.kind !== 'empty' ? first : null };
}

function ResignationSection({ info, pointer, viewHref }: {
  info: ResignationInformation | null; pointer: MovementPointer; viewHref: (movementId: string) => string;
}) {
  const t = useTranslations('people.detail');
  const summary = resignationSummary(info);
  const recordLabel = t('employmentInfo.resignationMovementLink');
  const changedThroughMovement = (
    <MovementPointerLine note={t('employmentInfo.resignationMovementNote')} pointer={pointer} recordLabel={recordLabel} />
  );
  if (!info || summary.kind === 'none') {
    return (
      <Section title={t('employmentInfo.resignationGroup')}>
        <MovementPointerLine note={t('employmentInfo.noResignation')} pointer={pointer} recordLabel={recordLabel} />
      </Section>
    );
  }
  const under = (source: ResignationSource) =>
    summary.source ? null : <ResignationSourceNote source={source} href={viewHref} />;
  const source = summary.source;
  return (
    <Section title={t('employmentInfo.resignationGroup')}>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <DateFact fieldId="employment.employment_dates_and_service.tenderresignationdate" value={info.tenderResignationDate.value}>
          {under(info.tenderResignationDate.source)}
        </DateFact>
        <DateFact fieldId="employment.employment_dates_and_service.resignationdate" value={info.resignationDate.value}>
          {under(info.resignationDate.source)}
        </DateFact>
        <DateFact fieldId="employment.employment_dates_and_service.lastworkingdate" value={info.lastWorkingDate.value}>
          {under(info.lastWorkingDate.source)}
        </DateFact>
      </dl>
      {source && source.kind !== 'legacy' ? (
        <p className={NOTE}>
          {t(source.kind === 'scheduled' ? 'resignationInformation.scheduledLine' : 'resignationInformation.recordedLine', { date: formatDmy(source.effectiveDate) })}{' '}
          <Link href={viewHref(source.movementId)} className={LINK}>{t('employmentInfo.viewInMovement')}</Link>
        </p>
      ) : (
        <>
          {source && <p className={NOTE}>{t('resignationInformation.legacySource')}</p>}
          {changedThroughMovement}
        </>
      )}
    </Section>
  );
}

export function EmploymentDatesSections({ emp, employmentType, groupServiceLabel, currentServiceLabel, resignation, pointer, historyHref, viewHref }: {
  emp: EmploymentDatesValues;
  /** The CURRENT open assignment's type: employment_type lives on `assignment`, not on `employment`. */
  employmentType: string | null;
  groupServiceLabel: string | null;
  currentServiceLabel: string | null;
  resignation: ResignationInformation | null;
  pointer: MovementPointer;
  historyHref: string;
  viewHref: (movementId: string) => string;
}) {
  const t = useTranslations('people.detail');
  const label = usePersonnelLabel();
  // inputCls fixes the height at one row, which would collapse a multi-line box.
  const textareaCls = `${inputCls.replace('h-9', 'min-h-16')} py-2`;
  return (
    <div className="divide-y divide-border">
      {/* 89ea527b — both dates change only through a movement (Join Date Change, Group Join Date Correction). The Group
          Join Date is the master service date every leave service band reads. No `name`, and setEmploymentInfo ignores
          both without the matching movement tag, so a forged post cannot set them either. */}
      <Section title={t('employmentInfo.datesGroup')}>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <DateFact fieldId="employment.employment_dates_and_service.hiredon" value={emp.hiredOn}>
            {t('employmentInfo.groupService')}: {groupServiceLabel ?? '—'}
          </DateFact>
          <DateFact fieldId="employment.employment_dates_and_service.joindate" value={emp.joinDate}>
            {t('employmentInfo.currentCompanyService')}: {currentServiceLabel ?? '—'}
          </DateFact>
        </dl>
        <MovementPointerLine note={t('employmentInfo.joinDatesViewOnlyNote')} pointer={pointer} recordLabel={t('employmentInfo.assignmentViewOnlyLink')} />
      </Section>

      <Section title={t('employmentInfo.probationNoticeGroup')}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {/* 955c7de4 — value + unit; a row written before that has only the old month count, which is the fallback. */}
          <EmploymentPeriodField
            mode="form"
            labelKey="probationPeriod"
            valueName="probationValue"
            unitName="probationUnit"
            value={emp.probationValue ?? emp.probationMonths}
            unit={emp.probationUnit}
          />
          <div className="space-y-1.5">
            <ConfirmationDateField mode="form" value={emp.confirmationDate} dmyDisplay />
            {/* D1 — a read-only line, not a field: only a Probation Extension in Movement writes this date. */}
            {emp.extendedConfirmationDate && (
              <p data-testid="probation-extended-to" className={NOTE}>
                {t('employmentInfo.extendedTo', { date: formatDmy(emp.extendedConfirmationDate) })}{' '}
                <Link href={historyHref} className={LINK}>{t('employmentInfo.viewInMovement')}</Link>
              </p>
            )}
          </div>
          <EmploymentPeriodField
            mode="form"
            labelKey="noticeBeforeConfirmation"
            valueName="noticeBeforeConfirmationValue"
            unitName="noticeBeforeConfirmationUnit"
            value={emp.noticeBeforeConfirmationValue ?? emp.resignationNoticeMonths}
            unit={emp.noticeBeforeConfirmationUnit}
          />
          <EmploymentPeriodField
            mode="form"
            labelKey="noticeAfterConfirmation"
            valueName="noticeAfterConfirmationValue"
            unitName="noticeAfterConfirmationUnit"
            value={emp.noticeAfterConfirmationValue ?? emp.shortNoticeMonths}
            unit={emp.noticeAfterConfirmationUnit}
          />
        </div>
      </Section>

      {/* 8590615a — only for a contract employee. When the type later moves away from Contract the section disappears
          and the stored values are left alone. The end date is the column the contract expiry review watches; the start
          date falls back to the Group Join Date and the end date to the provisional end date, for display only: nothing
          is written until HR saves. */}
      {employmentType === 'contract' && (
        <Section title={t('employmentInfo.contractGroup')}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <PersonnelField fieldId="employment.employment_dates_and_service.contractnumber" mode="record">
              <input {...personnelInput('employment.employment_dates_and_service.contractnumber', 'record')} defaultValue={emp.contractNumber ?? ''} className={inputCls} />
            </PersonnelField>
            <PersonnelField fieldId="employment.employment_dates_and_service.contractstartdate" mode="record">
              <DateField {...personnelControl('employment.employment_dates_and_service.contractstartdate', 'record')}
                defaultValue={emp.contractStartDate ?? emp.hiredOn ?? ''}
                className={inputCls}
                label={label('employment.employment_dates_and_service.contractstartdate')}
              />
            </PersonnelField>
            <PersonnelField fieldId="employment.employment_dates_and_service.contractenddate" mode="record">
              <DateField {...personnelControl('employment.employment_dates_and_service.contractenddate', 'record')}
                defaultValue={emp.contractEndDate ?? emp.provisionalEndOn ?? ''}
                className={inputCls}
                label={label('employment.employment_dates_and_service.contractenddate')}
              />
            </PersonnelField>
          </div>
          <PersonnelField fieldId="employment.employment_dates_and_service.contractremark" mode="edit">
            <textarea {...personnelControl('employment.employment_dates_and_service.contractremark', 'edit')}
              rows={3}
              defaultValue={emp.contractRemark ?? ''}
              className={textareaCls}
              placeholder={t('employmentInfo.contractRemarkPlaceholder')}
            />
          </PersonnelField>
          <p className={NOTE}>{t('employmentInfo.contractNote')}</p>
        </Section>
      )}

      {/* 2260a06b — the Intern twin of the Contract section. An intern activated before internship_end_date was seeded
          falls back to the provisional end date, so the date is shown and re-saved rather than lost. */}
      {employmentType === 'intern' && (
        <Section title={t('employmentInfo.internshipGroup')}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <PersonnelField fieldId="employment.draft_only_employment_fields.internshipenddate" mode="record">
              <DateField {...personnelControl('employment.draft_only_employment_fields.internshipenddate', 'record')}
                defaultValue={emp.internshipEndDate ?? emp.provisionalEndOn ?? ''}
                className={inputCls}
                label={label('employment.draft_only_employment_fields.internshipenddate')}
              />
            </PersonnelField>
          </div>
        </Section>
      )}

      <ResignationSection info={resignation} pointer={pointer} viewHref={viewHref} />
    </div>
  );
}
