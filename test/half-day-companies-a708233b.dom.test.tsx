/**
 * Board a708233b: Half-day deduction, the company setting, as a line with a Change button in the Allowed Durations card of
 * Application Rules (app/admin/leave-config/types/half-day-companies.tsx), RENDERED:
 *   · the line is there with none on, some on and all on, and for a leave type that counts calendar days: it is the only place
 *     to switch the setting on;
 *   · Change opens a dialog that starts from what is stored; one Save sends the WHOLE choice, the companies a search hides
 *     included, and none ticked is sent as an empty choice;
 *   · Select all and Clear all touch the companies on screen only;
 *   · a refusal is shown in the dialog with every tick kept; Cancel and a second opening start from what is stored;
 *   · it is not part of the card: opening it, ticking and saving never mark the card as changed, and the card's Save never
 *     sends a company.
 * What the save writes, and for whom, is proved against the database in test/half-day-companies-scope-a708233b.test.ts.
 * Fictional data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';

const nav = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ replace: nav.replace, push: nav.push, refresh: nav.refresh, prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }),
  usePathname: () => '/admin/leave-config/types',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('sonner', () => ({ toast: { success: nav.success, error: nav.error } }));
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
import { HalfDayCompanies, type HalfDayCompany, type SaveHalfDayCompanies } from '../app/admin/leave-config/types/half-day-companies';
import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { replacementLeaveType } from './helpers/follow-rl-credit-screens';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];

beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);

const COMPANIES: HalfDayCompany[] = [
  { id: 'c-alpha', name: 'Fictional Alpha Sdn Bhd', on: true },
  { id: 'c-beta', name: 'Fictional Beta Sdn Bhd', on: false },
  { id: 'c-gamma', name: 'Fictional Gamma Trading', on: true },
  { id: 'c-delta', name: 'Fictional Delta Trading', on: false },
];
const none = COMPANIES.map((c) => ({ ...c, on: false }));

/** What each save was given, as the server action reads it: every field, in order. */
const fieldsOf = (save: { mock: { calls: [FormData][] } }) => save.mock.calls.map(([form]) => [...form.entries()].map(([k, v]) => `${k}=${String(v)}`));
const Shell = ({ locale = 'en', errors = [], children }: { locale?: Locale; errors?: string[]; children: ReactNode }) => (
  <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" onError={(e) => { errors.push(e.message); }}
    messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
    {children}
  </NextIntlClientProvider>
);

function mount(companies: HalfDayCompany[], answer: SaveHalfDayCompanies = async () => ({ ok: true }), locale: Locale = 'en') {
  const errors: string[] = [];
  const save = vi.fn<SaveHalfDayCompanies>(answer);
  const view = render(<Shell locale={locale} errors={errors}><HalfDayCompanies companies={companies} saveAction={save} /></Shell>);
  const redraw = (next: HalfDayCompany[]) => view.rerender(<Shell locale={locale} errors={errors}><HalfDayCompanies companies={next} saveAction={save} /></Shell>);
  return { save, errors, redraw, user: userEvent.setup() };
}
const state = () => screen.getByTestId('half-day-companies-state').textContent;
const change = () => screen.getByTestId('half-day-companies-change');
const dialog = () => screen.getByTestId('half-day-companies-dialog');
const boxes = () => within(screen.getByTestId('half-day-companies-list')).queryAllByRole('checkbox') as HTMLInputElement[];
const names = () => boxes().map((box) => box.closest('label')!.textContent);
const ticked = () => boxes().filter((box) => box.checked).map((box) => box.closest('label')!.textContent);
const box = (name: string) => within(dialog()).getByRole('checkbox', { name }) as HTMLInputElement;
const saveButton = () => screen.getByTestId('half-day-companies-save');
async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(change());
  return screen.findByTestId('half-day-companies-dialog');
}

describe('a708233b · the line', () => {
  it.each([
    ['none on', none, 'Not switched on for any company.'],
    ['one on', none.map((c, i) => ({ ...c, on: i === 0 })), 'Already on for every leave type in 1 company.'],
    ['two on', COMPANIES, 'Already on for every leave type in 2 companies.'],
    ['all on', COMPANIES.map((c) => ({ ...c, on: true })), 'Already on for every leave type in 4 companies.'],
  ] as const)('%s: says so, with Change beside it', (_name, companies, words) => {
    mount([...companies]);
    expect(screen.getByTestId('half-day-companies').textContent).toBe(`Half-day deduction${words}Change`);
    // The button is named with what it changes, and described by the line it changes.
    expect(change().getAttribute('aria-labelledby')!.split(' ').map((id) => document.getElementById(id)!.textContent).join(' ')).toBe('Change Half-day deduction');
    expect(document.getElementById(change().getAttribute('aria-describedby')!)!.textContent).toBe(words);
    expect(change().getAttribute('type'), 'it must not send a form').toBe('button');
  });

  it('an administrator of no company has nothing to change, so there is no line', () => {
    mount([]);
    expect(screen.queryByTestId('half-day-companies')).toBeNull();
  });
});

describe('a708233b · the dialog', () => {
  it('starts from what is stored, lists every company in the order given, and says what the ticks mean', async () => {
    const { user, errors } = mount(COMPANIES);
    expect(screen.queryByTestId('half-day-companies-dialog')).toBeNull();
    await open(user);
    expect(names()).toEqual(COMPANIES.map((c) => c.name));
    expect(ticked()).toEqual(['Fictional Alpha Sdn Bhd', 'Fictional Gamma Trading']);
    expect(screen.getByRole('dialog', { name: 'Half-day deduction' })).toBe(dialog());
    const text = dialog().textContent!;
    expect(text).toContain('In the companies ticked here, full-day leave on a half-day shift deducts 1 day, for every leave type.');
    expect(text).toContain(en.admin.leave.halfDayDeductionFrozenNote);
    expect(text).toContain('turns the rule off everywhere');
    expect(screen.getByTestId('half-day-companies-count').textContent).toBe('2 ticked');
    // Save first, then Cancel (the approved picture).
    const buttons = within(dialog()).getAllByRole('button').map((b) => b.textContent);
    expect(buttons.slice(-2)).toEqual(['Save', 'Cancel']);
    expect(errors).toEqual([]);
  });

  it('Save sends the whole choice under the one name the action reads, closes, says Saved, and keeps the frame', async () => {
    const { user, save } = mount(COMPANIES);
    await open(user);
    await user.click(box('Fictional Beta Sdn Bhd'));
    await user.click(box('Fictional Gamma Trading'));
    await user.click(saveButton());
    await waitFor(() => expect(screen.queryByTestId('half-day-companies-dialog')).toBeNull());
    expect(fieldsOf(save)).toEqual([['companyIds=c-alpha', 'companyIds=c-beta']]);
    expect(nav.success).toHaveBeenCalledTimes(1);
    expect(nav.success).toHaveBeenCalledWith('Saved');
    // The page below the frame is drawn again; never the whole application.
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(nav.refresh).not.toHaveBeenCalled();
    expect(document.activeElement, 'the keyboard is back on Change').toBe(change());
  });

  it('a company the search hides keeps its tick and is sent with the others', async () => {
    const { user, save } = mount(COMPANIES);
    await open(user);
    await user.type(within(dialog()).getByRole('searchbox', { name: 'Search companies' }), 'trading');
    expect(names()).toEqual(['Fictional Gamma Trading', 'Fictional Delta Trading']);
    await user.click(box('Fictional Delta Trading'));
    // Enter in the search box searches; it does not save.
    await user.type(within(dialog()).getByRole('searchbox', { name: 'Search companies' }), '{Enter}');
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByTestId('half-day-companies-count').textContent).toBe('3 ticked');
    await user.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(fieldsOf(save)).toEqual([['companyIds=c-alpha', 'companyIds=c-gamma', 'companyIds=c-delta']]);
  });

  it('Select all and Clear all change the companies on screen, and no others', async () => {
    const { user, save } = mount(COMPANIES);
    await open(user);
    const link = (name: string) => within(dialog()).getByRole('button', { name }) as HTMLButtonElement;
    await user.type(within(dialog()).getByRole('searchbox', { name: 'Search companies' }), 'trading');
    await user.click(link('Clear all'));
    expect(ticked()).toEqual([]);
    expect(link('Clear all').disabled, 'nothing on screen left to clear').toBe(true);
    await user.clear(within(dialog()).getByRole('searchbox', { name: 'Search companies' }));
    expect(ticked(), 'Alpha was hidden, so it keeps its tick').toEqual(['Fictional Alpha Sdn Bhd']);
    await user.click(link('Select all'));
    expect(ticked()).toEqual(COMPANIES.map((c) => c.name));
    expect(link('Select all').disabled).toBe(true);
    await user.type(within(dialog()).getByRole('searchbox', { name: 'Search companies' }), 'no such company');
    expect(names()).toEqual([]);
    expect(dialog().textContent).toContain(en.common.noSearchResults);
    expect([link('Select all').disabled, link('Clear all').disabled]).toEqual([true, true]);
    await user.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(fieldsOf(save)).toEqual([COMPANIES.map((c) => `companyIds=${c.id}`)]);
  });

  it('none ticked is a choice too: it is sent, as an empty one', async () => {
    const { user, save } = mount(COMPANIES);
    await open(user);
    await user.click(within(dialog()).getByRole('button', { name: 'Clear all' }));
    await user.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(fieldsOf(save)).toEqual([[]]);
    await waitFor(() => expect(state()).toBe('Not switched on for any company.'));
  });

  it('shows what was accepted until the page is drawn again with it, and then what the page says', async () => {
    const { user, redraw } = mount(none);
    await open(user);
    await user.click(box('Fictional Beta Sdn Bhd'));
    await user.click(saveButton());
    await waitFor(() => expect(state()).toBe('Already on for every leave type in 1 company.'));
    await open(user);
    expect(ticked(), 'opened again before the page is drawn').toEqual(['Fictional Beta Sdn Bhd']);
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    // Somebody else switched two more on in the meantime.
    redraw(COMPANIES.map((c) => ({ ...c, on: c.id !== 'c-alpha' })));
    expect(state()).toBe('Already on for every leave type in 3 companies.');
  });

  it.each([
    ['refused', async () => ({ ok: false as const, error: 'You do not have access to this record.' }), 'You do not have access to this record.'],
    ['not answered', async () => { throw new Error('network'); }, en.admin.leaveTypeList.checkFailed],
  ] as const)('%s: the reason is in the dialog, every tick is kept and nothing is called saved', async (_name, answer, words) => {
    const { user, save } = mount(COMPANIES, answer as SaveHalfDayCompanies);
    await open(user);
    await user.click(box('Fictional Beta Sdn Bhd'));
    await user.click(saveButton());
    await waitFor(() => expect(dialog().textContent).toContain(words));
    expect(ticked()).toEqual(['Fictional Alpha Sdn Bhd', 'Fictional Beta Sdn Bhd', 'Fictional Gamma Trading']);
    expect(nav.success).not.toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
    expect(state(), 'the line still says what is stored').toBe('Already on for every leave type in 2 companies.');
    // It can be tried again from where it stands.
    await user.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(fieldsOf(save)[1]).toEqual(fieldsOf(save)[0]);
  });

  it('Cancel changes nothing, and the next opening starts from what is stored', async () => {
    const { user, save } = mount(COMPANIES);
    await open(user);
    await user.click(within(dialog()).getByRole('button', { name: 'Clear all' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('half-day-companies-dialog')).toBeNull();
    await open(user);
    expect(ticked()).toEqual(['Fictional Alpha Sdn Bhd', 'Fictional Gamma Trading']);
    expect(save).not.toHaveBeenCalled();
  });

  it('while it saves, a second press sends nothing and the dialog stays', async () => {
    let finish = () => {};
    const { user, save } = mount(COMPANIES, () => new Promise((done) => { finish = () => done({ ok: true }); }));
    await open(user);
    await user.click(saveButton());
    await user.click(saveButton());
    await user.keyboard('{Escape}');
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('half-day-companies-dialog')).not.toBeNull();
    finish();
    await waitFor(() => expect(screen.queryByTestId('half-day-companies-dialog')).toBeNull());
  });
});

describe('a708233b · inside the Allowed Durations card', () => {
  function tabs(over: Partial<LeaveTypeTabsData>, companies: HalfDayCompany[] | undefined) {
    const saveTab = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
    const save = vi.fn<SaveHalfDayCompanies>(async () => ({ ok: true }));
    render(
      <Shell>
        <LeaveTypeTabs
          type={replacementLeaveType({ name: 'Fictional Study Leave', code: 'STUDY_FIC', role: null, yearCycleOverride: 'c2c', durations: ['full_day'], ...over })}
          sweep={{ leaveTypeName: 'Fictional Study Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [] }}
          checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
          balanceSourceOptions={[]}
          view="application"
          updateTypeAction={() => {}}
          setTypeRulesAction={() => {}}
          saveTabAction={saveTab}
          halfDayCompanies={companies}
          saveHalfDayCompaniesAction={save}
        />
      </Shell>,
    );
    return { saveTab, save, user: userEvent.setup(), card: screen.getByTestId('step1-allowed-durations') };
  }

  it.each(['working_days', 'calendar_days'] as const)('%s: the line is in the card and outside its form, with no company on yet', (counting) => {
    const { card } = tabs({ counting }, none);
    const line = within(card).getByTestId('half-day-companies');
    expect(line.closest('form'), 'it saves by itself').toBeNull();
    const form = card.querySelector('form')!;
    expect(form.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING, 'under the box').toBeTruthy();
    expect(state()).toBe('Not switched on for any company.');
  });

  it('ticking and saving companies never marks the card as changed, and its Save never sends one', async () => {
    const { user, saveTab, save } = tabs({ counting: 'working_days' }, none);
    const cardSave = within(screen.getByTestId('tab-save-bar')).getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(cardSave.disabled).toBe(true);
    await open(user);
    await user.click(box('Fictional Beta Sdn Bhd'));
    await user.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId('half-day-companies-dialog')).toBeNull());
    expect(cardSave.disabled, 'nothing of the leave type was changed').toBe(true);
    // …and the leave type's own box still goes with the card, alone.
    await user.click(document.querySelector('input[name="halfShiftFullDeduction"]') as HTMLInputElement);
    await waitFor(() => expect(cardSave.disabled).toBe(false));
    await user.click(cardSave);
    await waitFor(() => expect(saveTab).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(saveTab.mock.calls[0][0])).toContain('halfShiftFullDeduction');
    expect(JSON.stringify(saveTab.mock.calls[0][0])).not.toMatch(/companyIds|c-beta/);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a tab that is not Application Rules is given no companies, and draws no line', () => {
    const { card } = tabs({ counting: 'working_days' }, undefined);
    expect(within(card).queryByTestId('half-day-companies')).toBeNull();
  });
});

describe('a708233b · six languages', () => {
  it.each(LOCALES)('%s: the line and the dialog in its own words', async (locale) => {
    const m = RAW[locale].admin.leave;
    const { user, errors } = mount(COMPANIES, undefined, locale);
    expect(state()).toMatch(/2/);
    await open(user);
    const shown = `${screen.getByTestId('half-day-companies').textContent} ${dialog().textContent}`;
    for (const words of [m.halfDayDeductionTitle, m.halfDayDeductionChange, m.halfDayDeductionFrozenNote, m.save, m.cancel]) expect(shown).toContain(words);
    expect(shown, 'no placeholder left').not.toMatch(/[[\]{}]/);
    await user.click(within(dialog()).getByRole('button', { name: m.halfDayDeductionClearAll }));
    await user.click(saveButton());
    await waitFor(() => expect(state()).not.toMatch(/2/));
    expect(state()).not.toMatch(/[[\]{}]/);
    expect(errors).toEqual([]);
    if (locale !== 'en') {
      for (const key of ['halfDayDeductionNone', 'halfDayDeductionChange', 'halfDayDeductionDialogHelp', 'halfDayDeductionSearch', 'halfDayDeductionTicked'] as const) expect(m[key], key).not.toBe(en.admin.leave[key]);
    }
  });
});
