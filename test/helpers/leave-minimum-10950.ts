/** 54667f1a — what migration 10950 does to a leave type row, worked out here on its own: neither the migration's SQL nor
 * lib/leave-durations.ts is read, so a test that compares them with this compares two separate statements of the plan.
 * A row is `to_jsonb(leave_type)` (or a part of it with the columns named below) as it was before 10950. */
type Row = Record<string, unknown>;
const isOn = (value: unknown, action: string) =>
  Array.isArray(value) && value.some((rule: Row) => rule?.trigger === 'insufficient_balance' && rule.action === action && rule.enabled === true);

/** The minimum the row has afterwards. */
export function minimumAfter10950(row: Row): number | null {
  const minimum = row.min_days_per_application;
  if (minimum != null) return Number(minimum);
  const durations = Array.isArray(row.durations) ? (row.durations as unknown[]) : [];
  const parts = ['half_day_am', 'half_day_pm', 'hourly'].filter((d) => durations.includes(d)).join('+');
  const wanted = parts === '' ? 1 : parts === 'half_day_am+half_day_pm' ? 0.5 : null;
  if (wanted === null) return null;
  return row.max_consecutive_days != null && Number(row.max_consecutive_days) < wanted ? null : wanted;
}

/** Does 10950 drop the enabled "refuse when the balance is not enough" rule of this row? */
export function dropsBalanceRule10950(row: Row): boolean {
  return row.allow_negative_balance === false && row.allow_unpaid_leave === false && isOn(row.override_rules, 'block') && !isOn(row.override_rules, 'split_unpaid');
}

/** Does 10950 write this row at all? Then its rule version moves by one. */
export const changedBy10950 = (row: Row): boolean =>
  minimumAfter10950(row) !== (row.min_days_per_application == null ? null : Number(row.min_days_per_application)) || dropsBalanceRule10950(row);
