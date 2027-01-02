/**
 * The EMPLOYEE PICKER of HR's leave screen, and whose records its files hold — feedback 38b94df7, then 9949f91a (r369).
 *
 * 0c66303a: the two screens this file was written about (Employee Balances and Employee Leave Record) are gone. HR picks an employee on
 * Leave Management, whose panel is pinned by test/leave-management-panel-*.test.tsx and test/leave-management-picker-73772a36.test.ts,
 * and by test/employee-scope-panel*.test.ts(x) for the shared control. What this file still owns is the WIRING between files:
 *   - the selection is read back after the scope check, never taken from the address;
 *   - the panel is given one bounded page of names, never everybody;
 *   - a file is authorised, and read, in one snapshot.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(root + rel, 'utf8');
/** Source with comments removed: a guard that counts a call must not count a comment naming it. */
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');

const PAGE = 'app/admin/leave-config/leave-management/page.tsx';

describe('9949f91a: HR picks an employee in the SHARED PANEL', () => {
  const src = code(read(PAGE));

  it('mounts it under selectParam="emp", and no other picker beside it', () => {
    expect(src).toContain('<CollapsibleEmployeePanel');
    // The panel navigates by writing this param — the SAME one every link, bookmark and former address uses.
    expect(src).toMatch(/<EmployeeScopePanel[\s\S]{0,400}?selectParam="emp"/);
    expect(src).toContain('const ROUTE = LEAVE_MANAGEMENT_PATH;');
    expect(src).toMatch(/<EmployeeScopePanel[\s\S]{0,400}?basePath=\{ROUTE\}/);
    // Two pickers for one value is how they come to disagree.
    expect(src).not.toContain('<select name="emp"');
    expect(src).not.toContain('EmployeeSearchField');
    // No employee is ever chosen for the reader: without `emp` the screen asks for one.
    expect(src).not.toContain('pickInquiryEmployee(');
  });

  it('marks the employee the scope check admitted, never the one in the address', () => {
    expect(src).toContain("parseInquiryQuery({ emp: sp.emp }, 'balances')");
    expect(src).toContain('selectedId={profile?.employmentId ?? null}');
    expect(src).not.toContain('selectedId={sp.emp');
  });

  it('receives only the module-owned bounded picker, never an eager population', () => {
    expect(src).toContain("remote={{ initial: picker, endpoint: '/api/leave/inquiry/employees' }}");
    expect(src).toContain('readLeaveInquiryPickerTx(tx, session, scope.companyIds, leaveInquiryPickerInput(sp, scope.selected?.employmentId, { extended: true }), locale)');
    expect(src.match(/await leaveInquirySnapshot\(session, scopeIds, query/g)).toHaveLength(1);
    expect(src).not.toMatch(/\blistEmployees(?:Tx)?\(/);
    // The context's one membership read is bounded by adminCompanies AND the selected companies, and [] never means unrestricted.
    const owner = code(read('core/leave-inquiry.ts'));
    const from = owner.indexOf('async function leaveInquiryContextTx(');
    const to = owner.indexOf('function authorizedScope(', from);
    expect(from, 'canonical membership reader exists').toBeGreaterThan(-1);
    expect(to, 'canonical membership reader closes').toBeGreaterThan(from);
    const membership = owner.slice(from, to);
    expect(membership).toContain('await assertInquiryPrincipalTx(tx,ctx)');
    expect(membership).toContain('const companies = (await adminCompaniesTx(tx)).filter(c => selectedCompanyIds.includes(c.id))');
    expect(membership).toContain('const companyIds = companies.map(c => c.id)');
    expect(membership).toContain('const employees = companyIds.length ? await listLeaveInquiryEmployeesTx(ctx,tx,companyIds,query.emp?[query.emp]:selectionOnly?[]:undefined) : []');
    expect(membership.match(/\blistLeaveInquiryEmployeesTx\(/g)).toHaveLength(1);
    expect(membership).toContain('employees.find(e => e.employmentId === query.emp)');
    expect(membership).toContain("if (query.emp && !selected) throw new InquiryQueryError('Employee is unavailable in the selected companies')");
    // Derived status remains server-owned, and navigation cannot select an unchecked raw query.
    expect(owner).toContain("status:terminatedOn==null?'active':'ended'");
  });
});

describe('23e87eef: a file of leave is authorised and read in one snapshot', () => {
  it.each([
    ['app/admin/leave-config/leave-management/export/route.ts', 'inquiryBalancePage(session, inquiry, query, locale, window, tx)'],
    ['app/leave/employee-records/export/route.ts', 'leaveInquiryRecordsPageTx(tx, session, inquiry, query, window)'],
  ])('%s', (rel, reader) => {
    const src = code(read(rel));
    expect(src).toContain("if (!isAdmin(session)) return new Response('Forbidden', { status: 403 })");
    expect(src).toContain('await adminCompanyContextForPage(session)');
    expect(src).toContain('await leaveInquirySnapshot(session, scopeIds, query, async (tx, inquiry) => ({');
    expect(src).toContain('selected: inquiry.selected');
    expect(src).toContain('collectInquiryExport(');
    expect(src).toContain(reader);
    expect(src).not.toContain('pickInquiryEmployee(');
  });

  it('the snapshot is read only and checks the companies first', () => {
    const owner = code(read('core/leave-inquiry.ts'));
    const from = owner.indexOf('export async function leaveInquirySnapshot<T>(');
    const to = owner.indexOf('export async function leaveInquiryRecordsPage(', from);
    expect(from, 'shared snapshot wrapper exists').toBeGreaterThan(-1);
    expect(to, 'shared snapshot wrapper closes').toBeGreaterThan(from);
    expect(owner.slice(from, to)).toContain('read(tx, await leaveInquiryContextTx(tx,session,ids,captured,ctx,selectionOnly))');
    expect(owner.slice(from, to)).toContain('{ readOnlySnapshot: true }');
  });
});
