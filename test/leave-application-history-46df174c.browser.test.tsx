/**
 * Board 46df174c — THE TICK BOXES AND THE BAR ON LEAVE › HR › APPLICATION HISTORY, measured in a real engine (jsdom computes no layout)
 * at the width the list's card has in the app: on a screen of 1280 beside the wide menu, and on a phone of 390.
 *  - NOTHING MOVES when a box is ticked, all are ticked or none is, in three looks and six languages: every element of the card, and
 *    the colour of two buttons and of the ticked rows is all that changes.
 *  - The bar says how many and holds its two buttons inside the card. On a laptop that is one line.
 *  - A box stands in the title line of its card on a phone, before the name, and is large enough to press.
 *  - The buttons of the window keep their width while a decision is on its way. More than twenty requests are counted there, in a place
 *    that is there from the start: nothing in the window moves while the number goes up.
 * The page itself, with a database and its real rows, is test/leave-application-history-46df174c-rendered.test.ts. Names are examples only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const decide = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {}, prefetch: () => {} }), usePathname: () => '/leave/application-status', useSearchParams: () => new URLSearchParams(), unstable_rethrow: () => {} }));
vi.mock('../app/leave/application-status/actions', () => ({ decideLeaveApplicationsAction: decide }));

import '../app/globals.css';
import '../app/atelier.css';
import '../app/action-feedback.css';
import '../app/atelier-action-feedback.css';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import { detailsCls, detailsHeadCls, listCls, nameCls, tickCls, tickHeadCls, tickedCls } from '../app/leave/application-status/list-classes';
import { ApplicationSelection, DecisionResults, SelectionBar, TickApplication, TickPage, type TickableApplication } from '../components/leave/application-status-selection';
import { Card } from '../components/ui';
import { StackedBody, StackedHead, StackedRow, StackedTable, StackedTd, StackedTh } from '../components/ui/stacked-table';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const RAW = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const LOOKS = ['atelier', 'classic', 'monolith'] as const;
/** The card of the list at these windows: beside the wide menu on a laptop, between the margins on a phone. */
const CARD = { 1280: 930, 390: 358 } as const;
type Window = keyof typeof CARD;
const superior = { kind: 'direct_manager', label: 'Direct Superior' };
const ROWS: TickableApplication[] = ['Nurul Aina', 'Muhammad Hafizuddin bin Abdul Rahman', 'Siti Contoh', 'Ravi Contoh', 'Mei Ling Contoh']
  .map((name, n) => ({ id: `r${n + 1}`, stepIndex: 0, name, type: 'Annual Leave', dates: '01-Feb-2027 to 03-Feb-2027', insteadOf: n < 2 ? superior : null }));

/** More than go out together. */
const MANY: TickableApplication[] = Array.from({ length: 200 }, (_, n) => ({ ...ROWS[n % ROWS.length]!, id: `m${n + 1}`, name: `Contoh ${n + 1}` }));

function History({ locale, card, rows = ROWS }: { locale: Locale; card: number; rows?: TickableApplication[] }) {
  const catalogue = fillOrganisationCatalog(RAW[locale], ORGANISATION_NAME_DEFAULTS[locale]) as unknown as typeof en, t = catalogue.leaveApplicationStatus;
  const columns = ['department', 'leaveType', 'leaveDate', 'duration', 'applied', 'approver', 'status'] as const;
  const cells = ['Regional Stores', 'Annual Leave', '01-Feb-2027', '3', '02-Jan-2027', 'Marcus Manager', catalogue.leave.status.pending];
  return (
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={catalogue as never}>
      <main style={{ boxSizing: 'border-box', width: card, margin: 16 }}>
        <ApplicationSelection view="/leave/application-status" firstPage="/leave/application-status" shown={rows.length + 1} rows={rows}>
          <DecisionResults />
          <Card className="min-w-0" data-testid="card">
            <p className="border-b border-border px-4 py-3 text-sm">1 – 6 / 6</p>
            <SelectionBar />
            <StackedTable label={t.title} wrapHeadings tableClassName={listCls}>
              <StackedHead>
                <StackedTh className={tickHeadCls}><TickPage /></StackedTh>
                <StackedTh>{t.col.employee}</StackedTh>
                {columns.map((key) => <StackedTh key={key}>{t.col[key]}</StackedTh>)}
                <StackedTh className={detailsHeadCls}><span className="sr-only">{t.col.details}</span></StackedTh>
              </StackedHead>
              <StackedBody>
                {[...rows, null].map((r) => (
                  <StackedRow key={r?.id ?? 'mine'} className={tickedCls}>
                    <StackedTd label={t.decide.selectPage} hideLabel className={tickCls}><TickApplication id={r?.id ?? 'mine'} label={`Select: ${r?.name ?? 'Hana Resources'}`} why={r ? undefined : 'why'} /></StackedTd>
                    <StackedTd label={t.col.employee} role="title" hideLabel className={nameCls}>
                      <span className="block font-medium" data-testid={`name-${r?.id ?? 'mine'}`}>{r?.name ?? 'Hana Resources'}</span>
                      {!r && <span id="why" className="block text-xs">{t.decide.barred.own}</span>}
                    </StackedTd>
                    {columns.map((key, i) => <StackedTd key={key} label={t.col[key]} {...(key === 'status' ? { role: 'aside' as const, hideLabel: true } : {})}>{cells[i]}</StackedTd>)}
                    <StackedTd label={t.col.details} role="full" hideLabel className={detailsCls}><a href="#x">{t.viewDetails}</a></StackedTd>
                  </StackedRow>
                ))}
              </StackedBody>
            </StackedTable>
          </Card>
        </ApplicationSelection>
      </main>
    </NextIntlClientProvider>
  );
}
async function mount(size: Window, locale: Locale, look: (typeof LOOKS)[number], rows?: TickableApplication[]) {
  await page.viewport(size, 1000);
  document.documentElement.setAttribute('data-ui-theme', look);
  document.documentElement.lang = locale;
  document.body.style.margin = '0';
  render(<History locale={locale} card={CARD[size]} rows={rows} />);
  // Beside the list. The files of a run share one mouse, and Atelier colours the row an earlier file left it on.
  await userEvent.hover(document.body, { position: { x: 4, y: 4 } });
  await document.fonts.ready;
}
const frame = () => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); });
const press = async (el: Element) => { await act(async () => void fireEvent.click(el)); await frame(); };
/** Where every element of the page stands, to a tenth of a pixel. */
const places = (of = 'main *') => [...document.querySelectorAll(of)].map((el) => { const r = el.getBoundingClientRect(); return `${el.tagName} ${[r.left, r.top, r.width, r.height].map((n) => n.toFixed(1)).join(' ')}`; });
const moved = (before: string[], now = places()) => { return now.length === before.length ? now.flatMap((place, i) => (place === before[i] ? [] : [`${before[i]} -> ${place}`])) : [`${before.length} elements -> ${now.length}`]; };
const box = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `Select: ${name}` });
const bar = () => screen.getByTestId('application-selection-bar');
const buttons = () => within(bar()).getAllByRole<HTMLButtonElement>('button');
/** The box that ticks them all: in the heading of the table, or in the bar above the cards. */
const every = () => screen.getAllByRole<HTMLInputElement>('checkbox').filter((el) => !el.getAttribute('aria-label')?.startsWith('Select: ')).find((el) => { const r = el.getBoundingClientRect(); return r.width > 4 && r.height > 4; })!;
const ground = (el: Element) => getComputedStyle(el).backgroundColor;

afterEach(async () => {
  cleanup();
  decide.mockReset();
  document.documentElement.removeAttribute('data-ui-theme');
  document.documentElement.removeAttribute('lang');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

describe.each(LOOKS)('%s', (look) => {
  describe.each([1280, 390] as const)('%i wide', (size) => {
    it.each(LOCALES)('%s: ticking one, all and none moves nothing, and the bar stays inside the card', async (locale) => {
      await mount(size, locale, look);
      const before = places(), card = screen.getByTestId('card').getBoundingClientRect(), row = box('Nurul Aina').closest('tr')!, plain = ground(row);
      expect(buttons().map((b) => b.disabled)).toEqual([true, true]);
      await press(box('Nurul Aina'));
      expect([buttons().map((b) => b.disabled), box('Nurul Aina').checked]).toEqual([[false, false], true]);
      expect(moved(before), 'one').toEqual([]);
      expect(ground(row), 'the ticked row stands out').not.toBe(plain);
      expect(ground(box('Siti Contoh').closest('tr')!)).toBe(plain);
      await press(every());
      expect(ROWS.every((r) => box(r.name).checked)).toBe(true);
      expect(moved(before), 'all').toEqual([]);
      await press(every());
      expect(ROWS.some((r) => box(r.name).checked)).toBe(false);
      expect(moved(before), 'none').toEqual([]);
      for (const el of [...buttons(), screen.getByTestId('application-selection-count')]) {
        const r = el.getBoundingClientRect();
        expect([r.left >= card.left, r.right <= card.right, el.scrollWidth <= el.clientWidth + 1 || el.tagName === 'SPAN'], el.textContent!).toEqual([true, true, true]);
      }
      if (size === 1280) expect(new Set([...buttons(), screen.getByTestId('application-selection-count')].map((el) => { const r = el.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2 / 4); })).size, 'one line').toBeLessThanOrEqual(2);
    });
  });

  it('on a phone the box stands in the title line, before the name, and can be pressed with a thumb', async () => {
    await mount(390, 'en', look);
    for (const r of ROWS) {
      box(r.name).scrollIntoView({ block: 'center' });
      const tick = box(r.name).getBoundingClientRect(), name = screen.getByTestId(`name-${r.id}`).getBoundingClientRect(), reach = box(r.name).closest('label')!.getBoundingClientRect();
      expect([tick.right <= name.left, tick.top >= name.top - 4, tick.bottom <= name.top + 28], r.name).toEqual([true, true, true]);
      expect([reach.width >= 36, reach.height >= 36], 'the place to press').toEqual([true, true]);
      // Nothing lies over it: not in the middle, and not where a thumb misses the box a little.
      for (const [x, y] of [[0, 0], [-14, 0], [14, 0], [0, -14], [0, 14]] as const) {
        const under = document.elementFromPoint(tick.left + tick.width / 2 + x, tick.top + tick.height / 2 + y);
        expect(under?.closest('label')?.contains(box(r.name)), `${r.name} ${x} ${y}`).toBe(true);
      }
    }
  });

  it.each([1280, 390] as const)('%i wide: the window is whole, and its buttons keep their width while they work', async (size) => {
    let give!: (answer: unknown) => void;
    decide.mockReturnValue(new Promise((resolve) => { give = resolve; }));
    await mount(size, 'en', look);
    await press(every());
    await press(buttons()[0]!);
    const dialog = screen.getByRole('dialog'), r = dialog.getBoundingClientRect();
    expect([r.left >= 0, r.right <= size, r.top >= 0, r.bottom <= window.innerHeight, dialog.scrollWidth <= dialog.clientWidth]).toEqual([true, true, true, true, true]);
    const approve = within(dialog).getByRole('button', { name: 'Approve' }), cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    const at = () => [approve, cancel].map((b) => { const q = b.getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map((n) => Math.round(n * 10) / 10); });
    const still = at();
    await press(approve);
    await frame();
    expect([decide.mock.calls.length, at()]).toEqual([1, still]);
    await act(async () => give({ lines: ROWS.map(({ id }) => ({ id, status: 'approved' })) }));
    await frame();
    expect(screen.getByTestId('application-decision-results').getBoundingClientRect().right).toBeLessThanOrEqual(size);
  });

  it.each(([1280, 390] as const).flatMap((size) => (['en', 'ta', 'th'] as const).map((locale) => [size, locale] as const)))('%i wide, %s: the window counts 200 requests and nothing in it moves', async (size, locale) => {
    const answers: ((answer: unknown) => void)[] = [];
    decide.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    await mount(size, locale, look, MANY);
    await press(every());
    await press(buttons()[1]!);
    const dialog = screen.getByRole('dialog'), reason = within(dialog).getByRole('textbox'), progress = within(dialog).getByTestId('application-selection-progress');
    fireEvent.change(reason, { target: { value: 'Stock count' } });
    await frame();
    /** Everything but the insides of the button that turns: its size is its own test. */
    const IN = '[role=dialog], [role=dialog] :not([type=submit] *)', box_ = dialog.getBoundingClientRect(), still = places(IN);
    expect([box_.top >= 0, box_.bottom <= window.innerHeight, progress.scrollWidth <= progress.clientWidth, progress.getBoundingClientRect().height >= 16]).toEqual([true, true, true, true]);
    /** The words that show. The other copies only hold the room. */
    const words = () => [...progress.querySelectorAll('span')].filter((el) => el.children.length === 0 && getComputedStyle(el).visibility === 'visible').map((el) => el.textContent).join('');
    expect(words()).toBe('');
    // The number itself is as wide as its digits; its place is what stands still.
    const without = (all: string[]) => all.filter((place) => !place.startsWith('SPAN'));
    const counted: string[] = [];
    await press(dialog.querySelector('[type=submit]')!);
    for (let n = 0; n < 10; n++) {
      counted.push(words());
      expect(moved(without(still), without(places(IN))), `after ${n} parts`).toEqual([]);
      await act(async () => answers[n]!({ lines: MANY.slice(n * 20, n * 20 + 20).map(({ id }) => ({ id, status: 'rejected' })) }));
      await frame();
    }
    expect([decide.mock.calls.length, new Set(counted).size]).toEqual([10, 10]);
    if (locale === 'en') expect(counted.slice(0, 3)).toEqual(['Deciding: 0 of 200', 'Deciding: 20 of 200', 'Deciding: 40 of 200']);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('application-decision-results').querySelectorAll('[data-result=rejected]')).toHaveLength(200);
  });
});
