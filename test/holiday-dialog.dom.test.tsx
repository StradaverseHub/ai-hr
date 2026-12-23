/**
 * def44f29 — the Add / Edit holiday dialog, PROVED BY RENDERING.
 *
 * The report is about what the screen does: "Add holiday" showed a form at the bottom of the page, and
 * National / State could not be changed. A source grep can say the anchor is gone; it cannot say a
 * dialog took its place with every field in it, that Edit opens the same dialog PRE-FILLED (state
 * included), or that a refused save leaves the dialog open with the typing intact — which is the thing
 * the reporter will check first, because it is the thing the movement-type dialog got wrong once
 * (React 19 resets an uncontrolled form when the action settles, success or failure).
 *
 * The labels are resolved from the REAL en.json the way the server page resolves them, so a key the page
 * asks for and the catalogue does not hold fails here rather than painting MISSING_MESSAGE at an admin.
 * The state list is the pack's own (localization/my/holidays.ts), never a copy typed into this file.
 *
 * The server action is stubbed: it is a 'use server' module that reaches Postgres on import, and its own
 * behaviour (insert vs update, the returned path, the refusal) is proved against a real database in
 * test/holiday-add-shows-new-row.test.ts and test/holiday-editable-tentative.test.ts.
 *
 * Scope note (inherited from client-pager.dom.test.tsx): jsdom applies no CSS and computes no layout, so
 * this catches rendering and interaction logic, not a visual regression.
 *
 * 2f9fa1de (stage 1): National / State is a searchable multi-select (nothing picked = National), posted as
 * `statesPosted` + one `states` per state; "Gazetted Public Holiday" replaces the Tentative box as its inverse
 * (`gazettedPosted` + `gazetted`), ticked by default on Add and shown for Public Holidays only; Holiday Type offers
 * Public and Company Holiday (an Optional row's own dialog keeps its value); a Company Holiday on Add asks for its
 * Holiday Group (`scopeOwner`); the country shows its name.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import messages from '../messages/en.json';
import { MY_STATES } from '../localization/my/holidays';

// vi.mock factories are hoisted above every other statement, so the spies they close over are hoisted too.
const { push, refresh, save } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), save: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh, replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('../app/admin/actions', () => ({ saveHolidayAction: save, deleteHolidayAction: vi.fn() }));

import { HolidayDialog, type HolidayDialogLabels } from '../app/admin/holidays/holiday-dialog';

const en = messages.admin.holidays;
const fill = (template: string, key: string, value: string) => template.replace(`{${key}}`, value);
/** Built the way app/admin/holidays/page.tsx builds them — same keys, same catalogue. */
const ADD_LABELS: HolidayDialogLabels = {
  title: en.addTitle,
  hint: en.addHint,
  name: en.nameLabel,
  namePlaceholder: en.namePlaceholder,
  date: en.dateLabel,
  nationalState: en.nationalStateLabel,
  nationalStateHint: en.nationalStateHint,
  national: en.national,
  statesNone: en.statesNone,
  nationalHoliday: en.nationalHoliday,
  statesRequired: en.statesRequired,
  statesSearch: en.statesSearch,
  statesSelectAll: en.statesSelectAll,
  statesClear: en.statesClear,
  statesSelectedTemplate: en.statesSelected,
  statesNoMatchTemplate: en.statesNoMatch,
  scopeFixedHint: en.scopeFixedHint,
  holidayType: en.holidayTypeLabel,
  country: en.countryLabel,
  active: en.activeLabel,
  gazetted: en.gazettedLabel,
  gazettedHint: en.gazettedHint,
  appliesTo: en.appliesToLabel,
  appliesToPlaceholder: en.appliesToPlaceholder,
  appliesToHint: en.appliesToHint,
  companyTypeNeedsScope: en.companyTypeNeedsScope,
  submit: en.save,
  saving: en.saving,
  cancel: en.cancel,
  close: en.close,
};
const EDIT_LABELS: HolidayDialogLabels = { ...ADD_LABELS, title: en.editTitle, hint: en.editHint };
/** What the page offers: Public and Company Holiday only. */
const TYPES = [
  { value: 'public', label: en.holidayType.public },
  { value: 'company', label: en.holidayType.company },
];
const FILTER = { country: 'MY', year: '2026', page: '1', size: '' };
const GROUPS = [{ value: 'group:g-1', label: 'KL Office' }];
const shared = {
  countryOptions: [{ value: 'MY', label: 'Malaysia (MY)' }],
  statesByCountry: { MY: [...MY_STATES] },
  typeOptions: TYPES,
  scopeOwners: GROUPS,
  filter: FILTER,
};

const mountAdd = (over: Partial<Parameters<typeof HolidayDialog>[0]> = {}) =>
  render(
    <HolidayDialog
      triggerLabel={en.addHoliday}
      triggerClassName=""
      id={null}
      initial={{ name: '', holidayDate: '2026-09-11', states: [], holidayType: 'public', country: 'MY', active: true, tentative: false }}
      fixedScope={null}
      labels={ADD_LABELS}
      {...shared}
      {...over}
    />,
  );

const mountEdit = (over: Partial<Parameters<typeof HolidayDialog>[0]> = {}) =>
  render(
    <HolidayDialog
      triggerLabel={en.edit}
      triggerClassName=""
      id="h-1"
      initial={{ name: 'Good Friday', holidayDate: '2026-04-03', states: ['Sabah'], holidayType: 'public', country: 'MY', active: true, tentative: false }}
      fixedScope={null}
      labels={EDIT_LABELS}
      {...shared}
      {...over}
    />,
  );

const field = <T extends HTMLElement>(dialog: HTMLElement, selector: string): T => {
  const el = dialog.querySelector(selector) as T | null;
  if (!el) throw new Error(`no element matches ${selector}`);
  return el;
};
const postedStates = (dialog: HTMLElement) =>
  [...dialog.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="states"]')].map((i) => i.value);
/** Open the National / State picker and tick the named states. */
async function pickStates(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, states: string[]) {
  await user.click(within(dialog).getByRole('button', { name: en.nationalStateLabel }));
  for (const st of states) await user.click(within(dialog).getByRole('checkbox', { name: st }));
}

beforeEach(() => {
  push.mockReset();
  refresh.mockReset();
  save.mockReset();
});

describe('def44f29 / 2f9fa1de — Add holiday opens a dialog over the list', () => {
  it('holds every field: National by default, the pack\'s states to pick from, Gazetted ticked, the filter hidden', async () => {
    const user = userEvent.setup();
    mountAdd();
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: en.addHoliday }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(en.addTitle)).toBeInTheDocument();
    expect(within(dialog).getByText(en.addHint)).toBeInTheDocument();

    expect(field<HTMLInputElement>(dialog, 'input[name="name"]').value).toBe('');
    expect(field<HTMLInputElement>(dialog, 'input[name="holidayDate"]').value).toBe('2026-09-11');
    // National / State: a multi-select with NOTHING picked on Add (66b9acc6: that is not National any more), the
    // marker on the form, no state and no National posted, and a note saying what to do.
    const picker = within(dialog).getByRole('button', { name: en.nationalStateLabel });
    expect(picker).toHaveTextContent(en.statesNone);
    expect(field<HTMLInputElement>(dialog, 'input[name="statesPosted"]').value).toBe('1');
    expect(dialog.querySelector('input[name="statesNational"]')).toBeNull();
    expect(postedStates(dialog)).toEqual([]);
    expect(within(dialog).getByText(en.statesRequired)).toBeInTheDocument();
    expect(within(dialog).getByText(en.nationalStateHint)).toBeInTheDocument();
    // Every state of the pack is offered, in the pack's order, and the search narrows them.
    await user.click(picker);
    const boxes = within(dialog).getAllByRole('checkbox').filter((b) => (MY_STATES as readonly string[]).includes(b.closest('label')?.textContent ?? ''));
    expect(boxes).toHaveLength(MY_STATES.length);
    await user.type(within(dialog).getByPlaceholderText(en.statesSearch), 'zzz');
    expect(within(dialog).getByText(fill(en.statesNoMatch, 'query', 'zzz'))).toBeInTheDocument();
    // Public and Company Holiday only; Optional is not offered for a new holiday.
    const type = field<HTMLSelectElement>(dialog, 'select[name="holidayType"]');
    expect([...type.options].map((o) => o.value)).toEqual(['public', 'company']);
    // The country by its name.
    const country = field<HTMLSelectElement>(dialog, 'select[name="country"]');
    expect(country.value).toBe('MY');
    expect(country.options[0].textContent).toBe('Malaysia (MY)');
    expect(field<HTMLInputElement>(dialog, 'input[name="active"]').checked).toBe(true);
    // Owner decision: "Gazetted Public Holiday" is ticked by default when adding a public holiday.
    expect(field<HTMLInputElement>(dialog, 'input[name="gazetted"]').checked).toBe(true);
    expect(within(dialog).getByText(en.gazettedLabel)).toBeInTheDocument();
    expect(dialog.querySelector('input[name="tentative"]'), 'the Tentative box is replaced').toBeNull();
    expect(within(dialog).getByRole('button', { name: en.save })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: en.cancel })).toBeInTheDocument();

    // No row identity when adding — that is what makes the action an insert.
    expect(dialog.querySelector('input[name="id"]')).toBeNull();
    // The filter rides in the form so the action can rebuild the address of the view (holidaysPath).
    expect(field<HTMLInputElement>(dialog, 'input[name="filterCountry"]').value).toBe('MY');
    expect(field<HTMLInputElement>(dialog, 'input[name="filterYear"]').value).toBe('2026');
    expect(field<HTMLInputElement>(dialog, 'input[name="filterPage"]').value).toBe('1');
    // …and no size, because the reader chose none.
    expect(dialog.querySelector('input[name="filterSize"]')).toBeNull();
  });

  it('several states are posted as one holiday, in the pack\'s order', async () => {
    const user = userEvent.setup();
    mountAdd();
    await user.click(screen.getByRole('button', { name: en.addHoliday }));
    const dialog = screen.getByRole('dialog');
    await pickStates(user, dialog, ['Sarawak', 'Sabah', 'Kedah']);
    const expected = MY_STATES.filter((st) => (['Sarawak', 'Sabah', 'Kedah'] as string[]).includes(st));
    expect(postedStates(dialog)).toEqual(expected);
    expect(within(dialog).getByRole('button', { name: en.nationalStateLabel })).toHaveTextContent(fill(en.statesSelected, 'count', '3'));
  });

  it('Company Holiday asks for its Holiday Group and hides National / State and Gazetted', async () => {
    const user = userEvent.setup();
    mountAdd();
    await user.click(screen.getByRole('button', { name: en.addHoliday }));
    const dialog = screen.getByRole('dialog');
    await user.selectOptions(field(dialog, 'select[name="holidayType"]'), 'company');
    const owner = field<HTMLSelectElement>(dialog, 'select[name="scopeOwner"]');
    expect(owner.required).toBe(true);
    expect([...owner.options].map((o) => o.value)).toEqual(['', 'group:g-1']);
    expect(within(dialog).getByText(en.appliesToHint)).toBeInTheDocument();
    expect(dialog.querySelector('input[name="statesPosted"]')).toBeNull();
    expect(dialog.querySelector('input[name="gazetted"]')).toBeNull();
    expect(dialog.querySelector('input[name="gazettedPosted"]')).toBeNull();
  });

  it('Cancel closes it and nothing is saved', async () => {
    const user = userEvent.setup();
    mountAdd();
    await user.click(screen.getByRole('button', { name: en.addHoliday }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(save).not.toHaveBeenCalled();
  });

  it('switching country drops the states the new country does not have; a country without states is National', async () => {
    const user = userEvent.setup();
    mountAdd({
      countryOptions: [{ value: 'MY', label: 'Malaysia (MY)' }, { value: 'SG', label: 'Singapore (SG)' }],
      statesByCountry: { MY: [...MY_STATES], SG: [] },
    });
    await user.click(screen.getByRole('button', { name: en.addHoliday }));
    const dialog = screen.getByRole('dialog');
    await pickStates(user, dialog, ['Sabah']);
    expect(postedStates(dialog)).toEqual(['Sabah']);
    await user.selectOptions(field(dialog, 'select[name="country"]'), 'SG');
    expect(postedStates(dialog)).toEqual([]);
    expect(within(dialog).queryByRole('button', { name: en.nationalStateLabel })).toBeNull();
    expect(within(dialog).getByDisplayValue(en.national)).toBeDisabled();
    expect(field<HTMLInputElement>(dialog, 'input[name="statesPosted"]').value).toBe('1');
    // 66b9acc6 — a country with no states stays National only, and says so to the action.
    expect(field<HTMLInputElement>(dialog, 'input[name="statesNational"]').value).toBe('1');
  });
});

describe('66b9acc6 (stage 3) — every state ticked is National; nothing ticked is not', () => {
  it('Select all (National) ticks every state: no states posted, statesNational posted, a National holiday badge', async () => {
    const user = userEvent.setup();
    mountAdd();
    await user.click(screen.getByRole('button', { name: en.addHoliday }));
    const dialog = screen.getByRole('dialog');
    const picker = within(dialog).getByRole('button', { name: en.nationalStateLabel });
    await user.click(picker);
    // Even with a search narrowing the list, Select all (National) ticks the WHOLE pack.
    await user.type(within(dialog).getByPlaceholderText(en.statesSearch), 'Sab');
    await user.click(within(dialog).getByRole('button', { name: en.statesSelectAll }));
    expect(en.statesSelectAll).toMatch(/National/);
    expect(postedStates(dialog)).toEqual([]);
    expect(field<HTMLInputElement>(dialog, 'input[name="statesNational"]').value).toBe('1');
    expect(picker).toHaveTextContent(en.nationalHoliday);
    expect(within(dialog).getByTestId('holiday-national-badge')).toHaveTextContent(en.nationalHoliday);
    expect(within(dialog).queryByText(en.statesRequired)).toBeNull();
  });

  it('an existing National holiday opens with every state ticked; unticking one makes it a holiday for the rest', async () => {
    const user = userEvent.setup();
    mountEdit({ initial: { name: 'Merdeka', holidayDate: '2026-08-31', states: [], holidayType: 'public', country: 'MY', active: true, tentative: false } });
    await user.click(screen.getByRole('button', { name: en.edit }));
    const dialog = screen.getByRole('dialog');
    const picker = within(dialog).getByRole('button', { name: en.nationalStateLabel });
    expect(picker).toHaveTextContent(en.nationalHoliday);
    expect(field<HTMLInputElement>(dialog, 'input[name="statesNational"]').value).toBe('1');
    expect(postedStates(dialog)).toEqual([]);
    await user.click(picker);
    const ticked = within(dialog)
      .getAllByRole('checkbox')
      .filter((b) => (MY_STATES as readonly string[]).includes(b.closest('label')?.textContent ?? ''));
    expect(ticked).toHaveLength(MY_STATES.length);
    for (const box of ticked) expect(box).toBeChecked();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Sabah' }));
    expect(dialog.querySelector('input[name="statesNational"]')).toBeNull();
    expect(within(dialog).queryByTestId('holiday-national-badge')).toBeNull();
    expect(postedStates(dialog)).toEqual(MY_STATES.filter((st) => st !== 'Sabah'));
    expect(picker).toHaveTextContent(fill(en.statesSelected, 'count', String(MY_STATES.length - 1)));
  });

  it('clearing every state shows the note, and the save posts the marker with no state (the action refuses it)', async () => {
    const user = userEvent.setup();
    save.mockResolvedValue({ ok: false, error: en.statesRequired });
    mountEdit({ initial: { name: 'Merdeka', holidayDate: '2026-08-31', states: [], holidayType: 'public', country: 'MY', active: true, tentative: false } });
    await user.click(screen.getByRole('button', { name: en.edit }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: en.nationalStateLabel }));
    await user.click(within(dialog).getByRole('button', { name: en.statesClear }));
    expect(within(dialog).getByText(en.statesRequired)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: en.save }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const posted = save.mock.calls[0]![1] as FormData;
    expect(posted.get('statesPosted')).toBe('1');
    expect(posted.get('statesNational')).toBeNull();
    expect(posted.getAll('states')).toEqual([]);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });
});

describe('66b9acc6 (stage 2) — Add offers the new holiday to the Holiday Groups that set its year up', () => {
  const GROUP_LABELS: HolidayDialogLabels = {
    ...ADD_LABELS,
    addToGroupsTemplate: fill(en.addToGroups, 'year', '{year}'),
    addToGroupsHint: en.addToGroupsHint,
  };
  const YEAR_GROUPS = {
    'MY|2026': [
      { id: 'g-sabah', name: 'Fictional Sabah Office', states: ['Sabah'], national: true },
      { id: 'g-kl', name: 'Fictional KL Office', states: ['Kuala Lumpur'], national: true },
    ],
    'MY|2027': [{ id: 'g-next', name: 'Fictional Next Year Office', states: [], national: true }],
  };
  const offered = (dialog: HTMLElement) =>
    [...dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name="addToGroups"]')].filter((b) => b.checked).map((b) => b.value);

  it('a National holiday pre-ticks every group of its year; the list names the year; the choice is posted', async () => {
    const user = userEvent.setup();
    mountAdd({ labels: GROUP_LABELS, yearGroups: YEAR_GROUPS });
    await user.click(screen.getByRole('button', { name: en.addHoliday }));
    const dialog = screen.getByRole('dialog');
    const list = within(dialog).getByTestId('holiday-add-to-groups');
    expect(list).toHaveTextContent(fill(en.addToGroups, 'year', '2026'));
    // Nothing chosen yet: nothing pre-ticked.
    expect(offered(dialog)).toEqual([]);
    await user.click(within(dialog).getByRole('button', { name: en.nationalStateLabel }));
    await user.click(within(dialog).getByRole('button', { name: en.statesSelectAll }));
    expect(offered(dialog)).toEqual(['g-sabah', 'g-kl']);
  });

  it('a state holiday pre-ticks only the groups already using one of its states, and HR can change any box', async () => {
    const user = userEvent.setup();
    save.mockResolvedValue({ ok: false, error: 'stop' });
    mountAdd({ labels: GROUP_LABELS, yearGroups: YEAR_GROUPS });
    await user.click(screen.getByRole('button', { name: en.addHoliday }));
    const dialog = screen.getByRole('dialog');
    await pickStates(user, dialog, ['Sabah']);
    expect(offered(dialog)).toEqual(['g-sabah']);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Fictional KL Office' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Fictional Sabah Office' }));
    expect(offered(dialog)).toEqual(['g-kl']);
    fireEvent.change(field<HTMLInputElement>(dialog, 'input[name="name"]'), { target: { value: 'Fictional Harvest' } });
    await user.click(within(dialog).getByRole('button', { name: en.save }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect((save.mock.calls[0]![1] as FormData).getAll('addToGroups')).toEqual(['g-kl']);
  });

  it('follows the date to another year, and is not offered on Edit or for a Company Holiday', async () => {
    const user = userEvent.setup();
    mountAdd({ labels: GROUP_LABELS, yearGroups: YEAR_GROUPS });
    await user.click(screen.getByRole('button', { name: en.addHoliday }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(field<HTMLInputElement>(dialog, 'input[name="holidayDate"]'), { target: { value: '2027-02-01' } });
    expect(within(dialog).getByTestId('holiday-add-to-groups')).toHaveTextContent('Fictional Next Year Office');
    fireEvent.change(field<HTMLInputElement>(dialog, 'input[name="holidayDate"]'), { target: { value: '2028-02-01' } });
    expect(within(dialog).queryByTestId('holiday-add-to-groups')).toBeNull();
    fireEvent.change(field<HTMLInputElement>(dialog, 'input[name="holidayDate"]'), { target: { value: '2026-02-01' } });
    fireEvent.change(field<HTMLSelectElement>(dialog, 'select[name="holidayType"]'), { target: { value: 'company' } });
    expect(within(dialog).queryByTestId('holiday-add-to-groups')).toBeNull();
  });

  it('Edit never offers the list', async () => {
    const user = userEvent.setup();
    mountEdit({ labels: { ...GROUP_LABELS, title: en.editTitle, hint: en.editHint }, yearGroups: YEAR_GROUPS });
    await user.click(screen.getByRole('button', { name: en.edit }));
    expect(within(screen.getByRole('dialog')).queryByTestId('holiday-add-to-groups')).toBeNull();
  });
});

describe('def44f29 / 2f9fa1de — Edit opens the same dialog pre-filled', () => {
  it('carries the holiday, its states and the inverted gazetted flag, with Country fixed by name', async () => {
    const user = userEvent.setup();
    mountEdit({ initial: { name: 'Thaipusam', holidayDate: '2026-02-01', states: ['Kedah', 'Selangor'], holidayType: 'public', country: 'MY', active: true, tentative: true } });
    await user.click(screen.getByRole('button', { name: en.edit }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(en.editTitle)).toBeInTheDocument();
    expect(field<HTMLInputElement>(dialog, 'input[name="id"]').value).toBe('h-1');
    expect(field<HTMLInputElement>(dialog, 'input[name="name"]').value).toBe('Thaipusam');
    expect(postedStates(dialog)).toEqual(['Kedah', 'Selangor']);
    // Stored tentative = not gazetted: the box is unticked.
    expect(field<HTMLInputElement>(dialog, 'input[name="gazetted"]').checked).toBe(false);
    expect(field<HTMLSelectElement>(dialog, 'select[name="holidayType"]').value).toBe('public');
    // updateHoliday takes no country: shown read-only by name, not offered.
    expect(dialog.querySelector('select[name="country"]')).toBeNull();
    expect(within(dialog).getByDisplayValue('Malaysia (MY)')).toBeDisabled();
  });

  it('an Optional holiday keeps its value, labelled as no longer offered', async () => {
    const user = userEvent.setup();
    mountEdit({
      initial: { name: 'Deepavali eve', holidayDate: '2026-11-07', states: [], holidayType: 'optional', country: 'MY', active: true, tentative: false },
      typeOptions: [...TYPES, { value: 'optional', label: en.holidayType.optional }],
    });
    await user.click(screen.getByRole('button', { name: en.edit }));
    const dialog = screen.getByRole('dialog');
    const type = field<HTMLSelectElement>(dialog, 'select[name="holidayType"]');
    expect(type.value).toBe('optional');
    expect(type.selectedOptions[0].textContent).toBe('Optional (no longer offered)');
    // Gazetted belongs to Public Holidays only.
    expect(dialog.querySelector('input[name="gazetted"]')).toBeNull();
  });

  it('switching an unscoped holiday to Company Holiday says it must be added again for a Holiday Group', async () => {
    const user = userEvent.setup();
    mountEdit();
    await user.click(screen.getByRole('button', { name: en.edit }));
    const dialog = screen.getByRole('dialog');
    await user.selectOptions(field(dialog, 'select[name="holidayType"]'), 'company');
    expect(within(dialog).getByText(en.companyTypeNeedsScope)).toBeInTheDocument();
    expect(dialog.querySelector('select[name="scopeOwner"]'), 'an existing holiday\'s scope is not re-homed here').toBeNull();
  });

  it('a business-group row shows its scope fixed and offers no National / State picker at all', async () => {
    const user = userEvent.setup();
    mountEdit({ fixedScope: 'Business group: Acme Sdn Bhd', initial: { name: 'Company Day', holidayDate: '2026-04-03', states: [], holidayType: 'company', country: 'MY', active: true, tentative: false } });
    await user.click(screen.getByRole('button', { name: en.edit }));

    const dialog = screen.getByRole('dialog');
    // No picker and no marker means no scope is posted — the action leaves the row's scope alone.
    expect(dialog.querySelector('[name="statesPosted"]')).toBeNull();
    expect(dialog.querySelector('[name="states"]')).toBeNull();
    expect(dialog.querySelector('[name="state"]')).toBeNull();
    const fixed = within(dialog).getByDisplayValue('Business group: Acme Sdn Bhd') as HTMLInputElement;
    expect(fixed.disabled).toBe(true);
    expect(within(dialog).getByText(en.scopeFixedHint)).toBeInTheDocument();
  });
});

describe('def44f29 — the save answers the dialog', () => {
  it('a refused save keeps the dialog open with the typing intact and shows the reason', async () => {
    const user = userEvent.setup();
    const reason = 'A MY Sabah holiday on 2026-04-03 already exists.';
    save.mockResolvedValue({ ok: false, error: reason });
    mountAdd();
    await user.click(screen.getByRole('button', { name: en.addHoliday }));
    const dialog = screen.getByRole('dialog');

    await user.type(field(dialog, 'input[name="name"]'), 'Good Friday');
    await pickStates(user, dialog, ['Sabah', 'Sarawak']);
    await user.click(field(dialog, 'input[name="gazetted"]'));
    await user.click(within(dialog).getByRole('button', { name: en.save }));

    // The service's words paint INSIDE the dialog…
    expect(await within(dialog).findByText(reason)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    // …and every field still holds what was typed (the form dispatches the action itself, so React never
    // requests its post-action reset — see the dialog's header).
    expect(field<HTMLInputElement>(dialog, 'input[name="name"]').value).toBe('Good Friday');
    const sabahSarawak = MY_STATES.filter((st) => st === 'Sabah' || st === 'Sarawak');
    expect(postedStates(dialog)).toEqual(sabahSarawak);
    expect(field<HTMLInputElement>(dialog, 'input[name="gazetted"]').checked).toBe(false);
    expect(push).not.toHaveBeenCalled();

    // What actually went to the server: the typed values, the states, the inverted flag and the filter — no id.
    expect(save).toHaveBeenCalledTimes(1);
    const posted = save.mock.calls[0]![1] as FormData;
    expect(posted.get('name')).toBe('Good Friday');
    expect(posted.get('statesPosted')).toBe('1');
    expect(posted.getAll('states')).toEqual(sabahSarawak);
    expect(posted.get('holidayType')).toBe('public');
    expect(posted.get('gazettedPosted')).toBe('1');
    expect(posted.get('gazetted')).toBeNull();
    expect(posted.get('active')).toBe('on');
    expect(posted.get('country')).toBe('MY');
    expect(posted.get('filterPage')).toBe('1');
    expect(posted.get('id')).toBeNull();
  });

  it('a successful save navigates to the page the action answers with, and closes', async () => {
    const user = userEvent.setup();
    save.mockResolvedValue({ ok: true, path: '/admin/holidays?country=MY&page=2' });
    mountEdit();
    await user.click(screen.getByRole('button', { name: en.edit }));
    const dialog = screen.getByRole('dialog');
    await pickStates(user, dialog, ['Sarawak']);
    await user.click(within(dialog).getByRole('button', { name: en.save }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/admin/holidays?country=MY&page=2'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const posted = save.mock.calls[0]![1] as FormData;
    expect(posted.get('id')).toBe('h-1');
    expect(posted.getAll('states')).toEqual(MY_STATES.filter((st) => st === 'Sabah' || st === 'Sarawak'));
    expect(posted.get('gazetted')).toBe('on');
  });
});
