/**
 * feedback 686dc512 (r288) — THE LEAVE TYPE EDITOR'S EARNED-ACCRUAL FACTS, RENDERED.
 * r299 (3de1453a) limited earning over the year to Annual Leave; 54667f1a (owner decision D1) opened it to every leave type
 * whose days are earned over a year. UPDATED, NOT DELETED: this file keeps the Annual Leave switch and the methods that are
 * STORED, and pins what now stands in the place of the old limit on the Earning Method form:
 *
 *   §A  "Annual Leave" — the switch's five states, what each says, and what it posts;
 *   §B  the switch and the method are independent: neither holds the other, and one save carries both;
 *   §C  another leave type, given up front, opens on Yearly Accrual and may choose any method;
 *   §D  a stored earned method that is NOT IN USE is shown with its note and re-posted VERBATIM, without the mark that would
 *       start it, until HR chooses; a LEGACY one can be replaced, while Annual Leave on a legacy method stays read-only;
 *   §E  all six catalogues.
 *
 * Where earning is refused, the warning for Medical, Hospitalization, Maternity and Paternity Leave, and the keyboard have
 * their own file, test/leave-earning-method-card-54667f1a.dom.test.tsx. Credit on: test/2e1666ba-credit-on.dom.test.tsx.
 *
 * ⚠️ WHY THIS FILE RENDERS RATHER THAN GREPS (r288's reason, still true). Every one of these is a live
 * function of `useState` inside a client island; a curl proves nothing and a missing key paints
 * MISSING_MESSAGE only in the browser. The real component, the SHIPPING catalogues.
 *
 * NOTHING ABOUT THE SERVICE IS ASSERTED HERE — test/leave-earning-settings-54667f1a-db.test.ts and
 * test/r288-earned-sweep-warning.test.ts §3 refuse and accept against a real database.
 */
import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider, useTranslations } from 'next-intl';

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

/**
 * ⚠️ THE ENGINE'S EARNED FAMILY, WRITTEN OUT RATHER THAN IMPORTED — core/leave.ts opens the database at
 * module load and the `dom` project has no env bootstrap. test/r288-earned-sweep-warning.test.ts reads this
 * literal back out of THIS FILE and asserts it still equals `EARNED_METHODS`. Keep the name and the
 * single-line array shape.
 */
const ENGINE_EARNED_METHODS_COPY = ['earned_monthly', 'earned_quarterly', 'earned_daily', 'earned_yearly', 'earned_yearly_end'];

const LOCALES = [
  ['en', en],
  ['ms', ms],
  ['ta', ta],
  ['th', th],
  ['vi', vi_],
  ['zh', zh],
] as const;

/** The tenant's own names — no English default, as r288 insisted. */
const THIS_TYPE = 'MC';
const THEIR_ANNUAL = '*Cuti Tahunan';

const facts = (over: Partial<EarnedSweepFacts> = {}): EarnedSweepFacts => ({
  leaveTypeName: THIS_TYPE,
  annualSwitch: 'off',
  otherAnnualLeaveTypeNames: [],
  earnedMethods: [...ENGINE_EARNED_METHODS_COPY],
  refusal: null,
  needsConfirming: false,
  notInUse: false,
  ...over,
});

const EARNED_MONTHLY: LeaveTypeRules = { accrualMethod: 'earned_monthly', accrualDay: 1 };
/** Leave given up front: Yearly Accrual credited on the 1st day of the year. */
const NOT_EARNED: LeaveTypeRules = { accrualMethod: 'grant_on_hire_prorated' };

function Mount({ rules, sweep, action }: { rules: LeaveTypeRules; sweep: EarnedSweepFacts; action?: (fd: FormData) => void }) {
  const t = useTranslations('admin.leave');
  return <EarningMethodForm t={t} rules={rules} action={action ?? (() => {})} leaveTypeId="lt-1" sweep={sweep} />;
}

const wrap = (locale: string, messages: Record<string, unknown>, ui: ReactNode) =>
  render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

const mount = (rules: LeaveTypeRules, sweep: EarnedSweepFacts = facts(), locale = 'en', messages: Record<string, unknown> = en) =>
  wrap(locale, messages, <Mount rules={rules} sweep={sweep} />);

const S = en.admin.leave.subStep;
const theSwitch = () => screen.getByRole('switch', { name: S.annualLeaveSwitchLabel });
/** The Earning Method field: the DescribedSelect's combobox, named by its caption. */
const methodField = () => screen.getByRole('combobox', { name: S.earningMethodLabel });
type User = ReturnType<typeof userEvent.setup>;
/** Every option the open list offers, as [value, disabled], in order; the list is closed again afterwards. */
const offeredBy = async (user: User, field: HTMLElement) => {
  await user.click(field);
  const offered = within(screen.getByRole('listbox')).getAllByRole('option').map((o) => [
    o.getAttribute('data-value'),
    o.getAttribute('aria-disabled') === 'true',
  ]);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('listbox')).toBeNull();
  return offered;
};
const disabledIn = async (user: User, field: HTMLElement, value: string) =>
  (await offeredBy(user, field)).find(([v]) => v === value)?.[1];
/** Picks an option the way a person does: open the list, click the row. */
const choose = async (user: User, field: HTMLElement, value: string) => {
  await user.click(field);
  await user.click(screen.getByRole('listbox').querySelector(`[data-value="${value}"]`) as HTMLElement);
};
const posted = (container: HTMLElement) =>
  [...new FormData(container.querySelector('form') as HTMLFormElement).entries()].map(([k, v]) => `${k}=${String(v)}`).sort();

// 4a310717 — the switch is called "Annual Leave" now, and what it means stands behind its "i"; it is still read out with the
// switch, so it is asserted as the switch's own description. Behaviour and posted fields are unchanged.
describe('§A the "Annual Leave" switch — five states, each says what is true', () => {
  it('ON (recorded as Annual Leave): checked, editable, posts its marker and 1', () => {
    const view = mount(NOT_EARNED, facts({ annualSwitch: 'on' }));
    expect(theSwitch()).toHaveAttribute('aria-checked', 'true');
    expect(theSwitch()).toBeEnabled();
    expect(screen.getByTestId('annual-leave-switch')).toHaveTextContent(S.annualLeaveSwitchOnHelp);
    expect(posted(view.container)).toEqual(expect.arrayContaining(['annualLeaveRendered=1', 'isAnnualLeave=1']));
  });

  it('OFF with no Annual Leave anywhere: unchecked, editable, posts 0', () => {
    const view = mount(NOT_EARNED, facts());
    expect(theSwitch()).toHaveAttribute('aria-checked', 'false');
    expect(theSwitch()).toBeEnabled();
    expect(screen.getByTestId('annual-leave-switch')).toHaveTextContent(S.annualLeaveSwitchOffHelp);
    expect(posted(view.container)).toEqual(expect.arrayContaining(['annualLeaveRendered=1', 'isAnnualLeave=0']));
  });

  it('OFF while another type IS Annual Leave: locked, names it (the mockup’s sentence), posts NO marker', () => {
    const view = mount(NOT_EARNED, facts({ otherAnnualLeaveTypeNames: [THEIR_ANNUAL] }));
    expect(theSwitch()).toBeDisabled();
    expect(screen.getByTestId('annual-leave-switch')).toHaveTextContent(`Annual Leave is already set on ${THEIR_ANNUAL}.`);
    expect(posted(view.container).some((p) => p.startsWith('annualLeaveRendered') || p.startsWith('isAnnualLeave'))).toBe(false);
  });

  it('BY CODE (unclassified, the seeded code): shown on, locked, no marker', async () => {
    const user = userEvent.setup();
    const view = mount(EARNED_MONTHLY, facts({ annualSwitch: 'by_code' }));
    expect(theSwitch()).toHaveAttribute('aria-checked', 'true');
    expect(theSwitch()).toBeDisabled();
    expect(screen.getByTestId('annual-leave-switch')).toHaveTextContent(S.annualLeaveSwitchByCodeHelp);
    expect(posted(view.container).some((p) => p.startsWith('annualLeaveRendered'))).toBe(false);
    // Annual Leave by code may earn: nothing about the method is locked.
    expect(await disabledIn(user, methodField(), 'monthly')).toBe(false);
  });

  it('OTHER ROLE (Sick, Maternity…): shown off, locked, no marker', () => {
    const view = mount(NOT_EARNED, facts({ annualSwitch: 'other_role' }));
    expect(theSwitch()).toHaveAttribute('aria-checked', 'false');
    expect(theSwitch()).toBeDisabled();
    expect(screen.getByTestId('annual-leave-switch')).toHaveTextContent(S.annualLeaveSwitchOtherRoleHelp);
    expect(posted(view.container).some((p) => p.startsWith('annualLeaveRendered'))).toBe(false);
  });
});

const METHODS = [
  ['monthly', false],
  ['daily', false],
  ['yearly', false],
];

describe('§B the switch and the method are independent, and one save carries both', () => {
  it('on Annual Leave the three methods are enabled, and no note is drawn', async () => {
    const user = userEvent.setup();
    mount(EARNED_MONTHLY, facts({ annualSwitch: 'on' }));
    expect(await offeredBy(user, methodField())).toEqual(METHODS);
    expect(screen.queryByTestId('earning-stranded')).toBeNull();
    expect(screen.queryByTestId('earning-warning')).toBeNull();
  });

  it('switching ON and choosing Monthly Accrual are posted together', async () => {
    const user = userEvent.setup();
    const view = mount(NOT_EARNED);
    await user.click(theSwitch());
    expect(theSwitch()).toHaveAttribute('aria-checked', 'true');
    await choose(user, methodField(), 'monthly');
    // 2e1666ba rev 4 — the credit day is a choice now, the 1st by default (no day was stored: NULL, which is day 1).
    expect(screen.getByRole('combobox', { name: S.creditOn })).toHaveTextContent(S.monthStart);
    // 3ac01b97 — the card has no Save of its own: the tab's one Save sends exactly what this form posts, in one save.
    expect(screen.queryByRole('button', { name: en.admin.leave.save })).toBeNull();
    const fd = new FormData(view.container.querySelector('form') as HTMLFormElement);
    expect(fd.get('annualLeaveRendered')).toBe('1');
    expect(fd.get('isAnnualLeave')).toBe('1');
    expect(fd.get('method')).toBe('earned_monthly');
    expect(fd.get('accrualDay')).toBe('');
  });

  it('54667f1a — Annual Leave that earns can be switched off, and goes on earning: r299 held the switch here', async () => {
    const user = userEvent.setup();
    const view = mount(EARNED_MONTHLY, facts({ annualSwitch: 'on' }));
    expect(theSwitch()).toBeEnabled();
    expect(theSwitch()).toHaveAccessibleDescription(S.annualLeaveSwitchOnHelp);
    await user.click(theSwitch());
    expect(posted(view.container)).toEqual(expect.arrayContaining(['isAnnualLeave=0', 'method=earned_monthly']));
    expect(methodField()).toHaveTextContent(S.earningByMonth);
  });
});

describe('§C another leave type, given up front, opens on Yearly Accrual and may choose any method', () => {
  it('Yearly Accrual is chosen, the three are offered, and the stored value is re-posted VERBATIM', async () => {
    const user = userEvent.setup();
    const view = mount(NOT_EARNED, facts({ otherAnnualLeaveTypeNames: [THEIR_ANNUAL] }));
    expect(methodField()).toHaveTextContent(S.earningYearly);
    expect(screen.getByRole('combobox', { name: S.creditOn })).toHaveTextContent(S.yearStart);
    expect(await offeredBy(user, methodField())).toEqual(METHODS);
    expect(posted(view.container)).toContain('method=grant_on_hire_prorated');
    expect(posted(view.container)).not.toContain('earningChosen=1');
  });

  it('a type never configured keeps its Not configured placeholder', async () => {
    const user = userEvent.setup();
    const view = mount({ accrualMethod: null, accrualUnconfigured: '2026-01-01T00:00:00.000Z' }, facts({ annualSwitch: 'other_role' }));
    expect(methodField()).toHaveTextContent(S.earningNotConfigured);
    expect(await offeredBy(user, methodField())).toEqual([['', false], ...METHODS]);
    expect(posted(view.container)).toContain('method=');
  });
});

describe('§D a stored method that is NOT IN USE is shown, noted, and re-posted VERBATIM — never started by itself', () => {
  it('Monthly Accrual stored before other leave types could earn', () => {
    const view = mount(EARNED_MONTHLY, facts({ annualSwitch: 'other_role', notInUse: true }));
    expect(methodField()).toHaveTextContent('Monthly Accrual (not in use)');
    expect(screen.getByTestId('earning-stranded').textContent).toBe(
      'MC is set to Monthly Accrual, but this is not in use: no run adds days for it. It stays exactly like this when you ' +
        'save. To give days, choose a method from the list.',
    );
    expect(posted(view.container)).toEqual(expect.arrayContaining(['method=earned_monthly', 'accrualDay=1']));
    expect(posted(view.container)).not.toContain('earningChosen=1');
  });

  it('choosing the same method starts it: the note goes and the choice is said to the server', async () => {
    const user = userEvent.setup();
    const view = mount(EARNED_MONTHLY, facts({ notInUse: true }));
    expect(await offeredBy(user, methodField())).toEqual([['legacy', false], ...METHODS]);
    await choose(user, methodField(), 'monthly');
    expect(screen.queryByTestId('earning-stranded')).toBeNull();
    expect(posted(view.container)).toEqual(expect.arrayContaining(['method=earned_monthly', 'earningChosen=1']));
    // A choice made by mistake can be taken back.
    await choose(user, methodField(), 'legacy');
    expect(screen.getByTestId('earning-stranded')).toBeInTheDocument();
    expect(posted(view.container)).not.toContain('earningChosen=1');
  });

  it.each(['other_role', 'off'] as const)(
    'a LEGACY stored earned method (%s) is noted, named, re-posted verbatim — and replaceable',
    async (annualSwitch) => {
      const user = userEvent.setup();
      const view = mount({ accrualMethod: 'earned_quarterly' }, facts({ annualSwitch, notInUse: true }));
      expect(screen.getByTestId('earning-stranded')).toBeInTheDocument();
      expect(posted(view.container)).toContain('method=earned_quarterly');
      // The select, not the read-only span, and not the legacy note that says "shown here read-only".
      expect(methodField()).toHaveTextContent(en.admin.leave.earnedMethodQuarterly);
      expect(view.container.textContent).not.toContain(S.earningLegacyMethodNote);
      expect(await offeredBy(user, methodField())).toEqual([['legacy', false], ...METHODS]);
      // THE FIX THE NOTE NAMES, APPLIED.
      await choose(user, methodField(), 'yearly');
      expect(screen.queryByTestId('earning-stranded')).toBeNull();
      expect(posted(view.container)).toContain('method=grant_on_hire_prorated');
      expect(posted(view.container)).not.toContain('method=earned_quarterly');
    },
  );

  it('an UNCONFIGURED type holding a legacy earned method offers Not configured, selected', async () => {
    const user = userEvent.setup();
    const view = mount(
      { accrualMethod: 'earned_quarterly', accrualUnconfigured: '2026-01-01T00:00:00.000Z' },
      facts({ annualSwitch: 'other_role', notInUse: true }),
    );
    expect(methodField()).toHaveTextContent(S.earningNotConfigured);
    expect(await offeredBy(user, methodField())).toEqual([['', false], ['legacy', false], ...METHODS]);
    // Exactly what the known branch posts on its placeholder: the method field empty, the marker untouched.
    expect(posted(view.container)).toContain('method=');
  });

  it.each(['on', 'by_code'] as const)(
    'ANNUAL LEAVE (%s) on a legacy method keeps the read-only branch exactly as before',
    (annualSwitch) => {
      const view = mount({ accrualMethod: 'earned_quarterly' }, facts({ annualSwitch }));
      expect(screen.queryByRole('combobox', { name: S.earningMethodLabel })).toBeNull();
      expect(view.container.textContent).toContain('earned_quarterly');
      expect(view.container.textContent).toContain(S.earningLegacyMethodNote);
      expect(posted(view.container)).toContain('method=earned_quarterly');
      expect(screen.queryByTestId('earning-stranded')).toBeNull();
    },
  );

  it('an unknown stored value that is NOT an earned method stays read-only on any type', () => {
    const view = mount({ accrualMethod: 'hand_crafted_value' }, facts({ annualSwitch: 'other_role' }));
    expect(screen.queryByRole('combobox', { name: S.earningMethodLabel })).toBeNull();
    expect(view.container.textContent).toContain(S.earningLegacyMethodNote);
    expect(posted(view.container)).toContain('method=hand_crafted_value');
  });

  it('switching Annual Leave on is the other way to use a stored method: the note goes', async () => {
    const user = userEvent.setup();
    mount(EARNED_MONTHLY, facts({ notInUse: true }));
    await user.click(theSwitch());
    expect(theSwitch()).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByTestId('earning-stranded')).toBeNull();
  });
});

describe('§E all six catalogues render real sentences', () => {
  it.each(LOCALES.map(([loc, m]) => [loc, m] as const))('%s — switch, note and legacy method', (loc, messages) => {
    const views = [
      mount(NOT_EARNED, facts({ otherAnnualLeaveTypeNames: [THEIR_ANNUAL] }), loc, messages as Record<string, unknown>),
      mount(EARNED_MONTHLY, facts({ annualSwitch: 'other_role', notInUse: true }), loc, messages as Record<string, unknown>),
    ];
    const [other, stranded] = views.map((v) => v.container);
    for (const [where, text] of [
      ['switch', within(other).getByTestId('annual-leave-switch').textContent],
      ['stranded note', within(stranded).getByTestId('earning-stranded').textContent],
    ] as const) {
      expect(text, `${loc}: ${where}`).not.toMatch(/MISSING_MESSAGE|FORMATTING_ERROR|\{(names|type|method)\}/);
      expect((text ?? '').trim().length, `${loc}: ${where} empty`).toBeGreaterThan(10);
    }
    expect(within(other).getByTestId('annual-leave-switch').textContent, `${loc}: lost the tenant's name`).toContain(THEIR_ANNUAL);
    const words = (messages as unknown as typeof en).admin.leave.subStep;
    expect(within(stranded).getByTestId('earning-stranded').textContent, `${loc}: lost this type's name`).toContain(THIS_TYPE);
    expect(within(stranded).getByTestId('earning-stranded').textContent, `${loc}: lost the method`).toContain(words.earningByMonth);
    for (const v of views) v.unmount();
    // r299 fix pass — the replaceable LEGACY method names itself from the catalogue, never as a raw key path.
    const legacy = mount({ accrualMethod: 'earned_quarterly' }, facts({ annualSwitch: 'other_role', notInUse: true }), loc, messages as Record<string, unknown>);
    const legacyLabel = (messages as unknown as { admin: { leave: { earnedMethodQuarterly: string } } }).admin.leave.earnedMethodQuarterly;
    // The chosen legacy option is what the closed field shows.
    expect(within(legacy.container).getAllByRole('combobox')[0]!.textContent, `${loc}: legacy option`).toContain(legacyLabel);
    expect(legacyLabel, `${loc}: legacy label`).not.toMatch(/MISSING_MESSAGE|admin\.leave/);
    legacy.unmount();
  });
});
