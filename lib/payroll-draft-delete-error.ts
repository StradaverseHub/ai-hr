/**
 * 82a98bda — WHICH MESSAGE A REFUSED DRAFT DELETE SHOWS.
 *
 * Before this, every failure other than "not a draft" read "The draft payroll process could not be deleted.
 * Please try again…", whatever the cause: a record still linked to the run, the month being held by another
 * payroll action, the operator's access having changed since sign-in, or a second click on a draft the first
 * click had already deleted. Only the server log knew which. Each of those now has its own message; the
 * general one is left for a failure nobody has classified yet (still logged in full on the server).
 *
 * Classified by error NAME, not by class identity, so this stays a pure module the page tests can import without
 * the payroll core (same convention as lib/payroll-noncash-error.ts).
 */
export type DraftDeleteMessageKey =
  | 'deleteDraftNotDraft'
  | 'deleteDraftGone'
  | 'deleteDraftBusy'
  | 'deleteDraftBlocked.rewards'
  | 'deleteDraftBlocked.leave'
  | 'deleteDraftBlocked.loan'
  | 'deleteDraftBlocked.attendance'
  | 'deleteDraftBlocked.tax'
  | 'deleteDraftBlocked.history'
  | 'deleteDraftBlocked.linked'
  | 'deleteDraftFailed';

const BLOCK_REASONS = new Set(['rewards', 'leave', 'loan', 'attendance', 'tax', 'history', 'linked']);

export function draftDeleteMessageKey(error: unknown): DraftDeleteMessageKey {
  if (!(error instanceof Error)) return 'deleteDraftFailed';
  switch (error.name) {
    case 'BatchNotDraftError':
      return 'deleteDraftNotDraft';
    case 'DraftBatchNotFoundError':
      return 'deleteDraftGone';
    // Thrown by the period lock when another payroll action holds this company's month, the company is outside the
    // operator's payroll scope, or the session's roles no longer match their access (core/payroll-period-lock.ts).
    // Nothing was written; reloading and trying again is the right next step in every one of those cases.
    case 'PayrollPeriodOwnershipUnavailable':
      return 'deleteDraftBusy';
    case 'DraftDeleteBlockedError': {
      const reason = 'reason' in error ? String((error as { reason: unknown }).reason) : '';
      return BLOCK_REASONS.has(reason) ? (`deleteDraftBlocked.${reason}` as DraftDeleteMessageKey) : 'deleteDraftBlocked.linked';
    }
    default:
      return 'deleteDraftFailed';
  }
}
