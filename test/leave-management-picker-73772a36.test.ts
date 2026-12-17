/** Board 73772a36 — Leave Management's opt-in picker contract: Position, Job Grade and Sort, and that every existing
 * consumer's contract is unchanged (pure; no database). */
import { describe, expect, it } from 'vitest';
import { employeeChoiceKey, isEmployeeChoicePage, type EmployeeChoicePage } from '../lib/employee-choice';
import { LEAVE_MANAGEMENT_DEFAULT_SORT, leaveInquiryPickerInput, normalizeLeaveInquiryPicker } from '../lib/leave-inquiry-picker';
import { sortInquiryEmployees, sortInquiryEmployeesBy } from '../lib/leave-inquiry';
import { InquiryQueryError } from '../lib/leave-inquiry-query';

const P = '11111111-1111-4111-8111-111111111111';
const G = '22222222-2222-4222-8222-222222222222';

describe('73772a36 — the picker input', () => {
  it('an existing consumer normalizes exactly as before: five filters, nothing extra, not extended', () => {
    const out = normalizeLeaveInquiryPicker({ query: 'ali', status: 'active' });
    expect(out.filters).toEqual({ query: 'ali', companyId: '', businessUnitId: '', departmentId: '', status: 'active' });
    expect(Object.keys(out.filters)).toEqual(['query', 'companyId', 'businessUnitId', 'departmentId', 'status']);
    expect(out.extended).toBe(false);
    // The URL input without `extended` never reads the new keys, even when they are in the address.
    expect(leaveInquiryPickerInput({ pickerQ: 'a', pickerPosition: P, pickerGrade: G, pickerSort: 'code_desc' })).toEqual({
      query: 'a', companyId: undefined, businessUnitId: undefined, departmentId: undefined, status: undefined, selectedId: undefined,
    });
  });

  it('the workspace passes Position, Job Grade and Sort, which echo in the filters only when set', () => {
    const input = leaveInquiryPickerInput({ pickerPosition: P, pickerGrade: G, pickerSort: 'code_desc' }, undefined, { extended: true });
    expect(input).toMatchObject({ extended: true, positionId: P, gradeId: G, sort: 'code_desc' });
    const out = normalizeLeaveInquiryPicker(input);
    expect(out.filters).toEqual({ query: '', companyId: '', businessUnitId: '', departmentId: '', status: '', positionId: P, gradeId: G, sort: 'code_desc' });
    expect(out.extended).toBe(true);
    // No sort in the address: the workspace opens in Name A–Z order.
    expect(leaveInquiryPickerInput({}, undefined, { extended: true })).toEqual(expect.objectContaining({ sort: 'name_asc' }));
    expect(LEAVE_MANAGEMENT_DEFAULT_SORT).toBe('name_asc');
    expect(leaveInquiryPickerInput({}, undefined, { extended: true })).not.toHaveProperty('positionId');
  });

  it('refuses a malformed position, grade, sort or extended flag', () => {
    for (const bad of [{ positionId: 'not-a-uuid' }, { gradeId: "x' or 1=1" }, { sort: 'salary_desc' }, { extended: 'yes' }, { positionId: 7 }]) {
      expect(() => normalizeLeaveInquiryPicker(bad as never), JSON.stringify(bad)).toThrow(InquiryQueryError);
    }
    expect(() => leaveInquiryPickerInput({ pickerGrade: [G, G] }, undefined, { extended: true })).toThrow(InquiryQueryError);
  });

  it('the cache key of an existing consumer is byte-identical; a set opt-in key changes it', () => {
    const base = { query: 'Ali ', companyId: 'c', businessUnitId: '', departmentId: '', status: 'active' };
    expect(employeeChoiceKey(base, 25, 'names')).toBe(JSON.stringify(['ali', 'c', '', '', 'active', 25, 'names']));
    expect(employeeChoiceKey({ ...base, positionId: '', gradeId: '', sort: '' }, 25, 'names')).toBe(employeeChoiceKey(base, 25, 'names'));
    expect(employeeChoiceKey({ ...base, sort: 'name_desc' }, 25, 'names')).not.toBe(employeeChoiceKey(base, 25, 'names'));
    expect(employeeChoiceKey({ ...base, gradeId: G }, 25, 'names')).not.toBe(employeeChoiceKey({ ...base, positionId: G }, 25, 'names'));
  });

  it('a page with or without the new option lists validates; a malformed option list does not', () => {
    const page: EmployeeChoicePage = {
      contextId: 'x', rows: [], selected: null, total: 0, offset: 0, limit: 25, labelMode: 'names',
      filters: { query: '', companyId: '', businessUnitId: '', departmentId: '', status: '' },
      companyOptions: [], businessUnitOptions: [], departmentOptions: [], allDepartmentOptions: [],
    };
    expect(isEmployeeChoicePage(page)).toBe(true);
    expect(isEmployeeChoicePage({ ...page, filters: { ...page.filters, sort: 'name_asc' }, positionOptions: [{ id: P, name: 'Clerk' }], gradeOptions: [] })).toBe(true);
    expect(isEmployeeChoicePage({ ...page, positionOptions: [{ id: P }] })).toBe(false);
    expect(isEmployeeChoicePage({ ...page, filters: { ...page.filters, sort: 3 } })).toBe(false);
  });
});

describe('73772a36 — the four list orders', () => {
  const rows = [
    { employmentId: 'e1', name: 'Bala', company: 'Zeta Sdn Bhd', employeeCode: 'EMP-10' },
    { employmentId: 'e2', name: 'aisyah', company: 'Alpha Sdn Bhd', employeeCode: 'EMP-2' },
    { employmentId: 'e3', name: 'Chen', company: 'Alpha Sdn Bhd', employeeCode: null },
    { employmentId: 'e4', name: 'Aisyah', company: 'Zeta Sdn Bhd', employeeCode: 'EMP-1' },
  ];
  const ids = (out: typeof rows) => out.map((r) => r.employmentId);

  it('with no sort the existing Company, then Name order is untouched', () => {
    expect(ids(sortInquiryEmployeesBy(rows, undefined, 'en'))).toEqual(ids(sortInquiryEmployees(rows, 'en')));
    expect(ids(sortInquiryEmployeesBy(rows, undefined, 'en'))).toEqual(['e2', 'e3', 'e4', 'e1']);
  });
  it('Name A–Z and Z–A compare names (case-insensitive), then company', () => {
    expect(ids(sortInquiryEmployeesBy(rows, 'name_asc', 'en'))).toEqual(['e2', 'e4', 'e1', 'e3']);
    expect(ids(sortInquiryEmployeesBy(rows, 'name_desc', 'en'))).toEqual(['e3', 'e1', 'e2', 'e4']);
  });
  it('Employee ID ascending and descending use numeric order and keep a missing ID last both ways', () => {
    expect(ids(sortInquiryEmployeesBy(rows, 'code_asc', 'en'))).toEqual(['e4', 'e2', 'e1', 'e3']);
    expect(ids(sortInquiryEmployeesBy(rows, 'code_desc', 'en'))).toEqual(['e1', 'e2', 'e4', 'e3']);
  });
  it('does not reorder its input in place', () => {
    const copy = rows.map((r) => ({ ...r }));
    sortInquiryEmployeesBy(copy, 'name_desc', 'en');
    expect(ids(copy)).toEqual(['e1', 'e2', 'e3', 'e4']);
  });
});
