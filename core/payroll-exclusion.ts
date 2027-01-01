/**
 * Board 6c833a14 — PAYROLL EXCLUSION: the employees a company keeps in Personnel but does not pay through payroll for an
 * effective period. The one owner of that fact (table payroll_exclusion, migration 8210), keyed to the EMPLOYMENT and
 * the company — never the person or the login, so a transfer starts the new company with no exclusion.
 *
 * WHAT READS IT
 *  - the payroll population (core/payroll-employment-eligibility.ts payrollEmploymentPredicate): an exclusion covering a
 *    whole pay month takes the employee out of that month, set-based, for every consumer at once;
 *  - generation (core/payroll.ts generatePayslipsTx, through payrollExclusionPayWindowsTx below): one starting or ending
 *    inside the month narrows the PAID window and the existing proration applies, as for a mid-month company move;
 *  - one-off transactions (core/payroll-individual-txn.ts) refuse a fully excluded month by name;
 *  - the Salary payroll loop (core/loops/salary-payroll.ts): no start prompt for a company whose only staff are excluded,
 *    and no net-swing flag for a person excluded in either compared month (owner 2026-11-11: record-explained).
 *
 * COMMANDS (authz + transition + audit in one transaction, no external I/O): add, edit, remove. Each takes the payroll
 * history read barrier and the shared Access lock (as core/cp38.ts), asks the company's payroll administration and its
 * own permission key (payroll.exclusion.add / .edit / .remove, lib/payroll-permissions.ts), then the employee's payroll
 * inputs key, so a change either commits before a run reads its inputs or waits for the run and then marks it. The
 * processed (not closed) runs that paid the employee for a month the old or new window touches become Reprocess
 * Required (category 'payroll_exclusion'); closed runs are never written — the command returns them as a read-only
 * notice (owner 2026-11-16 closed-payroll notice decision). Every change appends a domain event with dates and reason
 * only, never an amount (ADR-0030 Layer 0). Removal is soft: there is no DELETE grant.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { employment, payrollBatch, payrollExclusion } from '../db/schema';
import { settingEnabled } from './entitlements';
import { uuidArrayParam } from '../db/sql-arrays';
import { withPayrollHistoryTenant as withTenant } from './payroll-history-lock';
import { lockAccessConfigurationTx } from './access-configuration-lock';
import { lockPayrollInputsTx } from './payroll-inputs-lock';
import { companySegmentsForPeriodBulk, employedByCompanyDuring } from './employment-company';
import { todayInKualaLumpur } from '../lib/hr-date';
import { foldEmployeeCode } from '../lib/employee-search';
import { cappedTotal, keysetReadLimit, keysetSlice, listCountCap, type KeysetPageQuery, type KeysetRead } from '../lib/pagination';
import {
  dayAfterIso,
  monthBoundsOf,
  paidWindowFor,
  payrollExclusionStatus,
  validateExclusionInput,
  windowOverlaps,
  type ExclusionInputProblem,
  type ExclusionWindow,
  type PayrollExclusionStatus,
} from '../lib/payroll-exclusion-dates';
import type { PayrollPermissionKey } from '../lib/payroll-permissions';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

// ── Named refusals (each screen maps them to a sentence: lib/payroll-exclusion-form.ts) ────────────────────────────
export class PayrollExclusionInputError extends Error {
  constructor(public readonly problem: ExclusionInputProblem) {
    super(`Payroll exclusion input refused: ${problem}.`);
    this.name = 'PayrollExclusionInputError';
  }
}
/** The company is outside the screen's scope, or this session does not administer its payroll. */
export class PayrollExclusionOutOfScopeError extends Error {
  constructor() {
    super('Payroll exclusions are managed by a payroll administrator of the company.');
    this.name = 'PayrollExclusionOutOfScopeError';
  }
}
/** The employee is not in the chosen company on the Effective From date. */
export class PayrollExclusionNotInCompanyError extends Error {
  constructor(public readonly from: string) {
    super(`The employee is not in this company on ${from}.`);
    this.name = 'PayrollExclusionNotInCompanyError';
  }
}
/** Another live exclusion of the employee in this company shares a day with the window. */
export class PayrollExclusionOverlapError extends Error {
  constructor(public readonly from: string, public readonly to: string | null) {
    super(`The employee is already excluded from ${from}${to ? ` to ${to}` : ' until further notice'}.`);
    this.name = 'PayrollExclusionOverlapError';
  }
}
/** The window runs straight on from (or into) another live exclusion: extend that one instead. */
export class PayrollExclusionAdjacentError extends Error {
  constructor(public readonly from: string, public readonly to: string | null) {
    super(`The window runs straight on from the exclusion ${from}${to ? ` to ${to}` : ''}; extend that one instead.`);
    this.name = 'PayrollExclusionAdjacentError';
  }
}
/** The month would have paid days on BOTH sides of an excluded stretch — a payslip cannot represent that. */
export class PayrollExclusionSplitMonthError extends Error {
  constructor(public readonly period: string) {
    super(`An exclusion inside ${period} with paid days on both sides cannot be paid; record unpaid leave instead.`);
    this.name = 'PayrollExclusionSplitMonthError';
  }
}
/** The company employs the employee in `period` only on days the exclusion covers, but the exclusion leaves other days
 * of the month paid: those days belong to another company, so this company would pay nothing. Exclude the whole month. */
export class PayrollExclusionNoPaidDaysError extends Error {
  constructor(public readonly period: string) {
    super(`In ${period} this company employs the employee only on excluded days; extend the exclusion to cover the whole month.`);
    this.name = 'PayrollExclusionNoPaidDaysError';
  }
}
/** Generation's backstop for a company move recorded AFTER an exclusion was saved (the save refuses the shape): the
 * run names the employees instead of paying an unnarrowed month. */
export class PayrollExclusionUnpayableMonthError extends Error {
  constructor(public readonly period: string, public readonly employeeCodes: readonly string[]) {
    super(`Payroll cannot be processed for ${period}: a payroll exclusion leaves ${employeeCodes.length} employee(s) (${employeeCodes.join(', ')}) with no days paid by this company although it does not cover the whole month. Extend the exclusion to the whole month in Payroll > Payroll Exclusion, then process again.`);
    this.name = 'PayrollExclusionUnpayableMonthError';
  }
}
export class PayrollExclusionNotFoundError extends Error {
  constructor() {
    super('Payroll exclusion not found.');
    this.name = 'PayrollExclusionNotFoundError';
  }
}
/** A one-off transaction keyed for a pay month the employee is excluded from in full (core/payroll-individual-txn.ts). */
export class PayrollExclusionCoversPeriodError extends Error {
  constructor(public readonly period: string) {
    super(`The employee is excluded from payroll for ${period}.`);
    this.name = 'PayrollExclusionCoversPeriodError';
  }
}

function isExclusionViolation(e: unknown): boolean {
  const code = (x: unknown) => (x && typeof x === 'object' ? (x as { code?: unknown }).code : undefined);
  return code(e) === '23P01' || code((e as { cause?: unknown })?.cause) === '23P01';
}

/** A closed run of the company that already paid this employee for a month the change touches. Nothing is written to it. */
export type ClosedRunNotice = { batchId: string; payPeriod: string; runType: string };
export type PayrollExclusionCommandResult = { id: string; closedRuns: ClosedRunNotice[] };
type ScopeOption = { companyIds?: readonly string[] };

/**
 * Lazy: core/payroll imports this module (the generation's window read), so the permission owner is reached at call time,
 * as core/cp38.ts does. Refuses with the payroll owner's own named error.
 */
async function assertPermissionTx(tx: Tx, ctx: SessionContext, key: PayrollPermissionKey, companyId: string): Promise<void> {
  const { resolvePayrollPermission, PayrollPermissionDeniedError } = await import('./payroll');
  if (!(await resolvePayrollPermission(tx, ctx, key, companyId))) throw new PayrollPermissionDeniedError(key);
}

/** The company is in the screen's scope and administered for payroll by this session. */
async function assertCompanyTx(tx: Tx, ctx: SessionContext, companyId: string, scope: readonly string[] | undefined): Promise<void> {
  if (!UUID.test(companyId) || (scope && !scope.includes(companyId))) throw new PayrollExclusionOutOfScopeError();
  const [row] = await tx.execute<{ admin: boolean }>(sql`
    select app.can_admin_payroll_for(c.id) as admin from company c where c.id = ${companyId}::uuid and c.tenant_id = ${ctx.tenantId}::uuid`);
  if (row?.admin !== true) throw new PayrollExclusionOutOfScopeError();
}

/** Employed (hired, not ended) and with the company on `from`: the employment's company history decides. */
async function assertInCompanyOnTx(tx: Tx, ctx: SessionContext, employmentId: string, companyId: string, from: string): Promise<void> {
  if (!UUID.test(employmentId)) throw new PayrollExclusionNotInCompanyError(from);
  const [row] = await tx
    .select({ ok: sql<boolean>`(${employment.hiredOn} <= ${from}::date and (${employment.terminatedOn} is null or ${employment.terminatedOn} >= ${from}::date)
      and ${employment.voidedAt} is null and ${employedByCompanyDuring(companyId, from, from)})` })
    .from(employment)
    .where(and(eq(employment.id, employmentId), eq(employment.tenantId, ctx.tenantId)))
    .limit(1);
  if (row?.ok !== true) throw new PayrollExclusionNotInCompanyError(from);
}

/**
 * The employee's other live exclusions in this company, locked, and the shape rules the database cannot say by name:
 * overlap (the gist rule is the backstop), running straight on from another, and a month left with paid days on both
 * sides of an excluded stretch (checked on the months the new window starts and ends in, with every live window).
 */
async function assertShapeTx(tx: Tx, p: { employmentId: string; companyId: string; window: ExclusionWindow; exceptId?: string }): Promise<void> {
  const others = (
    await tx
      .select({ id: payrollExclusion.id, from: payrollExclusion.effectiveFrom, to: payrollExclusion.effectiveTo })
      .from(payrollExclusion)
      .where(and(eq(payrollExclusion.employmentId, p.employmentId), eq(payrollExclusion.companyId, p.companyId), isNull(payrollExclusion.removedAt)))
      .orderBy(payrollExclusion.effectiveFrom)
      .for('update')
  ).filter((r) => r.id !== p.exceptId);
  const w = p.window;
  for (const o of others) {
    if (windowOverlaps(o, w.from, w.to ?? '9999-12-31')) throw new PayrollExclusionOverlapError(o.from, o.to);
    if ((o.to !== null && dayAfterIso(o.to) === w.from) || (w.to !== null && dayAfterIso(w.to) === o.from)) {
      throw new PayrollExclusionAdjacentError(o.from, o.to);
    }
  }
  const all = [...others.map((o) => ({ from: o.from, to: o.to })), w];
  const months = [...new Set([w.from.slice(0, 7), ...(w.to ? [w.to.slice(0, 7)] : [])])].sort();
  const paidByMonth = new Map<string, ReturnType<typeof paidWindowFor>>();
  for (const month of months) {
    const { start, end } = monthBoundsOf(month);
    const paid = paidWindowFor(start, end, all);
    if (paid.kind === 'split') throw new PayrollExclusionSplitMonthError(month);
    paidByMonth.set(month, paid);
  }
  // A month the employee moved company in: the days left paid must include at least one day THIS company employs them,
  // or the run would have nobody's days to pay. Extending the exclusion to the whole month is the way to say "none".
  const partial = months.filter((m) => paidByMonth.get(m)?.kind === 'window');
  if (partial.length) {
    const own = await companyDaysByMonthTx(tx, p.employmentId, p.companyId, partial);
    for (const month of partial) {
      const paid = paidByMonth.get(month) as { kind: 'window'; from: string; to: string };
      const spans = own.get(month);
      // spans null: the company holds the month throughout; empty: it employs them on no day of it (not in its run).
      if (spans && spans.length > 0 && !spans.some((s) => s.from <= paid.to && s.to >= paid.from)) throw new PayrollExclusionNoPaidDaysError(month);
    }
  }
}

/**
 * The days of each month the company employs this employment, from the dated company history (null for a month it
 * holds the employment throughout, the ordinary case). One history read for all the months.
 */
async function companyDaysByMonthTx(tx: Tx, employmentId: string, companyId: string, months: readonly string[]): Promise<Map<string, { from: string; to: string }[] | null>> {
  const out = new Map<string, { from: string; to: string }[] | null>();
  const [row] = await tx.select({ companyId: employment.companyId }).from(employment).where(eq(employment.id, employmentId)).limit(1);
  if (!row || months.length === 0) return out;
  const first = monthBoundsOf(months[0]).start, last = monthBoundsOf(months[months.length - 1]).end;
  const segs = (await companySegmentsForPeriodBulk(tx, [employmentId], first, last, new Map([[employmentId, row.companyId]]))).get(employmentId) ?? [];
  for (const month of months) {
    const { start, end } = monthBoundsOf(month);
    const inMonth = segs.filter((s) => s.from <= end && s.to >= start);
    if (inMonth.length <= 1 && (inMonth.length === 0 || inMonth[0].companyId === companyId)) { out.set(month, null); continue; }
    out.set(month, inMonth.filter((s) => s.companyId === companyId).map((s) => ({ from: s.from < start ? start : s.from, to: s.to > end ? end : s.to })));
  }
  return out;
}

/**
 * The processed (not closed) runs that paid the employee for a month any of these windows touches become Reprocess
 * Required — only runs of the exclusion's own company; then the read-only notice of CLOSED runs of this company that
 * paid them in the same months. One read each, by the payslip's employment index.
 */
async function markAndNoticeTx(tx: Tx, ctx: SessionContext, p: { employmentId: string; companyId: string; windows: readonly ExclusionWindow[] }): Promise<ClosedRunNotice[]> {
  const from = p.windows.map((w) => w.from).sort()[0];
  const open = p.windows.some((w) => w.to === null);
  const lastDay = open ? null : p.windows.map((w) => w.to as string).sort().at(-1)!;
  // Only runs of the exclusion's OWN company that paid THIS employment in the months the windows touch: an exclusion
  // in one company never marks another company's run (a transferred employee's other employer pays them as before).
  // One read; the marks go through the shared set-based owner (same status rules, lock order and events).
  const { markBatchesNeedRecalcTx } = await import('./payroll');
  const runs = await tx.execute<{ id: string }>(sql`
    select distinct b.id from payroll_batch b
    where b.tenant_id = ${ctx.tenantId}::uuid and b.company_id = ${p.companyId}::uuid and b.status in ('processed', 'processing')
      and b.pay_period >= ${from.slice(0, 7)} ${lastDay ? sql`and b.pay_period <= ${lastDay.slice(0, 7)}` : sql``}
      and exists (select 1 from payslip ps where ps.batch_id = b.id and ps.employment_id = ${p.employmentId}::uuid)
    order by b.id`);
  await markBatchesNeedRecalcTx(tx, ctx, Array.from(runs).map((r) => ({ batchId: r.id, employmentIds: [p.employmentId], category: 'payroll_exclusion' as const })));
  return Array.from(
    await tx.execute<ClosedRunNotice>(sql`
      select b.id as "batchId", b.pay_period as "payPeriod", b.run_type::text as "runType"
      from payroll_batch b
      where b.tenant_id = ${ctx.tenantId}::uuid and b.company_id = ${p.companyId}::uuid and b.status = 'closed'
        and b.pay_period >= ${from.slice(0, 7)} ${lastDay ? sql`and b.pay_period <= ${lastDay.slice(0, 7)}` : sql``}
        and exists (select 1 from payslip ps where ps.batch_id = b.id and ps.employment_id = ${p.employmentId}::uuid)
      order by b.pay_period, b.run_seq, b.id limit 60`),
  );
}

type StoredExclusion = { id: string; employmentId: string; companyId: string; from: string; to: string | null; reason: string };

/** Load a live exclusion for change, under the Access lock, the company check, the key and the inputs lock. */
async function loadForWriteTx(tx: Tx, ctx: SessionContext, id: string, key: PayrollPermissionKey, scope: readonly string[] | undefined): Promise<StoredExclusion> {
  if (!UUID.test(id)) throw new PayrollExclusionNotFoundError();
  await lockAccessConfigurationTx(tx, ctx.tenantId);
  const [probe] = await tx
    .select({ employmentId: payrollExclusion.employmentId, companyId: payrollExclusion.companyId })
    .from(payrollExclusion)
    .where(and(eq(payrollExclusion.id, id), isNull(payrollExclusion.removedAt)))
    .limit(1);
  if (!probe) throw new PayrollExclusionNotFoundError();
  await assertCompanyTx(tx, ctx, probe.companyId, scope);
  await assertPermissionTx(tx, ctx, key, probe.companyId);
  await lockPayrollInputsTx(tx, { employmentIds: [probe.employmentId] });
  const [row] = await tx
    .select({
      id: payrollExclusion.id, employmentId: payrollExclusion.employmentId, companyId: payrollExclusion.companyId,
      from: payrollExclusion.effectiveFrom, to: payrollExclusion.effectiveTo, reason: payrollExclusion.reason,
    })
    .from(payrollExclusion)
    .where(and(eq(payrollExclusion.id, id), isNull(payrollExclusion.removedAt)))
    .for('update')
    .limit(1);
  if (!row) throw new PayrollExclusionNotFoundError();
  return row;
}

function validated(p: { from: string; to?: string | null; reason: string }) {
  const v = validateExclusionInput({ from: p.from, to: p.to ?? null, reason: p.reason });
  if (!v.ok) throw new PayrollExclusionInputError(v.problem);
  return v;
}
const userOf = (ctx: SessionContext) => (ctx.userId && UUID.test(ctx.userId) ? ctx.userId : null);

/** Add Employee: exclude one employment of `companyId` from payroll from `from` to `to` (INCLUSIVE; null = until removed). */
export async function addPayrollExclusion(
  ctx: SessionContext,
  p: { companyId: string; employmentId: string; from: string; to?: string | null; reason: string } & ScopeOption,
): Promise<PayrollExclusionCommandResult> {
  const v = validated(p);
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    await assertCompanyTx(tx, ctx, p.companyId, p.companyIds);
    await assertPermissionTx(tx, ctx, 'payroll.exclusion.add', p.companyId);
    await assertInCompanyOnTx(tx, ctx, p.employmentId, p.companyId, v.from);
    await lockPayrollInputsTx(tx, { employmentIds: [p.employmentId] });
    const window = { from: v.from, to: v.to };
    await assertShapeTx(tx, { employmentId: p.employmentId, companyId: p.companyId, window });
    try {
      const [row] = await tx
        .insert(payrollExclusion)
        .values({
          tenantId: ctx.tenantId, companyId: p.companyId, employmentId: p.employmentId,
          effectiveFrom: v.from, effectiveTo: v.to, reason: v.reason, createdBy: userOf(ctx), updatedBy: userOf(ctx),
        })
        .returning({ id: payrollExclusion.id });
      await appendEvent(tx, {
        tenantId: ctx.tenantId, aggregateType: 'payroll-exclusion', aggregateId: row.id, eventType: 'payroll-exclusion.created',
        actor: actorOf(ctx), subjectEmploymentId: p.employmentId,
        payload: { companyId: p.companyId, employmentId: p.employmentId, effectiveFrom: v.from, effectiveTo: v.to, reason: v.reason },
      });
      const closedRuns = await markAndNoticeTx(tx, ctx, { employmentId: p.employmentId, companyId: p.companyId, windows: [window] });
      return { id: row.id, closedRuns };
    } catch (e) {
      if (isExclusionViolation(e)) throw new PayrollExclusionOverlapError(v.from, v.to);
      throw e;
    }
  });
}

/** Edit the dates and reason of a live exclusion. Nothing changed writes nothing. */
export async function editPayrollExclusion(
  ctx: SessionContext,
  p: { id: string; from: string; to?: string | null; reason: string } & ScopeOption,
): Promise<PayrollExclusionCommandResult & { changed: boolean }> {
  const v = validated(p);
  return withTenant(ctx, async (tx) => {
    const existing = await loadForWriteTx(tx, ctx, p.id, 'payroll.exclusion.edit', p.companyIds);
    if (existing.from === v.from && existing.to === v.to && existing.reason === v.reason) return { id: existing.id, closedRuns: [], changed: false };
    if (existing.from !== v.from) await assertInCompanyOnTx(tx, ctx, existing.employmentId, existing.companyId, v.from);
    const window = { from: v.from, to: v.to };
    await assertShapeTx(tx, { employmentId: existing.employmentId, companyId: existing.companyId, window, exceptId: existing.id });
    try {
      await tx
        .update(payrollExclusion)
        .set({ effectiveFrom: v.from, effectiveTo: v.to, reason: v.reason, updatedBy: userOf(ctx), updatedAt: new Date() })
        .where(eq(payrollExclusion.id, existing.id));
      await appendEvent(tx, {
        tenantId: ctx.tenantId, aggregateType: 'payroll-exclusion', aggregateId: existing.id, eventType: 'payroll-exclusion.updated',
        actor: actorOf(ctx), subjectEmploymentId: existing.employmentId,
        payload: {
          companyId: existing.companyId, employmentId: existing.employmentId,
          before: { effectiveFrom: existing.from, effectiveTo: existing.to, reason: existing.reason },
          after: { effectiveFrom: v.from, effectiveTo: v.to, reason: v.reason },
        },
      });
      // The union of the old and new windows: a month the change no longer covers needs paying (or re-prorating).
      const closedRuns = await markAndNoticeTx(tx, ctx, {
        employmentId: existing.employmentId, companyId: existing.companyId, windows: [{ from: existing.from, to: existing.to }, window],
      });
      return { id: existing.id, closedRuns, changed: true };
    } catch (e) {
      if (isExclusionViolation(e)) throw new PayrollExclusionOverlapError(v.from, v.to);
      throw e;
    }
  });
}

/** Remove (soft): the row stays, with who removed it and why, and the Removed filter shows it. */
export async function removePayrollExclusion(
  ctx: SessionContext,
  p: { id: string; reason?: string | null } & ScopeOption,
): Promise<PayrollExclusionCommandResult> {
  const reason = (p.reason ?? '').trim();
  if (reason.length > 500) throw new PayrollExclusionInputError('reasonTooLong');
  return withTenant(ctx, async (tx) => {
    const existing = await loadForWriteTx(tx, ctx, p.id, 'payroll.exclusion.remove', p.companyIds);
    await tx
      .update(payrollExclusion)
      .set({ removedAt: new Date(), removedBy: userOf(ctx), removeReason: reason || null, updatedBy: userOf(ctx), updatedAt: new Date() })
      .where(eq(payrollExclusion.id, existing.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'payroll-exclusion', aggregateId: existing.id, eventType: 'payroll-exclusion.removed',
      actor: actorOf(ctx), subjectEmploymentId: existing.employmentId,
      payload: {
        companyId: existing.companyId, employmentId: existing.employmentId,
        before: { effectiveFrom: existing.from, effectiveTo: existing.to, reason: existing.reason }, removeReason: reason || null,
      },
    });
    const closedRuns = await markAndNoticeTx(tx, ctx, {
      employmentId: existing.employmentId, companyId: existing.companyId, windows: [{ from: existing.from, to: existing.to }],
    });
    return { id: existing.id, closedRuns };
  });
}

// ── Reads ───────────────────────────────────────────────────────────────────────────────────────────────────────

export type PayrollExclusionListRow = {
  id: string;
  employmentId: string;
  employeeCode: string | null;
  employeeName: string;
  companyId: string;
  company: string;
  department: string | null;
  position: string | null;
  /** Basic salary effective today (text, 2 dp), null when none. Shown, never calculated with. */
  basicSalary: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  reason: string;
  status: PayrollExclusionStatus;
  removeReason: string | null;
  lastUpdatedBy: string | null;
  lastUpdatedAt: Date;
};
export type PayrollExclusionListFilter = {
  companyIds: readonly string[];
  /** null = every status (Removed included). */
  status: PayrollExclusionStatus | null;
  search?: string;
  /** 'YYYY-MM': only exclusions in effect for some day of that month (the run page's View link). */
  period?: string | null;
  today?: string;
};
export type PayrollExclusionStatusCounts = Record<PayrollExclusionStatus, { count: number; capped: boolean }>;

function listPopulation(p: PayrollExclusionListFilter, today: string, withStatus: boolean) {
  const companies = uuidArrayParam(p.companyIds.filter((id) => UUID.test(id)));
  const needle = (p.search ?? '').trim();
  const folded = foldEmployeeCode(needle);
  const pattern = '%' + needle.replace(/[\\%_]/g, '\\$&') + '%';
  const searchSql = needle
    ? sql`and (pe.full_name ilike ${pattern} or e.employee_code ilike ${pattern}
        or (${folded} <> '' and position(${folded} in regexp_replace(lower(coalesce(e.employee_code, '')), '[[:space:]._-]', '', 'g')) > 0))`
    : sql``;
  const period = p.period && PERIOD.test(p.period) ? monthBoundsOf(p.period) : null;
  const periodSql = period ? sql`and x.effective_from <= ${period.end}::date and (x.effective_to is null or x.effective_to >= ${period.start}::date)` : sql``;
  const statusSql = !withStatus || p.status === null
    ? sql``
    : p.status === 'removed'
      ? sql`and x.removed_at is not null`
      : p.status === 'expired'
        ? sql`and x.removed_at is null and x.effective_to < ${today}::date`
        : sql`and x.removed_at is null and (x.effective_to is null or x.effective_to >= ${today}::date)`;
  return sql`
    from payroll_exclusion x
    join employment e on e.id = x.employment_id and e.tenant_id = x.tenant_id
    join person pe on pe.id = e.person_id and pe.tenant_id = e.tenant_id
    join company c on c.id = x.company_id and c.tenant_id = x.tenant_id
    where x.company_id = any(${companies}) ${periodSql} ${searchSql} ${statusSql}`;
}

/**
 * The Payroll Exclusion list: one keyset page (Effective From newest first, then id) and a capped count, under the
 * session's own row security (a payroll administrator of the row's company, asked once per statement). Department and
 * Position come from the current assignment, Basic Salary from the compensation effective today, Last Updated By from the
 * user who last added, changed or removed the row — all joined for the page's rows only.
 */
export async function listPayrollExclusions(
  ctx: SessionContext,
  p: PayrollExclusionListFilter & { page: Pick<KeysetPageQuery, 'limit' | 'after' | 'before' | 'last' | 'exactCount' | 'size'> },
): Promise<{ rows: PayrollExclusionListRow[] } & KeysetRead> {
  const today = p.today ?? todayInKualaLumpur();
  const population = listPopulation(p, today, true);
  type Fetched = Omit<PayrollExclusionListRow, 'status' | 'lastUpdatedAt'> & { removedAt: unknown; lastUpdatedAt: Date | string };
  return withTenant(
    ctx,
    async (tx) => {
      const read = async (cursor: Pick<KeysetPageQuery, 'after' | 'before' | 'last'>) => {
        const backwards = cursor.before !== undefined || cursor.last;
        const anchorOf = (id: string) => sql`(select ax.effective_from, ax.id from payroll_exclusion ax where ax.id = ${id}::uuid)`;
        const seek = cursor.after
          ? sql`and (x.effective_from, x.id) < ${anchorOf(cursor.after)}`
          : cursor.before
            ? sql`and (x.effective_from, x.id) > ${anchorOf(cursor.before)}`
            : sql``;
        const order = backwards ? sql`x.effective_from asc, x.id asc` : sql`x.effective_from desc, x.id desc`;
        return Array.from(
          await tx.execute<Fetched>(sql`
            with page as (
              select x.id, x.employment_id, x.company_id, x.effective_from, x.effective_to, x.reason, x.removed_at, x.remove_reason,
                coalesce(x.removed_by, x.updated_by, x.created_by) as last_by, greatest(x.updated_at, coalesce(x.removed_at, x.updated_at)) as last_at,
                e.employee_code, pe.full_name, c.legal_name
              ${population} ${seek} order by ${order} limit ${keysetReadLimit(p.page)})
            select page.id, page.employment_id as "employmentId", page.employee_code as "employeeCode", page.full_name as "employeeName",
              page.company_id as "companyId", page.legal_name as company, d.name as department, pos.title as position,
              k.basic_salary::text as "basicSalary", page.effective_from::text as "effectiveFrom", page.effective_to::text as "effectiveTo",
              page.reason, page.removed_at as "removedAt", page.remove_reason as "removeReason", up.full_name as "lastUpdatedBy",
              page.last_at as "lastUpdatedAt"
            from page
            left join assignment a on a.employment_id = page.employment_id and a.valid_to is null and a.superseded_at is null
            left join department d on d.id = a.department_id
            left join position pos on pos.id = a.position_id
            left join lateral (select k.basic_salary from compensation k where k.employment_id = page.employment_id and k.superseded_at is null
              and k.valid_from <= ${today}::date and (k.valid_to is null or k.valid_to > ${today}::date) order by k.valid_from desc limit 1) k on true
            left join app_user au on au.id = page.last_by
            left join person up on up.id = au.person_id
            order by ${backwards ? sql`page.effective_from asc, page.id asc` : sql`page.effective_from desc, page.id desc`}`),
        );
      };
      const cursor = { after: p.page.after, before: p.page.before, last: p.page.last };
      let fetched = await read(cursor);
      let anchorFound = true;
      if (fetched.length === 0 && (p.page.after || p.page.before)) {
        anchorFound = false;
        fetched = await read({ last: false });
      }
      const page = keysetSlice(fetched, { ...(anchorFound ? cursor : { last: false }), limit: p.page.limit }, anchorFound);
      const cap = listCountCap(p.page.size);
      const [counted] = await tx.execute<{ n: number }>(
        p.page.exactCount
          ? sql`select count(*)::int as n ${population}`
          : sql`select count(*)::int as n from (select 1 ${population} limit ${cap + 1}) bounded`,
      );
      const rows = page.rows.map(({ removedAt, lastUpdatedAt, ...r }): PayrollExclusionListRow => ({
        ...r,
        status: payrollExclusionStatus({ effectiveTo: r.effectiveTo, removedAt }, today),
        lastUpdatedAt: lastUpdatedAt instanceof Date ? lastUpdatedAt : new Date(lastUpdatedAt),
      }));
      return { rows, total: cappedTotal(Number(counted?.n ?? 0), cap, p.page.exactCount), hasPrev: page.hasPrev, hasNext: page.hasNext, anchorFound };
    },
    { readOnlySnapshot: true },
  );
}

/** The status tabs' counts for the same company, search and period filters: one bounded statement ("1,000+"). */
export function payrollExclusionStatusCounts(ctx: SessionContext, p: Omit<PayrollExclusionListFilter, 'status'>): Promise<PayrollExclusionStatusCounts> {
  const today = p.today ?? todayInKualaLumpur();
  const population = listPopulation({ ...p, status: null }, today, false);
  const cap = listCountCap(25);
  return withTenant(
    ctx,
    async (tx) => {
      const [row] = await tx.execute<{ active: number; expired: number; removed: number }>(sql`
        select count(*) filter (where s = 'active')::int as active, count(*) filter (where s = 'expired')::int as expired,
          count(*) filter (where s = 'removed')::int as removed
        from (select case when x.removed_at is not null then 'removed' when x.effective_to < ${today}::date then 'expired' else 'active' end as s
          ${population} limit ${cap * 3 + 3}) bounded`);
      const one = (n: number) => cappedTotal(Math.min(Number(n ?? 0), cap + 1), cap, false);
      return { active: one(row?.active ?? 0), expired: one(row?.expired ?? 0), removed: one(row?.removed ?? 0) };
    },
    { readOnlySnapshot: true },
  );
}

/** One row's change history (the View dialog), newest first, from its domain events, with the actor's name. */
export type PayrollExclusionHistoryEntry = {
  id: string;
  exclusionId: string;
  eventType: 'payroll-exclusion.created' | 'payroll-exclusion.updated' | 'payroll-exclusion.removed';
  actorName: string | null;
  at: Date;
  payload: Record<string, unknown>;
};
export const PAYROLL_EXCLUSION_HISTORY_LIMIT = 200;
/**
 * The change history of the page's rows (one read by their ids, bounded). Readable where the exclusion is: the ids are
 * first narrowed to rows this session can read under payroll_exclusion's own row security.
 */
/**
 * Board 6c833a14 — which row actions the list shows: Edit where this session holds payroll.exclusion.edit for the row's
 * company, Remove where it holds payroll.exclusion.remove (and Add for the company filter). The services still refuse a
 * write without the key; this only hides what would be refused. One read-only snapshot, four statements whatever
 * the number of companies: the payroll-administration set (board 34beedcd: the writers refuse a company this session does
 * not administer for payroll, so no flag is offered there either), then resolvePayrollPermissionsTx.
 */
export function payrollExclusionActionsAllowed(ctx: SessionContext, companyIds: readonly string[]): Promise<Map<string, { add: boolean; edit: boolean; remove: boolean }>> {
  const ids = [...new Set(companyIds.filter((id) => UUID.test(id)))];
  if (ids.length === 0) return Promise.resolve(new Map());
  return withTenant(
    ctx,
    async (tx) => {
      const administered = new Set(Array.from(await tx.execute<{ id: string }>(sql`select c.id::text as id from company c
        where c.id = any(${uuidArrayParam(ids)}) and c.id = any((select app.payroll_admin_company_ids())::uuid[])`)).map((r) => r.id));
      const { resolvePayrollPermissionsTx } = await import('./payroll');
      const allowed = await resolvePayrollPermissionsTx(tx, ctx, ['payroll.exclusion.add', 'payroll.exclusion.edit', 'payroll.exclusion.remove'], ids);
      return new Map(ids.map((id) => [id, {
        add: administered.has(id) && allowed.get(`${id}|payroll.exclusion.add`) === true,
        edit: administered.has(id) && allowed.get(`${id}|payroll.exclusion.edit`) === true,
        remove: administered.has(id) && allowed.get(`${id}|payroll.exclusion.remove`) === true,
      }]));
    },
    { readOnlySnapshot: true },
  );
}

export function listPayrollExclusionHistory(ctx: SessionContext, ids: readonly string[]): Promise<PayrollExclusionHistoryEntry[]> {
  const valid = ids.filter((id) => UUID.test(id));
  if (valid.length === 0) return Promise.resolve([]);
  return withTenant(
    ctx,
    async (tx) =>
      Array.from(
        await tx.execute<PayrollExclusionHistoryEntry>(sql`
          select ev.id, ev.aggregate_id as "exclusionId", ev.event_type as "eventType", ap.full_name as "actorName", ev.occurred_at as at, ev.payload
          from domain_event ev
          left join app_user au on ev.actor_type = 'user' and au.id = ev.actor_id
          left join person ap on ap.id = au.person_id
          where ev.tenant_id = ${ctx.tenantId}::uuid and ev.aggregate_type = 'payroll-exclusion'
            and ev.aggregate_id in (select x.id from payroll_exclusion x where x.id = any(${uuidArrayParam(valid)}))
          order by ev.occurred_at desc, ev.id desc limit ${PAYROLL_EXCLUSION_HISTORY_LIMIT}`),
      ).map((r) => ({
        ...r,
        payload: (typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload) as Record<string, unknown>,
        at: r.at instanceof Date ? r.at : new Date(r.at),
      })),
    { readOnlySnapshot: true },
  );
}

/**
 * The run page's count: employees of the run's company the base population takes (employed, with the company, in the
 * month) whom an exclusion takes out for the whole month, and those it leaves paid for only part of it. One statement.
 */
export async function payrollExclusionRunCountTx(
  tx: Tx,
  run: { companyId: string; payPeriod: string; runType?: string | null; payrollCycleId?: string | null; scope?: unknown; id?: string },
  enabled: boolean,
): Promise<{ excluded: number; partial: number }> {
  const { payrollEmploymentBasePredicate, payrollExclusionCoversPeriod } = await import('./payroll-employment-eligibility');
  const { resolveBatchScopeFilter } = await import('./payroll');
  // The run's own scope (departments / chosen employees), exactly as batchScopeHeadcount and generation apply it, so
  // the count names only people this run would otherwise pay.
  const { filter: scopeFilter } = await resolveBatchScopeFilter(tx, (run.scope ?? null) as Parameters<typeof resolveBatchScopeFilter>[1]);
  const { start, end } = monthBoundsOf(run.payPeriod);
  // Built as its own fragment: drizzle drops the table name from columns written directly in a single-table selection,
  // which inside this EXISTS would bind employment's columns to payroll_exclusion's.
  const touchesMonth = sql`exists(select 1 from payroll_exclusion px
    where px.tenant_id = ${employment.tenantId} and px.employment_id = ${employment.id} and px.company_id = ${run.companyId}::uuid
      and px.removed_at is null and px.effective_from <= ${end}::date and (px.effective_to is null or px.effective_to >= ${start}::date))`;
  const [row] = await tx
    .select({
      excluded: sql<number>`count(*) filter (where ${payrollExclusionCoversPeriod(run)})::int`,
      partial: sql<number>`count(*) filter (where not ${payrollExclusionCoversPeriod(run)} and ${touchesMonth})::int`,
    })
    .from(employment)
    .where(and(payrollEmploymentBasePredicate(run as Parameters<typeof payrollEmploymentBasePredicate>[0], enabled), scopeFilter));
  return { excluded: Number(row?.excluded ?? 0), partial: Number(row?.partial ?? 0) };
}

/**
 * The run page's "Excluded from payroll" cell for a draft run: the run's company and month counted by
 * payrollExclusionRunCountTx, in one read-only snapshot (the run row and one count). Null when the run is not readable.
 */
export function payrollExclusionRunCount(ctx: SessionContext, batchId: string): Promise<{ excluded: number; partial: number; companyId: string; payPeriod: string } | null> {
  if (!UUID.test(batchId)) return Promise.resolve(null);
  return withTenant(
    ctx,
    async (tx) => {
      const [run] = await tx
        .select({ id: payrollBatch.id, companyId: payrollBatch.companyId, payPeriod: payrollBatch.payPeriod, runType: payrollBatch.runType, payrollCycleId: payrollBatch.payrollCycleId, scope: payrollBatch.scope })
        .from(payrollBatch)
        .where(eq(payrollBatch.id, batchId))
        .limit(1);
      if (!run) return null;
      const counts = await payrollExclusionRunCountTx(tx, run, settingEnabled(ctx, 'payroll.individual_txn_pay_enabled'));
      return { ...counts, companyId: run.companyId, payPeriod: run.payPeriod };
    },
    { readOnlySnapshot: true },
  );
}

/**
 * Generation's read (core/payroll.ts generatePayslipsTx): for the run's employees, the days of the month this employer
 * still PAYS once the live exclusions starting or ending inside it are taken out, intersected with the employee's entity
 * segment when they moved company this month. ONE statement for the whole run. Returns only employees whose paid window
 * is narrower than the period (sparse, like the segment map): everyone else is untouched, byte for byte. A window the
 * save refuses (paid days on both sides) or an empty intersection with the company's days refuses the run by name
 * (PayrollExclusionUnpayableMonthError); it is never paid unnarrowed.
 */
export async function payrollExclusionPayWindowsTx(
  tx: Tx,
  p: { companyId: string; employmentIds: readonly string[]; periodStart: string; periodEnd: string; segments: ReadonlyMap<string, { from: string; to: string }> },
): Promise<{ windows: Map<string, { from: string; to: string }>; unpayable: string[] }> {
  const windows = new Map(p.segments);
  const unpayable: string[] = [];
  if (p.employmentIds.length === 0) return { windows, unpayable };
  const rows = await tx
    .select({ employmentId: payrollExclusion.employmentId, from: payrollExclusion.effectiveFrom, to: payrollExclusion.effectiveTo })
    .from(payrollExclusion)
    .where(sql`${payrollExclusion.employmentId} = any(${uuidArrayParam([...p.employmentIds])}) and ${payrollExclusion.companyId} = ${p.companyId}::uuid
      and ${payrollExclusion.removedAt} is null and ${payrollExclusion.effectiveFrom} <= ${p.periodEnd}::date
      and (${payrollExclusion.effectiveTo} is null or ${payrollExclusion.effectiveTo} >= ${p.periodStart}::date)`);
  const byEmp = new Map<string, ExclusionWindow[]>();
  for (const r of rows) byEmp.set(r.employmentId, [...(byEmp.get(r.employmentId) ?? []), { from: r.from, to: r.to }]);
  for (const [employmentId, list] of byEmp) {
    const paid = paidWindowFor(p.periodStart, p.periodEnd, list);
    if (paid.kind === 'full') continue;
    if (paid.kind !== 'window') {
      unpayable.push(employmentId);
      continue;
    }
    const seg = p.segments.get(employmentId);
    const from = seg && seg.from > paid.from ? seg.from : paid.from;
    const to = seg && seg.to < paid.to ? seg.to : paid.to;
    if (from > to) {
      unpayable.push(employmentId);
      continue;
    }
    windows.set(employmentId, { from, to });
  }
  // Never an unnarrowed month: an exclusion that leaves no day this company pays (a company move recorded after the save)
  // or paid days on both sides stops the run by name, listing who to fix.
  if (unpayable.length) {
    const named = await tx.select({ code: employment.employeeCode, id: employment.id }).from(employment)
      .where(sql`${employment.id} = any(${uuidArrayParam(unpayable)})`).orderBy(employment.employeeCode);
    throw new PayrollExclusionUnpayableMonthError(p.periodStart.slice(0, 7), named.map((r) => r.code ?? r.id));
  }
  return { windows, unpayable };
}

/** Is the employment excluded from `companyId`'s payroll for the whole of `period`? (one-off transaction refusal) */
/**
 * Board 6c833a14 — the live Payroll Exclusion windows of `companyId` over [from, to] for these employments, for per-day
 * pay engines (the attendance allowance engine) that walk each date: a covered date is skipped exactly as a date the
 * employment does not belong to the company. One statement.
 */
export async function payrollExclusionWindowsTx(tx: Tx, p: { companyId: string; employmentIds: readonly string[]; from: string; to: string }): Promise<Map<string, { from: string; to: string | null }[]>> {
  const windows = await payrollExclusionWindowsByCompanyTx(tx, { ...p, companyIds: [p.companyId] });
  return new Map([...windows].map(([key, rows]) => [key.split('|')[0], rows] as const));
}
/** The same windows for several companies at once, by `employmentId|companyId` (board 77cc26d7). One statement. */
export async function payrollExclusionWindowsByCompanyTx(tx: Tx, p: { companyIds: readonly string[]; employmentIds: readonly string[]; from: string; to: string }): Promise<Map<string, { from: string; to: string | null }[]>> {
  const out = new Map<string, { from: string; to: string | null }[]>();
  const ids = p.employmentIds.filter((id) => UUID.test(id)), companies = p.companyIds.filter((id) => UUID.test(id));
  if (ids.length === 0 || companies.length === 0) return out;
  const rows = await tx.execute<{ key: string; from: string; to: string | null }>(sql`
    select x.employment_id::text || '|' || x.company_id::text as key, x.effective_from::text as "from", x.effective_to::text as "to" from payroll_exclusion x
    where x.employment_id = any(${uuidArrayParam(ids)}) and x.company_id = any(${uuidArrayParam(companies)}) and x.removed_at is null
      and x.effective_from <= ${p.to}::date and (x.effective_to is null or x.effective_to >= ${p.from}::date)
    order by x.employment_id, x.company_id, x.effective_from`);
  for (const r of Array.from(rows)) out.set(r.key, [...(out.get(r.key) ?? []), { from: r.from, to: r.to }]);
  return out;
}
/** Does one of these windows cover `date`? */
export function payrollExclusionWindowCovers(windows: readonly { from: string; to: string | null }[] | undefined, date: string): boolean {
  return !!windows?.some((w) => w.from <= date && (w.to === null || w.to >= date));
}

/**
 * Board 6c833a14 — which of these (employment, day) pairs a live Payroll Exclusion of `companyId` covers, as
 * "employmentId|YYYY-MM-DD" keys. One statement for any number of pairs (unnest), for the formula overtime cash
 * path, which pays settled days one by one: a day the company does not pay is refused by name ('coverage'), the same
 * refusal as a day another company owns.
 */
export async function payrollExcludedDaysTx(tx: Tx, p: { companyId: string; days: readonly { employmentId: string; date: string }[] }): Promise<Set<string>> {
  const days = p.days.filter((d) => UUID.test(d.employmentId) && /^\d{4}-\d{2}-\d{2}$/.test(d.date));
  if (days.length === 0 || !UUID.test(p.companyId)) return new Set();
  const rows = await tx.execute<{ id: string; day: string }>(sql`
    select d.employment_id::text as id, d.day::text as day
    from unnest(${uuidArrayParam(days.map((d) => d.employmentId))}, ${`{${days.map((d) => d.date).join(',')}}`}::date[]) as d(employment_id, day)
    where exists(select 1 from payroll_exclusion x where x.employment_id = d.employment_id and x.company_id = ${p.companyId}::uuid
      and x.removed_at is null and x.effective_from <= d.day and (x.effective_to is null or x.effective_to >= d.day))`);
  return new Set(Array.from(rows).map((r) => `${r.id}|${r.day}`));
}

export async function payrollExclusionCoversPeriodTx(tx: Tx, p: { employmentIds: readonly string[]; companyId: string | null; period: string }): Promise<Set<string>> {
  if (p.employmentIds.length === 0 || !PERIOD.test(p.period)) return new Set();
  const { start, end } = monthBoundsOf(p.period);
  const rows = await tx.execute<{ id: string }>(sql`
    select distinct x.employment_id as id from payroll_exclusion x
    where x.employment_id = any(${uuidArrayParam([...p.employmentIds])}) and x.removed_at is null
      ${p.companyId ? sql`and x.company_id = ${p.companyId}::uuid` : sql`and x.company_id = (select e.company_id from employment e where e.id = x.employment_id)`}
      and x.effective_from <= ${start}::date and (x.effective_to is null or x.effective_to >= ${end}::date)`);
  return new Set(rows.map((r) => r.id));
}

/**
 * The Add/Edit dialog's facts for one chosen employee in one company: department, position and basic salary today, and
 * what normally runs through payroll that would wait while they are excluded (an active loan, a CP38 order, zakat, a
 * fixed item, an approved claim not yet paid). One statement; booleans only, never an amount.
 */
export type PayrollExclusionEmployeeFacts = {
  employmentId: string;
  department: string | null;
  position: string | null;
  basicSalary: string | null;
  warnings: { loan: boolean; cp38: boolean; zakat: boolean; fixedItem: boolean; claim: boolean };
};
export function payrollExclusionEmployeeFacts(
  ctx: SessionContext,
  p: { employmentId: string; companyId: string; from?: string | null } & ScopeOption,
): Promise<PayrollExclusionEmployeeFacts | null> {
  if (!UUID.test(p.employmentId) || !UUID.test(p.companyId) || (p.companyIds && !p.companyIds.includes(p.companyId))) return Promise.resolve(null);
  const today = todayInKualaLumpur();
  const from = p.from && /^\d{4}-\d{2}-\d{2}$/.test(p.from) ? p.from : today;
  return withTenant(
    ctx,
    async (tx) => {
      const [row] = await tx.execute<{
        employmentId: string; department: string | null; position: string | null; basicSalary: string | null;
        loan: boolean; cp38: boolean; zakat: boolean; fixedItem: boolean; claim: boolean;
      }>(sql`
        select e.id as "employmentId", d.name as department, pos.title as position,
          (select k.basic_salary::text from compensation k where k.employment_id = e.id and k.superseded_at is null
            and k.valid_from <= ${today}::date and (k.valid_to is null or k.valid_to > ${today}::date) order by k.valid_from desc limit 1) as "basicSalary",
          exists(select 1 from employee_loan l where l.employment_id = e.id and l.status = 'active') as loan,
          exists(select 1 from employee_cp38 r where r.employment_id = e.id and r.superseded_at is null
            and (r.valid_to is null or r.valid_to > ${from}::date)) as cp38,
          exists(select 1 from employee_statutory_my z where z.person_id = e.person_id and z.zakat_active) as zakat,
          exists(select 1 from employment_pay_component f where f.employment_id = e.id and f.superseded_at is null
            and (f.valid_to is null or f.valid_to > ${from}::date)) as "fixedItem",
          exists(select 1 from claim_request q where q.employment_id = e.id and q.status = 'approved' and q.paid_at is null) as claim
        from employment e
        left join assignment a on a.employment_id = e.id and a.valid_to is null and a.superseded_at is null
        left join department d on d.id = a.department_id
        left join position pos on pos.id = a.position_id
        where e.id = ${p.employmentId}::uuid and e.tenant_id = ${ctx.tenantId}::uuid
          and app.can_admin_payroll_for(${p.companyId}::uuid) and ${employedByCompanyDuringRaw(p.companyId, from)}`);
      if (!row) return null;
      return {
        employmentId: row.employmentId, department: row.department, position: row.position, basicSalary: row.basicSalary,
        warnings: { loan: row.loan === true, cp38: row.cp38 === true, zakat: row.zakat === true, fixedItem: row.fixedItem === true, claim: row.claim === true },
      };
    },
    { readOnlySnapshot: true },
  );
}
/** employedByCompanyDuring for a raw `e` alias (the facts read is written in SQL). */
function employedByCompanyDuringRaw(companyId: string, on: string) {
  return sql`(e.company_id = ${companyId}::uuid or exists(select 1 from assignment ca where ca.employment_id = e.id and ca.superseded_at is null
    and ca.company_id = ${companyId}::uuid and ca.valid_from <= ${on}::date and (ca.valid_to is null or ca.valid_to > ${on}::date)))`;
}

/**
 * Salary payroll loop: the employments of these (company, month) pairs that a live exclusion touches on ANY day of the
 * month — or of the month before, the net swing's comparison month. Key `${employmentId}:${period}`. One statement.
 */
export async function payrollExcludedForSwingsTx(tx: Tx, p: { companyIds: readonly string[]; periods: readonly string[] }): Promise<Set<string>> {
  const periods = [...new Set(p.periods.filter((x) => PERIOD.test(x)))].sort();
  if (periods.length === 0 || p.companyIds.length === 0) return new Set();
  const first = periods[0];
  const [fy, fm] = first.split('-').map(Number);
  const prevStart = new Date(Date.UTC(fy, fm - 2, 1)).toISOString().slice(0, 10);
  const lastEnd = monthBoundsOf(periods.at(-1)!).end;
  const rows = await tx
    .select({ employmentId: payrollExclusion.employmentId, companyId: payrollExclusion.companyId, from: payrollExclusion.effectiveFrom, to: payrollExclusion.effectiveTo })
    .from(payrollExclusion)
    .where(sql`${payrollExclusion.companyId} = any(${uuidArrayParam(p.companyIds.filter((id) => UUID.test(id)))}) and ${payrollExclusion.removedAt} is null
      and ${payrollExclusion.effectiveFrom} <= ${lastEnd}::date and (${payrollExclusion.effectiveTo} is null or ${payrollExclusion.effectiveTo} >= ${prevStart}::date)`);
  const out = new Set<string>();
  for (const period of periods) {
    const [y, m] = period.split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
    const end = monthBoundsOf(period).end;
    for (const r of rows) if (windowOverlaps(r, start, end)) out.add(`${r.companyId}:${r.employmentId}:${period}`);
  }
  return out;
}
