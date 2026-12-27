/**
 * 7ee0135e Stage 2 (owner decision D1, 21 Dec 2026) — RECORD WHICH ENTITLEMENT TABLE A JOB GRADE PERIOD HAD, AS IT ENDS.
 *
 * The system never knew which table applied in a past period: the resolver at a past date matches TODAY's grade
 * (employment.grade_id is a plain, undated column), so working it out later could name the wrong table. The only moment
 * the answer can be read honestly is just before a movement moves the grade, while the outgoing grade is still in place.
 * `recordBenefitPeriodSnapshotTx` runs then, inside the movement's own transaction, and saves the Entitlement Table
 * look-up's answer (`employeeAssignmentOverviewTx`, the engine's batched resolver) as at the day before the change, one row per
 * leave type that has tables, in ONE insert.
 *
 * WRITE-ONCE AND READ BY NOTHING THAT DECIDES ANYTHING. No entitlement, balance, approval or payroll path reads
 * `benefit_period_snapshot`; its only reader is View history on the Benefit Effective card (core/benefit-effective.ts). Reversing a
 * movement — directly, or as the inverse half of an edit or a backdated replay — sets replaced_at on that movement's
 * rows (`replaceBenefitPeriodSnapshotsTx`); a re-applied movement records new ones.
 *
 * WHO WRITES: an administrator's own movement (web tier, under the table's admin-only insert rule), or the system writer
 * — the scheduled sweep on the owner connection, which applies most grade changes (future-dated promotions). A signed-in
 * non-administrator records nothing. See `mayRecord` and `optional` below: the work runs in a savepoint, so it can never
 * abort the movement.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { employment } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { addCalendarDays } from '../lib/hr-date-calendar';
import { isCalendarDate } from '../lib/calendar-date';
import { buildBenefitEffectivePeriods } from './benefit-effective';
import { movementReportFactsTx } from './movement';
import { employeeAssignmentOverviewTx } from './read';

/** Who may record. A signed-in user must be an administrator (the table's web-tier rule); a session with no login is the
 * system writer — the scheduled sweep (core/movement-apply.ts `sweepDueMovements`, run by scripts/review-sweep.ts on
 * the owner connection with `{ tenantId, roles: ['hr_admin'] }` and no userId, so `actorOf` records `{ type: 'system' }`)
 * — and is admitted by the database instead: `app.is_admin()` from its grants, or `app.acting_as_owner()` (0312) on the
 * owner connection, where row security does not bind this non-forced table. On ai_hr_app neither rule is relaxed, and
 * an agent principal never counts as the system writer. */
const mayRecord = (ctx: SessionContext) => isAdmin(ctx) || (!ctx.userId && !ctx.agent);

/**
 * NEVER A REASON FOR A MOVEMENT TO FAIL. The work runs inside a SAVEPOINT (`tx.transaction` on a transaction is a nested
 * savepoint in drizzle, the pattern core/ai-config.ts uses for its optional read): if anything in it errors — a read,
 * the insert, a refused row — PostgreSQL rolls back to the savepoint only, the movement transaction stays usable and
 * continues, and the period is simply not recorded (the card then says "Not recorded").
 */
async function optional<T>(tx: Tx, what: string, work: (savepoint: Tx) => Promise<T>, fallback: T): Promise<T> {
  try {
    return await tx.transaction(work);
  } catch (error) {
    console.warn(`benefit_period_snapshot: ${what} skipped`, error instanceof Error ? error.message : error);
    return fallback;
  }
}

/**
 * Called by the movement writer immediately BEFORE it changes employment.grade_id for a movement effective
 * `effectiveDate`. Records the outgoing period (its start from Employment History, its end the day before
 * `effectiveDate`) with the tables each leave type gives this employee as at that end. Bounded: one movement projection
 * of this one employment, one grade read and one batched resolver read; one insert; no per-leave-type query. Every read
 * names the tenant, because on the sweep's owner connection row security does not narrow them.
 */
export async function recordBenefitPeriodSnapshotTx(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; movementId: string; effectiveDate: string },
): Promise<number> {
  if (!mayRecord(ctx) || !isCalendarDate(p.effectiveDate)) return 0;
  return optional(tx, 'record', async (sp) => {
    const periodEnd = addCalendarDays(p.effectiveDate, -1);
    const [facts] = await movementReportFactsTx(sp, ctx.tenantId, [p.employmentId], [], { placeAtRowDates: true });
    if (!facts || periodEnd < facts.hireDate) return 0;
    const outgoing = buildBenefitEffectivePeriods(facts.hireDate, facts.rows, facts.placements).findLast((period) => period.startDate <= periodEnd);
    if (!outgoing) return 0;
    const [[current], overview] = await Promise.all([
      sp.select({ gradeId: employment.gradeId }).from(employment)
        .where(and(eq(employment.tenantId, ctx.tenantId), eq(employment.id, p.employmentId))).limit(1),
      employeeAssignmentOverviewTx(sp, ctx, { employmentId: p.employmentId, asOf: periodEnd }),
    ]);
    const tables = (overview ?? [])
      .filter((row) => row.hasTables)
      .map((row) => ({
        leave_type_id: row.leaveTypeId,
        template_lineage_id: row.tableName === null ? null : row.tableLineageId,
        template_name: row.tableLineageId === null ? null : row.tableName,
        via_default: row.via === 'default',
      }));
    if (!tables.length) return 0;
    const inserted = await sp.execute<{ id: string }>(sql`
      insert into benefit_period_snapshot
        (tenant_id, employment_id, period_start, period_end, grade_id, leave_type_id, template_lineage_id, template_name, via_default, movement_id)
      select ${ctx.tenantId}::uuid, ${p.employmentId}::uuid, ${outgoing.startDate}::date, ${periodEnd}::date, ${current?.gradeId ?? null}::uuid,
        r.leave_type_id, r.template_lineage_id, r.template_name, r.via_default, ${p.movementId}::uuid
      from jsonb_to_recordset(${JSON.stringify(tables)}::jsonb)
        as r(leave_type_id uuid, template_lineage_id uuid, template_name text, via_default boolean)
      where (select app.is_admin()) or (select app.acting_as_owner())
      returning id`);
    return Array.from(inserted).length;
  }, 0);
}

/** Called by the movement writer immediately before it restores a grade while undoing `movementId` (a rollback, or the
 * inverse half of an edit or a backdated replay): that movement's recorded period is no longer how history reads. Same
 * writers and the same savepoint as the recorder. */
export async function replaceBenefitPeriodSnapshotsTx(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; movementId: string },
): Promise<void> {
  if (!mayRecord(ctx)) return;
  await optional(tx, 'replace', async (sp) => {
    await sp.execute(sql`
      update benefit_period_snapshot set replaced_at = now()
      where tenant_id = ${ctx.tenantId}::uuid and employment_id = ${p.employmentId}::uuid
        and movement_id = ${p.movementId}::uuid and replaced_at is null`);
  }, undefined);
}
