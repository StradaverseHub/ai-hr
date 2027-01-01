/**
 * Board fed8129b: EVERYBODY OF A PAST RUN, as View Results lists them, drawn by a real engine (jsdom computes no layout), with the 640
 * employees of the approved picture, at 1440, 1280 and 390 pixels:
 *   · the days given are the first figure and the largest; everything is inside the window, in six languages, and no words come out of
 *     their box; on a phone only the table scrolls;
 *   · in every look, a filter, a search and another page change the lines and move nothing else, in any frame drawn on the way;
 *   · every word can be read against its colour, light and dark;
 *   · the filters, the search and an employee's details are reached and used from the keyboard.
 * The pictures are printed once, for whoever compares them with the approved ones. Fictional data only.
 *
 * UPDATED FOR 470dbc9d revision 2, on purpose: the list was also step 3 of the form, which is withdrawn. View Results keeps it. The
 * form's own list, Process and the result card are test/470dbc9d-generate.browser.test.tsx.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { useState } from 'react';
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
import { GeneratePeople, PeopleFigures, type LoadPeople } from '../components/leave/generate-people';
import { matchesEmployeeSearch } from '../lib/employee-search';
import { GENERATION_PEOPLE_PAGE, type GenerationPersonRow } from '../lib/leave-generation-people';
import type { GenerationPersonStatus } from '../lib/leave-generation-status';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { UI_THEMES, type UiTheme } from '../lib/ui-theme';
import { at, drawnOnce, movedIn, overruns, picture, spills, unreadable, wordsOf } from './helpers/drawn-screen';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1440, 1280, 390] as const;
type Width = (typeof WIDTHS)[number];
const G = en.admin.leaveGenerate;

/** The approved picture: 42 who were given leave, 571 who had it, 19 a rule leaves out, 8 for HR to look at. */
const kindOf = (n: number): GenerationPersonStatus => (n <= 42 ? 'ready' : n <= 613 ? 'granted' : n <= 632 ? 'not_eligible' : 'needs_review');
const numbers = Array.from({ length: 640 }, (_, i) => i + 1);
const SURNAMES = ['Huda', 'Rahman', 'Fernandez', 'Subramaniam', 'Wong'];
/** Spread over the alphabet, so the first page has some of each. */
const nameOf = (n: number) => `${'ABCDEFGHJKLMNPRSTVWY'[(n * 7) % 20]}. Fictional ${SURNAMES[n % 5]} ${String(n).padStart(3, '0')}`;
const annual = { leaveTypeId: 'lt-annual', leaveTypeName: 'Annual Leave' };
const everybody: GenerationPersonRow[] = numbers.map((n) => {
  const status = kindOf(n);
  return {
    employmentId: `e-${n}`, name: nameOf(n), employeeCode: `FP-${String(n).padStart(4, '0')}`, position: 'Technician', status, days: status === 'ready' ? 8 : null,
    why: [status === 'ready' ? { ...annual, code: 'added', days: 8 }
      : status === 'granted' ? { ...annual, code: 'up_to_date', days: 14, on: '2026-01-02' }
        : status === 'not_eligible' ? { ...annual, code: 'no_entitlement' }
          : { leaveTypeId: null, leaveTypeName: null, code: 'information_correction_review', on: '2026-03-01', fields: ['gradeId'] }],
  };
}).sort((a, b) => a.name.localeCompare(b.name));
const people = { total: 640, ready: 42, granted: 571, notEligible: 19, needsReview: 8 };
/** The server's own answer: one page of whoever the filter and the search leave. */
const load: LoadPeople = async ({ status, search, after }) => {
  const found = everybody.filter((r) => (status === null || r.status === status) && (!search.trim() || matchesEmployeeSearch(r, search)));
  const from = after === null ? 0 : found.findIndex((r) => r.employmentId === after) + 1;
  const rows = found.slice(from, from + GENERATION_PEOPLE_PAGE);
  return { ok: true, value: { rows, next: from + rows.length < found.length ? rows[rows.length - 1].employmentId : null, total: { count: found.length, capped: false } } };
};
function People() {
  const [filter, setFilter] = useState<GenerationPersonStatus | null>(null);
  return (
    <div data-testid="people" className="space-y-6">
      <PeopleFigures people={people} />
      <GeneratePeople people={people} year={2026} title="Fictional" filter={filter} onFilter={setFilter} load={load} />
    </div>
  );
}

async function mount(width: Width, locale: Locale, { look = 'atelier', dark = false }: { look?: UiTheme; dark?: boolean } = {}) {
  await page.viewport(width, 1000);
  document.documentElement.setAttribute('data-ui-theme', look);
  document.documentElement.classList.toggle('dark', dark);
  document.body.style.margin = '0';
  await act(async () => {
    render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
        <ActionFeedbackProvider>
          {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width on a phone. */}
          <main data-testid="main" className="space-y-6" style={{ boxSizing: 'border-box', width: width >= 1280 ? width - 248 : width, padding: width === 390 ? '16px' : '16px 32px', background: 'var(--background)' }}>
            <People />
          </main>
        </ActionFeedbackProvider>
      </NextIntlClientProvider>,
    );
  });
  await waitFor(() => expect(rows()).toHaveLength(25), { timeout: 8_000 });
  await answered();
  await document.fonts.ready;
}
afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const block = () => screen.getByTestId('people');
const list = () => screen.getByTestId('generate-people');
const rows = () => [...list().querySelectorAll<HTMLElement>('tr[data-employee]')];
const chip = (key: string) => list().querySelector<HTMLButtonElement>(`button[data-filter="${key}"]`)!;
const answered = () => waitFor(() => expect(list().querySelector('table')!.getAttribute('aria-busy')).toBe('false'), { timeout: 8_000 });
const movedBy = (what: () => Promise<unknown>) => movedIn(block, what, 20);

describe('everybody of a run', () => {
  it.each(LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const)))('%s at %i pixels: five figures, every line as tall as the next, everything in its place', async (locale, width) => {
    await mount(width, locale);
    const main = screen.getByTestId('main');
    const figures = [...within(block()).getByTestId('generate-figures').querySelectorAll<HTMLElement>('[data-figure]')];
    expect(figures.map((el) => [el.dataset.figure, el.textContent])).toEqual([['ready', '42'], ['granted', '571'], ['not_eligible', '19'], ['needs_review', '8'], ['total', '640']]);
    const sizes = figures.map((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(sizes.slice(1).every((size) => size < sizes[0]), 'the number that matters is the largest').toBe(true);
    const boxes = figures.map((el) => at(el.closest('dl > div')!));
    expect(boxes.slice(1).every((box) => box.width < boxes[0].width && (box.left > boxes[0].left || box.top > boxes[0].top)), 'first, and the widest').toBe(true);
    if (width >= 1280) expect(new Set(boxes.map((box) => Math.round(box.top))).size, 'in one row').toBe(1);

    expect(rows()).toHaveLength(25);
    expect(new Set(rows().map((el) => Math.round(at(el).height))).size, 'even lines').toBe(1);
    expect(overruns(main)).toEqual([]);
    expect(spills(block())).toEqual([]);
    expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(width);
    const box = list().querySelector('table')!.parentElement!;
    if (width >= 1280) expect(box.scrollWidth, 'the last column is on the screen').toBeLessThanOrEqual(box.clientWidth);
    else expect(box.scrollWidth, 'scrolls in its own box').toBeGreaterThan(box.clientWidth);
    // The name and the status are in view without scrolling, on a phone too.
    const status = rows()[0].querySelectorAll('td')[1];
    expect(at(status).right).toBeLessThanOrEqual(at(box).right + 1);
  }, 60_000);

  it.each(UI_THEMES.flatMap((look) => ([1280, 390] as const).map((width) => [look, width] as const)))('%s at %i pixels: a filter, a search and another page move nothing', async (look, width) => {
    await mount(width, 'en', { look });
    const filterTo = (key: string, lines: number) => async () => {
      await act(async () => { chip(key).click(); });
      await waitFor(() => expect(rows()).toHaveLength(lines));
      await answered();
    };
    const search = (text: string, lines: number) => async () => {
      await act(async () => { fireEvent.change(within(list()).getByRole('searchbox'), { target: { value: text } }); });
      await waitFor(() => expect(rows()).toHaveLength(lines), { timeout: 8_000 });
      await answered();
    };
    const moved: Record<string, string[]> = {};
    moved['needs review'] = await movedBy(filterTo('needs_review', 8));
    expect(rows().every((el) => el.dataset.status === 'needs_review')).toBe(true);
    moved['not eligible'] = await movedBy(filterTo('not_eligible', 19));
    moved['everybody'] = await movedBy(filterTo('all', 25));
    moved['one name'] = await movedBy(search('Huda 005', 1));
    moved['nobody'] = await movedBy(search('Huda 005x', 0));
    moved['no search'] = await movedBy(search('', 25));
    moved['the next page'] = await movedBy(async () => {
      const first = rows()[0].dataset.employee;
      await act(async () => { within(list()).getByRole('button', { name: en.components.pagedSearch.next }).click(); });
      await waitFor(() => expect(rows()[0].dataset.employee).not.toBe(first));
      await answered();
    });
    expect(moved).toEqual({ 'needs review': [], 'not eligible': [], everybody: [], 'one name': [], nobody: [], 'no search': [], 'the next page': [] });
  }, 60_000);

  it.each(UI_THEMES.flatMap((look) => [false, true].map((dark) => [look, dark ? 'dark' : 'light'] as const)))('%s, %s: every word can be read', async (look, mode) => {
    await mount(1280, 'en', { look, dark: mode === 'dark' });
    await drawnOnce();
    const bad: Record<string, string[]> = {};
    for (const key of ['ready', 'granted', 'not_eligible', 'needs_review']) {
      await act(async () => { chip(key).click(); });
      await waitFor(() => expect(rows().every((el) => el.dataset.status === key)).toBe(true));
      await answered();
      // The buttons change colour over a moment.
      await drawnOnce();
      expect(wordsOf(block()).length, 'non-vacuous').toBeGreaterThan(40);
      bad[key] = unreadable(block());
    }
    expect(bad).toEqual({ ready: [], granted: [], not_eligible: [], needs_review: [] });
  }, 60_000);

  it('from the keyboard: each filter, the search, and the details of an employee, with the focus kept', async () => {
    await mount(1280, 'en');
    act(() => chip('all').focus());
    const reached: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      await userEvent.tab();
      const on = document.activeElement as HTMLElement;
      reached.push(on.dataset.filter ?? on.getAttribute('aria-label') ?? on.textContent!.trim());
    }
    expect(reached).toEqual(['ready', 'granted', 'not_eligible', 'needs_review', G.search]);
    act(() => chip('needs_review').focus());
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(rows()).toHaveLength(8));
    expect(document.activeElement, 'the focus stays on the filter').toBe(chip('needs_review'));
    expect(chip('needs_review').getAttribute('aria-pressed')).toBe('true');
    expect(getComputedStyle(chip('needs_review')).outlineStyle !== 'none' || getComputedStyle(chip('needs_review')).boxShadow !== 'none', 'and is seen').toBe(true);
    await userEvent.tab();
    await userEvent.tab();
    // The first line: the link to Leave Adjustments, then Show details.
    const links = () => (document.activeElement as HTMLElement).textContent!.trim();
    if (links() !== G.results.showDetails) await userEvent.tab();
    expect(links()).toBe(G.results.showDetails);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(list().querySelector('tr[data-details]')!.textContent).toContain('Job Grade was corrected from 01-Mar-2026.'));
    expect(links()).toBe(G.results.hideDetails);
  }, 60_000);
});

describe('the pictures', () => {
  it.each([[1440, 'light', 'en'], [1280, 'dark', 'en'], [390, 'light', 'en'], [1280, 'light', 'ta']] as const)('at %i px, %s, %s', async (width, mode, locale) => {
    await mount(width, locale, { dark: mode === 'dark' });
    await picture('fed8129b', `people-${width}-${mode}-${locale}`, block());
  }, 60_000);
});
