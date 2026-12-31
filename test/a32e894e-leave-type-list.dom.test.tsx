/**
 * Board a32e894e revision 4 — the Leave Configuration LIST, rendered on the real components with the shipping catalogues.
 * The server actions are stand-ins here; their rules are pinned in test/a32e894e-leave-type-delete-rule.test.ts and
 * test/a32e894e-leave-type-screens-read-budget.test.ts. Sizes, themes and the phone are measured in a real browser in
 * test/a32e894e-leave-type-screens-rendered.test.ts.
 *
 * It replaces the tests of the rail that stood beside the leave type (its groups, its fold, its removed list), which is gone.
 *
 *  §A one list in the server's order, with every control on every row; only the name is a link to the leave type;
 *  §B the search (name or code, case and accents) and the status filter; what an empty result says;
 *  §C the switch: off asks first and says what happens; it moves only when the server accepts; a refusal says why;
 *     back on saves at once; a switched row stays where it is;
 *  §D Delete: the server's verdict first, "This can't be undone." or the reason; focus after it;
 *  §E Duplicate: its own name and code, a refusal shown in the dialog, then the new leave type's screen;
 *  §F "+ Add Leave" opens the create form, which asks for no category;
 *  §G an older `#type-<id>` link opens the leave type's own address, and an older `?duplicate=` one that row's prompt (10581fd1);
 *  §H a page the Back button restores is drawn again;
 *  §I all six languages.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import { foldForSearch, matchesLeaveTypeSearch } from '../lib/leave-type-search';
import { LEAVE_CATEGORIES, LEAVE_CATEGORY_LABEL_KEYS } from '../lib/leave-category';
import { AddLeaveTypeCancel } from '../components/leave-type-add-dialog';
import { LeaveTypeAddButton, LeaveTypeList, type LeaveTypeListRow } from '../app/admin/leave-config/types/leave-type-list';

const edge = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  archive: vi.fn(),
  remove: vi.fn(),
  duplicate: vi.fn(),
  inactiveCheck: vi.fn(),
  deleteCheck: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => edge.router, usePathname: () => '/admin/leave-config/types', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/app/admin/actions', () => ({ archiveLeaveTypeAction: edge.archive, deleteLeaveTypeAction: edge.remove, duplicateLeaveTypeAction: edge.duplicate }));
vi.mock('../app/admin/leave-config/types/leave-type-check-actions', () => ({ checkLeaveTypeInactiveAction: edge.inactiveCheck, checkLeaveTypeDeleteAction: edge.deleteCheck }));
vi.mock('sonner', () => ({ toast: { success: edge.toast, error: vi.fn() } }));

/** Off `process.cwd()`: the jsdom project rewrites `import.meta.url` to an http URL. */
const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');
const CATALOGUES = { en, ms, ta, th, vi: viMessages, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
const LEAVE = en.admin.leave;
const LIST = en.admin.leaveTypeList;
const STATUS = en.admin.leaveConfigTypes.status;

const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (n: number, name: string, code: string, extra: Partial<LeaveTypeListRow> = {}): LeaveTypeListRow => ({
  id: idOf(n), name, code, archived: false, color: null, icon: null, reachesNobody: false, balanceSourceName: null, earnedNotCopied: false, ...extra,
});
/** The server's order: active A–Z, then inactive A–Z. */
const ROWS = () => [
  row(1, 'Annual Leave', 'AL', { earnedNotCopied: true }),
  row(2, 'Cutí Khas', 'CK', { reachesNobody: true }),
  row(3, 'Sick Leave', 'SL'),
  row(4, 'Study Leave', 'STUDY', { balanceSourceName: 'Annual Leave' }),
  row(5, 'Old Exam Leave', 'OEX', { archived: true }),
];
const ADDRESS = '/admin/leave-config/types';

const view = (rows: LeaveTypeListRow[], loc: Locale = 'en', onError: (e: unknown) => void = () => {}) => (
  <NextIntlClientProvider locale={loc} messages={CATALOGUES[loc]} timeZone="Asia/Kuala_Lumpur" onError={onError}>
    <LeaveTypeList rows={rows} />
  </NextIntlClientProvider>
);
const names = () => screen.queryAllByTestId(/^leave-type-open-/).map((a) => a.textContent);
const rowOf = (name: string) => screen.getByRole('link', { name }).closest('tr') as HTMLTableRowElement;
const switchOf = (name: string) => screen.getByRole('switch', { name }) as HTMLInputElement;
/** The word a sighted reader sees beside the switch: the other one keeps its place but is hidden. */
const wordOf = (name: string) =>
  [...within(rowOf(name)).getByTestId('leave-type-status-word').children].filter((w) => !w.classList.contains('invisible')).map((w) => w.textContent);
const fill = (text: string, values: Record<string, string>) => Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), text);

beforeEach(() => {
  for (const f of [edge.router.push, edge.router.replace, edge.archive, edge.remove, edge.duplicate, edge.inactiveCheck, edge.deleteCheck, edge.toast]) f.mockReset();
  edge.archive.mockResolvedValue({ ok: true });
  edge.remove.mockResolvedValue({ ok: true, navigate: ADDRESS });
  edge.inactiveCheck.mockResolvedValue({ ok: true, pendingApplications: 0 });
  edge.deleteCheck.mockResolvedValue({ allowed: true });
  window.history.replaceState(null, '', ADDRESS);
});
afterEach(() => cleanup());

describe('§A one list, the same controls on every row', () => {
  it('keeps the server order, with name, code, status word and three buttons on every row', () => {
    render(view(ROWS()));
    expect(names()).toEqual(['Annual Leave', 'Cutí Khas', 'Sick Leave', 'Study Leave', 'Old Exam Leave']);
    for (const r of ROWS()) {
      const line = rowOf(r.name);
      expect(line).toHaveTextContent(r.code);
      expect(switchOf(r.name).checked).toBe(!r.archived);
      expect(wordOf(r.name)).toEqual([r.archived ? STATUS.inactive : STATUS.active]);
      const actions = within(within(line).getByTestId('leave-type-actions'));
      expect([...actions.getByRole('link').parentElement!.children].map((b) => b.textContent)).toEqual([LEAVE.edit, en.admin.leaveConfigTypes.duplicate.button, LEAVE.delete]);
    }
  });

  it('draws no category, no removed list and no second Add', () => {
    render(view(ROWS()));
    for (const c of LEAVE_CATEGORIES) expect(screen.queryByText(LEAVE[LEAVE_CATEGORY_LABEL_KEYS[c] as keyof typeof LEAVE] as string)).toBeNull();
    expect(screen.queryByText(/removed/i)).toBeNull();
    expect(screen.queryByText(/restore/i)).toBeNull();
  });

  it('opens the leave type by its name and by Edit, and nothing around the switch or the buttons is a link', () => {
    render(view(ROWS()));
    const href = `${ADDRESS}?leaveType=${idOf(3)}`;
    expect(screen.getByRole('link', { name: 'Sick Leave' })).toHaveAttribute('href', href);
    expect(screen.getByRole('link', { name: fill(LIST.editNamed, { name: 'Sick Leave' }) })).toHaveAttribute('href', href);
    const [, status, actions] = [...rowOf('Sick Leave').cells];
    expect(status.querySelector('a')).toBeNull();
    expect(actions.querySelectorAll('a')).toHaveLength(1);
    for (const button of within(actions).getAllByRole('button')) expect(button.closest('a')).toBeNull();
  });

  it('shows "Reaches nobody" beside the status word of the leave type it is about, and only there', () => {
    render(view(ROWS()));
    const warnings = screen.getAllByTestId('leave-type-reaches-nobody');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toHaveTextContent(LEAVE.workspaceReachesNobody);
    expect(warnings[0]!.closest('td')).toBe(rowOf('Cutí Khas').cells[1]);
  });
});

describe('§B search and filter', () => {
  it('matches a name or a code, ignoring case and accents; blank matches everything', () => {
    expect(matchesLeaveTypeSearch({ name: 'Annual Leave', code: 'AL' }, 'annual')).toBe(true);
    expect(matchesLeaveTypeSearch({ name: 'Study Leave', code: 'STUDY' }, 'stu')).toBe(true);
    expect(matchesLeaveTypeSearch({ name: 'Cutí Khas', code: 'CK' }, 'cuti')).toBe(true);
    expect(matchesLeaveTypeSearch({ name: 'Sick Leave', code: 'SL' }, 'maternity')).toBe(false);
    expect(matchesLeaveTypeSearch({ name: 'Sick Leave', code: 'SL' }, '   ')).toBe(true);
    expect(foldForSearch('  ÉCOLE ')).toBe('ecole');
  });

  it('narrows the list as it is typed, finds inactive ones, and says when nothing matches', async () => {
    const user = userEvent.setup();
    render(view(ROWS()));
    const box = screen.getByRole('searchbox', { name: LEAVE.workspaceSearchLabel });
    await user.type(box, 'cuti');
    expect(names()).toEqual(['Cutí Khas']);
    await user.clear(box);
    await user.type(box, 'oex');
    expect(names()).toEqual(['Old Exam Leave']);
    await user.clear(box);
    await user.type(box, 'no such leave');
    expect(names()).toEqual([]);
    expect(screen.getByRole('status')).toHaveTextContent(LEAVE.workspaceSearchNoMatch);
  });

  it('filters by status, starting on all', async () => {
    const user = userEvent.setup();
    render(view(ROWS()));
    const filter = screen.getByRole('combobox', { name: LIST.filterLabel });
    expect(filter).toHaveDisplayValue('Status: All');
    await user.selectOptions(filter, 'inactive');
    expect(names()).toEqual(['Old Exam Leave']);
    await user.selectOptions(filter, 'active');
    expect(names()).toEqual(['Annual Leave', 'Cutí Khas', 'Sick Leave', 'Study Leave']);
  });

  it('says how to start when there is no leave type at all', () => {
    render(view([]));
    expect(screen.getByRole('status')).toHaveTextContent(LIST.empty);
  });
});

describe('§C the Active / Inactive switch', () => {
  const makeInactive = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(switchOf(name));
    return within(await screen.findByRole('alertdialog', { name: fill(LIST.inactiveTitle, { name }) }));
  };

  it('asks before switching off, says how many applications wait, and moves only after the server accepts', async () => {
    const user = userEvent.setup();
    edge.inactiveCheck.mockResolvedValue({ ok: true, pendingApplications: 2 });
    let accept: (r: { ok: true }) => void = () => {};
    edge.archive.mockReturnValue(new Promise((done) => { accept = done; }));
    render(view(ROWS()));
    const dialog = await makeInactive(user, 'Sick Leave');
    expect(edge.inactiveCheck).toHaveBeenCalledExactlyOnceWith(idOf(3));
    expect(dialog.getByText(/All past records stay\./)).toHaveTextContent(`${LIST.inactiveBody} ${fill(LIST.inactivePending, { count: '2' })}`);
    expect(edge.archive).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: LIST.makeInactive }));
    const posted = edge.archive.mock.calls[0]![0] as FormData;
    expect([posted.get('id'), posted.get('archived')]).toEqual([idOf(3), 'true']);
    expect(switchOf('Sick Leave').checked, 'still on while the server is asked').toBe(true);
    await act(async () => accept({ ok: true }));
    expect(switchOf('Sick Leave').checked).toBe(false);
    expect(wordOf('Sick Leave')).toEqual([STATUS.inactive]);
    expect(edge.router.replace).toHaveBeenCalledExactlyOnceWith(ADDRESS, { scroll: false });
    await waitFor(() => expect(switchOf('Sick Leave')).toHaveFocus());
  });

  it('says nothing about waiting applications when there are none, and stops counting above a thousand', async () => {
    const user = userEvent.setup();
    render(view(ROWS()));
    const none = await makeInactive(user, 'Sick Leave');
    expect(none.getByText(LIST.inactiveBody)).toBeVisible();
    await user.click(none.getByRole('button', { name: LEAVE.cancel }));
    edge.inactiveCheck.mockResolvedValue({ ok: true, pendingApplications: 1001 });
    const many = await makeInactive(user, 'Sick Leave');
    expect(many.getByText(/1,000\+/)).toBeVisible();
  });

  it('Cancel changes nothing', async () => {
    const user = userEvent.setup();
    render(view(ROWS()));
    const dialog = await makeInactive(user, 'Annual Leave');
    await user.click(dialog.getByRole('button', { name: LEAVE.cancel }));
    expect(edge.archive).not.toHaveBeenCalled();
    expect(switchOf('Annual Leave').checked).toBe(true);
    await waitFor(() => expect(switchOf('Annual Leave')).toHaveFocus());
  });

  it('a refusal leaves the switch where it was and says why', async () => {
    const user = userEvent.setup();
    edge.archive.mockResolvedValue({ ok: false, error: LIST.reason.replacementInUse });
    render(view(ROWS()));
    await user.click((await makeInactive(user, 'Sick Leave')).getByRole('button', { name: LIST.makeInactive }));
    const notice = within(await screen.findByRole('alertdialog', { name: fill(LIST.switchRefusedTitle, { name: 'Sick Leave' }) }));
    expect(notice.getByText(LIST.reason.replacementInUse)).toBeVisible();
    expect(notice.getAllByRole('button').map((b) => b.textContent)).toEqual([LIST.close]);
    await user.click(notice.getByRole('button', { name: LIST.close }));
    expect(switchOf('Sick Leave').checked).toBe(true);
    expect(edge.router.replace).not.toHaveBeenCalled();
  });

  // 565e61c4 — nothing else says it since the Review & Activate page is gone.
  it('switching on what cannot work is refused with the reason', async () => {
    const user = userEvent.setup();
    const error = fill(LIST.reason.notReady, { checks: en.admin.leaveConfigTypes.review.checkText.minDaysAboveMaxConsecutive });
    edge.archive.mockResolvedValue({ ok: false, error });
    const inactive = ROWS()[4]!;
    render(view(ROWS()));
    const control = screen.getAllByRole('switch').find((el) => !(el as HTMLInputElement).checked) as HTMLInputElement;
    await user.click(control);
    const notice = within(await screen.findByRole('alertdialog', { name: fill(LIST.switchRefusedTitle, { name: inactive.name }) }));
    expect(notice.getByText(error)).toBeVisible();
    await user.click(notice.getByRole('button', { name: LIST.close }));
    expect(control.checked, 'still inactive').toBe(false);
    expect(edge.archive.mock.calls.map(([fd]) => [(fd as FormData).get('id'), (fd as FormData).get('archived')])).toEqual([[inactive.id, 'false']]);
  });

  it('a lost connection is a message, not silence, and the switch can be tried again', async () => {
    const user = userEvent.setup();
    edge.inactiveCheck.mockRejectedValueOnce(new Error('fictional network failure'));
    render(view(ROWS()));
    await user.click(switchOf('Sick Leave'));
    const notice = within(await screen.findByRole('alertdialog'));
    expect(notice.getByText(LIST.checkFailed)).toBeVisible();
    await user.click(notice.getByRole('button', { name: LIST.close }));
    await makeInactive(user, 'Sick Leave');
    expect(edge.inactiveCheck).toHaveBeenCalledTimes(2);
  });

  it('switching on saves at once, with no question', async () => {
    const user = userEvent.setup();
    render(view(ROWS()));
    await user.click(switchOf('Old Exam Leave'));
    await waitFor(() => expect(switchOf('Old Exam Leave').checked).toBe(true));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(edge.inactiveCheck).not.toHaveBeenCalled();
    expect((edge.archive.mock.calls[0]![0] as FormData).get('archived')).toBe('false');
  });

  it('a switched row stays where it is, also under a filter, until the list is filtered again', async () => {
    const user = userEvent.setup();
    const { rerender } = render(view(ROWS()));
    const filter = screen.getByRole('combobox', { name: LIST.filterLabel });
    await user.selectOptions(filter, 'active');
    await user.click((await makeInactive(user, 'Annual Leave')).getByRole('button', { name: LIST.makeInactive }));
    // The page is drawn again: the server now sends Annual Leave last, inactive.
    const after = ROWS();
    rerender(view([...after.slice(1, 4), { ...after[0]!, archived: true }, after[4]!]));
    expect(names()).toEqual(['Annual Leave', 'Cutí Khas', 'Sick Leave', 'Study Leave']);
    expect(wordOf('Annual Leave')).toEqual([STATUS.inactive]);
    await user.selectOptions(filter, 'all');
    expect(names()).toEqual(['Cutí Khas', 'Sick Leave', 'Study Leave', 'Annual Leave', 'Old Exam Leave']);
  });
});

describe('§D Delete', () => {
  const press = (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(screen.getByRole('button', { name: fill(LIST.deleteNamed, { name }) }));

  it('asks the server about that one leave type, then "This can\'t be undone."; afterwards the search box has focus', async () => {
    const user = userEvent.setup();
    // Answered after the prompt has closed, as a server's answer is: the focus it gives back to the button moves on.
    edge.remove.mockImplementation(() => new Promise((done) => { setTimeout(() => done({ ok: true, navigate: ADDRESS }), 30); }));
    render(view(ROWS()));
    await press(user, 'Old Exam Leave');
    const dialog = within(await screen.findByRole('alertdialog', { name: 'Delete Old Exam Leave?' }));
    expect(edge.deleteCheck).toHaveBeenCalledExactlyOnceWith(idOf(5));
    expect(dialog.getByText("This can't be undone.")).toBeVisible();
    expect(edge.remove).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: LEAVE.delete }));
    await waitFor(() => expect(edge.router.replace).toHaveBeenCalledWith(ADDRESS, { scroll: false }));
    expect((edge.remove.mock.calls[0]![0] as FormData).get('id')).toBe(idOf(5));
    expect(edge.toast).toHaveBeenCalledWith(fill(LIST.deleted, { name: 'Old Exam Leave' }));
    await waitFor(() => expect(screen.getByTestId('leave-type-search')).toHaveFocus());
  });

  it('with records it says so in one line and offers no way to delete', async () => {
    const user = userEvent.setup();
    edge.deleteCheck.mockResolvedValue({ allowed: false, reason: LIST.reason.records });
    render(view(ROWS()));
    await press(user, 'Sick Leave');
    const notice = within(await screen.findByRole('alertdialog', { name: "Sick Leave can't be deleted" }));
    expect(notice.getByText('It has past records. You can make it inactive instead.')).toBeVisible();
    expect(notice.getAllByRole('button')).toHaveLength(1);
    await user.click(notice.getByRole('button', { name: LIST.close }));
    expect(edge.remove).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: fill(LIST.deleteNamed, { name: 'Sick Leave' }) })).toHaveFocus());
  });

  it('a leave type used between the question and the answer is refused with the reason', async () => {
    const user = userEvent.setup();
    edge.remove.mockResolvedValue({ ok: false, error: LIST.reason.justUsed });
    render(view(ROWS()));
    await press(user, 'Old Exam Leave');
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: LEAVE.delete }));
    expect(await screen.findByText(LIST.reason.justUsed)).toBeVisible();
    expect(names()).toContain('Old Exam Leave');
    expect(edge.toast).not.toHaveBeenCalled();
  });
});

describe('§E Duplicate', () => {
  const DUP = en.admin.leaveConfigTypes.duplicate;
  const press = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(screen.getByRole('button', { name: fill(LIST.duplicateNamed, { name }) }));
    return within(await screen.findByRole('dialog', { name: fill(DUP.title, { name }) }));
  };

  it('asks for a new code and name, keeps a refusal in the dialog, then opens the new leave type', async () => {
    const user = userEvent.setup();
    render(view(ROWS()));
    const dialog = await press(user, 'Study Leave');
    expect(dialog.getByLabelText(DUP.code)).toHaveValue('STUDY_COPY');
    expect(dialog.getByLabelText(DUP.name)).toHaveValue('Study Leave (copy)');
    expect(dialog.getByTestId('duplicate-shared-balance')).toHaveTextContent('Annual Leave');
    expect(dialog.queryByTestId('duplicate-earned-not-copied')).toBeNull();
    edge.duplicate.mockResolvedValueOnce({ ok: false, error: 'That code is already used.' });
    await user.click(dialog.getByTestId('duplicate-confirm'));
    expect(await dialog.findByText('That code is already used.')).toBeVisible();
    expect(edge.router.push).not.toHaveBeenCalled();
    await user.clear(dialog.getByLabelText(DUP.code));
    await user.type(dialog.getByLabelText(DUP.code), 'EXAM');
    edge.duplicate.mockResolvedValueOnce({ ok: true, navigate: `/admin/leave-config/policy?leaveType=${idOf(9)}&toast=Done` });
    await user.click(dialog.getByTestId('duplicate-confirm'));
    await waitFor(() => expect(edge.router.push).toHaveBeenCalledExactlyOnceWith(`/admin/leave-config/policy?leaveType=${idOf(9)}`));
    const posted = edge.duplicate.mock.calls[1]![0] as FormData;
    expect([posted.get('sourceId'), posted.get('code'), posted.get('name')]).toEqual([idOf(4), 'EXAM', 'Study Leave (copy)']);
    expect(edge.toast).toHaveBeenCalledWith('Done');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('says when the earning method will not be copied', async () => {
    const user = userEvent.setup();
    render(view(ROWS()));
    const dialog = await press(user, 'Annual Leave');
    expect(dialog.getByTestId('duplicate-earned-not-copied')).toHaveTextContent(DUP.earnedNotCopied);
    expect(dialog.queryByTestId('duplicate-shared-balance')).toBeNull();
  });
});

describe('§F + Add Leave', () => {
  const form = <form aria-label="create leave type"><input name="code" aria-label="code" /><AddLeaveTypeCancel>{LEAVE.cancel}</AddLeaveTypeCancel></form>;
  it('opens the create form in a pop-up; Cancel closes it', async () => {
    const user = userEvent.setup();
    render(<NextIntlClientProvider locale="en" messages={en}><LeaveTypeAddButton form={form} /></NextIntlClientProvider>);
    await user.click(screen.getByRole('button', { name: '+ Add Leave' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Add Leave' }));
    expect(dialog.getByRole('form', { name: 'create leave type' })).toBeVisible();
    await user.click(within(dialog.getByRole('form')).getByRole('button', { name: LEAVE.cancel }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the create form asks for no category and no description, and starts a new leave type as paid', () => {
    const page = read('app/admin/leave-config/types/leave-type-list-screen.tsx');
    const start = page.indexOf('action={createLeaveTypeAction}');
    const createForm = page.slice(start, page.indexOf('</form>', start));
    expect(createForm).toContain('name="code"');
    expect(createForm).toContain('<input type="hidden" name="paid" value="on" />');
    expect(createForm).not.toContain('name="category"');
    expect(createForm).not.toContain('name="description"');
    // Cancel then Save, at the bottom right.
    const footer = createForm.slice(createForm.indexOf('flex justify-end gap-2'));
    expect(footer.indexOf('<AddLeaveTypeCancel>')).toBeGreaterThan(0);
    expect(footer.indexOf('btnPrimary')).toBeGreaterThan(footer.indexOf('<AddLeaveTypeCancel>'));
  });
});

describe('§G an older link', () => {
  it.each([
    ['', `#type-${idOf(3)}`, `${ADDRESS}?leaveType=${idOf(3)}`],
    ['?view=application', `#type-${idOf(3)}`, `${ADDRESS}?view=application&leaveType=${idOf(3)}`],
  ])('%s%s opens %s', (search, hash, expected) => {
    window.history.replaceState(null, '', `${ADDRESS}${search}${hash}`);
    render(view(ROWS()));
    expect(edge.router.replace).toHaveBeenCalledExactlyOnceWith(expected);
  });

  // 10581fd1 — Duplicate is on the list alone, so this address stays on it, also with the fragment such a link once carried.
  it.each(['', `#type-${idOf(5)}`])('?duplicate=…%s stays on the list, with that leave type\'s Duplicate prompt open and no other', async (hash) => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', `${ADDRESS}?duplicate=${idOf(5)}${hash}`);
    render(<NextIntlClientProvider locale="en" messages={en}><LeaveTypeList rows={ROWS()} duplicateNow={idOf(5)} /></NextIntlClientProvider>);
    expect(edge.router.replace).not.toHaveBeenCalled();
    const name = ROWS().find((row) => row.id === idOf(5))!.name;
    expect(screen.getAllByRole('dialog').map((d) => d.getAttribute('data-testid'))).toEqual(['leave-type-duplicate-dialog']);
    await user.click(within(screen.getByRole('dialog', { name: `Duplicate ${name}` })).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(edge.duplicate).not.toHaveBeenCalled();
  });

  it('an address that asks for no prompt opens none, and one for a leave type that is gone opens none either', () => {
    for (const duplicateNow of [undefined, '00000000-0000-4000-8000-00000000ffff']) {
      render(<NextIntlClientProvider locale="en" messages={en}><LeaveTypeList rows={ROWS()} duplicateNow={duplicateNow} /></NextIntlClientProvider>);
      expect(screen.queryByRole('dialog')).toBeNull();
      cleanup();
    }
  });

  it('the fragment may also arrive while the list is open', () => {
    render(view(ROWS()));
    expect(edge.router.replace).not.toHaveBeenCalled();
    act(() => {
      window.history.replaceState(null, '', `${ADDRESS}#type-${idOf(4)}`);
      window.dispatchEvent(new Event('hashchange'));
    });
    expect(edge.router.replace).toHaveBeenCalledExactlyOnceWith(`${ADDRESS}?leaveType=${idOf(4)}`);
  });

  it('anything else after # is left alone', () => {
    window.history.replaceState(null, '', `${ADDRESS}#type-not-an-id`);
    render(view(ROWS()));
    expect(edge.router.replace).not.toHaveBeenCalled();
  });
});

describe('§H the Back button', () => {
  it('a list restored from the browser\'s memory is drawn again; one the server just sent is not', () => {
    const rows = ROWS();
    render(view(rows)).unmount();
    expect(edge.router.replace).not.toHaveBeenCalled();
    render(view(rows)).unmount();
    expect(edge.router.replace).toHaveBeenCalledExactlyOnceWith(ADDRESS, { scroll: false });
    render(view(ROWS()));
    expect(edge.router.replace).toHaveBeenCalledTimes(1);
  });
});

describe('§I six languages', () => {
  it.each(LOCALES)('%s draws the list and every prompt without a missing message', async (loc) => {
    const user = userEvent.setup();
    const errors: unknown[] = [];
    const m = CATALOGUES[loc].admin;
    edge.deleteCheck.mockResolvedValue({ allowed: true });
    render(view(ROWS(), loc, (e) => errors.push(e)));
    await user.click(switchOf('Sick Leave'));
    expect(await screen.findByRole('alertdialog', { name: fill(m.leaveTypeList.inactiveTitle, { name: 'Sick Leave' }) })).toBeVisible();
    await user.click(screen.getByRole('button', { name: m.leave.cancel }));
    await user.click(screen.getByTestId(`leave-type-delete-${idOf(5)}`));
    expect(await screen.findByRole('alertdialog', { name: fill(CATALOGUES[loc].components.deleteConfirm.title, { name: 'Old Exam Leave' }) })).toBeVisible();
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: CATALOGUES[loc].components.deleteConfirm.cancel }));
    await user.click(screen.getByTestId(`leave-type-duplicate-${idOf(5)}`));
    expect(await screen.findByRole('dialog', { name: fill(m.leaveConfigTypes.duplicate.title, { name: 'Old Exam Leave' }) })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
