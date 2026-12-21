/** Board 9fc1a7ab (Stage 1) — Leave Configuration's four tabs, without a database: the tab map and its permission,
 * which workspace tab draws which step, the leave type kept across tabs, Review & Activate's checks, and where each
 * save returns. The database half (budgets, the look-up against the engine, duplicate, activation, redirects) is
 * test/leave-configuration-9fc1a7ab.test.ts. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LEAVE_CONFIG_MAP } from '../components/leave-config-map';
import { SCREENS } from '../lib/permissions';
import {
  LEAVE_ASSIGNMENT_HREF,
  LEAVE_PAYROLL_IMPACT_HREF,
  LEAVE_POLICY_HREF,
  LEAVE_WORKSPACE_STEPS,
  leaveConfigTabHref,
  leaveWorkspaceStacked,
  leaveTypeStepHref,
  leaveWorkspaceStepIn,
  selectedLeaveTypeFrom,
} from '../lib/leave-configuration-tabs';
import {
  duplicateDropsEarnedMethod,
  leavePolicyBlockingFindings,
  leavePolicyFindings,
  leavePolicyMayActivate,
  LeavePolicyActivationError,
  type LeavePolicyRuleFacts,
} from '../core/leave-policy-review';

const read = (p: string) => readFileSync(p, 'utf8');
const ID = '0b6c3a52-4d1e-4a39-9e51-7f1c2d3e4f50';

describe('9fc1a7ab · the Leave Configuration tab row', () => {
  // a32e894e Stage 1 — a fifth tab, Payroll Impact, after Employee Assignment: the types page's payroll view (no new
  // route, so the same leaveConfig permission and guard).
  it('is five tabs in the approved order, under the one leaveConfig permission', () => {
    const group = LEAVE_CONFIG_MAP.find((g) => g.id === 'entitlements')!;
    expect(group.navKey).toBe('leaveEntitlements');
    expect(group.items.map((i) => [i.id, i.href])).toEqual([
      ['leaveTypes', '/admin/leave-config/types'],
      ['leavePolicy', LEAVE_POLICY_HREF],
      ['entitlementTables', '/admin/leave-config/entitlement-tables'],
      ['employeeAssignment', LEAVE_ASSIGNMENT_HREF],
      ['leavePayrollImpact', LEAVE_PAYROLL_IMPACT_HREF],
    ]);
    expect(LEAVE_PAYROLL_IMPACT_HREF).toBe('/admin/leave-config/types?view=payroll');
    const owners = SCREENS.filter((s) => s.routes.includes(LEAVE_POLICY_HREF) || s.routes.includes(LEAVE_ASSIGNMENT_HREF));
    expect(owners.map((s) => s.screenKey)).toEqual(['leaveConfig']);
    expect(owners[0].routes).toEqual(expect.arrayContaining(['/admin/leave-config/types', LEAVE_POLICY_HREF, LEAVE_ASSIGNMENT_HREF]));
  });

  it('both new pages are guarded by requireAdmin before any read', () => {
    const assignment = read('app/admin/leave-config/assignment/page.tsx');
    expect(assignment.indexOf('await requireAdmin()')).toBeGreaterThan(-1);
    expect(assignment.indexOf('await requireAdmin()')).toBeLessThan(assignment.indexOf('loadEntitlementTablesData(s)'));
    // The policy page draws the leave type page, whose first line of work is requireAdmin.
    const types = read('app/admin/leave-config/types/page.tsx');
    expect(read('app/admin/leave-config/policy/page.tsx')).toContain('return LeaveTypesPage(');
    expect(types.indexOf('const s = await requireAdmin();')).toBeGreaterThan(-1);
    expect(types.indexOf('const s = await requireAdmin();')).toBeLessThan(types.indexOf('listLeaveTypes(s'));
  });
});

describe('9fc1a7ab · which workspace tab draws which step', () => {
  it('Leave Type keeps the type, who is eligible and who approves it; Leave Policy the rules and Review & Activate', () => {
    expect(LEAVE_WORKSPACE_STEPS.type).toEqual(['identity', 'eligibility', 'approvers']);
    expect(LEAVE_WORKSPACE_STEPS.policy).toEqual(['entitlement', 'application', 'review']);
    // a32e894e — Payroll Impact draws its one section; Basic Information (type) draws its steps stacked.
    expect(LEAVE_WORKSPACE_STEPS.payroll).toEqual(['payroll']);
    expect(leaveWorkspaceStacked('type')).toBe(true);
    expect(leaveWorkspaceStacked('policy')).toBe(false);
    expect(leaveWorkspaceStacked('payroll')).toBe(false);
    // Every one of the five stored steps is on exactly one tab.
    const all = [...LEAVE_WORKSPACE_STEPS.type, ...LEAVE_WORKSPACE_STEPS.policy].filter((s) => s !== 'review');
    expect(new Set(all).size).toBe(5);
  });

  it('a step of the other tab opens that tab\'s first step instead', () => {
    expect(leaveWorkspaceStepIn('policy', 'identity')).toBe('entitlement');
    expect(leaveWorkspaceStepIn('type', 'application')).toBe('identity');
    expect(leaveWorkspaceStepIn('policy', 'review')).toBe('review');
    expect(leaveWorkspaceStepIn('type', null)).toBe('identity');
  });

  // Merged with 5bd47b9c / 0a9934e0 (batch10c): the Leave Cycle, carry forward and the application limits, timing,
  // duration and fields live in Step 1 (`identity`), which only the Leave Type tab draws. The Leave Policy tab shows
  // them read-only, and its "Edit in Step 1" and Review & Activate's fix links open Step 1 on the Leave Type tab.
  it('the Leave Cycle has one home, Step 1, and the Leave Policy tab links there to edit what moved', () => {
    const tabs = read('app/admin/leave-config/types/leave-type-tabs.tsx');
    const tab3 = tabs.slice(tabs.indexOf("{drawn('entitlement') && ("), tabs.indexOf("{drawn('application') && ("));
    const tab1 = tabs.slice(tabs.indexOf("{drawn('identity') && ("), tabs.indexOf("{drawn('eligibility') && ("));
    expect(tab1.length).toBeGreaterThan(1000);
    expect(tab3.length).toBeGreaterThan(1000);
    expect(tab1).toContain('name="yearCycleValue"');
    expect(tab3).not.toContain('name="yearCycleValue"');
    expect(tabs.match(/name="yearCycleValue"/g)).toHaveLength(1);
    // Every moved setting's read-only line carries the Leave Type tab's address when Step 1 is not drawn here.
    expect(tabs).toContain("const stepOneHref = view && !steps.includes('identity') ? leaveTypeStepHref(id, 'identity') : undefined;");
    const moved = tabs.match(/<MovedToStepOne testId=/g) ?? [];
    expect(moved.length).toBeGreaterThan(0);
    expect(tabs.match(/editHref=\{stepOneHref\}/g) ?? []).toHaveLength(moved.length);
    expect(leaveTypeStepHref(ID, 'identity')).toBe(`/admin/leave-config/types?openType=${ID}&openStep=identity#type-${ID}`);
    // Review & Activate's cycle, carry and application-limit links go to Step 1; the Leave Type tab opens the step the link names.
    const page = read('app/admin/leave-config/types/page.tsx');
    expect(page).toContain("step === 'cycle' || step === 'carry' || step === 'applicationLimits'\n      ? leaveTypeStepHref(id, 'identity')");
    expect(page).toContain('(leaveWorkspaceStepsFor(view) as readonly string[]).includes(sp.openStep)');
    // So the Leave Policy tab's first step is named for what it holds, and its hint points to Step 1 for the rest.
    const en = JSON.parse(read('messages/en.json')).admin.leaveConfigTypes;
    expect(en.policyTab.entitlement).toBe('Earning and balance');
    expect(en.policyTabHint.entitlement).toContain(en.step1Rules.movedEdit);
  });
});

describe('9fc1a7ab · the leave type is kept when moving between tabs', () => {
  it('reads a well-formed id from the fragment, then the query, and nothing else', () => {
    expect(selectedLeaveTypeFrom({ hash: `#type-${ID}` })).toBe(ID);
    expect(selectedLeaveTypeFrom({ search: `?leaveType=${ID}` })).toBe(ID);
    expect(selectedLeaveTypeFrom({ hash: '#type-javascript:alert(1)', search: '?leaveType=../../x' })).toBeNull();
    expect(selectedLeaveTypeFrom({})).toBeNull();
  });

  it('carries it to every tab, as the query Employee Assignment reads on the server', () => {
    expect(leaveConfigTabHref(LEAVE_POLICY_HREF, ID)).toBe(`${LEAVE_POLICY_HREF}#type-${ID}`);
    expect(leaveConfigTabHref(LEAVE_ASSIGNMENT_HREF, ID)).toBe(`${LEAVE_ASSIGNMENT_HREF}?leaveType=${ID}#type-${ID}`);
    expect(leaveConfigTabHref('/admin/leave-config/types', null)).toBe('/admin/leave-config/types');
    expect(leaveConfigTabHref('/admin/leave-config/types', 'not-an-id')).toBe('/admin/leave-config/types');
  });
});

const facts = (over: Partial<LeavePolicyRuleFacts> = {}): LeavePolicyRuleFacts => ({
  role: null,
  code: 'FICT_LEAVE',
  accrualMethod: 'grant_on_hire_prorated',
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

describe('9fc1a7ab · Review & Activate checks', () => {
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

  it('blocks an Earned Accrual method on a type that is not the Annual Leave — the refusal setLeaveTypeRules makes', () => {
    expect(leavePolicyBlockingFindings(facts({ accrualMethod: 'earned_monthly' })).map((x) => x.code)).toEqual(['earnedMethodNotAnnual']);
    expect(leavePolicyBlockingFindings(facts({ accrualMethod: 'earned_yearly_end', code: 'ANNUAL_COPY' })).map((x) => x.code)).toEqual([
      'earnedMethodNotAnnual',
    ]);
    // The Annual Leave itself (by role, or the seeded code with no role) may earn through the year.
    expect(leavePolicyBlockingFindings(facts({ accrualMethod: 'earned_monthly', role: 'annual' }))).toEqual([]);
    expect(leavePolicyBlockingFindings(facts({ accrualMethod: 'earned_daily', code: 'ANNUAL' }))).toEqual([]);
    expect(leavePolicyBlockingFindings(facts({ accrualMethod: 'earned_monthly', role: 'sick', code: 'ANNUAL' })).map((x) => x.code)).toEqual([
      'earnedMethodNotAnnual',
    ]);
    // A copy never carries one over, and the confirmation says so before it is pressed.
    expect(duplicateDropsEarnedMethod('earned_monthly')).toBe(true);
    expect(duplicateDropsEarnedMethod('grant_on_hire_prorated')).toBe(false);
    expect(duplicateDropsEarnedMethod(null)).toBe(false);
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

  it('every finding has its words in all six catalogues', () => {
    const codes = ['eventDaysMissing', 'roundingInvalid', 'entitlementRoundingInvalid', 'earnedMethodNotAnnual', 'cycleNotChosen', 'earningNotChosen',
      'noTableInForce', 'employeesUncovered', 'employeesInTwoTables', 'negativeWithoutLimit',
      'minDaysAboveMaxConsecutive', 'minDaysAboveYearLimit', 'minDaysRefusesHalfDay',
      'minDaysRefusesHourly', 'minDaysAboveEventDays', 'minDaysAboveTables'];
    for (const loc of ['en', 'ms', 'ta', 'th', 'vi', 'zh']) {
      const m = JSON.parse(read(`messages/${loc}.json`));
      for (const c of codes) expect(typeof m.admin.leaveConfigTypes.review.checkText[c], `${loc} ${c}`).toBe('string');
      expect(typeof m.admin.leaveConfigTypes.review.row.minDays, `${loc} row.minDays`).toBe('string');
      for (const k of ['leaveTypes', 'leavePolicy', 'entitlementTables', 'employeeAssignment'])
        expect(typeof m.admin.leaveConfigMap.item[k], `${loc} ${k}`).toBe('string');
      expect(typeof m.admin.leaveAssignment.overviewTitle, loc).toBe('string');
      expect(typeof m.admin.leaveAssignment.invalidAsOf, loc).toBe('string');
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

describe('9fc1a7ab · saves return to the tab they were made on', () => {
  it('the table actions return to Employee Assignment or the Leave Policy step when posted from there', () => {
    const actions = read('app/admin/leave/entitlements/templates/actions.ts');
    expect(actions).toContain("fd.get('assignmentLeaveTypeId')");
    expect(actions).toContain("fd.get('embeddedReturnView') === 'policy'");
    expect(read('app/admin/leave-config/assignment/page.tsx')).toContain('name="assignmentLeaveTypeId"');
    expect(read('app/admin/leave-config/types/page.tsx')).toContain('embeddedReturnView="policy"');
  });

  it('the new command redirects without revalidating (frame-redraw rule), and Make active returns to the policy tab', () => {
    const src = read('app/admin/actions.ts');
    const dup = src.slice(src.indexOf('export async function duplicateLeaveTypeAction('), src.indexOf('export async function deleteLeaveTypeAction('));
    expect(dup.length).toBeGreaterThan(200);
    expect(dup).toContain('await requireAdmin()');
    expect(dup).not.toContain('revalidatePath');
    expect(read('app/admin/leave-config/policy/policy-review.tsx')).toContain('name="returnTo" value="policy"');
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

describe('9fc1a7ab follow-up · Review & Activate and the Minimum days per application (0a9934e0)', () => {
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

  it('warns when half days are allowed and the minimum is above half a day (Step 1\'s own warning)', () => {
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

  it('the page takes the highest yearly days from the tables it already read, and the Leave Policy step shows the minimum', () => {
    const page = read('app/admin/leave-config/types/page.tsx');
    expect(page).toContain('highestTableDays: highestTableDaysFor(lt.id),');
    expect(page).toContain('allowUnpaidLeave: lt.allowUnpaidLeave ?? null,');
    expect(page).toContain('balanceSourceTypeId: lt.balanceSourceTypeId ?? null,');
    expect(page).toContain('overrideRules: lt.overrideRules ?? null,');
    expect(page).toContain('x.serviceBands.map((b) => Number(b.days))');
    const tabs = read('app/admin/leave-config/types/leave-type-tabs.tsx');
    const moved = tabs.indexOf('testId="moved-min-days"');
    expect(moved).toBeGreaterThan(0);
    expect(tabs.indexOf('testId="moved-max-consecutive"')).toBeGreaterThan(moved);
    expect(tabs.slice(moved, moved + 600)).toContain('editHref={stepOneHref}');
  });

  it('lists the blocking finding first, then the warnings, each linking to Step 1 of the Leave Type tab', () => {
    const f = leavePolicyFindings(
      facts({ minDaysPerApplication: 3, maxConsecutiveDays: 2, maxDaysPerLeaveYear: 1, durations: ['half_day_pm'], allowNegativeBalance: true }),
      tables,
    );
    expect(f.map((x) => x.code)).toEqual(['minDaysAboveMaxConsecutive', 'negativeWithoutLimit', 'minDaysAboveYearLimit', 'minDaysRefusesHalfDay']);
    const page = read('app/admin/leave-config/types/page.tsx');
    expect(page).toContain("step === 'cycle' || step === 'carry' || step === 'applicationLimits'\n      ? leaveTypeStepHref(id, 'identity')");
    expect(leaveTypeStepHref(ID, 'identity')).toBe(`/admin/leave-config/types?openType=${ID}&openStep=identity#type-${ID}`);
  });
});
