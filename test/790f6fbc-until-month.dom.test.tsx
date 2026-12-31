/**
 * Board 790f6fbc: GENERATE ENTITLEMENT UNTIL MONTH on the screen: the field on step 1 and what it posts, the table at the top of an
 * employee's details, and the month in the preview, the confirmation and the records. The day on screen is 20 October 2026.
 *
 * What the server does with the month is in test/790f6fbc-until-month-db.test.ts and -worker-db.test.ts. jsdom applies no CSS, so
 * positions are measured in the browser tests. Fictional data only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  // Next.js keeps useSearchParams in step with window.history, which is how View Results opens.
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((l) => l());
  for (const method of ['pushState', 'replaceState'] as const) {
    const real = window.history[method].bind(window.history);
    window.history[method] = (...args: Parameters<History['pushState']>) => { real(...args); queueMicrotask(tell); };
  }
  window.addEventListener('popstate', tell);
  const query = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => window.location.search, () => '');
  return { usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(query()), useRouter: () => ({ push: () => undefined }) };
});

import { GenerateRecords } from '../components/leave/generate-records';
import type { LeaveGenerationLine } from '../core/leave-generation';
import { generationResults, generationRun, noReads } from './helpers/generation-run';
import {
  G, L, answerOf, choose, form, generateButton, line, messages, mountGenerate, openStep, person, posted, section, settled, stubServer, type StubServer, type User,
} from './helpers/generate-form';

const M = G.month, S = G.summary;
const monthly = [{ value: 'lt-annual', label: 'Annual Leave', usesMonthlyAccrual: true }, { value: 'lt-sick', label: 'Sick Leave', usesMonthlyAccrual: false }];

let server: StubServer;
beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/admin/leave-config/generate');
  server = stubServer();
});
const mount = (over: Parameters<typeof mountGenerate>[1] = {}) => mountGenerate(server, { leaveTypes: monthly, ...over });
const field = () => screen.queryByTestId('generate-until-month');
const month = () => form().querySelector<HTMLSelectElement>('select[name="untilMonth"]')!;
const year = () => form().querySelector<HTMLSelectElement>('select[name="year"]')!;
/** The reason on show: the ones that keep its room are hidden from everyone. */
const hint = () => [...document.getElementById(month().getAttribute('aria-describedby')!)!.querySelectorAll('p')].filter((p) => !p.hasAttribute('aria-hidden')).map((p) => p.textContent);
async function generate(user: User) {
  await settled();
  await openStep(user, 'process');
  await user.click(generateButton()!);
  await waitFor(() => expect(server.action).toHaveBeenCalledTimes(1));
  return posted(server.action.mock.calls[0][0]);
}

describe('the field', () => {
  it('all twelve months, the current one chosen; those that have not started cannot be, and the reason is in words', async () => {
    mount();
    const options = [...month().options];
    expect(options.map((o) => o.textContent)).toEqual(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November (Not earned yet)', 'December (Not earned yet)']);
    expect(options.filter((o) => o.disabled).map((o) => o.value)).toEqual(['11', '12']);
    expect(month().value).toBe('10');
    expect(screen.getByRole('combobox', { name: M.label })).toBe(month());
    expect(hint()).toEqual(['Used for: Annual Leave (Monthly Accrual).', 'November and December have not started, so nothing is earned for them yet.']);
    await settled();
    expect(server.last()).toMatchObject({ year: 2026, untilMonth: 10 });
  });

  it('posts the month after the year, asks the preview for the same one, and the step says it', async () => {
    const { user } = mount();
    await user.selectOptions(month(), 'September');
    await settled();
    expect(server.last()).toMatchObject({ year: 2026, untilMonth: 9, leaveTypeIds: [] });
    // fed8129b: the choices are named in step 3, and no longer under the step bar.
    await openStep(user, 'validate');
    expect(screen.getByTestId('generate-choices').textContent).toContain('Leave year 2026, until September');
    expect(await generate(user)).toEqual([
      ['year', '2026'], ['untilMonth', '9'], ['targetMode', 'criteria'], ['targetModeRadio', 'on'], ['hiredFrom', ''], ['minYearsOfService', ''],
    ]);
  });

  it('keeps the chosen month in a year where it can be chosen, and starts again where it cannot', async () => {
    const { user } = mount();
    await user.selectOptions(month(), 'September');
    await user.selectOptions(year(), '2025');
    expect(month().value).toBe('9');
    expect([...month().options].some((o) => o.disabled)).toBe(false);
    expect(hint()[1]).toBe('An employee who already has leave for the next leave year gets nothing more for 2025.');
    await user.selectOptions(year(), '2027');
    expect([month().value, month().disabled, month().selectedOptions[0].textContent]).toEqual(['', true, M.none]);
    expect(hint()[1]).toBe('2027 has not started, so nothing is earned for it yet and no month can be chosen.');
    await settled();
    expect(server.last()).not.toHaveProperty('untilMonth');
    await user.selectOptions(year(), '2026');
    expect(month().value).toBe('10');
  });

  it('November chosen for last year becomes the current month for this one; untouched, a past year means its December', async () => {
    const { user } = mount();
    await user.selectOptions(year(), '2025');
    expect(month().value).toBe('12');
    await user.selectOptions(month(), 'November');
    await user.selectOptions(year(), '2026');
    expect(month().value).toBe('10');
  });

  it('only other earning methods chosen: it is not used and posts nothing; the month is there again with Annual Leave', async () => {
    const { user } = mount();
    await user.selectOptions(month(), 'September');
    await choose(user, G.types.label, 'Sick Leave');
    expect([field()!.dataset.used, month().disabled]).toEqual(['false', true]);
    await settled();
    expect(server.last()).not.toHaveProperty('untilMonth');
    await choose(user, G.types.label, 'Annual Leave');
    expect([field()!.dataset.used, month().value]).toEqual(['true', '9']);
    await choose(user, G.types.label, 'Annual Leave');
    expect((await generate(user)).map(([name]) => name)).not.toContain('untilMonth');
  });

  it('is not on the page when no leave type uses Monthly Accrual', () => {
    mount({ leaveTypes: monthly.map((o) => ({ ...o, usesMonthlyAccrual: false })) });
    expect(field()).toBeNull();
  });

  it('works from the keyboard', async () => {
    const { user } = mount();
    year().focus();
    await user.tab();
    expect(document.activeElement).toBe(month());
  });
});

/** Aina: the approved picture. Nur joined after the month. */
const lines: LeaveGenerationLine[] = [
  line({ outcome: 'earned_method', days: 0, earnedAccrual: 'topped_up', summary: {
    earningMethod: 'earned_monthly', untilMonth: 9, earnedToDate: 12, existing: 10.67, additional: 1.33,
    working: { method: 'earned_monthly', firstYearAtOnce: false, annualDays: 16, totalPeriods: 12, periods: 9, beforeLimits: 12 } } }),
  line({ leaveTypeId: 'lt-sick', leaveTypeName: 'Medical Leave', outcome: 'already_open', days: 0, summary: { earningMethod: 'grant_on_hire_prorated', untilMonth: null, earnedToDate: 14, existing: 14, additional: 0, working: null } }),
  line({ employmentId: 'e-2', employeeName: 'Employee 2', outcome: 'earned_method', days: 0, joinedAfterMonth: '2026-10-05', summary: { earningMethod: 'earned_monthly', untilMonth: 9, earnedToDate: null, existing: null, additional: 0, working: null } }),
];
const answer = (over: Parameters<typeof answerOf>[1] = {}) => answerOf([person(1, 'granted', { days: 1.33 }), person(2, 'not_granted')], {
  lines, untilMonth: 9,
  accrual: { annualLeaveLines: 2, notAnnualLeaveLines: 0, skippedFutureYear: false, heldBackNextYearStarted: 0, forfeits: 0, asOf: '2026-09-30', posted: 1, upToDate: 0, days: 1.33,
    byLeaveType: [{ leaveTypeId: 'lt-annual', leaveTypeName: 'Annual Leave', posted: 1, upToDate: 0, days: 1.33 }], error: null, month: { untilMonth: 9, asOf: '2026-09-30', leaveTypeIds: ['lt-annual'] } },
  ...over,
});
const tableRows = (table: HTMLElement) => [...table.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent));
async function details(user: User, name: string) {
  const row = within(section('validate')).getByText(name).closest('tr')!;
  await user.click(within(row).getByRole('button', { name: G.results.showDetailsOf.replace('{name}', name) }));
  return row.nextElementSibling as HTMLElement;
}

describe('the preview', () => {
  it('starts an employee’s details with the six columns, and says how the monthly figure comes about', async () => {
    server.answerWith(answer());
    const { user } = mount();
    await user.selectOptions(month(), 'September');
    await settled();
    await openStep(user, 'validate');
    const panel = await details(user, 'Employee 1');
    const table = within(panel).getByTestId('generate-summary-table');
    expect(panel.querySelector('table')).toBe(table);
    expect(tableRows(table)).toEqual([
      ['Leave Type', 'Earning Method', 'Selected Month', 'Entitlement Earned to Date', 'Existing Entitlement', 'Additional Entitlement to Be Generated'],
      ['Annual Leave', 'Monthly Accrual', 'September 2026', '12.00', '10.67', '1.33'],
      ['Medical Leave', 'Yearly Accrual on the 1st day of the year', 'Not used', '14.00', '14.00', '0.00'],
    ]);
    expect(within(panel).getByText('Annual Leave: 16.00 days a year ÷ 12 × 9 months = 12.00.')).toBeTruthy();
    // A table wider than a phone can be reached and scrolled with the keyboard.
    expect(table.parentElement!.tabIndex).toBe(0);
  });

  it('a figure the run did not work out is a dash, and the reason names the joining date', async () => {
    server.answerWith(answer());
    const { user } = mount();
    await settled();
    await openStep(user, 'validate');
    expect(within(section('validate')).getByText('Employee 2').closest('tr')!.textContent).toContain('Joined on 05-Oct-2026, after the chosen month');
    const table = within(await details(user, 'Employee 2')).getByTestId('generate-summary-table');
    expect(tableRows(table)[1].slice(2)).toEqual(['September 2026', '—', '—', '0.00']);
  });

  it('the month is among the choices, on this step and in the confirmation', async () => {
    server.answerWith(answer());
    const { user } = mount();
    await user.selectOptions(month(), 'September');
    await settled();
    await openStep(user, 'validate');
    expect(screen.getByTestId('generate-choices').textContent).toContain('until September');
    await openStep(user, 'process');
    const label = within(section('process')).getByText(M.label);
    expect(label.parentElement!.textContent).toBe(`${M.label}September 2026`);
  });

  it('a run without a month names none', async () => {
    const { user } = mount({ leaveTypes: monthly.map((o) => ({ ...o, usesMonthlyAccrual: false })) });
    await settled();
    await openStep(user, 'process');
    expect(within(section('process')).queryByText(M.label)).toBeNull();
  });

  it('says which leave types failed, keeps the others’ figures, and gives both dates', async () => {
    const base = answer().accrual!;
    server.answerWith(answer({ accrual: { ...base, asOf: '2026-10-20', error: 'Injected', failedLeaveTypes: ['Annual Leave'], heldBackNextYearStarted: 2, byLeaveType: [{ leaveTypeId: 'lt-other', leaveTypeName: 'Other Annual Leave', posted: 1, upToDate: 0, days: 32 }] } }));
    const { user } = mount();
    await settled();
    await openStep(user, 'validate');
    const text = section('validate').textContent!;
    expect(text).toContain('The earned days of Annual Leave could not be worked out (Injected).');
    expect(text).toContain('2 employees will get no more earned days for 2026: their next leave year has already started');
    expect(text).toContain('Monthly Accrual is earned to 30-Sep-2026. Other earned leave is earned to 20-Oct-2026.');
    expect(text).toContain('Other Annual Leave');
  });
});

describe('the records', () => {
  const run = (id: string, untilMonth: number | null) => generationRun({ id, createdAt: '2026-10-20T02:32:00.000Z', untilMonth });
  const NEW = '7f4a1c2e-0000-4000-8000-000000000001', OLD = '3b9d22e1-0000-4000-8000-000000000002';

  // a90db304 — UPDATED ON PURPOSE: View Results says the month among the run's facts. fed8129b: in the list it stands beside the year,
  // in the column of the year and the leave types.
  it('say the month beside the year and in View Results; an older run has none', async () => {
    const rows = [run(NEW, 9), run(OLD, null)];
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">
        <GenerateRecords rows={rows} size={10} from={1} total={{ count: 2, capped: false }} previousHref={null} nextHref={null} narrowed={{}} leaveType={null}
          {...noReads} readRun={async ({ runId }) => ({ ok: true, value: generationResults(rows.find((r) => r.id === runId)!) })} />
      </NextIntlClientProvider>,
    );
    const cells = (id: string) => [...document.querySelector(`tr[data-run="${id}"]`)!.children].slice(2, 3).map((c) => c.textContent);
    expect([cells(NEW), cells(OLD)]).toEqual([['2026 · SeptemberAnnual Leave'], ['2026Annual Leave']]);
    const user = userEvent.setup();
    const monthOf = async (id: string) => {
      await user.click(within(document.querySelector<HTMLElement>(`tr[data-run="${id}"]`)!).getByRole('button', { name: new RegExp(`^${L.generateRunsViewResults}`) }));
      const text = within(await screen.findByRole('dialog')).getByText(messages.admin.leaveGenerate.records.month).nextElementSibling!.textContent;
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      return text;
    };
    expect([await monthOf(NEW), await monthOf(OLD)]).toEqual(['September', '–']);
  });
});
