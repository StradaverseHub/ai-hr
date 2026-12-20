/**
 * Board 6c833a14 — the ONE mapping of a Payroll Exclusion refusal to its message key (under payroll.exclusion.error),
 * used by the Payroll > Payroll Exclusion pop-ups (app/payroll/exclusion/actions.ts).
 *
 * No database import: the service's errors (core/payroll-exclusion.ts) and the payroll permission refusal
 * (core/payroll.ts PayrollPermissionDeniedError) are recognised by name and their own fields, so this stays a plain
 * module the server actions and the unit test can use without widening the payroll pack's importers.
 */

export const PAYROLL_EXCLUSION_ERROR_KEYS = [
  'fromRequired',
  'invalidDate',
  'endBeforeStart',
  'reasonRequired',
  'reasonTooLong',
  'companyRequired',
  'employeeRequired',
  'outOfScope',
  'notInCompany',
  'overlap',
  'adjacent',
  'splitMonth',
  'noPaidDays',
  'notFound',
  'permission',
] as const;
export type PayrollExclusionErrorKey = (typeof PAYROLL_EXCLUSION_ERROR_KEYS)[number];

const INPUT_PROBLEMS = new Set(['fromRequired', 'invalidDate', 'endBeforeStart', 'reasonRequired', 'reasonTooLong']);

/**
 * A service refusal as its message key and ICU arguments ('YYYY-MM-DD' dates and a 'YYYY-MM' month, formatted by the
 * caller). `key` is null for anything else; the caller then shows the public error text.
 */
export function payrollExclusionErrorKey(e: unknown): { key: PayrollExclusionErrorKey | null; args: { from?: string; to?: string | null; period?: string } } {
  const err = (e ?? {}) as { name?: unknown; problem?: unknown; from?: unknown; to?: unknown; period?: unknown };
  switch (err.name) {
    case 'PayrollExclusionInputError':
      return { key: INPUT_PROBLEMS.has(String(err.problem)) ? (err.problem as PayrollExclusionErrorKey) : null, args: {} };
    case 'PayrollExclusionOutOfScopeError':
      return { key: 'outOfScope', args: {} };
    case 'PayrollExclusionNotInCompanyError':
      return { key: 'notInCompany', args: { from: String(err.from ?? '') } };
    case 'PayrollExclusionOverlapError':
      return { key: 'overlap', args: { from: String(err.from ?? ''), to: err.to ? String(err.to) : null } };
    case 'PayrollExclusionAdjacentError':
      return { key: 'adjacent', args: { from: String(err.from ?? ''), to: err.to ? String(err.to) : null } };
    case 'PayrollExclusionSplitMonthError':
      return { key: 'splitMonth', args: { period: String(err.period ?? '') } };
    case 'PayrollExclusionNoPaidDaysError':
      return { key: 'noPaidDays', args: { period: String(err.period ?? '') } };
    case 'PayrollExclusionNotFoundError':
      return { key: 'notFound', args: {} };
    case 'PayrollPermissionDeniedError':
      return { key: 'permission', args: {} };
    default:
      return { key: null, args: {} };
  }
}

const text = (v: FormDataEntryValue | null): string => (typeof v === 'string' ? v.trim() : '');

/** What the Add / Edit form posts. `to` empty = until removed. */
export function payrollExclusionFormValues(formData: FormData): {
  id: string;
  companyId: string;
  employmentId: string;
  from: string;
  to: string | null;
  reason: string;
} {
  return {
    id: text(formData.get('id')),
    companyId: text(formData.get('companyId')),
    employmentId: text(formData.get('employmentId')),
    from: text(formData.get('from')),
    to: text(formData.get('to')) || null,
    reason: text(formData.get('reason')),
  };
}
