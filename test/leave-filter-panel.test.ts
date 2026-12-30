/**
 * Advanced Search & Filter for Leave Management (feedback 0773bda9) — static-source guard.
 * r378: own History moved to its dedicated projection; the tracker listing is retired in favour of
 * the two inquiry destinations and their shared employee picker. Assertions follow these approved owners.
 *
 * afd0a87c RE-SCOPED THIS FILE. It guarded the admin /leave surface's global search bar, consolidated
 * filter panel, sortable headers, pager and CSV/Excel export — all of which belonged to the ORG-WIDE
 * REQUEST TABLE, which the reporter has since asked to remove outright. What survives on that page is the
 * Employee Details listing, which has a filter panel of its OWN (employeeFilterFields), and the
 * FilterPanel component both used.
 *
 * So the two halves that still have a subject are kept and re-pointed: the component's multi-select /
 * accessibility contract, and the surviving listing's use of it. The request-table half is inverted into
 * a removal guard — a half-removed table leaves a read running for nobody, which is the expensive half.
 * The export route it fed is deleted, so its describe block goes with it.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { ownLeaveView, type OwnLeaveSearch } from '../lib/own-leave-list';
import { leaveRequestSource } from './helpers/leave-request-source';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(root + rel, 'utf8');
/** 2a237f5f — a "this symbol is never CALLED here" assertion has to ignore prose: the page's own comment
 *  names `ensureReplacementLeaveType` precisely to say it must not be called. Block then line comments. */
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('leave filter panel: surviving inquiry and dedicated own History surfaces', () => {
  // REPOINTED BY 388e53c2. The listing this block is about did not change — it MOVED, from /leave to the
  // Team Leave Tracker route, because the sidebar lights a row by path prefix and every /leave/* screen
  // kept "My Leave" lit while an administrator read somebody else's leave record. So the panel assertions
  // follow the panel, and /leave is asserted to have kept none of it.
  const src = read('app/leave/tracker/page.tsx');
  const leavePage = leaveRequestSource();
  const ownHistory = read('components/leave/own-leave-history.tsx');
  const balancesPage = read('app/leave/employee-balances/page.tsx');

  it('the retired listing is absent; inquiry retains its shared employee controls and filter panel', () => {
    expect(src).not.toContain('fields={employeeFilterFields}');
    expect(src).not.toContain('listEmployeesPage');
    expect(balancesPage).toContain('<EmployeeScopePanel');
    expect(balancesPage).toContain('fields={filterFields}');
    expect(balancesPage).toMatch(/import\s*\{[^}]*FilterPanel[^}]*\}\s*from\s*'@\/components\/filter-panel'/);
  });

  it('inquiry filters post to their surviving page, while old listing URLs forward there', () => {
    expect(src).toContain('redirect(`/leave/employee-balances');
    expect(balancesPage).toMatch(/<form method="get" action="\/leave\/employee-balances"/);
    expect(balancesPage).toMatch(/<FilterPanel\s+action="\/leave\/employee-balances"/);
    // 23e87eef represents All by the absence of emp. Foreign hidden parameters carry the
    // selected person/date/page consistently; the chip action itself is now the fixed page address.
    expect(balancesPage).toContain("const chipAction = '/leave/employee-balances';");
    expect(balancesPage).toContain("if (selected) p.set('emp', selected.employmentId)");
    expect(balancesPage).toContain('const params = () => {');
    expect(balancesPage).toContain("hidden={[...params()].filter(([key]) => !['type', 'status', 'from', 'to', 'department'].includes(key))}");
    expect(balancesPage).toContain('<FilterChips action={chipAction}');
  });

  it('the org-wide read is gone, and the self-service read is NOT', () => {
    // The expensive half of a half-removal is a read still running for a table nobody renders.
    //
    // UPDATED BY 5f2e20fb (AGENTS rule 18 — the half that is still right is kept, the half that pinned the
    // reversed decision is re-expressed, and the case is NOT deleted). This used to assert that
    // `listLeaveRequestsPage` was absent from /leave altogether, on the reasoning that its presence meant
    // the org-wide register had come back. That reasoning no longer holds: the employee's own My Leave
    // History now filters by date and leave type, and the paginated read is where those filters live. What
    // makes a call org-wide is not its NAME but its SCOPE — so the assertion moved to the scope.
    //
    // Every call on this page must be narrowed to the viewer's own employments. A `companyIds:` argument here
    // would be the register returning.
    //
    // UPDATED BY c507f512: the history is read by core/own-leave-screens.ts, a page of twenty at a time, in one
    // transaction. Its four reads — the counts, the page, the application a link opens and the leave types — are each
    // narrowed to the viewer's own employments, and a viewer with none reads nothing.
    const ownRead = stripComments(read('core/own-leave-screens.ts'));
    const from = ownRead.indexOf('export function ownLeaveRequestList(');
    expect(from).toBeGreaterThan(-1);
    const listRead = ownRead.slice(from);
    expect(listRead).toContain('const employmentIds = (await myEmploymentIdsAll(ctx, tx)).map((e) => e.employmentId);');
    expect(listRead).toContain('if (employmentIds.length === 0) return {');
    expect(listRead).toContain('const filter = { employmentIds, leaveTypeIds:');
    expect(listRead).toMatch(/listLeaveRequestsKeysetPageTx\(\s*tx, ctx,\s*\{ \.\.\.filter,/);
    expect(listRead).toContain('countLeaveRequestsByStatusTx(tx, { ...filter,');
    expect(listRead).toContain('listLeaveRequestsPageTx(tx, ctx, { employmentIds, ids: [q.openId],');
    expect(listRead).not.toContain('companyIds');
    expect(ownHistory).not.toMatch(/listLeaveRequestsPage|countLeaveRequestsByStatus\(/);
    // The flat scope-wide read it replaced must not linger alongside it: two history reads on one page is
    // the same "read running for nobody" this block exists to catch.
    expect(ownHistory.includes('listLeaveRequests(session, scopeIds)')).toBe(false);
    // r378 removes the listing; inquiry retains the shared employee picker at its surviving address.
    expect(src).not.toContain('listEmployeesPage');
    expect(balancesPage).toContain('<EmployeeScopePanel');
    expect(ownHistory.includes('listEmployeesPage'), 'the listing must not be left behind too').toBe(false);
  });

  it('c507f512: the history filter is a plain row of boxes, prefixed so old admin links stay inert', () => {
    // From Date, To Date, Status and Leave Type, always in view (the plan's mock-up), instead of the pop-up panel.
    expect(ownHistory).toContain("import { OwnListFilter, OwnListSort } from '@/components/leave/own-list-filter';");
    expect(ownHistory).not.toContain('FilterPanel');
    expect((ownHistory.match(/kind: 'date'/g) ?? []).length).toBe(2);
    for (const name of ['hFrom', 'hTo', 'hStatus', 'hType']) expect(ownHistory).toContain(`name: '${name}'`);
    // It posts back to the list's own page (Approval Status since c7655244) and carries the page's own state, so a filter
    // resets neither the chosen employment nor a holiday warning on screen.
    expect(ownHistory).toMatch(/<OwnListFilter\s+action=\{OWN_LEAVE_LIST_PATH\}/);
    expect(ownHistory).toMatch(/hidden=\{\[.*\.\.\.keep\]\}/);
    // THE PREFIX IS THE POINT: the retired register owned bare from/to/type/status on this same path, and a saved
    // admin link carrying them must keep arriving unfiltered.
    expect(ownLeaveView({ from: '2026-01-01', to: '2026-01-31', type: '00000000-0000-4000-8000-000000000001', status: 'approved' } as OwnLeaveSearch))
      .toEqual({ status: 'all', leaveTypeIds: [], from: undefined, to: undefined, oldestFirst: false, after: undefined, before: undefined, openId: undefined });
    // Empty-with-filters says the filters matched nothing — NOT approvalStatus.empty, which means "no records at all".
    expect(ownHistory).toContain('const narrowed = ownLeaveNarrowed(view);');
    expect(ownHistory).toContain("narrowed ? t('filters.emptyFiltered')");
  });

  it('ad965821: the ESS apply dropdown is built from the ELIGIBILITY-filtered read', () => {
    // The defect lived in the CONTRACT between this page and core/read.ts (AGENTS rule 17), so it is pinned
    // on both halves: a unit test of either one passes throughout.
    // UPDATED BY r397: the read moved, unchanged, into the page's loader (app/leave/my-leave-data.ts).
    expect(read('app/leave/my-leave-data.ts')).toContain('listEligibleLeaveTypesFor(session, me.employmentId, locale)');
    // REV 2 pinned a UNION here — the option list drawn from every subject a line manager could pick,
    // because LeaveDurationFields intersects `types` with the selected subject's set and a viewer-only
    // array made the on-behalf offer eligible(manager) ∩ eligible(report).
    //
    // UPDATED BY 5206539f (AGENTS rule 18). THE UNION IS GONE BECAUSE ITS SUBJECT IS. A line manager has no
    // Employee selector at all now: applying on someone else's behalf is the named permission
    // `leave.apply_on_behalf`, held by HR roles and by nobody else unless a customer grants it, and "does
    // anyone report to you" grants nothing. With one subject on the self-service path — the viewer — the
    // union and the downstream intersection both collapse to the viewer's own eligible set, which is what
    // the dropdown is built from. The PROPERTY this case defends is unchanged and is asserted below: the
    // apply dropdown is drawn from an ELIGIBILITY-FILTERED read, never from the raw catalogue.
    expect(leavePage).toContain('const requestLeaveTypeOptions = eligibleLeaveTypes.map((lt) => ({');
    // …and the per-subject narrowing machinery is DELETED, not merely unused: the extra map read, the
    // filter that dropped a subject with an empty eligible set, and the fallback that put the viewer back.
    for (const gone of [
      'eligibleTypeIdsByEmployment',
      'selectableSubjects',
      'requestLeaveSubjects',
      'offerableTypeIds',
      'offerableLeaveTypes',
      'eligibleLeaveTypeIdsFor',
    ]) {
      expect(leavePage, `${gone} survived the collapse`).not.toContain(gone);
    }
    // …and the Replacement Leave dialog HAS NO LIST AT ALL ANY MORE.
    //
    // UPDATED BY 2a237f5f (AGENTS rule 18), and updated rather than dropped because the property this line
    // defended is now stronger, not gone. Rev 2 pinned that the replacement dialog was handed the VIEWER's
    // own eligible types rather than a manager's union. A Leave Credit is always Replacement Leave, and the
    // choice was dead on arrival — core/toil.ts credits `ensureReplacementLeaveType(tenant)` whatever was
    // posted — so there is one resolved type and no array. What must hold now: the page resolves it with
    // the read-only role-first picker, NEVER with the `ensure` that would insert a leave type mid-render,
    // and hands the dialog that one type.
    // c507f512 — the dialog left /leave for Replacement Credit Request, and the property left with it.
    const creditPage = read('app/leave/credit/page.tsx');
    expect(creditPage).toContain('const replacementType = pickReplacementLeaveType(leaveTypes);');
    expect(creditPage).toContain('replacementType={{ id: replacementType.id, name: replacementType.name }}');
    expect(stripComments(leavePage)).not.toContain('ReplacementLeaveRequestDialog');
    expect(stripComments(creditPage), 'the render path must never call the ensure-and-INSERT resolver').not.toContain(
      'ensureReplacementLeaveType',
    );
    expect(stripComments(leavePage), 'the render path must never call the ensure-and-INSERT resolver').not.toContain(
      'ensureReplacementLeaveType',
    );
    // The old array is deleted, not merely unreferenced — a survivor would be a second answer to "which
    // leave type is this credit for" sitting one line away from the real one. Comments stripped first:
    // they name it to say what it WAS, which is history worth keeping.
    expect(stripComments(leavePage)).not.toContain('replacementLeaveTypeOptions');
    // WHO a permission holder may pick, and in what order: everyone in scope, VIEWER FIRST. That ordering is
    // the one rev-2 rule that survives, and it survives for a stronger reason than before — the dialog
    // defaults its employment selector to the first option, so without it a holder opening Request Leave is
    // pointed at somebody else's balance before touching anything.
    expect(leavePage).toMatch(
      /const requestLeaveEmployeeOptions = \[\s*\n\s*\.\.\.active\.filter\(\(e\) => e\.employmentId === me\.employmentId\),\s*\n\s*\.\.\.active\.filter\(\(e\) => e\.employmentId !== me\.employmentId\),/,
    );
    // Neither employee dialog may render an empty leave-type control. Request Leave still has a <select>
    // over the eligible list, and that list can be empty.
    expect(leavePage).toContain('{requestLeaveTypeOptions.length > 0 && (');
    // 2a237f5f — THE REPLACEMENT GUARD SURVIVES ITS OWN REASON. It was there because that dialog's <select>
    // carried no `required` and no placeholder, so an empty list posted leaveTypeId=''. The <select> is
    // gone; the guard is not, because the single resolved type can still be absent — a tenant with no
    // Replacement Leave type in its catalogue — and an unguarded dialog would render a leave-type box with
    // no name in it and post leaveTypeId='' by the one route still open.
    // 2af612d5 gave the condition a name, because the empty list's hint asks it too.
    expect(creditPage).toContain('const mayApply = request?.availability.allowed && replacementType != null;');
    expect(creditPage).toMatch(/\{mayApply && \(\s+<ReplacementLeaveRequestDialog/);
    // The unfiltered catalogue is STILL read — two consumers need it and would break silently otherwise.
    expect(ownHistory).toContain("const unpaidTypeName = leaveTypes.find((lt) => lt.code === 'UNPAID' && lt.archivedAt == null)?.name;");
    expect(ownHistory).toContain('eligibleTypeIds.has(lt.id) || lt.id === r.leaveTypeId');
    // NOTHING announces that a row was removed: no caption, no disabled option, no count under the select.
    const fields = read('components/leave-duration-fields.tsx');
    /**
     * 76dbcaa1 (r318) — THE ANCHOR MOVED, THE CLAIM DID NOT. The select used to be one
     * `{visibleTypes.map(...)}`; it is now two passes over the SAME list — ungrouped types, then an
     * optgroup per shared pool — so that Special Leave's six reasons read as one entitlement instead of
     * six. Pinning the old literal would have failed on a change that cannot affect what this test is
     * about, so what is asserted is the property: every option comes from `visibleTypes`, the
     * eligibility-filtered list, and none is read off the unfiltered `types`.
     */
    {
      const stripped = fields.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      const at = stripped.indexOf('name="leaveTypeId"');
      const slice = stripped.slice(at, stripped.indexOf('</select>', at));
      expect(slice, 'options come from the eligibility-filtered list').toContain('visibleTypes');
      // …and never from the unfiltered catalogue, which is what would put a type the subject cannot
      // take back on the menu.
      expect(slice, 'no option is read off the unfiltered `types`').not.toMatch(/[^e]\btypes\s*\.\s*(map|filter)\(/);
    }
    // Sliced to the LEAVE TYPE select, WITH COMMENTS STRIPPED FIRST — both halves learned the hard way.
    // The duration select below legitimately renders `disabled` options (a type allowing no half day greys
    // that row), which is a different control answering a different question; and the comment that EXPLAINS
    // this rule says the words "disabled option", so an un-stripped scan reports its own documentation as
    // the violation. Same trap as test/filter-panel-not-nested.test.ts's stripComments.
    const code = fields.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const typeSelectAt = code.indexOf('name="leaveTypeId"');
    expect(typeSelectAt).toBeGreaterThan(-1);
    const typeSelect = code.slice(typeSelectAt, code.indexOf('</select>', typeSelectAt));
    expect(typeSelect).not.toMatch(/\sdisabled/);
    expect(typeSelect).not.toMatch(/opacity-|text-muted/);
    // …and no new message key was invented for one.
    const en = JSON.parse(read('messages/en.json')) as { leave: Record<string, unknown> };
    for (const invented of ['ineligibleHidden', 'someTypesHidden', 'eligibilityNotice', 'typesFilteredNotice']) {
      expect(en.leave[invented], `leave.${invented} — the reporter asked for NO such line`).toBeUndefined();
    }
  });

  it('the surviving inquiry panel stays admin-scoped and preserves multi-select leave filters', () => {
    expect(balancesPage).toContain('await scopedAdmin()');
    expect(balancesPage).toContain("kind: 'multi'");
    expect(src).toContain('if (admin && !calendarIntent) {');
  });

  it('the retired request table takes its whole query contract with it', () => {
    // INVERTED from "preserves the full searchParams contract". Declaring a param nothing reads advertises
    // a filter that silently does nothing; a saved link carrying one now simply arrives unfiltered, which
    // the approved plan discloses. Asserted on the DECLARATION, so a re-added param without a reader fails.
    for (const param of [
      'q?: string',
      'company?: string',
      'bu?: string',
      'dept?: string',
      'loc?: string',
      'duration?: string',
      'appliedFrom?: string',
      'appliedTo?: string',
      'approvedBy?: string',
      'pendingWith?: string',
      'sort?: string',
      'dir?: string',
    ]) {
      expect(leavePage.includes(param), `${param} should be gone with the request table`).toBe(false);
    }
    // `emp` and the ed* contract SURVIVE — on the page that reads them. Their spelling is unchanged, so
    // every admin link already saved keeps working against the new base path.
    expect(src.includes('emp?: string | string[]')).toBe(true);
    for (const param of ['edQ?: string', 'edPage?: string', 'edCompany?: string | string[]']) {
      expect(src.includes(param), param).toBe(true);
      expect(leavePage.includes(param), `${param} still declared on /leave`).toBe(false);
    }
  });
});

describe('leave filter panel: component supports multi-select additively', () => {
  const src = read('components/filter-panel.tsx');

  it('renders a checkbox group for the multi kind while keeping GET/a11y fundamentals', () => {
    expect(src.startsWith("'use client'")).toBe(true);
    expect(src.includes("kind: 'multi'")).toBe(true);
    expect(src.includes('type="checkbox"')).toBe(true);
    expect(src).toContain("import Form from 'next/form'");
    expect(src).toMatch(/action=\{action\}/);
    // Clear-all links back to the page's own base path. Feedback 650b6eb8 made that base carry the FOREIGN
    // params of a second listing on the same page (`hidden`), so the assertion follows the helper rather
    // than the bare `action` it used to be — clearing one listing must not clear the other.
    expect(src).toMatch(/href=\{baseHref\(action, hidden\)\}/);
    expect(src).toContain('const baseHref = (action: string, hidden: FilterPanelProps[\'hidden\']) => {');
    expect(src.includes('hrefWithout')).toBe(true);
    expect(src.includes('removeAriaLabel')).toBe(true);
    // hrefWithout can drop a single value of a multi field (per-value chip removal).
    expect(src).toMatch(/hrefWithout\s*=\s*\(name: string, value\?/);
  });
});

// afd0a87c — the 'leave export route: admin-gated CSV + Excel' block is gone with app/leave/export/route.ts.
// That route served the retired org-wide register and its only links in the whole application were on the
// section that has been removed; an unreachable admin download is worse than none. The surviving
// per-employee download is app/leave/employee-records/export/route.ts, guarded by its own tests.

describe('leave filter panel: i18n keys exist in en.json', () => {
  it('leave.filters carries the panel + page strings', () => {
    const en = JSON.parse(read('messages/en.json')) as { leave: { filters: Record<string, string> } };
    for (const key of [
      'filter',
      'apply',
      'clearAll',
      'activeCount',
      'removeFilter',
      'search',
      'searchPlaceholder',
      'company',
      'businessUnit',
      'department',
      'location',
      'leaveType',
      'statusLabel',
      'dateFrom',
      'dateTo',
      'appliedFrom',
      'appliedTo',
      'showingOf',
      'emptyFiltered',
      'newer',
      'older',
      'rangeOf',
      'export',
      'exportCsv',
      'exportExcel',
      'sortAria',
      // Approval Information (feedback 0773bda9 gap-close).
      'pendingWith',
      'approvedBy',
      'anyStage',
      'anyApprover',
      'decidedByLine',
      'pendingWithLine',
    ]) {
      expect(en.leave.filters[key], `leave.filters.${key}`).toBeTruthy();
    }
  });

  it('leave.filters.stage carries both approver-kind labels', () => {
    const en = JSON.parse(read('messages/en.json')) as {
      leave: { filters: { stage: Record<string, string> } };
    };
    expect(en.leave.filters.stage.direct_manager).toBeTruthy();
    expect(en.leave.filters.stage.hr_admin).toBeTruthy();
  });
});
