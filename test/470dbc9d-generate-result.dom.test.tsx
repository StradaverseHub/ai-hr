/**
 * Board 470dbc9d revision 2: WHOM A RUN FAILED FOR, on the screen: one line for each employee and leave type, with why, what to do and
 * the way to the exact place; grouped by reason, searched and paged by the server; and Generate Again for the ones another run can help.
 *
 * Every reason a run can keep has its words in all six languages: the keys are computed, so nothing else would notice one that is
 * missing. What the server answers is test/470dbc9d-generation-results-db.test.ts; the look is test/470dbc9d-generate.browser.test.tsx.
 * Fictional data only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { FailedEmployees, type ReadFailed } from '../components/leave/generate-result';
import { generationFixHref } from '../lib/leave-generation-fix';
import type { GenerationFailedRow } from '../lib/leave-generation-people';
import { GENERATION_FAILED_REASONS, NOT_CLEARED_BY_GENERATING, type GenerationFailedReason, type GenerationReasonDetail } from '../lib/leave-generation-status';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import type { LeaveGenerationFailedPage } from '../packs/leave/service';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const G = en.admin.leaveGenerate;
const RUN = '7f4a1c2e-0000-4000-8000-000000000001';
const TYPE = '99999999-9999-4999-8999-999999999999';
const TABLE = '88888888-8888-4888-8888-888888888888';
const who = (n: number) => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`;

/** What the run keeps with the reasons about a table. */
const DETAIL: Partial<Record<GenerationFailedReason, GenerationReasonDetail>> = {
  no_table: { kind: 'no_table', on: '2027-01-01' },
  no_tables: { kind: 'no_tables', on: '2027-01-01' },
  no_tier: { kind: 'no_tier', on: '2027-01-01', tableId: TABLE, tableName: 'Annual Leave: Office', years: 0, fromYears: 1 },
  zero_days: { kind: 'zero_days', on: '2027-01-01', tableId: TABLE, tableName: 'Annual Leave: Office', years: 3 },
  table_later: { kind: 'table_later', on: '2027-01-01', tableId: TABLE, tableName: 'Annual Leave: Office', years: 3 },
};
const failed = (n: number, reason: GenerationFailedReason, over: Partial<GenerationFailedRow> = {}): GenerationFailedRow => ({
  employmentId: who(n), name: `Fictional Person ${String(n).padStart(2, '0')}`, employeeCode: `FP-${n}`, leaveTypeId: TYPE, leaveTypeName: 'Annual Leave', reason,
  detail: DETAIL[reason] ?? null, ...over,
});
/** One employee for each reason there is, in the order of the list. */
const everyReason = GENERATION_FAILED_REASONS.map((reason, i) => failed(i + 1, reason));

/** The server's own answer (core/leave-generation-failed.ts), over these rows. */
const answerOf = (all: GenerationFailedRow[], size = 25): ReadFailed => async ({ reason, search, after }) => {
  const found = all.filter((r) => (!reason || r.reason === reason) && `${r.name} ${r.employeeCode}`.toLowerCase().includes(search.trim().toLowerCase()));
  const from = after ? found.findIndex((r) => `${r.employmentId}|${r.leaveTypeId ?? ''}` === after) + 1 : 0;
  const rows = found.slice(from, from + size);
  const last = rows.at(-1);
  const employees = (of: GenerationFailedRow[]) => new Set(of.map((r) => r.employmentId)).size;
  const value: LeaveGenerationFailedPage = {
    rows,
    next: from + rows.length < found.length && last ? `${last.employmentId}|${last.leaveTypeId ?? ''}` : null,
    total: { count: found.length, capped: false },
    employees: employees(all),
    reasons: GENERATION_FAILED_REASONS.filter((r) => all.some((x) => x.reason === r)).map((r) => ({ reason: r, employees: employees(all.filter((x) => x.reason === r)) })),
    again: employees(all.filter((r) => !NOT_CLEARED_BY_GENERATING.includes(r.reason))),
  };
  return { ok: true, value };
};
const read = vi.fn<ReadFailed>();
beforeEach(() => {
  read.mockReset();
  read.mockImplementation(answerOf(everyReason));
});
async function mount(locale: Locale = 'en', employees = everyReason.length) {
  render(
    <NextIntlClientProvider
      locale={locale}
      messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}
      onError={(e) => { throw e; }}
    >
      <FailedEmployees runId={RUN} employees={employees} read={read} />
    </NextIntlClientProvider>,
  );
  await waitFor(() => expect(rows().length).toBeGreaterThan(0));
  return userEvent.setup();
}
const block = () => screen.getByTestId('generate-failed');
const rows = () => [...block().querySelectorAll<HTMLElement>('tr[data-failed]')];
const cells = (tr: HTMLElement) => [...tr.querySelectorAll('td')].map((td) => td.textContent);
const reasonOf = (reason: GenerationFailedReason) => rows().find((tr) => tr.dataset.failed === reason)!;

describe('a line of the list', () => {
  it('says who, which leave type, why, and what to do', async () => {
    await mount();
    expect(within(block()).getAllByRole('columnheader').map((th) => th.textContent)).toEqual([
      en.admin.leave.generateIssuesEmployee, en.admin.leave.generateIssuesType, 'Why it failed', 'What to do',
    ]);
    expect(cells(reasonOf('no_table'))).toEqual([
      'Fictional Person 01FP-1', 'Annual Leave', 'Not in any Annual Leave table',
      'Add to a tableThe table covers them from the day you add them. Add earlier days in Leave Adjustments.',
    ]);
    expect(cells(reasonOf('no_tier')).slice(2)).toEqual([
      'Has 0 years of service. The table Annual Leave: Office starts at 1 year.',
      'Open the table Annual Leave: OfficeCheck the first years of the table, then generate again.',
    ]);
    expect(cells(reasonOf('table_later')).slice(2)).toEqual([
      'In one of the Annual Leave tables now, but not on 01-Jan-2027, the day this entitlement counts from',
      'Open Leave AdjustmentsCheck the days, then add them there. Generating again does not add them.',
    ]);
    expect(cells(reasonOf('information_correction'))[2]).toBe('The employee record was corrected during the year, so HR checks the days first');
  });

  it('a reason about the employee names every leave type of the run', async () => {
    read.mockImplementation(answerOf([failed(1, 'information_correction', { leaveTypeId: null, leaveTypeName: null })]));
    await mount('en', 1);
    expect(cells(rows()[0])[1]).toBe(G.failed.everyType);
  });

  it('its link opens the exact place, for the employee and the leave type it names', async () => {
    await mount();
    const href = (reason: GenerationFailedReason) => within(reasonOf(reason)).getByRole('link').getAttribute('href')!;
    for (const row of everyReason) expect(href(row.reason), row.reason).toBe(generationFixHref(row));
    const at = (reason: GenerationFailedReason) => new URL(href(reason), 'https://hr.example');
    // Written out, not read from the rule: the pages, and what each one is told.
    expect(at('no_table').pathname).toBe('/admin/leave-config/entitlement-tables');
    expect(at('no_table').searchParams.get('employee')).toBe(who(1));
    expect(at('no_table').searchParams.get('leaveType')).toBe(TYPE);
    expect(href('no_tables')).toContain('/admin/leave-config/entitlement-tables');
    for (const reason of ['no_tier', 'zero_days'] as const) expect(href(reason), reason).toContain(TABLE);
    expect(href('unconfigured_method')).toContain(TYPE);
    for (const reason of ['table_later', 'information_correction'] as const) {
      expect(at(reason).pathname, reason).toBe('/admin/leave-config/adjustments/new');
      expect(href(reason), reason).toContain(who(GENERATION_FAILED_REASONS.indexOf(reason) + 1));
    }
    for (const reason of ['pack_blocked', 'timeout', 'access_lost', 'engine_error'] as const) {
      expect(href(reason), reason).toBe(`/personnel/${who(GENERATION_FAILED_REASONS.indexOf(reason) + 1)}`);
    }
  });
});

describe('every reason has its words', () => {
  it.each(Object.keys(RAW) as Locale[])('%s: why, what to do, the link and the short name, with every fact filled in', async (locale) => {
    await mount(locale);
    const F = RAW[locale].admin.leaveGenerate.failed as Record<string, string>;
    for (const reason of GENERATION_FAILED_REASONS) {
      for (const part of ['short', 'why', 'do', 'link']) expect(F[`${part}_${reason}`]?.length, `${part}_${reason}`).toBeGreaterThan(1);
      expect(reasonOf(reason), reason).toBeTruthy();
    }
    // `onError` above throws for a key or a fact that is missing. A computed key that is not there paints its own path.
    expect(block().textContent).not.toMatch(/admin\.leaveGenerate|(why|do|link|short)_|\{|\}|undefined|\[\[/);
    const options = [...block().querySelectorAll('select option')].map((o) => o.textContent!);
    expect(options).toHaveLength(GENERATION_FAILED_REASONS.length + 1);
    expect(new Set(options).size, 'no two reasons read the same').toBe(options.length);
    cleanup();
  });
});

describe('the list', () => {
  const many = Array.from({ length: 60 }, (_, i) => failed(i + 1, i < 40 ? 'no_table' : i < 55 ? 'no_tier' : 'information_correction'));

  it('the reasons with how many employees each has; choosing one asks the server for it', async () => {
    read.mockImplementation(answerOf(many));
    const user = await mount('en', 60);
    const choice = within(block()).getByRole<HTMLSelectElement>('combobox', { name: G.failed.byReason });
    expect([...choice.options].map((o) => o.textContent)).toEqual([
      'All reasons (60)', `${G.failed.short_no_table} (40)`, `${G.failed.short_no_tier} (15)`, `${G.failed.short_information_correction} (5)`,
    ]);
    await user.selectOptions(choice, 'no_tier');
    await waitFor(() => expect(rows().map((tr) => tr.dataset.failed)).toEqual(Array(15).fill('no_tier')));
    expect(read).toHaveBeenLastCalledWith({ runId: RUN, reason: 'no_tier', search: '', after: null });
    expect(choice.options[0].textContent, 'the counts are of the whole run').toBe('All reasons (60)');
  });

  it('25 to a page, and the pages and the search reach everybody', async () => {
    read.mockImplementation(answerOf(many));
    const user = await mount('en', 60);
    const met = rows().map((tr) => tr.querySelector('span')!.textContent);
    for (const range of ['26 to 50 of 60', '51 to 60 of 60']) {
      await user.click(within(block()).getByRole('button', { name: en.components.pagedSearch.next }));
      await within(block()).findByText(range);
      met.push(...rows().map((tr) => tr.querySelector('span')!.textContent));
    }
    expect(met).toEqual(many.map((r) => r.name));
    await user.type(within(block()).getByRole('searchbox', { name: G.search }), 'fp-47');
    await waitFor(() => expect(rows().map((tr) => tr.querySelector('span')!.textContent)).toEqual(['Fictional Person 47']));
    await user.type(within(block()).getByRole('searchbox', { name: G.search }), 'x');
    expect(await within(block()).findByText('No employee matches “fp-47x”.')).toBeTruthy();
  });

  it('a list that cannot be read says so and asks again', async () => {
    read.mockResolvedValueOnce({ ok: false, error: 'The list could not be read.' });
    render(<NextIntlClientProvider locale="en" messages={en}><FailedEmployees runId={RUN} employees={3} read={read} /></NextIntlClientProvider>);
    const user = userEvent.setup();
    expect(await screen.findByText('The list could not be read.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: en.components.pagedSearch.retry }));
    await waitFor(() => expect(rows()).toHaveLength(everyReason.length));
  });
});

describe('Generate Again for Failed Employees', () => {
  const link = () => within(block()).queryByRole('link', { name: /^Generate Again/ });

  it('says how many it takes, leaves out the ones generating cannot help, and its address holds the run and nobody', async () => {
    await mount();
    const takes = GENERATION_FAILED_REASONS.length - 2;
    expect(link()!.textContent).toBe(`Generate Again for Failed Employees (${takes})`);
    expect(link()!.getAttribute('href')).toBe(`/admin/leave-config/generate?again=${RUN}`);
    expect(block().textContent).toContain('Generating again does not help 2 of them. What to do is beside each reason.');
  });

  it('is not offered when it could help nobody', async () => {
    read.mockImplementation(answerOf([failed(1, 'information_correction')]));
    await mount('en', 1);
    expect(link()).toBeNull();
  });

  it('with everybody taken there is nothing more to say', async () => {
    read.mockImplementation(answerOf([failed(1, 'no_table'), failed(2, 'no_tier')]));
    await mount('en', 2);
    expect(link()!.textContent).toBe('Generate Again for Failed Employees (2)');
    expect(block().textContent).not.toContain('does not help');
  });
});
