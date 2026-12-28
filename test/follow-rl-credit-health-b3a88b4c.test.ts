/**
 * Board b3a88b4c — Leave Balance Health and the checks of a leave type's own rules no longer ask Replacement Leave for a table or an earning
 * method it does not need, and ask the one question that matters when it follows Replacement Credit: does any company use
 * it? Every other leave type is judged as before. Pure rules, no database.
 */
import { describe, expect, it } from 'vitest';
import { leavePolicyFindings } from '../core/leave-policy-review';
import { isBlockingFinding, leaveTypeConfigHealth, type HealthLeaveType, type HealthTemplate } from '../lib/leave-config-health';

const TODAY = '2026-08-19';
const type = (over: Partial<HealthLeaveType> = {}): HealthLeaveType => ({
  id: 'rl', name: 'Replacement Leave', accrualMethod: null, defaultEntitlementTemplateLineageId: null, accrualUnconfigured: true, daysFromLeaveCreditOnly: true, archived: false,
  earnedMethodNotAnnualLeave: false, ...over,
});
const table = (over: Partial<HealthTemplate> = {}): HealthTemplate => ({ lineageId: 't', leaveTypeId: 'rl', name: 'Fictional table', validFrom: '2026-01-01', validTo: null, serviceBands: [{ days: 5, maxBalanceDays: 5 }], ...over });
const findings = (leaveType: HealthLeaveType, templates: HealthTemplate[] = []) => leaveTypeConfigHealth({ leaveType, templates, rules: [], grades: [], today: TODAY }).findings;

describe('Leave Balance Health', () => {
  it('following: nothing about a table or an earning method, and one blocking line when no company uses Replacement Credit', () => {
    expect(findings(type({ followsReplacementCredit: true, noCompanyUsesReplacementCredit: false }))).toEqual([]);
    expect(findings(type({ followsReplacementCredit: true })), 'not measured is not a finding').toEqual([]);
    const none = findings(type({ followsReplacementCredit: true, noCompanyUsesReplacementCredit: true }));
    expect(none).toEqual(['no_company_uses_replacement_credit']);
    expect(none.map(isBlockingFinding)).toEqual([true]);
  });

  it('not following: with no table the earning method is not missed either; with a table both lines are there, as before', () => {
    expect(findings(type())).toEqual([]);
    expect(findings(type(), [table()])).toEqual(expect.arrayContaining(['no_earning_method', 'replacement_leave_has_entitlement_table']));
  });

  it('any other leave type, and an account without Replacement Credit: judged as before, whatever the measurement says', () => {
    for (const noCompanyUsesReplacementCredit of [true, false]) {
      const own = findings(type({ daysFromLeaveCreditOnly: false, noCompanyUsesReplacementCredit }));
      expect(own).toEqual(findings(type({ daysFromLeaveCreditOnly: false })));
      expect(own.length).toBeGreaterThan(0);
      expect(own).not.toContain('no_company_uses_replacement_credit');
    }
  });
});

describe('the checks of a leave type\'s rules (activation asks the blocking ones)', () => {
  type Rules = Parameters<typeof leavePolicyFindings>[0];
  type Tables = Parameters<typeof leavePolicyFindings>[1];
  const rules = (over: Partial<Rules> = {}) => ({ code: 'REPLACEMENT', role: 'replacement', yearCycleOverride: 'c2c', accrualUnconfigured: 'legacy', ...over }) as unknown as Rules;
  const tables = (over: Partial<Tables> = {}) => ({ tablesInForce: 0, uncoveredEmployees: 12, employeesInTwoTables: 0, ...over }) as Tables;
  const codes = (r: Rules, t: Tables) => leavePolicyFindings(r, t).map((f) => f.code);

  it('days from credits and no table: nothing to fix; a table still there, or any other leave type, is asked as before', () => {
    const asked = ['earningNotChosen', 'noTableInForce', 'employeesUncovered'];
    expect(codes(rules(), tables({ daysFromCredits: true }))).toEqual([]);
    expect(codes(rules(), tables())).toEqual(asked);
    expect(codes(rules(), tables({ daysFromCredits: true, tablesInForce: 1 }))).toEqual(['earningNotChosen', 'employeesUncovered']);
  });

  it('following: a stored earning method that never applied to it does not block; without the box it still does', () => {
    const earned = { accrualUnconfigured: null, accrualMethod: 'earned_monthly' } as unknown as Partial<Rules>;
    const open = codes(rules(earned), tables({ daysFromCredits: true }));
    expect(open.length, 'an earned method on a type that is not Annual Leave').toBeGreaterThan(0);
    expect(codes(rules({ ...earned, followsReplacementCredit: true }), tables({ daysFromCredits: true }))).toEqual([]);
  });
});
