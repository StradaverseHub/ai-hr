/**
 * How one Emergency Leave application is shared between Sick Leave, Annual Leave and unpaid days: pure arithmetic over
 * balances and day weights the leave engine has already read (core/leave.ts requestEmergencyLeave). No database.
 */

/** Round to 2 dp (mirrors the rest of the leave math). */
const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Pure SICK→ANNUAL→UPL cascade for an illness-driven emergency (Phase-B #12, ADR-0061). Cover as much of
 * the working-days span as the paid SICK balance allows FIRST (EA s.60F is paid), then Annual, then the
 * remainder as Unpaid. `sickCovered` + `alCovered` + `alShortfall` always sum to the span (within 2 dp).
 * Negative balances clamp to 0. No DB — unit-testable. When sickBalance ≤ 0 this degrades to exactly the
 * AL→UPL split (sickCovered 0), so the non-illness path can reuse the same shape.
 */
export function resolveEmergencyIllnessCascade(
  sickBalance: number,
  alBalance: number,
  workingDays: number,
): { sickCovered: number; alCovered: number; alShortfall: number } {
  const sickCovered = round2(Math.max(0, Math.min(sickBalance, workingDays)));
  const afterSick = round2(workingDays - sickCovered);
  const alCovered = round2(Math.max(0, Math.min(alBalance, afterSick)));
  const alShortfall = round2(afterSick - alCovered);
  return { sickCovered, alCovered, alShortfall };
}

/**
 * c3d7050f D4 — how an Emergency Leave span is shared between its paid parts, when a date may weigh differently in each:
 * `weights` holds each counted date in order, as Sick Leave and as Annual Leave would deduct it. Whole dates are taken
 * off the front, Sick Leave first while its balance covers the next date, then Annual Leave; `dates` left over are unpaid.
 *
 * Where both leave types weigh every date alike (no half-day shift in the span, or the same choice on both) the figures
 * are exactly those of the single walk this replaces, which measured Annual Leave against the span LESS THE SICK BALANCE:
 * a fraction of a Sick day that covers no whole date still comes off what Annual Leave may cover. Where they weigh
 * differently there is no such single span, and Annual Leave is measured against the dates Sick Leave left.
 * `days` is the whole span, each date at the weight of the part that takes it (an unpaid date: as Annual Leave).
 */
export function planEmergencyPaidParts(
  weights: readonly { sick: number; annual: number }[],
  sickBalance: number,
  annualBalance: number,
): { sick: { dates: number; days: number }; annual: { dates: number; days: number }; days: number } {
  const total = (part: 'sick' | 'annual', from: number) => round2(weights.slice(from).reduce((n, w) => n + w[part], 0));
  // Take leading dates from `from` while `cover` can absorb the next one WHOLE (a date is never shared between parts).
  const take = (part: 'sick' | 'annual', from: number, cover: number) => {
    let dates = 0;
    let days = 0;
    while (from + dates < weights.length) {
      const next = weights[from + dates][part];
      if (days + next > cover + 1e-9) break;
      days += next;
      dates += 1;
    }
    return { dates, days: round2(days) };
  };
  const { sickCovered } = resolveEmergencyIllnessCascade(sickBalance, 0, total('sick', 0));
  const sick = take('sick', 0, sickCovered);
  const left = total('annual', sick.dates);
  const alike = weights.every((w) => w.sick === w.annual);
  const open = alike ? round2(left - round2(sickCovered - sick.days)) : left;
  const { alCovered } = resolveEmergencyIllnessCascade(0, annualBalance, open);
  return { sick, annual: take('annual', sick.dates, alCovered), days: round2(sick.days + left) };
}
