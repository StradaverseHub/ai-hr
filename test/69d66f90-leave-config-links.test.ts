/**
 * Board 69d66f90 Stage 1 — the addresses and the guard, without a database.
 *
 *   · Review & Activate's links name a place on the Leave Policy page (or keep their own tab for tables/assignment).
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
  LEAVE_ASSIGNMENT_HREF,
  LEAVE_POLICY_HREF,
  LEAVE_POLICY_PLACES,
  LEAVE_TYPE_HREF,
  LEAVE_WORKSPACE_STEPS,
  leavePolicyPlaceFor,
  leavePolicySectionHref,
  leaveWorkspaceMovedHref,
  leaveWorkspaceSectionId,
  leaveWorkspaceSectionsFor,
  leaveWorkspaceStacked,
  leaveWorkspaceViewOf,
} from '../lib/leave-configuration-tabs';

const ID = '7c1d2e3f-4a5b-4c6d-8e7f-69d66f90aa01';
const read = (p: string) => readFileSync(p, 'utf8');

describe('69d66f90 · sections and places', () => {
  it('every tab is one page', () => {
    for (const view of ['type', 'policy', 'payroll'] as const) expect(leaveWorkspaceStacked(view), view).toBe(true);
  });

  it('Leave Policy names its three sections and six places; Leave Type its three sections', () => {
    expect(leaveWorkspaceSectionsFor('type')).toEqual(['identity', 'eligibility', 'approvers']);
    expect(leaveWorkspaceSectionsFor('policy')).toEqual([
      'entitlement', 'application', 'review', 'cycle', 'earning', 'carry', 'tables', 'balance', 'applicationLimits',
    ]);
    expect(leaveWorkspaceSectionsFor('payroll')).toEqual(['payroll']);
    for (const place of LEAVE_POLICY_PLACES) expect(leaveWorkspaceViewOf(place), place).toBe('policy');
    for (const step of LEAVE_WORKSPACE_STEPS.type) expect(leaveWorkspaceViewOf(step), step).toBe('type');
    expect(leaveWorkspaceViewOf('general')).toBeNull();
    expect(leaveWorkspaceViewOf(null)).toBeNull();
    expect(leaveWorkspaceSectionId('applicationLimits', ID)).toBe(`section-applicationLimits-${ID}`);
  });

  it('each Review & Activate step maps to its place on Leave Policy, or keeps its own tab', () => {
    expect(leavePolicyPlaceFor('cycle')).toBe('cycle');
    expect(leavePolicyPlaceFor('earning')).toBe('earning');
    expect(leavePolicyPlaceFor('carry')).toBe('carry');
    expect(leavePolicyPlaceFor('balance')).toBe('balance');
    expect(leavePolicyPlaceFor('applicationLimits')).toBe('applicationLimits');
    expect(leavePolicyPlaceFor('application')).toBe('application');
    expect(leavePolicyPlaceFor('tables'), 'fixed on the Entitlement Table tab').toBeNull();
    expect(leavePolicyPlaceFor('assignment'), 'fixed on the Employee Assignment tab').toBeNull();
    expect(leavePolicyPlaceFor('identity')).toBeNull();
    expect(leavePolicySectionHref(ID, 'carry')).toBe(`${LEAVE_POLICY_HREF}?openType=${ID}&openStep=carry#type-${ID}`);
  });

  it('the page builds each link from the place (in-page), the tables tab, or Employee Assignment', () => {
    const page = read('app/admin/leave-config/types/page.tsx');
    expect(page).toContain('? leavePolicySectionHref(id, place)');
    expect(page).toContain('`${LEAVE_ASSIGNMENT_HREF}?leaveType=${id}#type-${id}`');
    expect(page).toContain('stepPlace={leavePolicyPlaceFor}');
    const review = read('app/admin/leave-config/policy/policy-review.tsx');
    expect(review.match(/data-leave-section=\{stepPlace\?\.\(/g) ?? []).toHaveLength(2);
  });
});

describe('69d66f90 · old step addresses open the tab that draws the step now', () => {
  it.each([
    ['type', 'application', `${LEAVE_POLICY_HREF}?openType=${ID}&openStep=application#type-${ID}`],
    ['type', 'entitlement', `${LEAVE_POLICY_HREF}?openType=${ID}&openStep=entitlement#type-${ID}`],
    ['type', 'review', `${LEAVE_POLICY_HREF}?openType=${ID}&openStep=review#type-${ID}`],
    ['type', 'applicationLimits', `${LEAVE_POLICY_HREF}?openType=${ID}&openStep=applicationLimits#type-${ID}`],
    ['type', 'cycle', `${LEAVE_POLICY_HREF}?openType=${ID}&openStep=cycle#type-${ID}`],
    ['policy', 'eligibility', `${LEAVE_TYPE_HREF}?openType=${ID}&openStep=eligibility#type-${ID}`],
    ['policy', 'approvers', `${LEAVE_TYPE_HREF}?openType=${ID}&openStep=approvers#type-${ID}`],
    ['policy', 'identity', `${LEAVE_TYPE_HREF}?openType=${ID}&openStep=identity#type-${ID}`],
  ] as const)('%s tab, ?openStep=%s', (view, step, href) => {
    expect(leaveWorkspaceMovedHref(view, ID, step)).toBe(href);
  });

  it('nothing moves for a step this tab draws, Payroll Impact, an unknown step or a bad id', () => {
    expect(leaveWorkspaceMovedHref('type', ID, 'identity')).toBeNull();
    expect(leaveWorkspaceMovedHref('policy', ID, 'carry')).toBeNull();
    expect(leaveWorkspaceMovedHref('type', ID, 'payroll')).toBeNull();
    expect(leaveWorkspaceMovedHref('payroll', ID, 'identity')).toBe(`${LEAVE_TYPE_HREF}?openType=${ID}&openStep=identity#type-${ID}`);
    expect(leaveWorkspaceMovedHref('type', ID, 'general')).toBeNull();
    expect(leaveWorkspaceMovedHref('type', ID, null)).toBeNull();
    expect(leaveWorkspaceMovedHref('type', null, 'application')).toBeNull();
    expect(leaveWorkspaceMovedHref('type', '../../x', 'application')).toBeNull();
    expect(leaveWorkspaceMovedHref('type', 'javascript:alert(1)', 'application')).toBeNull();
  });
});

describe('69d66f90 · permissions unchanged', () => {
  it('the same routes sit under the one leaveConfig screen', () => {
    const owners = SCREENS.filter((s) => [LEAVE_TYPE_HREF, LEAVE_POLICY_HREF, LEAVE_ASSIGNMENT_HREF].some((r) => s.routes.includes(r)));
    expect(owners.map((s) => s.screenKey)).toEqual(['leaveConfig']);
    expect(owners[0].routes).toEqual(expect.arrayContaining([LEAVE_TYPE_HREF, LEAVE_POLICY_HREF, LEAVE_ASSIGNMENT_HREF]));
  });

  it('the workspace page checks requireAdmin before the redirect and before any read', () => {
    const page = read('app/admin/leave-config/types/page.tsx');
    const guard = page.indexOf('const s = await requireAdmin();');
    expect(guard).toBeGreaterThan(-1);
    expect(guard).toBeLessThan(page.indexOf('leaveWorkspaceMovedHref(view, sp.openType, sp.openStep)'));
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
