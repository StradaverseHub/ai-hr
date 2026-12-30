/**
 * 86f2a191 — the leave approval workflows as ONE LIST, READ FROM THE TOP: what a workflow says about itself (its code, its companies
 * and its eligibility groups), when it can never be reached, and what a new order may be. No database and no React: the service, the
 * row a page draws and the tests ask the same functions.
 *
 * WHO IT APPLIES TO is Attendance's: the same fourteen fields and the same matching. Any value within a field, every filled field
 * of a group, any group. Nothing chosen means everyone in the workflow's companies.
 */
import {
  ATTENDANCE_CRITERIA_GROUP_LIMIT,
  ATTENDANCE_CRITERIA_KEYS,
  attendanceCriteriaFromGroups,
  attendanceCriteriaGroups,
  validateAttendanceCriteria,
  type AttendanceCriteriaGroup,
  type AttendanceWorkflowCriteria,
} from './attendance-workflow';
import { foldEmployeeCode } from './employee-search';

export type LeaveWorkflowGroup = AttendanceCriteriaGroup;
/** One group stored flat, or two to ten groups as {groups:[...]}: Attendance's shape. */
export type LeaveWorkflowEligibility = AttendanceWorkflowCriteria;
export type LeaveWorkflowField = (typeof ATTENDANCE_CRITERIA_KEYS)[number];
export const LEAVE_WORKFLOW_FIELDS = ATTENDANCE_CRITERIA_KEYS;
/** The fields that hold ids; the others hold the value kept on the employment. */
export const LEAVE_WORKFLOW_ID_FIELDS = ['departmentIds', 'businessUnitIds', 'gradeIds', 'positionIds', 'employeeIds'] as const;
export const LEAVE_WORKFLOW_GROUP_LIMIT = ATTENDANCE_CRITERIA_GROUP_LIMIT;
export const LEAVE_WORKFLOW_COMPANY_LIMIT = 1000;
export const LEAVE_WORKFLOW_CODE_MAX = 40;
/** An Employee ID is searched from this many letters and digits. */
export const LEAVE_WORKFLOW_EMPLOYEE_SEARCH_MIN = 3;
/** More people than this for one search: the page asks for more of the ID. */
export const LEAVE_WORKFLOW_EMPLOYEE_SEARCH_LIMIT = 5;
export const LEAVE_WORKFLOW_SEARCH_MAX = 100;

/** The finite reasons a workflow, or an order, is refused. Every screen words them in the reader's language. */
export type LeaveWorkflowProblem =
  | 'codeMissing'
  | 'codeInvalid'
  | 'codeTaken'
  | 'nameMissing'
  | 'nameTaken'
  | 'noCompany'
  | 'companyUnknown'
  | 'everyCompanyOnly'
  | 'scope'
  | 'eligibilityInvalid'
  | 'emptyGroup'
  | 'valuesNotInCompanies'
  | 'gone'
  | 'archived'
  | 'notArchived'
  | 'used'
  | 'stale'
  | 'noRoom'
  | 'notInUse';
/** One chosen value that no chosen company has: the field, its group (from 0) and the stored value. */
export type LeaveWorkflowForeignValue = { group: number; field: LeaveWorkflowField; value: string };
export class LeaveWorkflowError extends Error {
  constructor(readonly code: LeaveWorkflowProblem, readonly values: readonly LeaveWorkflowForeignValue[] = []) {
    super(`leave-workflow-refused:${code}`);
    this.name = 'LeaveWorkflowError';
  }
}

// ──────────────────────────── code ────────────────────────────

const CODE = /^[A-Za-z0-9_-]{1,40}$/;
/** Whether a typed code can be saved as it is; the form says so before it is posted. */
export const leaveWorkflowCodeFits = (raw: string): boolean => CODE.test(raw.trim());
/** The code as saved: 1 to 40 letters, digits, underscores or hyphens (Attendance's rule). */
export function cleanLeaveWorkflowCode(raw: unknown): string {
  const code = typeof raw === 'string' ? raw.trim() : '';
  if (!code) throw new LeaveWorkflowError('codeMissing');
  if (!CODE.test(code)) throw new LeaveWorkflowError('codeInvalid');
  return code;
}
/** The first free code of the kind the conversion gives: WF-001, WF-002. */
export function nextLeaveWorkflowCode(taken: Iterable<string | null>): string {
  const used = new Set<string>();
  for (const code of taken) if (code) used.add(code.toLowerCase());
  for (let n = 1; ; n++) {
    const code = `WF-${String(n).padStart(3, '0')}`;
    if (!used.has(code.toLowerCase())) return code;
  }
}

// ──────────────────────────── who it applies to ────────────────────────────

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isLeaveWorkflowId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

export const leaveWorkflowGroups = (eligibility: LeaveWorkflowEligibility | null | undefined): LeaveWorkflowGroup[] =>
  attendanceCriteriaGroups(eligibility);
export const leaveWorkflowEligibilityOf = (groups: LeaveWorkflowGroup[]): LeaveWorkflowEligibility => attendanceCriteriaFromGroups(groups);
export const leaveWorkflowGroupIsEmpty = (group: LeaveWorkflowGroup): boolean =>
  LEAVE_WORKFLOW_FIELDS.every((field) => !group[field]?.length);
/** Nothing chosen: everyone in the workflow's companies. An empty group beside others would mean the same, so it is never saved. */
export const leaveWorkflowIsForEveryone = (eligibility: LeaveWorkflowEligibility | null | undefined): boolean =>
  leaveWorkflowGroups(eligibility).some(leaveWorkflowGroupIsEmpty);

/** The groups as posted, checked field by field and in the stored shape: no empty field, and no empty group beside another. */
export function cleanLeaveWorkflowEligibility(raw: unknown): LeaveWorkflowEligibility {
  let checked: LeaveWorkflowEligibility;
  try {
    checked = validateAttendanceCriteria(raw ?? {});
  } catch {
    throw new LeaveWorkflowError('eligibilityInvalid');
  }
  const groups = leaveWorkflowGroups(checked).map((group) => {
    const filled: LeaveWorkflowGroup = {};
    for (const field of LEAVE_WORKFLOW_FIELDS) {
      const values = group[field];
      if (!values?.length) continue;
      // Ids are compared as the database writes them.
      filled[field] = [...new Set((LEAVE_WORKFLOW_ID_FIELDS as readonly string[]).includes(field) ? values.map((id) => id.toLowerCase()) : values)];
    }
    return filled;
  });
  if (groups.length > 1 && groups.some(leaveWorkflowGroupIsEmpty)) throw new LeaveWorkflowError('emptyGroup');
  return leaveWorkflowEligibilityOf(groups);
}

export type LeaveWorkflowReach = { allCompanies: boolean; companyIds: readonly string[]; eligibility: LeaveWorkflowEligibility };
/** Whether a workflow is for anybody of this company at all. */
export const leaveWorkflowNamesCompany = (workflow: Pick<LeaveWorkflowReach, 'allCompanies' | 'companyIds'>, companyId: string): boolean =>
  workflow.allCompanies || workflow.companyIds.includes(companyId);

/**
 * D5 is about a company that is taken away. While every company the workflow had is still chosen, a value it already holds stays as it
 * is: a grade or a branch is stored only as it is today, so after the last employee who had it is promoted or moved nobody has it, and
 * HR could not even rename the workflow. A new workflow, a copy too, holds nothing yet (`held` null).
 */
export function foreignValuesToRemove(foreign: readonly LeaveWorkflowForeignValue[], held: LeaveWorkflowReach | null, now: Pick<LeaveWorkflowReach, 'allCompanies' | 'companyIds'>): LeaveWorkflowForeignValue[] {
  const allStay = held !== null && (now.allCompanies || (!held.allCompanies && held.companyIds.every((companyId) => now.companyIds.includes(companyId))));
  if (!allStay) return [...foreign];
  const groups = leaveWorkflowGroups(held.eligibility);
  return foreign.filter(({ field, value }) => !groups.some((group) => group[field]?.includes(value)));
}

/**
 * WHICH WORKFLOWS CAN NEVER BE REACHED (D4), over the active ones in their order: each with the workflows above it that already cover
 * everyone it could cover. One that is for all companies covers everybody; several can do it together, each for its own companies.
 * A workflow for all companies is held back only by another one for all companies, because a company can be added at any time.
 */
export function unreachedLeaveWorkflows<W extends LeaveWorkflowReach & { id: string }>(ordered: readonly W[]): Map<string, W[]> {
  const out = new Map<string, W[]>();
  let everybody: W | null = null;
  const everyoneOf = new Map<string, W>();
  for (const workflow of ordered) {
    if (everybody) out.set(workflow.id, [everybody]);
    else if (!workflow.allCompanies && workflow.companyIds.length > 0 && workflow.companyIds.every((id) => everyoneOf.has(id))) {
      out.set(workflow.id, [...new Set(workflow.companyIds.map((id) => everyoneOf.get(id)!))]);
    }
    if (!leaveWorkflowIsForEveryone(workflow.eligibility)) continue;
    if (workflow.allCompanies) everybody ??= workflow;
    else for (const id of workflow.companyIds) if (!everyoneOf.has(id)) everyoneOf.set(id, workflow);
  }
  return out;
}

// ──────────────────────────── the order ────────────────────────────

/** One active workflow as the order reads it. `mine`: the administrator may move it (D6). */
export type LeaveWorkflowPlace = { id: string; priority: number | null; mine: boolean };

/**
 * THE PLACES A NEW ORDER GIVES, or a refusal. `current` is the saved order; `wanted` is every active workflow, first to last.
 *
 *   · `wanted` is not exactly the saved workflows: somebody added, archived or restored one since it was read ('stale').
 *   · An administrator of every company numbers the list 1, 2, 3.
 *   · An administrator of some companies moves only their own (D6). The others keep the order they have among themselves ('scope'
 *     otherwise) AND THE NUMBER THEY HAVE, because row security refuses a write on their rows: a workflow goes between two of them on
 *     a number between theirs. The screen shows the rank, never the number. Where two have no number between them ('noRoom'), an
 *     administrator of every company saves the order once, which numbers it 1, 2, 3 again.
 *
 * Returns only the workflows whose number changes.
 */
export function planLeaveWorkflowOrder(current: readonly LeaveWorkflowPlace[], wanted: readonly string[]): Map<string, number> {
  const byId = new Map(current.map((place) => [place.id, place]));
  if (wanted.length !== current.length || new Set(wanted).size !== wanted.length || wanted.some((id) => !byId.has(id))) {
    throw new LeaveWorkflowError('stale');
  }
  const next = new Map<string, number>();
  if (current.every((place) => place.mine)) {
    wanted.forEach((id, index) => { if (byId.get(id)!.priority !== index + 1) next.set(id, index + 1); });
    return next;
  }
  const others = current.filter((place) => !place.mine).map((place) => place.id);
  if (wanted.filter((id) => !byId.get(id)!.mine).some((id, index) => id !== others[index])) throw new LeaveWorkflowError('scope');
  if (wanted.every((id, index) => id === current[index].id)) return next;

  let above = 0;
  let run: string[] = [];
  const place = (below: number | null) => {
    if (!run.length) return;
    const kept = run.map((id) => byId.get(id)!.priority);
    const fits = kept.every((priority, i) => priority !== null && priority > (i ? kept[i - 1]! : above) && (below === null || priority < below));
    if (!fits) {
      const step = below === null ? 1 : (below - above) / (run.length + 1);
      const numbers = run.map((_, i) => above + step * (i + 1));
      // A number that cannot be told from its neighbour is no place. The screen then asks for one save of the whole order.
      if (numbers.some((n, i) => !(n > (i ? numbers[i - 1] : above)) || (below !== null && !(n < below)))) throw new LeaveWorkflowError('noRoom');
      run.forEach((id, i) => next.set(id, numbers[i]));
    }
    run = [];
  };
  for (const id of wanted) {
    const { mine, priority } = byId.get(id)!;
    if (mine) run.push(id);
    else if (priority === null) throw new LeaveWorkflowError('noRoom');
    else { place(priority); above = priority; }
  }
  place(null);
  return next;
}

// ──────────────────────────── search ────────────────────────────

const words = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
/** Part of a name or of a code, whatever the letter case. Nothing typed matches everything. */
export function leaveWorkflowMatchesText(workflow: { code: string | null; name: string }, search: string): boolean {
  const typed = words(search);
  return !typed || words(workflow.name).includes(typed) || (workflow.code ?? '').toLowerCase().includes(typed);
}
/** The text as an Employee ID to look up, or null while it is too short to be one. */
export function leaveWorkflowEmployeeSearch(search: string): string | null {
  const typed = search.trim();
  return typed.length <= LEAVE_WORKFLOW_SEARCH_MAX && foldEmployeeCode(typed).length >= LEAVE_WORKFLOW_EMPLOYEE_SEARCH_MIN ? typed : null;
}
