/**
 * Board 86f2a191 — ADD, EDIT AND COPY A WORKFLOW OF THE ORDERED LIST, as an administrator uses the form:
 *   · the code: letters, digits, hyphens and underscores, 40 at most; one that is taken is refused by the server and nothing is lost;
 *   · the companies come first: until one is chosen the filters say so and nothing can be saved;
 *   · every list asks the server for what the chosen companies use, and never offers another company's values;
 *   · up to ten groups with OR between them, in the words of Attendance (bf9cab9e), and never an empty one beside others: it would cover everyone;
 *   · D5, for each of the fourteen fields: taking a company away marks what it leaves behind, removes nothing, and stops the save;
 *   · D6: only an administrator of every company can choose All companies.
 * What the server accepts and stores is test/leave-workflow-list-86f2a191-db.test.ts. Fictional names only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()), useRouter: () => router }));

import en from '../messages/en.json';
import { LEAVE_WORKFLOW_FIELDS, type LeaveWorkflowField } from '../lib/leave-workflow-order';
import { mountTemplateForm } from './helpers/leave-approval-template-form-mount';
import { COMPANIES, FIELD_NAMES, FOODS_CO, NAMES, RETAIL_CO, VALUES, mountWorkflowForm, shownAs } from './helpers/leave-workflow-form-view';
import { LOCALES, fill } from './helpers/leave-workflow-list-view';

const W = en.leaveApprovalTemplates.workflows, F = W.form, WHO = W.who, GROUPS = en.attendanceWorkflow.groups;
const ID = '0ccccccc-0000-4000-8000-0086f2a19101';
const who = () => screen.getByRole('region', { name: F.who });
const group = (number: number) => screen.getByRole('region', { name: fill(GROUPS.groupNumber, { number }) });
/** What the last line of a group says. The sentence it could say instead keeps its space, unseen and unread. */
const matches = (number: number) => [...group(number).querySelectorAll('[data-matches] span')].filter((one) => !one.children.length && !one.closest('[aria-hidden]')).map((one) => one.textContent).join('');
/** What is said, without the words that only keep their space. */
const shownIn = (element: Element) => { const copy = element.cloneNode(true) as Element; copy.querySelectorAll('[aria-hidden]').forEach((one) => one.remove()); return copy.textContent; };
/** The box of a field, with its chips; the panel under it has the same name and comes after it. */
const field = (name: string, inside: HTMLElement = who()) => within(inside).getAllByRole('group', { name, hidden: true })[0];
const opener = (box: HTMLElement) => box.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
const chips = (box: HTMLElement) => [...box.querySelectorAll('button[aria-label^="Remove "]')].map((one) => one.getAttribute('aria-label')!.slice('Remove '.length));
const marked = () => [...who().querySelectorAll('[data-stray]')].map((chip) => chip.firstElementChild!.textContent);
const offered = (box: HTMLElement) => within(box).queryAllByRole('checkbox', { hidden: true }).map((one) => one.textContent);
const saveButton = () => screen.getByRole<HTMLButtonElement>('button', { name: F.saveButton });
const textbox = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
const type = (name: string, value: string) => fireEvent.change(textbox(name), { target: { value } });
const remove = (name: string) => screen.getByRole('button', { name: fill(WHO.remove, { name }), hidden: true });
const choose = async (user: ReturnType<typeof userEvent.setup>, box: HTMLElement, name: string) => {
  await user.click(opener(box));
  await user.click(await within(box).findByRole('checkbox', { name: new RegExp(name) }));
  await user.keyboard('{Escape}');
};

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => cleanup());

describe('the code and the name', () => {
  it('a code of other characters is said at once and cannot be saved; an empty one is not scolded', () => {
    mountWorkflowForm({ name: 'Retail Approval', reach: { companyIds: [RETAIL_CO] } });
    expect(textbox(F.code).value).toBe('WF-003');
    expect(textbox(F.code)).toHaveAccessibleDescription(F.codeHelp);
    expect(textbox(F.code).maxLength).toBe(40);
    expect(saveButton().disabled).toBe(false);
    for (const wrong of ['RT 01', 'RT/01', 'RT.01', 'Édition']) {
      type(F.code, wrong);
      expect(textbox(F.code), wrong).toHaveAccessibleDescription(F.codeWrong);
      expect([textbox(F.code).getAttribute('aria-invalid'), saveButton().disabled], wrong).toEqual(['true', true]);
    }
    type(F.code, '');
    expect(textbox(F.code)).toHaveAccessibleDescription(F.codeHelp);
    expect(saveButton().disabled).toBe(true);
    for (const right of ['rt_01', 'RT-01', 'a']) { type(F.code, right); expect(saveButton().disabled, right).toBe(false); }
    type(F.name, '  ');
    expect(saveButton().disabled, 'without a name').toBe(true);
  });

  it('a code that is taken is refused in words, and everything typed stays', async () => {
    const user = userEvent.setup();
    const { save } = mountWorkflowForm({ reach: { companyIds: [RETAIL_CO] }, save: async () => ({ ok: false, error: W.refused.codeTaken }) });
    type(F.name, 'Retail Approval');
    type(F.code, 'rt-01');
    await user.click(saveButton());
    expect((await screen.findByRole('alert')).textContent).toBe(W.refused.codeTaken);
    expect(save).toHaveBeenCalledTimes(1);
    expect([textbox(F.code).value, textbox(F.name).value, chips(field('Company'))]).toEqual(['rt-01', 'Retail Approval', ['Cendana Retail']]);
    expect(router.push).not.toHaveBeenCalled();
    await waitFor(() => expect(saveButton().disabled).toBe(false));
  });
});

describe('who it applies to', () => {
  it('a new workflow: the companies first, then the fields, and one save with all of it', async () => {
    const user = userEvent.setup();
    const { save, oldSave, companies, values, errors } = mountWorkflowForm();
    type(F.name, 'Retail Approval');
    expect(opener(field('Department')).textContent).toBe(WHO.companyFirst);
    expect([opener(field('Department')).disabled, screen.getByRole<HTMLButtonElement>('button', { name: GROUPS.add }).disabled, saveButton().disabled]).toEqual([true, true, true]);

    await user.click(opener(field('Company')));
    const search = await within(field('Company')).findByRole('searchbox', { name: 'Search Company' });
    await waitFor(() => expect(offered(field('Company'))).toEqual(COMPANIES.map((company) => company.name)));
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: 'cendana' } });
    await waitFor(() => expect(offered(field('Company'))).toEqual(['Cendana Retail', 'Cendana Foods']));
    await user.click(within(field('Company')).getByRole('checkbox', { name: 'Cendana Retail' }));
    expect(companies.mock.calls.map(([input]) => input)).toEqual([{ search: '', after: null }, { search: 'cendana', after: null }]);
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(opener(field('Company')));
    expect(within(field('Company')).queryByRole('searchbox')).toBeNull();
    expect(chips(field('Company'))).toEqual(['Cendana Retail']);
    expect(saveButton().disabled, 'an empty group alone means everyone in the company').toBe(false);

    await user.click(opener(field('Department')));
    await waitFor(() => expect(offered(field('Department'))).toEqual(['Department of Retail']));
    expect(values.mock.calls[0][0]).toEqual({ field: 'departmentIds', search: '', after: null, allCompanies: false, companyIds: [RETAIL_CO] });
    await user.click(within(field('Department')).getByRole('checkbox', { name: 'Department of Retail' }));
    await choose(user, field('Employment Type'), 'Permanent');
    await choose(user, field('Employee(s)'), 'CHCE0067');
    expect(chips(field('Employee(s)'))).toEqual(['Aina Rahman (CHCE0067)']);
    expect(save, 'nothing in the section posts the form').not.toHaveBeenCalled();

    await user.click(saveButton());
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/admin/leave-config/approval-chains/new-workflow?notice=added'));
    expect(save.mock.calls).toHaveLength(1);
    const [id, posted] = save.mock.calls[0];
    expect(id).toBeNull();
    expect(posted).toMatchObject({ code: 'WF-003', name: 'Retail Approval', description: '', cc: [], allCompanies: false, companyIds: [RETAIL_CO] });
    expect(posted.eligibility).toEqual({ departmentIds: [VALUES.departmentIds[0].value], employmentTypes: ['full_time'], employeeIds: [VALUES.employeeIds[0].value] });
    expect(posted.levels).toHaveLength(1);
    expect(oldSave).not.toHaveBeenCalled();
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('searching without choosing leaves nothing unsaved, and Enter in a search box never saves', async () => {
    const user = userEvent.setup();
    const { save } = mountWorkflowForm({ id: ID, name: 'Retail Approval', reach: { companyIds: [RETAIL_CO] } });
    await user.click(opener(field('Position')));
    await user.type(await within(field('Position')).findByRole('searchbox'), 'retail{Enter}');
    await waitFor(() => expect(offered(field('Position'))).toEqual(['Position of Retail']));
    await user.keyboard('{Escape}');
    expect(save).not.toHaveBeenCalled();
    expect(screen.queryByText(en.leaveApprovalTemplates.form.unsaved)).toBeNull();
  });

  it('two groups with OR between them; an empty one beside another is said and cannot be saved', async () => {
    const user = userEvent.setup();
    const { save } = mountWorkflowForm({ id: ID, name: 'Retail Approval', reach: { companyIds: [RETAIL_CO, FOODS_CO], eligibility: { departmentIds: [VALUES.departmentIds[0].value] } } });
    expect(within(who()).queryByText(GROUPS.or)).toBeNull();
    expect(within(group(1)).queryByRole('button', { name: fill(GROUPS.remove, { number: 1 }) }), 'the first stays').toBeNull();
    await user.click(screen.getByRole('button', { name: GROUPS.add }));
    expect(document.activeElement).toBe(group(2));
    expect(within(who()).getAllByText(GROUPS.or)).toHaveLength(1);
    expect(matches(2)).toBe(WHO.groupEmpty);
    expect(saveButton().disabled).toBe(true);
    await choose(user, field('Position', group(2)), 'Position of Foods');
    expect([matches(1), matches(2)]).toEqual(['Matches: Department is Department of Retail', 'Matches: Position is Position of Foods']);
    await user.click(saveButton());
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/admin/leave-config/approval-chains/${ID}?notice=saved`));
    expect(save.mock.calls[0][0]).toBe(ID);
    expect(save.mock.calls[0][1].eligibility).toEqual({ groups: [{ departmentIds: [VALUES.departmentIds[0].value] }, { positionIds: [VALUES.positionIds[1].value] }] });
  });

  it('ten groups at most, and one taken away makes room again', async () => {
    const user = userEvent.setup();
    mountWorkflowForm({ id: ID, name: 'Retail Approval', reach: { companyIds: [RETAIL_CO] } });
    // Found once: a search by name reads every button of up to ten groups.
    const add = screen.getByRole<HTMLButtonElement>('button', { name: GROUPS.add });
    for (let number = 2; number <= 10; number++) { expect(add.disabled).toBe(false); await user.click(add); }
    expect(add.disabled, 'ten groups').toBe(true);
    await user.click(screen.getByRole('button', { name: fill(GROUPS.remove, { number: 10 }) }));
    expect([add.isConnected, add.disabled, document.activeElement === add]).toEqual([true, false, true]);
    expect(within(who()).getAllByText(GROUPS.or)).toHaveLength(8);
  });

  it('More conditions holds the eight organisation fields, says how many are set, and opens by itself when one is', () => {
    mountWorkflowForm({ reach: { companyIds: [RETAIL_CO], eligibility: { orgBranch: ['Branch of Retail'], orgTeam: ['Team of Retail'] } } });
    const more = group(1).querySelector('details')!;
    expect(more.open).toBe(true);
    expect(shownIn(more.querySelector('summary')!)).toBe('More conditions (2 set)');
    expect([...more.querySelectorAll('[role="group"]')].map((box) => box.firstElementChild!.textContent)).toEqual(['Division', 'Branch', 'Region', 'Line', 'Section', 'Team', 'Base', 'Category']);
    cleanup();
    mountWorkflowForm({ reach: { companyIds: [RETAIL_CO] } });
    const closed = group(1).querySelector('details')!;
    expect(closed.open).toBe(false);
    expect(shownIn(closed.querySelector('summary')!)).toBe('More conditions (Division, Branch, Region, Line, Section, Team, Base, Category)');
    act(() => { closed.open = true; });
    fireEvent(closed, new Event('toggle'));
    expect(closed.open).toBe(true);
  });

  it('a value whose name the server did not give is shown as not available, and is kept', async () => {
    const user = userEvent.setup();
    const { save } = mountWorkflowForm({ id: ID, name: 'Retail Approval', names: {}, reach: { companyIds: [RETAIL_CO], eligibility: { departmentIds: [VALUES.departmentIds[0].value] } } });
    expect(chips(field('Department'))).toEqual([WHO.unavailable]);
    await user.click(saveButton());
    await waitFor(() => expect(save.mock.calls[0]?.[1].eligibility).toEqual({ departmentIds: [VALUES.departmentIds[0].value] }));
  });
});

describe('D5: a company is taken away', () => {
  it.each(LEAVE_WORKFLOW_FIELDS.map((key) => [FIELD_NAMES[key], key] as const))('%s: what only that company had is marked, kept, and stops the save until it is removed', async (name, key: LeaveWorkflowField) => {
    const user = userEvent.setup();
    const [ours, theirs] = VALUES[key].map((one) => one.value), both = [shownAs(key, 0), shownAs(key, 1)];
    const { save, check } = mountWorkflowForm({ id: ID, name: 'Retail Approval', reach: { companyIds: [RETAIL_CO, FOODS_CO], eligibility: { [key]: [ours, theirs] } } });
    expect(chips(field(name))).toEqual(both);
    expect([marked(), check.mock.calls.length, saveButton().disabled]).toEqual([[], 0, false]);
    await user.click(remove('Cendana Foods'));
    await waitFor(() => expect(marked()).toEqual([both[1]]));
    expect(chips(field(name)), 'nothing was removed by itself').toEqual(both);
    expect(field(name).textContent).toContain('The marked choice is not used by the chosen companies. Remove it before saving.');
    expect(saveButton().disabled).toBe(true);
    // The company back: the mark goes.
    await choose(user, field('Company'), 'Cendana Foods');
    await waitFor(() => expect(marked()).toEqual([]));
    expect(saveButton().disabled).toBe(false);
    await user.click(remove('Cendana Foods'));
    await waitFor(() => expect(marked()).toEqual([both[1]]));
    await user.click(remove(both[1]));
    expect(chips(field(name))).toEqual([both[0]]);
    await user.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0][1]).toMatchObject({ companyIds: [RETAIL_CO], eligibility: { [key]: [ours] } });
  });

  it('every company taken away: the choices stay in place, greyed, until a company is chosen again', async () => {
    const user = userEvent.setup();
    mountWorkflowForm({ id: ID, name: 'Retail Approval', reach: { companyIds: [RETAIL_CO], eligibility: { departmentIds: [VALUES.departmentIds[0].value] } } });
    await user.click(remove('Cendana Retail'));
    expect(chips(field('Department'))).toEqual(['Department of Retail']);
    expect(opener(field('Department')).textContent).toBe(WHO.companyFirst);
    expect([opener(field('Department')).disabled, saveButton().disabled]).toEqual([true, true]);
    await choose(user, field('Company'), 'Cendana Retail');
    expect([opener(field('Department')).disabled, saveButton().disabled]).toEqual([false, false]);
  });

  it('what the server finds when it saves is marked too', async () => {
    const user = userEvent.setup();
    mountWorkflowForm({ id: ID, name: 'Retail Approval', reach: { companyIds: [RETAIL_CO], eligibility: { departmentIds: [VALUES.departmentIds[0].value], gradeIds: [VALUES.gradeIds[0].value] } },
      save: async () => ({ ok: false, error: W.refused.valuesNotInCompanies, foreign: [{ group: 0, field: 'gradeIds', value: VALUES.gradeIds[0].value }] }) });
    await user.click(saveButton());
    expect((await screen.findByRole('alert')).textContent).toBe(W.refused.valuesNotInCompanies);
    expect(marked()).toEqual(['Job Grade of Retail']);
    // The message can show a moment before the button stops saying that it saves.
    expect((await screen.findByRole<HTMLButtonElement>('button', { name: F.saveButton })).disabled).toBe(true);
  });

  it('what the workflow already holds is not marked while all its companies stay, although nobody has it any more; a copy holds nothing yet', async () => {
    const user = userEvent.setup();
    const nobodys = '0bbbbbbb-0000-4000-8999-0086f2a19199', label = 'Job Grade of nobody';
    const names = { ...NAMES, [`gradeIds:${nobodys}`]: { value: nobodys, label, code: null } }, reach = { companyIds: [RETAIL_CO], eligibility: { gradeIds: [nobodys] } };
    const { check } = mountWorkflowForm({ id: ID, name: 'Retail Approval', names, reach });
    await choose(user, field('Company'), 'Cendana Foods');
    await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    await act(async () => { expect(await check.mock.results[0].value).toMatchObject({ value: [{ field: 'gradeIds', value: nobodys }] }); });
    expect([marked(), saveButton().disabled]).toEqual([[], false]);
    await user.click(remove('Cendana Retail'));
    await waitFor(() => expect(marked()).toEqual([label]));
    expect(saveButton().disabled).toBe(true);

    cleanup();
    mountWorkflowForm({ name: 'Copy', names, reach });
    await choose(user, field('Company'), 'Cendana Foods');
    await waitFor(() => expect(marked()).toEqual([label]));
  });

  it('a copy that opens with fewer companies than its choices were made for asks at once', async () => {
    const { check } = mountWorkflowForm({ name: 'Copy', checkFirst: true, copyBanner: 'Copied from Retail Approval. Nothing is saved until you select Save Workflow.',
      reach: { companyIds: [RETAIL_CO], eligibility: { groups: [{ departmentIds: [VALUES.departmentIds[0].value] }, { positionIds: [VALUES.positionIds[1].value] }] } } });
    expect(screen.getByText(/^Copied from Retail Approval/)).toBeTruthy();
    await waitFor(() => expect(marked()).toEqual(['Position of Foods']));
    expect(check).toHaveBeenCalledTimes(1);
    expect(saveButton().disabled).toBe(true);
  });
});

describe('D6: All companies', () => {
  it('chosen by an administrator of every company: no company is posted, and those chosen before come back when it is unticked', async () => {
    const user = userEvent.setup();
    const { save, values } = mountWorkflowForm({ id: ID, name: 'Retail Approval', reach: { companyIds: [RETAIL_CO] } });
    const all = () => screen.getByRole<HTMLInputElement>('checkbox', { name: /^All companies/ });
    await user.click(all());
    expect(opener(field('Company')).textContent).toBe(WHO.allCompanies);
    expect(opener(field('Company')).disabled).toBe(true);
    await user.click(opener(field('Department')));
    await waitFor(() => expect(offered(field('Department'))).toEqual(['Department of Retail', 'Department of Foods']));
    expect(values.mock.calls.at(-1)![0]).toMatchObject({ allCompanies: true, companyIds: [] });
    await user.keyboard('{Escape}');
    await user.click(all());
    expect(chips(field('Company'))).toEqual(['Cendana Retail']);
    await user.click(all());
    await user.click(saveButton());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0][1]).toMatchObject({ allCompanies: true, companyIds: [], eligibility: {} });
  });

  it('greyed for an administrator of some, with the reason', () => {
    mountWorkflowForm({ reach: { companyIds: [RETAIL_CO] }, everyCompany: false });
    const all = screen.getByRole<HTMLInputElement>('checkbox', { name: /^All companies/ });
    expect(all.disabled).toBe(true);
    expect(all).toHaveAccessibleDescription(WHO.allCompaniesNotYours);
  });
});

describe('the page', () => {
  it('has the sections of the approved picture, in its order, and says whose leave types chose the workflow', () => {
    mountWorkflowForm({ id: ID, name: 'Retail Approval', reach: { companyIds: [RETAIL_CO] }, affected: 'Chosen by Annual Leave. Saving changes who approves new requests for them.' });
    expect([...document.querySelectorAll('#leave-approval-template-form [role="region"] > div > h2')].map((h) => h.lastChild!.textContent))
      .toEqual([F.details, F.who, en.leaveApprovalTemplates.form.levels, en.leaveApprovalTemplates.form.cc, F.previewAndSave]);
    expect(within(screen.getByRole('region', { name: F.previewAndSave })).getByRole('note').textContent).toMatch(/^Chosen by Annual Leave/);
  });

  it('is the form of before where the ordered list is not in use', () => {
    mountTemplateForm({ initial: { name: 'Fictional template' } });
    expect(screen.queryByRole('region', { name: F.who })).toBeNull();
    expect(screen.queryByRole('textbox', { name: F.code })).toBeNull();
    expect(screen.getByRole('region', { name: en.leaveApprovalTemplates.form.save })).toBeTruthy();
  });

  it.each(LOCALES)('%s: every word is there, filled in, marked and empty', async (locale) => {
    const everything = Object.fromEntries(LEAVE_WORKFLOW_FIELDS.map((key) => [key, VALUES[key].map((one) => one.value)]));
    const { errors } = mountWorkflowForm({ locale, name: 'Retail Approval', checkFirst: true, names: NAMES, reach: { companyIds: [RETAIL_CO], eligibility: { groups: [everything, {}] } } });
    await waitFor(() => expect(document.querySelectorAll('[data-stray]')).toHaveLength(14));
    cleanup();
    const empty = mountWorkflowForm({ locale, everyCompany: false });
    fireEvent.click(document.querySelector<HTMLButtonElement>('#template-who button[aria-expanded]')!);
    await waitFor(() => expect(document.querySelectorAll('#template-who [role="checkbox"]')).toHaveLength(3));
    expect([...errors, ...empty.errors]).toEqual([]);
  });
});
