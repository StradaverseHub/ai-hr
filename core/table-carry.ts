/**
 * a32e894e Stage 2 — CARRY FORWARD PER ENTITLEMENT TABLE: the read-only comparison HR sees before switching a leave
 * type, and the switch itself (owner decision, 21 December 2026). The rule the engines apply lives in
 * core/leave-table-carry.ts (`carryPolicyForOpening`); this module only decides WHEN it starts to apply.
 *
 * ── THE COMPARISON (read-only) ──────────────────────────────────────────────────────────────────────────────────
 * For one leave type: for every employee active today, what they would carry if the leave year opened today under the
 * LEAVE TYPE's carry forward (what happens now) and under their ENTITLEMENT TABLE's (what would happen after the
 * switch), each through the engine's own functions (`applyLeaveTypeRules`, `resolveCarryAllowance`). Reported per
 * table: how many employees, how many would carry the same, more or less, the day totals, whether the expiry
 * differs, and at most three ANONYMISED examples (service years and figures; never a name, code or id).
 *
 * SET-BASED, as the scale rules require of a request: one employment read, one entitlement resolution for all of them
 * (the resolver openLeaveYear uses), one grouped balance read. The per-employee arithmetic is in memory. Nothing is
 * written. The operator form is scripts/table-carry-compare.ts, which calls the same function.
 *
 * ── THE SWITCH ───────────────────────────────────────────────────────────────────────────────────────────────────
 * `confirmTableCarry` sets `leave_type.carry_by_table_from_year` to the NEXT leave year that has not opened for the
 * type: after this calendar year, and after any year whose opening is already posted. So no carry forward already
 * posted is ever recomputed, and the switch takes effect at that year's opening. Who and when are stored beside it and
 * an audit event records the comparison's headline figures. `cancelTableCarry` takes it back, only while that year
 * still has not opened.
 */
import { and, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { type SessionContext, type Tx } from '../db/client';
import { appendEvent, actorOf } from '../db/events';
import { employment, leaveLedger, leaveType } from '../db/schema';
import { anyUuid } from '../db/sql-arrays';
import { todayInKualaLumpur } from '../lib/hr-date';
import { buildTemplateEntitlementResolver } from './entitlement-template';
import { leaveTypeRuleColumns, serviceYearsAt } from './leave';
import { benefitDatesOf, withLeaveBenefitDate } from './leave-benefit-date-row';
import { applyLeaveTypeRules, policyForDatedReader, resolveCarryAllowance, type CarryExpiry } from './leave-compute';
import { tableCarryOfBand, tableCarryPolicyFor, type TableCarry } from './leave-table-carry';
import { inTenantTransaction } from './tenant-transaction';
import { lockLeaveDependencyConfigurationWaitTx } from './leave-dependency-lock';

/** At most this many anonymised examples per table: enough to see the shape, never a list of people. */
export const TABLE_CARRY_EXAMPLES_MAX = 3;

export type TableCarryExample = { serviceYears: number; balance: number; typeCarry: number; tableCarry: number };

export type TableCarryComparisonRow = {
  lineageId: string;
  tableName: string;
  carry: TableCarry | null;
  employees: number;
  same: number;
  more: number;
  less: number;
  /** Employees whose carried days would expire on a different date (or one would expire and the other not). */
  expiryDiffers: number;
  typeCarryDays: number;
  tableCarryDays: number;
  examples: TableCarryExample[];
};

export type TableCarryComparison = {
  leaveTypeId: string;
  asOf: string;
  employees: number;
  /** Employees no table reaches: the leave type's carry forward applies to them before and after. */
  noTable: number;
  tables: TableCarryComparisonRow[];
  /** The switch as stored: the first leave year read from the tables, or null. */
  fromYear: number | null;
  confirmedAt: string | null;
  /** The leave year a confirmation made now would take effect from. */
  nextYear: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const sameExpiry = (a: CarryExpiry | null | undefined, b: CarryExpiry | null | undefined) =>
  (a == null && b == null) || (a != null && b != null && a.month === b.month && a.day === b.day);

/** The first leave year that has not opened for this type: after `today`'s year and after any posted opening. */
async function nextUnopenedYearTx(tx: Tx, leaveTypeId: string, today: string): Promise<number> {
  const nextYear = Number(today.slice(0, 4)) + 1;
  // A leave-year opening posts an `accrual` row dated in that year (yearOpenMarkerCond, core/leave.ts). Only rows
  // dated after this calendar year can move the answer, so the read is bounded to them (normally none).
  const [row] = await tx
    .select({ y: sql<string | null>`max(extract(year from ${leaveLedger.effectiveOn}))::int` })
    .from(leaveLedger)
    .where(
      and(
        eq(leaveLedger.leaveTypeId, leaveTypeId),
        eq(leaveLedger.entryType, 'accrual'),
        gte(leaveLedger.effectiveOn, `${nextYear}-01-01`),
      ),
    );
  const opened = row?.y == null ? null : Number(row.y);
  return opened != null && Number.isInteger(opened) && opened >= nextYear ? opened + 1 : nextYear;
}

/** The read-only comparison for one leave type, as of `asOf` (default today). */
export async function compareTableCarry(
  ctx: SessionContext,
  p: { leaveTypeId: string; asOf?: string },
  outerTx?: Tx,
): Promise<TableCarryComparison> {
  const asOf = p.asOf ?? todayInKualaLumpur();
  return inTenantTransaction(ctx, outerTx, async (tx) => {
    const [type] = await tx
      .select({
        id: leaveType.id,
        ...leaveTypeRuleColumns,
        carryByTableConfirmedAt: leaveType.carryByTableConfirmedAt,
      })
      .from(leaveType)
      .where(eq(leaveType.id, p.leaveTypeId))
      .limit(1);
    if (!type) throw new Error('Leave type not found.');
    const emps = await tx
      .select({ id: employment.id, hiredOn: employment.hiredOn, leaveBenefitDate: withLeaveBenefitDate.columns })
      .from(employment)
      .leftJoin(withLeaveBenefitDate.table, withLeaveBenefitDate.on)
      .where(and(lte(employment.hiredOn, asOf), or(isNull(employment.terminatedOn), gte(employment.terminatedOn, asOf))));
    const nextYear = await nextUnopenedYearTx(tx, type.id, asOf);
    const base = {
      leaveTypeId: type.id,
      asOf,
      fromYear: type.carryByTableFromYear ?? null,
      confirmedAt: type.carryByTableConfirmedAt ? new Date(type.carryByTableConfirmedAt).toISOString() : null,
      nextYear,
    };
    if (emps.length === 0) return { ...base, employees: 0, noTable: 0, tables: [] };
    const ids = emps.map((e) => e.id);
    const resolver = await buildTemplateEntitlementResolver(tx, { employmentIds: ids, leaveTypeIds: [type.id], asOf, benefitDates: benefitDatesOf(emps) });
    const balances = await tx
      .select({ employmentId: leaveLedger.employmentId, bal: sql<string>`coalesce(sum(${leaveLedger.days}), 0)` })
      .from(leaveLedger)
      .where(and(eq(leaveLedger.leaveTypeId, type.id), anyUuid(leaveLedger.employmentId, ids), lte(leaveLedger.effectiveOn, asOf)))
      .groupBy(leaveLedger.employmentId);
    const balanceOf = new Map(balances.map((b) => [b.employmentId, Number(b.bal)]));

    const byTable = new Map<string, TableCarryComparisonRow>();
    let noTable = 0;
    for (const e of emps) {
      const years = serviceYearsAt(e.hiredOn, asOf);
      const winner = resolver.winnerFor(e.id, type.id);
      const band = resolver.bandFor(e.id, type.id, years);
      if (!winner || !band) {
        noTable += 1;
        continue;
      }
      const typePol = applyLeaveTypeRules(policyForDatedReader(band, type), type);
      const tablePol = tableCarryPolicyFor(typePol, band);
      const balance = balanceOf.get(e.id) ?? 0;
      const typeCarry = round2(resolveCarryAllowance(typePol, balance));
      const tableCarry = round2(resolveCarryAllowance(tablePol, balance));
      let row = byTable.get(winner.templateLineageId);
      if (!row) {
        row = {
          lineageId: winner.templateLineageId,
          tableName: winner.templateName,
          carry: tableCarryOfBand(band),
          employees: 0,
          same: 0,
          more: 0,
          less: 0,
          expiryDiffers: 0,
          typeCarryDays: 0,
          tableCarryDays: 0,
          examples: [],
        };
        byTable.set(winner.templateLineageId, row);
      }
      row.employees += 1;
      if (tableCarry === typeCarry) row.same += 1;
      else if (tableCarry > typeCarry) row.more += 1;
      else row.less += 1;
      const typeExpiry = typeCarry > 0 ? typePol?.carryExpiry : null;
      const tableExpiry = tableCarry > 0 ? tablePol?.carryExpiry : null;
      if (!sameExpiry(typeExpiry, tableExpiry)) row.expiryDiffers += 1;
      row.typeCarryDays = round2(row.typeCarryDays + typeCarry);
      row.tableCarryDays = round2(row.tableCarryDays + tableCarry);
      // Examples: differences first (they are what HR must see), then anyone, never more than the cap.
      if (row.examples.length < TABLE_CARRY_EXAMPLES_MAX && (tableCarry !== typeCarry || row.examples.length === 0)) {
        row.examples.push({ serviceYears: years, balance: round2(balance), typeCarry, tableCarry });
      }
    }
    const tables = [...byTable.values()].sort((a, b) => a.tableName.localeCompare(b.tableName) || a.lineageId.localeCompare(b.lineageId));
    return { ...base, employees: emps.length, noTable, tables };
  });
}

export class TableCarrySwitchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TableCarrySwitchError';
  }
}

/**
 * HR confirms the leave type: from the posted leave year (which must be the next one that has not opened — the page
 * shows it, and a stale page is refused rather than switched for a different year), carry forward is read from each
 * employee's entitlement table. Audited with the comparison's headline figures.
 */
export async function confirmTableCarry(
  ctx: SessionContext,
  p: { leaveTypeId: string; fromYear: number; today?: string },
): Promise<{ fromYear: number }> {
  const today = p.today ?? todayInKualaLumpur();
  return inTenantTransaction(ctx, undefined, async (tx) => {
    await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
    const [type] = await tx
      .select({ id: leaveType.id, from: leaveType.carryByTableFromYear, archivedAt: leaveType.archivedAt })
      .from(leaveType)
      .where(eq(leaveType.id, p.leaveTypeId))
      .limit(1);
    if (!type) throw new TableCarrySwitchError('Leave type not found.');
    if (type.archivedAt != null) throw new TableCarrySwitchError('This leave type is archived.');
    if (type.from != null) throw new TableCarrySwitchError(`Carry forward already comes from the entitlement tables from leave year ${type.from}.`);
    const nextYear = await nextUnopenedYearTx(tx, type.id, today);
    if (!Number.isInteger(p.fromYear) || p.fromYear !== nextYear) {
      throw new TableCarrySwitchError(`The switch can only start at the next leave year that has not opened (${nextYear}). Reload the page and check the comparison again.`);
    }
    const comparison = await compareTableCarry(ctx, { leaveTypeId: type.id, asOf: today }, tx);
    await tx
      .update(leaveType)
      .set({ carryByTableFromYear: nextYear, carryByTableConfirmedAt: new Date(), carryByTableConfirmedBy: ctx.userId ?? null })
      .where(eq(leaveType.id, type.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-type',
      aggregateId: type.id,
      eventType: 'leave-type.table-carry-confirmed',
      actor: actorOf(ctx),
      payload: {
        fromYear: nextYear,
        asOf: today,
        // The headline the screen showed, per table: counts and day totals only, never a person.
        comparison: {
          employees: comparison.employees,
          noTable: comparison.noTable,
          tables: comparison.tables.map((t) => ({
            lineageId: t.lineageId,
            employees: t.employees,
            same: t.same,
            more: t.more,
            less: t.less,
            expiryDiffers: t.expiryDiffers,
            typeCarryDays: t.typeCarryDays,
            tableCarryDays: t.tableCarryDays,
          })),
        },
      },
    });
    return { fromYear: nextYear };
  });
}

/** Take the switch back — only while its first leave year has not opened, so nothing posted was read from a table. */
export async function cancelTableCarry(ctx: SessionContext, p: { leaveTypeId: string; today?: string }): Promise<void> {
  const today = p.today ?? todayInKualaLumpur();
  await inTenantTransaction(ctx, undefined, async (tx) => {
    await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
    const [type] = await tx
      .select({ id: leaveType.id, from: leaveType.carryByTableFromYear })
      .from(leaveType)
      .where(eq(leaveType.id, p.leaveTypeId))
      .limit(1);
    if (!type) throw new TableCarrySwitchError('Leave type not found.');
    if (type.from == null) return;
    const [opened] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(leaveLedger)
      .where(and(eq(leaveLedger.leaveTypeId, type.id), eq(leaveLedger.entryType, 'accrual'), gte(leaveLedger.effectiveOn, `${type.from}-01-01`)));
    if (Number(today.slice(0, 4)) >= type.from || Number(opened?.n ?? 0) > 0) {
      throw new TableCarrySwitchError(`Leave year ${type.from} has already started using the entitlement tables' carry forward, so the switch cannot be taken back.`);
    }
    await tx
      .update(leaveType)
      .set({ carryByTableFromYear: null, carryByTableConfirmedAt: null, carryByTableConfirmedBy: null })
      .where(eq(leaveType.id, type.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-type',
      aggregateId: type.id,
      eventType: 'leave-type.table-carry-cancelled',
      actor: actorOf(ctx),
      payload: { fromYear: type.from },
    });
  });
}
