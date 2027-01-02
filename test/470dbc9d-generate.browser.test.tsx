/**
 * Board 470dbc9d revision 2: GENERATE ENTITLEMENT IN THREE STEPS AND ITS RESULT, drawn by a real engine (jsdom computes no layout), with
 * the 48 employees of the approved pictures, at 1440, 1280 and 390 pixels:
 *   · step 2 is one column: the choice, the filters and then the employees, each as wide as the step; Process names the year, the leave
 *     types and the employees in three lines; the result is three figures in a row and the failed employees with why and what to do;
 *   · everything is inside the window in six languages and no words come out of their box; on a phone only the tables scroll;
 *   · in every look, a filter, a search, another page and a reason change the lines and move nothing else, in any frame drawn on the way;
 *   · every word can be read against its colour, light and dark;
 *   · the way of choosing, the search, a failed employee's link and Generate Again are used from the keyboard.
 * The pictures are printed once, for whoever compares them with the approved ones. Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/leave-config/generate',
  useSearchParams: () => new URLSearchParams(),
}));

import '../app/globals.css';
import '../app/action-feedback.css';
import '../app/atelier.css';
import '../app/atelier-action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { ActionFeedbackProvider } from '../components/action-feedback';
import { GenerateForm } from '../components/leave/generate-form';
import { GenerateRunCard } from '../components/leave/generate-run-card';
import type { GenerationQuestion } from '../components/leave/generate-selection';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { UI_THEMES, type UiTheme } from '../lib/ui-theme';
import { at, drawnOnce, movedIn, overruns, picture, spills, unreadable, wordsOf } from './helpers/drawn-screen';
import { TODAY, employee, stubServer } from './helpers/generate-form-data';
import { everyReason, failed, failedServer } from './helpers/generate-failed-data';
import { generationRun } from './helpers/generation-run';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1440, 1280, 390] as const;
type Width = (typeof WIDTHS)[number];
const G = en.admin.leaveGenerate;

/** The approved pictures: Contoh Retail, two departments, permanent employees. */
const sections = [
  { key: 'company', title: 'Company Information', fields: [
    { name: 'companyIds', label: 'Company', kind: 'multi' as const, options: [{ value: 'c1', label: 'Contoh Retail' }] },
    { name: 'departmentIds', label: 'Department', kind: 'multi' as const, options: [{ value: 'd1', label: 'Finance' }, { value: 'd2', label: 'Operations' }] },
  ] },
  { key: 'employment', title: 'Employment Information', fields: [{ name: 'employmentTypes', label: 'Employment Type', kind: 'multi' as const, options: [{ value: 'permanent', label: 'Permanent' }] }] },
];
const SURNAMES = ['Rahman', 'Fernandez', 'Subramaniam', 'Wong'];
const staffed = Array.from({ length: 248 }, (_, i) => employee(i + 1, {
  name: `Fictional ${SURNAMES[i % 4]} ${String(i + 1).padStart(3, '0')}`, company: i < 48 ? 'Contoh Retail' : 'Contoh Logistics and Distribution Services', department: i % 2 ? 'Finance' : 'Operations', position: i % 3 ? 'Executive' : 'Senior Warehouse Supervisor',
}));
/** Everybody in the tables, 48 by a company, nobody by a company and a department nobody is in. */
const answer = (q: GenerationQuestion) => ({
  all: q.targetMode === 'tables' ? staffed : q.criteria.departmentIds?.includes('d2') && q.criteria.departmentIds.length === 1 ? [] : q.criteria.companyIds ? staffed.slice(0, 48) : staffed,
  outside: { employees: 12, leaveType: { id: 'lt-annual', name: 'Annual Leave' } },
});
const three = [failed(1, 'no_table', { name: 'Fictional Aina' }), failed(2, 'no_tier', { name: 'Fictional Badrul' }), failed(3, 'information_correction', { name: 'Fictional Chong', leaveTypeId: null, leaveTypeName: null })];
/** Thirty lines over every reason there is, so the longest words of each language are drawn and there is a second page. */
const thirty = [...everyReason, ...Array.from({ length: 30 - everyReason.length }, (_, i) => failed(i + 40, 'no_table'))];
const run = (n: number, results: { given: number; already: number; failed: number; notApplicable: number }) => generationRun({ id: `7f4a1c2e-0000-4000-8000-00000000000${n}`, leaveYear: 2027, results });

async function mount(width: Width, locale: Locale, { look = 'atelier', dark = false, all = false }: { look?: UiTheme; dark?: boolean; all?: boolean } = {}) {
  window.localStorage.clear();
  await page.viewport(width, 1000);
  document.documentElement.setAttribute('data-ui-theme', look);
  document.documentElement.classList.toggle('dark', dark);
  document.body.style.margin = '0';
  const server = stubServer(answer);
  await act(async () => {
    render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
        <ActionFeedbackProvider>
          {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width on a phone. */}
          <main data-testid="main" className="space-y-6" style={{ boxSizing: 'border-box', width: width >= 1280 ? width - 248 : width, padding: width === 390 ? '16px' : '16px 32px', background: 'var(--background)' }}>
            {all
              ? <GenerateRunCard run={run(1, { given: 5, already: 2, failed: thirty.length, notApplicable: 4 })} readFailed={failedServer(thirty)} />
              : <GenerateRunCard run={run(1, { given: 38, already: 7, failed: 3, notApplicable: 0 })} readFailed={failedServer(three)} />}
            {/* The form has no box of its own (598a34e2): the page around it is a column, as here. */}
            <div data-testid="form-place" className="flex flex-col gap-3">
              <GenerateForm action={server.action} selectEmployees={server.select} searchEmployees={server.search} readPasted={server.readPasted}
                years={[2026, 2027, 2028]} defaultYear={2027} today={TODAY} criteriaSections={sections}
                leaveTypes={[{ value: 'lt-annual', label: 'Annual Leave' }, { value: 'lt-sick', label: 'Sick Leave' }]} />
            </div>
          </main>
        </ActionFeedbackProvider>
      </NextIntlClientProvider>,
    );
  });
  await waitFor(() => expect(lines().length).toBeGreaterThan(0), { timeout: 8_000 });
  await document.fonts.ready;
  return server;
}
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const form = () => screen.getByTestId('generate-form');
const place = () => screen.getByTestId('form-place');
const step = () => form().querySelector<HTMLElement>('section[data-generate-step="employees"]')!;
const card = () => screen.getByTestId('generate-run-card');
const failures = () => screen.getByTestId('generate-failed');
const lines = () => [...failures().querySelectorAll<HTMLElement>('tr[data-failed]')];
const selected = () => screen.getByTestId('generate-selected');
const people = () => [...selected().querySelectorAll<HTMLElement>('tr[data-employee]')];
const count = () => selected().querySelector('[data-figure="selected"]')?.textContent;
const settled = () => waitFor(() => expect(form().getAttribute('aria-busy')).toBe('false'), { timeout: 8_000 });
const read = () => waitFor(() => expect(failures().querySelector('table')!.getAttribute('aria-busy')).toBe('false'), { timeout: 8_000 });
const goTo = async (key: string) => {
  await act(async () => { form().querySelector<HTMLButtonElement>(`[data-step="${key}"] button`)!.click(); });
  await waitFor(() => expect(form().querySelector(`[data-step="${key}"]`)!.getAttribute('data-state')).toBe('current'));
  await settled();
};
const method = async (n: 0 | 1 | 2) => { await act(async () => { within(step()).getAllByRole('radio')[n].click(); }); await settled(); };
const tick = async (field: string, option: string) => {
  const box = step().querySelector<HTMLElement>(`[data-criteria-field="${field}"]`)!;
  const trigger = box.querySelector<HTMLButtonElement>('button')!;
  await act(async () => { trigger.click(); });
  await act(async () => { screen.getByRole('checkbox', { name: option }).click(); });
  await act(async () => { trigger.click(); });
  await settled();
};
const type = async (inside: HTMLElement, text: string) => { await act(async () => { fireEvent.change(within(inside).getByRole('searchbox'), { target: { value: text } }); }); };
const inWindow = (width: Width) => expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(width);
const fits = (table: HTMLElement, width: Width) => {
  const box = table.parentElement!;
  if (width >= 1280) expect(box.scrollWidth, 'the last column is on the screen').toBeLessThanOrEqual(box.clientWidth);
  else expect(box.scrollWidth, 'scrolls in its own box').toBeGreaterThan(box.clientWidth);
};

describe('the three steps and the result', () => {
  it.each(LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const)))('%s at %i pixels: everything in its place', async (locale, width) => {
    await mount(width, locale, { all: true });
    const main = screen.getByTestId('main');
    // The result: three figures, and a line for each reason with the longest words of the language.
    const figures = [...screen.getByTestId('generate-results').querySelectorAll<HTMLElement>('dl > div')];
    expect(figures.map((el) => el.querySelector('[data-figure]')!.textContent)).toEqual(['41', '7', '30']);
    if (width >= 1280) expect(new Set(figures.map((el) => Math.round(at(el).top))).size, 'in one row').toBe(1);
    expect(lines()).toHaveLength(25);
    expect(new Set(lines().map((el) => Math.round(at(el).height))).size, 'even lines').toBe(1);
    fits(failures().querySelector('table')!, width);
    expect([...overruns(card()), ...spills(card())]).toEqual([]);
    // What to do begins with a link that looks like one, in every look, and stands above its own sentence.
    for (const line of lines()) {
      const link = line.querySelector('a')!;
      expect(getComputedStyle(link).textDecorationLine).toBe('underline');
      expect(Math.abs(at(link).left - at(link.nextElementSibling!).left), 'one left edge').toBeLessThanOrEqual(0.5);
    }

    // Step 2: one column. The filters and the employees are as wide as the step, whichever way they are chosen.
    await goTo('employees');
    expect(form().querySelectorAll('[data-step]')).toHaveLength(3);
    for (const [n, total] of [[0, '248'], [1, '248']] as const) {
      await method(n);
      expect(count()).toBe(total);
      expect(people()).toHaveLength(25);
      expect(Math.abs(at(selected()).width - at(step()).width), 'the employees take the full width').toBeLessThanOrEqual(1);
      fits(selected().querySelector('table')!, width);
      expect([...overruns(place()), ...spills(place())]).toEqual([]);
    }
    const filters = screen.getByTestId('criteria-filter');
    expect(Math.abs(at(filters).width - at(step()).width), 'and so do the filters').toBeLessThanOrEqual(1);
    expect(at(selected()).top, 'the employees are under the filters').toBeGreaterThanOrEqual(at(filters).bottom);
    expect(new Set(people().map((el) => Math.round(at(el).height))).size, 'even lines').toBe(1);
    if (width >= 1280 && locale === 'en') {
      const radios = within(step()).getAllByRole('radio');
      expect(new Set(radios.map((el) => Math.round(at(el).top))).size, 'the three ways in one row').toBe(1);
    }
    await tick('companyIds', 'Contoh Retail');
    expect(count()).toBe('48');

    // Process: year, leave types, employees.
    await goTo('process');
    expect([...screen.getByTestId('generate-choices').querySelectorAll<HTMLElement>('[data-choice]')].map((el) => el.dataset.choice)).toEqual(['year', 'types', 'employees']);
    expect([...overruns(main), ...spills(form())]).toEqual([]);
    inWindow(width);
  }, 60_000);

  it.each(UI_THEMES.flatMap((look) => ([1280, 390] as const).map((width) => [look, width] as const)))('%s at %i pixels: a filter, a search, another page and a reason move nothing', async (look, width) => {
    await mount(width, 'en', { look, all: true });
    const moved: Record<string, string[]> = {};
    // The employees scroll in a box of their own (598a34e2): the box, its column names and its page buttons stay, for one employee as for 25.
    const inForm = (what: () => Promise<unknown>) => movedIn(step, what, 10, '[data-testid="generate-selected-list"]');
    const inCard = (what: () => Promise<unknown>) => movedIn(card, what, 10);
    await goTo('employees');
    const list = within(selected()).getByTestId('generate-selected-list');
    expect(list.scrollHeight, 'there is more to scroll to in the box').toBeGreaterThan(list.clientHeight);
    const next = (inside: HTMLElement, name: string) => async () => {
      const first = inside.querySelector('tbody tr')!.textContent;
      await act(async () => { within(inside).getByRole('button', { name }).click(); });
      await waitFor(() => expect(inside.querySelector('tbody tr')!.textContent).not.toBe(first));
    };
    moved['tables, another page'] = await inForm(next(selected(), en.pagination.nextPage));
    moved['tables, one name'] = await inForm(async () => { await type(selected(), 'Fictional Wong 004'); await waitFor(() => expect(people()).toHaveLength(1), { timeout: 8_000 }); });
    await type(selected(), '');
    await method(1);
    moved['a company'] = await inForm(async () => { await tick('companyIds', 'Contoh Retail'); await waitFor(() => expect(count()).toBe('48')); });
    moved['a department nobody is in'] = await inForm(async () => { await tick('departmentIds', 'Operations'); await waitFor(() => expect(count()).toBe('0')); });
    moved['and one more'] = await inForm(async () => { await tick('departmentIds', 'Finance'); await waitFor(() => expect(count()).toBe('48')); });
    moved['no filter'] = await inForm(async () => { await act(async () => { within(step()).getByRole('button', { name: en.admin.leave.generateClearAllFilters }).click(); }); await waitFor(() => expect(count()).toBe('248')); });

    const reason = async (value: string, n: number) => {
      await act(async () => { fireEvent.change(within(failures()).getByLabelText(G.failed.byReason), { target: { value } }); });
      await waitFor(() => expect(lines()).toHaveLength(n));
      await read();
    };
    moved['failed: one reason'] = await inCard(() => reason('timeout', 1));
    moved['failed: every reason'] = await inCard(() => reason('', 25));
    moved['failed: another page'] = await inCard(next(failures(), en.components.pagedSearch.next));
    moved['failed: nobody'] = await inCard(async () => { await type(failures(), 'nobody of this name'); await waitFor(() => expect(lines()).toHaveLength(0), { timeout: 8_000 }); await read(); });
    expect(Object.keys(moved)).toHaveLength(10);
    expect(Object.fromEntries(Object.entries(moved).filter(([, what]) => what.length))).toEqual({});
  }, 90_000);

  it.each(UI_THEMES.flatMap((look) => [false, true].map((dark) => [look, dark ? 'dark' : 'light'] as const)))('%s, %s: every word can be read', async (look, mode) => {
    await mount(1280, 'en', { look, dark: mode === 'dark' });
    await drawnOnce();
    const bad: Record<string, string[]> = { result: unreadable(card()) };
    expect(wordsOf(card()).length, 'non-vacuous').toBeGreaterThan(20);
    await goTo('employees');
    for (const n of [0, 1] as const) {
      await method(n);
      await drawnOnce();
      expect(wordsOf(form()).length, 'non-vacuous').toBeGreaterThan(80);
      bad[`step 2, ${n}`] = unreadable(form());
    }
    await goTo('process');
    await drawnOnce();
    bad.process = unreadable(form());
    expect(bad).toEqual({ result: [], 'step 2, 0': [], 'step 2, 1': [], process: [] });
  }, 60_000);

  it('from the keyboard: the way of choosing and the search; and in the result, the reason, each link and Generate Again', async () => {
    await mount(1280, 'en');
    await goTo('employees');
    const radios = () => within(step()).getAllByRole<HTMLInputElement>('radio');
    act(() => radios()[0].focus());
    await userEvent.keyboard('{ArrowDown}');
    await settled();
    expect(radios().map((el) => el.checked), 'the arrows change the way of choosing').toEqual([false, true, false]);
    expect(count()).toBe('248');
    const search = within(selected()).getByRole('searchbox');
    act(() => search.focus());
    await userEvent.keyboard('Fictional Wong 004{Enter}');
    await waitFor(() => expect(people()).toHaveLength(1), { timeout: 8_000 });
    expect(form().querySelector('[data-step="employees"]')!.getAttribute('data-state'), 'Enter stays on the step').toBe('current');

    act(() => within(failures()).getByLabelText(G.failed.byReason).focus());
    await userEvent.tab();
    expect(document.activeElement).toBe(within(failures()).getByRole('searchbox'));
    // Tab does not stop at a link in WebKit unless its user asked for it, so each is given the focus.
    const links = within(failures()).getAllByRole('link');
    expect(links.map((el) => el.textContent)).toEqual(['Generate Again for Failed Employees (2)', G.failed.link_no_table, 'Open the table Annual Leave: Office', G.failed.link_information_correction]);
    for (const link of links) {
      act(() => link.focus());
      expect([document.activeElement, link.tabIndex]).toEqual([link, 0]);
    }
  }, 60_000);
});

describe('the pictures', () => {
  it.each([[1440, 'light', 'en'], [1280, 'dark', 'en'], [390, 'light', 'en'], [1280, 'light', 'ta']] as const)('at %i px, %s, %s', async (width, mode, locale) => {
    await mount(width, locale, { dark: mode === 'dark' });
    const where = `${width}-${mode}-${locale}`;
    await picture('470dbc9d', `result-${where}`, card());
    await act(async () => { within(form()).getByRole('button', { name: RAW[locale].admin.leaveGenerate.types.label }).click(); });
    await act(async () => { screen.getByRole('checkbox', { name: 'Annual Leave' }).click(); });
    await act(async () => { within(form()).getByRole('button', { name: RAW[locale].admin.leaveGenerate.types.label }).click(); });
    await goTo('employees');
    await picture('470dbc9d', `step2-tables-${where}`, place());
    await method(1);
    await tick('companyIds', 'Contoh Retail');
    await tick('departmentIds', 'Finance');
    await tick('departmentIds', 'Operations');
    await picture('470dbc9d', `step2-filters-${where}`, place());
    await goTo('process');
    await picture('470dbc9d', `process-${where}`, place());
  }, 60_000);
});
