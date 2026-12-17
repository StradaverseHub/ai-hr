/**
 * Board 7c0525d3 (plan revision 2, approved) — the rail's module panels open when a mouse rests on a module and close
 * by themselves once the mouse has left the menu area (the rail, the open panel and the gap between them). A mouse
 * click opens too and never closes. Keyboard, touch and phones keep today's toggle, backdrop and focus. A collapsed
 * rail widens over the page while a mouse is in it and never touches the remembered Collapse / Expand setting.
 *
 * Expected timings are the plan's ("about a fifth of a second", "about half a second"), written here as literals so
 * the component's constants are checked against them, not used to compute them.
 */
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {enWithAiCentre as messages} from './helpers/ai-centre-messages';

const route = vi.hoisted(() => ({path: '/', search: ''}));
vi.mock('next/navigation', () => ({
  usePathname: () => route.path,
  useSearchParams: () => new URLSearchParams(route.search),
  useRouter: () => ({refresh: vi.fn(), push: vi.fn()}),
  redirect: vi.fn(),
}));
vi.mock('../lib/session', () => ({getSession: vi.fn()}));
vi.mock('../core/entitlements', () => ({isModuleEnabled: vi.fn()}));
vi.mock('../components/user-menu', () => ({UserMenu: () => null}));
import {Sidebar} from '../components/sidebar';
import {NAV_HOVER_CLOSE_MS, NAV_HOVER_NARROW_QUERY, NAV_HOVER_OPEN_MS} from '../components/nav-hover';

type Theme = 'classic' | 'atelier' | 'monolith';
// Fictional facts only: an administrator who can see every module the rail offers.
const VIEWER = {
  isAdmin: true, canApprove: true, onboardingAccess: true, onboardingV9Access: true,
  onboardingV9Navigation: {onboarding: true, offboarding: true, administration: true, records: true},
  onboardingMaster: true, offboardingPostingsAccess: true,
  probationAccess: {page: true, configure: true, intake: true, access: true},
  contractStaffAccess: {page: true, configure: true, intake: true, postings: true},
  enabledModules: null,
};

function mount(theme: Theme, collapsed = false) {
  if (theme === 'classic') document.documentElement.removeAttribute('data-ui-theme');
  else document.documentElement.setAttribute('data-ui-theme', theme);
  const ui = () => <NextIntlClientProvider locale="en" messages={messages}><Sidebar {...VIEWER} defaultCollapsed={collapsed}/></NextIntlClientProvider>;
  const view = render(ui());
  return {...view, rerenderSame: () => view.rerender(ui())};
}

const rail = () => document.querySelector<HTMLElement>('aside[data-app-sidebar]')!;
/** Module triggers: Classic's `nav-flyout-*` and Atelier's `atelier-flyout-*`, in rail order. */
const triggers = () => {
  const found = [...rail().querySelectorAll<HTMLButtonElement>('button[aria-controls*="flyout-"]')];
  expect(found.length).toBeGreaterThanOrEqual(2);
  return found;
};
const panelOf = (trigger: Element) => document.getElementById(trigger.getAttribute('aria-controls')!);
const openPanels = () => [...document.querySelectorAll('div[id^="nav-flyout-"], div[id^="atelier-flyout-"]')];
const backdrop = () => document.querySelector('div.fixed.inset-0.z-40');
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

const originalMatchMedia = window.matchMedia;
/** The page beside the menu: outside the React tree, as the main column is to the rail. */
let page: HTMLButtonElement;
let pageClicks = 0;
/** Where the simulated mouse is, and the element under it. */
let at: Element | null = null;
let x = 20;
let y = 20;
/** The boundary events a browser sends as the element under the pointer changes. */
function cross(target: Element, pointerType: string) {
  if (at === target) return;
  const init = {pointerType, clientX: x, clientY: y};
  if (at) fireEvent.pointerOut(at, {...init, relatedTarget: target});
  fireEvent.pointerOver(target, {...init, relatedTarget: at ?? document.body});
  at = target;
}
/** The pointer moves onto (or within) `target`. */
function point(target: Element, pointerType = 'mouse') {
  x += 3;
  y += 2;
  cross(target, pointerType);
  fireEvent.pointerMove(target, {pointerType, clientX: x, clientY: y});
}
/** The rows moved under a pointer that did not move: boundary events only, at the same coordinates. */
const slideUnder = (target: Element) => cross(target, 'mouse');
/** A real mouse click: pointerdown, then a click with detail 1. */
function mouseClick(target: Element) {
  point(target);
  fireEvent.pointerDown(target, {pointerType: 'mouse', clientX: x, clientY: y});
  fireEvent.click(target, {detail: 1, clientX: x, clientY: y});
}
/** A finger tap: no hover first, pointerdown with pointerType touch, a click with detail 1. */
function tap(target: Element) {
  fireEvent.pointerDown(target, {pointerType: 'touch'});
  fireEvent.click(target, {detail: 1});
}
/** Enter or Space on a focused button: the browser's click carries detail 0. */
const keyActivate = (target: Element) => fireEvent.click(target, {detail: 0});

beforeEach(() => {
  vi.useFakeTimers();
  route.path = '/';
  route.search = '';
  at = null;
  page = document.createElement('button');
  page.textContent = 'A control on the page';
  pageClicks = 0;
  page.addEventListener('click', () => { pageClicks += 1; });
  document.body.appendChild(page);
});
afterEach(() => {
  cleanup();
  page.remove();
  document.documentElement.removeAttribute('data-ui-theme');
  if (originalMatchMedia) window.matchMedia = originalMatchMedia;
  else Reflect.deleteProperty(window, 'matchMedia');
  vi.useRealTimers();
});

it('uses the plan timings: about 200 ms to open and about 500 ms to close', () => {
  expect(NAV_HOVER_OPEN_MS).toBe(200);
  expect(NAV_HOVER_CLOSE_MS).toBe(500);
});

describe.each(['classic', 'atelier'] as const)('%s rail', (theme) => {
  it('opens a module after the mouse rests on it about 200 ms; a shorter pass opens nothing', () => {
    mount(theme);
    const [a, b] = triggers();
    point(a);
    advance(100);
    point(page);
    advance(1000);
    expect(openPanels()).toHaveLength(0);

    point(b);
    advance(199);
    expect(panelOf(b)).toBeNull();
    expect(b).toHaveAttribute('aria-expanded', 'false');
    advance(1);
    const panel = panelOf(b)!;
    expect(panel).not.toBeNull();
    expect(b).toHaveAttribute('aria-expanded', 'true');
    expect(b.getAttribute('aria-controls')).toBe(panel.id);
    expect(openPanels()).toEqual([panel]);
  });

  it('a quick pass over another module does not switch the panel; resting on it does', () => {
    mount(theme);
    const [a, b] = triggers();
    point(a);
    advance(200);
    point(b);
    advance(100);
    point(within(panelOf(a)!).getAllByRole('link')[0]);
    advance(1000);
    expect(openPanels()).toEqual([panelOf(a)]);
    expect(b).toHaveAttribute('aria-expanded', 'false');

    point(b);
    advance(200);
    expect(openPanels()).toEqual([panelOf(b)]);
    expect(a).toHaveAttribute('aria-expanded', 'false');
    expect(b).toHaveAttribute('aria-expanded', 'true');
  });

  it('stays open across the trigger, the gap, the panel and its pages, then closes 500 ms after the mouse leaves', () => {
    mount(theme);
    const [a] = triggers();
    point(a);
    advance(200);
    const panel = panelOf(a)!;
    // The gap between the rail and the panel is page: crossing it takes far less than the close delay.
    point(page);
    advance(150);
    const links = within(panel).getAllByRole('link');
    point(links[0]);
    advance(2000);
    point(links[links.length - 1]);
    advance(2000);
    point(rail());
    advance(2000);
    expect(panelOf(a)).toBe(panel);

    point(page);
    advance(499);
    expect(panelOf(a)).toBe(panel);
    advance(1);
    expect(openPanels()).toHaveLength(0);
    expect(a).toHaveAttribute('aria-expanded', 'false');
  });

  it('a mouse click opens without a backdrop or a focus move, never toggles closed, and closes on leaving too', () => {
    mount(theme);
    const [a] = triggers();
    const before = document.activeElement;
    mouseClick(a);
    const panel = panelOf(a)!;
    expect(panel).not.toBeNull();
    expect(a).toHaveAttribute('aria-expanded', 'true');
    expect(backdrop()).toBeNull();
    expect(document.activeElement).toBe(before);
    mouseClick(a);
    mouseClick(a);
    expect(panelOf(a)).toBe(panel);

    point(page);
    advance(499);
    expect(panelOf(a)).toBe(panel);
    advance(1);
    expect(openPanels()).toHaveLength(0);
  });

  it('a click on a panel the mouse opened keeps it open', () => {
    mount(theme);
    const [a] = triggers();
    point(a);
    advance(200);
    const panel = panelOf(a)!;
    mouseClick(a);
    advance(1000);
    expect(panelOf(a)).toBe(panel);
    expect(a).toHaveAttribute('aria-expanded', 'true');
  });

  it('after a mouse open, the first click on the page reaches its target and closes the panel', () => {
    mount(theme);
    const [a] = triggers();
    point(a);
    advance(200);
    expect(panelOf(a)).not.toBeNull();
    expect(backdrop()).toBeNull();
    point(page);
    // Not cancelled (fireEvent returns false when a listener calls preventDefault) and the click lands.
    expect(fireEvent.pointerDown(page, {pointerType: 'mouse', clientX: x, clientY: y})).toBe(true);
    expect(openPanels()).toHaveLength(0);
    expect(fireEvent.click(page, {detail: 1})).toBe(true);
    expect(pageClicks).toBe(1);
  });

  it('Escape closes a mouse-opened panel at once and leaves focus where the person was typing', () => {
    mount(theme);
    const [a] = triggers();
    point(a);
    advance(200);
    page.focus();
    fireEvent.keyDown(document, {key: 'Escape'});
    expect(openPanels()).toHaveLength(0);
    expect(page).toHaveFocus();
  });

  it('picking a page closes a mouse-opened panel at once', () => {
    mount(theme);
    const [a] = triggers();
    point(a);
    advance(200);
    const link = within(panelOf(a)!).getAllByRole('link')[0];
    // jsdom cannot navigate; the click's own handlers still run.
    const noNavigation = (event: Event) => event.preventDefault();
    document.addEventListener('click', noNavigation);
    point(link);
    fireEvent.pointerDown(link, {pointerType: 'mouse'});
    fireEvent.click(link, {detail: 1});
    document.removeEventListener('click', noNavigation);
    expect(openPanels()).toHaveLength(0);
  });

  it('the keyboard keeps today: Enter toggles, focus moves to the first page, the backdrop stays, leaving does not close', () => {
    mount(theme);
    const [a] = triggers();
    keyActivate(a);
    const panel = panelOf(a)!;
    expect(panel).not.toBeNull();
    expect(a).toHaveAttribute('aria-expanded', 'true');
    expect(backdrop()).not.toBeNull();
    expect(document.activeElement?.tagName).toBe('A');
    expect(panel.contains(document.activeElement)).toBe(true);
    point(page);
    advance(2000);
    expect(panelOf(a)).toBe(panel);
    keyActivate(a);
    expect(openPanels()).toHaveLength(0);
    expect(a).toHaveAttribute('aria-expanded', 'false');
  });

  it('touch and pen never open on hover; a tap keeps the toggle, backdrop and focus', () => {
    mount(theme);
    const [a] = triggers();
    point(a, 'touch');
    advance(1000);
    point(page, 'touch');
    point(a, 'pen');
    advance(1000);
    expect(openPanels()).toHaveLength(0);

    tap(a);
    const panel = panelOf(a)!;
    expect(panel).not.toBeNull();
    expect(backdrop()).not.toBeNull();
    expect(panel.contains(document.activeElement)).toBe(true);
    tap(a);
    expect(openPanels()).toHaveLength(0);
  });

  it('below 640px nothing changes: hover opens nothing and a click still toggles with the backdrop', () => {
    window.matchMedia = ((query: string) => ({
      matches: query === NAV_HOVER_NARROW_QUERY, media: query, onchange: null,
      addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    expect(NAV_HOVER_NARROW_QUERY).toBe('(max-width: 639.98px)');
    mount(theme, true);
    const [a] = triggers();
    point(a);
    advance(1000);
    expect(openPanels()).toHaveLength(0);
    expect(rail().className).not.toMatch(/(^|\s)absolute(\s|$)/);
    expect(document.getElementById('atelier-mobile-navigation')?.className ?? '').not.toMatch(/atelier-peek/);

    mouseClick(a);
    expect(panelOf(a)).not.toBeNull();
    expect(backdrop()).not.toBeNull();
    mouseClick(a);
    expect(openPanels()).toHaveLength(0);
  });

  it('a route change drops a pending hover and closes an open panel, with no timer left behind', () => {
    const view = mount(theme);
    const idle = vi.getTimerCount();
    let [a] = triggers();
    point(a);
    expect(vi.getTimerCount()).toBe(idle + 1);
    route.path = '/leave';
    view.rerenderSame();
    expect(vi.getTimerCount()).toBeLessThanOrEqual(idle);
    advance(1000);
    expect(openPanels()).toHaveLength(0);

    [a] = triggers();
    at = null;
    point(a);
    advance(200);
    expect(openPanels()).toHaveLength(1);
    route.path = '/';
    view.rerenderSame();
    expect(openPanels()).toHaveLength(0);
    advance(1000);
    expect(openPanels()).toHaveLength(0);
  });

  it('unmounting clears a pending open', () => {
    const view = mount(theme);
    const idle = vi.getTimerCount();
    point(triggers()[0]);
    expect(vi.getTimerCount()).toBe(idle + 1);
    view.unmount();
    expect(vi.getTimerCount()).toBeLessThanOrEqual(idle);
  });
});

describe('a collapsed rail peeks over the page and keeps the remembered setting', () => {
  it('Classic: widens as an overlay in the collapsed footprint, writes no cookie, narrows 500 ms after the mouse leaves', () => {
    mount('classic', true);
    const cookie = document.cookie;
    const aside = rail();
    const footprint = aside.parentElement!;
    const collapseButton = () => aside.querySelector<HTMLButtonElement>('button[aria-label="Expand"], button[aria-label="Collapse"]')!;
    expect(aside.className).toContain('w-[66px]');
    expect(aside.className).not.toMatch(/(^|\s)absolute(\s|$)/);

    point(aside);
    advance(199);
    expect(aside.className).toContain('w-[66px]');
    advance(1);
    // Widened over the page: out of flow, lifted, no width animation for reduced motion. The wrapper keeps the
    // collapsed rail's width, so the page beside it does not move.
    expect(aside.className).toContain('w-[232px]');
    expect(aside.className).toMatch(/(^|\s)absolute(\s|$)/);
    expect(aside.className).toContain('motion-reduce:transition-none');
    expect(footprint.className).toContain('w-[66px]');
    // The control still shows and flips the remembered setting, which is still "collapsed".
    expect(collapseButton()).toHaveAttribute('aria-label', messages.nav.expand);
    expect(document.cookie).toBe(cookie);

    point(page);
    advance(499);
    expect(aside.className).toContain('w-[232px]');
    advance(1);
    // Narrowing back, still an overlay until it is the collapsed width again.
    expect(aside.className).toContain('w-[66px]');
    expect(aside.className).toMatch(/(^|\s)absolute(\s|$)/);
    advance(250);
    expect(aside.className).toContain('w-[66px]');
    expect(aside.className).not.toMatch(/(^|\s)absolute(\s|$)/);
    expect(footprint.className).not.toContain('w-[66px]');
    expect(document.cookie).toBe(cookie);
    expect(document.cookie).not.toContain('rail_collapsed');
  });

  it('Classic: the module the rows slide under a still pointer opens only once the pointer moves on it', () => {
    mount('classic', true);
    const [first] = triggers();
    point(first);
    advance(200);
    // The rail widened; its first module trigger now sits under the pointer without the pointer moving.
    const [b] = triggers();
    slideUnder(b);
    advance(1000);
    expect(openPanels()).toHaveLength(0);
    point(b);
    advance(200);
    const panel = panelOf(b)!;
    expect(panel).not.toBeNull();
    // Beside the widened rail, not under it.
    expect(panel.className).toContain('sm:left-[calc(232px+0.75rem)]');
    expect(panel.className).not.toContain('sm:left-[calc(100%+0.75rem)]');

    point(page);
    advance(500);
    expect(openPanels()).toHaveLength(0);
    expect(rail().className).toContain('w-[66px]');
  });

  it('Atelier: the shell keeps the collapsed footprint while the rail peeks, and the setting is untouched', () => {
    mount('atelier', true);
    const cookie = document.cookie;
    const shell = document.getElementById('atelier-mobile-navigation')!;
    const collapse = () => rail().querySelector<HTMLButtonElement>('[data-atelier-collapse]')!;
    expect(shell.classList.contains('atelier-collapsed')).toBe(true);

    point(rail());
    advance(200);
    expect(shell.classList.contains('atelier-peek')).toBe(true);
    expect(shell.classList.contains('atelier-collapsed')).toBe(false);
    expect(collapse()).toHaveAttribute('aria-label', messages.nav.expand);
    expect(collapse()).toHaveAttribute('aria-pressed', 'true');
    expect(document.cookie).toBe(cookie);

    point(page);
    advance(500);
    expect(shell.classList.contains('atelier-peek')).toBe(false);
    expect(shell.classList.contains('atelier-peek-settling')).toBe(true);
    expect(shell.classList.contains('atelier-collapsed')).toBe(true);
    advance(250);
    expect(shell.classList.contains('atelier-peek-settling')).toBe(false);
    expect(shell.classList.contains('atelier-collapsed')).toBe(true);
    expect(document.cookie).toBe(cookie);
  });

  it('Atelier: the peek styles keep the 4rem footprint, put the rail over the page and respect reduced motion', () => {
    // jsdom's import.meta.url is not a file URL; the DOM tests read sources from the checkout root.
    const css = readFileSync(join(process.cwd(), 'app/atelier.css'), 'utf8');
    const start = css.indexOf('Board 7c0525d3');
    expect(start).toBeGreaterThan(0);
    const block = css.slice(start, css.indexOf('@media (max-width: 639px)', start));
    expect(block.length).toBeGreaterThan(400);
    expect(block).toContain('@media (min-width: 640px)');
    expect(block).toMatch(/:is\(\.atelier-peek, \.atelier-peek-settling\) \{ width: 4rem; \}/);
    expect(block).toMatch(/:is\(\.atelier-peek, \.atelier-peek-settling\) \.atelier-rail \{\s*position: absolute;/);
    expect(block).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*:root\[data-ui-theme='atelier'\] \.atelier-peek \.atelier-rail \{ transition: none; \}/);
  });

  it('clicking Expand during a peek changes the setting; the peek itself never did', () => {
    mount('classic', true);
    const aside = rail();
    point(aside);
    advance(200);
    const expand = aside.querySelector<HTMLButtonElement>(`button[aria-label="${messages.nav.expand}"]`)!;
    mouseClick(expand);
    expect(document.cookie).toContain('rail_collapsed=0');
    expect(aside.className).not.toMatch(/(^|\s)absolute(\s|$)/);
    expect(aside.className).toContain('w-[232px]');
    point(page);
    advance(1000);
    expect(aside.className).toContain('w-[232px]');
    // Restore the remembered setting for the rest of the file.
    document.cookie = 'rail_collapsed=; path=/; max-age=0';
  });
});

describe('Monolith is unchanged', () => {
  it('lists pages inline, opens nothing on hover, and never peeks', () => {
    mount('monolith', true);
    const modules = [...rail().querySelectorAll<HTMLButtonElement>('button[aria-controls^="rail-kids-"]')];
    expect(modules.length).toBeGreaterThan(0);
    const states = modules.map((button) => button.getAttribute('aria-expanded'));
    point(rail());
    for (const button of modules) point(button);
    advance(2000);
    expect(modules.map((button) => button.getAttribute('aria-expanded'))).toEqual(states);
    expect(openPanels()).toHaveLength(0);
    expect(rail().className).not.toMatch(/(^|\s)absolute(\s|$)/);
    point(page);
    advance(2000);
    expect(modules.map((button) => button.getAttribute('aria-expanded'))).toEqual(states);
  });
});
