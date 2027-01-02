/**
 * The HR-admin leave inquiry rebuild — feedback 8ec63139, 20c699f8, 953be4b0 — plus the
 * Carried Forward → Brought Forward rename (37a1141e).
 *
 * 0c66303a removed the two screens that rebuild made, Employee Balances and Employee Leave Record. What it promised HR lives on in
 * Leave Management (the figures, the Explain panel, the file of balances) and in Application History (the applications, Cancel Leave,
 * the file of records), and is asserted there. The rows, columns and figures of both files are literals in
 * test/leave-files-0c66303a-db.test.ts, for the same filters as before.
 *
 * Composition, gating and i18n are asserted statically here. The ordering of employees IS pure, so it is exercised for real.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  inquiryPageWindow,
  pickInquiryEmployee,
  sortInquiryEmployees,
  type InquiryEmployee,
} from '../lib/leave-inquiry';
import { leaveRequestSource } from './helpers/leave-request-source';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(root + rel, 'utf8');
const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;
const msgs = (loc: string) => JSON.parse(read(`messages/${loc}.json`)) as Record<string, never>;

const leavePage = leaveRequestSource();
const details = read('app/admin/leave-config/leave-management/entitlement-details.tsx');
const overviewData = read('app/admin/leave-config/leave-management/overview-data.ts');
const balancesFile = read('app/admin/leave-config/leave-management/export/route.ts');
const recordsFile = read('app/leave/application-status/export/route.ts');
const panel = read('components/filter-panel.tsx');
const trackerPage = read('app/leave/tracker/page.tsx');
const trackerAdminBranch = trackerPage.slice(0, trackerPage.indexOf('  // ── The Leave Calendar'));

describe('8ec63139, as c507f512 revision 5 leaves it: own leave is on this page for whoever has a record', () => {
  it('keeps every own-leave surface below the one early return, reads included', () => {
    // UPDATED BY c507f512 revision 5 (decision D1): 8ec63139 took an administrator's own leave off this page and the owner
    // gave it back. What stays is that a viewer WITHOUT an employee record pays for none of these reads, and that an
    // administrator pays for no employee list.
    expect(leavePage).not.toMatch(/const ess\b/);
    expect(leavePage).toContain('ownOnly: admin }');
    // ec991c2a: the call now carries an explicit `{ includeArchived: false }`, so this is a prefix match
    // rather than the whole line. The decision pinned is untouched — the READ itself, not just the markup,
    // is behind the gate, so a page load pays nothing for balances nobody renders.
    //
    // UPDATED BY r302 (6c9802c9): the balance reads are ONE per-year dashboard read now (core/my-leave.ts), and
    // it is behind the same gate. The flat `leaveRequestsFor` read that sat beside it fed nothing and is gone.
    //
    // UPDATED BY r397: the reads moved, unchanged, into ONE loader (app/leave/my-leave-data.ts) that the page calls
    // only AFTER its short-page early return. The gate is that ordering, pinned here, plus the loader holding both reads.
    const shortPageAt = leavePage.indexOf('if (me == null) {');
    expect(shortPageAt).toBeGreaterThan(-1);
    expect(leavePage.indexOf('await loadMyLeave(')).toBeGreaterThan(shortPageAt);
    const loader = read('app/leave/my-leave-data.ts');
    expect(loader).toContain('myLeaveDashboard(session, me.employmentId,');
    expect(loader).toContain('sharedLeaveGroupBalances(session, me.employmentId,');
    expect(leavePage).not.toContain('leaveRequestsFor(');
    // My Balances → the dashboard card (the primary tiles and the detailed balance card were replaced by it).
    // 12fbab87: the card and its heading row are drawn even when the dashboard read failed (the button is on that row);
    // the cards themselves need the dashboard.
    expect(leavePage).toContain('<Card className="p-5" data-tour="me-leave">');
    expect(leavePage).toContain('<div className="mt-3" data-tour="leave-balance">');
    expect(leavePage).toMatch(/\{dashboard \? \(\s*\n(\s*\/\/[^\n]*\n)*\s*<MyLeaveDashboard/);
    // Upcoming Leave is own-leave too.
    expect(leavePage).toMatch(/<Card className="p-5">\s*\n\s*<h2 className="text-sm font-semibold">\{t\('myLeave\.upcomingTitle'\)\}/);
    // Request Leave. ad965821: an employee who qualifies for no leave type at all gets no trigger rather than an empty
    // form, and that is the only condition left on it.
    expect(leavePage).toMatch(/\{requestLeaveTypeOptions\.length > 0 && \(\s*\n\s*<RequestLeaveDialog/);
  });

  it('leaves leave application, approval and balance calculation untouched', () => {
    // Same server actions, same on-behalf-of options. r302 (6c9802c9): the balance figures are picked off the
    // SAME owners — leaveEntitlementBreakdown per year, and the Apply popup's own leaveTypeApplySummary for
    // "You can apply for" — in core/my-leave.ts; the page no longer derives a row itself.
    for (const kept of ['submitAction: requestLeaveAction,', '{...form}', 'previewAction={previewLeaveDeductionAction}']) {
      expect(leavePage.includes(kept), kept).toBe(true);
    }
    const myLeave = read('core/my-leave.ts');
    // UPDATED BY r397: both are asked for every card at once — the batched twins (leaveTypeApplySummaries in
    // core/leave.ts, leaveEntitlementBreakdowns in core/read.ts) answer, item for item, what the single reads
    // answer (test/r397-my-leave-equivalence.test.ts compares them). The owners of the figures are unchanged.
    // 83578dc29 adds the own employment's bundled inputs (`own`, used only for that employment and transaction).
    // 8c6b510b names the two lists once and adds the readers' own bodies for the dashboard's own transaction.
    expect(myLeave).toContain('const yearItems = shownPlans.map((p) => ({ leaveTypeId: p.storyId, asOf: p.asOf, on: today }));');
    expect(myLeave).toContain('const currentTypeIds = shownPlans.filter((p) => p.isCurrentCycle).map((p) => p.b.leaveTypeId);');
    expect(myLeave).toContain('leaveTypeApplySummaries(ctx, employmentId, currentTypeIds, existingTx, own)');
    expect(myLeave).toContain('leaveEntitlementBreakdowns(ctx, employmentId, yearItems, locale, existingTx, own)');
    expect(myLeave).toContain('leaveTypeApplySummariesTx(ownTx, ctx, employmentId, currentTypeIds, own)');
    expect(myLeave).toContain('leaveEntitlementBreakdownsTx(ownTx, ctx, employmentId, yearItems, locale, own)');
    // afd0a87c — AdminCancelLeaveDialog went with the request table, and is NOT a loss: HR cancels someone else's leave in
    // View Details of Application History (0c66303a; before it, on Employee Leave Record) and on the calendar. Asserted at
    // both homes, so a later edit cannot quietly leave it homeless. What the first one does and refuses, run against its
    // action: test/leave-application-cancel-0c66303a-db.test.ts.
    expect(leavePage.includes('<AdminCancelLeaveDialog')).toBe(false);
    expect(read('app/leave/application-status/details.tsx')).toContain('cancelLeaveApplicationAction');
    expect(read('app/leave/application-status/actions.ts')).toContain('cancelLeaveApplication(');
    expect(read('components/planned-absences-grid.tsx')).toContain('<AdminCancelLeaveDialog');
  });

  it('the every-column filter set is gone with the table it narrowed', () => {
    // INVERTED. 8ec63139 asked for a filter on every column of the org-wide request table, and this
    // asserted all eight existed and reached the read as lists. The table itself has now been removed at
    // the reporter's request, so the filters have nothing to narrow. Their loss is disclosed and accepted
    // in the approved plan; what must NOT happen is filters surviving with no table, or a read still
    // running for a table nobody renders.
    for (const name of ["name: 'bu'", "name: 'loc'", "name: 'duration'", "name: 'status'"]) {
      expect(leavePage.includes(name), name).toBe(false);
    }
    for (const param of ['businessUnitIds:', 'locationIds:', 'durationTypes:']) {
      expect(leavePage.includes(param), param).toBe(false);
    }
    // Nor those of the Employee Details listing, which moved off this page (388e53c2) and then retired (r378).
    for (const name of ["name: 'edCompany'", "name: 'edDept'", "name: 'edStatus'"]) {
      expect(trackerAdminBranch.includes(name), name).toBe(false);
      expect(leavePage.includes(name), `${name} still on /leave`).toBe(false);
    }
  });

  it('the panel renders Select all / Deselect all on a multi fieldset when both labels are supplied', () => {
    expect(panel).toContain('const bulk = labels.selectAll && labels.deselectAll;');
    expect(panel).toContain('{labels.selectAll}');
    expect(panel).toContain('{labels.deselectAll}');
    // Uncontrolled: the bulk buttons flip the checkboxes in place, so the no-JS GET form is unchanged.
    expect(panel).toContain("closest('fieldset')");
    expect(panel).toContain('type="checkbox"');
    // Optional, so pages that have not adopted them are not forced to supply two more strings.
    expect(panel).toContain('selectAll?: string;');
  });
});

describe('20c699f8 / 953be4b0: which employee an inquiry screen shows', () => {
  const rows: InquiryEmployee[] = [
    { employmentId: 'e3', name: 'zara', company: 'Beta Sdn Bhd', employeeCode: 'C', terminatedOn: null },
    { employmentId: 'e1', name: 'Mei Ling', company: 'beta sdn bhd', employeeCode: 'A', terminatedOn: null },
    { employmentId: 'e2', name: 'Aaron', company: 'Alpha Holdings', employeeCode: 'B', terminatedOn: null },
  ];

  it('orders by company A→Z then employee name A→Z, case-insensitively', () => {
    expect(sortInquiryEmployees(rows).map((r) => r.employmentId)).toEqual(['e2', 'e1', 'e3']);
  });

  it('with no employee picked, shows the first one', () => {
    expect(pickInquiryEmployee(sortInquiryEmployees(rows))?.employmentId).toBe('e2');
  });

  it('shows the requested employee when they are in the (already access-fenced) list', () => {
    expect(pickInquiryEmployee(sortInquiryEmployees(rows), 'e3')?.employmentId).toBe('e3');
  });

  it('falls back to the first employee for an id outside the list — never leaks one in', () => {
    // A stale bookmark or a hand-edited URL must not error and must not select anything unlisted.
    expect(pickInquiryEmployee(sortInquiryEmployees(rows), 'not-in-scope')?.employmentId).toBe('e2');
    expect(pickInquiryEmployee([], 'e1')).toBeUndefined();
  });
});

describe('20c699f8: the balances HR reads, on Leave Management since 0c66303a', () => {
  const rowsHelper = read('app/leave/balance-rows/rows.ts');

  it('derives from the SAME reads and the SAME helper the employee sees on their own page', () => {
    // 994a5287 added the ADMIN opt-in: a leave type HR has hidden from employee self-service must still be
    // listed on HR's own screen. Same read, same figures — only the visibility gate differs.
    //
    // 3ddae357 UPDATED THIS CASE rather than dropping it. It pinned the call as
    // `{ includeHidden: true }` with NO date, which was precisely the defect: `asOf` reached the breakdown
    // and not the balances, so Taken / Pending / Overutilized / Balance answered for the whole record at
    // every date. `includeHidden` is still required and is still asserted; only the "and nothing else"
    // half was retired. Both reads must now take THE SAME `asOf` — that is the property this case exists
    // to hold, and a screen where the two reads disagree about the date is the bug returning.
    // ec991c2a: `includeArchived: true` joined `includeHidden: true` — an ADMIN read keeps showing the
    // balance standing under a retired leave type. Same two reads, same helper; only the flag list grew.
    // d272834b UPDATED THIS PIN, it did not loosen it: `includeIneligible: true` joined the flag list so
    // HR keeps seeing a balance standing under a leave type the employee is not eligible for (the 55
    // wrongly-granted Maternity balances are read from this screen). Same read, same asOf, same helper.
    expect(rowsHelper).toContain(
      '{ includeHidden: true, includeArchived: true, includeIneligible: true, asOf }',
    );
    // r303 (31492f74) UPDATED THIS PIN, it did not retire it: the SAME read at the SAME asOf and locale, now
    // asking for the per-line working HR's Explain panel prints (`derivation: true`). Still ONE read.
    // Inquiry exports pass an explicit snapshot tx; both branches retain the same options/owners.
    expect(rowsHelper).toContain('leaveBalances(ctx, employmentId, locale, balanceOptions)');
    expect(rowsHelper).toContain('leaveBalancesTx(opts.tx, ctx, employmentId, locale, balanceOptions, inputs)');
    expect(rowsHelper).toContain('leaveEntitlementBreakdown(ctx, employmentId, id, asOf, locale, { derivation: true })');
    expect(rowsHelper).toContain('leaveEntitlementBreakdownTx(opts.tx, ctx, employmentId, id, asOf, locale, { derivation: true })');
    expect(rowsHelper).toContain('deriveBalanceRow(');
    // ESS per-component hiding is a self-service rule; HR sees the figure.
    expect(rowsHelper).toContain('essView: {}');
  });

  /**
   * r242 — THE EXPLANATION BUTTON, AND THE ONE THING THAT MUST NOT BE TRUE OF IT.
   *
   * The reporter's complaint was that nothing on this screen answers "how was this figure arrived at". The
   * answer already existed — the same read-only side-sheet opens on /me and on the personnel record — so
   * the build is a MOUNT, not a new panel. The expensive way to get that wrong is to fetch the breakdown
   * again for the panel: the screen would then hold two answers derived at two instants, and HR would quote
   * whichever one the page happened to render. `rows.ts`'s own header forbids a third source for exactly
   * that reason; this pins the panel to the same rule.
   */
  it('the Explain panel is fed from the breakdown the ROW already loaded — never a second read', () => {
    // ONE breakdown call in the whole row builder, and it is the one `deriveBalanceRow` is handed.
    expect((rowsHelper.match(/leaveEntitlementBreakdown\(/g) ?? []).length, 'exactly one breakdown read').toBe(1);
    expect(rowsHelper).toContain('.map((b) => balanceRowOf(b, byType.get(balanceStoryTypeId(b)) ?? null, taken))');
    expect(rowsHelper).toContain('const row = deriveBalanceRow({ ...b, essView: {} }, bd);');
    // …and the row CARRIES that same object on to the panel, rather than the screen resolving its own.
    expect(rowsHelper).toContain('breakdown: bd,');
    // The panel's one non-breakdown line is the balance row's own authoritative `available`, and the
    // per-type visual is the balance row's too — both off `b`, neither recomputed here.
    expect(rowsHelper).toContain('available: b.available,');
    expect(rowsHelper).toContain('visual: { color: b.color, icon: b.icon, code: b.code },');

    // The SCREEN reads nothing of its own for the panel: it renders what the row handed it.
    expect(details).toContain('<EntitlementBreakdown');
    expect(details).toContain('const { row, records } = details;');
    expect(details).toContain('const bd = row.breakdown!;');
    expect(details).toContain('data={bd}');
    expect(details).toContain('summary={{ available: row.available }}');
    expect(details).toContain('visual={row.visual}');
    // A breakdown read on the page would be the second source. Asserted on the CALL SHAPE, so the
    // explanatory prose in this file and in the page may keep naming the function (AGENTS 27).
    for (const src of [details, overviewData]) expect(src, 'the screen must not read the breakdown itself').not.toMatch(/leaveEntitlementBreakdown(?:s|Tx|sTx)?\(/);
    // Same as-at date as every figure in the row: the panel is titled "As at {date}", so a panel opened
    // for a past leave year must answer for that year's date and not for today.
    expect(details).toMatch(/<EntitlementBreakdown[\s\S]{0,400}?asOf=\{row\.asOf\}/);
  });

  it('keeps the retained HR explanation free from ESS-only figure gates', () => {
    const start = details.indexOf('<EntitlementBreakdown');
    const end = details.indexOf('/>', start);
    expect(start, 'the canonical HR panel is actually mounted').toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const mount = details.slice(start, end);
    expect(mount.length).toBeGreaterThan(100);
    expect(mount, 'HR must not be ESS-gated').not.toContain('applyEssConfig');
    // 39306a9e retires the duplicate Personnel panel, retaining the Leave inquiry owner.
    expect(read('app/admin/personnel/[employmentId]/page.tsx')).not.toContain('<EntitlementBreakdown');
  });

  /**
   * r303 (31492f74) — HR'S SENTENCES RIDE ON THE SAME ROW. The Explain panel on this screen now replaces each
   * line's icon with sentences written from this employee's records. The switch (`hrExplanation`) is set by the
   * row builder off the SAME balance row every figure came from (its pool descriptor), and the working behind the
   * sentences is the SAME `bd` (`derivation: true` on the one read) — no second read, no second source. The
   * Personnel record is the other HR mount and passes it too; the employee's My Leave dashboard never does.
   */
  it('r303: Leave Management owns HR sentences; Personnel and the employee mount carry no duplicate', () => {
    const mount = details.slice(details.indexOf('<EntitlementBreakdown'));
    expect(mount.slice(0, mount.indexOf('/>'))).toContain('hrExplanation={row.hrExplanation}');
    // 2a57a007 (r340) — THE OBJECT GAINED A SECOND FIELD AND THIS LITERAL WAS UPDATED TO MATCH, because the
    // claim it makes is unchanged: the switch is still built off the SAME balance row this screen's figures came
    // from, in the row builder, with no second read. `entitlementFromPool` is the one fact the panel cannot
    // derive for itself — for a borrower the breakdown it is handed IS the pool's, so the borrower's row and the
    // pool's own row are indistinguishable from inside the panel — and without it the panel printed the pool's
    // Entitlement one click from a grid row reading 0.00. Both halves are read off `row`/`fromPool` here, which
    // is what this case exists to protect.
    expect(rowsHelper).toMatch(/hrExplanation: \{\s+sharedBalance: row\.sharedBalance, entitlementFromPool: fromPool,/);
    expect(rowsHelper, 'and that fact is decided by the ONE shared predicate, not re-derived').toContain(
      'const fromPool = borrower ? (row.sharedBalance?.sourceLeaveTypeName ?? null) : null;',
    );
    expect((rowsHelper.match(/leaveEntitlementBreakdown\(/g) ?? []).length, 'still exactly one breakdown read').toBe(1);
    const personnel = read('app/admin/personnel/[employmentId]/page.tsx');
    // 39306a9e: the Personnel duplicate is retired; Leave Inquiry remains the HR explanation owner.
    expect(personnel).not.toContain('personnelLeaveBreakdowns');
    expect(personnel).not.toContain('<EntitlementBreakdown');

  });

  it('re-runs BOTH reads when the as-at date changes (nothing is cached against another date)', () => {
    // The date HR asks for is in the file of balances (Export Balances); the screen shows a leave year at its own date.
    expect(read('app/admin/leave-config/leave-management/export-balances.tsx')).toContain('asOf');
    expect(balancesFile).toContain('inquiryBalanceFile(session, inquiry, query, locale, tx)');
    expect(overviewData).toContain('employeeBalanceRows(ctx, employmentId, asOf, locale, {}, { tx,');
    expect(read('app/leave/balance-rows/inquiry-data.ts')).toContain('employeeBalanceRowsOfManyTx(tx, hydrationContext, typesOf, query.asOf, locale)');
    expect(rowsHelper).toContain('leaveTypeIds: [...new Set([...typesOf.values()].flat())], asOf });');
    // 3ddae357 — the title of this case was true of the BREAKDOWN and false of the balances, which is how
    // the defect passed review for four releases. The claim is only worth making if both reads take the
    // date, so the second half is pinned here too. Point-in-time behaviour itself is proven against real
    // ledger rows in test/leave-balance-as-at-date.test.ts; this is the composition half.
    expect(read('core/read.ts')).toContain('lte(leaveLedger.effectiveOn, asOf)');
    expect(read('core/read.ts')).toContain('lte(leaveRequest.startDate, asOf)');
  });

  it('sorts by leave code A→Z by default and can flip to Z→A', () => {
    expect(rowsHelper).toContain("const mul = filter.dir === 'desc' ? -1 : 1;");
    expect(read('lib/leave-inquiry-query.ts')).toContain("kind === 'records' ? 'desc' : 'asc'");
  });

  it('the file can be narrowed by department and leave type, and is made as CSV or Excel', () => {
    const query = read('lib/leave-inquiry-query.ts');
    for (const name of ["'department'", "'type'", "'format'"]) expect(query, name).toContain(name);
    expect(balancesFile).toContain('return leaveFileResponse(data, format);');
  });

  it('a leave row leads to that type’s applications of the same employee', () => {
    expect(details).toContain('leaveHistoryHref(');
  });
});

describe('953be4b0: the leave records HR reads, on Application History since 0c66303a', () => {
  it('reads the canonical transaction projection within the authorized All/single scope and leave-type filter', () => {
    // The file at its former address keeps leaveInquiryRecordsPageTx (pinned in test/leave-inquiry-employee-search.test.ts).
    // ADR 0181 Phase 4: the keyset page is read under the same verified context and principal; Leave Management › Leave History
    // and the assistant's leave tool use it.
    expect(read('core/leave-management.ts') + read('packs/leave/tools.ts')).toContain('leaveInquiryRecordsKeysetPageTx(');
    {
      const owner = read('core/leave-inquiry.ts');
      const at = owner.indexOf('export async function leaveInquiryRecordsKeysetPageTx(');
      const keysetProjection = owner.slice(at, owner.indexOf('function checkWindow(', at));
      expect(at, 'keyset records projection exists').toBeGreaterThan(-1);
      for (const fact of ['scope = authorizedScope(ctx, scope, query)', "if(verified!.tx!==tx)throw new InquiryQueryError('Forbidden')",
        'await assertInquiryPrincipalTx(tx,verified!.session)', 'listLeaveRequestsKeysetPageTx(tx, verified!.session, {',
        'companyIds: scope.companyIds, employmentIds: scope.selected ? [scope.selected.employmentId] : undefined', 'leaveTypeIds: query.typeIds'])
        expect(keysetProjection, fact).toContain(fact);
    }
    const owner = read('core/leave-inquiry.ts');
    const from = owner.indexOf('export async function leaveInquiryRecordsPageTx(');
    const to = owner.indexOf('function checkWindow(', from);
    expect(from, 'canonical records projection exists').toBeGreaterThan(-1);
    expect(to, 'canonical records projection closes').toBeGreaterThan(from);
    const projection = owner.slice(from, to);
    expect(projection).toContain('scope = authorizedScope(ctx, scope, query)');
    expect(projection).toContain('if (!scope.companyIds.length) return { rows: [], total: 0 }');
    expect(projection).toContain('listLeaveRequestsPageTx(tx, verified!.session, {');
    expect(projection).toContain('companyIds: scope.companyIds, employmentIds: scope.selected ? [scope.selected.employmentId] : undefined');
    expect(projection).toContain('leaveTypeIds: query.typeIds');
  });

  it('defaults to newest request first', () => {
    expect(read('lib/leave-inquiry-query.ts')).toContain("kind === 'records' ? 'applied' : 'employeeCode'");
    expect(read('lib/leave-inquiry-query.ts')).toContain("kind === 'records' ? 'desc' : 'asc'");
  });

  it('reuses the existing per-request attachment route and its authorization; the file only says whether there is one', () => {
    expect(read('app/leave/application-status/details.tsx')).toContain('/me/leave/attachment/${row.id}?inline=1');
    expect(read('app/leave/leave-file.ts')).toContain("r.hasDocument ? tInq('attachmentYes') : ''");
  });

  it('every export route is admin-gated and event-free, and the former address of the balances serves the new file', () => {
    expect(read('app/leave/employee-balances/export/route.ts')).toMatch(/export \{ GET \} from '@\/app\/admin\/leave-config\/leave-management\/export\/route';/);
    for (const [rel, src] of [['balances', balancesFile], ['records', recordsFile], ['records, former address', read('app/leave/employee-records/export/route.ts')]] as const) {
      expect(src.includes('isAdmin(session)'), rel).toBe(true);
      expect(src.includes('403'), rel).toBe(true);
      expect(src.includes('appendEvent'), rel).toBe(false);
    }
  });

  it('ships every inquiry string in every locale', () => {
    // Exactly what is left of the namespace: the columns of both files, their refusals, and the captions other leave screens share.
    const keys = ['attachmentYes', 'colAttachment', 'colBroughtForward', 'colDate', 'colEntitlementStatus', 'colEntitlementYear', 'colExplanation', 'colFinalApproval',
      'colForfeitedBf', 'colLeaveCode', 'colPendingApproval', 'colReason', 'employee', 'exportChanged', 'exportLimit', 'invalidQuery', 'leaveDates', 'noRows', 'noteLabel',
      'resolvedEntitlementTable', 'searchPlaceholder', 'sharedBalanceWith'];
    for (const loc of LOCALES) {
      const inquiry = (msgs(loc) as unknown as { leave: { inquiry: Record<string, string> } }).leave.inquiry;
      expect(Object.keys(inquiry).sort(), `${loc} leave.inquiry`).toEqual(keys);
      for (const k of keys) expect(inquiry[k], `${loc} leave.inquiry.${k}`).toBeTruthy();
      // Rendered by a bare t() with no argument: a {brace} would throw at render behind a green 200.
      expect(inquiry.colExplanation, `${loc} leave.inquiry.colExplanation must take no ICU argument`).not.toMatch(/[{}]/);
    }
  });
});

// r378 retired the Employee Details listing; its shape tests are replaced by complete-removal and compatibility guards.
describe('r378 · the old employee listing is gone, and its saved addresses lead to Leave Management', () => {
  it('tracker contains no listing read, forms, columns or three-tab navigation', () => {
    for (const token of ['listEmployeesPage(', '<LeaveInquiryNav', 'employeeFilterFields', 'colPosition', 'inquiryPageWindow(']) expect(trackerPage).not.toContain(token);
    expect(trackerPage).toContain('if (admin && !calendarIntent)');
    expect(trackerPage).toContain("edQ: 'pickerQ'");
    expect(trackerPage).toContain("edCompany: 'pickerCompany'");
    expect(trackerPage).toContain("edDept: 'pickerDepartment'");
    expect(trackerPage).toContain("edStatus: 'pickerStatus'");
    expect(trackerPage).toContain("p.set('emp', emp)");
  });
  it('Leave Management reads the fenced list and validates the selection against it', () => {
    const source = read('app/admin/leave-config/leave-management/page.tsx');
    expect(source).toContain('await scopedAdmin()');
    expect(source).toContain('await leaveInquirySnapshot(session, scopeIds, query,');
    expect(source).toContain('scope.selected');
    expect(source).toContain('preservePicker');
  });
  it('numbers the pages — 1 2 3 Next >, with the far ends always one click away', () => {
    expect(trackerAdminBranch).not.toContain('inquiryPageWindow(edPage, employeePageCount)');
    expect(trackerAdminBranch).not.toContain("tInq('pageNext')");
    // Short list: every page, no gaps.
    expect(inquiryPageWindow(0, 3)).toEqual([0, 1, 2]);
    expect(inquiryPageWindow(0, 1)).toEqual([0]);
    expect(inquiryPageWindow(0, 0)).toEqual([]);
    // Long list: first, a window around the current page, last — gaps marked by null.
    expect(inquiryPageWindow(0, 20)).toEqual([0, 1, 2, null, 19]);
    expect(inquiryPageWindow(10, 20)).toEqual([0, null, 8, 9, 10, 11, 12, null, 19]);
    expect(inquiryPageWindow(19, 20)).toEqual([0, null, 17, 18, 19]);
    // The current page is always offered, and never twice.
    for (const p of [0, 3, 7, 19]) {
      const w = inquiryPageWindow(p, 20);
      expect(w.filter((n) => n === p).length, `page ${p}`).toBe(1);
    }
  });

});

describe('37a1141e: Carried Forward → Brought Forward (English labels only)', () => {
  const en = msgs('en') as unknown as Record<string, Record<string, never>>;
  const at = (dotted: string): string =>
    dotted.split('.').reduce<never>((o, k) => (o as never as Record<string, never>)[k], en as never);

  it('every label naming the BALANCE now says brought forward', () => {
    // 1f6fd6d8 rebuilt the panel around ONE Leave Summary column, so several of the labels this item
    // originally renamed no longer exist as rows (Brought-forward remaining, the standalone expiry row, the
    // seven per-component formula editors). The PROPERTY the item pinned is unchanged and is asserted on the
    // labels that survive: nothing an employee or HR reads calls this figure "carried forward" any more.
    expect(at('leave.breakdown.field.broughtForward')).toBe('Brought forward');
    expect(at('leave.breakdown.field.broughtForwardForfeited')).toBe('Brought forward forfeited');
    expect(at('me.leaveBalanceTable.colCarriedForward')).toBe('Brought Forward');
    expect(at('admin.leave.essView.broughtForward')).toBe('Brought Forward');
    expect(at('admin.leave.essView.forfeited')).toBe('Brought Forward Forfeited');
    expect(at('analytics.carryForwardCarried')).toBe('Brought forward');
    expect(at('analytics.carryForwardTitle')).toBe('Brought-forward & forfeiture');
  });

  it('the panel no longer shows one figure under two names on the same screen', () => {
    // Before 37a1141e the same broughtForward bucket was labelled "Carried forward" in one section and
    // "Brought forward" in another. 1f6fd6d8 removed the duplication at its root — there is now exactly ONE
    // row reading that bucket — which is the strongest possible form of the same guarantee.
    const cfg = read('components/leave/entitlement-panel-config.ts');
    const readers = cfg.split('\n').filter((l) => l.includes('d.breakdown.broughtForward'));
    expect(readers).toHaveLength(1);
    expect(readers[0]).toContain("(d) => d.breakdown.broughtForward");
    const row = cfg.split('\n').find((l) => l.includes("labelKey: 'field.broughtForward'"))!;
    expect(row).toBeTruthy();
    // No label anywhere in the panel's namespace still says "Carried forward".
    const breakdown = JSON.stringify((msgs('en') as unknown as { leave: { breakdown: unknown } }).leave.breakdown);
    expect(breakdown.toLowerCase()).not.toContain('carried forward');
  });

  it('the RULE that produces the balance deliberately keeps its wording', () => {
    // Renaming these would lose the distinction between the forward-looking setting and its result — the
    // very confusion the item is removing.
    expect(at('admin.leave.subStep.carry')).toBe('Carry Forward Policy');
    expect(at('admin.leave.carryEnabledLabel')).toBe('Carry forward rule');
    expect(at('admin.leave.bandColCarryDays')).toBe('Carry-forward days');
    // 7cd914b1 added "(days)" here — a UNIT, not a rename. The reporter asked for it once a percentage
    // field sat beside this one, because "Carry cap: 5" and "Carry forward percentage: 50" are otherwise
    // indistinguishable in kind. 37a1141e's rule still holds: the phrase "Carry cap" is retained, so the
    // forward-looking setting is still worded differently from the "Brought Forward" result it produces.
    expect(at('admin.leave.carryCapLabel')).toBe('Carry cap (days)');
  });

  it('the two unrelated features that share the English phrase are untouched', () => {
    expect(at('payrollPolicy.config.negativeCarryForward')).toBe('Carry the balance forward to the next cycle');
    expect(at('admin.toilPolicy.carryForwardLabel')).toBe('Carry forward unused credit at year-end');
  });

  it('no English leave-balance label still says "carried forward"', () => {
    // The key list follows the surfaces that survive. `leave.breakdown.carriedForward` and
    // `admin.leave.formula.component.carriedForward` were removed outright by 1f6fd6d8 / ed17a4f9 — a label
    // that no longer exists cannot say the wrong thing, and the summary's own row is checked above.
    const stale = [
      'leave.breakdown.field.broughtForward',
      'leave.breakdown.field.broughtForwardForfeited',
      'me.leaveBalanceTable.colCarriedForward',
      'admin.leave.essView.broughtForward',
      'analytics.carryForwardCarried',
    ].filter((k) => /carr(y|ied)[\s-]*forward/i.test(at(k)));
    expect(stale, stale.join(', ')).toEqual([]);
  });

  it('the other five locales say brought forward on the row that survives', () => {
    // The spot-check moves with the label: `leave.breakdown.carriedForward` is gone, and the row that reads
    // the same bucket is now `field.broughtForward`. Each locale must still carry its OWN translation there
    // — an English string in a non-English catalogue is the regression this guards.
    const en = (msgs('en') as unknown as { leave: { breakdown: { field: Record<string, string> } } }).leave.breakdown.field;
    for (const loc of ['ms', 'th', 'vi', 'zh', 'ta'] as const) {
      const field = (msgs(loc) as unknown as { leave: { breakdown: { field: Record<string, string> } } }).leave.breakdown.field;
      expect(field.broughtForward, `${loc} field.broughtForward`).toBeTruthy();
      expect(field.broughtForwardForfeited, `${loc} field.broughtForwardForfeited`).toBeTruthy();
      // Non-Latin catalogues must not be an English passthrough. ms/vi share the Latin alphabet, so only the
      // three non-Latin scripts can be asserted byte-for-byte.
      if (loc === 'th' || loc === 'zh' || loc === 'ta') {
        expect(field.broughtForward, `${loc} is English passthrough`).not.toBe(en.broughtForward);
        expect(field.broughtForwardForfeited, `${loc} is English passthrough`).not.toBe(en.broughtForwardForfeited);
      }
    }
  });
});
