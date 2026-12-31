/**
 * Boards a90db304 and fed8129b — THE LIST OF THE HISTORY LOG AND VIEW RESULTS as a real engine draws them (jsdom computes no layout), at
 * 1920, 1440, 1280, 768 and 390 pixels, in six languages, light and dark:
 *   · nothing runs over the edge of the card; on a narrow screen the table scrolls inside its own box, never the page;
 *   · every line is as tall as the next one, and when a run that is going ends, its line fills in and nothing moves;
 *   · no heading or cell has words out of its box, and the status can be read against its colour;
 *   · View Results stays inside the panel, and every table in it can be scrolled to its last column;
 *   · the filters, a record's two links and the panel are reached and used from the keyboard.
 * The pictures of the list and the panel are printed once, for whoever compares them with the mock-ups. Fictional data only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

// The panel is open while the address names a run, so the address is the one Next keeps: closing the panel is a step back.
vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);

import '../app/globals.css';
import '../app/atelier.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { GenerateRecords } from '../components/leave/generate-records';
import { pagerStepMutedCls } from '../components/ui';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { generationResults, generationRun, noReads } from './helpers/generation-run';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1920, 1440, 1280, 768, 390] as const;
type Width = (typeof WIDTHS)[number];
type Props = Parameters<typeof GenerateRecords>[0];
const address = window.location.pathname + window.location.search;

const ID = (n: number) => `7f4a1c2e-0000-4000-8000-00000000000${n}`;
/** fed8129b: the four counts of a run that kept them. The record `manual` was made before, and says so. */
const counts = (total: number, granted: number, notEligible: number, needsReview: number) => ({ total, ready: total - granted - notEligible - needsReview, granted, notEligible, needsReview });
const none = { employeesProcessed: null, employeesPassed: null, employeesFailed: null, employeesErrored: null, granted: null, forfeits: null };
const types = ['Annual Leave', 'Fictional Prolonged Illness Leave', 'Fictional Compassionate Leave', 'Medical Leave'];
const automatic = { executionType: 'scheduler', runBy: null, untilMonth: 12, leaveTypes: types } as const;
const night = generationRun({ ...automatic, id: ID(1), leaveTypes: [...types], employeeGroup: 'existing', status: 'partial', employeesPassed: 12_208, employeesFailed: 104, employeesErrored: 13, people: counts(12_325, 11_202, 104, 13) });
const going = generationRun({ ...automatic, id: ID(2), leaveTypes: [...types], employeeGroup: 'new_joiner', status: 'running', ...none });
const halted = generationRun({ id: ID(3), status: 'failed', stopped: true, failureReason: 'information_correction', runBy: 'Fictional Officer With A Long Family Name', ...none });
const manual = generationRun({ id: ID(4) });
const rows = [night, going, halted, manual];
const results = generationResults(night, {
  startedAt: '2026-12-27T16:01:00.000Z', finishedAt: '2026-12-27T16:03:00.000Z', reference: '7F4A1C2E',
  failures: (['information_correction', 'engine_error', 'timeout'] as const).map((reason, i) => ({ employmentId: `f${i}`, name: 'Fictional Person With A Rather Long Name', employeeCode: `FP-${i}`, leaveTypeId: 'a', leaveTypeName: types[i], reason })),
  totals: {
    types: types.map((leaveTypeName, i) => ({ leaveTypeId: `t${i}`, leaveTypeName, added: 1_006, days: 1_358.25, upToDate: 11_202, notGranted: 104, failed: 13 })),
    notGranted: (['no_entitlement', 'prorated_to_zero', 'unconfigured_method', 'frozen', 'pack_blocked', 'not_eligible'] as const).map((reason, i) => ({ reason, employees: 104 - i })),
  },
});
const added = { rows: Array.from({ length: 6 }, (_, i) => ({ employmentId: `a${i}`, name: `Fictional Aina ${i}`, employeeCode: `FA-${i}`, days: 2.35, leaveTypes: [{ name: types[0], days: 1.35 }, { name: types[1], days: 1 }] })), next: null, total: { count: 6, capped: false } };

async function mount(width: Width, locale: Locale, p: Partial<Props> & { dark?: boolean } = {}) {
  const { dark, ...over } = p;
  await page.viewport(width, 1000);
  document.documentElement.setAttribute('data-ui-theme', 'atelier');
  document.documentElement.classList.toggle('dark', !!dark);
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
      {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width on a tablet and a phone. */}
      <main data-testid="main" style={{ boxSizing: 'border-box', width: width >= 1280 ? width - 248 : width, padding: width === 390 ? '16px' : '16px 32px', background: 'var(--background)' }}>
        <GenerateRecords
          rows={rows} size={10} from={1} total={{ count: 4, capped: false }} previousHref={null} nextHref={null}
          narrowed={{ leaveTypeId: '11111111-2222-4333-8444-555555555555' }} leaveType={types[1]} {...noReads}
          readRun={async () => ({ ok: true, value: results })} readAdded={async () => ({ ok: true, value: added })} {...over}
        />
      </main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
  window.scrollTo(0, 0);
  return screen.getByTestId('main');
}
afterEach(async () => {
  cleanup();
  window.history.replaceState(null, '', address);
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.classList.remove('dark');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

const at = (el: Element) => el.getBoundingClientRect();
const nameOf = (el: Element) => `${el.tagName.toLowerCase()} ${el.getAttribute('data-testid') ?? el.textContent?.trim().slice(0, 40) ?? ''}`;
/** What passes the right edge, leaving out what scrolls inside its own box. */
const overruns = (inside: Element) => [...inside.querySelectorAll('*')]
  .filter((el) => !el.closest('.sr-only') && !el.closest('table') && at(el).width > 0 && at(el).right > at(inside).right + 0.5).map(nameOf);
const spills = (inside: Element) => [...inside.querySelectorAll<HTMLElement>('th, td, dt, dd, button, a, h3')]
  .filter((el) => !el.closest('.sr-only') && el.clientWidth > 1 && el.scrollWidth - el.clientWidth > 1).map((el) => `${nameOf(el)} by ${el.scrollWidth - el.clientWidth}`);
/** The words of a heading: what stands between two spaces. A Chinese heading is one, and stays whole. Thai has words without spaces. */
const wordsIn = (text: string, locale: Locale): { at: number; word: string }[] => locale === 'th'
  ? [...new Intl.Segmenter('th', { granularity: 'word' }).segment(text)].map((part) => ({ at: part.index, word: part.segment }))
  : [...text.matchAll(/\S+/g)].map((part) => ({ at: part.index, word: part[0] }));
/** Words that a heading breaks in two to fit its column. */
const brokenWords = (headings: Iterable<HTMLElement>, locale: Locale) => [...headings].flatMap((th) => {
  const text = th.firstChild;
  if (!(text instanceof Text)) return [];
  return wordsIn(text.data, locale).filter(({ at: from, word }) => {
    const range = document.createRange();
    range.setStart(text, from);
    range.setEnd(text, from + word.length);
    return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1;
  }).map(({ word }) => word);
});
/** The links of the runs that cannot be pressed where they stand, because they are out of sight or something lies over them. */
const outOfReach = () => [...document.querySelectorAll<HTMLElement>('tr[data-run] td:last-child :is(button, a)')]
  .filter((el) => !el.contains(document.elementFromPoint(at(el).left + at(el).width / 2, at(el).top + at(el).height / 2))).map(nameOf);
/** The words of the first columns that two lines have no room for. */
const cutWords = () => [...document.querySelectorAll<HTMLElement>('tr[data-run] td:nth-child(2) .line-clamp-2, tr[data-run] td:nth-child(4) .line-clamp-2')]
  .filter((el) => el.scrollHeight - el.clientHeight > 1).map(nameOf);
const lines = () => [...document.querySelectorAll<HTMLElement>('tr[data-run]')];
const places = () => lines().map((el) => [at(el).top, at(el).height].map((n) => Math.round(n * 2) / 2).join(' '));

/** A colour as drawn, over what is behind it. */
function contrast(el: HTMLElement): number {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext('2d', { willReadFrequently: true })!;
  const behind: string[] = [];
  for (let e: HTMLElement | null = el; e; e = e.parentElement) behind.unshift(getComputedStyle(e).backgroundColor);
  pen.fillStyle = document.documentElement.classList.contains('dark') ? '#000' : '#fff';
  pen.fillRect(0, 0, 1, 1);
  for (const colour of behind) { pen.fillStyle = colour; pen.fillRect(0, 0, 1, 1); }
  const light = () => {
    const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).map((n) => n / 255).map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ground = light();
  pen.fillStyle = getComputedStyle(el).color;
  pen.fillRect(0, 0, 1, 1);
  const ink = light();
  return (Math.max(ground, ink) + 0.05) / (Math.min(ground, ink) + 0.05);
}
/** The words to be read. Previous and Next where there is no such page are dimmed on purpose, like every step that cannot be pressed. */
const wordsOf = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('*')]
  .filter((x) => !x.children.length && x.textContent?.trim() && !x.closest('.sr-only, option, button:disabled') && x.className !== pagerStepMutedCls);
/** Every colour is the one it ends with. */
const settled = async () => {
  await act(async () => { await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); });
  await act(async () => { await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))); });
};
/** Drawn once. In a page not drawn since its theme changed, WebKit answers with the colours of the theme before; the picture is right. */
const drawn = async (element: HTMLElement) => {
  await page.screenshot({ element, path: '../.vitest-attachments/a90db304-drawn.png', animations: 'disabled', scale: 'css', base64: true });
  await settled();
};

describe('the list', () => {
  const cases = LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));
  it.each(cases)('%s at %i pixels: even lines, words in their boxes, and only the table scrolls', async (locale, width) => {
    const main = await mount(width, locale);
    expect(lines()).toHaveLength(4);
    // 64 pixels, or more in a language whose two links are too long for one line each; the same for every line either way.
    const heights = new Set(lines().map((el) => Math.round(at(el).height)));
    expect(heights.size).toBe(1);
    const links = [...lines()[0].querySelectorAll<HTMLElement>('td:last-child :is(button, a)')];
    expect(links).toHaveLength(2);
    if (locale !== 'ta' && locale !== 'th') expect([...heights], 'both links on one line').toEqual([64]);
    expect(overruns(main)).toEqual([]);
    expect(spills(screen.getByTestId('generate-records'))).toEqual([]);
    expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(width);
    const box = main.querySelector('table')!.parentElement!;
    const headings = [...box.querySelectorAll<HTMLElement>('th')];
    expect(headings).toHaveLength(15);
    // Whole Tamil words need more than a 1440 pixel screen has beside the menu, in most letters. The table scrolls then, and the links stay.
    if (width > 1440 || (width === 1440 && locale !== 'ta')) expect(box.scrollWidth, `all fifteen columns in view: ${headings.map((th) => Math.round(at(th).width)).join(' ')}`).toBeLessThanOrEqual(box.clientWidth);
    expect(brokenWords(headings, locale), 'a heading breaks between words only').toEqual([]);
    if (locale === 'en' || locale === 'ms' || locale === 'vi') expect(cutWords(), 'who ran it how, and for whom, in full').toEqual([]);
    if (width === 390) expect(box.scrollWidth, 'scrolls in its own box').toBeGreaterThan(box.clientWidth);
    else {
      // The two links stay at the right edge, before and after the other columns are scrolled, and those do not show through.
      expect(outOfReach(), 'both links of every run in reach').toEqual([]);
      box.scrollLeft = box.scrollWidth;
      expect(outOfReach(), 'and after scrolling').toEqual([]);
      for (const cell of box.querySelectorAll<HTMLElement>('thead th:last-child, tr[data-run] td:last-child')) {
        expect(Math.abs(at(cell).right - at(box).right), 'at the right edge').toBeLessThanOrEqual(1);
        expect(getComputedStyle(cell, '::before').display, 'a line sets it apart where the table may scroll').toBe(width < 1440 || (locale === 'ta' && width < 1536) ? 'block' : 'none');
        expect(getComputedStyle(cell).backgroundColor, 'the colour of its line').toBe(getComputedStyle(cell.parentElement!).backgroundColor);
        expect(getComputedStyle(cell).backgroundColor).not.toMatch(/^rgba\(|^transparent$|\/ 0?\.\d+\)$/);
      }
    }
  });

  it.each(WIDTHS)('at %i pixels a run that ends fills its line in, and nothing moves', async (width) => {
    let end: () => void = () => undefined;
    const readRuns = vi.fn<Props['readRuns']>(() => new Promise((resolve) => {
      end = () => resolve({ ok: true, value: [{ ...going, status: 'completed', people: counts(1_246, 0, 6, 0), employeesGiven: 1_240, employeesProcessed: 1_246, employeesPassed: 1_240, employeesFailed: 6, employeesErrored: 0 }] });
    }));
    await mount(width, 'en', { readRuns });
    const before = places();
    await waitFor(() => expect(readRuns).toHaveBeenCalledOnce(), { timeout: 8_000 });
    await act(async () => { end(); });
    await waitFor(() => expect(document.querySelector(`tr[data-run="${ID(2)}"]`)!.getAttribute('data-status')).toBe('completed'));
    expect(places()).toEqual(before);
  }, 15_000);

  it.each(['light', 'dark'] as const)('%s: every word can be read', async (mode) => {
    const main = await mount(1280, 'en', { dark: mode === 'dark' });
    await drawn(main);
    const words = wordsOf(main);
    expect(words.length, 'non-vacuous').toBeGreaterThan(40);
    expect(words.filter((el) => contrast(el) < 4.5).map((el) => `${nameOf(el)} ${contrast(el).toFixed(2)}`)).toEqual([]);
  });

  it('from the keyboard: the filters, the leave type taken away, then View Results and Download Log of each run', async () => {
    const main = await mount(1280, 'en');
    main.tabIndex = -1;
    main.focus();
    const reached: string[] = [];
    const box = main.querySelector('table')!.parentElement!;
    while (reached.length < 7) {
      await userEvent.tab();
      const on = document.activeElement as HTMLElement;
      // Firefox stops at a box that scrolls as well, so its arrow keys move the table.
      if (on === box) continue;
      reached.push(on.id || on.getAttribute('aria-label')?.split(':')[0] || on.textContent!.trim());
    }
    const L = en.admin.leave;
    expect(reached).toEqual(['generate-records-execution', 'generate-records-status', en.admin.leaveGenerate.records.everyLeaveType, L.generateRunsViewResults, L.generateRunsDownload, L.generateRunsViewResults, L.generateRunsDownload]);
  });
});

/** Opened from the first line, by the keyboard, with everything it reads on screen. */
async function openResults(width: Width, locale: Locale, dark = false) {
  await mount(width, locale, { dark });
  const button = lines()[0].querySelector('button')!;
  act(() => button.focus());
  await userEvent.keyboard('{Enter}');
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(dialog.querySelectorAll('[data-added]')).toHaveLength(6));
  await settled();
  return { dialog, button };
}

describe('View Results', () => {
  const cases = LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const));
  it.each(cases)('%s at %i pixels: everything is inside the panel', async (locale, width) => {
    const { dialog } = await openResults(width, locale);
    expect([...dialog.querySelectorAll('[data-part]')].map((el) => el.getAttribute('data-part'))).toEqual(['failures', 'types', 'reasons', 'added']);
    expect(at(dialog).right).toBeLessThanOrEqual(width + 0.5);
    expect(at(dialog).left).toBeGreaterThanOrEqual(-0.5);
    const body = within(dialog).getByTestId('generate-run-results');
    expect(overruns(body)).toEqual([]);
    expect(spills(body)).toEqual([]);
    // A table too wide for a phone scrolls in its own box, down to its last column.
    for (const table of body.querySelectorAll('table')) {
      const box = table.parentElement!;
      box.scrollLeft = box.scrollWidth;
      expect(at(table).right, table.getAttribute('aria-label')!).toBeLessThanOrEqual(at(box).right + 1);
      for (const first of table.querySelectorAll('tbody td:first-child')) expect(at(first).width, `${table.getAttribute('aria-label')}: room for its words`).toBeGreaterThan(60);
    }
  }, 30_000);

  it.each(['light', 'dark'] as const)('%s: every word can be read, and Escape goes back to the line it was opened from', async (mode) => {
    const { dialog, button } = await openResults(1280, 'en', mode === 'dark');
    await drawn(dialog);
    const words = wordsOf(within(dialog).getByTestId('generate-run-results'));
    expect(words.length, 'non-vacuous').toBeGreaterThan(60);
    expect(words.filter((el) => contrast(el) < 4.5).map((el) => `${nameOf(el)} ${contrast(el).toFixed(2)}`)).toEqual([]);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  }, 30_000);
});

describe('the pictures', () => {
  it.each([[1440, 'light', 'en'], [1280, 'dark', 'en'], [390, 'light', 'en'], [1440, 'light', 'ta']] as const)('the list at %i px, %s, %s', async (width, mode, locale) => {
    const main = await mount(width, locale, { dark: mode === 'dark' });
    await page.viewport(width, Math.ceil(at(main).height) + 8);
    window.scrollTo(0, 0);
    const name = `a90db304-list-${width}-${mode}-${locale}`;
    const image = await page.screenshot({ element: main, path: `../.vitest-attachments/${name}.png`, animations: 'disabled', scale: 'css', base64: true });
    expect(image.base64.length).toBeGreaterThan(5_000);
    console.info('GENERATION_RECORDS ' + JSON.stringify({ name, png: image.base64 }));
  });

  it.each([[1280, 'light', 'en'], [390, 'dark', 'en'], [390, 'light', 'ta']] as const)('View Results at %i px, %s, %s', async (width, mode, locale) => {
    const { dialog } = await openResults(width, locale, mode === 'dark');
    await page.viewport(width, Math.ceil(within(dialog).getByTestId('generate-run-results').scrollHeight) + 160);
    const name = `a90db304-results-${width}-${mode}-${locale}`;
    const image = await page.screenshot({ element: dialog, path: `../.vitest-attachments/${name}.png`, animations: 'disabled', scale: 'css', base64: true });
    expect(image.base64.length).toBeGreaterThan(5_000);
    console.info('GENERATION_RECORDS ' + JSON.stringify({ name, png: image.base64 }));
  }, 30_000);
});
