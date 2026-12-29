/**
 * Board c3d7050f: the checkbox "Allow Full-Day Deduction for Half-Day Shifts" (Leave Configuration, Application Rules),
 * RENDERED. 54667f1a (D7) moved it from Allowed Durations, which is gone, to Leave Duration Calculation, and changed nothing else:
 *   · under the Count choice, off by default, with one help line; the tab's one Save sends it under its own marker;
 *   · a leave type that counts calendar days: greyed out with the reason, and saving the tab sends neither marker nor box;
 *   · the card is open, so the box itself says whether it is ticked; no summary repeats it.
 * a708233b: the company setting stands under the box as a line with a Change button, which took the place of the note and its
 * link to Special Setting (test/half-day-companies-a708233b.dom.test.tsx).
 * The harness follows test/69d66f90-leave-policy-one-page.dom.test.tsx. Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
}));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const LABEL = 'Allow Full-Day Deduction for Half-Day Shifts';
const COMPANIES = [{ id: 'c-1', name: 'Fictional Alpha Sdn Bhd', on: true }, { id: 'c-2', name: 'Fictional Beta Sdn Bhd', on: true }];

afterEach(cleanup);

function mount(over: Partial<LeaveTypeTabsData> = {}, locale: Locale = 'en') {
  const errors: string[] = [];
  const saveTab = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" onError={(e) => { errors.push(e.message); }}
      messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      <LeaveTypeTabs
        type={replacementLeaveType({ name: 'Fictional Study Leave', code: 'STUDY_FIC', role: null, yearCycleOverride: 'c2c', ...over })}
        sweep={{ leaveTypeName: 'Fictional Study Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }}
        checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
        view="application"
        updateTypeAction={() => {}}
        setTypeRulesAction={() => {}}
        saveTabAction={saveTab}
        halfDayCompanies={COMPANIES}
        saveHalfDayCompaniesAction={async () => ({ ok: true })}
      />
    </NextIntlClientProvider>,
  );
  const section = screen.getByTestId('step1-duration-calculation');
  const box = section.querySelector('input[name="halfShiftFullDeduction"]') as HTMLInputElement;
  const form = box.closest('form') as HTMLFormElement;
  /** What the box is explained by: the line that is read out. The other sentence only holds its room, hidden (54667f1a). */
  const help = () => [...document.getElementById(box.getAttribute('aria-describedby')!)!.querySelectorAll('span span')]
    .filter((el) => el.getAttribute('aria-hidden') !== 'true').map((el) => el.textContent);
  const posts = () => [...new FormData(form).entries()].map(([k, v]) => `${k}=${String(v)}`);
  const save = async (user: ReturnType<typeof userEvent.setup>) => {
    const button = within(screen.getByTestId('tab-save-bar')).getByRole('button', { name: en.admin.leave.save }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    await user.click(button);
    await waitFor(() => expect(saveTab).toHaveBeenCalled());
    const [{ tab, cards }] = saveTab.mock.calls.at(-1)!;
    expect(tab).toBe('application');
    expect(cards).toHaveLength(1);
    return 'entries' in cards[0] ? cards[0].entries.map(([k, v]) => `${k}=${v}`) : [];
  };
  return { section, form, box, help, posts, save, errors };
}

describe('c3d7050f · a leave type that counts working days', () => {
  it('the box stands under the Count choice in an open card, off, named by its label and explained by its help line', () => {
    const { section, form, box, help, errors } = mount();
    expect([...form.querySelectorAll('input[type="checkbox"]')].map((el) => el.closest('label')!.textContent)).toEqual([LABEL]);
    expect(section.closest('details'), 'not folded away').toBeNull();
    const count = section.querySelector('select[name="countingValue"]') as HTMLSelectElement;
    expect(count.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING, 'after the choice it follows').toBeTruthy();
    expect(screen.queryByTestId('step1-allowed-durations'), 'the card it stood in').toBeNull();
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(false);
    expect(help()).toEqual(['Full-day leave on a half-day shift deducts 1 day instead of 0.5.']);
    expect(errors).toEqual([]);
  });

  it('ticking sends the box with the card, under its own marker', async () => {
    const user = userEvent.setup();
    const { box, save } = mount();
    await user.click(box);
    const sent = await save(user);
    expect(sent.slice(2)).toEqual(['halfShift=1', 'halfShiftFullDeduction=on']);
  });

  it('unticking sends the marker alone, which reads as off', async () => {
    const user = userEvent.setup();
    const { box, save } = mount({ halfShiftFullDeduction: true });
    expect(box.checked).toBe(true);
    await user.click(box);
    expect((await save(user)).slice(2)).toEqual(['halfShift=1']);
  });

  it('54667f1a · it follows the choice above it, now in the same card, before that is saved: greyed out for calendar days, and back again', async () => {
    const user = userEvent.setup();
    const { box, help, section, posts } = mount({ halfShiftFullDeduction: true });
    const count = section.querySelector('select[name="countingValue"]') as HTMLSelectElement;
    await user.selectOptions(count, 'calendar_days');
    expect(box.disabled).toBe(true);
    expect(help()).toEqual([en.admin.leave.halfShiftNotNeeded]);
    expect(box.checked, 'what is stored stays on view').toBe(true);
    expect(posts().filter((entry) => entry.startsWith('halfShift')), 'and is kept: nothing is sent').toEqual([]);
    await user.selectOptions(count, 'working_days');
    expect(box.disabled).toBe(false);
    expect(help()).toEqual([en.admin.leave.halfShiftHelp]);
    expect(box.checked).toBe(true);
  });
});

describe('c3d7050f · a leave type that counts calendar days', () => {
  it.each([true, false])('greyed out with the reason (stored: %s); saving the tab sends neither the marker nor the box', async (stored) => {
    const user = userEvent.setup();
    const { box, help, posts, save } = mount({ counting: 'calendar_days', halfShiftFullDeduction: stored });
    expect(box.disabled).toBe(true);
    expect(box.checked).toBe(stored);
    expect(help()).toEqual(['Not needed: this leave type counts calendar days, so every date already deducts 1 day.']);
    expect(posts().filter((entry) => entry.startsWith('halfShift'))).toEqual([]);
    await user.type(document.querySelector('input[name="minAdvanceDays"]') as HTMLInputElement, '3');
    expect((await save(user)).filter((entry) => entry.startsWith('halfShift'))).toEqual([]);
  });
});

describe('c3d7050f · six languages', () => {
  it.each(LOCALES)('%s: every sentence is there in its own words', (locale) => {
    const m = RAW[locale].admin.leave;
    const working = mount({ halfShiftFullDeduction: true }, locale);
    expect(working.section.textContent).toContain(m.halfShiftLabel);
    expect(working.help()).toEqual([m.halfShiftHelp]);
    expect(working.section.textContent).toContain(m.halfShiftHeading);
    expect(working.errors).toEqual([]);
    cleanup();
    const calendar = mount({ counting: 'calendar_days' }, locale);
    expect(calendar.help()).toEqual([m.halfShiftNotNeeded]);
    expect(calendar.errors).toEqual([]);
    if (locale !== 'en') {
      for (const key of ['halfShiftLabel', 'halfShiftHelp', 'halfShiftNotNeeded', 'halfShiftHeading'] as const) expect(m[key], key).not.toBe(en.admin.leave[key]);
    }
  });
});
