/**
 * Board 34beedcd — Payroll Exclusion's Add Employee window (many at once): the constants and vocabularies the screen,
 * its server actions and the service (core/payroll-exclusion-bulk.ts) share. No database import, so the client window
 * can use it.
 */

/** At most this many employees are reviewed or excluded in one go; "Select all results" above it is refused. */
export const PAYROLL_EXCLUSION_BULK_MAX = 2000;
/** Candidate rows per page in the window. */
export const PAYROLL_EXCLUSION_CANDIDATE_PAGE = 25;

/**
 * The Employee Profile choice fields the window filters by, keyed by core/org-criteria.ts's criteria keys (so the
 * candidate read reuses its predicate). Religion, race, gender and marital status are deliberately absent: personal
 * details must not decide who is paid through payroll (the approved plan).
 */
export const PAYROLL_EXCLUSION_BULK_FILTER_KEYS = [
  'businessUnitIds',
  'departmentIds',
  'positionIds',
  'gradeIds',
  'employmentTypes',
  'orgDivision',
  'orgBranch',
  'orgRegion',
  'orgLine',
  'orgSection',
  'orgTeam',
  'orgBase',
  'employmentCategory',
  'nationalities',
] as const;
export type PayrollExclusionBulkFilterKey = (typeof PAYROLL_EXCLUSION_BULK_FILTER_KEYS)[number];

export function isPayrollExclusionBulkFilterKey(v: unknown): v is PayrollExclusionBulkFilterKey {
  return typeof v === 'string' && (PAYROLL_EXCLUSION_BULK_FILTER_KEYS as readonly string[]).includes(v);
}

/** Why one employee of a Review cannot be excluded (each maps to payroll.exclusion.error.<key>). */
export const PAYROLL_EXCLUSION_BULK_REFUSAL_KEYS = ['outOfScope', 'notInCompany', 'overlap', 'adjacent', 'splitMonth', 'noPaidDays'] as const;
export type PayrollExclusionBulkRefusalKey = (typeof PAYROLL_EXCLUSION_BULK_REFUSAL_KEYS)[number];
