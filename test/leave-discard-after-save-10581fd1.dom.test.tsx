/**
 * Board 10581fd1 (part 2) — DISCARD CHANGES PRESSED BEFORE THE PAGE AFTER A SAVE IS THERE. After a Save the page is read again, and HR can
 * have typed and discarded by then. The page on the screen is still the one from before the Save, so a field that started again from it
 * would show the older value, and a later Save of its card would be refused as somebody else's change. The server's drawing is held back
 * here.
 *
 *   · the older value is never seen again and never written over the newer one; once the page is there the field shows what is stored;
 *   · the question waits for that page. It is the same question, with its button busy; Keep editing and Escape give the wait up;
 *   · no wait is for a page that does not come: Discard has the page read itself, and can be pressed again;
 *   · a step that is not on the screen is opened to be read, and HR is brought back; no question comes up about leaving;
 *   · the browser's Back meanwhile asks its own question on top of it, and neither leaves the page blocked;
 *   · somebody else's change is still taken over, and still not written over.
 *
 * For a field of Application Rules, the table open for editing and the default table. The shipping screen and bar with the stand-ins of
 * test/helpers/leave-one-save-screen.tsx. On the real pages: test/leave-config-workspace-10581fd1-rendered.test.ts. Fictional values.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);
vi.mock('../app/admin/leave/entitlements/templates/actions', () => ({ setLeaveTypeDefaultTemplateAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/create-actions', () => ({ checkNewEntitlementTableAction: vi.fn(), createEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', () => ({ searchEntitlementSelectionAction: vi.fn(), saveEntitlementSelectionAction: vi.fn(), listEntitlementSelectionSourcesAction: vi.fn(), listEntitlementTableEmployeesAction: vi.fn() }));

import en from '../messages/en.json';
import type { LeaveTypeScreenView } from '../lib/leave-configuration-tabs';
import { CHANGED, OFFICE_TABLE, OneLeaveType, OneSaveServer, STANDARD_TABLE, at, inWords, leaveLeaveType, openLeaveType, shownStep, stepBox } from './helpers/leave-one-save-screen';

const BAR = en.admin.leaveConfigTypes.saveBar;
const LEAVE = en.admin.leave;
const STEP: Record<LeaveTypeScreenView, string> = { type: 'Basic Information', policy: 'Leave Policy', application: 'Application Rules', tables: 'Entitlement Table' };
type User = ReturnType<typeof userEvent.setup>;
let session: 'alive' | 'signed-out' | 'offline' = 'alive';
const settle = (ms = 40) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });

function start(href: string) {
  const user = userEvent.setup();
  const server = new OneSaveServer(en);
  render(inWords('en', en, <OneLeaveType server={server} {...openLeaveType(server, href)} />));
  return { user, server };
}
const says = () => screen.getByTestId('tab-save-says').textContent;
const barButtons = () => [...screen.getByTestId('tab-save-bar').querySelectorAll('button')];
const saveButton = () => barButtons().at(-1)!;
const question = () => screen.queryByRole('alertdialog');
const answer = (name: string) => within(question()!).getByRole('button', { name });
const alerts = () => screen.queryAllByRole('alert', { hidden: true }).map((alert) => alert.textContent);
async function save(user: User) {
  await waitFor(() => expect(saveButton()).toBeEnabled());
  await user.click(saveButton());
  await settle();
}
/** Discard Changes, and yes to its question. */
async function discard(user: User) {
  await user.click(barButtons().find((button) => button.textContent === LEAVE.discardChanges)!);
  await user.click(answer(LEAVE.discardChanges));
  await settle();
}
async function go(user: User, view: LeaveTypeScreenView) {
  await user.click(within(screen.getByTestId('step-progress')).getByRole('link', { name: new RegExp(`^${STEP[view]}:`) }));
  await settle();
}
const back = async () => { await act(async () => { window.history.back(); await new Promise((done) => setTimeout(done, 60)); }); };
/** The page is read again from now on, and its answers stay away until `land`. What was asked before `lost` never comes. */
function hold(server: OneSaveServer) {
  let land = () => {};
  server.hold = new Promise<void>((done) => { land = done; });
  return async () => { server.hold = null; await act(async () => land()); await settle(80); };
}
const lost = (server: OneSaveServer) => { server.hold = new Promise(() => {}); };

type Field = HTMLInputElement | HTMLSelectElement;
const noticeField = (): Field => stepBox('application')!.querySelector<HTMLInputElement>('input[name="minAdvanceDays"]')!;
const noticeUnit = (): Field => stepBox('application')!.querySelector<HTMLSelectElement>('select[name="minAdvanceDayType"]')!;
const tableName = (): Field => screen.getByRole<HTMLInputElement>('textbox', { name: 'Table name', hidden: true });
/** The days of the table: 18 as it is stored, 21 as HR changes it. */
const tableDays = () => [...screen.getByTestId('entitlement-table-form').querySelectorAll<HTMLInputElement>('input[type="number"]')].find((box) => [18, 21].includes(Number(box.value)))!;
const defaultTable = (): Field => screen.getByTestId<HTMLSelectElement>('default-table-select');
async function put(user: User, field: Field, value: string) {
  if (field instanceof HTMLSelectElement) await user.selectOptions(field, value);
  else {
    await user.clear(field);
    await user.type(field, value);
  }
  await settle();
}
/** Everything that was there from now on, in order, without repeating. It ends with the test. */
let traces: (() => void)[] = [];
function trace(get: () => string | undefined) {
  const seen: string[] = [];
  const look = () => { const now = get(); if (now !== undefined && now !== seen.at(-1)) seen.push(now); };
  const observer = new MutationObserver(look);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true });
  const timer = setInterval(look, 2);
  traces.push(() => { observer.disconnect(); clearInterval(timer); });
  look();
  return () => { look(); return seen; };
}
const values = (field: () => Field) => trace(() => field()?.value);
const questions = () => trace(() => question()?.querySelector('h2')?.textContent ?? 'none');

beforeEach(() => {
  session = 'alive';
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (session === 'offline') throw new TypeError('Failed to fetch');
    return { status: session === 'alive' ? 204 : 401 };
  }));
});
afterEach(() => {
  for (const end of traces) end();
  traces = [];
  leaveLeaveType();
  vi.unstubAllGlobals();
});

/** One part that can hold a change: what its field held, what HR saves, what they type then, and another field of the same card. */
const PARTS = [
  {
    name: 'a field of Application Rules',
    href: at('application'),
    field: noticeField,
    values: ['3', '7', '12'],
    other: { field: noticeUnit, value: 'working_days' },
    stored: (server: OneSaveServer) => String(server.stored.type.minAdvanceDays),
  },
  {
    name: 'the table open for editing',
    href: at('tables', { editTemplate: STANDARD_TABLE }),
    field: tableName,
    values: ['Standard Table', 'Fictional Saved Table', 'Fictional Typed Table'],
    other: { field: (): Field => tableDays(), value: '21' },
    stored: (server: OneSaveServer) => server.stored.tables[STANDARD_TABLE]!.name,
  },
  {
    name: 'the default table',
    href: at('tables'),
    field: defaultTable,
    values: ['', STANDARD_TABLE, OFFICE_TABLE],
    other: null,
    stored: (server: OneSaveServer) => String(server.stored.defaultTable ?? ''),
  },
] as const;

describe.each(PARTS)('10581fd1 · Discard Changes right after a Save, $name', ({ href, field, values: [before, saved, typed], other, stored }) => {
  /** Saved and typed again, with the page after the Save still on its way. */
  async function typedAgain() {
    const { user, server } = start(href);
    expect(field().value).toBe(before);
    await put(user, field(), saved);
    const land = hold(server);
    await save(user);
    expect([says(), stored(server)]).toEqual([BAR.saved, saved]);
    await put(user, field(), typed);
    return { user, server, land };
  }

  it('the field goes from what was typed to what is saved; the question waits for it as it is, its button busy', async () => {
    const { user, server, land } = await typedAgain();
    const shown = values(field), asked = questions();
    await discard(user);
    const button = answer(LEAVE.discardChanges);
    expect([button.getAttribute('aria-busy'), button.getAttribute('aria-disabled'), document.activeElement === button]).toEqual(['true', 'true', true]);
    expect(question()!.textContent).toBe(`${BAR.discardConfirmTitle}${BAR.discardConfirmDescription.replace('{steps}', shownStep()[0] === 'tables' ? STEP.tables : STEP.application)}${BAR.discardConfirmKeep}${LEAVE.discardChanges}`);
    expect([answer(BAR.discardConfirmKeep).hasAttribute('disabled'), document.body.style.pointerEvents], 'nothing behind it can be used').toEqual([false, 'none']);
    await user.click(button);
    await land();
    expect([shown(), asked()]).toEqual([[typed, saved], ['none', BAR.discardConfirmTitle, 'none']]);
    expect([stored(server), server.saves.length, says(), alerts(), saveButton().disabled]).toEqual([saved, 1, '', [], true]);
  });

  it.each([['Keep editing', (user: User) => user.click(answer(BAR.discardConfirmKeep))], ['Escape', (user: User) => user.keyboard('{Escape}')]] as const)('%s during the wait: what was typed is still there and is saved as HR\'s own change', async (_, giveUp) => {
    const { user, server, land } = await typedAgain();
    await discard(user);
    await giveUp(user);
    expect([question(), field().value]).toEqual([null, typed]);
    await land();
    expect([question(), field().value], 'the page that comes now discards nothing').toEqual([null, typed]);
    await save(user);
    expect([stored(server), field().value, says(), alerts()]).toEqual([typed, typed, BAR.saved, []]);
  });

  if (other) {
    it('another field of the same card changed and saved before the page is there: nothing older is written, and nobody else is named', async () => {
      const { user, server, land } = await typedAgain();
      await discard(user);
      await user.click(answer(BAR.discardConfirmKeep));
      await put(user, field(), saved);
      await put(user, other.field(), other.value);
      await save(user);
      expect([stored(server), says(), alerts()]).toEqual([saved, BAR.saved, []]);
      await land();
      expect([stored(server), field().value, other.field().value, alerts()]).toEqual([saved, saved, other.value, []]);
    });

    it('and the same after the page is there', async () => {
      const { user, server, land } = await typedAgain();
      await discard(user);
      await land();
      await put(user, other.field(), other.value);
      await save(user);
      expect([stored(server), field().value, other.field().value, says(), alerts()]).toEqual([saved, saved, other.value, BAR.saved, []]);
    });
  }

  it('the page after the Save never comes, nor the one Discard asks for: Keep editing, and it can be pressed again', async () => {
    const { user, server } = await typedAgain();
    lost(server);
    const shown = values(field);
    const reads = server.reads.length;
    await discard(user);
    expect([server.reads.length, question() !== null], 'it asks for the page itself').toEqual([reads + 1, true]);
    await user.click(answer(BAR.discardConfirmKeep));
    expect(field().value).toBe(typed);
    server.hold = null;
    await discard(user);
    await settle(80);
    expect([question(), shown(), stored(server), alerts()]).toEqual([null, [typed, saved], saved, []]);
  });

  it.each([['offline', BAR.notOpenedOffline], ['signed-out', BAR.notOpenedSignedOut]] as const)('the server cannot be reached (%s): the question goes, the bar says why, and it can be pressed again', async (state, words) => {
    const { user, server } = await typedAgain();
    lost(server);
    const shown = values(field);
    const reads = server.reads.length;
    session = state;
    await discard(user);
    expect([question(), field().value, server.reads.length]).toEqual([null, typed, reads]);
    expect(alerts()).toEqual([words.replace('{step}', shownStep()[0] === 'tables' ? STEP.tables : STEP.application)]);
    session = 'alive';
    server.hold = null;
    await discard(user);
    await settle(80);
    expect([question(), shown(), stored(server), alerts()]).toEqual([null, [typed, saved], saved, []]);
  });
});

describe('10581fd1 · Discard Changes and the steps that are not on the screen', () => {
  it('left before the page after the Save was there: Discard reads the step that is open, and the other one shows what is saved', async () => {
    const { user, server } = start(at('application'));
    await put(user, noticeField(), '7');
    lost(server);
    await save(user);
    await put(user, noticeField(), '12');
    await go(user, 'policy');
    const shown = values(noticeField);
    server.hold = null;
    await discard(user);
    await settle(80);
    expect([question(), shownStep(), shown(), server.stored.type.minAdvanceDays]).toEqual([null, ['policy'], ['12', '7'], 7]);
  });

  it('Entitlement Table is opened to be read, and HR is brought back; Back then goes from step to step and asks nothing', async () => {
    const { user, server } = start(at('application'));
    await go(user, 'tables');
    await put(user, defaultTable(), STANDARD_TABLE);
    lost(server);
    await save(user);
    await put(user, defaultTable(), OFFICE_TABLE);
    await go(user, 'application');
    const shown = values(defaultTable), asked = questions(), steps = trace(() => shownStep().join());
    server.hold = null;
    await discard(user);
    await settle(150);
    expect([asked(), steps()]).toEqual([['none', BAR.discardConfirmTitle, 'none'], ['application', 'tables', 'application']]);
    expect([shown(), server.stored.defaultTable, server.saves.length, alerts()]).toEqual([[OFFICE_TABLE, STANDARD_TABLE], STANDARD_TABLE, 1, []]);
    for (const step of ['tables', 'application', 'tables', 'application']) {
      await back();
      expect([shownStep(), question()], 'every Back shows another step').toEqual([[step], null]);
    }
  });

  it.each([['application', ['application', 'tables', 'application']], ['tables', ['tables', 'application', 'tables']]] as const)('both are out of date, pressed on %s: it ends by itself, and the question stays all the while', async (pressedOn, way) => {
    const { user, server } = start(at('application'));
    await go(user, 'tables');
    await put(user, defaultTable(), STANDARD_TABLE);
    await go(user, 'application');
    await put(user, noticeField(), '7');
    lost(server);
    await save(user);
    expect([server.stored.type.minAdvanceDays, server.stored.defaultTable]).toEqual([7, STANDARD_TABLE]);
    await put(user, noticeField(), '12');
    await go(user, 'tables');
    await put(user, defaultTable(), OFFICE_TABLE);
    if (pressedOn === 'application') await go(user, 'application');
    const notice = values(noticeField), table = values(defaultTable), asked = questions(), steps = trace(() => shownStep().join());
    server.hold = null;
    await discard(user);
    await settle(200);
    expect([asked(), steps()]).toEqual([['none', BAR.discardConfirmTitle, 'none'], [...way]]);
    expect([notice(), table()]).toEqual([['12', '7'], [OFFICE_TABLE, STANDARD_TABLE]]);
    expect([server.stored.type.minAdvanceDays, server.stored.defaultTable, server.saves.length, says(), alerts()]).toEqual([7, STANDARD_TABLE, 1, '', []]);
  });

  it('a step with nothing unsaved whose page is out of date is left as it is, and shows what was saved also when it is opened', async () => {
    const { user, server } = start(at('application'));
    await go(user, 'tables');
    await put(user, defaultTable(), STANDARD_TABLE);
    lost(server);
    await save(user);
    await go(user, 'application');
    await put(user, noticeField(), '12');
    const shown = values(defaultTable);
    await discard(user);
    expect([question(), noticeField().value], 'this step has all that was saved, so nothing waits').toEqual([null, '3']);
    const land = hold(server);
    await go(user, 'tables');
    await land();
    expect([shown(), says(), alerts()]).toEqual([[STANDARD_TABLE], '', []]);
    await put(user, defaultTable(), OFFICE_TABLE);
    await save(user);
    expect([server.stored.defaultTable, says(), alerts()]).toEqual([OFFICE_TABLE, BAR.saved, []]);
  });

  it('the draft of a new table stays through the wait', async () => {
    const { user, server } = start(at('tables'));
    const draft = () => document.querySelector<HTMLInputElement>('[data-testid="entitlement-create-basic"] input[name="name"]')!;
    await user.type(draft(), 'Fictional New Table');
    await put(user, defaultTable(), STANDARD_TABLE);
    const land = hold(server);
    await save(user);
    await put(user, defaultTable(), OFFICE_TABLE);
    await discard(user);
    expect(question()).not.toBeNull();
    await land();
    expect([question(), defaultTable().value, draft().value]).toEqual([null, STANDARD_TABLE, 'Fictional New Table']);
  });
});

describe('10581fd1 · the browser\'s Back while the question of Discard Changes waits: two questions, one on the other', () => {
  const LIST = '/admin/leave-config/types';
  const onTheList = () => window.location.pathname + window.location.search === LIST;
  /** Every question there is, the one on top last. `question` is the one HR can answer: the other is hidden behind it. */
  const asked = () => screen.queryAllByRole('alertdialog', { hidden: true }).map((box) => box.querySelector('h2')!.textContent);

  /** Opened from the list, saved, typed again and discarded with the page after the Save held back; then Back. */
  async function both() {
    window.history.pushState(null, '', LIST);
    window.history.pushState(null, '', at('application'));
    const { user, server } = start(at('application'));
    const leaving = LEAVE.workspaceSaveFirstTitle.replace('{name}', server.stored.type.name);
    await put(user, noticeField(), '7');
    const land = hold(server);
    await save(user);
    await put(user, noticeField(), '12');
    await discard(user);
    await back();
    expect([asked(), question()!.querySelector('h2')!.textContent, onTheList()]).toEqual([[BAR.discardConfirmTitle, leaving], leaving, false]);
    return { user, server, land, leaving };
  }
  /** No question is left over the page, and HR goes on typing in the field, which shows what was saved. */
  async function goesOn(user: User) {
    expect([asked(), document.body.style.pointerEvents, noticeField().closest('[aria-hidden="true"]'), noticeField().value]).toEqual([[], '', null, '7']);
    await user.click(noticeField());
    expect(document.activeElement).toBe(noticeField());
    await put(user, noticeField(), '5');
    expect([noticeField().value, says(), onTheList()]).toEqual(['5', BAR.notSaved.replace('{steps}', STEP.application), false]);
  }
  const STAYS = [['Stay', (user: User) => user.click(answer(LEAVE.workspaceLeaveUnsavedStay))], ['Escape', (user: User) => user.keyboard('{Escape}')]] as const;

  it.each(STAYS)('%s, then the page arrives: both are gone, the field shows what was saved and can be used', async (_, stay) => {
    const { user, server, land } = await both();
    await stay(user);
    await settle();
    expect([asked(), noticeField().value, document.activeElement === answer(LEAVE.discardChanges)], 'the other question still waits, with the focus in it').toEqual([[BAR.discardConfirmTitle], '12', true]);
    await land();
    await goesOn(user);
    expect([server.stored.type.minAdvanceDays, server.saves.length, alerts()]).toEqual([7, 1, []]);
  });

  it.each(STAYS)('the page arrives first, then %s: the same', async (_, stay) => {
    const { user, server, land, leaving } = await both();
    const text = question()!.textContent;
    await land();
    expect([asked(), noticeField().value], 'the question about leaving is still HR\'s to answer').toEqual([[leaving], '7']);
    expect(question()!.textContent, 'in the words it was asked in').toBe(text);
    await stay(user);
    await settle();
    await goesOn(user);
    expect([server.stored.type.minAdvanceDays, server.saves.length, alerts()]).toEqual([7, 1, []]);
  });

  it.each([
    ['Leave, before the page is there', LEAVE.workspaceLeaveUnsavedLeave, false, 7],
    ['Leave, after the page arrived', LEAVE.workspaceLeaveUnsavedLeave, true, 7],
    ['Save, before the page is there', LEAVE.save, false, 12],
    ['Save, after the page arrived', LEAVE.save, true, 7],
  ] as const)('%s: HR is on the list, and nothing asks again', async (_, button, arrived, stored) => {
    const { user, server, land } = await both();
    if (arrived) await land();
    await user.click(answer(button));
    await settle(100);
    // Nothing was saved or read: the question of Discard Changes goes with its screen, when the list is there.
    const left = stored === 7 && !arrived ? [BAR.discardConfirmTitle] : [];
    const entries = window.history.length;
    expect([onTheList(), asked(), server.stored.type.minAdvanceDays]).toEqual([true, left, stored]);
    await settle(1_200);
    expect([onTheList(), asked(), window.history.length], 'also later, with the list still on its way').toEqual([true, left, entries]);
    cleanup();
    expect([asked(), document.body.style.pointerEvents, document.querySelector('[aria-hidden="true"]')], 'the list can be used').toEqual([[], '', null]);
  });
});

it('10581fd1 · what somebody else saved after HR\'s Save is taken over after a Discard, and is still not written over', async () => {
  const { user, server } = start(at('application'));
  await put(user, noticeField(), '7');
  const land = hold(server);
  await save(user);
  await put(user, noticeField(), '12');
  server.change((now) => ({ ...now, type: { ...now.type, minAdvanceDays: 9 } }));
  const shown = values(noticeField);
  await discard(user);
  await land();
  expect([question(), shown(), alerts()], 'what is stored now, also where the older page would have shown HR\'s own value').toEqual([null, ['12', '9'], []]);

  server.change((now) => ({ ...now, type: { ...now.type, minAdvanceDays: 10 } }));
  await put(user, noticeField(), '5');
  await save(user);
  expect([server.stored.type.minAdvanceDays, noticeField().value, alerts()]).toEqual([10, '5', expect.arrayContaining([CHANGED])]);
  await discard(user);
  await settle(80);
  expect([question(), noticeField().value, alerts()]).toEqual([null, '10', []]);
});
