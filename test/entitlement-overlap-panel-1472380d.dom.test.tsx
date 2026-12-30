/**
 * Board 1472380d — OVERLAPPED TABLES in the browser: the label on a table, the panel it opens, the confirmation and what is said
 * after it. The server actions are stand-ins that answer the panel's own question: what is checked is what HR sees, what the panel
 * SENDS, and when it refuses to send.
 *
 *  - the label is a sign, words and a number, and a link; the address opens the panel, and closing it leaves the address clean;
 *  - no table is chosen and nobody is ticked for HR; the reason why Follow This Table is off is one sentence;
 *  - "Select all" is one change with the search in it, never a list of employees; ticks travel as one change;
 *  - the confirmation shows the numbers of the server; nothing is sent before Confirm, and a double click does not confirm;
 *  - a refusal of any kind keeps the ticks and says why; a stale list is read again; the reader's own work is named;
 *  - after it the page says what was done, and is drawn again without its frame. A move for a later day says that days already given
 *    stay as they are on that day, and a recalculation that did not start is said, each with what HR can do;
 *  - overlaps that could not be read are said in one line over the list, with another try, and nowhere else.
 *  - Select Eligible Employees says who was taken out of a group, and puts them back by name or all at once.
 * The services are proven against Postgres in test/entitlement-overlap-1472380d.test.ts, and that nothing moves in
 * test/entitlement-overlap-panel-1472380d.browser.test.tsx. Names are fictional.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/leave-config/entitlement-tables', useSearchParams: () => new URLSearchParams() }));
const actions = vi.hoisted(() => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => actions);
const selection = vi.hoisted(() => ({ searchEntitlementSelectionAction: vi.fn(), saveEntitlementSelectionAction: vi.fn(), listEntitlementSelectionSourcesAction: vi.fn(), listEntitlementTableEmployeesAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', () => selection);

import { EntitlementTableList } from '../app/admin/leave-config/entitlement-tables/entitlement-table-list';
import { EntitlementSelectionDrawer } from '../app/admin/leave/entitlements/templates/entitlement-selection-drawer';
import { overlapDays, overlapLabels } from '../lib/entitlement-overlap';
import type { EntitlementSelectionPage, SelectionCheckRow } from '../packs/leave/service';
import { ALL_STAFF, CHOSEN, JG1, LEAVE_TYPE, NAMES, OVERLAP_TODAY, overlapServer } from './helpers/entitlement-overlap-screens';
import { tableRow } from './helpers/entitlement-coverage-screens';

const words = en.admin.entitlementSelection.overlap;
const ADDRESS = `/admin/leave-config/entitlement-tables?leaveType=${LEAVE_TYPE.id}`;
const wrap = (children: React.ReactNode) => (
  <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en as never}>{children}</NextIntlClientProvider>
);
const label = { employees: 5, asOf: OVERLAP_TODAY };
const rows = [
  tableRow({ id: 'v1', lineageId: JG1.lineageId, name: JG1.name, eligibility: 'Job Grade: JG1', overlap: label }),
  tableRow({ id: 'v2', lineageId: ALL_STAFF.lineageId, name: ALL_STAFF.name, eligibility: 'Company: Fictional Trading', overlap: label }),
];
const list = (over: Partial<Parameters<typeof EntitlementTableList>[0]> = {}) =>
  render(wrap(<EntitlementTableList leaveTypeId={LEAVE_TYPE.id} today={OVERLAP_TODAY} rows={rows} earlier={[]} ownTierRules={null} addHref={null} overlapsOf={LEAVE_TYPE.name} {...over} />));

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(300); });
const press = (el: HTMLElement, init?: MouseEventInit) => act(async () => { fireEvent.click(el, init); });
/** The label is a plain link; jsdom follows its fragment. */
async function open(day = OVERLAP_TODAY) {
  list();
  await act(async () => {
    window.history.replaceState(null, '', `${ADDRESS}#overlaps-${day}`);
    window.dispatchEvent(new Event('hashchange'));
  });
  await settle();
}
const asked = () => actions.searchEntitlementOverlapAction.mock.calls.map(([x]) => x);
const last = () => asked().at(-1);
const off = () => screen.getByTestId('entitlement-overlap-off').textContent;
const followButton = () => screen.getByTestId<HTMLButtonElement>('entitlement-overlap-follow');
const message = () => screen.getByTestId('entitlement-overlap-message').textContent;
const radio = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name: new RegExp(`^${name}`) });
const all = () => screen.getByTestId<HTMLInputElement>('entitlement-overlap-all');
const box = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `Tick ${name}` });
const listed = () => [...within(screen.getByTestId('entitlement-overlap-panel')).getByRole('table').querySelectorAll('tbody tr')].map((tr) => tr.children[1].firstChild!.textContent);
const answer = (server = overlapServer()) => actions.searchEntitlementOverlapAction.mockImplementation(async (ask) => server(ask));
async function ready() {
  await open();
  await press(radio(JG1.name));
  await press(all());
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  for (const f of [...Object.values(actions), ...Object.values(selection), ...Object.values(router)]) f.mockReset();
  answer();
  actions.followEntitlementTableAction.mockResolvedValue({ ok: true, value: { table: JG1.name, employees: 5, from: [ALL_STAFF.name], startsOn: null, recalculating: true, balancesTable: JG1.name } });
  window.history.replaceState(null, '', ADDRESS);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('the label', () => {
  it('stands on both tables with a sign, words and the number, and the first says what it opens', () => {
    list();
    const marks = screen.getAllByTestId<HTMLAnchorElement>('entitlement-overlap-mark');
    expect(marks.map((m) => m.textContent)).toEqual([`Overlapped Tables: 5 employees${words.view}`, 'Overlapped Tables: 5 employees']);
    for (const [i, mark] of marks.entries()) {
      expect(mark.querySelector('svg'), 'a sign beside the words').not.toBeNull();
      expect(mark.getAttribute('href')).toBe(`#overlaps-${OVERLAP_TODAY}`);
      expect(mark.getAttribute('aria-label')).toBe(`Overlapped Tables: 5 employees. View and resolve overlaps of ${[JG1, ALL_STAFF][i].name}`);
    }
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(actions.searchEntitlementOverlapAction, 'nothing is read before it is asked for').not.toHaveBeenCalled();
  });

  it('gives the day of an overlap still to come, unless the table itself starts on it; one employee; and no overlap, no label', () => {
    list({ rows: [
      tableRow({ id: 'v1', lineageId: JG1.lineageId, name: JG1.name, status: 'upcoming', validFrom: '2027-01-01', overlap: { employees: 1, asOf: '2027-01-01' } }),
      tableRow({ id: 'v2', lineageId: ALL_STAFF.lineageId, name: ALL_STAFF.name, overlap: { employees: 1, asOf: '2027-01-01' } }),
      tableRow({ id: 'v3', lineageId: CHOSEN.lineageId, name: CHOSEN.name, overlap: null }),
    ] });
    expect(screen.getAllByTestId('entitlement-overlap-mark').map((m) => m.textContent)).toEqual([`Overlapped Tables: 1 employee${words.view}`, 'Overlapped Tables from 01-Jan-2027: 1 employee']);
  });

  it.each(Object.entries({ en, ms, ta, th, vi: vi_, zh }))('says in one line that overlaps could not be checked, and reads the page again when asked: %s', async (locale, messages) => {
    const own = messages.admin.entitlementSelection.overlap.notChecked;
    const again = messages.admin.entitlementCoverage.tryAgain;
    const draw = (over: Partial<Parameters<typeof EntitlementTableList>[0]>) => {
      cleanup();
      render(
        <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={messages as never}>
          <EntitlementTableList leaveTypeId={LEAVE_TYPE.id} today={OVERLAP_TODAY} rows={rows} earlier={[]} ownTierRules={null} addHref={null} overlapsOf={LEAVE_TYPE.name} {...over} />
        </NextIntlClientProvider>,
      );
      return screen.queryByTestId('entitlement-overlaps-unread');
    };
    const line = draw({ overlapsUnread: true })!;
    expect(line.textContent).toBe(`${own} ${again}`);
    if (locale !== 'en') expect(own).not.toBe(words.notChecked);
    expect(screen.getAllByTestId('entitlement-overlap-mark'), 'the labels that were read still stand').toHaveLength(2);
    await press(within(line).getByRole('button', { name: again }));
    expect(router.replace).toHaveBeenCalledWith(ADDRESS, { scroll: false });
    expect(draw({}), 'nothing to say when they were read').toBeNull();
    expect(draw({ overlapsUnread: true, rows: [] }), 'no table, no overlap').toBeNull();
  });

  it('looks at today and the next days on which something starts, the default table left out, and shows the earliest overlap', () => {
    const at = (validFrom: string, lineageId = 'a') => ({ lineageId, templateLineageId: lineageId, validFrom, validTo: null });
    expect(overlapDays({ today: '2026-12-30', defaultLineageId: 'd', tables: [at('2026-01-01'), at('2027-04-01', 'b'), at('2027-02-01', 'd')], selections: [at('2027-01-01'), at('2027-04-01', 'b'), at('2028-01-01'), at('2029-01-01')] }))
      .toEqual(['2026-12-30', '2027-01-01', '2027-04-01', '2028-01-01']);
    expect(overlapDays({ today: '2026-12-30', defaultLineageId: null, tables: [at('2026-12-30')], selections: [] })).toEqual(['2026-12-30']);
    expect([...overlapLabels([
      { asOf: '2026-12-30', employees: 0, perTable: [{ lineageId: 'a', overlapping: 0 }] },
      { asOf: '2027-01-01', employees: 3, perTable: [{ lineageId: 'a', overlapping: 3 }, { lineageId: 'b', overlapping: 3 }] },
      { asOf: '2027-04-01', employees: 9, perTable: [{ lineageId: 'a', overlapping: 9 }] },
    ])]).toEqual([['a', { employees: 3, asOf: '2027-01-01' }], ['b', { employees: 3, asOf: '2027-01-01' }]]);
  });
});

describe('the panel', () => {
  it('opens for the day in the address with nothing chosen: both tables, everybody listed, and why the button is off', async () => {
    await open();
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Overlapped Tables');
    expect(dialog.textContent).toContain('Annual Leave. 5 employees are in more than one table.');
    expect(asked()).toEqual([{ leaveTypeId: LEAVE_TYPE.id, asOf: OVERLAP_TODAY, keepLineageId: null, ops: [], search: '', after: null }]);
    expect(screen.getAllByRole<HTMLInputElement>('radio').map((r) => [r.closest('label')!.textContent, r.checked])).toEqual([
      [`${JG1.name}From 01-Jan-2026Job Grade: JG1`, false],
      [`${ALL_STAFF.name}From 01-Jan-2026Company: Fictional Trading`, false],
    ]);
    expect(listed()).toEqual(NAMES);
    expect(within(dialog).getAllByRole<HTMLInputElement>('checkbox').some((x) => x.checked)).toBe(false);
    expect([off(), followButton().disabled]).toEqual([words.off.noTable, true]);
    await press(radio(JG1.name));
    expect(off(), 'until the answer is there').toBe('Checking…');
    await settle();
    expect([off(), followButton().disabled]).toEqual([words.off.nobody, true]);
    // Closed, the address is clean, so the same label opens it again.
    await press(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.hash).toBe('');
    expect(actions.followEntitlementTableAction).not.toHaveBeenCalled();
  });

  it('says from which day, for an overlap still to come', async () => {
    answer(overlapServer({ startsLater: true }));
    await open('2027-01-01');
    expect(last()).toMatchObject({ asOf: '2027-01-01' });
    expect(screen.getByRole('dialog').textContent).toContain('From 01-Jan-2027, 5 employees will be in more than one table.');
    await press(radio(ALL_STAFF.name));
    await press(all());
    await settle();
    await press(followButton());
    const step = screen.getByTestId('entitlement-overlap-confirm-step').textContent!;
    expect(step).toContain(`From 01-Jan-2027 their leave follows ${ALL_STAFF.name}. Until then nothing changes. ${words.notByItself} To bring their balances up to date, open “Select Eligible Employees” of ${ALL_STAFF.name} on or after that day and press “Save Selection”.`);
    expect(step, 'no recalculation is promised').not.toContain(words.confirm.balances);
    // No table can be saved as it stands: the limit is said, and no way that would not work.
    await press(screen.getByRole('button', { name: 'Back' }));
    answer(overlapServer({ startsLater: true, balancesTable: null }));
    await press(box(NAMES[0]));
    await settle();
    await press(followButton());
    const without = screen.getByTestId('entitlement-overlap-confirm-step').textContent!;
    expect(without).toContain(words.notByItself);
    expect(without).not.toContain('Save Selection');
  });

  it('"Select all" is one change with the search in it, and single ticks travel together', async () => {
    await open();
    await press(radio(JG1.name));
    await press(all());
    await settle();
    expect(last()).toMatchObject({ keepLineageId: JG1.lineageId, ops: [{ kind: 'addFiltered', filter: { search: '', criteria: {} } }] });
    expect([screen.getByTestId('entitlement-overlap-selected').textContent, off(), followButton().disabled]).toEqual(['5 selected', '', false]);
    expect([all().checked, all().indeterminate]).toEqual([true, false]);

    await press(box(NAMES[1]));
    await press(box(NAMES[2]));
    await settle();
    expect(last().ops).toEqual([{ kind: 'addFiltered', filter: { search: '', criteria: {} } }, { kind: 'remove', employmentIds: [expect.stringMatching(/2$/), expect.stringMatching(/3$/)] }]);
    expect([screen.getByTestId('entitlement-overlap-selected').textContent, all().checked, all().indeterminate]).toEqual(['3 selected', false, true]);

    fireEvent.change(screen.getByRole('textbox', { name: 'Name or employee ID' }), { target: { value: 'chong' } });
    await settle();
    expect(listed()).toEqual([NAMES[2]]);
    expect(all().closest('label')!.textContent).toBe('Select all 1 employee');
    await press(all());
    await settle();
    expect(last().ops.at(-1)).toEqual({ kind: 'addFiltered', filter: { search: 'chong', criteria: {} } });
    expect(screen.getByTestId('entitlement-overlap-selected').textContent, 'whatever the search').toBe('4 selected');
    await press(all());
    await settle();
    expect(last().ops.at(-1)).toEqual({ kind: 'removeFiltered', filter: { search: 'chong', criteria: {} } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Name or employee ID' }), { target: { value: '' } });
    await settle();
    await press(all());
    await press(all());
    await settle();
    expect(last().ops, 'nobody is one change too').toEqual([{ kind: 'clear' }]);
    expect(off()).toBe(words.off.nobody);
  });

  it('with three tables, the list keeps to the employees of the one to follow', async () => {
    answer(overlapServer({ tables: [JG1, ALL_STAFF, CHOSEN], heldBy: (n) => (n < 2 ? [JG1, ALL_STAFF, CHOSEN] : [JG1, ALL_STAFF]) }));
    await open();
    expect(listed()).toEqual(NAMES);
    await press(all());
    await press(radio(CHOSEN.name));
    await settle();
    expect(listed()).toEqual(NAMES.slice(0, 2));
    expect(screen.getByTestId('entitlement-overlap-selected').textContent).toBe('2 selected');
    await press(followButton());
    expect(screen.getByTestId('entitlement-overlap-confirm-step').textContent).toContain(`2 assignments will be removed from ${JG1.name}.2 assignments will be removed from ${ALL_STAFF.name}.`);
  });

  it('a longer list says how many more there are and reads the next page where it stands', async () => {
    const names = Array.from({ length: 60 }, (_, i) => `Fictional Person ${String(i).padStart(2, '0')}`);
    answer(overlapServer({ names }));
    await open();
    expect(listed()).toHaveLength(50);
    expect(screen.getByTestId('entitlement-overlap-below').textContent).toBe('and 10 more, scroll to see them');
    await press(screen.getByRole('button', { name: 'Show more' }));
    expect(last()).toMatchObject({ after: { name: names[49] } });
    expect(listed()).toEqual(names);
    expect(screen.getByTestId('entitlement-overlap-below').textContent).toBe('');
    // A tick reads as many rows again, so none HR scrolled to goes away.
    await press(box(names[59]));
    await settle();
    expect(last()).toMatchObject({ after: null, size: 60 });
    expect(listed()).toHaveLength(60);
  });

  it.each([
    ['out_of_scope', `Follow This Table is off: ${ALL_STAFF.name} has employees in`],
    ['table_emptied', `Follow This Table is off: nobody would be left in ${ALL_STAFF.name}. Stop using that table instead, or leave one employee in it.`],
  ] as const)('is off with the reason: %s', async (code, says) => {
    answer(overlapServer({ refusal: { code, tables: [ALL_STAFF.name] } }));
    await ready();
    expect(message(), 'in the line under the list, which has room for the names').toContain(says);
    expect(off()).toBe('');
    expect(followButton().disabled).toBe(true);
    expect(followButton().getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)!.textContent).join('')).toContain(says);
  });

  it('says so when it cannot be read, keeps the ticks, and reads again', async () => {
    await ready();
    actions.searchEntitlementOverlapAction.mockRejectedValueOnce(new Error('gone'));
    await press(box(NAMES[0]));
    await settle();
    expect(message()).toBe(`${words.readFailed} Try again`);
    expect([off(), followButton().disabled]).toEqual([words.off.failed, true]);
    await press(screen.getByRole('button', { name: 'Try again' }));
    expect([message(), screen.getByTestId('entitlement-overlap-selected').textContent]).toEqual(['', '4 selected']);
  });

  it('settled by somebody else in the meantime: nobody is listed and it says so', async () => {
    answer(overlapServer({ names: [] }));
    await open();
    expect(off()).toBe(words.off.none);
    expect(all().disabled).toBe(true);
  });
});

describe('Follow This Table', () => {
  it('shows who moves and every number before anything is sent, then sends what was shown', async () => {
    await ready();
    await press(followButton());
    const step = screen.getByTestId('entitlement-overlap-confirm-step');
    expect(screen.getByRole('dialog').textContent).toContain('Move 5 employees?');
    expect(step.textContent).toContain(`5 employees will follow ${JG1.name}.5 assignments will be removed from ${ALL_STAFF.name}.`);
    expect([...step.querySelectorAll('tr')].map((tr) => [...tr.children].map((td) => td.textContent))).toEqual([
      ['Entitlement table', 'Chosen now', 'After'],
      [JG1.name, '28', '28'],
      [ALL_STAFF.name, '262', '257'],
    ]);
    expect(step.textContent).toContain(`Nobody else changes. ${ALL_STAFF.name} keeps its group and shows “except 5 employees”. Their balances are worked out again after saving.`);
    expect(step.textContent, 'it starts today').not.toContain(words.notByItself);
    expect(actions.followEntitlementTableAction).not.toHaveBeenCalled();

    // Back changes nothing; the second click of a double click does not confirm.
    await press(screen.getByRole('button', { name: 'Back' }));
    expect(box(NAMES[0]).checked).toBe(true);
    await press(followButton());
    await press(screen.getByTestId('entitlement-overlap-confirm'), { detail: 2 });
    expect(actions.followEntitlementTableAction).not.toHaveBeenCalled();

    await press(screen.getByTestId('entitlement-overlap-confirm'), { detail: 1 });
    expect(actions.followEntitlementTableAction.mock.calls).toEqual([[{ leaveTypeId: LEAVE_TYPE.id, asOf: OVERLAP_TODAY, keepLineageId: JG1.lineageId, ops: [{ kind: 'addFiltered', filter: { search: '', criteria: {} } }], basis: 'basis-1' }]]);
    expect(screen.queryByRole('dialog')).toBeNull();
    const done = screen.getByTestId('entitlement-overlap-done');
    expect(done.getAttribute('role')).toBe('status');
    expect(done.textContent).toBe(`Saved. 5 employees now follow ${JG1.name}.Taken out of: ${ALL_STAFF.name}. ${words.done.balances}`);
    expect(router.replace, 'the page is drawn again without its frame').toHaveBeenCalledWith(ADDRESS, { scroll: false });
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('a list of names it takes somebody out of is not called a group', async () => {
    answer(overlapServer({ tables: [JG1, CHOSEN, { ...ALL_STAFF, takenOut: 3 }] }));
    await ready();
    await press(followButton());
    const text = screen.getByTestId('entitlement-overlap-confirm-step').textContent!;
    expect(text).toContain(`5 assignments will be removed from ${CHOSEN.name}.`);
    expect(text).not.toContain(`${CHOSEN.name} keeps its group`);
    expect(text, 'with the three taken out before').toContain(`${ALL_STAFF.name} keeps its group and shows “except 8 employees”.`);
  });

  it('cannot be changed or closed while it is saved', async () => {
    let done!: (v: unknown) => void;
    actions.followEntitlementTableAction.mockReturnValue(new Promise((resolve) => (done = resolve)));
    await ready();
    await press(followButton());
    const confirm = screen.getByTestId<HTMLButtonElement>('entitlement-overlap-confirm');
    await press(confirm);
    expect(confirm.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Back' }).disabled).toBe(true);
    expect(screen.getByTestId('entitlement-overlap-confirm-step').hasAttribute('inert')).toBe(true);
    await press(confirm);
    await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(actions.followEntitlementTableAction).toHaveBeenCalledTimes(1);
    await act(async () => done({ ok: true, value: { table: JG1.name, employees: 1, from: [ALL_STAFF.name], startsOn: '2027-01-01', recalculating: null, balancesTable: JG1.name } }));
    expect(screen.getByTestId('entitlement-overlap-done').textContent).toBe(
      `Saved. From 01-Jan-2027, 1 employee will follow ${JG1.name}.Taken out of: ${ALL_STAFF.name}. ${words.notByItself} To bring their balances up to date, open “Select Eligible Employees” of ${JG1.name} on or after that day and press “Save Selection”.`,
    );
    expect(screen.queryByTestId('entitlement-overlap-not-started'), 'it was not to start').toBeNull();
  });

  it.each([
    ['with the table to save again', JG1.name, ` To start it now, open “Select Eligible Employees” of ${JG1.name} and press “Save Selection”.`],
    ['with no table that can be saved as it stands', null, ' '],
  ])('says when the balances could not be started, %s', async (_, balancesTable, advice) => {
    actions.followEntitlementTableAction.mockResolvedValueOnce({ ok: true, value: { table: JG1.name, employees: 5, from: [ALL_STAFF.name], startsOn: null, recalculating: false, balancesTable } });
    await ready();
    await press(followButton());
    await press(screen.getByTestId('entitlement-overlap-confirm'));
    const done = screen.getByTestId('entitlement-overlap-done').textContent!;
    expect(done).toContain(`Saved. 5 employees now follow ${JG1.name}.`);
    expect(done, 'nothing is recalculated').not.toContain(words.done.balances);
    const notStarted = screen.getByTestId('entitlement-overlap-not-started');
    expect([notStarted.getAttribute('role'), notStarted.textContent]).toEqual(['alert', `${words.done.notStarted}${advice}`]);
  });

  it('groups the thousands of both columns as the sentences do', async () => {
    answer(overlapServer({ tables: [JG1, { ...ALL_STAFF, employees: 12345 }] }));
    await ready();
    await press(followButton());
    expect([...screen.getByTestId('entitlement-overlap-confirm-step').querySelectorAll('tbody tr')].map((tr) => [...tr.children].map((td) => td.textContent))).toEqual([
      [JG1.name, '28', '28'],
      [ALL_STAFF.name, '12,345', '12,340'],
    ]);
  });

  it.each([
    ['somebody else changed it', { ok: false, error: words.errorStale.replace('{leaveType}', LEAVE_TYPE.name), stale: true }, `Not saved. The Annual Leave entitlement tables changed while this panel was open.`],
    ['other leave work has its turn', { ok: false, error: '', busy: { work: 'recalculating', done: 12, total: 640 } }, `Not saved yet. Leave balances are being worked out from an earlier change (12 of 640 employees done). ${words.stillTicked}`],
  ])('refused because %s: back to the list, read again, every tick kept', async (_, refusal, says) => {
    actions.followEntitlementTableAction.mockResolvedValueOnce(refusal);
    await ready();
    const reads = asked().length;
    await press(followButton());
    await press(screen.getByTestId('entitlement-overlap-confirm'));
    expect(screen.queryByTestId('entitlement-overlap-confirm-step')).toBeNull();
    expect(asked().length, 'the list is read again').toBe(reads + 1);
    expect(message()).toContain(says);
    expect([screen.getByTestId('entitlement-overlap-selected').textContent, radio(JG1.name).checked, followButton().disabled]).toEqual(['5 selected', true, false]);
    // Another choice: the message was about the one before.
    await press(box(NAMES[0]));
    expect(message()).toBe('');
    await settle();
    await press(followButton());
    await press(screen.getByTestId('entitlement-overlap-confirm'));
    expect(screen.getByTestId('entitlement-overlap-done')).toBeTruthy();
  });

  it('an answer that never arrived is not called a failure', async () => {
    actions.followEntitlementTableAction.mockRejectedValueOnce(new Error('gone'));
    await ready();
    await press(followButton());
    await press(screen.getByTestId('entitlement-overlap-confirm'));
    expect(message()).toContain(words.saveFailed);
  });
});

describe('Select Eligible Employees of a table somebody was taken out of', () => {
  const panel = en.admin.entitlementSelection.panel;
  const row = (n: number, over: Partial<SelectionCheckRow> = {}): SelectionCheckRow => ({
    employmentId: `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`, name: NAMES[n - 1], employeeCode: `FX-${n}`, company: 'Fictional Trading', jobGrade: 'JG1', selected: false,
    tableNow: { lineageId: JG1.lineageId, name: JG1.name }, tableAfter: { lineageId: JG1.lineageId, name: JG1.name }, other: null, ...over,
  });
  const NONE = { before: 0, after: 0, joining: 0, leaving: 0 };
  const answerFor = (ask: { view: string; selection: { putBack?: 'all' | string[] } }): { ok: true; value: EntitlementSelectionPage } => {
    const back = ask.selection.putBack === 'all' ? 2 : (ask.selection.putBack?.length ?? 0);
    const out = [1, 2].map((n) => row(n, { takenOut: { from: '2026-12-01', puttingBack: back === 2 || (back === 1 && n === 1) } }));
    return {
      ok: true,
      value: {
        rows: ask.view === 'takenOut' ? out : [row(3)], more: false, matching: ask.view === 'takenOut' ? 2 : 257,
        check: {
          asOf: OVERLAP_TODAY, startsLater: false, basis: 'b', chosen: 257 + back, inOther: { employees: 0, tables: [] }, joining: back, leaving: { employees: 0, to: [] }, withoutTable: NONE,
          tables: [{ lineageId: ALL_STAFF.lineageId, name: ALL_STAFF.name, ...NONE, before: 257, after: 257 + back, joining: back }], later: null, refusal: null, someCompaniesOnly: false, takenOut: { staying: 2 - back, puttingBack: back },
        },
      },
    };
  };
  beforeEach(() => {
    selection.searchEntitlementSelectionAction.mockImplementation(async (ask) => answerFor(ask));
    selection.saveEntitlementSelectionAction.mockResolvedValue({ ok: true, value: { memberCount: null, retiredRules: 0, employees: 258, startsOn: null, recalculating: true } });
  });
  const drawer = () =>
    render(wrap(
      <EntitlementSelectionDrawer templateLineageId={ALL_STAFF.lineageId} tableName={ALL_STAFF.name} leaveTypeName={LEAVE_TYPE.name} savedMode="criteria" savedCriteria={{ companyIds: ['c1'] }}
        filterFields={[{ name: 'companyIds', label: 'Company', options: [{ value: 'c1', label: 'Fictional Trading' }] }]} limitFields={[]} legacyRuleCount={1} onClose={() => undefined} onSaved={() => undefined} />,
    ));
  const except = () => screen.getByTestId('entitlement-selection-except').textContent;
  const lastSelection = () => selection.searchEntitlementSelectionAction.mock.calls.at(-1)![0];

  it('says how many, shows their names, and puts one back only when it is saved', async () => {
    drawer();
    await settle();
    expect(except()).toBe(`Except 2 employees taken out by HR. ${panel.seeTakenOut} ${panel.putAllBack}`);
    expect(lastSelection().selection.putBack ?? [], 'nobody by itself').toEqual([]);
    await press(screen.getByRole('button', { name: panel.seeTakenOut }));
    await settle();
    expect(lastSelection().view).toBe('takenOut');
    await press(screen.getByRole('button', { name: `Put ${NAMES[0]} back into this table` }));
    await settle();
    expect(lastSelection().selection.putBack).toEqual([row(1).employmentId]);
    expect(except()).toContain('1 employee will be put back.');
    expect(screen.getByRole('button', { name: `Keep ${NAMES[0]} out of this table` })).toBeTruthy();
    expect(selection.saveEntitlementSelectionAction).not.toHaveBeenCalled();
    await press(screen.getByTestId('entitlement-selection-save'));
    await press(screen.getByTestId('entitlement-selection-confirm'));
    expect(selection.saveEntitlementSelectionAction.mock.calls[0][0]).toMatchObject({ mode: 'criteria', criteria: { companyIds: ['c1'] }, putBack: [row(1).employmentId], basis: 'b' });
  });

  it('puts all of them back at once, or keeps them out after all', async () => {
    drawer();
    await settle();
    await press(screen.getByRole('button', { name: panel.putAllBack }));
    await settle();
    expect(lastSelection().selection.putBack).toBe('all');
    expect(except()).toContain('2 employees will be put back.');
    await press(within(screen.getByTestId('entitlement-selection-except')).getByRole('button', { name: panel.keepOut }));
    await settle();
    expect(lastSelection().selection.putBack ?? []).toEqual([]);
    expect(except()).toContain('Except 2 employees taken out by HR.');
  });
});
