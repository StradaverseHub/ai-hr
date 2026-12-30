/**
 * 86f2a191 — MOVES AN ACCOUNT TO THE ORDERED LIST of approval workflows (migration 11060), once, and only when nobody's approver
 * changes. Run per account by scripts/convert-leave-workflow-order.ts, without `apply` first.
 *
 *   1. Today's lookup is read: the assignments (leave_approval_policy) or, in an account that moved to them, the priority rules
 *      (leave_approval_rule). lib/leave-workflow-conversion.ts works out the list, or why the rules cannot be said in one.
 *   2. The list is written in this transaction: codes, places, companies, eligibility. Workflows that are inactive become archived.
 *   3. EVERY EMPLOYEE WHO HAS NOT LEFT is asked again, for every active leave type and on both sides of every number of days a rule
 *      names, half days included: before, through today's lookup; after, through the resolver a submission uses, reading what was just
 *      written. The approval levels and the CC people have to be the same. Somebody hired who has not started is read on their own first
 *      day, as their application would be.
 *   4. One difference, or one thing the list cannot say, and everything is rolled back; the report says what, and whose leave it is.
 *      Without `apply` everything is rolled back as well.
 *
 * Nothing of the old kind is changed or switched off (no assignment, rule or organisation default), so that the previous build keeps
 * sending every application where it goes today. A second run finds the order row and does nothing.
 *
 * THE REPORT NAMES NOBODY: counts, ids and workflow names.
 */
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import {
  assignment, businessUnit, department, employment, gradeGroupMember, leaveApprovalTemplate, leaveApprovalTemplateCompany, leaveApprovalWorkflowOrder, leaveType,
  leaveWorkflowUse, position,
} from '../db/schema';
import { pgSqlState } from '../lib/db-error';
import { todayInKualaLumpur } from '../lib/hr-date';
import { approvalChainKey, sanitizeApprovalLevels, serializeApprovalLevels, type ApprovalLevel } from '../lib/leave-approval-kinds';
import { leaveRuleGroups, type LeaveRuleCriteria } from '../lib/leave-approval-rules';
import { BUILT_IN, planLeaveWorkflowConversion, type ConversionProblem, type ConversionRule, type PlacedReason } from '../lib/leave-workflow-conversion';
import { nextLeaveWorkflowCode, type LeaveWorkflowGroup } from '../lib/leave-workflow-order';
import { lockLeaveDependencyConfigurationTx } from './leave-dependency-lock';
import { leaveApprovalRulesActiveTx, leaveWorkflowOrderInUseTx } from './leave-approval-cutover';
import { LEAVE_APPROVAL_FALLBACK_CHAIN, decideApproval, loadApprovalRuleSet, type ApprovalDecision } from './leave-approval-policy';
import { routingTupleKey } from './leave-approval-consolidation';
import {
  compareOld, decisionFor, firstFittingLeaveRule, gradesOfGroupsTx, leaveRuleTargetsTx, oldCriteria, readActiveTemplatesTx, readCurrentLeaveRulesTx, readOldRulesTx,
  subjectsAsOf, type LeaveApprovalRuleRow, type OldRule, type TemplateFacts,
} from './leave-approval-rules';
import { leaveTypeWorkflowDecision, type StoredLeaveTypeWorkflow } from './leave-type-workflow';
import type { LeaveWorkflowEmployee } from './leave-workflow-coverage';
import { leaveWorkflowDecision, leaveWorkflowsCoveringTx, readOrderedLeaveWorkflowsTx } from './leave-workflow-order';

export type LeaveWorkflowDifference = { employmentId: string; companyId: string; leaveTypeId: string; days: number; before: string; after: string };
export type LeaveWorkflowConversionReport = {
  /** 'converted': written. 'ready': a dry run that found nothing in the way. 'refused': see `problems` and `differences`. */
  outcome: 'converted' | 'ready' | 'refused' | 'alreadyConverted';
  /** What decided until now. */
  source: 'assignments' | 'rules';
  counts: {
    companies: number;
    activeWorkflows: number;
    inactiveWorkflows: number;
    /** Current assignments, or current priority rules. */
    rules: number;
    rulesNamingALeaveType: number;
    rulesNamingDays: number;
    /** With a department, business unit, position, grade, employment type or any other condition on the employee. */
    rulesWithConditions: number;
    /** They decide for nobody today: an archived leave type, a leave type with its own workflow, or a rule for everyone above them. */
    unreachableRules: number;
    /** Conditions on a grade group, written as the grades it has today. */
    gradeGroupsWrittenAsGrades: number;
    leaveTypes: number;
    leaveTypesWithTheirOwnWorkflow: number;
    /** Everybody whose employment has not ended. */
    employees: number;
    /** Of those, the ones whose first day is still ahead. */
    employeesStartingLater: number;
    cases: number;
    differences: number;
  };
  days: number[];
  problems: ConversionProblem[];
  /** The list, first to last, then the archived ones. */
  workflows: { id: string; code: string; name: string; reason: PlacedReason | 'archived'; allCompanies: boolean; companies: number; groups: number }[];
  /** The workflow made for the built-in steps, or for a rule that carried its own levels. */
  created: { id: string; name: string }[];
  /** The employees whose approvers or CC people would change, or whose workflow depends on the leave type or the number of days. */
  employmentIds: string[];
  /** The first of those cases, one per kind of employee and leave type. */
  examples: LeaveWorkflowDifference[];
};
const EXAMPLES = 50;

class RolledBack extends Error { constructor(readonly report: LeaveWorkflowConversionReport) { super('leave workflow conversion rolled back'); } }
class ProbeRolledBack extends Error {}
export class LeaveWorkflowConversionScopeError extends Error {
  constructor() { super('Only an HR administrator of every company can convert the approval workflows.'); this.name = 'LeaveWorkflowConversionScopeError'; }
}

export async function convertLeaveWorkflowOrder(ctx: SessionContext, p: { apply: boolean }): Promise<LeaveWorkflowConversionReport> {
  ctx = { ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map((grant) => ({ ...grant })) };
  const apply = p.apply === true;
  try {
    return await withTenant(ctx, async (tx) => {
      await tx.execute(sql`select app.access_configuration_write_lock()`);
      await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
      if (await leaveWorkflowOrderInUseTx(tx)) return nothing('alreadyConverted');
      await assertMayStartTx(tx, ctx);
      const report = await convertAndProveTx(tx, ctx);
      if (!apply || report.outcome === 'refused') throw new RolledBack(report);
      await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'tenant', aggregateId: ctx.tenantId, eventType: 'leave-approval-workflow-order.started', actor: actorOf(ctx),
        payload: { source: report.source, workflows: report.workflows.map(({ code, name }) => `${code} ${name}`), employees: report.counts.employees, cases: report.counts.cases } });
      return { ...report, outcome: 'converted' as const };
    });
  } catch (error) {
    if (error instanceof RolledBack) return error.report;
    throw error;
  }
}

const nothing = (outcome: LeaveWorkflowConversionReport['outcome']): LeaveWorkflowConversionReport => ({
  outcome, source: 'assignments',
  counts: { companies: 0, activeWorkflows: 0, inactiveWorkflows: 0, rules: 0, rulesNamingALeaveType: 0, rulesNamingDays: 0, rulesWithConditions: 0, unreachableRules: 0,
    gradeGroupsWrittenAsGrades: 0, leaveTypes: 0, leaveTypesWithTheirOwnWorkflow: 0, employees: 0, employeesStartingLater: 0, cases: 0, differences: 0 },
  days: [], problems: [], workflows: [], created: [], employmentIds: [], examples: [],
});

/** Row security says who may start an order (11060). It is asked first, in a savepoint that is always rolled back, so a dry run is
 *  refused exactly as the real one is. */
async function assertMayStartTx(tx: Tx, ctx: SessionContext): Promise<void> {
  try {
    await tx.transaction(async (probe) => {
      await probe.insert(leaveApprovalWorkflowOrder).values({ tenantId: ctx.tenantId });
      throw new ProbeRolledBack();
    });
  } catch (error) {
    if (error instanceof ProbeRolledBack) return;
    if (pgSqlState(error) === '42501') throw new LeaveWorkflowConversionScopeError();
    throw error;
  }
}

// ──────────────────────────── today's lookup ────────────────────────────

type OldLookup = { source: 'assignments'; rules: OldRule[] } | { source: 'rules'; rules: LeaveApprovalRuleRow[] };
type Subject = LeaveWorkflowEmployee & { employmentId: string; startsLater: boolean };

/** Everybody whose employment has not ended, each with what core/leave.ts readApprovalSubjectTx reads for a submission. Row security
 *  hides a voided employment; it is left out here as well, whoever runs this. */
async function readSubjectsTx(tx: Tx, today: string): Promise<Subject[]> {
  const rows = await tx.select({
    employmentId: employment.id, companyId: employment.companyId, gradeId: employment.gradeId, departmentId: assignment.departmentId, positionId: assignment.positionId,
    employmentType: assignment.employmentType, businessUnitId: department.businessUnitId, gradeGroupId: gradeGroupMember.gradeGroupId,
    startsLater: sql<boolean>`${employment.hiredOn} > ${today}::date`,
  }).from(employment)
    .leftJoin(assignment, and(eq(assignment.employmentId, employment.id), isNull(assignment.validTo), isNull(assignment.supersededAt)))
    .leftJoin(department, eq(department.id, assignment.departmentId))
    .leftJoin(gradeGroupMember, and(eq(gradeGroupMember.tenantId, employment.tenantId), eq(gradeGroupMember.gradeId, employment.gradeId)))
    .where(sql`${employment.voidedAt} is null and (${employment.terminatedOn} is null or ${employment.terminatedOn} >= ${today}::date)`);
  return rows;
}

/** 0, 1, both sides of every bound and one day above the largest. Half days as well: a rule up to 2 days does not fit 2.5. */
export function leaveWorkflowDayProbes(bounds: readonly (number | null)[]): number[] {
  const named = bounds.filter((bound): bound is number => bound !== null);
  const days = new Set<number>([0, 0.5, 1, Math.max(1, ...named) + 1]);
  for (const bound of named) for (const step of [-1, -0.5, 0, 0.5, 1]) if (bound + step >= 0) days.add(bound + step);
  return [...days].sort((a, b) => a - b);
}

/** Whose department, business unit or position an id in the rules is. One that several companies may use has no owner here. */
async function readUnitOwnersTx(tx: Tx): Promise<Map<string, string>> {
  const owned = [
    await tx.select({ id: department.id, companyId: department.companyId, isGlobal: department.isGlobal }).from(department),
    await tx.select({ id: businessUnit.id, companyId: businessUnit.companyId, isGlobal: businessUnit.isGlobal }).from(businessUnit),
    await tx.select({ id: position.id, companyId: position.companyId, isGlobal: position.isGlobal }).from(position),
  ].flat();
  return new Map(owned.flatMap((unit) => (unit.companyId && !unit.isGlobal ? [[unit.id, unit.companyId] as const] : [])));
}

async function convertAndProveTx(tx: Tx, ctx: SessionContext): Promise<LeaveWorkflowConversionReport> {
  const today = todayInKualaLumpur();
  const companies = Array.from(await tx.execute<{ id: string }>(sql`select id from public.company where tenant_id = app.current_tenant_id() order by id`));
  const stored = await tx.select({ id: leaveApprovalTemplate.id, name: leaveApprovalTemplate.name, active: leaveApprovalTemplate.active, code: leaveApprovalTemplate.code })
    .from(leaveApprovalTemplate).orderBy(asc(leaveApprovalTemplate.createdAt), asc(leaveApprovalTemplate.id));
  const types = await tx.select({ id: leaveType.id, workflowId: leaveType.approvalTemplateId }).from(leaveType).where(isNull(leaveType.archivedAt)).orderBy(asc(leaveType.id));
  const everyChoice = await tx.selectDistinct({ id: leaveType.approvalTemplateId }).from(leaveType).where(sql`${leaveType.approvalTemplateId} is not null`);
  const templates = await readActiveTemplatesTx(tx);
  const old: OldLookup = (await leaveApprovalRulesActiveTx(tx))
    ? { source: 'rules', rules: await readCurrentLeaveRulesTx(tx) }
    : { source: 'assignments', rules: await readOldRulesTx(tx) };
  const ownWorkflow = new Map(types.map((type): [string, StoredLeaveTypeWorkflow | null] => {
    const levels = type.workflowId ? templates.levels.get(type.workflowId) : undefined;
    return [type.id, levels?.length ? { id: type.workflowId!, levels } : null];
  }));

  // ── What today's lookup says, as rules in the order it asks them.
  const created: { id: string; name: string }[] = [];
  const defaultId = templates.tenantDefaultId && templates.levels.get(templates.tenantDefaultId)?.length ? templates.tenantDefaultId : null;
  const everyRule: readonly (OldRule | LeaveApprovalRuleRow)[] = old.rules;
  const chosenIds = everyChoice.flatMap((choice) => (choice.id ? [choice.id] : []));
  /** Workflows that have a reach of their own already. */
  const named = new Set([...chosenIds, ...everyRule.flatMap((rule) => (rule.templateId ? [rule.templateId] : []))]);
  /** An active workflow with exactly these levels and nobody in CC, which no rule or leave type names, else a new one. */
  const workflowWith = async (levels: readonly ApprovalLevel[], name: string): Promise<string> => {
    const want = approvalChainKey(levels);
    for (const [id, had] of templates.levels) if (id !== defaultId && !named.has(id) && approvalChainKey(had) === want && templates.ccKey.get(id) === '[]') { named.add(id); return id; }
    const taken = new Set([...stored.filter((one) => one.active), ...created].map((one) => one.name.toLowerCase()));
    let free = name;
    for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${name} (${n})`;
    const [row] = await tx.insert(leaveApprovalTemplate).values({ tenantId: ctx.tenantId, name: free, levels: serializeApprovalLevels([...levels]),
      description: 'Created when the approval workflows became one list (86f2a191).' }).returning({ id: leaveApprovalTemplate.id });
    templates.levels.set(row.id, [...levels]);
    templates.ccKey.set(row.id, '[]');
    named.add(row.id);
    created.push({ id: row.id, name: free });
    return row.id;
  };
  const ordered: readonly (OldRule | LeaveApprovalRuleRow)[] = old.source === 'rules' ? old.rules : [...old.rules].sort(compareOld);
  const criteriaOf = (rule: OldRule | LeaveApprovalRuleRow): LeaveRuleCriteria => ('criteria' in rule ? rule.criteria : oldCriteria(rule));
  const grades = await gradesOfGroupsTx(tx, ordered.map((rule) => ({ criteria: criteriaOf(rule) })));
  let gradeGroups = 0;
  const asGrades = ({ gradeGroupIds, ...group }: ReturnType<typeof leaveRuleGroups>[number]): LeaveWorkflowGroup[] => {
    const { groups: _groups, ...fields } = group as LeaveWorkflowGroup & { groups?: unknown };
    if (!gradeGroupIds?.length) return [fields];
    gradeGroups++;
    const members = [...new Set(gradeGroupIds.flatMap((id) => grades.get(id) ?? []))].filter((id) => !fields.gradeIds?.length || fields.gradeIds.includes(id));
    return members.length ? [{ ...fields, gradeIds: members }] : []; // A group without grades has nobody.
  };
  const ownLevels = new Map<string, string>();
  const rules: ConversionRule[] = [];
  for (const rule of ordered) {
    let workflow = rule.templateId && templates.levels.get(rule.templateId)?.length ? rule.templateId : null;
    const levels = !rule.templateId && 'levels' in rule ? sanitizeApprovalLevels(rule.levels) : [];
    if (levels.length) {
      const key = approvalChainKey(levels);
      if (!ownLevels.has(key)) ownLevels.set(key, await workflowWith(levels, levels.map((level) => level.kind.replace(/_/g, ' ')).join(' → ')));
      workflow = ownLevels.get(key)!;
    }
    // A rule whose workflow is inactive, or has no level, is answered by the default today.
    rules.push({ id: rule.id, leaveTypeId: rule.leaveTypeId, companyIds: 'companyIds' in rule ? rule.companyIds : [rule.companyId],
      groups: leaveRuleGroups(criteriaOf(rule)).flatMap(asGrades), minDays: rule.minDays, maxDays: rule.maxDays, workflow: workflow ?? defaultId ?? BUILT_IN });
  }
  const active = [...stored.filter((one) => one.active), ...created];
  const plan = planLeaveWorkflowConversion({
    rules: rules.filter((rule) => rule.groups.length > 0),
    leaveTypeIds: types.filter((type) => ownWorkflow.get(type.id) === null).map((type) => type.id),
    companyIds: companies.map((company) => company.id),
    workflowIds: active.map((one) => one.id),
    defaultId,
    chosenIds,
    companyOfUnit: await readUnitOwnersTx(tx),
  });

  const subjects = await readSubjectsTx(tx, today);
  const startingLater = subjects.filter((subject) => subject.startsLater);
  const days = leaveWorkflowDayProbes(everyRule.flatMap((rule) => [rule.minDays, rule.maxDays]));
  const before = await todaysAnswersTx(tx, old, templates, ownWorkflow, today, subjects);
  const report: LeaveWorkflowConversionReport = {
    ...nothing('ready'),
    source: old.source,
    counts: {
      companies: companies.length, activeWorkflows: stored.filter((one) => one.active).length, inactiveWorkflows: stored.filter((one) => !one.active).length,
      rules: everyRule.length, rulesNamingALeaveType: everyRule.filter((rule) => rule.leaveTypeId !== null).length,
      rulesNamingDays: everyRule.filter((rule) => rule.minDays !== null || rule.maxDays !== null).length,
      rulesWithConditions: everyRule.filter((rule) => leaveRuleGroups(criteriaOf(rule)).some((group) => Object.values(group).some((values) => Array.isArray(values) && values.length > 0))).length,
      unreachableRules: plan.unreachable + rules.filter((rule) => rule.groups.length === 0).length, gradeGroupsWrittenAsGrades: gradeGroups,
      leaveTypes: types.length, leaveTypesWithTheirOwnWorkflow: types.filter((type) => ownWorkflow.get(type.id) !== null).length,
      employees: subjects.length, employeesStartingLater: startingLater.length, cases: 0, differences: 0,
    },
    days, problems: plan.problems, created,
  };
  if (plan.problems.length) return { ...report, outcome: 'refused', employmentIds: dependentOn(before, subjects, types.filter((type) => ownWorkflow.get(type.id) === null).map((type) => type.id), days) };

  // ── The list, written.
  let builtInId = '';
  if (plan.placed.some((one) => one.workflow === BUILT_IN)) builtInId = await workflowWith(LEAVE_APPROVAL_FALLBACK_CHAIN, 'Direct Superior, then HR');
  // A workflow that already says the built-in steps takes that place instead of its own at the bottom.
  const placed = plan.placed.filter((one) => one.workflow !== builtInId).map((one) => (one.workflow === BUILT_IN ? { ...one, workflow: builtInId } : one));
  const names = new Map([...stored, ...created].map((one) => [one.id, one.name]));
  const codes = new Map(stored.flatMap((one) => (one.code ? [[one.id, one.code] as const] : [])));
  const taken = new Set(codes.values());
  const codeFor = (id: string): string => {
    const had = codes.get(id);
    if (had) return had;
    const code = nextLeaveWorkflowCode(taken);
    taken.add(code);
    return code;
  };
  const lines = [
    ...placed.map((one, i) => ({ id: one.workflow, code: codeFor(one.workflow), priority: i + 1 as number | null, allCompanies: one.allCompanies, eligibility: one.eligibility,
      companyIds: one.companyIds, reason: one.reason as PlacedReason | 'archived' })),
    ...stored.filter((one) => !one.active).map((one) => ({ id: one.id, code: codeFor(one.id), priority: null, allCompanies: false, eligibility: {}, companyIds: [] as string[],
      reason: 'archived' as const })),
  ];
  if (lines.length) {
    const written = await tx.execute(sql`update public.leave_approval_template set code = line.code, priority = line.priority, all_companies = line.all_companies, eligibility = line.eligibility
      from jsonb_to_recordset(${JSON.stringify(lines.map((line) => ({ id: line.id, code: line.code, priority: line.priority, all_companies: line.allCompanies, eligibility: line.eligibility })))}::jsonb)
        as line(id uuid, code text, priority double precision, all_companies boolean, eligibility jsonb)
      where leave_approval_template.id = line.id returning leave_approval_template.id`);
    if (Array.from(written).length !== lines.length) throw new LeaveWorkflowConversionScopeError();
  }
  const links = lines.flatMap((line) => line.companyIds.map((companyId) => ({ templateId: line.id, companyId, tenantId: ctx.tenantId })));
  if (links.length) await tx.insert(leaveApprovalTemplateCompany).values(links);
  // They have decided applications already, or may have: none of them is deleted as "never used".
  const used = lines.filter((line) => line.reason === 'rules' || line.reason === 'default' || line.reason === 'chosen');
  if (used.length) await tx.insert(leaveWorkflowUse).values(used.map((line) => ({ templateId: line.id, tenantId: ctx.tenantId }))).onConflictDoNothing();
  report.workflows = lines.map((line) => ({ id: line.id, code: line.code, name: names.get(line.id) ?? '', reason: line.reason, allCompanies: line.allCompanies,
    companies: line.companyIds.length, groups: Object.keys(line.eligibility).length ? leaveRuleGroups(line.eligibility).length : 0 }));

  // ── The proof: the resolver of a submission over what was just written.
  const list = await readOrderedLeaveWorkflowsTx(tx);
  const covering = await leaveWorkflowsCoveringTx(tx, list, { subjects: subjects.filter((subject) => !subject.startsLater), asOf: today, everyone: 'on the day' });
  // One statement more when somebody starts later, and none when nobody does.
  for (const [id, workflows] of await leaveWorkflowsCoveringTx(tx, list, { subjects: startingLater, asOf: today, everyone: 'starting later' })) covering.set(id, workflows);
  const alike = new Map<string, Subject[]>();
  for (const subject of subjects) {
    const key = `${before.keyOf(subject)}#${[...covering.get(subject.employmentId)!].sort().join(',')}`;
    const same = alike.get(key);
    if (same) same.push(subject); else alike.set(key, [subject]);
  }
  const moved = new Set<string>();
  for (const same of alike.values()) {
    const [subject] = same;
    for (const type of types) {
      let shown = false;
      for (const day of days) {
        report.counts.cases += same.length;
        const was = before.answer(subject, type.id, day);
        const now = answerKey(leaveWorkflowDecision(list, covering.get(subject.employmentId)!, ownWorkflow.get(type.id), { ...subject, days: day }), templates, null);
        if (was === now) continue;
        report.counts.differences += same.length;
        for (const one of same) moved.add(one.employmentId);
        if (!shown && report.examples.length < EXAMPLES) report.examples.push({ employmentId: subject.employmentId, companyId: subject.companyId, leaveTypeId: type.id, days: day, before: was, after: now });
        shown = true;
      }
    }
  }
  report.employmentIds = [...moved].sort();
  if (report.counts.differences > 0) return { ...report, outcome: 'refused' };

  const { counts, source } = report;
  await tx.insert(leaveApprovalWorkflowOrder).values({ tenantId: ctx.tenantId, startedBy: ctx.userId ?? null, changedBy: ctx.userId ?? null,
    report: { startedBy: 'conversion', source, counts, days, workflows: report.workflows, created } });
  return report;
}

// ──────────────────────────── the answers compared ────────────────────────────

/** Who approves and who is copied, written out. `ccOf`: the workflow behind a decision that does not name it. */
function answerKey(decision: ApprovalDecision, templates: TemplateFacts, ccOf: string | null): string {
  const workflow = decision.templateId ?? ccOf;
  return `${approvalChainKey(decision.resolvedLevels)} | cc ${workflow ? templates.ccKey.get(workflow) ?? '[]' : '[]'}`;
}

type Answers = { keyOf: (subject: Subject) => string; answer: (subject: Subject, leaveTypeId: string, days: number) => string };
/** Today's lookup for everybody, exactly as resolveRequestApprovalChain runs it: the leave type's own workflow, then the priority
 *  rules or the assignments, then the default, then the built-in steps. */
async function todaysAnswersTx(tx: Tx, old: OldLookup, templates: TemplateFacts, ownWorkflow: ReadonlyMap<string, StoredLeaveTypeWorkflow | null>, today: string, subjects: readonly Subject[]): Promise<Answers> {
  const tuple = (subject: Subject) => routingTupleKey(subject.companyId, subject);
  const own = (subject: Subject, leaveTypeId: string, days: number) => leaveTypeWorkflowDecision(ownWorkflow.get(leaveTypeId), { ...subject, days });
  if (old.source === 'rules') {
    const reached = old.rules.length && subjects.length ? await leaveRuleTargetsTx(tx, old.rules, { asOf: subjectsAsOf(today) }) : new Map<string, Set<string>>();
    const byType = new Map<string, LeaveApprovalRuleRow[]>();
    for (const rule of old.rules) byType.set(rule.leaveTypeId, [...(byType.get(rule.leaveTypeId) ?? []), rule]);
    return {
      keyOf: (subject) => `${tuple(subject)}#${old.rules.filter((rule) => reached.get(rule.lineageId)?.has(subject.employmentId)).map((rule) => rule.lineageId).sort().join(',')}`,
      answer: (subject, leaveTypeId, days) => answerKey(own(subject, leaveTypeId, days)
        ?? decisionFor(firstFittingLeaveRule(byType.get(leaveTypeId) ?? [], reached, subject, days), templates), templates, null),
    };
  }
  const set = await loadApprovalRuleSet(tx);
  const templateOf = new Map(old.rules.map((rule) => [rule.id, rule.templateId]));
  return {
    keyOf: tuple,
    answer: (subject, leaveTypeId, days) => {
      const chosen = own(subject, leaveTypeId, days);
      if (chosen) return answerKey(chosen, templates, null);
      const decision = decideApproval(set, subject.companyId, leaveTypeId, { ...subject, days });
      return answerKey(decision, templates, decision.source === 'rule' && decision.ruleId ? templateOf.get(decision.ruleId) ?? null : decision.source === 'tenant-default' ? templates.tenantDefaultId : null);
    },
  };
}

/** The employees whose workflow is not the same for every leave type and number of days: whom a refusal is about. */
function dependentOn(before: Answers, subjects: readonly Subject[], leaveTypeIds: readonly string[], days: readonly number[]): string[] {
  const same = new Map<string, boolean>();
  return subjects.filter((subject) => {
    const key = before.keyOf(subject);
    if (!same.has(key)) same.set(key, new Set(leaveTypeIds.flatMap((leaveTypeId) => days.map((day) => before.answer(subject, leaveTypeId, day)))).size > 1);
    return same.get(key);
  }).map((subject) => subject.employmentId).sort();
}
