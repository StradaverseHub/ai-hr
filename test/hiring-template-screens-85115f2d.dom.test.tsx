/**
 * Board 85115f2d — the Hiring Default Template screens, rendered: the template form (the draft's own form in template mode),
 * the switch, the row actions with the delete box, and what a draft says about the template that filled it in.
 *
 * WHY RENDERED. The server drops one person's details whatever the screen shows, so a mistake here would not leak anything;
 * it would let HR type a bank account number on a template and lose it without a word, or offer a field and not keep it.
 * Only the drawn form can show that every field HR can type into is one a template keeps, and every other one is grey.
 *
 * jsdom applies no CSS. That nothing moves is measured in a real browser: test/hiring-templates-rendered-85115f2d.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';

const push = vi.fn(), replace = vi.fn(), refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace, refresh }),
  usePathname: () => '/admin/settings/hiring-defaults',
  useSearchParams: () => new URLSearchParams(''),
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock('../components/derived-organisation-fields', () => ({ useDerivedOrganisation: () => ({ data: { status: 'legacy' }, loading: false, failed: false }), DerivedOrganisationFields: () => null }));
vi.mock('../app/admin/personnel/new/actions', () => ({ saveDraftAction: vi.fn(async () => ({ id: 'draft-1' })), discardDraftAction: vi.fn(), createEmployeeAction: vi.fn() }));
const redraw = vi.fn();
vi.mock('../lib/action-navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/action-navigation')>()), redrawPageKeepingFrame: () => redraw() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

import type { DraftFormCatalogs } from '../app/admin/personnel/new/wizard';
import type { SaveHiringTemplateResult, HiringTemplateActionResult, HiringTemplateCatalogsResult } from '../app/admin/settings/hiring-defaults/templates/actions';
import type { EmployeeDraftData } from '../lib/employee-draft-schema';
import { hiringTemplateAllows, hiringTemplateClassOfControl } from '../lib/hiring-template-schema';
import { PERSONNEL_FIELDS } from '../lib/personnel-field-registry';
import messages from '../messages/en.json';
import { pickOption } from './helpers/choice-select';

const { EmployeeWizard } = await import('../app/admin/personnel/new/wizard');
const { HiringTemplateForm } = await import('../app/admin/settings/hiring-defaults/templates/template-form');
const { HiringTemplateSwitch } = await import('../app/admin/settings/hiring-defaults/templates/template-switch');
const { HiringTemplateRowActions } = await import('../app/admin/settings/hiring-defaults/templates/template-row-actions');

const T = messages.hiringDefaults.templates, F = messages.hiringDefaults.templateForm, W = messages.people.wizard;
const CO1 = '11111111-1111-4111-8111-111111111111', CO2 = '22222222-2222-4222-8222-222222222222';
const DEPT = '33333333-3333-4333-8333-333333333333';
const opt = (value: string) => [{ value, label: value }];
const catalogsOf = (companyId: string | null): DraftFormCatalogs => ({
  businessUnits: [],
  departments: companyId ? [{ id: DEPT, label: 'Fictional Finance', companies: companyId, businessUnitId: '', buCompanies: '' }] : [],
  positions: companyId ? [{ id: 'ps-1', label: 'Fictional Clerk', companies: companyId }] : [],
  costCenters: companyId ? [{ id: 'cc-1', label: 'CC1', companies: companyId }] : [],
  grades: companyId ? [{ id: 'gr-1', label: 'G1' }] : [],
  managers: companyId ? [{ id: 'mg-1', label: 'Fictional Manager' }] : [],
  payrollOn: companyId !== null,
  payrollPolicies: companyId ? [{ id: 'pp-1', name: 'Fictional Policy' }] : [],
  payComponents: companyId ? [{ id: 'pc-1', code: 'ALLOWANCE', name: 'Fictional Allowance' }] : [],
  nationalityOptions: opt('Malaysian'),
  profileOptions: { salutation: opt('Puan'), religion: opt('Islam'), race: opt('Malay') },
  relationshipOptions: opt('spouse'), countryOptions: opt('Malaysia'), stateOptions: opt('Selangor'),
  orgLabelOptions: { division: opt('D'), branch: opt('Harbour'), region: opt('R'), line: opt('L'), section: opt('S'), team: opt('T'), base: opt('B'), category: opt('C') },
  emergencyRelationshipOptions: opt('Warden'), qualificationLevelOptions: opt('Diploma'),
});
const intl = (node: ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;

type SaveArgs = { id: string | null; version: number; name: string; companyId: string | null; data: EmployeeDraftData };
const saveAction = vi.fn(async (_p: SaveArgs): Promise<SaveHiringTemplateResult> => ({ ok: true }));
const catalogsAction = vi.fn(async (companyId: string | null): Promise<HiringTemplateCatalogsResult> => ({ ok: true, catalogs: catalogsOf(companyId) }));
function openForm(over: Partial<Parameters<typeof HiringTemplateForm>[0]> = {}, initial: Partial<Parameters<typeof HiringTemplateForm>[0]['initial']> = {}) {
  const values = { id: null, version: 0, name: '', companyId: CO1 as string | null, companyName: null, data: {}, attention: [], ...initial };
  return render(intl(<HiringTemplateForm initial={values} owners={{ allCompanies: true, companies: [{ id: CO1, label: 'Fictional One' }, { id: CO2, label: 'Fictional Two' }] }}
    catalogs={catalogsOf(values.companyId)} today="2026-12-23" saveAction={saveAction} catalogsAction={catalogsAction} {...over} />));
}
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement;
// f15cbbcc — the Company is text here, not a grey box: a field somebody can only read is not a control.
const controls = () => [...document.querySelectorAll<Control>('[data-personnel-field]')].filter((field) => field.matches('input, select, textarea, button'));
const idOf = (path: string) => PERSONNEL_FIELDS.find((f) => f.form?.draftPath === path)!.id;
const box = (path: string) => { const found = document.querySelector<Control>(`[data-personnel-field="${idOf(path)}"]`); expect(found, path).toBeTruthy(); return found!; };
/** Greyed itself, or inside a group that is (View greys whole tabs). */
const greyed = (c: Control) => c.disabled || c.closest('fieldset[disabled]') !== null;
const nameBox = () => document.querySelector<HTMLInputElement>('input[name="templateName"]')!;
const saveButton = () => screen.getByRole('button', { name: messages.hiringDefaults.save });
const openTab = (name: string) => userEvent.click(screen.getByRole('tab', { name }));
const shownPanel = () => [...document.querySelectorAll<HTMLElement>('[data-tabpanel]')].find((p) => !p.hidden)!;

beforeEach(() => {
  vi.clearAllMocks();
  saveAction.mockImplementation(async () => ({ ok: true }));
  catalogsAction.mockImplementation(async (companyId) => ({ ok: true, catalogs: catalogsOf(companyId) }));
});

describe('the template form offers exactly what a template keeps', () => {
  it.each([['company', CO1], ['all', null]] as const)('a template for %s: every open field is kept, every other one is grey with its reason', (scope, companyId) => {
    openForm({}, { companyId });
    const all = controls();
    expect(all.length).toBeGreaterThan(70);
    const locked = all.filter((c) => c.hasAttribute('data-template-locked'));
    const open = all.filter((c) => !c.hasAttribute('data-template-locked') && !c.disabled);
    expect(open.length).toBeGreaterThan(40);
    for (const control of open) {
      const id = control.dataset.personnelField!, cls = hiringTemplateClassOfControl(id);
      expect(cls !== null && hiringTemplateAllows(cls, scope), `${id} can be typed into, so it must be kept`).toBe(true);
    }
    for (const control of locked) {
      const cls = hiringTemplateClassOfControl(control.dataset.personnelField!);
      expect(control.disabled).toBe(true);
      expect((control as HTMLInputElement).value).toBe(cls === 'company_only' ? messages.hiringDefaults.templateForm.companyOnly : F.perPerson);
    }
    const greyPaths = ['profile.fullName', 'profile.primaryEmail', 'profile.icNumber', 'profile.dateOfBirth', 'profile.phone', 'statutory.bankAccountNo', 'statutory.epfNumber', 'statutory.socsoNumber', 'statutory.taxNumber'];
    for (const path of greyPaths) expect(box(path).hasAttribute('data-template-locked'), path).toBe(true);
    for (const path of ['profile.gender', 'employment.employmentType', 'payroll.basicSalary']) expect(box(path).disabled, path).toBe(false);
    for (const path of ['employment.departmentId', 'employment.positionId', 'employment.gradeId', 'employment.reportingManagerEmploymentId'])
      expect(box(path).hasAttribute('data-template-locked'), `${path} differs by company`).toBe(scope === 'all');
    // Nothing that can be typed into is outside the shared fields, except the template's own two.
    const loose = [...document.querySelectorAll<Control>('input:not([type="hidden"]), select, textarea')].filter((c) => !c.disabled && !c.closest('[data-enter-owner="combobox"]') && !c.dataset.personnelField);
    expect(loose.map((c) => c.getAttribute('name')).sort()).toEqual(['templateFor', 'templateName']);
  });

  it('choosing a nationality adds and removes no box on the tab', () => {
    openForm();
    const boxes = () => [...shownPanel().querySelectorAll<Control>('[data-personnel-field]')].map((c) => c.dataset.personnelField);
    const before = boxes();
    pickOption(box('profile.nationality'), 'Malaysian');
    expect(boxes()).toEqual(before);
  });

  it('nothing is chosen to begin with, nothing is required but the name, and an empty form saves an empty template', async () => {
    openForm();
    expect((box('employment.employmentType') as HTMLSelectElement).selectedOptions[0].text).toBe(messages.people.detail.optionNotSet);
    expect((box('employment.hiredOn') as HTMLInputElement).value).toBe('');
    await userEvent.type(nameBox(), 'Fictional Empty');
    await userEvent.click(saveButton());
    await waitFor(() => expect(saveAction).toHaveBeenCalledTimes(1));
    expect(saveAction.mock.calls[0][0]).toEqual({ id: null, version: 0, name: 'Fictional Empty', companyId: CO1, data: {} });
    await waitFor(() => expect([...push.mock.calls, ...replace.mock.calls].flat()).toContain('/admin/settings/hiring-defaults'));
  });

  it('saves what was typed on several tabs, without the company', async () => {
    openForm();
    await userEvent.type(nameBox(), 'Fictional Clerks');
    pickOption(box('profile.gender'), 'Female');
    fireEvent.change(box('payroll.basicSalary'), { target: { value: '2500' } });
    pickOption(box('employment.departmentId'), 'Fictional Finance');
    await userEvent.click(saveButton());
    await waitFor(() => expect(saveAction).toHaveBeenCalledTimes(1));
    expect(saveAction.mock.calls[0][0].data).toEqual({ profile: { gender: 'female' }, employment: { departmentId: DEPT }, payroll: { basicSalary: '2500' } });
  });
});

describe('saving and mistakes', () => {
  it('a missing name is said at the name, which takes the focus, and nothing is sent', async () => {
    openForm();
    await userEvent.click(saveButton());
    expect(await screen.findByText(T.problem.name_required)).toBeTruthy();
    expect(saveAction).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(nameBox()));
  });

  it('a refused save lists the fields by tab, keeps everything typed, and each name opens its tab', async () => {
    saveAction.mockImplementation(async () => ({ ok: false, problem: 'unavailable_values', message: T.problem.unavailable_values, issues: [], unavailable: ['employment.departmentId'] }));
    openForm();
    await userEvent.type(nameBox(), 'Fictional Refused');
    pickOption(box('employment.departmentId'), 'Fictional Finance');
    await userEvent.click(saveButton());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(T.problem.unavailable_values);
    await userEvent.click(within(alert).getByRole('button', { name: `${W.tabs.job}: ${messages.people.detail.employmentInfo.department}` }));
    expect(shownPanel().contains(box('employment.departmentId'))).toBe(true);
    expect(nameBox().value).toBe('Fictional Refused');
    expect(push).not.toHaveBeenCalled();
    expect(saveButton()).toHaveProperty('disabled', false);
  });

  it('a failure that says nothing keeps the form too', async () => {
    saveAction.mockImplementation(async () => { throw new Error('network'); });
    openForm();
    await userEvent.type(nameBox(), 'Fictional Lost');
    await userEvent.click(saveButton());
    expect(await screen.findByText(F.saveFailed)).toBeTruthy();
    expect(nameBox().value).toBe('Fictional Lost');
  });

  it('changing "For" loads the other company, empties what belonged to the first and keeps the rest', async () => {
    openForm();
    pickOption(box('profile.gender'), 'Female');
    pickOption(box('employment.departmentId'), 'Fictional Finance');
    pickOption('templateFor', 'Fictional Two');
    await waitFor(() => expect(catalogsAction).toHaveBeenCalledWith(CO2));
    // The form waits for the other company's lists before anything can be typed.
    await waitFor(() => expect(nameBox().disabled).toBe(false));
    await userEvent.type(nameBox(), 'Fictional Moved');
    await userEvent.click(saveButton());
    await waitFor(() => expect(saveAction).toHaveBeenCalledTimes(1));
    expect(saveAction.mock.calls[0][0]).toMatchObject({ companyId: CO2, data: { profile: { gender: 'female' } } });
    expect(saveAction.mock.calls[0][0].data.employment).toBeUndefined();
  });

  it('when the lists cannot be read the form stays on the company it was on', async () => {
    catalogsAction.mockImplementation(async () => ({ ok: false, message: T.noCompanyAccess }));
    openForm();
    pickOption('templateFor', 'Fictional Two');
    expect(await screen.findByText(T.noCompanyAccess)).toBeTruthy();
    expect((document.querySelector('select[name="templateFor"]') as HTMLSelectElement).value).toBe(CO1);
  });
});

describe('Edit and View', () => {
  const stored = { id: 'tpl-1', version: 4, name: 'Fictional Stored', companyId: CO1, companyName: 'Fictional One', data: { profile: { gender: 'female' }, payroll: { basicSalary: '3000' } }, attention: ['employment.departmentId'] };
  it('Edit says what is gone, keeps who it is for fixed, and saves over the version it opened', async () => {
    openForm({}, stored);
    expect(document.querySelector('[data-template-attention]')!.textContent).toContain(`${W.tabs.job}: ${messages.people.detail.employmentInfo.department}`);
    expect(document.querySelector<HTMLInputElement>('input[name="templateFor"]')).toMatchObject({ value: 'Fictional One', disabled: true });
    fireEvent.change(box('payroll.basicSalary'), { target: { value: '3100' } });
    await userEvent.click(saveButton());
    await waitFor(() => expect(saveAction).toHaveBeenCalledTimes(1));
    expect(saveAction.mock.calls[0][0]).toEqual({ id: 'tpl-1', version: 4, name: 'Fictional Stored', companyId: CO1, data: { profile: { gender: 'female' }, payroll: { basicSalary: '3100' } } });
  });
  it('View opens every tab and changes nothing; Edit is offered only to who may', async () => {
    const view = openForm({ readOnly: true, editable: true }, stored);
    expect(controls().filter((c) => !greyed(c)).map((c) => c.dataset.personnelField)).toEqual([]);
    await openTab(W.tabs.payroll);
    expect(shownPanel().contains(box('payroll.basicSalary'))).toBe(true);
    expect((box('payroll.basicSalary') as HTMLInputElement).value).toBe('3000');
    expect(screen.queryByRole('button', { name: messages.hiringDefaults.save })).toBeNull();
    expect(screen.getByRole('link', { name: messages.hiringDefaults.edit }).getAttribute('href')).toBe('/admin/settings/hiring-defaults/templates/tpl-1/edit');
    view.unmount();
    openForm({ readOnly: true, editable: false }, stored);
    expect(screen.queryByRole('link', { name: messages.hiringDefaults.edit })).toBeNull();
  });
});

describe('the switch', () => {
  const draw = (over: Partial<Parameters<typeof HiringTemplateSwitch>[0]> = {}) => {
    const setEnabled = vi.fn(async (_on: boolean): Promise<HiringTemplateActionResult> => ({ ok: true }));
    render(intl(<HiringTemplateSwitch on={false} canChange setEnabled={setEnabled} {...over} />));
    return setEnabled;
  };
  const control = () => screen.getByRole('switch', { name: T.switchTitle });
  it('saves when pressed and draws the page again', async () => {
    const setEnabled = draw();
    expect(control().getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(T.switchOffHint).getAttribute('aria-hidden')).toBeNull();
    expect(screen.getByText(T.switchOnHint).getAttribute('aria-hidden')).toBe('true');
    await userEvent.click(control());
    expect(setEnabled).toHaveBeenCalledWith(true);
    await waitFor(() => expect(redraw).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith(T.turnedOn);
    expect(control().getAttribute('aria-checked')).toBe('true');
  });
  it('goes back when it is refused, and is shown but closed to who may not change it', async () => {
    draw({ setEnabled: async () => ({ ok: false, message: T.switchGroupOnly }) });
    await userEvent.click(control());
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(control().getAttribute('aria-checked')).toBe('false');
    expect(redraw).not.toHaveBeenCalled();
  });
  it('an administrator for some companies sees how it is set and who can change it', () => {
    draw({ on: true, canChange: false });
    expect(control()).toHaveProperty('disabled', true);
    expect(control().getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(T.switchGroupOnly)).toBeTruthy();
  });
});

describe('the row actions', () => {
  const draw = (over: Partial<Parameters<typeof HiringTemplateRowActions>[0]['template']> = {}) => {
    const setActive = vi.fn(async (_p: { id: string; active: boolean }): Promise<HiringTemplateActionResult> => ({ ok: true }));
    const remove = vi.fn(async (_p: { id: string }): Promise<HiringTemplateActionResult> => ({ ok: true }));
    render(intl(<HiringTemplateRowActions template={{ id: 'tpl-1', name: 'Fictional Clerks', active: true, used: 3, editable: true, ...over }} setActive={setActive} remove={remove} />));
    return { setActive, remove };
  };
  const button = (word: string) => screen.getByRole('button', { name: `${word}: Fictional Clerks` });
  it('Delete asks first, says how many employees were created with it, and Cancel gives the focus back', async () => {
    const { remove } = draw();
    await userEvent.click(button(T.delete));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('3 employees were created with this template. They keep all their information.');
    await userEvent.click(within(dialog).getByRole('button', { name: T.cancel }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(document.activeElement).toBe(button(T.delete));
    expect(remove).not.toHaveBeenCalled();
  });
  it('Delete deletes; the box also offers Deactivate, which does not', async () => {
    const { remove, setActive } = draw();
    await userEvent.click(button(T.delete));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: T.deactivateInstead }));
    await waitFor(() => expect(setActive).toHaveBeenCalledWith({ id: 'tpl-1', active: false }));
    expect(remove).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await userEvent.click(button(T.delete));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: T.delete }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith({ id: 'tpl-1' }));
  });
  it('a refusal is said inside the box, which stays open', async () => {
    const { remove } = draw();
    remove.mockImplementation(async () => ({ ok: false, message: T.problem.not_found }));
    await userEvent.click(button(T.delete));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: T.delete }));
    expect((await within(dialog).findByRole('alert')).textContent).toBe(T.problem.not_found);
  });
  it('one they may only use has View alone', () => {
    draw({ editable: false });
    expect(screen.getByRole('link', { name: `${T.view}: Fictional Clerks` })).toBeTruthy();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
});

describe('the draft says what filled it in', () => {
  const { payrollOn, payrollPolicies, payComponents, ...lists } = catalogsOf(CO1);
  const openDraft = (hiringTemplate: { name: string; unfilled: string[] } | null, data: EmployeeDraftData = {}) => render(intl(
    <EmployeeWizard today="2026-12-23" draftId="draft-1" reservedEmployeeCode="HDT00001" initialStep={1} companies={[{ id: CO1, label: 'Fictional One' }]} hiringTemplate={hiringTemplate}
      initialData={{ ...data, profile: { fullName: 'Fictional Hire', primaryEmail: 'hire@fixture.invalid', employeeCode: 'HDT00001', ...data.profile }, employment: { companyId: CO1, employmentType: 'full_time', hiredOn: '2026-12-23', ...data.employment } }}
      payrollOn={payrollOn} payrollPolicies={payrollPolicies} payComponents={payComponents} {...lists} />));
  const lines = () => document.querySelector('[data-filled-from-template]');
  const open = () => document.querySelector('[data-template-unfilled]');

  it('says nothing for a draft without a template', () => { openDraft(null); expect(lines()).toBeNull(); });
  it('names the template, and nothing more when everything was filled in', () => {
    openDraft({ name: 'Fictional Clerks', unfilled: [] });
    expect(lines()!.textContent).toBe('Filled in from the template Fictional Clerks. You can change or clear any field.');
    expect(open()).toBeNull();
  });
  it('lists each field it could not fill in; the name opens its tab; choosing it ticks the line and keeps its place', async () => {
    openDraft({ name: 'Fictional Clerks', unfilled: ['employment.departmentId', 'profile.nationality'] });
    const rows = () => [...open()!.querySelectorAll('li')].map((li) => [li.querySelector('button')!.textContent, li.querySelector('[data-now-filled]')!.getAttribute('aria-hidden')]);
    const department = `${W.tabs.job} — ${messages.people.detail.employmentInfo.department}`;
    expect(rows()).toEqual([[department, 'true'], [expect.any(String), 'true']]);
    await userEvent.click(screen.getByRole('button', { name: department }));
    expect(shownPanel().contains(box('employment.departmentId'))).toBe(true);
    pickOption(box('employment.departmentId'), 'Fictional Finance');
    expect(rows(), 'the line stays where it is, with its tick').toEqual([[department, null], [expect.any(String), 'true']]);
    expect(open()!.querySelector('[data-now-filled="true"]')!.textContent).toBe(`✓ ${W.template.nowFilled}`);
  });
  it('a draft opened again after HR filled everything in keeps only the first line', () => {
    openDraft({ name: 'Fictional Clerks', unfilled: ['employment.departmentId'] }, { employment: { departmentId: DEPT } });
    expect(lines()).toBeTruthy();
    expect(open()).toBeNull();
  });
});
