/**
 * d2736b4c part 2 — leave type tab 5 "Who approves it": priority rules (migration 8990).
 *
 * THE MODEL. Each leave type has an ordered list of rules: Priority | Who it applies to | Approval workflow template.
 * The rules a request's company is in are checked from the lowest Priority; the first rule that fits the employee (and
 * the request's day count, when the rule has a day range) decides the template. When none fits, the organisation
 * default template applies, then the built-in Direct Superior → HR Admin chain ("Everyone else").
 *
 * ONE OWNER. `leave_approval_rule` (versioned: supersede + insert, never delete) owns the routing once the tenant has a
 * `leave_approval_rule_cutover` row. Until then `leave_approval_policy` keeps routing exactly as before and nothing
 * here changes a request. `convertLeaveApprovalRules` writes the cutover row only after replaying every current
 * employment × leave type × day probe through the old ranking and the new one and finding no difference.
 *
 * THE SAME MATCHING AS ATTENDANCE. A rule's criteria are Attendance's OR groups, resolved by core/org-criteria.ts (the
 * predicate Attendance's workflowTargets uses), plus grade groups (translated to their member grades). All rules of a
 * request are resolved in ONE statement (`resolveOrgCriteriaTargetsBatch`), never one query per rule.
 */
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { inTenantTransaction } from './tenant-transaction';
import { actorOf, appendEvent } from '../db/events';
import { anyUuid, uuidArrayParam } from '../db/sql-arrays';
import {
  assignment,
  businessUnit,
  company,
  department,
  employment,
  gradeGroup,
  gradeGroupMember,
  jobGrade,
  position,
  profileOption,
  leaveApprovalPolicy,
  leaveApprovalRule,
  leaveApprovalRuleCutover,
  leaveApprovalTemplate,
  leaveType,
} from '../db/schema';
import { todayInKualaLumpur } from '../lib/hr-date';
import { levelKey, sanitizeApprovalLevels, type ApprovalLevel } from '../lib/leave-approval-kinds';
import {
  LeaveRuleError,
  canonicalCriteria,
  leaveRuleFitsDays,
  leaveRuleGroups,
  leaveRuleIsUnconditioned,
  sameLeaveRule,
  validateLeaveRuleList,
  type LeaveRuleCriteria,
  type LeaveRuleCriteriaGroup,
  type LeaveRuleDraft,
} from '../lib/leave-approval-rules';
import { storedLeaveCcSources } from '../lib/leave-approval-cc';
import { lockLeaveDependencyConfigurationTx } from './leave-dependency-lock';
import { CATEGORY_EMPLOYMENT_COLUMN, EMPLOYMENT_PROFILE_CATEGORIES } from './profile-options';
import { visibleLabelIdsCondition } from './system-labels';
import { leaveApprovalRulesActiveTx } from './leave-approval-cutover';
export { leaveApprovalRulesActiveTx } from './leave-approval-cutover';
/** The built-in chain "Everyone else" ends with, for tab 5's last line (the page reads no old-policy module). */
export { LEAVE_APPROVAL_FALLBACK_CHAIN } from './leave-approval-policy';
/** The companies whose staff the session may view, once per statement (7210's set reader; owner decision 14 Dec 2026,
 *  option A: tab 5 reads no per-row administration function). Used for the employee search, the picker's labels and
 *  which rows the editor shows as locked. An administrator with a Workforce view deny override gets none of them. */
const WORKFORCE_VIEW_COMPANIES = sql`app.access_workforce_companies('workforce.view')`;
import {
  LEAVE_APPROVAL_FALLBACK_CHAIN,
  approvalDecisionOf,
  decideApproval,
  loadApprovalRuleSet,
  type ApprovalDecision,
  type ApprovalMatchAttrs,
} from './leave-approval-policy';
import { approvalDayProbes, routingTupleKey } from './leave-approval-consolidation';
import { resolveOrgCriteriaTargetsBatch, type OrgCriteria, type OrgCriteriaResolution } from './org-criteria';

export { LeaveRuleError } from '../lib/leave-approval-rules';

/** A current (not superseded) rule. */
export type LeaveApprovalRuleRow = LeaveRuleDraft & {
  id: string;
  lineageId: string;
  version: number;
  leaveTypeId: string;
};

// ──────────────────────────── reads ────────────────────────────

/** The current rules, optionally of one leave type and/or covering one company, ordered by leave type then priority. */
export async function readCurrentLeaveRulesTx(tx: Tx, p: { leaveTypeId?: string; companyId?: string } = {}): Promise<LeaveApprovalRuleRow[]> {
  const rows = await tx
    .select({
      id: leaveApprovalRule.id, lineageId: leaveApprovalRule.lineageId, version: leaveApprovalRule.version,
      leaveTypeId: leaveApprovalRule.leaveTypeId, companyIds: leaveApprovalRule.companyIds, priority: leaveApprovalRule.priority,
      criteria: leaveApprovalRule.criteria, minDays: leaveApprovalRule.minDays, maxDays: leaveApprovalRule.maxDays,
      templateId: leaveApprovalRule.templateId,
    })
    .from(leaveApprovalRule)
    .where(and(
      isNull(leaveApprovalRule.supersededAt),
      p.leaveTypeId ? eq(leaveApprovalRule.leaveTypeId, p.leaveTypeId) : undefined,
      p.companyId ? sql`${leaveApprovalRule.companyIds} @> ${uuidArrayParam([p.companyId])}` : undefined,
    ))
    .orderBy(asc(leaveApprovalRule.leaveTypeId), asc(leaveApprovalRule.priority));
  return rows.map((r) => ({ ...r, companyIds: [...r.companyIds].sort(), criteria: (r.criteria ?? {}) as LeaveRuleCriteria }));
}

type TemplateFacts = { levels: Map<string, ApprovalLevel[]>; ccKey: Map<string, string>; tenantDefaultId: string | null };
async function readActiveTemplatesTx(tx: Tx): Promise<TemplateFacts> {
  const rows = await tx.select({ id: leaveApprovalTemplate.id, levels: leaveApprovalTemplate.levels, cc: leaveApprovalTemplate.cc,
    isTenantDefault: leaveApprovalTemplate.isTenantDefault }).from(leaveApprovalTemplate).where(eq(leaveApprovalTemplate.active, true));
  const levels = new Map<string, ApprovalLevel[]>(), ccKey = new Map<string, string>();
  let tenantDefaultId: string | null = null;
  for (const t of rows) {
    levels.set(t.id, sanitizeApprovalLevels(t.levels));
    ccKey.set(t.id, JSON.stringify(storedLeaveCcSources(t.cc)));
    if (t.isTenantDefault) tenantDefaultId = t.id;
  }
  return { levels, ccKey, tenantDefaultId };
}

// ──────────────────────────── matching ────────────────────────────

/** Grade group → its member grades, for the groups the rules name (one read). */
async function gradesOfGroupsTx(tx: Tx, rules: readonly Pick<LeaveRuleDraft, 'criteria'>[]): Promise<Map<string, string[]>> {
  const ids = [...new Set(rules.flatMap((r) => leaveRuleGroups(r.criteria).flatMap((g) => g.gradeGroupIds ?? [])))];
  const out = new Map<string, string[]>(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const rows = await tx.select({ groupId: gradeGroupMember.gradeGroupId, gradeId: gradeGroupMember.gradeId })
    .from(gradeGroupMember).where(anyUuid(gradeGroupMember.gradeGroupId, ids));
  for (const r of rows) out.get(r.groupId)?.push(r.gradeId);
  return out;
}

/** One group as an org-criteria resolution, or null when the group can match nobody (an empty grade intersection, or
 *  named employees outside the restriction). Employee ids are an intersected restriction, exactly as in Attendance. */
function groupResolution(group: LeaveRuleCriteriaGroup, companyIds: readonly string[], grades: Map<string, string[]>,
  asOf: string, employmentIds?: readonly string[]): OrgCriteriaResolution | null {
  const { employeeIds = [], gradeGroupIds = [], groups: _groups, ...rest } = group as LeaveRuleCriteriaGroup & { groups?: unknown };
  const criteria = { ...rest, companyIds: [...companyIds] } as OrgCriteria;
  if (gradeGroupIds.length) {
    let gradeIds = [...new Set(gradeGroupIds.flatMap((id) => grades.get(id) ?? []))];
    if (criteria.gradeIds?.length) gradeIds = gradeIds.filter((id) => criteria.gradeIds!.includes(id));
    if (!gradeIds.length) return null;
    criteria.gradeIds = gradeIds;
  }
  let restricted: string[] | undefined = employmentIds?.length ? [...employmentIds] : undefined;
  if (employeeIds.length) restricted = restricted ? restricted.filter((id) => employeeIds.includes(id)) : [...employeeIds];
  // An empty restriction means "no restriction" to org-criteria, so a group that can reach nobody is not resolved at all.
  if (restricted && !restricted.length) return null;
  return { criteria, asOf, employmentIds: restricted };
}

/**
 * Which employments each rule reaches, in ONE statement over all the rules' groups. With `employmentIds` the
 * question is narrowed to those employments (submission passes the one requester).
 */
export async function leaveRuleTargetsTx(tx: Tx, rules: readonly Pick<LeaveApprovalRuleRow, 'lineageId' | 'companyIds' | 'criteria'>[],
  p: { asOf: string; employmentIds?: readonly string[] }): Promise<Map<string, Set<string>>> {
  const grades = await gradesOfGroupsTx(tx, rules);
  const asked: { lineageId: string; resolution: OrgCriteriaResolution }[] = [];
  for (const rule of rules)
    for (const group of leaveRuleGroups(rule.criteria)) {
      const resolution = groupResolution(group, rule.companyIds, grades, p.asOf, p.employmentIds);
      if (resolution) asked.push({ lineageId: rule.lineageId, resolution });
    }
  const out = new Map<string, Set<string>>(rules.map((r) => [r.lineageId, new Set<string>()]));
  if (!asked.length) return out;
  const targets = await resolveOrgCriteriaTargetsBatch(tx, asked.map((a) => a.resolution));
  asked.forEach((a, i) => { for (const id of targets[i]) out.get(a.lineageId)!.add(id); });
  return out;
}

/** The first rule (lowest priority) of `rules` that covers the company, reaches the employment and fits the days. */
export function firstFittingLeaveRule<R extends Pick<LeaveApprovalRuleRow, 'lineageId' | 'priority' | 'companyIds' | 'minDays' | 'maxDays'>>(
  rules: readonly R[], reached: Map<string, Set<string>>, subject: { employmentId: string; companyId: string }, days: number | null): R | null {
  for (const rule of [...rules].sort((a, b) => a.priority - b.priority)) {
    if (!rule.companyIds.includes(subject.companyId)) continue;
    if (!reached.get(rule.lineageId)?.has(subject.employmentId)) continue;
    if (!leaveRuleFitsDays(rule, days)) continue;
    return rule;
  }
  return null;
}

/** The day the requester's criteria are read at: today, clamped into their employment (a leaver's last day, a future
 *  joiner's first), so a request for someone not employed today still finds the rule of their own assignment. */
function subjectAsOf(today: string, hiredOn: string | null, terminatedOn: string | null): string {
  if (hiredOn && hiredOn > today) return hiredOn;
  if (terminatedOn && terminatedOn < today) return terminatedOn;
  return today;
}

export type LeaveRuleDecision = ApprovalDecision & { rule: { lineageId: string; priority: number } | null };

/**
 * THE RESOLVER after cutover: which template a request of this employment, leave type and day count follows. Three
 * reads (the requester's dates, the leave type's rules for the company, the active templates) and one matching
 * statement. Null when the cutover has not happened (the caller then uses leave_approval_policy as before).
 */
export async function resolveLeaveRuleDecisionTx(tx: Tx, p: { employmentId: string; companyId: string; leaveTypeId: string; days: number | null }): Promise<LeaveRuleDecision | null> {
  if (!(await leaveApprovalRulesActiveTx(tx))) return null;
  const [subject] = await tx.select({ hiredOn: employment.hiredOn, terminatedOn: employment.terminatedOn })
    .from(employment).where(eq(employment.id, p.employmentId)).limit(1);
  const rules = await readCurrentLeaveRulesTx(tx, { leaveTypeId: p.leaveTypeId, companyId: p.companyId });
  const templates = await readActiveTemplatesTx(tx);
  const asOf = subjectAsOf(todayInKualaLumpur(), subject?.hiredOn ?? null, subject?.terminatedOn ?? null);
  const reached = rules.length ? await leaveRuleTargetsTx(tx, rules, { asOf, employmentIds: [p.employmentId] }) : new Map<string, Set<string>>();
  const rule = firstFittingLeaveRule(rules, reached, p, p.days);
  return decisionFor(rule, templates);
}

function decisionFor(rule: Pick<LeaveApprovalRuleRow, 'lineageId' | 'priority' | 'templateId'> | null, templates: TemplateFacts): LeaveRuleDecision {
  if (rule) {
    const levels = templates.levels.get(rule.templateId) ?? [];
    if (levels.length) return { ...approvalDecisionOf(levels, rule.lineageId, 'rule', rule.templateId), rule: { lineageId: rule.lineageId, priority: rule.priority } };
  }
  const fallbackLevels = templates.tenantDefaultId ? templates.levels.get(templates.tenantDefaultId) ?? [] : [];
  if (fallbackLevels.length) return { ...approvalDecisionOf(fallbackLevels, null, 'tenant-default', templates.tenantDefaultId), rule: null };
  return { ...approvalDecisionOf(LEAVE_APPROVAL_FALLBACK_CHAIN, null, 'fallback', null), rule: null };
}

// ──────────────────────────── the tab 5 read ────────────────────────────

export type LeaveTypeRulesView = {
  active: boolean;
  /** The companies whose staff the administrator may view: a row shows as editable only when all its companies are
   *  among them. Display only; row security decides the save. */
  adminCompanyIds: string[];
  rulesByLeaveType: Map<string, LeaveApprovalRuleRow[]>;
  cutover: { convertedAt: string; report: unknown } | null;
};

/** Everything tab 5 shows for every leave type, in four reads whatever the number of leave types. */
export async function loadLeaveTypeRulesView(ctx: SessionContext): Promise<LeaveTypeRulesView> {
  return withTenant(ctx, async (tx) => {
    const [cut] = await tx.select({ convertedAt: leaveApprovalRuleCutover.convertedAt, report: leaveApprovalRuleCutover.report })
      .from(leaveApprovalRuleCutover).where(sql`${leaveApprovalRuleCutover.tenantId} = app.current_tenant_id()`).limit(1);
    // Display only (which rows show as locked): the companies whose staff the administrator may view, read once per
    // statement by the Workforce set reader (owner decision 14 Dec 2026, option A). Row security decides every write.
    const [admin] = await tx.execute<{ ids: string[] | null }>(sql`select ${WORKFORCE_VIEW_COMPANIES} as ids`);
    const rows = cut ? await readCurrentLeaveRulesTx(tx) : [];
    const rulesByLeaveType = new Map<string, LeaveApprovalRuleRow[]>();
    for (const r of rows) rulesByLeaveType.set(r.leaveTypeId, [...(rulesByLeaveType.get(r.leaveTypeId) ?? []), r]);
    return {
      active: !!cut,
      adminCompanyIds: [...(admin?.ids ?? [])].sort(),
      rulesByLeaveType,
      cutover: cut ? { convertedAt: new Date(cut.convertedAt).toISOString(), report: cut.report } : null,
    };
  }, { readOnlySnapshot: true });
}

/** Per template: how many current rules use it and on which leave types (the template list's "Used by"). */
export async function leaveRuleTemplateUsageTx(tx: Tx): Promise<Map<string, { rules: number; leaveTypeIds: string[] }>> {
  const rows = await tx.select({ templateId: leaveApprovalRule.templateId, leaveTypeId: leaveApprovalRule.leaveTypeId,
    n: sql<number>`count(*)::int` }).from(leaveApprovalRule).where(isNull(leaveApprovalRule.supersededAt))
    .groupBy(leaveApprovalRule.templateId, leaveApprovalRule.leaveTypeId);
  const out = new Map<string, { rules: number; leaveTypeIds: string[] }>();
  for (const r of rows) {
    const hit = out.get(r.templateId) ?? { rules: 0, leaveTypeIds: [] };
    hit.rules += r.n; hit.leaveTypeIds.push(r.leaveTypeId);
    out.set(r.templateId, hit);
  }
  return out;
}

/** The Approval chains page's question: has the conversion happened, and which templates do the current rules use. */
export async function loadLeaveRuleTemplateUsage(ctx: SessionContext): Promise<{ active: boolean; byTemplate: Map<string, { rules: number; leaveTypeIds: string[] }> }> {
  return withTenant(ctx, async (tx) => {
    const active = await leaveApprovalRulesActiveTx(tx);
    return { active, byTemplate: active ? await leaveRuleTemplateUsageTx(tx) : new Map() };
  }, { readOnlySnapshot: true });
}

// ──────────────────────────── save ────────────────────────────

/** The SQLSTATE of a database error, through the driver's cause chain (drizzle wraps the postgres error). */
function sqlStateOf(error: unknown): string | null {
  for (let depth = 0, value = error; depth < 8 && value && typeof value === 'object'; depth++) {
    const code = (value as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    value = (value as { cause?: unknown }).cause;
  }
  return null;
}
/** Row security is the one owner of the company scope of a rule write (8990: insert and supersede need every company of
 *  the row in the administrator's companies). Its refusal, a WITH CHECK violation, is the editor's 'scope' refusal. */
async function underRuleRowSecurity<T>(work: () => Promise<T>, message: string): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (sqlStateOf(error) === '42501') throw new LeaveRuleError('scope', message);
    throw error;
  }
}

/** Check every id a list names against the database under the administrator's own row security, in one read per
 *  kind: companies of the tenant, active templates, and criteria labels that exist. */
async function assertReferencesTx(tx: Tx, rows: readonly LeaveRuleDraft[]) {
  const companyIds = [...new Set(rows.flatMap((r) => r.companyIds))];
  if (companyIds.length) {
    const found = await tx.select({ id: company.id }).from(company).where(anyUuid(company.id, companyIds));
    if (found.length !== companyIds.length) throw new LeaveRuleError('invalid', 'A company is missing or outside your access.');
  }
  const templateIds = [...new Set(rows.map((r) => r.templateId))];
  const templates = await tx.select({ id: leaveApprovalTemplate.id, active: leaveApprovalTemplate.active, levels: leaveApprovalTemplate.levels })
    .from(leaveApprovalTemplate).where(anyUuid(leaveApprovalTemplate.id, templateIds));
  const ok = new Map(templates.map((t) => [t.id, t.active && sanitizeApprovalLevels(t.levels).length > 0]));
  rows.forEach((r, index) => {
    if (!ok.has(r.templateId)) throw new LeaveRuleError('noTemplate', 'Choose an approval workflow template.', index + 1);
    if (!ok.get(r.templateId)) throw new LeaveRuleError('inactiveTemplate', 'The chosen template is inactive. Choose an active template.', index + 1);
  });
  const union = (key: keyof LeaveRuleCriteriaGroup) => [...new Set(rows.flatMap((r) => leaveRuleGroups(r.criteria).flatMap((g) => g[key] ?? [])))];
  const checks: [string, string[]][] = [
    ['department', union('departmentIds')], ['business_unit', union('businessUnitIds')], ['job_grade', union('gradeIds')],
    ['position', union('positionIds')], ['grade_group', union('gradeGroupIds')], ['employment', union('employeeIds')],
  ];
  for (const [table, ids] of checks) {
    if (!ids.length) continue;
    const [row] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(table)} where id = any(${uuidArrayParam(ids)})`);
    if ((row?.n ?? 0) !== ids.length) throw new LeaveRuleError('invalid', 'A condition names something that is missing or outside your access.');
  }
}

export type LeaveRuleBasis = { lineageId: string; version: number }[];

/**
 * Save a leave type's whole rule list (tab 5). The editor sends every rule it shows and the versions it loaded
 * (`basis`); a list changed by someone else since is refused as stale. A company-scoped administrator may add, change
 * and remove only rules all of whose companies are theirs; every other rule must come back unchanged (row security
 * refuses the write anyway). Changed and removed rules are superseded and changed ones re-inserted as the next
 * version, in two statements.
 */
export async function saveLeaveApprovalRules(ctx: SessionContext, p: { leaveTypeId: string; rules: unknown; basis: LeaveRuleBasis; reason?: string | null },
  /** 3ac01b97 — the leave type tab's one Save runs every changed card in ONE transaction; it hands that transaction in. */
  existingTx?: Tx) {
  const leaveTypeId = String(p.leaveTypeId ?? '');
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(leaveTypeId)) throw new LeaveRuleError('invalid', 'Choose a leave type.');
  const drafts = validateLeaveRuleList(p.rules);
  const basis = Array.isArray(p.basis) ? p.basis.map((b) => ({ lineageId: String(b?.lineageId), version: Number(b?.version) })) : [];
  return inTenantTransaction(ctx, existingTx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ctx.tenantId + ':leave-approval-rules:' + leaveTypeId},0))`);
    if (!(await leaveApprovalRulesActiveTx(tx))) throw new LeaveRuleError('notConverted', 'Convert the current assignments before editing rules here.');
    const [type] = await tx.select({ id: leaveType.id }).from(leaveType).where(eq(leaveType.id, leaveTypeId)).limit(1);
    if (!type) throw new LeaveRuleError('invalid', 'The leave type is missing or outside your access.');
    const current = await readCurrentLeaveRulesTx(tx, { leaveTypeId });
    const loaded = new Map(basis.map((b) => [b.lineageId, b.version]));
    if (loaded.size !== current.length || current.some((r) => loaded.get(r.lineageId) !== r.version))
      throw new LeaveRuleError('stale', 'Someone changed these rules. Reload before saving.');
    const byLineage = new Map(current.map((r) => [r.lineageId, r]));
    for (const d of drafts) if (d.lineageId && !byLineage.has(d.lineageId)) throw new LeaveRuleError('stale', 'Someone changed these rules. Reload before saving.');
    await assertReferencesTx(tx, drafts);
    // No scope read here: row security decides (owner decision 14 Dec 2026, option A). A rule of another administrator's
    // companies is invisible to the supersede, so fewer rows change than were asked for; a new version naming such a
    // company fails the insert's WITH CHECK. Either is the 'scope' refusal, and the transaction rolls back.
    const kept = new Set<string>(), supersede: LeaveApprovalRuleRow[] = [], insert: { draft: LeaveRuleDraft; prior: LeaveApprovalRuleRow | null }[] = [];
    drafts.forEach((d) => {
      const prior = d.lineageId ? byLineage.get(d.lineageId)! : null;
      if (prior && sameLeaveRule(prior, d)) { kept.add(prior.lineageId); return; }
      if (prior) { kept.add(prior.lineageId); supersede.push(prior); }
      insert.push({ draft: d, prior });
    });
    for (const r of current) if (!kept.has(r.lineageId)) supersede.push(r);
    if (!supersede.length && !insert.length) return { changed: 0 };
    const scopeMessage = 'You can change only rules whose companies you look after.';
    if (supersede.length) {
      const superseded = await underRuleRowSecurity(() => tx.update(leaveApprovalRule).set({ supersededAt: sql`now()`, supersededBy: ctx.userId ?? null })
        .where(and(anyUuid(leaveApprovalRule.id, supersede.map((r) => r.id)), isNull(leaveApprovalRule.supersededAt)))
        .returning({ id: leaveApprovalRule.id }), scopeMessage);
      // Under the advisory lock and the stale check every listed row is current, so a shortfall is row security's.
      if (superseded.length !== supersede.length) throw new LeaveRuleError('scope', scopeMessage);
    }
    if (insert.length)
      await underRuleRowSecurity(() => tx.insert(leaveApprovalRule).values(insert.map(({ draft, prior }) => ({
        tenantId: ctx.tenantId, lineageId: prior?.lineageId ?? randomUUID(), version: (prior?.version ?? 0) + 1, leaveTypeId,
        companyIds: draft.companyIds, priority: draft.priority, criteria: draft.criteria, minDays: draft.minDays, maxDays: draft.maxDays,
        templateId: draft.templateId, createdBy: ctx.userId ?? null,
      }))), scopeMessage);
    const summary = (r: LeaveRuleDraft) => ({ priority: r.priority, companyIds: r.companyIds, criteria: r.criteria, minDays: r.minDays, maxDays: r.maxDays, templateId: r.templateId });
    const reason = typeof p.reason === 'string' && p.reason.trim() ? p.reason.replace(/\s+/g, ' ').trim().slice(0, 500) : undefined;
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'leave-type', aggregateId: leaveTypeId, eventType: 'leave-approval-rules.saved', actor: actorOf(ctx),
      payload: { leaveTypeId, before: current.map(summary), after: drafts.map(summary), ...(reason ? { reason } : {}) },
    });
    return { changed: supersede.length + insert.length };
  });
}

// ──────────────────────────── conversion (one-off, proven) ────────────────────────────

export type LeaveRuleConversionDifference = { employmentId: string; companyId: string; leaveTypeId: string; days: number; before: string; after: string };
export type LeaveRuleConversionReport = {
  applied: boolean;
  oldRules: number;
  newRules: number;
  /** Rules that can never win today (a rule for everyone of their company sits above them); not carried over. */
  unreachable: number;
  /** Rules whose chain came from their own levels: carried over through a template with the same levels. */
  templatesCreated: { id: string; name: string }[];
  employmentsChecked: number;
  leaveTypesChecked: number;
  dayProbes: number[];
  casesChecked: number;
  differences: number;
  sample: LeaveRuleConversionDifference[];
};

type OldRule = Awaited<ReturnType<typeof readOldRulesTx>>[number];
async function readOldRulesTx(tx: Tx) {
  return tx.select({
    id: leaveApprovalPolicy.id, companyId: leaveApprovalPolicy.companyId, leaveTypeId: leaveApprovalPolicy.leaveTypeId,
    businessUnitId: leaveApprovalPolicy.businessUnitId, departmentId: leaveApprovalPolicy.departmentId, positionId: leaveApprovalPolicy.positionId,
    gradeId: leaveApprovalPolicy.gradeId, gradeGroupId: leaveApprovalPolicy.gradeGroupId, employmentType: leaveApprovalPolicy.employmentType,
    minDays: leaveApprovalPolicy.minDays, maxDays: leaveApprovalPolicy.maxDays, levels: leaveApprovalPolicy.levels,
    templateId: leaveApprovalPolicy.templateId, createdAt: leaveApprovalPolicy.createdAt,
  }).from(leaveApprovalPolicy).where(eq(leaveApprovalPolicy.active, true)).orderBy(asc(leaveApprovalPolicy.createdAt), asc(leaveApprovalPolicy.id));
}

/** The old ranking as a sort key (core/leave-approval-policy.ts decideApproval): more specific first, then the
 *  narrower day range, then the newest, then the lower id. First match in this order IS the old winner. */
function oldSpecificity(r: OldRule): number {
  return [r.leaveTypeId, r.businessUnitId, r.departmentId, r.positionId, r.gradeId, r.gradeGroupId, r.employmentType].filter((v) => v !== null).length
    + (r.minDays !== null || r.maxDays !== null ? 1 : 0);
}
function compareOld(a: OldRule, b: OldRule): number {
  const s = oldSpecificity(b) - oldSpecificity(a);
  if (s) return s;
  const width = (r: OldRule) => (r.maxDays ?? Number.POSITIVE_INFINITY) - (r.minDays ?? Number.NEGATIVE_INFINITY);
  const wa = width(a), wb = width(b);
  if (wa !== wb) return wa < wb ? -1 : 1;
  const t = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  if (t) return t;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
function oldCriteria(r: OldRule): LeaveRuleCriteria {
  const g: LeaveRuleCriteriaGroup = {};
  if (r.businessUnitId) g.businessUnitIds = [r.businessUnitId];
  if (r.departmentId) g.departmentIds = [r.departmentId];
  if (r.positionId) g.positionIds = [r.positionId];
  if (r.gradeId) g.gradeIds = [r.gradeId];
  if (r.gradeGroupId) g.gradeGroupIds = [r.gradeGroupId];
  if (r.employmentType) g.employmentTypes = [r.employmentType];
  return g;
}

class ConversionRolledBack extends Error { constructor(readonly report: LeaveRuleConversionReport) { super('conversion rolled back'); } }

/**
 * Convert the tenant's current assignments (leave_approval_policy) into priority rules, and prove nobody's approver
 * moves. Requires an administrator of every company. In one transaction:
 *  1. per leave type, order each company's matching rules by the old ranking (an "any leave type" rule counts for every
 *     leave type with its own, lower, specificity); drop rules no employee can reach; merge identical rules of several
 *     companies into one line when every company keeps its own order; number the lines 1, 2, 3…;
 *  2. give a rule that carried its own levels a template with the same levels (reusing an identical one);
 *  3. replay every employment active today × every leave type × every day-range probe through the old ranking and
 *     through the new rules (the real matcher, one statement for all rules) and compare the chain and the CC;
 *  4. only with zero differences and `apply`, write the rules, the cutover row (with this report) and an event.
 * Otherwise everything rolls back and the report says what would differ.
 */
class CutoverProbeRolledBack extends Error {}

export async function convertLeaveApprovalRules(ctx: SessionContext, p: { apply: boolean }): Promise<LeaveRuleConversionReport> {
  try {
    return await withTenant(ctx, async (tx) => {
      await tx.execute(sql`select app.access_configuration_write_lock()`);
      await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
      if (await leaveApprovalRulesActiveTx(tx)) throw new LeaveRuleError('invalid', 'The assignments were already converted.');
      const companies = await tx.select({ id: company.id }).from(company);
      // Who may convert is row security's answer (8990's cutover insert needs an administrator of every company). Ask it
      // before the replay, in a savepoint that is always rolled back, so a dry run is refused exactly as the real one is.
      const scopeMessage = 'Only an HR administrator of every company can convert the assignments.';
      if (!companies.length) throw new LeaveRuleError('scope', scopeMessage);
      await underRuleRowSecurity(() => tx.transaction(async (probe) => {
        await probe.insert(leaveApprovalRuleCutover).values({ tenantId: ctx.tenantId, convertedBy: ctx.userId ?? null, report: {} });
        throw new CutoverProbeRolledBack();
      }).catch((error: unknown) => { if (!(error instanceof CutoverProbeRolledBack)) throw error; }), scopeMessage);
      const report = await buildAndProveTx(tx, ctx, companies.map((c) => c.id));
      if (!p.apply || report.differences > 0) throw new ConversionRolledBack(report);
      // leave_approval_policy becomes history: its rows stop counting as assignments (template guards, old screens).
      await tx.update(leaveApprovalPolicy).set({ active: false, updatedAt: sql`now()` }).where(eq(leaveApprovalPolicy.active, true));
      await tx.insert(leaveApprovalRuleCutover).values({ tenantId: ctx.tenantId, convertedBy: ctx.userId ?? null,
        report: { ...report, applied: true, sample: report.sample.slice(0, 20) } });
      await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'tenant', aggregateId: ctx.tenantId, eventType: 'leave-approval-rules.converted',
        actor: actorOf(ctx), payload: { oldRules: report.oldRules, newRules: report.newRules, unreachable: report.unreachable,
          casesChecked: report.casesChecked, employmentsChecked: report.employmentsChecked } });
      return { ...report, applied: true };
    });
  } catch (error) {
    if (error instanceof ConversionRolledBack) return error.report;
    throw error;
  }
}

type NewLine = { lineageId: string; leaveTypeId: string; companyIds: string[]; priority: number; criteria: LeaveRuleCriteria;
  minDays: number | null; maxDays: number | null; templateId: string };

async function buildAndProveTx(tx: Tx, ctx: SessionContext, companyIds: string[]): Promise<LeaveRuleConversionReport> {
  const old = await readOldRulesTx(tx);
  const types = await tx.select({ id: leaveType.id }).from(leaveType).where(isNull(leaveType.archivedAt)).orderBy(asc(leaveType.id));
  const templates = await readActiveTemplatesTx(tx);
  const templatesCreated: { id: string; name: string }[] = [];

  // Each old rule's effective template: its own (when active and non-empty), a template for its own levels, or —
  // when its template is inactive or empty, which the old ranking answers with the organisation default — the default
  // (or the built-in chain's template).
  const templateFor = new Map<string, string>();
  const ensureLevelsTemplate = async (levels: ApprovalLevel[]): Promise<string> => {
    const want = levels.map(levelKey).join('|');
    for (const [id, lv] of templates.levels) if (lv.map(levelKey).join('|') === want && templates.ccKey.get(id) === '[]') return id;
    const taken = new Set((await tx.select({ name: leaveApprovalTemplate.name }).from(leaveApprovalTemplate).where(eq(leaveApprovalTemplate.active, true))).map((t) => t.name.toLowerCase()));
    const base = levels.map((l) => l.kind.replace(/_/g, ' ')).join(' → ');
    let name = base; for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})`;
    const [row] = await tx.insert(leaveApprovalTemplate).values({ tenantId: ctx.tenantId, name, description: 'Created when the leave approval assignments moved to the leave types (d2736b4c).', levels })
      .returning({ id: leaveApprovalTemplate.id });
    templates.levels.set(row.id, levels); templates.ccKey.set(row.id, '[]'); templatesCreated.push({ id: row.id, name });
    return row.id;
  };
  for (const r of old) {
    const own = r.templateId ? templates.levels.get(r.templateId) ?? [] : sanitizeApprovalLevels(r.levels);
    if (r.templateId && own.length) { templateFor.set(r.id, r.templateId); continue; }
    if (!r.templateId && own.length) { templateFor.set(r.id, await ensureLevelsTemplate(own)); continue; }
    templateFor.set(r.id, templates.tenantDefaultId ?? await ensureLevelsTemplate([...LEAVE_APPROVAL_FALLBACK_CHAIN]));
  }

  // Build the lines per leave type.
  let unreachable = 0;
  const lines: NewLine[] = [];
  for (const type of types) {
    const perCompany = new Map<string, OldRule[]>();
    for (const r of old) {
      if (r.leaveTypeId !== null && r.leaveTypeId !== type.id) continue;
      perCompany.set(r.companyId, [...(perCompany.get(r.companyId) ?? []), r]);
    }
    // Each company's reachable rules, in the old order.
    const ordered = new Map<string, OldRule[]>();
    for (const [companyId, rules] of perCompany) {
      const out: OldRule[] = [];
      for (const r of [...rules].sort(compareOld)) {
        out.push(r);
        if (leaveRuleIsUnconditioned({ criteria: oldCriteria(r), minDays: r.minDays, maxDays: r.maxDays })) break;
      }
      unreachable += rules.length - out.length;
      ordered.set(companyId, out);
    }
    // Merge identical rules across companies, then order the merged lines so that every company's own order holds
    // (a topological order of "comes before" across companies). If no such order exists, do not merge this type.
    const keyOf = (r: OldRule) => JSON.stringify([canonicalCriteria(oldCriteria(r)), r.minDays, r.maxDays, templateFor.get(r.id)]);
    const tryOrder = (merge: boolean): { key: string; companies: string[]; rule: OldRule }[] | null => {
      const nodes = new Map<string, { key: string; companies: string[]; rule: OldRule; best: OldRule }>();
      const node = (companyId: string, r: OldRule) => (merge ? keyOf(r) : `${companyId}|${r.id}`);
      const edges = new Map<string, Set<string>>(), indeg = new Map<string, number>();
      for (const [companyId, rules] of ordered) rules.forEach((r, i) => {
        const k = node(companyId, r);
        const hit = nodes.get(k);
        if (hit) { hit.companies.push(companyId); if (compareOld(r, hit.best) < 0) hit.best = r; }
        else { nodes.set(k, { key: k, companies: [companyId], rule: r, best: r }); edges.set(k, new Set()); indeg.set(k, 0); }
        if (i > 0) {
          const prev = node(companyId, rules[i - 1]);
          if (!edges.get(prev)!.has(k)) { edges.get(prev)!.add(k); indeg.set(k, (indeg.get(k) ?? 0) + 1); }
        }
      });
      const out: { key: string; companies: string[]; rule: OldRule }[] = [];
      const ready = [...nodes.values()].filter((n) => indeg.get(n.key) === 0);
      while (ready.length) {
        ready.sort((a, b) => compareOld(a.best, b.best));
        const n = ready.shift()!;
        out.push(n);
        for (const k of edges.get(n.key)!) { indeg.set(k, indeg.get(k)! - 1); if (indeg.get(k) === 0) ready.push(nodes.get(k)!); }
      }
      return out.length === nodes.size ? out : null;
    };
    const order = tryOrder(true) ?? tryOrder(false)!;
    if (order.length > 9999) throw new LeaveRuleError('tooMany', 'A leave type has more than 9999 assignments.');
    order.forEach((n, i) => lines.push({ lineageId: randomUUID(), leaveTypeId: type.id, companyIds: [...new Set(n.companies)].sort(),
      priority: i + 1, criteria: oldCriteria(n.rule), minDays: n.rule.minDays, maxDays: n.rule.maxDays, templateId: templateFor.get(n.rule.id)! }));
  }

  // The replay. Subjects: every employment active today, with the attributes the old ranking reads (exactly
  // core/leave.ts readApprovalSubjectTx) — and the new rules matched through org-criteria as at today.
  const today = todayInKualaLumpur();
  const subjects = await tx.select({
    employmentId: employment.id, companyId: employment.companyId, gradeId: employment.gradeId,
    departmentId: assignment.departmentId, positionId: assignment.positionId, employmentType: assignment.employmentType,
    businessUnitId: department.businessUnitId, gradeGroupId: gradeGroupMember.gradeGroupId,
  }).from(employment)
    .leftJoin(assignment, and(eq(assignment.employmentId, employment.id), isNull(assignment.validTo), isNull(assignment.supersededAt)))
    .leftJoin(department, eq(department.id, assignment.departmentId))
    .leftJoin(gradeGroupMember, and(eq(gradeGroupMember.tenantId, employment.tenantId), eq(gradeGroupMember.gradeId, employment.gradeId)))
    .where(and(anyUuid(employment.companyId, companyIds), sql`${employment.hiredOn} <= ${today}`,
      sql`(${employment.terminatedOn} is null or ${employment.terminatedOn} >= ${today})`));
  const reached = await leaveRuleTargetsTx(tx, lines, { asOf: today });
  const oldSet = await loadApprovalRuleSet(tx);
  const probes = await approvalDayProbes(tx);
  const oldById = new Map(old.map((r) => [r.id, r]));
  const ccOld = (d: ApprovalDecision): string => {
    // The old CC: the winning rule's template's, the default's, or none — as core/leave.ts readDecisionCcSourcesTx.
    if (d.source === 'rule') { const r = d.ruleId ? oldById.get(d.ruleId) : undefined; return r?.templateId ? templates.ccKey.get(r.templateId) ?? '[]' : '[]'; }
    if (d.source === 'tenant-default' && templates.tenantDefaultId) return templates.ccKey.get(templates.tenantDefaultId) ?? '[]';
    return '[]';
  };
  const chainKey = (levels: readonly ApprovalLevel[], cc: string) => `${levels.map(levelKey).join(' → ')} | cc ${cc}`;
  // Employments with the same old attributes and the same set of reached lines route identically: evaluate each such
  // signature once (the employment count only multiplies the cases counted).
  const signatures = new Map<string, { s: (typeof subjects)[number]; attrs: ApprovalMatchAttrs; count: number }>();
  const linesByType = new Map<string, NewLine[]>();
  for (const l of lines) linesByType.set(l.leaveTypeId, [...(linesByType.get(l.leaveTypeId) ?? []), l]);
  for (const s of subjects) {
    const attrs: ApprovalMatchAttrs = { businessUnitId: s.businessUnitId, departmentId: s.departmentId, positionId: s.positionId,
      gradeId: s.gradeId, gradeGroupId: s.gradeGroupId, employmentType: s.employmentType };
    const hits = lines.filter((l) => reached.get(l.lineageId)?.has(s.employmentId)).map((l) => l.lineageId).sort().join(',');
    const key = `${routingTupleKey(s.companyId, attrs)}#${hits}`;
    const hit = signatures.get(key);
    if (hit) hit.count++; else signatures.set(key, { s, attrs, count: 1 });
  }
  const sample: LeaveRuleConversionDifference[] = [];
  let differences = 0, cases = 0;
  for (const { s, attrs, count } of signatures.values()) {
    for (const type of types) {
      for (const days of probes) {
        cases += count;
        const before = decideApproval(oldSet, s.companyId, type.id, { ...attrs, days });
        const rule = firstFittingLeaveRule(linesByType.get(type.id) ?? [], reached, s, days);
        const after = decisionFor(rule, templates);
        const was = chainKey(before.resolvedLevels, ccOld(before));
        const now = chainKey(after.resolvedLevels, after.templateId ? templates.ccKey.get(after.templateId) ?? '[]' : '[]');
        if (was !== now) {
          differences += count;
          if (sample.length < 50) sample.push({ employmentId: s.employmentId, companyId: s.companyId, leaveTypeId: type.id, days, before: was, after: now });
        }
      }
    }
  }
  if (lines.length) await tx.insert(leaveApprovalRule).values(lines.map((l) => ({ tenantId: ctx.tenantId, lineageId: l.lineageId, version: 1,
    leaveTypeId: l.leaveTypeId, companyIds: l.companyIds, priority: l.priority, criteria: l.criteria, minDays: l.minDays, maxDays: l.maxDays,
    templateId: l.templateId, createdBy: ctx.userId ?? null })));
  return { applied: false, oldRules: old.length, newRules: lines.length, unreachable, templatesCreated, employmentsChecked: subjects.length,
    leaveTypesChecked: types.length, dayProbes: probes, casesChecked: cases, differences, sample };
}

/** Whether a template is used by a current priority rule (template Make inactive / Delete guards). */
export async function templateUsedByLeaveRulesTx(tx: Tx, templateId: string): Promise<boolean> {
  const rows = await tx.select({ id: leaveApprovalRule.id }).from(leaveApprovalRule)
    .where(and(eq(leaveApprovalRule.templateId, templateId), isNull(leaveApprovalRule.supersededAt))).limit(1);
  return rows.length > 0;
}


// ──────────────────────────── employee search (criteria "Employees" and "Test an employee") ────────────────────────────

export const LEAVE_RULE_EMPLOYEE_PAGE = 50;
export type LeaveRuleEmployee = { id: string; name: string; employeeCode: string | null; company: string; terminatedOn: string | null };

/** Employees of the administrator's chosen companies by name or Employee ID, 50 a page in (name, id) order — the same
 *  search as the Attendance workflow's criteria picker, over the companies the administrator looks after. */
export async function searchLeaveRuleEmployees(ctx: SessionContext, input: { companyIds: string[]; query: string; after?: { name: string; id: string } | null }) {
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const companyIds = Array.isArray(input?.companyIds) ? [...new Set(input.companyIds)] : [];
  if (!companyIds.length || companyIds.length > 5000 || companyIds.some((id) => typeof id !== 'string' || !uuid.test(id)) ||
    typeof input.query !== 'string' || input.query.length > 100) throw new LeaveRuleError('invalid', 'Choose valid companies and search text.');
  const after = input.after ?? null;
  if (after !== null && (typeof after !== 'object' || typeof after.name !== 'string' || after.name.length > 500 || typeof after.id !== 'string' || !uuid.test(after.id)))
    throw new LeaveRuleError('invalid', 'Choose valid companies and search text.');
  const query = input.query.trim();
  const pattern = '%' + query.replace(/[\\%_]/g, '\\$&') + '%';
  return withTenant(ctx, async (tx) => {
    const rows = Array.from(await tx.execute<LeaveRuleEmployee>(sql`select e.id, p.full_name as name, e.employee_code as "employeeCode",
       co.legal_name as company, e.terminated_on as "terminatedOn"
     from employment e join person p on p.id = e.person_id join company co on co.id = e.company_id
     where e.company_id = any(${uuidArrayParam(companyIds)}) and e.company_id = any((select ${WORKFORCE_VIEW_COMPANIES})::uuid[])
      ${query ? sql`and (p.full_name ilike ${pattern} or e.employee_code ilike ${pattern})` : sql``}
      ${after ? sql`and (p.full_name, e.id) > (${after.name}::text, ${after.id}::uuid)` : sql``}
     order by p.full_name, e.id limit ${LEAVE_RULE_EMPLOYEE_PAGE + 1}`));
    return { rows: rows.slice(0, LEAVE_RULE_EMPLOYEE_PAGE), more: rows.length > LEAVE_RULE_EMPLOYEE_PAGE };
  }, { readOnlySnapshot: true });
}

/** Labels of the employees the rules already name (one read), for the criteria summaries. */
export async function leaveRuleEmployeeLabels(ctx: SessionContext, ids: readonly string[]): Promise<LeaveRuleEmployee[]> {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  return withTenant(ctx, async (tx) => Array.from(await tx.execute<LeaveRuleEmployee>(sql`select e.id, p.full_name as name,
     e.employee_code as "employeeCode", co.legal_name as company, e.terminated_on as "terminatedOn"
    from employment e join person p on p.id = e.person_id join company co on co.id = e.company_id
    where e.id = any(${uuidArrayParam(unique)}) order by p.full_name, e.id`)), { readOnlySnapshot: true });
}

// ──────────────────────────── the criteria option lists ────────────────────────────

export type LeaveRuleOption = { id: string; name: string };
export type LeaveRuleCatalogue = {
  companies: LeaveRuleOption[];
  departments: LeaveRuleOption[];
  businessUnits: LeaveRuleOption[];
  grades: LeaveRuleOption[];
  gradeGroups: LeaveRuleOption[];
  positions: LeaveRuleOption[];
  divisions: LeaveRuleOption[];
  /** Attendance's "More conditions" fields, keyed as the criteria store them (orgDivision, orgBranch, …). */
  profileFields: Record<string, LeaveRuleOption[]>;
};

/** The option lists of the "Who it applies to" picker: the same lists, from the same owners, as the Attendance
 *  workflow form (core/attendance-workflow.ts attendanceWorkflowCatalogueTx — the attendance pack's implementation,
 *  which Leave may not import), plus grade groups. The companies are the tenant's; labels are those any of the
 *  companies whose staff the administrator may view may use. Eight reads whatever the number of leave types. */
export async function leaveRuleCatalogue(ctx: SessionContext): Promise<LeaveRuleCatalogue> {
  return withTenant(ctx, async (tx) => {
    const companies = await tx.select({ id: company.id, name: company.legalName }).from(company).orderBy(asc(company.legalName), asc(company.id));
    const [admin] = await tx.execute<{ ids: string[] | null }>(sql`select ${WORKFORCE_VIEW_COMPANIES} as ids`);
    // An administrator whose Workforce view is denied gets no labels, as the employee search gives no staff.
    const ids = admin?.ids ?? [];
    const departments = await tx.select({ id: department.id, name: department.name }).from(department)
      .where(and(isNull(department.archivedAt), visibleLabelIdsCondition(department, 'department', ids))).orderBy(asc(department.name));
    const businessUnits = await tx.select({ id: businessUnit.id, name: businessUnit.name }).from(businessUnit)
      .where(and(isNull(businessUnit.archivedAt), visibleLabelIdsCondition(businessUnit, 'business_unit', ids))).orderBy(asc(businessUnit.name));
    const grades = await tx.select({ id: jobGrade.id, name: jobGrade.name }).from(jobGrade).where(isNull(jobGrade.archivedAt)).orderBy(asc(jobGrade.rank), asc(jobGrade.name));
    const gradeGroups = await tx.select({ id: gradeGroup.id, name: gradeGroup.name }).from(gradeGroup).where(isNull(gradeGroup.archivedAt)).orderBy(asc(gradeGroup.name), asc(gradeGroup.id));
    const positions = await tx.select({ id: position.id, name: position.title }).from(position)
      .where(and(isNull(position.archivedAt), visibleLabelIdsCondition(position, 'position', ids))).orderBy(asc(position.title), asc(position.id));
    const options = await tx.select({ category: profileOption.category, id: profileOption.value, name: profileOption.label }).from(profileOption)
      .where(and(inArray(profileOption.category, [...EMPLOYMENT_PROFILE_CATEGORIES]), eq(profileOption.isActive, true)))
      .orderBy(asc(profileOption.sortOrder), asc(profileOption.label), asc(profileOption.id));
    const profileFields: Record<string, LeaveRuleOption[]> = {};
    for (const option of options) {
      const category = EMPLOYMENT_PROFILE_CATEGORIES.find((value) => value === option.category);
      const field = category ? CATEGORY_EMPLOYMENT_COLUMN[category]?.[0] : undefined;
      if (field) (profileFields[field] ??= []).push({ id: option.id, name: option.name });
    }
    return { companies, departments, businessUnits, grades, gradeGroups, positions, divisions: profileFields.orgDivision ?? [], profileFields };
  }, { readOnlySnapshot: true });
}
