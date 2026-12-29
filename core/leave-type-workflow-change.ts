/**
 * ba72bef2 (D3) — WHO APPROVES A LEAVE TYPE'S APPLICATIONS NOW, AND WHO WOULD AFTER A CHOICE, company by company. The leave type's
 * screen asks it when an administrator saves a new choice, and asks HR to confirm when anything would change.
 *
 * It decides nothing of its own. The workflows are taken in the order of their list (board 86f2a191); in an account that is not
 * converted to it yet, the assignments are ranked by `decideApproval`, the matcher a request goes through, or taken in the order of
 * the priority rules. The chosen workflow comes first, for whom it covers, as in core/leave.ts.
 *
 * BY COMPANY AND WORKFLOW, NEVER BY EMPLOYEE. An assignment can be limited to a department, a job grade, a number of days. For one
 * company this answers with every workflow its employees could follow: each assignment is asked with exactly its own conditions, on
 * the days around every limit, and a request that fits no assignment is asked too. An assignment another one always beats never
 * wins that question, so it is not listed. Two answers are the same when their steps and their CC people are the same, whatever
 * the workflows are called. In the ordered list the workflows of a company count down to the first one for everyone; a chosen
 * workflow with conditions leaves the list to the employees it does not cover, so both are answers.
 *
 * READ COST. One read-only snapshot, no lock, seven statements at most, whatever the number of companies, employees, workflows or
 * assignments.
 */
import { asc, eq, isNull } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { company, leaveApprovalTemplate, leaveType } from '../db/schema';
import { approvalChainKey, sanitizeApprovalLevels, type ApprovalLevel } from '../lib/leave-approval-kinds';
import { leaveRuleIsUnconditioned } from '../lib/leave-approval-rules';
import { storedLeaveCcSources, type LeaveCcSource } from '../lib/leave-approval-cc';
import {
  LEAVE_APPROVAL_FALLBACK_CHAIN,
  decideApproval,
  loadApprovalRuleSet,
  type ApprovalMatchAttrs,
  type ApprovalRuleSet,
} from './leave-approval-policy';
import { leaveWorkflowIsForEveryone, leaveWorkflowNamesCompany } from '../lib/leave-workflow-order';
import { LEAVE_WORKFLOW_ORDER_IN_USE, leaveApprovalRulesActiveTx } from './leave-approval-cutover';
import { readCurrentLeaveRulesTx, type LeaveApprovalRuleRow } from './leave-approval-rules';
import { LeaveTypeWorkflowError, assertMayChooseLeaveTypeWorkflow, leaveTypeRecordsOtherTypes } from './leave-type-workflow';
import { leaveWorkflowCoversEmployee } from './leave-workflow-coverage';
import { readOrderedLeaveWorkflowsTx, type OrderedLeaveWorkflow } from './leave-workflow-order';

/** One way a company's applications can be approved: the workflow's name, or null where the steps come from an assignment of its
 *  own or from the built-in steps; the steps; and the people copied. */
export type LeaveWorkflowOutcome = { workflow: string | null; levels: ApprovalLevel[]; cc: LeaveCcSource[] };
export type LeaveTypeWorkflowChange = {
  /** The companies where something changes, by name, with every outcome before and after. */
  changed: { companyId: string; company: string; now: LeaveWorkflowOutcome[]; after: LeaveWorkflowOutcome[] }[];
  /** How many of the account's companies keep exactly the approvers and CC people they have. */
  unchanged: number;
};

type Workflow = { id: string; name: string; levels: ApprovalLevel[]; cc: LeaveCcSource[]; isTenantDefault: boolean };

const outcomeKey = (o: LeaveWorkflowOutcome) => `${approvalChainKey(o.levels)} | cc ${JSON.stringify(o.cc)}`;
const setKey = (outcomes: readonly LeaveWorkflowOutcome[]) => [...new Set(outcomes.map(outcomeKey))].sort().join('\n');
/** One line per different outcome, in the order found. */
function distinct(outcomes: readonly LeaveWorkflowOutcome[]): LeaveWorkflowOutcome[] {
  const seen = new Map<string, LeaveWorkflowOutcome>();
  for (const o of outcomes) if (!seen.has(outcomeKey(o))) seen.set(outcomeKey(o), o);
  return [...seen.values()];
}
const outcomeOf = (w: Workflow): LeaveWorkflowOutcome => ({ workflow: w.name, levels: w.levels, cc: w.cc });

/** The answer for an employee no assignment fits: the organisation default, else the built-in steps. */
function everyoneElse(workflows: ReadonlyMap<string, Workflow>): LeaveWorkflowOutcome {
  const standard = [...workflows.values()].find((w) => w.isTenantDefault && w.levels.length > 0);
  return standard ? outcomeOf(standard) : { workflow: null, levels: [...LEAVE_APPROVAL_FALLBACK_CHAIN], cc: [] };
}

/** Every outcome the assignments give a company's employees for this leave type. */
function assignmentOutcomes(set: ApprovalRuleSet, workflows: ReadonlyMap<string, Workflow>, companyId: string, leaveTypeId: string): LeaveWorkflowOutcome[] {
  const rules = (set.rulesByCompany.get(companyId) ?? []).filter((r) => r.leaveTypeId === null || r.leaveTypeId === leaveTypeId);
  const byId = new Map(rules.map((r) => [r.id, r]));
  // On each side of every limit, and past the largest: between two of these days no assignment starts or stops fitting.
  const limits = rules.flatMap((r) => [r.minDays, r.maxDays]).filter((d): d is number => d !== null);
  const days = [...new Set([0, 1, ...limits.flatMap((d) => [d - 1, d, d + 1])])].filter((d) => d >= 0).sort((a, b) => a - b);
  const nobody: ApprovalMatchAttrs = {};
  const asked = [nobody, ...rules.map((r): ApprovalMatchAttrs => ({
    businessUnitId: r.businessUnitId, departmentId: r.departmentId, positionId: r.positionId, gradeId: r.gradeId,
    gradeGroupId: r.gradeGroupId, employmentType: r.employmentType,
  }))];
  return distinct(asked.flatMap((attrs) => days.map((day): LeaveWorkflowOutcome => {
    const decision = decideApproval(set, companyId, leaveTypeId, { ...attrs, days: day });
    if (decision.source === 'tenant-default') return everyoneElse(workflows);
    const templateId = decision.ruleId ? byId.get(decision.ruleId)?.templateId : null;
    const workflow = templateId ? workflows.get(templateId) : undefined;
    return workflow ? outcomeOf(workflow) : { workflow: null, levels: decision.resolvedLevels, cc: [] };
  })));
}

/** The same for an account on priority rules: the rules that name the company, in their order, up to one for everyone. */
function priorityRuleOutcomes(rules: readonly LeaveApprovalRuleRow[], workflows: ReadonlyMap<string, Workflow>, companyId: string): LeaveWorkflowOutcome[] {
  const out: LeaveWorkflowOutcome[] = [];
  for (const rule of rules) {
    if (!rule.companyIds.includes(companyId)) continue;
    const workflow = workflows.get(rule.templateId);
    out.push(workflow && workflow.levels.length > 0 ? outcomeOf(workflow) : everyoneElse(workflows));
    if (leaveRuleIsUnconditioned(rule)) return distinct(out);
  }
  return distinct([...out, everyoneElse(workflows)]);
}

/** The same for an account whose workflows are one ordered list: the workflows for the company, down to the first for everyone. A
 *  chosen one comes first; when it has conditions, the employees it does not cover still follow the list. */
function listedOutcomes(ordered: readonly OrderedLeaveWorkflow[], workflows: ReadonlyMap<string, Workflow>, companyId: string, choice: Workflow | null): LeaveWorkflowOutcome[] {
  const builtIn: LeaveWorkflowOutcome = { workflow: null, levels: [...LEAVE_APPROVAL_FALLBACK_CHAIN], cc: [] };
  const own = choice ? ordered.filter((w) => w.id === choice.id) : [];
  const out: LeaveWorkflowOutcome[] = [];
  for (const listed of [...own, ...ordered]) {
    if (!leaveWorkflowNamesCompany(listed, companyId)) continue;
    const workflow = workflows.get(listed.id);
    out.push(workflow && workflow.levels.length > 0 ? outcomeOf(workflow) : builtIn);
    if (leaveWorkflowIsForEveryone(listed.eligibility)) return distinct(out);
  }
  return distinct([...out, builtIn]);
}

/**
 * What choosing `approvalTemplateId` (null: no choice) for the leave type would change. Refused exactly as saving it would be, for
 * an administrator who may not choose and for anything that is not an available workflow of this account. Null: no such leave type.
 */
export async function previewLeaveTypeWorkflowChange(
  ctx: SessionContext,
  p: { leaveTypeId: string; approvalTemplateId: string | null },
): Promise<LeaveTypeWorkflowChange | null> {
  assertMayChooseLeaveTypeWorkflow(ctx, p.approvalTemplateId);
  return withTenant(ctx, async (tx) => previewLeaveTypeWorkflowChangeTx(tx, p), { readOnlySnapshot: true });
}

async function previewLeaveTypeWorkflowChangeTx(tx: Tx, p: { leaveTypeId: string; approvalTemplateId: string | null }): Promise<LeaveTypeWorkflowChange | null> {
  const [type] = await tx
    .select({ chosen: leaveType.approvalTemplateId, role: leaveType.role, code: leaveType.code, balanceSourceTypeId: leaveType.balanceSourceTypeId,
      orderInUse: LEAVE_WORKFLOW_ORDER_IN_USE })
    .from(leaveType)
    .where(eq(leaveType.id, p.leaveTypeId))
    .limit(1);
  if (!type) return null;
  const templates = await tx
    .select({ id: leaveApprovalTemplate.id, name: leaveApprovalTemplate.name, levels: leaveApprovalTemplate.levels, cc: leaveApprovalTemplate.cc,
      isTenantDefault: leaveApprovalTemplate.isTenantDefault })
    .from(leaveApprovalTemplate)
    .where(eq(leaveApprovalTemplate.active, true));
  const workflows = new Map<string, Workflow>(templates.map((t) => [t.id, { ...t, levels: sanitizeApprovalLevels(t.levels), cc: storedLeaveCcSources(t.cc) }]));
  /** A choice as the resolver reads it: only an active workflow with levels is followed. */
  const available = (id: string | null) => {
    const workflow = id === null ? undefined : workflows.get(id);
    return workflow && workflow.levels.length > 0 ? workflow : null;
  };
  const next = available(p.approvalTemplateId === null ? null : p.approvalTemplateId.toLowerCase());
  if (p.approvalTemplateId !== null && !next) throw new LeaveTypeWorkflowError('unavailable');
  const current = available(type.chosen);

  const companies = await tx.select({ id: company.id, name: company.legalName }).from(company)
    .where(isNull(company.archivedAt)).orderBy(asc(company.legalName), asc(company.id));
  const ordered = type.orderInUse ? await readOrderedLeaveWorkflowsTx(tx) : null;
  const converted = ordered === null && (await leaveApprovalRulesActiveTx(tx));
  const priorityRules = converted ? await readCurrentLeaveRulesTx(tx, { leaveTypeId: p.leaveTypeId }) : [];
  const set = ordered !== null || converted ? null : await loadApprovalRuleSet(tx);

  // An Emergency Leave application is recorded as leave of other types, each approved as its own type (core/leave.ts), so a choice
  // on Emergency Leave itself changes nobody's approver.
  if (leaveTypeRecordsOtherTypes(type)) return { changed: [], unchanged: companies.length };

  const changed: LeaveTypeWorkflowChange['changed'] = [];
  for (const { id, name } of companies) {
    const assigned = ordered ? null : set ? assignmentOutcomes(set, workflows, id, p.leaveTypeId) : priorityRuleOutcomes(priorityRules, workflows, id);
    // Without the list a chosen workflow is what all employees follow.
    const outcomes = (choice: Workflow | null) => (assigned === null ? listedOutcomes(ordered!, workflows, id, choice)
      : choice && leaveWorkflowCoversEmployee(choice, { companyId: id }) ? [outcomeOf(choice)] : assigned);
    const now = outcomes(current);
    const after = outcomes(next);
    if (setKey(now) !== setKey(after)) changed.push({ companyId: id, company: name, now, after });
  }
  return { changed, unchanged: companies.length - changed.length };
}
