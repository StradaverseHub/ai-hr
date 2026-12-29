/**
 * 86f2a191 — FROM ASSIGNMENTS AND RULES TO ONE ORDERED LIST, worked out before anything is written. Pure: it is given the rules of an
 * account in the order in which today's lookup asks them, and answers where each workflow goes, or why it cannot be said in the list.
 *
 * A LIST KNOWS LESS THAN THE RULES DID. In the list a workflow has one place, one set of companies and one set of eligibility groups,
 * and neither a leave type nor a number of days. So an account is refused, never approximated, when its rules
 *   · give an employee another workflow for another leave type ('leaveType'), or for more days ('days');
 *   · give one workflow different conditions in different companies ('companies'): together they would reach more people;
 *   · put two workflows above each other in turn, or something above the default that the default has to follow ('order');
 *   · limit a workflow that a leave type has chosen for everyone ('chosen');
 *   · need more eligibility groups than a workflow has ('groups').
 * The caller then replays every employee as well (core/leave-workflow-conversion.ts): this plan is about everyone who could come, the
 * replay about everyone who is there.
 */
import { attendanceScopesOverlap } from './attendance-workflow';
import {
  LEAVE_WORKFLOW_FIELDS,
  cleanLeaveWorkflowEligibility,
  leaveWorkflowEligibilityOf,
  leaveWorkflowGroupIsEmpty,
  type LeaveWorkflowEligibility,
  type LeaveWorkflowGroup,
} from './leave-workflow-order';

/** The built-in steps (the Direct Superior, then HR) where a rule, or nothing, leads to them. */
export const BUILT_IN = 'built-in';

/** One assignment or priority rule. `groups` is OR, one empty group is everyone; `workflow` is the workflow it ends in, or BUILT_IN. */
export type ConversionRule = {
  id: string;
  /** null: every leave type. */
  leaveTypeId: string | null;
  companyIds: readonly string[];
  groups: readonly LeaveWorkflowGroup[];
  minDays: number | null;
  maxDays: number | null;
  workflow: string;
};
export type ConversionInput = {
  /** In the order in which they are asked: the first that fits decides. */
  rules: readonly ConversionRule[];
  /** The active leave types that have no workflow of their own; the others never reach a rule. */
  leaveTypeIds: readonly string[];
  companyIds: readonly string[];
  /** Every active workflow, oldest first. */
  workflowIds: readonly string[];
  /** The organisation default, or null: then the built-in steps are what everybody else gets. */
  defaultId: string | null;
  /** The workflows a leave type has chosen. */
  chosenIds: readonly string[];
  /** Whose department, business unit or position an id is; absent for one that several companies share. */
  companyOfUnit?: ReadonlyMap<string, string>;
};

export type ConversionProblemKind = 'leaveType' | 'days' | 'companies' | 'order' | 'chosen' | 'groups';
export type ConversionProblem = { kind: ConversionProblemKind; workflows: string[]; companyIds: string[]; leaveTypeIds: string[]; ruleIds: string[] };
/** Why a workflow stands where it does. */
export type PlacedReason = 'rules' | 'default' | 'builtIn' | 'chosen' | 'unused';
export type PlacedWorkflow = { workflow: string; reason: PlacedReason; allCompanies: boolean; companyIds: string[]; eligibility: LeaveWorkflowEligibility };
export type ConversionPlan = {
  problems: ConversionProblem[];
  /** First to last. Empty when there are problems. */
  placed: PlacedWorkflow[];
  /** Rules that decide for nobody today: below one for everyone, for an archived leave type, or for one with its own workflow. */
  unreachable: number;
};

const FIELDS = [...LEAVE_WORKFLOW_FIELDS].sort();
/** The same people, written the same way: fields and values in one order, empty fields left out. */
const groupKey = (group: LeaveWorkflowGroup): string =>
  JSON.stringify(FIELDS.flatMap((field) => (group[field]?.length ? [[field, [...new Set(group[field])].sort()]] : [])));
const isForEveryone = (rule: Pick<ConversionRule, 'groups' | 'minDays' | 'maxDays'>): boolean =>
  rule.minDays === null && rule.maxDays === null && rule.groups.some(leaveWorkflowGroupIsEmpty);
const ruleKey = (rule: ConversionRule): string => JSON.stringify([rule.groups.map(groupKey).sort(), rule.minDays, rule.maxDays, rule.workflow]);

/** Whether somebody could fit both, whatever the number of days. */
const mayShareEmployees = (a: ConversionRule, b: ConversionRule): boolean => attendanceScopesOverlap({ groups: [...a.groups] }, { groups: [...b.groups] });

/** What one company's rules for one leave type still say: nothing below a rule for everyone, and nothing that repeats what follows. */
function reachable(rules: readonly ConversionRule[], last: string): ConversionRule[] {
  const end = rules.findIndex(isForEveryone);
  const asked = end === -1 ? rules : rules.slice(0, end + 1);
  const kept: ConversionRule[] = [];
  let below = last;
  for (const rule of [...asked].reverse()) {
    // Without this rule its people would get the same workflow from the rules under it.
    if (rule.workflow === below && kept.every((other) => isForEveryone(other) || other.workflow === rule.workflow || !mayShareEmployees(rule, other))) continue;
    kept.unshift(rule);
    if (isForEveryone(rule)) below = rule.workflow;
  }
  return kept;
}

/** Groups that differ in one field only are one group with both values: 12 departments are one field, not 12 groups. */
export function mergeLeaveWorkflowGroups(groups: readonly LeaveWorkflowGroup[]): LeaveWorkflowGroup[] {
  if (groups.some(leaveWorkflowGroupIsEmpty)) return [{}];
  const out = [...new Map(groups.map((group) => [groupKey(group), group])).values()];
  for (let merged = true; merged; ) {
    merged = false;
    search: for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const differs = FIELDS.filter((field) => groupKey({ [field]: out[i][field] }) !== groupKey({ [field]: out[j][field] }));
        if (differs.length > 1) continue;
        const [field] = differs;
        if (field && (!out[i][field]?.length || !out[j][field]?.length)) continue;
        if (field) out[i] = { ...out[i], [field]: [...new Set([...out[i][field]!, ...out[j][field]!])] };
        out.splice(j, 1);
        merged = true;
        break search;
      }
    }
  }
  return out;
}

const UNIT_FIELDS = ['departmentIds', 'businessUnitIds', 'positionIds'] as const;
/** A group that names units of one company only reaches nobody of another one, so it can stand beside the groups of all of them. */
function onlyIn(group: LeaveWorkflowGroup, companyOfUnit: ReadonlyMap<string, string>): string | null {
  for (const field of UNIT_FIELDS) {
    const owners = new Set((group[field] ?? []).map((id) => companyOfUnit.get(id) ?? null));
    const [owner] = owners;
    if (owners.size === 1 && owner) return owner;
  }
  return null;
}

export function planLeaveWorkflowConversion(input: ConversionInput): ConversionPlan {
  const last = input.defaultId ?? BUILT_IN;
  const companyOfUnit = input.companyOfUnit ?? new Map<string, string>();
  const problems: ConversionProblem[] = [];
  const problem = (kind: ConversionProblemKind, p: Partial<Omit<ConversionProblem, 'kind'>>) =>
    problems.push({ kind, workflows: p.workflows ?? [], companyIds: p.companyIds ?? [], leaveTypeIds: p.leaveTypeIds ?? [], ruleIds: p.ruleIds ?? [] });

  // Each company's one list, whatever the leave type. Two leave types that lead to different workflows have no such list.
  const deciding = new Set<string>();
  const lists = new Map<string, ConversionRule[]>();
  for (const companyId of input.companyIds) {
    const byKey = new Map<string, { rules: ConversionRule[]; leaveTypeIds: string[] }>();
    for (const leaveTypeId of input.leaveTypeIds) {
      const rules = reachable(input.rules.filter((rule) => (rule.leaveTypeId === null || rule.leaveTypeId === leaveTypeId) && rule.companyIds.includes(companyId)), last);
      for (const rule of rules) deciding.add(rule.id);
      const key = JSON.stringify(rules.map(ruleKey));
      const same = byKey.get(key);
      if (same) same.leaveTypeIds.push(leaveTypeId);
      else byKey.set(key, { rules, leaveTypeIds: [leaveTypeId] });
    }
    const [most, ...others] = [...byKey.values()].sort((a, b) => b.leaveTypeIds.length - a.leaveTypeIds.length);
    if (others.length) {
      problem('leaveType', { companyIds: [companyId], leaveTypeIds: others.flatMap((other) => other.leaveTypeIds),
        ruleIds: [...new Set([most, ...others].flatMap((one) => one.rules.map((rule) => rule.id)))] });
    }
    const days = [most, ...others].flatMap((one) => one?.rules ?? []).filter((rule) => rule.minDays !== null || rule.maxDays !== null);
    if (days.length) problem('days', { companyIds: [companyId], ruleIds: [...new Set(days.map((rule) => rule.id))] });
    if (most?.rules.length) lists.set(companyId, most.rules);
  }
  const unreachable = input.rules.filter((rule) => !deciding.has(rule.id)).length;

  // One workflow, one reach. What a company says about a workflow has to be what every other company of that workflow says.
  const reach = new Map<string, Map<string, LeaveWorkflowGroup[]>>();
  const seen: string[] = [];
  for (const [companyId, rules] of lists) {
    for (const rule of rules) {
      // A department of another company has nobody of this one, and beside that other company it would have.
      const groups = rule.groups.filter((group) => [null, companyId].includes(onlyIn(group, companyOfUnit)));
      if (!groups.length) continue;
      if (!reach.has(rule.workflow)) { reach.set(rule.workflow, new Map()); seen.push(rule.workflow); }
      const companies = reach.get(rule.workflow)!;
      companies.set(companyId, [...(companies.get(companyId) ?? []), ...groups]);
    }
  }
  const eligibility = new Map<string, LeaveWorkflowEligibility>();
  for (const [workflow, companies] of reach) {
    if (workflow === last) continue; // Put above another workflow; the order below refuses it.
    const shared = new Set([...companies.values()].map((groups) =>
      JSON.stringify(groups.some(leaveWorkflowGroupIsEmpty) ? [''] : [...new Set(groups.filter((group) => onlyIn(group, companyOfUnit) === null).map(groupKey))].sort())));
    if (companies.size > 1 && shared.size > 1) problem('companies', { workflows: [workflow], companyIds: [...companies.keys()] });
    try {
      eligibility.set(workflow, cleanLeaveWorkflowEligibility(leaveWorkflowEligibilityOf(mergeLeaveWorkflowGroups([...companies.values()].flat()))));
    } catch {
      problem('groups', { workflows: [workflow] });
    }
    if (input.chosenIds.includes(workflow)) problem('chosen', { workflows: [workflow] });
  }

  // The order: a workflow that is asked first in a company, for somebody the other covers too, stands above it. The default is last.
  const above = new Map<string, Set<string>>(seen.map((workflow) => [workflow, new Set()]));
  for (const rules of lists.values()) {
    rules.forEach((rule, i) => rules.slice(0, i).forEach((earlier) => {
      if (earlier.workflow !== rule.workflow && above.has(earlier.workflow) && mayShareEmployees(earlier, rule)) above.get(rule.workflow)?.add(earlier.workflow);
    }));
  }
  if (above.has(last)) for (const workflow of seen) if (workflow !== last) above.get(last)!.add(workflow);
  // The more it asks of an employee, the higher it stood; between equals, as they were first met.
  const rank = new Map(seen.map((workflow) => [workflow, Math.min(...[...lists.values()].flatMap((rules) => rules.flatMap((rule, i) => (rule.workflow === workflow ? [i] : []))))]));
  const order: string[] = [];
  const waiting = [...seen].sort((a, b) => rank.get(a)! - rank.get(b)!);
  while (waiting.length) {
    const next = waiting.findIndex((workflow) => [...above.get(workflow)!].every((one) => order.includes(one)));
    if (next === -1) { problem('order', { workflows: [...waiting] }); break; }
    order.push(...waiting.splice(next, 1));
  }
  // `last` in the lists stands above something else: it is the default for everyone and cannot also be higher for some.
  if (reach.has(last) && !problems.some((one) => one.kind === 'order')) problem('order', { workflows: [last, ...seen.filter((workflow) => workflow !== last)] });
  if (problems.length) return { problems, placed: [], unreachable };

  const placed: PlacedWorkflow[] = order.map((workflow) => ({
    workflow, reason: 'rules', allCompanies: false, companyIds: [...reach.get(workflow)!.keys()].sort(), eligibility: eligibility.get(workflow)!,
  }));
  const everyone = (workflow: string, reason: PlacedReason): PlacedWorkflow => ({ workflow, reason, allCompanies: true, companyIds: [], eligibility: {} });
  const rest = input.workflowIds.filter((id) => id !== last && !reach.has(id));
  // Without a default the built-in steps decide for everyone else. A workflow below them would take over, so they become a workflow.
  if (last !== BUILT_IN) placed.push(everyone(last, 'default'));
  else if (rest.length) placed.push(everyone(BUILT_IN, 'builtIn'));
  for (const id of rest) placed.push(everyone(id, input.chosenIds.includes(id) ? 'chosen' : 'unused'));
  return { problems, placed, unreachable };
}
