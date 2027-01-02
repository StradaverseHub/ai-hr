/** a57a182b — which leave type migration 11220 ticks ("Replace approved Annual Leave on the same dates"), worked out here on its
 * own: neither the migration's SQL nor lib/leave-annual-replacement.ts is read, so a test that compares them with this compares two
 * separate statements of owner decision D1 (Medical, Hospitalization and Maternity Leave).
 * A row is `to_jsonb(leave_type)` (or a part of it with the columns named below). Its name is never looked at. */
type Row = Record<string, unknown>;

/** True: the row has the tick afterwards, and its rule version moved by one. */
export function tickedBy11220(row: Row): boolean {
  if (row.entitlement_type === 'none') return false;
  const role = typeof row.role === 'string' ? row.role : '';
  if (role !== '') return role === 'sick' || role === 'hospitalization' || role === 'maternity';
  return /^(sick|hospitalization|maternity|mc)$/i.test(String(row.code));
}
