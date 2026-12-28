/**
 * Board 69d66f90 Stage 1 — the addresses and the guard, without a database.
 *
 *   · Review & Activate's links name a place on the Leave Policy page (or open Entitlement Table for tables, carry forward
 *     and assignment). 4a310717: Review & Activate is a page of its own, and tables and carry forward left Leave Policy.
 *   · An old or saved `?openStep=` address opens the tab that draws that section now, with the same leave type; a bad id,
 *     an unknown step, or a step this tab draws is not redirected.
 *   · Permissions are unchanged: the same routes under the one leaveConfig screen, both workspace pages behind
 *     requireAdmin before any read (and before the redirect), the one save action behind requireAdmin, and the Leave
 *     Policy view only picks what is drawn.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SCREENS } from '../lib/permissions';
import {
  entitlementSelectionHref,
  LEAVE_TABLES_HREF,
  LEAVE_POLICY_HREF,
  LEAVE_POLICY_PLACES,
  LEAVE_TYPE_HREF,
  LEAVE_WORKSPACE_STEPS,
  leavePolicyPlaceFor,
  leavePolicySectionHref,
  leaveTypeScreenHref,
  leaveTypeSetupMovedHref,
  leaveWorkspaceMovedHref,
  leaveWorkspaceSectionId,
  leaveWorkspaceSectionsFor,
  leaveWorkspaceStacked,
  leaveWorkspaceViewOf,
} from '../lib/leave-configuration-tabs';

const ID = '7c1d2e3f-4a5b-4c6d-8e7f-69d66f90aa01';
const read = (p: string) => readFileSync(p, 'utf8');

describe('69d66f90 · sections and places', () => {
  it('every tab is one page; Review & Activate has no section to edit', () => {
    for (const view of ['type', 'policy', 'payroll'] as const) expect(leaveWorkspaceStacked(view), view).toBe(true);
    expect(leaveWorkspaceStacked('review')).toBe(false);
  });

  it('Leave Policy names its two sections and four places; Leave Type its three sections; Review & Activate itself', () => {
    expect(leaveWorkspaceSectionsFor('type')).toEqual(['identity', 'eligibility', 'approvers']);
    expect(leaveWorkspaceSectionsFor('policy')).toEqual([
      'entitlement', 'application', 'cycle', 'earning', 'balance', 'applicationLimits',
    ]);
    expect(leaveWorkspaceSectionsFor('review')).toEqual(['review']);
    expect(leaveWorkspaceViewOf('review')).toBe('review');
    for (const gone of ['tables', 'carry']) expect(leaveWorkspaceViewOf(gone), gone).toBeNull();
    expect(leaveWorkspaceSectionsFor('payroll')).toEqual(['payroll']);
    for (const place of LEAVE_POLICY_PLACES) expect(leaveWorkspaceViewOf(place), place).toBe('policy');
    for (const step of LEAVE_WORKSPACE_STEPS.type) expect(leaveWorkspaceViewOf(step), step).toBe('type');
    expect(leaveWorkspaceViewOf('general')).toBeNull();
    expect(leaveWorkspaceViewOf(null)).toBeNull();
    expect(leaveWorkspaceSectionId('applicationLimits', ID)).toBe(`section-applicationLimits-${ID}`);
  });

  it('each Review & Activate check maps to its place on Leave Policy, or opens Entitlement Table', () => {
    expect(leavePolicyPlaceFor('cycle')).toBe('cycle');
    expect(leavePolicyPlaceFor('earning')).toBe('earning');
    expect(leavePolicyPlaceFor('balance')).toBe('balance');
    expect(leavePolicyPlaceFor('applicationLimits')).toBe('applicationLimits');
    expect(leavePolicyPlaceFor('application')).toBe('application');
    expect(leavePolicyPlaceFor('tables'), 'fixed on the Entitlement Table tab').toBeNull();
    expect(leavePolicyPlaceFor('carry'), 'so is carry forward').toBeNull();
    expect(leavePolicyPlaceFor('assignment'), 'fixed on Entitlement Table too (ef42c78b)').toBeNull();
    expect(leavePolicyPlaceFor('identity')).toBeNull();
    expect(leavePolicySectionHref(ID, 'earning')).toBe(`${LEAVE_POLICY_HREF}?leaveType=${ID}&openStep=earning`);
  });

  it('a table and a benefit scheme open on the Entitlement Table step', () => {
    expect(entitlementSelectionHref(ID, 'fic-table')).toBe(`${LEAVE_TABLES_HREF}?leaveType=${ID}&table=fic-table#select-fic-table`);
  });
});

const REVIEW = `${LEAVE_TYPE_HREF}?view=review&leaveType=${ID}`;

describe('69d66f90 · old step addresses open the tab that draws the step now', () => {
  it.each([
    ['type', 'application', `${LEAVE_POLICY_HREF}?leaveType=${ID}&openStep=application`],
    ['type', 'entitlement', `${LEAVE_POLICY_HREF}?leaveType=${ID}&openStep=entitlement`],
    ['type', 'review', REVIEW],
    ['policy', 'review', REVIEW],
    ['payroll', 'review', REVIEW],
    ['type', 'tables', `${LEAVE_TABLES_HREF}?leaveType=${ID}`],
    ['policy', 'tables', `${LEAVE_TABLES_HREF}?leaveType=${ID}`],
    ['review', 'tables', `${LEAVE_TABLES_HREF}?leaveType=${ID}`],
    ['review', 'earning', `${LEAVE_POLICY_HREF}?leaveType=${ID}&openStep=earning`],
    ['type', 'applicationLimits', `${LEAVE_POLICY_HREF}?leaveType=${ID}&openStep=applicationLimits`],
    ['type', 'cycle', `${LEAVE_POLICY_HREF}?leaveType=${ID}&openStep=cycle`],
    ['policy', 'eligibility', `${LEAVE_TYPE_HREF}?leaveType=${ID}&openStep=eligibility`],
    ['policy', 'approvers', `${LEAVE_TYPE_HREF}?leaveType=${ID}&openStep=approvers`],
    ['policy', 'identity', `${LEAVE_TYPE_HREF}?leaveType=${ID}&openStep=identity`],
  ] as const)('%s tab, ?openStep=%s', (view, step, href) => {
    expect(leaveWorkspaceMovedHref(view, ID, step)).toBe(href);
  });

  it('nothing moves for a step this tab draws, Payroll Impact, an unknown step or a bad id', () => {
    expect(leaveWorkspaceMovedHref('type', ID, 'identity')).toBeNull();
    expect(leaveWorkspaceMovedHref('policy', ID, 'earning')).toBeNull();
    expect(leaveWorkspaceMovedHref('review', ID, 'review')).toBeNull();
    // Carry forward's place on the Entitlement Table step has its own owner, which the page asks first (table-carry-card.tsx).
    expect(leaveWorkspaceMovedHref('policy', ID, 'carry')).toBeNull();
    expect(leaveWorkspaceMovedHref('type', ID, 'payroll')).toBeNull();
    expect(leaveWorkspaceMovedHref('payroll', ID, 'identity')).toBe(`${LEAVE_TYPE_HREF}?leaveType=${ID}&openStep=identity`);
    expect(leaveWorkspaceMovedHref('type', ID, 'general')).toBeNull();
    expect(leaveWorkspaceMovedHref('type', ID, null)).toBeNull();
    expect(leaveWorkspaceMovedHref('type', null, 'application')).toBeNull();
    expect(leaveWorkspaceMovedHref('type', '../../x', 'application')).toBeNull();
    expect(leaveWorkspaceMovedHref('type', 'javascript:alert(1)', 'application')).toBeNull();
  });
});

describe('4a310717 · Review & Activate has an address of its own', () => {
  it('is the leave types page in its review view, and the last step of the old set-up opens it', () => {
    expect(leaveTypeScreenHref(ID, 'review')).toBe(REVIEW);
    expect(leaveTypeSetupMovedHref({ setup: ID, step: 'review' })).toBe(REVIEW);
  });
});

describe('69d66f90 · permissions unchanged', () => {
  it('the same routes sit under the one leaveConfig screen', () => {
    const owners = SCREENS.filter((s) => [LEAVE_TYPE_HREF, LEAVE_POLICY_HREF, LEAVE_TABLES_HREF].some((r) => s.routes.includes(r)));
    expect(owners.map((s) => s.screenKey)).toEqual(['leaveConfig']);
    expect(owners[0].routes).toEqual(expect.arrayContaining([LEAVE_TYPE_HREF, LEAVE_POLICY_HREF, LEAVE_TABLES_HREF]));
  });

  it('the workspace page checks requireAdmin before the redirect and before any read', () => {
    const page = read('app/admin/leave-config/types/page.tsx');
    const guard = page.indexOf('const s = await requireAdmin();');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(page.indexOf('leaveWorkspaceMovedHref(view, placeType, sp.openStep)'));
    expect(guard).toBeLessThan(page.indexOf('listLeaveTypes(s'));
    expect(read('app/admin/leave-config/policy/page.tsx')).toContain('return LeaveTypesPage(');
  });

  it('the one save action checks requireAdmin first, and the tab name never widens what it may write', () => {
    const actions = read('app/admin/actions.ts');
    const start = actions.indexOf('export async function saveLeaveTypeTabAction(');
    expect(start).toBeGreaterThan(-1);
    const body = actions.slice(start, actions.indexOf('\n}\n', start));
    expect(body.indexOf('const s = await requireAdmin();')).toBeGreaterThan(-1);
    expect(body.indexOf('const s = await requireAdmin();')).toBeLessThan(body.indexOf('saveLeaveTypeTab(s'));
    // The tab only decides whether the overlap check runs; every card still goes through its own writer under `s`.
    const core = read('core/leave-type-tab-save.ts');
    expect(core).toContain("p.tab === 'entitlement' || (p.tab === 'policy' && tablesTouched)");
  });

  it('the client workspace adds no new server action and no new route', () => {
    const tabs = read('app/admin/leave-config/types/leave-type-tabs.tsx');
    expect(tabs).not.toMatch(/['"]use server['"]/);
    expect(tabs).not.toMatch(/from ['"]@\/app\/admin\/actions['"]/);
  });
});
