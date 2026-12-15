/**
 * Board 07593f98 — the Personnel export's "<field> Label" columns: which exported columns come from Settings › System
 * Labels, and the label each employee's value shows. Pure and i18n-free, shared by the synchronous download
 * (app/admin/personnel/export/route.ts) and the background All Employee Details file (core/personnel-details-export.ts)
 * through the sheet owner (lib/personnel-export-sheet.ts). The catalogue is read once per export, set-wise, by
 * core/personnel-export-labels.ts; nothing here reads per row.
 *
 * The label is the one the employee's profile shows, through the same function (organisationChoiceLabel):
 *  - a Profile Options / Organisation Labels value (profile_option): the ACTIVE option for that value whose company scope
 *    includes the employee's company (app/admin/personnel/[employmentId]/page.tsx reads
 *    listAllProfileOptions(activeOnly, companyId) and shows the stored value when no option matches);
 *  - a Department, Position or Business Unit: the referenced row, with the fields the profile's pickers pass
 *    (core/read.ts listDepartments, core/admin.ts listPositions / listBusinessUnits).
 * A stored value with no matching label keeps the stored value (for an organisation row, the exported text), so nothing
 * is lost; a blank value stays blank. Display only: no identifier or stored value changes.
 */
import { organisationChoiceLabel, type OrganisationChoice } from './organisation-choice-label';
import { labelAppliesToCompany } from './system-label-assignment';
import { PROFILE_LABEL_CATEGORIES } from './system-label-definition';
import type { EmployeeColumnKey } from './employee-columns';
import type { PersonnelFieldDescriptor } from './personnel-field-registry';

export type PersonnelLabelCategory = (typeof PROFILE_LABEL_CATEGORIES)[number];
/** The Organisation Labels rows an employee's assignment references by id. */
export type PersonnelOrgLabelOwner = 'department' | 'position' | 'business_unit';
export type PersonnelLabelSource =
  | { kind: 'option'; category: PersonnelLabelCategory }
  | { kind: 'org'; owner: PersonnelOrgLabelOwner };

/** The listing columns backed by System Labels. Cost Centre, Job Grade and Work Location are not part of 07593f98. */
export const PERSONNEL_LISTING_LABEL_SOURCES: Readonly<Partial<Record<EmployeeColumnKey, PersonnelLabelSource>>> = {
  department: { kind: 'org', owner: 'department' },
  position: { kind: 'org', owner: 'position' },
  businessUnit: { kind: 'org', owner: 'business_unit' },
};

/** The detail fields that reference an Organisation Labels row. (In every catalogue their heading equals the listing
 * column's, so personnelDetailColumns drops them from All Employee Details; they are named here for completeness.) */
const DETAIL_ORG_LABEL_SOURCES: Readonly<Record<string, PersonnelOrgLabelOwner>> = {
  'employment.organisation_assignment.departmentname': 'department',
  'employment.organisation_assignment.positionname': 'position',
  'employment.organisation_assignment.businessunitname': 'business_unit',
};

const CATEGORIES: ReadonlySet<string> = new Set(PROFILE_LABEL_CATEGORIES);

/** A detail field's System Labels source: an Organisation Labels reference, or the profile_option category its
 * registry entry names as its allowed values (`allowedValuesOwner: 'profile_option:<category>'`). */
export function personnelDetailLabelSource(field: Pick<PersonnelFieldDescriptor, 'id' | 'allowedValuesOwner'>): PersonnelLabelSource | null {
  const owner = DETAIL_ORG_LABEL_SOURCES[field.id];
  if (owner) return { kind: 'org', owner };
  const category = /^profile_option:([A-Za-z]+)$/.exec(field.allowedValuesOwner ?? '')?.[1];
  return category && CATEGORIES.has(category) ? { kind: 'option', category: category as PersonnelLabelCategory } : null;
}

/** Every System Labels source an export with these listing columns and detail fields can print. */
export function personnelLabelSources(
  columns: readonly EmployeeColumnKey[], fields: readonly Pick<PersonnelFieldDescriptor, 'id' | 'allowedValuesOwner'>[],
): PersonnelLabelSource[] {
  return [
    ...columns.flatMap((key) => PERSONNEL_LISTING_LABEL_SOURCES[key] ?? []),
    ...fields.flatMap((field) => personnelDetailLabelSource(field) ?? []),
  ];
}

/** What a label needs from an exported employee: the company the file shows and the organisation identities of the
 * listing row. `departmentId` is declared on core/read.ts EmployeeListRow; the Personnel row projection
 * (app.personnel_filter_rows / app.personnel_overview_page_rows, migration 7770) also carries `positionId` and
 * `businessUnitId`. A missing identity keeps the exported text. `companyId` null (a draft) matches unscoped options only. */
export type PersonnelLabelRow = {
  companyId: string | null; departmentId?: string | null; positionId?: string | null; businessUnitId?: string | null;
};
const ROW_IDENTITY: Record<PersonnelOrgLabelOwner, 'departmentId' | 'positionId' | 'businessUnitId'> = {
  department: 'departmentId', position: 'positionId', business_unit: 'businessUnitId',
};
export const personnelOrgLabelId = (row: PersonnelLabelRow, owner: PersonnelOrgLabelOwner): string | null =>
  row[ROW_IDENTITY[owner]] ?? null;

/** The one set-wise read an export needs: the categories it prints, for the companies it exports, and the referenced
 * organisation rows. Null when nothing is to be labelled (no Label column, or no employee). */
export type PersonnelLabelRequest = {
  companyIds: string[]; categories: PersonnelLabelCategory[]; orgIds: Record<PersonnelOrgLabelOwner, string[]> | null;
};
const sortedUnique = <T extends string>(values: Iterable<T>): T[] => [...new Set(values)].sort();

export function personnelLabelRequest(
  sources: readonly PersonnelLabelSource[], rows: readonly PersonnelLabelRow[],
): PersonnelLabelRequest | null {
  if (!sources.length || !rows.length) return null;
  const categories = sortedUnique(sources.flatMap((source) => (source.kind === 'option' ? [source.category] : [])));
  const owners = new Set(sources.flatMap((source) => (source.kind === 'org' ? [source.owner] : [])));
  const idsOf = (owner: PersonnelOrgLabelOwner) =>
    owners.has(owner) ? sortedUnique(rows.flatMap((row) => personnelOrgLabelId(row, owner) ?? [])) : [];
  return {
    companyIds: sortedUnique(rows.flatMap((row) => row.companyId ?? [])),
    categories,
    orgIds: owners.size ? { department: idsOf('department'), position: idsOf('position'), business_unit: idsOf('business_unit') } : null,
  };
}

/** One active profile_option row (the profile's catalogue entry for a stored value). */
export type PersonnelOptionLabelRow = {
  category: string; value: string; label: string | null; description: string | null; scopeCompanyIds: readonly string[] | null;
};
/** One referenced organisation row, with the fields the profile's picker passes to organisationChoiceLabel. */
export type PersonnelOrgLabelRow = { owner: PersonnelOrgLabelOwner; id: string } & Omit<OrganisationChoice, 'id' | 'value'>;

export type PersonnelExportLabels = {
  readonly options: ReadonlyMap<string, PersonnelOptionLabelRow>;
  readonly orgs: ReadonlyMap<string, OrganisationChoice>;
};
const entry = (scope: string, key: string) => `${scope}\u0000${key}`;

export function personnelExportLabels(
  options: readonly PersonnelOptionLabelRow[], orgs: readonly PersonnelOrgLabelRow[],
): PersonnelExportLabels {
  return {
    // (tenant, category, value) is unique (profile_option_tenant_cat_value_uq): one option per stored value.
    options: new Map(options.map((option) => [entry(option.category, option.value), option])),
    orgs: new Map(orgs.map(({ owner, id, ...choice }) => [entry(owner, id), choice])),
  };
}
export const NO_PERSONNEL_EXPORT_LABELS: PersonnelExportLabels = personnelExportLabels([], []);

/** The label the profile shows for a stored Profile Options / Organisation Labels value; the stored value when no
 * active option of the employee's company matches it; null for a blank value. */
export function personnelOptionLabel(
  labels: PersonnelExportLabels, category: PersonnelLabelCategory, stored: unknown, companyId: string | null,
): string | null {
  if (stored == null || stored === '') return null;
  const value = String(stored);
  const option = labels.options.get(entry(category, value));
  if (!option || !labelAppliesToCompany(option.scopeCompanyIds, companyId)) return value;
  return organisationChoiceLabel({ value: option.value, label: option.label, description: option.description }) || value;
}

/** The label of a referenced Department, Position or Business Unit; `shown` (the exported text) when the row is not
 * known; null when there is neither. */
export function personnelOrgLabel(
  labels: PersonnelExportLabels, owner: PersonnelOrgLabelOwner, id: string | null | undefined, shown: string | null,
): string | null {
  const row = id ? labels.orgs.get(entry(owner, id)) : undefined;
  return (row && organisationChoiceLabel(row)) || shown;
}
