/**
 * ef42c78b: THE ADDRESS IS THE STATE of Employee Coverage, its list and one employee in it, so a refresh, Back and a sent link keep
 * the place. 45febbb2: it is a drawer, open while the address has `coverage=1` or names an employee. What an address holds is only
 * ever a question: a value that is not an id or a known word is left out here, and the reader (core/entitlement-coverage.ts) checks
 * every one again.
 *
 * `table` has two readers. On its own it marks a table in the list of the step, as it always has; with `coverage=1` it is a filter
 * of this list.
 */
import { COVERAGE_STATUSES, type EntitlementCoverageFilter } from '@/lib/entitlement-coverage';
import { leaveTypeIdFrom } from '@/lib/leave-configuration-tabs';

/** Address name → the filter it holds. */
export const COVERAGE_LISTS = {
  company: 'companyIds',
  grade: 'gradeIds',
  type: 'employmentTypes',
  table: 'tableLineageIds',
  status: 'statuses',
} as const;
export type CoverageListParam = keyof typeof COVERAGE_LISTS;

const isId = (v: string) => leaveTypeIdFrom(v) !== null;
const KNOWN: Record<CoverageListParam, (v: string) => boolean> = {
  company: isId,
  grade: isId,
  type: (v) => /^[a-z_]{1,40}$/.test(v),
  table: isId,
  status: (v) => (COVERAGE_STATUSES as readonly string[]).includes(v),
};

/** Everything the list can be narrowed by, cleared. */
export const NO_FILTERS = { q: null, company: null, grade: null, type: null, table: null, status: null, cursor: null, employee: null, asOf: null } as const;
/** And the drawer closed: nothing of it stays in the address, where `table` alone means another thing. */
export const COVERAGE_CLOSED = { ...NO_FILTERS, coverage: null } as const;

export type CoverageView = {
  /** The list was asked for. Without it only the employee was. */
  asked: boolean;
  filter: EntitlementCoverageFilter;
  cursor: string | null;
  /** The employee who is shown instead of the list. */
  employee: string | null;
  /** The day the answer for that employee is for, as written; null is today. */
  asOf: string | null;
};

type Params = Pick<URLSearchParams, 'get' | 'getAll' | 'toString'>;

export function coverageViewFrom(params: Params): CoverageView {
  const asked = params.get('coverage') === '1';
  const list = (name: CoverageListParam) => [...new Set(params.getAll(name).filter(KNOWN[name]))];
  const filter: EntitlementCoverageFilter = asked
    ? {
        q: params.get('q')?.trim() ?? '',
        companyIds: list('company'),
        gradeIds: list('grade'),
        employmentTypes: list('type'),
        tableLineageIds: list('table'),
        statuses: list('status') as EntitlementCoverageFilter['statuses'],
      }
    : {};
  return {
    asked,
    filter,
    cursor: asked ? leaveTypeIdFrom(params.get('cursor')) : null,
    employee: leaveTypeIdFrom(params.get('employee')),
    asOf: params.get('asOf') || null,
  };
}

/** The address after a change. A name set to null or an empty list is left out; every other name stays as it is. */
export function addressWith(params: Params, change: Record<string, string | readonly string[] | null>): string {
  const next = new URLSearchParams(params.toString());
  for (const [name, value] of Object.entries(change)) {
    next.delete(name);
    for (const v of typeof value === 'string' ? [value] : (value ?? [])) if (v) next.append(name, v);
  }
  return next.size ? `?${next.toString()}` : '?';
}
