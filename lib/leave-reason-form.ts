/**
 * f03e1456 — the leave application forms' reason field, read the same way by every web action that submits or edits
 * leave (app/leave/actions.ts, app/leave/resubmit-actions.ts, app/me/actions.ts). Pure: shared by the client field and the
 * server actions.
 *
 * The form posts ONE of two shapes:
 *  - `leaveReasonId` (a <select>), when the tenant has active reasons: a reason id; NO_LEAVE_REASON, chosen from the list of
 *    an Optional field; '' while nothing is chosen; or KEEP_LEAVE_REASON on the edit form, meaning "keep the reason this
 *    application already records" (typed by hand, or a reason since renamed, deactivated or no longer ticked);
 *  - `reason` (the typed box, as before), when it has none.
 * A leave type that does not show the field (df384f3d) posts neither.
 *
 * Every web action sets `listedReasonOnly` here, on the server: it says that this caller's form HAS the list. The service
 * then refuses typed text once the tenant has an active reason (a stale form, or a hand-made post), and asks a leave type
 * whose Reason is Required for a reason, not for a remark in its place. Which reasons count is the service's
 * (core/leave-reason.ts resolveLeaveReasonForApplicationTx).
 */
export const KEEP_LEAVE_REASON = 'keep';
export const NO_LEAVE_REASON = 'none';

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
    return picked && picked !== NO_LEAVE_REASON ? { leaveReasonId: picked, listedReasonOnly: true } : { listedReasonOnly: true };
  }
  const typed = fd.get('reason');
  return { reason: typeof typed === 'string' && typed !== '' ? typed : undefined, listedReasonOnly: true };
}
