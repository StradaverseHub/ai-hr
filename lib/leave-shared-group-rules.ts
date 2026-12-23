/**
 * 0fad018e — the rules a shared leave group's own fields must meet, in one place: the Create / Edit page shows them
 * beside the field, and core/leave-shared-group.ts refuses a save that breaks one. Pure (no database, no server import).
 *
 * What needs the database is not here: whether the name is taken, and whether a leave type already belongs to another
 * group. The service decides those, and the save action returns them against the same fields.
 */

/** Longest group name, and the longest description (0fad018e, migration 10530), in characters. */
export const SHARED_GROUP_NAME_MAX = 120;
export const SHARED_GROUP_DESCRIPTION_MAX = 500;
/** The most days either limit may be (the table's own CHECK, migration 0342). */
export const SHARED_GROUP_DAYS_MAX = 999;
/** A group of one shares nothing. */
export const SHARED_GROUP_MIN_TYPES = 2;
/** Groups on one page of the list. */
export const SHARED_GROUPS_PAGE_SIZE = 20;

/** The form's fields a refusal can point at. */
export type SharedGroupField = 'name' | 'description' | 'totalLimitDays' | 'maxDaysPerApplication' | 'leaveTypeIds';

/** Why a field is refused. Each is a message key: admin.leave.sharedGroup.issue.<reason>. */
export type SharedGroupIssueReason =
  | 'nameRequired'
  | 'nameTooLong'
  | 'descriptionTooLong'
  | 'limitRequired'
  | 'limitNotPositive'
  | 'limitTooLarge'
  | 'maxNotPositive'
  | 'maxTooLarge'
  | 'tooFewTypes';

export type SharedGroupIssue = { field: SharedGroupField; reason: SharedGroupIssueReason };

/** The number a reason's message names, as its {max}. */
export const SHARED_GROUP_ISSUE_MAX: Partial<Record<SharedGroupIssueReason, number>> = {
  nameTooLong: SHARED_GROUP_NAME_MAX,
  descriptionTooLong: SHARED_GROUP_DESCRIPTION_MAX,
  limitTooLarge: SHARED_GROUP_DAYS_MAX,
  maxTooLarge: SHARED_GROUP_DAYS_MAX,
};

export type SharedGroupInput = {
  name: string;
  description?: string | null;
  /** null = nothing entered. NaN = something entered that is not a number of days. */
  totalLimitDays: number | null | undefined;
  /** null = no limit per application. NaN as above. */
  maxDaysPerApplication?: number | null;
  leaveTypeIds: readonly string[] | undefined;
};

/**
 * A box of days as typed: blank is null, and anything that is not a plain number is NaN, which the rules below refuse.
 * `Number('')` is 0, so a blank maximum read that way would become a limit of zero days that refuses every application.
 */
export function parseGroupDays(raw: string): number | null {
  const text = raw.trim();
  if (text === '') return null;
  return /^\d+(?:\.\d{1,2})?$/.test(text) ? Number(text) : Number.NaN;
}

/** Every rule the values break, in the order the form shows its fields. Empty when they can be saved. */
export function sharedGroupIssues(input: SharedGroupInput): SharedGroupIssue[] {
  const issues: SharedGroupIssue[] = [];
  const name = (input.name ?? '').trim();
  if (!name) issues.push({ field: 'name', reason: 'nameRequired' });
  else if (name.length > SHARED_GROUP_NAME_MAX) issues.push({ field: 'name', reason: 'nameTooLong' });
  if ((input.description ?? '').trim().length > SHARED_GROUP_DESCRIPTION_MAX) {
    issues.push({ field: 'description', reason: 'descriptionTooLong' });
  }
  const total = input.totalLimitDays;
  if (total == null) issues.push({ field: 'totalLimitDays', reason: 'limitRequired' });
  else if (!isPositiveDays(total)) issues.push({ field: 'totalLimitDays', reason: 'limitNotPositive' });
  else if (total > SHARED_GROUP_DAYS_MAX) issues.push({ field: 'totalLimitDays', reason: 'limitTooLarge' });
  const max = input.maxDaysPerApplication;
  if (max != null) {
    if (!isPositiveDays(max)) issues.push({ field: 'maxDaysPerApplication', reason: 'maxNotPositive' });
    else if (max > SHARED_GROUP_DAYS_MAX) issues.push({ field: 'maxDaysPerApplication', reason: 'maxTooLarge' });
  }
  if (new Set((input.leaveTypeIds ?? []).filter(Boolean)).size < SHARED_GROUP_MIN_TYPES) {
    issues.push({ field: 'leaveTypeIds', reason: 'tooFewTypes' });
  }
  return issues;
}

/** More than zero once stored to two decimals: 0.001 would be kept as 0.00, which the table refuses. */
const isPositiveDays = (days: number): boolean => Number.isFinite(days) && Number(days.toFixed(2)) > 0;
