/**
 * 86f2a191 — SETTINGS > LEAVE > APPROVAL WORKFLOW as one ordered list: what its pages read, and the only writer of a workflow in an
 * account whose list decides (leave_approval_workflow_order, migration 11060). Which workflow an application follows is
 * core/leave-workflow-order.ts; the values "Who it applies to" may hold are core/leave-workflow-values.ts.
 *
 * WHO MAY WRITE (D6). An administrator of some companies adds, edits, archives, restores, deletes and moves only the workflows whose
 * companies are all theirs; "All companies" belongs to an administrator of every company. The service says so in words before
 * anything is written, and row security refuses the same writes when a post goes round it (0 rows, or 42501).
 *
 * EVERY WRITE takes the access configuration lock, then the leave configuration lock, and reads again under them, so two
 * administrators who save together are answered one after the other. The version is the order's: it moves when a workflow comes in or
 * goes out, or changes place. Save Order posts the version it read and is refused as 'stale' after any of these. Editing a workflow
 * leaves it alone.
 *
 * A PENDING APPLICATION KEEPS ITS APPROVERS. Nothing here touches a request.
 *
 * READS ARE SETS: a fixed number of statements, whatever the number of workflows, companies or employees.
 */
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { leaveApprovalTemplate, leaveApprovalTemplateCompany, leaveApprovalWorkflowOrder, leaveType } from '../db/schema';
import { uuidArrayParam } from '../db/sql-arrays';
import { pgErrorDetail } from '../lib/db-error';
import { foldEmployeeCode } from '../lib/employee-search';
import { todayInKualaLumpur } from '../lib/hr-date';
import { storedLeaveCcSources, type LeaveCcSource } from '../lib/leave-approval-cc';
import { sanitizeApprovalLevels, type ApprovalLevel } from '../lib/leave-approval-kinds';
import {
  LEAVE_WORKFLOW_COMPANY_LIMIT,
  LEAVE_WORKFLOW_EMPLOYEE_SEARCH_LIMIT,
  LeaveWorkflowError,
  cleanLeaveWorkflowCode,
  cleanLeaveWorkflowEligibility,
  foreignValuesToRemove,
  isLeaveWorkflowId,
  leaveWorkflowEmployeeSearch,
  leaveWorkflowNamesCompany,
  nextLeaveWorkflowCode,
  planLeaveWorkflowOrder,
  unreachedLeaveWorkflows,
  type LeaveWorkflowEligibility,
} from '../lib/leave-workflow-order';
import { lockLeaveDependencyConfigurationWaitTx } from './leave-dependency-lock';
import { assertAdminDelete } from './admin-delete-guard';
import { READABLE_EMPLOYMENTS, activeOn, foldedCode } from './employee-selection';
import {
  LEAVE_WORKFLOW_CHOSEN_BY,
  assertCcEmployeesVisibleTx,
  cleanTemplate,
  isUniqueViolation,
  listApprovalTemplatesTx,
  readApprovalTemplateTx,
  refuseAddedOlderSources,
  type ApprovalTemplate,
  type ApprovalTemplateInput,
} from './leave-approval-template-fields';
import { assertLeaveWorkflowNotChosenTx, leaveTypeRecordsOtherTypes, type ChoosingLeaveType } from './leave-type-workflow';
import {
  LEAVE_WORKFLOW_COMPANY_IDS,
  LEAVE_WORKFLOW_ORDER_BY,
  LEAVE_WORKFLOW_USED,
  leaveWorkflowReachPredicate,
  leaveWorkflowsCoveringTx,
  orderedLeaveWorkflowDecision,
  placedLeaveEmployees,
  readOrderedLeaveWorkflowsTx,
} from './leave-workflow-order';
import { foreignLeaveWorkflowValuesTx, readLeaveWorkflowValueLabelsTx, type LeaveWorkflowValue } from './leave-workflow-values';
import { ADMINISTERED_COMPANIES } from './replacement-credit-scope';

// ──────────────────────────── who is asking ────────────────────────────

export type LeaveWorkflowCompany = { id: string; name: string };
type Scope = {
  /** The order's version, or null in an account that has no ordered list. */
  version: number | null;
  /** Nothing of the old kind either: no workflow, assignment or rule, so the first workflow starts the list. */
  fresh: boolean;
  /** The companies this administrator looks after, by name. */
  companies: LeaveWorkflowCompany[];
  everyCompany: boolean;
};

const IS_FRESH = sql<boolean>`not exists (select 1 from public.leave_approval_template t where t.tenant_id = app.current_tenant_id())
  and not exists (select 1 from public.leave_approval_policy p where p.tenant_id = app.current_tenant_id() and p.active)
  and not exists (select 1 from public.leave_approval_rule r where r.tenant_id = app.current_tenant_id() and r.superseded_at is null)`;

async function readScopeTx(tx: Tx): Promise<Scope> {
  const [row] = await tx.execute<{ version: number | null; fresh: boolean; companies: LeaveWorkflowCompany[]; total: number }>(sql`select
    (select o.version from public.leave_approval_workflow_order o where o.tenant_id = app.current_tenant_id()) as version,
    (${IS_FRESH}) as fresh,
    (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name) order by c.legal_name, c.id), '[]'::jsonb)
       from public.company c where c.id = any(${ADMINISTERED_COMPANIES})) as companies,
    (select count(*)::int from public.company c where c.tenant_id = app.current_tenant_id()) as total`);
  const companies = row?.companies ?? [];
  const version = row?.version ?? null;
  return { version: version === null ? null : Number(version), fresh: version === null && row?.fresh === true, companies, everyCompany: companies.length === Number(row?.total ?? -1) };
}

type Reach = { allCompanies: boolean; companyIds: readonly string[] };
/** D6 — every company of the workflow is the administrator's own. One that names no company at all covers nobody, so anyone may finish it. */
function isMine(scope: Scope, workflow: Reach): boolean {
  if (workflow.allCompanies) return scope.everyCompany;
  const mine = new Set(scope.companies.map((company) => company.id));
  return workflow.companyIds.every((id) => mine.has(id));
}

// ──────────────────────────── reads ────────────────────────────

export type LeaveWorkflow = {
  id: string;
  code: string | null;
  name: string;
  description: string | null;
  levels: ApprovalLevel[];
  cc: LeaveCcSource[];
  active: boolean;
  /** Its place, 1 first; null for an archived one. The stored number may have gaps, the place has none. */
  place: number | null;
  allCompanies: boolean;
  /** Its companies that this administrator looks after, by name. */
  companies: LeaveWorkflowCompany[];
  /** It is also for companies this administrator does not look after. Which, and how many, is not said. */
  otherCompanies: boolean;
  eligibility: LeaveWorkflowEligibility;
  /** This administrator may edit, move, archive, restore and delete it. */
  mine: boolean;
  /** No application followed it, and nothing that is kept names it. */
  deletable: boolean;
  chosenBy: ChoosingLeaveType[];
  /** D4 — the names of the workflows above it that already cover everyone it could cover. Empty for one that can be reached. */
  behind: string[];
};

/** Kept for good: an application followed it, or an assignment or rule from before the list names it. */
const KEPT = sql<boolean>`(${LEAVE_WORKFLOW_USED}
  or exists (select 1 from public.leave_approval_policy p where p.template_id = leave_approval_template.id)
  or exists (select 1 from public.leave_approval_rule r where r.template_id = leave_approval_template.id))`;
const WORKFLOW_COLUMNS = {
  id: leaveApprovalTemplate.id,
  code: leaveApprovalTemplate.code,
  name: leaveApprovalTemplate.name,
  description: leaveApprovalTemplate.description,
  levels: leaveApprovalTemplate.levels,
  cc: leaveApprovalTemplate.cc,
  active: leaveApprovalTemplate.active,
  priority: leaveApprovalTemplate.priority,
  allCompanies: leaveApprovalTemplate.allCompanies,
  companyIds: LEAVE_WORKFLOW_COMPANY_IDS,
  eligibility: leaveApprovalTemplate.eligibility,
  kept: KEPT,
  chosenBy: LEAVE_WORKFLOW_CHOSEN_BY,
};
const OF_THIS_ACCOUNT = sql`${leaveApprovalTemplate.tenantId} = app.current_tenant_id()`;

/** Every workflow, the active ones first and in their order, then the archived ones by name. */
async function readWorkflowsTx(tx: Tx, scope: Scope): Promise<LeaveWorkflow[]> {
  const rows = await tx.select(WORKFLOW_COLUMNS).from(leaveApprovalTemplate).where(OF_THIS_ACCOUNT)
    .orderBy(sql`${leaveApprovalTemplate.active} desc`, ...LEAVE_WORKFLOW_ORDER_BY);
  const eligible = rows.map((row) => ({ ...row, eligibility: (row.eligibility ?? {}) as LeaveWorkflowEligibility }));
  const behind = unreachedLeaveWorkflows(eligible.filter((row) => row.active));
  const active: LeaveWorkflow[] = [], archived: LeaveWorkflow[] = [];
  for (const row of eligible) {
    const named = new Set(row.companyIds);
    const companies = row.allCompanies ? [] : scope.companies.filter((company) => named.has(company.id));
    (row.active ? active : archived).push({
      id: row.id,
      code: row.code,
      name: row.name,
      description: row.description,
      levels: sanitizeApprovalLevels(row.levels),
      cc: storedLeaveCcSources(row.cc),
      active: row.active,
      place: row.active ? active.length + 1 : null,
      allCompanies: row.allCompanies,
      companies,
      otherCompanies: !row.allCompanies && companies.length < named.size,
      eligibility: row.eligibility,
      mine: isMine(scope, row),
      deletable: !row.kept && !row.chosenBy?.length,
      chosenBy: row.chosenBy ?? [],
      behind: (behind.get(row.id) ?? []).map((above) => above.name),
    });
  }
  archived.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return [...active, ...archived];
}

export type LeaveWorkflowList = { inUse: true; version: number; everyCompany: boolean; workflows: LeaveWorkflow[] };
/**
 * What the page of Settings > Approval Workflow draws. `inUse: false`: this account is not converted to the list yet, so the page draws
 * the templates and their assignments as before, from the templates read here (the same statement as `listApprovalTemplates`).
 */
export async function readLeaveWorkflowPage(ctx: SessionContext): Promise<LeaveWorkflowList | { inUse: false; templates: ApprovalTemplate[] }> {
  return withTenant(ctx, async (tx) => {
    const scope = await readScopeTx(tx);
    if (scope.version === null && !scope.fresh) return { inUse: false as const, templates: await listApprovalTemplatesTx(tx) };
    return { inUse: true as const, version: scope.version ?? 0, everyCompany: scope.everyCompany, workflows: scope.fresh ? [] : await readWorkflowsTx(tx, scope) };
  }, { readOnlySnapshot: true });
}

export type LeaveWorkflowDetail = {
  everyCompany: boolean;
  /** How many companies this administrator looks after, so that a form for one company can start with it. */
  onlyCompany: LeaveWorkflowCompany | null;
  /** A free code for a new workflow. */
  nextCode: string;
  workflow: LeaveWorkflow | null;
  /** The names behind its eligibility, by `field:value`, as far as this administrator may read them. */
  labels: Record<string, LeaveWorkflowValue>;
};
/** One workflow for the View, Edit and Copy pages; `id` null for the empty form. `inUse: false` as above, with the template of that id. */
export async function readLeaveWorkflowDetail(ctx: SessionContext, id: string | null): Promise<(LeaveWorkflowDetail & { inUse: true }) | { inUse: false; template: ApprovalTemplate | null }> {
  return withTenant(ctx, async (tx) => {
    const scope = await readScopeTx(tx);
    if (scope.version === null && !scope.fresh) return { inUse: false as const, template: id === null ? null : await readApprovalTemplateTx(tx, id) };
    const workflows = scope.fresh ? [] : await readWorkflowsTx(tx, scope);
    const workflow = id === null ? null : workflows.find((row) => row.id === id.toLowerCase()) ?? null;
    const labels = workflow ? await readLeaveWorkflowValueLabelsTx(tx, [workflow.eligibility]) : new Map<string, LeaveWorkflowValue>();
    return {
      inUse: true as const,
      everyCompany: scope.everyCompany,
      onlyCompany: scope.companies.length === 1 ? scope.companies[0] : null,
      nextCode: nextLeaveWorkflowCode(workflows.map((row) => row.code)),
      workflow,
      labels: Object.fromEntries(labels),
    };
  }, { readOnlySnapshot: true });
}

// ──────────────────────────── writes ────────────────────────────

/** The session a write runs as: its roles and grants cannot change under it. */
const fixed = (ctx: SessionContext): SessionContext => ({ ...ctx, roles: ctx.roles?.slice(), grants: ctx.grants?.map((grant) => ({ ...grant })) });

async function writing<T>(ctx: SessionContext, act: (tx: Tx, scope: Scope & { version: number }) => Promise<T>): Promise<T> {
  return withTenant(ctx, async (tx) => {
    await tx.execute(sql`select app.access_configuration_write_lock()`);
    await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
    const scope = await readScopeTx(tx);
    if (scope.version !== null) return act(tx, { ...scope, version: scope.version });
    if (!scope.fresh) throw new LeaveWorkflowError('notInUse');
    // A new account: its first workflow starts the list.
    await tx.insert(leaveApprovalWorkflowOrder).values({ tenantId: ctx.tenantId, startedBy: ctx.userId ?? null, changedBy: ctx.userId ?? null });
    return act(tx, { ...scope, version: 1 });
  });
}

type StoredWorkflow = {
  id: string; code: string | null; name: string; description: string | null; levels: unknown; cc: unknown; active: boolean; priority: number | null;
  allCompanies: boolean; companyIds: string[]; eligibility: LeaveWorkflowEligibility; kept: boolean;
};
async function storedWorkflowTx(tx: Tx, id: unknown): Promise<StoredWorkflow> {
  const { chosenBy: _chosenBy, ...columns } = WORKFLOW_COLUMNS;
  const [row] = isLeaveWorkflowId(id)
    ? await tx.select(columns).from(leaveApprovalTemplate).where(and(eq(leaveApprovalTemplate.id, id), OF_THIS_ACCOUNT)).limit(1)
    : [];
  if (!row) throw new LeaveWorkflowError('gone');
  return { ...row, eligibility: (row.eligibility ?? {}) as LeaveWorkflowEligibility };
}
/** Row security answers a write outside the administrator's companies with no row at all. */
const oneRow = (rows: readonly unknown[]): void => { if (rows.length !== 1) throw new LeaveWorkflowError('scope'); };

/** The place after the last one. */
const LAST_PLACE = sql<number>`(select coalesce(floor(max(last.priority)), 0) + 1 from public.leave_approval_template last
  where last.tenant_id = app.current_tenant_id() and last.active)`;
async function nextVersionTx(tx: Tx, ctx: SessionContext): Promise<number> {
  const rows = await tx.update(leaveApprovalWorkflowOrder)
    .set({ version: sql`${leaveApprovalWorkflowOrder.version} + 1`, changedAt: sql`now()`, changedBy: ctx.userId ?? null })
    .where(eq(leaveApprovalWorkflowOrder.tenantId, ctx.tenantId)).returning({ version: leaveApprovalWorkflowOrder.version });
  oneRow(rows);
  return rows[0].version;
}

const taken = (e: unknown): unknown => !isUniqueViolation(e) ? e
  : new LeaveWorkflowError(pgErrorDetail(e).constraint === 'leave_approval_template_code_uq' ? 'codeTaken' : 'nameTaken');

type Recorded = Pick<StoredWorkflow, 'code' | 'name' | 'description' | 'allCompanies' | 'eligibility'> & { levels: ApprovalLevel[]; cc: LeaveCcSource[]; companyIds: readonly string[] };
/** What Activity Logs keeps of a workflow: everything a person can set, with the companies by name. */
const recorded = (workflow: Recorded, names: ReadonlyMap<string, string>) => ({
  code: workflow.code, name: workflow.name, description: workflow.description, levels: workflow.levels, cc: workflow.cc,
  allCompanies: workflow.allCompanies, companies: workflow.companyIds.map((id) => names.get(id) ?? id), eligibility: workflow.eligibility,
});
const record = (tx: Tx, ctx: SessionContext, id: string, what: string, payload: Record<string, unknown>) =>
  appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'leave-approval-template', aggregateId: id, eventType: `leave-approval-template.${what}`, actor: actorOf(ctx), payload });

export type LeaveWorkflowInput = ApprovalTemplateInput & { code: unknown; allCompanies: unknown; companyIds: unknown; eligibility: unknown };

function cleanWorkflow(p: LeaveWorkflowInput) {
  const code = cleanLeaveWorkflowCode(p.code);
  if (!String(p.name ?? '').trim()) throw new LeaveWorkflowError('nameMissing');
  const base = cleanTemplate({ name: p.name, description: p.description, levels: p.levels, cc: p.cc });
  const allCompanies = p.allCompanies === true;
  const posted = !allCompanies && Array.isArray(p.companyIds) ? p.companyIds : [];
  if (!allCompanies && posted.length === 0) throw new LeaveWorkflowError('noCompany');
  if (posted.length > LEAVE_WORKFLOW_COMPANY_LIMIT || !posted.every(isLeaveWorkflowId)) throw new LeaveWorkflowError('companyUnknown');
  const companyIds = [...new Set(posted.map((id) => id.toLowerCase()))].sort();
  return { ...base, code, allCompanies, companyIds, eligibility: cleanLeaveWorkflowEligibility(p.eligibility) };
}

/**
 * Adds a workflow (`id` null) at the bottom of the list, or changes one where it stands. Refused, with the reason, for a workflow or a
 * company that is not all the administrator's, and for a chosen value that no chosen company has (D5): it is never dropped in silence,
 * because an empty field means everyone. What the workflow already holds is not refused while all its companies stay. An approver source
 * that is no longer offered is refused unless this workflow is stored with it (bf9cab9e).
 */
export async function saveLeaveWorkflow(ctx: SessionContext, id: string | null, p: LeaveWorkflowInput): Promise<{ id: string; name: string; created: boolean }> {
  const next = cleanWorkflow(structuredClone(p));
  ctx = fixed(ctx);
  return writing(ctx, async (tx, scope) => {
    const before = id === null ? null : await storedWorkflowTx(tx, id);
    if (before && !before.active) throw new LeaveWorkflowError('archived');
    if (before && !isMine(scope, before)) throw new LeaveWorkflowError('scope');
    if (next.allCompanies && !scope.everyCompany) throw new LeaveWorkflowError('everyCompanyOnly');
    const names = new Map(scope.companies.map((company) => [company.id, company.name]));
    if (next.companyIds.some((companyId) => !names.has(companyId))) throw new LeaveWorkflowError(scope.everyCompany ? 'companyUnknown' : 'scope');
    refuseAddedOlderSources(next.levels, before && before.levels);
    const foreign = foreignValuesToRemove(await foreignLeaveWorkflowValuesTx(tx, next), before, next);
    if (foreign.length) throw new LeaveWorkflowError('valuesNotInCompanies', foreign);
    await assertCcEmployeesVisibleTx(tx, next.cc);

    const values = { code: next.code, name: next.name, description: next.description, levels: next.stored, cc: next.cc, allCompanies: next.allCompanies, eligibility: next.eligibility };
    let saved: { id: string }[];
    try {
      // The workflow first, then its companies: row security lets a company be added only to one that is not for all of them.
      saved = before
        ? await tx.update(leaveApprovalTemplate).set({ ...values, updatedAt: sql`now()` }).where(eq(leaveApprovalTemplate.id, before.id)).returning({ id: leaveApprovalTemplate.id })
        : await tx.insert(leaveApprovalTemplate).values({ tenantId: ctx.tenantId, ...values, priority: LAST_PLACE }).returning({ id: leaveApprovalTemplate.id });
    } catch (e) {
      throw taken(e);
    }
    oneRow(saved);
    const savedId = saved[0].id;
    const had = new Set(before?.companyIds), has = new Set(next.companyIds);
    const gone = [...had].filter((companyId) => !has.has(companyId)), added = next.companyIds.filter((companyId) => !had.has(companyId));
    if (gone.length) {
      const removed = await tx.delete(leaveApprovalTemplateCompany)
        .where(sql`${leaveApprovalTemplateCompany.templateId} = ${savedId}::uuid and ${leaveApprovalTemplateCompany.companyId} = any(${uuidArrayParam(gone)})`)
        .returning({ companyId: leaveApprovalTemplateCompany.companyId });
      if (removed.length !== gone.length) throw new LeaveWorkflowError('scope');
    }
    if (added.length) await tx.insert(leaveApprovalTemplateCompany).values(added.map((companyId) => ({ templateId: savedId, companyId, tenantId: ctx.tenantId })));

    const after = recorded(next, names);
    if (before) {
      await record(tx, ctx, savedId, 'updated', { before: recorded({ ...before, levels: sanitizeApprovalLevels(before.levels), cc: storedLeaveCcSources(before.cc) }, names), after });
    } else {
      await nextVersionTx(tx, ctx);
      await record(tx, ctx, savedId, 'created', after);
    }
    return { id: savedId, name: next.name, created: !before };
  });
}

/**
 * Archives a workflow: it is used for no new application, keeps no place, and is kept with its history. Refused while a leave type
 * chose it. The organisation default flag of before the list is left as it is: nothing here reads it.
 */
export async function archiveLeaveWorkflow(ctx: SessionContext, id: string): Promise<{ id: string; name: string }> {
  ctx = fixed(ctx);
  return writing(ctx, async (tx, scope) => {
    const workflow = await storedWorkflowTx(tx, id);
    if (!isMine(scope, workflow)) throw new LeaveWorkflowError('scope');
    if (!workflow.active) throw new LeaveWorkflowError('archived');
    await assertLeaveWorkflowNotChosenTx(tx, workflow.id, 'makeInactive');
    oneRow(await tx.update(leaveApprovalTemplate).set({ active: false, priority: null, updatedAt: sql`now()` })
      .where(eq(leaveApprovalTemplate.id, workflow.id)).returning({ id: leaveApprovalTemplate.id }));
    await nextVersionTx(tx, ctx);
    await record(tx, ctx, workflow.id, 'archived', { code: workflow.code, name: workflow.name });
    return { id: workflow.id, name: workflow.name };
  });
}

/** Brings an archived workflow back, at the bottom of the list (D11). It needs a name and a code that no active one took meanwhile. */
export async function restoreLeaveWorkflow(ctx: SessionContext, id: string): Promise<{ id: string; name: string }> {
  ctx = fixed(ctx);
  return writing(ctx, async (tx, scope) => {
    const workflow = await storedWorkflowTx(tx, id);
    if (!isMine(scope, workflow)) throw new LeaveWorkflowError('scope');
    if (workflow.active) throw new LeaveWorkflowError('notArchived');
    let code = workflow.code;
    if (!code) {
      const codes = await tx.select({ code: leaveApprovalTemplate.code }).from(leaveApprovalTemplate).where(OF_THIS_ACCOUNT);
      code = nextLeaveWorkflowCode(codes.map((row) => row.code));
    }
    try {
      oneRow(await tx.update(leaveApprovalTemplate).set({ active: true, code, priority: LAST_PLACE, updatedAt: sql`now()` })
        .where(eq(leaveApprovalTemplate.id, workflow.id)).returning({ id: leaveApprovalTemplate.id }));
    } catch (e) {
      throw taken(e);
    }
    await nextVersionTx(tx, ctx);
    await record(tx, ctx, workflow.id, 'restored', { code, name: workflow.name });
    return { id: workflow.id, name: workflow.name };
  });
}

/** Deletes a workflow that nothing followed and nothing names. Any other is archived instead. */
export async function deleteLeaveWorkflow(ctx: SessionContext, id: string): Promise<{ id: string; name: string }> {
  assertAdminDelete(ctx);
  ctx = fixed(ctx);
  return writing(ctx, async (tx, scope) => {
    const workflow = await storedWorkflowTx(tx, id);
    if (!isMine(scope, workflow)) throw new LeaveWorkflowError('scope');
    await assertLeaveWorkflowNotChosenTx(tx, workflow.id, 'delete');
    if (workflow.kept) throw new LeaveWorkflowError('used');
    oneRow(await tx.delete(leaveApprovalTemplate).where(eq(leaveApprovalTemplate.id, workflow.id)).returning({ id: leaveApprovalTemplate.id }));
    if (workflow.active) await nextVersionTx(tx, ctx);
    await record(tx, ctx, workflow.id, 'deleted', { code: workflow.code, name: workflow.name });
    return { id: workflow.id, name: workflow.name };
  });
}

/**
 * SAVE ORDER. `ids` is every active workflow, first to last, as the page showed them; `version` is the one the page read. Answers the
 * new version. An order that was read before somebody else's change is refused, and so is one that moves a workflow of companies the
 * administrator does not look after among the others (D6).
 */
export async function saveLeaveWorkflowOrder(ctx: SessionContext, p: { version: unknown; ids: unknown }): Promise<{ version: number }> {
  const ids = Array.isArray(p.ids) && p.ids.every(isLeaveWorkflowId) ? p.ids.map((id) => id.toLowerCase()) : null;
  ctx = fixed(ctx);
  return writing(ctx, async (tx, scope) => {
    if (!ids || scope.version !== p.version) throw new LeaveWorkflowError('stale');
    const current = await tx.select({
      id: leaveApprovalTemplate.id, code: leaveApprovalTemplate.code, name: leaveApprovalTemplate.name, priority: leaveApprovalTemplate.priority,
      allCompanies: leaveApprovalTemplate.allCompanies, companyIds: LEAVE_WORKFLOW_COMPANY_IDS,
    }).from(leaveApprovalTemplate).where(and(eq(leaveApprovalTemplate.active, true), OF_THIS_ACCOUNT)).orderBy(...LEAVE_WORKFLOW_ORDER_BY);
    const places = planLeaveWorkflowOrder(current.map((row) => ({ id: row.id, priority: row.priority, mine: isMine(scope, row) })), ids);
    if (places.size === 0) return { version: scope.version };
    const moved = sql.join([...places].map(([id, priority]) => sql`(${id}::uuid, ${priority}::double precision)`), sql`, `);
    const written = await tx.execute<{ id: string }>(sql`update public.leave_approval_template set priority = moved.priority
      from (values ${moved}) as moved(id, priority) where leave_approval_template.id = moved.id and leave_approval_template.active returning leave_approval_template.id`);
    if (Array.from(written).length !== places.size) throw new LeaveWorkflowError('scope');
    const version = await nextVersionTx(tx, ctx);
    const called = new Map(current.map((row) => [row.id, row.code ? `${row.code} ${row.name}` : row.name]));
    await record(tx, ctx, ctx.tenantId, 'order.changed', { before: { order: current.map((row) => called.get(row.id)!) }, after: { order: ids.map((id) => called.get(id)!) } });
    return { version };
  });
}

// ──────────────────────────── before archiving (D12) ────────────────────────────

/** Before Archive is confirmed: how many employees this workflow covers and no other active one does. They would follow the built-in
 *  rule. One statement, and none when another workflow is for everyone of the same companies. */
export async function leaveWorkflowArchiveCheck(ctx: SessionContext, id: string): Promise<{ uncovered: number }> {
  return withTenant(ctx, async (tx) => {
    const scope = await readScopeTx(tx);
    if (scope.version === null) throw new LeaveWorkflowError('notInUse');
    const ordered = await readOrderedLeaveWorkflowsTx(tx);
    const workflow = isLeaveWorkflowId(id) ? ordered.find((row) => row.id === id.toLowerCase()) : undefined;
    if (!workflow) throw new LeaveWorkflowError('gone');
    if (!isMine(scope, workflow)) throw new LeaveWorkflowError('scope');
    const others = ordered.filter((row) => row.id !== workflow.id && (row.allCompanies || workflow.allCompanies || workflow.companyIds.some((companyId) => leaveWorkflowNamesCompany(row, companyId))));
    // Put last, it would be unreachable when the others already cover everyone it could cover.
    if (unreachedLeaveWorkflows([...others, workflow]).has(workflow.id)) return { uncovered: 0 };
    const asOf = todayInKualaLumpur();
    const covers = (row: (typeof ordered)[number]): SQL => leaveWorkflowReachPredicate(row, asOf);
    const employees = sql`${READABLE_EMPLOYMENTS} join public.employment e on e.id = readable.id
      ${workflow.allCompanies ? sql`` : sql`where e.company_id = any(${uuidArrayParam(workflow.companyIds)})`}`;
    const [counted] = await tx.execute<{ uncovered: number }>(sql`with ${placedLeaveEmployees(employees, asOf)}
      select count(*)::int as uncovered from employment
      where ${covers(workflow)}${others.length ? sql` and not (${sql.join(others.map(covers), sql` or `)})` : sql``}`);
    return { uncovered: Number(counted?.uncovered ?? 0) };
  }, { readOnlySnapshot: true });
}

// ──────────────────────────── search by Employee ID ────────────────────────────

export type LeaveWorkflowEmployeeMatch = {
  name: string;
  employeeCode: string;
  /** The workflow that decides this employee's leave; null: none covers them, so the built-in rule does. */
  workflowId: string | null;
  /** The leave types that follow another workflow for this employee, because they chose it themselves. */
  leaveTypes: { name: string; workflowId: string }[];
};
export type LeaveWorkflowEmployeeAnswer = { tooMany: boolean; employees: LeaveWorkflowEmployeeMatch[] };

/**
 * WHICH WORKFLOW DECIDES AN EMPLOYEE'S OWN LEAVE (D10), found by part of the Employee ID: current employees of the administrator's own
 * companies, five at most, from the resolver a submission uses. Everybody else is not found, whatever the reason. The same number
 * of statements for one match and for five. The typed text is a statement parameter and nothing more: it is in no address, event or message.
 */
export async function searchLeaveWorkflowEmployees(ctx: SessionContext, search: unknown): Promise<LeaveWorkflowEmployeeAnswer> {
  const typed = typeof search === 'string' ? leaveWorkflowEmployeeSearch(search) : null;
  if (typed === null) return { tooMany: false, employees: [] };
  const wanted = foldEmployeeCode(typed), asOf = todayInKualaLumpur();
  return withTenant(ctx, async (tx) => {
    const scope = await readScopeTx(tx);
    if (scope.version === null) return { tooMany: false, employees: [] };
    const folded = foldedCode(sql`employment.employee_code`);
    const found = Array.from(await tx.execute<{ id: string; company: string; name: string; code: string; exact: boolean }>(sql`select employment.id,
        employment.company_id as company, person.full_name as name, employment.employee_code as code, ${folded} = ${wanted} as exact
      from ${READABLE_EMPLOYMENTS} join employment on employment.id = readable.id join person on person.id = employment.person_id
      where employment.company_id = any(${uuidArrayParam(scope.companies.map((company) => company.id))}) and ${activeOn(asOf)}
        and position(${wanted} in ${folded}) > 0
      order by exact desc, employment.employee_code, employment.id limit ${LEAVE_WORKFLOW_EMPLOYEE_SEARCH_LIMIT + 1}`));
    // The whole ID typed is that employee, also when it is the beginning of others.
    const exact = found.filter((row) => row.exact);
    const tooMany = found.length > LEAVE_WORKFLOW_EMPLOYEE_SEARCH_LIMIT;
    const people = tooMany ? exact : found;
    if (people.length === 0 || people.length > LEAVE_WORKFLOW_EMPLOYEE_SEARCH_LIMIT) return { tooMany, employees: [] };

    const ordered = await readOrderedLeaveWorkflowsTx(tx, [...new Set(people.map((row) => row.company))]);
    const covering = await leaveWorkflowsCoveringTx(tx, ordered, { subjects: people.map((row) => ({ employmentId: row.id, companyId: row.company })), asOf });
    const byId = new Map(ordered.map((workflow) => [workflow.id, workflow]));
    const own = await tx.select({ name: leaveType.name, role: leaveType.role, code: leaveType.code, balanceSourceTypeId: leaveType.balanceSourceTypeId, workflowId: leaveType.approvalTemplateId })
      .from(leaveType).where(and(isNull(leaveType.archivedAt), sql`${leaveType.approvalTemplateId} is not null`)).orderBy(leaveType.name, leaveType.id);
    return {
      tooMany: false,
      employees: people.map((row) => {
        const covers = covering.get(row.id)!;
        const workflowId = orderedLeaveWorkflowDecision(ordered, covers).templateId ?? null;
        return {
          name: row.name,
          employeeCode: row.code,
          workflowId,
          leaveTypes: own.flatMap((type) => type.workflowId && type.workflowId !== workflowId && !leaveTypeRecordsOtherTypes(type)
            && covers.has(type.workflowId) && byId.get(type.workflowId)!.levels.length > 0 ? [{ name: type.name, workflowId: type.workflowId }] : []),
        };
      }),
    };
  }, { readOnlySnapshot: true });
}
