/**
 * Board c8fceddc (plan revision 4) — the preview table's own scroll box in the Export report window: one container
 * scrolling both ways with a bounded height, the header row and the first two columns (Company code, Legal name)
 * pinned, Scroll left / Scroll right with a "Columns a–b of n" counter and edge fades, a focusable labelled region,
 * reduced motion, and the move to the preview on a narrow window.
 *
 * jsdom computes no layout, so the box's widths and offsets are stubbed: twelve columns of 100 px each except Legal
 * name (150 px), in a box 600 px wide. Every expected number below is worked out by hand from those widths.
 * The rendered look (bar visibility in each engine, light and dark, 390–1440 px) is checked on staging.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider, createTranslator, type AbstractIntlMessages } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { OrganizationReportDialog } from '../components/organization-report-dialog';
import type { OrganizationReportPreview } from '../lib/organization-report';

const HEADERS = ['Company code', 'Legal name', 'Reg. no.', 'Statutory status', 'Display group', 'Parent company',
  'Company status', 'Industry', 'Business type', 'Website', 'Country', 'Currency'];
const WIDTHS = [100, 150, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100]; // 1,250 px in all
const row = (code: string, name: string) => [code, name, ...HEADERS.slice(2).map((h) => `${code} ${h}`)];
const PREVIEW: OrganizationReportPreview = {
  headers: HEADERS,
  groups: HEADERS.map(() => 'general'),
  rows: [row('CHB', 'Cendana Fictional Berhad'), row('CHCE', 'Cendana Fictional Sdn Bhd'), row('CHT', 'Cendana Fictional Trading')],
  rowCount: 13,
  companyCount: 13,
  columnCount: 12,
  rowLimit: 65_535,
  tooMany: false,
};

type Translate = (key: string, values?: Record<string, string | number>) => string;
const translator = (messages: unknown, locale: string) => createTranslator({
  locale, messages: messages as AbstractIntlMessages, namespace: 'admin.organization.report',
} as Parameters<typeof createTranslator>[0]) as unknown as Translate;

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const SCROLLER = 'organization-report-scroller';
const isScroller = (el: Element) => (el as HTMLElement).dataset?.testid === SCROLLER;

/** The box is `box` px wide; header cell i is WIDTHS[i] wide; the table is their sum. */
function stubLayout(box: number) {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.tagName === 'TH') return WIDTHS[Array.from(this.parentElement!.children).indexOf(this)] ?? 0;
    return isScroller(this) ? box : 0;
  });
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
    return isScroller(this) ? box : 0;
  });
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
    return isScroller(this) ? WIDTHS.reduce((a, b) => a + b, 0) : 0;
  });
}

function media({ reduce = false, wide = false } = {}) {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: (query.includes('prefers-reduced-motion') && reduce) || (query.includes('min-width') && wide),
    media: query, onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  })));
}

async function openPreview() {
  render(
    <NextIntlClientProvider locale="en" messages={en as never}>
      <OrganizationReportDialog filters={{ status: 'active' }} companyCount={13} payrollOn />
    </NextIntlClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Export report' }));
  await user.click(within(screen.getByTestId('organization-report-dialog')).getByRole('button', { name: 'Preview' }));
  await waitFor(() => expect(screen.getByTestId('organization-report-preview')).toBeInTheDocument());
  const scroller = screen.getByTestId(SCROLLER);
  let left = 0;
  Object.defineProperty(scroller, 'scrollLeft', { configurable: true, get: () => left, set: (v: number) => { left = v; } });
  const scrollBy = vi.fn();
  Object.defineProperty(scroller, 'scrollBy', { configurable: true, value: scrollBy });
  const scrollTo = (x: number) => { left = x; fireEvent.scroll(scroller); };
  return { user, scroller, scrollBy, scrollTo };
}

const button = (name: string) => within(screen.getByTestId('organization-report-dialog')).getByRole('button', { name });
const counter = () => screen.getByTestId('organization-report-columns').textContent;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => json(PREVIEW)));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Organisation report preview — the scroll box', () => {
  it('puts the table in ONE container that scrolls both ways, with a bounded height and the scoped bar class', async () => {
    stubLayout(600);
    const { scroller } = await openPreview();
    const table = screen.getByTestId('organization-report-preview');
    expect(table.parentElement).toBe(scroller);
    expect(scroller.className.split(/\s+/)).toEqual(expect.arrayContaining(['report-scroll', 'overflow-auto']));
    expect(scroller.className).toMatch(/(^|\s)max-h-\[max\(12rem,min\(60dvh,calc\(100dvh-22rem\)\)\)\](\s|$)/);
    // No second scroller between the preview section and the table: the old overflow-x wrapper is gone.
    const section = scroller.closest('section')!;
    const overflowing = Array.from(section.querySelectorAll<HTMLElement>('*')).filter((el) => /(^|\s)overflow-/.test(el.className as string));
    expect(overflowing).toEqual([scroller]);
  });

  it('keeps the header row at the top and pins Company code and Legal name, the second offset by the first width', async () => {
    stubLayout(600);
    await openPreview();
    const table = screen.getByTestId('organization-report-preview');
    const heads = within(table).getAllByRole('columnheader');
    expect(heads).toHaveLength(12);
    for (const head of heads) expect(head.className.split(/\s+/)).toEqual(expect.arrayContaining(['sticky', 'top-0', 'bg-muted']));
    expect(heads[0].style.left).toBe('0px');
    expect(heads[1].style.left).toBe('100px');
    expect(heads[1].className).toMatch(/(^|\s)border-r(\s|$)/);
    expect(heads[2].style.left).toBe('');

    const body = within(table).getAllByRole('row').slice(1);
    expect(body).toHaveLength(3);
    for (const tr of body) {
      const cells = within(tr).getAllByRole('cell');
      expect(cells[0].className.split(/\s+/)).toEqual(expect.arrayContaining(['sticky', 'bg-popover']));
      expect(cells[0].style.left).toBe('0px');
      expect(cells[1].className.split(/\s+/)).toEqual(expect.arrayContaining(['sticky', 'bg-popover', 'border-r']));
      expect(cells[1].style.left).toBe('100px');
      expect(cells[2].className).not.toMatch(/(^|\s)sticky(\s|$)/);
      expect(cells[2].style.left).toBe('');
    }
    expect(within(body[1]).getAllByRole('cell')[1].textContent).toBe('Cendana Fictional Sdn Bhd');
  });

  it('disables both buttons when every column fits, and says so', async () => {
    stubLayout(1300);
    await openPreview();
    expect(button('Scroll left')).toBeDisabled();
    expect(button('Scroll right')).toBeDisabled();
    expect(counter()).toBe('Columns 1–12 of 12');
    expect(screen.getByTestId('organization-report-fade-start').dataset.shown).toBe('false');
    expect(screen.getByTestId('organization-report-fade-end').dataset.shown).toBe('false');
  });

  it('starts with Scroll left disabled and Scroll right enabled when columns overflow, then follows the scroll', async () => {
    stubLayout(600);
    const { scrollTo } = await openPreview();
    expect(button('Scroll left')).toBeDisabled();
    expect(button('Scroll right')).toBeEnabled();
    // Pinned 0–250; the scrolling view is 250–600: columns 3 to 6 (550–650) cross it, so 1–6 with the pinned pair.
    expect(counter()).toBe('Columns 1–6 of 12');
    expect(screen.getByTestId('organization-report-fade-start').dataset.shown).toBe('false');
    expect(screen.getByTestId('organization-report-fade-end').dataset.shown).toBe('true');

    // 400 px along, the scrolling view is 650–1000: columns 7 (650–750) to 10 (950–1050).
    scrollTo(400);
    expect(counter()).toBe('Columns 7–10 of 12');
    expect(button('Scroll left')).toBeEnabled();
    expect(button('Scroll right')).toBeEnabled();
    expect(screen.getByTestId('organization-report-fade-start').dataset.shown).toBe('true');
    // The screen-reader copy follows once scrolling settles.
    await waitFor(() => expect(screen.getByTestId('organization-report-columns-live')).toHaveTextContent('Columns 7–10 of 12'));

    // At the end (1,250 − 600 = 650): columns 9 (850–950) to 12.
    scrollTo(650);
    expect(counter()).toBe('Columns 9–12 of 12');
    expect(button('Scroll right')).toBeDisabled();
    expect(button('Scroll left')).toBeEnabled();
    expect(screen.getByTestId('organization-report-fade-end').dataset.shown).toBe('false');
  });

  it('names a single column in view in the singular', async () => {
    stubLayout(340);
    const { scrollTo } = await openPreview();
    // Pinned 250 of 340: at 300 px the scrolling view is 550–640, inside column 6 (550–650) only.
    scrollTo(300);
    expect(counter()).toBe('Column 6 of 12');
  });

  it('scrolls one view of the scrolling columns, 0.9 × (box width − pinned width), smoothly by default', async () => {
    stubLayout(600);
    media();
    const { user, scrollBy, scrollTo } = await openPreview();
    await user.click(button('Scroll right'));
    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 315, behavior: 'smooth' }); // 0.9 × (600 − 250)

    scrollTo(400);
    await user.click(button('Scroll left'));
    expect(scrollBy).toHaveBeenLastCalledWith({ left: -315, behavior: 'smooth' });
  });

  it('jumps without animation when the system asks for reduced motion', async () => {
    stubLayout(600);
    media({ reduce: true });
    const { user, scrollBy } = await openPreview();
    await user.click(button('Scroll right'));
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 315, behavior: 'auto' });
  });

  it('keeps keyboard focus in the preview when a press reaches the end and disables its own button', async () => {
    stubLayout(600);
    const { user, scroller, scrollBy, scrollTo } = await openPreview();
    scrollTo(400);
    await user.click(button('Scroll right')); // 400 + 315 passes the end (650)
    expect(scrollBy).toHaveBeenLastCalledWith({ left: 315, behavior: 'smooth' });
    expect(document.activeElement).toBe(scroller);
  });

  it('is a focusable region named with its columns and rows, which both buttons control', async () => {
    stubLayout(600);
    const { scroller } = await openPreview();
    const region = within(screen.getByTestId('organization-report-dialog')).getByRole('region', { name: 'Report preview, 12 columns, 3 of 13 rows' });
    expect(region).toBe(scroller);
    expect(region.tabIndex).toBe(0);
    region.focus();
    expect(document.activeElement).toBe(region);
    expect(region.id).not.toBe('');
    expect(button('Scroll left').getAttribute('aria-controls')).toBe(region.id);
    expect(button('Scroll right').getAttribute('aria-controls')).toBe(region.id);
    expect(screen.getByTestId('organization-report-columns-live').getAttribute('aria-live')).toBe('polite');
  });

  it('brings the preview into view after Preview on a narrow window, not on a tick refresh', async () => {
    media({ wide: false });
    const into = vi.spyOn(Element.prototype, 'scrollIntoView');
    const { user } = await openPreview();
    const section = screen.getByTestId('organization-report-preview').closest('section')!;
    const onSection = () => into.mock.calls.filter((_, i) => into.mock.contexts[i] === section);
    await waitFor(() => expect(onSection()).toHaveLength(1));
    expect(onSection()[0]).toEqual([{ block: 'start', behavior: 'smooth' }]);

    // A tick refreshes the preview; the window stays where the reader put it.
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    await user.click(within(screen.getByTestId('organization-report-dialog')).getByRole('checkbox', { name: 'Reg. no.' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2), { timeout: 2000 });
    await waitFor(() => expect(screen.getByTestId('organization-report-preview').closest('[aria-busy]')).toHaveAttribute('aria-busy', 'false'));
    expect(onSection()).toHaveLength(1);
  });

  it('leaves the window alone on a wide screen, where the preview sits beside the fields', async () => {
    media({ wide: true, reduce: true });
    const into = vi.spyOn(Element.prototype, 'scrollIntoView');
    await openPreview();
    const section = screen.getByTestId('organization-report-preview').closest('section')!;
    await new Promise((settle) => setTimeout(settle, 50));
    expect(into.mock.contexts.filter((context) => context === section)).toEqual([]);
  });
});

describe('Organisation report preview — labels and styles', () => {
  it('has the four new labels in all six languages, each formatting without a raw placeholder', () => {
    for (const [locale, messages] of Object.entries({ en, ms, ta, th, vi: vi_, zh })) {
      const t = translator(messages, locale);
      const out = [
        t('scrollLeft'), t('scrollRight'),
        t('columnsRange', { single: 'no', from: 7, to: 10, total: 12 }),
        t('columnsRange', { single: 'yes', from: 6, to: 6, total: 12 }),
        t('previewRegionLabel', { columns: 12, shown: 3, rows: 13 }),
      ];
      for (const text of out) {
        expect(text.length, locale).toBeGreaterThan(0);
        expect(text, locale).not.toMatch(/[{}]|admin\.organization/);
      }
      expect(out[2], locale).toContain('7–10');
      expect(out[3], locale).not.toContain('–');
      expect(out[4], locale).toMatch(/12[\s\S]*3[\s\S]*13|12[\s\S]*13[\s\S]*3/);
      if (locale !== 'en') expect(out.slice(0, 2), locale).not.toEqual(['Scroll left', 'Scroll right']);
    }
  });

  it('styles only the preview box: the global scroll bar rule is unchanged and the scoped one is thicker and shown', () => {
    const css = readFileSync(resolve(__dirname, '../app/globals.css'), 'utf8');
    expect(css).toContain([
      '/* Subtle, theme-aware scrollbar */',
      '* {',
      '  scrollbar-width: thin;',
      '  scrollbar-color: rgb(161 161 170 / 0.4) transparent;',
      '}',
      '*::-webkit-scrollbar {',
      '  width: 8px;',
      '  height: 8px;',
      '}',
      '*::-webkit-scrollbar-thumb {',
      '  background-color: rgb(161 161 170 / 0.4);',
      '  border-radius: 9999px;',
      '}',
    ].join('\n'));
    const rule = (selector: string) => {
      const at = css.indexOf(`${selector} {`);
      expect(at, selector).toBeGreaterThan(-1);
      return css.slice(at, css.indexOf('}', at));
    };
    expect(rule('.report-scroll')).toContain('scrollbar-gutter: stable;');
    expect(rule('.report-scroll::-webkit-scrollbar')).toMatch(/height: 12px;[\s\S]*background-color: var\(--report-scroll-track\);/);
    expect(rule('.report-scroll::-webkit-scrollbar-thumb')).toContain('background-color: var(--report-scroll-thumb);');
    // Chromium draws ::-webkit-scrollbar only while both standard properties are auto; Firefox takes them instead.
    expect(css).toMatch(/@supports selector\(::-webkit-scrollbar\) \{\s*\.report-scroll \{\s*scrollbar-width: auto;\s*scrollbar-color: auto;/);
    expect(css).toMatch(/@supports not selector\(::-webkit-scrollbar\) \{\s*\.report-scroll \{\s*scrollbar-width: auto;\s*scrollbar-color: var\(--report-scroll-thumb\) var\(--report-scroll-track\);/);
  });
});
