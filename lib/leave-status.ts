/**
 * Can an HR admin cancel this record on the employee's behalf?
 *
 * Mirrors the gates `adminCancelLeave` (core/leave.ts) enforces authoritatively, so the button is
 * only offered where the service will accept it:
 *  - the viewer is not the subject (the service self-bans everyone below super_admin, and a UI that
 *    offered the button to someone it will refuse is worse than no button);
 *  - the record is still pending or approved;
 *  - it is not an APPROVED replacement (TOIL) leave — `consumeReplacementLeaveTx` has no inverse.
 *
 * The service ALSO refuses a month whose payroll is closed. That is a DB read, so it cannot be
 * mirrored here; the refusal is told where HR pressed the button.
 */
export function canAdminCancelLeave(r: {
  status: string;
  typeCode: string | null;
  personId: string | null;
}, viewerPersonId: string | null | undefined): boolean {
  const isOwn = viewerPersonId != null && r.personId === viewerPersonId;
  if (isOwn) return false;
  if (r.status !== 'pending' && r.status !== 'approved') return false;
  if (r.status === 'approved' && r.typeCode === 'REPLACEMENT') return false;
  return true;
}
