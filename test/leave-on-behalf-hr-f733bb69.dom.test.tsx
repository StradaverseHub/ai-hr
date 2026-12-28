/**
 * Board f733bb69 — Leave › Request on Behalf and Approve on Behalf move from the Mine heading to the HR heading.
 *
 * Placement only (lib/navigation-workspaces.ts:1 "this file grants nothing"): the same two rows, the same addresses
 * (bookmarks keep working), the same people see them (adminOnly) and each screen still checks its own permission.
 * 60c7dca0 always meant them to sit under Leave › HR; the placement rule sent every /leave address to Mine unless it
 * was listed in the Leave HR set, and these two never were.
 *
 *  §1 placement: both addresses (with and without a query string) are Leave › HR; the employee's own Leave pages stay
 *     Mine; the Attendance on-behalf pair stays Attendance › HR.
 *  §2 the rendered classic sidebar for an HR administrator: under Leave, HR lists Leave Adjustments … Leave Management,
 *     then Request on Behalf, Approve on Behalf; Mine has neither; each row appears once.
 *  §3 an employee and a non-admin superior: no Leave on-behalf rows; the superior keeps Attendance › HR's pair.
 *  §4 route ownership: on /leave/on-behalf/approve?approver=… the Approve on Behalf row is the current page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { enWithAiCentre as messages } from './helpers/ai-centre-messages';
const route = vi.hoisted(() => ({ path: '/', search: '' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.path, useSearchParams: () => new URLSearchParams(route.search), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), redirect: vi.fn() }));
vi.mock('../lib/session', () => ({ getSession: vi.fn() }));
vi.mock('../core/entitlements', () => ({ isModuleEnabled: vi.fn() }));
vi.mock('../components/user-menu', () => ({ UserMenu: () => null }));
import { Sidebar } from '../components/sidebar';
import { navigationPlacement } from '../lib/navigation-workspaces';
import type { ShellNavigationFacts } from '../lib/navigation/shell-resolver';

afterEach(() => { route.path = '/'; route.search = ''; cleanup(); });

const REQUEST = '/leave/on-behalf/request';
const APPROVE = '/leave/on-behalf/approve';
const ATT_REQUEST = '/attendance/on-behalf/request';
const ATT_APPROVE = '/attendance/on-behalf/approve';

describe('§1 placement', () => {
  it.each([REQUEST, APPROVE, `${REQUEST}?employee=8b1f1a52-0000-4000-8000-000000000001`, `${APPROVE}?approver=8b1f1a52-0000-4000-8000-000000000002`])(
    '%s is Leave › HR', (href) => {
      expect(navigationPlacement(href)).toEqual({ area: 'ops', module: 'leave', section: 'hr' });
    });

  it.each(['/leave', '/leave/history', '/leave/credit', '/leave/credit-details', '/leave/details', '/leave/calendar'])('%s stays Leave › Mine', (href) => {
    expect(navigationPlacement(href)).toEqual({ area: 'ops', module: 'leave', section: 'mine' });
  });

  it.each([ATT_REQUEST, ATT_APPROVE])('%s stays Attendance › HR', (href) => {
    expect(navigationPlacement(href)).toMatchObject({ module: 'attendance', section: 'hr' });
  });
});

const VIEWERS = {
  hrAdmin: { isAdmin: true, canApprove: true, enabledModules: null },
  employee: { isAdmin: false, enabledModules: null },
  superior: { isAdmin: false, canApprove: true, enabledModules: null },
} satisfies Record<string, ShellNavigationFacts>;

type Row = { caption: string; label: string; href: string; current: boolean };

/** Opens one module's fly-out in the classic rail and reads each link with the section caption above it. */
function readModule(viewer: keyof typeof VIEWERS, module: string): Row[] | null {
  render(<NextIntlClientProvider locale="en" messages={messages}><Sidebar {...VIEWERS[viewer]} defaultCollapsed={false} /></NextIntlClientProvider>);
  const aside = document.querySelector('aside')!;
  const trigger = [...aside.querySelectorAll<HTMLButtonElement>('button[aria-controls^="nav-flyout-"]')].find((b) => b.textContent!.trim() === module);
  if (!trigger) return null;
  fireEvent.click(trigger);
  const nav = screen.getByRole('navigation', { name: module });
  return [...nav.querySelectorAll('a[href]')].map((link) => {
    let caption = '';
    for (let node = link.previousElementSibling; node; node = node.previousElementSibling) {
      if (node.tagName === 'P' || node.tagName === 'H3') { caption = node.textContent!.trim(); break; }
    }
    return { caption, label: link.textContent!.trim(), href: link.getAttribute('href')!, current: link.getAttribute('aria-current') === 'page' };
  });
}
const hrefsUnder = (rows: Row[], caption: string) => rows.filter((r) => r.caption === caption).map((r) => r.href);

describe('§2 HR administrator', () => {
  it('Leave › HR lists the operations, then Request on Behalf and Approve on Behalf; Mine has neither', () => {
    const rows = readModule('hrAdmin', 'Leave')!;
    expect(rows.length, 'the Leave fly-out rendered rows').toBeGreaterThan(4);
    const hr = hrefsUnder(rows, 'HR');
    expect(hr).toEqual([
      '/admin/leave-config/adjustments',
      '/admin/leave-config/leave-credit',
      '/leave/employee-balances',
      '/admin/leave-config/leave-management',
      '/leave/application-status',
      REQUEST,
      APPROVE,
    ]);
    expect(rows.filter((r) => r.href === REQUEST || r.href === APPROVE).map((r) => r.label)).toEqual(['Request on Behalf', 'Approve on Behalf']);
    const mine = hrefsUnder(rows, 'Mine');
    expect(mine.length, 'Mine still lists the administrator’s own leave pages').toBeGreaterThan(0);
    expect(mine.every((h) => h.startsWith('/leave') && h !== REQUEST && h !== APPROVE)).toBe(true);
    for (const href of [REQUEST, APPROVE]) expect(rows.filter((r) => r.href === href), `${href} once`).toHaveLength(1);
  });
});

describe('§3 employee and non-admin superior', () => {
  it.each(['employee', 'superior'] as const)('%s sees no Leave on-behalf row', (viewer) => {
    const rows = readModule(viewer, 'Leave')!;
    expect(rows.length, 'the Leave fly-out rendered rows').toBeGreaterThan(0);
    expect(rows.some((r) => r.href === REQUEST || r.href === APPROVE)).toBe(false);
  });

  it('the superior keeps Attendance › HR Request On Behalf and Approve On Behalf', () => {
    const rows = readModule('superior', 'Attendance')!;
    const hr = hrefsUnder(rows, 'HR');
    expect(hr).toEqual(expect.arrayContaining([ATT_REQUEST, ATT_APPROVE]));
    expect(rows.filter((r) => r.href === ATT_REQUEST || r.href === ATT_APPROVE)).toHaveLength(2);
  });
});

describe('§4 route ownership', () => {
  it('on Approve on Behalf with an approver query, that row is the current page, under HR', () => {
    route.path = APPROVE;
    route.search = 'approver=8b1f1a52-0000-4000-8000-000000000002';
    const rows = readModule('hrAdmin', 'Leave')!;
    const current = rows.filter((r) => r.current);
    expect(current.map((r) => [r.caption, r.href])).toEqual([['HR', APPROVE]]);
  });
});
