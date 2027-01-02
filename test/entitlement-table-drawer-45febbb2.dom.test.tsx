/**
 * @vitest-environment jsdom
 *
 * Board 45febbb2 — AN ENTITLEMENT TABLE IS MADE AND EDITED IN ONE DRAWER over the Entitlement Table step of a leave type. What can go
 * wrong there is that HR's changes get lost or land in another table, so that is what is checked, on the shipping drawer, screen and bar:
 *  §A it opens from its link and from an address, reads nothing from the server, takes the focus and gives it back;
 *  §B it is a part of the leave type's one Save: the drawer stands outside the step's box, and a change in it still belongs to the step;
 *     a Save that went through closes it, a refused one leaves everything as HR typed it, with the reason in the drawer;
 *  §C every table has its own rows and dates, also when one follows another without the page being drawn again;
 *  §D X, Escape, a click beside it, Cancel and Back ask while something is not saved, and ask nothing otherwise; the question before
 *     employees move stands in the same drawer, and walking away from it saves nothing;
 *  §E opened again before the page after a Save is there, it waits for it;
 *  §F a new table: no part of the Save, and its drawer closes with the same question.
 * Server and router are the stand-ins of test/helpers/leave-one-save-screen.tsx. Every name is invented.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);
vi.mock('../app/admin/leave/entitlements/templates/actions', () => ({ setLeaveTypeDefaultTemplateAction: vi.fn(), updateEntitlementTemplateAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/create-actions', () => ({ checkNewEntitlementTableAction: vi.fn(), createEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', async () => (await import('./helpers/entitlement-selection-answers')).selectionActions);

import en from '../messages/en.json';
import { createEntitlementTableAction } from '../app/admin/leave/entitlements/templates/create-actions';
import { TableDrawer } from '../app/admin/leave-config/entitlement-tables/table-drawer';
import type { LeaveTypeScreenView } from '../lib/leave-configuration-tabs';
import { addressNow, openAddress } from './helpers/address-store';
import { drawerProps } from './helpers/entitlement-create-screens';
import { FILTERS, groupOf, selectionActions, selectionPage } from './helpers/entitlement-selection-answers';
import { OFFICE_TABLE, OneLeaveType, OneSaveServer, STANDARD_TABLE, at, inWords, leaveLeaveType, openLeaveType, shownStep, stepBox, storedAnnual } from './helpers/leave-one-save-screen';

const BAR = en.admin.leaveConfigTypes.saveBar;
const LEAVE = en.admin.leave;
const FORM = en.admin.entitlementTemplates;
type User = ReturnType<typeof userEvent.setup>;

const settle = (ms = 40) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
let errors: unknown[] = [];
async function open(server: OneSaveServer, href = at('tables')) {
  const view = render(inWords('en', en, <OneLeaveType server={server} {...openLeaveType(server, href)} />, (error) => errors.push(error)));
  await settle();
  return view;
}
const drawer = () => screen.queryByRole('dialog');
const closed = () => waitFor(() => expect(drawer()).toBeNull());
const editLink = (name = 'Standard Table') => screen.getByRole('link', { name: `Edit ${name}`, hidden: true });
const click = async (user: User, el: Element) => { await user.click(el); await settle(); };
const nameField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Table Name *' });
/** The days of each range of the table that is open. */
const days = () => [...screen.getByTestId('entitlement-table-form').querySelectorAll<HTMLInputElement>(`input[aria-label="${FORM.entitledDays}"]`)].map((box) => box.value);
const dayBox = () => screen.getByTestId('entitlement-table-form').querySelector<HTMLInputElement>(`input[aria-label="${FORM.entitledDays}"]`)!;
const startsOn = () => screen.getByTestId('entitlement-table-form').querySelector<HTMLInputElement>('input[name="validFrom"]')!.value;
const retype = async (user: User, field: HTMLInputElement, value: string) => { await user.clear(field); await user.type(field, value); await settle(); };
const save = () => screen.getByTestId<HTMLButtonElement>('entitlement-drawer-save');
const cancel = () => screen.getByTestId<HTMLButtonElement>('entitlement-drawer-cancel');
const says = () => screen.getByTestId('entitlement-drawer-says').textContent;
const barSays = () => screen.getByTestId('tab-save-says').textContent;
const question = (name: string) => screen.queryByRole('alertdialog', { name });
const answer = async (user: User, name: string) => click(user, within(screen.getByRole('alertdialog')).getByRole('button', { name }));
const back = async () => { await act(async () => { window.history.back(); await new Promise((done) => setTimeout(done, 60)); }); };
const sent = (server: OneSaveServer, n = -1) => server.saves.at(n)!.cards.map((card) => ({ kind: card.kind, drawn: Object.keys(card.drawn ?? {}), ...Object.fromEntries(card.entries) }));

beforeEach(() => {
  errors = [];
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 204 })));
  vi.mocked(createEntitlementTableAction).mockReset();
});
afterEach(() => {
  leaveLeaveType();
  vi.unstubAllGlobals();
  expect(errors, 'every text is there').toEqual([]);
});

describe('§A opening', () => {
  it('from its link: an entry of its own in the history, nothing read from the server, the page behind it unchanged; the focus goes in and comes back', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    await open(server);
    const depth = window.history.length, list = stepBox('tables')!.innerHTML;
    await click(user, editLink());
    expect(addressNow()).toEqual({ view: 'tables', editTemplate: STANDARD_TABLE });
    expect([window.history.length, server.reads.length]).toEqual([depth + 1, 1]);
    expect(drawer()).toHaveAccessibleName('Edit Entitlement Table: Standard Table');
    expect(drawer()!.contains(document.activeElement)).toBe(true);
    expect([nameField().value, days(), startsOn(), save().disabled, says()]).toEqual(['Standard Table', ['18.00'], '2026-01-01', true, '']);
    expect(stepBox('tables')!.innerHTML).toBe(list);

    await click(user, cancel());
    await closed();
    expect([addressNow(), server.reads.length, window.history.length, document.activeElement]).toEqual([{ view: 'tables' }, 1, depth + 1, editLink()]);
  });

  it.each([
    ['?editTemplate=', at('tables', { editTemplate: OFFICE_TABLE }), 'Edit Entitlement Table: Office Table', { editTemplate: OFFICE_TABLE }],
    ['?newTable=1', at('tables', { newTable: '1' }), FORM.list.add, { newTable: '1' }],
    ['#select-<table>, as the lists of employees have it', `${at('tables')}#select-${OFFICE_TABLE}`, 'Edit Entitlement Table: Office Table', { editTemplate: OFFICE_TABLE }],
    ['#new-entitlement-table, where the form stood', `${at('tables')}#new-entitlement-table`, FORM.list.add, { newTable: '1' }],
    ['#new-entitlement-table of an open table', `${at('tables', { editTemplate: OFFICE_TABLE })}#new-entitlement-table`, 'Edit Entitlement Table: Office Table', { editTemplate: OFFICE_TABLE }],
  ])('from an address: %s', async (_what, href, title, shown) => {
    const user = userEvent.setup();
    await open(new OneSaveServer(en), href);
    await waitFor(() => expect(drawer()).toHaveAccessibleName(title));
    expect(addressNow()).toEqual({ view: 'tables', ...shown });
    await user.keyboard('{Escape}');
    await closed();
    expect(addressNow()).toEqual({ view: 'tables' });
    // Nothing was pressed to open it, so the focus goes to the link that opens the same.
    expect(document.activeElement).toBe('newTable' in shown ? screen.getByRole('link', { name: 'Create a table' }) : editLink('Office Table'));
  });

  it.each([['a table that is not there', { editTemplate: '99999999-9999-4999-8999-999999999999' }], ['nothing', { editTemplate: '' }]])('%s opens nothing', async (_what, extra) => {
    await open(new OneSaveServer(en), at('tables', extra));
    expect(drawer()).toBeNull();
  });

  it('a link pressed with a key for another tab is left to the browser', async () => {
    const user = userEvent.setup();
    await open(new OneSaveServer(en));
    expect(editLink()).toHaveAttribute('href', at('tables', { editTemplate: STANDARD_TABLE }));
    const stop = vi.fn((event: Event) => { expect(event.defaultPrevented).toBe(false); event.preventDefault(); });
    window.addEventListener('click', stop);
    await user.keyboard('{Meta>}');
    await user.click(editLink());
    await user.keyboard('{/Meta}');
    window.removeEventListener('click', stop);
    expect([stop.mock.calls.length, drawer()]).toEqual([1, null]);
  });
});

describe('§B a part of the one Save', () => {
  it('a change in it is on the Entitlement Table step; its Save sends the one card, closes it, and the page is read once', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    await open(server);
    await click(user, editLink());
    // Outside the step's box, and marked as its own: this is what the Save finds its cards by.
    const card = screen.getByTestId('entitlement-table-form');
    expect([stepBox('tables')!.contains(card), card.closest('[data-leave-step]')!.getAttribute('data-leave-step')]).toEqual([false, 'tables']);
    await retype(user, dayBox(), '21');
    expect([barSays(), save().disabled]).toEqual(['Not saved yet: Entitlement Table', false]);
    await click(user, save());
    expect(sent(server)).toMatchObject([{ kind: 'table', lineageId: STANDARD_TABLE, name: 'Standard Table', validFrom: '2026-01-01', drawn: [`table:${STANDARD_TABLE}`] }]);
    expect(JSON.parse(sent(server)[0]!.serviceBands!)).toMatchObject([{ fromYears: 0, days: 21 }]);
    await closed();
    expect([server.saves.length, addressNow(), barSays(), document.activeElement]).toEqual([1, { view: 'tables' }, BAR.saved, editLink()]);
    await settle(1_100);
    expect(server.reads).toHaveLength(2);
    await click(user, editLink());
    expect([days(), save().disabled]).toEqual([['21.00'], true]);
  });

  it('refused: it stays open with what HR typed, the reason stands in the drawer and on its card, and the focus is where it was', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    await open(server);
    await click(user, editLink());
    await retype(user, nameField(), 'Fictional Table');
    server.answer = async () => ({ ok: false, errors: [{ index: 0, error: 'Fictional reason.', code: null }] }) as never;
    save().focus();
    await click(user, save());
    await settle();
    expect(screen.getByTestId('entitlement-table-form')).toHaveTextContent('Fictional reason.');
    expect(says()).not.toBe('');
    expect([nameField().value, addressNow(), drawer()!.contains(document.activeElement)]).toEqual(['Fictional Table', { view: 'tables', editTemplate: STANDARD_TABLE }, true]);
    server.answer = null;
    await click(user, save());
    await closed();
    expect([server.saves.length, server.stored.tables[STANDARD_TABLE]!.name]).toEqual([2, 'Fictional Table']);
  });

  it('a required field left empty is named in the drawer, and nothing is sent', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    await open(server);
    await click(user, editLink());
    await user.clear(nameField());
    await settle();
    await click(user, save());
    expect([server.saves.length, document.activeElement, says() !== '', drawer() !== null]).toEqual([0, nameField(), true, true]);
  });

  it('Enter in a field saves, as on every step, and while it is saved nothing in it can be changed or closed', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    await open(server);
    await click(user, editLink());
    let go = () => {};
    server.answer = async (input) => { await new Promise<void>((done) => { go = done; }); return server.commit(input); };
    await user.clear(nameField());
    await user.type(nameField(), 'Fictional Table{Enter}');
    await settle();
    expect([server.saves.length, save().disabled, cancel().disabled, screen.getByTestId('entitlement-table-drawer').hasAttribute('inert')]).toEqual([1, true, true, true]);
    await user.keyboard('{Escape}');
    await settle();
    expect([drawer() !== null, screen.queryByRole('alertdialog')]).toEqual([true, null]);
    await act(async () => { go(); });
    await closed();
    expect(server.stored.tables[STANDARD_TABLE]!.name).toBe('Fictional Table');
  });

  it('another administrator changed the table: the refusal says so, and nothing is written over', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    await open(server);
    await click(user, editLink());
    await retype(user, dayBox(), '21');
    server.change((now) => ({ ...now, tables: { ...now.tables, [STANDARD_TABLE]: { ...now.tables[STANDARD_TABLE]!, days: '15.00' } } }));
    await click(user, save());
    await settle();
    expect(screen.getByTestId('entitlement-table-form')).toHaveTextContent('Another administrator changed this section after you opened it.');
    // As typed: the test's own number box drops the zeros a browser shows.
    expect([days().map(Number), server.stored.tables[STANDARD_TABLE]!.days]).toEqual([[21], '15.00']);
  });
});

describe('§C every table has its own rows', () => {
  it('one after another, with no new page between them: each shows its own days and dates, and saves them under its own name', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    server.change((now) => ({ ...now, tables: { ...now.tables, [OFFICE_TABLE]: { name: 'Office Table', days: '20.00', validFrom: '2025-07-01' } } }));
    await open(server);
    await click(user, editLink());
    await retype(user, dayBox(), '3');
    await click(user, cancel());
    await answer(user, LEAVE.workspaceCloseTableLeave);
    await closed();
    await click(user, editLink('Office Table'));
    expect([nameField().value, days(), startsOn(), save().disabled]).toEqual(['Office Table', ['20.00'], '2025-07-01', true]);
    // And from an open one straight to the other, as a link to its employees does.
    act(() => { window.location.hash = `#select-${STANDARD_TABLE}`; });
    await settle(80);
    expect([nameField().value, days(), startsOn(), addressNow(), server.reads.length]).toEqual(['Standard Table', ['18.00'], '2026-01-01', { view: 'tables', editTemplate: STANDARD_TABLE }, 1]);
    await retype(user, nameField(), 'Fictional Table');
    await click(user, save());
    await closed();
    expect(server.stored.tables).toMatchObject({ [STANDARD_TABLE]: { name: 'Fictional Table', days: '18.00' }, [OFFICE_TABLE]: { name: 'Office Table', days: '20.00' } });
  });
});

describe('§D closing', () => {
  const beside = async (user: User) => { await user.click(document.querySelector('.ui-drawer-overlay')!); };
  const WAYS: [string, (user: User) => Promise<void>][] = [
    ['X', async (user) => { await user.click(within(drawer()!).getByRole('button', { name: en.components.drawer.close })); }],
    ['Escape', async (user) => { await user.keyboard('{Escape}'); }],
    ['a click beside it', beside],
    ['Cancel', async (user) => { await user.click(cancel()); }],
    ['Back', back],
  ];
  it.each(WAYS)('%s: nothing is asked when nothing changed; with a change, HR stays, closes without saving, or saves', async (_way, leave) => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const server = new OneSaveServer(en);
    await open(server);
    await click(user, editLink());
    await leave(user);
    await closed();
    expect([screen.queryByRole('alertdialog'), addressNow()]).toEqual([null, { view: 'tables' }]);

    for (const how of ['Stay', LEAVE.workspaceCloseTableLeave, 'Save']) {
      await click(user, editLink());
      await retype(user, nameField(), 'Fictional Table');
      await leave(user);
      await settle();
      expect(question(LEAVE.workspaceCloseTableTitle)).toHaveTextContent(LEAVE.workspaceCloseTableDescription);
      await answer(user, how);
      if (how === 'Stay') {
        expect([nameField().value, addressNow(), server.saves.length]).toEqual(['Fictional Table', { view: 'tables', editTemplate: STANDARD_TABLE }, 0]);
        await click(user, cancel());
        await answer(user, LEAVE.workspaceCloseTableLeave);
      }
      await closed();
      expect([addressNow(), server.stored.tables[STANDARD_TABLE]!.name]).toEqual([{ view: 'tables' }, how === 'Save' ? 'Fictional Table' : 'Standard Table']);
      expect(barSays(), 'nothing is left unsaved').toBe(how === 'Save' ? BAR.saved : '');
    }
  });

  it('closed without saving, it opens with what is stored', async () => {
    const user = userEvent.setup();
    await open(new OneSaveServer(en));
    await click(user, editLink());
    await retype(user, dayBox(), '3');
    await click(user, cancel());
    await answer(user, LEAVE.workspaceCloseTableLeave);
    await closed();
    await click(user, editLink());
    expect([days(), save().disabled]).toEqual([['18.00'], true]);
  });
});

describe('§D the question before employees move', () => {
  const view = () => screen.queryByTestId('entitlement-selection-confirm-step');
  const tick = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Include Fictional Person 0003' });
  afterEach(() => { selectionActions.searchEntitlementSelectionAction.mockImplementation(async () => selectionPage()); });

  it('stands in the same drawer: Escape is one step back, Back asks about what is unsaved, and a Save that HR walked away from saves nothing', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const stored = storedAnnual();
    const server = new OneSaveServer(en, { ...stored, tables: { ...stored.tables, [STANDARD_TABLE]: { ...stored.tables[STANDARD_TABLE]!, selection: { mode: 'criteria', criteria: { gradeIds: ['g1'] }, rules: 1 } } } });
    server.drawer = { filterFields: FILTERS, today: '2027-01-01' };
    selectionActions.searchEntitlementSelectionAction.mockImplementation(groupOf({ lineageId: STANDARD_TABLE, name: 'Standard Table' }).answer);
    await open(server);
    await click(user, editLink());
    await click(user, screen.getByTestId('entitlement-selection-preview'));
    await settle(300);
    await click(user, tick());
    await settle(300);
    const asks = async () => { await click(user, save()); await waitFor(() => expect(view()).not.toBeNull()); };

    await asks();
    expect([screen.getAllByRole('dialog').length, drawer()!.getAttribute('aria-labelledby') !== null, screen.queryByRole('alertdialog')]).toEqual([1, true, null]);
    expect(drawer()).toHaveAccessibleName(en.admin.entitlementSelection.panel.confirm.title.replace('{table}', 'Standard Table'));
    await user.keyboard('{Escape}');
    await settle();
    expect([view(), tick().checked, document.activeElement === save(), server.saves.length]).toEqual([null, false, true, 0]);

    await asks();
    await back();
    await settle();
    expect(question(LEAVE.workspaceCloseTableTitle)).not.toBeNull();
    await answer(user, 'Stay');
    expect([view() !== null, addressNow()], 'the question of the Save still waits').toEqual([true, { view: 'tables', editTemplate: STANDARD_TABLE }]);
    await back();
    await settle();
    await answer(user, LEAVE.workspaceCloseTableLeave);
    await closed();
    expect([addressNow(), server.saves.length, barSays()]).toEqual([{ view: 'tables' }, 0, '']);

    // And the next Save is not held up by the one that was left.
    await click(user, editLink());
    await settle(300);
    expect(save().disabled, 'as it is stored').toBe(true);
    await click(user, screen.getByTestId('entitlement-selection-preview'));
    await settle(300);
    await click(user, tick());
    await settle(300);
    await asks();
    await click(user, screen.getByTestId('entitlement-selection-confirm'));
    await closed();
    expect(server.saves.map(({ cards }) => cards.map((card) => card.kind))).toEqual([['selection']]);
  });
});

describe('§E after a Save', () => {
  it('opened again before the page after it is there, it waits for that page, and then shows what was saved', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    await open(server);
    await click(user, editLink());
    await retype(user, dayBox(), '21');
    let land = () => {};
    server.hold = new Promise<void>((done) => { land = done; });
    await click(user, save());
    await closed();
    await click(user, editLink());
    expect(within(drawer()!).getByRole('status')).toHaveTextContent(en.common.loading);
    expect([screen.queryByTestId('entitlement-table-form'), save().disabled]).toEqual([null, true]);
    await act(async () => { land(); server.hold = null; });
    await waitFor(() => expect(screen.queryByTestId('entitlement-table-form')).not.toBeNull());
    await settle();
    expect([days(), save().disabled, barSays()]).toEqual([['21.00'], true, BAR.saved]);
  });
});

describe('§F a new table', () => {
  const newName = () => screen.getByTestId('entitlement-create-basic').querySelector<HTMLInputElement>('input[name="name"]')!;
  it('opens from its button, is no part of the Save, and closing it asks in words of its own', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const server = new OneSaveServer(en);
    await open(server);
    const button = screen.getByRole('link', { name: 'Create a table' });
    await click(user, button);
    expect([addressNow(), server.reads.length]).toEqual([{ view: 'tables', newTable: '1' }, 1]);
    await user.keyboard('{Escape}');
    await closed();
    expect([screen.queryByRole('alertdialog'), document.activeElement]).toEqual([null, button]);

    await click(user, button);
    await user.type(newName(), 'Fictional New Table');
    await settle();
    expect(barSays()).toBe('');
    for (const leave of [async () => { await user.keyboard('{Escape}'); }, back]) {
      await leave();
      await settle();
      expect(question(LEAVE.workspaceDropDraftTitle)).toHaveTextContent(LEAVE.workspaceDropDraftDescription);
      await answer(user, 'Stay');
      expect([newName().value, addressNow()]).toEqual(['Fictional New Table', { view: 'tables', newTable: '1' }]);
    }
    await back();
    await settle();
    await answer(user, LEAVE.workspaceDropDraftLeave);
    await closed();
    expect([addressNow(), server.saves.length, shownStep()]).toEqual([{ view: 'tables' }, 0, ['tables' satisfies LeaveTypeScreenView]]);
    await click(user, button);
    expect(newName().value, 'a closed draft is gone').toBe('');
  });

  it('on a leave type that has no table to add (days per event) the address opens nothing', async () => {
    openAddress(at('tables', { newTable: '1' }));
    render(inWords('en', en, <TableDrawer {...drawerProps({ create: null })} />, (error) => errors.push(error)));
    await settle();
    expect(drawer()).toBeNull();
  });
});
