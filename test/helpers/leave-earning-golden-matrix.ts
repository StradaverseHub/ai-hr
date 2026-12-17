/**
 * 2e1666ba — THE EARNING METHOD × LEAVE CYCLE MATRIX the golden file pins.
 *
 * Board item 2e1666ba renames "Leave Year Type" to "Leave Cycle" and "None" to "Full Entitlement (Upfront)"
 * (Part 1), adds Yearly Accrual (Part 2) and an Event / Lifetime Quota cycle (Part 3). The reporter was told
 * "Part 1 changes no figures. Parts 2 and 3 only affect leave types that are switched to the new options."
 * This matrix is how that promise is checked: every PRE-EXISTING earning method crossed with every
 * PRE-EXISTING cycle, over joiners and long-serving employees, ordinary and leap years, with and without a
 * Maximum Balance — run through the same pure kernels the granting engines and the recalc kernel call:
 *
 *   · `projectExpectedEntitlement` — the figure every reproject path posts the ledger towards (the balance);
 *   · `earnedToDateFor`            — the one earned-to-date kernel the accrual sweep credits from;
 *   · `hireYearGrantDays`          — the hire grant / year-open first-year shape;
 *   · `earnedCycleStart` + `resolveLeaveYearCycle` — which window each of them reads.
 *
 * `test/fixtures/leave-earning-golden-2e1666ba.json` was generated from this matrix at origin/main
 * 11eeb2d50f, BEFORE any change of this item, and is never regenerated: the matrix holds only values that
 * existed then (no 'earned_yearly', no 'event'), so a later change that moves any of these figures fails the
 * golden instead of silently becoming the new baseline. New options are tested in their own files.
 *
 * Pure and DB-free: nothing here opens a connection.
 */
import {
  earnedCycleStart,
  earnedToDateFor,
  hireYearGrantDays,
  isEarnedMethod,
  projectExpectedEntitlement,
  resolveLeaveYearCycle,
} from '../../core/leave';
import type { LeaveTypeRules, ServiceBand } from '../../core/leave-compute';

/** Every earning method a leave type could hold at the base commit, and what each one stores. */
export const GOLDEN_METHODS: { label: string; rules: LeaveTypeRules }[] = [
  { label: 'upfront', rules: { accrualMethod: 'grant_on_hire_prorated' } },
  { label: 'null', rules: { accrualMethod: null, roundingMethod: 'none' } },
  { label: 'm1', rules: { accrualMethod: 'earned_monthly', accrualDay: 1 } },
  { label: 'm15', rules: { accrualMethod: 'earned_monthly', accrualDay: 15 } },
  { label: 'q', rules: { accrualMethod: 'earned_quarterly' } },
  { label: 'd', rules: { accrualMethod: 'earned_daily' } },
  { label: 'd_max10', rules: { accrualMethod: 'earned_daily', maxBalanceDays: 10 } },
  { label: 'upfront_max10', rules: { accrualMethod: 'grant_on_hire_prorated', maxBalanceDays: 10 } },
];

/** Every Leave Cycle value at the base commit: the company default under both company cycles, and the three
 *  per-type overrides (each also under an anniversary company, to show the override wins). */
export const GOLDEN_CYCLES: { label: string; override: string | null; company: string }[] = [
  { label: 'co_cal', override: null, company: 'calendar' },
  { label: 'co_ann', override: null, company: 'anniversary' },
  { label: 'c2c', override: 'c2c', company: 'anniversary' },
  { label: 'a2a', override: 'a2a', company: 'calendar' },
  { label: 'a2c', override: 'a2c', company: 'anniversary' },
];

export const GOLDEN_TYPE_CODES = ['ANNUAL', 'MARRIAGE'] as const;

export const GOLDEN_HIRES = ['2019-03-10', '2025-06-15', '2026-01-01', '2026-07-23', '2027-02-28', '2028-02-29'];

export const GOLDEN_AS_OF = [
  '2026-01-31',
  '2026-06-14',
  '2026-06-15',
  '2026-07-23',
  '2026-12-31',
  '2027-06-15',
  '2028-02-29',
  '2028-12-31',
];

/** 16 days a year at every length of service — the reporter's own figure. */
const BAND: ServiceBand = { fromYears: 0, toYears: null, days: 16 };
const floor = () => 0;

export type GoldenRow = {
  key: string;
  cycle: string | null;
  cycleStart: string;
  projection: { expected: number; windowStart: string; windowEnd: string } | null;
  earnedToDate: number | null;
  hireGrant: number;
};

export function goldenMatrix(): GoldenRow[] {
  const rows: GoldenRow[] = [];
  for (const m of GOLDEN_METHODS) {
    for (const c of GOLDEN_CYCLES) {
      for (const code of GOLDEN_TYPE_CODES) {
        for (const hiredOn of GOLDEN_HIRES) {
          for (const asOf of GOLDEN_AS_OF) {
            if (hiredOn > asOf) continue;
            const cycle = resolveLeaveYearCycle(c.override, c.company) ?? null;
            const cycleStart = earnedCycleStart(hiredOn, asOf, cycle);
            const projection = projectExpectedEntitlement(
              { hiredOn, leaveCycle: cycle, gradeId: null, companyId: 'co-golden', terminatedOn: null },
              code,
              floor,
              asOf,
              c.override,
              m.rules,
              () => BAND,
            );
            const method = m.rules.accrualMethod ?? null;
            const earnedToDate = isEarnedMethod(method)
              ? earnedToDateFor({
                  method,
                  accrualDay: m.rules.accrualDay == null ? null : Number(m.rules.accrualDay),
                  annualDays: BAND.days,
                  cycleStart,
                  hiredOn,
                  leaveCycle: cycle,
                  asOf,
                })
              : null;
            rows.push({
              key: [m.label, c.label, code, hiredOn, asOf].join('|'),
              cycle,
              cycleStart,
              projection,
              earnedToDate,
              hireGrant: hireYearGrantDays({ days: BAND.days, typeCode: code, yearCycleOverride: c.override, hiredOn }),
            });
          }
        }
      }
    }
  }
  return rows;
}

/** The golden file's columns, in order. One row per line so a moved figure shows up as a one-line diff. */
export const GOLDEN_COLUMNS = ['key', 'cycle', 'cycleStart', 'expected', 'windowStart', 'windowEnd', 'earnedToDate', 'hireGrant'] as const;

export function goldenRowCells(r: GoldenRow): (string | number | null)[] {
  const p = r.projection;
  return [r.key, r.cycle, r.cycleStart, p?.expected ?? null, p?.windowStart ?? null, p?.windowEnd ?? null, r.earnedToDate, r.hireGrant];
}

/** Serialises the matrix exactly as `test/fixtures/leave-earning-golden-2e1666ba.json` holds it. */
export function goldenFile(rows: GoldenRow[]): string {
  return (
    `{"base":"11eeb2d50f","columns":${JSON.stringify(GOLDEN_COLUMNS)},"rows":[\n` +
    rows.map((r) => JSON.stringify(goldenRowCells(r))).join(',\n') +
    '\n]}\n'
  );
}
