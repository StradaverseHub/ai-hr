/**
 * Board 59c30760: the parts of the Auto Email Address Generator page that answer a press: the switch, the actions of one template
 * and the template form with its example. What the page reads and shows is test/work-email-read-budget-59c30760.test.ts; that
 * nothing moves is measured in a real browser (test/work-email-rendered-59c30760.test.ts). All names are invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/admin/settings/work-email', useSearchParams: () => new URLSearchParams('') }));
vi.mock('next/link', () => ({ default: ({ href, children, scroll: _scroll, ...rest }: { href: string; children: ReactNode; scroll?: boolean }) => <a href={href} {...rest}>{children}</a> }));
const redraw = vi.hoisted(() => vi.fn());
vi.mock('../lib/action-navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/action-navigation')>()), redrawPageKeepingFrame: () => redraw() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import type { WorkEmailActionResult } from '../app/admin/settings/work-email/actions';
import { WorkEmailSwitch } from '../app/admin/settings/work-email/generator-switch';
import { WorkEmailTemplateForm, type WorkEmailTemplateFormValues } from '../app/admin/settings/work-email/template-form';
import { WorkEmailTemplateRowActions } from '../app/admin/settings/work-email/template-row-actions';
import { WORK_EMAIL_USERNAME_RULES, WORK_EMAIL_WHEN_TAKEN } from '../lib/work-email-rule';
import messages from '../messages/en.json';
import { choiceLabels, pickOption } from './helpers/choice-select';

const M = messages.workEmailSettings;
const intl = (node: ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const OK: WorkEmailActionResult = { ok: true };
const refused = (problem: Extract<WorkEmailActionResult, { ok: false }>['problem'], message: string): WorkEmailActionResult => ({ ok: false, problem, message });
const later = () => { let done!: (result: WorkEmailActionResult) => void; const promise = new Promise<WorkEmailActionResult>((resolve) => { done = resolve; }); return { promise, done }; };

beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);

describe('the switch', () => {
  const draw = (over: Partial<Parameters<typeof WorkEmailSwitch>[0]> = {}) => {
    const setEnabled = vi.fn(async (_on: boolean): Promise<WorkEmailActionResult> => OK);
    render(intl(<WorkEmailSwitch on={false} canChange setEnabled={setEnabled} {...over} />));
    return setEnabled;
  };
  const control = () => screen.getByRole<HTMLButtonElement>('switch', { name: M.title });
  const shown = (word: string) => screen.getByText(word).getAttribute('aria-hidden') === null;

  it('saves when pressed, once, and draws the page again', async () => {
    const answer = later(), setEnabled = vi.fn((_on: boolean) => answer.promise);
    draw({ setEnabled });
    expect([control().getAttribute('aria-checked'), shown(M.switchOff), shown(M.switchOn)]).toEqual(['false', true, false]);
    fireEvent.click(control());
    fireEvent.click(control());
    expect(setEnabled.mock.calls).toEqual([[true]]);
    answer.done(OK);
    await waitFor(() => expect(redraw).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith(M.turnedOn);
    expect([control().getAttribute('aria-checked'), shown(M.switchOn)]).toEqual(['true', true]);
  });
  it('goes back when it is refused or the request is lost', async () => {
    draw({ setEnabled: async () => refused('group_admin_required', M.problem.group_admin_required) });
    await userEvent.click(control());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(M.problem.group_admin_required));
    expect([control().getAttribute('aria-checked'), redraw.mock.calls.length]).toEqual(['false', 0]);
    cleanup();
    draw({ on: true, setEnabled: async () => { throw new Error('fictional network failure'); } });
    await userEvent.click(control());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(M.requestFailed));
    expect(control().getAttribute('aria-checked')).toBe('true');
  });
  it('an administrator for some companies sees how it is set and who can change it', async () => {
    const setEnabled = draw({ on: true, canChange: false });
    expect([control().disabled, control().getAttribute('aria-checked')]).toEqual([true, 'true']);
    expect(document.getElementById(control().getAttribute('aria-describedby')!)!.textContent).toBe(M.switchHint + M.switchGroupOnly);
    fireEvent.click(control());
    expect(setEnabled).not.toHaveBeenCalled();
  });
});

describe('the actions of one template', () => {
  const NAME = 'Fictional rule';
  const draw = (over: Partial<Parameters<typeof WorkEmailTemplateRowActions>[0]['template']> = {}, props: Partial<Parameters<typeof WorkEmailTemplateRowActions>[0]> = {}) => {
    const setActive = vi.fn(async (_p: { id: string; active: boolean }): Promise<WorkEmailActionResult> => OK), remove = vi.fn(async (_p: { id: string }): Promise<WorkEmailActionResult> => OK);
    render(intl(<WorkEmailTemplateRowActions template={{ id: 'tpl-1', name: NAME, active: false, editable: true, ...over }} place="q=harbour&page=2" setActive={setActive} remove={remove} {...props} />));
    return { setActive, remove };
  };
  const button = (word: string) => screen.getByRole<HTMLButtonElement>('button', { name: `${word}: ${NAME}` });
  const link = (word: string) => screen.getByRole('link', { name: `${word}: ${NAME}` }).getAttribute('href');

  it('Edit and Duplicate open the form and keep the place in the list', () => {
    draw();
    expect(link(M.edit)).toBe('/admin/settings/work-email?edit=tpl-1&q=harbour&page=2#template-form');
    expect(link(M.duplicate)).toBe('/admin/settings/work-email?new=1&from=tpl-1&q=harbour&page=2#template-form');
  });
  it('an active one can be deactivated, not deleted; a refusal is told and changes nothing', async () => {
    const { setActive } = draw({ active: true });
    expect([button(M.delete).disabled, button(M.delete).className.includes('invisible')]).toEqual([true, true]);
    await userEvent.click(button(M.deactivate));
    expect(setActive).toHaveBeenCalledWith({ id: 'tpl-1', active: false });
    await waitFor(() => expect(redraw).toHaveBeenCalledTimes(1));
    cleanup();
    draw({}, { setActive: async () => refused('company_has_template', 'Fictional Harbour already has one.') });
    await userEvent.click(button(M.activate));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Fictional Harbour already has one.'));
    expect(redraw).toHaveBeenCalledTimes(1);
  });
  it('Delete asks first and says what stays; Cancel gives the focus back; a refusal is told in the box', async () => {
    const remove = vi.fn(async (_p: { id: string }): Promise<WorkEmailActionResult> => OK).mockResolvedValueOnce(refused('active', M.problem.active));
    draw({}, { remove });
    await userEvent.click(button(M.delete));
    const dialog = await screen.findByRole('alertdialog', { name: M.deleteTitle.replace('{name}', NAME) });
    expect(dialog.textContent).toContain(M.deleteBody);
    await userEvent.click(within(dialog).getByRole('button', { name: M.cancel }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(document.activeElement).toBe(button(M.delete));
    expect(remove).not.toHaveBeenCalled();
    await userEvent.click(button(M.delete));
    const confirm = () => within(screen.getByRole('alertdialog')).getByRole('button', { name: M.delete });
    await userEvent.click(confirm());
    expect((await screen.findByRole('alert')).textContent).toBe(M.problem.active);
    expect(redraw).not.toHaveBeenCalled();
    await userEvent.click(confirm());
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(remove.mock.calls).toEqual([[{ id: 'tpl-1' }], [{ id: 'tpl-1' }]]);
    expect(redraw).toHaveBeenCalledTimes(1);
  });
  it('one that is not theirs has Duplicate only; one that is open in the form is changed there', () => {
    draw({ editable: false });
    expect([screen.queryAllByRole('button').length, screen.getAllByRole('link').length]).toEqual([0, 1]);
    expect(link(M.duplicate)).toContain('new=1&from=tpl-1');
    cleanup();
    draw({}, { open: true });
    for (const word of [M.activate, M.delete]) expect([button(word).disabled, button(word).title]).toEqual([true, M.openBelow]);
  });
});

describe('the template form', () => {
  const COMPANIES = ['Beacon', 'Harbour', 'Lantern', 'Meadow', 'Orchard', 'Quarry'].map((name) => ({ id: `co-${name.toLowerCase()}`, name: `Fictional ${name}` }));
  const NEW: WorkEmailTemplateFormValues = { id: null, version: 0, name: '', allCompanies: true, companyIds: [], rule: 'initials', whenTaken: 'number', domain: '', active: true };
  const saveAction = vi.fn(async (_p: Parameters<Parameters<typeof WorkEmailTemplateForm>[0]['saveAction']>[0]): Promise<WorkEmailActionResult> => OK);
  const draw = (initial: Partial<WorkEmailTemplateFormValues> = {}, groupAdmin = true) => {
    saveAction.mockImplementation(async () => OK);
    return render(intl(<WorkEmailTemplateForm initial={{ ...NEW, ...initial }} groupAdmin={groupAdmin} companies={COMPANIES} listHref="/admin/settings/work-email?q=harbour" nameMax={120} saveAction={saveAction} />));
  };
  const input = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]:not([type="hidden"])`)!;
  const select = (name: string) => document.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;
  const example = () => document.querySelector('[data-work-email-example]')!;
  const save = () => fireEvent.submit(document.querySelector('form')!);
  const alert = () => screen.getByRole('alert').textContent;
  const fill = () => { fireEvent.change(input('templateName'), { target: { value: 'Fictional new rule' } }); fireEvent.change(input('domain'), { target: { value: '@Mail.Example.com' } }); };

  it('has the fields of the approved picture, and the cursor in the first', () => {
    draw();
    expect(screen.getByRole('heading', { name: M.newTitle })).toBeTruthy();
    expect(document.activeElement).toBe(input('templateName'));
    expect([...select('assignment').options].map((o) => o.text)).toEqual([M.allCompanies, M.oneCompany, M.manyCompanies]);
    expect([...select('status').options].map((o) => o.text)).toEqual([M.active, M.inactive]);
    expect([...select('whenTaken').options].map((o) => o.text)).toEqual(WORK_EMAIL_WHEN_TAKEN.map((key) => M.taken[key]));
    expect(choiceLabels('rule')).toEqual(WORK_EMAIL_USERNAME_RULES.map((key) => M.rule[key]));
    cleanup();
    draw({ id: 'tpl-1', version: 3, name: 'Fictional rule' });
    expect(screen.getByRole('heading', { name: M.editTitle })).toBeTruthy();
  });

  it('shows by example what the rule makes, and changes it with every choice', () => {
    draw({ domain: 'example.com' });
    const bold = () => [...example().querySelectorAll('strong')].map((el) => el.textContent);
    expect(example().textContent).toBe('Example: Law Yi Wei gets lyw@example.com. If it is taken: lyw1@example.com, then lyw2@example.com.');
    expect(bold()).toEqual(['lyw@example.com', 'lyw1@example.com']);
    pickOption('rule', M.rule.first_last);
    fireEvent.change(input('domain'), { target: { value: '@Mail.Example.org' } });
    expect(bold()).toEqual(['lawwei@mail.example.org', 'lawwei1@mail.example.org']);
    fireEvent.change(select('whenTaken'), { target: { value: 'random_number' } });
    expect(bold()[0]).toBe('lawwei@mail.example.org');
    expect(bold()[1]).toMatch(/^lawwei\d{3}@mail\.example\.org$/);
    fireEvent.change(select('whenTaken'), { target: { value: 'random_username' } });
    expect(bold()[1]).toMatch(/^[a-z0-9]{8}@mail\.example\.org$/);
    fireEvent.change(input('domain'), { target: { value: 'not a domain' } });
    expect(bold()[0]).toBe('lawwei@example.com');
  });

  it('one company, several, all: each choice is kept while another is looked at', async () => {
    draw();
    expect(document.querySelector('[data-work-email-companies]')!.textContent).toBe(M.allCompaniesHint);
    fireEvent.change(select('assignment'), { target: { value: 'one' } });
    expect(choiceLabels('companyId').slice(-COMPANIES.length)).toEqual(COMPANIES.map((c) => c.name));
    pickOption('companyId', 'Fictional Harbour');
    fireEvent.change(select('assignment'), { target: { value: 'many' } });
    const picker = () => screen.getByRole('button', { name: M.companies });
    expect(picker().textContent, 'starts from the one that was chosen').toBe('Fictional Harbour');
    await userEvent.click(picker());
    await userEvent.type(screen.getByPlaceholderText(M.searchCompany), 'lan');
    expect(screen.getAllByRole('checkbox').filter((tick) => !tick.closest('label')!.classList.contains('hidden'))).toHaveLength(1);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Fictional Lantern' }));
    fill();
    save();
    await waitFor(() => expect(saveAction).toHaveBeenCalledTimes(1));
    expect(saveAction.mock.calls[0][0]).toEqual({ id: null, version: 0, name: 'Fictional new rule', allCompanies: false, companyIds: ['co-harbour', 'co-lantern'], rule: 'initials', whenTaken: 'number', domain: '@Mail.Example.com', active: true });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/admin/settings/work-email?q=harbour', { scroll: false }));
    expect(toast.success).toHaveBeenCalledWith(M.saved);
    cleanup();
    draw({ name: 'Fictional rule', domain: 'example.com', allCompanies: false, companyIds: ['co-harbour', 'co-lantern'] });
    fireEvent.change(select('assignment'), { target: { value: 'one' } });
    save();
    expect(alert(), 'one of two is a choice to make').toBe(M.problem.companies_required);
    fireEvent.change(select('assignment'), { target: { value: 'all' } });
    save();
    await waitFor(() => expect(saveAction).toHaveBeenCalledTimes(2));
    expect(saveAction.mock.calls[1][0]).toMatchObject({ allCompanies: true, companyIds: [] });
  });

  it('an administrator for some companies is not offered all of them', () => {
    draw({ allCompanies: false, companyIds: ['co-harbour'] }, false);
    expect([...select('assignment').options].map((o) => o.value)).toEqual(['one', 'many']);
  });

  it('says what is missing beside the form, without sending it', () => {
    draw();
    save();
    expect([alert(), input('templateName').getAttribute('aria-invalid')]).toEqual([M.problem.name_required, 'true']);
    expect(document.activeElement).toBe(input('templateName'));
    fireEvent.change(input('templateName'), { target: { value: 'Fictional rule' } });
    expect(alert()).toBe('');
    save();
    expect(alert()).toBe(M.problem.domain_invalid);
    expect(document.activeElement).toBe(input('domain'));
    expect(saveAction).not.toHaveBeenCalled();
  });

  it('a refusal of the server is told and everything typed stays; a second press while it saves sends nothing', async () => {
    draw();
    fill();
    const answer = later();
    saveAction.mockImplementationOnce(() => answer.promise);
    save();
    save();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: M.saving }).disabled).toBe(true);
    answer.done(refused('all_companies_has_template', 'Fictional rule already covers all.'));
    await waitFor(() => expect(alert()).toBe('Fictional rule already covers all.'));
    expect([input('templateName').value, input('domain').value, saveAction.mock.calls.length]).toEqual(['Fictional new rule', '@Mail.Example.com', 1]);
    saveAction.mockRejectedValueOnce(new Error('fictional network failure'));
    save();
    await waitFor(() => expect(alert()).toBe(M.requestFailed));
    expect(router.replace).not.toHaveBeenCalled();
    fireEvent.change(select('status'), { target: { value: 'inactive' } });
    save();
    await waitFor(() => expect(router.replace).toHaveBeenCalledTimes(1));
    expect(saveAction.mock.calls.at(-1)![0]).toMatchObject({ active: false });
  });
});
