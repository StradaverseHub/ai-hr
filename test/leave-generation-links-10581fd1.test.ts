/**
 * Board 10581fd1 (part 2) with 470dbc9d — WHERE THE LINKS OF GENERATE ENTITLEMENT OPEN NOW THAT A LEAVE TYPE'S STEPS ARE ONE SCREEN: the
 * reasons a run failed for, and the employees no table holds. Each opens the right step of that leave type, at the section, the table or
 * the employee it names, and is not sent on to another address. The same five on the real pages:
 * test/leave-one-save-10581fd1-rendered.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { generationFixHref } from '../lib/leave-generation-fix';
import {
  employeeCoverageHref, leaveTypeStepMovedHref, leaveTypeStepOfAddress, leaveWorkspaceMovedHref, leaveWorkspaceSectionsFor, LEAVE_TABLES_HREF,
} from '../lib/leave-configuration-tabs';

const [TYPE, TABLE, EMPLOYEE] = ['1aaaaaaa-0000-4000-8000-000000000001', '2bbbbbbb-0000-4000-8000-000000000002', '3ccccccc-0000-4000-8000-000000000003'] as const;
const fix = (reason: string, over: { leaveTypeId?: string | null; detail?: unknown } = {}) =>
  generationFixHref({ employmentId: EMPLOYEE, leaveTypeId: TYPE, reason, detail: null, ...over } as Parameters<typeof generationFixHref>[0]);
/** The step an address opens, what it asks for there, and its place on the page. */
const opens = (href: string) => {
  const url = new URL(href, 'http://in-app.invalid');
  const asks = Object.fromEntries([...url.searchParams].filter(([name]) => name !== 'leaveType' && name !== 'view'));
  return { path: url.pathname, ...leaveTypeStepOfAddress(url), asks, place: url.hash };
};
const on = (view: string, asks: Record<string, string>, place = '') => ({ path: '/admin/leave-config/types', leaveTypeId: TYPE, view, asks, place });

describe('10581fd1 · the links of Generate Entitlement open the leave type\'s one screen', () => {
  it.each([
    ['the earning method that is not set up', fix('unconfigured_method'), on('policy', { openStep: 'earning' })],
    ['a leave type without tables', fix('no_tables'), on('tables', {})],
    ['a table without a tier for these years', fix('no_tier', { detail: { tableId: TABLE } }), on('tables', { table: TABLE }, `#table-${TABLE}`)],
    ['a tier of no days', fix('zero_days', { detail: { tableId: TABLE } }), on('tables', { table: TABLE }, `#table-${TABLE}`)],
    ['an employee in no table', fix('no_table'), on('tables', { employee: EMPLOYEE })],
    ['the employees no table holds', employeeCoverageHref(TYPE, { status: 'uncovered' }), on('tables', { coverage: '1', status: 'uncovered' }, '#employee-coverage')],
  ])('%s', (_name, href, expected) => {
    expect(opens(href)).toEqual(expected);
    // The page draws it where it is: neither of its two redirects for older addresses moves it on.
    const { path, view } = expected;
    expect(['/admin/leave-config/policy', LEAVE_TABLES_HREF]).not.toContain(path);
    const asked = expected.asks.openStep;
    expect(leaveWorkspaceMovedHref(view as 'policy' | 'tables', TYPE, asked)).toBeNull();
    if (asked) expect(leaveWorkspaceSectionsFor('policy')).toContain(asked);
  });

  it('without a leave type, an employee opens the look-up over all of them, which keeps its own page', () => {
    expect(opens(fix('no_entitlement', { leaveTypeId: null }))).toEqual({ path: LEAVE_TABLES_HREF, asks: { employee: EMPLOYEE }, place: '' });
    expect(leaveTypeStepMovedHref(LEAVE_TABLES_HREF, { employee: EMPLOYEE })).toBeNull();
  });
});
