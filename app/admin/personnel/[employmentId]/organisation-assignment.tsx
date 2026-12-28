// Board f15cbbcc — Organisation Assignment on the Employment tab: what the record says, as text. There is nothing to
// type, choose or save here for anyone. After hiring a change is a movement, with its own date, reason and history row
// (8ebabbf2 removed the second writer); a wrong first entry is corrected in Movement > First Hired > Edit.
//
// The groups and their order are the new employee form's own (lib/organisation-assignment-layout.ts).
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { BusinessGroupState } from '@/lib/business-group-state';
import { formatDmy } from '@/lib/date-display';
import {
  ORGANISATION_ASSIGNMENT_FIELD_IDS, ORGANISATION_ASSIGNMENT_GRID, ORGANISATION_ASSIGNMENT_GROUPS, ORGANISATION_GROUP_HEADING,
  ORGANISATION_LABEL_CATEGORY, isOrganisationLabel, organisationFieldShown, type OrganisationAssignmentField, type OrganisationLabelField,
} from '@/lib/organisation-assignment-layout';
import { personnelDisplay, personnelFormLabel } from '@/lib/personnel-form-contract';
import type { MovementPointer } from '@/lib/personnel-movement-navigation';
import { EMPLOYMENT_SECTION_HEADING, MovementPointerLine } from './employment-dates-sections';

type Text = string | null | undefined;
type LabelList = readonly { value: string; label: string }[];

export function OrganisationAssignment({ values, labels, lists, businessGroup, since, pointer, correctHireHref }: {
  /** The six main fields, as stored and already in words. */
  values: Record<Exclude<OrganisationAssignmentField, OrganisationLabelField>, Text>;
  /** The eight list fields, as stored (the list's value, not its label). */
  labels: Record<OrganisationLabelField, Text>;
  /** The company's active lists; null when they were not read. */
  lists: Record<(typeof ORGANISATION_LABEL_CATEGORY)[OrganisationLabelField], LabelList> | null;
  /** What Group structure says today. Null for HR who may only view: they see the stored value. */
  businessGroup: BusinessGroupState | null;
  since: { from: string; open: boolean } | null;
  pointer: MovementPointer;
  /** Movement > First Hired > Edit, for HR who may correct it and when there is an assignment to correct. */
  correctHireHref: string | null;
}) {
  const t = useTranslations('people.detail');
  const tOrganisation = useTranslations('derivedOrganisation');
  const tPersonnel = useTranslations();
  const heading = {
    organisation: t('employmentInfo.orgGroup'),
    job: t('employmentInfo.assignmentGroupJob'),
    other: t('employmentInfo.assignmentGroupOther'),
  };
  /** The list's own words, or the stored value when the list no longer has it (legacy or free text). */
  const listFor = (field: OrganisationLabelField) => lists?.[ORGANISATION_LABEL_CATEGORY[field]] ?? null;
  const cell = (field: OrganisationAssignmentField): { value: Text; muted?: boolean; note?: string; alert?: boolean } => {
    if (isOrganisationLabel(field)) return { value: listFor(field)?.find((option) => option.value === labels[field])?.label?.trim() || labels[field] };
    if (field === 'businessUnit' && businessGroup) {
      if (businessGroup.kind === 'set') return { value: businessGroup.value, note: tOrganisation('derived') };
      if (businessGroup.kind === 'open') return { value: tOrganisation(businessGroup.reason), muted: true, note: tOrganisation('derived') };
      if (businessGroup.kind === 'unavailable') return { value: values.businessUnit, note: tOrganisation('unavailable'), alert: true };
    }
    return { value: values[field] };
  };
  const groups = ORGANISATION_ASSIGNMENT_GROUPS
    .map(({ key, fields }) => ({ key, fields: fields.filter((field) => !isOrganisationLabel(field) || organisationFieldShown(field, labels[field], listFor(field))) }))
    .filter((group) => group.fields.length > 0);
  return (
    <section aria-label={t('employmentInfo.assignmentGroup')} data-organisation-assignment className="space-y-4 border-b border-border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className={EMPLOYMENT_SECTION_HEADING}>{t('employmentInfo.assignmentGroup')}</h3>
        {since && (
          <p className="text-xs text-muted-foreground">
            {since.open ? t('employmentInfo.assignmentCurrentFrom', { date: formatDmy(since.from) }) : t('employmentInfo.assignmentLastFrom', { date: formatDmy(since.from) })}
          </p>
        )}
      </div>
      {groups.map((group, index) => (
        <div key={group.key} data-organisation-group={group.key} className={`space-y-3 ${index ? 'border-t border-border pt-4' : ''}`}>
          <h4 className={ORGANISATION_GROUP_HEADING}>{heading[group.key]}</h4>
          <dl className={ORGANISATION_ASSIGNMENT_GRID}>
            {group.fields.map((field) => {
              const { value, muted, note, alert } = cell(field);
              const id = ORGANISATION_ASSIGNMENT_FIELD_IDS[field];
              const text = value?.trim();
              return (
                <div key={field} className="flex min-w-0 flex-col gap-1.5">
                  <dt className="text-xs font-medium text-muted-foreground">
                    {personnelFormLabel(id, (key, fallback) => (tPersonnel.has(key) ? tPersonnel(key) : fallback))}
                  </dt>
                  <dd {...personnelDisplay(id)} className={`break-words text-sm ${text && !muted ? 'text-foreground' : 'text-muted-foreground'}`}>
                    {text || t('optionNotSet')}
                  </dd>
                  {note && <dd className={`text-xs ${alert ? 'text-destructive' : 'text-muted-foreground'}`}>{note}</dd>}
                </div>
              );
            })}
          </dl>
        </div>
      ))}
      <MovementPointerLine note={t('employmentInfo.assignmentViewOnlyNote')} pointer={pointer} recordLabel={t('employmentInfo.assignmentViewOnlyLink')}>
        {correctHireHref && <>{' · '}<Link href={correctHireHref} className="text-primary underline">{t('movement.hireCorrection.action')}</Link></>}
      </MovementPointerLine>
    </section>
  );
}
