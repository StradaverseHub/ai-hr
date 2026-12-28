/** 6c8fb705 — the client parts of Mine > Leave Details, rendered: the Leave Year and As at pair, and the View Details panel.
 *  Year and date can never disagree, and only the date is sent. The panel closes at once, keeps what it held while it slides
 *  out, returns the focus to the View Details button it came from, and opens again on the same leave type afterwards.
 *  21d5254a: the box the table scrolls in draws bars of its own only where the device gives its bars no room.
 *  Invented names; where the figures come from is proved in test/leave-details-6c8fb705.test.ts. */
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';

const { push, link } = vi.hoisted(() => ({ push: vi.fn(), link: { pending: false } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('next/link', () => ({
  default: ({ href, children, scroll, prefetch, replace, ...rest }: { href: string; children: ReactNode; scroll?: boolean; prefetch?: boolean; replace?: boolean }) => (
    <a href={href} data-scroll={String(scroll)} data-prefetch={String(prefetch)} data-replace={String(!!replace)} {...rest} onClick={(e) => e.preventDefault()}>{children}</a>
  ),
  useLinkStatus: () => ({ pending: link.pending }),
}));

import { LeaveDetailsDrawer, LeaveTableBox, LeaveYearAndDate, ShowMoreLink, ViewDetailsLink } from '../components/leave/leave-details-client';
import { leaveDetailsButtonId } from '../lib/leave-details';

const intl = ({ children }: { children: ReactNode }) => <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kuala_Lumpur">{children}</NextIntlClientProvider>;
const render = (ui: ReactElement) => rtlRender(ui, { wrapper: intl });
beforeEach(() => { push.mockClear(); link.pending = false; });
afterEach(cleanup);

describe('Leave Year and As at', () => {
  const TODAY = '2026-12-23';
  const draw = (asOf: string, years = [2026, 2025, 2023]) => {
    render(<form data-testid="form"><LeaveYearAndDate asOf={asOf} today={TODAY} years={years} yearLabel="Leave Year" currentLabel="2026 (current)" dateLabel="As at" /></form>);
    return { year: screen.getByLabelText('Leave Year') as HTMLSelectElement, date: screen.getByLabelText('As at') as HTMLInputElement, sent: () => Object.fromEntries(new FormData(screen.getByTestId('form') as HTMLFormElement)) };
  };
  const pick = (el: HTMLElement, value: string) => act(() => { fireEvent.change(el, { target: { value } }); });

  it('an earlier year fills in its 31 December, this year fills in today, and only the date is sent', () => {
    const f = draw(TODAY);
    expect([...f.year.options].map((o) => o.textContent)).toEqual(['2026 (current)', '2025', '2023']);
    expect([f.year.value, f.date.value]).toEqual(['2026', TODAY]);
    pick(f.year, '2025');
    expect(f.date.value).toBe('2025-12-31');
    expect(f.sent()).toEqual({ asOf: '2025-12-31' });
    pick(f.year, '2026');
    expect(f.date.value).toBe(TODAY);
    expect(f.sent()).toEqual({ asOf: TODAY });
  });

  it('a date typed by hand moves the year with it, also to a year that is not on the list, and a half-typed one does not', () => {
    const f = draw(TODAY);
    pick(f.date, '2025-06-30');
    expect(f.year.value).toBe('2025');
    pick(f.date, '0002-06-30');
    expect(f.year.value, 'the browser reports year 0002 after the first digit').toBe('2025');
    pick(f.date, '2024-02-29');
    expect(f.year.value).toBe('2024');
    expect([...f.year.options].map((o) => o.value)).toEqual(['2026', '2025', '2024', '2023']);
    expect(f.sent()).toEqual({ asOf: '2024-02-29' });
    pick(f.date, '');
    expect(f.year.value, 'an emptied date leaves the year').toBe('2024');
  });

  it('opens on the year of the date in the address', () => {
    expect(draw('2022-12-31').year.value).toBe('2022');
  });
});

describe('View Details', () => {
  const AL = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', RL = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', CLOSE = '/leave/details?q=l';
  const screenWith = (openTypeId: string | null, body = 'Annual records') => (
    <>
      {[AL, RL].map((id) => <ViewDetailsLink key={id} href={`/leave/details?q=l&type=${id}`} id={leaveDetailsButtonId(id)} label={`View Details of ${id === AL ? 'Fictional Annual' : 'Fictional Replacement'}`}>View Details</ViewDetailsLink>)}
      <LeaveDetailsDrawer openTypeId={openTypeId} title={openTypeId ? 'Fictional Annual (FXAL)' : ''} context={openTypeId ? '01 Jan 2026 – 31 Dec 2026 · as at 23 Dec 2026' : ''} closeHref={CLOSE}>
        {openTypeId && <p data-testid="body">{body}</p>}
      </LeaveDetailsDrawer>
    </>
  );

  it('is a link that says what it opens, keeps the place on the page, and only dims while the panel is on its way', () => {
    const { rerender } = render(screenWith(null));
    const button = screen.getByLabelText('View Details of Fictional Annual');
    expect([button.id, button.getAttribute('href'), button.getAttribute('aria-haspopup'), button.dataset.scroll, button.dataset.prefetch]).toEqual([leaveDetailsButtonId(AL), `/leave/details?q=l&type=${AL}`, 'dialog', 'false', 'false']);
    expect(screen.queryByRole('dialog')).toBeNull();
    link.pending = true;
    rerender(screenWith(null));
    expect(button.textContent, 'the words do not change, so its width does not').toBe('View Details');
    expect(button.querySelector('[aria-busy="true"]')!.className).toBe('opacity-50');
  });

  it('opens on the leave type the server names, with its period and date, and a list grows in place', () => {
    const { rerender } = render(screenWith(AL));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading').textContent).toBe('Fictional Annual (FXAL)');
    expect(dialog.textContent).toContain('01 Jan 2026 – 31 Dec 2026 · as at 23 Dec 2026');
    rerender(screenWith(AL, 'More annual records'));
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(screen.getByTestId('body').textContent).toBe('More annual records');
    cleanup();
    render(<ShowMoreLink href="/leave/details?show=100">Show more</ShowMoreLink>);
    const more = screen.getByTestId('leave-details-more');
    expect([more.dataset.scroll, more.dataset.replace], 'no jump, and Back still closes the panel').toEqual(['false', 'true']);
  });

  it.each(['Escape', 'Close'])('%s closes it at once, keeps its content until it is gone, and gives the focus back', async (how) => {
    const { rerender } = render(screenWith(AL));
    const focus = vi.spyOn(document.getElementById(leaveDetailsButtonId(AL))!, 'focus');
    if (how === 'Escape') fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    else fireEvent.click(screen.getByRole('button', { name: 'Close details' }));
    expect(push).toHaveBeenCalledExactlyOnceWith(CLOSE, { scroll: false });
    // The server answers with no panel while the drawer is still sliding out.
    const leaving = document.querySelector('[role="dialog"]');
    expect(leaving?.getAttribute('data-state')).toBe('closed');
    rerender(screenWith(null));
    expect(leaving!.isConnected && leaving!.textContent).toContain('Annual records');
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    await waitFor(() => expect(document.activeElement?.id).toBe(leaveDetailsButtonId(AL)));
    expect(focus.mock.calls, 'and never scrolls the page to it').toEqual([[{ preventScroll: true }]]);
    // The same type opens again.
    rerender(screenWith(AL));
    expect(screen.getByRole('dialog').textContent).toContain('Annual records');
  });
});

describe('21d5254a the box the table scrolls in', () => {
  /** A box as a browser lays it out: what it shows, all there is, and the room its own bars take. */
  const draw = (o: { shows: [number, number]; all: [number, number]; bars: number }) => {
    let measure = () => {};
    vi.stubGlobal('ResizeObserver', class { constructor(done: () => void) { measure = done; } observe() {} disconnect() {} });
    const is = (el: Element, name: string) => el.getAttribute('data-testid') === name;
    const size = (get: (el: HTMLElement) => number) => ({ configurable: true, get(this: HTMLElement) { return get(this); } });
    const box = (el: Element, inside: number, outside: number) => (is(el, 'leave-details-scroll') ? inside : is(el, 'leave-details-bar-down') || is(el, 'leave-details-bar-across') ? inside : outside);
    const sizes: Record<string, (el: HTMLElement) => number> = {
      clientWidth: (el) => box(el, o.shows[0], 0), clientHeight: (el) => box(el, o.shows[1], 0), scrollWidth: () => o.all[0], scrollHeight: () => o.all[1],
      offsetWidth: (el) => (is(el, 'leave-details-scroll') ? o.shows[0] + o.bars : el.tagName === 'TH' ? (el.textContent === 'First' ? 130 : 80) : 0),
      offsetHeight: (el) => (is(el, 'leave-details-scroll') ? o.shows[1] + o.bars : el.tagName === 'TH' ? 44 : 0),
    };
    const was = Object.keys(sizes).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, get] of Object.entries(sizes)) Object.defineProperty(HTMLElement.prototype, k, size(get));
    undo.push(() => { for (const [k, d] of was) { if (d) Object.defineProperty(HTMLElement.prototype, k, d); else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k]; } vi.unstubAllGlobals(); });
    render(<LeaveTableBox label="Leave balances" className="report-scroll"><table><thead><tr><th>First</th><th>Middle</th><th>Last</th></tr></thead></table></LeaveTableBox>);
    const at = (id: string) => screen.getByTestId(id);
    const handle = (id: string) => (at(id).firstElementChild as HTMLElement).style;
    return { box: at('leave-details-scroll'), down: at('leave-details-bar-down'), across: at('leave-details-bar-across'), handle, again: () => act(() => measure()), o };
  };
  const undo: (() => void)[] = [];
  afterEach(() => { undo.splice(0).forEach((f) => f()); });

  it('keeps what is reached by keyboard clear of the held heading and columns', () => {
    const { box } = draw({ shows: [340, 480], all: [544, 2000], bars: 0 });
    expect(box.style.scrollPadding).toBe('44px 80px 0px 130px');
    expect([box.getAttribute('role'), box.tabIndex, box.getAttribute('aria-label')], 'the arrow keys and Page Down scroll it').toEqual(['region', 0, 'Leave balances']);
  });

  it('draws no bar where the device has its own, and none where there is nothing to scroll to', () => {
    const own = draw({ shows: [340, 480], all: [544, 2000], bars: 12 });
    expect([own.down.hidden, own.across.hidden]).toEqual([true, true]);
    cleanup();
    const fits = draw({ shows: [340, 480], all: [340, 480], bars: 0 });
    expect([fits.down.hidden, fits.across.hidden]).toEqual([true, true]);
  });

  it('draws both where the device’s bars take no room: they follow the scrolling, stay out of the way, and go when all fits', () => {
    const { box, down, across, handle, again, o } = draw({ shows: [400, 500], all: [800, 2000], bars: 0 });
    for (const bar of [down, across]) {
      expect(bar.hidden).toBe(false);
      expect(bar.getAttribute('aria-hidden')).toBe('true');
      expect(bar.className).toContain('pointer-events-none');
      expect(bar.className, 'over the content, taking no room').toContain('absolute');
    }
    expect([handle('leave-details-bar-down').height, handle('leave-details-bar-across').width], 'as long as the part that is seen').toEqual(['125px', '200px']);
    expect(handle('leave-details-bar-down').transform).toBe('translateY(0px)');
    box.scrollTop = 1500; box.scrollLeft = 200;
    fireEvent.scroll(box);
    expect([handle('leave-details-bar-down').transform, handle('leave-details-bar-across').transform], 'at the end, and half way').toEqual(['translateY(375px)', 'translateX(100px)']);
    o.all = [400, 500];
    again();
    expect([down.hidden, across.hidden]).toEqual([true, true]);
  });
});
