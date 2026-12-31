/**
 * ef42c78b: what "who is covered by which entitlement table" answers, for ONE leave type on one day. Types only, safe for the
 * browser. The reader is core/entitlement-coverage.ts (exported through packs/leave/service); the screen is the Entitlement
 * Table step of Leave Configuration.
 *
 * Every active employee the administrator may see is in exactly one of the three groups, so the three counts add up to all of
 * them. The table is the one the existing resolver gives (buildTemplateEntitlementResolver): nothing here decides it again.
 */
export const COVERAGE_STATUSES = ['covered', 'uncovered', 'review'] as const;
export type CoverageStatus = (typeof COVERAGE_STATUSES)[number];

/** Why an employee is uncovered or needs a look. `fields` are the selection fields (OrgCriteria names) that a table in force
 *  selects by and that are empty on the employee. */
export type CoverageReason =
  | { kind: 'several_tables'; tables: number }
  | { kind: 'default_with_missing_details'; fields: string[] }
  | { kind: 'missing_details'; fields: string[] }
  /** HR took them out of a table, and no other table has them. */
  | { kind: 'taken_out' }
  | { kind: 'no_matching_criteria' };

/** `stopped`: a default table is named, but no version of it is in force. */
export type CoverageDefaultTable = 'in_force' | 'stopped' | 'none';

export type EntitlementCoverageSummary = {
  leaveTypeId: string;
  asOf: string;
  covered: number;
  uncovered: number;
  review: number;
  /** Of those requiring review: the employees more than one table selects (the others lack a detail a table asks for). */
  severalTables: number;
  /** Tables with a version in force on `asOf`. */
  tables: number;
  defaultTable: CoverageDefaultTable;
  /** The default table as it is stored, in force or not. */
  defaultTableLineageId: string | null;
  /** The leave type has its own "Who is eligible" rule. The counts are about tables only, and the page says so. */
  hasOwnEligibility: boolean;
  /** Everyone who receives the table, those requiring review included. `overlapping`: the employees this table shares with another
   *  one (never the default table), whichever of them they receive. `bands` follows the table's service ranges in order. */
  perTable: { lineageId: string; employees: number; overlapping: number; bands: { fromYears: number; employees: number }[] }[];
};

export type EntitlementCoverageFilter = {
  /** Part of an employee ID or name. */
  q?: string;
  companyIds?: string[];
  gradeIds?: string[];
  employmentTypes?: string[];
  tableLineageIds?: string[];
  statuses?: CoverageStatus[];
};

export type EntitlementCoverageRow = {
  employmentId: string;
  employeeCode: string | null;
  employeeName: string;
  companyName: string;
  /** Null: not recorded. */
  gradeName: string | null;
  employmentType: string | null;
  table: { lineageId: string; name: string } | null;
  /** Completed years of service on `asOf`, by the same rule the resolver uses. */
  years: number;
  /** The table's full-year figure for these years of service, not the employee's balance. Null without a table. */
  entitledDays: number | null;
  status: CoverageStatus;
  reason: CoverageReason | null;
  /** False: the leave type's own "Who is eligible" rule leaves this employee out. */
  eligibleForLeaveType: boolean;
};

export type EntitlementCoveragePage = {
  rows: EntitlementCoverageRow[];
  /** Employees matching the filter, counted up to 10,000. */
  total: number;
  totalIsCapped: boolean;
  /** Opaque; null on the last page. */
  nextCursor: string | null;
};

/** One table's selection that includes the employee, in the resolver's order: the first one wins. */
export type CoverageMatch = {
  ruleId: string;
  lineageId: string;
  tableName: string;
  /** Chosen by name in the selection, rather than by its filters. */
  named: boolean;
  /** The selection's filters, as stored; the screen turns them into words as the table list does. */
  criteria: Record<string, unknown> | null;
};

export type EntitlementCoverageDetail = EntitlementCoverageRow & {
  hiredOn: string;
  /** The service range the entitled days come from. `toYears` null: no upper limit. */
  band: { fromYears: number; toYears: number | null } | null;
  /** How the table was reached. Null without a table. */
  via: 'rule' | 'sole' | 'default' | null;
  /** Why the first match beat the second: the resolver's own `EntitlementWinReason` (core/entitlement-template.ts), passed on
   *  unchanged. Null when no rule was consulted. */
  winReason: 'sole_candidate' | 'more_specific' | 'later_start' | 'later_created' | 'arbitrary' | null;
  matches: CoverageMatch[];
  defaultTable: CoverageDefaultTable;
};
