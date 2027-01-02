/**
 * 5ca446db (r269) gave Leave > HR a row "Employee Leave Inquiry" for two screens, Employee Balances and Employee Leave Record.
 * 0c66303a removed the row and both screens. What r269 promised the rest of the menu is kept here:
 *
 *   - the rows of Leave > HR, in the order the reporter reads them, now without that row;
 *   - the calendar row stays open to every employee;
 *   - on every leave address EXACTLY ONE row of the sidebar lights, over the rows every pack contributes, through the real predicates
 *     of components/nav-flyout.ts. Two rows lighting at once is the failure a menu change causes most easily;
 *   - the Entitlements page, rendered with a real database, has no link in its corner to the inquiry screens.
 *
 * That nothing else leads to the removed screens, and where their addresses forward to, is test/leave-inquiry-removed-0c66303a.test.ts
 * and test/leave-inquiry-forward-0c66303a-db.test.ts.
 *
 * ⚠️ FILE-LEVEL MOCKS: requireAdmin()/scopedAdmin() are fakes returning the module-level ADMIN; getTranslations/getLocale are a REAL
 * translator over messages/en.json (a missing or malformed message throws) so the assertions read SENTENCES, not key names;
 * next/headers gives an empty cookie jar. react-dom/server cannot render an async component, so `settle()` awaits every one first.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SessionContext } from '../db/client';
import { adminCtx, closeAll, migrateTestDb, resetDb, seedBase, type Base } from './harness';

let ADMIN: SessionContext;
let SCOPE_IDS: string[] = [];
vi.mock('../lib/authz', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/authz')>()),
  requireAdmin: async () => ADMIN,
}));
vi.mock('../lib/scope', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/scope')>()),
  scopedAdmin: async () => ({ s: ADMIN, scopeIds: SCOPE_IDS }),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  // The page mounts client components that read the router and the address while they render.
  useRouter: () => ({ push: () => {}, refresh: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  // 10581fd1 — the leave type's one screen remembers the address it is on, for the question of the browser's Back.
  usePathname: () => '/admin/leave-config/types',
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator: make } = await import('next-intl');
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const messages = JSON.parse(readFileSync(fileURLToPath(new URL('../messages/en.json', import.meta.url)), 'utf8'));
  return {
    getLocale: async () => 'en',
    getTranslations: async (ns: string | { namespace?: string }) =>
      make({
        locale: 'en',
        messages,
        namespace: (typeof ns === 'string' ? ns : ns?.namespace) as never,
        // ⚠️ LOAD-BEARING: next-intl swallows a missing or malformed message and hands back the key.
        onError: (e) => {
          throw e;
        },
      }),
  };
});
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));

import { cloneElement, createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import EntitlementsPage from '../app/admin/leave-config/types/page';
import { isNavRowActive, isParentActive } from '../components/nav-flyout';
import { SCREENS } from '../lib/permissions';
import { leavePack } from '../packs/leave';
import '../packs/register-all';
import { listPacks, type NavChildDescriptor } from '../packs/registry';

const root = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
const CATALOGUES = Object.fromEntries(LOCALES.map((l) => [l, JSON.parse(read(`messages/${l}.json`))])) as Record<
  (typeof LOCALES)[number],
  { nav: Record<string, string>; admin: Record<string, Record<string, unknown>>; leave: Record<string, Record<string, string>> }
>;
/** Strip <script> before counting — a key in the RSC payload is not a screen (CLAUDE.md §8). */
const visible = (html: string) => html.replace(/<script[\s\S]*?<\/script>/g, '');

const ENTITLEMENTS_PAGE = 'app/admin/leave-config/types/page.tsx';
const BALANCES_HREF = '/leave/employee-balances';
const MANAGEMENT_HREF = '/admin/leave-config/leave-management';
const APPLICATIONS_HREF = '/leave/application-status';
const TRACKER_HREF = '/leave/tracker';

const NODE = leavePack.navNodes!.find((n) => n.group === 'admin')!;

// ────────────────────────────────── SOURCE SHAPE ──────────────────────────────────

describe('5ca446db — the rows of Leave > HR', () => {
  it('in the order the reporter reads them, without Employee Leave Inquiry (0c66303a)', () => {
    expect(NODE.labelKey).toBe('leaveConfig');
    expect(NODE.group).toBe('admin');
    expect(NODE.children.map((c) => c.labelKey)).toEqual([
      // 67ecc50f — Leave Data Import left the HR group for the last Leave > Settings card.
      // 73772a36 (revision 3) — Leave Management; 40efe4ea — Application History directly after it.
      // 60c7dca0 — Request/Approve on Behalf sit after it and before Settings.
      'leaveAdjustments', 'leaveCredit', 'leaveManagement', 'leaveApplicationStatus', 'leaveRequestOnBehalf', 'leaveApproveOnBehalf', 'leaveSettings',
    ]);
  });

  it('the calendar row claims no other address and is not gated', () => {
    const tracker = leavePack.navLinks!.find((l) => l.href === TRACKER_HREF)!;
    expect(tracker.ownedSubpaths ?? []).toEqual([]);
    // A gate here would delete the leave calendar from every plain employee (388e53c2's load-bearing decision).
    expect(tracker.adminOnly).toBeUndefined();
    expect(tracker.managerUp).toBeUndefined();
    expect(SCREENS.find((s) => s.screenKey === 'leaveTracker')!.guard).toBe('scopedSession');
  });

  it('the Entitlements header link stays gone, and the rest of that page is where it was moved to', () => {
    const src = read(ENTITLEMENTS_PAGE);
    const header = src.slice(src.indexOf('<PageHeader'), src.indexOf('<LeaveConfigMap'));
    expect(header, 'the actions slot is gone, not emptied').not.toMatch(/actions=\{/);
    expect(src, 'no link to the inquiry screen anywhere on the page').not.toContain(BALANCES_HREF);
    for (const loc of LOCALES)
      expect(CATALOGUES[loc].admin.leave.employeeBalancesAction, `${loc}: the caption retired with its only reader`).toBeUndefined();
    // a32e894e revision 4 — the page is one leave type's screen (or the list): its header carries the tab row now.
    // 10581fd1 — and its steps are one screen.
    for (const kept of ['<LeaveTypeScreenHeader', '<LeaveTypeScreen\n'])
      expect(src, kept).toContain(kept);
    // 4a310717 — the tables are on the Entitlement Table step, and there only.
    expect(read('app/admin/leave-config/entitlement-tables/page.tsx')).toContain('<EntitlementTablesBlock');
    // r279 (3fbf7a02) — the health listing has its own row and its own address.
    expect(read('app/admin/leave-config/balance-health/page.tsx')).toContain('<LeaveConfigHealthCard');
  });
});

// ────────────────────────────────── HIGHLIGHTING ──────────────────────────────────

/**
 * Every nav row EVERY registered pack contributes — flat rows and fly-out children alike — so "exactly one
 * row lights" is a claim about the rail, not about the leave pack in isolation. (Acknowledged limit, the
 * same one test/sidebar-flyout.test.ts states: the sidebar's hardcoded non-pack rows live in module-private
 * consts inside a `'use client'` component and cannot be imported. None of them addresses /leave/*.)
 */
const ALL_ROWS: { key: string; row: NavChildDescriptor }[] = listPacks('module').flatMap((p) => {
  const pack = p as { id: string; navLinks?: NavChildDescriptor[]; navNodes?: { children: NavChildDescriptor[] }[] };
  return [
    ...(pack.navLinks ?? []).map((row) => ({ key: `${pack.id}:${row.labelKey}`, row })),
    ...(pack.navNodes ?? []).flatMap((n) => n.children.map((row) => ({ key: `${pack.id}:${row.labelKey}`, row }))),
  ];
});

describe('5ca446db — the sidebar lights one row, and the right one', () => {
  it('the row set the predicate runs over is real, and contains the rows this block names', () => {
    // Non-vacuity for the two `it.each` tables below: an empty or leave-only row set would make "exactly
    // one lights" trivially true.
    expect(ALL_ROWS.length).toBeGreaterThan(10);
    // r389 — `leave:leaveCreditHistory` joined the names: the My Leave node's third row, at /leave/credit.
    for (const key of ['leave:leaveManagement', 'leave:leaveApplicationStatus', 'leave:teamLeaveTracker', 'leave:leaveOverview', 'leave:leaveCreditHistory', 'leave:leaveDetails', 'leave:leaveCalendar', 'leave:leaveSettings'])
      expect(ALL_ROWS.map((r) => r.key), key).toContain(key);
  });

  const TRUTH: ReadonlyArray<readonly [string, string]> = [
    // pathname                           the ONE pack row that must light
    // 0c66303a — where the two inquiry screens' work is done now.
    [MANAGEMENT_HREF, 'leave:leaveManagement'],
    [APPLICATIONS_HREF, 'leave:leaveApplicationStatus'],
    // The separately accessible calendar retains its Manage owner; My Leave's two destinations
    // each have exactly one child row in the grouped self-service node.
    [TRACKER_HREF, 'leave:teamLeaveTracker'],
    ['/leave', 'leave:leaveOverview'],
    // r389 (bc3e203d) — Leave Credit History lights alone on its own address. `/leave` is exactHref, so
    // Leave Request does not light here by prefix; and the HR row Leave Config › Leave Credit (another
    // address entirely) does not either.
    ['/leave/credit', 'leave:leaveCreditHistory'],
    // r404 (42e55e2b) — Leave Details lights alone on its own address (exactHref, like its siblings).
    ['/leave/details', 'leave:leaveDetails'],
    // ff39792c — Leave Calendar lights alone on its own address, and does not light Team Leave Tracker.
    ['/leave/calendar', 'leave:leaveCalendar'],
    // …and the row the reporter opened Leave Config on still wins its own screen.
    ['/admin/leave-config/types', 'leave:leaveSettings'],
  ];

  it.each(TRUTH)('on %s exactly one pack nav row lights, and it is %s', (pathname, expected) => {
    const lit = ALL_ROWS.filter(({ row }) => isNavRowActive(pathname, '', row)).map((r) => r.key);
    expect(lit, `on ${pathname}`).toEqual([expected]);
  });

  it('the HR group opens on both, and not on the calendar, which belongs to Manage', () => {
    // `isParentActive` over the node's child paths is what makes the PARENT light and its section open
    // (components/sidebar.tsx activeSectionKey). Driven through the real exported predicate.
    const childPaths = NODE.children.flatMap((c) => [c.href, ...(c.ownedSubpaths ?? [])]);
    for (const p of [MANAGEMENT_HREF, APPLICATIONS_HREF]) expect(isParentActive(p, childPaths), p).toBe(true);
    expect(isParentActive(TRACKER_HREF, childPaths)).toBe(false);
  });
});

// ────────────────────────────────── RENDER ──────────────────────────────────

/** Await every async server component in an element tree so react-dom/server can render it. */
const isAsync = (f: unknown) => typeof f === 'function' && (f as { constructor?: { name?: string } }).constructor?.name === 'AsyncFunction';
async function settle(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(settle));
  if (!isValidElement(node)) return node;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (isAsync(el.type)) return settle(await (el.type as (p: unknown) => Promise<ReactNode>)(el.props));
  if (el.props && el.props.children !== undefined) return cloneElement(el, { children: await settle(el.props.children) });
  return node;
}
function toMarkup(tree: ReactNode): string {
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale: 'en',
      timeZone: 'Asia/Kuala_Lumpur',
      messages: CATALOGUES.en as never,
      children: tree as never,
    }),
  );
}

let b: Base;
beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  ADMIN = adminCtx(b);
  SCOPE_IDS = [b.companyId];
});
afterAll(async () => {
  await closeAll();
});

describe('5ca446db — the Entitlements page renders, for real, with no way out to the inquiry screen', () => {
  // a32e894e revision 4 — UPDATED ON PURPOSE: the address is the list of leave types without a leave type, and a leave type's
  // own screen (headed by its name, with the tabs) with one. The link is on neither.
  it('renders the list of leave types, and carries NO link to /leave/employee-balances', async () => {
    const html = visible(
      toMarkup(await settle(await EntitlementsPage({ searchParams: Promise.resolve({}) }))),
    );
    // The page is really the list, not an error boundary that happens to lack the link.
    expect(html).toContain(`<h1 class="text-xl font-semibold tracking-tight">${CATALOGUES.en.nav.leaveEntitlements}</h1>`);
    expect(html).toContain(`data-testid="leave-type-open-${b.annualLeaveTypeId}"`);
    expect(html, 'the Employee Balances link is still rendered').not.toContain(`href="${BALANCES_HREF}"`);
    expect(html, 'the caption survived somewhere').not.toContain('Employee Balances');
  });

  it("renders a leave type's heading and its four steps, and carries NO link to /leave/employee-balances", async () => {
    const html = visible(
      toMarkup(await settle(await EntitlementsPage({ searchParams: Promise.resolve({ leaveType: b.annualLeaveTypeId }) }))),
    );
    expect(html).toContain('data-testid="leave-type-header"');
    // 9fc1a7ab — the row is Leave Configuration now, with four tabs named as the reporter asked (the old claims read
    // 'Leave types' and 'Entitlement tables').
    // a32e894e Stage 1 — the first tab is renamed Basic Information (was Leave Type); d5444f97 — Payroll Impact, the last, is gone.
    // ef42c78b — four numbered steps; Employee Assignment is part of Entitlement Table.
    // 565e61c4 — and Application Rules after Leave Policy.
    for (const tab of ['Basic Information', 'Leave Policy', 'Application Rules', 'Entitlement Table']) expect(html).toContain(tab);
    expect(html).not.toContain('Payroll Impact');
    // THE ASSERTION THIS FILE EXISTS FOR, on rendered markup rather than on source: the corner link is
    // gone from the screen the reporter photographed.
    expect(html, 'the Employee Balances link is still rendered').not.toContain(`href="${BALANCES_HREF}"`);
    expect(html, 'the caption survived somewhere').not.toContain('Employee Balances');
  });
});
