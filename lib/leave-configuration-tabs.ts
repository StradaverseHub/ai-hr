/**
 * 9fc1a7ab (Stage 1) — LEAVE CONFIGURATION'S FOUR SUB-TABS, the pure half.
 *
 * Leave > Settings > Leave Configuration (the row was called Entitlements) has four tabs: Leave Type, Leave Policy,
 * Entitlement Table and Employee Assignment. Each is a presentation over today's owners (ADR
 * docs/adr/2026-12-18-leave-configuration-tabs.md): nothing is stored twice and no calculation changed.
 *
 * Two facts live here so the server pages, the client tab link and the tests read one definition:
 *   · which address each tab carries the selected leave type in (the two leave type workspaces keep the selection in
 *     the `#type-<id>` fragment; Employee Assignment reads `?leaveType=<id>`), so switching tab keeps the same leave
 *     type selected;
 *   · which of the leave type's steps each workspace tab shows.
 */

/** The leave type workspace's step keys (app/admin/leave-config/types/leave-type-tabs.tsx `TAB_KEYS`) plus the Leave
 *  Policy tab's read-only Review & Activate step. The keys are storage keys, so the existing five keep their names. */
export type LeaveWorkspaceStep = 'identity' | 'eligibility' | 'entitlement' | 'application' | 'approvers' | 'review';

/** Which workspace a leave type page draws. `type` is the Leave Type tab, `policy` the Leave Policy tab. */
export type LeaveWorkspaceView = 'type' | 'policy';

/**
 * The steps of each workspace tab, in walk order.
 *  · Leave Type — what the leave is: name, code, paid, icon and colour (identity), Who is eligible, Who approves it.
 *  · Leave Policy — the rules governing it: cycle, earning, rounding, carry forward and balance (the `entitlement`
 *    step), application rules, then Review & Activate.
 */
export const LEAVE_WORKSPACE_STEPS: Record<LeaveWorkspaceView, readonly LeaveWorkspaceStep[]> = {
  type: ['identity', 'eligibility', 'approvers'],
  policy: ['entitlement', 'application', 'review'],
};

export function leaveWorkspaceStepsFor(view: LeaveWorkspaceView): readonly LeaveWorkspaceStep[] {
  return LEAVE_WORKSPACE_STEPS[view];
}

/** A step that belongs to the other workspace tab is not drawn here: the first step of this one is. */
export function leaveWorkspaceStepIn(view: LeaveWorkspaceView, step: string | null | undefined): LeaveWorkspaceStep {
  const steps = LEAVE_WORKSPACE_STEPS[view];
  return (steps as readonly string[]).includes(step ?? '') ? (step as LeaveWorkspaceStep) : steps[0]!;
}

/** The address of Employee Assignment for one leave type. */
export const LEAVE_ASSIGNMENT_HREF = '/admin/leave-config/assignment';
export const LEAVE_POLICY_HREF = '/admin/leave-config/policy';
/** The Leave Type tab's address (the leave types page). */
export const LEAVE_TYPE_HREF = '/admin/leave-config/types';

/**
 * The address that opens one step of one leave type on the Leave Type tab. 0a9934e0 / 5bd47b9c put the leave cycle,
 * carry forward and the application limits, timing, duration and fields in Step 1 (`identity`), which only the Leave
 * Type tab draws, so the Leave Policy tab links there to edit them.
 */
export function leaveTypeStepHref(leaveTypeId: string, step: 'identity' | 'eligibility' | 'approvers'): string {
  return `${LEAVE_TYPE_HREF}?openType=${encodeURIComponent(leaveTypeId)}&openStep=${step}#type-${encodeURIComponent(leaveTypeId)}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The leave type a `#type-<id>` fragment or a `?leaveType=<id>` query names, or null. Only a well-formed id is read,
 *  because it is put back into an internal address. */
export function selectedLeaveTypeFrom(loc: { hash?: string; search?: string }): string | null {
  const fromHash = (loc.hash ?? '').match(/^#type-(.+)$/)?.[1] ?? null;
  if (fromHash && UUID.test(fromHash)) return fromHash;
  const fromQuery = new URLSearchParams(loc.search ?? '').get('leaveType');
  return fromQuery && UUID.test(fromQuery) ? fromQuery : null;
}

/**
 * The address a Leave Configuration tab opens with the current leave type kept. The two workspace tabs take it as
 * the `#type-<id>` fragment their rail reads; Employee Assignment takes `?leaveType=<id>` (its page is a server
 * component and a fragment never reaches the server) and the fragment too, so leaving it keeps the choice again.
 */
export function leaveConfigTabHref(href: string, leaveTypeId: string | null): string {
  if (!leaveTypeId || !UUID.test(leaveTypeId)) return href;
  if (href === LEAVE_ASSIGNMENT_HREF) return `${href}?leaveType=${leaveTypeId}#type-${leaveTypeId}`;
  return `${href}#type-${leaveTypeId}`;
}
