/**
 * 9fc1a7ab (Stage 1) — LEAVE CONFIGURATION'S FOUR STEPS, the pure half.
 *
 * Leave > Settings > Leave Configuration (the row was called Entitlements) has four: Basic Information, Leave Policy,
 * Application Rules and Entitlement Table (d5444f97: the pay items of Payroll Impact are on Leave Policy, and that step is gone).
 * Each is a presentation over today's owners (ADR
 * docs/adr/2026-12-18-leave-configuration-tabs.md): nothing is stored twice and no calculation changed. ef42c78b folded
 * Employee Assignment into Entitlement Table; 565e61c4 gave the application rules a step of their own and removed Review &
 * Activate. 10581fd1 made the four steps of one leave type ONE SCREEN with one Save (types/leave-type-screen.tsx).
 *
 * Two facts live here so the server pages, the client tab link and the tests read one definition:
 *   · the address of one leave type on each step. a32e894e revision 4: it names it as `?leaveType=<id>`, so the
 *     server draws that one leave type; without it the leave types page is the list of all of them. 10581fd1: the step is
 *     `?view=` of the leave types page, and the addresses two steps had to themselves forward to it (`leaveTypeStepMovedHref`).
 *     The older `#type-<id>` fragment (saved links) is read once, in the browser, and moved into the query
 *     (`leaveTypeForwardHref`);
 *   · which of the leave type's steps each workspace tab shows.
 */

/** The leave type workspace's step keys (app/admin/leave-config/types/leave-type-tabs.tsx `TAB_KEYS`). The keys are storage
 *  keys, so the ones left keep their names. Two are gone, and their saved addresses still open: `eligibility` ("Who is
 *  eligible", ea12f4c1: `OLD_ELIGIBILITY_VALUE`) and `payroll` (Payroll Impact, d5444f97: `OLD_PAYROLL_VALUE`). */
export type LeaveWorkspaceStep = 'identity' | 'entitlement' | 'application' | 'approvers';

/** Which workspace a leave type page draws. `type` is the Basic Information tab (was Leave Type), `policy` the Leave
 *  Policy tab, `application` the Application Rules tab (565e61c4). */
export type LeaveWorkspaceView = 'type' | 'policy' | 'application';

/** 10581fd1 — every step of a leave type's one screen: the three above, and Entitlement Table. */
export const LEAVE_TYPE_SCREEN_VIEWS = ['type', 'policy', 'application', 'tables'] as const;
export type LeaveTypeScreenView = (typeof LEAVE_TYPE_SCREEN_VIEWS)[number];

/**
 * The sections of each workspace tab, in page order.
 *  · Leave Type — what the leave is: Basic Information with its Entitlement Type and Visual Appearance (identity), and
 *    Approval. ea12f4c1 removed Who is eligible; conditions already saved stay in force and are read on Entitlement Table.
 *  · Leave Policy — how it works: the Leave Cycle, earning, rounding, the balance rules, unpaid leave and the pay items (the
 *    `entitlement` section).
 *    4a310717: how much leave employees receive (the tables, the default table, carry forward) is the Entitlement Table
 *    step's alone.
 *  · Application Rules — what an application must meet (the `application` section). 565e61c4: it stood below the policy
 *    rules on Leave Policy; the section, its cards and their fields are the same.
 *
 * a32e894e Stage 1 made the Leave Type tab one page. 69d66f90 Stage 1 (owner-approved plan, revision 2) does the same
 * for Leave Policy: NO tab has step buttons any more. Every section of a tab is drawn one below the other under its
 * heading, and the tab has one Save. The keys stay (storage keys, deep links, test keys): they name SECTIONS now.
 */
export const LEAVE_WORKSPACE_STEPS: Record<LeaveWorkspaceView, readonly LeaveWorkspaceStep[]> = {
  type: ['identity', 'approvers'],
  policy: ['entitlement'],
  application: ['application'],
};

/**
 * 69d66f90 — the places inside a section a link (an old or saved `?openStep=` address) may open. Each is an anchor on the
 * page (`section-<key>-<leaveTypeId>`), drawn inside one of the sections above; a folded one is opened before it is
 * scrolled to. 4a310717: `carry` and `tables` were two more. Those settings are on the Entitlement Table step, and so is
 * where their addresses open (`leaveWorkspaceMovedHref`). 565e61c4: Application Limits is on Application Rules. d5444f97:
 * `unpaid` and `resignation` are the two sections of the removed Payroll Impact step a link still asks for. 80f9d462: `scheduler` is
 * the Automatic Entitlement Scheduler with Allow proration; it stood on Basic Information, without a place of its own.
 */
export const LEAVE_POLICY_PLACES = ['cycle', 'earning', 'scheduler', 'balance', 'unpaid', 'resignation'] as const;
export const LEAVE_APPLICATION_PLACES = ['applicationLimits'] as const;
export type LeaveWorkspacePlace = (typeof LEAVE_POLICY_PLACES)[number] | (typeof LEAVE_APPLICATION_PLACES)[number];

/** A section key, or a place inside one, that a link may ask a workspace tab to open. */
export type LeaveWorkspaceSection = LeaveWorkspaceStep | LeaveWorkspacePlace;

/** The sections and places of each tab a link may name. Entitlement Table's own places are named by the address's fragment. */
export function leaveWorkspaceSectionsFor(view: LeaveTypeScreenView): readonly LeaveWorkspaceSection[] {
  if (view === 'tables') return [];
  if (view === 'policy') return [...LEAVE_WORKSPACE_STEPS.policy, ...LEAVE_POLICY_PLACES];
  if (view === 'application') return [...LEAVE_WORKSPACE_STEPS.application, ...LEAVE_APPLICATION_PLACES];
  return LEAVE_WORKSPACE_STEPS[view];
}

/** Which tab draws a section (or a place inside one); null for a name no tab draws. */
export function leaveWorkspaceViewOf(section: string | null | undefined): LeaveWorkspaceView | null {
  for (const view of ['type', 'policy', 'application'] as const) {
    if ((leaveWorkspaceSectionsFor(view) as readonly string[]).includes(section ?? '')) return view;
  }
  return null;
}

/** The anchor id of one section (or place) of one leave type's workspace. */
export function leaveWorkspaceSectionId(section: LeaveWorkspaceSection, leaveTypeId: string): string {
  return `section-${section}-${leaveTypeId}`;
}

export function leaveWorkspaceStepsFor(view: LeaveWorkspaceView): readonly LeaveWorkspaceStep[] {
  return LEAVE_WORKSPACE_STEPS[view];
}

/** A step that belongs to the other workspace tab is not drawn here: the first step of this one is. */
export function leaveWorkspaceStepIn(view: LeaveWorkspaceView, step: string | null | undefined): LeaveWorkspaceStep {
  const steps = LEAVE_WORKSPACE_STEPS[view];
  return (steps as readonly string[]).includes(step ?? '') ? (step as LeaveWorkspaceStep) : steps[0]!;
}

/** Every leave type's tables. With a leave type it is an older address of that leave type's Entitlement Table step (`withLeaveType`). */
export const LEAVE_TABLES_HREF = '/admin/leave-config/entitlement-tables';
/** ef42c78b — where Employee Assignment was. Only a redirect answers there (`leaveAssignmentForwardHref`). */
export const LEAVE_ASSIGNMENT_HREF = '/admin/leave-config/assignment';
/**
 * 565e61c4 — Application Rules is the leave types page drawn in its application view, picked by this parameter (no new route:
 * same guard, same reads, same writers as the Basic Information tab). The view only picks which section is drawn; it grants
 * nothing. 10581fd1 — so are Leave Policy and Entitlement Table of one leave type: its steps are one page, and only the page
 * keeps what HR typed on one step while another is open. The two older addresses forward to it (`leaveTypeStepMovedHref`).
 */
export const LEAVE_VIEW_PARAM = 'view';
export const LEAVE_APPLICATION_VIEW_VALUE = 'application';
export const LEAVE_APPLICATION_RULES_HREF = `/admin/leave-config/types?${LEAVE_VIEW_PARAM}=${LEAVE_APPLICATION_VIEW_VALUE}`;
/** d5444f97 — what a saved address of the removed Payroll Impact step says, as `?view=` or `?openStep=`. It opens Unpaid Leave
 *  on Leave Policy, which was its first section (`leavePayrollMovedHref`, `leaveWorkspaceMovedHref`). */
const OLD_PAYROLL_VALUE = 'payroll';
/** 565e61c4 — what a saved address of the removed Review & Activate page says, as `?view=`, `?openStep=` or the old set-up's
 *  `?step=`. It opens Basic Information (`leaveReviewMovedHref`). */
const OLD_REVIEW_VALUE = 'review';
/** ea12f4c1 — a saved address of the removed "Who is eligible" section, as `?openStep=`. It opens Basic Information, where the
 *  section stood. */
const OLD_ELIGIBILITY_VALUE = 'eligibility';
/** The list of leave types under Leave Policy's older address; with a leave type, that leave type's Leave Policy step. */
export const LEAVE_POLICY_HREF = '/admin/leave-config/policy';
/** The Leave Type tab's address (the leave types page). */
export const LEAVE_TYPE_HREF = '/admin/leave-config/types';
/** 10581fd1 — which step of a leave type an older address with a page of its own is. */
const VIEW_OF_OLD_PATH: Readonly<Record<string, Extract<LeaveTypeScreenView, 'policy' | 'tables'>>> = {
  [LEAVE_POLICY_HREF]: 'policy',
  [LEAVE_TABLES_HREF]: 'tables',
};

/** 10581fd1 — the pages of Leave Configuration: the list of leave types and every step of a leave type. */
const LEAVE_CONFIGURATION_PATHS = [LEAVE_TYPE_HREF, LEAVE_POLICY_HREF, LEAVE_TABLES_HREF] as const;
/**
 * 10581fd1 — whether a path is one of Leave Configuration's pages, where the screen is given to the work: the left menu opens
 * as icons (components/sidebar.tsx) and the round AI Centre button is not shown (components/assistant/assistant-launcher.tsx).
 * It decides what is drawn, never what may be opened.
 */
export function isLeaveConfigurationPath(pathname: string | null | undefined): boolean {
  return LEAVE_CONFIGURATION_PATHS.some((path) => pathname === path || pathname?.startsWith(`${path}/`) === true);
}
/** 10581fd1 — the cookie that remembers the left menu for Leave Configuration alone: `1` icons only, `0` wide. Absent means
 *  icons only. `rail_collapsed`, the setting of every other page, is neither read nor written there. */
export const LEAVE_CONFIGURATION_RAIL_COOKIE = 'rail_collapsed_leave_config';

/** a32e894e revision 4 — the query parameter that names the leave type on every step. */
export const LEAVE_TYPE_PARAM = 'leaveType';

/**
 * The address of `href` for one leave type, with any further parameters after it. The id is a value the caller holds.
 *
 * 10581fd1 — THE ONE PLACE THAT KNOWS A LEAVE TYPE'S STEPS ARE ONE PAGE: Leave Policy's and Entitlement Table's own paths become
 * a view of the leave types page as soon as a leave type is named, so every link made here opens the step without a detour.
 */
function withLeaveType(href: string, leaveTypeId: string, extra?: Readonly<Record<string, string | null | undefined>>): string {
  const [asked = '', query = ''] = href.split('?');
  const view = VIEW_OF_OLD_PATH[asked];
  const path = view ? LEAVE_TYPE_HREF : asked;
  const q = new URLSearchParams(view ? { [LEAVE_VIEW_PARAM]: view } : {});
  for (const [k, v] of new URLSearchParams(query)) q.set(k, v);
  q.set(LEAVE_TYPE_PARAM, leaveTypeId);
  for (const [k, v] of Object.entries(extra ?? {})) if (v != null && v !== '') q.set(k, v);
  return `${path}?${q.toString()}`;
}

/** The leave type's own screen, on one of the tabs the leave types page draws (Basic Information unless said). */
export function leaveTypeScreenHref(
  leaveTypeId: string,
  view: LeaveTypeScreenView = 'type',
  extra?: Readonly<Record<string, string | null | undefined>>,
): string {
  return withLeaveType(VIEW_HREF[view], leaveTypeId, extra);
}
const VIEW_HREF: Record<LeaveTypeScreenView, string> = {
  type: LEAVE_TYPE_HREF,
  policy: LEAVE_POLICY_HREF,
  application: LEAVE_APPLICATION_RULES_HREF,
  tables: LEAVE_TABLES_HREF,
};

/** The step an address asks the leave types page for: `?view=`, or Basic Information for none or one no step has. */
export function leaveTypeViewFrom(value: string | null | undefined): LeaveTypeScreenView {
  return LEAVE_TYPE_SCREEN_VIEWS.find((view) => view === value) ?? 'type';
}

/** 10581fd1 — which leave type and step an address of this application shows, or null when it is not a leave type's screen. */
export function leaveTypeStepOfAddress(url: { pathname: string; search: string }): { leaveTypeId: string; view: LeaveTypeScreenView } | null {
  const q = new URLSearchParams(url.search);
  const leaveTypeId = leaveTypeIdFrom(q.get(LEAVE_TYPE_PARAM));
  if (!leaveTypeId) return null;
  if (url.pathname === LEAVE_TYPE_HREF) return { leaveTypeId, view: leaveTypeViewFrom(q.get(LEAVE_VIEW_PARAM)) };
  const view = VIEW_OF_OLD_PATH[url.pathname];
  return view ? { leaveTypeId, view } : null;
}

/**
 * 10581fd1 — WHERE AN OLDER ADDRESS OF ONE LEAVE TYPE'S LEAVE POLICY OR ENTITLEMENT TABLE OPENS NOW, with everything it asked for
 * (a table to edit, a filter of the employees, a section, a message). Null when it names no leave type: those pages stay. The
 * fragment never reaches the server; the page that forwards adds it (components/forward-address.tsx).
 */
export function leaveTypeStepMovedHref(path: string, params: Readonly<Record<string, string | string[] | undefined>>): string | null {
  const id = leaveTypeIdFrom(params[LEAVE_TYPE_PARAM]);
  if (!id) return null;
  const url = new URL(withLeaveType(path, id), 'http://in-app.invalid');
  // Every value of a name: Employee Coverage keeps one filter's choices as the same name several times.
  for (const [k, v] of Object.entries(params)) {
    if (k === LEAVE_TYPE_PARAM || k === LEAVE_VIEW_PARAM) continue;
    for (const one of Array.isArray(v) ? v : v === undefined ? [] : [v]) url.searchParams.append(k, one);
  }
  return `${url.pathname}${url.search}`;
}

/**
 * The address that opens one section (or a place inside one) of one leave type, on the tab that draws it: the tab scrolls
 * to the place, opening it if it is folded. Basic Information for a name no tab draws.
 */
export function leaveTypeSectionHref(leaveTypeId: string, section: LeaveWorkspaceSection): string {
  return leaveTypeScreenHref(leaveTypeId, leaveWorkspaceViewOf(section) ?? 'type', { openStep: section });
}

/**
 * 69d66f90 — where an old or saved `?openStep=` address belongs. Before that item the Leave Type tab drew every step
 * (`/admin/leave-config/types?openStep=application`) and the Leave Policy tab linked to Step 1 of the Leave Type tab
 * for the rules that were edited there. 4a310717 moved the tables (`tables`) to the Entitlement Table step only, and with
 * them carry forward (`carry`), whose place there `tableCarryCardHref` owns, so the page asks that first. 565e61c4: an
 * application rule opens Application Rules, and `review` (the page it removed) opens Basic Information; so does ea12f4c1's
 * `eligibility`. d5444f97: `payroll` opens Unpaid Leave on Leave Policy. The address is
 * moved to the page that draws the section now, with the same leave type; null when this page draws it (or nothing does).
 */
export function leaveWorkspaceMovedHref(
  view: LeaveTypeScreenView,
  openType: string | null | undefined,
  openStep: string | null | undefined,
): string | null {
  const id = leaveTypeIdFrom(openType);
  if (!id) return null;
  if (openStep === 'tables') return view === 'tables' ? null : withLeaveType(LEAVE_TABLES_HREF, id);
  if (openStep === OLD_REVIEW_VALUE || openStep === OLD_ELIGIBILITY_VALUE) return view === 'type' ? null : leaveTypeScreenHref(id);
  if (openStep === OLD_PAYROLL_VALUE) return leaveTypeSectionHref(id, 'unpaid');
  const owner = leaveWorkspaceViewOf(openStep);
  if (!owner || owner === view) return null;
  return leaveTypeSectionHref(id, openStep as LeaveWorkspaceSection);
}

/** 565e61c4 — a saved address of the removed Review & Activate page (`?view=review`) opens Basic Information, with its
 *  message. Null for every other address. */
export function leaveReviewMovedHref(p: Readonly<{ view?: string; leaveType?: string | null; error?: string }>): string | null {
  const id = leaveTypeIdFrom(p.leaveType);
  return p.view === OLD_REVIEW_VALUE && id ? leaveTypeScreenHref(id, 'type', { error: p.error }) : null;
}

/** d5444f97 — a saved address of the removed Payroll Impact step (`?view=payroll`) opens Unpaid Leave on Leave Policy, with its
 *  message. Null for every other address, and for one that names no leave type: that is the list. */
export function leavePayrollMovedHref(p: Readonly<{ view?: string; leaveType?: string | null; error?: string }>): string | null {
  const id = leaveTypeIdFrom(p.leaveType);
  return p.view === OLD_PAYROLL_VALUE && id ? leaveTypeScreenHref(id, 'policy', { openStep: 'unpaid', error: p.error }) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The id when it is well formed, else null. Only a well-formed id is read from an address: it is put back into one. */
export function leaveTypeIdFrom(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value) ? value : null;
}

/** The leave type an address names: `?leaveType=<id>`, else an older link's `#type-<id>` fragment, or null. */
export function selectedLeaveTypeFrom(loc: { hash?: string; search?: string }): string | null {
  return (
    leaveTypeIdFrom(new URLSearchParams(loc.search ?? '').get(LEAVE_TYPE_PARAM)) ??
    leaveTypeIdFrom((loc.hash ?? '').match(/^#type-(.+)$/)?.[1])
  );
}

/** The address a Leave Configuration tab opens with the current leave type kept (and any further parameters after it). */
export function leaveConfigTabHref(
  href: string,
  leaveTypeId: string | null | undefined,
  extra?: Readonly<Record<string, string | null | undefined>>,
): string {
  return leaveTypeIdFrom(leaveTypeId) ? withLeaveType(href, leaveTypeId!, extra) : href;
}

/**
 * a32e894e revision 4 — AN OLDER LINK. Until now the leave type was named by the fragment (`#type-<id>`), which never
 * reaches the server, so the page such a link opens is the list. The list's browser part asks this for the address the
 * link means: the same page and parameters (the view, a section to open, a set-up step, a message) with `?leaveType=<id>`
 * in place of the fragment. Null when the fragment names no leave type, or the address already names one.
 */
export function leaveTypeForwardHref(loc: { pathname: string; search?: string; hash?: string }): string | null {
  const id = leaveTypeIdFrom((loc.hash ?? '').match(/^#type-(.+)$/)?.[1]);
  const q = new URLSearchParams(loc.search ?? '');
  // 10581fd1 — an address that asks for the Duplicate prompt (`leaveTypeDuplicateHref`) belongs to the list: it stays there.
  if (!id || leaveTypeIdFrom(q.get(LEAVE_TYPE_PARAM)) || leaveTypeIdFrom(q.get('duplicate'))) return null;
  return withLeaveType(`${loc.pathname}${q.size ? `?${q.toString()}` : ''}`, id);
}

/** 10581fd1 — where an older `?duplicate=<id>` link opens: the list of leave types, with that leave type's Duplicate prompt
 *  open. A leave type's own screen has no Duplicate any more. */
export function leaveTypeDuplicateHref(leaveTypeId: string): string {
  return `${LEAVE_TYPE_HREF}?duplicate=${encodeURIComponent(leaveTypeId)}`;
}

/**
 * 45febbb2 — ONE ENTITLEMENT TABLE IS MADE AND EDITED IN A DRAWER OF THE ENTITLEMENT TABLE STEP, and what it holds is in the address:
 * `editTemplate=<table>`, or `newTable=1` for a new one. So Back closes it, and a link can open it.
 */
export const EDIT_TABLE_PARAM = 'editTemplate';
export const NEW_TABLE_PARAM = 'newTable';
/** What `openTableOf` answers for a new table. */
export const NEW_TABLE = 'new';
/** What the drawer holds at an address: a table, `NEW_TABLE`, or '' while it is closed. */
export function openTableOf(params: { get: (name: string) => string | null }): string {
  return params.get(EDIT_TABLE_PARAM) || (params.get(NEW_TABLE_PARAM) === '1' ? NEW_TABLE : '');
}
/** The Entitlement Table step with that drawer open. */
export function editEntitlementTableHref(leaveTypeId: string, tableLineageId: string): string {
  return withLeaveType(LEAVE_TABLES_HREF, leaveTypeId, { [EDIT_TABLE_PARAM]: tableLineageId });
}
export function newEntitlementTableHref(leaveTypeId: string): string {
  return withLeaveType(LEAVE_TABLES_HREF, leaveTypeId, { [NEW_TABLE_PARAM]: '1' });
}

/** ef42c78b — one table in the list of its leave type, marked. */
export function entitlementTableHref(leaveTypeId: string, tableLineageId: string): string {
  return `${withLeaveType(LEAVE_TABLES_HREF, leaveTypeId, { table: tableLineageId })}#table-${tableLineageId}`;
}

/**
 * 4a310717 — WHERE AN ADDRESS THAT OPENED A TABLE OR A BENEFIT SCHEME ON LEAVE POLICY OPENS NOW: the Entitlement Table step.
 * Both edited what a table gives and to whom, and both are in the table's own drawer there. A scheme (`?editRule=`) is the
 * table's employee selection, so the drawer opens at it (`#select-<table>`, entitlement-tables/open-table-from-hash.tsx).
 */
export function entitlementSelectionHref(leaveTypeId: string, tableLineageId: string): string {
  return `${withLeaveType(LEAVE_TABLES_HREF, leaveTypeId, { table: tableLineageId })}#select-${tableLineageId}`;
}

/** Carry forward by entitlement table (entitlement-tables/table-carry-card.tsx) on one leave type's Entitlement Table step;
 *  `carryCompare=1` draws its comparison. The one owner of the `#table-carry-compare` anchor. */
export function tableCarryCardHref(leaveTypeId: string, extra?: Readonly<Record<string, string | undefined>>): string {
  return `${withLeaveType(LEAVE_TABLES_HREF, leaveTypeId, extra)}#table-carry-compare`;
}

/** Where a link to a part of a leave type's page stops: a little below the top of the part that scrolls. (On a phone the page
 *  itself scrolls, under the bar with the four buttons: app/globals.css keeps that bar's room.) */
export const BELOW_LEAVE_TYPE_HEADER = 'scroll-mt-3';

/** ef42c78b — the anchor Employee Coverage had while it stood on the Entitlement Table step. 45febbb2: a saved link that names it opens
 *  the drawer (entitlement-tables/open-table-from-hash.tsx). */
export const EMPLOYEE_COVERAGE_ID = 'employee-coverage';

/** Employee Coverage of one leave type, a drawer over its Entitlement Table step, with any filter (`status`, `table`, `q`) already
 *  set: `coverage=1` opens it. */
export function employeeCoverageHref(leaveTypeId: string, filter?: Readonly<Record<string, string | null | undefined>>): string {
  return withLeaveType(LEAVE_TABLES_HREF, leaveTypeId, { coverage: '1', ...filter });
}

/**
 * One employee on the Entitlement Table step: with a leave type, that employee in Employee Coverage's drawer; without one, the
 * look-up that answers for every leave type at once.
 */
export function employeeEntitlementHref(employmentId: string, at?: { leaveTypeId?: string | null; asOf?: string | null }): string {
  const asked = { employee: employmentId, asOf: at?.asOf };
  if (leaveTypeIdFrom(at?.leaveTypeId)) return withLeaveType(LEAVE_TABLES_HREF, at!.leaveTypeId!, asked);
  return `${LEAVE_TABLES_HREF}?${new URLSearchParams(Object.entries(asked).flatMap(([k, v]) => (v ? [[k, v]] : []))).toString()}`;
}

/**
 * ef42c78b — WHERE A SET-UP ADDRESS OPENS NOW. A new leave type had a three-step set-up of its own (16282297 phase B,
 * `?setup=<id>&step=basic|tables|review`); it uses the leave type's own steps instead. A saved address opens the step that
 * holds what it showed, with its message: Basic Information for `basic`, and (565e61c4) for `review`, whose page is gone.
 * Null when the address names no set-up.
 */
export function leaveTypeSetupMovedHref(p: Readonly<{ setup?: string; step?: string; edit?: string; error?: string }>): string | null {
  const id = leaveTypeIdFrom(p.setup);
  if (!id) return null;
  if (p.step === 'tables') {
    return `${withLeaveType(LEAVE_TABLES_HREF, id, { editTemplate: p.edit, error: p.error })}${p.edit ? '#new-entitlement-table' : ''}`;
  }
  return leaveTypeScreenHref(id, 'type', { error: p.error });
}

/** What an older Employee Assignment (or "explain") address asks. */
export type LeaveAssignmentParams = Readonly<
  Partial<Record<'leaveType' | 'explainQ' | 'explainEmployment' | 'explainLeaveType' | 'explainAsOf' | 'error', string | undefined>>
>;

/**
 * ef42c78b — WHERE AN EMPLOYEE ASSIGNMENT ADDRESS OPENS NOW. A saved or sent link keeps its question:
 *   · one employee (`explainEmployment`): their details panel for the leave type asked about, on the date asked about, or
 *     the look-up across every leave type when none was named;
 *   · a search only (`explainQ`): the coverage list, or the look-up, with that search;
 *   · a leave type only: its Entitlement Table step. Nothing: every leave type's tables.
 * The leave type explained wins over the one whose tab it was asked on. The search and the date (`explainAsOf`) go along
 * whenever they were given; the date is passed on as written, and the page that reads it says when it is not a date, as
 * Employee Assignment did. No `explain*` name is in the answer, so an address is forwarded once and never sent back.
 */
export function leaveAssignmentForwardHref(p: LeaveAssignmentParams): string {
  const leaveTypeId = leaveTypeIdFrom(p.explainLeaveType) ?? leaveTypeIdFrom(p.leaveType);
  const employmentId = leaveTypeIdFrom(p.explainEmployment);
  const q = p.explainQ?.trim() || null;
  const opens = employmentId ? { employee: employmentId } : q ? (leaveTypeId ? { coverage: '1' } : { lookup: '1' }) : {};
  const query = { ...opens, q, asOf: p.explainAsOf, error: p.error };
  if (leaveTypeId) return withLeaveType(LEAVE_TABLES_HREF, leaveTypeId, query);
  const asked = new URLSearchParams(Object.entries(query).flatMap(([k, v]) => (v ? [[k, v]] : [])));
  return `${LEAVE_TABLES_HREF}${asked.size ? `?${asked.toString()}` : ''}`;
}
