/**
 * cc6006e7 stage 2 (plan points 8 and 9) — where the conversion tables are said to people:
 *
 *  - under the total of the Replacement Credit form: the sentence every company had while the rule is one half-day and one full-day
 *    figure, each kind of day with its rows once it is not, and which dates each version is for;
 *  - in Details on HR's list: the table, since when it applies and the row a credit was read from, as recorded on the credit;
 *  - the credit in the form and the sentence under it come from the same version.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import { CreditRuleNote } from '../components/leave/credit-rule-note';
import { ReplacementCreditDetailsButton } from '../components/leave/replacement-credit-details';
import { leaveCreditWindowCredit } from '../lib/extended-hours';
import { firstConversionTables, type ConversionTables, type ReplacementCreditRules } from '../lib/replacement-credit-conversion';
import type { ReplacementCreditDetails } from '../packs/leave/service';

afterEach(cleanup);

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh };
const TODAY = '2026-08-12';
const OWN: ConversionTables = { workday: [{ from: 60, days: 0.1 }, { from: 330, days: 0.6 }], off_day: [], rest_day: [{ from: 180, days: 0.3 }], holiday: [{ from: 30, days: 1 }] };
const rulesOf = (...versions: [string | null, ConversionTables][]): ReplacementCreditRules => ({
  extendedBreakMinutes: 30, extendedGraceMinutes: 15, versions: versions.map(([startsOn, tables], i) => ({ id: `v${i}`, startsOn, tables })),
});
const note = (rules: ReplacementCreditRules, workedDates: string[], locale: keyof typeof CATALOGUES = 'en') => {
  const { container } = render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never}>
      <CreditRuleNote rules={rules} workedDates={workedDates} today={TODAY} />
    </NextIntlClientProvider>,
  );
  return {
    said: () => [...screen.getByTestId('leave-credit-rule').children].map((el) => el.textContent),
    /** What keeps the place as tall as the longest sentence, unseen and not read out. */
    room: () => [...container.querySelectorAll('[aria-hidden]')].map((el) => el.textContent),
  };
};
const TWO_STEPS = '4h = 0.5 day, 8h = 1 day, at most 1 day per date; break 30m and grace 15m are taken off first.';
const TABLES = 'Working day: 1h = 0.10 day, 5h30m = 0.60 day. Off day: no credit. Rest day: 3h = 0.30 day. Public holiday: 30m = 1.00 day. At most 1 day per date; break 30m and grace 15m are taken off first.';

describe('the rule under the form’s total', () => {
  it('is the sentence it always was while a company is on its first version, whatever dates are chosen', () => {
    for (const dates of [[], ['2026-07-04'], ['2026-07-04', '2026-08-01']]) {
      const { said, room } = note(rulesOf([null, firstConversionTables()]), dates);
      expect([said(), room()], JSON.stringify(dates)).toEqual([[TWO_STEPS], []]);
      cleanup();
    }
  });

  it('says each kind of day with its rows once they differ', () => {
    expect(note(rulesOf([null, OWN]), ['2026-07-04']).said()).toEqual([TABLES]);
  });

  it('the dates in the form choose the version, and both are said when the dates need both', () => {
    const rules = rulesOf([null, firstConversionTables()], ['2026-08-01', OWN]);
    const [before, from] = [`Days worked before 01-Aug-2026: ${TWO_STEPS}`, `Days worked from 01-Aug-2026: ${TABLES}`];
    for (const [dates, expected] of [[[], [from]], [['2026-07-31'], [before]], [['2026-08-01'], [from]], [['2026-08-01', '2026-07-31', '2026-07-30'], [before, from]]] as const) {
      const { said, room } = note(rules, [...dates]);
      expect([said(), room()], JSON.stringify(dates)).toEqual([expected, [before, from]]);
      cleanup();
    }
  });

  it('a version that has not started is not mentioned: no worked date can be after today', () => {
    const { said, room } = note(rulesOf([null, firstConversionTables()], ['2026-09-01', OWN]), ['2026-07-04']);
    expect([said(), room()]).toEqual([[TWO_STEPS], []]);
  });

  it('the credit on a row and the sentence are of the same version', () => {
    const rules = rulesOf([null, firstConversionTables()], ['2026-08-01', OWN]);
    const credit = (workedDate: string) => leaveCreditWindowCredit({ workedDate, dayType: 'rest_day', claimStart: '09:00', claimEnd: '14:00', shiftEnd: null, actualClockOut: null, tiers: rules }).days;
    // 5 hours less 45 minutes: half a day on the first tables, 0.30 on the later ones.
    expect([credit('2026-07-31'), credit('2026-08-01')]).toEqual([0.5, 0.3]);
  });

  it.each(Object.keys(CATALOGUES) as (keyof typeof CATALOGUES)[])('%s: every part is said, with no key and no empty place', (locale) => {
    const { said } = note(rulesOf([null, firstConversionTables()], ['2026-08-01', OWN]), ['2026-07-31', '2026-08-01'], locale);
    expect(said()).toHaveLength(2);
    for (const text of said()) {
      expect(text).toContain('01-Aug-2026');
      expect(text).not.toMatch(/[{}]|replacementRequest\./);
    }
    for (const figure of ['5h30m', '0.60', '0.30', '1.00', '15m']) expect(said()[1]).toContain(figure);
  });
});

describe('Details on a credit', () => {
  const CREDIT: ReplacementCreditDetails = {
    accrualId: 'a1', employeeName: 'Fictional Worker', employeeCode: 'F-1', workedDate: '2026-08-02', workedDayKind: 'rest_day', countedMinutes: 330, daysCredited: 0.45, expiresOn: '2026-10-31', expiry: null,
    rule: null, source: 'employee_request', grantedBy: 'Fictional HR', grantedOn: '2026-08-05', request: null, hrReason: null, hrRemarks: null,
  };
  async function rule(value: ReplacementCreditDetails['rule'], locale: keyof typeof CATALOGUES = 'en') {
    const read = vi.fn(async () => ({ ok: true as const, value: { ...CREDIT, rule: value } }));
    render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never}>
        <ReplacementCreditDetailsButton accrualId="a1" read={read} />
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByTestId('replacement-credit-details'));
    const panel = await screen.findByTestId('replacement-credit-details-panel');
    expect(read).toHaveBeenCalledWith({ accrualId: 'a1' });
    return within(panel).getByText(CATALOGUES[locale].admin.leaveCredit.details.rule).nextElementSibling!;
  }

  it('names the row, the table with the date it started, and what came off first', async () => {
    const el = await rule({ kind: 'table', breakMinutes: 30, graceMinutes: 15, dayType: 'rest_day', startsOn: '2026-08-01', fromMinutes: 300, countedMinutes: 330, days: 0.45 });
    expect(el.textContent).toBe('From 5 h: 0.45 day(s)' + 'Rest Day table, rules from 01-Aug-2026' + 'Taken off first: break 30 min, grace period 15 min');
  });

  it('says the first rules for a credit read before any change', async () => {
    const el = await rule({ kind: 'table', breakMinutes: 0, graceMinutes: 0, dayType: 'holiday', startsOn: null, fromMinutes: 480, countedMinutes: 600, days: 1 });
    expect(el.textContent).toBe('From 8 h: 1.00 day(s)' + 'Public Holiday table, the first rules' + 'Taken off first: break 0 min, grace period 0 min');
  });

  it('work over several dates shows each date with its own table and row', async () => {
    const el = await rule({
      kind: 'tables', breakMinutes: 0, graceMinutes: 0,
      parts: [
        { date: '2026-07-31', dayClass: 'normal', dayType: 'workday', startsOn: null, fromMinutes: null, countedMinutes: 60, days: 0 },
        { date: '2026-08-01', dayClass: 'replacementHoliday', dayType: 'holiday', startsOn: '2026-08-01', fromMinutes: 30, countedMinutes: 240, days: 1 },
      ],
    });
    expect([...el.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      '31-Jul-2026, Working day: 1 h counted, 0.00 day(s)' + 'Too few hours for a credit · Normal Working Day table, the first rules',
      '01-Aug-2026, Replacement holiday: 4 h counted, 1.00 day(s)' + 'From 30 min: 1.00 day(s) · Public Holiday table, rules from 01-Aug-2026',
    ]);
  });

  it('a credit granted before the tables reads as it did', async () => {
    const el = await rule({ kind: 'steps', halfDayMinutes: 240, fullDayMinutes: 480, breakMinutes: 30, graceMinutes: 15 });
    expect(el.textContent).toBe('4 h = 0.5 day, 8 h = 1 day; break 30 min, grace period 15 min');
  });

  it.each(Object.keys(CATALOGUES) as (keyof typeof CATALOGUES)[])('%s: every day type has its table’s name', async (locale) => {
    const names = new Set<string>();
    for (const dayType of ['workday', 'off_day', 'rest_day', 'holiday'] as const) {
      const el = await rule({ kind: 'table', breakMinutes: 0, graceMinutes: 0, dayType, startsOn: '2026-08-01', fromMinutes: 300, countedMinutes: 330, days: 0.45 }, locale);
      expect(el.textContent).not.toMatch(/[{}]|admin\./);
      expect(el.textContent).toContain('01-Aug-2026');
      names.add(el.textContent!);
      cleanup();
    }
    expect(names.size).toBe(4);
  });
});
