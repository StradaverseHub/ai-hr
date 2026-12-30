/**
 * Board c3d7050f: the checkbox "Allow Full-Day Deduction for Half-Day Shifts" (Leave Configuration, Application Rules),
 * RENDERED. 54667f1a moved it from Allowed Durations, which is gone, to Leave Duration Calculation, and (revision 2) made it the
 * one setting of every company:
 *   · under the Count choice, off by default: its heading and the tick, and no other words; no company is named;
 *   · shown only while working days count, also before that choice is saved; hidden, the tab sends neither marker nor box, so what
 *     is stored stays, and it is there again when the choice is changed back;
 *   · the card is open, so the box itself says whether it is ticked; no summary repeats it.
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
      />
    </NextIntlClientProvider>,
  );
  const section = screen.getByTestId('step1-duration-calculation');
  const box = section.querySelector('input[name="halfShiftFullDeduction"]') as HTMLInputElement;
  const form = box.closest('form') as HTMLFormElement;
  /** The heading and the tick, with everything they are drawn in. */
  const group = box.closest('fieldset') as HTMLFieldSetElement;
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
  return { section, form, box, group, posts, save, errors };
}

describe('c3d7050f · a leave type that counts working days', () => {
  it('the box stands under the Count choice in an open card, off, named by its label, under its heading and nothing else', () => {
    const { section, form, box, group, errors } = mount();
    expect([...form.querySelectorAll('input[type="checkbox"]')].map((el) => el.closest('label')!.textContent)).toEqual([LABEL]);
    expect(section.closest('details'), 'not folded away').toBeNull();
    const count = section.querySelector('select[name="countingValue"]') as HTMLSelectElement;
    expect(count.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING, 'after the choice it follows').toBeTruthy();
    expect(screen.queryByTestId('step1-allowed-durations'), 'the card it stood in').toBeNull();
    expect([box.checked, box.disabled, group.hidden]).toEqual([false, false, false]);
    expect(group.textContent).toBe(`${en.admin.leave.halfShiftHeading}${LABEL}`);
    expect(screen.getByRole('group', { name: en.admin.leave.halfShiftHeading })).toBe(group);
    // "Company Holiday", one of the days below it, is the only company on the card: no choice of companies.
    expect(section.textContent!.replace('Company Holiday', '')).not.toMatch(/compan/i);
    expect(within(section).queryByRole('button', { name: /change/i })).toBeNull();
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

  it('54667f1a · it follows the choice above it, before that is saved: gone for calendar days, and back as it was', async () => {
    const user = userEvent.setup();
    const { box, group, section, posts } = mount({ halfShiftFullDeduction: true });
    const count = section.querySelector('select[name="countingValue"]') as HTMLSelectElement;
    await user.selectOptions(count, 'calendar_days');
    expect(group.hidden).toBe(true);
    expect(posts().filter((entry) => entry.startsWith('halfShift')), 'nothing is sent, so what is stored stays').toEqual([]);
    await user.selectOptions(count, 'working_days');
    expect(group.hidden).toBe(false);
    expect([box.checked, box.matches(':disabled')]).toEqual([true, false]);
    expect(posts().filter((entry) => entry.startsWith('halfShift'))).toEqual(['halfShift=1', 'halfShiftFullDeduction=on']);
  });
});

describe('c3d7050f · a leave type that counts calendar days', () => {
  it.each([true, false])('54667f1a · it is not on the page (stored: %s); saving the tab sends neither the marker nor the box', async (stored) => {
    const user = userEvent.setup();
    const { box, group, posts, save } = mount({ counting: 'calendar_days', halfShiftFullDeduction: stored });
    expect(group.hidden).toBe(true);
    expect(box.checked).toBe(stored);
    expect(screen.queryByRole('checkbox', { name: LABEL })).toBeNull();
    expect(posts().filter((entry) => entry.startsWith('halfShift'))).toEqual([]);
    await user.type(document.querySelector('input[name="minAdvanceDays"]') as HTMLInputElement, '3');
    expect((await save(user)).filter((entry) => entry.startsWith('halfShift'))).toEqual([]);
  });

  it('54667f1a · changed to working days, the box comes as it is stored and is saved with the choice', async () => {
    const user = userEvent.setup();
    const { box, section, posts } = mount({ counting: 'calendar_days', halfShiftFullDeduction: false });
    await user.selectOptions(section.querySelector('select[name="countingValue"]') as HTMLSelectElement, 'working_days');
    expect(box.checked).toBe(false);
    await user.click(box);
    expect(posts().slice(2)).toEqual(['halfShift=1', 'halfShiftFullDeduction=on']);
  });
});

describe('c3d7050f · six languages', () => {
  it.each(LOCALES)('%s: the heading and the tick are there in its own words', (locale) => {
    const m = RAW[locale].admin.leave;
    const working = mount({ halfShiftFullDeduction: true }, locale);
    expect(working.group.textContent).toBe(`${m.halfShiftHeading}${m.halfShiftLabel}`);
    expect(working.errors).toEqual([]);
    if (locale !== 'en') {
      for (const key of ['halfShiftLabel', 'halfShiftHeading'] as const) expect(m[key], key).not.toBe(en.admin.leave[key]);
    }
  });
});
