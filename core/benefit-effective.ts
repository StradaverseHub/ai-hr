/**
 * 7ee0135e (Stage 1) — "Benefit Effective" on the administrator's Profile > Leave tab, DERIVED AND NEVER STORED.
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
 *   • Past rows carry `tables: null` ("Not recorded"). The system has never recorded which table applied in a past
 *     period, and the resolver at a past date would match TODAY's grade (employment.grade_id is a plain, undated
 *     column). Stage 2 (owner decision D1) would record it from the day it is built; it is not built here.
 *   • Where the replay cannot tell which grade applied (`gradeKnown: false`), the grade is null ("Not recorded"),
 *     never today's grade.
 *
 * Cost: one tenant transaction, READ ONLY. One movement projection for this one employment (its four set reads), one
 * job-grade name read for the grades the periods name, and one batched resolver read for the current period. No
 * per-period or per-row query.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import { jobGrade } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { addCalendarDays } from '../lib/hr-date-calendar';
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
  /** The current period only; null for past periods (Stage 1 records nothing). */
  tables: BenefitEffectiveTable[] | null;
};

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
): Omit<BenefitEffectivePeriod, 'gradeName' | 'tables'>[] {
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
      const [facts] = await movementReportFactsTx(tx, ctx.tenantId, [employmentId], [], { placeAtRowDates: true });
      if (!facts) return null;
      const periods = buildBenefitEffectivePeriods(facts.hireDate, facts.rows, facts.placements);
      const gradeIds = [...new Set(periods.map((p) => p.gradeId).filter((id): id is string => !!id))];
      const currentIndex = periods.findLastIndex((p) => p.startDate <= asOf);
      const [grades, overview] = await Promise.all([
        gradeIds.length
          ? tx
              .select({ id: jobGrade.id, name: jobGrade.name })
              .from(jobGrade)
              .where(and(eq(jobGrade.tenantId, ctx.tenantId), inArray(jobGrade.id, gradeIds)))
          : Promise.resolve([] as { id: string; name: string }[]),
        currentIndex >= 0 ? employeeAssignmentOverviewTx(tx, { employmentId, asOf }) : Promise.resolve(null),
      ]);
      const nameOf = new Map(grades.map((g) => [g.id, g.name]));
      const tables: BenefitEffectiveTable[] = (overview ?? [])
        .filter((r) => r.hasTables)
        .map((r) => ({ leaveTypeId: r.leaveTypeId, leaveTypeName: r.leaveTypeName, tableName: r.tableName, viaDefault: r.via === 'default' }));
      return periods
        .map((p, i) => ({
          ...p,
          gradeName: p.gradeKnown && p.gradeId ? (nameOf.get(p.gradeId) ?? null) : null,
          tables: i === currentIndex ? tables : null,
        }))
        .reverse();
    },
    { readOnlySnapshot: true },
  );
}
