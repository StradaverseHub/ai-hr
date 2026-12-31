/**
 * Board bf9cab9e, stage 1 — DIRECT SUPERIOR WITH A LEVEL, AND EMPLOYEES FOUND BY THE SERVER, rendered and used.
 *
 * What a server render cannot show: choosing a superior level, the same level twice being greyed, a saved Manager's Manager
 * opening as Second-Level Direct Superior and saving the same bytes, ticks that survive a new search and a new page, somebody
 * already in another source, several CC people at once, and Enter never saving the page from a search. Text comes from the
 * shipping catalogue; the sentences the approved mock-up fixed are written out here. All names are invented.
 */
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

import { SUPERIOR_LEVEL_KINDS, sanitizeApprovalLevels } from '../lib/leave-approval-kinds';
import { draftsFromLevels, levelsFromDrafts, nextSuperiorKind, usedSuperiorKinds } from '../app/admin/leave-config/approval-chains/level-draft';
import type { EmployeePick } from '../packs/leave/service';
import {
  ALICE, LA, P, fill, kindLabels, mountTemplateForm, postedLevels, section, superiorLevels, tickEmployee,
} from './helpers/leave-approval-template-form';

afterEach(() => cleanup());

const L = P.level, PEOPLE = kindLabels.specific_employee, HR = kindLabels.hr_admin;
const button = (name: string) => screen.getByRole('button', { name });
const card = (position: number, total: number, source: string) => within(screen.getByRole('listitem', { name: fill(L.sourceName, { position, total, source }) }));
const open = (position: number, source: string) => userEvent.click(button(fill(L.editSource, { position, source })));
const levelSelect = () => screen.getByRole('combobox', { name: 'Superior level' }) as HTMLSelectElement;
const typeSelect = () => screen.getByRole('combobox', { name: 'Approver source' }) as HTMLSelectElement;
const options = (select: HTMLSelectElement, only: (o: HTMLOptionElement) => boolean = () => true) => [...select.options].filter(only).map((o) => o.textContent);
const save = () => userEvent.click(button(P.form.saveButton));
/** A stored workflow, opened: it may keep a source that is no longer offered. */
const mount = (stored: unknown[], more: Parameters<typeof mountTemplateForm>[0] = {}) =>
  mountTemplateForm({ templateId: 'tpl-1', ...more, initial: { name: 'Fictional template', levels: sanitizeApprovalLevels(stored), ...more.initial } });
const id = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, '0')}`;
/** Forty-five people, so three pages. */
const MANY: EmployeePick[] = Array.from({ length: 45 }, (_, i) => ({ id: id(i + 1), name: `Fictional Person ${String(i + 1).padStart(2, '0')}`, employeeCode: `F-${String(i + 1).padStart(3, '0')}`, position: 'Fictional Clerk' }));
const nameOf = (n: number) => `${MANY[n - 1].name} (${MANY[n - 1].employeeCode})`;

describe('bf9cab9e — Direct Superior with a level', () => {
  it('one source type offers the first to the fifth level, and the chosen one is said on the card and posted', async () => {
    const { save: action, errors } = mount(['direct_manager']);
    const first = card(1, 1, superiorLevels.direct_manager);
    expect(first.getByText('Direct Superior')).toBeTruthy();
    expect(first.getByText('First-Level Direct Superior')).toBeTruthy();
    await open(1, superiorLevels.direct_manager);
    expect(options(typeSelect()), 'Direct Superior stands once in the list, for all five').toEqual(['Direct Superior', 'Selected Employees']);
    expect(options(levelSelect())).toEqual([
      'First-Level Direct Superior', 'Second-Level Direct Superior', 'Third-Level Direct Superior', 'Fourth-Level Direct Superior', 'Fifth-Level Direct Superior',
    ]);
    expect(levelSelect()).toHaveAccessibleDescription(
      "First level is the person the employee reports to. Second level is that person's superior, and so on up to the fifth.");
    await userEvent.selectOptions(levelSelect(), 'Third-Level Direct Superior');
    expect(card(1, 1, superiorLevels.third_level_manager).getAllByText('Third-Level Direct Superior').length).toBeGreaterThan(0);
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(postedLevels(action)).toEqual([{ kind: 'third_level_manager', employmentId: null, alternates: [] }]);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('a saved Manager’s Manager opens as Second-Level Direct Superior, and an untouched save posts the same bytes', async () => {
    const stored = ['manager_manager', { kind: 'direct_manager', alternates: ['fifth_level_manager', 'department_head'] }];
    const { save: action } = mount(stored);
    expect(card(1, 1, 'Second-Level Direct Superior').getByText('Direct Superior')).toBeTruthy();
    expect(screen.queryByText(/Manager's Manager/)).toBeNull();
    expect(screen.queryByText(P.form.unsaved)).toBeNull();
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(postedLevels(action))).toBe(JSON.stringify(sanitizeApprovalLevels(stored)));
  });

  it('a level holds several superior levels, each once: a used one is greyed, and a new source takes the first free one', async () => {
    const { save: action } = mount([{ kind: 'direct_manager', alternates: ['third_level_manager', 'hr_admin'] }]);
    await open(2, superiorLevels.third_level_manager);
    expect(options(levelSelect(), (o) => o.disabled)).toEqual(['First-Level Direct Superior']);
    await open(3, HR);
    await userEvent.selectOptions(typeSelect(), 'Direct Superior');
    expect(levelSelect().value).toBe('manager_manager');
    expect(options(levelSelect(), (o) => o.disabled)).toEqual(['First-Level Direct Superior', 'Third-Level Direct Superior']);
    expect(document.activeElement, 'the list keeps the focus').toBe(typeSelect());
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect((postedLevels(action) as { kind: string; alternates: { kind: string }[] }[]).map((l) => [l.kind, ...l.alternates.map((a) => a.kind)]))
      .toEqual([['direct_manager', 'third_level_manager', 'manager_manager']]);
  });

  it('with all five used, Direct Superior is greyed for another source', async () => {
    const [first, ...others] = SUPERIOR_LEVEL_KINDS;
    mount([{ kind: first, alternates: [...others, 'hr_admin'] }]);
    await open(6, HR);
    expect(options(typeSelect(), (o) => o.disabled)).toEqual(['Direct Superior']);
    const [draft] = draftsFromLevels(sanitizeApprovalLevels([{ kind: first, alternates: [...others, 'hr_admin'] }]));
    expect(nextSuperiorKind(draft)).toBeNull();
    expect([...usedSuperiorKinds(draft)]).toEqual([...SUPERIOR_LEVEL_KINDS]);
    expect(nextSuperiorKind(draft, draft.sources[2].id), 'its own level stays free to it').toBe('third_level_manager');
    expect(levelsFromDrafts([draft])).toEqual(sanitizeApprovalLevels([{ kind: first, alternates: [...others, 'hr_admin'] }]));
  });
});

describe('bf9cab9e — employees are found by the server, a page at a time', () => {
  it('nobody is asked for until a list is on the screen; then a page of 20, and the ticks stay through pages and searches', async () => {
    const { save: action, search } = mount([{ kind: 'specific_employee', employmentId: id(3) }], { employees: MANY });
    expect(search).not.toHaveBeenCalled();
    expect(card(1, 1, PEOPLE).getByText('1 employee selected: Fictional Person 03')).toBeTruthy();
    await userEvent.click(button(fill(L.reviewEmployees, { position: 1, source: PEOPLE })));
    const table = within(screen.getByRole('group', { name: 'Choose employees' }));
    expect(((await table.findByRole('checkbox', { name: nameOf(3) })) as HTMLInputElement).checked).toBe(true);
    expect(table.getAllByRole('checkbox')).toHaveLength(20);
    expect(table.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Select', 'Name', 'Employee ID', 'Position']);
    expect(table.getByText('1 to 20 of 45')).toBeTruthy();
    await userEvent.click(table.getByRole('button', { name: 'Next' }));
    await userEvent.click(await table.findByRole('checkbox', { name: nameOf(21) }));
    await tickEmployee(card(1, 1, PEOPLE), 'F-044', 'Fictional Person 44');
    expect(search.mock.calls.every(([input]) => input.left === true)).toBe(true);
    expect(search.mock.calls.at(-1)![0]).toMatchObject({ search: 'F-044', after: null });
    expect(card(1, 1, PEOPLE).getAllByText('3 employees selected'), 'under the title and under the list').toHaveLength(2);
    // Unticking and the chip's own button both take somebody out.
    await userEvent.click(button(fill(P.people.remove, { name: nameOf(3) })));
    expect(card(1, 1, PEOPLE).getAllByText('2 employees selected'), 'under the title and under the list').toHaveLength(2);
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(postedLevels(action)).toEqual(sanitizeApprovalLevels([{ kind: 'specific_employee', employmentId: id(21), alternates: [{ kind: 'specific_employee', employmentId: id(44) }] }]));
  });

  it('somebody in another source of the level stays in the list, greyed, with the reason', async () => {
    mount([{ kind: 'specific_employee', employmentId: ALICE, source: 1, alternates: [{ kind: 'hr_admin', source: 2 }], sequentialSources: true }]);
    await open(2, HR);
    await userEvent.selectOptions(typeSelect(), 'Selected Employees');
    const alice = (await screen.findByRole('checkbox', { name: 'Alice Fictional (E-001)' })) as HTMLInputElement;
    expect([alice.checked, alice.disabled]).toEqual([false, true]);
    expect(alice).toHaveAccessibleDescription('Already in source 1');
    expect((screen.getByRole('checkbox', { name: 'Bala Invented (E-002)' }) as HTMLInputElement).disabled).toBe(false);
  });

  it('nobody found is said in words, a failure can be tried again, and Enter in the search never saves the page', async () => {
    const { save: action, search } = mount([{ kind: 'specific_employee', employmentId: ALICE }]);
    await open(1, PEOPLE);
    await screen.findByRole('checkbox', { name: 'Alice Fictional (E-001)' });
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search employees' }), 'zzz{Enter}');
    expect(await screen.findByText('No employee matches “zzz”.')).toBeTruthy();
    expect(action).not.toHaveBeenCalled();
    search.mockResolvedValueOnce({ ok: false, error: 'Fictional refusal.' });
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Search employees' }));
    expect(await screen.findByText('Fictional refusal.')).toBeTruthy();
    await userEvent.click(button('Try again'));
    const alice = await screen.findByRole('checkbox', { name: 'Alice Fictional (E-001)' });
    alice.focus();
    await userEvent.keyboard('{Enter}');
    expect(action, 'Enter on a tick box').not.toHaveBeenCalled();
  });

  it('several CC people are ticked and added at once; one already copied is greyed', async () => {
    const { save: action } = mount(['hr_admin'], { employees: MANY, initial: { cc: [{ kind: 'direct_manager' }, { kind: 'specific_employee', employmentId: id(2) }] } });
    const cc = section(P.form.cc);
    await userEvent.click(cc.getByRole('button', { name: P.cc.add }));
    expect((cc.getByRole('button', { name: P.cc.confirmAdd }) as HTMLButtonElement).disabled).toBe(true);
    const second = (await cc.findByRole('checkbox', { name: nameOf(2) })) as HTMLInputElement;
    expect(second.disabled).toBe(true);
    expect(second).toHaveAccessibleDescription(P.cc.already);
    await userEvent.click(cc.getByRole('checkbox', { name: nameOf(5) }));
    await userEvent.click(cc.getByRole('checkbox', { name: nameOf(7) }));
    await userEvent.click(cc.getByRole('button', { name: P.cc.confirmAdd }));
    expect(document.querySelector('[data-announcement="approval-cc"]')).toHaveTextContent('2 CC recipients added');
    expect(document.activeElement).toBe(screen.getByRole('listitem', { name: fill(P.cc.recipientName, { position: 3, total: 4, source: nameOf(5) }) }));
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(action.mock.calls[0][0].get('cc')))).toEqual([
      { kind: 'direct_manager' }, ...[2, 5, 7].map((n) => ({ kind: 'specific_employee', employmentId: id(n) })),
    ]);
  });

  it('a template can copy 20 at most: the rest are greyed once the ticks reach it', async () => {
    const cc = Array.from({ length: 18 }, (_, i) => ({ kind: 'specific_employee' as const, employmentId: id(i + 1) }));
    mount(['hr_admin'], { employees: MANY, initial: { cc } });
    const area = section(P.form.cc);
    await userEvent.click(area.getByRole('button', { name: P.cc.add }));
    await userEvent.selectOptions(area.getByRole('combobox', { name: P.cc.type }), P.cc.employees);
    await tickEmployee(area, 'F-03', nameOf(30).slice(0, 19));
    await userEvent.click(area.getByRole('checkbox', { name: nameOf(31) }));
    expect((area.getByRole('checkbox', { name: nameOf(32) }) as HTMLInputElement).disabled).toBe(true);
    expect((area.getByRole('checkbox', { name: nameOf(31) }) as HTMLInputElement).disabled, 'a ticked one can be unticked').toBe(false);
  });
});

describe('bf9cab9e — the Preview’s employee box', () => {
  const box = () => section(P.form.preview).getByRole('combobox', { name: LA.previewSearchAria }) as HTMLInputElement;
  it('is used by keyboard: arrows and Enter choose from the answer to what was typed, and Enter never saves the page', async () => {
    const { save: action, preview } = mount(['third_level_manager'], { employees: MANY });
    box().focus();
    await userEvent.keyboard('F-02');
    // Enter before the answer is here asks for it; it does not take a row of the question before.
    await userEvent.keyboard('{Enter}');
    expect(box().value).toBe('F-02');
    await waitFor(() => expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(10));
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(box().value).toBe('F-021 · Fictional Person 21');
    await userEvent.keyboard('{Enter}');
    expect(action).not.toHaveBeenCalled();
    await userEvent.click(button(P.preview.run));
    await waitFor(() => expect(preview).toHaveBeenCalledTimes(1));
    expect(preview.mock.calls[0][0]).toMatchObject({ employmentId: id(21), levels: [{ kind: 'third_level_manager' }] });
  });

  it('only ever shows who will be used: leaving without a choice empties it, Escape closes it, Clear starts over', async () => {
    mount(['hr_admin']);
    await userEvent.type(box(), 'Ali');
    await screen.findByRole('option', { name: /Alice/ });
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await userEvent.click(screen.getByRole('textbox', { name: P.form.name }));
    expect(box().value).toBe('');
    expect((button(P.preview.run) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(box(), 'Bal');
    await userEvent.click(await screen.findByRole('option', { name: /Bala/ }));
    expect((button(P.preview.run) as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(button(LA.previewSearchClear));
    expect([box().value, (button(P.preview.run) as HTMLButtonElement).disabled]).toEqual(['', true]);
  });

  it('a superior level nobody holds is named', async () => {
    const reason = 'Skipped — no Fourth-Level Direct Superior is recorded for this employee.';
    const nobody = { kind: 'fourth_level_manager' as const, person: null, droppedBecause: 'no_fourth_level_manager' as const };
    mount(['fourth_level_manager'], { preview: async () => ({ ok: true, preview: { cc: [], ccWithoutSuperior: false, multiStep: true, levels: [{
      kind: 'fourth_level_manager', employmentId: null, alternates: [], fixedApproverEnded: false, kept: false, droppedBecause: 'no_fourth_level_manager',
      approvers: [nobody], mode: 'any_one', sequential: false, sources: [[nobody]], steps: 0 }] } }) });
    await userEvent.type(box(), 'Bal');
    await userEvent.click(await screen.findByRole('option', { name: /Bala/ }));
    await userEvent.click(button(P.preview.run));
    const row = await section(P.form.preview).findByRole('cell', { name: reason });
    expect(within(row.closest('tr')!).getByRole('cell', { name: 'Fourth-Level Direct Superior' })).toBeTruthy();
  });
});
