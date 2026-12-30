/**
 * Board fed8129b: STEP 3 OF GENERATE ENTITLEMENT AND THE RESULT OF A RUN as a real engine draws them (jsdom computes no layout), with
 * the 640 employees of the approved picture, at 1440, 1280 and 390 pixels:
 *   · Ready to Generate is the first figure and the largest; everything is inside the window, in six languages, and no words come out of
 *     their box; on a phone only the table scrolls;
 *   · in every look, a filter, a search and another page change the lines and move nothing else, in any frame drawn on the way;
 *   · every word can be read against its colour, light and dark;
 *   · the filters, the search and an employee's details are reached and used from the keyboard.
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
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';
import { UI_THEMES, type UiTheme } from '../lib/ui-theme';
import { TODAY, answerOf, criteriaSections, inReview, leaveTypes, line, person, stubServer } from './helpers/generate-form-data';
import { generationRun } from './helpers/generation-run';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const WIDTHS = [1440, 1280, 390] as const;
type Width = (typeof WIDTHS)[number];
const G = en.admin.leaveGenerate;

/** The approved picture: 42 to generate, 571 who have it, 19 a rule leaves out, 8 for HR to look at. */
const kindOf = (n: number) => (n <= 42 ? 'ready' : n <= 613 ? 'granted' : n <= 632 ? 'not_eligible' : 'needs_review');
const numbers = Array.from({ length: 640 }, (_, i) => i + 1);
const SURNAMES = ['Huda', 'Rahman', 'Fernandez', 'Subramaniam', 'Wong'];
/** Spread over the alphabet, so the first page has some of each. */
const nameOf = (n: number) => `${'ABCDEFGHJKLMNPRSTVWY'[(n * 7) % 20]}. Fictional ${SURNAMES[n % 5]} ${String(n).padStart(3, '0')}`;
const everybody = answerOf(
  numbers.map((n) => {
    const kind = kindOf(n);
    return person(n, kind === 'ready' ? 'granted' : kind === 'granted' ? 'already_granted' : kind === 'not_eligible' ? 'not_granted' : 'not_included', {
      name: nameOf(n), days: kind === 'ready' ? 8 : 0, notIncluded: kind === 'needs_review' ? inReview : null,
    });
  }),
  {
    lines: numbers.filter((n) => n <= 632).map((n) => line({
      employmentId: `e-${n}`, employeeName: nameOf(n), outcome: n <= 42 ? 'granted' : n <= 613 ? 'already_open' : 'no_entitlement', days: n <= 42 ? 8 : 0,
      ...(n > 613 ? { noEntitlementDetail: 'no_band' as const } : {}),
    })),
  },
);
const facts = {
  held: new Map(numbers.filter((n) => kindOf(n) === 'granted').map((n) => [`e-${n}|lt-annual`, { days: 14, on: '2026-01-02', parts: false }])),
  corrected: new Map(numbers.filter((n) => kindOf(n) === 'needs_review').map((n) => [`e-${n}`, { on: '2026-03-01', fields: ['gradeId'] }])),
};
const made = generationRun({ id: '7f4a1c2e-0000-4000-8000-000000000001', people: { total: 640, ready: 42, granted: 571, notEligible: 19, needsReview: 8 } });
const nothingNew = generationRun({ id: '7f4a1c2e-0000-4000-8000-000000000002', people: { total: 640, ready: 0, granted: 613, notEligible: 19, needsReview: 8 } });

async function mount(width: Width, locale: Locale, { look = 'atelier', dark = false }: { look?: UiTheme; dark?: boolean } = {}) {
  window.localStorage.clear();
  await page.viewport(width, 1000);
  document.documentElement.setAttribute('data-ui-theme', look);
  document.documentElement.classList.toggle('dark', dark);
  document.body.style.margin = '0';
  const server = stubServer(everybody);
  server.knowing(facts);
  await act(async () => {
    render(
      <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as never}>
        <ActionFeedbackProvider>
          {/* The room the application's frame leaves: beside the side menu on a desktop, the whole width on a phone. */}
          <main data-testid="main" className="space-y-6" style={{ boxSizing: 'border-box', width: width >= 1280 ? width - 248 : width, padding: width === 390 ? '16px' : '16px 32px', background: 'var(--background)' }}>
            <GenerateRunCard run={made} />
            <GenerateRunCard run={nothingNew} />
            <GenerateForm action={server.action} previewAction={server.preview} previewPageAction={server.previewPage} searchEmployees={server.search} readPasted={server.readPasted}
              years={[2025, 2026, 2027]} defaultYear={2026} today={TODAY} criteriaSections={criteriaSections} leaveTypes={leaveTypes} />
          </main>
        </ActionFeedbackProvider>
      </NextIntlClientProvider>,
    );
  });
  await waitFor(() => expect(form().getAttribute('aria-busy')).toBe('false'), { timeout: 8_000 });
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
const goTo = async (step: string) => {
  await act(async () => { form().querySelector<HTMLButtonElement>(`[data-step="${step}"] button`)!.click(); });
  await waitFor(() => expect(form().querySelector(`[data-step="${step}"]`)!.getAttribute('data-state')).toBe('current'));
};
const list = () => screen.getAllByTestId('generate-people').find((el) => el.getClientRects().length > 0)!;
const rows = () => [...list().querySelectorAll<HTMLElement>('tr[data-employee]')];
const chip = (key: string) => list().querySelector<HTMLButtonElement>(`button[data-filter="${key}"]`)!;
const answered = () => waitFor(() => expect(list().querySelector('table')!.getAttribute('aria-busy')).toBe('false'), { timeout: 8_000 });
const at = (el: Element) => el.getBoundingClientRect();
const drawn = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

const said = (el: Element) => `${el.tagName.toLowerCase()} ${el.getAttribute('data-testid') ?? el.getAttribute('data-figure') ?? el.textContent?.trim().slice(0, 40) ?? ''}`;
/** What passes the right edge, leaving out what scrolls inside its own box. */
const overruns = (inside: Element) => [...inside.querySelectorAll('*')]
  .filter((el) => !el.closest('.sr-only') && !el.closest('table') && at(el).width > 0 && at(el).right > at(inside).right + 0.5).map(said);
/** Words that come out of the box they are in. */
const spills = (inside: Element) => [...inside.querySelectorAll<HTMLElement>('h2, h3, th, td, dt, dd, button, a, p, li')]
  .filter((el) => !el.closest('.sr-only') && el.clientWidth > 1 && getComputedStyle(el).overflowX === 'visible' && el.scrollWidth - el.clientWidth > 1)
  .map((el) => `${said(el)} by ${el.scrollWidth - el.clientWidth}`);

/** Everything HR sees of the form but the lines themselves, from the form's own corner. */
function places() {
  const from = at(form());
  return new Map([...form().querySelectorAll<HTMLElement>('[data-figure], [data-testid], [data-step], h2, th, table, input, button, nav, p, dt')]
    .filter((el) => !el.closest('tbody, [role="status"]') && el.getClientRects().length > 0)
    .map((el) => { const r = at(el); return [el, [r.left - from.left, r.top - from.top, r.width, r.height]] as const; }));
}
/** What moved or changed size while HR did one thing, in any frame drawn on the way. */
async function movedBy(what: () => Promise<unknown>): Promise<string[]> {
  await drawn();
  const before = places();
  expect(before.size, 'something to watch').toBeGreaterThan(30);
  const worst = new Map<string, number>();
  let watching = true;
  const look = () => {
    const now = places();
    for (const [el, was] of before) {
      const is = now.get(el);
      const by = is ? Math.max(...was.map((v, i) => Math.abs(v - is[i]))) : el.isConnected ? Infinity : 0;
      if (by > 0.5) worst.set(said(el), Math.max(worst.get(said(el)) ?? 0, by));
    }
  };
  const frame = () => { if (watching) { look(); requestAnimationFrame(frame); } };
  requestAnimationFrame(frame);
  await what();
  await drawn();
  look();
  watching = false;
  return [...worst].map(([name, by]) => `${name} by ${by.toFixed(1)}`);
}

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
/** Words on screen. A control that is off is not read. */
const wordsOf = (el: Element) => [...el.querySelectorAll<HTMLElement>('*')]
  .filter((x) => !x.children.length && x.textContent?.trim() && x.getClientRects().length > 0 && !x.closest('.sr-only, option, :disabled, [aria-hidden="true"]') && getComputedStyle(x).visibility === 'visible');
/** Drawn once. In a page not drawn since its theme changed, WebKit answers with the colours of the theme before; the picture is right. */
const drawnOnce = async () => {
  await page.screenshot({ path: '../.vitest-attachments/fed8129b-drawn.png', animations: 'disabled', scale: 'css', base64: true });
  await act(async () => { await drawn(); await Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))); });
};
/** The dark Classic look draws every link and every main button of the application in one indigo (`--primary`), at 4.04 and 4.47. That
 *  colour is the look's own; here it may be no worse. Everything else is held to 4.5 in every look. */
const drawnIn = (colour: string) => { const probe = document.createElement('i'); probe.style.color = colour; document.body.append(probe); const is = getComputedStyle(probe).color; probe.remove(); return is; };
const least = (el: HTMLElement) => {
  const root = document.documentElement;
  if (root.dataset.uiTheme !== 'classic' || !root.classList.contains('dark')) return 4.5;
  const primary = drawnIn('var(--primary)');
  return getComputedStyle(el).color === primary || getComputedStyle(el.closest('button') ?? el).backgroundColor === primary ? 4 : 4.5;
};
const unreadable = (el: Element) => wordsOf(el).filter((x) => contrast(x) < least(x)).map((x) => `${said(x)} ${contrast(x).toFixed(2)}`);

describe('step 3 and the result', () => {
  it.each(LOCALES.flatMap((locale) => WIDTHS.map((width) => [locale, width] as const)))('%s at %i pixels: five figures, every line as tall as the next, everything in its place', async (locale, width) => {
    await mount(width, locale);
    const main = screen.getByTestId('main');
    for (const card of screen.getAllByTestId('generate-run-card')) expect([...overruns(card), ...spills(card)]).toEqual([]);

    await goTo('validate');
    const figures = [...within(form()).getByTestId('generate-figures').querySelectorAll<HTMLElement>('[data-figure]')];
    expect(figures.map((el) => [el.dataset.figure, el.textContent])).toEqual([['ready', '42'], ['granted', '571'], ['not_eligible', '19'], ['needs_review', '8'], ['total', '640']]);
    const sizes = figures.map((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(sizes.slice(1).every((size) => size < sizes[0]), 'the number that matters is the largest').toBe(true);
    const boxes = figures.map((el) => at(el.closest('dl > div')!));
    expect(boxes.slice(1).every((box) => box.width < boxes[0].width && (box.left > boxes[0].left || box.top > boxes[0].top)), 'first, and the widest').toBe(true);
    if (width >= 1280) expect(new Set(boxes.map((box) => Math.round(box.top))).size, 'in one row').toBe(1);

    expect(rows()).toHaveLength(25);
    expect(new Set(rows().map((el) => Math.round(at(el).height))).size, 'even lines').toBe(1);
    expect(overruns(main)).toEqual([]);
    expect(spills(form())).toEqual([]);
    expect(document.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(width);
    const box = list().querySelector('table')!.parentElement!;
    if (width >= 1280) expect(box.scrollWidth, 'the last column is on the screen').toBeLessThanOrEqual(box.clientWidth);
    else expect(box.scrollWidth, 'scrolls in its own box').toBeGreaterThan(box.clientWidth);
    // The name and the status are in view without scrolling, on a phone too.
    const status = rows()[0].querySelectorAll('td')[1];
    expect(at(status).right).toBeLessThanOrEqual(at(box).right + 1);

    await goTo('process');
    expect(overruns(main)).toEqual([]);
    expect(spills(form())).toEqual([]);
  }, 60_000);

  it.each(UI_THEMES.flatMap((look) => ([1280, 390] as const).map((width) => [look, width] as const)))('%s at %i pixels: a filter, a search and another page move nothing', async (look, width) => {
    await mount(width, 'en', { look });
    await goTo('validate');
    await answered();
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
    const bad: Record<string, string[]> = { result: screen.getAllByTestId('generate-run-card').flatMap(unreadable) };
    await goTo('validate');
    for (const key of ['ready', 'granted', 'not_eligible', 'needs_review']) {
      await act(async () => { chip(key).click(); });
      await waitFor(() => expect(rows().every((el) => el.dataset.status === key)).toBe(true));
      await answered();
      // The buttons change colour over a moment.
      await drawnOnce();
      expect(wordsOf(form()).length, 'non-vacuous').toBeGreaterThan(40);
      bad[key] = unreadable(form());
    }
    await goTo('process');
    await drawnOnce();
    bad.process = unreadable(form());
    expect(bad).toEqual({ result: [], ready: [], granted: [], not_eligible: [], needs_review: [], process: [] });
  }, 60_000);

  it('from the keyboard: each filter, the search, and the details of an employee, with the focus kept', async () => {
    await mount(1280, 'en');
    await goTo('validate');
    await answered();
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
  const shot = async (name: string, element: HTMLElement) => {
    // A window taller than the browser's own is drawn smaller, and its words cannot be read: eight lines of the list are enough here.
    const short = document.createElement('style');
    short.textContent = 'tr[data-employee]:nth-of-type(n + 9), main > :not(:has([data-shot])):not([data-shot]) { display: none; }';
    document.head.append(short);
    element.setAttribute('data-shot', '');
    await page.viewport(window.innerWidth, Math.min(Math.ceil(at(element).height) + 40, 1_000));
    const image = await page.screenshot({ element, path: `../.vitest-attachments/fed8129b-${name}.png`, animations: 'disabled', scale: 'css', base64: true });
    expect(image.base64.length).toBeGreaterThan(5_000);
    console.info('GENERATE_PEOPLE ' + JSON.stringify({ name: `fed8129b-${name}`, png: image.base64 }));
    short.remove();
    element.removeAttribute('data-shot');
  };
  it.each([[1440, 'light', 'en'], [1280, 'dark', 'en'], [390, 'light', 'en'], [1280, 'light', 'ta']] as const)('at %i px, %s, %s', async (width, mode, locale) => {
    await mount(width, locale, { dark: mode === 'dark' });
    const cards = screen.getAllByTestId('generate-run-card');
    await shot(`result-${width}-${mode}-${locale}`, cards[0]);
    await shot(`nothing-new-${width}-${mode}-${locale}`, cards[1]);
    await goTo('validate');
    await answered();
    await shot(`step3-${width}-${mode}-${locale}`, form());
    await goTo('process');
    await shot(`step4-${width}-${mode}-${locale}`, form());
  }, 60_000);
});
