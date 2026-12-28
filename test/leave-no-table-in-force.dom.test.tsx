/**
 * The two notices "No entitlement table" and "No entitlement table applies" over figures that are not zero, in all six
 * languages, on HR's Explain panel. Which figures can be above zero there is proved on a real ledger in
 * test/leave-no-table-in-force.test.ts; the numbers below are the ones it reads.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveDetailsPanel } from '../components/leave/LeaveDetailsPanel';
import type { EntitlementBreakdownData } from '../components/leave/EntitlementBreakdown';

const CATALOGUES = { en, ms, ta, th, vi, zh } as const;
/** "The figures below show only what is already recorded", in each language. */
const RECORDED: Record<keyof typeof CATALOGUES, string> = {
  en: 'The figures below show only what is already recorded',
  ms: 'Angka di bawah hanya menunjukkan apa yang sudah direkodkan',
  ta: 'கீழே உள்ள எண்கள் ஏற்கனவே பதிவு செய்யப்பட்டவற்றை மட்டுமே காட்டுகின்றன',
  th: 'ตัวเลขด้านล่างแสดงเฉพาะสิ่งที่บันทึกไว้แล้ว',
  vi: 'Các con số bên dưới chỉ cho thấy những gì đã được ghi nhận',
  zh: '下方数字只显示已有的记录',
};
const DATA: EntitlementBreakdownData = {
  leaveTypeId: 'lt-fictional', leaveType: 'Fictional Medical Leave', asOf: '2026-08-20', cycleStart: '2026-01-01', eligibleDays: 0,
  entitlement: { annualEntitlementDays: 0, prorated: false, eligibleCalendarDays: null, daysInLeaveYear: null, unroundedEntitlementDays: 0, displayEntitlementDays: 0, roundingApplied: false },
  entitlementStatus: 'no_entitlement_table', entitlementTemplateName: null,
  currentYearEntitlement: 14, currentYearEntitlementRounded: 14, monthlyAccruedToDate: null,
  carriedForward: 3, carryForwardRemaining: 0, carryForwardExpiryDate: null, forfeited: 1.5, otherAdjustments: 2, balance: 16.5, pendingApproval: 1,
  broughtForward: 3, configAdjustments: 2, systemAdjustments: 0, forfeitedThisCycle: 1.5, takenThisCycle: 1, configAdjustmentItems: [],
  adjustments: 2, totalEntitlement: 19, totalAvailable: 15.5, transactions: [], essView: {},
};
afterEach(cleanup);

describe.each(Object.keys(CATALOGUES) as (keyof typeof CATALOGUES)[])('%s: the notice over figures that are not zero', (locale) => {
  const words = CATALOGUES[locale].leave.breakdown;
  it.each([
    ['no_entitlement_table', words.statusNoEntitlementTableTitle, words.statusNoEntitlementTableBody],
    ['no_eligibility_match', words.statusNoEligibilityMatchTitle, words.statusNoEligibilityMatchBody.replace('{typeName}', DATA.leaveType)],
  ] as const)('%s', (entitlementStatus, title, body) => {
    render(
      <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]} onError={(error) => { throw error; }}>
        <LeaveDetailsPanel data={{ ...DATA, entitlementStatus }} summary={{ available: 15.5 }} visual={{ color: null, icon: null, code: 'FXMED' }}
          asOf="2026-08-20" action="/leave" open onOpenChange={() => {}} hideTrigger />
      </NextIntlClientProvider>,
    );
    const panel = screen.getByRole('dialog');
    const notice = within(panel).getAllByRole('status').find((el) => el.textContent!.includes(title))!;
    expect(notice.textContent).toContain(body);
    expect(notice.textContent, 'what the figures are').toContain(RECORDED[locale]);
    expect(notice.textContent, 'and no figure is claimed').not.toMatch(/0[.,]00/);
    for (const figure of ['14.00', '3.00', '2.00', '19.00', '15.50']) expect(panel.textContent, figure).toContain(figure);
  });
});
