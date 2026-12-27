/**
 * Board 4972accf (API Builder, Stage 1), plan decision 2 — lib/outbound/api-fields.ts.
 * Every Personnel registry field is either allowed (normal or sensitive) or refused by exactly one named rule, so a new
 * registry field fails here until someone decides; the never-available categories are never offered.
 */
import { describe, expect, it } from 'vitest';
import { PERSONNEL_FIELDS } from '../lib/personnel-field-registry';
import {
  API_FIELDS, API_FIELD_REFUSALS, apiField, apiFieldRefusals, assertApiFieldSelection, sensitiveFieldIds,
} from '../lib/outbound/api-fields';

const registry = new Map(PERSONNEL_FIELDS.map(field => [field.id, field]));

describe('the allow-list covers the registry exactly', () => {
  it('every registry field is allowed or refused by exactly one rule, never both', () => {
    expect(PERSONNEL_FIELDS.length).toBeGreaterThan(300);
    const problems: string[] = [];
    for (const field of PERSONNEL_FIELDS) {
      const allowed = apiField(field.id) ? 1 : 0, refused = apiFieldRefusals(field.id).length;
      if (allowed + refused !== 1) problems.push(`${field.id}: allowed=${allowed} refusals=${refused}`);
    }
    expect(problems).toEqual([]);
  });
  it('every allowed id is a real registry field, single-valued and reportable', () => {
    for (const item of API_FIELDS) {
      const field = registry.get(item.id);
      expect(field, item.id).toBeDefined();
      expect(field!.grain, item.id).toBe('single');
      expect(field!.report.enabled, item.id).toBe(true);
      expect(['bank', 'payroll', 'statutory', 'leave', 'attendance', 'documents', 'restricted'], item.id).not.toContain(field!.sensitivity);
    }
  });
  it('every refusal rule matches at least one registry field (no dead rule)', () => {
    for (const rule of API_FIELD_REFUSALS) {
      for (const prefix of rule.prefixes ?? []) expect(PERSONNEL_FIELDS.some(field => field.id.startsWith(prefix)), prefix).toBe(true);
      for (const id of rule.ids ?? []) expect(registry.has(id), id).toBe(true);
    }
  });
  it('default receiver names are distinct', () => {
    const keys = API_FIELDS.map(field => field.key.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('plan decision 2', () => {
  const classOf = (id: string) => apiField(id)?.class ?? apiFieldRefusals(id)[0];
  it('normal: employee id, name, organisation, type, status, the dates and the direct superior', () => {
    for (const id of ['profile.personal_details.employeecode', 'profile.personal_details.fullname', 'employment.organisation_assignment.companyname',
      'employment.organisation_assignment.departmentname', 'employment.organisation_assignment.positionname', 'employment.organisation_assignment.gradename',
      'employment.additional_organisation_labels.orgbranch', 'employment.organisation_assignment.employmenttype', 'profile.personal_details.status',
      'employment.employment_dates_and_service.joindate', 'employment.employment_dates_and_service.confirmationdate',
      'employment.employment_dates_and_service.lastworkingdate', 'employment.direct_superior_and_history.fullname']) expect(classOf(id), id).toBe('normal');
  });
  it('sensitive, off until ticked: email, phone, address, date of birth, gender, nationality', () => {
    for (const id of ['profile.contact_and_permanent_address.primaryemail', 'profile.contact_and_permanent_address.phone',
      'profile.contact_and_permanent_address.permanentaddressline1', 'profile.personal_details.dateofbirth',
      'profile.personal_details.gender', 'profile.personal_details.nationality']) expect(classOf(id), id).toBe('sensitive');
  });
  it('never: identity documents, bank, pay, tax and statutory, race, religion, marital status, family, documents, photos', () => {
    expect(classOf('profile.identity_and_passport.icnumber')).toBe('identity_document');
    expect(classOf('profile.identity_and_passport.passportnumber')).toBe('identity_document');
    expect(classOf('profile.personal_details.race')).toBe('protected_characteristic');
    expect(classOf('profile.personal_details.religion')).toBe('protected_characteristic');
    expect(classOf('profile.personal_details.maritalstatus')).toBe('protected_characteristic');
    expect(classOf('profile.personal_details.photo')).toBe('photo_or_location');
    for (const field of PERSONNEL_FIELDS) {
      if (/^(bank_statutory|payroll|family|documents|leave|attendance|employment_history|others)\./.test(field.id)) expect(apiField(field.id), field.id).toBeUndefined();
      if (['bank', 'payroll', 'statutory'].includes(field.sensitivity)) expect(apiField(field.id), field.id).toBeUndefined();
    }
  });
});

describe('a saved selection', () => {
  const ok = [{ id: 'profile.personal_details.employeecode', key: 'employee_no' }, { id: 'profile.contact_and_permanent_address.primaryemail', key: 'email' }];
  it('accepts allowed fields with valid, distinct names and reports the sensitive ones', () => {
    expect(() => assertApiFieldSelection(ok)).not.toThrow();
    expect(sensitiveFieldIds(ok)).toEqual(['profile.contact_and_permanent_address.primaryemail']);
  });
  it.each([
    [[], 'fields.empty'],
    [[{ id: 'profile.identity_and_passport.icnumber', key: 'ic' }], 'fields.notAllowed'],
    [[{ id: 'bank_statutory.bank_information.bankpayeeresidency', key: 'x' }], 'fields.notAllowed'],
    [[ok[0], ok[0]], 'fields.duplicate'],
    [[{ ...ok[0], key: '1abc' }], 'fields.badName'],
    [[{ ...ok[0], key: 'recordId' }], 'fields.badName'],
    [[{ ...ok[0], key: 'a b' }], 'fields.badName'],
    [[ok[0], { ...ok[1], key: 'EMPLOYEE_NO' }], 'fields.nameTaken'],
  ])('refuses %j', (selection, message) => {
    expect(() => assertApiFieldSelection(selection)).toThrow(message);
  });
  it('refuses more than 60 fields', () => {
    const many = Array.from({ length: 61 }, (_, i) => ({ id: API_FIELDS[i % API_FIELDS.length].id, key: `k${i}` }));
    expect(() => assertApiFieldSelection(many)).toThrow('fields.tooMany');
  });
});
