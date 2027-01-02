/** Board 9fc1a7ab (Stage 1) — Leave Configuration's tabs (four since d5444f97), without a database: the tab map and its permission,
 * which workspace tab draws which step, the leave type kept across tabs, the checks behind activation, and where each
 * save returns. The database half (budgets, the look-up against the engine, duplicate, activation, redirects) is
 * test/leave-configuration-9fc1a7ab.test.ts. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LEAVE_CONFIG_MAP } from '../components/leave-config-map';
import { storedDurationsFor } from '../lib/leave-durations';
import { SCREENS } from '../lib/permissions';
import {
  LEAVE_APPLICATION_RULES_HREF,
  LEAVE_ASSIGNMENT_HREF,
  LEAVE_CONFIGURATION_RAIL_COOKIE,
  LEAVE_POLICY_HREF,
  LEAVE_WORKSPACE_STEPS,
  editEntitlementTableHref,
  isLeaveConfigurationPath,
  leaveAssignmentForwardHref,
  leaveConfigTabHref,
  leaveTypeDuplicateHref,
  leaveTypeForwardHref,
  leaveWorkspaceStepIn,
  selectedLeaveTypeFrom,
} from '../lib/leave-configuration-tabs';
import {
  leaveApplicationStepCompleted,
  leavePolicyBlockingFindings,
  leavePolicyFindings,
  leavePolicyMayActivate,
  leavePolicyStepCompleted,
  LeavePolicyActivationError,
  type LeavePolicyRuleFacts,
} from '../core/leave-policy-review';

const read = (p: string) => readFileSync(p, 'utf8');
const ID = '0b6c3a52-4d1e-4a39-9e51-7f1c2d3e4f50';

describe('9fc1a7ab · the Leave Configuration tab row', () => {
  // ef42c78b — four steps: Employee Assignment is part of Entitlement Table, and its address is a redirect, which is no
  // screen and so in no permission.
  // 565e61c4 — the application rules are a step of their own, another view of the types page (no new route, so the same
  // leaveConfig permission and guard).
  // d5444f97 — Payroll Impact, the last step, is gone: its pay items are on Leave Policy.
  it('is four steps in the approved order, under the one leaveConfig permission', () => {
    const group = LEAVE_CONFIG_MAP.find((g) => g.id === 'entitlements')!;
    expect(group.navKey).toBe('leaveEntitlements');
    expect(group.items.map((i) => [i.id, i.href])).toEqual([
      ['leaveTypes', '/admin/leave-config/types'],
      ['leavePolicy', LEAVE_POLICY_HREF],
      ['leaveApplicationRules', LEAVE_APPLICATION_RULES_HREF],
      ['entitlementTables', '/admin/leave-config/entitlement-tables'],
    ]);
    expect(LEAVE_APPLICATION_RULES_HREF).toBe('/admin/leave-config/types?view=application');
    const owners = SCREENS.filter((s) => s.routes.includes(LEAVE_POLICY_HREF) || s.routes.includes(LEAVE_ASSIGNMENT_HREF));
    expect(owners.map((s) => s.screenKey)).toEqual(['leaveConfig']);
    expect(owners[0].routes).toEqual(expect.arrayContaining(['/admin/leave-config/types', LEAVE_POLICY_HREF, '/admin/leave-config/entitlement-tables']));
    expect(owners[0].routes).not.toContain(LEAVE_ASSIGNMENT_HREF);
  });

  it('both pages are guarded by requireAdmin before any read, and the old address reads nothing', () => {
    const tablesPage = read('app/admin/leave-config/entitlement-tables/page.tsx');
    expect(tablesPage.indexOf('await requireAdmin()')).toBeGreaterThan(-1);
    expect(tablesPage.indexOf('await requireAdmin()')).toBeLessThan(tablesPage.indexOf('loadEntitlementTablesData(s'));
    const assignment = read('app/admin/leave-config/assignment/page.tsx');
    expect(assignment).toContain('redirect(leaveAssignmentForwardHref(');
    expect(assignment.match(/^import .*$/gm)).toHaveLength(2);
    // The policy page draws the leave type page, whose first line of work is requireAdmin.
    const types = read('app/admin/leave-config/types/page.tsx');
    expect(read('app/admin/leave-config/policy/page.tsx')).toContain('return LeaveTypesPage(');
    expect(types.indexOf('const s = await requireAdmin();')).toBeGreaterThan(-1);
    // 10581fd1 — it reads the leave type, then what the step needs, and every step comes after the same check.
    for (const read of ['entitlementTableForRuleLineage(s', 'leaveTypeOfAddress(asked)', 'leaveTypeTablesDraw(s', 'leaveTypeSettingsDraw(s']) {
      expect(types.indexOf(read), read).toBeGreaterThan(types.indexOf('const s = await requireAdmin();'));
    }
  });
});

describe('9fc1a7ab · which workspace tab draws which step', () => {
  it('Leave Type keeps the type and who approves it (ea12f4c1 removed who is eligible); Leave Policy the rules; Application Rules what an application must meet (565e61c4)', () => {
    expect(LEAVE_WORKSPACE_STEPS.type).toEqual(['identity', 'approvers']);
    expect(LEAVE_WORKSPACE_STEPS.policy).toEqual(['entitlement']);
    expect(LEAVE_WORKSPACE_STEPS.application).toEqual(['application']);
    expect(Object.keys(LEAVE_WORKSPACE_STEPS), 'd5444f97 — no Payroll Impact').toEqual(['type', 'policy', 'application']);
    // Every section is on exactly one tab.
    const all = Object.values(LEAVE_WORKSPACE_STEPS).flat();
    expect(all).toHaveLength(4);
    expect(new Set(all).size).toBe(4);
  });

  it('a step of the other tab opens that tab\'s first step instead', () => {
    expect(leaveWorkspaceStepIn('policy', 'identity')).toBe('entitlement');
    expect(leaveWorkspaceStepIn('type', 'application')).toBe('identity');
    expect(leaveWorkspaceStepIn('policy', 'application')).toBe('entitlement');
    expect(leaveWorkspaceStepIn('application', 'entitlement')).toBe('application');
    expect(leaveWorkspaceStepIn('policy', 'review')).toBe('entitlement');
    expect(leaveWorkspaceStepIn('type', null)).toBe('identity');
  });

  // 69d66f90 Stage 1 — the Leave Cycle and the rule sections that 0a9934e0 / 5bd47b9c put in Step 1 of the Leave Type
  // tab are edited on Leave Policy now, once; the read-only copies and their "Edit in Step 1" links are gone.
  it('the Leave Cycle has one home, Leave Policy\'s first section, and nothing links to Step 1 any more', () => {
    const tabs = read('app/admin/leave-config/types/leave-type-tabs.tsx');
    const tab3 = tabs.slice(tabs.indexOf("{drawn('entitlement') && ("), tabs.indexOf("{drawn('application') && ("));
    const tab1 = tabs.slice(tabs.indexOf("{drawn('identity') && ("), tabs.indexOf("{drawn('approvers') && ("));
    expect(tab1.length).toBeGreaterThan(1000);
    expect(tab3.length).toBeGreaterThan(1000);
    expect(tab3).toContain('name="yearCycleValue"');
    expect(tab1).not.toContain('name="yearCycleValue"');
    expect(tabs.match(/name="yearCycleValue"/g)).toHaveLength(1);
    expect(tabs).not.toContain('MovedToStepOne');
    expect(tabs).not.toContain('stepOneHref');
    // 10581fd1 — a section the address names is looked for among those of the step on the screen.
    const screen = read('app/admin/leave-config/types/leave-type-screen.tsx');
    expect(screen).toContain('(leaveWorkspaceSectionsFor(shown) as readonly string[]).includes(asks)');
    // So the Leave Policy tab's first section is named for what it holds (4a310717: the page's own name, over its six
    // settings), and its hint no longer sends anyone to Step 1.
    const en = JSON.parse(read('messages/en.json')).admin.leaveConfigTypes;
    expect(en.policyTab.entitlement).toBe('Leave Policy');
    expect(en.policyTabHint.entitlement).toBe('Define how this leave type works.');
    expect(en.policyTabHint.entitlement).not.toContain(en.step1Rules.movedEdit);
  });
});

describe('9fc1a7ab · the leave type is kept when moving between tabs', () => {
  it('reads a well-formed id from the query, then an older link\'s fragment, and nothing else', () => {
    const OTHER = '7c1d2e3f-4a5b-4c6d-8e7f-a32e894eaa02';
    expect(selectedLeaveTypeFrom({ hash: `#type-${ID}` })).toBe(ID);
    expect(selectedLeaveTypeFrom({ search: `?leaveType=${ID}` })).toBe(ID);
    // a32e894e revision 4 — the address the server draws is the query; a fragment beside it does not win.
    expect(selectedLeaveTypeFrom({ search: `?leaveType=${OTHER}`, hash: `#type-${ID}` })).toBe(OTHER);
    expect(selectedLeaveTypeFrom({ hash: '#type-javascript:alert(1)', search: '?leaveType=../../x' })).toBeNull();
    expect(selectedLeaveTypeFrom({})).toBeNull();
  });

  // 10581fd1 — the steps of a leave type are one page, so each is a view of it. The list and every leave type's tables, without one.
  it('carries it to every tab, as the query every tab reads on the server (a32e894e revision 4)', () => {
    expect(leaveConfigTabHref(LEAVE_POLICY_HREF, ID)).toBe(`/admin/leave-config/types?view=policy&leaveType=${ID}`);
    expect(leaveConfigTabHref('/admin/leave-config/entitlement-tables', ID)).toBe(`/admin/leave-config/types?view=tables&leaveType=${ID}`);
    expect(leaveConfigTabHref(LEAVE_APPLICATION_RULES_HREF, ID)).toBe(`/admin/leave-config/types?view=application&leaveType=${ID}`);
    // A message beside it is a value, never a second parameter or a fragment.
    expect(leaveConfigTabHref(LEAVE_POLICY_HREF, ID, { error: 'A & B #1?' })).toBe(`/admin/leave-config/types?view=policy&leaveType=${ID}&error=A+%26+B+%231%3F`);
    expect(leaveConfigTabHref(LEAVE_POLICY_HREF, null)).toBe(LEAVE_POLICY_HREF);
    expect(leaveConfigTabHref('/admin/leave-config/types', null)).toBe('/admin/leave-config/types');
    expect(leaveConfigTabHref('/admin/leave-config/types', 'not-an-id')).toBe('/admin/leave-config/types');
  });

  it('a32e894e revision 4 — an older `#type-<id>` link is moved into the query, and only that', () => {
    const at = (search: string, hash: string) => leaveTypeForwardHref({ pathname: '/admin/leave-config/types', search, hash });
    expect(at('', `#type-${ID}`)).toBe(`/admin/leave-config/types?leaveType=${ID}`);
    expect(at('?view=payroll&toast=Saved', `#type-${ID}`)).toBe(`/admin/leave-config/types?view=payroll&toast=Saved&leaveType=${ID}`);
    expect(at(`?openType=${ID}&openStep=carry`, `#type-${ID}`)).toBe(`/admin/leave-config/types?openType=${ID}&openStep=carry&leaveType=${ID}`);
    // The address already names one, or the fragment names none.
    expect(at(`?leaveType=${ID}`, `#type-${ID}`)).toBeNull();
    for (const hash of ['', '#', '#type-', '#type-../../x', '#type-javascript:alert(1)', '#leave-type-1']) expect(at('', hash), hash).toBeNull();
  });
});

describe('10581fd1 · the pages of Leave Configuration, and the Duplicate address', () => {
  it('names the list and every step of a leave type, and no other page', () => {
    const steps = LEAVE_CONFIG_MAP.find((g) => g.id === 'entitlements')!.items.map((i) => i.href.split('?')[0]);
    for (const path of [...steps, '/admin/leave-config/types', '/admin/leave-config/types/anything']) expect(isLeaveConfigurationPath(path), path).toBe(true);
    const others = LEAVE_CONFIG_MAP.filter((g) => g.id !== 'entitlements').flatMap((g) => g.items.map((i) => i.href.split('?')[0]!));
    expect(others.length, 'non-vacuous').toBeGreaterThan(3);
    for (const path of [...others, '/', '/leave', '/admin/leave', '/admin/leave-config', '/admin/leave-config/types-of-something', '/admin/leave-config/policyholders', null, undefined]) {
      expect(isLeaveConfigurationPath(path), String(path)).toBe(false);
    }
  });

  it('remembers the menu in a cookie of its own', () => {
    expect(LEAVE_CONFIGURATION_RAIL_COOKIE).not.toBe('rail_collapsed');
    // The server reads the same cookie the button writes, and only `0` (widened) opens the menu there.
    expect(read('app/layout.tsx')).toContain("cookieStore.get(LEAVE_CONFIGURATION_RAIL_COOKIE)?.value !== '0'");
    expect(read('app/layout.tsx')).toContain("cookieStore.get('rail_collapsed')?.value === '1'");
  });

  it('an older Duplicate link opens the list, and its fragment does not send it on to the leave type', () => {
    expect(leaveTypeDuplicateHref(ID)).toBe(`/admin/leave-config/types?duplicate=${ID}`);
    expect(leaveTypeForwardHref({ pathname: '/admin/leave-config/types', search: `?duplicate=${ID}`, hash: `#type-${ID}` })).toBeNull();
    // A malformed one asks for nothing, so the fragment is what the link means.
    expect(leaveTypeForwardHref({ pathname: '/admin/leave-config/types', search: '?duplicate=x', hash: `#type-${ID}` })).toContain(`leaveType=${ID}`);
  });
});

describe('ef42c78b · an Employee Assignment address opens Entitlement Table with its question', () => {
  const EMP = '7c1d2e3f-4a5b-4c6d-8e7f-a32e894eaa02';
  const TYPE = '5a0b1c2d-3e4f-4a5b-8c6d-ef42c78baa03';
  /** Every leave type's tables, and (10581fd1) one leave type's step. */
  const TABLES = '/admin/leave-config/entitlement-tables';
  const STEP = '/admin/leave-config/types?view=tables';

  it('keeps `explainEmployment` and `explainAsOf`, with or without a leave type', () => {
    expect(leaveAssignmentForwardHref({ explainEmployment: EMP, explainAsOf: '2026-02-28' })).toBe(`${TABLES}?employee=${EMP}&asOf=2026-02-28`);
    expect(leaveAssignmentForwardHref({ explainEmployment: EMP })).toBe(`${TABLES}?employee=${EMP}`);
    expect(leaveAssignmentForwardHref({ explainEmployment: EMP, explainAsOf: '2026-02-28', explainLeaveType: ID })).toBe(
      `${STEP}&leaveType=${ID}&employee=${EMP}&asOf=2026-02-28`,
    );
    expect(leaveAssignmentForwardHref({ leaveType: ID, explainEmployment: EMP, explainAsOf: '2026-02-28', explainQ: 'Fictional' })).toBe(
      `${STEP}&leaveType=${ID}&employee=${EMP}&q=Fictional&asOf=2026-02-28`,
    );
  });

  it('the leave type explained wins over the tab it was asked on', () => {
    expect(leaveAssignmentForwardHref({ leaveType: ID, explainLeaveType: TYPE, explainEmployment: EMP })).toBe(`${STEP}&leaveType=${TYPE}&employee=${EMP}`);
  });

  it('a search opens the coverage list of its leave type, or the look-up across leave types', () => {
    expect(leaveAssignmentForwardHref({ leaveType: ID, explainQ: ' Fictional & Co ' })).toBe(`${STEP}&leaveType=${ID}&coverage=1&q=Fictional+%26+Co`);
    expect(leaveAssignmentForwardHref({ explainQ: 'Fictional', explainAsOf: '2026-02-28' })).toBe(`${TABLES}?lookup=1&q=Fictional&asOf=2026-02-28`);
  });

  it('a leave type, a refusal or nothing opens the tables; a value that is no id is dropped; a bad date is passed on to be reported', () => {
    expect(leaveAssignmentForwardHref({ leaveType: ID })).toBe(`${STEP}&leaveType=${ID}`);
    expect(leaveAssignmentForwardHref({ leaveType: ID, error: 'Refused' })).toBe(`${STEP}&leaveType=${ID}&error=Refused`);
    expect(leaveAssignmentForwardHref({})).toBe(TABLES);
    expect(leaveAssignmentForwardHref({ leaveType: '//elsewhere.example', explainEmployment: '../../x' })).toBe(TABLES);
    expect(leaveAssignmentForwardHref({ explainEmployment: EMP, explainAsOf: '2026-13-45' })).toBe(`${TABLES}?employee=${EMP}&asOf=2026-13-45`);
  });

  it('goes one way: the address it gives is never one that is sent on again', () => {
    for (const p of [{}, { leaveType: ID }, { explainQ: 'x' }, { leaveType: ID, explainQ: 'x' }, { explainEmployment: EMP, explainAsOf: '2026-02-28', explainLeaveType: ID, error: 'e' }]) {
      const to = new URL(leaveAssignmentForwardHref(p), 'http://app.test');
      expect(to.pathname + (to.searchParams.has('view') ? `?view=${to.searchParams.get('view')}` : '')).toBe(to.searchParams.has('leaveType') ? STEP : TABLES);
      expect([...to.searchParams.keys()].filter((k) => k.startsWith('explain'))).toEqual([]);
    }
    // The page of every leave type's tables sends an address on for an `explain…` name, to the same place, and (10581fd1) one that names a
    // leave type to that leave type's step, in the browser, so its `#part` arrives. For a No Balance leave type (ea12f4c1), which has no
    // such step, the leave type's page opens Basic Information. 45febbb2: a table is edited in the drawer of its leave type's step, so an
    // address that names a table without its leave type goes there too, and that address names both.
    const page = read('app/admin/leave-config/entitlement-tables/page.tsx');
    expect(page.match(/redirect\(/g)).toHaveLength(2);
    expect(page).toContain('if (edited) redirect(editEntitlementTableHref(edited.leaveTypeId, edited.lineageId));');
    const edit = new URL(editEntitlementTableHref(ID, EMP), 'http://app.test');
    expect([edit.pathname, Object.fromEntries(edit.searchParams), edit.hash]).toEqual(['/admin/leave-config/types', { view: 'tables', leaveType: ID, editTemplate: EMP }, '']);
    expect(page).toContain('redirect(leaveAssignmentForwardHref(sp0));');
    expect(page).toContain('const moved = leaveTypeStepMovedHref(LEAVE_TABLES_HREF, sp0);');
    expect(page).toContain('<ForwardAddress to={moved} />');
    expect(read('app/admin/leave-config/types/page.tsx')).toContain("if (view === 'tables' && type.noBalance) redirect(leaveTypeScreenHref(type.id, 'type', { error: sp.error }));");
    expect(page).not.toContain('LEAVE_ASSIGNMENT_HREF');
  });
});

const facts = (over: Partial<LeavePolicyRuleFacts> = {}): LeavePolicyRuleFacts => ({
  role: null,
  code: 'FICT_LEAVE',
  accrualMethod: 'grant_on_hire_prorated',
  earningChangedAt: null,
  followReplacementCredit: false,
  balanceSourceTypeId: null,
  yearCycleOverride: 'c2c',
  eventDaysPerEvent: null,
  accrualUnconfigured: null,
  roundingMethod: null,
  roundingBands: null,
  entitlementRoundingMethod: null,
  entitlementRoundingBands: null,
  allowNegativeBalance: false,
  maxNegativeBalance: null,
  minDaysPerApplication: null,
  maxConsecutiveDays: null,
  maxDaysPerLeaveYear: null,
  durations: ['full_day'],
  ...over,
});
const tables = { tablesInForce: 1, uncoveredEmployees: 0, employeesInTwoTables: 0 };

describe('9fc1a7ab · the checks behind activation and the step states', () => {
  it('a complete policy has no finding and may be activated', () => {
    const f = leavePolicyFindings(facts(), tables);
    expect(f).toEqual([]);
    expect(leavePolicyMayActivate(f)).toBe(true);
  });

  it('blocks only on rules the engine cannot act on: an event cycle with no days, an invalid custom rounding table', () => {
    expect(leavePolicyBlockingFindings(facts({ yearCycleOverride: 'event' })).map((x) => x.code)).toEqual(['eventDaysMissing']);
    expect(leavePolicyBlockingFindings(facts({ yearCycleOverride: 'event', eventDaysPerEvent: 3 }))).toEqual([]);
    const broken = [{ upTo: 'x' }];
    expect(leavePolicyBlockingFindings(facts({ roundingMethod: 'custom', roundingBands: broken })).map((x) => x.code)).toEqual(['roundingInvalid']);
    expect(
      leavePolicyBlockingFindings(facts({ entitlementRoundingMethod: 'custom', entitlementRoundingBands: broken })).map((x) => x.code),
    ).toEqual(['entitlementRoundingInvalid']);
  });

  it('blocks an earned method that is not in use: nobody would get a day', () => {
    expect(leavePolicyBlockingFindings(facts({ accrualMethod: 'earned_monthly' })).map((x) => x.code)).toEqual(['earnedMethodNotAnnual']);
    expect(leavePolicyBlockingFindings(facts({ accrualMethod: 'earned_yearly_end', code: 'ANNUAL_COPY' })).map((x) => x.code)).toEqual([
      'earnedMethodNotAnnual',
    ]);
    // 54667f1a — one that HR chose for the type is in use, except where the days are not earned over a year.
    const earningChangedAt = new Date('2026-01-05T00:00:00Z');
    expect(leavePolicyBlockingFindings(facts({ accrualMethod: 'earned_monthly', earningChangedAt }))).toEqual([]);
    expect(leavePolicyBlockingFindings(facts({ accrualMethod: 'earned_monthly', earningChangedAt, balanceSourceTypeId: 'other' })).map((x) => x.code)).toEqual(['earnedMethodNotAnnual']);
    // The Annual Leave itself (by role, or the seeded code with no role) always uses the method it stores.
    expect(leavePolicyBlockingFindings(facts({ accrualMethod: 'earned_monthly', role: 'annual' }))).toEqual([]);
    expect(leavePolicyBlockingFindings(facts({ accrualMethod: 'earned_daily', code: 'ANNUAL' }))).toEqual([]);
    expect(leavePolicyBlockingFindings(facts({ accrualMethod: 'earned_monthly', role: 'sick', code: 'ANNUAL' })).map((x) => x.code)).toEqual([
      'earnedMethodNotAnnual',
    ]);
  });

  it('warns, without blocking, on what works today: the company cycle, no earning method, no table, gaps and overlaps', () => {
    // A seeded leave type has no cycle of its own and unpaid leave has no table: both are real, working set-ups.
    const f = leavePolicyFindings(
      facts({ yearCycleOverride: null, accrualUnconfigured: new Date(), allowNegativeBalance: true }),
      { tablesInForce: 0, uncoveredEmployees: 4, employeesInTwoTables: 2 },
    );
    expect(f.map((x) => [x.code, x.severity, x.count ?? null])).toEqual([
      ['cycleNotChosen', 'warning', null],
      ['earningNotChosen', 'warning', null],
      ['noTableInForce', 'warning', null],
      ['employeesUncovered', 'warning', 4],
      ['employeesInTwoTables', 'warning', 2],
      ['negativeWithoutLimit', 'warning', null],
    ]);
    expect(leavePolicyMayActivate(f)).toBe(true);
    // An event cycle grants per event, so no table is not a finding there.
    expect(leavePolicyFindings(facts({ yearCycleOverride: 'event', eventDaysPerEvent: 2 }), { ...tables, tablesInForce: 0 })).toEqual([]);
  });

  // 565e61c4 (D3) — only the blocking checks are said to HR now, by the status control; the warnings had one screen, the
  // removed Review & Activate page.
  it('every blocking finding has its words in all six catalogues, and the removed page left none', () => {
    const codes = ['eventDaysMissing', 'roundingInvalid', 'entitlementRoundingInvalid', 'earnedMethodNotAnnual', 'minDaysAboveMaxConsecutive'];
    for (const loc of ['en', 'ms', 'ta', 'th', 'vi', 'zh']) {
      const m = JSON.parse(read(`messages/${loc}.json`));
      expect([m.admin.leaveConfigMap.item.leavePayrollImpact, m.admin.leaveConfigMap.stepDescription.leavePayrollImpact], `${loc}: d5444f97, no Payroll Impact`).toEqual([undefined, undefined]);
      expect(Object.keys(m.admin.leaveConfigTypes.review.checkText).sort(), loc).toEqual([...codes].sort());
      for (const c of codes) expect(m.admin.leaveConfigTypes.review.checkText[c].trim(), `${loc} ${c}`).toBeTruthy();
      expect(m.admin.leaveConfigTypes.review.title, loc).toBeUndefined();
      expect(m.admin.leaveConfigTypes.policyTab.review, loc).toBeUndefined();
      expect(m.admin.leaveConfigMap.reviewActivate, loc).toBeUndefined();
      for (const k of ['leaveTypes', 'leavePolicy', 'leaveApplicationRules', 'entitlementTables']) {
        expect(typeof m.admin.leaveConfigMap.item[k], `${loc} ${k}`).toBe('string');
        expect(typeof m.admin.leaveConfigMap.stepDescription[k], `${loc} step ${k}`).toBe('string');
      }
      expect(typeof m.admin.entitlementCoverage.lookUp, loc).toBe('string');
      expect(m.admin.entitlementCoverage.invalidAsOf, loc).toContain('{value}');
      expect(typeof m.admin.leaveConfigTypes.duplicate.sharedBalance, loc).toBe('string');
      expect(typeof m.admin.leaveConfigTypes.duplicate.earnedNotCopied, loc).toBe('string');
    }
  });

  it('the activation guard reads the minimum and the maximums from the same leave type row', () => {
    const admin = read('core/admin.ts');
    const fn = admin.slice(admin.indexOf('export function archiveLeaveType('), admin.indexOf('\nexport ', admin.indexOf('export function archiveLeaveType(') + 10));
    expect(fn.length).toBeGreaterThan(500);
    for (const col of ['minDaysPerApplication: leaveType.minDaysPerApplication', 'maxConsecutiveDays: leaveType.maxConsecutiveDays',
      'maxDaysPerLeaveYear: leaveType.maxDaysPerLeaveYear', 'durations: leaveType.durations'])
      expect(fn, col).toContain(col);
  });

  it('the activation guard sits in the archive/restore service, on the restore path only', () => {
    const admin = read('core/admin.ts');
    const fn = admin.slice(admin.indexOf('export function archiveLeaveType('), admin.indexOf('\nexport ', admin.indexOf('export function archiveLeaveType(') + 10));
    expect(fn.length).toBeGreaterThan(500);
    expect(fn).toContain('if (!p.archived) {');
    expect(fn).toContain('if (blocking.length > 0) throw new LeavePolicyActivationError(blocking);');
  });
});

describe('565e61c4 · each of the two tabs is Completed by its own checks', () => {
  const short = { minDaysPerApplication: 3, maxConsecutiveDays: 2 };

  it('nothing blocking: both are completed', () => {
    expect([leavePolicyStepCompleted(facts()), leaveApplicationStepCompleted(facts())]).toEqual([true, true]);
  });

  it('a minimum above the maximum consecutive days is Application Rules\' alone', () => {
    expect([leavePolicyStepCompleted(facts(short)), leaveApplicationStepCompleted(facts(short))]).toEqual([true, false]);
    // It still stops activation: the check itself did not change.
    expect(leavePolicyBlockingFindings(facts(short)).map((x) => x.code)).toEqual(['minDaysAboveMaxConsecutive']);
  });

  it.each([
    ['an event cycle with no days', { yearCycleOverride: 'event' as const }],
    ['an invalid custom rounding table', { roundingMethod: 'custom' as const, roundingBands: [{ upTo: 'x' }] }],
    ['an earned method on a type that is not Annual Leave', { accrualMethod: 'earned_monthly' as const }],
  ])('%s is Leave Policy\'s alone', (_, over) => {
    expect([leavePolicyStepCompleted(facts(over)), leaveApplicationStepCompleted(facts(over))]).toEqual([false, true]);
    expect([leavePolicyStepCompleted(facts({ ...over, ...short })), leaveApplicationStepCompleted(facts({ ...over, ...short }))]).toEqual([false, false]);
  });

  it('a warning leaves both completed, as before', () => {
    const f = facts({ minDaysPerApplication: 3, maxDaysPerLeaveYear: 2, allowNegativeBalance: true });
    expect([leavePolicyStepCompleted(f), leaveApplicationStepCompleted(f)]).toEqual([true, true]);
  });
});

describe('9fc1a7ab · saves return to the tab they were made on', () => {
  // 4a310717 — the tables left Leave Policy: a page that was open before still posts `embeddedReturnView=policy`, and its save
  // is answered on the same leave type's Entitlement Table step, where they are.
  it('the table actions return to the leave type\'s Entitlement Table step, from an older Leave Policy page too', () => {
    const actions = read('app/admin/leave/entitlements/templates/actions.ts');
    expect(actions).toContain("fd.get('embeddedReturnView') === 'policy'");
    // ef42c78b — a form opened on Employee Assignment before it went still returns to the same leave type's tables.
    expect(actions).toContain("idIn(fd, 'assignmentLeaveTypeId')");
    expect(actions).toContain("idIn(fd, 'setupLeaveTypeId') || idIn(fd, 'assignmentLeaveTypeId') || policyReturnFor(fd)");
    expect(read('app/admin/leave-config/types/page.tsx')).not.toContain('embeddedReturnView');
  });

  it('the new command redirects without revalidating (frame-redraw rule)', () => {
    const src = read('app/admin/actions.ts');
    const dup = src.slice(src.indexOf('export async function duplicateLeaveTypeAction('), src.indexOf('export async function deleteLeaveTypeAction('));
    expect(dup.length).toBeGreaterThan(200);
    expect(dup).toContain('await requireAdmin()');
    expect(dup).not.toContain('revalidatePath');
  });

  it('Generate Entitlement, accrual and the apply menu read active leave types only (an inactive type is not processed)', () => {
    const leave = read('core/leave.ts');
    for (const fn of ['export async function openLeaveYear(', 'export async function accrueEarnedLeave(']) {
      const at = leave.indexOf(fn);
      const body = leave.slice(at, leave.indexOf('\nexport ', at + 10));
      expect(body.length, fn).toBeGreaterThan(1000);
      expect(body, fn).toContain('isNull(leaveType.archivedAt)');
    }
    const readSrc = read('core/read.ts');
    const menu = readSrc.slice(readSrc.indexOf('export function listEligibleLeaveTypesFor('), readSrc.indexOf('/** listEligibleLeaveTypesFor'));
    expect(menu).toContain('.where(isNull(leaveType.archivedAt))');
  });
});

describe('9fc1a7ab follow-up · the checks and the Minimum days per application (0a9934e0)', () => {
  const codes = (f: ReturnType<typeof leavePolicyFindings>) => f.map((x) => [x.code, x.severity, x.step]);

  it('no minimum (null) adds no finding, whatever the maximums and durations', () => {
    expect(
      leavePolicyFindings(facts({ maxConsecutiveDays: 0.5, maxDaysPerLeaveYear: 0.5, durations: ['full_day', 'half_day_am', 'half_day_pm'] }), tables),
    ).toEqual([]);
  });

  it('blocks a Maximum consecutive leave below the minimum, the refusal updateLeaveType makes on save', () => {
    const f = leavePolicyFindings(facts({ minDaysPerApplication: 3, maxConsecutiveDays: 2 }), tables);
    expect(codes(f)).toEqual([['minDaysAboveMaxConsecutive', 'blocking', 'applicationLimits']]);
    expect(leavePolicyMayActivate(f)).toBe(false);
    expect(leavePolicyBlockingFindings(facts({ minDaysPerApplication: 3, maxConsecutiveDays: 2 })).map((x) => x.code)).toEqual([
      'minDaysAboveMaxConsecutive',
    ]);
    // Equal is allowed by the save, so it is allowed here; an unlimited maximum never conflicts.
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 3, maxConsecutiveDays: 3 }), tables)).toEqual([]);
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 3, maxConsecutiveDays: null }), tables)).toEqual([]);
    expect(leavePolicyFindings(facts({ minDaysPerApplication: null, maxConsecutiveDays: 2 }), tables)).toEqual([]);
    // The save compares the two figures with no Emergency exemption, so the check has none either.
    expect(leavePolicyBlockingFindings(facts({ code: 'EMERGENCY', minDaysPerApplication: 3, maxConsecutiveDays: 2 })).map((x) => x.code)).toEqual([
      'minDaysAboveMaxConsecutive',
    ]);
    // The activation error names it in the service's own save wording.
    expect(new LeavePolicyActivationError(leavePolicyBlockingFindings(facts({ minDaysPerApplication: 3, maxConsecutiveDays: 2 }))).message).toContain(
      '“Maximum consecutive leave” cannot be less than “Minimum days per application”',
    );
  });

  it('warns when the leave-year application limit is below the minimum: every application is refused by one or the other', () => {
    const f = leavePolicyFindings(facts({ minDaysPerApplication: 3, maxDaysPerLeaveYear: 2 }), tables);
    expect(codes(f)).toEqual([['minDaysAboveYearLimit', 'warning', 'applicationLimits']]);
    expect(leavePolicyMayActivate(f)).toBe(true);
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 3, maxDaysPerLeaveYear: 3 }), tables)).toEqual([]);
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 3, maxDaysPerLeaveYear: null }), tables)).toEqual([]);
    // Emergency Leave is exempt from the minimum (assertMinDaysPerApplication), so nothing follows from it there.
    expect(leavePolicyFindings(facts({ code: 'EMERGENCY', minDaysPerApplication: 3, maxDaysPerLeaveYear: 2 }), tables)).toEqual([]);
    expect(leavePolicyFindings(facts({ role: 'emergency', code: 'FICT_EL', minDaysPerApplication: 3, maxDaysPerLeaveYear: 2 }), tables)).toEqual([]);
  });

  // 54667f1a — the minimum decides the durations, so this warning and the next stand only on a leave type that kept durations
  // its minimum does not stand for (lib/leave-durations.ts): the fixtures below are such rows.
  it('warns when half days are allowed and the minimum is above half a day', () => {
    for (const d of ['half_day_am', 'half_day_pm']) {
      const f = leavePolicyFindings(facts({ minDaysPerApplication: 1, durations: ['full_day', d] }), tables);
      expect(codes(f), d).toEqual([['minDaysRefusesHalfDay', 'warning', 'applicationLimits']]);
    }
    // A minimum of exactly half a day admits a half-day application; full days only, or no durations, has none to refuse.
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 0.5, durations: ['full_day', 'half_day_am'] }), tables)).toEqual([]);
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 2, durations: ['full_day'] }), tables)).toEqual([]);
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 2, durations: null }), tables)).toEqual([]);
    expect(leavePolicyFindings(facts({ code: 'EMERGENCY', minDaysPerApplication: 2, durations: ['half_day_am'] }), tables)).toEqual([]);
  });

  it('warns when hourly applications are allowed and the minimum is above one day (8 hours)', () => {
    const f = leavePolicyFindings(facts({ minDaysPerApplication: 1.5, durations: ['full_day', 'hourly'] }), tables);
    expect(codes(f)).toEqual([['minDaysRefusesHourly', 'warning', 'applicationLimits']]);
    // Up to one day, the minimum is only a lower bound on the hours (0.5 day = 4 hours): no finding.
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 1, durations: ['full_day', 'hourly'] }), tables)).toEqual([]);
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 0.5, durations: ['hourly'] }), tables)).toEqual([]);
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 2, durations: ['full_day'] }), tables)).toEqual([]);
    expect(leavePolicyFindings(facts({ code: 'EMERGENCY', minDaysPerApplication: 2, durations: ['hourly'] }), tables)).toEqual([]);
  });

  it('warns when an Event / Lifetime Quota type gives fewer days per event than the minimum and nothing splits a short quota', () => {
    const event = { ...tables, tablesInForce: 0 };
    const ev = (over: Partial<LeavePolicyRuleFacts>) => leavePolicyFindings(facts({ yearCycleOverride: 'event', eventDaysPerEvent: 2, minDaysPerApplication: 3, ...over }), event);
    const f = ev({});
    expect(codes(f)).toEqual([['minDaysAboveEventDays', 'warning', 'cycle']]);
    expect(leavePolicyMayActivate(f)).toBe(true);
    // The quota is a ceiling a negative balance never passes (assertEventQuotaCovers), and a block rule refuses.
    expect(codes(ev({ allowNegativeBalance: true, maxNegativeBalance: 5 }))).toEqual([['minDaysAboveEventDays', 'warning', 'cycle']]);
    expect(codes(ev({ allowUnpaidLeave: true, overrideRules: [{ trigger: 'insufficient_balance', action: 'block', enabled: true }] }))).toEqual([['minDaysAboveEventDays', 'warning', 'cycle']]);
    // Allow Unpaid Leave, or an enabled Override rule that splits, lets the application through: no finding.
    expect(ev({ allowUnpaidLeave: true })).toEqual([]);
    expect(ev({ overrideRules: [{ trigger: 'insufficient_balance', action: 'split_unpaid', enabled: true }] })).toEqual([]);
    // A disabled rule is not a rule.
    expect(codes(ev({ overrideRules: [{ trigger: 'insufficient_balance', action: 'split_unpaid', enabled: false }] }))).toEqual([['minDaysAboveEventDays', 'warning', 'cycle']]);
    // Equal days, no minimum, or the Emergency Leave: no finding.
    expect(leavePolicyFindings(facts({ yearCycleOverride: 'event', eventDaysPerEvent: 3, minDaysPerApplication: 3 }), event)).toEqual([]);
    expect(leavePolicyFindings(facts({ yearCycleOverride: 'event', eventDaysPerEvent: 2 }), event)).toEqual([]);
    expect(leavePolicyFindings(facts({ code: 'EMERGENCY', yearCycleOverride: 'event', eventDaysPerEvent: 2, minDaysPerApplication: 3 }), event)).toEqual([]);
  });

  it('warns when every table in force gives fewer days a year than the minimum and no negative balance is allowed', () => {
    const f = leavePolicyFindings(facts({ minDaysPerApplication: 5 }), { ...tables, tablesInForce: 2, highestTableDays: 4 });
    expect(codes(f)).toEqual([['minDaysAboveTables', 'warning', 'tables']]);
    expect(leavePolicyMayActivate(f)).toBe(true);
    // One band reaching the minimum, a negative balance allowed, no table in force, or the figure unknown: no finding.
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 5 }), { ...tables, highestTableDays: 5 })).toEqual([]);
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 5, allowNegativeBalance: true, maxNegativeBalance: 3 }), { ...tables, highestTableDays: 4 })).toEqual([]);
    // Allow Unpaid Leave, a splitting Override rule, or a borrowed balance (another type's tables): no finding.
    const short = { ...tables, highestTableDays: 4 };
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 5, allowUnpaidLeave: true }), short)).toEqual([]);
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 5, overrideRules: [{ trigger: 'insufficient_balance', action: 'split_unpaid', enabled: true }] }), short)).toEqual([]);
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 5, balanceSourceTypeId: '00000000-0000-4000-8000-000000000001' }), short)).toEqual([]);
    // An enabled block rule is tried before the negative balance, so it still refuses.
    expect(codes(leavePolicyFindings(facts({ minDaysPerApplication: 5, allowNegativeBalance: true, maxNegativeBalance: 3, overrideRules: [{ trigger: 'insufficient_balance', action: 'block', enabled: true }] }), short)))
      .toEqual([['minDaysAboveTables', 'warning', 'tables']]);
    expect(codes(leavePolicyFindings(facts({ minDaysPerApplication: 5 }), { ...tables, tablesInForce: 0, highestTableDays: null }))).toEqual([['noTableInForce', 'warning', 'tables']]);
    expect(leavePolicyFindings(facts({ minDaysPerApplication: 5 }), tables)).toEqual([]);
    expect(leavePolicyFindings(facts({ code: 'EMERGENCY', minDaysPerApplication: 5 }), { ...tables, highestTableDays: 4 })).toEqual([]);
  });

  it('54667f1a · and says neither once the minimum decides: no saved minimum refuses a duration it offers', () => {
    for (const minimum of [null, 0.5, 1, 1.5, 3]) {
      const f = leavePolicyFindings(facts({ minDaysPerApplication: minimum, durations: storedDurationsFor(minimum) }), tables);
      expect(codes(f), String(minimum)).toEqual([]);
    }
  });

  it('Application Rules edits the minimum, in Application Limits, before the maximum consecutive leave', () => {
    const tabs = read('app/admin/leave-config/types/leave-type-tabs.tsx');
    const application = tabs.slice(tabs.indexOf("{drawn('application') && ("), tabs.indexOf('</TabWorkspace>', tabs.indexOf("{drawn('application') && (")));
    expect(application.length).toBeGreaterThan(1000);
    expect(application.match(/<ApplicationLimitsForm\b/g)).toHaveLength(1);
    // 54667f1a — the three limits are one form, in a file of its own.
    const limits = read('app/admin/leave-config/types/application-limits.tsx');
    const minDays = limits.indexOf('name="minDaysPerApplication"');
    expect(minDays).toBeGreaterThan(0);
    expect(limits.indexOf('name="maxConsecutiveDays"')).toBeGreaterThan(minDays);
    expect(limits.indexOf('name="maxDaysPerLeaveYear"')).toBeGreaterThan(limits.indexOf('name="maxConsecutiveDays"'));
    expect(tabs).not.toContain('moved-min-days');
  });

  it('lists the blocking finding first, then the warnings', () => {
    const f = leavePolicyFindings(
      facts({ minDaysPerApplication: 3, maxConsecutiveDays: 2, maxDaysPerLeaveYear: 1, durations: ['half_day_pm'], allowNegativeBalance: true }),
      tables,
    );
    expect(f.map((x) => x.code)).toEqual(['minDaysAboveMaxConsecutive', 'negativeWithoutLimit', 'minDaysAboveYearLimit', 'minDaysRefusesHalfDay']);
  });
});
