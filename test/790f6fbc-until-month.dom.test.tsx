/**
 * Board 790f6fbc: GENERATE ENTITLEMENT UNTIL MONTH on the screen: the field on step 1 and what it posts, and the month in the
 * confirmation and the records. The day on screen is 20 October 2026.
 *
 * UPDATED FOR 470dbc9d, on purpose: the preview step is withdrawn at the reporter's request, and the table of six columns it had at the
 * top of an employee's details went with it. Who is selected does not depend on the month, so the server is not asked again for it.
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
import { generationResults, generationRun, noReads } from './helpers/generation-run';
import {
  G, L, choices, choose, form, generateButton, messages, mountGenerate, openStep, pickMethod, posted, stubServer, type StubServer, type User,
} from './helpers/generate-form';

const M = G.month;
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
  });

  it('posts the month after the year, step 3 says it, and it is no part of who is selected', async () => {
    const { user } = mount();
    await user.selectOptions(month(), 'September');
    await openStep(user, 'employees');
    await pickMethod(user, 'criteria');
    await waitFor(() => expect(server.last()).toMatchObject({ year: 2026, targetMode: 'criteria' }));
    expect(server.last()).not.toHaveProperty('untilMonth');
    await openStep(user, 'process');
    expect(choices().month).toBe('September 2026');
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
    await openStep(user, 'process');
    expect(choices()).not.toHaveProperty('month');
    await openStep(user, 'types');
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
    await openStep(user, 'process');
    expect(choices()).not.toHaveProperty('month');
    await openStep(user, 'types');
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
