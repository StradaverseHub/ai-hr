/**
 * Board f15cbbcc — Organisation Assignment drawn on both screens: the new employee form, where HR fills it in, and the
 * Employment tab, where it is text; and the company correction's two steps. Real components and the real English words;
 * only the server actions and the Group structure read are played. Layout is measured in the .browser test beside this one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import messages from '../messages/en.json';

const group = vi.hoisted(() => ({ read: { data: undefined, failed: false, loading: true } as Record<string, unknown> }));
vi.mock('../components/derived-organisation-fields', () => ({ useDerivedOrganisation: () => group.read, DerivedOrganisationFields: () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/admin/personnel/emp-fictional',
}));
const saveDraft = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ id: 'draft-1' })));
vi.mock('../app/admin/personnel/new/actions', () => ({
  saveDraftAction: saveDraft, discardDraftAction: vi.fn(async () => ({ ok: true })), createEmployeeAction: vi.fn(async () => ({ ok: true, employmentId: 'emp-1' })),
}));
const saveMovement = vi.hoisted(() => vi.fn(async (_state: string | null, _data: FormData): Promise<string | null> => null));
vi.mock('../app/admin/personnel/[employmentId]/actions', () => ({ saveMovementPageAction: saveMovement }));

import { CompanyCorrection } from '../app/admin/personnel/[employmentId]/company-correction';
import { OrganisationAssignment } from '../app/admin/personnel/[employmentId]/organisation-assignment';
import { EmployeeWizard } from '../app/admin/personnel/new/wizard';
import type { EmployeeDraftData } from '../lib/employee-draft-schema';
import { ORGANISATION_ASSIGNMENT_FIELD_IDS } from '../lib/organisation-assignment-layout';
import { movementPointer } from '../lib/personnel-movement-navigation';
import { registerUnsavedGuard } from '../lib/unsaved-changes';
import { COMPANY, FORM_OPTIONS, GROUP_ANSWERS, HIRED, LISTS, draft } from './helpers/organisation-assignment';

const T = messages.people.detail.employmentInfo, G = messages.derivedOrganisation;
const intl = (node: ReactNode) => <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={messages}>{node}</NextIntlClientProvider>;
const answered = (data: unknown) => ({ data, failed: false, loading: false });
beforeEach(() => { vi.clearAllMocks(); group.read = answered(GROUP_ANSWERS.none); });
afterEach(cleanup);

const form = (data: EmployeeDraftData = draft()) => intl(<EmployeeWizard today="2026-12-28" draftId="draft-1" reservedEmployeeCode="FIC00100" initialData={data} initialStep={2} initialTab="job" {...FORM_OPTIONS} />);
type TabProps = Parameters<typeof OrganisationAssignment>[0];
const tab = (over: Partial<TabProps> = {}) => intl(<OrganisationAssignment {...HIRED} lists={LISTS as never} businessGroup={{ kind: 'choose' }} since={{ from: '2026-07-01', open: true }}
  pointer={movementPointer('emp-fictional', { canCorrectMovement: true, canRehire: false })} correctHireHref="/admin/personnel/emp-fictional/movement/correct-hire" {...over} />);

const groups = () => [...document.querySelectorAll('[data-organisation-group]')];
/** The three groups with their captions, as a person reads them down the page. */
const layout = () => groups().map((node) => [node.querySelector('h3, h4')!.textContent, [...node.querySelectorAll<HTMLElement>('[data-personnel-field]')].map((field) => field.dataset.personnelField)]);
const control = (field: keyof typeof ORGANISATION_ASSIGNMENT_FIELD_IDS) => document.querySelector<HTMLElement>(`[data-organisation-group] [data-personnel-field="${ORGANISATION_ASSIGNMENT_FIELD_IDS[field]}"]`)!;

describe('one layout before and after hiring', () => {
  it('both screens draw the same groups, in the same order, with the same fields', () => {
    render(form());
    const before = layout();
    cleanup();
    render(tab());
    expect(layout()).toEqual(before);
    expect(before.map(([heading, fields]) => [heading, fields!.length])).toEqual([['Organisation', 6], ['Job Assignment', 4], ['Other Assignment Details', 4]]);
  });
});

describe('the new employee form', () => {
  it('shows the Company first, as text, with why; everything else can be filled in', () => {
    render(form());
    expect(control('company').matches('input, select, textarea, button')).toBe(false);
    expect(control('company').textContent).toBe(COMPANY.label);
    expect(within(groups()[0] as HTMLElement).getByText(messages.people.wizard.companyFixedForDraft)).toBeTruthy();
    const controls = groups().flatMap((node) => [...node.querySelectorAll<HTMLButtonElement>('select[data-personnel-field], input[data-personnel-field], button[data-personnel-field]')]);
    expect(controls).toHaveLength(13);
    for (const one of controls) expect(one.disabled, one.dataset.personnelField).toBe(false);
    // Six choices: a list with a search box, as before.
    expect(controls.filter((one) => one.matches('button')).map((one) => one.dataset.personnelField)).toEqual([ORGANISATION_ASSIGNMENT_FIELD_IDS.orgDivision, ORGANISATION_ASSIGNMENT_FIELD_IDS.department]);
  });

  it('saves every field under the key it always had, and nothing else', async () => {
    render(form());
    const user = userEvent.setup();
    const choose = async (field: keyof typeof ORGANISATION_ASSIGNMENT_FIELD_IDS, label: string) => {
      const box = control(field);
      if (box instanceof HTMLSelectElement) return user.selectOptions(box, label);
      // Five choices or more: a search box.
      await user.click(box);
      await user.click(await screen.findByRole('option', { name: label }));
    };
    await choose('businessUnit', 'Fictional Group Two');
    await choose('department', 'Fictional Department 4');
    await choose('position', 'Fictional Lead');
    await choose('grade', 'Grade Two');
    await choose('employmentType', 'Contract');
    for (const [field, value] of Object.entries({ orgDivision: 'division 5', orgBranch: 'branch 2', orgRegion: 'region 2', employmentCategory: 'category 2', orgSection: 'section 2', orgTeam: 'team 2', orgLine: 'line 2', orgBase: 'base 2' }))
      await choose(field as never, `Fictional ${value}`);
    await user.click(screen.getByRole('button', { name: messages.people.wizard.saveDraft }));
    const [, saved] = saveDraft.mock.calls.at(-1) as unknown as [string, EmployeeDraftData];
    // The Business Group chosen here is a filter of the form; the draft has never stored it.
    expect(saved.employment).toEqual({
      companyId: COMPANY.id, departmentId: 'dp-4', positionId: 'ps-2', gradeId: 'gr-2', employmentType: 'contract',
      orgDivision: 'division 5', orgBranch: 'branch 2', orgRegion: 'region 2', employmentCategory: 'category 2', orgSection: 'section 2', orgTeam: 'team 2', orgLine: 'line 2', orgBase: 'base 2',
    });
  });

  it('the Business Group keeps its cell: waiting, set, open, not published, unavailable; a new date never blanks it', () => {
    group.read = { data: undefined, failed: false, loading: true };
    const view = render(form());
    const cell = () => [...groups()[0].querySelectorAll('label')].find((label) => label.textContent!.startsWith(T.businessUnit))!;
    const says = () => cell().querySelector('[data-business-group]')?.textContent;
    const redraw = (read: Record<string, unknown>) => { group.read = read; view.rerender(form()); };
    expect(says()).toBe(G.loading);
    redraw(answered(GROUP_ANSWERS.published));
    expect(says()).toBe('Fictional Independent Logistics and Warehousing Group');
    // A new join date is being read: the last answer stays.
    redraw({ data: undefined, failed: false, loading: true });
    expect(says()).toBe('Fictional Independent Logistics and Warehousing Group');
    redraw(answered(GROUP_ANSWERS.pending));
    expect(says()).toBe(G.pending);
    redraw(answered(GROUP_ANSWERS.kept));
    expect(says()).toBe(G.missingBusinessUnit);
    redraw({ data: undefined, failed: true, loading: false });
    expect(within(cell()).getByRole('alert').textContent).toBe(G.unavailable);
    redraw(answered(GROUP_ANSWERS.none));
    expect(control('businessUnit')).toBeInstanceOf(HTMLSelectElement);
    expect(within(cell()).queryByRole('alert')).toBeNull();
  });
});

describe('the Employment tab', () => {
  const section = () => document.querySelector<HTMLElement>('[data-organisation-assignment]')!;

  it('is text and links, for whoever looks, with the list\'s own words', () => {
    render(tab());
    expect(section().querySelectorAll('input, select, textarea, button, [role="combobox"], [title], [disabled]')).toHaveLength(0);
    expect(control('orgDivision').textContent).toBe('Fictional division 1');
    expect(control('company').textContent).toBe(COMPANY.label);
    expect(within(section()).getByText('Current assignment from 01-Jul-2026')).toBeTruthy();
    expect([...section().querySelectorAll('a')].map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      [T.assignmentViewOnlyLink, '/admin/personnel/emp-fictional/movement/new'], [messages.people.detail.movement.hireCorrection.action, '/admin/personnel/emp-fictional/movement/correct-hire'],
    ]);
  });

  it('hides a list field, and then its group, only without a list and without a value', () => {
    const none = Object.fromEntries(Object.keys(HIRED.labels).map((field) => [field, null])) as never;
    const noLists = Object.fromEntries(Object.keys(LISTS).map((category) => [category, []])) as never;
    render(tab({ labels: none, lists: noLists }));
    expect(layout().map(([heading, fields]) => [heading, fields!.length])).toEqual([['Organisation', 3], ['Job Assignment', 3]]);
    cleanup();
    // A value no list has any more is still shown, as it is stored.
    render(tab({ labels: { ...(none as object), orgTeam: 'old team' } as never, lists: noLists }));
    expect(layout()[2]).toEqual(['Other Assignment Details', [ORGANISATION_ASSIGNMENT_FIELD_IDS.orgTeam]]);
    expect(control('orgTeam').textContent).toBe('old team');
    cleanup();
    render(tab({ labels: none }));
    expect(layout().map(([, fields]) => fields!.length)).toEqual([6, 4, 4]);
    expect(control('orgBase').textContent).toBe(messages.people.detail.optionNotSet);
    cleanup();
    // The lists could not be read: nothing is hidden on a guess.
    render(tab({ labels: none, lists: null }));
    expect(layout().map(([, fields]) => fields!.length)).toEqual([6, 4, 4]);
  });

  it('says where the Business Group comes from, keeps the stored one when that cannot be read, and dates an ended assignment', () => {
    const cell = () => [...control('businessUnit').parentElement!.querySelectorAll('dd')].map((line) => line.textContent);
    render(tab({ businessGroup: { kind: 'set', value: 'Fictional Independent Group' } }));
    expect(cell()).toEqual(['Fictional Independent Group', G.derived]);
    cleanup();
    render(tab({ businessGroup: { kind: 'open', reason: 'pending' } }));
    expect(cell()).toEqual([G.pending, G.derived]);
    cleanup();
    render(tab({ businessGroup: { kind: 'unavailable' }, since: { from: '2026-07-01', open: false } }));
    expect(cell()).toEqual(['Fictional Group One', G.unavailable]);
    expect(within(section()).getByText('Last assignment from 01-Jul-2026')).toBeTruthy();
    cleanup();
    for (const businessGroup of [null, { kind: 'choose' }, { kind: 'kept' }] as TabProps['businessGroup'][]) {
      render(tab({ businessGroup, since: null }));
      expect(cell()).toEqual(['Fictional Group One']);
      expect(section().textContent).not.toMatch(/assignment from/);
      cleanup();
    }
  });
});

describe('the company correction', () => {
  const move = {
    step: 'move' as const, company: { id: 'co-2', name: 'Fictional Quay Pte Ltd' }, businessGroup: { kind: 'choose' as const },
    departments: [{ value: 'dp-9', label: 'Quay Sales' }], businessUnits: [{ value: 'bg-1', label: 'Fictional Group One' }],
    positions: [{ value: 'ps-9', label: 'Quay Clerk' }], locations: [{ value: 'lo-9', label: 'Quay (Q1)' }],
  };
  const correction = (state: Parameters<typeof CompanyCorrection>[0]['state']) => intl(<CompanyCorrection employmentId="emp-fictional" context={{ showCorrected: '1' }} state={state} />);
  const field = (name: string) => document.querySelector<HTMLSelectElement>(`[name="${name}"]`)!;
  const chosen = () => Object.fromEntries(['departmentId', 'businessUnitId', 'positionId', 'locationId'].map((name) => [name, field(name).value]));

  it('step 1 posts the name the page reads', () => {
    render(correction({ step: 'choose', companyId: 'co-1', companies: [{ value: 'co-1', label: COMPANY.label }, { value: 'co-2', label: 'Fictional Quay Pte Ltd' }] }));
    const box = document.querySelector('form')!;
    // The control's own name is `companyId`, which the page never read: Continue did nothing.
    expect([...new FormData(box).entries()]).toEqual([['showCorrected', '1'], ['companyChange', 'co-1']]);
  });

  it('a refusal keeps every choice, beside the buttons; the next answer replaces it', async () => {
    saveMovement.mockResolvedValueOnce('Fictional refusal.');
    render(correction(move));
    const user = userEvent.setup();
    expect(field('departmentId').required).toBe(true);
    for (const [name, value] of [['departmentId', 'dp-9'], ['businessUnitId', 'bg-1'], ['positionId', 'ps-9'], ['locationId', 'lo-9']]) await user.selectOptions(field(name), value);
    await user.click(screen.getByRole('button', { name: T.companyChangeSave }));
    expect((await screen.findByRole('alert')).textContent).toBe('Fictional refusal.');
    expect(chosen()).toEqual({ departmentId: 'dp-9', businessUnitId: 'bg-1', positionId: 'ps-9', locationId: 'lo-9' });
    expect(Object.fromEntries(saveMovement.mock.calls[0][1].entries())).toEqual({
      movementPage: 'company-correction', showCorrected: '1', from: '', employmentId: 'emp-fictional', newCompanyId: 'co-2',
      departmentId: 'dp-9', businessUnitId: 'bg-1', positionId: 'ps-9', locationId: 'lo-9',
    });
    await user.click(screen.getByRole('button', { name: T.companyChangeSave }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(chosen().departmentId).toBe('dp-9');
  });

  it('draws only the note that applies: the answer came with the page, so no room is kept for another', () => {
    const notes = () => [G.derived, G.unavailable].filter((words) => document.querySelector('form')!.textContent!.includes(words));
    for (const [businessGroup, expected] of [
      [{ kind: 'choose' }, []], [{ kind: 'set', value: 'Fictional Independent Group' }, [G.derived]], [{ kind: 'unavailable' }, [G.unavailable]],
    ] as const) {
      const view = render(correction({ ...move, businessGroup }));
      expect(notes(), businessGroup.kind).toEqual(expected);
      view.unmount();
    }
  });

  it('Group structure in use: no list that would be ignored, and none is posted', async () => {
    render(correction({ ...move, businessGroup: { kind: 'set', value: 'Fictional Independent Group' } }));
    expect(field('businessUnitId')).toBeNull();
    expect(document.querySelector('[data-business-group="set"]')!.textContent).toBe('Fictional Independent Group');
    await userEvent.selectOptions(field('departmentId'), 'dp-9');
    await userEvent.click(screen.getByRole('button', { name: T.companyChangeSave }));
    await waitFor(() => expect(saveMovement).toHaveBeenCalledTimes(1));
    expect(saveMovement.mock.calls[0][1].has('businessUnitId')).toBe(false);
  });

  it('asks first when Correct hire details below holds something that is not saved', async () => {
    let go: (() => void) | undefined;
    const release = registerUnsavedGuard({ isDirty: () => true, prompt: (proceed) => { go = proceed; } });
    try {
      render(correction(move));
      await userEvent.selectOptions(field('departmentId'), 'dp-9');
      await userEvent.click(screen.getByRole('button', { name: T.companyChangeSave }));
      expect(saveMovement).not.toHaveBeenCalled();
      await act(async () => { go!(); });
      await waitFor(() => expect(saveMovement).toHaveBeenCalledTimes(1));
      expect(chosen().departmentId).toBe('dp-9');
    } finally { release(); }
  });
});
