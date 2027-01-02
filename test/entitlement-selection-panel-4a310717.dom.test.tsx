/**
 * Boards 4a310717, 45febbb2 — EMPLOYEE SELECTION of an entitlement table, in its drawer, in the browser. The server is a stand-in: what
 * is checked is what the drawer shows for an answer, what it SENDS, and when it refuses to send.
 *
 *  - the sentence, the number selected and the warnings follow the choice, and no name is read or shown before Preview Employees;
 *  - a hire date or years of service limit of a saved group is shown, sent and saved until HR removes it;
 *  - nobody chosen, two tables, no company: the Save is refused with the reason. Everybody needs its own tick;
 *  - by name: ticks travel as one change, a row another table has cannot be ticked, Select All is one change;
 *  - by group: an untick takes the employee out and the number moves at once; ticked again it is no change; Select All and Deselect All
 *    concern everyone the filters find, on the screen or not;
 *  - somebody joins or leaves: one more step, with every table's number and the names of those left without a table;
 *  - a failed read, a changed configuration, a refusal: the choice is kept;
 *  - copying, and a table that is older than the choice by name;
 *  - 0daeb440: nothing can be changed while it saves; after it the page says how many employees are in the table.
 * The services behind the actions are proven against Postgres in test/entitlement-selection-check-4a310717.test.ts,
 * test/entitlement-selection-refusals-4a310717.test.ts, test/entitlement-take-out-45febbb2.test.ts and
 * test/entitlement-one-save-employees-45febbb2-db.test.ts, and that nothing moves in
 * test/entitlement-selection-panel-4a310717.browser.test.tsx. Names are fictional.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);
vi.mock('../app/admin/leave/entitlements/templates/actions', () => ({ setLeaveTypeDefaultTemplateAction: vi.fn(), updateEntitlementTemplateAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/create-actions', () => ({ checkNewEntitlementTableAction: vi.fn(), createEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/overlap-actions', () => ({ searchEntitlementOverlapAction: vi.fn(), followEntitlementTableAction: vi.fn() }));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', async () => (await import('./helpers/entitlement-selection-answers')).selectionActions);

import en from '../messages/en.json';
import type { EntitlementSelectionCheck, EntitlementSelectionPage, SelectionSource } from '../packs/leave/service';
import { addressNow } from './helpers/address-store';
import { FILTERS, groupOf, LIMITS, selectionActions, selectionCheck, selectionPage, selectionRow as row, SENIOR, tableLine, type SelectionAsk } from './helpers/entitlement-selection-answers';
import { OFFICE_TABLE, OneLeaveType, OneSaveServer, STANDARD_TABLE, at, inWords, leaveLeaveType, openLeaveType, storedAnnual, type Sent } from './helpers/leave-one-save-screen';

const words = en.admin.entitlementSelection;
const P = words.panel;
const TABLE = { lineageId: STANDARD_TABLE, name: 'Standard Table' };
const { searchEntitlementSelectionAction: search, listEntitlementSelectionSourcesAction: listSources } = selectionActions;
const check = (over: Partial<EntitlementSelectionCheck> = {}) => selectionCheck({ tables: [tableLine(TABLE, { before: 12, after: 12 }), tableLine(SENIOR, { before: 5, after: 5 })], ...over });
const page = (over: Partial<EntitlementSelectionPage> = {}) => selectionPage({ rows: [row(1, { selected: true, tableNow: TABLE, tableAfter: TABLE, inGroup: true })], check: check(), ...over });
/** Every read from now on answers this. */
const answer = (over: Partial<EntitlementSelectionCheck> = {}, rest: Partial<EntitlementSelectionPage> = {}) => search.mockImplementation(async () => page({ check: check(over), ...rest }));

type Choice = NonNullable<OneSaveServer['stored']['tables'][string]['selection']>;
const GROUP: Choice = { mode: 'criteria', criteria: { gradeIds: ['g1', 'g2'] }, rules: 1 };
const NAMED: Choice = { mode: 'named', criteria: {}, rules: 1 };
let server: OneSaveServer;
const settle = (ms = 300) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** A drawer slides out before it is gone. */
const gone = async () => { await settle(500); expect(dialog()).toBeNull(); };
const press = async (el: HTMLElement, init?: MouseEventInit) => { await act(async () => { fireEvent.click(el, init); }); await settle(0); };
/** Opens the table in its drawer, with who is chosen for it. */
async function open(selection: Choice | null = GROUP, { isDefault = false }: { isDefault?: boolean } = {}) {
  const stored = storedAnnual();
  server = new OneSaveServer(en, { ...stored, defaultTable: isDefault ? STANDARD_TABLE : null, tables: { ...stored.tables, [STANDARD_TABLE]: { ...stored.tables[STANDARD_TABLE]!, selection } } });
  server.drawer = { filterFields: FILTERS, limitFields: LIMITS, today: '2027-01-01' };
  render(inWords('en', en, <OneLeaveType server={server} {...openLeaveType(server, at('tables', { editTemplate: STANDARD_TABLE }))} />));
  await settle();
}
const again = async (...given: Parameters<typeof open>) => { leaveLeaveType(); cleanup(); await open(...given); };
const reads = () => search.mock.calls.map(([ask]) => ask);
const lastRead = () => reads().at(-1)!;
const namedOps = () => { const { selection } = lastRead(); return selection.mode === 'named' ? selection.ops : null; };
/** The choices that were posted, and nothing else: no other card goes with them. */
const sent = (saves: Sent[] = server.saves) => saves.map(({ cards }) => {
  expect(cards.map((card) => card.kind)).toEqual(['selection']);
  const { selection, lineageId, basis, ...rest } = Object.fromEntries(cards[0]!.entries);
  expect([lineageId, Object.keys(rest).filter((name) => name !== 'mode' && name !== 'balancesAgain')]).toEqual([STANDARD_TABLE, []]);
  return { basis, ...(JSON.parse(selection!) as object) };
});
const text = (id: string) => screen.getByTestId(id).textContent;
const sentence = () => text('entitlement-selection-sentence');
const message = () => text('entitlement-selection-message');
const selected = () => text('entitlement-selection-selected');
const heading = () => text('entitlement-selection-list-heading');
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const save = () => screen.getByTestId<HTMLButtonElement>('entitlement-drawer-save');
/** Why the Save was refused, on the card of the employees. */
const refusal = () => within(screen.getByTestId('entitlement-selection-form')).queryAllByRole('alert').filter((x) => !screen.getByTestId('entitlement-selection-message').contains(x)).map((x) => x.textContent).join();
const dialog = () => screen.queryByRole('dialog');
const figure = (name: string) => screen.getByTestId(`selection-figure-${name}`);
const mode = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name: new RegExp(`^${name}`) });
const everybody = () => screen.getByRole<HTMLInputElement>('checkbox', { name: P.allActive });
const tickOf = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `Include ${name}` });
const preview = async () => { await press(screen.getByTestId('entitlement-selection-preview')); await settle(); };
const find = async (value: string) => { fireEvent.change(screen.getByPlaceholderText(words.searchPlaceholder), { target: { value } }); await settle(); };
async function filterBy(label: string, option: string) {
  await press(screen.getByRole('button', { name: label }));
  await press(screen.getByRole('checkbox', { name: option }));
  await act(async () => { fireEvent.mouseDown(document.body); });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 204 })));
  search.mockClear();
  listSources.mockReset();
  answer();
});
afterEach(() => { leaveLeaveType(); cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('by group', () => {
  it('says who is chosen and how many, warns without a name, and lists names only after Preview Employees', async () => {
    answer({ chosen: 40, inOther: { employees: 3, tables: [{ ...SENIOR, employees: 3 }] }, joining: 4, leaving: { employees: 15, to: [{ table: null, employees: 15 }] }, withoutTable: { before: 9, after: 20, joining: 15, leaving: 4 } });
    await open();
    expect(sentence()).toBe(`Everyone whose Job Grade is G3 or G4.${P.joinersAdded}`);
    expect(reads()).toEqual([{ templateLineageId: STANDARD_TABLE, selection: { mode: 'criteria', criteria: { gradeIds: ['g1', 'g2'] }, everyone: false, putBack: [], takeOut: [] }, filter: { search: '' }, view: 'group', after: null, figuresOnly: true }]);
    expect(selected()).toBe('40 employees selected');
    expect(message()).toBe('3 employees are already in Senior Management. Narrow this group, or change that table first. See names Open Senior Management15 employees will have no entitlement table after saving. See names');
    expect([screen.queryByTestId('entitlement-selection-names'), dialog()!.textContent!.includes('Fictional Person')]).toEqual([null, false]);

    answer({ chosen: 40, inOther: { employees: 3, tables: [{ ...SENIOR, employees: 3 }] }, joining: 4, leaving: { employees: 15, to: [{ table: null, employees: 15 }] }, withoutTable: { before: 9, after: 20, joining: 15, leaving: 4 } }, { matching: 43 });
    await preview();
    expect(lastRead()).toEqual({ templateLineageId: STANDARD_TABLE, selection: reads()[0]!.selection, filter: { search: '' }, view: 'group', after: null });
    expect(heading()).toBe('All matching 43 employees');
    expect(tickOf('Fictional Person 1').checked).toBe(true);
    expect(['chosen', 'inOther', 'joining', 'leaving', 'noTable'].map((f) => figure(f).textContent)).toEqual(['40Chosen', '3In another table', '4Joining this table', '15Leaving this table', '20No table after saving']);

    search.mockImplementation(async () => page({ matching: 3, rows: [row(7, { selected: true, tableNow: SENIOR, tableAfter: SENIOR, other: SENIOR, inGroup: true })], check: check({ inOther: { employees: 3, tables: [{ ...SENIOR, employees: 3 }] }, withoutTable: { before: 9, after: 20, joining: 15, leaving: 4 } }) }));
    await press(figure('inOther'));
    await settle();
    expect([lastRead().view, heading(), figure('inOther').getAttribute('aria-pressed')]).toEqual(['inOther', 'In another table 3 employees', 'true']);
    expect(within(screen.getByTestId('entitlement-selection-names')).getByText('In two tables')).toBeTruthy();
    // The same figure again: back to the group.
    await press(figure('inOther'));
    await settle();
    expect(lastRead().view).toBe('group');

    await press(screen.getByTestId('entitlement-selection-preview'));
    expect([screen.queryByTestId('entitlement-selection-names'), sentence()]).toEqual([null, expect.stringContaining('G3 or G4')]);
    // A warning opens the names it is about.
    await press(screen.getByTestId('entitlement-selection-see-losing'));
    await settle();
    expect([lastRead().view, heading()]).toEqual(['losing', `${P.losing} 3 employees`]);
  });

  it('employees in two tables: the Save is refused, and says what to do', async () => {
    answer({ inOther: { employees: 3, tables: [{ ...SENIOR, employees: 3 }] } });
    await open();
    await filterBy('Job Grade', 'G5');
    await press(save());
    await settle();
    expect([refusal(), server.saves.length]).toEqual(['Not saved: 3 employees would be in two tables. Take them out of one of the tables, then save.', 0]);
  });

  it('two filters are joined in the order of the drawer, one value shows its name, and a value no longer in use can be taken off', async () => {
    await open({ ...GROUP, criteria: { gradeIds: ['g1', 'archived-1', 'archived-2'], companyIds: ['c1'] } });
    expect(sentence()).toContain('Everyone whose Company is Fictional Trading, and whose Job Grade is G3 or 2 no longer in use.');
    const [company, grade] = ['Company', 'Job Grade'].map((name) => screen.getByRole('button', { name }));
    expect([company!.textContent, grade!.textContent]).toEqual(['Fictional Trading', '3 selected']);
    await filterBy('Job Grade', '2 no longer in use');
    expect(sentence()).toContain('and whose Job Grade is G3.');
    await settle();
    expect(lastRead().selection).toMatchObject({ criteria: { gradeIds: ['g1'], companyIds: ['c1'] } });
  });

  it('a hire date and a years of service limit are said, sent with every read and saved; only Remove takes one off', async () => {
    const kept = { hiredFrom: '2020-02-01', minYearsOfService: 2, genders: ['female'] };
    await open({ ...GROUP, criteria: { gradeIds: ['g1'], ...kept } });
    expect(text('entitlement-selection-kept')).toBe('Also limited by Hired on or after: 01-Feb-2020 Remove; Years of service at least: 2 Remove; Gender: Female Remove');
    expect(lastRead().selection).toMatchObject({ mode: 'criteria', criteria: { gradeIds: ['g1'], ...kept }, everyone: false });
    await filterBy('Job Grade', 'G4');
    await settle();
    expect(everybody().disabled, 'a group with a limit is never everybody').toBe(true);
    await press(save());
    await settle();
    expect(sent()).toEqual([{ mode: 'criteria', criteria: { gradeIds: ['g1', 'g2'], ...kept }, everyone: false, basis: 'basis-1' }]);

    await again({ ...GROUP, criteria: { gradeIds: ['g1'], ...kept } });
    await press(button('Remove the limit Hired on or after'));
    await settle();
    expect(lastRead().selection).toMatchObject({ criteria: { gradeIds: ['g1'], minYearsOfService: 2, genders: ['female'] } });
    expect(text('entitlement-selection-kept')).not.toContain('Hired');
  });

  it('nothing chosen is nobody; everybody needs its tick, and a filter takes the tick off', async () => {
    answer({ chosen: 0 }, { matching: 0, rows: [] });
    await open(null);
    expect(sentence()).toContain('Nobody is chosen yet.');
    expect(lastRead().selection).toMatchObject({ mode: 'criteria', criteria: {}, everyone: false });
    expect(save().disabled, 'a table without employees has nothing to save').toBe(true);

    answer({ chosen: 200 });
    await press(everybody());
    await settle();
    expect(lastRead().selection).toMatchObject({ mode: 'criteria', criteria: {}, everyone: true });
    expect([sentence(), selected(), save().disabled]).toEqual([`All active employees.${P.joinersAdded}`, '200 employees selected', false]);

    await filterBy('Employment Type', 'Full-time');
    expect(everybody().checked).toBe(false);
    // Ticked again: everybody; unticked: the filters are as they were.
    await press(everybody());
    expect(sentence()).toContain('All active employees.');
    await press(everybody());
    expect(sentence()).toContain('Everyone whose Employment Type is Full-time.');

    answer({ chosen: 0 }, { matching: 0, rows: [] });
    await filterBy('Job Grade', 'G5');
    await press(save());
    await settle();
    expect([refusal(), server.saves.length]).toEqual([P.draft.off.nobody, 0]);
  });

  it('a stored group whose last filter is taken off chooses nobody, and is refused with the reason', async () => {
    await open({ ...GROUP, criteria: { gradeIds: ['g1'] } });
    answer({ chosen: 0 }, { matching: 0, rows: [] });
    await filterBy('Job Grade', 'G3');
    await press(save());
    await settle();
    expect([refusal(), server.saves.length]).toEqual([P.draft.off.nothing, 0]);
  });

  it('a saved everybody group opens ticked', async () => {
    await open({ ...GROUP, criteria: {} });
    expect(everybody().checked).toBe(true);
    expect(lastRead().selection).toMatchObject({ mode: 'criteria', criteria: {}, everyone: true });
  });

  it('an administrator of some companies is told to choose one, and whose figures these are', async () => {
    answer({ refusal: 'company_needed', someCompaniesOnly: true });
    await open();
    expect(message()).toBe(P.scope);
    await preview();
    expect(heading()).toContain('12 employees in the');
    await filterBy('Job Grade', 'G5');
    await press(save());
    await settle();
    expect(refusal()).toBe(P.draft.off.company);
    answer({ refusal: 'out_of_scope', someCompaniesOnly: true });
    await filterBy('Employment Type', 'Full-time');
    await press(save());
    await settle();
    expect([refusal(), server.saves.length]).toEqual([P.draft.off.scope, 0]);
  });

  it('a table that starts later is named with its date and does not stop the save; a figure of a later day says the day, and so does the line about when a change counts', async () => {
    await open();
    expect(text('entitlement-selection-counts-from')).toBe(P.countsToday);
    answer({ startsLater: true, asOf: '2027-02-01', later: { ...SENIOR, startsOn: '2027-04-01', employees: 2 } });
    await again();
    expect(message()).toBe('Senior Management starts on 01-Apr-2027. 2 employees would then be in two tables. Change one of them before that day.');
    expect(text('entitlement-selection-counts-from')).toBe('This table starts on 01-Feb-2027. A change of employees counts from that day.');
    await preview();
    expect(screen.getByText('Table on 01-Feb-2027')).toBeTruthy();
    await filterBy('Job Grade', 'G5');
    await press(save());
    await settle();
    expect(server.saves).toHaveLength(1);
  });
});

describe('45febbb2: ticks in a group', () => {
  const numbers = () => [selected(), ...(['select', 'deselect'] as const).map((which) => { const b = screen.getByTestId<HTMLButtonElement>(`entitlement-selection-${which}-all`); return [b.disabled, b.querySelector('span:not([aria-hidden]) > span:not([aria-hidden])')!.textContent]; })];
  const shows = (on: number, off: number) => [`${on} ${on === 1 ? 'employee' : 'employees'} selected`, [off === 0, `Select All (${off})`], [on === 0, `Deselect All (${on})`]];

  it('an untick moves the numbers at once, the answer confirms them, and the Save takes the employee out; ticked again there is nothing to save', async () => {
    const people = groupOf(TABLE);
    search.mockImplementation(people.answer);
    await open();
    await preview();
    expect(numbers()).toEqual(shows(60, 0));
    expect(screen.getAllByRole('checkbox', { name: /^Include/ })).toHaveLength(50);

    let go = () => {};
    people.hold = new Promise((done) => { go = done; });
    await press(tickOf('Fictional Person 0003'));
    await settle();
    expect([numbers(), tickOf('Fictional Person 0003').checked, save().disabled], 'before the server has answered').toEqual([shows(59, 1), false, false]);
    await act(async () => { go(); });
    people.hold = null;
    await settle();
    expect(numbers()).toEqual(shows(59, 1));
    expect(text('entitlement-selection-except')).toContain('Except 1 employee taken out by HR.');

    await press(tickOf('Fictional Person 0003'));
    expect([numbers(), save().disabled], 'as it is stored').toEqual([shows(60, 0), true]);
    await press(tickOf('Fictional Person 0003'));
    await settle();
    await press(save());
    await settle();
    // Somebody leaves, so the Save asks first.
    await press(screen.getByTestId('entitlement-selection-confirm'));
    await settle();
    expect(sent()).toEqual([{ mode: 'criteria', criteria: { gradeIds: ['g1', 'g2'] }, everyone: false, takeOut: ['e3'], basis: 'basis-group' }]);
  });

  it('whoever HR took out before stands on the list without a tick, and ticked is put back', async () => {
    const people = groupOf(TABLE, { out: [2, 5] });
    search.mockImplementation(people.answer);
    await open();
    await preview();
    expect([numbers(), tickOf('Fictional Person 0002').checked]).toEqual([shows(58, 2), false]);
    await press(tickOf('Fictional Person 0002'));
    await settle();
    expect([numbers(), lastRead().selection]).toEqual([shows(59, 1), expect.objectContaining({ putBack: ['e2'], takeOut: [] })]);
  });

  it('1472380d: shows the names of who was taken out, and puts one back who cannot be ticked, only when it is saved', async () => {
    // Two who do not match the group today, so no tick can say that they belong to it.
    const taken = (ask: SelectionAsk) => {
      const back = ask.selection.mode === 'criteria' && Array.isArray(ask.selection.putBack) ? ask.selection.putBack : [];
      const out = [1, 2].map((n) => row(n, { tableNow: SENIOR, tableAfter: SENIOR, takenOut: { from: '2026-12-01', puttingBack: back.includes(`e${n}`) } }));
      const listed = ask.figuresOnly ? [] : ask.view === 'takenOut' ? out : [row(3, { selected: true, inGroup: true })];
      return page({ rows: listed, matching: listed.length, check: check({ chosen: 12 + back.length, joining: back.length, tables: [tableLine(TABLE, { before: 12, after: 12 + back.length, joining: back.length })], takenOut: { staying: 2 - back.length, puttingBack: back.length } }) });
    };
    search.mockImplementation(async (ask) => taken(ask));
    await open();
    const except = () => screen.getByTestId('entitlement-selection-except');
    expect([except().textContent, screen.queryByTestId('entitlement-selection-names')]).toEqual([`Except 2 employees taken out by HR. ${P.seeTakenOut} ${P.putAllBack}`, null]);
    await press(within(except()).getByRole('button', { name: P.seeTakenOut }));
    await settle();
    expect([lastRead().view, lastRead().selection]).toEqual(['takenOut', expect.objectContaining({ putBack: [] })]);
    expect(tickOf('Fictional Person 1').disabled).toBe(true);
    await press(button('Put Fictional Person 1 back into this table'));
    await settle();
    expect([lastRead().selection, except().textContent]).toEqual([expect.objectContaining({ putBack: ['e1'] }), expect.stringContaining('1 employee will be put back.')]);
    expect([button('Keep Fictional Person 1 out of this table') !== null, server.saves.length]).toEqual([true, 0]);
    await press(save());
    await settle();
    await press(screen.getByTestId('entitlement-selection-confirm'));
    await settle();
    expect(sent()).toEqual([{ mode: 'criteria', criteria: { gradeIds: ['g1', 'g2'] }, everyone: false, putBack: ['e1'], basis: 'basis-1' }]);
  });

  it('1472380d: puts all of them back at once, or keeps them out after all', async () => {
    const people = groupOf(TABLE, { out: [2, 5] });
    search.mockImplementation(people.answer);
    await open();
    const except = () => screen.getByTestId('entitlement-selection-except');
    await press(within(except()).getByRole('button', { name: P.putAllBack }));
    await settle();
    expect([lastRead().selection, except().textContent, save().disabled]).toEqual([expect.objectContaining({ putBack: 'all' }), expect.stringContaining('2 employees will be put back.'), false]);
    await press(within(except()).getByRole('button', { name: P.keepOut }));
    await settle();
    expect([lastRead().selection, except().textContent, save().disabled]).toEqual([expect.objectContaining({ putBack: [] }), expect.stringContaining('Except 2 employees taken out by HR.'), true]);
  });

  it('Select All puts everybody back, also who is not on the screen', async () => {
    const people = groupOf(TABLE, { size: 120, out: [2, 110] });
    search.mockImplementation(people.answer);
    await open();
    await preview();
    await press(tickOf('Fictional Person 0007'));
    await press(screen.getByTestId('entitlement-selection-select-all'));
    expect(numbers()).toEqual(shows(120, 0));
    await settle();
    expect([numbers(), lastRead().selection]).toEqual([shows(120, 0), expect.objectContaining({ mode: 'criteria', putBack: 'all', takeOut: [] })]);
  });

  it('Deselect All leaves nobody and goes on by name, says what that means, and By group has the group again', async () => {
    const people = groupOf(TABLE, { size: 120 });
    search.mockImplementation(people.answer);
    await open();
    await preview();
    await press(screen.getByTestId('entitlement-selection-deselect-all'));
    expect([mode(P.byName).checked, selected()]).toEqual([true, '0 employees selected']);
    await settle();
    expect(lastRead()).toMatchObject({ selection: { mode: 'named', ops: [{ kind: 'clear' }] }, filter: { search: '', criteria: { gradeIds: ['g1', 'g2'] } }, view: 'matching' });
    expect([numbers(), text('entitlement-selection-sentence')]).toEqual([shows(0, 120), expect.stringContaining(P.deselected)]);
    await press(save());
    await settle();
    expect([refusal(), server.saves.length]).toEqual([P.draft.off.noName, 0]);

    await press(tickOf('Fictional Person 0001'));
    await settle();
    expect([selected(), namedOps()]).toEqual(['1 employee selected', [{ kind: 'clear' }, { kind: 'add', employmentIds: ['e1'] }]]);
    await press(mode(P.byGroup));
    await settle();
    expect([selected(), lastRead().selection]).toEqual(['120 employees selected', expect.objectContaining({ mode: 'criteria', criteria: { gradeIds: ['g1', 'g2'] }, putBack: [], takeOut: [] })]);
  });

  it('with a search typed, both concern the employees found, and it stays a group', async () => {
    const people = groupOf(TABLE, { size: 120 });
    search.mockImplementation(people.answer);
    await open();
    await preview();
    await find('000');
    expect(numbers()).toEqual(['120 employees selected', [true, 'Select All (0)'], [false, 'Deselect All (10)']]);
    await press(screen.getByTestId('entitlement-selection-deselect-all'));
    await settle();
    const ten = Array.from({ length: 10 }, (_, n) => `e${n}`);
    expect([mode(P.byGroup).checked, selected(), lastRead().selection]).toEqual([true, '110 employees selected', expect.objectContaining({ mode: 'criteria', takeOut: ten })]);
    await find('0001');
    await press(screen.getByTestId('entitlement-selection-select-all'));
    await settle();
    expect([selected(), lastRead().selection]).toEqual(['111 employees selected', expect.objectContaining({ takeOut: ten.filter((id) => id !== 'e1') })]);
    // A search nobody sees must not decide whom the buttons concern.
    await press(screen.getByTestId('entitlement-selection-preview'));
    await settle();
    expect(numbers()).toEqual(shows(111, 9));
  });

  it('more than one Save can take out is refused in words, and nothing changes', async () => {
    const people = groupOf(TABLE, { size: 1200 });
    search.mockImplementation(people.answer);
    await open();
    await preview();
    await find('person');
    await press(screen.getByTestId('entitlement-selection-deselect-all'));
    await settle();
    expect(message()).toBe('No more than 500 employees can be taken out of a group at once. Choose By name instead, and untick them there.');
    expect([selected(), save().disabled]).toEqual(['1,200 employees selected', true]);
  });

  it('nobody can be taken out of the default table: no tick, no Deselect All, and the reason', async () => {
    search.mockImplementation(groupOf(TABLE).answer);
    await open(GROUP, { isDefault: true });
    await preview();
    expect([tickOf('Fictional Person 0003').disabled, screen.getByTestId<HTMLButtonElement>('entitlement-selection-deselect-all').disabled, text('entitlement-selection-list-note')]).toEqual([true, true, words.errorDefaultKeepsAll]);
  });

  it('50 at a time; Show more adds the next ones, and a tick keeps them all', async () => {
    const people = groupOf(TABLE, { size: 120 });
    search.mockImplementation(people.answer);
    await open();
    await preview();
    const boxes = () => screen.getAllByRole('checkbox', { name: /^Include/ }).length;
    for (const many of [100, 120]) {
      await press(screen.getByTestId('entitlement-selection-more'));
      await settle();
      expect(boxes()).toBe(many);
    }
    expect(screen.queryByTestId('entitlement-selection-more')).toBeNull();
    await press(tickOf('Fictional Person 0115'));
    await settle();
    expect([boxes(), lastRead().size, tickOf('Fictional Person 0115').checked]).toEqual([120, 120, false]);
  });
});

describe('by name', () => {
  const open60 = async () => {
    const rows = Array.from({ length: 60 }, (_, i) => row(i, i === 3 ? { tableNow: SENIOR, tableAfter: SENIOR, other: SENIOR } : {}));
    answer({ chosen: 1 }, { rows, matching: 309, ticks: { selected: 1, selectable: 307 } });
    await open(NAMED);
    await preview();
  };

  it('60 ticks are one change, the ticks answer at once, and the list is read again as long as it stands', async () => {
    await open60();
    expect(sentence()).toBe(`1 employee chosen by name for Standard Table.${P.joinersNotAdded}`);
    expect([heading(), lastRead().selection, lastRead().view]).toEqual(['All matching 309 employees', { mode: 'named', ops: [] }, 'matching']);
    const boxes = screen.getAllByRole<HTMLInputElement>('checkbox', { name: /^Include/ });
    for (const box of boxes) if (!box.disabled) await act(async () => { fireEvent.click(box); });
    expect(boxes.filter((b) => b.checked)).toHaveLength(59);
    expect(selected()).toBe('60 employees selected');
    await settle();
    const ids = Array.from({ length: 60 }, (_, i) => `e${i}`).filter((id) => id !== 'e3');
    expect(lastRead()).toMatchObject({ selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: ids }] }, size: 60, after: null });
    await press(save());
    await settle();
    expect(sent()).toEqual([{ mode: 'named', ops: [{ kind: 'add', employmentIds: ids }], basis: 'basis-1' }]);
  });

  it('ticked and unticked again is nothing to save', async () => {
    await open60();
    for (const on of [true, false, true]) {
      await press(tickOf('Fictional Person 5'));
      expect([tickOf('Fictional Person 5').checked, save().disabled]).toEqual([on, !on]);
    }
  });

  it('an employee of another table is grey, cannot be ticked, and names the table with a link that opens it', async () => {
    await open60();
    const other = { lineageId: OFFICE_TABLE, name: 'Office Table' };
    answer({ chosen: 1 }, { rows: [row(3, { tableNow: other, tableAfter: other, other })], matching: 1 });
    await find('Fictional');
    const taken = tickOf('Fictional Person 3');
    expect(taken.disabled).toBe(true);
    const line = taken.closest('tr')!;
    expect(line.hasAttribute('data-taken')).toBe(true);
    expect(line.textContent).toContain('Office Table Open');
    expect(text('entitlement-selection-list-note')).toBe(P.greyNote);
    act(() => { window.location.hash = within(line).getByRole<HTMLAnchorElement>('link', { name: 'Open Office Table' }).hash; window.dispatchEvent(new HashChangeEvent('hashchange')); });
    await settle();
    expect([addressNow().editTemplate, dialog()!.textContent!.includes('Edit Entitlement Table: Office Table')]).toEqual([OFFICE_TABLE, true]);
  });

  it('Select All is one change with the filters and the search, and so is Deselect All', async () => {
    await open60();
    await filterBy('Job Grade', 'G4');
    await find('person');
    await press(screen.getByTestId('entitlement-selection-select-all'));
    expect(selected(), 'at once').toBe('308 employees selected');
    await settle();
    const filter = { search: 'person', criteria: { gradeIds: ['g2'] } };
    expect(lastRead()).toMatchObject({ filter, selection: { mode: 'named', ops: [{ kind: 'addFiltered', filter }] } });
    await press(screen.getByTestId('entitlement-selection-deselect-all'));
    await settle();
    expect(namedOps()).toEqual([{ kind: 'addFiltered', filter }, { kind: 'removeFiltered', filter }]);
  });

  it('a member of two tables stays ticked, may be unticked, and is the conflict', async () => {
    answer({ chosen: 2, inOther: { employees: 1, tables: [{ ...SENIOR, employees: 1 }] } }, { rows: [row(1, { selected: true, tableNow: SENIOR, tableAfter: SENIOR, other: SENIOR })] });
    await open(NAMED);
    await preview();
    const box = tickOf('Fictional Person 1');
    expect([box.checked, box.disabled]).toEqual([true, false]);
    expect(message()).toContain('1 employee is already in Senior Management. Untick them here');
    await press(box);
    await settle();
    expect(namedOps()).toEqual([{ kind: 'remove', employmentIds: ['e1'] }]);
  });

  it('switching starts from everyone in the group but the ones who are out of it, keeps the ticks, and finds the group again as it was', async () => {
    await open({ ...GROUP, criteria: { gradeIds: ['g1'], minYearsOfService: 2 } });
    await preview();
    await press(mode(P.byName));
    await settle();
    const start = [{ kind: 'addFiltered', filter: { criteria: { gradeIds: ['g1'], minYearsOfService: 2 } } }];
    expect(lastRead()).toMatchObject({ selection: { mode: 'named', ops: start }, filter: { search: '', criteria: { gradeIds: ['g1'] } }, view: 'matching' });
    await filterBy('Job Grade', 'G3');
    await press(tickOf('Fictional Person 1'));
    await press(mode(P.byGroup));
    await settle();
    expect(lastRead().selection).toMatchObject({ mode: 'criteria', criteria: { gradeIds: ['g1'], minYearsOfService: 2 }, everyone: false });
    await press(mode(P.byName));
    await settle();
    expect(namedOps()).toEqual([...start, { kind: 'remove', employmentIds: ['e1'] }]);

    // Two are out of this group: they get no tick with it, but for the one HR puts back.
    search.mockImplementation(groupOf(TABLE, { out: [2, 5] }).answer);
    await again();
    await preview();
    await press(tickOf('Fictional Person 0005'));
    await press(mode(P.byName));
    await settle();
    expect([selected(), namedOps()?.slice(1)]).toEqual(['59 employees selected', [{ kind: 'removeTakenOut', except: ['e5'] }]]);
  });

  it('from a group with nothing chosen, nobody is ticked', async () => {
    answer({ chosen: 0 });
    await open(null);
    await press(mode(P.byName));
    await settle();
    expect(lastRead().selection).toEqual({ mode: 'named', ops: [] });
    await press(save());
    await settle();
    expect([refusal(), server.saves.length]).toEqual([P.draft.off.noName, 0]);
  });
});

describe('saving', () => {
  const MOVES: Partial<EntitlementSelectionCheck> = {
    chosen: 40, joining: 4, leaving: { employees: 15, to: [{ table: null, employees: 15 }] }, withoutTable: { before: 9, after: 20, joining: 15, leaving: 4 },
    tables: [tableLine(TABLE, { before: 51, after: 40, joining: 4, leaving: 15 }), tableLine(SENIOR, { before: 5, after: 5 })],
  };
  const cells = () => within(screen.getByTestId('entitlement-selection-confirm-step')).getAllByRole('row').map((r) => [...r.children].map((c) => c.textContent));
  const saved = () => screen.queryByTestId('entitlement-selection-saved');
  const edit = () => screen.getByRole('link', { name: 'Edit Standard Table', hidden: true });

  it('somebody joins or leaves: every table today and after, who has no table, and only then the save', async () => {
    answer(MOVES);
    await open();
    await filterBy('Job Grade', 'G5');
    await press(save());
    await settle();
    expect(server.saves).toHaveLength(0);
    expect(dialog()!.textContent).toContain('Save this selection for Standard Table?');
    expect(dialog()!.textContent).toContain('Everyone whose Job Grade is G3, G4 or G5.');
    expect(cells()).toEqual([
      ['Entitlement table', 'Today', 'After saving', 'What changes'],
      ['Standard Table', '51', '40', '4 join, 15 leave'],
      ['Senior Management', '5', '5', 'No change'],
      ['No table', '9', '20', '15 more, 4 fewer'],
    ]);
    expect(text('entitlement-selection-losing')).toContain('15 employees will have no entitlement table');
    expect(dialog()!.textContent).toContain('Starts 01-Jan-2027. Leave balances are worked out again after saving.');
    // The second half of a double click answers nothing.
    await press(screen.getByTestId('entitlement-selection-confirm'), { detail: 2 });
    expect(server.saves).toHaveLength(0);

    await press(button('See the 15 names'));
    await settle();
    expect([lastRead().view, heading()]).toEqual(['losing', expect.stringContaining(P.losing)]);

    await press(save());
    await settle();
    const inSight = () => screen.getByTestId('entitlement-selection-choice').closest('.hidden') === null;
    expect(inSight(), 'the question stands in the place of the form').toBe(false);
    await press(button(P.confirm.back));
    expect([screen.queryByTestId('entitlement-selection-confirm-step'), inSight(), server.saves.length]).toEqual([null, true, 0]);
    await press(save());
    await settle();
    await press(screen.getByTestId('entitlement-selection-confirm'), { detail: 1 });
    await settle();
    expect(sent()).toEqual([{ mode: 'criteria', criteria: { gradeIds: ['g1', 'g2', 'g3'] }, everyone: false, basis: 'basis-1' }]);
    await gone();
  });

  it('nobody joins or leaves: it saves at once', async () => {
    await open();
    await filterBy('Job Grade', 'G5');
    await press(save());
    await settle();
    expect(server.saves).toHaveLength(1);
    await gone();
  });

  it('the days and the employees go in one Save, each as its own card; a change of the days alone asks the server nothing about employees', async () => {
    answer(MOVES);
    await open();
    const name = screen.getByTestId('entitlement-table-form').querySelector<HTMLInputElement>('input[name="name"]')!;
    await act(async () => { fireEvent.input(name, { target: { value: 'Fictional Table' } }); });
    await settle();
    await press(save());
    await settle();
    expect(server.saves.map(({ cards }) => cards.map((card) => card.kind))).toEqual([['table']]);

    await again();
    await act(async () => { fireEvent.input(screen.getByTestId('entitlement-table-form').querySelector('input[name="name"]')!, { target: { value: 'Fictional Table' } }); });
    await filterBy('Job Grade', 'G5');
    await press(save());
    await settle();
    await press(screen.getByTestId('entitlement-selection-confirm'));
    await settle();
    expect(server.saves.map(({ cards }) => cards.map((card) => card.kind))).toEqual([['table', 'selection']]);
  });

  it('the tables changed meanwhile: nothing is lost, the figures are read again, and the next save goes on the new basis', async () => {
    await open();
    await filterBy('Job Grade', 'G5');
    await settle();
    server.answer = async () => ({ ok: false, errors: [{ index: 0, error: 'The tables were changed.', code: 'stale' }] });
    answer({ basis: 'basis-2', chosen: 13 });
    const before = reads().length;
    await press(save());
    await settle();
    expect([refusal(), reads().length, selected()]).toEqual(['The tables were changed.', before + 1, '13 employees selected']);
    expect(sentence()).toContain('G3, G4 or G5');
    server.answer = null;
    await press(save());
    await settle();
    expect(sent().map((s) => s.basis)).toEqual(['basis-1', 'basis-2']);
  });

  it('two tables after all: the refusal is said and the employees are listed', async () => {
    await open();
    await filterBy('Job Grade', 'G5');
    await settle();
    server.answer = async () => ({ ok: false, errors: [{ index: 0, error: '1 employee is already in Senior Management.', code: 'overlap' }] });
    await press(save());
    await settle();
    expect([refusal(), lastRead().view, heading()]).toEqual(['1 employee is already in Senior Management.', 'inOther', expect.stringContaining('In another table')]);
  });

  it('0daeb440: the leave settings stayed in use: what the server says is on the card, the choice stands, and the same Save goes through later', async () => {
    await open();
    await filterBy('Job Grade', 'G5');
    await settle();
    const busy = 'Not saved yet. Leave balances are being worked out from an earlier change (612 of 1,046 employees done).';
    server.answer = async () => ({ ok: false, errors: [{ index: 0, error: busy, code: 'selection' }] });
    await press(save());
    await settle();
    expect([refusal(), sentence(), save().disabled]).toEqual([busy, expect.stringContaining('G3, G4 or G5'), false]);
    server.answer = null;
    await press(save());
    await settle();
    const [one, two] = sent();
    expect(one).toEqual(two);
    await gone();
  });

  it('0daeb440: while it saves nothing can be changed, also on the step that says who moves, and a refusal there leads back to the choice', async () => {
    answer(MOVES);
    await open();
    await filterBy('Job Grade', 'G5');
    await settle();
    let answered!: () => void;
    server.answer = () => new Promise((resolve) => { answered = () => resolve({ ok: false, errors: [{ index: 0, error: 'Fictional refusal.', code: 'selection' }] }); });
    await press(save());
    await settle();
    await press(screen.getByTestId('entitlement-selection-confirm'));
    expect([screen.getByTestId('entitlement-table-drawer').hasAttribute('inert'), screen.getByTestId<HTMLButtonElement>('entitlement-drawer-back').disabled, screen.getByTestId<HTMLButtonElement>('entitlement-selection-confirm').disabled]).toEqual([true, true, true]);
    await act(async () => { fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }); });
    expect(screen.queryByTestId('entitlement-selection-confirm-step')).not.toBeNull();
    await act(async () => { answered(); });
    await settle();
    expect([screen.queryByTestId('entitlement-selection-confirm-step'), refusal(), screen.getByTestId('entitlement-table-drawer').hasAttribute('inert'), save().disabled]).toEqual([null, 'Fictional refusal.', false, false]);
  });

  it('0daeb440: after a save the page says how many employees are in the table; opening a table takes it away', async () => {
    await open();
    expect(saved()).toBeNull();
    await filterBy('Job Grade', 'G5');
    await press(save());
    await settle();
    await gone();
    expect([...saved()!.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['Saved. 64 employees are in Standard Table.', P.saved.balances]);
    expect(saved()!.getAttribute('role')).toBe('status');
    await press(edit());
    await settle();
    expect([dialog() !== null, saved()]).toEqual([true, null]);
    // A table that starts later; one employee.
    server.employees = { employees: 1, startsOn: '2027-04-01' };
    await filterBy('Job Grade', 'G5');
    await press(save());
    await settle();
    await gone();
    expect(saved()!.textContent).toContain('Saved. From 01-Apr-2027, 1 employee is in Standard Table.');
    // Not counted by the save (a group on the default table): the figure of the drawer.
    await press(edit());
    await settle();
    server.employees = { employees: null, startsOn: null };
    await filterBy('Job Grade', 'G5');
    await press(save());
    await settle();
    await gone();
    expect(saved()!.textContent).toContain('Saved. 12 employees are in Standard Table.');
  });

  it('1472380d: the same employees can be saved again, so their balances are worked out: one tick, which is no change of who is chosen', async () => {
    await open();
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: P.balancesAgain });
    expect([box.checked, save().disabled]).toEqual([false, true]);
    await press(box);
    expect(save().disabled).toBe(false);
    await press(save());
    await settle();
    expect(sent()).toEqual([{ mode: 'criteria', criteria: { gradeIds: ['g1', 'g2'] }, everyone: false, basis: 'basis-1' }]);
    // A table without employees has nobody's balances.
    await again(null);
    expect(screen.queryByRole('checkbox', { name: P.balancesAgain })).toBeNull();
  });

  it('a read that fails says so with Try again; the Save tries again itself, and the choice stands', async () => {
    await open();
    search.mockResolvedValue({ ok: false, error: 'Fictional failure.' });
    await filterBy('Job Grade', 'G5');
    await settle();
    expect(message()).toBe('Fictional failure. Try again');
    search.mockRejectedValueOnce(new Error('network'));
    await press(button(P.tryAgain));
    expect(message()).toBe(`${P.readFailed} Try again`);
    await press(save());
    await settle();
    expect([refusal(), server.saves.length]).toEqual([P.draft.off.failed, 0]);
    answer();
    await press(save());
    await settle();
    expect(sent()).toMatchObject([{ criteria: { gradeIds: ['g1', 'g2', 'g3'] }, basis: 'basis-1' }]);
  });

  it('the Save waits for the answer to the choice on screen; an answer to an earlier choice is dropped', async () => {
    await open();
    const waiting: ((v: Awaited<ReturnType<typeof search>>) => void)[] = [];
    search.mockImplementation(() => new Promise((resolve) => { waiting.push(resolve); }));
    await filterBy('Job Grade', 'G5');
    await settle();
    await filterBy('Employment Type', 'Full-time');
    await act(async () => { waiting[0]!(page({ check: check({ chosen: 99 }) })); });
    expect(selected(), 'the last value stands').toBe('12 employees selected');
    await press(save());
    await settle();
    expect([waiting.length, server.saves.length]).toEqual([2, 0]);
    await act(async () => { waiting[1]!(page({ check: check({ chosen: 7, basis: 'basis-7' }) })); });
    await settle();
    expect(sent()).toMatchObject([{ criteria: { gradeIds: ['g1', 'g2', 'g3'], employmentTypes: ['full_time'] }, basis: 'basis-7' }]);
  });
});

describe('copy from another table', () => {
  const source = (over: Partial<SelectionSource>): SelectionSource => ({ lineageId: SENIOR.lineageId, name: 'Fictional Seniors', leaveType: 'Fictional Medical Leave', sameLeaveType: false, mode: 'criteria', criteria: null, employees: null, outsideScope: false, takesOut: false, ...over });

  it('is read when it is opened and not before; a group fills the filters and the limits, and nothing is saved', async () => {
    listSources.mockResolvedValue({ ok: true, value: [source({ criteria: { departmentIds: ['d1'], minYearsOfService: 5 } as never }), source({ lineageId: 'x', name: 'Named', mode: 'named', employees: 4 })] });
    await open();
    expect(listSources).not.toHaveBeenCalled();
    await press(screen.getByTestId('entitlement-selection-copy'));
    expect(screen.getByRole('button', { name: /^Fictional Medical Leave: Named/ }).textContent).toContain('By name, 4 employees');
    await press(screen.getByRole('button', { name: /^Fictional Medical Leave: Fictional Seniors/ }));
    await settle();
    expect(lastRead().selection).toMatchObject({ mode: 'criteria', criteria: { departmentIds: ['d1'], minYearsOfService: 5 }, everyone: false });
    expect(screen.getByRole('button', { name: 'Department' }), 'More filters opened for it').toBeTruthy();
    expect(text('entitlement-selection-kept')).toContain('Years of service at least: 5');
    expect([server.saves.length, save().disabled]).toEqual([0, false]);
  });

  it('names are copied by the server, never listed here; a table with people elsewhere is refused', async () => {
    listSources.mockResolvedValue({ ok: true, value: [source({ mode: 'named', employees: 4 }), source({ lineageId: 'y', name: 'Elsewhere', mode: 'named', employees: 1, outsideScope: true })] });
    await open();
    await press(screen.getByTestId('entitlement-selection-copy'));
    const before = reads().length;
    await press(screen.getByRole('button', { name: /Elsewhere/ }));
    await settle();
    expect(screen.getByRole('alert').textContent).toBe(words.errorOutOfScope);
    expect(reads()).toHaveLength(before);
    await press(screen.getByRole('button', { name: /Fictional Seniors/ }));
    await settle();
    expect(lastRead().selection).toEqual({ mode: 'named', ops: [{ kind: 'clear' }, { kind: 'addFromTable', templateLineageId: SENIOR.lineageId }] });
    expect(mode(P.byName).checked).toBe(true);
  });
});

describe('closing', () => {
  it('a change of the employees is asked about, like one of the days; taken back, nothing is lost and nothing is asked', async () => {
    search.mockImplementation(groupOf(TABLE).answer);
    await open();
    await preview();
    await press(tickOf('Fictional Person 0003'));
    await press(screen.getByTestId('entitlement-drawer-cancel'));
    await settle();
    expect(screen.getByRole('alertdialog').textContent).toContain(en.admin.leave.workspaceCloseTableTitle);
    await press(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Stay' }));
    await press(tickOf('Fictional Person 0003'));
    await press(screen.getByTestId('entitlement-drawer-cancel'));
    await gone();
    expect([screen.queryByRole('alertdialog'), server.saves.length]).toEqual([null, 0]);
    const before = reads().length;
    await settle(1_000);
    expect(reads(), 'closed, it reads nothing').toHaveLength(before);
  });

  it('Enter in the search or on a tick saves nothing', async () => {
    search.mockImplementation(groupOf(TABLE).answer);
    await open();
    await preview();
    await press(tickOf('Fictional Person 0003'));
    for (const el of [screen.getByPlaceholderText(words.searchPlaceholder), tickOf('Fictional Person 0004'), mode(P.byGroup)]) expect(fireEvent.keyDown(el, { key: 'Enter' }), 'the browser is told not to send the form').toBe(false);
    await settle();
    expect(server.saves).toHaveLength(0);
  });

  it('an older table with several selections says what the save does with them', async () => {
    await open({ ...GROUP, rules: 3 });
    expect(screen.getByText('This table has 3 separate selections. Saving keeps this one and stops the others today.')).toBeTruthy();
  });
});
