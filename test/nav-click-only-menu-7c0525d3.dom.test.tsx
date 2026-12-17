/**
 * Board 7c0525d3, plan revision 3 (approved 17 December 2026): "Send Back — revert the function what was build, back
 * to previous original setting." The hover menu of revision 2 is removed, and the left menu works as it did before:
 *
 * - a module's panel opens only on a click; resting the mouse on the module does nothing;
 * - an open panel stays open when the mouse moves away; it closes on Escape, on a click elsewhere (the backdrop) or by
 *   clicking the module again;
 * - a collapsed rail stays collapsed when the mouse points at it.
 *
 * Every expectation below is the original behaviour, stated as a literal; none is derived from the code under test.
 * Fictional viewer facts only.
 */
import {afterEach, describe, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render} from '@testing-library/react';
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

type Theme = 'classic' | 'atelier';
const VIEWER = {
  isAdmin: true, canApprove: true, onboardingAccess: true, onboardingV9Access: true,
  onboardingV9Navigation: {onboarding: true, offboarding: true, administration: true, records: true},
  onboardingMaster: true, offboardingPostingsAccess: true,
  probationAccess: {page: true, configure: true, intake: true, access: true},
  contractStaffAccess: {page: true, configure: true, intake: true, postings: true},
  enabledModules: null,
};

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  route.path = '/';
  route.search = '';
});

function mount(theme: Theme, collapsed = false) {
  if (theme === 'classic') document.documentElement.removeAttribute('data-ui-theme');
  else document.documentElement.setAttribute('data-ui-theme', theme);
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Sidebar {...VIEWER} defaultCollapsed={collapsed}/>
    </NextIntlClientProvider>,
  );
}

const rail = () => document.querySelector<HTMLElement>('aside[data-app-sidebar]')!;
/** Module triggers in rail order: Classic's `nav-flyout-*`, Atelier's `atelier-flyout-*`. */
function moduleTriggers(): HTMLButtonElement[] {
  const found = [...rail().querySelectorAll<HTMLButtonElement>('button[aria-controls*="flyout-"]')];
  expect(found.length).toBeGreaterThanOrEqual(2);
  return found;
}
const panelOf = (trigger: Element) => document.getElementById(trigger.getAttribute('aria-controls')!);
const openPanels = () => [...document.querySelectorAll('div[id^="nav-flyout-"], div[id^="atelier-flyout-"]')];
const mouse = {pointerType: 'mouse', clientX: 24, clientY: 24};
/** The mouse arrives on `el` and rests there (boundary events, then movement). */
function hover(el: Element) {
  fireEvent.pointerOver(el, mouse);
  fireEvent.pointerEnter(el, mouse);
  fireEvent.mouseOver(el);
  fireEvent.mouseEnter(el);
  fireEvent.pointerMove(el, mouse);
  fireEvent.mouseMove(el);
}
/** The mouse leaves `el` for the page. */
function unhover(el: Element) {
  fireEvent.pointerOut(el, {...mouse, relatedTarget: document.body});
  fireEvent.pointerLeave(el, {...mouse, relatedTarget: document.body});
  fireEvent.mouseOut(el, {relatedTarget: document.body});
  fireEvent.mouseLeave(el, {relatedTarget: document.body});
}

describe.each<Theme>(['classic', 'atelier'])('7c0525d3 r3: the %s menu opens on click only', (theme) => {
  it('resting the mouse on a module opens nothing, even after waiting', () => {
    vi.useFakeTimers();
    try {
      mount(theme);
      const [first, second] = moduleTriggers();
      hover(first);
      hover(rail());
      act(() => { vi.advanceTimersByTime(2000); });
      expect(openPanels()).toHaveLength(0);
      expect(first.getAttribute('aria-expanded')).toBe('false');
      hover(second);
      act(() => { vi.advanceTimersByTime(2000); });
      expect(openPanels()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a click opens the panel, moving the mouse away keeps it open, and Escape closes it', () => {
    vi.useFakeTimers();
    try {
      mount(theme);
      const [first] = moduleTriggers();
      fireEvent.click(first, {detail: 1});
      const panel = panelOf(first);
      expect(panel).not.toBeNull();
      expect(first.getAttribute('aria-expanded')).toBe('true');

      hover(panel!);
      unhover(panel!);
      unhover(first);
      unhover(rail());
      act(() => { vi.advanceTimersByTime(2000); });
      expect(panelOf(first)).not.toBeNull();
      expect(first.getAttribute('aria-expanded')).toBe('true');

      fireEvent.keyDown(document, {key: 'Escape'});
      expect(panelOf(first)).toBeNull();
      expect(openPanels()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clicking the open module again closes its panel', () => {
    mount(theme);
    const [first] = moduleTriggers();
    fireEvent.click(first, {detail: 1});
    expect(panelOf(first)).not.toBeNull();
    fireEvent.click(first, {detail: 1});
    expect(panelOf(first)).toBeNull();
  });
});

describe('7c0525d3 r3: a collapsed rail does not widen when the mouse points at it', () => {
  it.each<Theme>(['classic', 'atelier'])('%s', (theme) => {
    vi.useFakeTimers();
    try {
      mount(theme, true);
      const before = rail().outerHTML;
      hover(rail());
      const [first] = moduleTriggers();
      hover(first);
      act(() => { vi.advanceTimersByTime(2000); });
      expect(openPanels()).toHaveLength(0);
      expect(rail().outerHTML).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });
});
