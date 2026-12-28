/**
 * 7ee0135e revision 3 — THE LEAVE BENEFIT DATE ROW (`employment_leave_benefit_date`, migration 10700), and nothing else.
 *
 * HR can say that an employee's LEAVE starts to follow their current Job Grade on a day of its own. This module holds the
 * things every other part needs about that row, so nobody else writes the table:
 *   · `countingLeaveBenefitDatesTx` — the live rows that COUNT, for the entitlement resolver (core/entitlement-template.ts), and
 *     `withLeaveBenefitDate` — the same rows for a caller that reads the employees anyway;
 *   · `liveLeaveBenefitDateTx` — the live row of one employment, and whether it is in use;
 *   · `insertLeaveBenefitDateTx` / `endLeaveBenefitDateTx` — the only two writes, each with its domain event;
 *   · `recordLeaveBenefitDateReachedTx` — the event that says a date has arrived. The row itself does not change.
 *
 * A LIVE ROW COUNTS ONLY WHILE THE EMPLOYEE'S JOB GRADE IS THE ROW'S OWN GRADE. The reader joins `employment` and compares,
 * so a writer of the grade that nobody thought of can never leave a stale date deciding somebody's leave. Every known writer
 * also ENDS the row, in the same transaction, so that a later return to the old grade does not bring it back:
 *   core/org.ts `setEmploymentGrade` (Movement, its rollback, the Movement import, Rewards, the workforce command),
 *   core/information-correction.ts (the correction and its withdrawal) and core/hire-correction.ts.
 * A correction that leaves the employee in the same grade is judged once, at its end: core/leave-benefit-date-keep.ts.
 *
 * AND ONLY WITH A KEPT GRADE (52307561). HR may tick the box and enter any date for every current employee. Where no earlier Job
 * Grade's tables can be kept for the date, `kept_grade_id` is null: the row is IN USE, so the card shows the tick and the date,
 * and it never COUNTS, so no reader that works leave out ever sees it. Two words, two questions: `inUse` below for the card, the
 * saves and a correction of Employment History; `countsForEmployment` for everything that gives a day. The same condition is
 * written in SQL in core/own-leave-inputs.ts, core/entitlement-coverage.ts and core/leave-benefit-date-reached.ts.
 *
 * It imports no leave, movement or personnel service on purpose: those import it.
 */
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { employment, employmentLeaveBenefitDate, type LeaveBenefitDateEndedKind } from '../db/schema';
import { anyUuid } from '../db/sql-arrays';

export const LEAVE_BENEFIT_DATE_SET_EVENT = 'employment.leave_benefit_date.set';
export const LEAVE_BENEFIT_DATE_ENDED_EVENT = 'employment.leave_benefit_date.ended';
export const LEAVE_BENEFIT_DATE_REACHED_EVENT = 'employment.leave_benefit_date.reached';

/** The live row: the ticked box and its date. */
export type LiveLeaveBenefitDate = {
  id: string;
  employmentId: string;
  /** The Job Grade the date belongs to: the employee's current one, or the row is not in use. null = they have none. */
  gradeId: string | null;
  /** The Job Grade whose entitlement tables are kept until `benefitOn`. null = there is none for this date, and the row changes
   *  no leave. */
  keptGradeId: string | null;
  /** The day the Job Grade started, or the Group Join Date without one. */
  gradeStartedOn: string;
  benefitOn: string;
};
/** The live row as every reader of the rule needs it: it counts, so both grades are there. */
export type LeaveBenefitDate = LiveLeaveBenefitDate & { gradeId: string; keptGradeId: string };

/** Days of one leave type before and after a save, for the event's own record. */
export type LeaveBenefitDateDays = { leaveTypeId: string; before: number; after: number };

const columns = {
  id: employmentLeaveBenefitDate.id,
  employmentId: employmentLeaveBenefitDate.employmentId,
  gradeId: employmentLeaveBenefitDate.gradeId,
  keptGradeId: employmentLeaveBenefitDate.keptGradeId,
  gradeStartedOn: employmentLeaveBenefitDate.gradeStartedOn,
  benefitOn: employmentLeaveBenefitDate.benefitOn,
};

/** The live row of an `employment` row that counts: the one definition, as the condition of a join. */
const countsForEmployment = and(
  eq(employment.id, employmentLeaveBenefitDate.employmentId),
  eq(employment.tenantId, employmentLeaveBenefitDate.tenantId),
  eq(employment.gradeId, employmentLeaveBenefitDate.gradeId),
  isNotNull(employmentLeaveBenefitDate.keptGradeId),
  isNull(employmentLeaveBenefitDate.endedAt),
);
/** The rows of a statement joined with `countsForEmployment`: it leaves out every row without the two grades. */
const counted = (rows: LiveLeaveBenefitDate[]) => rows as LeaveBenefitDate[];

/** For a reader of `employment` that then asks the entitlement resolver: the counting date in its own statement, and none more.
 *  `.select({ …, leaveBenefitDate: withLeaveBenefitDate.columns }).leftJoin(withLeaveBenefitDate.table, withLeaveBenefitDate.on)`,
 *  and `benefitDatesOf(rows)` for `buildTemplateEntitlementResolver`. */
export const withLeaveBenefitDate = { table: employmentLeaveBenefitDate, on: countsForEmployment, columns } as const;
export const benefitDatesOf = (rows: readonly { leaveBenefitDate: LiveLeaveBenefitDate | null }[]): Map<string, LeaveBenefitDate> =>
  new Map(counted(rows.flatMap(({ leaveBenefitDate: date }) => (date ? [date] : []))).map((date) => [date.employmentId, date]));

/** The live rows that count, among `employmentIds`: one statement, one bind parameter whatever the batch size (ADR 0181),
 *  the partial unique index for the live rows and the employment's own key for the grade. */
export async function countingLeaveBenefitDatesTx(tx: Tx, employmentIds: readonly string[]): Promise<LeaveBenefitDate[]> {
  if (employmentIds.length === 0) return [];
  return counted(
    await tx
      .select(columns)
      .from(employmentLeaveBenefitDate)
      .innerJoin(employment, countsForEmployment)
      .where(anyUuid(employmentLeaveBenefitDate.employmentId, employmentIds)),
  );
}

/** The same rows by employment, for a caller that builds one resolver per day and hands each of them the dates. */
export async function leaveBenefitDatesByEmploymentTx(tx: Tx, employmentIds: readonly string[]): Promise<Map<string, LeaveBenefitDate>> {
  return new Map((await countingLeaveBenefitDatesTx(tx, employmentIds)).map((row) => [row.employmentId, row]));
}

/** The live row of one employment, with or without a kept grade. `inUse`: the employee is still in the row's Job Grade, or still
 *  in none, so this is the box and the date HR sees. */
export async function liveLeaveBenefitDateTx(tx: Tx, tenantId: string, employmentId: string): Promise<(LiveLeaveBenefitDate & { inUse: boolean }) | null> {
  const [row] = await tx
    .select({ ...columns, inUse: sql<boolean>`${employment.gradeId} is not distinct from ${employmentLeaveBenefitDate.gradeId}` })
    .from(employmentLeaveBenefitDate)
    .innerJoin(employment, and(eq(employment.id, employmentLeaveBenefitDate.employmentId), eq(employment.tenantId, employmentLeaveBenefitDate.tenantId)))
    .where(
      and(
        eq(employmentLeaveBenefitDate.tenantId, tenantId),
        eq(employmentLeaveBenefitDate.employmentId, employmentId),
        isNull(employmentLeaveBenefitDate.endedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * End the live row, if there is one. One UPDATE for an employee who has none, and nothing else.
 *
 * It returns null, and records nothing, when no row was ended: there was none, or the session may not end it (row security,
 * 10700). Nothing that changes a grade is such a session today: whoever may write `employment` is an administrator of the
 * company, and the movement sweep and an approved Contract posting, whose approver need not be one, are applied on the
 * worker's own connection. Should one ever be, the row stays live and the grade comparison above keeps it from counting.
 */
export async function endLeaveBenefitDateTx(
  tx: Tx,
  ctx: SessionContext,
  p: { employmentId: string; kind: LeaveBenefitDateEndedKind; reason?: string | null; days?: readonly LeaveBenefitDateDays[] },
): Promise<LiveLeaveBenefitDate | null> {
  const [ended] = await tx
    .update(employmentLeaveBenefitDate)
    .set({ endedAt: sql`now()`, endedBy: ctx.userId ?? null, endedKind: p.kind })
    .where(
      and(
        eq(employmentLeaveBenefitDate.tenantId, ctx.tenantId),
        eq(employmentLeaveBenefitDate.employmentId, p.employmentId),
        isNull(employmentLeaveBenefitDate.endedAt),
      ),
    )
    .returning(columns);
  if (!ended) return null;
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'employment',
    aggregateId: p.employmentId,
    eventType: LEAVE_BENEFIT_DATE_ENDED_EVENT,
    actor: actorOf(ctx),
    subjectEmploymentId: p.employmentId,
    payload: {
      leaveBenefitDateId: ended.id,
      kind: p.kind,
      benefitOn: ended.benefitOn,
      gradeId: ended.gradeId,
      keptGradeId: ended.keptGradeId,
      gradeStartedOn: ended.gradeStartedOn,
      ...(p.reason ? { reason: p.reason } : {}),
      ...(p.days ? { days: p.days } : {}),
    },
  });
  return ended;
}

/** Insert the live row. The caller has ended the previous one: the partial unique index refuses a second. */
export async function insertLeaveBenefitDateTx(
  tx: Tx,
  ctx: SessionContext,
  p: Omit<LiveLeaveBenefitDate, 'id'> & {
    reason?: string | null;
    days?: readonly LeaveBenefitDateDays[];
    /** The row this one repeats, after the start of the Job Grade was corrected in Employment History. */
    copyOf?: string;
  },
): Promise<LiveLeaveBenefitDate> {
  const values = {
    employmentId: p.employmentId,
    gradeId: p.gradeId,
    keptGradeId: p.keptGradeId,
    gradeStartedOn: p.gradeStartedOn,
    benefitOn: p.benefitOn,
  };
  const [row] = await tx
    .insert(employmentLeaveBenefitDate)
    .values({ tenantId: ctx.tenantId, ...values, setBy: ctx.userId ?? null })
    .returning(columns);
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'employment',
    aggregateId: p.employmentId,
    eventType: LEAVE_BENEFIT_DATE_SET_EVENT,
    actor: actorOf(ctx),
    subjectEmploymentId: p.employmentId,
    payload: {
      leaveBenefitDateId: row.id,
      benefitOn: p.benefitOn,
      gradeId: p.gradeId,
      keptGradeId: p.keptGradeId,
      gradeStartedOn: p.gradeStartedOn,
      ...(p.reason ? { reason: p.reason } : {}),
      ...(p.days ? { days: p.days } : {}),
      ...(p.copyOf ? { copyOf: p.copyOf } : {}),
    },
  });
  return row;
}

/** The date has arrived and the employee's leave was corrected for it: the memory of the nightly check. */
export async function recordLeaveBenefitDateReachedTx(
  tx: Tx,
  ctx: SessionContext,
  p: Pick<LeaveBenefitDate, 'id' | 'employmentId' | 'benefitOn'> & { today: string; corrected: number; days: number },
): Promise<void> {
  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'employment',
    aggregateId: p.employmentId,
    eventType: LEAVE_BENEFIT_DATE_REACHED_EVENT,
    actor: actorOf(ctx),
    subjectEmploymentId: p.employmentId,
    payload: { leaveBenefitDateId: p.id, benefitOn: p.benefitOn, today: p.today, corrected: p.corrected, days: p.days },
  });
}
