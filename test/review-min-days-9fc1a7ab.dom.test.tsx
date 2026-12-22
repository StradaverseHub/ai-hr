/**
 * Board 9fc1a7ab follow-up — Review & Activate shows the leave type's Minimum days per application (0a9934e0 stage 1,
 * migration 10170) in its Application rules summary, formatted like its siblings, and draws the three findings that
 * follow from it with their words and their link (69d66f90: to Application Limits on the Leave Policy page). The server component is rendered with the English catalogue;
 * the checks themselves are proven in test/leave-configuration-tabs-9fc1a7ab.test.ts. Fictional values only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, createTranslator } from 'next-intl';
import en from '../messages/en.json';
import { LeavePolicyReview, type LeavePolicyReviewData } from '../app/admin/leave-config/policy/policy-review';
import { leavePolicyFindings, type LeavePolicyStep } from '../core/leave-policy-review';
import { leavePolicyPlaceFor, leavePolicySectionHref } from '../lib/leave-configuration-tabs';
import { formatDays } from '../lib/day-format';

vi.mock('next/link', () => ({ default: ({ href, children, ...props }: any) => <a href={href} {...props}>{children}</a> }));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => createTranslator({ locale: 'en', messages: en, namespace: namespace as never }),
}));

afterEach(() => cleanup());

const ID = '5e1f0a9c-3b2d-4c6e-8f70-9a1b2c3d4e5f';
const R = en.admin.leaveConfigTypes.review;

const data = (over: Partial<LeavePolicyReviewData> = {}): LeavePolicyReviewData => ({
  id: ID,
  name: 'Fictional Study Leave',
  archived: true,
  yearCycleOverride: 'c2c',
  accrualMethod: 'grant_on_hire_prorated',
  accrualUnconfigured: false,
  accrualDay: null,
  roundingMethod: null,
  entitlementRoundingMethod: null,
  carryForwardEnabled: false,
  carryForwardMax: null,
  carryForwardPercent: null,
  carryForwardExpiryMode: null,
  carryForwardExpiryMonths: null,
  maxBalanceDays: null,
  allowNegativeBalance: false,
  maxNegativeBalance: null,
  durations: ['full_day'],
  backdatingLimitDays: null,
  minAdvanceDays: null,
  minDaysPerApplication: null,
  maxConsecutiveDays: null,
  requiresDocument: false,
  employeeRemarkRequired: false,
  tablesInForce: 1,
  ...over,
});

// The page's own mapping for the steps this follow-up uses (app/admin/leave-config/types/page.tsx policyStepHref).
// 69d66f90 — every in-page place is an address on the Leave Policy page, and the link carries the place.
const stepHref = (step: LeavePolicyStep) => {
  const place = leavePolicyPlaceFor(step);
  return place ? leavePolicySectionHref(ID, place) : `/admin/leave-config/entitlement-tables#type-${ID}`;
};

async function show(d: LeavePolicyReviewData, findings: Parameters<typeof LeavePolicyReview>[0]['findings'] = []) {
  return render(
    <NextIntlClientProvider locale="en" messages={en}>
      {await LeavePolicyReview({ data: d, findings, stepHref, stepPlace: leavePolicyPlaceFor, activateAction: vi.fn() })}
    </NextIntlClientProvider>,
  );
}

const rowsOf = (section: HTMLElement) =>
  Array.from(section.querySelectorAll('dt')).map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]);

describe('9fc1a7ab follow-up · Review & Activate shows the Minimum days per application', () => {
  it('shows "None" when no minimum is set, like the maximum beside it', async () => {
    await show(data());
    const section = screen.getByTestId('review-section-application');
    expect(rowsOf(section)).toEqual([
      [R.row.halfDay, R.no],
      [R.row.backdating, R.none],
      [R.row.notice, R.none],
      [R.row.minDays, R.none],
      [R.row.maxConsecutive, R.none],
      [R.row.reason, R.no],
      [R.row.attachment, R.no],
    ]);
  });

  it('shows the minimum in days, formatted like its siblings, in the Application rules section with its Edit link', async () => {
    await show(data({ minDaysPerApplication: 1.5, maxConsecutiveDays: 5 }));
    const section = screen.getByTestId('review-section-application');
    const rows = rowsOf(section);
    // Through the one day formatter (lib/day-format), as every day figure on this summary is.
    expect(rows).toContainEqual([R.row.minDays, `${formatDays(1.5)} days`]);
    expect(rows).toContainEqual([R.row.maxConsecutive, `${formatDays(5)} days`]);
    expect(formatDays(1.5)).toBe('1.50');
    expect(rows.findIndex(([l]) => l === R.row.minDays)).toBe(rows.findIndex(([l]) => l === R.row.maxConsecutive) - 1);
    const edit = within(section).getByRole('link', { name: R.edit });
    expect(edit.getAttribute('href')).toBe(`/admin/leave-config/policy?openType=${ID}&openStep=application#type-${ID}`);
    expect(edit.getAttribute('data-leave-section')).toBe('application');
  });

  it('draws each finding with its words, its severity and a Fix link to Application Limits on the Leave Policy page', async () => {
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
    await show(data({ minDaysPerApplication: 3, maxConsecutiveDays: 2, durations: ['full_day', 'half_day_am'] }), findings);
    const expected: [string, string, string][] = [
      ['minDaysAboveMaxConsecutive', 'blocking', R.checkText.minDaysAboveMaxConsecutive],
      ['minDaysAboveYearLimit', 'warning', R.checkText.minDaysAboveYearLimit],
      ['minDaysRefusesHalfDay', 'warning', R.checkText.minDaysRefusesHalfDay],
    ];
    for (const [code, severity, text] of expected) {
      const item = screen.getByTestId(`review-check-${code}`);
      expect(item.getAttribute('data-severity'), code).toBe(severity);
      expect(item.textContent, code).toContain(text);
      const fix = within(item).getByRole('link', { name: R.fix });
      expect(fix.getAttribute('href'), code).toBe(`/admin/leave-config/policy?openType=${ID}&openStep=applicationLimits#type-${ID}`);
      expect(fix.getAttribute('data-leave-section'), code).toBe('applicationLimits');
    }
    // The blocking finding stops "Make active".
    expect(screen.queryByTestId('review-activate')).toBeNull();
    expect(screen.getByTestId('review-activate-blocked').textContent).toBe(R.activateBlocked);
  });
});
