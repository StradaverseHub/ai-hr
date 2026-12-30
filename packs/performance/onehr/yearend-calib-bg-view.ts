// The BG CEO's view of the whole-group table: one unit on its own curve, or "All" with the units' own expected
// curves added up (performance only; potential keeps the normal target over everyone).
import { sourceFigure, sourceRound } from './source-numeric';
import { curveRows, gapWords, type CurveRow } from './yearend-calib-table-model';
import type { CalibTable } from './yearend-calib-table-service';
import type { CalibAxis } from './yearend-released-band';

export interface BgViewOptions {
  /** The unit asked for; null is "All". */
  unit: string | null;
  /** "{BG} overall". */
  heading: string;
  /** The profit-after-tax achievement a unit's curve follows. */
  patOf(company: string): number | null;
}

/** Each unit's `round(curve% / 100 * n)` added up (Python's half-to-even), shown as a share of those placed. */
function summedCurve(table: CalibTable, patOf: BgViewOptions['patOf']): CurveRow[] {
  const companies = [...new Set(table.rows.map((r) => r.company))];
  const units = companies.map((co) => curveRows('pm', table.rows.filter((r) => r.company === co), patOf(co)));
  const counts = curveRows('pm', table.rows, null);
  const placed = counts.reduce((n, c) => n + c.count, 0);
  const targets = counts.map((_, i) => units.reduce((sum, unit) => {
    const n = unit.reduce((t, c) => t + c.count, 0);
    return sum + sourceRound((unit[i]!.expected / 100) * n);
  }, 0));
  return counts.map((c, i) => {
    const gap = targets[i]! - c.count;
    return { ...c, expected: placed ? sourceFigure((targets[i]! / placed) * 100, 1)! : 0, gap, words: gapWords(gap) };
  });
}

export function bgView(axis: CalibAxis, table: CalibTable, o: BgViewOptions): CalibTable {
  if (o.unit !== null) {
    const rows = table.rows.filter((r) => r.company === o.unit);
    const pat = o.patOf(o.unit);
    return { ...table, rows, pat, curve: curveRows(axis, rows, pat) };
  }
  return { ...table, heading: o.heading, curve: axis === 'pm' ? summedCurve(table, o.patOf) : table.curve };
}
