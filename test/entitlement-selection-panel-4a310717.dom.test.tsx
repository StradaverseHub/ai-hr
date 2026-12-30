/**
 * Board 4a310717 — SELECT ELIGIBLE EMPLOYEES of an entitlement table, in the browser. The server actions are stand-ins: what is
 * checked is what the panel shows for an answer, what it SENDS, and when it refuses to send.
 *
 *  - the sentence, the figures and the reason why Save is off follow the choice, and Save waits for the answer to it;
 *  - a hire date or years of service limit of a saved group is shown, sent and saved until HR removes it;
 *  - nobody chosen, two tables, no company: Save is off. Everybody needs its own tick;
 *  - by name: ticks travel as one change, a row another table has cannot be ticked, "Tick all matching" is one change;
 *  - somebody joins or leaves: one more step, with every table's number and the names of those left without a table;
 *  - a failed read, a changed configuration, a refusal: the choice is kept;
 *  - copying, closing with changes, a stopped table, and the address that opens the panel;
 *  - 0daeb440: a save that did not get its turn says what is going on, how many are still chosen and what to do; nothing can be
 *    changed while it saves; after it the page says how many employees are in the table.
 * The services behind the actions are proven against Postgres in test/entitlement-selection-check-4a310717.test.ts and
 * test/entitlement-selection-refusals-4a310717.test.ts, and that nothing moves in
 * test/entitlement-selection-panel-4a310717.browser.test.tsx. Names are fictional.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/leave-config/entitlement-tables', useSearchParams: () => new URLSearchParams() }));
const actions = vi.hoisted(() => ({
  searchEntitlementSelectionAction: vi.fn(),
  saveEntitlementSelectionAction: vi.fn(),
  listEntitlementSelectionSourcesAction: vi.fn(),
  listEntitlementTableEmployeesAction: vi.fn(),
}));
vi.mock('../app/admin/leave/entitlements/templates/selection-actions', () => actions);

import { EntitlementTableSelection } from '../app/admin/leave/entitlements/templates/entitlement-selection-panel';
import type { EntitlementSelectionCheck, EntitlementSelectionPage, SelectionCheckRow, SelectionSource } from '../packs/leave/service';

const words = en.admin.entitlementSelection;
const OFFICE = { lineageId: '00000000-0000-4000-8000-0000000000a1', name: 'Office Staff' };
const SENIOR = { lineageId: '00000000-0000-4000-8000-0000000000a2', name: 'Senior Management' };
const field = (name: string, label: string, options: [string, string][]) => ({ name, label, options: options.map(([value, l]) => ({ value, label: l })) });
const FILTERS = [
  field('companyIds', 'Company', [['c1', 'Fictional Trading'], ['c2', 'Fictional Foods']]),
  field('departmentIds', 'Department', [['d1', 'Operations']]),
  field('gradeIds', 'Job Grade', [['g1', 'G3'], ['g2', 'G4'], ['g3', 'G5']]),
  field('employmentTypes', 'Employment Type', [['full_time', 'Full-time']]),
];
const LIMITS = [field('hiredFrom', 'Hired on or after', []), field('minYearsOfService', 'Years of service at least', []), field('genders', 'Gender', [['female', 'Female']])];

const row = (n: number, over: Partial<SelectionCheckRow> = {}): SelectionCheckRow => ({
  employmentId: `e${n}`, name: `Fictional Person ${n}`, employeeCode: `FX-${n}`, company: 'Fictional Trading', jobGrade: 'G4', selected: false, tableNow: null, tableAfter: null, other: null, ...over,
});
const NONE = { before: 0, after: 0, joining: 0, leaving: 0 };
const check = (over: Partial<EntitlementSelectionCheck> = {}): EntitlementSelectionCheck => ({
  asOf: '2026-12-26', startsLater: false, basis: 'basis-1', chosen: 12, inOther: { employees: 0, tables: [] }, joining: 0, leaving: { employees: 0, to: [] }, withoutTable: { ...NONE, before: 9, after: 9 },
  tables: [{ ...OFFICE, ...NONE, before: 12, after: 12 }, { ...SENIOR, ...NONE, before: 5, after: 5 }], later: null, refusal: null, someCompaniesOnly: false, ...over,
});
const page = (over: Partial<EntitlementSelectionPage> = {}): { ok: true; value: EntitlementSelectionPage } => ({ ok: true, value: { rows: [row(1, { selected: true, tableNow: OFFICE, tableAfter: OFFICE })], more: false, matching: 12, check: check(), ...over } });
const SAVED = { memberCount: null, retiredRules: 0, employees: 64, startsOn: null as string | null, recalculating: true };
const answer = (over: Partial<EntitlementSelectionCheck> = {}, rest: Partial<EntitlementSelectionPage> = {}) => actions.searchEntitlementSelectionAction.mockImplementation(async () => page({ check: check(over), ...rest }));

type Props = Parameters<typeof EntitlementTableSelection>[0];
const tree = (over: Partial<Props> = {}) => (
  <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en as never}>
    <EntitlementTableSelection templateLineageId={OFFICE.lineageId} tableName={OFFICE.name} leaveTypeName="Fictional Annual Leave" mode="criteria" criteria={{ gradeIds: ['g1', 'g2'] }} filterFields={FILTERS} limitFields={LIMITS} legacyRuleCount={1} {...over} />
  </NextIntlClientProvider>
);
const press = (el: HTMLElement, init?: MouseEventInit) => act(async () => { fireEvent.click(el, init); });
/** The next read has been asked for and answered. */
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(300); });
async function open(over: Partial<Props> = {}) {
  render(tree(over));
  await press(screen.getByRole('button', { name: words.selectButton }));
  await settle();
}
const reads = () => actions.searchEntitlementSelectionAction.mock.calls.map(([input]) => input);
const lastRead = () => reads().at(-1);
const saves = () => actions.saveEntitlementSelectionAction.mock.calls.map(([input]) => input);
const text = (id: string) => screen.getByTestId(id).textContent;
const sentence = () => text('entitlement-selection-sentence');
const off = () => text('entitlement-selection-off');
const message = () => text('entitlement-selection-message');
const heading = () => text('entitlement-selection-list-heading');
const saveButton = () => screen.getByTestId<HTMLButtonElement>('entitlement-selection-save');
const figure = (name: string) => screen.getByTestId(`selection-figure-${name}`);
const mode = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name: new RegExp(`^${name}`) });
const everybody = () => screen.getByRole<HTMLInputElement>('checkbox', { name: words.panel.allActive });
async function filterBy(label: string, option: string) {
  await press(screen.getByRole('button', { name: label }));
  await press(screen.getByRole('checkbox', { name: option }));
  await act(async () => { fireEvent.mouseDown(document.body); });
}

beforeEach(() => {
  vi.useFakeTimers();
  for (const f of [...Object.values(actions), ...Object.values(router)]) f.mockReset();
  answer();
  actions.saveEntitlementSelectionAction.mockResolvedValue({ ok: true, value: SAVED });
  window.history.replaceState(null, '', '/admin/leave-config/entitlement-tables?leaveType=x');
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('by group', () => {
  it('says who is chosen, shows the five figures, and opens the names of a figure', async () => {
    answer({ chosen: 40, inOther: { employees: 3, tables: [{ ...SENIOR, employees: 3 }] }, joining: 4, leaving: { employees: 15, to: [{ table: null, employees: 15 }] }, withoutTable: { before: 9, after: 20, joining: 15, leaving: 4 } }, { matching: 40 });
    await open();
    expect(screen.getByRole('dialog').textContent).toContain('Select Eligible Employees: Office Staff');
    expect(screen.getByRole('dialog').textContent).toContain('Fictional Annual Leave');
    expect(sentence()).toBe(`Everyone whose Job Grade is G3 or G4.${words.panel.joinersAdded}`);
    expect(['chosen', 'inOther', 'joining', 'leaving', 'noTable'].map((f) => figure(f).textContent)).toEqual(['40Chosen', '3In another table', '4Joining this table', '15Leaving this table', '20No table after saving']);
    expect(lastRead()).toEqual({ templateLineageId: OFFICE.lineageId, selection: { mode: 'criteria', criteria: { gradeIds: ['g1', 'g2'] }, everyone: false }, filter: { search: '' }, view: 'chosen', after: null });
    expect([heading(), figure('chosen').getAttribute('aria-pressed')]).toEqual(['Chosen 40 employees', 'true']);

    expect(message()).toBe('3 employees are already in Senior Management. Narrow this group, or change that table first. Open Senior Management');
    expect([off(), saveButton().disabled]).toEqual(['Save is off: 3 employees would be in two tables.', true]);

    actions.searchEntitlementSelectionAction.mockImplementation(async () => page({ matching: 3, rows: [row(7, { selected: true, tableNow: SENIOR, tableAfter: SENIOR, other: SENIOR })], check: check({ inOther: { employees: 3, tables: [{ ...SENIOR, employees: 3 }] } }) }));
    await press(figure('inOther'));
    await settle();
    expect(lastRead()).toMatchObject({ view: 'inOther' });
    expect(heading()).toBe('In another table 3 employees');
    expect(within(screen.getByRole('table')).getByText('In two tables')).toBeTruthy();
    // The same figure again: back to the group.
    await press(figure('inOther'));
    await settle();
    expect(lastRead()).toMatchObject({ view: 'chosen' });
  });

  it('two filters are joined in the order of the panel, one value shows its name, and a value no longer in use can be taken off', async () => {
    await open({ criteria: { gradeIds: ['g1', 'archived-1', 'archived-2'], companyIds: ['c1'] } });
    expect(sentence()).toContain('Everyone whose Company is Fictional Trading, and whose Job Grade is G3 or 2 no longer in use.');
    const [company, grade] = ['Company', 'Job Grade'].map((name) => screen.getByRole('button', { name }));
    expect([company.textContent, grade.textContent]).toEqual(['Fictional Trading', '3 selected']);
    await filterBy('Job Grade', '2 no longer in use');
    expect(sentence()).toContain('and whose Job Grade is G3.');
    await settle();
    expect(lastRead().selection.criteria).toEqual({ gradeIds: ['g1'], companyIds: ['c1'] });
  });

  it('a hire date and a years of service limit are said, sent with every read and saved; only Remove takes one off', async () => {
    await open({ criteria: { gradeIds: ['g1'], hiredFrom: '2020-02-01', minYearsOfService: 2, genders: ['female'] } });
    const kept = { hiredFrom: '2020-02-01', minYearsOfService: 2, genders: ['female'] };
    expect(text('entitlement-selection-kept')).toBe('Also limited by Hired on or after: 01-Feb-2020 Remove; Years of service at least: 2 Remove; Gender: Female Remove');
    expect(lastRead().selection).toEqual({ mode: 'criteria', criteria: { gradeIds: ['g1'], ...kept }, everyone: false });
    await filterBy('Job Grade', 'G4');
    await settle();
    expect(everybody().disabled, 'a group with a limit is never everybody').toBe(true);
    await press(saveButton());
    expect(saves()).toEqual([{ templateLineageId: OFFICE.lineageId, mode: 'criteria', criteria: { gradeIds: ['g1', 'g2'], ...kept }, everyone: false, basis: 'basis-1' }]);

    cleanup();
    await open({ criteria: { gradeIds: ['g1'], ...kept } });
    await press(screen.getByRole('button', { name: 'Remove the limit Hired on or after' }));
    await settle();
    expect(lastRead().selection.criteria).toEqual({ gradeIds: ['g1'], minYearsOfService: 2, genders: ['female'] });
    expect(text('entitlement-selection-kept')).not.toContain('Hired');
  });

  it('nothing chosen is nobody; everybody needs its tick, and a filter takes the tick off', async () => {
    answer({ chosen: 0 }, { matching: 0, rows: [] });
    await open({ mode: null, criteria: null, legacyRuleCount: 0 });
    expect(sentence()).toContain('Nobody is chosen yet.');
    expect(lastRead().selection).toEqual({ mode: 'criteria', criteria: {}, everyone: false });
    expect([off(), saveButton().disabled]).toEqual([words.panel.off.nothing, true]);

    answer({ chosen: 200 });
    await press(everybody());
    await settle();
    expect(lastRead().selection).toEqual({ mode: 'criteria', criteria: {}, everyone: true });
    expect([sentence(), off(), saveButton().disabled]).toEqual([`All active employees.${words.panel.joinersAdded}`, '', false]);

    await filterBy('Employment Type', 'Full-time');
    expect(everybody().checked).toBe(false);
    // Ticked again: everybody; unticked: the filters are as they were.
    await press(everybody());
    expect(sentence()).toContain('All active employees.');
    await press(everybody());
    expect(sentence()).toContain('Everyone whose Employment Type is Full-time.');

    answer({ chosen: 0 }, { matching: 0, rows: [] });
    await filterBy('Job Grade', 'G5');
    await settle();
    expect([off(), saveButton().disabled]).toEqual([words.panel.off.nobody, true]);
  });

  it('a saved everybody group opens ticked', async () => {
    await open({ criteria: {} });
    expect(everybody().checked).toBe(true);
    expect(lastRead().selection).toEqual({ mode: 'criteria', criteria: {}, everyone: true });
  });

  it('an administrator of some companies is told to choose one, and whose figures these are', async () => {
    answer({ refusal: 'company_needed', someCompaniesOnly: true });
    await open();
    expect([off(), saveButton().disabled]).toEqual([words.panel.off.company, true]);
    expect(message()).toBe(words.panel.scope);
    expect(heading()).toContain('12 employees in the');
    answer({ refusal: 'out_of_scope', someCompaniesOnly: true });
    await filterBy('Job Grade', 'G5');
    await settle();
    expect([off(), saveButton().disabled]).toEqual([words.panel.off.scope, true]);
  });

  it('a table that starts later is named with its date and does not stop the save; a figure of a later day says the day', async () => {
    answer({ startsLater: true, asOf: '2027-01-01', later: { ...SENIOR, startsOn: '2027-04-01', employees: 2 } });
    await open();
    expect(message()).toBe('Senior Management starts on 01-Apr-2027. 2 employees would then be in two tables. Change one of them before that day.');
    expect(saveButton().disabled).toBe(false);
    expect(within(screen.getByRole('table')).getByText('Table on 01-Jan-2027')).toBeTruthy();
  });
});

describe('by name', () => {
  const open60 = async () => {
    const rows = Array.from({ length: 60 }, (_, i) => row(i, i === 3 ? { tableNow: SENIOR, tableAfter: SENIOR, other: SENIOR } : {}));
    answer({ chosen: 1 }, { rows, matching: 309 });
    await open({ mode: 'named', criteria: { companyIds: ['c1'] } });
  };

  it('60 ticks are one change, the ticks answer at once, and the list is read again as long as it stands', async () => {
    await open60();
    expect(sentence()).toBe(`1 employee chosen by name for Office Staff.${words.panel.joinersNotAdded}`);
    expect([heading(), lastRead().selection, lastRead().view]).toEqual(['All matching 309 employees', { mode: 'named', ops: [] }, 'matching']);
    const boxes = screen.getAllByRole<HTMLInputElement>('checkbox', { name: /^Include/ });
    for (const box of boxes) if (!box.disabled) await press(box);
    expect(boxes.filter((b) => b.checked)).toHaveLength(59);
    await settle();
    const ids = Array.from({ length: 60 }, (_, i) => `e${i}`).filter((id) => id !== 'e3');
    expect(lastRead()).toMatchObject({ selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: ids }] }, size: 60, after: null });
    await press(saveButton());
    expect(saves()).toEqual([{ templateLineageId: OFFICE.lineageId, mode: 'named', ops: [{ kind: 'add', employmentIds: ids }], basis: 'basis-1' }]);
  });

  it('an employee of another table is grey, cannot be ticked, and names the table with a link to its own panel', async () => {
    await open60();
    const taken = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Include Fictional Person 3' });
    expect(taken.disabled).toBe(true);
    const line = taken.closest('tr')!;
    expect(line.hasAttribute('data-taken')).toBe(true);
    expect(line.textContent).toContain('Senior Management Open');
    expect(screen.getByText(words.panel.greyNote).getAttribute('aria-hidden')).toBeNull();
    await press(within(line).getByRole('link', { name: 'Open Senior Management' }));
    expect(window.location.hash).toBe(`#select-${SENIOR.lineageId}`);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('"Tick all matching" is one change with the filters and the search; the figures are lists of their own', async () => {
    await open60();
    await filterBy('Job Grade', 'G4');
    fireEvent.change(screen.getByPlaceholderText(words.searchPlaceholder), { target: { value: 'person' } });
    await press(screen.getByRole('button', { name: words.panel.tickAll }));
    await settle();
    const filter = { search: 'person', criteria: { gradeIds: ['g2'] } };
    expect(lastRead()).toMatchObject({ filter, selection: { mode: 'named', ops: [{ kind: 'addFiltered', filter }] } });
    await press(screen.getByRole('button', { name: words.panel.untickAll }));
    await settle();
    expect(lastRead().selection.ops).toEqual([{ kind: 'addFiltered', filter }, { kind: 'removeFiltered', filter }]);
    await press(figure('joining'));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: words.panel.tickAll }).disabled).toBe(true);
  });

  it('a member of two tables stays ticked, may be unticked, and is the conflict', async () => {
    answer({ chosen: 2, inOther: { employees: 1, tables: [{ ...SENIOR, employees: 1 }] } }, { rows: [row(1, { selected: true, tableNow: SENIOR, tableAfter: SENIOR, other: SENIOR })] });
    await open({ mode: 'named', criteria: { companyIds: ['c1'] } });
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Include Fictional Person 1' });
    expect([box.checked, box.disabled]).toEqual([true, false]);
    expect(message()).toContain('1 employee is already in Senior Management. Untick them here');
    await press(box);
    await settle();
    expect(lastRead().selection.ops).toEqual([{ kind: 'remove', employmentIds: ['e1'] }]);
  });

  it('switching starts from everyone in the group, keeps the ticks, and finds the group again as it was', async () => {
    await open({ criteria: { gradeIds: ['g1'], minYearsOfService: 2 } });
    await press(mode(words.panel.byName));
    await settle();
    const start = { kind: 'addFiltered', filter: { criteria: { gradeIds: ['g1'], minYearsOfService: 2 } } };
    expect(lastRead()).toMatchObject({ selection: { mode: 'named', ops: [start] }, filter: { search: '', criteria: { gradeIds: ['g1'] } }, view: 'matching' });
    await filterBy('Job Grade', 'G3');
    await press(screen.getByRole('checkbox', { name: 'Include Fictional Person 1' }));
    await press(mode(words.panel.byGroup));
    await settle();
    expect(lastRead().selection).toEqual({ mode: 'criteria', criteria: { gradeIds: ['g1'], minYearsOfService: 2 }, everyone: false });
    await press(mode(words.panel.byName));
    await settle();
    expect(lastRead().selection.ops).toEqual([start, { kind: 'remove', employmentIds: ['e1'] }]);
  });

  it('from a group with nothing chosen, nobody is ticked', async () => {
    await open({ mode: null, criteria: null });
    await press(mode(words.panel.byName));
    answer({ chosen: 0 });
    await settle();
    expect([lastRead().selection, off()]).toEqual([{ mode: 'named', ops: [] }, words.panel.off.noName]);
  });
});

describe('saving', () => {
  const MOVES: Partial<EntitlementSelectionCheck> = {
    chosen: 40, joining: 4, leaving: { employees: 15, to: [{ table: null, employees: 15 }] }, withoutTable: { before: 9, after: 20, joining: 15, leaving: 4 },
    tables: [{ ...OFFICE, before: 51, after: 40, joining: 4, leaving: 15 }, { ...SENIOR, before: 5, after: 5, joining: 0, leaving: 0 }],
  };
  const cells = () => within(screen.getByTestId('entitlement-selection-confirm-step')).getAllByRole('row').map((r) => [...r.children].map((c) => c.textContent));

  it('somebody joins or leaves: every table today and after, who has no table, and only then the save', async () => {
    answer(MOVES);
    await open();
    await press(saveButton());
    expect(actions.saveEntitlementSelectionAction).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Save this selection for Office Staff?');
    expect(dialog.textContent).toContain('Everyone whose Job Grade is G3 or G4.');
    expect(cells()).toEqual([
      ['Entitlement table', 'Today', 'After saving', 'What changes'],
      ['Office Staff', '51', '40', '4 join, 15 leave'],
      ['Senior Management', '5', '5', 'No change'],
      ['No table', '9', '20', '15 more, 4 fewer'],
    ]);
    expect(text('entitlement-selection-losing')).toContain('15 employees will have no entitlement table');
    expect(dialog.textContent).toContain('Starts 26-Dec-2026. Leave balances are worked out again after saving.');
    // The second half of a double click answers nothing.
    await press(screen.getByTestId('entitlement-selection-confirm'), { detail: 2 });
    expect(actions.saveEntitlementSelectionAction).not.toHaveBeenCalled();

    await press(screen.getByRole('button', { name: 'See the 15 names' }));
    await settle();
    expect(lastRead()).toMatchObject({ view: 'losing' });
    expect(heading()).toContain(words.panel.losing);

    await press(saveButton());
    await press(screen.getByRole('button', { name: words.panel.confirm.back }));
    expect(screen.getByTestId('entitlement-selection-panel')).toBeTruthy();
    await press(saveButton());
    await press(screen.getByTestId('entitlement-selection-confirm'), { detail: 1 });
    expect(saves()).toEqual([{ templateLineageId: OFFICE.lineageId, mode: 'criteria', criteria: { gradeIds: ['g1', 'g2'] }, everyone: false, basis: 'basis-1' }]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('nobody joins or leaves: it saves at once', async () => {
    await open();
    await press(saveButton());
    expect(saves()).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the tables changed meanwhile: nothing is lost, the figures are read again, and the next save goes on the new basis', async () => {
    await open();
    await filterBy('Job Grade', 'G5');
    await settle();
    actions.saveEntitlementSelectionAction.mockResolvedValueOnce({ ok: false, error: 'The tables were changed.', stale: true });
    answer({ basis: 'basis-2', chosen: 13 });
    const before = reads().length;
    await press(saveButton());
    expect(message()).toBe('Not saved. The tables were changed.');
    expect(off()).toBe('Not saved.');
    expect(reads()).toHaveLength(before + 1);
    expect(sentence()).toContain('G3, G4 or G5');
    expect(figure('chosen').textContent).toBe('13Chosen');
    await press(saveButton());
    expect(saves().map((s) => s.basis)).toEqual(['basis-1', 'basis-2']);
  });

  it('two tables after all: the refusal is said and the employees are listed', async () => {
    await open();
    actions.saveEntitlementSelectionAction.mockResolvedValueOnce({ ok: false, error: '1 employee is already in Senior Management.', conflicts: [{ employmentId: 'e1', name: 'x', employeeCode: null, leaveTypeId: 'l', tables: [] }], conflictCount: 1 });
    await press(saveButton());
    await settle();
    expect(message()).toBe('Not saved. 1 employee is already in Senior Management.');
    expect(lastRead()).toMatchObject({ view: 'inOther' });
    // The next change answers the refusal.
    await filterBy('Job Grade', 'G5');
    expect(message()).toBe('');
  });

  it('0daeb440: the leave settings stayed in use: what is going on, that the choice is still here, and what to do', async () => {
    await open();
    await filterBy('Job Grade', 'G5');
    await settle();
    const sayings = [
      [{ work: 'recalculating', done: 612, total: 1046 }, 'Leave balances are being worked out from an earlier change (612 of 1,046 employees done).'],
      [{ work: 'recalculating', done: 0, total: 0 }, 'Leave balances are being worked out from an earlier change.'],
      [{ work: 'adding', done: 3, total: 40 }, 'Leave days are being added by a run you started (3 of 40 employees done).'],
      [{ work: 'adding', done: 0, total: 0 }, 'Leave days are being added by a run you started.'],
      [{ work: 'automatic' }, 'The Automatic Entitlement Scheduler is running right now.'],
      [{ work: 'other' }, 'Other leave work is using these settings right now.'],
    ] as const;
    answer({ chosen: 64 });
    for (const [busy, saying] of sayings) {
      actions.saveEntitlementSelectionAction.mockResolvedValueOnce({ ok: false, error: 'The same for a page.', busy });
      await press(saveButton());
      await settle();
      const chosen = busy === sayings[0][0] ? 12 : 64;
      expect(message()).toBe(`Not saved yet. ${saying} Your ${chosen} employees are still chosen here. Press Save Selection again in about a minute.`);
      expect(screen.getByRole('alert').querySelector('b')?.textContent).toBe('Not saved yet.');
      expect(sentence(), 'the choice stands').toContain('G3, G4 or G5');
      expect([off(), saveButton().disabled], 'said beside the button too').toEqual(['Not saved yet.', false]);
    }
    // The same choice again: it is saved now.
    await press(saveButton());
    expect(new Set(saves().map((s) => JSON.stringify(s.criteria))).size).toBe(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('0daeb440: while it saves nothing can be changed, and the buttons say so', async () => {
    await open();
    const area = () => screen.getByTestId('entitlement-selection-panel');
    expect(area().hasAttribute('inert')).toBe(false);
    let answered!: (value: unknown) => void;
    actions.saveEntitlementSelectionAction.mockImplementationOnce(() => new Promise((resolve) => { answered = resolve; }));
    await press(saveButton());
    expect(area().hasAttribute('inert')).toBe(true);
    const cancel = saveButton().previousElementSibling as HTMLButtonElement;
    expect([cancel.disabled, saveButton().disabled, saveButton().textContent]).toEqual([true, true, expect.stringContaining('Saving')]);
    await act(async () => { answered({ ok: false, error: 'x', busy: { work: 'other' } }); });
    await settle();
    expect([area().hasAttribute('inert'), cancel.disabled, saveButton().disabled]).toEqual([false, false, false]);
  });

  it('0daeb440: nor on the step that says who moves', async () => {
    answer({ joining: 4, leaving: { employees: 15, to: [{ table: null, employees: 15 }] }, withoutTable: { before: 9, after: 20, joining: 15, leaving: 4 }, tables: [{ ...OFFICE, before: 51, after: 40, joining: 4, leaving: 15 }] });
    await open();
    await press(saveButton());
    let answered!: (value: unknown) => void;
    actions.saveEntitlementSelectionAction.mockImplementationOnce(() => new Promise((resolve) => { answered = resolve; }));
    await press(screen.getByTestId('entitlement-selection-confirm'));
    expect(screen.getByTestId('entitlement-selection-confirm-step').hasAttribute('inert')).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: words.panel.confirm.back }).disabled).toBe(true);
    await act(async () => { answered({ ok: false, error: 'x', busy: { work: 'other' } }); });
    await settle();
    expect(message()).toBe('Not saved yet. Other leave work is using these settings right now. Your 12 employees are still chosen here. Press Save Selection again in about a minute.');
  });

  it('0daeb440: after a save the page says how many employees are in the table; opening the panel takes it away', async () => {
    const box = () => screen.queryByTestId(`selection-saved-${OFFICE.lineageId}`);
    await open();
    expect(box()).toBeNull();
    await press(saveButton());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect([...box()!.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['Saved. 64 employees are in Office Staff.', 'Leave balances are being worked out again. You can leave this page.']);
    expect(box()!.getAttribute('role')).toBe('status');
    await press(screen.getByRole('button', { name: words.selectButton }));
    await settle();
    expect(box()).toBeNull();
    // A table that starts later; one employee; the recalculation could not be started.
    actions.saveEntitlementSelectionAction.mockResolvedValueOnce({ ok: true, value: { ...SAVED, employees: 1, startsOn: '2027-04-01', recalculating: false } });
    await press(saveButton());
    expect(box()!.textContent).toBe('Saved. From 01-Apr-2027, 1 employee is in Office Staff.');
    // Not counted by the save (a group on the default table): the figure of the panel.
    await press(screen.getByRole('button', { name: words.selectButton }));
    await settle();
    actions.saveEntitlementSelectionAction.mockResolvedValueOnce({ ok: true, value: { ...SAVED, employees: null } });
    await press(saveButton());
    expect(box()!.textContent).toContain('Saved. 12 employees are in Office Staff.');
  });

  it('a read that fails says so with Try again; Save is off and the choice stands', async () => {
    await open();
    actions.searchEntitlementSelectionAction.mockResolvedValue({ ok: false, error: 'Fictional failure.' });
    await filterBy('Job Grade', 'G5');
    await settle();
    expect([message(), off(), saveButton().disabled]).toEqual(['Fictional failure. Try again', words.panel.off.failed, true]);
    actions.searchEntitlementSelectionAction.mockRejectedValueOnce(new Error('network'));
    await press(screen.getByRole('button', { name: words.panel.tryAgain }));
    expect(message()).toBe(`${words.panel.readFailed} Try again`);
    answer();
    await press(screen.getByRole('button', { name: words.panel.tryAgain }));
    expect([message(), off(), saveButton().disabled]).toEqual(['', '', false]);
    expect(lastRead().selection.criteria).toEqual({ gradeIds: ['g1', 'g2', 'g3'] });
  });

  it('Save waits for the answer to the choice on screen; an answer to an earlier choice is dropped', async () => {
    await open();
    const waiting: ((v: unknown) => void)[] = [];
    actions.searchEntitlementSelectionAction.mockImplementation(() => new Promise((resolve) => { waiting.push(resolve); }));
    await filterBy('Job Grade', 'G5');
    expect([off(), saveButton().disabled]).toEqual([words.panel.off.checking, true]);
    await settle();
    await filterBy('Employment Type', 'Full-time');
    await act(async () => { waiting[0](page({ check: check({ chosen: 99 }) })); });
    expect(figure('chosen').textContent, 'the last value stands').toBe('12Chosen');
    await settle();
    expect(waiting).toHaveLength(2);
    await act(async () => { waiting[1](page({ check: check({ chosen: 7 }) })); });
    expect([figure('chosen').textContent, saveButton().disabled]).toEqual(['7Chosen', false]);
  });
});

describe('copy from another table', () => {
  const source = (over: Partial<SelectionSource>): SelectionSource => ({ lineageId: SENIOR.lineageId, name: 'Fictional Seniors', leaveType: 'Fictional Medical Leave', sameLeaveType: false, mode: 'criteria', criteria: null, employees: null, outsideScope: false, takesOut: false, ...over });

  it('is read when it is opened and not before; a group fills the filters and the limits, and nothing is saved', async () => {
    actions.listEntitlementSelectionSourcesAction.mockResolvedValue({ ok: true, value: [source({ criteria: { departmentIds: ['d1'], minYearsOfService: 5 } as never }), source({ lineageId: 'x', name: 'Named', mode: 'named', employees: 4 })] });
    await open();
    expect(actions.listEntitlementSelectionSourcesAction).not.toHaveBeenCalled();
    await press(screen.getByTestId('entitlement-selection-copy'));
    expect(screen.getByRole('button', { name: /^Fictional Medical Leave: Named/ }).textContent).toContain('By name, 4 employees');
    await press(screen.getByRole('button', { name: /^Fictional Medical Leave: Fictional Seniors/ }));
    await settle();
    expect(lastRead().selection).toEqual({ mode: 'criteria', criteria: { departmentIds: ['d1'], minYearsOfService: 5 }, everyone: false });
    expect(screen.getByRole('button', { name: 'Department' }), 'More filters opened for it').toBeTruthy();
    expect(text('entitlement-selection-kept')).toContain('Years of service at least: 5');
    expect(actions.saveEntitlementSelectionAction).not.toHaveBeenCalled();
  });

  it('names are copied by the server, never listed here; a table with people elsewhere is refused', async () => {
    actions.listEntitlementSelectionSourcesAction.mockResolvedValue({ ok: true, value: [source({ mode: 'named', employees: 4 }), source({ lineageId: 'y', name: 'Elsewhere', mode: 'named', employees: 1, outsideScope: true })] });
    await open();
    await press(screen.getByTestId('entitlement-selection-copy'));
    const before = reads().length;
    await press(screen.getByRole('button', { name: /Elsewhere/ }));
    await settle();
    expect(screen.getByRole('alert').textContent).toBe(words.errorOutOfScope);
    expect(reads()).toHaveLength(before);
    await press(screen.getByRole('button', { name: /Fictional Seniors/ }));
    await settle();
    expect(lastRead()).toMatchObject({ selection: { mode: 'named', ops: [{ kind: 'clear' }, { kind: 'addFromTable', templateLineageId: SENIOR.lineageId }] }, view: 'chosen' });
    expect(mode(words.panel.byName).checked).toBe(true);
  });
});

describe('opening and closing', () => {
  it('closing with changes asks first; without changes it does not', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await open();
    await press(screen.getByRole('button', { name: words.cancel }));
    expect(ask).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    await press(screen.getByRole('button', { name: words.selectButton }));
    await settle();
    await filterBy('Job Grade', 'G5');
    for (const leave of [screen.getByRole('button', { name: words.cancel }), screen.getByRole('button', { name: 'Close' })]) await press(leave);
    expect(ask.mock.calls).toEqual([[words.panel.discard], [words.panel.discard]]);
    expect(screen.getByRole('dialog')).toBeTruthy();
    // Back to what is saved: nothing to lose.
    await filterBy('Job Grade', 'G5');
    await press(screen.getByRole('button', { name: words.cancel }));
    expect(ask).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the address of a table opens its panel; closing leaves the page there', async () => {
    window.history.replaceState(null, '', `/admin/leave-config/entitlement-tables?leaveType=x#select-${OFFICE.lineageId}`);
    render(tree());
    await settle();
    expect(screen.getByRole('dialog')).toBeTruthy();
    await press(screen.getByRole('button', { name: words.cancel }));
    expect(window.location.hash).toBe('');
  });

  it('a stopped table says so, and neither its button nor its address opens the panel', async () => {
    window.history.replaceState(null, '', `/admin/leave-config/entitlement-tables?leaveType=x#select-${OFFICE.lineageId}`);
    render(tree({ stopped: true }));
    await settle();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: words.selectButton }).disabled).toBe(true);
    expect(screen.getByText(words.panel.stopped)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('an older table with several selections says what the save does with them', async () => {
    await open({ legacyRuleCount: 3 });
    expect(screen.getByText('This table has 3 separate selections. Saving keeps this one and stops the others today.')).toBeTruthy();
  });
});
