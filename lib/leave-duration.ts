/**
 * ADR-0048 — render a leave request's duration as a human label for history tables.
 * Full day → null (callers show the bare day figure). Half day → "Half day (AM/PM)". Hourly → the stored
 * hours ("2h"), NOT back-computed from `days` (round(hours/8,2) is lossy: 1h → 0.13). `t` is a `leave`
 * namespace translator. Returns null for full_day so the caller can decide to show nothing extra.
 *
 * b19e17cd — a full-day request with a half day on its first or last date says so ("First day: afternoon off" /
 * "Last day: morning off"), so the approver, the employee's history and the records export all show where the half
 * day falls. `halfDayEdge` is optional: callers that do not read it keep exactly their old label.
 */
export function durationLabel(
  t: (key: string, values?: Record<string, string | number>) => string,
  durationType: string | null | undefined,
  hours: string | number | null | undefined,
  halfDayEdge?: string | null,
): string | null {
  switch (durationType) {
    case 'half_day_am':
      return t('duration.half_day_am');
    case 'half_day_pm':
      return t('duration.half_day_pm');
    case 'hourly': {
      const h = hours == null ? null : Number(hours);
      // hours is the source of truth for display; fall back to the generic label if it's missing.
      return h != null && Number.isFinite(h) ? t('hoursUnit', { hours: trimNum(h) }) : t('duration.hourly');
    }
    default:
      // full_day (or unknown): no extra label unless the request has a half day on its first or last date.
      if (halfDayEdge === 'first') return t('halfDayEdge.first');
      if (halfDayEdge === 'last') return t('halfDayEdge.last');
      return null;
  }
}

/** "2.00" → "2", "2.50" → "2.5" — keeps the hours label tidy. */
function trimNum(n: number): string {
  return Number.isInteger(n) ? String(n) : String(n);
}

/**
 * b19e17cd — the "Half day" choice a leave form posted: 'first' / 'last', null when the form posted the field empty
 * (None, or the choice was hidden), undefined when the form has no such field at all. An edit treats null as "remove
 * the half day" and undefined as "keep the request's own"; an application treats both as none.
 */
export function halfDayEdgeFromForm(formData: FormData): 'first' | 'last' | null | undefined {
  if (!formData.has('halfDayEdge')) return undefined;
  const v = String(formData.get('halfDayEdge') ?? '').trim();
  return v === 'first' || v === 'last' ? v : null;
}
