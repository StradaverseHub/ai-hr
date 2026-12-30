/**
 * Board 86f2a191 — SETTINGS > LEAVE > APPROVAL WORKFLOW as one ordered list, as an administrator uses it:
 *   · what a row says, and that no control anywhere adds to dragging: no Move Up, Move Down, Make Inactive or organisation default, in
 *     any state and in six languages;
 *   · a new order: the bar, the numbers, Cancel, Save Order with the version it was read at, and what a refusal says;
 *   · the search: by name and code on the page, by Employee ID on the server after a pause, never an older reply, nothing in the address;
 *   · View, Edit, Copy, Preview, Archive, Restore and Delete, with what is confirmed first and what is refused.
 * Dragging itself (mouse, finger, keyboard), sizes and where things stand are test/leave-workflow-list-86f2a191.browser.test.tsx: jsdom
 * has no layout. Here the drag library's own answer is given to the page directly. What is stored is
 * test/leave-workflow-list-86f2a191-db.test.ts. Fictional names only.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { DndContextProps } from '@dnd-kit/core';

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()), useRouter: () => router }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const drag = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const real = await importOriginal<typeof import('@dnd-kit/core')>(), { createElement } = await import('react');
  return { ...real, DndContext: (props: DndContextProps) => { drag.props = props; return createElement(real.DndContext, props); } };
});

import type { LeaveWorkflowEmployeeAnswer } from '../core/leave-workflow-list';
import {
  AINA, BRANCH, CATALOGUES, FACTORY, LOCALES, MANAGEMENT, RETAIL, ROWS, STANDARD, W, bar, fill, handleOf, mountWorkflowList, orderShown, rowOf, workflowRow,
} from './helpers/leave-workflow-list-view';

const dnd = () => drag.props as DndContextProps;
/** The drag library reports that this row was put down on that one. */
const drop = (moved: string, onto: string) => act(async () => { dnd().onDragEnd!({ active: { id: moved }, over: { id: onto } } as never); });
const place = (workflow: string) => within(rowOf(workflow)).getByTestId('workflow-place').textContent;
const box = () => screen.getByRole<HTMLInputElement>('searchbox', { name: W.searchLabel });
const button = (name: string, within_: HTMLElement = document.body) => within(within_).getByRole<HTMLButtonElement>('button', { name });
const barHidden = () => bar().hasAttribute('inert') && bar().classList.contains('invisible');
/** What the search says it found. The drag library has a line of its own for what it speaks. */
const status = () => document.querySelector('p[role="status"]')!.textContent;
/** The whole text at once, as a paste: what is asked of the server does not hang on how fast the test types. */
const enter = (text: string) => fireEvent.change(box(), { target: { value: text } });
/** Where the focus goes when the control that was used is gone. */
const headingFocused = () => document.activeElement === screen.getByRole('heading', { name: W.listTitle });
const more = async (user: ReturnType<typeof userEvent.setup>, name: string) => { await user.click(button(`${W.more}: ${name}`)); return screen.findByRole('menu', { name: `${W.more}: ${name}` }); };
const item = (menu: HTMLElement, name: string) => within(menu).getByRole('menuitem', { name: new RegExp(`^${name}`) });
const items = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map((one) => one.firstElementChild!.textContent);
const found = (answer: Partial<LeaveWorkflowEmployeeAnswer>) => ({ ok: true as const, value: { tooMany: false, employees: [], ...answer } });

let said: MockInstance<typeof console.error>;
beforeEach(() => { vi.clearAllMocks(); said = vi.spyOn(console, 'error'); window.history.replaceState(null, '', '/admin/leave-config/approval-chains'); });
afterEach(() => { cleanup(); said.mockRestore(); });

describe('a row', () => {
  it('says its place, code, name, companies, levels and status, and what is never reached', () => {
    const { errors } = mountWorkflowList();
    expect(orderShown()).toEqual([RETAIL, MANAGEMENT, STANDARD, BRANCH]);
    expect([RETAIL, MANAGEMENT, STANDARD, BRANCH].map(place)).toEqual(['1', '2', '3', '4']);
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual(Object.values(W.column));
    expect(within(rowOf(MANAGEMENT)).getByText('MG-01')).toBeTruthy();
    expect(within(rowOf(MANAGEMENT)).getByText('Cendana Retail, Cendana Foods and 3 more')).toBeTruthy();
    expect(within(rowOf(STANDARD)).getByText(W.allCompanies)).toBeTruthy();
    expect(within(rowOf(RETAIL)).getByRole('link', { name: 'Retail Approval' }).getAttribute('href')).toBe(`/admin/leave-config/approval-chains/${RETAIL}`);
    expect(within(rowOf(BRANCH)).getByTestId('workflow-note').textContent).toBe('Not reached: Standard Leave Approval above covers everyone.');
    expect(screen.getAllByTestId('workflow-note')).toHaveLength(1);
    const archived = screen.getByRole('region', { name: 'Archived Workflows (1)' });
    expect(archived.textContent).toContain(W.notUsed);
    expect(within(archived).getByRole('link', { name: `${W.view}: Factory Approval` })).toBeTruthy();
    expect(barHidden()).toBe(true);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('has six dots drawn as an icon, a button named after the workflow, 44 by 44', () => {
    mountWorkflowList();
    for (const row of ROWS.filter((one) => one.active)) {
      const handle = button(fill(W.move, { name: row.name }));
      expect(handle).toBe(handleOf(row.id));
      expect(handle.querySelector('svg')!.getAttribute('class')).toMatch(/grip-vertical/);
      expect(handle.textContent, 'an icon, not characters').toBe('');
      expect(handle.className).toMatch(/\bsize-11\b/);
      expect(handle.className).toMatch(/\btouch-none\b/);
    }
  });

  it('of a workflow that is also for others can be viewed and copied, and nothing else', async () => {
    const user = userEvent.setup();
    mountWorkflowList({ rows: ROWS.map((row) => (row.id === MANAGEMENT ? { ...row, mine: false, reach: null, companies: { ...row.companies, others: true } } : { ...row, reach: null })) });
    const row = rowOf(MANAGEMENT);
    expect(row.textContent).toContain(W.notYours);
    expect(button(`${W.edit}: Management Approval`).disabled).toBe(true);
    expect(within(row).queryByRole('link', { name: `${W.edit}: Management Approval` })).toBeNull();
    expect(handleOf(MANAGEMENT).getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(handleOf(MANAGEMENT).getAttribute('aria-describedby')!)!.textContent).toBe(W.notYours);
    expect(items(await more(user, 'Management Approval'))).toEqual([W.copy, W.preview]);
    expect(handleOf(RETAIL).getAttribute('aria-disabled')).toBe('false');
  });

  it('an empty list says where leave goes', () => {
    mountWorkflowList({ rows: [], version: 0 });
    expect(screen.getByText(W.empty)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('nothing but dragging changes the order', () => {
  it.each(LOCALES)('%s: no Move, Make Inactive or default control in any state, and no missing message', async (locale) => {
    const user = userEvent.setup(), t = CATALOGUES[locale].leaveApprovalTemplates, w = t.workflows;
    // The words of the buttons the list had before, where this language does not use the same word for something else.
    const gone = [t.level.moveUp, t.level.moveDown, t.list.makeDefault, t.list.default, 'Make Inactive', 'Make inactive', 'Move Up', 'Move Down'];
    const { errors } = mountWorkflowList({ locale, actions: { searchEmployees: async () => found({ employees: [AINA] }) } });
    const names = () => [...document.querySelectorAll('button, a, [role="menuitem"]')].map((el) => `${el.getAttribute('aria-label') ?? ''} ${el.textContent}`);
    const check = (state: string) => { expect(names().length).toBeGreaterThan(5); expect(names().filter((name) => gone.some((word) => name.includes(word))), state).toEqual([]); };
    check('as read');
    for (const row of ROWS.filter((one) => one.active)) { await user.click(screen.getByRole('button', { name: `${w.more}: ${row.name}` })); await screen.findByRole('menu'); check(`menu of ${row.name}`); await user.keyboard('{Escape}'); }
    await drop(RETAIL, STANDARD); check('a new order');
    await user.click(screen.getByRole('button', { name: w.cancel }));
    fireEvent.change(screen.getByRole('searchbox', { name: w.searchLabel }), { target: { value: 'CHCE0067' } });
    await waitFor(() => expect(screen.getAllByTestId('workflow-used-for')).toHaveLength(1)); check('a search');
    expect(errors, errors.join('\n')).toEqual([]);
  });
});

describe('a new order', () => {
  it('shows the bar, takes the search box away, and numbers the rows; Cancel puts it back', async () => {
    const user = userEvent.setup();
    const { actions } = mountWorkflowList();
    await drop(STANDARD, RETAIL);
    expect(orderShown()).toEqual([STANDARD, RETAIL, MANAGEMENT, BRANCH]);
    expect([STANDARD, RETAIL, MANAGEMENT, BRANCH].map(place)).toEqual(['1', '2', '3', '4']);
    expect(barHidden()).toBe(false);
    expect(bar().textContent).toContain(`${W.orderChanged} ${W.orderChangedHelp}`);
    expect([box().disabled, box().placeholder]).toEqual([true, W.searchAfterOrder]);
    // The covering workflow is now above three others: said before it is saved.
    expect(screen.getAllByTestId('workflow-note').map((note) => note.textContent)).toEqual([
      'Not reached: Standard Leave Approval above covers everyone.', 'Used only for Annual Leave: Standard Leave Approval above covers everyone.', 'Not reached: Standard Leave Approval above covers everyone.']);
    await user.click(button(W.cancel));
    expect(orderShown()).toEqual([RETAIL, MANAGEMENT, STANDARD, BRANCH]);
    expect([barHidden(), box().disabled, headingFocused()]).toEqual([true, false, true]);
    expect(actions.saveOrder).not.toHaveBeenCalled();
  });

  it('dragged back to where it was, nothing is left to save', async () => {
    mountWorkflowList();
    await drop(STANDARD, RETAIL);
    await drop(STANDARD, MANAGEMENT);
    expect(orderShown()).toEqual([RETAIL, MANAGEMENT, STANDARD, BRANCH]);
    expect(barHidden()).toBe(true);
    await drop(RETAIL, RETAIL);
    expect(barHidden()).toBe(true);
  });

  it('is saved whole, with the version it was read at, and the next one with the version after that', async () => {
    const user = userEvent.setup();
    const { actions, reread } = mountWorkflowList();
    await drop(BRANCH, STANDARD);
    await user.click(button(W.saveOrder));
    await waitFor(() => expect(barHidden()).toBe(true));
    expect(actions.saveOrder.mock.calls).toEqual([[{ version: 7, ids: [RETAIL, MANAGEMENT, BRANCH, STANDARD] }]]);
    expect(toast.success).toHaveBeenCalledWith(W.orderSaved);
    expect(headingFocused()).toBe(true);
    expect(router.replace).toHaveBeenCalledWith('/admin/leave-config/approval-chains', { scroll: false });
    expect(router.refresh).not.toHaveBeenCalled();
    // Before the page has read the list again: the saved order stands, and a second one is based on it.
    expect(orderShown()).toEqual([RETAIL, MANAGEMENT, BRANCH, STANDARD]);
    await drop(MANAGEMENT, RETAIL);
    await user.click(button(W.saveOrder));
    await waitFor(() => expect(actions.saveOrder).toHaveBeenCalledTimes(2));
    expect(actions.saveOrder.mock.calls[1]).toEqual([{ version: 8, ids: [MANAGEMENT, RETAIL, BRANCH, STANDARD] }]);
    const byId = new Map(ROWS.map((row) => [row.id, row]));
    reread([MANAGEMENT, RETAIL, BRANCH, STANDARD, FACTORY].map((id) => byId.get(id)!), 9);
    expect(orderShown()).toEqual([MANAGEMENT, RETAIL, BRANCH, STANDARD]);
    expect(barHidden()).toBe(true);
  });

  it('of somebody else meanwhile: the save is refused, and Reload reads the list again', async () => {
    const user = userEvent.setup();
    const { actions, reread } = mountWorkflowList({ actions: { saveOrder: async () => ({ ok: false, error: W.refused.stale, stale: true }) } });
    await drop(BRANCH, RETAIL);
    await user.click(button(W.saveOrder));
    await waitFor(() => expect(within(bar()).getByRole('alert').textContent).toBe(W.refused.stale));
    // The message can show a moment before the bar stops saying that it saves.
    const reload = await within(bar()).findByRole('button', { name: W.reload });
    expect(within(bar()).queryByRole('button', { name: W.saveOrder }), 'the refused order cannot be sent again').toBeNull();
    await user.click(reload);
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(actions.saveOrder).toHaveBeenCalledTimes(1);
    reread([ROWS[2], ROWS[0], ROWS[1], ROWS[3], ROWS[4]], 9);
    expect(orderShown()).toEqual([STANDARD, RETAIL, MANAGEMENT, BRANCH]);
    expect(barHidden()).toBe(true);
  });

  it('that cannot be sent stays on the page and can be saved again', async () => {
    const user = userEvent.setup();
    const { actions } = mountWorkflowList();
    actions.saveOrder.mockRejectedValueOnce(new Error('offline'));
    await drop(BRANCH, RETAIL);
    await user.click(button(W.saveOrder));
    await waitFor(() => expect(within(bar()).getByRole('alert').textContent).toBe(W.requestFailed));
    await waitFor(() => expect(document.activeElement).toBe(button(W.saveOrder)));
    expect(orderShown()[0]).toBe(BRANCH);
    await user.click(button(W.saveOrder));
    await waitFor(() => expect(barHidden()).toBe(true));
    expect(actions.saveOrder.mock.calls.map(([input]) => input.ids[0])).toEqual([BRANCH, BRANCH]);
  });

  it('of a list that changed under it is dropped: it is never posted with rows that are not there', async () => {
    const { reread } = mountWorkflowList();
    await drop(BRANCH, RETAIL);
    reread([ROWS[0], ROWS[1], ROWS[2]], 8);
    expect(orderShown()).toEqual([RETAIL, MANAGEMENT, STANDARD]);
    expect(barHidden()).toBe(true);
  });

  it('of an administrator of some companies says nothing about what is not reached until it is saved', async () => {
    mountWorkflowList({ rows: ROWS.map((row) => ({ ...row, reach: null })) });
    expect(screen.getAllByTestId('workflow-note')).toHaveLength(1);
    await drop(BRANCH, RETAIL);
    expect(screen.queryAllByTestId('workflow-note')).toEqual([]);
  });

  it('is spoken at every step, and asks before the page is left', async () => {
    mountWorkflowList();
    const { announcements, screenReaderInstructions } = dnd().accessibility!;
    expect(screenReaderInstructions!.draggable).toBe(W.dragHelp);
    const [moved, over] = [{ id: STANDARD }, { id: RETAIL }];
    expect(announcements!.onDragStart({ active: moved } as never)).toBe('Standard Leave Approval picked up, place 3 of 4.');
    expect(announcements!.onDragOver({ active: moved, over: moved } as never), 'its own place would cut off the words before').toBeUndefined();
    expect(announcements!.onDragOver({ active: moved, over } as never)).toBe('Standard Leave Approval, place 1 of 4.');
    expect(announcements!.onDragOver({ active: moved, over: moved } as never)).toBe('Standard Leave Approval, place 3 of 4.');
    expect(announcements!.onDragEnd({ active: moved, over } as never)).toBe('Standard Leave Approval put down at place 1 of 4. Save Order to keep it.');
    expect(announcements!.onDragCancel({ active: moved, over } as never)).toBe('Standard Leave Approval put back at place 3.');
    const leave = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await drop(STANDARD, RETAIL);
    fireEvent.click(screen.getByRole('link', { name: `${W.view}: Factory Approval` }));
    expect(leave).toHaveBeenCalledWith(W.leaveUnsaved);
    leave.mockRestore();
  });
});

describe('the search', () => {
  it('by part of a name or a code, letter by letter, on the page, the archived ones too', async () => {
    const user = userEvent.setup();
    const { actions } = mountWorkflowList();
    await user.type(box(), 'rt');
    expect(orderShown()).toEqual([RETAIL]);
    expect([place(RETAIL), status()]).toEqual(['1', '1 workflow found']);
    expect(screen.queryByRole('region', { name: /Archived/ })).toBeNull();
    await user.clear(box());
    await user.type(box(), 'fm');
    expect(orderShown()).toEqual([]);
    expect(screen.getByRole('region', { name: 'Archived Workflows (1)' }).textContent).toContain('Factory Approval');
    await user.clear(box());
    await user.type(box(), 'zz');
    expect(status()).toBe('No workflow matches "zz". Type at least 3 characters to search by Employee ID.');
    expect(actions.searchEmployees, 'two characters are no Employee ID').not.toHaveBeenCalled();
    enter(' OLD br');
    expect(orderShown()).toEqual([BRANCH]);
    expect(place(BRANCH), 'the place in the whole list').toBe('4');
  });

  it('turns dragging off and says why; Clear and Escape bring the list back', async () => {
    const user = userEvent.setup();
    mountWorkflowList();
    await user.type(box(), 'approval');
    expect(screen.getByText(W.clearToOrder, { selector: 'p' })).toBeTruthy();
    for (const id of orderShown()) {
      const handle = handleOf(id!);
      expect(handle.getAttribute('aria-disabled')).toBe('true');
      expect(handle.className).toMatch(/opacity-40/);
      expect(document.getElementById(handle.getAttribute('aria-describedby')!)!.textContent).toBe(W.clearToOrder);
    }
    expect(barHidden(), 'no Save Order while searching').toBe(true);
    await user.click(button(W.clear));
    expect([box().value, document.activeElement]).toEqual(['', box()]);
    expect(orderShown()).toHaveLength(4);
    expect(handleOf(RETAIL).getAttribute('aria-disabled')).toBe('false');
    await user.type(box(), 'retail{Escape}');
    expect(box().value).toBe('');
    expect(orderShown()).toHaveLength(4);
  });

  it('by Employee ID: asked once after a pause, answered under the workflow that decides, and nowhere in the address', async () => {
    const { actions } = mountWorkflowList({ actions: { searchEmployees: async () => found({ employees: [{ ...AINA, leaveTypes: [{ name: 'Annual Leave', workflowId: MANAGEMENT }] }] }) } });
    for (const text of ['chc', 'chce', 'chce-', 'chce-0', 'chce-00', 'chce-006', 'chce-0067']) enter(text);
    expect(actions.searchEmployees, 'not while the person is typing').not.toHaveBeenCalled();
    await waitFor(() => expect(orderShown()).toEqual([RETAIL, MANAGEMENT]));
    expect(actions.searchEmployees.mock.calls, 'once, for the last text').toEqual([['chce-0067']]);
    const lines = (id: string) => within(rowOf(id)).getAllByTestId('workflow-used-for').map((line) => line.textContent);
    expect(lines(RETAIL)).toEqual(['Used for Aina Rahman, CHCE0067', 'Annual Leave uses Management Approval.']);
    expect(lines(MANAGEMENT)).toEqual(['Used for Aina Rahman, CHCE0067: Annual Leave']);
    expect(status()).toBe('2 workflows found');
    expect(window.location.href).not.toMatch(/0067/);
    expect(router.replace).not.toHaveBeenCalled();
    expect([box().getAttribute('name'), box().getAttribute('autocomplete'), box().closest('form')]).toEqual([null, 'off', null]);
    expect(JSON.stringify(said.mock.calls)).not.toMatch(/0067/);
  });

  it('an older reply never replaces a newer one, whichever comes last', async () => {
    const waiting = new Map<string, (answer: ReturnType<typeof found>) => void>();
    const { actions } = mountWorkflowList({ actions: { searchEmployees: (text) => new Promise((resolve) => { waiting.set(text, resolve); }) } });
    enter('che');
    await waitFor(() => expect(actions.searchEmployees).toHaveBeenCalledTimes(1));
    expect(status()).toBe(W.searching);
    enter('chce0067');
    await waitFor(() => expect(actions.searchEmployees).toHaveBeenCalledTimes(2));
    const [older, newer] = [...waiting.values()];
    await act(async () => newer(found({ employees: [AINA] })));
    expect(orderShown()).toEqual([RETAIL]);
    await act(async () => older(found({ employees: [{ ...AINA, name: 'Somebody Else', workflowId: STANDARD }] })));
    expect(orderShown()).toEqual([RETAIL]);
    expect(document.body.textContent).not.toContain('Somebody Else');
  });

  it('nobody, too many, and somebody whom no workflow covers', async () => {
    const { actions } = mountWorkflowList();
    enter('zzz9');
    await waitFor(() => expect(status()).toBe('No workflow or employee matches "zzz9".'));
    actions.searchEmployees.mockResolvedValue(found({ tooMany: true }));
    enter('zzz99');
    await waitFor(() => expect(status()).toBe('More than 5 employees match. Type more of the Employee ID.'));
    actions.searchEmployees.mockResolvedValue(found({ employees: [{ ...AINA, workflowId: null }] }));
    enter('zzz999');
    await waitFor(() => expect(screen.getByText('No workflow covers Aina Rahman, CHCE0067. Approval goes to the Direct Superior, then HR.')).toBeTruthy());
    expect(orderShown()).toEqual([]);
  });

  it('a lookup that fails says so and can be tried again; the workflows found by name stay', async () => {
    const user = userEvent.setup();
    const { actions } = mountWorkflowList();
    actions.searchEmployees.mockResolvedValueOnce({ ok: false });
    enter('retail');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(W.lookupFailed);
    expect(orderShown()).toEqual([RETAIL]);
    actions.searchEmployees.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(found({}));
    await user.click(button(W.tryAgain));
    await waitFor(() => expect(actions.searchEmployees).toHaveBeenCalledTimes(2));
    await user.click(await screen.findByRole('button', { name: W.tryAgain }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(status()).toBe('1 workflow found');
  });
});

describe('Archive, Restore and Delete', () => {
  it('Archive is confirmed first, and says how many employees no other workflow covers', async () => {
    const user = userEvent.setup();
    const { actions, reread } = mountWorkflowList({ actions: { checkArchive: async () => ({ ok: true, value: { uncovered: 12 } }) } });
    await user.click(item(await more(user, 'Standard Leave Approval'), W.archive));
    const dialog = await screen.findByRole('alertdialog', { name: 'Archive Standard Leave Approval?' });
    expect(dialog.textContent).toContain(`${W.archiveHelp} No other workflow covers 12 employees. Their leave will go to the Direct Superior, then HR.`);
    await user.click(button(W.cancel, dialog));
    expect(actions.archive).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(button(`${W.more}: Standard Leave Approval`)));
    await user.click(item(await more(user, 'Standard Leave Approval'), W.archive));
    await user.click(button(W.archive, await screen.findByRole('alertdialog')));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Standard Leave Approval archived.'));
    expect(headingFocused()).toBe(true);
    expect(actions.archive.mock.calls).toEqual([[STANDARD]]);
    expect(router.replace).toHaveBeenCalledTimes(1);
    reread([ROWS[0], ROWS[1], { ...ROWS[3], behind: [] }, ROWS[4], { ...ROWS[2], active: false, reach: null }], 8);
    expect(orderShown()).toEqual([RETAIL, MANAGEMENT, BRANCH]);
    expect(screen.getByRole('region', { name: 'Archived Workflows (2)' }).textContent).toContain('Standard Leave Approval');
  });

  it('without anybody left uncovered it says only what archiving means', async () => {
    const user = userEvent.setup();
    mountWorkflowList();
    await user.click(item(await more(user, 'Retail Approval'), W.archive));
    expect(within(await screen.findByRole('alertdialog')).getByText(W.archiveHelp)).toBeTruthy();
  });

  it('a workflow that a leave type chose is not archived: the page names the leave type and asks nothing of the server', async () => {
    const user = userEvent.setup();
    const { actions } = mountWorkflowList();
    await user.click(item(await more(user, 'Management Approval'), W.archive));
    const dialog = await screen.findByRole('alertdialog', { name: 'Management Approval cannot be archived yet' });
    expect(dialog.textContent).toContain(fill(W.chosenFirst, { types: 'Annual Leave' }));
    expect(within(dialog).getAllByRole('button').map((one) => one.textContent)).toEqual([W.close]);
    await user.click(button(W.close, dialog));
    expect(actions.checkArchive).not.toHaveBeenCalled();
  });

  it('what the server refuses is said, before and after the question', async () => {
    const user = userEvent.setup();
    const { actions } = mountWorkflowList({ actions: { archive: async () => ({ ok: false, error: W.refused.archived }) } });
    actions.checkArchive.mockResolvedValueOnce({ ok: false, error: W.refused.gone });
    await user.click(item(await more(user, 'Retail Approval'), W.archive));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(W.refused.gone);
    await user.click(button(W.close, dialog));
    await user.click(item(await more(user, 'Retail Approval'), W.archive));
    await user.click(button(W.archive, await screen.findByRole('alertdialog')));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(W.refused.archived));
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('Delete is offered only for one that nothing used, and confirmed', async () => {
    const user = userEvent.setup();
    const { actions } = mountWorkflowList();
    expect(items(await more(user, 'Retail Approval'))).toEqual([W.copy, W.preview, W.archive]);
    await user.keyboard('{Escape}');
    const menu = await more(user, 'Old Branch Approval');
    expect(items(menu)).toEqual([W.copy, W.preview, W.archive, W.delete]);
    await user.click(item(menu, W.delete));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Old Branch Approval?' });
    expect(dialog.textContent).toContain(W.deleteHelp);
    await user.click(button(W.delete, dialog));
    await waitFor(() => expect(actions.remove.mock.calls).toEqual([[BRANCH]]));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Old Branch Approval deleted.'));
  });

  it('Restore brings one back to the bottom; none of the three is possible while an order waits to be saved', async () => {
    const user = userEvent.setup();
    const { actions, reread } = mountWorkflowList();
    await drop(BRANCH, RETAIL);
    expect(button(`${W.restore}: Factory Approval`).disabled).toBe(true);
    const menu = await more(user, 'Old Branch Approval');
    for (const name of [W.archive, W.delete]) {
      expect(item(menu, name).getAttribute('aria-disabled')).toBe('true');
      expect(item(menu, name).textContent).toContain(W.orderFirst);
      await user.click(item(menu, name));
    }
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(button(W.cancel));
    await user.click(button(`${W.restore}: Factory Approval`));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Factory Approval restored at the bottom of the list. Drag it to its place.'));
    expect(actions.restore.mock.calls).toEqual([[FACTORY]]);
    reread([...ROWS.slice(0, 4), workflowRow({ id: FACTORY, code: 'FM-01', name: 'Factory Approval' })], 8);
    expect(orderShown().at(-1)).toBe(FACTORY);
    expect(place(FACTORY)).toBe('5');
  });

  it('More is a menu of the keyboard: the arrows go round, Escape and Tab close it, and the focus goes back', async () => {
    const user = userEvent.setup();
    mountWorkflowList();
    const opener = button(`${W.more}: Old Branch Approval`);
    opener.focus();
    await user.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    const at = () => document.activeElement!.firstElementChild!.textContent;
    await waitFor(() => expect(at()).toBe(W.copy));
    await user.keyboard('{ArrowUp}'); expect(at()).toBe(W.delete);
    await user.keyboard('{ArrowDown}'); expect(at()).toBe(W.copy);
    await user.keyboard('{End}'); expect(at()).toBe(W.delete);
    await user.keyboard('{Home}'); expect(at()).toBe(W.copy);
    expect(item(menu, W.copy).getAttribute('href')).toBe(`/admin/leave-config/approval-chains/new?copyFrom=${BRANCH}`);
    expect(item(menu, W.preview).getAttribute('href')).toBe(`/admin/leave-config/approval-chains/${BRANCH}#template-preview`);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(opener);
    await user.click(opener);
    await screen.findByRole('menu');
    await user.click(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
