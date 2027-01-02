/**
 * Board 565e61c4 — WITHOUT THE REVIEW & ACTIVATE PAGE, HR SWITCHES A LEAVE TYPE ON AT THE TOP OF ITS PAGE OR ON THE LIST
 * (`archiveLeaveTypeAction`, the one action behind both switches), against a real database:
 *
 *   · each rule the engine cannot act on refuses the switch, in the words of the reader's language, and the leave type
 *     stays inactive; once the rule is put right the same switch goes through;
 *   · the step bar says "Not completed" on the tab where that rule is set, and on no other tab;
 *   · D3: a leave type that gives nobody any days is switched on (the page only warned about it); its Entitlement Table
 *     step stays "Not completed".
 *
 * `eventDaysMissing` cannot be stored (leave_type_event_quota_check), so its words are checked with the others in
 * test/leave-configuration-tabs-9fc1a7ab.test.ts. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createTranslator } from 'next-intl';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown, locale: 'en' as string }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => ({
  getLocale: async () => state.locale,
  getTranslations: async (arg?: string | { namespace?: string }) =>
    createTranslator({ locale: state.locale, messages: untyped(CATALOGUES[state.locale as Locale]), namespace: (typeof arg === 'string' ? arg : arg?.namespace) as never }),
}));
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/cache')>()),
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { createLeaveType } from '../core/admin';
import { leaveTypeScreenIdentity } from '../core/read';
import { archiveLeaveTypeAction } from '../app/admin/actions';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const CATALOGUES = { en, ms, ta, th, vi: vi_, zh } as const;
type Locale = keyof typeof CATALOGUES;
/** The catalogue without its type: the type of every key of six catalogues is more than the compiler follows. */
const untyped = (catalogue: object) => JSON.parse(JSON.stringify(catalogue));
type Columns = Partial<typeof schema.leaveType.$inferInsert>;

let b: Base;
const ctx = (): SessionContext => adminCtx(b);
const set = (id: string, columns: Columns) => owner.db.update(schema.leaveType).set(columns).where(eq(schema.leaveType.id, id));
const inactive = async (id: string) =>
  (await owner.db.select({ at: schema.leaveType.archivedAt }).from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!.at != null;
async function newInactiveType(name: string): Promise<string> {
  const code = `FIC_${randomUUID().slice(0, 8).toUpperCase()}`;
  return (await createLeaveType(ctx(), { counting: 'calendar_days', category: 'operational', code, name, paid: true, active: false })).id;
}
/** What both switches post. */
function switchOn(id: string) {
  const fd = new FormData();
  fd.set('id', id);
  fd.set('archived', 'false');
  return archiveLeaveTypeAction(fd);
}
const steps = async (id: string) => (await leaveTypeScreenIdentity(ctx(), { leaveTypeId: id }))!.completedSteps;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  state.session = ctx();
  state.locale = 'en';
});

/** Each rule, written directly: the forms refuse to save it, as a row could have reached it before they did. */
const REFUSED = [
  {
    check: 'roundingInvalid', tab: 'policy',
    broken: { roundingMethod: 'custom', roundingBands: [{ from: '0.50', to: '0.20', roundTo: 'up' }] },
    fixed: { roundingMethod: 'none', roundingBands: null },
  },
  {
    check: 'entitlementRoundingInvalid', tab: 'policy',
    broken: { entitlementRoundingMethod: 'custom', entitlementRoundingBands: [{ from: '0.50', to: '0.20', roundTo: 'up' }] },
    fixed: { entitlementRoundingMethod: 'up', entitlementRoundingBands: null },
  },
  {
    check: 'earnedMethodNotAnnual', tab: 'policy',
    broken: { accrualMethod: 'earned_monthly' },
    fixed: { accrualMethod: 'grant_on_hire_prorated' },
  },
  {
    check: 'minDaysAboveMaxConsecutive', tab: 'application',
    broken: { minDaysPerApplication: '3.00', maxConsecutiveDays: '2.00', maxConsecutiveUnit: 'calendar_days' },
    fixed: { maxConsecutiveDays: '3.00' },
  },
] as const;

describe('565e61c4 · the Active / Inactive switch refuses what cannot work, with its reason', () => {
  it.each(REFUSED)('$check: refused in six languages, said on its own tab only, and switched on once it is put right', async ({ check, tab, broken, fixed }) => {
    const id = await newInactiveType('Fictional Study Leave');
    expect(await steps(id), 'a new leave type').toMatchObject({ policy: true, application: true });
    await set(id, broken as unknown as Columns);

    for (const locale of Object.keys(CATALOGUES) as Locale[]) {
      state.locale = locale;
      const { reason } = CATALOGUES[locale].admin.leaveTypeList;
      const words = CATALOGUES[locale].admin.leaveConfigTypes.review.checkText[check];
      expect(words, locale).toMatch(/\S/);
      expect(await switchOn(id), locale).toEqual({ ok: false, error: reason.notReady.replace('{checks}', words) });
      expect(await inactive(id), `${locale}: still inactive`).toBe(true);
    }
    expect(await steps(id)).toMatchObject({ basic: true, policy: tab !== 'policy', application: tab !== 'application' });

    await set(id, fixed as unknown as Columns);
    state.locale = 'en';
    expect(await switchOn(id)).toEqual({ ok: true });
    expect(await inactive(id)).toBe(false);
    expect(await steps(id)).toMatchObject({ policy: true, application: true });
  });

  it('several at once are all said', async () => {
    const id = await newInactiveType('Fictional Exam Leave');
    for (const r of REFUSED) await set(id, r.broken as unknown as Columns);
    const said = await switchOn(id);
    expect(said.ok).toBe(false);
    for (const r of REFUSED) expect(said.ok ? '' : said.error, r.check).toContain(en.admin.leaveConfigTypes.review.checkText[r.check]);
    expect(await inactive(id)).toBe(true);
    expect(await steps(id)).toMatchObject({ policy: false, application: false });
  });
});

describe('565e61c4 · D3', () => {
  it('a leave type that gives nobody any days is switched on; its Entitlement Table step stays not completed', async () => {
    const id = await newInactiveType('Fictional Volunteer Leave');
    const tables = await owner.db.select({ id: schema.entitlementTemplate.id }).from(schema.entitlementTemplate).where(eq(schema.entitlementTemplate.leaveTypeId, id));
    expect(tables, 'it has no table').toHaveLength(0);
    expect((await steps(id)).tables).toBe(false);
    expect(await switchOn(id)).toEqual({ ok: true });
    expect(await inactive(id)).toBe(false);
    expect((await steps(id)).tables).toBe(false);
  });
});
