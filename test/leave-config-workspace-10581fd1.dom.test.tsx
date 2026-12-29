/**
 * Board 10581fd1 — THE LEFT MENU ON LEAVE CONFIGURATION. Its pages (the list of leave types and every step of a leave type)
 * open with the menu as icons, and remember what is chosen there on their own: a choice made there changes no other page, and
 * a choice made on another page does not change Leave Configuration. The rest of the item is in
 * test/leave-config-workspace-10581fd1.browser.test.tsx (the frame holds still, in a real engine) and
 * test/leave-config-workspace-10581fd1-rendered.test.ts (the real pages).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { enWithAiCentre as messages } from './helpers/ai-centre-messages';

const at = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => at.path, useSearchParams: () => new URLSearchParams(), redirect: vi.fn() }));
vi.mock('../lib/session', () => ({ getSession: vi.fn() }));
vi.mock('../core/entitlements', () => ({ isModuleEnabled: vi.fn() }));
import { Sidebar } from '../components/sidebar';
import { LEAVE_CONFIGURATION_RAIL_COOKIE } from '../lib/leave-configuration-tabs';

const LEAVE_CONFIGURATION = ['/admin/leave-config/types', '/admin/leave-config/policy', '/admin/leave-config/entitlement-tables'];
const OTHERS = ['/', '/payroll', '/admin/leave-config/adjustments', '/admin/leave-config/settings'];
const COOKIES = ['rail_collapsed', LEAVE_CONFIGURATION_RAIL_COOKIE];
const cookie = (name: string) => document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;
/** What the layout hands the menu, from the cookies a browser would send (app/layout.tsx). */
const fromCookies = () => ({
  defaultCollapsed: cookie('rail_collapsed') === '1',
  defaultLeaveConfigurationCollapsed: cookie(LEAVE_CONFIGURATION_RAIL_COOKIE) !== '0',
});
const menu = () => (
  <NextIntlClientProvider locale="en" messages={messages}>
    <Sidebar isAdmin canApprove={false} enabledModules={null} {...fromCookies()} />
  </NextIntlClientProvider>
);
const wide = () => screen.queryByRole('button', { name: messages.nav.collapse }) !== null;
const press = () => fireEvent.click(screen.getByRole('button', { name: wide() ? messages.nav.collapse : messages.nav.expand }));

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  for (const name of COOKIES) document.cookie = `${name}=; path=/; max-age=0`;
});

describe.each(['classic', 'atelier'])('%s: the menu remembers Leave Configuration by itself', (theme) => {
  /** One session: the menu stays mounted from page to page, as the layout does. */
  function session() {
    document.documentElement.setAttribute('data-ui-theme', theme);
    at.path = '/';
    const view = render(menu());
    return (path: string) => {
      at.path = path;
      view.rerender(menu());
      return wide();
    };
  }

  it('is icons only on every Leave Configuration page and wide on the others, when nothing was chosen', () => {
    const go = session();
    for (const path of LEAVE_CONFIGURATION) expect(go(path), path).toBe(false);
    for (const path of OTHERS) expect(go(path), path).toBe(true);
    expect([cookie('rail_collapsed'), cookie(LEAVE_CONFIGURATION_RAIL_COOKIE)], 'opening a page chooses nothing').toEqual([null, null]);
  });

  it('widened on Leave Configuration, it is wide on each of its pages and as before on the others; and back', () => {
    const go = session();
    go(LEAVE_CONFIGURATION[0]!);
    press();
    expect([cookie('rail_collapsed'), cookie(LEAVE_CONFIGURATION_RAIL_COOKIE)]).toEqual([null, '0']);
    for (const path of [...LEAVE_CONFIGURATION, ...OTHERS]) expect(go(path), path).toBe(true);
    go(LEAVE_CONFIGURATION[1]!);
    press();
    expect([cookie('rail_collapsed'), cookie(LEAVE_CONFIGURATION_RAIL_COOKIE)]).toEqual([null, '1']);
    for (const path of LEAVE_CONFIGURATION) expect(go(path), path).toBe(false);
    for (const path of OTHERS) expect(go(path), path).toBe(true);
  });

  it('closed on another page, it is closed on every other page and unchanged on Leave Configuration', () => {
    const go = session();
    go(LEAVE_CONFIGURATION[2]!);
    press();
    go('/payroll');
    press();
    expect([cookie('rail_collapsed'), cookie(LEAVE_CONFIGURATION_RAIL_COOKIE)]).toEqual(['1', '0']);
    for (const path of OTHERS) expect(go(path), path).toBe(false);
    for (const path of LEAVE_CONFIGURATION) expect(go(path), path).toBe(true);
  });

  it('a new visit draws both from what was remembered', () => {
    const go = session();
    go('/payroll');
    press();
    go(LEAVE_CONFIGURATION[0]!);
    press();
    cleanup();
    const again = session();
    for (const path of OTHERS) expect(again(path), path).toBe(false);
    for (const path of LEAVE_CONFIGURATION) expect(again(path), path).toBe(true);
  });
});

it('Monolith keeps its menu open everywhere and offers no choice', () => {
  document.documentElement.setAttribute('data-ui-theme', 'monolith');
  for (const path of [LEAVE_CONFIGURATION[0]!, '/payroll']) {
    at.path = path;
    const view = render(menu());
    expect(screen.queryByRole('button', { name: messages.nav.expand }), path).toBeNull();
    expect(screen.queryByRole('button', { name: messages.nav.collapse }), path).toBeNull();
    expect(document.querySelector('aside')!.textContent, path).toContain('SYSTEM 01');
    view.unmount();
  }
});
