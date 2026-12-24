/**
 * Board b3a88b4c — WHAT THE LEAVE POLICY TAB'S ONE SAVE DOES WITH THE "FOLLOW RL CREDIT" CARD (`saveLeaveTypeTabAction`,
 * app/admin/actions.ts), against a real database.
 *
 *  - the card saves with the others in one call; a card that posts no value touches nothing (never read as an untick);
 *  - a refusal names the card and the table, in words, and nothing on the tab is saved;
 *  - an employee's forged post is sent away before anything is read or written.
 * Mocks copied from test/69d66f90-leave-policy-tab-save.test.ts. All names are invented.
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/policy' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import { saveLeaveTypeTabAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { createEntitlementTemplate } from '../core/entitlement-template';
import { closeAll, migrateTestDb } from './harness';
import { TODAY, buildWorld, stored, type World } from './helpers/follow-rl-credit';
import { observeStatements } from './helpers/statement-observer';

let w: World;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { w = await buildWorld(); state.session = w.ctx; });

const card = (...entries: [string, string][]): LeaveTypeTabCard => ({ kind: 'type', entries: [['id', w.rl], ['name', 'Replacement Leave'], ...entries] });
const box = (...value: string[]) => card(['followRlCredit', '1'], ...value.map((v): [string, string] => ['followRlCreditValue', v]));
const backdating = (days: string) => card(['backdating', '1'], ['backdatingLimitDays', days]);
const save = (...cards: LeaveTypeTabCard[]) => saveLeaveTypeTabAction({ leaveTypeId: w.rl, tab: 'policy', cards });
const row = async () => { const r = await stored(w.rl); return [r.followReplacementCredit, r.backdatingLimitDays]; };

it('is saved with the other cards of the tab, and unticked the same way', async () => {
  expect(await save(box('1'), backdating('7'))).toEqual({ ok: true, saved: 2 });
  expect(await row()).toEqual([true, 7]);
  // Another card on its own leaves the box as it is.
  expect(await save(backdating('5'))).toEqual({ ok: true, saved: 1 });
  expect(await row()).toEqual([true, 5]);
  expect(await save(box('0'))).toEqual({ ok: true, saved: 1 });
  expect(await row()).toEqual([false, 5]);
});

it('a post that says neither ticked nor unticked touches nothing', async () => {
  await save(box('1'));
  for (const forged of [box(), box(''), box('no'), card(['followRlCreditValue', '0'])]) {
    await save(forged);
    expect(await row()).toEqual([true, null]);
  }
});

it('a table that still gives days: the refusal names the card and the table, and nothing on the tab is saved', async () => {
  await createEntitlementTemplate(w.ctx, { leaveTypeId: w.rl, name: 'Fictional RL Table', serviceBands: [{ fromYears: 0, toYears: null, days: 5 }], validFrom: TODAY });
  const result = await save(backdating('7'), box('1'));
  expect(result).toMatchObject({ ok: false, errors: [{ index: 1, code: 'entitlement_table' }] });
  expect(JSON.stringify(result)).toContain('admin.followReplacementCredit.refused.entitlement_table');
  expect(JSON.stringify(result)).toContain('Fictional RL Table');
  expect(await row()).toEqual([false, null]);
});

it('an employee\'s forged post is sent away before the leave type is read or written', async () => {
  state.session = w.self.ada;
  const seen = await observeStatements(() => save(box('1')).then(() => 'answered', (e: Error) => e.message));
  expect(seen.result).toMatch(/^NEXT_REDIRECT /);
  expect(seen.statements.filter((s) => /leave_type|toil_policy/.test(s.sql))).toEqual([]);
  expect(await row()).toEqual([false, null]);
});
