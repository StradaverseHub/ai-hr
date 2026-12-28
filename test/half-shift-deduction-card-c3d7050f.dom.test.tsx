/**
 * Board c3d7050f: the checkbox "Allow Full-Day Deduction for Half-Day Shifts" inside Allowed Durations (Leave Configuration,
 * Application Rules), RENDERED:
 *   · under the four durations, off by default, with one help line; the tab's one Save sends it under its own marker;
 *   · a leave type that counts calendar days: greyed out with the reason, and saving the card sends neither marker nor box;
 *   · the company note: how many companies have the company setting on, with the link to Special Setting; none, no note;
 *   · the folded section says when it is ticked.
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
vi.mock('../app/admin/leave-config/types/approval-rules-actions', () => ({
  saveLeaveTypeApprovalRulesAction: vi.fn(),
  convertLeaveApprovalAssignmentsAction: vi.fn(),
  previewLeaveTypeApprovalAction: vi.fn(),
  searchLeaveRuleEmployeesAction: vi.fn(),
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
const HREF = '/admin/leave-config/special-setting';

afterEach(cleanup);

function mount(over: Partial<LeaveTypeTabsData> = {}, locale: Locale = 'en') {
  const errors: string[] = [];
  const saveTab = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" onError={(e) => { errors.push(e.message); }}
      messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      <LeaveTypeTabs
        type={replacementLeaveType({ name: 'Fictional Study Leave', code: 'STUDY_FIC', role: null, yearCycleOverride: 'c2c', durations: ['full_day', 'half_day_am'], ...over })}
        sweep={{ leaveTypeName: 'Fictional Study Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [] }}
        orgAssignmentOptions={{}}
        balanceSourceOptions={[]}
        view="application"
        updateTypeAction={() => {}}
        setTypeRulesAction={() => {}}
        saveTabAction={saveTab}
      />
    </NextIntlClientProvider>,
  );
  const section = screen.getByTestId('step1-allowed-durations');
  const form = section.querySelector('form') as HTMLFormElement;
  const box = form.querySelector('input[name="halfShiftFullDeduction"]') as HTMLInputElement;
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
  return { section, form, box, posts, save, errors, summary: () => screen.getByTestId('step1-allowed-durations-summary').textContent };
}

describe('c3d7050f · a leave type that counts working days', () => {
  it('the box stands under the four durations, off, named by its label and explained by its help line', () => {
    const { form, box, summary, errors } = mount();
    expect([...form.querySelectorAll('input[type="checkbox"]')].map((el) => el.closest('label')!.textContent)).toEqual(['Full day', 'First Half', 'Second Half', 'Hourly', LABEL]);
    expect(box.checked).toBe(false);
    expect(box.disabled).toBe(false);
    expect(document.getElementById(box.getAttribute('aria-describedby')!)!.textContent).toBe('Full-day leave on a half-day shift deducts 1 day instead of 0.5.');
    expect(summary()).toBe('Full day, First Half');
    expect(errors).toEqual([]);
  });

  it('ticking sends the box with the card, under its own marker', async () => {
    const user = userEvent.setup();
    const { box, save } = mount();
    await user.click(box);
    const sent = await save(user);
    expect(sent.slice(2)).toEqual(['durations=1', 'duration=half_day_am', 'halfShift=1', 'halfShiftFullDeduction=on']);
  });

  it('unticking sends the marker alone, which reads as off', async () => {
    const user = userEvent.setup();
    const { box, save, summary } = mount({ halfShiftFullDeduction: true });
    expect(box.checked).toBe(true);
    expect(summary()).toBe('Full day, First Half · Half-day shift deducts 1 day');
    await user.click(box);
    expect((await save(user)).slice(2)).toEqual(['durations=1', 'duration=half_day_am', 'halfShift=1']);
  });

  it('the choice that counts is the saved one: picking another Leave Duration Calculation above changes nothing here yet', async () => {
    const user = userEvent.setup();
    const { box, section } = mount();
    const calendar = document.querySelector('input[name="countingValue"][value="calendar_days"]') as HTMLInputElement;
    await user.click(calendar);
    expect(calendar.checked).toBe(true);
    expect(box.disabled).toBe(false);
    expect(section.textContent).toContain(en.admin.leave.halfShiftHelp);
  });
});

describe('c3d7050f · a leave type that counts calendar days', () => {
  it.each([true, false])('greyed out with the reason (stored: %s); saving the card sends neither the marker nor the box', async (stored) => {
    const user = userEvent.setup();
    const { form, box, posts, save, section, summary } = mount({ counting: 'calendar_days', halfShiftFullDeduction: stored, halfShiftCompanies: { count: 2, href: HREF } });
    expect(box.disabled).toBe(true);
    expect(box.checked).toBe(stored);
    expect(section.textContent).toContain('Not needed: this leave type counts calendar days, so every date already deducts 1 day.');
    expect(section.textContent).not.toContain(en.admin.leave.halfShiftHelp);
    expect(screen.queryByTestId('half-shift-company-note'), 'no company note').toBeNull();
    expect(summary()).toBe('Full day, First Half');
    expect(posts().filter((entry) => entry.startsWith('halfShift'))).toEqual([]);
    await user.click(form.querySelector('input[name="duration"][value="hourly"]') as HTMLInputElement);
    expect((await save(user)).slice(2)).toEqual(['durations=1', 'duration=half_day_am', 'duration=hourly']);
  });
});

describe('c3d7050f · the company note', () => {
  it.each([[1, 'Already on for every leave type in 1 company.'], [3, 'Already on for every leave type in 3 companies.']] as const)('%d: says so, with the link to Special Setting', (count, words) => {
    mount({ halfShiftCompanies: { count, href: HREF } });
    const note = screen.getByTestId('half-shift-company-note');
    expect(note.textContent).toBe(`${words} Special Setting`);
    expect(within(note).getByRole('link', { name: 'Special Setting' }).getAttribute('href')).toBe(HREF);
  });
  it('no company has it on: no note', () => {
    mount({ halfShiftCompanies: { count: 0, href: HREF } });
    expect(screen.queryByTestId('half-shift-company-note')).toBeNull();
  });
});

describe('c3d7050f · six languages', () => {
  it.each(LOCALES)('%s: every sentence is there in its own words', (locale) => {
    const m = RAW[locale].admin.leave;
    const working = mount({ halfShiftFullDeduction: true, halfShiftCompanies: { count: 2, href: HREF } }, locale);
    expect(working.section.textContent).toContain(m.halfShiftLabel);
    expect(working.section.textContent).toContain(m.halfShiftHelp);
    expect(working.summary()).toContain(m.halfShiftSummary);
    expect(screen.getByTestId('half-shift-company-note').textContent).toMatch(/2/);
    expect(screen.getByTestId('half-shift-company-note').textContent).not.toMatch(/[[\]{}]/);
    expect(working.errors).toEqual([]);
    cleanup();
    const calendar = mount({ counting: 'calendar_days' }, locale);
    expect(calendar.section.textContent).toContain(m.halfShiftNotNeeded);
    expect(calendar.errors).toEqual([]);
    if (locale !== 'en') {
      for (const key of ['halfShiftLabel', 'halfShiftHelp', 'halfShiftNotNeeded', 'halfShiftCompanies', 'halfShiftSummary'] as const) expect(m[key], key).not.toBe(en.admin.leave[key]);
    }
  });
});
