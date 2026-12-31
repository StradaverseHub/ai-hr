/**
 * Board df384f3d — THE REASONS OF A LEAVE TYPE ON THE SCREEN, rendered with the shipping catalogues and next-intl's onError
 * collected. What is saved and refused is in test/leave-type-reasons-df384f3d-{db,actions,applications}.test.ts; where things
 * stand on the page is measured in test/leave-type-reasons-df384f3d.browser.test.tsx.
 *
 *  §A the Reason setting on Application Rules: Required and Optional, the same list for both, what each says and posts, what is
 *     ticked, the message in the place of the count, what stays when HR looks at the other setting, the leave type nobody ticked a
 *     reason for (D3), a reason that is switched off, an account with none.
 *  §B the searchable list by keyboard and by pointer, and with many reasons.
 *  §C the application forms: what the field asks for each setting, what happens when the leave type changes, and that a
 *     choice the new leave type does not offer is never posted. Apply, edit, resubmit.
 *  §D six languages.
 * All names are invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn(), back: vi.fn(), forward: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => router, useSearchParams: () => new URLSearchParams(), usePathname: () => '/leave',
}));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';

import { LeaveTypeTabs, type LeaveTypeTabsData } from '../app/admin/leave-config/types/leave-type-tabs';
import type { SaveLeaveTypeTab } from '../app/admin/leave-config/types/tab-save';
import type { LeavePreview, LeaveTypeOption } from '../components/leave-duration-fields';
import { EditLeaveDialog } from '../components/leave/edit-leave-dialog';
import { LeaveReasonField } from '../components/leave/leave-reason-field';
import { RequestLeaveDialog } from '../components/leave/request-leave-dialog';
import type { LeaveTypeReasonOption } from '../core/leave-type-reasons';
import type { LeaveReasonRule } from '../lib/leave-reason-choice';
import { nothingChanges, workflowField } from './helpers/approval-workflow-field';

const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const errors: string[] = [];
const said = (locale: Locale, node: React.ReactNode) => (
  <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={CATALOGUES[locale]} onError={(e) => errors.push(String(e.message ?? e))}>{node}</NextIntlClientProvider>
);
beforeEach(() => { errors.length = 0; vi.clearAllMocks(); });
afterEach(() => { cleanup(); window.localStorage.clear(); expect(errors, 'every message has its words').toEqual([]); });

const NAMES = ['Family emergency', 'Funeral', 'Medical appointment', 'Moving house', 'Study or exam', 'Wedding'];
const idOf = (name: string) => `r-${name.toLowerCase().replace(/ /g, '-')}`;
const reasons = (ticked: string[] = [], off: string[] = [], names = NAMES): LeaveTypeReasonOption[] =>
  names.map((name) => ({ id: idOf(name), name, active: !off.includes(name), ticked: ticked.includes(name) }));

const LEAVE_TYPE = '0aaaaaaa-0000-4000-8000-0000000003ac';
const typeData = (over: Partial<LeaveTypeTabsData>): LeaveTypeTabsData => ({
  id: LEAVE_TYPE, name: 'Compassionate Leave', code: 'COMPASSION_FIC', description: null, paid: true, requiresDocument: false, mandatoryAfterDays: null, allowedMimeTypes: null,
  maxDocBytes: 10 * 1024 * 1024, employeeRemarkRequired: false, hrRemarkRequired: false, backdatingLimitDays: null, maxDaysPerLeaveYear: null, maxDaysPeriod: null, maxConsecutiveDays: null,
  maxConsecutiveUnit: null, minAdvanceDays: null, minAdvanceDayType: null, customMessages: null, dayTypeInclusion: null, color: null, icon: null, leaveUnit: 'day', yearCycleOverride: null, role: null,
  counting: 'working_days', perDateApproval: false, allowNegativeBalance: false, maxNegativeBalance: null,
  allowUnpaidLeave: false, employeeCancelApproved: false, cancelNoticeDays: 0, cancelAutoApprove: false, cancelNotify: false, rules: {}, ...over,
});
type Setting = LeaveReasonRule['setting'];
/** The Application Rules tab with the Reason setting stored as given. */
function mountCard(setting: Setting, options = reasons(), over: { locale?: Locale; data?: Partial<LeaveTypeTabsData> } = {}) {
  const save = vi.fn<SaveLeaveTypeTab>(async (input) => ({ ok: true, saved: input.cards.length }));
  const { container } = render(said(over.locale ?? 'en',
    <LeaveTypeTabs type={typeData({ employeeRemarkRequired: setting === 'required', reasonOptions: options, ...over.data })}
      sweep={{ leaveTypeName: 'Compassionate Leave', annualSwitch: 'on', otherAnnualLeaveTypeNames: [], earnedMethods: [], refusal: null, needsConfirming: false, notInUse: false }} checkNoBalanceAction={async () => ({ ok: true, employees: 0 })}
      approvalWorkflow={workflowField()} checkWorkflowAction={nothingChanges} openTab="application" view="application" leaveReasonsHref="/admin/leave-config/reasons"
      updateTypeAction={() => {}} setTypeRulesAction={() => {}} saveTabAction={save} />));
  return { save, container };
}
const saveBar = () => within(screen.getAllByTestId('tab-save-bar').find((bar) => !bar.closest('[hidden]'))!);
const pressSave = async () => {
  const button = saveBar().getByRole<HTMLButtonElement>('button', { name: en.admin.leave.save });
  await waitFor(() => expect(button.disabled, 'there is something to save').toBe(false));
  await userEvent.click(button);
};
const setting = () => within(screen.getByTestId('leave-reason-setting'));
const radio = (name: string) => setting().getByRole<HTMLInputElement>('radio', { name });
const search = () => setting().getByRole<HTMLInputElement>('combobox');
/** With none ticked there is no list of tags at all, so nothing stands empty. */
const tags = () => [...(screen.queryByTestId('leave-reason-tags')?.querySelectorAll('li') ?? [])].map((tag) => tag.textContent);
/** What the line under the box says. The unseen paragraphs only hold its room. */
const statusText = () => [...screen.getByTestId('leave-reason-status').querySelectorAll('p')].filter((p) => !p.classList.contains('invisible')).map((p) => p.textContent!.trim());
const listed = () => within(setting().getByRole('listbox')).getAllByRole('option').map((option) => [option.textContent, option.getAttribute('aria-selected')]);
const tick = async (name: string) => { if (!setting().queryByRole('listbox')) await userEvent.click(search()); await userEvent.click(within(setting().getByRole('listbox')).getByRole('option', { name })); };
/** What the one card that changed posts of the setting. */
const postedBy = async (save: ReturnType<typeof mountCard>['save']) => {
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  const [card, ...others] = save.mock.calls[0]![0].cards;
  expect(others).toEqual([]);
  const sent = Object.fromEntries((card as { entries: [string, string][] }).entries);
  // acf8325b — the reason is a card of its own, saved without the attachment.
  return { attachment: sent.requiresDocumentValue, setting: sent.leaveReasonSetting, ids: sent.leaveTypeReasonIds };
};

describe('§A the setting', () => {
  it('offers Required and Optional, with the same list for both, and says what employees will see', async () => {
    const { save } = mountCard('optional');
    expect(setting().getAllByRole('radio').map((input) => [input.closest('label')!.textContent, (input as HTMLInputElement).checked])).toEqual([['Required', false], ['Optional', true]]);
    expect(setting().getByRole('radiogroup', { name: 'Reason' })).toBeTruthy();
    const box = search();
    expect(statusText()).toEqual(['0 of 6 chosen. Manage the list in Leave Reasons. Employees see all active reasons and may leave it empty.']);
    expect(screen.queryByTestId('leave-reason-tags'), 'no empty room for tags').toBeNull();
    await tick('Wedding');
    expect(statusText()).toEqual(['1 of 6 chosen. Manage the list in Leave Reasons. Employees see only the chosen reasons and may leave it empty.']);
    expect(tags()).toEqual(['Wedding']);
    await userEvent.click(radio('Required'));
    expect(document.activeElement, 'the focus stays on the choice').toBe(radio('Required'));
    expect(search(), 'the very same box').toBe(box);
    expect([tags(), statusText()]).toEqual([['Wedding'], ['1 of 6 chosen. Manage the list in Leave Reasons.']]);
    await userEvent.click(radio('Optional'));
    await pressSave();
    expect(await postedBy(save)).toEqual({ attachment: undefined, setting: 'optional', ids: idOf('Wedding') });
  });

  it('the list stands straight under its label, and the tags under the box', async () => {
    mountCard('optional', reasons(['Funeral']));
    const picker = screen.getByTestId('leave-reason-picker');
    const seen = [...picker.children].filter((child) => !(child instanceof HTMLInputElement && child.type === 'hidden'));
    expect(seen.map((child) => child.tagName === 'LABEL' ? 'label' : child.contains(search()) ? 'box' : child.getAttribute('data-testid'))).toEqual(['label', 'box', 'leave-reason-status', 'leave-reason-tags']);
    expect(setting().getByRole('list', { name: 'Reasons employees can choose' })).toBe(screen.getByTestId('leave-reason-tags'));
  });

  it('Optional is saved with every tick taken away, and the whole list is posted as none', async () => {
    const { save } = mountCard('optional', reasons(['Wedding']));
    await userEvent.click(setting().getByRole('button', { name: 'Remove Wedding' }));
    expect(statusText()[0]).toContain('Employees see all active reasons and may leave it empty.');
    await pressSave();
    expect(await postedBy(save)).toEqual({ attachment: undefined, setting: 'optional', ids: '' });
  });

  it('Required draws the list of active reasons with the ticked ones as tags, counts them and links to Leave Reasons', async () => {
    const { save } = mountCard('optional');
    await userEvent.click(radio('Required'));
    expect(document.activeElement).toBe(radio('Required'));
    expect(search().getAttribute('placeholder')).toBe('Search reasons');
    expect(setting().getByText('Reasons employees can choose').getAttribute('for')).toBe(search().id);
    expect(statusText()).toEqual(['0 of 6 chosen. Manage the list in Leave Reasons.']);
    const link = within(screen.getByTestId('leave-reason-status')).getByRole('link', { name: 'Leave Reasons' });
    expect(link.getAttribute('href')).toBe('/admin/leave-config/reasons');
    await tick('Wedding');
    await tick('Funeral');
    expect(tags(), 'in the order of the list, not of the ticking').toEqual(['Funeral', 'Wedding']);
    expect(statusText()).toEqual(['2 of 6 chosen. Manage the list in Leave Reasons.']);
    expect(listed().filter(([, selected]) => selected === 'true').map(([name]) => name)).toEqual(['Funeral', 'Wedding']);
    await pressSave();
    expect(await postedBy(save)).toEqual({ attachment: undefined, setting: 'required', ids: `${idOf('Funeral')},${idOf('Wedding')}` });
  });

  it('D1: Required with none ticked is not saved; the message takes the place of the count and goes with the first tick', async () => {
    const { save } = mountCard('optional');
    await userEvent.click(radio('Required'));
    await pressSave();
    await waitFor(() => expect(statusText()).toEqual(['Choose at least one reason.']));
    expect(within(screen.getByTestId('leave-reason-status')).getByRole('alert').textContent).toBe('Choose at least one reason.');
    await waitFor(() => expect(document.activeElement, 'the search box is where it is put right').toBe(search()));
    expect(search().getAttribute('aria-invalid')).toBe('true');
    expect(search().getAttribute('aria-describedby')).toBe(screen.getByTestId('leave-reason-status').id);
    expect(save).not.toHaveBeenCalled();
    await tick('Wedding');
    expect(statusText()).toEqual(['1 of 6 chosen. Manage the list in Leave Reasons.']);
    expect(search().getAttribute('aria-invalid')).toBeNull();
    await pressSave();
    expect((await postedBy(save)).ids).toBe(idOf('Wedding'));
  });

  it('keeps the ticks while HR looks at the other setting, and Discard brings back what is stored', async () => {
    mountCard('required', reasons(['Funeral', 'Wedding']));
    expect(tags()).toEqual(['Funeral', 'Wedding']);
    await tick('Moving house');
    await userEvent.click(radio('Optional'));
    await userEvent.click(radio('Required'));
    expect(tags()).toEqual(['Funeral', 'Moving house', 'Wedding']);
    await userEvent.click(saveBar().getByRole('button', { name: en.admin.leave.discardChanges }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: en.admin.leave.discardChanges }));
    await waitFor(() => expect(tags()).toEqual(['Funeral', 'Wedding']));
    expect(radio('Required').checked).toBe(true);
  });

  it('opening the list and searching is no change: there is nothing to save', async () => {
    mountCard('required', reasons(['Funeral']));
    await userEvent.type(search(), 'wed');
    await userEvent.keyboard('{Escape}');
    expect(saveBar().getByRole<HTMLButtonElement>('button', { name: en.admin.leave.save }).disabled).toBe(true);
  });

  it('D3: a leave type that was Required before any could be ticked says what its applicants see, and saves its other fields', async () => {
    const { save, container } = mountCard('required', reasons());
    expect(statusText()).toEqual(['0 of 6 chosen. Manage the list in Leave Reasons. Until you choose, employees see all active reasons.']);
    await userEvent.click(container.querySelector('input[name="requiresDocumentValue"][value="required"]')!);
    await pressSave();
    expect(await postedBy(save), 'the attachment alone').toEqual({ attachment: 'required', setting: undefined, ids: undefined });
  });

  it('a ticked reason that was switched off is marked, can be taken away, and is not among the choices', async () => {
    mountCard('required', reasons(['Funeral', 'Wedding'], ['Wedding']));
    expect(tags()).toEqual(['Funeral', 'Wedding · Inactive']);
    expect(statusText(), 'only active ones count').toEqual(['1 of 5 chosen. Manage the list in Leave Reasons.']);
    await userEvent.click(search());
    expect(listed().map(([name]) => name)).not.toContain('Wedding');
    await userEvent.click(setting().getByRole('button', { name: 'Remove Wedding' }));
    expect(tags()).toEqual(['Funeral']);
  });

  it('an account with no active reason is told where to add one, and cannot be made Required', async () => {
    const { save } = mountCard('optional', reasons([], ['Funeral'], ['Funeral']));
    expect(statusText()).toEqual(['There are no active reasons. Add one in Leave Reasons first.']);
    await userEvent.click(radio('Required'));
    expect(statusText()).toEqual(['There are no active reasons. Add one in Leave Reasons first.']);
    await pressSave();
    await waitFor(() => expect(within(screen.getByTestId('leave-reason-status')).getByRole('alert').textContent).toBe('There are no active reasons. Add one in Leave Reasons first.'));
    expect(save).not.toHaveBeenCalled();
  });

  it('is on Application Rules for a No Balance leave type too', () => {
    mountCard('required', reasons(['Wedding']), { data: { entitlementType: 'none' } });
    expect(tags()).toEqual(['Wedding']);
  });
});

describe('§B the searchable list', () => {
  it('by keyboard: arrows go through it, Enter ticks and never saves, Escape closes, the focus stays in the box', async () => {
    const { save } = mountCard('required', reasons(['Funeral']));
    const user = userEvent.setup();
    await user.click(radio('Required'));
    await user.tab();
    // As it is read: the box, the link in the line under it, then the tags.
    expect(document.activeElement).toBe(search());
    expect([search().getAttribute('aria-expanded'), setting().queryByRole('listbox')], 'the focus alone does not open it').toEqual(['false', null]);
    const onIt = () => document.getElementById(search().getAttribute('aria-activedescendant') ?? '')?.textContent ?? null;
    await user.keyboard('{ArrowDown}');
    expect([search().getAttribute('aria-expanded'), onIt()]).toEqual(['true', 'Family emergency']);
    expect(search().getAttribute('aria-controls')).toBe(setting().getByRole('listbox').id);
    await user.keyboard('{ArrowUp}');
    expect(onIt(), 'from the first it goes round to the last').toBe('Wedding');
    await user.keyboard('{Enter}');
    expect(tags()).toEqual(['Funeral', 'Wedding']);
    await user.keyboard('{Enter}');
    expect(tags()).toEqual(['Funeral']);
    await user.keyboard('MOV');
    expect(listed()).toEqual([['Moving house', 'false']]);
    await user.keyboard('{Enter}');
    expect(tags()).toEqual(['Funeral', 'Moving house']);
    expect(document.activeElement).toBe(search());
    await user.keyboard('{Escape}');
    expect([setting().queryByRole('listbox'), search().value]).toEqual([null, '']);
    await user.keyboard('zzz');
    expect(setting().getByRole('status').textContent).toBe('No matching reason');
    await user.keyboard('{Enter}');
    expect(tags(), 'Enter with no match ticks nothing').toEqual(['Funeral', 'Moving house']);
    expect(save).not.toHaveBeenCalled();
    await user.tab();
    expect(document.activeElement).toBe(setting().getByRole('link', { name: 'Leave Reasons' }));
    expect(setting().queryByRole('listbox'), 'leaving the box closes the list, which would cover the link').toBeNull();
    await user.tab();
    expect(document.activeElement).toBe(setting().getByRole('button', { name: 'Remove Funeral' }));
  });

  it('a tag taken away by keyboard hands the focus to the next, then the one before, then the search box', async () => {
    mountCard('required', reasons(['Family emergency', 'Funeral', 'Wedding']));
    const user = userEvent.setup();
    const remove = (name: string) => setting().getByRole('button', { name: `Remove ${name}` });
    remove('Funeral').focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(remove('Wedding'));
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(remove('Family emergency'));
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(search());
    expect(tags()).toEqual([]);
  });

  it('shows, finds and ticks among many reasons', async () => {
    const many = Array.from({ length: 60 }, (_, i) => `Fictional reason ${String(i + 1).padStart(2, '0')}`);
    const { save } = mountCard('required', reasons(many.slice(0, 30), [], many));
    expect(tags()).toHaveLength(30);
    expect(statusText()).toEqual(['30 of 60 chosen. Manage the list in Leave Reasons.']);
    await userEvent.type(search(), 'reason 5');
    expect(listed()).toHaveLength(10);
    await tick('Fictional reason 57');
    expect(tags()).toHaveLength(31);
    await pressSave();
    expect((await postedBy(save)).ids!.split(','), 'the whole list goes in one field').toHaveLength(31);
  });
});

const ACTIVE = NAMES.map((name) => ({ id: idOf(name), name }));
const rule = (kind: Setting, ...ticked: string[]): LeaveReasonRule => ({ setting: kind, reasonIds: ticked.map(idOf) });
const PREVIEW: LeavePreview = { days: 1, balanceAvailable: 8, balanceAfter: 7, hasHalfScheduleDate: false, isEmergencySplit: false, dayRows: [{ date: '2026-12-28', status: 'working_day', days: 1 }] };
const TYPES: LeaveTypeOption[] = [
  { id: 'annual', label: 'Annual Leave', code: 'ANNUAL', durations: null, reasonRule: rule('optional') },
  { id: 'compassionate', label: 'Compassionate Leave', code: 'CPL', durations: null, reasonRule: rule('required', 'Funeral', 'Family emergency') },
  { id: 'training', label: 'Training Leave', code: 'TRN', durations: null, reasonRule: rule('required', 'Study or exam', 'Funeral') },
  { id: 'sick', label: 'Sick Leave', code: 'SICK', durations: null, reasonRule: rule('optional', 'Medical appointment') },
];
const reasonSelect = () => screen.queryByTestId<HTMLSelectElement>('leave-reason-select');
const optionsOf = (select: HTMLSelectElement) => [...select.options].map((option) => option.textContent);
const chooseType = (id: string) => userEvent.selectOptions(screen.getByRole('dialog').querySelector<HTMLSelectElement>('select[name="leaveTypeId"]')!, id);

describe('§C the application forms', () => {
  async function openApply(list: typeof ACTIVE | [] = ACTIVE) {
    const submit = vi.fn(async (_data: FormData) => ({ error: 'stop here' }));
    render(said('en', <RequestLeaveDialog types={TYPES} startDefault="2026-12-28" ownEmploymentId="own" submitAction={submit as never} previewAction={async () => PREVIEW} summaryAction={async () => ({ pending: 0, taken: 0, balance: 8, available: 8 })} reasons={list} />));
    await userEvent.click(screen.getByRole('button', { name: en.leave.requestLeave }));
    await screen.findByRole('dialog');
    return submit;
  }
  const send = async (submit: Awaited<ReturnType<typeof openApply>>) => {
    submit.mockClear();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.leave.submitRequest }));
    // The answer is shown and the form can be used again.
    await waitFor(() => { expect(screen.getByRole('alert').textContent).toBe('stop here'); expect(screen.getByRole('dialog').querySelector<HTMLFieldSetElement>('form > fieldset')!.disabled).toBe(false); });
    expect(submit).toHaveBeenCalledTimes(1);
    return submit.mock.calls[0]![0];
  };

  it('asks what the leave type asks, before the remark, and follows the leave type when it changes', async () => {
    const submit = await openApply();
    await chooseType('annual');
    expect(screen.getByText('Reason (optional)')).toBeTruthy();
    expect(optionsOf(reasonSelect()!)).toEqual(['Choose a reason', 'No reason', ...NAMES]);
    expect(reasonSelect()!.required).toBe(false);
    const remark = screen.getByRole('dialog').querySelector<HTMLInputElement>('[name="employeeRemark"]')!;
    expect(reasonSelect()!.compareDocumentPosition(remark) & Node.DOCUMENT_POSITION_FOLLOWING, 'Reason, then Employee remark').toBeTruthy();
    expect(screen.getByText('Employee remark (optional)')).toBeTruthy();
    await userEvent.selectOptions(reasonSelect()!, idOf('Wedding'));

    await chooseType('compassionate');
    const required = reasonSelect()!;
    expect([required.required, required.value], 'a choice it does not offer is gone').toEqual([true, '']);
    expect(optionsOf(required), 'only the ticked ones, and no "No reason"').toEqual(['Choose a reason', 'Family emergency', 'Funeral']);
    expect(remark.required, 'the remark is optional everywhere').toBe(false);
    const label = required.closest('label') ?? document.querySelector(`label[for="${required.id}"]`)!;
    expect(label.textContent).toContain('Reason');
    expect(label.textContent).not.toContain('optional');
    await userEvent.selectOptions(required, idOf('Funeral'));

    // Offered by the next one too: it stays.
    await chooseType('training');
    expect([reasonSelect()!.value, optionsOf(reasonSelect()!)]).toEqual([idOf('Funeral'), ['Choose a reason', 'Funeral', 'Study or exam']]);
    expect((await send(submit)).get('leaveReasonId')).toBe(idOf('Funeral'));

    // Optional with a reason ticked: only that one, and it may be left empty.
    await chooseType('sick');
    expect([reasonSelect()!.required, reasonSelect()!.value, optionsOf(reasonSelect()!)]).toEqual([false, '', ['Choose a reason', 'No reason', 'Medical appointment']]);
    expect(screen.getByText('Reason (optional)')).toBeTruthy();
    expect((await send(submit)).get('leaveReasonId'), 'the reason of the leave type before is not posted').toBe('');
    await userEvent.selectOptions(reasonSelect()!, idOf('Medical appointment'));
    expect((await send(submit)).get('leaveReasonId')).toBe(idOf('Medical appointment'));
  });

  it('a choice the leave type does not offer is never posted, and is back when the person goes back', async () => {
    const submit = await openApply();
    await chooseType('annual');
    await userEvent.selectOptions(reasonSelect()!, idOf('Wedding'));
    await chooseType('compassionate');
    // The browser asks for a reason first; the form itself would send nothing in its place.
    expect(new FormData(screen.getByRole('dialog').querySelector('form')!).get('leaveReasonId')).toBe('');
    await chooseType('annual');
    expect((await send(submit)).get('leaveReasonId')).toBe(idOf('Wedding'));
  });

  it('an account with no reasons has the typed box, required or optional', async () => {
    const submit = await openApply([]);
    const typed = () => screen.getByRole('dialog').querySelector<HTMLInputElement>('input[name="reason"]');
    await chooseType('annual');
    expect(typed()!.required).toBe(false);
    await userEvent.type(typed()!, 'Typed by hand');
    await chooseType('compassionate');
    expect([typed()!.required, typed()!.value]).toEqual([true, 'Typed by hand']);
    await chooseType('sick');
    expect([typed()!.required, typed()!.value], 'also where reasons were ticked once').toEqual([false, 'Typed by hand']);
    expect((await send(submit)).get('reason')).toBe('Typed by hand');
  });

  it('D3: a leave type with none ticked, or with none of them active, offers every active reason', () => {
    for (const kind of ['required', 'optional'] as const) for (const reasonIds of [[], ['r-switched-off']]) {
      render(said('en', <LeaveReasonField reasons={ACTIVE} rule={{ setting: kind, reasonIds }} />));
      expect(optionsOf(reasonSelect()!)).toEqual(['Choose a reason', ...(kind === 'optional' ? ['No reason'] : []), ...NAMES]);
      cleanup();
    }
  });

  it('edit: the recorded reason stays on its own leave type, ticked or not; on another it is asked again', async () => {
    render(said('en', <EditLeaveDialog leaveRequestId="request" types={TYPES.map(({ id, label, reasonRule }) => ({ id, label, durations: null, reasonRule }))} reasons={ACTIVE} submitAction={() => {}}
      current={{ leaveTypeId: 'compassionate', durationType: 'full_day', startDate: '2026-12-28', endDate: '2026-12-28', reason: 'Moving house', employeeRemark: null }} />));
    await userEvent.click(screen.getByRole('button', { name: en.leave.editButton }));
    await screen.findByRole('dialog');
    expect([reasonSelect()!.value, optionsOf(reasonSelect()!)]).toEqual(['keep', ['Choose a reason', 'Moving house (kept)', 'Family emergency', 'Funeral']]);
    await chooseType('training');
    expect([reasonSelect()!.value, optionsOf(reasonSelect()!)]).toEqual(['', ['Choose a reason', 'Funeral', 'Study or exam']]);
    await chooseType('annual');
    expect(reasonSelect()!.value, 'offered there under its own name').toBe(idOf('Moving house'));
    await chooseType('sick');
    expect([reasonSelect()!.value, optionsOf(reasonSelect()!)], 'Optional, and not among its reasons').toEqual(['', ['Choose a reason', 'No reason', 'Medical appointment']]);
    await chooseType('compassionate');
    expect(reasonSelect()!.value).toBe('keep');
  });

  it('edit: an application without a reason stays without one on an Optional leave type, and is asked on a Required one', () => {
    const field = (kind: LeaveReasonRule) => { render(said('en', <LeaveReasonField reasons={ACTIVE} rule={kind} current={{ reason: null }} />)); const value = reasonSelect()!.value; cleanup(); return value; };
    expect([field(rule('optional')), field(rule('required', 'Funeral'))]).toEqual(['none', '']);
  });

  it('resubmit: the note why the reason was not carried over is there while the leave type does not offer it', () => {
    const shows = (reason: string, kind: LeaveReasonRule) => {
      render(said('en', <LeaveReasonField reasons={ACTIVE} rule={kind} current={{ reason }} keep={false} note={<p>NOTE</p>} />));
      const seen = [reasonSelect()?.value ?? null, screen.queryByText('NOTE') != null];
      cleanup();
      return seen;
    };
    expect(shows('Moving house', rule('required', 'Funeral'))).toEqual(['', true]);
    expect(shows('Funeral', rule('required', 'Funeral'))).toEqual([idOf('Funeral'), false]);
    expect(shows('Moving house', rule('optional'))).toEqual([idOf('Moving house'), false]);
    expect(shows('Typed earlier', rule('optional'))).toEqual(['', true]);
    expect(shows('Moving house', rule('optional', 'Funeral'))).toEqual(['', true]);
  });
});

describe('§D six languages', () => {
  it.each(LOCALES)('%s: every setting, message and field has its words', async (locale) => {
    const words = CATALOGUES[locale] as typeof en, r = words.admin.leaveTypeReason;
    mountCard('optional', reasons(['Wedding'], ['Moving house']), { locale });
    expect(statusText()[0]).toContain(r.optionalChosen);
    await userEvent.click(setting().getByRole('button', { name: r.remove.replace('{name}', 'Wedding') }));
    expect(statusText()[0]).toContain(r.optionalAll);
    await tick('Wedding');
    await userEvent.click(radio(words.admin.leaveConfigTypes.step1Rules.required));
    expect(statusText()[0]).toContain(words.nav.leaveReasons);
    expect(statusText()[0]).toMatch(/1.*5|5.*1/);
    expect(statusText()[0]).not.toContain(r.optionalChosen);
    cleanup();
    for (const kind of [rule('required', 'Funeral'), rule('optional')]) {
      render(said(locale, <LeaveReasonField reasons={ACTIVE} rule={kind} />));
      expect(reasonSelect()!.options[0]!.textContent).toBe(words.leave.reasonChoose);
      expect(document.body.textContent).toContain(kind.setting === 'required' ? words.leave.fieldReasonRequired : words.leave.fieldReason);
      cleanup();
    }
  });
});
