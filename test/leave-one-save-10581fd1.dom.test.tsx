/**
 * Board 10581fd1 (part 2) — THE STEPS OF A LEAVE TYPE ARE ONE SCREEN WITH ONE SAVE. The shipping screen, guard, bar and cards, with a
 * stand-in for the server and for Next's router (test/helpers/leave-one-save-screen.tsx says what they keep to). Fictional values.
 *
 *  §A moving between the steps keeps what was typed, and a step that is not shown takes no focus and is not read out;
 *  §B one Save sends the changed cards of every step together, once, and afterwards every step starts from what is saved;
 *  §C a refusal keeps everything, opens the step of the first problem and marks each step that has one;
 *  §D two administrators: the same section is refused, also when the page was drawn again meanwhile; different ones are both saved;
 *  §E the reminder offers Save, and leaves only after a Save that went through; the draft of a new table is asked about by itself;
 *  §F the actions with a question of their own ask HR to save first, and so does opening a table; Enter in a field saves; it never
 *     starts creating a table;
 *  §G No Balance chosen while a setting it does not use is unsaved;
 *  §H the sign-in ended, the connection is gone, or a Save was stored and its answer lost;
 *  §I Discard Changes;
 *  §J the scheduler and Allow proration of Leave Policy (80f9d462) are two cards of it like any other.
 *
 * What it writes is in test/leave-one-save-10581fd1-db.test.ts, how it looks in …-10581fd1.browser.test.tsx. The drawer a table is open
 * in (45febbb2), by itself: test/entitlement-table-drawer-45febbb2.dom.test.tsx.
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
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import type { LeaveTypeScreenView } from '../lib/leave-configuration-tabs';
import { LEAVE_SETTINGS_HREF } from '../packs/leave';
import { addressNow, router } from './helpers/address-store';
import { THREE_STEP } from './helpers/approval-workflow-field';
import { scheduleOn } from './helpers/automatic-scheduler-screens';
import { CHANGED, LEAVE_ID, NAME, OFFICE_TABLE, OneLeaveType, OneSaveServer, STANDARD_TABLE, at, inWords, leaveLeaveType, openLeaveType, openedSteps, shownStep, stepBox, stopped, storedAnnual } from './helpers/leave-one-save-screen';

const BAR = en.admin.leaveConfigTypes.saveBar;
const LEAVE = en.admin.leave;
const TYPE = en.admin.leaveConfigTypes.entitlementType;
const LIST = '/admin/leave-config/types';
const STEP: Record<LeaveTypeScreenView, string> = { type: 'Basic Information', policy: 'Leave Policy', application: 'Application Rules', tables: 'Entitlement Table' };
type User = ReturnType<typeof userEvent.setup>;

/** The page after everything that follows from what was done. */
const settle = (ms = 40) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
let errors: unknown[] = [];
function open(server: OneSaveServer, href = at('type')) {
  const opened = openLeaveType(server, href);
  return render(inWords('en', en, <OneLeaveType server={server} {...opened} />, (error) => errors.push(error)));
}
const bar = () => within(screen.getByTestId('tab-save-bar'));
const says = () => screen.getByTestId('tab-save-says').textContent;
const saveButton = () => screen.getByTestId('tab-save-bar').querySelectorAll('button')[screen.getByTestId('tab-save-bar').querySelectorAll('button').length - 1] as HTMLButtonElement;
const discardButton = () => bar().getByRole<HTMLButtonElement>('button', { name: LEAVE.discardChanges });
const stepsBar = () => within(screen.getByTestId('step-progress'));
/** Each step and the word a screen reader adds for its dot. */
const marks = () => Object.fromEntries(stepsBar().getAllByRole('listitem').flatMap((li) => {
  const [, name, mark] = /^([^:]+): [^,]+(?:, (.+))?$/.exec(li.firstElementChild!.querySelector('.sr-only')!.textContent!)!;
  return mark ? [[name, mark]] : [];
}));
const [UNSAVED, FAILED] = [en.components.stepProgress.markUnsaved, en.components.stepProgress.markFailed];
async function go(user: User, view: LeaveTypeScreenView) {
  await user.click(stepsBar().getByRole('link', { name: new RegExp(`^${STEP[view]}:`) }));
  await settle();
}
const press = async (user: User, name: string) => { await user.click(screen.getByRole('button', { name })); await settle(); };
async function save(user: User) {
  await waitFor(() => expect(saveButton()).toBeEnabled());
  await user.click(saveButton());
  await settle();
}
/** Save, and yes to "Save changes?", which a new name asks. */
async function saveWithName(user: User) {
  await save(user);
  await user.click(within(screen.getByRole('alertdialog', { name: LEAVE.saveConfirmTitle })).getByRole('button', { name: LEAVE.saveConfirmConfirm }));
  await settle();
}

const inStep = <T extends HTMLElement>(view: LeaveTypeScreenView, selector: string) => stepBox(view)!.querySelector<T>(selector)!;
const nameField = () => inStep<HTMLInputElement>('type', 'input[name="name"]:not([type="hidden"])');
const negativeBox = () => inStep<HTMLInputElement>('policy', '[data-testid="policy-negative-balance"] input[type="checkbox"]');
const negativeMax = () => inStep<HTMLInputElement>('policy', 'input[name="maxNegativeBalance"]:not([type="hidden"])');
const noticeField = () => inStep<HTMLInputElement>('application', 'input[name="minAdvanceDays"]');
const defaultTable = () => screen.getByTestId<HTMLSelectElement>('default-table-select');
const [SCHEDULER, PRORATION] = [en.admin.leaveTypeSchedule, en.admin.leaveTypeProration];
const scheduler = () => inStep('policy', '[data-testid="automatic-scheduler"]');
const schedulerSwitch = () => inStep<HTMLInputElement>('policy', '[data-testid="automatic-scheduler"] [role="switch"]');
/** New Joiners and Resignees. */
const ticks = () => [...inStep('policy', '[data-testid="allow-proration"]').querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
const cycleNow = () => inStep<HTMLInputElement>('policy', 'input[name="yearCycleValue"]').value;
async function chooseCycle(user: User, value: string) {
  const list = within(screen.getByTestId('leave-cycle-field')).getByRole('combobox');
  await user.click(list);
  await user.click(document.getElementById(list.getAttribute('aria-controls')!)!.querySelector(`[data-value="${value}"]`)!);
  await settle();
}
/** The name of the table that is open in the drawer, and the drawer's own Save. */
const tableName = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Table Name *' });
const saveTable = async (user: User) => { await user.click(screen.getByTestId('entitlement-drawer-save')); await settle(); };
const openTable = async (user: User, link = 'Edit Standard Table') => { await user.click(screen.getByRole('link', { name: link })); await settle(); };
/** The drawer once it has slid out. */
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
/** As a link to the employees of a table does, wherever it stands. */
const goToTable = async (lineageId: string) => { act(() => { window.location.hash = `#select-${lineageId}`; }); await settle(60); };
const draftName = () => document.querySelector<HTMLInputElement>('[data-testid="entitlement-create-basic"] input[name="name"]')!;
const retype = async (user: User, field: HTMLInputElement, value: string) => { await user.clear(field); await user.type(field, value); await settle(); };
const allowNegative = async (user: User, maximum = '5') => { await user.click(negativeBox()); await user.type(negativeMax(), maximum); await settle(); };
/** What the last Save sent, by kind, with what each card was drawn with. */
const sent = (server: OneSaveServer, n = -1) => server.saves.at(n)!.cards;
const posted = (card: ReturnType<typeof sent>[number], name: string) => card.entries.find(([field]) => field === name)?.[1];
const dialog = (name: string) => screen.queryByRole('alertdialog', { name });
const reminder = () => dialog(`Save your changes to ${NAME}?`);
const back = async () => { await act(async () => { window.history.back(); await new Promise((done) => setTimeout(done, 60)); }); };
const forward = async () => { await act(async () => { window.history.forward(); await new Promise((done) => setTimeout(done, 60)); }); };
const warnsOnClose = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
/** The leave type opened from the list, so the browser's Back leads there. */
function fromTheList(server: OneSaveServer, view: LeaveTypeScreenView = 'type') {
  window.history.pushState(null, '', LIST);
  window.history.pushState(null, '', at(view));
  return open(server, at(view));
}
const onTheList = () => window.location.pathname + window.location.search === LIST;

let session: 'alive' | 'signed-out' | 'offline' = 'alive';
beforeEach(() => {
  errors = [];
  session = 'alive';
  vi.stubGlobal('fetch', vi.fn(async (address: string) => {
    expect(address).toBe('/login/api/activity');
    if (session === 'offline') throw new TypeError('Failed to fetch');
    return { status: session === 'signed-out' ? 401 : 204 };
  }));
  vi.mocked(createEntitlementTableAction).mockReset();
});
afterEach(() => {
  leaveLeaveType();
  vi.unstubAllGlobals();
  expect(errors, 'every text is there').toEqual([]);
});

describe('§A one screen', () => {
  it('what was typed on a step is there when it is opened again, and moving asks nothing and reads nothing twice', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server);
    expect([openedSteps(), says(), saveButton().disabled, discardButton().disabled]).toEqual([['type'], '', true, true]);
    await retype(user, nameField(), 'Fictional Renamed Leave');
    const kept = nameField();
    const depth = window.history.length;

    await go(user, 'policy');
    await allowNegative(user);
    await go(user, 'application');
    await retype(user, noticeField(), '7');
    expect(window.history.length, 'each step is an entry of its own').toBe(depth + 2);
    expect(window.location.pathname + window.location.search).toBe(at('application'));
    expect(server.reads, 'the three were read together').toEqual([at('type')]);

    expect([openedSteps(), shownStep()]).toEqual([['type', 'policy', 'application'], ['application']]);
    for (const view of ['type', 'policy'] as const) {
      expect(stepBox(view), view).toHaveAttribute('hidden');
      expect(stepBox(view), `${view}: nothing in it takes the focus or is read out`).toHaveAttribute('inert');
    }
    expect(screen.queryByRole('textbox', { name: LEAVE.nameLabel })).toBeNull();
    expect(says()).toBe('Not saved yet: Basic Information, Leave Policy, Application Rules');
    expect(marks()).toEqual({ [STEP.type]: UNSAVED, [STEP.policy]: UNSAVED, [STEP.application]: UNSAVED });

    // The browser's Back and Forward move between the steps too.
    await back();
    expect([shownStep(), addressNow()]).toEqual([['policy'], { view: 'policy' }]);
    expect([negativeBox().checked, negativeMax().value]).toEqual([true, '5']);
    await back();
    expect([shownStep(), nameField().value]).toEqual([['type'], 'Fictional Renamed Leave']);
    expect(nameField(), 'the same field, not a new one with the same text').toBe(kept);
    await forward();
    await forward();
    expect([shownStep(), noticeField().value]).toEqual([['application'], '7']);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(server.reads).toEqual([at('type')]);
    expect(says()).toBe('Not saved yet: Basic Information, Leave Policy, Application Rules');
  });

  it('Entitlement Table is read when it is first opened; a table opened on it is not read again, and is kept until HR closes it', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server);
    await go(user, 'tables');
    expect(server.reads).toEqual([at('type'), at('tables')]);
    await openTable(user);
    expect([addressNow(), server.reads.length]).toEqual([{ view: 'tables', editTemplate: STANDARD_TABLE }, 2]);
    await retype(user, tableName(), 'Fictional Table');
    expect(says()).toBe('Not saved yet: Entitlement Table');
    // Two entries back is another step: the table would be closed by that.
    await act(async () => { window.history.go(-2); await new Promise((done) => setTimeout(done, 60)); });
    await user.click(within(dialog(LEAVE.workspaceCloseTableTitle)!).getByRole('button', { name: 'Stay' }));
    await settle();
    expect([addressNow(), shownStep(), tableName().value]).toEqual([{ view: 'tables', editTemplate: STANDARD_TABLE }, ['tables'], 'Fictional Table']);
    await retype(user, tableName(), 'Standard Table');
    await back();
    expect([screen.queryByRole('alertdialog'), addressNow()], 'as it was: nothing is asked').toEqual([null, { view: 'tables' }]);
    await closed();
    await go(user, 'policy');
    await go(user, 'tables');
    expect([marks(), server.reads.length]).toEqual([{}, 2]);
  });

  it('a step is opened by its own address, by the keyboard, and the older addresses of the two steps are the same step', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('application'));
    expect([shownStep(), stepsBar().getByText('Application Rules: Current')]).toEqual([['application'], expect.anything()]);
    const link = stepsBar().getByRole('link', { name: /^Leave Policy:/ });
    act(() => link.focus());
    await user.keyboard('{Enter}');
    await settle();
    expect(shownStep()).toEqual(['policy']);
    expect(stepsBar().getByText('Leave Policy: Current').closest('[aria-current="step"]'), 'the focus stays in the bar, on the open step').toHaveFocus();
    expect(server.reads).toHaveLength(1);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('a step of a leave type that has fewer steps, or that is not there any more, opens Basic Information', async () => {
    const server = new OneSaveServer(en, storedAnnual({ entitlementType: 'none', paid: true }));
    open(server, at('tables'));
    expect(shownStep()).toEqual(['type']);
    expect(stepsBar().getAllByRole('listitem')).toHaveLength(3);
  });
});

describe('§B one Save', () => {
  it('sends the changed cards of every step in one request, in the order of the steps, each with what it was drawn with', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server);
    await go(user, 'tables');
    await user.selectOptions(defaultTable(), STANDARD_TABLE);
    await go(user, 'application');
    await retype(user, noticeField(), '7');
    await go(user, 'policy');
    await allowNegative(user);
    await go(user, 'type');
    await retype(user, nameField(), 'Fictional Renamed Leave');
    expect(says()).toBe('Not saved yet: Basic Information, Leave Policy, Application Rules, Entitlement Table');
    const reads = server.reads.length;
    await saveWithName(user);

    expect(server.saves).toHaveLength(1);
    expect(server.saves[0]!.leaveTypeId).toBe(LEAVE_ID);
    expect(sent(server).map((card) => card.kind)).toEqual(['type', 'negativeBalance', 'type', 'defaultTable']);
    expect(sent(server).map((card) => Object.keys(card.drawn!).length > 0)).toEqual([true, true, true, true]);
    expect(sent(server)[1]!.drawn).toEqual({ allow_negative_balance: 'false', max_negative_balance: 'null', negative_pay_item_id: 'null' });
    expect(sent(server)[3]!.drawn).toEqual({ default_entitlement_template_lineage_id: 'null' });
    expect(server.stored).toMatchObject({ type: { name: 'Fictional Renamed Leave', allowNegativeBalance: true, maxNegativeBalance: 5, minAdvanceDays: 7 }, defaultTable: STANDARD_TABLE });

    // Every step starts from what is saved: no dot, nothing to save, nothing to discard.
    expect([says(), marks(), saveButton().disabled, discardButton().disabled, warnsOnClose()]).toEqual([BAR.saved, {}, true, true, false]);
    expect(server.reads.slice(reads), 'the step on the screen is read once more, the others when they are opened').toEqual([at('type')]);
    expect(nameField()).toHaveValue('Fictional Renamed Leave');
    await go(user, 'policy');
    expect([negativeBox().checked, negativeMax().value, noticeField().value]).toEqual([true, '5.00', '7']);
    await go(user, 'tables');
    expect(defaultTable()).toHaveValue(STANDARD_TABLE);
    expect([marks(), server.saves.length]).toEqual([{}, 1]);

    // The next Save compares with what this one stored.
    await go(user, 'policy');
    await retype(user, negativeMax(), '6');
    await save(user);
    expect(sent(server)[0]!.drawn).toMatchObject({ allow_negative_balance: 'true', max_negative_balance: '5' });
    expect([says(), server.stored.type.maxNegativeBalance]).toEqual([BAR.saved, 6]);
  });

  it('a double click saves once, and pressing Save changes nothing HR typed while it ran', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('application'));
    await retype(user, noticeField(), '7');
    let finish = () => {};
    server.answer = (input) => new Promise((done) => { finish = () => void server.commit(input).then(done); });
    const button = saveButton();
    act(() => { button.click(); button.click(); });
    await settle();
    expect(server.saves).toHaveLength(1);
    expect(saveButton()).toHaveAttribute('aria-busy', 'true');
    expect(saveButton()).toBeDisabled();
    act(() => button.click());
    // HR goes on typing on another step while it runs.
    await go(user, 'policy');
    await allowNegative(user);
    await act(async () => finish());
    await settle();
    expect(server.saves).toHaveLength(1);
    expect(server.stored.type).toMatchObject({ minAdvanceDays: 7, allowNegativeBalance: false });
    expect([says(), marks(), negativeMax().value]).toEqual(['Not saved yet: Leave Policy', { [STEP.policy]: UNSAVED }, '5']);
    server.answer = null;
    await save(user);
    expect([says(), server.stored.type.maxNegativeBalance]).toEqual([BAR.saved, 5]);
  });

  it('each question is asked once a Save, one after the other, and "no" to any sends nothing', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server);
    await retype(user, nameField(), 'Fictional Renamed Leave');
    await user.click(screen.getByRole('radio', { name: TYPE.none }));
    await settle();
    await go(user, 'application');
    await retype(user, noticeField(), '7');
    await save(user);
    // The type's own question, which is about the box on Leave Policy too; it stands for the name as well.
    const question = screen.getByRole('alertdialog', { name: LEAVE.saveConfirmTitle });
    expect(question).toHaveTextContent(`Every day of ${NAME} will be paid, and no balance is checked.`);
    await user.click(within(question).getByRole('button', { name: en.common.cancel }));
    await settle();
    expect([server.saves.length, saveButton().disabled]).toEqual([0, false]);
    await save(user);
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: LEAVE.saveConfirmConfirm }));
    await settle();
    expect(screen.queryByRole('alertdialog'), 'and not a second one').toBeNull();
    expect(server.saves).toHaveLength(1);
    expect(sent(server).map((card) => card.kind)).toEqual(['type', 'type']);
  });

  it('what another administrator saved meanwhile in another section is there after the Save', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('policy'));
    await go(user, 'application');
    await go(user, 'policy');
    await allowNegative(user);
    server.change((now) => ({ ...now, type: { ...now.type, minAdvanceDays: 14 } }));
    await save(user);
    expect(server.stored.type, 'both are saved').toMatchObject({ allowNegativeBalance: true, minAdvanceDays: 14 });
    expect([says(), noticeField().value]).toEqual([BAR.saved, '14']);
  });

  it('it is there also when HR moves to that section before the page was read again', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('application'));
    await go(user, 'policy');
    await allowNegative(user);
    server.change((now) => ({ ...now, type: { ...now.type, minAdvanceDays: 14 } }));
    let answer = () => {};
    server.hold = new Promise((done) => { answer = done; });
    await save(user);
    expect([says(), server.reads.at(-1)]).toEqual([BAR.saved, at('policy')]);
    // The move drops the answer that is on its way: the step HR is on now is read instead.
    await go(user, 'application');
    expect([noticeField().value, server.reads.at(-1)]).toEqual(['3', at('application')]);
    await act(async () => answer());
    await settle();
    expect([noticeField().value, marks()]).toEqual(['14', {}]);
    const read = server.reads.length;
    await go(user, 'policy');
    expect(server.reads, 'and nothing twice').toHaveLength(read);
  });

  it('Entitlement Table is read again too when HR asks for the employees without a table before that answer came', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('tables'));
    await user.selectOptions(defaultTable(), STANDARD_TABLE);
    await settle();
    let answer = () => {};
    server.hold = new Promise((done) => { answer = done; });
    await save(user);
    const read = server.reads.length;
    await user.click(screen.getByTestId('coverage-line-see'));
    await settle();
    expect([server.reads.length, new URL(server.reads.at(-1)!, window.location.href).searchParams.get('status')]).toEqual([read + 1, 'uncovered']);
    await act(async () => answer());
    await settle();
    expect([defaultTable().value, addressNow(), marks(), server.reads.length]).toEqual([STANDARD_TABLE, { view: 'tables', coverage: '1', status: 'uncovered' }, {}, read + 1]);
  });
});

describe('§C a refusal', () => {
  it('opens the step of the first card with a problem, marks each step that has one, and keeps every value', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server);
    await retype(user, nameField(), 'Fictional Renamed Leave');
    await go(user, 'policy');
    await allowNegative(user);
    await go(user, 'application');
    await retype(user, noticeField(), '7');
    await go(user, 'type');
    // The server names the cards by their place in what was sent, in any order.
    server.answer = async () => ({ ok: false, errors: [{ index: 2, error: 'Fictional problem of the notice.' }, { index: 1, error: 'Fictional problem of the balance.' }] });
    await saveWithName(user);
    expect(shownStep()).toEqual(['policy']);
    expect(addressNow()).toEqual({ view: 'policy' });
    expect(bar().getByRole('alert')).toHaveTextContent(/^Nothing was saved\. See Leave Policy, Application Rules\.$/);
    expect(marks()).toEqual({ [STEP.type]: UNSAVED, [STEP.policy]: FAILED, [STEP.application]: FAILED });
    expect(within(negativeBox().closest('form')!).getByRole('alert')).toHaveTextContent('Fictional problem of the balance.');
    expect([nameField().value, negativeMax().value, noticeField().value]).toEqual(['Fictional Renamed Leave', '5', '7']);
    expect([saveButton().disabled, server.stored.type.name]).toEqual([false, NAME]);

    // Corrected: the next Save sends all of it again.
    server.answer = null;
    await saveWithName(user);
    expect([says(), marks(), sent(server).length]).toEqual([BAR.saved, {}, 3]);
    expect(within(negativeBox().closest('form')!).queryByRole('alert')).toBeNull();
  });

  it('a value the page itself finds missing sends nothing: the step and the field are opened, and the bar counts them', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server);
    await go(user, 'policy');
    await user.click(negativeBox());
    await go(user, 'type');
    await retype(user, nameField(), 'Fictional Renamed Leave');
    await save(user);
    expect(server.saves).toHaveLength(0);
    expect(shownStep()).toEqual(['policy']);
    expect(bar().getByRole('alert')).toHaveTextContent(/^Nothing was saved\. Correct 1 field on Leave Policy\.$/);
    expect(marks()).toEqual({ [STEP.type]: UNSAVED, [STEP.policy]: FAILED });
    expect(nameField()).toHaveValue('Fictional Renamed Leave');
  });

  it('a required field of a step HR did not change does not stop the Save of another one', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en, storedAnnual({ yearCycleOverride: 'event', eventDaysPerEvent: 3 }));
    open(server);
    await go(user, 'policy');
    const perEvent = inStep<HTMLInputElement>('policy', 'input[name="eventDaysPerEvent"]');
    perEvent.value = '';
    await go(user, 'application');
    await retype(user, noticeField(), '7');
    expect([perEvent.isConnected, perEvent.required, perEvent.value]).toEqual([true, true, '']);
    await save(user);
    expect([says(), sent(server).map((card) => [card.kind, posted(card, 'eventDaysPerEvent'), posted(card, 'minAdvanceDays')])]).toEqual([BAR.saved, [['type', undefined, '7']]]);
  });
});

describe('§D two administrators', () => {
  it('the same section, changed by somebody else after it was drawn: refused, and what HR typed stays, although the page was read again in between', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('policy'));
    await allowNegative(user);
    server.change((now) => ({ ...now, type: { ...now.type, allowNegativeBalance: true, maxNegativeBalance: 2 } }));
    // The page is read again on this step too, as after an action: the changed step keeps what it was drawn with.
    act(() => router.replace(at('policy')));
    await settle();
    expect([negativeBox().checked, negativeMax().value]).toEqual([true, '5']);
    await go(user, 'tables');
    expect(server.reads.at(-1)).toBe(at('tables'));
    await save(user);
    expect(sent(server)[0]!.drawn).toMatchObject({ allow_negative_balance: 'false', max_negative_balance: 'null' });
    expect(shownStep()).toEqual(['policy']);
    expect(within(negativeBox().closest('form')!).getByRole('alert')).toHaveTextContent(CHANGED);
    expect([negativeBox().checked, negativeMax().value]).toEqual([true, '5']);
    expect(server.stored.type.maxNegativeBalance, 'the other administrator\'s work stands').toBe(2);
    expect(marks()).toEqual({ [STEP.policy]: FAILED });

    // Discard Changes shows what is saved now, and a change of that is saved.
    await user.click(discardButton());
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: LEAVE.discardChanges }));
    await settle();
    expect([negativeBox().checked, negativeMax().value, marks()]).toEqual([true, '2.00', {}]);
    await retype(user, negativeMax(), '4');
    await save(user);
    expect([says(), server.stored.type.maxNegativeBalance]).toEqual([BAR.saved, 4]);
  });

  it('a table open for editing keeps what it was drawn with while the step is drawn again', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('tables', { editTemplate: STANDARD_TABLE }));
    await settle();
    await retype(user, tableName(), 'Fictional Table');
    server.change((now) => ({ ...now, tables: { ...now.tables, [STANDARD_TABLE]: { ...now.tables[STANDARD_TABLE]!, name: 'Renamed By Another' } } }));
    act(() => router.replace(at('tables', { editTemplate: STANDARD_TABLE })));
    await settle();
    expect(screen.getByTestId(`row-${STANDARD_TABLE}`)).toHaveTextContent('Renamed By Another');
    expect(tableName()).toHaveValue('Fictional Table');
    await saveTable(user);
    expect(screen.getByTestId('entitlement-table-form')).toHaveTextContent(CHANGED);
    expect([tableName().value, server.stored.tables[STANDARD_TABLE]!.name]).toEqual(['Fictional Table', 'Renamed By Another']);
  });

  it('a section nobody changed here takes over what somebody else saved, when the page is read again', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('policy'));
    await go(user, 'application');
    await retype(user, noticeField(), '7');
    server.change((now) => ({ ...now, type: { ...now.type, allowNegativeBalance: true, maxNegativeBalance: 2 }, defaultTable: OFFICE_TABLE }));
    await go(user, 'policy');
    act(() => router.replace(at('policy')));
    await settle();
    expect([negativeBox().checked, negativeMax().value, noticeField().value]).toEqual([true, '2.00', '7']);
    await save(user);
    expect([says(), sent(server).map((card) => card.kind)]).toEqual([BAR.saved, ['type']]);
  });

  it('the browser\'s Back to an entry from before a Save never lets an older value be saved over a newer one', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('tables'));
    await go(user, 'type');
    await go(user, 'tables');
    await user.selectOptions(defaultTable(), STANDARD_TABLE);
    await save(user);
    expect(says()).toBe(BAR.saved);
    await back();
    await back();
    expect(shownStep()).toEqual(['tables']);
    await user.selectOptions(defaultTable(), OFFICE_TABLE);
    await settle();
    await save(user);
    expect(server.stored.defaultTable === OFFICE_TABLE || screen.getByTestId('default-table-row').textContent!.includes(CHANGED), 'saved on the newest, or refused').toBe(true);
    expect(sent(server)[0]!.drawn).not.toEqual({ default_entitlement_template_lineage_id: 'null' });
  });
});

describe('§E leaving', () => {
  it('a link out names the steps and offers Stay, Leave without saving and Save; closing the tab asks in the browser\'s words', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('policy'));
    await allowNegative(user);
    await go(user, 'application');
    await retype(user, noticeField(), '7');
    expect(warnsOnClose()).toBe(true);
    for (const link of [bar().getByRole('link', { name: en.leaveSettingsHub.back }), screen.getByRole('link', { name: 'Leave Configuration' })]) {
      await user.click(link);
      const asked = reminder()!;
      expect(asked).toHaveTextContent('Not saved yet: Leave Policy, Application Rules.');
      expect(within(asked).getAllByRole('button').map((b) => b.textContent)).toEqual(['Stay', 'Leave without saving', 'Save']);
      await user.click(within(asked).getByRole('button', { name: 'Stay' }));
      await waitFor(() => expect(reminder()).toBeNull());
      expect(link).toHaveFocus();
      expect([noticeField().value, negativeMax().value, server.saves.length]).toEqual(['7', '5', 0]);
    }
    expect(bar().getByRole('link', { name: en.leaveSettingsHub.back })).toHaveAttribute('href', LEAVE_SETTINGS_HREF);
  });

  it('Save in the reminder leaves only after a Save that went through', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    fromTheList(server);
    await go(user, 'policy');
    await allowNegative(user);
    await go(user, 'application');
    // Back to a step asks nothing; from the first one it leaves the leave type.
    await back();
    await back();
    expect([shownStep(), reminder()]).toEqual([['type'], null]);
    await back();
    expect(reminder()).not.toBeNull();
    expect([shownStep(), addressNow()], 'and nothing on the page has moved').toEqual([['type'], {}]);

    // Refused: HR stays, on the step with the problem.
    server.answer = async () => ({ ok: false, errors: [{ index: 0, error: 'Fictional problem of the balance.' }] });
    await user.click(within(reminder()!).getByRole('button', { name: 'Save' }));
    await settle(80);
    expect([reminder(), shownStep(), onTheList(), negativeMax().value]).toEqual([null, ['policy'], false, '5']);
    expect(bar().getByRole('alert')).toHaveTextContent('Nothing was saved. See Leave Policy.');

    server.answer = null;
    await back();
    await back();
    await user.click(within(reminder()!).getByRole('button', { name: 'Save' }));
    await settle(80);
    expect(server.stored.type.maxNegativeBalance).toBe(5);
    expect(onTheList()).toBe(true);
    expect(warnsOnClose()).toBe(false);
  });

  it('Leave without saving goes on and saves nothing', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    fromTheList(server, 'application');
    await retype(user, noticeField(), '7');
    await back();
    await user.click(within(reminder()!).getByRole('button', { name: 'Leave without saving' }));
    await settle(80);
    expect([onTheList(), server.saves.length]).toEqual([true, 0]);
  });

  it('the draft of a new table is no part of the Save, and is asked about by itself', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    fromTheList(server, 'tables');
    await openTable(user, 'Create a table');
    await user.type(draftName(), 'Fictional New Table');
    await settle();
    // A draft alone is nothing the Save can take: nothing in the bar, and Save stays greyed out.
    expect([says(), saveButton().disabled, warnsOnClose()]).toEqual(['', true, true]);
    await user.click(screen.getByTestId('entitlement-create-cancel'));
    const closing = dialog(LEAVE.workspaceDropDraftTitle)!;
    expect(closing).toHaveTextContent(LEAVE.workspaceDropDraftDescription);
    expect(within(closing).getAllByRole('button').map((b) => b.textContent)).toEqual(['Stay', LEAVE.workspaceDropDraftLeave]);
    await user.click(within(closing).getByRole('button', { name: 'Stay' }));
    await settle();
    expect([draftName().value, addressNow()]).toEqual(['Fictional New Table', { view: 'tables', newTable: '1' }]);

    // And off the leave type, over the step behind it.
    await act(async () => { window.history.go(-2); await new Promise((done) => setTimeout(done, 60)); });
    const leaving = dialog(LEAVE.workspaceLeaveUnsavedTitle)!;
    expect(leaving).toHaveTextContent(LEAVE.workspaceLeaveDraftDescription);
    expect(within(leaving).getAllByRole('button').map((b) => b.textContent)).toEqual(['Stay', 'Leave without saving']);
    await user.click(within(leaving).getByRole('button', { name: 'Stay' }));
    await settle();
    expect([draftName().value, onTheList(), server.saves.length, vi.mocked(createEntitlementTableAction).mock.calls.length]).toEqual(['Fictional New Table', false, 0, 0]);
  });

  it('opening another table closes the open one: asked first, with Save', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('tables', { editTemplate: STANDARD_TABLE }));
    await settle();
    await retype(user, tableName(), 'Fictional Table');
    await goToTable(OFFICE_TABLE);
    const asked = dialog(LEAVE.workspaceCloseTableTitle)!;
    expect(within(asked).getAllByRole('button').map((b) => b.textContent)).toEqual(['Stay', LEAVE.workspaceCloseTableLeave, 'Save']);
    await user.click(within(asked).getByRole('button', { name: 'Stay' }));
    await settle();
    expect([tableName().value, addressNow()]).toEqual(['Fictional Table', { view: 'tables', editTemplate: STANDARD_TABLE }]);

    await goToTable(OFFICE_TABLE);
    await user.click(within(dialog(LEAVE.workspaceCloseTableTitle)!).getByRole('button', { name: 'Save' }));
    await settle(80);
    expect(server.stored.tables[STANDARD_TABLE]!.name).toBe('Fictional Table');
    expect([tableName().value, addressNow(), says()]).toEqual(['Office Table', { view: 'tables', editTemplate: OFFICE_TABLE }, BAR.saved]);
  });

  it('opening a table for editing would take the place of the draft: asked first, in words of its own', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('tables', { newTable: '1' }));
    await settle();
    await user.type(draftName(), 'Fictional New Table');
    await settle();
    await goToTable(OFFICE_TABLE);
    const asked = dialog(LEAVE.workspaceDropDraftTitle)!;
    await user.click(within(asked).getByRole('button', { name: 'Stay' }));
    await settle();
    expect([draftName().value, addressNow()]).toEqual(['Fictional New Table', { view: 'tables', newTable: '1' }]);
  });
});

describe('§F what still asks for itself, and Enter', () => {
  it('an action of its own asks HR to save first while another change is unsaved, and does nothing else', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('application'));
    await retype(user, noticeField(), '7');
    await go(user, 'tables');
    await press(user, 'Stop a table');
    expect(stopped).toEqual([]);
    const asked = dialog(BAR.saveFirst.title)!;
    expect(asked).toHaveTextContent('Not saved yet: Application Rules.');
    await user.click(within(asked).getByRole('button', { name: 'Save' }));
    await settle();
    expect([server.stored.type.minAdvanceDays, stopped, says()]).toEqual([7, [], BAR.saved]);
    await press(user, 'Stop a table');
    expect(stopped).toEqual(['Standard Table']);
  });

  it.each([['a table', 'Edit Standard Table', { editTemplate: STANDARD_TABLE }], ['a new one', 'Create a table', { newTable: '1' }]] as const)('so does opening %s, which has the same Save', async (_what, link, opened) => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('tables'));
    await user.selectOptions(defaultTable(), STANDARD_TABLE);
    await settle();
    await openTable(user, link);
    expect([screen.queryByRole('dialog'), addressNow()]).toEqual([null, { view: 'tables' }]);
    await user.click(within(dialog(BAR.saveFirst.title)!).getByRole('button', { name: 'Save' }));
    await settle();
    expect(server.stored.defaultTable).toBe(STANDARD_TABLE);
    await openTable(user, link);
    expect([screen.queryByRole('dialog') !== null, addressNow()]).toEqual([true, { view: 'tables', ...opened }]);
  });

  it('the draft of a new table that was dropped is no such change', async () => {
    const user = userEvent.setup();
    open(new OneSaveServer(en), at('tables'));
    await openTable(user, 'Create a table');
    await user.type(draftName(), 'Fictional New Table');
    await settle();
    await user.click(screen.getByTestId('entitlement-create-cancel'));
    await user.click(within(dialog(LEAVE.workspaceDropDraftTitle)!).getByRole('button', { name: LEAVE.workspaceDropDraftLeave }));
    await closed();
    await press(user, 'Stop a table');
    expect([dialog(BAR.saveFirst.title), stopped, warnsOnClose()]).toEqual([null, ['Standard Table'], false]);
  });

  it.each([
    ['the notice on Application Rules', at('application'), async (user: User) => { await retype(user, noticeField(), '7'); noticeField().focus(); }, 'type'],
    ['the maximum on Leave Policy', at('policy'), async (user: User) => { await allowNegative(user); negativeMax().focus(); }, 'negativeBalance'],
    ['the default table', at('tables'), async (user: User) => { await user.selectOptions(defaultTable(), STANDARD_TABLE); defaultTable().focus(); }, 'defaultTable'],
    ['the name of the open table', at('tables', { editTemplate: STANDARD_TABLE }), async (user: User) => { await retype(user, tableName(), 'Fictional Table'); tableName().focus(); }, 'table'],
  ] as const)('Enter in %s saves, with what is unsaved on every step', async (_field, href, change, kind) => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, href);
    await settle();
    await change(user);
    await settle();
    await user.keyboard('{Enter}');
    await settle();
    expect(server.saves).toHaveLength(1);
    expect(sent(server).map((card) => card.kind)).toEqual([kind]);
    expect(says()).toBe(BAR.saved);
  });

  it('Enter in the name on Basic Information asks "Save changes?" as the button does', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server);
    await retype(user, nameField(), 'Fictional Renamed Leave');
    await user.keyboard('{Enter}');
    await settle();
    expect(dialog(LEAVE.saveConfirmTitle)).not.toBeNull();
    expect(server.saves).toHaveLength(0);
  });

  it('Enter in the form of a new table neither saves nor starts creating it', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('tables', { newTable: '1' }));
    await settle();
    await user.type(draftName(), 'Fictional New Table{Enter}');
    await settle();
    expect([server.saves.length, vi.mocked(createEntitlementTableAction).mock.calls.length, screen.queryAllByRole('dialog').length, screen.queryByRole('alertdialog')]).toEqual([0, 0, 1, null]);
    expect(draftName()).toHaveValue('Fictional New Table');
  });
});

describe('§G No Balance', () => {
  it('names the unsaved changes a No Balance leave type does not use, does not send them, and brings them back with Balance-Based', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('policy'));
    await allowNegative(user);
    await go(user, 'tables');
    await user.selectOptions(defaultTable(), STANDARD_TABLE);
    await go(user, 'application');
    await retype(user, noticeField(), '7');
    await go(user, 'type');
    await user.click(screen.getByRole('radio', { name: TYPE.none }));
    await settle();
    const named = screen.getByTestId('no-balance-not-saved');
    expect(within(named).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      `Leave Policy: ${LEAVE.negativeBalanceSectionTitle}`, `Entitlement Table: ${en.admin.entitlementTemplates.defaultRow.title}`,
    ]);
    expect(screen.getByRole('alertdialog'), 'read out when the question opens').toHaveAccessibleDescription(
      expect.stringContaining(en.admin.entitlementTemplates.defaultRow.title));
    await press(user, TYPE.confirmButton);
    expect(marks()).toEqual({ [STEP.type]: UNSAVED, [STEP.application]: UNSAVED });
    expect(stepsBar().getAllByRole('listitem'), 'the steps follow what is saved').toHaveLength(4);
    expect(negativeBox().closest('form')).toHaveAttribute('inert');

    // Balance-Based again before the Save: they are back, unchanged.
    await user.click(screen.getByRole('radio', { name: TYPE.balance }));
    await settle();
    expect(marks()).toEqual({ [STEP.policy]: UNSAVED, [STEP.application]: UNSAVED, [STEP.tables]: UNSAVED });
    expect([negativeMax().value, defaultTable().value, negativeBox().closest('form')!.hasAttribute('inert')]).toEqual(['5', STANDARD_TABLE, false]);

    await user.click(screen.getByRole('radio', { name: TYPE.none }));
    await settle();
    await press(user, TYPE.confirmButton);
    await save(user);
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: LEAVE.saveConfirmConfirm }));
    await settle(80);
    expect(sent(server).map((card) => [card.kind, posted(card, 'entitlementType') ?? posted(card, 'minAdvanceDays')])).toEqual([['type', 'none'], ['type', '7']]);
    expect(server.stored).toMatchObject({ type: { entitlementType: 'none', allowNegativeBalance: false }, defaultTable: null });
    // Three steps now, and nothing of the two sections is left over as unsaved.
    expect(stepsBar().getAllByRole('listitem')).toHaveLength(3);
    expect([says(), marks(), warnsOnClose()]).toEqual([BAR.saved, {}, false]);
  }, 20_000);

  it('"no" to that question keeps Balance-Based and every change', async () => {
    const user = userEvent.setup();
    open(new OneSaveServer(en), at('policy'));
    await allowNegative(user);
    await go(user, 'type');
    await user.click(screen.getByRole('radio', { name: TYPE.none }));
    await settle();
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: en.common.cancel }));
    await settle();
    expect([screen.getByRole<HTMLInputElement>('radio', { name: TYPE.balance }).checked, marks()]).toEqual([true, { [STEP.policy]: UNSAVED }]);
  });

  it('the line under Allow Unpaid Leave speaks for the type that is chosen, before it is saved', async () => {
    const user = userEvent.setup();
    open(new OneSaveServer(en), at('policy'));
    const help = en.admin.leaveConfigTypes.payrollItems.unpaidHelp;
    expect(screen.getByTestId('unpaid-help')).toHaveTextContent(help.balance);
    await go(user, 'type');
    await user.click(screen.getByRole('radio', { name: TYPE.none }));
    await settle();
    await go(user, 'policy');
    expect(screen.getByTestId('unpaid-help')).toHaveTextContent(help.none);
    expect(marks(), 'the box itself is no change of HR\'s').toEqual({ [STEP.type]: UNSAVED });
  });
});

describe('§H no answer', () => {
  it.each([['signed-out', BAR.signedOut], ['offline', BAR.saveOffline], ['alive', BAR.saveNoAnswer]] as const)('a Save without an answer, %s: said, and everything typed is still there', async (state, words) => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('application'));
    await retype(user, noticeField(), '7');
    session = state;
    server.answer = (async () => { throw new Error('no answer'); }) as SaveLeaveTypeTab;
    await save(user);
    expect(bar().getByRole('alert')).toHaveTextContent(words);
    expect([noticeField().value, saveButton().disabled, warnsOnClose()]).toEqual(['7', false, true]);
    session = 'alive';
    server.answer = null;
    await save(user);
    expect([says(), server.stored.type.minAdvanceDays]).toEqual([BAR.saved, 7]);
  });

  /** The next Save is stored, and its answer never arrives. */
  const loseTheAnswer = (server: OneSaveServer) => {
    server.answer = async (input) => {
      server.answer = null;
      await server.commit(input);
      throw new TypeError('Failed to fetch');
    };
  };
  /** What stands on a card, also on a step that is not shown. */
  const saysOn = (field: HTMLElement) => within(field.closest('form')!).getByRole('alert', { hidden: true }).textContent;
  async function discard(user: User) {
    await user.click(discardButton());
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: LEAVE.discardChanges }));
    await settle();
  }

  it('a Save that was stored and whose answer was lost: the next one does not say that somebody else did it, and Discard Changes shows it', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('application'));
    await retype(user, noticeField(), '7');
    session = 'offline';
    loseTheAnswer(server);
    await save(user);
    expect([bar().getByRole('alert').textContent, server.stored.type.minAdvanceDays], 'stored, and the page cannot know').toEqual([BAR.saveOffline, 7]);
    session = 'alive';
    // HR goes on, and a section that was not in that Save is changed by somebody else.
    await go(user, 'policy');
    await allowNegative(user);
    server.change((now) => ({ ...now, type: { ...now.type, allowNegativeBalance: true, maxNegativeBalance: 2 } }));
    await save(user);
    expect([saysOn(noticeField()), saysOn(negativeBox())], 'each section by itself').toEqual([BAR.changedPerhapsByYou, CHANGED]);
    expect([noticeField().value, negativeMax().value, marks()]).toEqual(['7', '5', { [STEP.policy]: FAILED, [STEP.application]: FAILED }]);
    await discard(user);
    expect([noticeField().value, negativeMax().value, marks()]).toEqual(['7', '2.00', {}]);

    // What is changed after that is somebody else's again.
    await go(user, 'application');
    await retype(user, noticeField(), '9');
    server.change((now) => ({ ...now, type: { ...now.type, minAdvanceDays: 3 } }));
    await save(user);
    expect([saysOn(noticeField()), server.stored.type.minAdvanceDays]).toEqual([CHANGED, 3]);
  });

  it('after a Save that is answered, a later change of somebody else is somebody else\'s', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('application'));
    await retype(user, noticeField(), '7');
    server.answer = async () => { server.answer = null; throw new Error('no answer'); };
    await save(user);
    expect([bar().getByRole('alert').textContent, server.stored.type.minAdvanceDays]).toEqual([BAR.saveNoAnswer, 3]);
    await save(user);
    expect([says(), server.stored.type.minAdvanceDays]).toEqual([BAR.saved, 7]);
    await retype(user, noticeField(), '9');
    server.change((now) => ({ ...now, type: { ...now.type, minAdvanceDays: 2 } }));
    await save(user);
    expect(saysOn(noticeField())).toBe(CHANGED);
  });

  it('a Save refused because the sign-in had ended was not saved, so a change of that section is somebody else\'s', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('application'));
    await retype(user, noticeField(), '7');
    session = 'signed-out';
    server.answer = async () => { server.answer = null; throw new Error('401'); };
    await save(user);
    expect(bar().getByRole('alert')).toHaveTextContent(BAR.signedOut);
    session = 'alive';
    server.change((now) => ({ ...now, type: { ...now.type, minAdvanceDays: 2 } }));
    await save(user);
    expect(saysOn(noticeField())).toBe(CHANGED);
  });

  it('a question that is asked before the Save and gets no answer: nothing was sent, so nothing was saved, and it says so', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    server.props = { checkWorkflowAction: async () => { throw new TypeError('Failed to fetch'); } };
    open(server);
    await user.click(screen.getByRole('button', { name: en.admin.leaveTypeWorkflow.label }));
    await user.click(await screen.findByRole('option', { name: THREE_STEP.name }));
    await settle();
    session = 'offline';
    await save(user);
    expect(saysOn(inStep('type', '[name="approvalTemplateId"]'))).toBe(en.admin.leaveTypeWorkflow.confirm.failed);
    expect([bar().getByRole('alert').textContent, server.saves.length]).toEqual([BAR.failed.replace('{steps}', STEP.type), 0]);
  });

  it.each([['signed-out', BAR.notOpenedSignedOut], ['offline', BAR.notOpenedOffline]] as const)('a step that has to be read is not opened with something unsaved, %s', async (state, words) => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('application'));
    await retype(user, noticeField(), '7');
    session = state;
    await go(user, 'tables');
    await settle();
    expect(bar().getByRole('alert')).toHaveTextContent(words.replace('{step}', STEP.tables));
    expect([shownStep(), noticeField().value, server.reads.length]).toEqual([['application'], '7', 1]);
    // The steps that are here open without asking anybody.
    await go(user, 'policy');
    expect(shownStep()).toEqual(['policy']);
    session = 'alive';
    await go(user, 'tables');
    expect([shownStep(), marks()]).toEqual([['tables'], { [STEP.application]: UNSAVED }]);
  });

  it('while a step is being read it can be left again, and its answer is dropped', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('application'));
    let answer = () => {};
    server.hold = new Promise((done) => { answer = done; });
    await go(user, 'tables');
    expect(shownStep()).toEqual(['tables']);
    expect(within(stepBox('tables')!).getByRole('status')).toHaveTextContent(en.common.loading);
    await go(user, 'application');
    expect([shownStep(), addressNow()]).toEqual([['application'], { view: 'application' }]);
    await act(async () => answer());
    await settle();
    expect([shownStep(), addressNow()]).toEqual([['application'], { view: 'application' }]);
  });
});

describe('§I Discard Changes', () => {
  it('names the steps, and shows what is saved on every one of them', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server);
    await retype(user, nameField(), 'Fictional Renamed Leave');
    await go(user, 'tables');
    await user.selectOptions(defaultTable(), STANDARD_TABLE);
    await go(user, 'policy');
    await allowNegative(user);
    await user.click(discardButton());
    const asked = screen.getByRole('alertdialog', { name: BAR.discardConfirmTitle });
    expect(asked).toHaveTextContent('Your changes on Basic Information, Leave Policy, Entitlement Table will be lost');
    await user.click(within(asked).getByRole('button', { name: BAR.discardConfirmKeep }));
    await settle();
    expect(negativeMax().value).toBe('5');
    await user.click(discardButton());
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: LEAVE.discardChanges }));
    await settle();
    expect([negativeBox().checked, nameField().value, defaultTable().value]).toEqual([false, NAME, '']);
    expect([says(), marks(), saveButton().disabled, discardButton().disabled, server.saves.length]).toEqual(['', {}, true, true, 0]);
  });
});

describe('§J the scheduler and Allow proration', () => {
  it('are sent with the changes of the other steps, each as a card of its own, and their dot is on Leave Policy', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server);
    await go(user, 'application');
    await retype(user, noticeField(), '7');
    await go(user, 'policy');
    await user.click(ticks()[1]!);
    await settle();
    expect(marks()).toEqual({ [STEP.policy]: UNSAVED, [STEP.application]: UNSAVED });
    await user.click(schedulerSwitch());
    for (const group of within(within(scheduler()).getByRole('group', { name: SCHEDULER.groups })).getAllByRole('checkbox')) await user.click(group);
    await settle();
    await go(user, 'application');
    expect(ticks().map((tick) => tick.checked), 'kept while another step is shown').toEqual([true, false]);
    await save(user);
    expect(server.saves).toHaveLength(1);
    expect(sent(server).map((card) => card.kind)).toEqual(['schedule', 'proration', 'type']);
    expect([posted(sent(server)[1]!, 'prorateJoiners'), posted(sent(server)[1]!, 'prorateLeavers')]).toEqual(['1', '0']);
    expect(sent(server).slice(0, 2).map((card) => card.drawn)).toEqual([{ schedule: '[false,0,false,false]' }, { proration: '[true,true]' }]);
    expect(server.stored).toMatchObject({ schedule: { enabled: true, existing: true, newJoiners: true }, proration: { joiners: true, leavers: false }, type: { minAdvanceDays: 7 } });
    await go(user, 'policy');
    expect([says(), marks(), schedulerSwitch().checked, ticks().map((tick) => tick.checked)]).toEqual([BAR.saved, {}, true, [true, false]]);
  });

  it('a Save from a page on which Leave Policy was never opened says nothing of the ticks, and one that only showed them neither', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    server.stored.proration = { ...server.stored.proration, joiners: false };
    open(server, at('application'));
    await retype(user, noticeField(), '7');
    await save(user);
    expect(openedSteps()).toEqual(['application']);
    await go(user, 'policy');
    expect(ticks().map((tick) => tick.checked)).toEqual([false, true]);
    await go(user, 'application');
    await retype(user, noticeField(), '8');
    await save(user);
    for (const { cards } of server.saves) expect(cards.map((card) => [card.kind, card.entries.some(([name]) => /^(prorate|schedule)/.test(name))])).toEqual([['type', false]]);
    expect(server.stored.proration).toMatchObject({ joiners: false, leavers: true });
  });

  it('ticks somebody else changed meanwhile are refused on their card, on Leave Policy, and stay as HR left them', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('policy'));
    await user.click(ticks()[0]!);
    await go(user, 'application');
    await retype(user, noticeField(), '7');
    server.change((now) => ({ ...now, proration: { ...now.proration, leavers: false } }));
    await save(user);
    expect([shownStep(), marks()]).toEqual([['policy'], { [STEP.policy]: FAILED, [STEP.application]: UNSAVED }]);
    expect(within(ticks()[0]!.closest('form')!).getByRole('alert')).toHaveTextContent(CHANGED);
    expect([ticks().map((tick) => tick.checked), server.stored.proration.leavers, server.stored.type.minAdvanceDays]).toEqual([[false, true], false, 3]);
  });

  it('a refusal of the service opens Leave Policy, with the words at the ticks', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    open(server, at('policy'));
    await user.click(ticks()[0]!);
    await go(user, 'type');
    server.answer = async () => ({ ok: false, errors: [{ index: 0, error: SCHEDULER.refused.missing, code: 'missing' }] });
    await save(user);
    expect([shownStep(), marks()]).toEqual([['policy'], { [STEP.policy]: FAILED }]);
    expect(within(ticks()[0]!.closest('form')!).getByRole('alert')).toHaveTextContent(SCHEDULER.refused.missing);
  });

  it('No Balance chosen on Basic Information and not saved: both are grey on Leave Policy, their changes are named and not sent, and come back with Balance-Based', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    server.stored.schedule = scheduleOn();
    open(server, at('policy'));
    const forms = () => [schedulerSwitch(), ticks()[0]!].map((field) => field.closest('form')!);
    await user.click(schedulerSwitch());
    await user.click(ticks()[0]!);
    await go(user, 'type');
    await user.click(screen.getByRole('radio', { name: TYPE.none }));
    await settle();
    expect(within(screen.getByTestId('no-balance-not-saved')).getAllByRole('listitem').map((li) => li.textContent)).toEqual([`Leave Policy: ${SCHEDULER.title}`, `Leave Policy: ${PRORATION.title}`]);
    await press(user, TYPE.confirmButton);
    await go(user, 'policy');
    expect(forms().map((form) => [form.hasAttribute('inert'), form.classList.contains('opacity-50')])).toEqual([[true, true], [true, true]]);
    expect(marks()).toEqual({ [STEP.type]: UNSAVED });

    await go(user, 'type');
    await user.click(screen.getByRole('radio', { name: TYPE.balance }));
    await settle();
    expect(marks()).toEqual({ [STEP.policy]: UNSAVED });
    expect([schedulerSwitch().checked, ticks().map((tick) => tick.checked), forms().map((form) => form.hasAttribute('inert'))]).toEqual([false, [false, true], [false, false]]);

    await user.click(screen.getByRole('radio', { name: TYPE.none }));
    await settle();
    await press(user, TYPE.confirmButton);
    await save(user);
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: LEAVE.saveConfirmConfirm }));
    await settle(80);
    expect(sent(server).map((card) => [card.kind, posted(card, 'entitlementType')])).toEqual([['type', 'none']]);
    expect(server.stored.proration, 'the ticks are as they were').toMatchObject({ joiners: true, leavers: true });
  }, 20_000);

  it('a quota chosen as the Leave Cycle greys both before it is saved, also after another step was shown, and Discard Changes wakes them', async () => {
    const user = userEvent.setup();
    const server = new OneSaveServer(en);
    server.stored.schedule = scheduleOn();
    open(server, at('policy'));
    const usable = () => [schedulerSwitch(), ...ticks()].map((field) => !field.disabled);
    expect([cycleNow(), usable()]).toEqual(['c2c', [true, true, true]]);
    await user.click(ticks()[0]!);
    await chooseCycle(user, 'event');
    await go(user, 'application');
    await go(user, 'policy');
    expect([cycleNow(), usable(), ticks().map((tick) => tick.checked)]).toEqual(['event', [false, false, false], [false, true]]);
    expect(screen.getByTestId('automatic-scheduler-blocked')).toHaveTextContent(SCHEDULER.refused.event);
    await user.type(inStep<HTMLInputElement>('policy', 'input[name="eventDaysPerEvent"]'), '3');
    await save(user);
    // The schedule is not sent: the Save of the quota turns it off by itself. A tick HR set is: it counts again once the cycle lets it.
    expect(sent(server).map((card) => card.kind)).toEqual(['type', 'proration']);
    expect(server.stored).toMatchObject({ type: { yearCycleOverride: 'event' }, proration: { joiners: false, leavers: true } });

    await chooseCycle(user, 'c2c');
    expect(usable()).toEqual([true, true, true]);
    await user.click(discardButton());
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: LEAVE.discardChanges }));
    await settle();
    expect([cycleNow(), usable(), marks()]).toEqual(['event', [false, false, false], {}]);
  }, 20_000);
});
