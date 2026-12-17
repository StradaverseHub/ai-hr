/**
 * 73772a36 — the Leave Management workspace, the parts that need no database: the picker contract's new
 * opt-in narrowers and order, the workspace URL, the Settings / Function Access registration, and the
 * page's scope and switching wiring. The picker's database behaviour is test/leave-management-73772a36-db.test.ts;
 * the shared panel's rendered behaviour is test/leave-management-73772a36.dom.test.tsx.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sortPickerEmployees } from '../lib/leave-inquiry';
import { normalizeLeaveInquiryPicker, workforcePickerInput, leaveInquiryPickerInput } from '../lib/leave-inquiry-picker';
import { employeeChoiceKey, isEmployeeChoicePage, type EmployeeChoicePage } from '../lib/employee-choice';
import { InquiryQueryError } from '../lib/leave-inquiry-query';
import { LEAVE_MANAGEMENT_HREF, leaveManagementHref, parseLeaveManagementTab } from '../lib/leave-management';
import { SCREENS, canReach } from '../lib/permissions';
import { LEAVE_SETTINGS_DESTINATIONS } from '../packs/leave';
import { LEAVE_CONFIG_MAP } from '../components/leave-config-map';

const root = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const P1 = '11111111-1111-4111-8111-111111111111';
const G1 = '22222222-2222-4222-8222-222222222222';

describe('73772a36 — the four orders, against an independently written expectation', () => {
  // Deliberately awkward: case and accents that must not split, numeric IDs that a string sort gets
  // wrong (E2 < E10), a missing ID, and a duplicated name that only the tie-break can order.
  const rows = [
    { employmentId: 'id-5', name: 'émile Tan', employeeCode: 'E10' },
    { employmentId: 'id-1', name: 'Aisha', employeeCode: 'E2' },
    { employmentId: 'id-3', name: 'aisha', employeeCode: null },
    { employmentId: 'id-2', name: 'Bala', employeeCode: 'E1' },
    { employmentId: 'id-4', name: 'Chen', employeeCode: 'e3' },
  ];
  const ids = (sorted: typeof rows) => sorted.map((r) => r.employmentId);
  it('Name A–Z and Z–A use the locale collator (case- and accent-insensitive), ties by ID then internal id', () => {
    // Aisha/aisha compare equal by name; '' (no code) sorts before 'E2' in the tie-break.
    expect(ids(sortPickerEmployees(rows, 'name_asc', 'en'))).toEqual(['id-3', 'id-1', 'id-2', 'id-4', 'id-5']);
    expect(ids(sortPickerEmployees(rows, 'name_desc', 'en'))).toEqual(['id-5', 'id-4', 'id-2', 'id-3', 'id-1']);
  });
  it('Employee ID ascending/descending compare numerically, and a missing ID is last both ways', () => {
    expect(ids(sortPickerEmployees(rows, 'code_asc', 'en'))).toEqual(['id-2', 'id-1', 'id-4', 'id-5', 'id-3']);
    expect(ids(sortPickerEmployees(rows, 'code_desc', 'en'))).toEqual(['id-5', 'id-4', 'id-1', 'id-2', 'id-3']);
  });
  it('does not mutate its input', () => {
    const before = ids(rows);
    sortPickerEmployees(rows, 'code_desc', 'en');
    expect(ids(rows)).toEqual(before);
  });
});

describe('73772a36 — the picker contract: opt-in, validated, and unchanged for every other screen', () => {
  it('an existing request normalizes to exactly the five filters it always had, with the same key', () => {
    const { filters, sort, workforceFacets } = normalizeLeaveInquiryPicker({ query: 'ai', status: 'active' });
    expect(filters).toEqual({ query: 'ai', companyId: '', businessUnitId: '', departmentId: '', status: 'active' });
    expect(sort).toBeUndefined();
    expect(workforceFacets).toBe(false);
    expect(employeeChoiceKey(filters, 0, 'names')).toBe(JSON.stringify(['ai', '', '', '', 'active', 0, 'names']));
  });
  it('accepts Position, Job Grade and each of the four orders, and carries them in the key', () => {
    for (const order of ['name_asc', 'name_desc', 'code_asc', 'code_desc'] as const) {
      const out = normalizeLeaveInquiryPicker({ positionId: P1, gradeId: G1, sort: order, facets: 'workforce' });
      expect(out.filters).toMatchObject({ positionId: P1, gradeId: G1, sort: order });
      expect(out.sort).toBe(order);
      expect(out.workforceFacets).toBe(true);
      expect(employeeChoiceKey(out.filters, 0, 'names')).toContain(order);
    }
    // facets alone opts in with empty narrowers, and that key equals the plain key (nothing narrows yet).
    const opted = normalizeLeaveInquiryPicker({ facets: 'workforce' });
    expect(opted.filters).toMatchObject({ positionId: '', gradeId: '', sort: '' });
    expect(employeeChoiceKey(opted.filters, 0, 'names')).toBe(employeeChoiceKey(normalizeLeaveInquiryPicker({}).filters, 0, 'names'));
  });
  it.each([
    [{ positionId: 'not-a-uuid' }],
    [{ gradeId: "1' or '1'='1" }],
    [{ sort: 'salary_desc' }],
    [{ sort: 'name_asc; drop table x' }],
    [{ facets: 'everything' }],
    [{ positionId: 42 }],
  ])('refuses %j', (input) => {
    expect(() => normalizeLeaveInquiryPicker(input as never)).toThrow(InquiryQueryError);
  });
  it('reads the workspace URL, refusing a repeated parameter', () => {
    expect(workforcePickerInput({ pickerQ: 'ai', pickerPosition: P1, pickerGrade: G1, pickerSort: 'code_desc' }, 'sel')).toEqual({
      ...leaveInquiryPickerInput({ pickerQ: 'ai' }, 'sel'), positionId: P1, gradeId: G1, sort: 'code_desc', facets: 'workforce',
    });
    expect(() => workforcePickerInput({ pickerGrade: [G1, G1] })).toThrow(InquiryQueryError);
  });
  it('the page validator accepts the new options and refuses malformed ones', () => {
    const page: EmployeeChoicePage = {
      contextId: 'c', rows: [], selected: null, total: 0, offset: 0, limit: 25, labelMode: 'names',
      filters: { query: '', companyId: '', businessUnitId: '', departmentId: '', status: '', positionId: '', gradeId: '', sort: '' },
      companyOptions: [], businessUnitOptions: [], departmentOptions: [], allDepartmentOptions: [],
      positionOptions: [{ id: P1, name: 'Clerk' }], gradeOptions: [{ id: G1, name: 'G1' }],
    };
    expect(isEmployeeChoicePage(page)).toBe(true);
    expect(isEmployeeChoicePage({ ...page, positionOptions: [{ id: 1, name: 'x' }] })).toBe(false);
    expect(isEmployeeChoicePage({ ...page, filters: { ...page.filters, sort: 3 } })).toBe(false);
    const { positionOptions: _p, gradeOptions: _g, ...legacy } = page;
    expect(isEmployeeChoicePage({ ...legacy, filters: { query: '', companyId: '', businessUnitId: '', departmentId: '', status: '' } })).toBe(true);
  });
});

describe('73772a36 — the workspace URL', () => {
  it('an unknown or repeated tab falls back to Leave Entitlement', () => {
    expect(parseLeaveManagementTab('taken')).toBe('taken');
    expect(parseLeaveManagementTab('adjustments')).toBe('adjustments');
    expect(parseLeaveManagementTab('payroll')).toBe('entitlement');
    expect(parseLeaveManagementTab(['taken', 'history'])).toBe('entitlement');
    expect(parseLeaveManagementTab(undefined)).toBe('entitlement');
  });
  it('a tab link keeps the employee and the picker context, and nothing else', () => {
    const href = leaveManagementHref({ emp: 'E', pickerQ: 'ai', pickerGrade: G1, pickerSort: 'name_desc', type: 'annual', page: '3' }, { tab: 'history' });
    const url = new URL(href, 'https://fixture.invalid');
    expect(url.pathname).toBe(LEAVE_MANAGEMENT_HREF);
    expect(Object.fromEntries(url.searchParams)).toEqual({ emp: 'E', pickerQ: 'ai', pickerGrade: G1, pickerSort: 'name_desc', tab: 'history' });
    expect(leaveManagementHref({}, { tab: 'entitlement' })).toBe(LEAVE_MANAGEMENT_HREF);
  });
});

describe('73772a36 — where it lives and who may open it', () => {
  it('is the ninth Leave Settings card, after the eight unchanged entries', () => {
    expect(LEAVE_SETTINGS_DESTINATIONS.map((row) => row.labelKey)).toEqual([
      'leaveEntitlements', 'leaveSharedGroups', 'leaveBalanceHealth', 'leaveGenerate', 'leaveEarnedAccrual',
      'leaveApprovalWorkflow', 'leaveCompanyRules', 'leaveSpecialSetting', 'leaveManagement',
    ]);
    expect(LEAVE_SETTINGS_DESTINATIONS.at(-1)!.href).toBe(LEAVE_MANAGEMENT_HREF);
    expect(LEAVE_CONFIG_MAP.find((g) => g.id === 'leaveManagement')!.items).toEqual([{ id: 'leaveManagement', href: LEAVE_MANAGEMENT_HREF }]);
  });
  it('has its own Function Access row on the Employee Leave Inquiry guard — HR administrators only', () => {
    const row = SCREENS.find((s) => s.screenKey === 'leaveManagement')!;
    const inquiry = SCREENS.find((s) => s.screenKey === 'leaveEmployeeBalances')!;
    expect(row).toMatchObject({ href: LEAVE_MANAGEMENT_HREF, routes: [LEAVE_MANAGEMENT_HREF], guard: 'scopedAdmin', labelKey: 'admin.users.screen.leaveManagement' });
    expect(row.guard).toBe(inquiry.guard);
    for (const role of ['hr_admin', 'super_admin'] as const) expect(canReach(role, row)).toBe(true);
    for (const role of ['employee', 'manager', 'payroll_partner'] as const) expect(canReach(role, row)).toBe(false);
    expect(SCREENS.filter((s) => s.routes.includes(LEAVE_MANAGEMENT_HREF))).toHaveLength(1);
  });
  it('the page calls the guard first and resolves the employee only through the inquiry snapshot', () => {
    const page = read('app/admin/leave-config/leave-management/page.tsx');
    const body = page.slice(page.indexOf('export default async function'));
    expect(body.indexOf('await scopedAdmin()')).toBeGreaterThan(-1);
    expect(body.indexOf('await scopedAdmin()')).toBeLessThan(body.indexOf('leaveInquirySnapshot('));
    // The URL employee is handed to the snapshot (which refuses one outside the admin's companies) and the
    // refusal renders the invalid-link card rather than anybody's data.
    expect(body).toContain("parseInquiryQuery({ emp: sp.emp }, 'balances')");
    expect(body).toMatch(/catch \(error\) \{\s*if \(!\(error instanceof InquiryQueryError\)\) throw error;/);
    // The selection the panel and header use is the snapshot's, never the raw query param.
    expect(body).toContain('selectedId: scope.selected?.employmentId ?? null');
    expect(body).not.toMatch(/selectedId=\{sp\.emp/);
    // Only this screen switches the three opt-in controls on.
    expect(body).toMatch(/showPositionFilter\s+showGradeFilter\s+showSort/);
    // It shows none of the eight existing Settings entries (rev 2): no card grid, no link to them.
    for (const row of LEAVE_SETTINGS_DESTINATIONS.slice(0, 8)) expect(page).not.toContain(`'${row.href}'`);
    expect(page).not.toContain('LEAVE_SETTINGS_DESTINATIONS');
  });
  it('a new employee is a new boundary: header and tab body are keyed by the selected employment', () => {
    const page = read('app/admin/leave-config/leave-management/page.tsx');
    expect(page).toContain('<Suspense key={selectedId}');
    expect(page).toContain('<div key={selectedId}');
    // The open tab rides along when another employee is chosen.
    expect(page).toContain("if (tab !== 'entitlement') preserve.tab = tab;");
    const header = read('components/leave/leave-management-header.tsx');
    expect(header).toContain('leaveManagementHeaderTx(tx, session, scope, query, today)');
    expect(header).toContain('{ selectionOnly: true }');
  });
  it('the opt-in controls are switched on by this screen ONLY — every other panel consumer is untouched', () => {
    const consumers = fs.readdirSync(path.join(root, 'app'), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx$/.test(f)).map((f) => path.join('app', f))
      .filter((f) => read(f).includes('<EmployeeScopePanel'));
    expect(consumers.length).toBeGreaterThanOrEqual(10);
    for (const file of consumers) {
      const src = read(file);
      const on = /showPositionFilter|showGradeFilter|showSort/.test(src);
      expect(on, file).toBe(file === path.join('app', 'admin/leave-config/leave-management/page.tsx'));
    }
  });
  it('labels exist in all six languages', () => {
    for (const locale of ['en', 'ms', 'ta', 'th', 'vi', 'zh']) {
      const m = JSON.parse(read(`messages/${locale}.json`));
      expect(m.nav.leaveManagement, locale).toBeTruthy();
      expect(m.admin.users.screen.leaveManagement, locale).toBeTruthy();
      for (const key of ['filterPosition', 'allPositions', 'filterGrade', 'allGrades', 'sortLabel', 'sortDefault', 'sortNameAsc', 'sortNameDesc', 'sortCodeAsc', 'sortCodeDesc', 'activeFilters', 'removeFilter', 'clearAll']) {
        expect(m.employeePanel[key], `${locale} employeePanel.${key}`).toBeTruthy();
      }
      expect(Object.keys(m.leaveManagement).sort(), locale).toEqual(Object.keys(JSON.parse(read('messages/en.json')).leaveManagement).sort());
    }
  });
});
