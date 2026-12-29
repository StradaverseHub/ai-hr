/**
 * dea9ee30 D5 — DAILY ACCRUAL, ONE LINE FOR EACH MONTH. Daily Accrual adds a little leave every day, and each day is its own
 * ledger row. Wherever those rows are listed (Leave Management, Employee Balances and Leave Details all read the credits of
 * core/read.ts's breakdown; My Leave lists totals only) a calendar month is one line with the month's total. The ledger, and every
 * figure worked out from it, still reads the rows themselves.
 */
export type CreditLine = {
  /** The day the leave was added; for a month's line, the last of its days. */
  effectiveOn: string;
  /** The first of its days, on a month's line only. */
  from?: string;
  days: number;
};

/** `rows` in date order. A month with one row to put together, and every other row, stays as it is. */
export function oneLinePerMonth<T extends CreditLine>(rows: readonly T[], isDaily: (row: T) => boolean): T[] {
  const months = new Map<string, T[]>();
  for (const row of rows) {
    if (!isDaily(row)) continue;
    const month = row.effectiveOn.slice(0, 7);
    const own = months.get(month);
    if (own) own.push(row);
    else months.set(month, [row]);
  }
  return rows.flatMap((row) => {
    const own = isDaily(row) ? months.get(row.effectiveOn.slice(0, 7))! : [row];
    if (own.length === 1) return [row];
    // The line stands where the month's last row stood.
    if (row !== own[own.length - 1]) return [];
    return [{ ...row, from: own[0].effectiveOn, days: Math.round(own.reduce((sum, r) => sum + r.days, 0) * 100) / 100 }];
  });
}
