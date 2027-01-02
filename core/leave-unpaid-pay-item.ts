/**
 * THE PAY ITEMS ON LEAVE POLICY — which pay item HR names for a leave type's leave in payroll, and the one writer of
 * that choice (a32e894e Stage 3; d5444f97 added those for a resignation and for a negative balance).
 *
 *   · Unpaid Leave: a deduction item. Payslips and reports show the unpaid-leave deduction under its code and name, whatever makes
 *     the days unpaid: the leave type itself, or Allow Unpaid Leave where the balance does not cover them.
 *   · When an employee resigns, on Annual Leave only: Leave Encashment (an earning item, for days earned but not taken) and
 *     Overtaken Leave (a deduction item, for days taken beyond what was earned). "Leavers this period" on a draft payroll
 *     shows the one that fits beside each leaver.
 *   · Negative Leave: a deduction item for a balance that drops below zero, on a leave type that allows a negative balance.
 *     Saved and shown; payroll does not use it yet.
 *
 * NAMES, NEVER RULES. The unpaid-leave deduction is worked out exactly as it was (core/payroll.ts: the same days, the same
 * divisor, the same amount, taken BEFORE EPF, SOCSO, EIS and PCB); naming an item only decides the code and name its share
 * prints under (core/payslip-absence-lines.ts `unpaidLeaveRows`), and the history export's column. The leaver list's days and
 * suggested amount do not depend on the others either, and payroll adds no line by itself. A pay item's own statutory flags are
 * not applied to any of these amounts.
 *
 * WHAT IS REQUIRED. A leave type that is unpaid, or allows unpaid leave, needs its pay item: asked for when that setting is
 * saved, never by a save of something else. Every other one is optional: Leave Encashment, Overtaken Leave (2bea4d8e: both, one or
 * none) and Negative Leave. The same item may be chosen for two uses; the system never does that by itself.
 *
 * WHO. The Leave Configuration actions' `requireAdmin()`, the same gate as every other leave type setting, plus the tables'
 * own row security: leave_type and pay_component are tenant-scoped, so an id from another tenant is simply not found.
 */
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { type SessionContext, type Tx } from '../db/client';
import { appendEvent, actorOf } from '../db/events';
import { leaveType, payComponent } from '../db/schema';
import { inTenantTransaction } from './tenant-transaction';
import { lockLeaveDependencyConfigurationWaitTx } from './leave-dependency-lock';
import { annualLeaveTypeIdTx } from './leave-encashment';
import { leaveTypeAllowsNegativeBalance, leaveTypeMayBeUnpaid } from '../lib/leave-entitlement-type';
import { BASIC_PAY_CODE, isStatutoryComponent } from '../packs/payroll/service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The two pay items of a resignation, in the order the screen shows them. */
export const RESIGNATION_PAY_ITEMS = ['encashment', 'overtaken'] as const;
export type ResignationPayItem = (typeof RESIGNATION_PAY_ITEMS)[number];
/** What a pay item is named for. */
export type LeavePayItemUse = 'unpaid' | ResignationPayItem | 'negative';

/** The kind of pay item each use takes. `allowance` is what Payroll calls an earning item. */
const KIND_OF: Record<LeavePayItemUse, 'deduction' | 'allowance'> = {
  unpaid: 'deduction',
  encashment: 'allowance',
  overtaken: 'deduction',
  negative: 'deduction',
};

const COLUMN_OF = {
  unpaid: leaveType.unpaidPayItemId,
  encashment: leaveType.encashmentPayItemId,
  overtaken: leaveType.overtakenPayItemId,
  negative: leaveType.negativePayItemId,
} as const;

/** Codes payroll keeps for itself: statutory lines, and BASIC, which a run reads from the salary record and skips as a line. */
const isReserved = (row: { code: string; kind: string }) =>
  isStatutoryComponent(row.code, row.kind) || row.code.trim().toUpperCase() === BASIC_PAY_CODE;

export type LeavePayItemChoice = { id: string; code: string; name: string };
/** What is saved now. `active` false: the item was switched off in Payroll, so it is named and another is asked for. */
export type SavedLeavePayItem = LeavePayItemChoice & { active: boolean };

export type LeaveTypePayItems = {
  /** What may be chosen, by name: active, and no code payroll keeps for itself. */
  deductions: LeavePayItemChoice[];
  earnings: LeavePayItemChoice[];
  saved: Record<LeavePayItemUse, SavedLeavePayItem | null>;
};

/** One leave type's saved pay items and everything that may be chosen for them. One read. */
export async function leaveTypePayItems(ctx: SessionContext, leaveTypeId: string, outerTx?: Tx): Promise<LeaveTypePayItems> {
  const savedAs = (use: LeavePayItemUse) => sql<boolean>`coalesce(${COLUMN_OF[use]} = ${payComponent.id}, false)`;
  const rows = await inTenantTransaction(ctx, outerTx, (tx) =>
    tx
      .select({
        id: payComponent.id, code: payComponent.code, name: payComponent.name, kind: payComponent.kind, archivedAt: payComponent.archivedAt,
        unpaid: savedAs('unpaid'), encashment: savedAs('encashment'), overtaken: savedAs('overtaken'), negative: savedAs('negative'),
      })
      .from(payComponent)
      .innerJoin(leaveType, and(eq(leaveType.id, leaveTypeId), eq(leaveType.tenantId, payComponent.tenantId)))
      .where(
        and(
          eq(payComponent.tenantId, ctx.tenantId),
          or(
            and(inArray(payComponent.kind, ['deduction', 'allowance']), isNull(payComponent.archivedAt)),
            // A saved item is named even when it is no longer offered.
            ...Object.values(COLUMN_OF).map((column) => eq(column, payComponent.id)),
          ),
        ),
      )
      .orderBy(asc(payComponent.name), asc(payComponent.code), asc(payComponent.id)),
  );
  const choice = (row: (typeof rows)[number]): LeavePayItemChoice => ({ id: row.id, code: row.code, name: row.name });
  const offered = (kind: 'deduction' | 'allowance') =>
    rows.filter((row) => row.kind === kind && row.archivedAt == null && !isReserved(row)).map(choice);
  const saved = (use: LeavePayItemUse): SavedLeavePayItem | null => {
    const row = rows.find((candidate) => candidate[use]);
    return row ? { ...choice(row), active: row.archivedAt == null } : null;
  };
  return {
    deductions: offered('deduction'),
    earnings: offered('allowance'),
    saved: { unpaid: saved('unpaid'), encashment: saved('encashment'), overtaken: saved('overtaken'), negative: saved('negative') },
  };
}

/** Why a pay item was refused for one use. `item` is its name and code when the reason is about that item. */
export type LeavePayItemProblem = {
  use: LeavePayItemUse;
  reason: 'required' | 'notFound' | 'wrongKind' | 'reserved' | 'inactive';
  item?: string;
};

export class LeavePayItemError extends Error {
  constructor(public readonly problems: LeavePayItemProblem[]) {
    super(`Pay item refused: ${problems.map((p) => `${p.use} ${p.reason}`).join(', ')}.`);
    this.name = 'LeavePayItemError';
  }
}
/** The pay items of a resignation were posted for a leave type the leaver list does not count. */
export class NotAnnualLeaveError extends Error {
  constructor() {
    super('The pay items for a resignation are set on Annual Leave only.');
    this.name = 'NotAnnualLeaveError';
  }
}
/** A Negative Leave pay item was posted for a leave type whose balance cannot drop below zero. */
export class NegativeBalanceNotAllowedError extends Error {
  constructor() {
    super('This leave type does not allow a negative balance, so it needs no pay item for one.');
    this.name = 'NegativeBalanceNotAllowedError';
  }
}

const label = (item: { code: string; name: string }) => `${item.name} (${item.code})`;

/** The items chosen, each checked for its own use: this tenant's, the right kind, not reserved, active. Every problem is
 *  collected before refusing, so HR reads them all at once. One read, whatever the number of uses. */
async function checkedPayItems<U extends LeavePayItemUse>(
  tx: Tx,
  ctx: SessionContext,
  chosen: Record<U, string | null>,
): Promise<Record<U, LeavePayItemChoice>> {
  const uses = Object.keys(chosen) as U[];
  const ids = [...new Set(uses.map((use) => chosen[use]?.trim().toLowerCase() ?? '').filter((id) => UUID.test(id)))];
  const rows = ids.length
    ? await tx
        .select({ id: payComponent.id, code: payComponent.code, name: payComponent.name, kind: payComponent.kind, archivedAt: payComponent.archivedAt })
        .from(payComponent)
        .where(and(eq(payComponent.tenantId, ctx.tenantId), inArray(payComponent.id, ids)))
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const problems: LeavePayItemProblem[] = [];
  const items = {} as Record<U, LeavePayItemChoice>;
  for (const use of uses) {
    const id = chosen[use]?.trim().toLowerCase() ?? '';
    const row = byId.get(id);
    if (!id) problems.push({ use, reason: 'required' });
    else if (!row) problems.push({ use, reason: 'notFound' });
    else if (row.kind !== KIND_OF[use]) problems.push({ use, reason: 'wrongKind', item: label(row) });
    else if (isReserved(row)) problems.push({ use, reason: 'reserved', item: label(row) });
    else if (row.archivedAt != null) problems.push({ use, reason: 'inactive', item: label(row) });
    else items[use] = { id: row.id, code: row.code, name: row.name };
  }
  if (problems.length > 0) throw new LeavePayItemError(problems);
  return items;
}

/**
 * Name the deduction pay item of one leave type's unpaid leave. An empty choice is refused: only a leave type that is unpaid or
 * allows unpaid leave has this to save, and it needs one. Audited with the before and after item. Moves nothing on any payslip already computed:
 * a payslip records the item it was computed with (`statutory.unpaidLeave.parts`).
 */
export async function setLeaveTypeUnpaidPayItem(
  ctx: SessionContext,
  p: { leaveTypeId: string; payItemId: string | null },
  outerTx?: Tx,
): Promise<{ changed: boolean }> {
  return inTenantTransaction(ctx, outerTx, async (tx) => {
    await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
    const thisType = and(eq(leaveType.tenantId, ctx.tenantId), eq(leaveType.id, p.leaveTypeId));
    const [type] = await tx.select({ unpaidPayItemId: leaveType.unpaidPayItemId }).from(leaveType).where(thisType).limit(1);
    if (!type) throw new Error('Leave type not found.');
    const { unpaid } = await checkedPayItems(tx, ctx, { unpaid: p.payItemId });
    if (type.unpaidPayItemId === unpaid.id) return { changed: false };
    await tx.update(leaveType).set({ unpaidPayItemId: unpaid.id }).where(thisType);
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-type',
      aggregateId: p.leaveTypeId,
      eventType: 'leave-type.unpaid-pay-item-set',
      actor: actorOf(ctx),
      payload: {
        before: { unpaidPayItemId: type.unpaidPayItemId ?? null },
        after: { unpaidPayItemId: unpaid.id, code: unpaid.code, name: unpaid.name },
      },
    });
    return { changed: true };
  });
}

/** The pay items a leave type had, by id, as an event records them: one deleted since is not named. */
async function namedPayItems(tx: Tx, ctx: SessionContext, ids: (string | null)[]): Promise<(id: string | null) => LeavePayItemChoice | null> {
  const wanted = [...new Set(ids.filter((id): id is string => id != null))];
  const rows = wanted.length
    ? await tx.select({ id: payComponent.id, code: payComponent.code, name: payComponent.name }).from(payComponent)
        .where(and(eq(payComponent.tenantId, ctx.tenantId), inArray(payComponent.id, wanted)))
    : [];
  return (id) => rows.find((row) => row.id === id) ?? null;
}

/**
 * Name the two pay items for leave when an employee resigns, on Annual Leave only: the leave type the leaver list counts, by the
 * same answer (`annualLeaveTypeIdTx`). Each is optional (2bea4d8e): an empty choice takes the saved one away, and the leaver list
 * then says "Not set". One that is chosen is checked, and any problem keeps both as they were. One event, with both names before and after.
 */
export async function setLeaveTypeResignationPayItems(
  ctx: SessionContext,
  p: { leaveTypeId: string; payItemIds: Record<ResignationPayItem, string | null> },
  outerTx?: Tx,
): Promise<{ changed: boolean }> {
  return inTenantTransaction(ctx, outerTx, async (tx) => {
    await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
    const thisType = and(eq(leaveType.tenantId, ctx.tenantId), eq(leaveType.id, p.leaveTypeId));
    const [before] = await tx
      .select({ encashment: leaveType.encashmentPayItemId, overtaken: leaveType.overtakenPayItemId })
      .from(leaveType)
      .where(thisType)
      .limit(1);
    if (!before) throw new Error('Leave type not found.');
    if ((await annualLeaveTypeIdTx(tx, ctx.tenantId)) !== p.leaveTypeId.toLowerCase()) throw new NotAnnualLeaveError();
    const given = RESIGNATION_PAY_ITEMS.filter((use) => p.payItemIds[use]?.trim());
    const checked: Partial<Record<ResignationPayItem, LeavePayItemChoice>> = await checkedPayItems(
      tx, ctx, Object.fromEntries(given.map((use) => [use, p.payItemIds[use]])) as Record<ResignationPayItem, string | null>,
    );
    const after = { encashment: checked.encashment ?? null, overtaken: checked.overtaken ?? null };
    if (RESIGNATION_PAY_ITEMS.every((use) => before[use] === (after[use]?.id ?? null))) return { changed: false };
    const named = await namedPayItems(tx, ctx, RESIGNATION_PAY_ITEMS.map((use) => before[use]));
    await tx
      .update(leaveType)
      .set({ encashmentPayItemId: after.encashment?.id ?? null, overtakenPayItemId: after.overtaken?.id ?? null })
      .where(thisType);
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-type',
      aggregateId: p.leaveTypeId,
      eventType: 'leave-type.resignation-pay-items-set',
      actor: actorOf(ctx),
      payload: { before: { encashment: named(before.encashment), overtaken: named(before.overtaken) }, after },
    });
    return { changed: true };
  });
}

/**
 * Name the pay item for a balance that drops below zero, or clear it: it is optional. Only on a leave type that allows a
 * negative balance (`leaveTypeAllowsNegativeBalance`, set on Leave Policy). One saved before that was switched off stays as
 * it is until the leave type allows it again. Payroll does not read it yet.
 */
export async function setLeaveTypeNegativePayItem(
  ctx: SessionContext,
  p: { leaveTypeId: string; payItemId: string | null },
  outerTx?: Tx,
): Promise<{ changed: boolean }> {
  return inTenantTransaction(ctx, outerTx, async (tx) => {
    await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
    const thisType = and(eq(leaveType.tenantId, ctx.tenantId), eq(leaveType.id, p.leaveTypeId));
    const [type] = await tx
      .select({ negativePayItemId: leaveType.negativePayItemId, allowNegativeBalance: leaveType.allowNegativeBalance, entitlementType: leaveType.entitlementType })
      .from(leaveType)
      .where(thisType)
      .limit(1);
    if (!type) throw new Error('Leave type not found.');
    if (!leaveTypeAllowsNegativeBalance(type)) throw new NegativeBalanceNotAllowedError();
    const after = p.payItemId?.trim() ? (await checkedPayItems(tx, ctx, { negative: p.payItemId })).negative : null;
    if (type.negativePayItemId === (after?.id ?? null)) return { changed: false };
    const named = await namedPayItems(tx, ctx, [type.negativePayItemId]);
    await tx.update(leaveType).set({ negativePayItemId: after?.id ?? null }).where(thisType);
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-type',
      aggregateId: p.leaveTypeId,
      eventType: 'leave-type.negative-pay-item-set',
      actor: actorOf(ctx),
      payload: { before: { negative: named(type.negativePayItemId) }, after: { negative: after } },
    });
    return { changed: true };
  });
}

/** Asked after a save that changed Unpaid Leave: a leave type whose days may be unpaid has a pay item. Reads what would be
 *  committed. */
export async function assertUnpaidPayItemTx(tx: Tx, ctx: SessionContext, leaveTypeId: string): Promise<void> {
  const [type] = await tx
    .select({ paid: leaveType.paid, allowUnpaidLeave: leaveType.allowUnpaidLeave, entitlementType: leaveType.entitlementType, unpaidPayItemId: leaveType.unpaidPayItemId })
    .from(leaveType)
    .where(and(eq(leaveType.tenantId, ctx.tenantId), eq(leaveType.id, leaveTypeId)))
    .limit(1);
  if (type && leaveTypeMayBeUnpaid(type) && type.unpaidPayItemId == null) throw new LeavePayItemError([{ use: 'unpaid', reason: 'required' }]);
}
