/**
 * Review & Activate, rendered (app/admin/leave-config/policy/policy-review.tsx): a page of its own since board 4a310717,
 * with ONE summary per set-up step, ONE Edit link each, and every open check under the step that fixes it.
 *
 *   · 4a310717: the four groups in the order of the step bar; each setting once; Employee Coverage's own figures under
 *     Entitlement Tables; what is wrong, why, and a link to where it is fixed; warnings never stop "Make active".
 *   · 4a310717: the warnings of the health derivation (an ended selection, a table nobody is selected for, job grades without
 *     a table, a maximum balance of 0) stand there too, by name, counted, and stop nothing either.
 *   · 9fc1a7ab follow-up: the leave type's Minimum days per application (0a9934e0 stage 1) is shown when one is set,
 *     formatted like its siblings, and the three findings that follow from it keep their words, severity and link (69d66f90:
 *     to Application Limits on the Leave Policy page).
 *
 * The server component is rendered with the English catalogue; the checks themselves are proven in
 * test/leave-configuration-tabs-9fc1a7ab.test.ts. Fictional values only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import en from '../messages/en.json';
import { LeavePolicyReview, type LeavePolicyReviewData, type ReviewSteps } from '../app/admin/leave-config/policy/policy-review';
import type { ReviewHealthWarning } from '../app/admin/leave-config/policy/review-health';
import { leavePolicyFindings, type LeavePolicyFinding } from '../core/leave-policy-review';
import { formatDays } from '../lib/day-format';

vi.mock('next/link', () => ({ default: ({ href, children, ...props }: any) => <a href={href} {...props}>{children}</a> }));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => createTranslator({ locale: 'en', messages: en, namespace: namespace as never }),
}));

afterEach(() => cleanup());

const ID = '5e1f0a9c-3b2d-4c6e-8f70-9a1b2c3d4e5f';
const R = en.admin.leaveConfigTypes.review;
const LEAVE = en.admin.leave;
const COVERAGE = en.admin.entitlementCoverage;
const STEP = en.admin.leaveConfigMap.item;
const TABLES = `/admin/leave-config/entitlement-tables?leaveType=${ID}`;
const steps: ReviewSteps = {
  basic: { name: STEP.leaveTypes, href: `/admin/leave-config/types?leaveType=${ID}` },
  policy: { name: STEP.leavePolicy, href: `/admin/leave-config/policy?leaveType=${ID}` },
  tables: { name: STEP.entitlementTables, href: TABLES },
  payroll: { name: STEP.leavePayrollImpact, href: `/admin/leave-config/types?view=payroll&leaveType=${ID}` },
};
const GROUPS = ['basic', 'policy', 'tables', 'payroll'] as const;

const tables = (over: Partial<NonNullable<LeavePolicyReviewData['tables']>> = {}): NonNullable<LeavePolicyReviewData['tables']> => ({
  inUse: 2,
  entitledDays: { from: 8, to: 16 },
  carry: null,
  expiry: { mode: null, months: null },
  maxBalance: null,
  defaultTable: { state: 'none', name: null },
  employees: { receive: 1200, receiveNone: 0 },
  ...over,
});
const data = (over: Partial<LeavePolicyReviewData> = {}): LeavePolicyReviewData => ({
  id: ID,
  name: 'Fictional Study Leave',
  code: 'FICT_STUDY',
  active: false,
  eligibility: 'everyone',
  yearCycleOverride: 'c2c',
  eventDaysPerEvent: null,
  earning: { method: 'grant_on_hire_prorated', unconfigured: false, entitlementRoundingMethod: null },
  negativeBalance: { allowed: false, max: null },
  balanceSource: { otherTypeName: null },
  minAdvanceDays: null,
  minDaysPerApplication: null,
  requiresDocument: false,
  durations: ['full_day'],
  followsReplacementCredit: null,
  tables: tables(),
  daysFrom: null,
  paid: true,
  sendToPayroll: false,
  ...over,
});

async function show(d: LeavePolicyReviewData, findings: LeavePolicyFinding[] = [], health: ReviewHealthWarning[] = []) {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      {await LeavePolicyReview({ data: d, findings, health, steps, replacementCreditHref: '/admin/leave-config/fictional-credit', activateAction: vi.fn() })}
    </NextIntlClientProvider>,
  );
}
const group = (id: (typeof GROUPS)[number]) => screen.getByTestId(`review-group-${id}`);
const rowsOf = (section: HTMLElement) =>
  Array.from(section.querySelectorAll('dt')).map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);
const warn = (code: LeavePolicyFinding['code'], step: LeavePolicyFinding['step'], count?: number): LeavePolicyFinding => ({ code, step, severity: 'warning', count });

describe('4a310717 · Review & Activate has one summary per set-up step', () => {
  it('draws the four steps in order, each with one Edit link to the step, and every setting once', async () => {
    const { container } = await show(data());
    expect([...container.querySelectorAll('[data-testid^="review-group-"]')].map((el) => el.getAttribute('data-testid'))).toEqual(GROUPS.map((g) => `review-group-${g}`));
    for (const [i, id] of GROUPS.entries()) {
      expect(within(group(id)).getByRole('heading').textContent).toBe(`${i + 1}. ${steps[id].name}`);
      const links = within(group(id)).getAllByRole('link');
      expect(links, `${id}: one Edit link`).toHaveLength(1);
      expect(links[0].textContent).toBe(R.edit);
      expect(links[0].getAttribute('aria-label')).toBe(`Edit ${steps[id].name}`);
      expect(links[0].getAttribute('href')).toBe(steps[id].href);
    }
    const labels = [...container.querySelectorAll('dt')].map((dt) => dt.textContent);
    expect(new Set(labels).size, 'no setting in two summaries').toBe(labels.length);
    expect(rowsOf(group('policy'))).toEqual([
      [R.row.cycle, LEAVE.subStep.yearTypeC2c],
      [R.row.earning, LEAVE.subStep.earningYearlyStartName],
      [R.row.entitlementRounding, R.roundingNone],
      [R.row.negative, R.notAllowed],
      [R.row.balanceSource, LEAVE.balanceSourceOwn],
      [R.row.notice, R.none],
      [LEAVE.documentSectionTitle, R.notRequired],
      [LEAVE.allowedDurationsLabel, LEAVE.duration_full_day],
    ]);
    expect(rowsOf(group('payroll'))).toEqual([[R.row.paid, R.yes], [R.row.sendToPayroll, R.no]]);
    expect(rowsOf(group('basic'))).toContainEqual([R.row.status, R.statusInactive]);
  });

  it('shows Employee Coverage\'s figures under Entitlement Tables, and says so when they could not be counted', async () => {
    await show(data({ tables: tables({ employees: { receive: 1200, receiveNone: 37 }, defaultTable: { state: 'in_force', name: 'Fictional Table A' } }) }));
    const rows = rowsOf(group('tables'));
    expect(rows).toContainEqual([R.row.tablesInForce, '2']);
    expect(rows).toContainEqual([R.row.entitledDays, `${formatDays(8)} to ${formatDays(16)} days`]);
    expect(rows).toContainEqual([R.row.carryAndExpiry, R.inEachTable]);
    expect(rows).toContainEqual([R.row.defaultTable, 'Fictional Table A']);
    expect(rows).toContainEqual([COVERAGE.cardNote.covered, '1,200 employees']);
    expect(rows).toContainEqual([COVERAGE.cardNote.uncovered, '37 employees']);
    cleanup();
    await show(data({ tables: tables({ employees: null, defaultTable: null }) }));
    expect(rowsOf(group('tables'))).toContainEqual([COVERAGE.cardNote.covered, '—']);
    expect(group('tables').textContent).toContain(R.employeesFailed);
    expect(screen.queryByTestId('review-all-clear'), 'not counted is not "no problems"').toBeNull();
  });

  it('a check stands under the step that fixes it: what is wrong, why, and the way there', async () => {
    await show(data({ tables: tables({ employees: { receive: 1200, receiveNone: 994 } }) }), [warn('employeesUncovered', 'assignment', 994), warn('employeesInTwoTables', 'assignment', 2), warn('earningNotChosen', 'earning')]);
    const uncovered = within(group('tables')).getByTestId('review-check-employeesUncovered');
    expect(uncovered.textContent).toContain('Employees without entitlement');
    expect(uncovered.textContent).toContain('994 employees are not covered by an entitlement table. These employees may not receive leave entitlement under the current configuration.');
    const link = within(uncovered).getByRole('link', { name: 'Go to Entitlement Table →' });
    // Employee Coverage, already narrowed to the employees the check counted.
    expect(link.getAttribute('href')).toBe(`${TABLES}&coverage=1&status=uncovered#employee-coverage`);
    expect(within(within(group('tables')).getByTestId('review-check-employeesInTwoTables')).getByRole('link').getAttribute('href')).toBe(`${TABLES}&coverage=1&status=review#employee-coverage`);
    expect(within(within(group('policy')).getByTestId('review-check-earningNotChosen')).getByRole('link', { name: 'Go to Leave Policy →' }).getAttribute('href')).toBe(
      `/admin/leave-config/policy?leaveType=${ID}&openStep=earning`,
    );
    expect(screen.getByTestId('review-to-check').textContent).toBe('3 items to check');
    // Warnings only: the leave type may still be made active, by the form the page posts.
    expect(screen.queryByTestId('review-to-fix')).toBeNull();
    const form = screen.getByTestId('review-activate').closest('form')!;
    expect(Object.fromEntries(new FormData(form))).toEqual({ id: ID, archived: 'false', returnTo: 'review' });
  });

  /** One leave type with everything Leave Policy's strip warned about: the ended selection is the one that once left a whole
   *  organisation at 0.00 with nothing on the leave type's own pages to say why. */
  const HEALTH: ReviewHealthWarning[] = [
    { code: 'table_without_rule', about: [{ name: 'Fictional Table B' }] },
    { code: 'rule_expired', about: [{ name: 'Fictional Contract Staff', from: '2026-08-13' }] },
    { code: 'rule_expiring', about: [{ name: 'Fictional Executives', from: '2026-09-08' }] },
    { code: 'grades_without_table', about: [{ name: 'Fictional Grade 2' }, { name: 'Fictional Grade 3' }] },
    { code: 'max_balance_zero', about: [{ name: 'Fictional Table A' }] },
  ];
  const HEALTH_TEXT: [ReviewHealthWarning['code'], title: string, text: string][] = [
    ['table_without_rule', 'Nobody is selected for a table', 'Nobody receives this table today: Fictional Table B. Select eligible employees, or stop the table if it is not needed.'],
    ['rule_expired', 'An employee selection has ended', 'Since the date shown, this selection covers nobody: Fictional Contract Staff (13-Aug-2026). Check that the employees still receive a table.'],
    ['rule_expiring', 'An employee selection ends soon', 'From the date shown, this selection covers nobody: Fictional Executives (08-Sep-2026). Check that the employees will still receive a table.'],
    ['grades_without_table', 'Job grades without a table', 'No employee selection covers these job grades: Fictional Grade 2, Fictional Grade 3. Employees in them may not receive leave entitlement. Add them to a table’s selection, or choose a default table.'],
    ['max_balance_zero', 'Maximum balance is 0', 'A maximum balance of 0 takes away the days this table gives: Fictional Table A. Enter a higher maximum, or leave it empty for no limit.'],
  ];

  it.each([['inactive', false], ['active', true]] as const)('an %s leave type: each warning about its tables is said once, by name, with the way to the step', async (_state, active) => {
    await show(data({ active }), [warn('employeesUncovered', 'assignment', 12)], HEALTH);
    for (const [code, title, text] of HEALTH_TEXT) {
      const item = within(group('tables')).getByTestId(`review-check-${code}`);
      expect(item.querySelectorAll('p')[0].textContent, code).toBe(title);
      expect(item.querySelectorAll('p')[1].textContent, code).toBe(text);
      expect(item.getAttribute('data-severity'), code).toBe('warning');
      expect(within(item).getByRole('link', { name: 'Go to Entitlement Table →' }).getAttribute('href'), code).toBe(TABLES);
    }
    expect(screen.getAllByTestId(/^review-check-/), 'under the one step, and nowhere else').toHaveLength(6);
    expect(within(group('tables')).getAllByTestId(/^review-check-/)).toHaveLength(6);
    expect(screen.getByTestId('review-to-check').textContent).toBe('6 items to check');
    expect(screen.queryByTestId('review-to-fix'), 'none of them must be fixed first').toBeNull();
    if (active) {
      expect(screen.queryByTestId('review-activation')).toBeNull();
    } else {
      // "Make active" posts what it posts without them.
      const form = screen.getByTestId('review-activate').closest('form')!;
      expect(Object.fromEntries(new FormData(form))).toEqual({ id: ID, archived: 'false', returnTo: 'review' });
    }
  });

  it('one such warning alone is an item to check, not "no problems found"', async () => {
    await show(data(), [], [HEALTH[1]]);
    expect(screen.getByTestId('review-to-check').textContent).toBe('1 item to check');
    expect(screen.queryByTestId('review-all-clear')).toBeNull();
  });

  it('a warning that names nothing, for Replacement Leave that follows RL Credit, reads as a sentence', async () => {
    await show(
      data({ tables: null, daysFrom: 'replacementCredit', followsReplacementCredit: true, eligibility: 'replacementCredit', earning: null, negativeBalance: null, balanceSource: null }),
      [],
      [{ code: 'no_company_uses_replacement_credit', about: [] }],
    );
    const item = within(group('tables')).getByTestId('review-check-no_company_uses_replacement_credit');
    expect(item.querySelectorAll('p')[1].textContent).toBe(R.healthText.no_company_uses_replacement_credit);
    expect(screen.getAllByTestId(/^review-check-/)).toHaveLength(1);
    expect(screen.getByTestId('review-to-check').textContent).toBe('1 item to check');
  });

  it('an active leave type has nothing to activate; one with nothing open says so', async () => {
    await show(data({ active: true }));
    expect(screen.queryByTestId('review-activation')).toBeNull();
    expect(screen.getByTestId('review-all-clear').textContent).toBe(R.allClear);
  });

  it('days per event, and Replacement Leave that follows RL Credit, keep the Entitlement Table step and say where the days come from', async () => {
    await show(data({ yearCycleOverride: 'event', eventDaysPerEvent: 3, tables: null, daysFrom: 'event' }));
    expect(rowsOf(group('tables'))).toEqual([]);
    expect(group('tables').textContent).toContain(en.admin.entitlementTemplates.stepEventCycle);
    expect(rowsOf(group('policy'))).toContainEqual([LEAVE.subStep.eventDaysPerEvent, `${formatDays(3)} days`]);
    cleanup();
    await show(data({ tables: null, daysFrom: 'replacementCredit', followsReplacementCredit: true, eligibility: 'replacementCredit', earning: null, negativeBalance: null, balanceSource: null }));
    expect(group('tables').textContent).toContain(en.admin.followReplacementCredit.help);
    expect(rowsOf(group('policy')).map(([label]) => label)).toEqual([
      en.admin.followReplacementCredit.label, R.row.cycle, R.row.notice, LEAVE.documentSectionTitle, LEAVE.allowedDurationsLabel,
    ]);
    expect(within(group('basic')).getByRole('link', { name: en.admin.followReplacementCredit.openConfiguration }).getAttribute('href')).toBe('/admin/leave-config/fictional-credit');
  });
});

describe('9fc1a7ab follow-up · Review & Activate shows the Minimum days per application', () => {
  it('shows the minimum in days, formatted like its siblings, when one is set', async () => {
    await show(data({ minDaysPerApplication: 1.5, minAdvanceDays: 5 }));
    const rows = rowsOf(group('policy'));
    // Through the one day formatter (lib/day-format), as every day figure on this summary is.
    expect(rows).toContainEqual([R.row.minDays, `${formatDays(1.5)} days`]);
    expect(rows).toContainEqual([R.row.notice, `${formatDays(5)} days`]);
    expect(formatDays(1.5)).toBe('1.50');
  });

  it('draws each finding with its words, its severity and a link to Application Limits on the Leave Policy page', async () => {
    const findings = leavePolicyFindings(
      {
        role: null,
        code: 'FICT_STUDY',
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
        minDaysPerApplication: 3,
        maxConsecutiveDays: 2,
        maxDaysPerLeaveYear: 1,
        durations: ['full_day', 'half_day_am'],
      },
      { tablesInForce: 1, uncoveredEmployees: 0, employeesInTwoTables: 0 },
    );
    await show(data({ minDaysPerApplication: 3, durations: ['full_day', 'half_day_am'] }), findings);
    const expected: [string, string, string][] = [
      ['minDaysAboveMaxConsecutive', 'blocking', R.checkText.minDaysAboveMaxConsecutive],
      ['minDaysAboveYearLimit', 'warning', R.checkText.minDaysAboveYearLimit],
      ['minDaysRefusesHalfDay', 'warning', R.checkText.minDaysRefusesHalfDay],
    ];
    for (const [code, severity, text] of expected) {
      const item = within(group('policy')).getByTestId(`review-check-${code}`);
      expect(item.getAttribute('data-severity'), code).toBe(severity);
      expect(item.textContent, code).toContain(text);
      expect(item.textContent?.includes(R.mustFix), `${code}: only a blocking check says Must fix`).toBe(severity === 'blocking');
      const fix = within(item).getByRole('link', { name: 'Go to Leave Policy →' });
      expect(fix.getAttribute('href'), code).toBe(`/admin/leave-config/policy?leaveType=${ID}&openStep=applicationLimits`);
    }
    // The blocking finding stops "Make active".
    expect(screen.getByTestId('review-to-fix').textContent).toBe('1 item to fix');
    expect(screen.queryByTestId('review-activate')).toBeNull();
    expect(screen.getByTestId('review-activate-blocked').textContent).toBe(R.activateBlocked);
  });
});
