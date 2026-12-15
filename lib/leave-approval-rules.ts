/**
 * d2736b4c part 2 — the client-safe half of leave type tab 5 "Who approves it": the shape of a priority rule, its
 * criteria and the checks a whole list must pass before it is saved. The server half (reads, matching, writes,
 * conversion) is core/leave-approval-rules.ts.
 *
 * "WHO IT APPLIES TO" IS ATTENDANCE'S. The criteria are the Attendance approval workflow's OR groups
 * (`AttendanceCriteriaGroup`, validated by `validateAttendanceCriteria`, matched through core/org-criteria.ts), with
 * one addition Leave needs because its current assignments use it: `gradeGroupIds`. Nothing in the Attendance module
 * changes; this file imports its vocabulary rather than copying it, so the two cannot drift.
 */
import {
  ATTENDANCE_CRITERIA_GROUP_LIMIT,
  ATTENDANCE_CRITERIA_KEYS,
  validateAttendanceCriteria,
  type AttendanceCriteriaGroup,
} from './attendance-workflow';

/** One AND group: every chosen field must match; any value within a field matches. */
export type LeaveRuleCriteriaGroup = AttendanceCriteriaGroup & { gradeGroupIds?: string[] };
/** One group stored flat, or two to ten OR groups as {groups:[...]} — Attendance's storage shape. */
export type LeaveRuleCriteria = LeaveRuleCriteriaGroup & { groups?: LeaveRuleCriteriaGroup[] };

export const LEAVE_RULE_CRITERIA_KEYS = [...ATTENDANCE_CRITERIA_KEYS, 'gradeGroupIds'] as const;
export type LeaveRuleCriteriaKey = (typeof LEAVE_RULE_CRITERIA_KEYS)[number];
export const LEAVE_RULE_PRIORITY_MAX = 9999;
export const LEAVE_RULE_COMPANY_LIMIT = 500;
export const LEAVE_RULE_LIST_LIMIT = 500;
export const LEAVE_RULE_DAYS_MAX = 366;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The finite reasons a rule list is refused; the screen words each one (messages leaveApprovalRules.errors.*). */
export type LeaveRuleProblemCode =
  | 'invalid'
  | 'noCompany'
  | 'noTemplate'
  | 'inactiveTemplate'
  | 'duplicatePriority'
  | 'priorityRange'
  | 'emptyGroup'
  | 'dayRange'
  | 'hidesRulesBelow'
  | 'tooMany'
  | 'scope'
  | 'stale'
  | 'notConverted';
export class LeaveRuleError extends Error {
  constructor(
    public readonly code: LeaveRuleProblemCode,
    message: string,
    /** The 1-based row of the list the problem is on, when it is on one row. */
    public readonly row: number | null = null,
  ) {
    super(message);
    this.name = 'LeaveRuleError';
  }
}

/** One rule as the editor and the service exchange it. `lineageId` is null for a new rule. */
export type LeaveRuleDraft = {
  lineageId: string | null;
  priority: number;
  companyIds: string[];
  criteria: LeaveRuleCriteria;
  minDays: number | null;
  maxDays: number | null;
  templateId: string;
};

/** The OR groups of a rule; a flat rule is one group. */
export function leaveRuleGroups(criteria: LeaveRuleCriteria | null | undefined): LeaveRuleCriteriaGroup[] {
  if (criteria && Array.isArray(criteria.groups)) return criteria.groups;
  const { groups: _groups, ...flat } = criteria ?? {};
  return [flat];
}
/** Canonical storage: one group keeps the flat shape (as Attendance stores it). */
export function leaveRuleCriteriaFromGroups(groups: LeaveRuleCriteriaGroup[]): LeaveRuleCriteria {
  return groups.length === 1 ? { ...groups[0] } : { groups: groups.map((group) => ({ ...group })) };
}
const groupIsEmpty = (group: LeaveRuleCriteriaGroup) =>
  LEAVE_RULE_CRITERIA_KEYS.every((key) => !(group[key as keyof LeaveRuleCriteriaGroup]?.length));

/** A rule with no condition at all: no criteria and no day range. It fits everyone of its companies. */
export function leaveRuleIsUnconditioned(rule: Pick<LeaveRuleDraft, 'criteria' | 'minDays' | 'maxDays'>): boolean {
  return rule.minDays == null && rule.maxDays == null && leaveRuleGroups(rule.criteria).every(groupIsEmpty);
}

/** Validate one rule's criteria: Attendance's rules per group, plus grade groups; an empty group is refused unless
 *  it is the rule's only group (a rule for everyone). Returns the canonical shape. */
export function validateLeaveRuleCriteria(raw: unknown, row: number | null = null): LeaveRuleCriteria {
  const rawGroups: unknown[] =
    raw && typeof raw === 'object' && !Array.isArray(raw) && Object.hasOwn(raw, 'groups')
      ? Array.isArray((raw as { groups?: unknown }).groups) ? (raw as { groups: unknown[] }).groups : [null]
      : [raw];
  if (rawGroups.length < 1 || rawGroups.length > ATTENDANCE_CRITERIA_GROUP_LIMIT)
    throw new LeaveRuleError('invalid', 'Configure between one and ten condition groups.', row);
  const groups = rawGroups.map((value) => {
    if (value !== null && value !== undefined && (typeof value !== 'object' || Array.isArray(value)))
      throw new LeaveRuleError('invalid', 'Unsupported condition.', row);
    const { gradeGroupIds, ...rest } = (value ?? {}) as Record<string, unknown>;
    let group: LeaveRuleCriteriaGroup;
    try {
      group = validateAttendanceCriteria(rest) as LeaveRuleCriteriaGroup;
    } catch {
      throw new LeaveRuleError('invalid', 'Select valid conditions from the available options.', row);
    }
    if (gradeGroupIds !== undefined) {
      if (!Array.isArray(gradeGroupIds) || gradeGroupIds.length > 1000 || gradeGroupIds.some((id) => typeof id !== 'string' || !UUID.test(id)))
        throw new LeaveRuleError('invalid', 'Select valid grade groups.', row);
      if (gradeGroupIds.length) group.gradeGroupIds = [...new Set(gradeGroupIds as string[])];
    }
    for (const key of Object.keys(group) as (keyof LeaveRuleCriteriaGroup)[]) if (!group[key]?.length) delete group[key];
    return group;
  });
  if (groups.length > 1 && groups.some(groupIsEmpty))
    throw new LeaveRuleError('emptyGroup', 'Every condition group needs at least one condition.', row);
  return leaveRuleCriteriaFromGroups(groups);
}

function dayBound(value: unknown, row: number): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > LEAVE_RULE_DAYS_MAX)
    throw new LeaveRuleError('dayRange', 'Day ranges are whole numbers from 0 to 366.', row);
  return value;
}

/** Validate one rule as received from the editor (shape only; the service checks the ids against the database). */
export function validateLeaveRuleDraft(raw: unknown, row: number): LeaveRuleDraft {
  if (!raw || typeof raw !== 'object') throw new LeaveRuleError('invalid', 'Enter the rule again.', row);
  const r = raw as Record<string, unknown>;
  const lineageId = r.lineageId === null || r.lineageId === undefined || r.lineageId === '' ? null : String(r.lineageId);
  if (lineageId !== null && !UUID.test(lineageId)) throw new LeaveRuleError('invalid', 'Reload the rules before saving.', row);
  if (typeof r.priority !== 'number' || !Number.isInteger(r.priority) || r.priority < 1 || r.priority > LEAVE_RULE_PRIORITY_MAX)
    throw new LeaveRuleError('priorityRange', 'Priority is a whole number from 1 to 9999.', row);
  if (!Array.isArray(r.companyIds) || r.companyIds.length < 1)
    throw new LeaveRuleError('noCompany', 'Choose at least one company.', row);
  if (r.companyIds.length > LEAVE_RULE_COMPANY_LIMIT || r.companyIds.some((id) => typeof id !== 'string' || !UUID.test(id)))
    throw new LeaveRuleError('invalid', 'Choose companies from the list.', row);
  if (typeof r.templateId !== 'string' || !UUID.test(r.templateId))
    throw new LeaveRuleError('noTemplate', 'Choose an approval workflow template.', row);
  const minDays = dayBound(r.minDays, row), maxDays = dayBound(r.maxDays, row);
  if (minDays !== null && maxDays !== null && minDays > maxDays)
    throw new LeaveRuleError('dayRange', 'The minimum days cannot be more than the maximum.', row);
  return {
    lineageId,
    priority: r.priority,
    companyIds: [...new Set(r.companyIds as string[])].sort(),
    criteria: validateLeaveRuleCriteria(r.criteria, row),
    minDays,
    maxDays,
    templateId: r.templateId,
  };
}

/**
 * The checks on a WHOLE list for one leave type (plan items 8 and 11): priorities are unique, and, for every company,
 * a rule with no condition is the last rule that company reaches (anything below it could never be used). Rows are
 * returned sorted by priority. Throws the first problem, naming its row.
 */
export function validateLeaveRuleList(raw: unknown): LeaveRuleDraft[] {
  if (!Array.isArray(raw)) throw new LeaveRuleError('invalid', 'Enter the rules again.');
  if (raw.length > LEAVE_RULE_LIST_LIMIT) throw new LeaveRuleError('tooMany', 'A leave type can have at most 500 rules.');
  const rows = raw.map((r, index) => validateLeaveRuleDraft(r, index + 1));
  const seen = new Map<number, number>();
  rows.forEach((r, index) => {
    const other = seen.get(r.priority);
    if (other !== undefined) throw new LeaveRuleError('duplicatePriority', `Rows ${other} and ${index + 1} have the same priority.`, index + 1);
    seen.set(r.priority, index + 1);
  });
  const lineages = rows.map((r) => r.lineageId).filter((id): id is string => !!id);
  if (new Set(lineages).size !== lineages.length) throw new LeaveRuleError('invalid', 'Reload the rules before saving.');
  const ordered = rows.map((r, index) => ({ r, row: index + 1 })).sort((a, b) => a.r.priority - b.r.priority);
  const closed = new Map<string, number>();
  for (const { r, row } of ordered) {
    for (const companyId of r.companyIds) {
      const hiddenBy = closed.get(companyId);
      if (hiddenBy !== undefined)
        throw new LeaveRuleError('hidesRulesBelow', `Row ${hiddenBy} applies to everyone, so row ${row} would never be used. Move the rule for everyone to the end.`, hiddenBy);
    }
    if (leaveRuleIsUnconditioned(r)) for (const companyId of r.companyIds) closed.set(companyId, row);
  }
  return ordered.map((x) => x.r);
}

/** Whether two drafts say the same thing (ignoring lineage): used to keep an unchanged rule's version. */
export function sameLeaveRule(a: LeaveRuleDraft, b: LeaveRuleDraft): boolean {
  return a.priority === b.priority && a.templateId === b.templateId && a.minDays === b.minDays && a.maxDays === b.maxDays &&
    JSON.stringify([...a.companyIds].sort()) === JSON.stringify([...b.companyIds].sort()) &&
    canonicalCriteria(a.criteria) === canonicalCriteria(b.criteria);
}
/** A stable text for criteria: keys and values sorted, so two equal rules compare equal. */
export function canonicalCriteria(criteria: LeaveRuleCriteria): string {
  return JSON.stringify(leaveRuleGroups(criteria).map((group) =>
    Object.fromEntries(Object.entries(group).filter(([, v]) => Array.isArray(v) && v.length).map(([k, v]) => [k, [...(v as string[])].sort()]).sort(([a], [b]) => (a < b ? -1 : 1)))));
}

/** Whether a rule fits a request of `days` days (inclusive bounds; a rule with a day range never fits an unknown count). */
export function leaveRuleFitsDays(rule: Pick<LeaveRuleDraft, 'minDays' | 'maxDays'>, days: number | null): boolean {
  if (rule.minDays !== null && (days === null || days < rule.minDays)) return false;
  if (rule.maxDays !== null && (days === null || days > rule.maxDays)) return false;
  return true;
}

/** The next free priority after the highest in use (the Add rule default). */
export function nextLeaveRulePriority(priorities: Iterable<number>): number {
  let max = 0;
  for (const p of priorities) max = Math.max(max, p);
  return Math.min(max + 1, LEAVE_RULE_PRIORITY_MAX);
}

