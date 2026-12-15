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
 *  - a Department, Position, Business Unit, Cost Centre or Job Grade: the referenced row, with the fields the profile's
 *    pickers pass (core/read.ts listDepartments / listJobGrades, core/admin.ts listPositions / listBusinessUnits /
 *    listCostCenters). A Job Grade's configured label IS its name (db/schema.ts job_grade.name), so its Label column
 *    repeats the grade the listing prints; it is there for the same rule as the others, not for different text.
 * A stored value with no matching label keeps the stored value (for an organisation row, the exported text), so nothing
 * is lost; a blank value stays blank. Display only: no identifier or stored value changes.
 */
import { organisationChoiceLabel, type OrganisationChoice } from './organisation-choice-label';
import { labelAppliesToCompany } from './system-label-assignment';
import { PROFILE_LABEL_CATEGORIES } from './system-label-definition';
import type { EmployeeColumnKey } from './employee-columns';
import type { PersonnelFieldDescriptor } from './personnel-field-registry';

export type PersonnelLabelCategory = (typeof PROFILE_LABEL_CATEGORIES)[number];
/** The Organisation Labels and Job Grade rows an employee references by id. */
export type PersonnelOrgLabelOwner = 'department' | 'position' | 'business_unit' | 'cost_center' | 'job_grade';
export type PersonnelLabelSource =
  | { kind: 'option'; category: PersonnelLabelCategory }
  | { kind: 'org'; owner: PersonnelOrgLabelOwner };

/** The listing columns backed by System Labels (Settings › System Labels owns department, position, business_unit,
 * cost_center and job_grade). Work Location is not a System Labels kind. */
export const PERSONNEL_LISTING_LABEL_SOURCES: Readonly<Partial<Record<EmployeeColumnKey, PersonnelLabelSource>>> = {
  department: { kind: 'org', owner: 'department' },
  position: { kind: 'org', owner: 'position' },
  businessUnit: { kind: 'org', owner: 'business_unit' },
  costCenter: { kind: 'org', owner: 'cost_center' },
  jobGrade: { kind: 'org', owner: 'job_grade' },
};

/** The detail fields that reference an Organisation Labels or Job Grade row by id (the cell's referenceId). In every
 * catalogue their heading equals the listing column's, so personnelDetailColumns drops them from All Employee Details;
 * they are named here for completeness. No exported detail field references a Cost Centre: the export's detail tabs
 * (core/personnel-list-export-details.ts) leave out Employment History, and the allocation field is not reportable. */
const DETAIL_ORG_LABEL_SOURCES: Readonly<Record<string, PersonnelOrgLabelOwner>> = {
  'employment.organisation_assignment.departmentname': 'department',
  'employment.organisation_assignment.positionname': 'position',
  'employment.organisation_assignment.businessunitname': 'business_unit',
  'employment.organisation_assignment.gradename': 'job_grade',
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
 * listing row. `employmentId` and `departmentId` are declared on core/read.ts EmployeeListRow; the Personnel row
 * projection (app.personnel_filter_rows / app.personnel_overview_page_rows, migration 7770) also carries `positionId`,
 * `businessUnitId` and `jobGradeId` (employment.grade_id). It carries the Cost Centre by name only, so a Cost Centre is
 * looked up by the EMPLOYMENT (core/personnel-export-labels.ts reads its dated assignment once for the whole file).
 * A missing identity keeps the exported text. `companyId` null (a draft) matches unscoped options only. */
export type PersonnelLabelRow = {
  companyId: string | null; employmentId?: string | null; departmentId?: string | null; positionId?: string | null;
  businessUnitId?: string | null; jobGradeId?: string | null;
};
const ROW_IDENTITY: Record<PersonnelOrgLabelOwner, 'departmentId' | 'positionId' | 'businessUnitId' | 'employmentId' | 'jobGradeId'> = {
  department: 'departmentId', position: 'positionId', business_unit: 'businessUnitId', cost_center: 'employmentId',
  job_grade: 'jobGradeId',
};
export const personnelOrgLabelId = (row: PersonnelLabelRow, owner: PersonnelOrgLabelOwner): string | null =>
  row[ROW_IDENTITY[owner]] ?? null;

/** The one set-wise read an export needs: the categories it prints, for the companies it exports, and the referenced
 * organisation rows by id (for `cost_center`, the exported employments' ids), on the listing's day `asOf` (the day the
 * Cost Centre's dated assignment is read on). Null when nothing is to be labelled (no Label column, or no employee). */
export type PersonnelLabelRequest = {
  asOf: string; companyIds: string[]; categories: PersonnelLabelCategory[];
  orgIds: Record<PersonnelOrgLabelOwner, string[]> | null;
};
const sortedUnique = <T extends string>(values: Iterable<T>): T[] => [...new Set(values)].sort();

export function personnelLabelRequest(
  sources: readonly PersonnelLabelSource[], rows: readonly PersonnelLabelRow[], asOf: string,
): PersonnelLabelRequest | null {
  if (!sources.length || !rows.length) return null;
  const categories = sortedUnique(sources.flatMap((source) => (source.kind === 'option' ? [source.category] : [])));
  const owners = new Set(sources.flatMap((source) => (source.kind === 'org' ? [source.owner] : [])));
  const idsOf = (owner: PersonnelOrgLabelOwner) =>
    owners.has(owner) ? sortedUnique(rows.flatMap((row) => personnelOrgLabelId(row, owner) ?? [])) : [];
  return {
    asOf,
    companyIds: sortedUnique(rows.flatMap((row) => row.companyId ?? [])),
    categories,
    orgIds: owners.size ? {
      department: idsOf('department'), position: idsOf('position'), business_unit: idsOf('business_unit'),
      cost_center: idsOf('cost_center'), job_grade: idsOf('job_grade'),
    } : null,
  };
}

/** One active profile_option row (the profile's catalogue entry for a stored value). */
export type PersonnelOptionLabelRow = {
  category: string; value: string; label: string | null; description: string | null; scopeCompanyIds: readonly string[] | null;
};
/** One referenced organisation row, with the fields the profile's picker passes to organisationChoiceLabel. A Cost
 * Centre row is keyed by the employment (`id`) and carries `listed`, the name of the Cost Centre found for it: the text
 * the listing prints for the same assignment. */
export type PersonnelOrgLabelRow = { owner: PersonnelOrgLabelOwner; id: string; listed?: string | null } & Omit<OrganisationChoice, 'id' | 'value'>;
export type PersonnelOrgChoice = OrganisationChoice & { listed?: string | null };

export type PersonnelExportLabels = {
  readonly options: ReadonlyMap<string, PersonnelOptionLabelRow>;
  readonly orgs: ReadonlyMap<string, PersonnelOrgChoice>;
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

/** The label of a referenced Department, Position, Business Unit, Cost Centre or Job Grade; `shown` (the exported text)
 * when the row is not known; null when there is neither. A Cost Centre found under another name than the one the row
 * shows (its assignment changed between the two reads) keeps the shown text: a Label never describes another row. */
export function personnelOrgLabel(
  labels: PersonnelExportLabels, owner: PersonnelOrgLabelOwner, id: string | null | undefined, shown: string | null,
): string | null {
  const row = id ? labels.orgs.get(entry(owner, id)) : undefined;
  if (!row || (row.listed != null && row.listed !== shown)) return shown;
  return organisationChoiceLabel(row) || shown;
}
