/**
 * Board ea0042b0: the old address of Run Earned Accrual, asked for by each kind of person, with the real page. An administrator
 * lands on Generate Entitlement; anybody else is sent where every administrator's page sends them. Neither reads the database
 * (its registered read budget: none). Nothing else leads here: test/ea0042b0-run-accrual-removed.test.ts. Module mocks as in
 * test/leave-config-old-addresses-a708233b.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/earned-accrual' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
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

import OldAddress from '../app/admin/leave-config/earned-accrual/page';
import { adminCtx, closeAll, migrateTestDb, resetDb, seedBase, type Base } from './harness';
import { observeStatements } from './helpers/statement-observer';

let b: Base;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
});

const open = () => observeStatements(() => OldAddress().then(() => 'drawn', (error: unknown) => String(error)));

describe('ea0042b0 · /admin/leave-config/earned-accrual', () => {
  it('opens Generate Entitlement for an administrator, without one read', async () => {
    state.session = adminCtx(b);
    const sentOn = await open();
    expect(sentOn.result).toBe('Error: NEXT_REDIRECT /admin/leave-config/generate');
    expect([sentOn.transactions, sentOn.statements.length]).toEqual([0, 0]);
  });

  it.each(['employee', 'manager'] as const)('sends a person whose role is %s to the home page, and says nothing of Generate Entitlement', async (role) => {
    state.session = { ...adminCtx(b), roles: [role] };
    const refused = await open();
    expect(refused.result).toBe('Error: NEXT_REDIRECT /');
    expect([refused.transactions, refused.statements.length]).toEqual([0, 0]);
  });
});
