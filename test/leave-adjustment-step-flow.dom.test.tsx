/**
 * 18103ba4, r288, r289 and 864b2f2d: ADD ADJUSTMENT, rendered (components/leave/adjustment-form.tsx).
 *
 * Rewritten for 864b2f2d, which moved the four steps to a page of their own. What changed on purpose: the step is no longer
 * remembered in the browser (a page load always starts on step 1, so an empty form is never shown at a later step), a coming
 * step opens only with Next, Next says what is missing, the add or deduct choice is in step 3, and a refusal keeps the form.
 * What did not: one form, every step mounted, the same field names, and a count asked with the values that would post.
 *
 * jsdom applies no CSS, so nothing here is about positions: test/leave-adjustments-864b2f2d-rendered.test.ts measures those.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));
vi.mock('sonner', () => ({ toast }));

import messages from '../messages/en.json';
import { AdjustmentForm, type AdjustmentFormActions, type AdjustmentPreview } from '../components/leave/adjustment-form';
import type { CriteriaSection } from '../core/org-criteria-form';

const L = messages.admin.leave;
const F = messages.admin.leaveAdjustments.form;
const LIST = '/admin/leave-config/adjustments';
const TODAY = '2026-08-05';

const leaveTypes = [{ value: 'lt-annual', label: 'Annual Leave' }, { value: 'lt-sick', label: 'Sick Leave' }];
const criteriaSections: CriteriaSection[] = [
  { key: 'company', title: 'Company Information', fields: [
    { name: 'companyIds', label: 'Company', kind: 'multi', options: [{ value: 'c1', label: 'Fictional Foods' }, { value: 'c2', label: 'Fictional Retail' }] },
  ] },
  { key: 'service', title: 'Service Information', fields: [
    { name: 'hiredFrom', label: 'Hired on or after', kind: 'date' },
    { name: 'minYearsOfService', label: 'Years of service', kind: 'number' },
  ] },
];
const people = [
  { id: 'id-1', name: 'Fictional Person One', employeeCode: 'EMP-1', position: 'Technician' },
  { id: 'id-2', name: 'Fictional Person Two', employeeCode: 'EMP-2', position: null },
];
const found: AdjustmentPreview = { employees: 7, targeted: 7, willWrite: 7, issues: [] };
const page = <T,>(rows: T[]) => ({ ok: true as const, value: { rows, next: null, total: { count: rows.length, capped: false } } });

const actions = {
  apply: vi.fn<AdjustmentFormActions['apply']>(),
  preview: vi.fn<AdjustmentFormActions['preview']>(),
  audience: vi.fn<AdjustmentFormActions['audience']>(),
  review: vi.fn<AdjustmentFormActions['review']>(),
  searchEmployees: vi.fn<AdjustmentFormActions['searchEmployees']>(),
  readPasted: vi.fn<AdjustmentFormActions['readPasted']>(),
};

beforeEach(() => {
  window.localStorage.clear();
  window.history.pushState(null, '', LIST);
  window.history.pushState(null, '', `${LIST}/new`);
  for (const fn of [...Object.values(actions), ...Object.values(router), ...Object.values(toast)]) fn.mockReset();
  actions.apply.mockResolvedValue({ navigate: `${LIST}?toast=${encodeURIComponent('Adjusted 7 of 7')}` });
  actions.preview.mockResolvedValue(found);
  actions.audience.mockResolvedValue(page([{ id: 'id-1', name: 'Fictional Person One', employeeCode: 'EMP-1', company: 'Fictional Foods', department: 'Finance' }]));
  actions.review.mockResolvedValue(page([
    { id: 'id-1|lt-annual', name: 'Fictional Person One', employeeCode: 'EMP-1', leaveType: 'Annual Leave', previous: 12, next: 14, frozen: false },
    { id: 'id-2|lt-annual', name: 'Fictional Person Two', employeeCode: 'EMP-2', leaveType: 'Annual Leave', previous: 3.5, next: 3.5, frozen: true },
  ]));
  actions.searchEmployees.mockResolvedValue(page(people));
  actions.readPasted.mockImplementation(async ({ pasted }) => {
    const tokens = pasted.split(/[\s,]+/).filter(Boolean);
    const employees = people.filter((p) => tokens.includes(p.employeeCode));
    return { ok: true, value: {
      ids: tokens.map((x) => employees.find((p) => p.employeeCode === x)?.id ?? x),
      unmatched: tokens.filter((x) => !employees.some((p) => p.employeeCode === x)), employees,
    } };
  });
  vi.spyOn(window, 'confirm').mockReturnValue(false);
});
afterEach(() => vi.restoreAllMocks());

const mount = () => {
  const user = userEvent.setup();
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">
      <AdjustmentForm
        actions={actions} today={TODAY} leaveTypes={leaveTypes} criteriaSections={criteriaSections}
        leaveTypeNote={<p data-testid="note">Said under the leave types</p>}
      />
    </NextIntlClientProvider>,
  );
  return user;
};
type User = ReturnType<typeof mount>;

const form = () => screen.getByTestId<HTMLFormElement>('adjustment-form');
/** user-event writes a number input as `String(Number(v))`, so "1.50" reads "1.5" here. The two decimals are checked in a
 *  browser (test/leave-adjustments-864b2f2d-rendered.test.ts). */
const field = (name: string) => form().querySelector<HTMLInputElement>(`input[name="${name}"]:not([type="hidden"])`)!;
const posted = () => [...new FormData(form()).entries()].filter(([, v]) => v !== '');
const step = (key: string) => form().querySelector<HTMLElement>(`[data-step="${key}"]`)!;
const states = () => [...form().querySelectorAll<HTMLElement>('[data-step]')].map((el) => el.dataset.state);
/** The form's own row of buttons: the lists inside the steps have a Next of their own. */
const actionRow = () => within(screen.getByTestId('adjustment-actions'));
const next = (user: User) => user.click(actionRow().getByRole('button', { name: L.adjustmentsNext }));
const back = (user: User) => user.click(actionRow().getByRole('button', { name: L.adjustmentsBack }));
const matched = () => screen.getByTestId('adjustment-matched');
const lastAsked = () => actions.preview.mock.lastCall![0];

async function chooseType(user: User, name = 'Annual Leave') {
  await user.click(screen.getByRole('button', { name: L.adjustmentsStepTypes }));
  await user.click(await screen.findByRole('checkbox', { name }));
  await user.keyboard('{Escape}');
}
async function chooseCompany(user: User, name = 'Fictional Foods') {
  await user.click(screen.getByRole('button', { name: 'Company' }));
  await user.click(await screen.findByRole('checkbox', { name }));
  await user.keyboard('{Escape}');
}
/** Step 3, by criteria, with the count of step 2 answered. */
async function toDetails(user: User) {
  await chooseType(user);
  await next(user);
  await within(matched()).findByText('7 employees match');
  await next(user);
}
async function toReview(user: User, { days = '2', reason = 'Festive goodwill' } = {}) {
  await toDetails(user);
  await user.type(field('days'), days);
  await user.type(field('reason'), reason);
  await next(user);
  await screen.findByTestId('adjustment-summary');
}

describe('the four steps', () => {
  it('starts on step 1, whatever an earlier version left in the browser, and removes what it left', () => {
    window.localStorage.setItem('leaveAdjustmentFlow', JSON.stringify({ step: 'details' }));
    mount();
    expect(states()).toEqual(['current', 'upcoming', 'upcoming', 'upcoming']);
    expect(screen.getByText(F.introTypes)).toBeInTheDocument();
    expect(screen.getByTestId('note')).toBeInTheDocument();
    expect(window.localStorage.getItem('leaveAdjustmentFlow')).toBeNull();
  });

  it('a coming step cannot be opened from the bar, a finished one can, with what was chosen in it', async () => {
    const user = mount();
    expect(within(step('review')).getByRole('button')).toBeDisabled();
    await toReview(user);
    expect(states()).toEqual(['finished', 'finished', 'finished', 'current']);
    expect(step('types')).toHaveTextContent('Annual Leave');
    expect(step('employees')).toHaveTextContent('7 employees');
    expect(step('details')).toHaveTextContent('+2.00 days, 05-Aug-2026');
    await user.click(within(step('types')).getByRole('button'));
    await waitFor(() => expect(screen.getByText(F.introTypes)).toHaveFocus());
    // Nothing in the later steps was lost, so they keep their ticks and open again.
    expect(states()).toEqual(['current', 'finished', 'finished', 'upcoming']);
    await user.click(within(step('details')).getByRole('button'));
    expect(Number(field('days').value)).toBe(2);
  });

  it('every step but the review is mounted from the start, exactly one shows, and no field is `required`', () => {
    mount();
    for (const name of ['adjustmentType', 'days', 'effectiveOn', 'reason', 'hiredFrom', 'minYearsOfService']) expect(field(name), name).not.toBeNull();
    const sections = [...form().querySelectorAll<HTMLElement>('[data-adjustment-step]')];
    expect(sections.map((s) => [s.dataset.adjustmentStep, s.hidden])).toEqual([['types', false], ['employees', true], ['details', true]]);
    // A hidden required control makes the browser refuse to submit with nothing to focus.
    expect(form().querySelectorAll('[required]')).toHaveLength(0);
  });

  it('Back and Next keep every value', async () => {
    const user = mount();
    await chooseType(user);
    await next(user);
    await chooseCompany(user);
    await next(user);
    await user.click(screen.getByRole('radio', { name: L.adjustmentsTypeDeduct }));
    await user.type(field('days'), '1.5');
    await user.type(field('reason'), 'Correction');
    const before = posted();
    await back(user);
    await back(user);
    expect(states()[0]).toBe('current');
    await next(user);
    await next(user);
    expect(posted()).toEqual(before);
  });
});

describe('what is missing is said beside its field, and Next stays on the step', () => {
  it('a leave type', async () => {
    const user = mount();
    await next(user);
    expect(states()[0]).toBe('current');
    expect(screen.getByRole('alert')).toHaveTextContent(F.problem.leaveTypes);
    await waitFor(() => expect(screen.getByRole('button', { name: L.adjustmentsStepTypes })).toHaveFocus());
    await chooseType(user);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['', F.problem.amount], ['0', F.problem.amount], ['-1', F.problem.amount],
    ['367', 'The amount cannot be more than 366 days.'], ['1.25', F.problem.amountHalf],
  ])('an amount of "%s"', async (typed, says) => {
    const user = mount();
    await toDetails(user);
    if (typed) await user.type(field('days'), typed);
    await user.type(field('reason'), 'Festive goodwill');
    await next(user);
    expect(states()[2]).toBe('current');
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual([says]);
    await waitFor(() => expect(field('days')).toHaveFocus());
    expect(field('days')).toHaveAttribute('aria-invalid', 'true');
  });

  it.each(['0.5', '366'])('%s days is accepted', async (typed) => {
    const user = mount();
    await toReview(user, { days: typed });
    expect(states()[3]).toBe('current');
  });

  it('a reason, and one that starts like an automatic entry', async () => {
    const user = mount();
    await toDetails(user);
    await user.type(field('days'), '1');
    await next(user);
    expect(screen.getByRole('alert')).toHaveTextContent(F.problem.reason);
    await user.type(field('reason'), 'sys:carry');
    expect(screen.getByRole('alert')).toHaveTextContent(F.problem.reasonReserved);
    expect(field('reason')).toHaveAttribute('maxlength', '200');
  });

  it('an effective date, without which nobody can be counted', async () => {
    const user = mount();
    await toDetails(user);
    await user.type(field('days'), '1');
    await user.type(field('reason'), 'Festive goodwill');
    await user.clear(field('effectiveOn'));
    await next(user);
    expect(screen.getByRole('alert')).toHaveTextContent(F.problem.date);
    await user.click(within(step('employees')).getByRole('button'));
    expect(matched()).toHaveTextContent(F.matchNeedsDate);
    expect(within(matched()).getByRole('button', { name: F.viewEmployees })).toBeDisabled();
  });
});

describe('who it covers', () => {
  it('counts what would post, again on every filter, and says that no filter means everybody', async () => {
    const user = mount();
    await chooseType(user);
    await next(user);
    await within(matched()).findByText('7 employees match');
    expect(matched()).toHaveTextContent('05-Aug-2026');
    expect(screen.getByTestId('criteria-everyone')).not.toHaveAttribute('aria-hidden');
    expect(lastAsked()).toEqual({ leaveTypeIds: ['lt-annual'], effectiveOn: TODAY, targetMode: 'criteria', criteria: {}, employmentIds: [] });
    actions.preview.mockResolvedValue({ ...found, employees: 3 });
    // A row of a filter is a button, so the form itself hears no change: the count has to follow the values instead.
    await chooseCompany(user);
    await within(matched()).findByText('3 employees match');
    expect(lastAsked().criteria).toEqual({ companyIds: ['c1'] });
    expect(screen.getByTestId('criteria-everyone')).toHaveAttribute('aria-hidden', 'true');
  });

  it('a count that failed says so, shows no earlier number, and can be asked again', async () => {
    const user = mount();
    await chooseType(user);
    await next(user);
    await within(matched()).findByText('7 employees match');
    actions.preview.mockRejectedValueOnce(new Error('offline'));
    await chooseCompany(user);
    await within(matched()).findByText(L.adjustmentsMatchedUnknown);
    expect(matched()).not.toHaveTextContent('7 employees');
    expect(matched()).not.toHaveTextContent(L.adjustmentsMatchedPending);
    await user.click(within(matched()).getByRole('button', { name: messages.components.pagedSearch.retry }));
    await within(matched()).findByText('7 employees match');
  });

  it('drops an answer to a question HR has since changed', async () => {
    const user = mount();
    await chooseType(user);
    await next(user);
    await within(matched()).findByText('7 employees match');
    let slow!: (value: AdjustmentPreview) => void;
    actions.preview.mockImplementationOnce(() => new Promise((done) => { slow = done; }));
    await chooseCompany(user);
    await waitFor(() => expect(lastAsked().criteria).toEqual({ companyIds: ['c1'] }));
    actions.preview.mockResolvedValue({ ...found, employees: 4 });
    await chooseCompany(user, 'Fictional Retail');
    await within(matched()).findByText('4 employees match');
    await act(async () => slow({ ...found, employees: 99 }));
    expect(matched()).toHaveTextContent('4 employees match');
  });

  it('View Employees asks for the same people, a page at a time', async () => {
    const user = mount();
    await chooseType(user);
    await next(user);
    await chooseCompany(user);
    await user.click(within(matched()).getByRole('button', { name: F.viewEmployees }));
    const drawer = await screen.findByRole('dialog', { name: F.viewTitle });
    const row = await within(drawer).findByRole('row', { name: /Fictional Person One/ });
    for (const text of ['EMP-1', 'Fictional Foods', 'Finance']) expect(row).toHaveTextContent(text);
    expect(actions.audience).toHaveBeenLastCalledWith({
      effectiveOn: TODAY, targetMode: 'criteria', criteria: { companyIds: ['c1'] }, employmentIds: [], search: '', after: null,
    });
    await user.type(within(drawer).getByRole('searchbox'), 'Two{Enter}');
    await waitFor(() => expect(actions.audience.mock.lastCall![0].search).toBe('Two'));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(matched()).getByRole('button', { name: F.viewEmployees })).toHaveFocus();
  });

  it('changing the effective date asks again and says when another number matches', async () => {
    const user = mount();
    await toDetails(user);
    expect(screen.getByTestId('adjustment-date-matters')).toBeEmptyDOMElement();
    actions.preview.mockResolvedValue({ ...found, employees: 5 });
    await user.clear(field('effectiveOn'));
    await user.type(field('effectiveOn'), '2026-12-31');
    await waitFor(() => expect(screen.getByTestId('adjustment-date-matters')).toHaveTextContent('5 employees now, 7 on 05-Aug-2026'));
    expect(lastAsked().effectiveOn).toBe('2026-12-31');
    expect(step('employees')).toHaveTextContent('5 employees');
  });

  describe('… whether or not the count was back when Next was pressed', () => {
    const NEW_DATE = '2026-12-31';
    const says = () => screen.getByTestId('adjustment-date-matters');
    const setDate = (date: string) => fireEvent.change(field('effectiveOn'), { target: { value: date } });
    /** 7 on the first date, 5 on the new one, 3 of the company on the first date. */
    const counts: AdjustmentFormActions['preview'] = async ({ effectiveOn, criteria }) =>
      ({ ...found, employees: effectiveOn === NEW_DATE ? 5 : Object.keys(criteria).length ? 3 : 7 });
    const askedOn = (date: string) => actions.preview.mock.calls.filter(([q]) => q.effectiveOn === date).length;
    /** Step 3 with the question of step 2 asked and not answered; `answer` answers it. */
    async function ahead(user: User) {
      let answer!: () => void;
      await chooseType(user);
      await waitFor(() => expect(lastAsked().leaveTypeIds).toEqual(['lt-annual']));
      actions.preview.mockImplementationOnce((q) => new Promise((done, fail) => { answer = () => void counts(q).then(done, fail); }));
      actions.preview.mockImplementation(counts);
      await next(user);
      await chooseCompany(user);
      await waitFor(() => expect(lastAsked().criteria).toEqual({ companyIds: ['c1'] }));
      expect(matched()).toHaveTextContent(L.adjustmentsMatchedPending);
      await next(user);
      expect(states()[2]).toBe('current');
      return () => act(async () => answer());
    }

    it('the count arrives in step 3, then the date is changed', async () => {
      const user = mount();
      const answer = await ahead(user);
      await answer();
      expect(says()).toBeEmptyDOMElement();
      setDate(NEW_DATE);
      await waitFor(() => expect(says()).toHaveTextContent('5 employees now, 3 on 05-Aug-2026'));
      expect(askedOn(NEW_DATE)).toBe(1);
    });

    it('the date is changed before any count arrives: the first date is asked about once more, and a late answer changes nothing', async () => {
      const user = mount();
      const answer = await ahead(user);
      const asked = askedOn(TODAY);
      setDate('2026-12-30');
      setDate(NEW_DATE);
      await waitFor(() => expect(says()).toHaveTextContent('5 employees now, 3 on 05-Aug-2026'));
      expect(askedOn(TODAY)).toBe(asked + 1);
      await answer();
      expect(says()).toHaveTextContent('5 employees now, 3 on 05-Aug-2026');
      expect(step('employees')).toHaveTextContent('5 employees');
      // Back on the first date there is nothing to say.
      setDate(TODAY);
      await waitFor(() => expect(step('employees')).toHaveTextContent('3 employees'));
      expect(says()).toBeEmptyDOMElement();
    });

    it('a count of the first date that cannot be read is said, and Try again reads it', async () => {
      const user = mount();
      await ahead(user);
      actions.preview.mockImplementation(async (q) => {
        if (q.effectiveOn === TODAY) throw new Error('fictional failure');
        return counts(q);
      });
      setDate(NEW_DATE);
      await waitFor(() => expect(says()).toHaveTextContent(L.adjustmentsMatchedUnknown));
      expect(says()).not.toHaveTextContent('employees now');
      actions.preview.mockImplementation(counts);
      await user.click(within(says()).getByRole('button', { name: messages.components.pagedSearch.retry }));
      await waitFor(() => expect(says()).toHaveTextContent('5 employees now, 3 on 05-Aug-2026'));
    });

    it('filters changed in step 2 and left by Back are the ones compared', async () => {
      actions.preview.mockImplementation(counts);
      const user = mount();
      await toReview(user);
      await user.click(within(step('employees')).getByRole('button'));
      await chooseCompany(user);
      await within(matched()).findByText('3 employees match');
      await back(user);
      await user.click(within(step('details')).getByRole('button'));
      setDate(NEW_DATE);
      await waitFor(() => expect(says()).toHaveTextContent('5 employees now, 3 on 05-Aug-2026'));
    });
  });
});

describe('Pick Individually', () => {
  async function individually(user: User) {
    await chooseType(user);
    await next(user);
    await user.click(screen.getByRole('radio', { name: L.adjustmentsByIndividual }));
    await screen.findByRole('checkbox', { name: /Fictional Person One/ });
  }

  it('posts the people picked and pasted, once each, and none of the filters', async () => {
    const user = mount();
    await chooseType(user);
    await next(user);
    await chooseCompany(user);
    await user.click(screen.getByRole('radio', { name: L.adjustmentsByIndividual }));
    await user.click(await screen.findByRole('checkbox', { name: /Fictional Person One/ }));
    await user.type(form().querySelector('textarea[name="employmentIdsRaw"]')!, 'EMP-1 EMP-2');
    await within(matched()).findByText('2 employees chosen.');
    await waitFor(() => expect(lastAsked()).toMatchObject({ targetMode: 'individual', criteria: {}, employmentIds: ['id-1', 'id-2'] }));
    expect(posted()).toEqual([
      ['leaveTypeIds', 'lt-annual'], ['targetMode', 'individual'], ['employmentIds', 'id-1'], ['employmentIdsRaw', 'EMP-1 EMP-2'],
      ['adjustmentType', 'add'], ['effectiveOn', TODAY],
    ]);
    // Back to By Criteria: the filters are still there, and the people are kept but do not cover anyone.
    await user.click(screen.getByRole('radio', { name: L.adjustmentsByCriteria }));
    await waitFor(() => expect(lastAsked()).toMatchObject({ targetMode: 'criteria', criteria: { companyIds: ['c1'] }, employmentIds: [] }));
    expect(posted()).toContainEqual(['companyIds', 'c1']);
  });

  it('nobody chosen, or a reference nobody has, stops Next', async () => {
    const user = mount();
    await individually(user);
    await next(user);
    expect(states()[1]).toBe('current');
    expect(screen.getByRole('alert')).toHaveTextContent(F.problem.nobody);
    await user.type(form().querySelector('textarea[name="employmentIdsRaw"]')!, 'EMP-1 EMP-999 EMP-999');
    expect(screen.getByRole('alert')).toHaveTextContent(F.problem.pasteReading);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(F.problem.pasteUnmatched));
    expect(form()).toHaveTextContent('EMP-999');
    // Counted without it: the count of everybody else is not lost to one mistake.
    await within(matched()).findByText('1 employee chosen.');
    await waitFor(() => expect(lastAsked().employmentIds).toEqual(['id-1']));
    await next(user);
    expect(states()[1]).toBe('current');
    await user.clear(form().querySelector('textarea[name="employmentIdsRaw"]')!);
    await user.click(screen.getByRole('checkbox', { name: /Fictional Person Two/ }));
    await next(user);
    expect(states()[2]).toBe('current');
  });
});

describe('Review & Process', () => {
  it('shows what will happen, and each balance before and after', async () => {
    const user = mount();
    await toReview(user);
    const facts = [...screen.getByTestId('adjustment-summary').querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling!.textContent]);
    expect(facts).toEqual([
      ['Leave type', 'Annual Leave'], ['Adjustment type', L.adjustmentsTypeAdd], ['Adjustment amount', '+2.00 days'],
      ['Effective date', '05-Aug-2026'], ['Reason', 'Festive goodwill'], ['Employees', '7, by criteria'],
    ]);
    const rows = await waitFor(() => {
      const all = within(screen.getByTestId('adjustment-balances')).getAllByRole('row').slice(1, 3).map((r) => [...r.children].map((c) => c.textContent));
      expect(all[0][0]).toContain('EMP-1');
      return all;
    });
    expect(rows).toEqual([
      ['Fictional Person OneEMP-1', '12.00', '+2.00', '14.00'],
      ['Fictional Person TwoEMP-2', '3.50', messages.admin.leaveAdjustments.balances.skipped, '3.50'],
    ]);
    expect(actions.review).toHaveBeenLastCalledWith({
      leaveTypeIds: ['lt-annual'], effectiveOn: TODAY, targetMode: 'criteria', criteria: {}, employmentIds: [], days: 2, search: '', after: null,
    });
    // No filter was chosen, so the warning is said again where the adjustment is applied.
    expect(screen.getByTestId('adjustment-issues')).toHaveTextContent(L.adjustmentsEveryoneWarning);
  });

  it('a deduction is asked about, and shown, below zero', async () => {
    actions.review.mockResolvedValue(page([
      { id: 'id-1|lt-annual', name: 'Fictional Person One', employeeCode: 'EMP-1', leaveType: 'Annual Leave', previous: 0.5, next: -1, frozen: false },
    ]));
    const user = mount();
    await toDetails(user);
    await user.click(screen.getByRole('radio', { name: L.adjustmentsTypeDeduct }));
    await user.type(field('days'), '1.5');
    await user.type(field('reason'), 'Correction');
    await next(user);
    await waitFor(() => expect(actions.review.mock.lastCall?.[0].days).toBe(-1.5));
    expect(screen.getByTestId('adjustment-summary')).toHaveTextContent('−1.50 days');
    // A balance below zero has the same minus as the adjustment beside it.
    await waitFor(() => expect([...within(screen.getByTestId('adjustment-balances')).getAllByRole('row')[1].children].map((c) => c.textContent))
      .toEqual(['Fictional Person OneEMP-1', '0.50', '−1.50', '−1.00']));
    // The sign is the action's to put back, as it always was.
    expect(posted()).toEqual(expect.arrayContaining([['adjustmentType', 'deduct'], ['days', '1.5']]));
  });

  it('says everything the dry run of the save found', async () => {
    actions.preview.mockResolvedValue({
      employees: 7, targeted: 7, willWrite: 5,
      issues: [
        { kind: 'not_found', count: 1 }, { kind: 'inactive', count: 2 },
        { kind: 'not_eligible', count: 3, leaveTypeName: 'Annual Leave' }, { kind: 'frozen', count: 2, leaveTypeName: 'Annual Leave' },
      ],
    });
    const user = mount();
    await toReview(user);
    const issues = screen.getByTestId('adjustment-issues');
    for (const says of [
      L.adjustmentsIssuesTitle, '1 employee references were not recognised and will be ignored.',
      '2 employees were not employed on the effective date. They will still be adjusted.',
      '3 employees do not qualify for Annual Leave on the effective date.',
      '2 Annual Leave balances are frozen for encashment and will be skipped.',
    ]) expect(issues).toHaveTextContent(says);
  });

  it('nobody to adjust: it says so and Apply adjustment cannot be pressed', async () => {
    actions.preview.mockResolvedValue({ employees: 0, targeted: 0, willWrite: 0, issues: [] });
    const user = mount();
    await chooseType(user);
    await next(user);
    await within(matched()).findByText('0 employees match');
    await next(user);
    await user.type(field('days'), '1');
    await user.type(field('reason'), 'Festive goodwill');
    await next(user);
    expect(await screen.findByText(L.adjustmentsReviewNothing)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: L.adjustmentsSubmit })).toBeDisabled();
    expect(actions.review).not.toHaveBeenCalled();
  });
});

describe('Apply adjustment', () => {
  const apply = () => screen.getByRole('button', { name: new RegExp(`${L.adjustmentsSubmit}|Submitting|Processing`) });

  it('posts the fields the action has always read, then opens the list with its message', async () => {
    const user = mount();
    await chooseType(user);
    await chooseType(user, 'Sick Leave');
    await next(user);
    await chooseCompany(user);
    await next(user);
    await user.click(screen.getByRole('radio', { name: L.adjustmentsTypeDeduct }));
    await user.type(field('days'), '1.5');
    await user.type(field('reason'), 'Correction');
    await next(user);
    await waitFor(() => expect(apply()).toBeEnabled());
    await user.click(apply());
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(LIST));
    expect([...actions.apply.mock.calls[0][0].entries()].filter(([, v]) => v !== '')).toEqual([
      ['leaveTypeIds', 'lt-annual'], ['leaveTypeIds', 'lt-sick'], ['targetMode', 'criteria'], ['companyIds', 'c1'],
      ['adjustmentType', 'deduct'], ['days', '1.5'], ['effectiveOn', TODAY], ['reason', 'Correction'],
    ]);
    expect(toast.success).toHaveBeenCalledWith('Adjusted 7 of 7');
    expect(router.push).not.toHaveBeenCalled();
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it('is not the Next button turned into another: pressing Next never applies, however fast', async () => {
    // A browser decides what a press does after React has drawn the next step. While the two were one button, Next on step 3
    // became a submit button under the press and applied the adjustment before the review was seen.
    const user = mount();
    await toDetails(user);
    await user.type(field('days'), '2');
    await user.type(field('reason'), 'Festive goodwill');
    const pressed = actionRow().getByRole('button', { name: L.adjustmentsNext });
    await user.click(pressed);
    await waitFor(() => expect(apply()).toBeEnabled());
    expect(pressed.isConnected).toBe(false);
    // The second press of a double click on Next lands here.
    fireEvent.click(apply(), { detail: 2 });
    expect(actions.apply).not.toHaveBeenCalled();
    await user.click(apply());
    expect(actions.apply).toHaveBeenCalledTimes(1);
  });

  it('pressed twice, applies once', async () => {
    let done!: (value: Awaited<ReturnType<AdjustmentFormActions['apply']>>) => void;
    actions.apply.mockImplementation(() => new Promise((resolve) => { done = resolve; }));
    const user = mount();
    await toReview(user);
    await waitFor(() => expect(apply()).toBeEnabled());
    await user.dblClick(apply());
    act(() => form().requestSubmit());
    expect(actions.apply).toHaveBeenCalledTimes(1);
    expect(form()).toHaveAttribute('aria-busy', 'true');
    await act(async () => done({ navigate: LIST }));
    act(() => form().requestSubmit());
    expect(actions.apply).toHaveBeenCalledTimes(1);
  });

  it('a refusal is shown on the page and everything entered is kept', async () => {
    actions.apply.mockResolvedValueOnce({ refused: 'The adjustment targets changed; review them again.' });
    const user = mount();
    await toReview(user);
    const before = posted();
    await waitFor(() => expect(apply()).toBeEnabled());
    await user.click(apply());
    expect(await screen.findByTestId('adjustment-refused')).toHaveTextContent('The adjustment targets changed; review them again.');
    expect(posted()).toEqual(before);
    expect(states()).toEqual(['finished', 'finished', 'finished', 'current']);
    expect(router.replace).not.toHaveBeenCalled();
    await waitFor(() => expect(apply()).toBeEnabled());
    await user.click(apply());
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(LIST));
    expect(actions.apply).toHaveBeenCalledTimes(2);
  });

  it('an answer that never came is not called a failure', async () => {
    actions.apply.mockRejectedValueOnce(new Error('connection lost'));
    const user = mount();
    await toReview(user);
    await waitFor(() => expect(apply()).toBeEnabled());
    await user.click(apply());
    expect(await screen.findByTestId('adjustment-refused')).toHaveTextContent(F.uncertain);
  });
});

describe('leaving', () => {
  const cancel = () => screen.getByRole('button', { name: F.cancel });

  it('Cancel with nothing entered goes straight to the list', async () => {
    const user = mount();
    await user.click(cancel());
    expect(router.push).toHaveBeenCalledWith(LIST);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('Cancel asks once something was entered, and staying keeps it', async () => {
    const user = mount();
    await chooseType(user);
    await user.click(cancel());
    const ask = await screen.findByRole('alertdialog', { name: F.cancelTitle });
    await user.click(within(ask).getByRole('button', { name: F.cancelStay }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(router.push).not.toHaveBeenCalled();
    expect(posted()).toContainEqual(['leaveTypeIds', 'lt-annual']);
    await user.click(cancel());
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: F.cancelLeave }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(LIST));
    expect(actions.apply).not.toHaveBeenCalled();
  });

  it('a reload and the browser Back ask too', async () => {
    const user = mount();
    const reload = () => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
    expect(reload()).toBe(false);
    await chooseType(user);
    expect(reload()).toBe(true);
    window.history.back();
    await waitFor(() => expect(window.confirm).toHaveBeenCalledWith(`${F.cancelTitle} ${F.cancelBody}`));
    expect(posted()).toContainEqual(['leaveTypeIds', 'lt-annual']);
  });
});
