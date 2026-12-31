/**
 * Board bf9cab9e, revision 3 — THE TWO APPROVER SOURCES AND THE WORDS OF ATTENDANCE, rendered and used.
 *
 *  1. "HR can approve instead of this superior": off at first, greyed but in its place where it does not apply, posted as Direct Superior or
 *     HR always was, and already ticked where a workflow was saved so.
 *  2. A source of an older kind: labelled, kept as it was, moved, replaced and removed; gone from the list as soon as it is not one any
 *     more; and on a new workflow or a copy it has to be replaced before the save.
 *  3. What a new source and a new level start on.
 *  4. The line that says whom a group matches, and the group words of Attendance, in six languages.
 *
 * The rules are test/leave-approval-sources-bf9cab9e.test.ts, the server test/leave-approval-sources-bf9cab9e-db.test.ts. All names are
 * invented.
 */
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { OLDER_SOURCE_KINDS, sanitizeApprovalLevels, type OlderSourceKind } from '../lib/leave-approval-kinds';
import { ALICE, LA, P, fill, kindLabels, mountTemplateForm, postedLevels, superiorLevels, tickEmployee } from './helpers/leave-approval-template-form';
import { FOODS_CO, NAMES, RETAIL_CO, VALUES, mountWorkflowForm } from './helpers/leave-workflow-form-view';
import { CATALOGUES, LOCALES } from './helpers/leave-workflow-list-view';

const L = P.level, HR = kindLabels.hr_admin, PEOPLE = kindLabels.specific_employee, FIRST = superiorLevels.direct_manager;
const ID = '0ccccccc-0000-4000-8000-0bf9cab9e001';
const orHr = (kind: string) => ({ kind, employmentId: null, alternates: ['hr_admin'] });
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const tick = () => screen.getByRole<HTMLInputElement>('checkbox', { name: L.hrAlternative });
const inOrder = () => screen.getByRole<HTMLInputElement>('checkbox', { name: L.sequential });
const card = (position: number, total: number, source: string) => screen.getByRole('listitem', { name: fill(L.sourceName, { position, total, source }) });
const edit = (position: number, source: string) => userEvent.click(button(fill(L.editSource, { position, source })));
const typeSelect = () => screen.getByRole<HTMLSelectElement>('combobox', { name: L.sourceType });
const offered = () => [...typeSelect().options].map((option) => option.textContent);
const saveButton = () => button(P.form.saveButton);
/** A stored workflow, opened and saved: what it posts. */
const stored = (levels: unknown[]) => mountTemplateForm({ templateId: 'tpl-1', initial: { name: 'Fictional workflow', levels: sanitizeApprovalLevels(levels) } });
const saved = async (save: ReturnType<typeof stored>['save']) => {
  await userEvent.click(saveButton());
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  return JSON.stringify(postedLevels(save));
};
const bytes = (levels: unknown[]) => JSON.stringify(sanitizeApprovalLevels(levels));

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => cleanup());

describe('HR can approve instead of this superior', () => {
  it('is off on a new workflow, and ticked it posts Direct Superior or HR as it was always stored', async () => {
    const { save, errors } = mountTemplateForm({ initial: { name: 'Fictional workflow' } });
    expect([tick().checked, tick().disabled]).toEqual([false, false]);
    expect(tick()).toHaveAccessibleDescription('When the employee has no superior at this level, the request goes to HR.');
    await userEvent.click(tick());
    expect(tick().checked).toBe(true);
    // Still one source, so there is no order to choose.
    expect([inOrder().disabled, card(1, 1, FIRST).isConnected]).toEqual([true, true]);
    expect(await saved(save)).toBe(bytes([orHr('direct_manager')]));
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('a workflow saved with Direct Superior or HR opens with it ticked and nothing unsaved; unticked it is the superior alone', async () => {
    const levels = [orHr('manager_manager'), 'direct_manager'];
    const first = stored(levels);
    const ticks = () => screen.getAllByRole<HTMLInputElement>('checkbox', { name: L.hrAlternative });
    expect(ticks().map((one) => one.checked)).toEqual([true, false]);
    expect([screen.queryByText(P.form.unsaved), screen.queryByText(L.olderSource)]).toEqual([null, null]);
    expect(await saved(first.save)).toBe(bytes(levels));
    cleanup();
    const second = stored(levels);
    await userEvent.click(ticks()[0]!);
    expect(await saved(second.save)).toBe(bytes(['manager_manager', 'direct_manager']));
  });

  it('stays in its place, greyed and off, where it does not apply; a second source takes the tick away for good', async () => {
    const { save } = stored([orHr('direct_manager')]);
    await userEvent.click(screen.getByRole('radio', { name: L.modeAll }));
    expect([tick().checked, tick().disabled]).toEqual([false, true]);
    expect(tick()).toHaveAccessibleDescription('For a level with one Direct Superior source and Any One Approver.');
    await userEvent.click(screen.getByRole('radio', { name: L.modeAnyOne }));
    expect([tick().checked, tick().disabled]).toEqual([true, false]);

    await userEvent.click(button(fill(L.addSourceTo, { level: 1 })));
    expect([tick().checked, tick().disabled]).toEqual([false, true]);
    await userEvent.click(button(fill(L.removeSource, { position: 2, source: superiorLevels.manager_manager })));
    expect([tick().checked, tick().disabled], 'it does not come back by itself').toEqual([false, false]);

    await edit(1, FIRST);
    await userEvent.selectOptions(typeSelect(), PEOPLE);
    expect([tick().checked, tick().disabled]).toEqual([false, true]);
    await userEvent.selectOptions(typeSelect(), 'Direct Superior');
    expect(await saved(save)).toBe(bytes(['direct_manager']));
  });

  it('another superior level keeps the tick', async () => {
    const { save } = stored([orHr('direct_manager')]);
    await edit(1, FIRST);
    await userEvent.selectOptions(screen.getByRole('combobox', { name: L.superiorLevel }), superiorLevels.fourth_level_manager);
    expect(tick().checked).toBe(true);
    expect(await saved(save)).toBe(bytes([orHr('fourth_level_manager')]));
  });
});

describe('a source of an older kind', () => {
  it.each(OLDER_SOURCE_KINDS)('%s: labelled, explained, and saved as it was', async (kind) => {
    const levels = [{ kind: 'direct_manager', alternates: ['manager_manager', kind] }];
    const { save, errors } = stored(levels);
    const older = within(card(3, 3, kindLabels[kind]));
    expect(older.getByText('Older source')).toBeTruthy();
    expect(older.getByText('This source still works.').parentElement!.textContent).toBe(
      'This source still works. You can keep it and save the workflow. If you change or remove it, it cannot be chosen again: only Direct Superior and Selected Employees are offered now.');
    expect(button(fill(L.editSource, { position: 3, source: kindLabels[kind] }))).toHaveAccessibleDescription(/^This source still works\./);
    expect(screen.getAllByText('Older source'), 'the superiors are none').toHaveLength(1);
    expect(screen.queryByText(P.form.unsaved)).toBeNull();
    await edit(3, kindLabels[kind]);
    expect(offered()).toEqual(['Direct Superior', 'Selected Employees', kindLabels[kind]]);
    expect(await saved(save)).toBe(bytes(levels));
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('HR says that it is any HR administrator', () => {
    stored(['direct_manager', 'hr_admin']);
    expect(within(card(1, 1, HR)).getByText('Any HR administrator.')).toBeTruthy();
  });

  it('is moved, inside its level and with its level', async () => {
    const { save } = stored([{ kind: 'direct_manager', alternates: ['payroll'] }, 'hr_admin']);
    await userEvent.click(button(fill(L.moveSourceUp, { position: 2, source: kindLabels.payroll })));
    await userEvent.click(button(fill(L.moveLevelUp, { level: 2 })));
    expect(await saved(save)).toBe(bytes(['hr_admin', { kind: 'payroll', alternates: ['direct_manager'] }]));
  });

  it('is replaced, and then it cannot be chosen again', async () => {
    const { save } = stored(['direct_manager', 'hr_admin']);
    await edit(1, HR);
    await userEvent.selectOptions(typeSelect(), 'Direct Superior');
    expect(document.activeElement, 'the list keeps the focus').toBe(typeSelect());
    expect([offered(), screen.queryByText('Older source')]).toEqual([['Direct Superior', 'Selected Employees'], null]);
    await userEvent.selectOptions(typeSelect(), PEOPLE);
    expect(offered()).toEqual(['Direct Superior', 'Selected Employees']);
    await tickEmployee(within(card(1, 1, PEOPLE)), 'Alice', 'Alice');
    expect(await saved(save)).toBe(bytes(['direct_manager', { kind: 'specific_employee', employmentId: ALICE }]));
  });

  it('is removed, and Add Approver Source offers it no more', async () => {
    const { save } = stored([{ kind: 'direct_manager', alternates: ['department_head'] }]);
    await userEvent.click(button(fill(L.removeSource, { position: 2, source: kindLabels.department_head })));
    await userEvent.click(button(fill(L.addSourceTo, { level: 1 })));
    expect(offered()).toEqual(['Direct Superior', 'Selected Employees']);
    expect(await saved(save)).toBe(bytes([{ kind: 'direct_manager', alternates: ['manager_manager'] }]));
  });

  it.each<OlderSourceKind>(['hr_admin', 'custom_role'])('a copy that holds %s says what to do, and is saved after it was replaced', async (kind) => {
    const { save } = mountWorkflowForm({ name: 'Copy of Retail Approval', reach: { companyIds: [RETAIL_CO] }, levels: ['direct_manager', kind] });
    const F = P.workflows.form, older = within(card(1, 1, kindLabels[kind]));
    expect(older.getByText('Replace this source before saving.').parentElement!.textContent).toBe(
      'Replace this source before saving. A new workflow or a copy can use only Direct Superior and Selected Employees. Change this source or remove it.');
    expect([button(F.saveButton).disabled, screen.queryByText(L.olderSourceWorks)]).toEqual([true, null]);
    await edit(1, kindLabels[kind]);
    await userEvent.selectOptions(typeSelect(), 'Direct Superior');
    expect(button(F.saveButton).disabled).toBe(false);
    await userEvent.click(button(F.saveButton));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![0]).toBeNull();
    expect(JSON.stringify(save.mock.calls[0]![1].levels)).toBe(bytes(['direct_manager', 'direct_manager']));
  });

  it('a refusal of the server is said on the form, and the edits stay', async () => {
    const refused = 'No longer offered as an approver source: HR (level 2). Choose Direct Superior or Selected Employees instead.';
    const { save } = mountTemplateForm({ templateId: 'tpl-1', initial: { name: 'Fictional workflow', levels: sanitizeApprovalLevels(['direct_manager', 'hr_admin']) }, save: async () => ({ ok: false, error: refused }) });
    await userEvent.click(saveButton());
    expect(await screen.findByText(refused)).toBeTruthy();
    expect([save.mock.calls.length, router.push.mock.calls.length, screen.getAllByText('Older source').length]).toEqual([1, 0, 1]);
  });
});

describe('what is added', () => {
  it('a new source and a new level start on the lowest Direct Superior that is free, never on HR', async () => {
    const { save } = mountTemplateForm({ initial: { name: 'Fictional workflow' } });
    await userEvent.click(button(fill(L.addSourceTo, { level: 1 })));
    expect(card(2, 2, superiorLevels.manager_manager)).toBeTruthy();
    await userEvent.click(button(L.addLevel));
    expect(card(1, 1, superiorLevels.third_level_manager)).toBeTruthy();
    expect(await saved(save)).toBe(bytes([{ kind: 'direct_manager', alternates: ['manager_manager'] }, 'third_level_manager']));
  });
});

describe('whom a group matches', () => {
  const line = (number = 1) => {
    const all = [...document.querySelectorAll('[data-matches]')];
    return [...all[number - 1]!.querySelectorAll('span')].filter((one) => !one.children.length && !one.closest('[aria-hidden]')).map((one) => one.textContent).join('');
  };
  const both = (field: keyof typeof VALUES) => VALUES[field].map((one) => one.value);

  it.each<[string, Parameters<typeof mountWorkflowForm>[0], string]>([
    ['nothing chosen', {}, 'All employees of the selected companies'],
    ['two employees, by name', { reach: { eligibility: { employeeIds: both('employeeIds') } } }, 'Matches: Employee is Aina Rahman or Budi Santoso'],
    ['a type by its translation', { reach: { eligibility: { employmentTypes: ['full_time'] } } }, 'Matches: Employment Type is Permanent'],
    ['two fields, one under More conditions', { reach: { eligibility: { orgBranch: ['Branch of Retail'], departmentIds: both('departmentIds') } } },
      'Matches: Department is Department of Retail or Department of Foods and Branch is Branch of Retail'],
    ['a value of a company that is not theirs', { names: {}, reach: { eligibility: { departmentIds: [VALUES.departmentIds[0].value] } } }, 'Matches: Department is Not available to you'],
  ])('%s', (_name, { reach, ...more } = {}, words) => {
    const { errors } = mountWorkflowForm({ ...more, reach: { companyIds: [RETAIL_CO, FOODS_CO], ...reach } });
    expect(line()).toBe(words);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('follows what is chosen and what is removed', async () => {
    const user = userEvent.setup();
    mountWorkflowForm({ name: 'Retail Approval', reach: { companyIds: [RETAIL_CO] } });
    const box = screen.getAllByRole('group', { name: 'Department' })[0]!;
    await user.click(box.querySelector<HTMLButtonElement>('button[aria-expanded]')!);
    await user.click(await within(box).findByRole('checkbox', { name: 'Department of Retail' }));
    expect(line()).toBe('Matches: Department is Department of Retail');
    await user.click(screen.getByRole('button', { name: 'Remove Department of Retail' }));
    expect(line()).toBe('All employees of the selected companies');
  });

  it.each(LOCALES)('%s: the groups speak as in Attendance, whole and without a gap', (locale) => {
    const words = CATALOGUES[locale].attendanceWorkflow.groups;
    const { errors } = mountWorkflowForm({ locale, names: NAMES, reach: { companyIds: [RETAIL_CO, FOODS_CO], eligibility: { groups: [{ employeeIds: both('employeeIds'), orgTeam: both('orgTeam') }, {}] } } });
    const who = document.getElementById('template-who')!;
    for (const part of [fill(words.groupNumber, { number: 1 }), fill(words.groupNumber, { number: 2 }), words.or, words.add, words.help]) expect(who.textContent, part).toContain(part);
    for (const part of ['Aina Rahman', 'Budi Santoso', 'Team of Retail', 'Team of Foods']) expect(line(1), part).toContain(part);
    expect(line(2)).toBe(CATALOGUES[locale].leaveApprovalTemplates.workflows.who.groupEmpty);
    expect(who.textContent).not.toMatch(/[{}]|\[\[/);
    expect(errors, errors.join('\n')).toEqual([]);
  });
});

it('the words of a level with an older source and of the tick are whole in six languages', () => {
  for (const locale of LOCALES) {
    const words = CATALOGUES[locale].leaveApprovalTemplates.level;
    for (const id of [null, ID]) {
      const { errors } = mountWorkflowForm({ locale, id, name: 'Retail Approval', reach: { companyIds: [RETAIL_CO] }, levels: [orHr('direct_manager'), 'hr_admin'] });
      const levels = document.getElementById('template-levels')!.textContent!;
      for (const part of [words.olderSource, words.hrAlternative, words.hrAlternativeHint, words.hrAlternativeNeeds, id ? words.olderSourceKeep : words.olderSourceReplaceHow]) expect(levels, `${locale}: ${part}`).toContain(part);
      expect(levels).not.toMatch(/[{}]|\[\[/);
      expect(errors, errors.join('\n')).toEqual([]);
      cleanup();
    }
  }
});
