/**
 * Board fda51b37 — THE LEVEL CARDS, THE CC CARDS AND THE PREVIEW, rendered and used.
 *
 * What a server render cannot show: when the Sequential Approval tick box can be used, what each
 * combination posts, moving levels, sources and CC recipients with the keyboard, where the focus goes and what the live
 * region says after each change, and the warnings Preview puts beside a level. Text comes from the shipping catalogue;
 * the sentences the approved plan fixed word for word are written out here. All names are invented.
 */
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

import type { ApprovalPreviewApprover, ApprovalTemplatePreview } from '../core/leave';
import { sanitizeApprovalLevels } from '../lib/leave-approval-kinds';
import {
  ALICE, BALA, LA, P, fill, kindLabels, mountTemplateForm, pickEmployee, postedLevels, section, superiorLevels, tickEmployee,
} from './helpers/leave-approval-template-form';

afterEach(() => cleanup());

const L = P.level;
// A Direct Superior card is named by its level; the Preview, one line for each source, says Direct Superior.
const FIRST = superiorLevels.direct_manager, SECOND = superiorLevels.manager_manager, SUPERIOR = kindLabels.direct_manager, HR = kindLabels.hr_admin, PEOPLE = kindLabels.specific_employee;
const person = (employmentId: string, source?: number) => ({ kind: 'specific_employee', employmentId, ...(source ? { source } : {}) });
/** A stored workflow, opened: it may keep a source that is no longer offered (bf9cab9e). */
const mountLevels = (stored: unknown[], more: Parameters<typeof mountTemplateForm>[0] = {}) =>
  mountTemplateForm({ templateId: 'tpl-1', ...more, initial: { name: 'Fictional template', levels: sanitizeApprovalLevels(stored), ...more.initial } });
const level = (n: number) => within(screen.getByRole('region', { name: `Approval Level ${n}` }));
const button = (name: string) => screen.getByRole('button', { name });
const sourcesOf = (n: number) => within(screen.getByRole('list', { name: fill(L.sourcesOf, { level: n }) })).getAllByRole('listitem').map((li) => li.getAttribute('aria-label'));
const sourceNames = (...kinds: string[]) => kinds.map((source, i) => fill(L.sourceName, { position: i + 1, total: kinds.length, source }));
/** The level says it needs attention. The words keep their place when it does not, unseen and unread. */
const flagged = (n: number) => level(n).getByText(L.needsAttention).closest('[aria-hidden]') === null;
const said = () => document.querySelector('[data-announcement="approval-levels"]')!;
const save = () => userEvent.click(button(P.form.saveButton));
const saveButton = () => button(P.form.saveButton) as HTMLButtonElement;
const press = async (name: string, key = '{Enter}') => { button(name).focus(); await userEvent.keyboard(key); };

describe('fda51b37 — approval mode and Sequential Approval', () => {
  it('the tick box is greyed with one source and says why, offered with two, and greyed again without changing the mode', async () => {
    const { errors } = mountLevels(['direct_manager']);
    const box = level(1).getByRole('checkbox', { name: 'Sequential Approval' }) as HTMLInputElement;
    expect([box.checked, box.disabled]).toEqual([false, true]);
    expect(box).toHaveAccessibleDescription('Process approver sources one by one, in the order shown. Add a second approver source to set an order.');
    await userEvent.click(button(fill(L.addSourceTo, { level: 1 })));
    expect([box.checked, box.disabled]).toEqual([false, false]);
    expect(box).toHaveAccessibleDescription('Process approver sources one by one, in the order shown.');
    await userEvent.click(box);
    expect(box.checked).toBe(true);
    await userEvent.click(button(fill(L.removeSource, { position: 2, source: SECOND })));
    expect(box.isConnected, 'the box keeps its place').toBe(true);
    expect([box.checked, box.disabled]).toEqual([false, true]);
    expect((level(1).getByRole('radio', { name: 'Any One Approver' }) as HTMLInputElement).checked).toBe(true);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('Everyone Needs to Approve leaves the box to HR: not ticked asks everyone at once, ticked one after another, and the mode never changes it', async () => {
    const { save: action } = mountLevels([{ kind: 'direct_manager', alternates: ['manager_manager'] }]);
    const box = () => level(1).getByRole('checkbox', { name: 'Sequential Approval' }) as HTMLInputElement;
    const everyone = { kind: 'direct_manager', employmentId: null, source: 1, alternates: [{ kind: 'manager_manager', employmentId: null, source: 2 }], sequentialSources: true, mode: 'all_required' };
    await userEvent.click(level(1).getByRole('radio', { name: 'Everyone Needs to Approve' }));
    expect([box().checked, box().disabled]).toEqual([false, false]);
    expect(box()).toHaveAccessibleDescription('Process approver sources one by one, in the order shown.');
    expect(level(1).getByText('Everyone Needs to Approve · 2 sources')).toBeTruthy();
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(postedLevels(action)).toEqual([{ ...everyone, askTogether: true }]);
    cleanup();
    const { save: ticked } = mountLevels([{ kind: 'direct_manager', alternates: ['manager_manager'] }]);
    await userEvent.click(level(1).getByRole('radio', { name: 'Everyone Needs to Approve' }));
    await userEvent.click(box());
    expect([box().checked, box().disabled]).toEqual([true, false]);
    expect(level(1).getByText('Everyone Needs to Approve · in order · 2 sources')).toBeTruthy();
    await userEvent.click(level(1).getByRole('radio', { name: 'Any One Approver' }));
    expect(box().checked, 'the mode does not untick it').toBe(true);
    await userEvent.click(level(1).getByRole('radio', { name: 'Everyone Needs to Approve' }));
    await save();
    await waitFor(() => expect(ticked).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(postedLevels(ticked)), 'exactly what was stored before the box could be unticked').toBe(JSON.stringify(sanitizeApprovalLevels([everyone])));
  });

  it('each level has a mode of its own', async () => {
    const { save: action } = mountLevels([{ kind: 'direct_manager', alternates: ['hr_admin'] }, { kind: 'department_head', alternates: ['payroll'] }]);
    await userEvent.click(level(2).getByRole('checkbox', { name: 'Sequential Approval' }));
    expect((level(1).getByRole('checkbox', { name: 'Sequential Approval' }) as HTMLInputElement).checked).toBe(false);
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const [first, second] = postedLevels(action) as Record<string, unknown>[];
    expect(first).toEqual({ kind: 'direct_manager', employmentId: null, alternates: [{ kind: 'hr_admin', employmentId: null }] });
    expect(second).toMatchObject({ sequentialSources: true });
    expect(second).not.toHaveProperty('mode');
  });

  it('the mode is a labelled group of radios with a described choice each, and the old template-wide choice is gone', () => {
    mountLevels(['direct_manager']);
    const group = within(level(1).getByRole('group', { name: 'Approval Mode' }));
    expect(group.getByRole('radio', { name: 'Any One Approver' })).toHaveAccessibleDescription('Any one configured approver can approve.');
    expect(group.getByRole('radio', { name: 'Everyone Needs to Approve' })).toHaveAccessibleDescription('Every listed person must approve.');
    expect(screen.queryByText(LA.modeSequential)).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
  });
});

describe('fda51b37 — sources, by keyboard', () => {
  it('Add opens a new numbered card and focuses it; Remove focuses the next card, then the Add button', async () => {
    mountLevels(['direct_manager']);
    await press(fill(L.addSourceTo, { level: 1 }));
    expect(sourcesOf(1)).toEqual(sourceNames(FIRST, SECOND));
    expect(document.activeElement).toBe(screen.getByRole('listitem', { name: sourceNames(FIRST, SECOND)[1] }));
    expect(said()).toHaveTextContent('Source 2 added');
    await press(fill(L.removeSource, { position: 1, source: FIRST }));
    expect(document.activeElement).toBe(screen.getByRole('listitem', { name: sourceNames(SECOND)[0] }));
    expect(said()).toHaveTextContent('Source 1 removed');
    await press(fill(L.removeSource, { position: 1, source: SECOND }));
    expect(document.activeElement).toBe(button(fill(L.addSourceTo, { level: 1 })));
  });

  it('Move up says where the source went, keeps the focus on it, and posts the new order', async () => {
    const { save: action } = mountLevels([{ kind: 'direct_manager', source: 1, alternates: [{ kind: 'hr_admin', source: 2 }, { kind: 'payroll', source: 3 }], sequentialSources: true }]);
    await press(fill(L.moveSourceUp, { position: 3, source: kindLabels.payroll }));
    expect(said()).toHaveTextContent('Source 3 moved to position 2');
    expect(document.activeElement).toBe(button(fill(L.moveSourceUp, { position: 2, source: kindLabels.payroll })));
    await userEvent.keyboard('{Enter}');
    expect(said()).toHaveTextContent('Source 2 moved to position 1');
    // First now, so Move up is off: the focus is on this source's other button, not lost.
    expect(document.activeElement).toBe(button(fill(L.moveSourceDown, { position: 1, source: kindLabels.payroll })));
    expect(sourcesOf(1)).toEqual(sourceNames(kindLabels.payroll, FIRST, HR));
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect((postedLevels(action) as { kind: string; alternates: { kind: string }[] }[]).map((l) => [l.kind, ...l.alternates.map((a) => a.kind)])).toEqual([['payroll', 'direct_manager', 'hr_admin']]);
  });

  it('the drag handles are for the pointer only', () => {
    mountLevels([{ kind: 'direct_manager', alternates: ['manager_manager'] }]);
    const handles = [...document.querySelectorAll('[draggable="true"]')];
    expect(handles).toHaveLength(3);
    for (const handle of handles) expect([handle.getAttribute('aria-hidden'), handle.hasAttribute('tabindex')]).toEqual(['true', false]);
  });

  it('Selected Employees counts and names its people, and Review opens them to edit', async () => {
    const { save: action } = mountLevels([{ ...person(ALICE), alternates: [person(BALA)] }]);
    const card = within(screen.getByRole('listitem', { name: sourceNames(PEOPLE)[0] }));
    expect(card.getByText('2 employees selected: Alice Fictional, Bala Invented')).toBeTruthy();
    await press(fill(L.reviewEmployees, { position: 1, source: PEOPLE }));
    expect(document.activeElement).toBe(card.getByRole('combobox', { name: L.sourceType }));
    await userEvent.click(button(fill(P.people.remove, { name: 'Alice Fictional (E-001)' })));
    expect(card.getAllByText('1 employee selected'), 'under the title and under the list').toHaveLength(2);
    expect(document.activeElement).toBe(button(fill(P.people.remove, { name: 'Bala Invented (E-002)' })));
    await tickEmployee(card, 'Ali', 'Alice Fictional');
    expect(card.getAllByText('2 employees selected'), 'under the title and under the list').toHaveLength(2);
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(postedLevels(action)).toEqual([{ ...person(BALA), alternates: [person(ALICE)] }]);
  });

  it('a source without an employee holds the save, with the message tied to the field', async () => {
    mountLevels(['direct_manager']);
    await userEvent.click(button(fill(L.editSource, { position: 1, source: FIRST })));
    await userEvent.selectOptions(level(1).getByRole('combobox', { name: L.sourceType }), PEOPLE);
    expect(saveButton().disabled).toBe(true);
    expect(flagged(1)).toBe(true);
    expect(level(1).getByRole('group', { name: 'Choose employees' })).toHaveAccessibleDescription(L.issueIncomplete);
    await tickEmployee(level(1), 'Bal', 'Bala Invented');
    expect(level(1).queryByText(L.issueIncomplete)).toBeNull();
    expect(flagged(1)).toBe(false);
    expect(saveButton().disabled).toBe(false);
  });

  it('Everyone Needs to Approve over one Selected Employees source stores each person as a source of their own, in the order shown', async () => {
    const { save: action } = mountLevels([{ ...person(ALICE), alternates: [person(BALA)] }]);
    await userEvent.click(level(1).getByRole('radio', { name: 'Everyone Needs to Approve' }));
    expect(level(1).getByText('Everyone Needs to Approve · 1 source')).toBeTruthy();
    await userEvent.click(level(1).getByRole('checkbox', { name: 'Sequential Approval' }));
    expect(level(1).getByText('Everyone Needs to Approve · in order · 1 source')).toBeTruthy();
    await press(fill(L.reviewEmployees, { position: 1, source: PEOPLE }));
    // The order says who is asked first, so it can be changed here, by keyboard.
    await press(fill(P.people.moveUp, { name: 'Bala Invented (E-002)' }));
    expect(document.activeElement).toBe(button(fill(P.people.moveDown, { name: 'Bala Invented (E-002)' })));
    expect(saveButton().disabled).toBe(false);
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const stored = [{ ...person(BALA, 1), alternates: [person(ALICE, 2)], sequentialSources: true, mode: 'all_required' }];
    expect(JSON.stringify(postedLevels(action))).toBe(JSON.stringify(sanitizeApprovalLevels(stored)));
    cleanup();
    // It opens again as the one card it was made from, and saves the same bytes.
    const again = mountLevels(stored);
    expect(sourcesOf(1)).toEqual(sourceNames(PEOPLE));
    expect(screen.queryByText(P.form.unsaved)).toBeNull();
    await save();
    await waitFor(() => expect(again.save).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(postedLevels(again.save))).toBe(JSON.stringify(sanitizeApprovalLevels(stored)));
  });

  it('somebody who has left is named in words on the card', () => {
    mountLevels([person(ALICE)], { ended: [ALICE] });
    expect(level(1).getByText(fill(L.leftWarning, { names: 'Alice Fictional (E-001)' }))).toBeTruthy();
  });
});

describe('fda51b37 — levels', () => {
  it('Add Approval Level follows the cards, focuses the new one, and the levels move by keyboard', async () => {
    const { save: action } = mountLevels(['direct_manager']);
    await press(L.addLevel);
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Approval Level 2' }));
    expect(said()).toHaveTextContent('Level 2 added');
    const last = screen.getByRole('region', { name: 'Approval Level 2' });
    expect(last.compareDocumentPosition(button(L.addLevel)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await press(fill(L.moveLevelUp, { level: 2 }));
    expect(said()).toHaveTextContent('Level 2 moved to position 1');
    expect(document.activeElement).toBe(button(fill(L.moveLevelDown, { level: 1 })));
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect((postedLevels(action) as { kind: string }[]).map((l) => l.kind)).toEqual(['manager_manager', 'direct_manager']);
  });

  it('removing a level focuses the next one, then the Add button, and a template with no level cannot be saved', async () => {
    mountLevels(['direct_manager', 'hr_admin']);
    await press(fill(L.removeLevel, { level: 1 }));
    expect(document.activeElement).toBe(screen.getByRole('region', { name: 'Approval Level 1' }));
    expect(sourcesOf(1)).toEqual(sourceNames(HR));
    await press(fill(L.removeLevel, { level: 1 }));
    expect(document.activeElement).toBe(button(L.addLevel));
    expect(screen.getByText(L.noLevels)).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
  });

  it('a level left without a source says so in words, on the level', async () => {
    mountLevels(['direct_manager', 'hr_admin']);
    await userEvent.click(button(fill(L.removeSource, { position: 1, source: HR })));
    expect(level(2).getByText('This level has no approver source. Add a source or remove the level before saving.')).toBeTruthy();
    expect([flagged(1), flagged(2)]).toEqual([false, true]);
    expect(button(fill(L.addSourceTo, { level: 2 }))).toHaveAccessibleDescription(L.issueNoSource);
    expect(saveButton().disabled).toBe(true);
  });

  it('opening a stored template changes nothing: no unsaved note, and the same levels are posted', async () => {
    const stored = [
      { kind: 'department_head', alternates: ['business_unit_head', person(BALA)] },
      { kind: 'direct_manager', source: 1, alternates: [person(ALICE, 2), person(BALA, 2)], sequentialSources: true, mode: 'all_required' },
      'hr_admin',
    ];
    const { save: action } = mountLevels(stored);
    expect(screen.queryByText(P.form.unsaved)).toBeNull();
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(postedLevels(action))).toBe(JSON.stringify(sanitizeApprovalLevels(stored)));
  });

  it('every button of the cards is at least 44 pixels tall', () => {
    mountLevels([{ kind: 'direct_manager', alternates: ['manager_manager'] }], { initial: { cc: [{ kind: 'direct_manager' }] } });
    const buttons = [...section(P.form.levels).getAllByRole('button'), ...section(P.form.cc).getAllByRole('button')];
    expect(buttons.length).toBeGreaterThan(12);
    for (const b of buttons) expect(b.className, b.getAttribute('aria-label') ?? b.textContent ?? '').toMatch(/(^|\s)(min-h-11|size-11)(\s|$)/);
  });
});

describe('fda51b37 — CC recipients', () => {
  const cc = [{ kind: 'direct_manager' as const }, { kind: 'specific_employee' as const, employmentId: ALICE }, { kind: 'specific_employee' as const, employmentId: BALA }];
  it('are numbered cards that say they only notify, and a keyboard move is posted in the new order', async () => {
    const { save: action } = mountLevels(['hr_admin'], { initial: { cc } });
    expect(screen.getByText('CC recipients are notified only. They cannot approve or reject.')).toBeTruthy();
    const alice = 'Alice Fictional (E-001)';
    await press(fill(P.cc.moveUp, { position: 2, source: alice }));
    expect(document.querySelector('[data-announcement="approval-cc"]')).toHaveTextContent('CC recipient 2 moved to position 1');
    expect(document.activeElement).toBe(button(fill(P.cc.moveDown, { position: 1, source: alice })));
    await save();
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(action.mock.calls[0][0].get('cc')))).toEqual([cc[1], cc[0], cc[2]]);
  });
  it('adding focuses the new card and removing focuses the next one, then the Add button', async () => {
    mountLevels(['hr_admin'], { initial: { cc: [cc[1]] } });
    await press(P.cc.add);
    await press(P.cc.confirmAdd);
    const name = (position: number, total: number, source: string) => fill(P.cc.recipientName, { position, total, source });
    expect(document.activeElement).toBe(screen.getByRole('listitem', { name: name(2, 2, P.list.ccSuperior) }));
    await press(fill(P.cc.removeRecipient, { position: 1, source: 'Alice Fictional (E-001)' }));
    expect(document.activeElement).toBe(screen.getByRole('listitem', { name: name(1, 1, P.list.ccSuperior) }));
    await press(fill(P.cc.removeRecipient, { position: 1, source: P.list.ccSuperior }));
    expect(document.activeElement).toBe(button(P.cc.add));
  });
});

describe('fda51b37 — Preview', () => {
  const to = (kind: ApprovalPreviewApprover['kind'], employmentId: string | null, name = '', over: Partial<ApprovalPreviewApprover> = {}): ApprovalPreviewApprover =>
    ({ kind, person: employmentId ? { employmentId, name, employeeCode: employmentId === ALICE ? 'E-001' : 'E-002', ended: false } : null, droppedBecause: null, ...over });
  type Level = ApprovalTemplatePreview['levels'][number];
  const previewed = (sources: ApprovalPreviewApprover[][], over: Partial<Level> = {}): Level => ({
    kind: sources[0][0].kind, employmentId: null, alternates: [], fixedApproverEnded: false, kept: true, droppedBecause: null,
    approvers: sources.flat(), mode: 'any_one', sequential: false, sources, steps: 1, ...over,
  });
  const run = async (stored: unknown[], levels: Level[]) => {
    const mounted = mountLevels(stored, { preview: async () => ({ ok: true, preview: { levels, cc: [], ccWithoutSuperior: false, multiStep: true } }) });
    await pickEmployee(section(P.form.preview), 'Ali', 'Alice Fictional');
    await userEvent.click(button(P.preview.run));
    await waitFor(() => expect(section(P.form.preview).getByText(P.preview.noCc)).toBeTruthy());
    return mounted;
  };
  const cells = () => section(P.form.preview).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell').map((c) => c.textContent?.replace(/\s+/g, ' ').trim()));

  it('shows the mode, Sequential on or off, and who each source reaches in order', async () => {
    const stored = [{ kind: 'direct_manager', source: 1, alternates: [person(ALICE, 2), person(BALA, 2)], sequentialSources: true, mode: 'all_required' }];
    const { errors } = await run(stored, [previewed(
      [[to('direct_manager', BALA, 'Bala Invented')], [to('specific_employee', ALICE, 'Alice Fictional'), to('specific_employee', BALA, 'Bala Invented')]],
      { mode: 'all_required', sequential: true, steps: 3 },
    )]);
    const region = section(P.form.preview);
    expect(region.getByText('Everyone Needs to Approve')).toBeTruthy();
    expect(region.getByText(P.preview.sequentialOn)).toBeTruthy();
    expect(cells()).toEqual([
      ['1', SUPERIOR, 'Bala Invented (E-002)'],
      ['2', PEOPLE, 'Alice Fictional (E-001) then Bala Invented (E-002)'],
    ]);
    expect(region.getByText('This level adds 3 steps to the request, approved one after another.')).toBeTruthy();
    expect(region.queryByText(L.needsAttention)).toBeNull();
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('a source that reaches nobody keeps its reason, and a missing superior is a warning beside the level', async () => {
    await run([{ kind: 'direct_manager', alternates: ['hr_admin'] }], [previewed([[to('direct_manager', null, '', { droppedBecause: 'no_manager' })], [to('hr_admin', null)]])]);
    const region = section(P.form.preview);
    expect(cells()).toEqual([['1', SUPERIOR, LA.previewSkippedNoManager], ['2', HR, `${HR} ${P.preview.role}`]]);
    expect(region.getByText(P.preview.superiorMissing)).toBeTruthy();
    expect(region.getByText(L.needsAttention)).toBeTruthy();
    expect(region.getByText(P.preview.sequentialOff)).toBeTruthy();
  });

  it('a level nobody can approve for this employee is called out and marked skipped', async () => {
    await run(['department_head', 'hr_admin'], [
      previewed([[to('department_head', null, '', { droppedBecause: 'no_department_head' })]], { kept: false, droppedBecause: 'no_department_head', steps: 0 }),
      previewed([[to('hr_admin', null)]]),
    ]);
    const region = section(P.form.preview);
    expect(region.getByText(P.preview.noApprover)).toBeTruthy();
    expect(region.getByText(LA.previewSkippedNoDepartmentHead)).toBeTruthy();
    expect(region.getByText(LA.previewSkipped)).toBeTruthy();
    expect(region.getAllByText(L.needsAttention)).toHaveLength(1);
  });

  it('an unfinished level is shown with its warning, and the server is asked only about the finished ones', async () => {
    const { preview } = mountLevels(['direct_manager', 'hr_admin'], {
      preview: async () => ({ ok: true, preview: { levels: [previewed([[to('hr_admin', null)]])], cc: [], ccWithoutSuperior: false, multiStep: true } }),
    });
    await userEvent.click(button(fill(L.removeSource, { position: 1, source: FIRST })));
    await pickEmployee(section(P.form.preview), 'Ali', 'Alice Fictional');
    await userEvent.click(button(P.preview.run));
    await waitFor(() => expect(section(P.form.preview).getByText(P.preview.noCc)).toBeTruthy());
    expect(preview.mock.calls[0][0].levels).toEqual(sanitizeApprovalLevels(['hr_admin']));
    const [first, second] = section(P.form.preview).getAllByText(/^Approval Level \d$/).map((title) => within(title.closest('li')!));
    expect(first.getByText('This level has no approver source. Add a source or remove the level before saving.')).toBeTruthy();
    expect(second.queryByText(L.needsAttention)).toBeNull();
    expect(cells()).toEqual([['1', HR, `${HR} ${P.preview.role}`]]);
  });

  it('a named approver who has left, or whom the administrator cannot see, is said in words', async () => {
    await run([{ ...person(ALICE), alternates: [person(BALA)] }], [previewed([[
      to('specific_employee', ALICE, 'Alice Fictional', { person: { employmentId: ALICE, name: 'Alice Fictional', ended: true } }), to('specific_employee', null),
    ]])]);
    const region = section(P.form.preview);
    expect(region.getByText(P.preview.approverLeft)).toBeTruthy();
    expect(region.getByText(P.preview.left)).toBeTruthy();
    expect(region.getByText(P.preview.unavailable)).toBeTruthy();
  });
});
