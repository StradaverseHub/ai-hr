/**
 * Board 1472380d — THE PAGE THAT CREATES AN ENTITLEMENT TABLE, in the browser: name and first day, tiers, employees, the overlap, the
 * review, the one write. The server actions are stand-ins that answer the page's own questions: what is checked is what HR sees, what
 * the page SENDS, and when it sends nothing.
 *  - a blank form says what is still to do, quietly, and Review and Create is off; it comes on when everything is right;
 *  - the fault of a tier stands under the tier with its box marked, and the button's sentence names the tier;
 *  - choosing employees saves nothing; the figures are the server's; an overlap blocks the creation until HR settles it, and is
 *    settled without a write; changing the employees or the day asks HR again;
 *  - the review shows the same figures and the other tables before and after, and only Create Table writes: once, with the basis;
 *  - a refusal of every kind keeps everything HR typed, and says why;
 *  - after it the page says what was created over a blank form, and is drawn again without its frame.
 * The service is proven against Postgres in test/entitlement-table-create-1472380d.test.ts. Names are fictional.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vietnamese from '../messages/vi.json';
import zh from '../messages/zh.json';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/leave-config/entitlement-tables', useSearchParams: () => new URLSearchParams() }));
const actions = vi.hoisted(() => ({ checkNewEntitlementTableAction: vi.fn(), createEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/create-actions', () => actions);
const overlap = vi.hoisted(() => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => overlap);
const selection = vi.hoisted(() => ({ searchEntitlementSelectionAction: vi.fn(), saveEntitlementSelectionAction: vi.fn(), listEntitlementSelectionSourcesAction: vi.fn(), listEntitlementTableEmployeesAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', () => selection);

import { TableDrawer } from '../app/admin/leave-config/entitlement-tables/table-drawer';
import { NEW_TABLE_ID } from '../lib/entitlement-table-draft';
import type { EntitlementSelectionPage, SelectionCheckRow } from '../packs/leave/service';
import { CREATE_TODAY, GROUP, TYPE_CARRY, drawerProps, createServer, type CreateAsk } from './helpers/entitlement-create-screens';
import { ALL_STAFF, LEAVE_TYPE, NAMES } from './helpers/entitlement-overlap-screens';

const words = en.admin.entitlementSelection.create;
const ADDRESS = `/admin/leave-config/entitlement-tables?leaveType=${LEAVE_TYPE.id}`;
const NAME = 'Standard Annual Leave, JG1';

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(300); });
const press = (el: HTMLElement, init?: MouseEventInit) => act(async () => { fireEvent.click(el, init); });
const type = (el: HTMLElement, value: string) => act(async () => { fireEvent.change(el, { target: { value } }); });
const byId = <T extends HTMLElement = HTMLElement>(id: string) => screen.getByTestId<T>(id);
const text = (id: string) => (byId(id).textContent ?? '').replace(/\s+/g, ' ').trim();
const nameBox = () => byId('entitlement-create-basic').querySelector<HTMLInputElement>('input[name="name"]')!;
const dateBox = () => byId('entitlement-create-basic').querySelector<HTMLInputElement>('input[name="validFrom"]')!;
const box = (tier: number, label: string) => screen.getByRole<HTMLInputElement>('spinbutton', { name: `Tier ${tier}: ${label}` });
const [FROM, TO, DAYS] = [en.admin.entitlementTemplates.bandFrom, en.admin.entitlementTemplates.bandTo, en.admin.entitlementTemplates.entitledDays];
const off = () => text('entitlement-create-off');
const reviewButton = () => byId<HTMLButtonElement>('entitlement-create-review');
const figures = () => ['matching', 'overlapping', 'only'].map((x) => byId(`entitlement-create-${x}`).firstElementChild!.textContent);
const asked = () => actions.checkNewEntitlementTableAction.mock.calls.map(([x]) => x as CreateAsk);

const row = (n: number): SelectionCheckRow => ({
  employmentId: `00000000-0000-4000-9000-${String(n + 1).padStart(12, '0')}`, name: NAMES[n], employeeCode: `FX-000${n + 1}`, jobGrade: 'JG1', company: 'Cendana Office', selected: true, tableNow: null, tableAfter: null, other: null,
});
/** What the selection panel reads for a table that does not exist yet: 28 employees, five of them in another table too. */
const selectionPage = (): EntitlementSelectionPage => ({
  rows: [0, 1, 2].map(row), more: false, matching: 28, ticks: { selected: 28, selectable: 28 },
  check: {
    asOf: CREATE_TODAY, startsLater: false, basis: 'panel-basis', chosen: 28, inOther: { employees: 5, tables: [{ lineageId: ALL_STAFF.lineageId, name: ALL_STAFF.name, employees: 5 }] },
    joining: 28, leaving: { employees: 0, to: [] }, withoutTable: { before: 0, after: 0, joining: 0, leaving: 0 }, tables: [], later: null, refusal: null, someCompaniesOnly: false,
  },
});

const RAW = { en, ms, zh, ta, th, vi: vietnamese } as const;
const faults = vi.fn();
const page = (over: Parameters<typeof drawerProps>[0] = {}, locale: keyof typeof RAW = 'en') => (
  <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never} onError={faults}>
    <TableDrawer {...drawerProps(over)} />
  </NextIntlClientProvider>
);
const draw = (...how: Parameters<typeof page>) => render(page(...how));
async function fill() {
  await type(nameBox(), NAME);
  await type(box(1, DAYS), '8');
}
/** The panel as HR uses it: the company and the grade ticked, then handed over. */
async function choose() {
  await press(byId('entitlement-create-select'));
  await settle();
  for (const [field, option] of [['Company', 'Cendana Office'], ['Job Grade', 'JG1']]) {
    await press(within(screen.getByRole('dialog')).getByRole('button', { name: field }));
    await press(screen.getByRole('checkbox', { name: option }));
    await act(async () => { fireEvent.mouseDown(document.body); });
  }
  await settle();
  await press(byId('entitlement-selection-save'));
  await settle();
}
async function resolveAll(table: string) {
  await press(byId('entitlement-create-resolve'));
  await settle();
  await press(screen.getByRole('radio', { name: new RegExp(`^${table}`) }));
  await press(byId('entitlement-overlap-all'));
  await settle();
  await press(byId('entitlement-overlap-follow'));
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  for (const f of [...Object.values(actions), ...Object.values(overlap), ...Object.values(selection), ...Object.values(router), faults]) f.mockReset();
  const server = createServer();
  actions.checkNewEntitlementTableAction.mockImplementation(async (ask: CreateAsk) => server(ask));
  actions.createEntitlementTableAction.mockResolvedValue({ ok: true, value: { lineageId: 'new-1', name: NAME, employees: 28, startsOn: null, recalculating: true } });
  selection.searchEntitlementSelectionAction.mockImplementation(async () => ({ ok: true, value: selectionPage() }));
  window.history.replaceState(null, '', ADDRESS);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  const wordless = faults.mock.calls.map(([fault]) => String(fault));
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  expect(wordless, 'every word is there').toEqual([]);
});

describe('the form', () => {
  it('blank: it starts today with one tier from 0, says what is still to do without red, and asks the server nothing', async () => {
    draw();
    await settle();
    expect(dateBox().value).toBe(CREATE_TODAY);
    expect(box(1, FROM).value).toBe('0');
    expect(box(1, TO).placeholder).toBe('No upper limit');
    expect(off()).toBe('Create is off: enter the table name and complete tier 1.');
    expect(byId('entitlement-create-off').className).not.toContain('text-destructive');
    expect(reviewButton().disabled).toBe(true);
    expect(byId('entitlement-tier-problem-1').textContent).toBe('');
    expect(figures()).toEqual(['–', '–', '–']);
    expect(text('entitlement-create-carry-line')).toBe('Same as the leave type: up to 5 days, expires 3 months after the year ends, no maximum balance');
    expect(actions.checkNewEntitlementTableAction).not.toHaveBeenCalled();
  });

  it('the fault of a tier stands under it, with its box marked, and the sentence at the button names it', async () => {
    draw();
    await fill();
    await type(box(1, TO), '2');
    await press(byId('entitlement-tier-add'));
    expect(box(2, FROM).value, 'a new tier starts where the one above ends').toBe('2');
    await type(box(2, TO), '5');
    await type(box(2, DAYS), '12');
    await press(byId('entitlement-tier-add'));
    await type(box(3, DAYS), '16');
    expect(off()).toBe('');
    expect(reviewButton().disabled).toBe(false);

    await type(box(2, FROM), '1');
    const problem = byId('entitlement-tier-problem-2');
    expect(problem.textContent).toBe('Starts before the tier above ends. Enter 2.');
    expect(box(2, FROM).getAttribute('aria-invalid')).toBe('true');
    expect(box(2, FROM).getAttribute('aria-describedby')).toBe(problem.id);
    expect(box(2, TO).getAttribute('aria-invalid')).toBeNull();
    expect(off()).toBe('Create is off: correct tier 2.');
    expect(byId('entitlement-create-off').className).toContain('text-destructive');
    expect(reviewButton().disabled).toBe(true);
    await type(box(2, FROM), '2');
    await type(box(2, TO), '6');
    expect(box(3, FROM).value, 'the next tier follows').toBe('6');
    await type(box(3, FROM), '7');
    await type(box(2, TO), '8');
    expect(box(3, FROM).value, 'unless HR typed another year there').toBe('7');
    await press(screen.getByRole('button', { name: 'Remove tier 3' }));
    expect(screen.queryByTestId('entitlement-tier-3')).toBeNull();
    expect(text('entitlement-tier-problem-2')).toBe('Leave this empty, or add the next tier.');
  });

  it('Carry Forward and Maximum Balance stay closed, start from the leave type, and a faulty value there is said and stops the creation', async () => {
    draw();
    await fill();
    const section = byId('entitlement-create-carry-section');
    expect(section.hidden).toBe(true);
    await press(byId('entitlement-create-carry-open'));
    expect(section.hidden).toBe(false);
    const days = section.querySelector<HTMLInputElement>('input[name="carryDays"]')!;
    expect(days.value).toBe('5');
    await type(days, '7');
    expect(text('entitlement-create-carry-line')).toBe('up to 7 days, expires 3 months after the year ends, no maximum balance');
    await type(days, '7.3');
    expect(text('entitlement-create-carry-line')).toBe(words.carryWrong);
    expect(off()).toBe('Create is off: correct Carry Forward and Maximum Balance.');
    await type(days, '7');
    await press(reviewButton());
    await settle();
    await press(byId('entitlement-create-confirm'));
    expect(actions.createEntitlementTableAction.mock.calls[0][0].carry).toMatchObject({ tableCarry: '1', carryMethod: 'fixed', carryDays: '7', carryExpiryMonths: '3' });
  });
});

/** 10581fd1 — the leave type is saved while the draft is open: by the one Save of the screen, or by another administrator. */
describe('the leave type\'s own Carry Forward changes while the draft is open', () => {
  const EIGHT = { ...TYPE_CARRY, days: 8 };
  const line = () => text('entitlement-create-carry-line');
  const days = () => byId('entitlement-create-carry-section').querySelector<HTMLInputElement>('input[name="carryDays"]')!;
  const sent = () => { const { carry, sameCarry } = actions.createEntitlementTableAction.mock.calls.at(-1)![0]; return [carry.carryDays, sameCarry]; };
  const toConfirm = async () => { await press(reviewButton()); await settle(); await press(byId('entitlement-create-confirm')); await settle(); };

  it('a draft that says "Same as the leave type" follows it, with everything else HR typed', async () => {
    const view = draw();
    await fill();
    expect([line(), days().value]).toEqual(['Same as the leave type: up to 5 days, expires 3 months after the year ends, no maximum balance', '5']);
    view.rerender(page({ seedCarry: EIGHT }));
    await settle();
    expect([line(), days().value]).toEqual(['Same as the leave type: up to 8 days, expires 3 months after the year ends, no maximum balance', '8']);
    expect([nameBox().value, box(1, DAYS).value]).toEqual([NAME, '8']);
    const server = createServer({ check: { typeCarry: EIGHT } });
    actions.checkNewEntitlementTableAction.mockImplementation(async (ask: CreateAsk) => server(ask));
    await toConfirm();
    expect(sent()).toEqual(['8', true]);
  });

  it('settings HR gave this table stay, and are the table\'s own', async () => {
    const view = draw();
    await fill();
    await press(byId('entitlement-create-carry-open'));
    await type(days(), '7');
    view.rerender(page({ seedCarry: EIGHT }));
    await settle();
    expect([line(), days().value]).toEqual(['up to 7 days, expires 3 months after the year ends, no maximum balance', '7']);
    const server = createServer({ check: { typeCarry: EIGHT } });
    actions.checkNewEntitlementTableAction.mockImplementation(async (ask: CreateAsk) => server(ask));
    await toConfirm();
    expect(sent()).toEqual(['7', false]);
  });

  it('not known to the page yet: the creation is refused, the page shows the new settings, and HR creates with those', async () => {
    draw();
    await fill();
    await press(reviewButton());
    await settle();
    const server = createServer({ check: { typeCarry: EIGHT } });
    actions.checkNewEntitlementTableAction.mockImplementation(async (ask: CreateAsk) => server(ask));
    actions.createEntitlementTableAction.mockResolvedValueOnce({ ok: false, error: words.refused.carryChanged, stale: true });
    await press(byId('entitlement-create-confirm'));
    await settle();
    expect(sent()).toEqual(['5', true]);
    expect(screen.queryByTestId('entitlement-create-confirm'), 'the review is closed: its settings are not right any more').toBeNull();
    expect(document.body.textContent).toContain(words.refused.carryChanged);
    expect([line(), days().value, nameBox().value]).toEqual(['Same as the leave type: up to 8 days, expires 3 months after the year ends, no maximum balance', '8', NAME]);
    await toConfirm();
    expect(sent()).toEqual(['8', true]);
    expect(text('entitlement-table-created')).toContain(NAME);
  });
});

describe('the employees', () => {
  it('choosing them saves nothing; the panel hands the choice back, and the figures are the server\'s', async () => {
    draw();
    await fill();
    await choose();
    expect(selection.saveEntitlementSelectionAction).not.toHaveBeenCalled();
    expect(selection.searchEntitlementSelectionAction.mock.calls[0][0]).toMatchObject({ newTable: { leaveTypeId: LEAVE_TYPE.id, name: NAME, validFrom: CREATE_TODAY } });
    expect(asked().at(-1)!.draft).toMatchObject({ leaveTypeId: LEAVE_TYPE.id, validFrom: CREATE_TODAY, selection: GROUP, settled: [] });
    expect(figures()).toEqual(['28', '5', '23']);
    expect(text('entitlement-create-overlapping')).toContain(`Also in ${ALL_STAFF.name}`);
    expect(text('entitlement-create-sentence')).toBe('Everyone whose Company is Cendana Office, and whose Job Grade is JG1.New joiners who match are added automatically.');
    expect(text('entitlement-create-notice')).toContain('5 employees overlap. Choose which table they follow before you create this one.');
    expect(off()).toBe('Create is off: choose a table for 5 employees.');
    expect(reviewButton().disabled).toBe(true);
    await press(byId('entitlement-create-names'));
    expect(screen.getByRole('dialog'), 'the names behind the figure').toBeTruthy();
  });

  it('by name: an employee of another table can be ticked, the panel asks for no confirmation, and opens again with the ticks HR made', async () => {
    const taken: SelectionCheckRow = { ...row(0), selected: false, tableNow: { lineageId: ALL_STAFF.lineageId, name: ALL_STAFF.name }, other: { lineageId: ALL_STAFF.lineageId, name: ALL_STAFF.name } };
    selection.searchEntitlementSelectionAction.mockImplementation(async (ask: { selection: { ops?: unknown[] } }) => {
      const ticked = (ask.selection.ops ?? []).length > 0;
      const page = selectionPage();
      return { ok: true, value: { ...page, rows: [{ ...taken, selected: ticked }], check: { ...page.check!, chosen: ticked ? 1 : 0, inOther: ticked ? { employees: 1, tables: [{ lineageId: ALL_STAFF.lineageId, name: ALL_STAFF.name, employees: 1 }] } : { employees: 0, tables: [] } } } };
    });
    draw();
    await fill();
    await press(byId('entitlement-create-select'));
    await settle();
    const dialog = () => screen.getByRole('dialog');
    await press(within(dialog()).getByRole('radio', { name: new RegExp(`^${en.admin.entitlementSelection.panel.byName}`) }));
    await settle();
    expect(text('entitlement-selection-off')).toBe(en.admin.entitlementSelection.panel.draft.off.noName);
    expect(byId<HTMLButtonElement>('entitlement-selection-save').disabled).toBe(true);
    const tick = within(dialog()).getByRole<HTMLInputElement>('checkbox', { name: `Include ${NAMES[0]}` });
    expect(tick.disabled, 'of another table, and still free to choose').toBe(false);
    await press(tick);
    await settle();
    expect(text('entitlement-selection-message')).toContain(en.admin.entitlementSelection.panel.draft.conflict);
    expect(byId<HTMLButtonElement>('entitlement-selection-save').disabled).toBe(false);
    await press(byId('entitlement-selection-save'));
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    const ops = [{ kind: 'add', employmentIds: [taken.employmentId] }];
    expect(asked().at(-1)!.draft.selection).toMatchObject({ mode: 'named', ops });
    expect(text('entitlement-create-sentence')).toContain(words.joinersNotAdded);
    await press(byId('entitlement-create-select'));
    await settle();
    expect(selection.searchEntitlementSelectionAction.mock.calls.at(-1)![0]).toMatchObject({ selection: { mode: 'named', ops } });
    expect(selection.saveEntitlementSelectionAction).not.toHaveBeenCalled();
  });

  it('an overlap is settled without a write, for some and then for the rest, and the panel closes when nobody is left', async () => {
    draw();
    await fill();
    await choose();
    await press(byId('entitlement-create-resolve'));
    await settle();
    expect(screen.getByRole('dialog').textContent).toContain('5 employees are in the new table and in another one.');
    await press(screen.getByRole('radio', { name: new RegExp(`^${ALL_STAFF.name}`) }));
    await press(screen.getByRole('checkbox', { name: `Tick ${NAMES[0]}` }));
    await settle();
    await press(byId('entitlement-overlap-follow'));
    await settle();
    expect(screen.getByRole('dialog').textContent, 'it stays for the ones still to settle').toContain('4 employees are in the new table and in another one.');
    expect(screen.queryByRole('checkbox', { name: `Tick ${NAMES[0]}` })).toBeNull();
    await press(screen.getByRole('radio', { name: new RegExp(`^${NAME}`) }));
    await press(byId('entitlement-overlap-all'));
    await settle();
    await press(byId('entitlement-overlap-follow'));
    await settle();
    expect(screen.queryByTestId('entitlement-overlap-panel')).toBeNull();
    expect(overlap.followEntitlementTableAction).not.toHaveBeenCalled();
    expect(overlap.searchEntitlementOverlapAction).not.toHaveBeenCalled();
    expect(figures()).toEqual(['28', '0', '27']);
    expect(text('entitlement-create-notice')).toContain(`1 employee follows ${ALL_STAFF.name}. 4 employees follow this table.`);
    expect(asked().at(-1)!.draft.settled).toEqual([
      { keepLineageId: ALL_STAFF.lineageId, ops: [{ kind: 'add', employmentIds: [row(0).employmentId] }], employees: 1 },
      { keepLineageId: NEW_TABLE_ID, ops: [{ kind: 'addFiltered', filter: { search: '', criteria: {} } }], employees: 4 },
    ]);
    expect(reviewButton().disabled).toBe(false);
    await press(byId('entitlement-create-choose-again'));
    await settle();
    expect(figures()).toEqual(['28', '5', '23']);
  });

  it('another first day asks HR again, and so does an overlap that is not the one HR settled', async () => {
    draw();
    await fill();
    await choose();
    await resolveAll(NAME);
    expect(reviewButton().disabled).toBe(false);
    await type(dateBox(), '2027-02-01');
    await settle();
    expect(asked().at(-1)!.draft).toMatchObject({ validFrom: '2027-02-01', settled: [] });
    expect(text('entitlement-create-notice')).toContain('The employees or the date changed, so choose again which table they follow.');
    await resolveAll(NAME);
    const six = createServer({ names: [...NAMES, 'Farid Fictional'] });
    actions.checkNewEntitlementTableAction.mockImplementation(async (ask: CreateAsk) => six(ask));
    await press(reviewButton());
    actions.createEntitlementTableAction.mockResolvedValue({ ok: false, error: words.refused.stale, stale: true });
    await press(byId('entitlement-create-confirm'));
    await settle();
    await settle();
    expect(asked().at(-1)!.draft.settled).toEqual([]);
    expect(figures()[1]).toBe('6');
    expect(off()).toContain(words.refused.stale);
    expect(off()).toContain('choose a table for 6 employees');
    expect(nameBox().value).toBe(NAME);
  });

  it.each([
    ['nobody', [], words.refusal.nobody],
    ['out_of_scope', [ALL_STAFF.name], `${ALL_STAFF.name} has employees in `],
    ['emptied', ['Chosen by HR'], 'Nobody would be left in Chosen by HR.'],
    ['emptied', [], words.refusal.emptied],
  ] as const)('refused as %s %j: said in the bar, and Create is off', async (refusal, refusedTables, said) => {
    const server = createServer({ names: [], check: { refusal, refusedTables: [...refusedTables] } });
    actions.checkNewEntitlementTableAction.mockImplementation(async (ask: CreateAsk) => server(ask));
    draw();
    await fill();
    await choose();
    expect(text('entitlement-create-notice')).toContain(said);
    expect(off()).toBe('Create is off: change the employees.');
    expect(reviewButton().disabled).toBe(true);
  });

  it('a read that failed is said where the figures are, and tried again', async () => {
    actions.checkNewEntitlementTableAction.mockRejectedValueOnce(new Error('offline'));
    draw();
    await fill();
    await choose();
    expect(text('entitlement-create-notice')).toContain(en.admin.entitlementSelection.panel.readFailed);
    expect(reviewButton().disabled).toBe(true);
    await press(byId('entitlement-create-retry'));
    await settle();
    expect(figures()).toEqual(['28', '5', '23']);
  });

  it('without employees the page says what such a table does, and the table can still be created', async () => {
    draw({ create: { reach: { kind: 'default', table: ALL_STAFF.name, full: 'This table reaches nobody yet.' } } });
    expect(text('entitlement-create-notice')).toBe(`Until you choose employees, nobody is in this table. Everyone stays in ${ALL_STAFF.name}.`);
    await fill();
    expect(reviewButton().disabled).toBe(false);
    await press(reviewButton());
    await settle();
    expect(text('entitlement-create-review-count')).toBe(words.review.nobody);
    expect(text('entitlement-create-review-warning')).toBe('This table reaches nobody yet.');
    actions.createEntitlementTableAction.mockResolvedValue({ ok: true, value: { lineageId: 'new-1', name: NAME, employees: null, startsOn: null, recalculating: true } });
    await press(byId('entitlement-create-confirm'));
    expect(actions.createEntitlementTableAction.mock.calls[0][0].draft).toMatchObject({ selection: null, settled: [] });
    expect(text('entitlement-table-created')).toContain(`${NAME} is created. No employees are chosen for it.`);
  });
});

describe('the review and the creation', () => {
  async function toReview(over: Parameters<typeof drawerProps>[0] = {}) {
    draw(over);
    await fill();
    await choose();
    await resolveAll(NAME);
    await press(reviewButton());
    await settle();
  }

  it('shows everything once, writes nothing before Create Table, and then once with what was shown', async () => {
    await toReview();
    const step = text('entitlement-create-review-step');
    for (const part of [NAME, '01-Jan-2027', '0 years and above', '28 employees will be in this table.', '5 employees follow this table.', words.review.balances]) expect(step).toContain(part);
    const rows = [...byId('entitlement-create-review-step').querySelectorAll('table')].at(-1)!.querySelectorAll('tbody tr');
    expect([...rows].map((r) => [...r.children].map((c) => c.textContent))).toEqual([[ALL_STAFF.name, '262', '257']]);
    expect(actions.createEntitlementTableAction).not.toHaveBeenCalled();
    await press(byId('entitlement-create-confirm'), { detail: 2 });
    expect(actions.createEntitlementTableAction, 'a double click on the button before does not answer the review').not.toHaveBeenCalled();
    await press(byId('entitlement-create-confirm'));
    expect(actions.createEntitlementTableAction).toHaveBeenCalledTimes(1);
    expect(actions.createEntitlementTableAction.mock.calls[0][0]).toMatchObject({
      draft: { leaveTypeId: LEAVE_TYPE.id, name: NAME, validFrom: CREATE_TODAY, selection: GROUP, settled: [{ keepLineageId: NEW_TABLE_ID, employees: 5 }] },
      serviceBands: [{ fromYears: 0, toYears: null, days: 8 }],
      basis: 'basis-1',
    });
    expect(text('entitlement-table-created')).toBe(`${NAME} is created with 28 employees.${en.admin.entitlementSelection.overlap.done.balances} ${words.done.see}`);
    expect(within(byId('entitlement-table-created')).getByRole('link').getAttribute('href')).toBe('#table-new-1');
    expect(nameBox().value, 'a blank form for the next one').toBe('');
    expect(figures()).toEqual(['–', '–', '–']);
    expect(router.replace, 'drawn again without its frame').toHaveBeenCalledWith(ADDRESS, { scroll: false });
    expect(router.refresh).not.toHaveBeenCalled();
    await type(nameBox(), 'Another');
    expect(screen.queryByTestId('entitlement-table-created')).toBeNull();
  });

  it.each([
    ['somebody else is using the settings', { ok: false, error: '', busy: { work: 'recalculating', done: 10, total: 20 } }, /^Not created yet\. .*10 of 20.* What you entered is kept\. Try again in about a minute\.$/],
    ['another refusal', { ok: false, error: 'The table name is too long.' }, /^The table name is too long\.$/],
  ])('%s: the review stays with the reason, and everything is kept', async (_, answer, said) => {
    await toReview();
    actions.createEntitlementTableAction.mockResolvedValueOnce(answer);
    await press(byId('entitlement-create-confirm'));
    await settle();
    expect(text('entitlement-create-review-message')).toMatch(said);
    expect(byId<HTMLButtonElement>('entitlement-create-confirm').disabled).toBe(false);
    await press(byId('entitlement-create-confirm'));
    expect(actions.createEntitlementTableAction).toHaveBeenCalledTimes(2);
    expect(actions.createEntitlementTableAction.mock.calls[1]).toEqual(actions.createEntitlementTableAction.mock.calls[0]);
  });

  it('no answer: it is not known whether it was created, and that is what is said', async () => {
    await toReview();
    actions.createEntitlementTableAction.mockRejectedValueOnce(new Error('offline'));
    await press(byId('entitlement-create-confirm'));
    await settle();
    expect(text('entitlement-create-review-message')).toBe(words.refused.unknown);
  });

  it('a later first day: the review and the message say what does not change by itself, and how to bring it up to date', async () => {
    draw();
    await fill();
    await type(dateBox(), '2027-02-01');
    await choose();
    await resolveAll(NAME);
    await press(reviewButton());
    await settle();
    const { notByItself } = en.admin.entitlementSelection.overlap;
    expect(text('entitlement-create-review-step')).toContain(`The table starts on 01-Feb-2027. Until then nothing changes. ${notByItself}`);
    actions.createEntitlementTableAction.mockResolvedValue({ ok: true, value: { lineageId: 'new-1', name: NAME, employees: 28, startsOn: '2027-02-01', recalculating: null } });
    await press(byId('entitlement-create-confirm'));
    const message = text('entitlement-table-created');
    expect(message).toContain(`${NAME} is created. From 01-Feb-2027 it has 28 employees.`);
    expect(message).toContain(`${notByItself} To bring their balances up to date, open “Select Eligible Employees” of ${NAME} on or after that day and press “Save Selection”.`);
    expect(message).not.toContain('being recalculated');
  });

  it('a recalculation that did not start is said, with what HR can do', async () => {
    await toReview();
    actions.createEntitlementTableAction.mockResolvedValue({ ok: true, value: { lineageId: 'new-1', name: NAME, employees: 28, startsOn: null, recalculating: false } });
    await press(byId('entitlement-create-confirm'));
    expect(text('entitlement-table-not-started')).toBe(`${words.done.notStarted} To start it now, open “Select Eligible Employees” of ${NAME} and press “Save Selection”.`);
  });

  it('employees the leave type\'s only table leaves without one are counted before the creation', async () => {
    const server = createServer({ names: [], check: { losing: 212 } });
    actions.checkNewEntitlementTableAction.mockImplementation(async (ask: CreateAsk) => server(ask));
    draw();
    await fill();
    await choose();
    expect(text('entitlement-create-notice')).toContain('212 employees with this leave today will have no entitlement table.');
    await press(reviewButton());
    await settle();
    expect(text('entitlement-create-review-warning')).toContain('212 employees');
    expect(byId<HTMLButtonElement>('entitlement-create-confirm').disabled).toBe(false);
  });

  it('employees who move by an earlier Job Grade are said in the review, with the table they leave', async () => {
    const leaving = [{ lineageId: ALL_STAFF.lineageId, name: ALL_STAFF.name, employees: 3, before: 262, after: 259 }];
    const server = createServer({ names: [], check: { byEarlierGrade: 3, leaving } });
    actions.checkNewEntitlementTableAction.mockImplementation(async (ask: CreateAsk) => server(ask));
    draw();
    await fill();
    await choose();
    await press(reviewButton());
    await settle();
    const said = text('entitlement-create-review-step');
    expect(said).toContain('3 employees move here from another table, because until the Benefit Effective Date their leave follows the earlier Job Grade.');
    expect(said).toContain(`${ALL_STAFF.name}262259`);
  });

  it('Cancel asks before it throws away what was typed, and asks nothing on a blank form', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    draw();
    await press(byId('entitlement-create-cancel'));
    expect(confirm).not.toHaveBeenCalled();
    await fill();
    await press(byId('entitlement-create-cancel'));
    expect(confirm).toHaveBeenCalledWith(words.discard);
    expect(nameBox().value).toBe(NAME);
    confirm.mockReturnValue(true);
    await press(byId('entitlement-create-cancel'));
    expect(nameBox().value).toBe('');
    expect(box(1, DAYS).value).toBe('');
  });
});

describe('the words in every language', () => {
  it.each(Object.keys(RAW) as (keyof typeof RAW)[])('%s: the form with a fault, the panel, the overlap, the review and the message are all in it', async (locale) => {
    draw({}, locale);
    const seen: string[] = [];
    const look = () => seen.push(document.body.textContent ?? '', ...[...document.querySelectorAll('[aria-label]')].map((x) => x.getAttribute('aria-label')!));
    const [first, second] = [1, 2].map((n) => () => [...byId(`entitlement-tier-${n}`).querySelectorAll('input')]);
    await type(nameBox(), NAME);
    await type(first()[2], '8');
    await type(first()[1], '2');
    await press(byId('entitlement-tier-add'));
    await type(second()[0], '1');
    await type(second()[2], '12');
    expect(text('entitlement-tier-problem-2')).not.toBe('');
    look();
    await press(byId('entitlement-create-select'));
    await settle();
    look();
    await press(byId('entitlement-selection-panel').querySelector<HTMLInputElement>('[data-block="everyone"] input')!);
    await settle();
    await press(byId('entitlement-selection-save'));
    await settle();
    expect(figures()).toEqual(['28', '5', '23']);
    look();
    await type(second()[0], '2');
    await press(byId('entitlement-create-resolve'));
    await settle();
    look();
    await press(screen.getAllByRole('radio')[0]);
    await press(byId('entitlement-overlap-all'));
    await settle();
    await press(byId('entitlement-overlap-follow'));
    await settle();
    await press(reviewButton());
    await settle();
    look();
    await press(byId('entitlement-create-confirm'));
    await settle();
    expect(text('entitlement-table-created')).toContain(NAME);
    look();
    const said = seen.join(' ');
    expect(said).not.toMatch(/\[\[|\]\]|\{\w+[,}]|admin\.entitlement/);
    if (locale !== 'en') {
      const english = [words.title, words.overlap.replace(/<.*?>/g, ''), words.review.open, words.review.colService, words.carry, words.employees].filter((x) => said.includes(x));
      expect(english, 'nothing is left in English').toEqual([]);
    }
  });
});
