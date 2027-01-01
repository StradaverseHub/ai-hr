/**
 * Board a708233b, 54667f1a: what is left of the company settings of leave. Against the database, with the real pages:
 *   · the two addresses that used to hold them open their new page without one read (their registered read budget);
 *   · no step of a leave type reads or offers a company: the half-day shift tick is the leave type's own, for every company.
 * Where the addresses lead, and that nothing else leads to them: test/company-rules-removed-a708233b.test.ts. What the tick does:
 * test/half-shift-full-deduction-c3d7050f.test.ts. Module mocks as in test/half-shift-setting-c3d7050f.test.ts. Fictional names.
 */
import { isValidElement } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` });
  }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import * as schema from '../db/schema';
import CompanyRulesPage from '../app/admin/leave-config/company-rules/page';
import SpecialSettingPage from '../app/admin/leave-config/special-setting/page';
import LeaveConfigTypesPage from '../app/admin/leave-config/types/page';
import { LeaveTypeScreen } from '../app/admin/leave-config/types/leave-type-screen';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { observeStatements } from './helpers/statement-observer';

let b: Base;
/** What the page hands the leave type's steps (10581fd1: one screen, which draws all of them from it). */
function mounted(node: unknown): Record<string, unknown> | null {
  if (Array.isArray(node)) { for (const child of node) { const found = mounted(child); if (found) return found; } return null; }
  if (!isValidElement(node)) return null;
  const props = node.props as Record<string, unknown>;
  return node.type === LeaveTypeScreen ? (props.settings as { props: Record<string, unknown> }).props : mounted(props.children);
}

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional North Sdn Bhd', leaveHalfDayFullDeduction: true });
});

describe('a708233b · the two old addresses', () => {
  it.each([
    ['Company Rules', CompanyRulesPage, '/admin/leave-config/settings'],
    ['Special Setting', SpecialSettingPage, '/admin/leave-config/types'],
  ] as const)('%s is sent on without one read: the page it opens checks who asks', async (_name, page, to) => {
    state.session = undefined;
    const sentOn = await observeStatements(() => page({ searchParams: Promise.resolve({}) }).then(() => 'drawn', (error: unknown) => String(error)));
    expect(sentOn.result).toBe(`Error: NEXT_REDIRECT ${to}`);
    expect([sentOn.transactions, sentOn.statements.length]).toEqual([0, 0]);
  });
});

describe('54667f1a · no step of a leave type asks about a company', () => {
  it.each([undefined, 'policy', 'application'])('view %s', async (view) => {
    state.session = adminCtx(b);
    const opened = await observeStatements(() => LeaveConfigTypesPage({ searchParams: Promise.resolve({ leaveType: b.annualLeaveTypeId, ...(view ? { view } : {}) }) }));
    const tabs = mounted(opened.result);
    expect(tabs, 'the leave type is drawn').not.toBeNull();
    expect(Object.keys(tabs!).filter((key) => /compan/i.test(key))).toEqual([]);
    expect(opened.statements.length).toBeGreaterThan(1);
    expect(opened.statements.filter((s) => /leave_half_day_full_deduction/.test(s.sql))).toEqual([]);
  });
});
