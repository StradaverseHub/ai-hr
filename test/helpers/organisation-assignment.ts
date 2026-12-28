/** Board f15cbbcc — one fictional company with its lists, and one employee in it, as the new employee form, the Employment
 *  tab and the company correction receive them. Shared by the jsdom and the real-browser tests. */
import type { DerivedOrganisationDisplay } from '../../core/derived-organisation-display';
import type { EmployeeDraftData } from '../../lib/employee-draft-schema';
import { ORGANISATION_LABEL_CATEGORY, type OrganisationLabelField } from '../../lib/organisation-assignment-layout';

export const COMPANY = { id: 'co-1', label: 'Fictional Harbour Trading and Logistics Services Sdn Bhd' };
const LIST_FIELDS = Object.keys(ORGANISATION_LABEL_CATEGORY) as OrganisationLabelField[];
const option = (value: string, label = `Fictional ${value}`) => ({ value, label });
/** Two choices a list, and six for Division, which therefore opens with a search box. */
export const LISTS = Object.fromEntries(LIST_FIELDS.map((field) => {
  const category = ORGANISATION_LABEL_CATEGORY[field];
  return [category, (category === 'division' ? [1, 2, 3, 4, 5, 6] : [1, 2]).map((n) => option(`${category} ${n}`))];
})) as Record<(typeof ORGANISATION_LABEL_CATEGORY)[OrganisationLabelField], { value: string; label: string }[]>;

const ownedBy = { companies: COMPANY.id };
export const FORM_OPTIONS = {
  companies: [COMPANY],
  businessUnits: [{ id: 'bg-1', label: 'Fictional Group One', ...ownedBy }, { id: 'bg-2', label: 'Fictional Group Two', ...ownedBy }],
  departments: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `dp-${n}`, label: `Fictional Department ${n}`, companies: COMPANY.id, businessUnitId: '', buCompanies: '' })),
  positions: [{ id: 'ps-1', label: 'Fictional Clerk', ...ownedBy }, { id: 'ps-2', label: 'Fictional Lead', ...ownedBy }],
  costCenters: [{ id: 'cc-1', label: 'Fictional Cost Center', ...ownedBy }],
  grades: [{ id: 'gr-1', label: 'Grade One' }, { id: 'gr-2', label: 'Grade Two' }],
  managers: [{ id: 'mg-1', label: 'Fictional Manager (E0001)' }],
  nationalityOptions: [option('Malaysian', 'Malaysian')],
  profileOptions: { salutation: [option('Mr', 'Mr')], religion: [option('Islam', 'Islam')], race: [option('Malay', 'Malay')] },
  relationshipOptions: [option('spouse', 'Spouse')],
  countryOptions: [option('Malaysia', 'Malaysia')],
  stateOptions: [option('Selangor', 'Selangor')],
  orgLabelOptions: LISTS,
};
export const draft = (employment: Partial<NonNullable<EmployeeDraftData['employment']>> = {}): EmployeeDraftData => ({
  profile: { fullName: 'Nadia Fictional', primaryEmail: 'nadia@example.test', employeeCode: 'FIC00100' },
  employment: { companyId: COMPANY.id, ...employment },
});

/** What the tab shows once the draft with every field chosen has been activated. */
export const HIRED = {
  values: { company: COMPANY.label, businessUnit: 'Fictional Group One', department: 'Fictional Department 2', position: 'Fictional Clerk', grade: 'Grade One', employmentType: 'Full-time' },
  labels: Object.fromEntries(LIST_FIELDS.map((field) => [field, `${ORGANISATION_LABEL_CATEGORY[field]} 1`])) as Record<OrganisationLabelField, string>,
};

/** The four answers of Group structure a form can get. */
const answer = { companyId: COMPANY.id, parentCompanyId: null, businessGroupId: null, mappingVersionId: null, businessUnitId: null, businessUnitName: null, parentCompanyName: null, businessGroupName: null, asOf: '2026-12-28' };
export const GROUP_ANSWERS = {
  none: { ...answer, status: 'legacy', managed: false },
  published: { ...answer, status: 'ready', managed: true, businessUnitId: 'bg-2', businessUnitName: 'Fictional Independent Logistics and Warehousing Group', mappingVersionId: 'v1' },
  pending: { ...answer, status: 'pending', managed: true, mappingVersionId: 'v1' },
  kept: { ...answer, status: 'legacy', managed: true },
} as Record<'none' | 'published' | 'pending' | 'kept', DerivedOrganisationDisplay>;
