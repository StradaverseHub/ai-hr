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
 *  Policy tab's read-only Review & Activate step. The keys are storage keys, so the existing five keep their names.
 *  a32e894e Stage 1 adds `payroll`, the Payroll Impact tab's one section. */
export type LeaveWorkspaceStep = 'identity' | 'eligibility' | 'entitlement' | 'application' | 'approvers' | 'review' | 'payroll';

/** Which workspace a leave type page draws. `type` is the Basic Information tab (was Leave Type), `policy` the Leave
 *  Policy tab, `payroll` the Payroll Impact tab (a32e894e Stage 1). */
export type LeaveWorkspaceView = 'type' | 'policy' | 'payroll';

/**
 * The sections of each workspace tab, in page order.
 *  · Leave Type — what the leave is: Basic Information and Visual Appearance (identity), Who is eligible, Who approves it.
 *  · Leave Policy — how it works: the Leave Cycle, earning and rounding, carry forward, the tables and the balance rules
 *    (the `entitlement` section), the application rules, then Review & Activate.
 *
 * a32e894e Stage 1 made the Leave Type tab one page. 69d66f90 Stage 1 (owner-approved plan, revision 2) does the same
 * for Leave Policy: NO tab has step buttons any more. Every section of a tab is drawn one below the other under its
 * heading, and the tab has one Save. The keys stay (storage keys, deep links, test keys): they name SECTIONS now.
 */
export const LEAVE_WORKSPACE_STEPS: Record<LeaveWorkspaceView, readonly LeaveWorkspaceStep[]> = {
  type: ['identity', 'eligibility', 'approvers'],
  policy: ['entitlement', 'application', 'review'],
  payroll: ['payroll'],
};

/**
 * 69d66f90 — the places inside a Leave Policy section a link may open: Review & Activate's Fix and Edit links, and an
 * old or saved `?openStep=` address. Each is an anchor on the page (`section-<key>-<leaveTypeId>`), drawn inside one of
 * the policy sections above; a folded one is opened before it is scrolled to.
 */
export const LEAVE_POLICY_PLACES = ['cycle', 'earning', 'carry', 'tables', 'balance', 'applicationLimits'] as const;
export type LeavePolicyPlace = (typeof LEAVE_POLICY_PLACES)[number];

/** A section key, or a place inside one, that a link may ask a workspace tab to open. */
export type LeaveWorkspaceSection = LeaveWorkspaceStep | LeavePolicyPlace;

/** The sections and places of each tab a link may name. */
export function leaveWorkspaceSectionsFor(view: LeaveWorkspaceView): readonly LeaveWorkspaceSection[] {
  return view === 'policy' ? [...LEAVE_WORKSPACE_STEPS.policy, ...LEAVE_POLICY_PLACES] : LEAVE_WORKSPACE_STEPS[view];
}

/** Which tab draws a section (or a place inside one); null for a name no tab draws. */
export function leaveWorkspaceViewOf(section: string | null | undefined): LeaveWorkspaceView | null {
  for (const view of ['type', 'policy', 'payroll'] as const) {
    if ((leaveWorkspaceSectionsFor(view) as readonly string[]).includes(section ?? '')) return view;
  }
  return null;
}

/** The anchor id of one section (or place) of one leave type's workspace. */
export function leaveWorkspaceSectionId(section: LeaveWorkspaceSection, leaveTypeId: string): string {
  return `section-${section}-${leaveTypeId}`;
}

/** a32e894e / 69d66f90 — every workspace tab is one page: its sections one below the other, no step buttons, one Save. */
export function leaveWorkspaceStacked(view: LeaveWorkspaceView): boolean {
  return view === 'type' || view === 'policy' || view === 'payroll';
}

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
/**
 * a32e894e Stage 1 — Payroll Impact, the fifth tab. It is the leave types page drawn in its payroll view, selected by
 * this query value (no new route: same guard, same reads, same writers as the Basic Information tab). The view only
 * picks which section is drawn; it grants nothing.
 */
export const LEAVE_PAYROLL_VIEW_PARAM = 'view';
export const LEAVE_PAYROLL_VIEW_VALUE = 'payroll';
export const LEAVE_PAYROLL_IMPACT_HREF = `/admin/leave-config/types?${LEAVE_PAYROLL_VIEW_PARAM}=${LEAVE_PAYROLL_VIEW_VALUE}`;
export const LEAVE_POLICY_HREF = '/admin/leave-config/policy';
/** The Leave Type tab's address (the leave types page). */
export const LEAVE_TYPE_HREF = '/admin/leave-config/types';

/**
 * The address that opens one section of one leave type on the Leave Type tab (the page opens and scrolls to it).
 */
export function leaveTypeStepHref(leaveTypeId: string, step: 'identity' | 'eligibility' | 'approvers'): string {
  return `${LEAVE_TYPE_HREF}?openType=${encodeURIComponent(leaveTypeId)}&openStep=${step}#type-${encodeURIComponent(leaveTypeId)}`;
}

/**
 * 69d66f90 — the address that opens one section (or a place inside one) of one leave type on the Leave Policy tab.
 * Review & Activate's links use it: on the same page the workspace scrolls to the place without reloading (and opens it
 * if folded); from anywhere else it opens the tab and scrolls there.
 */
export function leavePolicySectionHref(leaveTypeId: string, section: 'entitlement' | 'application' | 'review' | LeavePolicyPlace): string {
  return `${LEAVE_POLICY_HREF}?openType=${encodeURIComponent(leaveTypeId)}&openStep=${section}#type-${encodeURIComponent(leaveTypeId)}`;
}

/**
 * 69d66f90 — the place on the Leave Policy page that fixes a Review & Activate finding (core/leave-policy-review.ts
 * `LeavePolicyStep`), or null for the two that are fixed on another tab (`tables` → Entitlement Table, `assignment` →
 * Employee Assignment), which keep their tab links.
 */
export function leavePolicyPlaceFor(step: string): 'application' | LeavePolicyPlace | null {
  if (step === 'application') return 'application';
  if (step === 'tables' || step === 'assignment') return null;
  return (LEAVE_POLICY_PLACES as readonly string[]).includes(step) ? (step as LeavePolicyPlace) : null;
}

/**
 * 69d66f90 — where an old or saved `?openStep=` address belongs. Before this item the Leave Type tab drew every step
 * (`/admin/leave-config/types?openStep=application`) and the Leave Policy tab linked to Step 1 of the Leave Type tab
 * for the rules that were edited there. A step this tab does not draw is moved to the tab that draws it now, with the
 * same leave type; null when this tab draws it (or nothing does).
 */
export function leaveWorkspaceMovedHref(
  view: LeaveWorkspaceView,
  openType: string | null | undefined,
  openStep: string | null | undefined,
): string | null {
  const owner = leaveWorkspaceViewOf(openStep);
  if (!owner || owner === view || owner === 'payroll' || !openType || !UUID.test(openType)) return null;
  return owner === 'policy'
    ? leavePolicySectionHref(openType, openStep as 'entitlement')
    : leaveTypeStepHref(openType, openStep as 'identity');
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
