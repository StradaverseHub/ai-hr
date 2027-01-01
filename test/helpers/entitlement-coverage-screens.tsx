/**
 * Board ef42c78b — what the component tests of Employee Coverage draw with: fictional rows, one employee's answer, and the
 * option lists of the filters. Names are examples only. The reader that gives the real ones is core/entitlement-coverage.ts.
 */
import type { EntitlementTableRow } from '../../app/admin/leave-config/entitlement-tables/entitlement-table-list';
import type { CriteriaSection } from '../../core/org-criteria-form';
import type { EntitlementCoverageDetail, EntitlementCoverageRow } from '../../lib/entitlement-coverage';

export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const TODAY = '2026-12-26';
export const ANNUAL = { id: uuid(1), name: 'Annual Leave' };
export const COMPANY = uuid(11);
export const GRADE = uuid(21);
export const EXECUTIVES = { lineageId: uuid(31), name: 'Executives Table' };
export const CLERKS = { lineageId: uuid(32), name: 'Clerks Table' };
export const EVERYONE_ELSE = { lineageId: uuid(33), name: 'Standard Table' };
export const TABLES = [EXECUTIVES, CLERKS, EVERYONE_ELSE];
/** 10581fd1 — the Entitlement Table step of the leave type's one screen. */
export const COVERAGE_PATH = `/admin/leave-config/types?view=tables&leaveType=${ANNUAL.id}`;

export const sectionsIn = (label: { company: string; grade: string; type: string; hiredFrom: string; service: string; types: Record<string, string> }): CriteriaSection[] => [
  {
    key: 'org',
    title: 'Organisation',
    fields: [
      { name: 'companyIds', label: label.company, kind: 'multi', options: [{ value: COMPANY, label: 'Fictional Trading Sdn Bhd' }, { value: uuid(12), label: 'Fictional Holdings Sdn Bhd' }] },
      { name: 'gradeIds', label: label.grade, kind: 'multi', options: [{ value: GRADE, label: 'Fictional Executive' }, { value: uuid(22), label: 'Fictional Clerk' }] },
      { name: 'employmentTypes', label: label.type, kind: 'multi', options: Object.entries(label.types).map(([value, l]) => ({ value, label: l })) },
      { name: 'hiredFrom', label: label.hiredFrom, kind: 'date' },
      { name: 'minYearsOfService', label: label.service, kind: 'number' },
    ],
  },
];
export const SECTIONS = sectionsIn({
  company: 'Company', grade: 'Job Grade', type: 'Employment Type', hiredFrom: 'Hired from', service: 'Minimum years of service',
  types: { full_time: 'Full time', part_time: 'Part time' },
});

export const rowOf = (n: number, over: Partial<EntitlementCoverageRow> = {}): EntitlementCoverageRow => ({
  employmentId: uuid(1000 + n), employeeCode: `FX-${String(n).padStart(4, '0')}`, employeeName: `Fictional Person ${n}`, companyName: 'Fictional Trading Sdn Bhd',
  gradeName: 'Fictional Executive', employmentType: 'full_time', table: EXECUTIVES, years: 3, entitledDays: 18, status: 'covered', reason: null, eligibleForLeaveType: true, ...over,
});
/** One of each kind of answer. */
export const COVERED = rowOf(1);
export const SEVERAL = rowOf(2, { status: 'review', reason: { kind: 'several_tables', tables: 2 } });
export const MISSING = rowOf(3, { status: 'review', gradeName: null, table: EVERYONE_ELSE, entitledDays: 14, years: 0, reason: { kind: 'default_with_missing_details', fields: ['gradeIds'] } });
export const NOBODY = rowOf(4, { status: 'uncovered', employeeCode: null, employmentType: null, table: null, entitledDays: null, years: 1, reason: { kind: 'no_matching_criteria' }, eligibleForLeaveType: false });

export const detailOf = (row: EntitlementCoverageRow, over: Partial<EntitlementCoverageDetail> = {}): EntitlementCoverageDetail => ({
  ...row, hiredOn: '2023-03-15', band: row.table ? { fromYears: 2, toYears: 5 } : null, via: row.table ? 'rule' : null, winReason: row.table ? 'sole_candidate' : null,
  matches: row.table ? [{ ruleId: uuid(41), lineageId: row.table.lineageId, tableName: row.table.name, named: false, criteria: { gradeIds: [GRADE] } }] : [], defaultTable: 'none', ...over,
});

const range = (fromYears: number, toYears: number | null, days: number, over: Partial<EntitlementTableRow['bands'][number]> = {}) => ({ fromYears, toYears, days, carryForwardDays: null, maxBalanceDays: null, employees: 7, ...over });
export const tableRow = (over: Partial<EntitlementTableRow> = {}): EntitlementTableRow => ({
  id: 'v1', lineageId: EXECUTIVES.lineageId, name: EXECUTIVES.name, isDefault: false, overlap: null, status: 'current', validFrom: '2026-01-01', until: null, eligibility: 'Job Grade: Fictional Executive', employees: 21,
  bands: [range(0, 2, 14), range(2, 5, 18), range(5, null, 22)], carry: null, actions: <button type="button">Edit</button>, note: null, anchor: true, ...over,
});
export { range as serviceRange };
