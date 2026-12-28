/**
 * a76bbe93 "Simplify Leave Entitlement Rounding": tab 3's earning form, rendered, in all six catalogues.
 *
 * What the reporter approved, as seen on the screen:
 *   §A ONE rounding setting. "Entitlement rounding" is the only rounding control; "Rounding method", its
 *      table and its tri-state marker are gone, so nothing on the form can post `rounding_*`.
 *   §B an earned (accrual) type that already stores an Earned to Date rule is told so in ONE read-only line,
 *      naming the rule exactly as the engine applies it. No line for leave given up front, and none when the
 *      stored rule rounds nothing.
 *   §C the Daily Accrual warning sits beside that line, and only there.
 *   §D the line follows the earning method LIVE, before anything is saved.
 *   §E the worked example belongs to the rule it illustrates: shown for leave given up front, where the
 *      Entitlement rounding rounds the days credited.
 *
 * Rendered rather than grepped: the line is derived inside a client island, and a missing or broken message
 * paints MISSING_MESSAGE only in the browser. The real component and the SHIPPING catalogues, with an
 * `onError` that records every next-intl error.
 *
 * What a save of this form does to the stored rules is pinned against a real database by
 * test/leave-rounding-persistence.test.ts §2.
 */
import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider, createTranslator, useTranslations } from 'next-intl';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';

import {
  EarningMethodForm,
  type EarnedSweepFacts,
  type LeaveTypeRules,
} from '../app/admin/leave-config/types/leave-type-sub-forms';

const LOCALES = [
  ['en', en],
  ['ms', ms],
  ['ta', ta],
  ['th', th],
  ['vi', vi_],
  ['zh', zh],
] as const;

type Sub = typeof en.admin.leave.subStep;

const SWEEP: EarnedSweepFacts = {
  leaveTypeName: 'Annual Leave',
  annualSwitch: 'on',
  otherAnnualLeaveTypeNames: [],
  earnedMethods: ['earned_monthly', 'earned_quarterly', 'earned_daily', 'earned_yearly', 'earned_yearly_end'],
  refusal: null,
  needsConfirming: false,
  notInUse: false,
};

/** Production's table shape (migration 0473), stored as an earned type's Earned to Date rule. */
const TABLE: NonNullable<LeaveTypeRules['roundingBands']> = [
  { from: 0, to: 0.39, result: 0 },
  { from: 0.4, to: 0.69, result: 0.5 },
  { from: 0.7, to: 0.99, result: 1 },
];
/** The same table as the line writes it. */
const TABLE_TEXT = '0.00–0.39 → 0.00, 0.40–0.69 → 0.50, 0.70–0.99 → 1.00';

const earned = (method: string, extra: Partial<LeaveTypeRules> = {}): LeaveTypeRules => ({
  accrualMethod: method,
  accrualDay: method === 'earned_monthly' ? 1 : null,
  roundingMethod: 'custom',
  roundingBands: TABLE,
  ...extra,
});

function Mount({ rules }: { rules: LeaveTypeRules }) {
  const t = useTranslations('admin.leave');
  return <EarningMethodForm t={t} rules={rules} action={() => {}} leaveTypeId="lt-1" sweep={SWEEP} />;
}

let intlErrors: string[] = [];
const wrap = (locale: string, messages: Record<string, unknown>, ui: ReactNode) =>
  render(
    <NextIntlClientProvider locale={locale} messages={messages} onError={(e) => intlErrors.push(`${e.code}: ${e.message}`)}>
      {ui}
    </NextIntlClientProvider>,
  );
const mount = (rules: LeaveTypeRules, locale = 'en', messages: Record<string, unknown> = en) => {
  intlErrors = [];
  return wrap(locale, messages, <Mount rules={rules} />);
};

const subOf = (messages: Record<string, unknown>) => (messages as typeof en).admin.leave.subStep as Sub;
/** The shipping catalogue's message, formatted by the real ICU engine with the arguments the screen passes. */
const say = (locale: string, messages: Record<string, unknown>, key: keyof Sub, values?: Record<string, string>) =>
  (createTranslator({ locale, messages, namespace: 'admin.leave.subStep' }) as unknown as (k: string, v?: Record<string, string>) => string)(key, values);
const line = () => screen.queryByTestId('earned-to-date-rounding');
const dailyWarning = () => screen.queryByTestId('daily-rounding-warning');
/** Every posted field whose name mentions rounding, in document order. */
const roundingFieldNames = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[name]')]
    .map((el) => el.getAttribute('name') ?? '')
    .filter((n) => /rounding/i.test(n));

describe('§A one rounding setting: Entitlement rounding, and nothing on the form posts rounding_*', () => {
  it.each(LOCALES)('%s', (locale, messages) => {
    const S = subOf(messages);
    const view = mount(earned('earned_monthly', { entitlementRoundingMethod: 'custom', entitlementRoundingBands: TABLE }), locale, messages);
    // The one rounding control, seeded from the Entitlement rule, with its own two choices.
    const select = screen.getByRole('combobox', { name: S.entitlementRoundingMethodLabel }) as HTMLSelectElement;
    expect(select.name).toBe('entitlementRoundingMethod');
    expect(select.value).toBe('custom');
    expect([...select.options].map((o) => o.value)).toEqual(['none', 'custom']);
    // Every rounding field the form posts belongs to the Entitlement rule. With no `roundingMethodRendered`
    // the action leaves `rounding_*` exactly as stored.
    expect(roundingFieldNames(view.container)).toEqual([
      'entitlementRoundingMethodRendered',
      'entitlementRoundingMethod',
      'entitlementRoundingBands',
    ]);
    expect(view.container.querySelector('[name="roundingMethodRendered"]')).toBeNull();
    expect(view.container.querySelector('[name="roundingMethod"]')).toBeNull();
    expect(view.container.querySelector('[name="roundingBands"]')).toBeNull();
    // Exactly one rounding table on the form, the Entitlement one.
    expect(screen.getAllByRole('table')).toHaveLength(1);
    expect(intlErrors).toEqual([]);
  });

  it('the retired copy is gone from every catalogue and from the screen', () => {
    for (const [, messages] of LOCALES) {
      const S = subOf(messages) as Record<string, unknown>;
      expect(S.roundingMethodLabel).toBeUndefined();
      expect(S.roundingHelp).toBeUndefined();
    }
    mount(earned('earned_monthly'));
    expect(screen.queryByRole('combobox', { name: 'Rounding method' })).toBeNull();
    expect(screen.getAllByRole('combobox', { name: /rounding/i })).toHaveLength(1);
  });
});

describe('§B the stored Earned to Date rule is shown, read-only, on an earned type only', () => {
  it.each(LOCALES)('%s: a custom table is named row by row', (locale, messages) => {
    mount(earned('earned_monthly'), locale, messages);
    const note = line();
    expect(note).not.toBeNull();
    expect(note!.getAttribute('role')).toBe('note');
    expect(note!.textContent).toContain(say(locale, messages, 'earnedToDateRoundingLine', { rule: TABLE_TEXT }));
    // Read-only: nothing inside it is a control.
    expect(note!.querySelectorAll('input, select, textarea, button')).toHaveLength(0);
    expect(intlErrors).toEqual([]);
  });

  it.each(LOCALES)('%s: a retired fixed method still stored is named, not hidden', (locale, messages) => {
    for (const [method, key] of [
      ['up', 'earnedToDateRoundingUp'],
      ['down', 'earnedToDateRoundingDown'],
      ['nearest_half', 'earnedToDateRoundingNearestHalf'],
    ] as const) {
      const view = mount(earned('earned_monthly', { roundingMethod: method, roundingBands: null }), locale, messages);
      expect(line()!.textContent, method).toContain(
        say(locale, messages, 'earnedToDateRoundingLine', { rule: say(locale, messages, key) }),
      );
      expect(intlErrors, method).toEqual([]);
      view.unmount();
    }
  });

  it('every earned method shows it: Monthly, Daily, Yearly and a stored Quarterly', () => {
    for (const method of ['earned_monthly', 'earned_daily', 'earned_yearly', 'earned_quarterly']) {
      const view = mount(earned(method));
      expect(line(), method).not.toBeNull();
      view.unmount();
    }
  });

  it('leave given up front shows no line, whatever rounding_* still stores', () => {
    for (const method of ['grant_on_hire_prorated', 'lump_sum', null]) {
      const view = mount(earned(method as string, { accrualDay: null }));
      expect(line(), String(method)).toBeNull();
      view.unmount();
    }
  });

  it('a stored rule that rounds nothing shows no line: NULL, none, or custom with no usable table', () => {
    for (const extra of [
      { roundingMethod: null, roundingBands: null },
      { roundingMethod: 'none' as const, roundingBands: null },
      { roundingMethod: 'custom' as const, roundingBands: null },
      { roundingMethod: 'custom' as const, roundingBands: [] },
      // A self-contradictory table the engine ignores (`isWellFormedRoundingBands`).
      { roundingMethod: 'custom' as const, roundingBands: [{ from: 0, to: 0.5, result: 0 }, { from: 0.5, to: 0.99, result: 1 }] },
    ]) {
      const view = mount(earned('earned_monthly', extra));
      expect(line(), JSON.stringify(extra)).toBeNull();
      view.unmount();
    }
  });
});

describe('§C the Daily Accrual warning sits beside the line it is about', () => {
  it.each(LOCALES)('%s', (locale, messages) => {
    const S = subOf(messages);
    mount(earned('earned_daily'), locale, messages);
    const warning = dailyWarning();
    expect(warning).not.toBeNull();
    expect(warning!.textContent).toBe(S.dailyRoundingWarning);
    expect(line()!.contains(warning)).toBe(true);
    expect(intlErrors).toEqual([]);
  });

  it('no warning on Monthly Accrual, and none on Daily Accrual with no stored rule', () => {
    let view = mount(earned('earned_monthly'));
    expect(dailyWarning()).toBeNull();
    view.unmount();
    view = mount(earned('earned_daily', { roundingMethod: null, roundingBands: null }));
    expect(dailyWarning()).toBeNull();
    view.unmount();
  });
});

describe('§D the line follows the earning method live, before anything is saved', () => {
  // 2e1666ba rev 4 — "None" / Full Entitlement (Upfront) is Yearly Accrual credited on the 1st day of the year, and the
  // method is the shared DescribedSelect (a listbox): open it and click the row.
  it('choosing Yearly on the 1st day (given up front) hides it; choosing Daily again shows it with the warning', async () => {
    const user = userEvent.setup();
    mount(earned('earned_monthly'));
    const method = screen.getByRole('combobox', { name: en.admin.leave.subStep.earningMethodLabel });
    const choose = async (value: string) => {
      await user.click(method);
      await user.click(screen.getByRole('listbox').querySelector(`[data-value="${value}"]`) as HTMLElement);
    };
    expect(line()).not.toBeNull();
    await choose('yearly');
    expect(screen.getByRole('combobox', { name: en.admin.leave.subStep.creditOn })).toHaveTextContent(en.admin.leave.subStep.yearStart);
    expect(line()).toBeNull();
    await choose('daily');
    expect(line()).not.toBeNull();
    expect(dailyWarning()).not.toBeNull();
  });
});

describe('§E the worked example belongs to the Entitlement rounding of leave given up front', () => {
  it.each(LOCALES)('%s: shown for leave given up front, computed from the Entitlement table', (locale, messages) => {
    const view = mount(
      { accrualMethod: 'grant_on_hire_prorated', entitlementRoundingMethod: 'custom', entitlementRoundingBands: TABLE },
      locale,
      messages,
    );
    // 14 ÷ 12 = 1.17; its decimal 0.17 falls in 0.00–0.39 ⇒ 1.00.
    expect(view.container.textContent).toContain(say(locale, messages, 'roundingWorkedExample', { raw: '1.17', rounded: '1.00' }));
    expect(intlErrors).toEqual([]);
  });

  it('not shown for an earned type, and not shown on No rounding', () => {
    const S = en.admin.leave.subStep;
    // The sentence's fixed opening, straight from the catalogue, so the check does not depend on the figures.
    const opening = S.roundingWorkedExample.split('{raw}')[0]!;
    expect(opening.length).toBeGreaterThan(5);
    let view = mount(earned('earned_monthly', { entitlementRoundingMethod: 'custom', entitlementRoundingBands: TABLE }));
    // 4a310717 — its place is kept (choosing another method moves nothing), but nobody sees or hears it.
    expect(screen.queryByTestId('rounding-example')).toBeNull();
    const kept = [...view.container.querySelectorAll('p')].filter((p) => p.textContent?.includes(opening));
    expect(kept.map((p) => [p.getAttribute('aria-hidden'), p.classList.contains('invisible')])).toEqual([['true', true]]);
    view.unmount();
    view = mount({ accrualMethod: 'grant_on_hire_prorated', entitlementRoundingMethod: null });
    expect((screen.getByRole('combobox', { name: S.entitlementRoundingMethodLabel }) as HTMLSelectElement).value).toBe('none');
    expect(view.container.textContent).not.toContain(opening);
    view.unmount();
  });
});
