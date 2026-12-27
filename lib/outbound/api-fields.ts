/**
 * Board 4972accf (API Builder, Stage 1), plan decision 2 — WHICH EMPLOYEE FIELDS AN API ACTION MAY SEND.
 *
 * One explicit allow-list keyed by the Personnel registry's persisted field ids (lib/personnel-field-registry.ts), not
 * by its sensitivity category: the registry's 'identity' category holds phone, email and gender as well as identity
 * documents, race and religion, so it cannot be the limit on its own.
 *  - NORMAL fields can be ticked freely.
 *  - SENSITIVE fields are off until ticked, and carry a mark on the screen and on the approval.
 *  - Everything else is NEVER available in this version, by a named reason below. A registry field that is neither
 *    allowed nor matched by a refusal rule fails test/api-builder-fields.test.ts, so a new Personnel field is never
 *    offered (or silently refused) without a decision.
 * Being on this list is necessary, not sufficient: the action's owner must also be able to read the field in every
 * company of the action (core/employee-master-access.ts masterReportFieldsTx), checked when it is saved, approved and
 * at every run.
 */
export type ApiFieldClass = 'normal' | 'sensitive';
export type ApiField = { id: string; class: ApiFieldClass; key: string };

/** Registry id → its class and the default name the receiver sees (renameable per action). */
export const API_FIELDS: readonly ApiField[] = Object.freeze([
  // Normal: Employee ID, name, company, department, position, grade, other organisation labels, employment type,
  // status, join, confirmation and last working dates, direct superior.
  { id: 'profile.personal_details.employeecode', class: 'normal', key: 'employeeId' },
  { id: 'profile.personal_details.fullname', class: 'normal', key: 'fullName' },
  { id: 'profile.personal_details.firstname', class: 'normal', key: 'firstName' },
  { id: 'profile.personal_details.lastname', class: 'normal', key: 'lastName' },
  { id: 'profile.personal_details.preferredname', class: 'normal', key: 'preferredName' },
  { id: 'profile.personal_details.status', class: 'normal', key: 'status' },
  { id: 'employment.organisation_assignment.companyname', class: 'normal', key: 'company' },
  { id: 'employment.organisation_assignment.businessunitname', class: 'normal', key: 'businessGroup' },
  { id: 'employment.organisation_assignment.departmentname', class: 'normal', key: 'department' },
  { id: 'employment.organisation_assignment.positionname', class: 'normal', key: 'position' },
  { id: 'employment.organisation_assignment.gradename', class: 'normal', key: 'grade' },
  { id: 'employment.organisation_assignment.employmenttype', class: 'normal', key: 'employmentType' },
  { id: 'employment.additional_organisation_labels.orgdivision', class: 'normal', key: 'division' },
  { id: 'employment.additional_organisation_labels.orgbranch', class: 'normal', key: 'branch' },
  { id: 'employment.additional_organisation_labels.orgregion', class: 'normal', key: 'region' },
  { id: 'employment.additional_organisation_labels.orgline', class: 'normal', key: 'line' },
  { id: 'employment.additional_organisation_labels.orgsection', class: 'normal', key: 'section' },
  { id: 'employment.additional_organisation_labels.orgteam', class: 'normal', key: 'team' },
  { id: 'employment.additional_organisation_labels.orgbase', class: 'normal', key: 'base' },
  { id: 'employment.additional_organisation_labels.employmentcategory', class: 'normal', key: 'category' },
  { id: 'employment.employment_dates_and_service.hiredon', class: 'normal', key: 'groupJoinDate' },
  { id: 'employment.employment_dates_and_service.joindate', class: 'normal', key: 'joinDate' },
  { id: 'employment.employment_dates_and_service.confirmationdate', class: 'normal', key: 'confirmationDate' },
  { id: 'employment.employment_dates_and_service.finalconfirmationdate', class: 'normal', key: 'finalConfirmationDate' },
  { id: 'employment.employment_dates_and_service.lastworkingdate', class: 'normal', key: 'lastWorkingDate' },
  { id: 'employment.direct_superior_and_history.employeecode', class: 'normal', key: 'superiorEmployeeId' },
  { id: 'employment.direct_superior_and_history.fullname', class: 'normal', key: 'superiorName' },
  // Sensitive, off until ticked: email, phone, address, date of birth, gender, nationality.
  { id: 'profile.contact_and_permanent_address.primaryemail', class: 'sensitive', key: 'workEmail' },
  { id: 'profile.contact_and_permanent_address.personalemail', class: 'sensitive', key: 'personalEmail' },
  { id: 'profile.contact_and_permanent_address.phone', class: 'sensitive', key: 'mobilePhone' },
  { id: 'profile.contact_and_permanent_address.homephone', class: 'sensitive', key: 'homePhone' },
  { id: 'profile.contact_and_permanent_address.permanentaddressline1', class: 'sensitive', key: 'addressLine1' },
  { id: 'profile.contact_and_permanent_address.permanentaddressline2', class: 'sensitive', key: 'addressLine2' },
  { id: 'profile.contact_and_permanent_address.permanentaddressline3', class: 'sensitive', key: 'addressLine3' },
  { id: 'profile.contact_and_permanent_address.permanentpostcode', class: 'sensitive', key: 'postcode' },
  { id: 'profile.contact_and_permanent_address.permanentcity', class: 'sensitive', key: 'city' },
  { id: 'profile.contact_and_permanent_address.permanentstate', class: 'sensitive', key: 'state' },
  { id: 'profile.contact_and_permanent_address.permanentcountry', class: 'sensitive', key: 'country' },
  { id: 'profile.correspondence_address.correspondenceaddressline1', class: 'sensitive', key: 'correspondenceAddressLine1' },
  { id: 'profile.correspondence_address.correspondenceaddressline2', class: 'sensitive', key: 'correspondenceAddressLine2' },
  { id: 'profile.correspondence_address.correspondenceaddressline3', class: 'sensitive', key: 'correspondenceAddressLine3' },
  { id: 'profile.correspondence_address.correspondencepostcode', class: 'sensitive', key: 'correspondencePostcode' },
  { id: 'profile.correspondence_address.correspondencecity', class: 'sensitive', key: 'correspondenceCity' },
  { id: 'profile.correspondence_address.correspondencestate', class: 'sensitive', key: 'correspondenceState' },
  { id: 'profile.correspondence_address.correspondencecountry', class: 'sensitive', key: 'correspondenceCountry' },
  { id: 'profile.correspondence_address.correspondencemobilephone', class: 'sensitive', key: 'correspondenceMobilePhone' },
  { id: 'profile.correspondence_address.correspondencehomephone', class: 'sensitive', key: 'correspondenceHomePhone' },
  { id: 'profile.personal_details.dateofbirth', class: 'sensitive', key: 'dateOfBirth' },
  { id: 'profile.personal_details.age', class: 'sensitive', key: 'age' },
  { id: 'profile.personal_details.gender', class: 'sensitive', key: 'gender' },
  { id: 'profile.personal_details.nationality', class: 'sensitive', key: 'nationality' },
] as const satisfies readonly ApiField[]);

export type ApiFieldRefusal =
  | 'identity_document' | 'bank_pay_tax_statutory' | 'protected_characteristic' | 'family_or_emergency'
  | 'health_or_documents' | 'photo_or_location' | 'leave_or_attendance' | 'history_or_audit'
  | 'internal_record' | 'not_offered';

/**
 * Never available in this version, by reason. Prefixes are whole registry sections (a trailing dot); exact ids name
 * single fields. Order does not matter: a field must match exactly one entry of allow-list ∪ these rules.
 */
export const API_FIELD_REFUSALS: readonly { reason: ApiFieldRefusal; prefixes?: readonly string[]; ids?: readonly string[] }[] = Object.freeze([
  { reason: 'identity_document', prefixes: ['profile.identity_and_passport.'] },
  { reason: 'bank_pay_tax_statutory', prefixes: ['bank_statutory.', 'payroll.'] },
  { reason: 'protected_characteristic', ids: ['profile.personal_details.race', 'profile.personal_details.religion', 'profile.personal_details.maritalstatus'] },
  { reason: 'family_or_emergency', prefixes: ['family.', 'profile.emergency_contact.'] },
  { reason: 'health_or_documents', prefixes: ['documents.'] },
  { reason: 'photo_or_location', ids: ['profile.personal_details.photo'] },
  { reason: 'leave_or_attendance', prefixes: ['leave.', 'attendance.'] },
  { reason: 'history_or_audit', prefixes: ['employment_history.', 'others.', 'employment.approval_delegations.', 'employment.cost_center_allocation.'],
    ids: ['employment.direct_superior_and_history.employeecode_3', 'employment.direct_superior_and_history.fullname_4',
      'employment.direct_superior_and_history.validfrom', 'employment.direct_superior_and_history.validto'] },
  { reason: 'internal_record', prefixes: ['employment.data_classification.', 'employment.draft_only_employment_fields.', 'profile.draft_only_saved_address_choice.'],
    ids: ['employment.direct_superior_and_history.superioremploymentid', 'profile.correspondence_address.copypermanentaddress'] },
  // In the registry, but not in the plan's lists (decision 2): never available until a later plan names them.
  { reason: 'not_offered', prefixes: ['qualification.'], ids: [
    'profile.personal_details.salutation',
    'employment.employment_dates_and_service.groupservice', 'employment.employment_dates_and_service.companyservice',
    'employment.employment_dates_and_service.yearofservice', 'employment.employment_dates_and_service.probationunit',
    'employment.employment_dates_and_service.probationvalue', 'employment.employment_dates_and_service.extendedprobationvalue',
    'employment.employment_dates_and_service.noticebeforeconfirmationvalue', 'employment.employment_dates_and_service.noticeafterconfirmationvalue',
    'employment.employment_dates_and_service.extendedprobationunit', 'employment.employment_dates_and_service.extendedconfirmationdate',
    'employment.employment_dates_and_service.contractstartdate', 'employment.employment_dates_and_service.contractnumber',
    'employment.employment_dates_and_service.contractenddate', 'employment.employment_dates_and_service.contractremark',
    'employment.employment_dates_and_service.noticebeforeconfirmationunit', 'employment.employment_dates_and_service.noticeafterconfirmationunit',
    'employment.employment_dates_and_service.tenderresignationdate', 'employment.employment_dates_and_service.resignationdate',
  ] },
]);

const byId = new Map(API_FIELDS.map(field => [field.id, field]));

export function apiField(id: string): ApiField | undefined { return byId.get(id); }

/** The refusal reasons that match a registry id (a correct table gives exactly one for every id not allowed). */
export function apiFieldRefusals(id: string): ApiFieldRefusal[] {
  return API_FIELD_REFUSALS.filter(rule => rule.ids?.includes(id) || rule.prefixes?.some(prefix => id.startsWith(prefix))).map(rule => rule.reason);
}

/** A receiver's field name: letters, digits, underscore, dot or hyphen, starting with a letter or underscore. */
export const API_KEY = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
/** Names the body already uses for its own purpose. */
export const API_RESERVED_KEYS = new Set(['recordId', '__proto__']);

export type ApiFieldSelection = { id: string; key: string };

/**
 * A chosen field list, as an administrator saves it: known, allowed, once each, at least one, at most 60, and the
 * receiver's names valid and distinct. Throws an Error whose message names the problem (shown as a field error).
 */
export function assertApiFieldSelection(selection: readonly ApiFieldSelection[]): void {
  if (!selection.length) throw new Error('fields.empty');
  if (selection.length > 60) throw new Error('fields.tooMany');
  const ids = new Set<string>(), keys = new Set<string>();
  for (const { id, key } of selection) {
    if (!byId.has(id)) throw new Error('fields.notAllowed');
    if (ids.has(id)) throw new Error('fields.duplicate');
    ids.add(id);
    if (!API_KEY.test(key) || API_RESERVED_KEYS.has(key)) throw new Error('fields.badName');
    if (keys.has(key.toLowerCase())) throw new Error('fields.nameTaken');
    keys.add(key.toLowerCase());
  }
}

/** The sensitive fields of a selection (shown marked, and listed on the approval). */
export function sensitiveFieldIds(selection: readonly ApiFieldSelection[]): string[] {
  return selection.filter(item => byId.get(item.id)?.class === 'sensitive').map(item => item.id);
}
