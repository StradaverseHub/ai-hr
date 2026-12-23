/**
 * 0fad018e — CREATE AND EDIT SHARED LEAVE GROUP, RENDERED (app/admin/leave-config/shared-groups/group-form.tsx).
 *
 *  §A Create opens empty and Hidden; the summary follows every field as it is filled in;
 *  §B a mistake is said beside its field, before or after the save is sent, and everything typed stays;
 *  §C what a save sends: every field, every time, once; Edit saved without a change sends back exactly what it opened with;
 *  §D the leave type list: a type in another group is greyed out and names that group, Select all takes only the eligible
 *     types the search shows, and an archived member stays until it is removed;
 *  §E leaving with unsaved changes asks: links, reload, and the browser's own Back button;
 *  §F the note about leave that already counts towards the group;
 *  §G nothing moves: places kept for messages, and the list never re-sorts;
 *  §H every locale renders the page's own words.
 *
 * No database: what the service refuses is in test/0fad018e-shared-leave-group-service.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { SharedGroupForm, type SharedGroupFormValues } from '../app/admin/leave-config/shared-groups/group-form';
import type { SharedGroupTypeChoice } from '../app/admin/leave-config/shared-groups/type-picker';
import type { SaveSharedGroupResult } from '../app/admin/leave-config/shared-groups/actions';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
const g = en.admin.leave.sharedGroup;
const LIST = '/admin/leave-config/shared-groups';

/** Fictional leave types: names are examples only. */
const type = (id: string, name: string, over: Partial<SharedGroupTypeChoice> = {}): SharedGroupTypeChoice => ({ id, name, archived: false, heldBy: null, ...over });
const TYPES = [
  type('t-child', 'Child Sick Leave', { heldBy: 'Family Care' }),
  type('t-comp', 'Compassionate Leave'),
  type('t-marr', 'Marriage Leave'),
  type('t-pat', 'Paternity Leave'),
  type('t-study', 'Study Leave'),
];
const EMPTY: SharedGroupFormValues = { name: '', description: '', totalLimitDays: '', maxDaysPerApplication: '', essPlacement: 'hidden', leaveTypeIds: [] };
const SPECIAL: SharedGroupFormValues = {
  name: 'Special Leave', description: 'Approved special circumstances', totalLimitDays: '10.5', maxDaysPerApplication: '3',
  essPlacement: 'primary', leaveTypeIds: ['t-comp', 't-marr'],
};

type Options = { locale?: Locale; groupId?: string | null; initial?: SharedGroupFormValues; leaveTypes?: SharedGroupTypeChoice[]; applications?: number };
function mount({ locale = 'en', groupId = null, initial = EMPTY, leaveTypes = TYPES, applications = 0 }: Options = {}) {
  const saveAction = vi.fn<(fd: FormData) => Promise<SaveSharedGroupResult>>();
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale] as never}>
      <SharedGroupForm groupId={groupId} initial={initial} leaveTypes={leaveTypes} applications={applications} saveAction={saveAction} />
    </NextIntlClientProvider>,
  );
  return { saveAction };
}

const box = (name: string) => document.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
const errorOf = (name: string) => document.getElementById(`shared-group-${name}-error`)!;
const saveButton = () => screen.getByRole('button', { name: g.save });
const summary = () => screen.getByRole('region', { name: g.summary.title });
const summaryOf = (label: string) => within(summary()).getByText(label).nextElementSibling!.textContent;
const tick = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: new RegExp(`^${name}`) });
const shownTypes = () => screen.getAllByRole('checkbox').map((el) => (el as HTMLInputElement).value);
const chips = () => within(screen.getByTestId('shared-group-chips')).queryAllByRole('button').map((b) => b.getAttribute('aria-label'));
const sent = (saveAction: ReturnType<typeof mount>['saveAction'], call = 0) => [...saveAction.mock.calls[call][0].entries()];
const asked = () => vi.mocked(window.confirm);

beforeEach(() => {
  Object.values(router).forEach((fn) => fn.mockReset());
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  window.history.pushState(null, '', LIST);
  window.history.pushState(null, '', `${LIST}/new`);
});
afterEach(() => vi.restoreAllMocks());

describe('§A — Create opens empty, and the summary follows it', () => {
  it('has the four sections in order, starts Hidden with nothing chosen, and says nothing is wrong yet', () => {
    mount();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      `1. ${g.section.info}`, `2. ${g.section.allowance}`, `3. ${g.section.types}`, `4. ${g.section.display}`, g.summary.title,
    ]);
    expect(screen.getAllByRole('radio').map((r) => [(r as HTMLInputElement).value, (r as HTMLInputElement).checked])).toEqual([
      ['primary', false], ['secondary', false], ['hidden', true],
    ]);
    // Each choice says what it means.
    for (const text of Object.values(g.placementOptionHelp)) expect(screen.getByText(text)).toBeInTheDocument();
    // The calendar year and calendar day rules are on the page, and there is no period to choose.
    expect(screen.getByText(g.totalLimitHelp)).toBeInTheDocument();
    expect(screen.getByText(g.maxPerApplicationHelp)).toBeInTheDocument();
    expect(document.querySelectorAll('select')).toHaveLength(0);
    expect(screen.getAllByText(g.daysUnit)).toHaveLength(2);
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    expect(screen.queryByText(g.unsaved)).toBeNull();
    expect(screen.queryByTestId('shared-group-applications')).toBeNull();
  });

  it('the summary changes with every field', async () => {
    const user = userEvent.setup();
    mount();
    expect([g.nameLabel, g.summary.allowance, g.summary.maximum, 'Leave types (0)', g.placementLabel].map(summaryOf)).toEqual([
      g.summary.notEntered, g.summary.notEntered, g.maxPerApplicationBlank, g.typesNone, g.placementOption.hidden,
    ]);
    await user.type(box('name'), 'Special Leave');
    await user.type(box('totalLimitDays'), '10');
    await user.type(box('maxDaysPerApplication'), '1');
    await user.click(tick('Marriage Leave'));
    await user.click(tick('Compassionate Leave'));
    await user.click(screen.getByRole('radio', { name: new RegExp(`^${g.placementOption.primary}`) }));
    expect([g.nameLabel, g.summary.allowance, g.summary.maximum, 'Leave types (2)', g.placementLabel].map(summaryOf)).toEqual([
      'Special Leave', '10 days per employee', '1 day', 'Compassionate LeaveMarriage Leave', g.placementOption.primary,
    ]);
    expect(screen.getByTestId('shared-group-type-count')).toHaveTextContent('2 selected');
    expect(screen.getByText(g.unsaved)).toBeInTheDocument();
  });
});

describe('§B — a mistake is said beside its field and nothing typed is lost', () => {
  it('an empty form is not sent: each field that needs something says what', async () => {
    const user = userEvent.setup();
    const { saveAction } = mount();
    await user.click(saveButton());
    expect(errorOf('name')).toHaveTextContent(g.issue.nameRequired);
    expect(errorOf('totalLimitDays')).toHaveTextContent(g.issue.limitRequired);
    expect(errorOf('leaveTypeIds')).toHaveTextContent(g.issue.tooFewTypes);
    expect(errorOf('maxDaysPerApplication')).toBeEmptyDOMElement();
    expect(box('name')).toHaveFocus();
    expect(box('name')).toHaveAttribute('aria-invalid', 'true');
    expect(box('name').getAttribute('aria-describedby')).toContain('shared-group-name-error');
    expect(screen.getByRole('alert')).toHaveTextContent(g.checkFields);
    expect(saveAction).not.toHaveBeenCalled();
    // Correcting a field clears its own message and leaves the others.
    await user.type(box('name'), 'S');
    expect(errorOf('name')).toBeEmptyDOMElement();
    expect(errorOf('totalLimitDays')).toHaveTextContent(g.issue.limitRequired);
  });

  it.each([
    ['0', g.issue.limitNotPositive], ['-1', g.issue.limitNotPositive], ['ten', g.issue.limitNotPositive], ['1.555', g.issue.limitNotPositive],
    ['1000', g.issue.limitTooLarge.replace('{max}', '999')],
  ])('an allowance of %s is refused in place', async (typed, message) => {
    const user = userEvent.setup();
    const { saveAction } = mount({ groupId: 'g-1', initial: SPECIAL });
    await user.clear(box('totalLimitDays'));
    await user.type(box('totalLimitDays'), typed);
    await user.click(saveButton());
    expect(errorOf('totalLimitDays')).toHaveTextContent(message);
    expect(box('totalLimitDays')).toHaveValue(typed);
    expect(box('totalLimitDays')).toHaveFocus();
    expect(saveAction).not.toHaveBeenCalled();
  });

  it('a refusal from the server lands beside its field, with every typed value still there', async () => {
    const user = userEvent.setup();
    const { saveAction } = mount();
    const taken = 'A shared leave group named "Family Care" already exists.';
    saveAction.mockResolvedValueOnce({ ok: false, errors: { name: taken } });
    await user.type(box('name'), 'Family Care');
    await user.type(box('description'), 'For family');
    await user.type(box('totalLimitDays'), '10');
    await user.click(tick('Marriage Leave'));
    await user.click(tick('Study Leave'));
    await user.click(saveButton());
    await waitFor(() => expect(errorOf('name')).toHaveTextContent(taken));
    await waitFor(() => expect(box('name')).toHaveFocus());
    expect([box('name').value, box('description').value, box('totalLimitDays').value, box('maxDaysPerApplication').value]).toEqual(['Family Care', 'For family', '10', '']);
    expect([tick('Marriage Leave').checked, tick('Study Leave').checked, tick('Paternity Leave').checked]).toEqual([true, true, false]);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();

    // One that belongs to no field is said by the buttons.
    saveAction.mockResolvedValueOnce({ ok: false, errors: { form: g.errorNotFound } });
    await user.click(saveButton());
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(g.errorNotFound));
    expect(errorOf('name')).toBeEmptyDOMElement();
  });

  it('a request that fails says so and can be tried again', async () => {
    const user = userEvent.setup();
    const { saveAction } = mount({ groupId: 'g-1', initial: SPECIAL });
    saveAction.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ok: true, id: 'g-1' });
    await user.click(saveButton());
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(g.requestFailed));
    await user.click(saveButton());
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`${LIST}?saved=g-1`));
  });
});

describe('§C — what a save sends', () => {
  it('Create sends every field once, however often Save is pressed, and goes to the list', async () => {
    const user = userEvent.setup();
    const { saveAction } = mount();
    let answer!: (result: SaveSharedGroupResult) => void;
    saveAction.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await user.type(box('name'), 'Special Leave');
    await user.type(box('totalLimitDays'), '10');
    await user.click(tick('Marriage Leave'));
    await user.click(tick('Compassionate Leave'));
    const save = saveButton();
    fireEvent.submit(save.closest('form')!);
    fireEvent.submit(save.closest('form')!);
    expect(saveAction).toHaveBeenCalledTimes(1);
    expect(sent(saveAction)).toEqual([
      ['name', 'Special Leave'], ['description', ''], ['totalLimitDays', '10'], ['maxDaysPerApplication', ''], ['essPlacement', 'hidden'],
      ['leaveTypeIds', 't-comp'], ['leaveTypeIds', 't-marr'],
    ]);
    await act(async () => { answer({ ok: true, id: 'g-new' }); });
    // The form added a Back entry when it was changed; the list takes its place.
    await waitFor(() => expect(router.replace.mock.calls).toEqual([[`${LIST}?saved=g-new`]]));
    expect(router.push).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
    // Saved: leaving asks nothing.
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(false);
  });

  it('Edit saved without a change sends back exactly what it opened with', async () => {
    const user = userEvent.setup();
    const archived = [...TYPES, type('t-old', 'Unpaid Family Leave', { archived: true })];
    const initial = { ...SPECIAL, leaveTypeIds: ['t-comp', 't-marr', 't-old'] };
    const { saveAction } = mount({ groupId: 'g-1', initial, leaveTypes: archived });
    saveAction.mockResolvedValue({ ok: true, id: 'g-1' });
    expect(screen.queryByText(g.unsaved)).toBeNull();
    await user.click(saveButton());
    await waitFor(() => expect(router.push.mock.calls).toEqual([[`${LIST}?saved=g-1`]]));
    expect(sent(saveAction)).toEqual([
      ['id', 'g-1'], ['name', 'Special Leave'], ['description', 'Approved special circumstances'], ['totalLimitDays', '10.5'],
      ['maxDaysPerApplication', '3'], ['essPlacement', 'primary'], ['leaveTypeIds', 't-comp'], ['leaveTypeIds', 't-marr'], ['leaveTypeIds', 't-old'],
    ]);
  });

  it('an emptied maximum is sent as empty, never as zero', async () => {
    const user = userEvent.setup();
    const { saveAction } = mount({ groupId: 'g-1', initial: SPECIAL });
    saveAction.mockResolvedValue({ ok: true, id: 'g-1' });
    await user.clear(box('maxDaysPerApplication'));
    expect(summaryOf(g.summary.maximum)).toBe(g.maxPerApplicationBlank);
    await user.click(saveButton());
    await waitFor(() => expect(saveAction).toHaveBeenCalledTimes(1));
    expect(saveAction.mock.calls[0][0].get('maxDaysPerApplication')).toBe('');
  });
});

describe('§D — choosing the leave types', () => {
  it('a type in another group is greyed out and names that group', async () => {
    const user = userEvent.setup();
    mount();
    const taken = tick('Child Sick Leave');
    expect(taken).toBeDisabled();
    const reason = 'Already assigned to Family Care. Each leave type can only belong to one shared group.';
    expect(document.getElementById(taken.getAttribute('aria-describedby')!)).toHaveTextContent(reason);
    await user.click(taken);
    expect(taken.checked).toBe(false);
    expect(chips()).toEqual([]);
  });

  it('Select all takes only the eligible types the search shows, and adds to what was chosen', async () => {
    const user = userEvent.setup();
    mount({ leaveTypes: [...TYPES, type('t-mat', 'Maternity Leave'), type('t-mil', 'Military Service')] });
    await user.click(tick('Study Leave'));
    const search = screen.getByRole('searchbox', { name: g.typesSearch });
    await user.type(search, 'LEAVE');
    expect(shownTypes()).toEqual(['t-child', 't-comp', 't-marr', 't-pat', 't-study', 't-mat']);
    await user.clear(search);
    await user.type(search, 'ma');
    expect(shownTypes()).toEqual(['t-marr', 't-mat']);
    const all = screen.getByRole('button', { name: g.typesSelectShown });
    await user.click(all);
    expect(chips()).toEqual(['Remove Marriage Leave', 'Remove Study Leave', 'Remove Maternity Leave']);
    // Nothing more to add: the control keeps its place.
    expect(all).toBeDisabled();
    await user.clear(search);
    await user.click(all);
    expect(chips()).toEqual(['Compassionate', 'Marriage', 'Paternity', 'Study', 'Maternity'].map((name) => `Remove ${name} Leave`).concat('Remove Military Service'));
    expect(tick('Child Sick Leave').checked).toBe(false);
    await user.type(search, 'nothing like it');
    expect(screen.getByText(en.common.noSearchResults)).toBeInTheDocument();
    // Enter in the search does not save the group.
    await user.type(search, '{Enter}');
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
  });

  it('a chip removes its type', async () => {
    const user = userEvent.setup();
    mount({ groupId: 'g-1', initial: SPECIAL });
    expect(chips()).toEqual(['Remove Compassionate Leave', 'Remove Marriage Leave']);
    await user.click(screen.getByRole('button', { name: 'Remove Marriage Leave' }));
    expect(chips()).toEqual(['Remove Compassionate Leave']);
    expect(tick('Marriage Leave').checked).toBe(false);
    expect(screen.getByTestId('shared-group-type-count')).toHaveTextContent('1 selected');
  });

  it('an archived member says Inactive, stays chosen, and Select all never adds one back', async () => {
    const user = userEvent.setup();
    mount({ groupId: 'g-1', initial: { ...SPECIAL, leaveTypeIds: ['t-comp', 't-marr', 't-old'] }, leaveTypes: [...TYPES, type('t-old', 'Unpaid Family Leave', { archived: true })] });
    const old = tick('Unpaid Family Leave');
    expect(old).toBeEnabled();
    expect(old.checked).toBe(true);
    expect(within(old.closest('li')!).getByText(g.inactive)).toBeInTheDocument();
    expect(within(screen.getByTestId('shared-group-chips')).getByText(g.inactive)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove Unpaid Family Leave' }));
    await user.click(screen.getByRole('button', { name: g.typesSelectShown }));
    expect(old.checked).toBe(false);
    // Until it is saved the choice can be taken back by hand.
    await user.click(old);
    expect(chips()).toContain('Remove Unpaid Family Leave');
  });
});

describe('§E — leaving with unsaved changes asks first', () => {
  const plainLink = () => {
    const link = document.createElement('a');
    link.href = '#elsewhere';
    document.body.append(link);
    return link;
  };

  it('asks on a link and on reload once something changed, and not before or after', async () => {
    const user = userEvent.setup();
    mount({ groupId: 'g-1', initial: SPECIAL });
    const link = plainLink();
    const reload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    fireEvent.click(link);
    expect(asked()).not.toHaveBeenCalled();
    expect(reload()).toBe(false);

    await user.type(box('name'), '!');
    expect(reload()).toBe(true);
    const cancel = screen.getByRole('link', { name: g.cancel });
    expect(cancel).toHaveAttribute('href', LIST);
    expect(fireEvent.click(cancel), 'staying keeps the page').toBe(false);
    expect(asked().mock.calls).toEqual([[g.leaveUnsaved]]);
    expect(box('name')).toHaveValue('Special Leave!');

    // Back to what was opened: nothing is unsaved.
    await user.type(box('name'), '{Backspace}');
    fireEvent.click(link);
    expect(asked()).toHaveBeenCalledTimes(1);
    expect(reload()).toBe(false);
    link.remove();
  });

  // Counted by a listener that is there before the form's own: the form stops the event it answers, so one added later
  // would never hear of it.
  let moves = 0;
  const countMove = () => { moves += 1; };
  beforeEach(() => { moves = 0; window.addEventListener('popstate', countMove, true); });
  afterEach(() => window.removeEventListener('popstate', countMove, true));
  const back = async () => {
    const before = moves;
    window.history.back();
    await waitFor(() => expect(moves).toBeGreaterThan(before));
  };

  it("asks on the browser's Back button: staying keeps the form, leaving goes to the page before it", async () => {
    const user = userEvent.setup();
    mount();
    await user.type(box('name'), 'Special');
    await back();
    expect(asked().mock.calls).toEqual([[g.leaveUnsaved]]);
    expect(window.location.pathname).toBe(`${LIST}/new`);
    expect(box('name')).toHaveValue('Special');

    // Asked again the next time, not only once.
    asked().mockReturnValue(true);
    await back();
    expect(asked()).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(window.location.pathname).toBe(LIST));
  });

  it('Back from an unchanged form asks nothing', async () => {
    mount();
    await back();
    expect(asked()).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe(LIST);
  });

  it('Back after the changes were taken back asks nothing and goes on', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(box('name'), 'S');
    await user.type(box('name'), '{Backspace}');
    await back();
    expect(asked()).not.toHaveBeenCalled();
    await waitFor(() => expect(window.location.pathname).toBe(LIST));
  });
});

describe('§F — a group that leave already counts towards', () => {
  it('says how many applications before the save, and stands out only for a change that matters to them', async () => {
    const user = userEvent.setup();
    const { saveAction } = mount({ groupId: 'g-1', initial: SPECIAL, applications: 14 });
    saveAction.mockResolvedValue({ ok: true, id: 'g-1' });
    const note = screen.getByTestId('shared-group-applications');
    expect(note).toHaveTextContent('14 pending or approved applications count towards this group');
    expect(note).not.toHaveAttribute('data-changed');
    await user.type(box('name'), '!');
    await user.type(box('description'), '.');
    await user.click(screen.getByRole('radio', { name: new RegExp(`^${g.placementOption.hidden}`) }));
    expect(note).not.toHaveAttribute('data-changed');
    await user.click(tick('Study Leave'));
    expect(note).toHaveAttribute('data-changed', 'true');
    await user.click(tick('Study Leave'));
    expect(note).not.toHaveAttribute('data-changed');
    await user.type(box('totalLimitDays'), '5');
    expect(note).toHaveAttribute('data-changed', 'true');
    // Information only: it never stops the save.
    await user.click(saveButton());
    await waitFor(() => expect(saveAction).toHaveBeenCalledTimes(1));
  });
});

describe('§G — the form holds still while it is filled in', () => {
  it('every field keeps a line for its message, the chips and the list keep one height, and rows never move', async () => {
    const user = userEvent.setup();
    mount();
    for (const name of ['name', 'description', 'totalLimitDays', 'maxDaysPerApplication', 'leaveTypeIds']) expect(errorOf(name).className, name).toContain('min-h-5');
    expect(screen.getByTestId('shared-group-chips').className).toMatch(/(^| )h-\[/);
    expect(tick('Study Leave').closest('ul')!.className).toMatch(/(^| )h-80( |$)/);
    const before = shownTypes();
    const chipsBox = screen.getByTestId('shared-group-chips');
    await user.click(tick('Study Leave'));
    await user.click(tick('Compassionate Leave'));
    expect(shownTypes()).toEqual(before);
    expect(screen.getByTestId('shared-group-chips')).toBe(chipsBox);
    expect(screen.getByRole('button', { name: g.typesSelectShown })).toBeInTheDocument();
  });
});

describe('§H — every locale renders the page\'s own words', () => {
  it.each(Object.keys(CATALOGUES) as Locale[])('%s', async (locale) => {
    const user = userEvent.setup();
    mount({ locale, groupId: 'g-1', initial: { ...SPECIAL, leaveTypeIds: ['t-comp'] }, applications: 2 });
    const sg = CATALOGUES[locale].admin.leave.sharedGroup;
    for (const text of [sg.allowanceHelp, sg.typesHelp, sg.placementHelp, sg.summary.live]) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText(sg.typeTaken.replace('{group}', 'Family Care'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: sg.save }));
    expect(errorOf('leaveTypeIds')).toHaveTextContent(sg.issue.tooFewTypes);
    expect(screen.getByRole('alert')).toHaveTextContent(sg.checkFields);
    // No raw message key, and no English left on a translated page.
    expect(document.body.textContent).not.toMatch(/admin\.leave\.sharedGroup|sharedGroup\.\w+|\{\w+\}/);
    if (locale !== 'en') for (const text of [g.section.types, g.summary.title, g.save, g.typesSelectShown]) expect(document.body.textContent).not.toContain(text);
  });
});
