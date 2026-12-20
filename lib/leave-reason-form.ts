/**
 * f03e1456 — the leave application forms' reason field, read the same way by every web action that submits or edits
 * leave (app/leave/actions.ts, app/me/actions.ts). Pure: shared by the client field and the server actions.
 *
 * The form posts ONE of two shapes:
 *  - `leaveReasonId` (a <select>), when the tenant has active reasons: '' (no reason), a reason id, or KEEP_LEAVE_REASON
 *    on the edit form, meaning "keep the reason this application already records" (typed by hand, or a reason since
 *    renamed or deactivated);
 *  - `reason` (the typed box, as before), when it has none.
 * Either way the action sets `listedReasonOnly`, so the service refuses typed text once the tenant has an active
 * reason (a stale form, or a hand-made post). Whether a reason is required is unchanged: optional.
 */
export const KEEP_LEAVE_REASON = 'keep';

export type LeaveReasonFormInput = {
  reason?: string;
  leaveReasonId?: string;
  keepReason?: boolean;
  listedReasonOnly: true;
};

export function leaveReasonFromForm(fd: FormData): LeaveReasonFormInput {
  if (fd.has('leaveReasonId')) {
    const picked = String(fd.get('leaveReasonId') ?? '').trim();
    if (picked === KEEP_LEAVE_REASON) return { keepReason: true, listedReasonOnly: true };
    return picked ? { leaveReasonId: picked, listedReasonOnly: true } : { listedReasonOnly: true };
  }
  const typed = fd.get('reason');
  return { reason: typeof typed === 'string' && typed !== '' ? typed : undefined, listedReasonOnly: true };
}
