/**
 * 2.1 Payroll Policy — a named, reusable, company-scoped template for HOW an employee gets paid (Monthly /
 * Daily / Hourly / Custom period). Mirrors core/leave-approval-policy.ts. Admin-only writes (RLS WITH CHECK
 * = is_admin_for); tenant-wide reads (so the kernel resolves the assigned policy under the caller's session).
 *
 * Scope: only `monthly` is wired to calculation in this slice (it is the existing behaviour — a null/`fixed`
 * pay_rule). daily/hourly carry a PayRule the existing kernel resolver already understands, but the kernel
 * wiring is a deferred slice gated on the rate-storage decision. custom_period (2.1.4) carries a configurable
 * cut-off WINDOW in `config.cutOff` (mode='custom' + anchorDay) — recorded + validated here, but NOT yet read
 * by the kernel (applying the window to OT/attendance/leave selection is a deferred follow-up; statutory months
 * stay calendar-bound by law). The enum carries all four values now so no later migration is needed.
 *
 * Substrate: every write appends a DomainEvent (actorOf/appendEvent) before returning.
 */
import { and, count, eq, inArray, sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { queueRowUpdate } from '../db/row-write-batch';
import { actorOf, appendEvent } from '../db/events';
import { companyPayrollConfig, employment, payComponent, payrollPolicy, type PayRule, type PayrollPolicyConfig } from '../db/schema';
import { assertPayComponentReady } from '../lib/pay-component-contract';
import { assertNotEmployeeDailyRateAssignment, isEmployeeDailyRateRule, validatePayRule, type PayRuleKind } from './pay-rule';
import { cleanPayrollPolicyConfig } from './payroll-policy-config';
import {lockAccessConfigurationTx,lockAccessConfigurationWriteTx} from './access-configuration-lock';
import {lockPayrollInputsTx} from './payroll-inputs-lock';


const capturePolicyContext=(ctx:SessionContext):SessionContext=>({...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(g=>({...g}))});
/** Ordinary actual policy/assignment write scope is company HR-admin (native RLS), not Payroll partner.
 * Existing entry callers are USER-backed. No new SYSTEM/marker/roles-only grant is introduced.
 *
 * Split (reader/writer wave 4). A policy DEFINITION (create, edit, copy, status) is configuration other
 * writers and pay runs read, so it keeps the exclusive Access lock. ASSIGNING a policy to one employment
 * is an employee-data write that runs inside the employee import: it takes the shared lock, and the
 * employee's payroll inputs key so an assignment cannot land while that company's run reads it. */
async function ownPolicyWriteTx(tx:Tx,ctx:SessionContext,target:{companyId:string}|{policyId:string}|{employmentId:string}){
  if('employmentId' in target){
    await lockAccessConfigurationTx(tx,ctx.tenantId);
    await lockPayrollInputsTx(tx,{employmentIds:[target.employmentId]});
    // 124a979e — the assignment writer marks the runs it makes stale after its write (assignPolicy), not here.
  }else await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
  const company='companyId' in target?sql`${target.companyId}::uuid`:'policyId' in target?
    sql`(select p.company_id from public.payroll_policy p where p.id=${target.policyId}::uuid and p.tenant_id=${ctx.tenantId}::uuid)`:
    sql`(select e.company_id from public.employment e where e.id=${target.employmentId}::uuid and e.tenant_id=${ctx.tenantId}::uuid)`;
  const [authority]=await tx.execute<{allowed:boolean}>(sql`select exists(select 1 from public.app_user u
    where u.id=${ctx.userId??null}::uuid and u.tenant_id=${ctx.tenantId}::uuid and u.id=app.current_user_id()
     and u.tenant_id=app.current_tenant_id() and u.archived_at is null and not app.login_blocked(u.id)
     and app.principal_snapshot_current() and exists(select 1 from public.company c
      where c.id=${company} and c.tenant_id=u.tenant_id and app.is_admin_for(c.id))) as allowed`);
  if(authority?.allowed!==true)throw new Error('Payroll policy unavailable.');
}

async function assertPolicyPayItemReadyTx(tx: Tx, config: PayrollPolicyConfig | null) {
  const handling = config?.overtime?.exceedHandling;
  if (handling?.action !== 'convert') return;
  const [component] = await tx.select({ code: payComponent.code, pendingInputKind: payComponent.pendingInputKind, rule: payComponent.rule }).from(payComponent).where(eq(payComponent.id, handling.componentId)).limit(1);
  if (component) assertPayComponentReady(component);
  // 7fbcc1e0 — the policy's converted-overtime pay item is paid with the run's items; never an employee-daily-rate item.
  if (component) assertNotEmployeeDailyRateAssignment(component);
}

/** Clamp a priority to a non-negative integer (the Phase-2 bulk-assign tie-break). Default 0. */
function cleanPriority(v: number | undefined): number {
  if (v === undefined || v === null) return 0;
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

export const POLICY_TYPES = ['monthly', 'daily', 'hourly', 'custom_period'] as const;
export type PolicyType = (typeof POLICY_TYPES)[number];
// 61d77e82 — 'draft' widens the enum for the wizard's "Save Draft" path. A draft is never assignable and
// never computes: resolveAssignedPolicy + listAssignablePolicies both gate on status='active', so a draft
// policy is invisible to the kernel and the assignment dropdown. status is plain text (no column CHECK), so
// widening the TS union needs no migration.
export const POLICY_STATUSES = ['draft', 'active', 'inactive'] as const;
export type PolicyStatus = (typeof POLICY_STATUSES)[number];

/** Thrown when a policy name collides with an existing one in the same company (DB unique-violation). The
 *  action maps this to a localized `payrollPolicy.errors.duplicateName` toast. */
export class DuplicatePolicyNameError extends Error {
  constructor(message = 'A payroll policy with this name already exists for this company') {
    super(message);
    this.name = 'DuplicatePolicyNameError';
  }
}

/** Thrown when deleting a policy that is still assigned to one or more employments. */
export class PolicyInUseError extends Error {
  constructor(message = 'This payroll policy is assigned to employees and cannot be deleted') {
    super(message);
    this.name = 'PolicyInUseError';
  }
}

/** Step 1 (f3148da1) — thrown when deleting a policy set as a company's DEFAULT payroll policy. */
export class DefaultPolicyInUseError extends Error {
  constructor(message = 'This payroll policy is set as a company default and cannot be deleted') {
    super(message);
    this.name = 'DefaultPolicyInUseError';
  }
}

/** Thrown when assigning a policy whose company differs from the employment's company (same tenant — RLS
 *  cannot catch this; the service must). */
export class PolicyCompanyMismatchError extends Error {
  constructor(message = 'A payroll policy can only be assigned within its own company') {
    super(message);
    this.name = 'PolicyCompanyMismatchError';
  }
}

/** Postgres unique-violation (the payroll_policy_company_name_uq index). Drizzle wraps the PostgresError,
 *  so walk the cause chain for code 23505. */
function isUniqueViolation(e: unknown): boolean {
  let cur = e as { code?: string; cause?: unknown } | null | undefined;
  for (let i = 0; cur && i < 4; i++) {
    if (cur.code === '23505') return true;
    cur = cur.cause as { code?: string; cause?: unknown } | null | undefined;
  }
  return false;
}

function cleanName(v: string | undefined): string {
  const s = (v ?? '').replace(/\s+/g, ' ').trim();
  if (!s) throw new Error('Name is required');
  return s;
}

function normalizeType(v: string | undefined): PolicyType {
  if (!POLICY_TYPES.includes(v as PolicyType)) throw new Error('Unknown payroll policy type');
  return v as PolicyType;
}

/** Validate a pay_rule against the policy type. Monthly carries no rule (null === today's `fixed`). Daily
 *  requires a per_day rule; hourly (2.1.3) a per_hour rule that may carry the `onlyPullHoursWithinShiftSchedule`
 *  shift-clamp toggle. Both must have prorates=false (the kernel scope encodes proration); custom_period carries
 *  no rule yet. Reuses core/pay-rule.ts validation — never re-implements. The shift-clamp toggle is per_hour-only:
 *  a per_day rule that smuggles the flag in (runtime JSONB) is rejected here, mirroring validatePayRule's intent. */
function resolveRule(policyType: PolicyType, rule: PayRule | null | undefined): PayRule | null {
  if (policyType === 'monthly' || policyType === 'custom_period') return null;
  if (rule == null) throw new Error('Daily/Hourly policy requires a pay rule');
  const expected: PayRuleKind = policyType === 'daily' ? 'per_day' : 'per_hour';
  if (rule.kind !== expected) throw new Error(`A ${policyType} policy requires a ${expected} rule`);
  // 2.1.3 — the shift-clamp toggle rides ONLY on a per_hour rule. Reject it on a per_day rule (a corrupted
  // JSONB blob could carry it even though the TS union forbids it at compile time).
  if (rule.kind !== 'per_hour' && 'onlyPullHoursWithinShiftSchedule' in (rule as Record<string, unknown>)) {
    throw new Error('onlyPullHoursWithinShiftSchedule is only valid on an hourly (per_hour) rule');
  }
  // 7fbcc1e0 — "the employee's own daily rate" is a one-off Individual Transaction pricing source. A policy rate is a
  // rate of its own, so a policy rule must carry one (rateSource absent or 'fixed').
  if (isEmployeeDailyRateRule(rule)) {
    throw new Error("A daily policy needs its own per-day rate; the employee's own daily rate is for Individual Transactions only");
  }
  // per_day/per_hour rules encode their own period scaling, so the component must NOT also prorate.
  const v = validatePayRule(rule, false);
  if (!v.ok) throw new Error(`Invalid pay rule: ${v.code}`);
  return rule;
}

// ─────────────────────────── Writes ───────────────────────────

export async function createPolicy(
  ctx: SessionContext,
  p: {
    companyId: string;
    name: string;
    // 61d77e82 — optional Policy Code (catalog metadata; never read by the kernel).
    code?: string | null;
    description?: string | null;
    policyType: string;
    payRule?: PayRule | null;
    // 2.1.1 (ADR-0064) — Monthly General-Settings config (null = today's behaviour) + Phase-2 priority.
    config?: PayrollPolicyConfig | null;
    priority?: number;
    // 61d77e82 — the wizard's Save-Draft path creates the policy as 'draft' (never assignable/computed) so it
    // can be finished later. Defaults to 'active' (today's behaviour) when omitted.
    status?: PolicyStatus;
  },
  outerTx?:Tx,
): Promise<{ id: string }> {
  p=structuredClone(p);ctx=capturePolicyContext(ctx);
  const name = cleanName(p.name);
  const policyType = normalizeType(p.policyType);
  const payRule = resolveRule(policyType, p.payRule);
  const code = (p.code ?? '').trim() || null;
  const description = (p.description ?? '').trim() || null;
  // cleanPayrollPolicyConfig coerces + clamps; a null/empty/all-default config persists as NULL (byte-identical).
  const config = cleanPayrollPolicyConfig(p.config);
  const priority = cleanPriority(p.priority);
  const status: PolicyStatus = p.status && POLICY_STATUSES.includes(p.status) ? p.status : 'active';
  const run=async(tx:Tx)=>{
    await ownPolicyWriteTx(tx,ctx,{companyId:p.companyId});
    let id: string;
    await assertPolicyPayItemReadyTx(tx, config);
    try {
      const [row] = await tx
        .insert(payrollPolicy)
        .values({ tenantId: ctx.tenantId, companyId: p.companyId, name, code, description, policyType, payRule, config, priority, status })
        .returning({ id: payrollPolicy.id });
      id = row.id;
    } catch (e) {
      if (isUniqueViolation(e)) throw new DuplicatePolicyNameError();
      throw e;
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'payroll-policy',
      aggregateId: id,
      eventType: 'payroll-policy.created',
      actor: actorOf(ctx),
      payload: { companyId: p.companyId, name, code, policyType, payRule, config, priority, status },
    });
    return { id };
  };
  return outerTx?run(outerTx):withTenant(ctx,run);
}

export async function updatePolicy(
  ctx: SessionContext,
  p: {
    id: string;
    name?: string;
    // 61d77e82 — optional Policy Code patch. Omit to keep the stored value; pass '' / null to clear it.
    code?: string | null;
    description?: string | null;
    policyType?: string;
    payRule?: PayRule | null;
    // 2.1.1 (ADR-0064) — patch the Monthly General-Settings config / Phase-2 priority. Omit to keep the
    // existing value; pass `null` (config) to clear it back to today's behaviour.
    config?: PayrollPolicyConfig | null;
    priority?: number;
    // 61d77e82 — the wizard passes 'draft' on Save-Draft and 'active' on Save. Omit to keep the stored status.
    status?: PolicyStatus;
  },
): Promise<{ id: string }> {
  p=structuredClone(p);ctx=capturePolicyContext(ctx);
  return withTenant(ctx, async (tx) => {
    await ownPolicyWriteTx(tx,ctx,{policyId:p.id});
    const [before] = await tx.select().from(payrollPolicy).where(eq(payrollPolicy.id, p.id)).limit(1);
    if (!before) throw new Error('Payroll policy not found');
    const policyType = p.policyType !== undefined ? normalizeType(p.policyType) : (before.policyType as PolicyType);
    const name = p.name !== undefined ? cleanName(p.name) : before.name;
    const code = p.code !== undefined ? ((p.code ?? '').trim() || null) : before.code;
    const status: PolicyStatus =
      p.status !== undefined && POLICY_STATUSES.includes(p.status) ? p.status : (before.status as PolicyStatus);
    const description =
      p.description !== undefined ? ((p.description ?? '').trim() || null) : before.description;
    // If type changes, re-derive the rule from the new type; otherwise honour an explicit payRule patch.
    const payRule =
      p.policyType !== undefined || p.payRule !== undefined
        ? resolveRule(policyType, p.payRule !== undefined ? p.payRule : (before.payRule as PayRule | null))
        : (before.payRule as PayRule | null);
    // config/priority: an explicit patch is cleaned + persisted; omitting it keeps the stored value.
    const config =
      p.config !== undefined ? cleanPayrollPolicyConfig(p.config) : (before.config as PayrollPolicyConfig | null);
    await assertPolicyPayItemReadyTx(tx, config);
    const priority = p.priority !== undefined ? cleanPriority(p.priority) : before.priority;
    try {
      await tx
        .update(payrollPolicy)
        .set({ name, code, description, policyType, payRule, config, priority, status, updatedAt: sql`now()` })
        .where(eq(payrollPolicy.id, p.id));
    } catch (e) {
      if (isUniqueViolation(e)) throw new DuplicatePolicyNameError();
      throw e;
    }
    const after = { name, code, description, policyType, payRule, config, priority, status };
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'payroll-policy',
      aggregateId: p.id,
      eventType: 'payroll-policy.updated',
      actor: actorOf(ctx),
      payload: {
        before: { name: before.name, code: before.code, description: before.description, policyType: before.policyType, payRule: before.payRule, config: before.config, priority: before.priority, status: before.status },
        after,
      },
    });
    return { id: p.id };
  });
}

/**
 * 2.1.2 — Copy an existing policy into a new one under a new (unique) name, preserving its type + pay-rule +
 * config + priority. Re-runs the same create-path validation (resolveRule rejects a daily policy missing its
 * per_day rule). The new policy starts ACTIVE (createPolicy default). Net-new primitive (no generic clone in
 * this slice); the create event already records the copied policyType + payRule.
 */
export async function copyPolicy(
  ctx: SessionContext,
  p: { sourceId: string; name: string },
): Promise<{ id: string }> {
  p=structuredClone(p);ctx=capturePolicyContext(ctx);
  return withTenant(ctx,async tx=>{
  await ownPolicyWriteTx(tx,ctx,{policyId:p.sourceId});
  const src = await getPolicy(ctx, p.sourceId,tx);
  if (!src) throw new Error('Payroll policy not found');
  return createPolicy(ctx, {
    companyId: src.companyId,
    name: p.name,
    code: src.code,
    description: src.description,
    policyType: src.policyType,
    payRule: src.payRule,
    config: src.config,
    priority: src.priority,
  },tx);
  });
}

export async function setStatus(
  ctx: SessionContext,
  p: { id: string; status: string },
): Promise<{ id: string }> {
  p=structuredClone(p);ctx=capturePolicyContext(ctx);
  if (!POLICY_STATUSES.includes(p.status as PolicyStatus)) throw new Error('Unknown status');
  const status = p.status as PolicyStatus;
  return withTenant(ctx, async (tx) => {
    await ownPolicyWriteTx(tx,ctx,{policyId:p.id});
    const [policy] = await tx.select({ config: payrollPolicy.config }).from(payrollPolicy).where(eq(payrollPolicy.id, p.id)).limit(1);
    if (status === 'active' && policy) await assertPolicyPayItemReadyTx(tx, policy.config);
    await tx.update(payrollPolicy).set({ status, updatedAt: sql`now()` }).where(eq(payrollPolicy.id, p.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'payroll-policy',
      aggregateId: p.id,
      eventType: status === 'active' ? 'payroll-policy.activated' : 'payroll-policy.deactivated',
      actor: actorOf(ctx),
      payload: { status },
    });
    return { id: p.id };
  });
}

export async function deletePolicy(ctx: SessionContext, p: { id: string }): Promise<{ id: string }> {
  p=structuredClone(p);ctx=capturePolicyContext(ctx);
  return withTenant(ctx, async (tx) => {
    await ownPolicyWriteTx(tx,ctx,{policyId:p.id});
    // Guard: a policy assigned to any employment cannot be deleted (delete only when unassigned/unreferenced).
    const [{ n }] = await tx
      .select({ n: count() })
      .from(employment)
      .where(eq(employment.payrollPolicyId, p.id));
    if (Number(n) > 0) throw new PolicyInUseError();
    // Step 1 (f3148da1) — a policy set as a company default cannot be deleted either (FK would also block it,
    // but a friendly typed error gives the UI a localized message instead of a raw constraint violation).
    const [{ d }] = await tx
      .select({ d: count() })
      .from(companyPayrollConfig)
      .where(eq(companyPayrollConfig.defaultPayrollPolicyId, p.id));
    if (Number(d) > 0) throw new DefaultPolicyInUseError();
    await tx.delete(payrollPolicy).where(eq(payrollPolicy.id, p.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'payroll-policy',
      aggregateId: p.id,
      eventType: 'payroll-policy.deleted',
      actor: actorOf(ctx),
    });
    return { id: p.id };
  });
}

/** Assign (or clear, when policyId is null) the payroll policy on an employment. Validates that the policy
 *  belongs to the SAME company as the employment (RLS won't catch a same-tenant cross-company mis-assignment). */
export async function assignPolicy(
  ctx: SessionContext,
  p: { employmentId: string; policyId: string | null },
  outerTx?:Tx,
): Promise<{ id: string }> {
  p=structuredClone(p);ctx=capturePolicyContext(ctx);
  const run=async(tx:Tx)=>{
    await ownPolicyWriteTx(tx,ctx,{employmentId:p.employmentId});
    const [emp] = await tx
      .select({ id: employment.id, companyId: employment.companyId, before: employment.payrollPolicyId })
      .from(employment)
      .where(eq(employment.id, p.employmentId))
      .limit(1);
    if (!emp) throw new Error('Employment not found');
    if (p.policyId != null) {
      const [pol] = await tx
        .select({ id: payrollPolicy.id, companyId: payrollPolicy.companyId, config: payrollPolicy.config })
        .from(payrollPolicy)
        .where(eq(payrollPolicy.id, p.policyId))
        .limit(1);
      if (!pol) throw new Error('Payroll policy not found');
      if (pol.companyId !== emp.companyId) throw new PolicyCompanyMismatchError();
      await assertPolicyPayItemReadyTx(tx, pol.config);
    }
    if (!queueRowUpdate(tx, employment, p.employmentId, { payrollPolicyId: p.policyId })) await tx
      .update(employment)
      .set({ payrollPolicyId: p.policyId })
      .where(eq(employment.id, p.employmentId));
    // 124a979e — a different policy changes how a processed run computed this employee (it used to mark only a run a
    // background job was still processing). The assignment carries no effective date the calculation reads, so every
    // processed run of theirs that is not closed is marked; re-saving the same policy marks nothing.
    if ((emp.before ?? null) !== (p.policyId ?? null)) {
      const {markRunsAffectedByEmploymentChangeTx}=await import('./payroll');
      await markRunsAffectedByEmploymentChangeTx(tx,ctx,{employmentIds:[p.employmentId],category:'payroll_policy',from:null});
    }
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'employment',
      aggregateId: p.employmentId,
      eventType: 'employment.payroll-policy.assigned',
      actor: actorOf(ctx),
      subjectEmploymentId: p.employmentId,
      payload: { before: emp.before, after: p.policyId },
    });
    return { id: p.employmentId };
  };
  return outerTx?run(outerTx):withTenant(ctx,run);
}

// ─────────────────────────── Reads ───────────────────────────

export type PolicyRow = {
  id: string;
  companyId: string;
  name: string;
  // 61d77e82 — optional Policy Code (catalog metadata; never read by the kernel).
  code: string | null;
  description: string | null;
  policyType: PolicyType;
  payRule: PayRule | null;
  // 2.1.1 (ADR-0064) — Monthly General-Settings config (null = today's behaviour) + Phase-2 priority.
  config: PayrollPolicyConfig | null;
  priority: number;
  status: PolicyStatus;
  updatedAt: Date;
  assignedCount: number;
};

/** List policies (optionally scoped to a set of companies) with an assigned-employment count per policy. */
export async function listPolicies(ctx: SessionContext, companyIds?: string[]): Promise<PolicyRow[]> {
  return withTenant(ctx, async (tx) => {
    const assignedCount = sql<number>`(
      select count(*)::int from ${employment} e where e.payroll_policy_id = ${payrollPolicy.id}
    )`;
    const base = tx
      .select({
        id: payrollPolicy.id,
        companyId: payrollPolicy.companyId,
        name: payrollPolicy.name,
        code: payrollPolicy.code,
        description: payrollPolicy.description,
        policyType: payrollPolicy.policyType,
        payRule: payrollPolicy.payRule,
        config: payrollPolicy.config,
        priority: payrollPolicy.priority,
        status: payrollPolicy.status,
        updatedAt: payrollPolicy.updatedAt,
        assignedCount,
      })
      .from(payrollPolicy);
    const rows =
      companyIds && companyIds.length > 0
        ? await base.where(inArray(payrollPolicy.companyId, companyIds)).orderBy(payrollPolicy.name)
        : await base.orderBy(payrollPolicy.name);
    return rows.map((r) => ({
      ...r,
      policyType: r.policyType as PolicyType,
      payRule: r.payRule as PayRule | null,
      config: r.config as PayrollPolicyConfig | null,
      priority: Number(r.priority),
      status: r.status as PolicyStatus,
      assignedCount: Number(r.assignedCount),
    }));
  });
}

export async function getPolicy(ctx: SessionContext, id: string, outerTx?:Tx, lock=false): Promise<PolicyRow | null> {
  const [row] = await listPoliciesById(ctx, [id],outerTx,lock);
  return row ?? null;
}

async function listPoliciesById(ctx: SessionContext, ids: string[],outerTx?:Tx,lock=false): Promise<PolicyRow[]> {
  if (ids.length === 0) return [];
  const run=async(tx:Tx)=>{
    const assignedCount = sql<number>`(
      select count(*)::int from ${employment} e where e.payroll_policy_id = ${payrollPolicy.id}
    )`;
    const query = tx
      .select({
        id: payrollPolicy.id,
        companyId: payrollPolicy.companyId,
        name: payrollPolicy.name,
        code: payrollPolicy.code,
        description: payrollPolicy.description,
        policyType: payrollPolicy.policyType,
        payRule: payrollPolicy.payRule,
        config: payrollPolicy.config,
        priority: payrollPolicy.priority,
        status: payrollPolicy.status,
        updatedAt: payrollPolicy.updatedAt,
        assignedCount,
      })
      .from(payrollPolicy)
      .where(inArray(payrollPolicy.id, ids));
    const rows=lock?await query.for('share'):await query;
    return rows.map((r) => ({
      ...r,
      policyType: r.policyType as PolicyType,
      payRule: r.payRule as PayRule | null,
      config: r.config as PayrollPolicyConfig | null,
      priority: Number(r.priority),
      status: r.status as PolicyStatus,
      assignedCount: Number(r.assignedCount),
    }));
  };
  return outerTx?run(outerTx):withTenant(ctx,run);
}

/** Active policies in one company — the assignment dropdown source (only active policies are assignable). */
export async function listAssignablePolicies(
  ctx: SessionContext,
  companyId: string,
): Promise<{ id: string; name: string; policyType: PolicyType }[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({ id: payrollPolicy.id, name: payrollPolicy.name, policyType: payrollPolicy.policyType })
      .from(payrollPolicy)
      .where(and(eq(payrollPolicy.companyId, companyId), eq(payrollPolicy.status, 'active')))
      .orderBy(payrollPolicy.name);
    return rows.map((r) => ({ ...r, policyType: r.policyType as PolicyType }));
  });
}

/**
 * R46 79eb7151 — session-level wrapper over resolveAssignedPolicy for read surfaces (the Personnel Payroll
 * tab) that are not already inside a transaction. It resolves the SAME policy the payroll kernel will use —
 * direct assignment → company default → null (monthly default) — which is the entire point: the Pay Mode and
 * Payment Term shown on the employee must be what actually computes their pay, not the raw assigned row.
 * Pure read: appends no DomainEvent (substrate rule — derived reads are exempt, per ADR-0064 §3).
 */
export async function resolvedPolicyForEmployment(
  ctx: SessionContext,
  employmentId: string,
): Promise<PolicyRow | null> {
  return withTenant(ctx, (tx) => resolveAssignedPolicy(tx, employmentId));
}

/**
 * Resolve the policy assigned to an employment for payroll computation. Returns the assigned policy only if
 * its status is 'active'; otherwise null (monthly default). Takes a Tx so the kernel can call it inside its
 * own transaction (under the caller's session — hence the tenant-wide read RLS). No effective-date logic:
 * history is preserved by per-payslip statutory snapshots + the non-draft batch immutability guard, exactly
 * as everywhere else in this codebase. Distinguishes "no policy assigned" from "assigned policy not found":
 * the latter is unexpected and surfaces (never silently downgrades a visible-but-inactive policy to monthly
 * is the EXCEPTION — inactive is a legitimate monthly fallback for the Monthly-only slice, documented above).
 */
/**
 * `resolveAssignedPolicy` for many employments at once, with the same answer for each: one read of the
 * employments, one of the company defaults and one of the policies, instead of up to three per employment.
 * Every employment gets its own copy of its row (as the one-at-a-time reads did), so nothing a caller does
 * with one employee's config can reach another's.
 */
export async function resolveAssignedPoliciesTx(
  tx: Tx,
  employmentIds: readonly string[],
): Promise<Map<string, PolicyRow | null>> {
  const out = new Map<string, PolicyRow | null>();
  const ids = [...new Set(employmentIds)];
  if (ids.length === 0) return out;
  const emps = await tx
    .select({ id: employment.id, policyId: employment.payrollPolicyId, companyId: employment.companyId })
    .from(employment)
    .where(inArray(employment.id, ids));
  const byEmployment = new Map(emps.map((e) => [e.id, e]));
  const defaultsFor = [...new Set(emps.filter((e) => e.policyId == null).map((e) => e.companyId))];
  const defaults = new Map<string, string | null>();
  if (defaultsFor.length) {
    for (const row of await tx
      .select({ companyId: companyPayrollConfig.companyId, def: companyPayrollConfig.defaultPayrollPolicyId })
      .from(companyPayrollConfig)
      .where(inArray(companyPayrollConfig.companyId, defaultsFor))) defaults.set(row.companyId, row.def ?? null);
  }
  const policyOf = (e: { policyId: string | null; companyId: string }) => e.policyId ?? defaults.get(e.companyId) ?? null;
  const policyIds = [...new Set(emps.map(policyOf).filter((id): id is string => id != null))];
  const policies = new Map<string, PolicyRow>();
  if (policyIds.length) {
    for (const pol of await tx
      .select({
        id: payrollPolicy.id, companyId: payrollPolicy.companyId, name: payrollPolicy.name, code: payrollPolicy.code,
        description: payrollPolicy.description, policyType: payrollPolicy.policyType, payRule: payrollPolicy.payRule,
        config: payrollPolicy.config, priority: payrollPolicy.priority, status: payrollPolicy.status, updatedAt: payrollPolicy.updatedAt,
      })
      .from(payrollPolicy)
      .where(inArray(payrollPolicy.id, policyIds))) {
      if (pol.status !== 'active') continue;
      policies.set(pol.id, {
        ...pol,
        policyType: pol.policyType as PolicyType,
        payRule: pol.payRule as PayRule | null,
        config: pol.config as PayrollPolicyConfig | null,
        priority: Number(pol.priority),
        status: pol.status as PolicyStatus,
        assignedCount: 0,
      });
    }
  }
  for (const id of ids) {
    const e = byEmployment.get(id);
    const policyId = e ? policyOf(e) : null;
    const row = policyId ? policies.get(policyId) : undefined;
    out.set(id, row ? structuredClone(row) : null);
  }
  return out;
}

export async function resolveAssignedPolicy(
  tx: Tx,
  employmentId: string,
): Promise<PolicyRow | null> {
  const [emp] = await tx
    .select({ policyId: employment.payrollPolicyId, companyId: employment.companyId })
    .from(employment)
    .where(eq(employment.id, employmentId))
    .limit(1);
  if (!emp) return null;
  // Step 1 (f3148da1) — when the employment has no directly-assigned policy, fall back to the company DEFAULT
  // payroll policy (company_payroll_config.default_payroll_policy_id). Still null ⇒ monthly default (unchanged).
  // This single resolution point covers both the config threading AND the daily/hourly pay-rule branch.
  let policyId = emp.policyId;
  if (policyId == null) {
    const [cfg] = await tx
      .select({ def: companyPayrollConfig.defaultPayrollPolicyId })
      .from(companyPayrollConfig)
      .where(eq(companyPayrollConfig.companyId, emp.companyId))
      .limit(1);
    policyId = cfg?.def ?? null;
  }
  if (policyId == null) return null; // no assigned + no company default → monthly default
  const [pol] = await tx
    .select({
      id: payrollPolicy.id,
      companyId: payrollPolicy.companyId,
      name: payrollPolicy.name,
      code: payrollPolicy.code,
      description: payrollPolicy.description,
      policyType: payrollPolicy.policyType,
      payRule: payrollPolicy.payRule,
      config: payrollPolicy.config,
      priority: payrollPolicy.priority,
      status: payrollPolicy.status,
      updatedAt: payrollPolicy.updatedAt,
    })
    .from(payrollPolicy)
    .where(eq(payrollPolicy.id, policyId))
    .limit(1);
  // Assigned but not visible under RLS, or inactive → monthly default. (For the Monthly-only slice this is
  // benign: monthly is the only computed type. When non-monthly ships, an inactive-but-assigned policy gets
  // a dedicated test per the plan.)
  if (!pol || pol.status !== 'active') return null;
  return {
    ...pol,
    policyType: pol.policyType as PolicyType,
    payRule: pol.payRule as PayRule | null,
    // 2.1.1 (ADR-0064) — the General-Settings config the kernel threads into each primitive. null config ⇒
    // legacy numbers. This is a DERIVED READ on every compute and appends NO DomainEvent (substrate rule).
    config: pol.config as PayrollPolicyConfig | null,
    priority: Number(pol.priority),
    status: pol.status as PolicyStatus,
    assignedCount: 0,
  };
}

