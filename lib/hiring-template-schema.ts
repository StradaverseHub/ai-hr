/**
 * WHAT A HIRING DEFAULT TEMPLATE MAY HOLD (board 85115f2d, migration 10630).
 *
 * A template is written in the draft's own shape (`EmployeeDraftData`), so this module is a POLICY over the draft
 * schema and never a second list of employee fields: every key of the draft is given one of four classes.
 *
 *   fill          a template may set it; it is copied into the draft when the employee is created.
 *   per_person    it belongs to one person (decision 1 of the plan). Copied to several people it could pay the wrong
 *                 account or work tax out wrongly, so it is dropped on the server on save AND again on use.
 *   company_only  its choices differ by company (decision 5): a template for one company may set it, one for all
 *                 companies may not.
 *   system        written by the system (the Employee ID, the company) or kept only for drafts of an earlier shape.
 *
 * `satisfies Record<keyof …>` makes the list complete: a new draft field fails the type check until somebody classes it
 * here, and the template form then shows or locks it from the class with no further change.
 *
 * Client-safe: pure functions and constants. The server owns the decision (core/hiring-templates.ts).
 */
import {
  DRAFT_TABS,
  draftShowsEndDateBox,
  missingByTab,
  type DraftStatutoryRules,
  type DraftTabKey,
  type EmployeeDraftCostAllocation,
  type EmployeeDraftData,
  type EmployeeDraftEmergencyContact,
  type EmployeeDraftEmployment,
  type EmployeeDraftPayItem,
  type EmployeeDraftPayroll,
  type EmployeeDraftProfile,
  type EmployeeDraftQualification,
  type EmployeeDraftStatutory,
} from './employee-draft-schema';
import { PERSONNEL_FIELDS } from './personnel-field-registry';

export type HiringTemplateScope = 'company' | 'all';
export type HiringTemplateClass = 'fill' | 'per_person' | 'company_only' | 'system';

export const HIRING_TEMPLATE_NAME_MAX = 120;
/** The database's own bound on `hiring_default_template.data` (10630), in bytes of its text form. */
export const HIRING_TEMPLATE_DATA_MAX_BYTES = 65_536;

const PROFILE = {
  salutation: 'fill',
  gender: 'fill',
  maritalStatus: 'fill',
  nationality: 'fill',
  religion: 'fill',
  race: 'fill',
  permanentAddressLine1: 'fill',
  permanentAddressLine2: 'fill',
  permanentAddressLine3: 'fill',
  permanentPostcode: 'fill',
  permanentCity: 'fill',
  permanentState: 'fill',
  permanentCountry: 'fill',
  sameAsPermanent: 'fill',
  correspondenceAddressLine1: 'fill',
  correspondenceAddressLine2: 'fill',
  correspondenceAddressLine3: 'fill',
  correspondencePostcode: 'fill',
  correspondenceCity: 'fill',
  correspondenceState: 'fill',
  correspondenceCountry: 'fill',
  fullName: 'per_person',
  firstName: 'per_person',
  lastName: 'per_person',
  preferredName: 'per_person',
  primaryEmail: 'per_person',
  personalEmail: 'per_person',
  phone: 'per_person',
  homePhone: 'per_person',
  correspondenceMobilePhone: 'per_person',
  correspondenceHomePhone: 'per_person',
  // An explicit date of birth beats the one read from the IC at Activate, so a copied one would hide the right one.
  dateOfBirth: 'per_person',
  icNumber: 'per_person',
  passportNumber: 'per_person',
  passportIssueDate: 'per_person',
  passportExpiryDate: 'per_person',
  passportIssuingCountry: 'per_person',
  passportIssuingCountryCode: 'per_person',
  passportRemark: 'per_person',
  employeeCode: 'system',
  employeeIdMode: 'system',
} as const satisfies Record<keyof EmployeeDraftProfile, HiringTemplateClass>;

const EMPLOYMENT = {
  employmentType: 'fill',
  hiredOn: 'fill',
  provisionalEndOn: 'fill',
  probationValue: 'fill',
  probationUnit: 'fill',
  extendedProbationValue: 'fill',
  extendedProbationUnit: 'fill',
  confirmationDate: 'fill',
  noticeBeforeConfirmationValue: 'fill',
  noticeBeforeConfirmationUnit: 'fill',
  noticeAfterConfirmationValue: 'fill',
  noticeAfterConfirmationUnit: 'fill',
  orgDivision: 'fill',
  orgBranch: 'fill',
  orgRegion: 'fill',
  orgLine: 'fill',
  orgSection: 'fill',
  orgTeam: 'fill',
  orgBase: 'fill',
  employmentCategory: 'fill',
  departmentId: 'company_only',
  positionId: 'company_only',
  gradeId: 'company_only',
  reportingManagerEmploymentId: 'company_only',
  companyId: 'system',
  // The single cost centre of drafts written before the allocation list (`draftCostAllocations`).
  costCenterId: 'system',
} as const satisfies Record<keyof EmployeeDraftEmployment, HiringTemplateClass>;

/** The child relief table's cells (`childReliefTable_<category>_<share>`) belong to one person. They are the draft's only
 *  keys that come from a pattern, so they are classed here once and never copied. */
export const CHILD_RELIEF_CELL_CLASS: HiringTemplateClass = 'per_person';
const STATUTORY = {
  bankName: 'fill',
  bankPayeeResidency: 'fill',
  epfCitizenship: 'fill',
  epfMode: 'fill',
  epfEmployeeRate: 'fill',
  epfEmployerRate: 'fill',
  epfEmployeeAmount: 'fill',
  epfEmployerAmount: 'fill',
  epfManualReason: 'fill',
  employerBearsEpf: 'fill',
  socsoCategory: 'fill',
  eisCategory: 'fill',
  socsoEisPermanentResident: 'fill',
  subjectToSkbbk: 'fill',
  subjectToHrdf: 'fill',
  employerBearsSocso: 'fill',
  employerBearsEis: 'fill',
  employerBearsSkbbk: 'fill',
  taxCategory: 'fill',
  taxResidency: 'fill',
  employerBearsTax: 'fill',
  bankAccountNo: 'per_person',
  enableCustomHolderName: 'per_person',
  customHolderName: 'per_person',
  enableCustomHolderId: 'per_person',
  customHolderId: 'per_person',
  epfNumber: 'per_person',
  socsoNumber: 'per_person',
  taxNumber: 'per_person',
  perkesoFirstRegisteredOn: 'per_person',
  numChildren: 'per_person',
  childReliefMode: 'per_person',
  disabledIndividual: 'per_person',
  disabledSpouse: 'per_person',
  // Answers of drafts written before the current choices replaced them (`eisCategory`, `taxResidency`).
  eisEligible: 'system',
  isResident: 'system',
} as const satisfies Record<keyof EmployeeDraftStatutory, HiringTemplateClass>;

const PAYROLL = {
  basicSalary: 'fill',
  payMode: 'fill',
  paymentTerm: 'fill',
  rateAmount: 'fill',
  remarks: 'fill',
  paymentMethod: 'fill',
  payrollPolicyId: 'company_only',
  // The initial allowance of drafts written before the pay item list.
  monthlyAllowance: 'system',
} as const satisfies Record<keyof EmployeeDraftPayroll, HiringTemplateClass>;

/** Every section of the draft. `by_field` = judged key by key in HIRING_TEMPLATE_FIELDS. */
export const HIRING_TEMPLATE_SECTIONS = {
  creationDefaultsVersion: 'system',
  profile: 'by_field',
  employment: 'by_field',
  statutory: 'by_field',
  payroll: 'by_field',
  family: 'per_person',
  emergencyContacts: 'fill',
  qualifications: 'fill',
  payItems: 'company_only',
  costAllocations: 'company_only',
} as const satisfies Record<keyof EmployeeDraftData, HiringTemplateClass | 'by_field'>;

export const HIRING_TEMPLATE_FIELDS = { profile: PROFILE, employment: EMPLOYMENT, statutory: STATUTORY, payroll: PAYROLL } as const;
type FieldSection = keyof typeof HIRING_TEMPLATE_FIELDS;
const FIELD_SECTIONS = Object.keys(HIRING_TEMPLATE_FIELDS) as FieldSection[];

/** What each key of a list row holds. `key` is the form's own row identity: never stored, given afresh on every use. */
type RowKind = 'key' | 'text' | 'boolean';
const LIST_ROWS = {
  emergencyContacts: {
    key: 'key', fullName: 'text', relationship: 'text', mobilePhone: 'text', homePhone: 'text', address: 'text', remarks: 'text', priority: 'text',
  } satisfies Record<keyof EmployeeDraftEmergencyContact, RowKind>,
  qualifications: {
    key: 'key', qualification: 'text', description: 'text', fromYm: 'text', toYm: 'text', institute: 'text', major: 'text',
    graduationDate: 'text', result: 'text', isHighest: 'boolean',
  } satisfies Record<keyof EmployeeDraftQualification, RowKind>,
  payItems: {
    key: 'key', componentId: 'text', amount: 'text', currency: 'text', prorate: 'boolean', effectiveFrom: 'text', effectiveTo: 'text', remarks: 'text',
  } satisfies Record<keyof EmployeeDraftPayItem, RowKind>,
  costAllocations: { key: 'key', costCenterId: 'text', percentage: 'text' } satisfies Record<keyof EmployeeDraftCostAllocation, RowKind>,
} as const;
export type HiringTemplateList = keyof typeof LIST_ROWS;
const LISTS = Object.keys(LIST_ROWS) as HiringTemplateList[];

export const hiringTemplateAllows = (cls: HiringTemplateClass, scope: HiringTemplateScope): boolean =>
  cls === 'fill' || (cls === 'company_only' && scope === 'company');

/** The class of one draft key by its registry path (`form.draftPath`): `profile.gender`, `employment.gradeId`, `payItems`.
 *  Null = not a draft key. */
export function hiringTemplateClassOf(path: string): HiringTemplateClass | null {
  const dot = path.indexOf('.');
  const head = dot < 0 ? path : path.slice(0, dot);
  const key = dot < 0 ? '' : path.slice(dot + 1);
  if (key && Object.hasOwn(HIRING_TEMPLATE_FIELDS, head) && Object.hasOwn(HIRING_TEMPLATE_FIELDS[head as FieldSection], key))
    return (HIRING_TEMPLATE_FIELDS[head as FieldSection] as Record<string, HiringTemplateClass>)[key];
  if (head === 'statutory' && key.startsWith('childReliefTable_')) return CHILD_RELIEF_CELL_CLASS;
  const cls = Object.hasOwn(HIRING_TEMPLATE_SECTIONS, head) ? HIRING_TEMPLATE_SECTIONS[head as keyof EmployeeDraftData] : null;
  return cls === 'by_field' ? null : cls;
}

/** Controls of the form whose Personnel descriptor names no draft key: a group of them by id prefix, or one alone. */
const CONTROL_CLASS: readonly (readonly [string, HiringTemplateClass])[] = [
  // Read-only: it repeats who the template is for. The company itself is never stored with the values.
  ['employment.organisation_assignment.companyname', 'fill'],
  ['employment.additional_organisation_labels.', 'fill'],
  ['employment.cost_center_allocation.', 'company_only'],
  // Narrows the department list and is never stored; the business units differ by company.
  ['employment.organisation_assignment.businessunitname', 'company_only'],
  // Shows the Group Join Date again.
  ['employment.employment_dates_and_service.joindate', 'fill'],
  ['payroll.pay_items.', 'company_only'],
  ['bank_statutory.bank_information.bankpayeeresidency', 'fill'],
  ['bank_statutory.income_tax_pcb.childrelieftable_', 'per_person'],
  // Worked out from the date of birth.
  ['profile.personal_details.age', 'per_person'],
  ['profile.emergency_contact.', 'fill'],
  ['qualification.academic_and_professional_qualifications.', 'fill'],
];

/** The class of a control on the shared form, by its Personnel field id. Null = the form has no such control. */
export function hiringTemplateClassOfControl(fieldId: string): HiringTemplateClass | null {
  const listed = CONTROL_CLASS.find(([id]) => (id.endsWith('.') || id.endsWith('_') ? fieldId.startsWith(id) : fieldId === id));
  if (listed) return listed[1];
  const path = PERSONNEL_FIELDS.find((f) => f.id === fieldId)?.form?.draftPath;
  return path ? hiringTemplateClassOf(path) : null;
}

const PERIODS = [
  ['probationValue', 'probationUnit'],
  ['extendedProbationValue', 'extendedProbationUnit'],
  ['noticeBeforeConfirmationValue', 'noticeBeforeConfirmationUnit'],
  ['noticeAfterConfirmationValue', 'noticeAfterConfirmationUnit'],
] as const satisfies readonly (readonly [keyof EmployeeDraftEmployment, keyof EmployeeDraftEmployment])[];

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const textOf = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const blank = (v: string | undefined): boolean => (v ?? '').trim() === '';

/**
 * Keep only what a template of this scope may hold. It walks THIS module's keys and looks each one up in the input, so an
 * unknown or forged key is never copied: a value for one person, another company's choice, a system value or a value of the
 * wrong type simply is not there afterwards. Blank values are left out, so an unset field stays absent and is not filled in.
 */
export function sanitizeHiringTemplate(input: unknown, scope: HiringTemplateScope): EmployeeDraftData {
  const source = isRecord(input) ? input : {};
  const out: Record<string, unknown> = {};
  for (const section of FIELD_SECTIONS) {
    const values = source[section];
    if (!isRecord(values)) continue;
    const kept: Record<string, string> = {};
    for (const [key, cls] of Object.entries(HIRING_TEMPLATE_FIELDS[section])) {
      if (!hiringTemplateAllows(cls, scope) || !Object.hasOwn(values, key)) continue;
      const value = textOf(values[key]);
      if (value !== undefined) kept[key] = value;
    }
    if (Object.keys(kept).length) out[section] = kept;
  }
  for (const list of LISTS) {
    if (!hiringTemplateAllows(HIRING_TEMPLATE_SECTIONS[list], scope)) continue;
    const rows = Array.isArray(source[list]) ? (source[list] as unknown[]) : [];
    const kept = rows.filter(isRecord).flatMap((row) => {
      const clean: Record<string, string | boolean> = {};
      for (const [key, kind] of Object.entries(LIST_ROWS[list])) {
        if (kind === 'key' || !Object.hasOwn(row, key)) continue;
        if (kind === 'boolean') { if (typeof row[key] === 'boolean') clean[key] = row[key] as boolean; continue; }
        const value = textOf(row[key]);
        if (value !== undefined) clean[key] = value;
      }
      // A row somebody added and never filled in says nothing.
      return Object.values(clean).some((v) => typeof v === 'string') ? [clean] : [];
    });
    if (kept.length) out[list] = kept;
  }
  const data = out as EmployeeDraftData;
  const terms = data.employment as Record<string, string> | undefined;
  for (const [value, unit] of PERIODS) {
    // The unit box always shows one, Month to begin with: store what is shown, and never a unit without its number, which
    // would stop the company's own probation length from being filled in.
    if (terms?.[value] !== undefined) terms[unit] ??= 'month';
    else if (terms) delete terms[unit];
  }
  // The rate box is on the form only for a daily or hourly mode.
  if (data.payroll?.rateAmount !== undefined && (data.payroll.payMode ?? 'monthly') === 'monthly') delete data.payroll.rateAmount;
  // A Contract or Internship End Date is on the form only for those two types: one left behind by a change of type would be
  // a value nobody can see on the template.
  if (data.employment?.provisionalEndOn !== undefined && !draftShowsEndDateBox(data.employment.employmentType)) {
    delete data.employment.provisionalEndOn;
  }
  for (const section of FIELD_SECTIONS) if (data[section] && Object.keys(data[section]!).length === 0) delete data[section];
  return data;
}

/** Give every list row a new identity, for the form and for a draft: two drafts never share a row key. */
export function withFreshRowKeys(data: EmployeeDraftData, newKey: () => string): EmployeeDraftData {
  const next: EmployeeDraftData = { ...data };
  for (const list of LISTS) {
    const rows = data[list];
    if (rows?.length) (next as Record<string, unknown>)[list] = rows.map((row) => ({ ...row, key: newKey() }));
  }
  return next;
}

/** The template's values first, what HR typed on the create form second: a typed value always wins and a blank one never
 *  empties the template's. */
export function mergeHiringTemplate(template: EmployeeDraftData, typed: EmployeeDraftData): EmployeeDraftData {
  const out: Record<string, unknown> = { ...template };
  for (const [section, values] of Object.entries(typed)) {
    if (!isRecord(values)) {
      if (values !== undefined && !(Array.isArray(values) && values.length === 0)) out[section] = values;
      continue;
    }
    const given = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined && !(typeof v === 'string' && v.trim() === '')));
    out[section] = { ...((template as Record<string, unknown>)[section] as object | undefined), ...given };
  }
  return out as EmployeeDraftData;
}

/** Issues `missingByTab` can name that a template never carries. */
const NEVER_ON_A_TEMPLATE = new Set(['dateOfBirth', 'passport', 'customHolderName', 'customHolderId', 'childReliefTable', 'familyMemberName', 'familyMemberRelationship', 'familyMemberDate']);

/**
 * WRONG, NOT MISSING. A template is judged by the rule Activate uses (`missingByTab`), but a blank is never wrong on it: HR
 * completes the employee later. So every blank the rule would ask for is stood in by a value it accepts, and whatever is
 * still named was typed on the template and cannot be used: a salary below zero, a date that is not a date, an EPF rate
 * under the legal one. A bank name without an account number, Bank Transfer without a bank and a missing salary remark are
 * therefore allowed here and still refused at Activate, and a rule added to `missingByTab` later applies here too.
 */
export function hiringTemplateIssues(data: EmployeeDraftData, rules?: DraftStatutoryRules): Record<DraftTabKey, string[]> {
  const e = data.employment ?? {}, s = data.statutory ?? {}, pay = data.payroll ?? {};
  const or = (v: string | undefined, standIn: string) => (blank(v) ? standIn : v);
  const byBank = !blank(s.bankName) || pay.paymentMethod === 'bank_transfer';
  const stoodIn: EmployeeDraftData = {
    ...data,
    // Before any real date, so a typed confirmation date or pay item date is not judged against a join date nobody gave.
    employment: { ...e, departmentId: or(e.departmentId, '-'), employmentType: or(e.employmentType, 'full_time'), hiredOn: or(e.hiredOn, '1900-01-01') },
    statutory: {
      ...s,
      ...(byBank ? { bankName: or(s.bankName, '-'), bankAccountNo: '-' } : {}),
      epfCitizenship: or(s.epfCitizenship, 'pr'),
      epfEmployeeRate: or(s.epfEmployeeRate, '20'),
      epfEmployerRate: or(s.epfEmployerRate, '20'),
      epfEmployeeAmount: or(s.epfEmployeeAmount, '1'),
      epfEmployerAmount: or(s.epfEmployerAmount, '1'),
      epfManualReason: or(s.epfManualReason, '-'),
    },
    payroll: { ...pay, remarks: or(pay.remarks, '-'), rateAmount: or(pay.rateAmount, '1'), paymentMethod: or(pay.paymentMethod, 'cash') },
    emergencyContacts: data.emergencyContacts?.map((c) => ({ ...c, fullName: or(c.fullName, '-') })),
    qualifications: data.qualifications?.map((q) => ({ ...q, qualification: or(q.qualification, '-') })),
    payItems: data.payItems?.map((it, i) => ({ ...it, componentId: or(it.componentId, `blank-${i}`), amount: or(it.amount, '1') })),
    costAllocations: data.costAllocations?.map((r, i) => ({ ...r, costCenterId: or(r.costCenterId, `blank-${i}`), percentage: or(r.percentage, '0.01') })),
  };
  // The passport is never on a template, so its rule is not asked: a nationality alone is not a passport fault.
  const byTab = missingByTab(stoodIn, rules ? { ...rules, validatePassport: undefined } : undefined);
  return Object.fromEntries(DRAFT_TABS.map((tab) => [tab, byTab[tab].filter((f) => !NEVER_ON_A_TEMPLATE.has(f))])) as Record<DraftTabKey, string[]>;
}

/** The System Label list (lib/profile-options) each fillable value is chosen from; the same lists the draft form offers and
 *  the database checks when the employee is saved. Paths are this module's field ids. */
export const HIRING_TEMPLATE_LABEL_CATEGORY = {
  'profile.salutation': 'salutation',
  'profile.religion': 'religion',
  'profile.race': 'race',
  'profile.nationality': 'nationality',
  'profile.permanentState': 'state',
  'profile.permanentCountry': 'country',
  'profile.correspondenceState': 'state',
  'profile.correspondenceCountry': 'country',
  'employment.orgDivision': 'division',
  'employment.orgBranch': 'branch',
  'employment.orgRegion': 'region',
  'employment.orgLine': 'line',
  'employment.orgSection': 'section',
  'employment.orgTeam': 'team',
  'employment.orgBase': 'base',
  'employment.employmentCategory': 'category',
  'emergencyContacts.relationship': 'relationship',
  'qualifications.qualification': 'qualificationLevel',
} as const;

/** The records of one company a template can point at. */
export const HIRING_TEMPLATE_REFERENCES = {
  'employment.departmentId': 'department',
  'employment.positionId': 'position',
  'employment.gradeId': 'grade',
  'employment.reportingManagerEmploymentId': 'manager',
  'costAllocations.costCenterId': 'cost_center',
  'payroll.payrollPolicyId': 'payroll_policy',
  'payItems.componentId': 'pay_component',
} as const;
export type HiringTemplateReferenceKind = (typeof HIRING_TEMPLATE_REFERENCES)[keyof typeof HIRING_TEMPLATE_REFERENCES];
export type HiringTemplateFieldId = keyof typeof HIRING_TEMPLATE_LABEL_CATEGORY | keyof typeof HIRING_TEMPLATE_REFERENCES;
export const HIRING_TEMPLATE_CHOICE_IDS = [...Object.keys(HIRING_TEMPLATE_REFERENCES), ...Object.keys(HIRING_TEMPLATE_LABEL_CATEGORY)] as HiringTemplateFieldId[];

const partsOf = (id: string): [string, string] => [id.slice(0, id.indexOf('.')), id.slice(id.indexOf('.') + 1)];

/** Every value the data holds for one field id; one per row for a list. */
export function hiringTemplateValues(data: EmployeeDraftData, id: HiringTemplateFieldId): string[] {
  const [section, key] = partsOf(id);
  const value = (data as Record<string, unknown>)[section];
  const from = Array.isArray(value) ? value : [value];
  return from.flatMap((row) => { const v = isRecord(row) ? textOf(row[key]) : undefined; return v === undefined ? [] : [v]; });
}

/** Empty the values `unusable` names, and say which fields that was. A list row keeps its other values with the choice left
 *  blank, so a pay item or a cost centre share is never dropped without HR seeing it. */
export function withoutUnusable(data: EmployeeDraftData, unusable: (id: HiringTemplateFieldId, value: string) => boolean): { data: EmployeeDraftData; unfilled: HiringTemplateFieldId[] } {
  const next: Record<string, unknown> = { ...data };
  const unfilled: HiringTemplateFieldId[] = [];
  for (const id of HIRING_TEMPLATE_CHOICE_IDS) {
    if (!hiringTemplateValues(data, id).some((v) => unusable(id, v))) continue;
    unfilled.push(id);
    const [section, key] = partsOf(id);
    const without = (row: Record<string, unknown>) => { const { [key]: _gone, ...rest } = row; return rest; };
    const value = next[section];
    next[section] = Array.isArray(value)
      ? value.map((row: Record<string, unknown>) => (textOf(row[key]) !== undefined && unusable(id, textOf(row[key])!) ? without(row) : row))
      : without(value as Record<string, unknown>);
  }
  return { data: next as EmployeeDraftData, unfilled };
}

/** Of the fields a template could not fill in, those HR has still not filled in. A list is still open while a row of it
 *  has no choice; once the row is completed or removed, the line is gone. */
export function stillUnfilled(data: EmployeeDraftData, unfilled: readonly string[]): string[] {
  return unfilled.filter((id) => {
    const [section, key] = partsOf(id);
    const value = (data as Record<string, unknown>)[section];
    if (Array.isArray(value)) return value.some((row) => isRecord(row) && textOf(row[key]) === undefined);
    return !isRecord(value) || textOf(value[key]) === undefined;
  });
}

/** Fields whose Personnel descriptor carries no draft path: the organisation labels and the list rows. */
const DESCRIPTOR_ID: Partial<Record<HiringTemplateFieldId, string>> = {
  'employment.orgDivision': 'employment.additional_organisation_labels.orgdivision',
  'employment.orgBranch': 'employment.additional_organisation_labels.orgbranch',
  'employment.orgRegion': 'employment.additional_organisation_labels.orgregion',
  'employment.orgLine': 'employment.additional_organisation_labels.orgline',
  'employment.orgSection': 'employment.additional_organisation_labels.orgsection',
  'employment.orgTeam': 'employment.additional_organisation_labels.orgteam',
  'employment.orgBase': 'employment.additional_organisation_labels.orgbase',
  'employment.employmentCategory': 'employment.additional_organisation_labels.employmentcategory',
  'emergencyContacts.relationship': 'profile.emergency_contact.relationship',
  'qualifications.qualification': 'qualification.academic_and_professional_qualifications.level',
  'costAllocations.costCenterId': 'employment.draft_only_employment_fields.costcenterid',
  'payItems.componentId': 'payroll.pay_items.componentname',
};

/** The translation key of a field's own name on the form, from the shared Personnel declaration. Null = not a field. */
export function hiringTemplateFieldLabelKey(id: string): string | null {
  const descriptorId = DESCRIPTOR_ID[id as HiringTemplateFieldId];
  const field = PERSONNEL_FIELDS.find((f) => (descriptorId ? f.id === descriptorId : f.form?.draftPath === id));
  return field?.labelKey ?? null;
}

/** The tab a field id is on, for "Employment: Department" and for opening the right tab. */
export function hiringTemplateFieldTab(id: string): DraftTabKey {
  const [section] = partsOf(id);
  if (section === 'employment' || section === 'costAllocations') return 'job';
  if (section === 'statutory') return 'bankStatutory';
  if (section === 'payroll' || section === 'payItems') return 'payroll';
  return section === 'qualifications' ? 'qualification' : 'profile';
}
