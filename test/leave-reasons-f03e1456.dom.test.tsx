/**
 * f03e1456 — Leave Settings > Leave Reasons and the application forms' Reason field, RENDERED.
 *
 *  §A the list: one flat table (Reason · Status · Actions), every reason with its Active / Inactive status, no
 *     category or grouping, the search box and "Add New Reason" above it; the empty state when there is none.
 *  §B search narrows the rows on the page (case-insensitive) and says so when nothing matches.
 *  §C Add opens one inline form (name required, at most 100 characters) that posts the create action; Edit opens
 *     that row's name in place and posts the rename action with the row's id.
 *  §D Deactivate asks first and names the reason; Activate posts straight away. Each posts the row's id and the
 *     state it is moving to.
 *  §E the form field: today's typed box while the tenant has no active reason; otherwise a drop-down of them with
 *     "No reason" first, closed on "Choose a reason" (df384f3d). On the edit form the recorded wording is selected when it is an active reason, and shown
 *     as kept (value `keep`) when it is not.
 *  §F lib/leave-reason-form.ts reads the two shapes the field posts.
 *  §G all six locales render the page's own strings rather than message keys.
 * The service, rules and database are tested in test/leave-reasons-f03e1456.test.ts. All names are invented.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';

import { LeaveReasonsManager, type LeaveReasonsManagerRow } from '../components/leave/leave-reasons-manager';
import { LeaveReasonField } from '../components/leave/leave-reason-field';
import { KEEP_LEAVE_REASON, NO_LEAVE_REASON, leaveReasonFromForm } from '../lib/leave-reason-form';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;

const ROWS: LeaveReasonsManagerRow[] = [
  { id: 'r-family', name: 'Family matters', active: true },
  { id: 'r-medical', name: 'Medical appointment', active: true },
  { id: 'r-wedding', name: 'Wedding', active: false },
];

function renderManager(rows = ROWS, locale: Locale = 'en') {
  const actions = { create: vi.fn(), rename: vi.fn(), setActive: vi.fn() };
  render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]}>
      <LeaveReasonsManager reasons={rows} actions={actions} />
    </NextIntlClientProvider>,
  );
  return actions;
}

function renderField(props: Parameters<typeof LeaveReasonField>[0]) {
  const { container } = render(
    <NextIntlClientProvider locale="en" messages={en}>
      <form data-testid="form"><LeaveReasonField {...props} /></form>
    </NextIntlClientProvider>,
  );
  return container.querySelector('form') as HTMLFormElement;
}

const rowsShown = () => screen.queryAllByTestId('leave-reasons-row');

describe('§A the flat list', () => {
  it('shows every reason with its status in one table, with search and Add New Reason above it', () => {
    renderManager();
    const table = screen.getByTestId('leave-reasons-table');
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Reason', 'Status', 'Actions']);
    expect(rowsShown().map((r) => within(r).getAllByRole('cell')[0].textContent)).toEqual(['Family matters', 'Medical appointment', 'Wedding']);
    expect(rowsShown().map((r) => within(r).getAllByRole('cell')[1].textContent)).toEqual(['Active', 'Active', 'Inactive']);
    expect(screen.getByTestId('leave-reasons-search')).toBeTruthy();
    expect(screen.getByTestId('leave-reasons-add').textContent).toContain('Add New Reason');
    // One table, no grouping: a single tbody, no section headings inside it.
    expect(table.querySelectorAll('tbody')).toHaveLength(1);
    expect(table.querySelectorAll('tbody th')).toHaveLength(0);
  });

  it('shows the empty state when the tenant has no reason yet', () => {
    renderManager([]);
    expect(screen.getByTestId('leave-reasons-empty').textContent).toBe(
      'No leave reasons yet. Employees can still type a reason until you add the first one.',
    );
    expect(screen.queryByTestId('leave-reasons-table')).toBeNull();
    expect(screen.getByTestId('leave-reasons-add')).toBeTruthy();
  });
});

describe('§B search', () => {
  it('narrows the rows ignoring case, and says when nothing matches', async () => {
    renderManager();
    const user = userEvent.setup();
    await user.type(screen.getByTestId('leave-reasons-search'), 'MED');
    expect(rowsShown().map((r) => within(r).getAllByRole('cell')[0].textContent)).toEqual(['Medical appointment']);
    await user.clear(screen.getByTestId('leave-reasons-search'));
    await user.type(screen.getByTestId('leave-reasons-search'), 'holiday');
    expect(rowsShown()).toHaveLength(0);
    expect(screen.getByText('No reason matches "holiday".')).toBeTruthy();
  });
});

describe('§C add and edit', () => {
  it('Add opens one inline form that posts the create action; Cancel closes it', async () => {
    const actions = renderManager();
    const user = userEvent.setup();
    expect(screen.queryByTestId('leave-reasons-add-form')).toBeNull();
    await user.click(screen.getByTestId('leave-reasons-add'));
    const form = screen.getByTestId('leave-reasons-add-form') as HTMLFormElement;
    const name = within(form).getByRole('textbox') as HTMLInputElement;
    expect(name.name).toBe('name');
    expect(name.required).toBe(true);
    expect(name.maxLength).toBe(100);
    expect(form.textContent).toContain('New reasons are active at once');
    await user.type(name, 'Child care');
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    expect(actions.create).toHaveBeenCalledTimes(1);
    expect((actions.create.mock.calls[0][0] as FormData).get('name')).toBe('Child care');
    await user.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('leave-reasons-add-form')).toBeNull();
  });

  it('Edit opens that row\'s name in place and posts the rename action with its id', async () => {
    const actions = renderManager();
    const user = userEvent.setup();
    const row = rowsShown()[1];
    await user.click(within(row).getByRole('button', { name: 'Edit' }));
    const input = within(row).getByRole('textbox', { name: 'Reason name' }) as HTMLInputElement;
    expect(input.value).toBe('Medical appointment');
    await user.clear(input);
    await user.type(input, 'Medical visit');
    await user.click(within(row).getByRole('button', { name: 'Save' }));
    expect(actions.rename).toHaveBeenCalledTimes(1);
    const fd = actions.rename.mock.calls[0][0] as FormData;
    expect([fd.get('id'), fd.get('name')]).toEqual(['r-medical', 'Medical visit']);
  });
});

describe('§D activate and deactivate', () => {
  it('Deactivate asks first, naming the reason, then posts the id and active=false', async () => {
    const actions = renderManager();
    const user = userEvent.setup();
    await user.click(within(rowsShown()[0]).getByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('Deactivate this reason?');
    expect(dialog.textContent).toContain('Employees will no longer see "Family matters" when applying. Applications that already used it keep it.');
    expect(actions.setActive).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    expect(actions.setActive).toHaveBeenCalledTimes(1);
    const fd = actions.setActive.mock.calls[0][0] as FormData;
    expect([fd.get('id'), fd.get('active')]).toEqual(['r-family', 'false']);
  });

  it('Activate posts straight away with active=true, and an inactive row offers no Deactivate', async () => {
    const actions = renderManager();
    const user = userEvent.setup();
    const row = rowsShown()[2];
    expect(within(row).queryByRole('button', { name: 'Deactivate' })).toBeNull();
    await user.click(within(row).getByRole('button', { name: 'Activate' }));
    expect(actions.setActive).toHaveBeenCalledTimes(1);
    const fd = actions.setActive.mock.calls[0][0] as FormData;
    expect([fd.get('id'), fd.get('active')]).toEqual(['r-wedding', 'true']);
  });
});

describe('§E the application form field', () => {
  const ACTIVE = [{ id: 'r-family', name: 'Family matters' }, { id: 'r-medical', name: 'Medical appointment' }];

  it('is the typed box, as today, while the tenant has no active reason', () => {
    const form = renderField({ reasons: [] });
    expect(form.querySelector('select')).toBeNull();
    const input = form.querySelector('input[name="reason"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.value).toBe('');
    const edit = renderField({ current: { reason: 'Typed earlier' } });
    expect((edit.querySelector('input[name="reason"]') as HTMLInputElement).value).toBe('Typed earlier');
  });

  it('is a drop-down of the active reasons, No reason first, on the apply form; nothing is chosen until the employee does', () => {
    const form = renderField({ reasons: ACTIVE });
    expect(form.querySelector('input[name="reason"]')).toBeNull();
    const select = form.querySelector('select[name="leaveReasonId"]') as HTMLSelectElement;
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ['', 'Choose a reason'], [NO_LEAVE_REASON, 'No reason'], ['r-family', 'Family matters'], ['r-medical', 'Medical appointment'],
    ]);
    expect(select.options[0].hidden, 'the first line is what the closed box says, not a choice').toBe(true);
    expect(select.value).toBe('');
    expect(select.required).toBe(false);
  });

  it('on the edit form selects the recorded reason when it is active, and keeps any other wording', () => {
    const listed = renderField({ reasons: ACTIVE, current: { reason: 'Medical appointment' } });
    const s1 = listed.querySelector('select') as HTMLSelectElement;
    expect(s1.value).toBe('r-medical');
    expect([...s1.options].some((o) => o.value === KEEP_LEAVE_REASON)).toBe(false);

    const typed = renderField({ reasons: ACTIVE, current: { reason: 'fam. trip' } });
    const s2 = typed.querySelector('select') as HTMLSelectElement;
    expect(s2.value).toBe(KEEP_LEAVE_REASON);
    expect(s2.selectedOptions[0].textContent).toBe('fam. trip (kept)');

    const none = renderField({ reasons: ACTIVE, current: { reason: null } });
    expect((none.querySelector('select') as HTMLSelectElement).selectedOptions[0].textContent).toBe('No reason');
  });
});

describe('§F the posted shapes', () => {
  const fd = (entries: [string, string][]) => { const f = new FormData(); for (const [k, v] of entries) f.append(k, v); return f; };
  it('reads a listed reason, no reason, keep, or the typed box; always for a form that offers the list', () => {
    expect(leaveReasonFromForm(fd([['leaveReasonId', 'r-family']]))).toEqual({ leaveReasonId: 'r-family', listedReasonOnly: true });
    expect(leaveReasonFromForm(fd([['leaveReasonId', '']]))).toEqual({ listedReasonOnly: true });
    expect(leaveReasonFromForm(fd([['leaveReasonId', NO_LEAVE_REASON]]))).toEqual({ listedReasonOnly: true });
    expect(leaveReasonFromForm(fd([['leaveReasonId', KEEP_LEAVE_REASON]]))).toEqual({ keepReason: true, listedReasonOnly: true });
    // The select wins over a stray typed value posted beside it.
    expect(leaveReasonFromForm(fd([['leaveReasonId', 'r-family'], ['reason', 'typed']]))).toEqual({ leaveReasonId: 'r-family', listedReasonOnly: true });
    expect(leaveReasonFromForm(fd([['reason', 'Typed reason']]))).toEqual({ reason: 'Typed reason', listedReasonOnly: true });
    expect(leaveReasonFromForm(fd([['reason', '']]))).toEqual({ reason: undefined, listedReasonOnly: true });
    expect(leaveReasonFromForm(fd([]))).toEqual({ reason: undefined, listedReasonOnly: true });
  });
});

describe('§G six locales', () => {
  it.each(Object.keys(CATALOGUES) as Locale[])('%s renders the page strings, not keys', (locale) => {
    renderManager(ROWS, locale);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/admin\.leaveReasons\.|leaveReasons\./);
    const messages = (CATALOGUES[locale] as { admin: { leaveReasons: Record<string, string> } }).admin.leaveReasons;
    expect(screen.getByTestId('leave-reasons-add').textContent).toContain(messages.add);
    expect(text).toContain(messages.columnReason);
    expect(text).toContain(messages.statusInactive);

  });
});
