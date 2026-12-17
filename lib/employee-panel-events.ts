/**
 * 73772a36 — "the previous person's details are cleared first". The shared employee panel navigates with
 * `router.push` inside a transition, so the server-rendered workspace beside it keeps showing the person being
 * navigated AWAY from until the next person's page arrives. A panel mounted with `announceSelection` dispatches this
 * event the moment a person is chosen; the Leave Management workspace guard hides the outgoing person's header and
 * tab at once and shows its loading state until the page for the chosen person has replaced them.
 *
 * Navigation state only: the event carries the chosen id so the guard can tell a real switch from a click on the
 * person already shown. The server still admits (or refuses) the id exactly as before.
 */
export const EMPLOYEE_PANEL_SELECT_EVENT = 'aihr:employee-panel-select';
export type EmployeePanelSelectDetail = { id: string };
/** The same contract for the workspace's own controls (tab, leave year, leave type): a change of view is pending. */
export const WORKSPACE_VIEW_PENDING_EVENT = 'aihr:workspace-view-pending';
export type WorkspaceViewPendingDetail = {
  key: string;
  /** e69ea031 — which guard the change is for: the tab's content (`'tab'`, the default) or the Details section below
   *  the overview (`'details'`), so opening a leave type's details never hides the overview beside it. */
  scope?: string;
};
