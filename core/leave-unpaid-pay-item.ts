/**
 * a32e894e Stage 3 — THE PAYROLL IMPACT TAB'S ONE WRITE: which deduction pay item a leave type's UNPAID LEAVE is
 * shown under on the payslip and in the reports (owner decision, 21 December 2026).
 *
 * A LABEL, NEVER A RULE. The unpaid-leave deduction is worked out exactly as it was (core/payroll.ts: the same days,
 * the same divisor, the same amount, taken BEFORE EPF, SOCSO, EIS and PCB). Naming an item only decides the code and
 * name its share prints under (core/payslip-absence-lines.ts `unpaidLeaveRows`), and the history export's column.
 * A pay item's own statutory flags are NOT applied to this amount, and the screen says so.
 *
 * Taken Leave and Negative Leave have no write here: the owner decided payroll does nothing with them for now, and
 * the tab says "Not used by payroll today" rather than offering a choice nobody reads.
 *
 * WHO. The Leave Configuration actions' `requireAdmin()`, the same gate as every other leave type setting, plus the
 * tables' own row security: leave_type and pay_component are tenant-scoped, so an id from another tenant is simply
 * not found. The service refuses anything but a non-archived `kind = 'deduction'` item.
 */
import { and, asc, eq, isNull } from 'drizzle-orm';
import { type SessionContext, type Tx } from '../db/client';
import { appendEvent, actorOf } from '../db/events';
import { leaveType, payComponent } from '../db/schema';
import { inTenantTransaction } from './tenant-transaction';
import { lockLeaveDependencyConfigurationTx } from './leave-dependency-lock';
import { isStatutoryComponent } from '../packs/payroll/service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One choice in the Unpaid Leave pay item list. */
export type UnpaidPayItemChoice = { id: string; code: string; name: string };

/** The deduction pay items HR may name for unpaid leave: non-archived, `kind = 'deduction'`, not a statutory code
 *  (PCB, zakat and the like are never a label for unpaid leave), by code. One read. */
export async function listUnpaidPayItemChoices(ctx: SessionContext, outerTx?: Tx): Promise<UnpaidPayItemChoice[]> {
  const rows = await inTenantTransaction(ctx, outerTx, (tx) =>
    tx
      .select({ id: payComponent.id, code: payComponent.code, name: payComponent.name })
      .from(payComponent)
      .where(and(eq(payComponent.kind, 'deduction'), isNull(payComponent.archivedAt)))
      .orderBy(asc(payComponent.code), asc(payComponent.id)),
  );
  return rows.filter((r) => !isStatutoryComponent(r.code, 'deduction'));
}

export class UnpaidPayItemError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnpaidPayItemError';
  }
}

/**
 * Name (or clear, with null) the deduction pay item for one leave type's unpaid leave. Refuses an item that is not a
 * deduction, is archived, or is not visible in this tenant. Audited with the before and after item. Moves nothing on
 * any payslip already computed: a payslip records the item it was computed with (`statutory.unpaidLeave.parts`).
 */
export async function setLeaveTypeUnpaidPayItem(
  ctx: SessionContext,
  p: { leaveTypeId: string; payItemId: string | null },
  outerTx?: Tx,
): Promise<{ changed: boolean }> {
  const payItemId = p.payItemId && p.payItemId.trim() ? p.payItemId.trim() : null;
  return inTenantTransaction(ctx, outerTx, async (tx) => {
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);
    const [type] = await tx
      .select({ id: leaveType.id, unpaidPayItemId: leaveType.unpaidPayItemId })
      .from(leaveType)
      .where(eq(leaveType.id, p.leaveTypeId))
      .limit(1);
    if (!type) throw new UnpaidPayItemError('Leave type not found.');
    if (payItemId && !UUID.test(payItemId)) throw new UnpaidPayItemError('That pay item was not found.');
    let item: { id: string; code: string; name: string } | null = null;
    if (payItemId) {
      const [row] = await tx
        .select({ id: payComponent.id, code: payComponent.code, name: payComponent.name, kind: payComponent.kind, archivedAt: payComponent.archivedAt })
        .from(payComponent)
        .where(eq(payComponent.id, payItemId))
        .limit(1);
      if (!row) throw new UnpaidPayItemError('That pay item was not found.');
      if (row.kind !== 'deduction') throw new UnpaidPayItemError('Choose a deduction pay item for unpaid leave.');
      if (isStatutoryComponent(row.code, row.kind)) throw new UnpaidPayItemError('A statutory pay item cannot be used for unpaid leave.');
      if (row.archivedAt != null) throw new UnpaidPayItemError('That pay item is archived. Choose an active deduction pay item.');
      item = { id: row.id, code: row.code, name: row.name };
    }
    if ((type.unpaidPayItemId ?? null) === (item?.id ?? null)) return { changed: false };
    await tx.update(leaveType).set({ unpaidPayItemId: item?.id ?? null }).where(eq(leaveType.id, p.leaveTypeId));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-type',
      aggregateId: p.leaveTypeId,
      eventType: 'leave-type.unpaid-pay-item-set',
      actor: actorOf(ctx),
      payload: {
        before: { unpaidPayItemId: type.unpaidPayItemId ?? null },
        after: { unpaidPayItemId: item?.id ?? null, code: item?.code ?? null, name: item?.name ?? null },
      },
    });
    return { changed: true };
  });
}
