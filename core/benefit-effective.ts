/**
 * 7ee0135e — "Benefit Effective" on the administrator's Profile > Leave tab, DERIVED AND NEVER STORED.
 *
 * Each row is one Job Grade period read from Employment History, and the current row names the entitlement table the
 * leave engine gives this employee today for every leave type that has tables. Nothing here is typed in or saved:
 *   • the grade periods come from the canonical movement projection (`movementReportFactsTx`) and its one grade
 *     replay (`movementGradeEvidence`, placed on the hire date and on every row's own Effective Date);
 *   • the current tables come from `employeeAssignmentOverviewTx` — the answer Leave Configuration > Employee
 *     Assignment shows, which is the engine's own batched resolver (`buildTemplateEntitlementResolver`).
 * So this module stores nothing and decides nothing, for the reason core/entitlement-scheme-view.ts gives: a saved
 * "benefit" copy could disagree with the rules that actually give the days.
 *
 * Honest gaps, never guesses:
 *   • A past row names the tables recorded as that period ended (Stage 2, owner decision D1, 21 Dec 2026:
 *     core/benefit-period-snapshot.ts writes them inside the movement transaction, before the grade changes). A
 *     period that ended before Stage 2 was installed has no record and says "Not recorded" (`tables: null`): the
 *     resolver at a past date would match TODAY's grade (employment.grade_id is a plain, undated column), so it is
 *     never worked out after the fact.
 *   • Where the replay cannot tell which grade applied (`gradeKnown: false`), the grade is null ("Not recorded"),
 *     never today's grade.
 *
 * r2 — each period also carries the Employment History event that started it and whether its date may be corrected from
 * the card. The correction itself is Employment History's (core/benefit-start-date.ts); this module still only reads.
 *
 * Cost: one tenant transaction, READ ONLY. One movement projection for this one employment (its four set reads), one
 * job-grade name read for the grades the periods name, one batched resolver read for the current period and one read
 * of the recorded past periods. No per-period or per-row query.
 */
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { benefitPeriodSnapshot, jobGrade, leaveType } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { addCalendarDays } from '../lib/hr-date-calendar';
import type { BenefitStartDateAlsoChange, BenefitStartDateLock } from '../lib/benefit-start-date';
import { movementReportFactsTx } from './movement';
import { employeeAssignmentOverviewTx } from './read';

export type BenefitEffectiveTable = {
  leaveTypeId: string;
  leaveTypeName: string;
  /** null = the leave type has tables but none reaches this employee ("No table"). */
  tableName: string | null;
  /** Reached through the leave type's default table. */
  viaDefault: boolean;
};

export type BenefitEffectivePeriod = {
  startDate: string;
  /** null = open: effective until another grade period replaces it. */
  endDate: string | null;
  gradeId: string | null;
  /** false = Employment History cannot tell which grade applied; shown as "Not recorded". */
  gradeKnown: boolean;
  gradeName: string | null;
  /** The current period: today's answer. A past period: what was recorded as it ended (Stage 2), or null = Not recorded. */
  tables: BenefitEffectiveTable[] | null;
  /** r2 — the Employment History event that started this period; null for the first period, or when none can be named. */
  movementId: string | null;
  /** r2 — why this start date cannot be corrected from the card; null = Employment History can correct it in place
   *  (the viewer's own right to correct this employee is the caller's to add, and the service checks it on save). */
  startDateLock: BenefitStartDateLock | null;
  /** r2 — what else the event behind a start date the card can correct also changed, because that moves with it. Empty
   *  for a grade-only event and for every row the card does not correct. */
  alsoChanges: BenefitStartDateAlsoChange[];
};

/** A Job Grade period as Employment History dates it. */
type BenefitPeriodSpan = Pick<BenefitEffectivePeriod, 'startDate' | 'endDate' | 'gradeId' | 'gradeKnown'>;
type PeriodRow = { effectiveDate: string; status: string };
type Placement = { date: string; gradeId: string | null; gradeKnown: boolean };

/**
 * Pure: split an employment's life into Job Grade periods. A period starts on the hire date, and a new one starts on
 * an APPLIED row's Effective Date only when the grade placed on that date differs from the running period's. Rows
 * that change other things (salary, confirmation, a transfer within the same grade) therefore never split a period.
 * End = the day before the next start (HR calendar arithmetic); the last period is open. Oldest first.
 */
export function buildBenefitEffectivePeriods(
  hireDate: string,
  rows: readonly PeriodRow[],
  placements: readonly Placement[],
): BenefitPeriodSpan[] {
  const at = new Map(placements.map((p) => [p.date, p]));
  const place = (date: string) => {
    const p = at.get(date);
    return p && p.gradeKnown ? { gradeId: p.gradeId, gradeKnown: true } : { gradeId: null, gradeKnown: false };
  };
  const dates = [...new Set(rows.filter((r) => r.status === 'applied' && r.effectiveDate > hireDate).map((r) => r.effectiveDate))].sort();
  const periods: { startDate: string; gradeId: string | null; gradeKnown: boolean }[] = [{ startDate: hireDate, ...place(hireDate) }];
  for (const date of dates) {
    const next = place(date);
    const last = periods[periods.length - 1];
    if (next.gradeKnown === last.gradeKnown && next.gradeId === last.gradeId) continue;
    periods.push({ startDate: date, ...next });
  }
  return periods.map((p, i) => ({
    ...p,
    endDate: i + 1 < periods.length ? addCalendarDays(periods[i + 1].startDate, -1) : null,
  }));
}

type OpeningRow = PeriodRow & { id: string; behaviourKind: string; events: readonly { eventType: string; payload: unknown }[]; inPlaceCorrection?: { editable: boolean; laterEvent: boolean } };

/** The grade leg itself, and the two records that only say an event was scheduled or took effect (its own legs follow). */
const NOT_ANOTHER_CHANGE = new Set(['employment.grade.changed', 'employment.movement.scheduled', 'employment.movement.applied']);

/** Pure (r2): the kinds of change one event recorded besides the grade. The writer records a leg only for a value that
 * really changed, so the legs are the answer. Anything not recognised counts as another detail, never as nothing. */
export function alsoChangedBy(events: readonly { eventType: string }[]): BenefitStartDateAlsoChange[] {
  const others = events.filter((event) => !NOT_ANOTHER_CHANGE.has(event.eventType));
  const salary = others.filter((event) => event.eventType === 'compensation.set').length;
  return [...(salary ? ['salary' as const] : []), ...(others.length > salary ? ['otherDetails' as const] : [])];
}

/**
 * Pure (r2): which event started each period, and whether its date may be corrected from the card. The event is the
 * applied row on the period's start date whose own grade change moved the employee to that period's grade. Only the
 * CURRENT period can be corrected here, and only while that row is the most recent event that changed the employee's
 * details; the first period is the Group Join Date, which has its own correction (owner decision D3). A Confirmation
 * that also moved the grade stays with Employment History: its Effective Date IS the Confirmation Date, which can change
 * leave days, and a correction from this card never does.
 */
export function withPeriodOpenings<T extends BenefitPeriodSpan>(periods: readonly T[], rows: readonly OpeningRow[], currentIndex: number):
  (T & Pick<BenefitEffectivePeriod, 'movementId' | 'startDateLock' | 'alsoChanges'>)[] {
  return periods.map((period, i) => {
    if (i === 0) return { ...period, movementId: null, startDateLock: 'firstPeriod' as const, alsoChanges: [] };
    const opening = period.gradeKnown ? rows.findLast((row) => row.status === 'applied' && row.effectiveDate === period.startDate
      && row.events.some((event) => event.eventType === 'employment.grade.changed'
        && ((event.payload as { after?: string | null } | null)?.after ?? null) === period.gradeId)) : undefined;
    const lock: BenefitStartDateLock | null = i < currentIndex || opening?.inPlaceCorrection?.laterEvent ? 'laterEvent'
      : i === currentIndex && opening?.inPlaceCorrection?.editable && opening.behaviourKind !== 'confirmation' ? null : 'otherSource';
    return { ...period, movementId: opening?.id ?? null, startDateLock: lock, alsoChanges: opening && !lock ? alsoChangedBy(opening.events) : [] };
  });
}

/** One employment's grade periods, OLDEST FIRST, with the event behind each start date and the index of the current one
 * (-1 when the employee has not started). One movement projection; null when the employment is not visible. The card and
 * the start-date correction (core/benefit-start-date.ts) read it through here, so they cannot disagree. */
export async function benefitPeriodSpansTx(tx: Tx, tenantId: string, employmentId: string, asOf: string) {
  const [facts] = await movementReportFactsTx(tx, tenantId, [employmentId], [], { placeAtRowDates: true, inPlaceCorrection: true });
  if (!facts) return null;
  const spans = buildBenefitEffectivePeriods(facts.hireDate, facts.rows, facts.placements);
  const currentIndex = spans.findLastIndex((p) => p.startDate <= asOf);
  return { periods: withPeriodOpenings(spans, facts.rows, currentIndex), currentIndex };
}

type RecordedRow = { periodEnd: string; gradeId: string | null; leaveTypeId: string; leaveTypeName: string | null; tableName: string | null; viaDefault: boolean };

/** Stage 2 — the live recorded period tables of one employment, newest record first (core/benefit-period-snapshot.ts).
 * One statement under the caller's row security (administrators, for the employments they may see); the leave type's
 * name is read now, as Employee Assignment reads it. Bounded. */
export function recordedBenefitPeriodsTx(tx: Tx, tenantId: string, employmentId: string): Promise<RecordedRow[]> {
  return tx
    .select({
      periodEnd: benefitPeriodSnapshot.periodEnd,
      gradeId: benefitPeriodSnapshot.gradeId,
      leaveTypeId: benefitPeriodSnapshot.leaveTypeId,
      leaveTypeName: leaveType.name,
      tableName: benefitPeriodSnapshot.templateName,
      viaDefault: benefitPeriodSnapshot.viaDefault,
    })
    .from(benefitPeriodSnapshot)
    .leftJoin(leaveType, eq(leaveType.id, benefitPeriodSnapshot.leaveTypeId))
    .where(and(eq(benefitPeriodSnapshot.tenantId, tenantId), eq(benefitPeriodSnapshot.employmentId, employmentId), isNull(benefitPeriodSnapshot.replacedAt)))
    .orderBy(desc(benefitPeriodSnapshot.recordedAt), asc(benefitPeriodSnapshot.id))
    .limit(5000);
}

/**
 * Pure: a past period's recorded tables, or null ("Not recorded"). A recorded set belongs to the period that ENDS on its
 * period_end and, where Employment History knows the period's grade, was recorded for that same grade; anything else
 * (a period re-dated since, or no record from before Stage 2) stays Not recorded rather than borrowing another
 * period's answer. Newest record per leave type wins; listed by leave type name, as Employee Assignment lists them.
 */
export function recordedTablesFor(
  period: { endDate: string | null; gradeId: string | null; gradeKnown: boolean },
  recorded: readonly RecordedRow[],
): BenefitEffectiveTable[] | null {
  if (period.endDate === null) return null;
  const mine = recorded.filter((r) => r.periodEnd === period.endDate && (!period.gradeKnown || r.gradeId === period.gradeId));
  if (!mine.length) return null;
  const byType = new Map<string, BenefitEffectiveTable>();
  for (const r of mine) {
    if (byType.has(r.leaveTypeId)) continue;
    byType.set(r.leaveTypeId, { leaveTypeId: r.leaveTypeId, leaveTypeName: r.leaveTypeName ?? '', tableName: r.tableName, viaDefault: r.viaDefault });
  }
  return [...byType.values()].sort((a, b) => a.leaveTypeName.localeCompare(b.leaveTypeName));
}

/**
 * The card's rows, NEWEST FIRST. `null` when the caller is not an administrator or the employment is not visible to
 * this session (employment row security decides, as it does for the rest of the profile).
 */
export async function benefitEffectivePeriodsFor(
  ctx: SessionContext,
  employmentId: string,
  asOf: string,
): Promise<BenefitEffectivePeriod[] | null> {
  if (!isAdmin(ctx)) return null;
  return withTenant(
    ctx,
    async (tx) => {
      const spans = await benefitPeriodSpansTx(tx, ctx.tenantId, employmentId, asOf);
      if (!spans) return null;
      const { periods, currentIndex } = spans;
      const gradeIds = [...new Set(periods.map((p) => p.gradeId).filter((id): id is string => !!id))];
      const [grades, overview, recorded] = await Promise.all([
        gradeIds.length
          ? tx
              .select({ id: jobGrade.id, name: jobGrade.name })
              .from(jobGrade)
              .where(and(eq(jobGrade.tenantId, ctx.tenantId), inArray(jobGrade.id, gradeIds)))
          : Promise.resolve([] as { id: string; name: string }[]),
        currentIndex >= 0 ? employeeAssignmentOverviewTx(tx, { tenantId: ctx.tenantId, employmentId, asOf }) : Promise.resolve(null),
        // Stage 2 — the tables recorded as each past period ended (core/benefit-period-snapshot.ts). One read of this
        // employment's live rows; the leave type's name is read now, as Employee Assignment reads it.
        periods.length > 1
          ? recordedBenefitPeriodsTx(tx, ctx.tenantId, employmentId)
          : Promise.resolve([]),
      ]);
      const nameOf = new Map(grades.map((g) => [g.id, g.name]));
      const tables: BenefitEffectiveTable[] = (overview ?? [])
        .filter((r) => r.hasTables)
        .map((r) => ({ leaveTypeId: r.leaveTypeId, leaveTypeName: r.leaveTypeName, tableName: r.tableName, viaDefault: r.via === 'default' }));
      return periods
        .map((p, i) => ({
          ...p,
          gradeName: p.gradeKnown && p.gradeId ? (nameOf.get(p.gradeId) ?? null) : null,
          tables: i === currentIndex ? tables : recordedTablesFor(p, recorded),
        }))
        .reverse();
    },
    { readOnlySnapshot: true },
  );
}
