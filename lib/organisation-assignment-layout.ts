/** Every Organisation Assignment field and its Personnel descriptor, which owns the caption. */
export const ORGANISATION_ASSIGNMENT_FIELD_IDS = {
  company: 'employment.organisation_assignment.companyname',
  businessUnit: 'employment.organisation_assignment.businessunitname',
  orgDivision: 'employment.additional_organisation_labels.orgdivision',
  department: 'employment.organisation_assignment.departmentname',
  orgBranch: 'employment.additional_organisation_labels.orgbranch',
  orgRegion: 'employment.additional_organisation_labels.orgregion',
  position: 'employment.organisation_assignment.positionname',
  grade: 'employment.organisation_assignment.gradename',
  employmentType: 'employment.organisation_assignment.employmenttype',
  employmentCategory: 'employment.additional_organisation_labels.employmentcategory',
  orgSection: 'employment.additional_organisation_labels.orgsection',
  orgTeam: 'employment.additional_organisation_labels.orgteam',
  orgLine: 'employment.additional_organisation_labels.orgline',
  orgBase: 'employment.additional_organisation_labels.orgbase',
} as const;
export type OrganisationAssignmentField = keyof typeof ORGANISATION_ASSIGNMENT_FIELD_IDS;

/**
 * Board f15cbbcc — ONE LAYOUT FOR ORGANISATION ASSIGNMENT, before and after hiring. The new employee form and the
 * Employment tab both draw these three groups in this order, so a field is in the same place on both screens.
 *
 * Only the order on screen lives here. What a draft stores is `DRAFT_ORG_LABEL_FIELDS` (lib/employee-draft-schema.ts),
 * in its own order; do not join the two lists.
 */
export const ORGANISATION_ASSIGNMENT_GROUPS: readonly { key: 'organisation' | 'job' | 'other'; fields: readonly OrganisationAssignmentField[] }[] = [
  { key: 'organisation', fields: ['company', 'businessUnit', 'orgDivision', 'department', 'orgBranch', 'orgRegion'] },
  { key: 'job', fields: ['position', 'grade', 'employmentType', 'employmentCategory'] },
  { key: 'other', fields: ['orgSection', 'orgTeam', 'orgLine', 'orgBase'] },
];

/** The eight fields that come from an HR list, and the `profile_option` category of that list. */
export const ORGANISATION_LABEL_CATEGORY = {
  orgDivision: 'division', orgBranch: 'branch', orgRegion: 'region', employmentCategory: 'category',
  orgSection: 'section', orgTeam: 'team', orgLine: 'line', orgBase: 'base',
} as const;
export type OrganisationLabelField = keyof typeof ORGANISATION_LABEL_CATEGORY;

export const ORGANISATION_ASSIGNMENT_GRID = 'grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4';
/** Text where a neighbour has a control: as tall as the control, which app/globals.css makes 44 px on a phone or touch screen. */
export const ORGANISATION_TEXT_BOX = 'flex min-h-9 min-w-0 items-center text-sm pointer-coarse:min-h-11 [@media(max-width:640px)]:min-h-11';
export const ORGANISATION_GROUP_HEADING = 'text-[0.8125rem] font-semibold text-foreground';

export const isOrganisationLabel = (field: OrganisationAssignmentField): field is OrganisationLabelField => Object.hasOwn(ORGANISATION_LABEL_CATEGORY, field);

/**
 * Is the field shown on the Employment tab? Only a list field can be hidden, and only when the company has no list for
 * it AND the employee has no value. `list` is the company's active list, or null when it was not read: then the field shows.
 */
export function organisationFieldShown(field: OrganisationAssignmentField, value: string | null | undefined, list: readonly unknown[] | null): boolean {
  if (!isOrganisationLabel(field)) return true;
  return !!value?.trim() || !list || list.length > 0;
}

export type AssignmentVersion = {
  validFrom: string; validTo: string | null;
  /** Null on a version written before the company was recorded on it: it is the employment's own company. */
  companyId: string | null; businessUnitId: string | null; departmentId: string | null; positionId: string | null; employmentType: string | null;
};

/** The version in force, or the last one when the employment has ended. A company correction closes the wrong version on
 *  the day it began; a version that covers no day is not an assignment. */
export function assignmentInForce<T extends Pick<AssignmentVersion, 'validFrom' | 'validTo'>>(versions: readonly T[]): T | undefined {
  const covering = versions.filter((v) => v.validTo === null || v.validTo > v.validFrom);
  return covering.find((v) => v.validTo === null)
    ?? covering.reduce<T | undefined>((last, v) => (!last || v.validTo! > last.validTo! ? v : last), undefined)
    ?? versions[0];
}

/**
 * When did the current company, group, department, position or employment type begin? A new version is also written when
 * only the cost centre or the location changes, so walk back while those five stay the same and the versions touch. A
 * gap (left and rehired) ends the walk.
 */
export function assignmentSince(versions: readonly AssignmentVersion[], employmentCompanyId: string): { from: string; open: boolean } | null {
  const inForce = assignmentInForce(versions);
  if (!inForce) return null;
  const place = (v: AssignmentVersion) =>
    JSON.stringify([v.companyId ?? employmentCompanyId, v.businessUnitId, v.departmentId, v.positionId, v.employmentType]);
  let first = inForce;
  for (;;) {
    const before = versions.find((v) => v.validTo === first.validFrom && v.validFrom < first.validFrom);
    if (!before || place(before) !== place(first)) return { from: first.validFrom, open: inForce.validTo === null };
    first = before;
  }
}
