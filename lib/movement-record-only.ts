import { MOVEMENT_EMPLOYMENT_PERIOD_FIELDS, normalizedMovementEmploymentPeriods } from './movement-employment-periods';
import { MOVEMENT_END_DATE_FIELDS, MOVEMENT_FLAT_FIELDS } from './movement-pending-input';

/**
 * Board ba3d0460 — the New Event form's reading of "nothing differs", so it can offer the record-only tick only when
 * it applies. A mirror of the service's no-op rule (core/movement.ts movementDeltas), for the screen only: the
 * service decides again on save and honours the tick only when its own diff finds nothing.
 *
 * `posted` reads the form's value for a field name (null = the form did not carry it, which means untouched).
 * `current` is the employee's record the left column shows.
 */
export type MovementRecordOnlyCurrent = Record<string, string | null | undefined>;

const PLAIN_FIELDS = [
  'departmentId', 'positionId', 'businessUnitId', 'locationId', 'gradeId',
  ...MOVEMENT_FLAT_FIELDS, ...MOVEMENT_END_DATE_FIELDS, 'paymentMethod',
] as const;
/** Pay structure moves only an existing salary record (the service's `hasComp` rule). */
const PAY_STRUCTURE_FIELDS = ['currency', 'payMode', 'paymentTerm'] as const;
/** The Rate is money: compared to the cent, never as text ("150" and "150.00" are the same rate). */
const cents = (amount: string) => Math.round(Number(amount) * 100);

export function movementFormChangesNothing(
  posted: (name: string) => string | null,
  current: MovementRecordOnlyCurrent,
  behaviour: string,
  effectiveDate: string,
): boolean {
  const value = (name: string) => {
    const raw = posted(name);
    return raw === null ? undefined : raw.trim() || null;
  };
  const differs = (name: string) => {
    const next = value(name);
    return next !== undefined && next !== (current[name] ?? null);
  };
  // An empty Department is refused by name, never saved as a record only.
  if (value('departmentId') === null) return false;
  if (PLAIN_FIELDS.some(differs)) return false;
  const manager = value('managerEmploymentId');
  if (manager !== undefined && manager !== (current.managerEmploymentId ?? null)
    && (manager !== null || behaviour === 'reportingLineChange')) return false;
  const type = value('employmentType');
  if (type && type !== (current.employmentType ?? null)) return false;
  const salary = value('basicSalary');
  if (salary && Number(salary) !== Number(current.basicSalary ?? NaN)) return false;
  if (current.basicSalary != null) {
    if (PAY_STRUCTURE_FIELDS.some(differs)) return false;
    // An emptied Rate keeps the current one. Text that is no amount is a change, so Save reaches the service's own refusal.
    const rate = value('rateAmount');
    if (rate && (current.rateAmount == null || cents(rate.replace(/,/g, '')) !== cents(current.rateAmount))) return false;
  }
  const confirmation = behaviour === 'confirmation' ? effectiveDate : value('confirmationDate');
  if (confirmation !== undefined && confirmation !== (current.confirmationDate ?? null)) return false;
  const periods = normalizedMovementEmploymentPeriods(Object.fromEntries(MOVEMENT_EMPLOYMENT_PERIOD_FIELDS
    .flatMap(field => { const raw = posted(field); return raw === null ? [] : [[field, raw]]; })));
  return !MOVEMENT_EMPLOYMENT_PERIOD_FIELDS.some(field => periods[field] !== undefined && periods[field] !== (current[field] ?? null));
}
