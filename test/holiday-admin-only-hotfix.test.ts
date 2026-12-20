/**
 * Holiday security hotfix — only an HR administrator may change or remove holiday data.
 *
 * Row security on holiday (0006), holiday_group (0100) and holiday_group_holiday (0194) is one FOR ALL policy each:
 * USING (tenant) WITH CHECK (tenant AND is_admin()). WITH CHECK is never applied to a DELETE, so the database lets
 * any tenant session remove those rows. Until this hotfix the server actions opened with getSession() and the core
 * writers had no administrator check of their own, so an ordinary member could POST a delete directly.
 *
 * Pinned here:
 *   1. DB: a plain employee session is refused deleting a holiday, deleting a holiday group and removing a group's
 *      ticked holiday (both through setGroupHolidays and through updateHolidayGroup), and every row is still there
 *      afterwards — each row is first proven to exist, so "still there" is not an empty read.
 *   2. DB: an administrator's deletes still work.
 *   3. Source: every holiday and holiday-group server action opens with requireAdmin(), and every core writer of
 *      the three tables checks the administrator before it opens a transaction.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import {
  createHoliday,
  createHolidayGroup,
  deleteHoliday,
  deleteHolidayGroup,
  setGroupHolidays,
  updateHoliday,
  updateHolidayGroup,
} from '../core/admin';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const REFUSAL = 'Only an HR administrator can change holidays.';

// Fixture dates far from any seeded or pack calendar, one per row, so holiday_uq (one row per
// tenant/country/date/state/company/group) cannot collide with anything else in the tenant.
const DATE_A = '2093-03-11';
const DATE_B = '2093-03-12';

let b: Base;
let employee: SessionContext;

beforeAll(async () => {
  await migrateTestDb();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  const [p] = await owner.db
    .insert(schema.person)
    .values({
      tenantId: b.tenantId,
      fullName: 'Fictional hotfix employee',
      primaryEmail: `hotfix_${randomUUID().slice(0, 8)}@example.test`,
    })
    .returning({ id: schema.person.id });
  const userId = await createAppUser(b.tenantId, p.id, 'employee');
  employee = {
    tenantId: b.tenantId,
    userId,
    personId: p.id,
    roles: ['employee'],
    grants: [{ role: 'employee' as const, companyId: null }],
  };
});
afterAll(async () => {
  await closeAll();
});

const holidayRows = (id: string) =>
  owner.db.select({ id: schema.holiday.id }).from(schema.holiday).where(eq(schema.holiday.id, id));
const groupRows = (id: string) =>
  owner.db.select({ id: schema.holidayGroup.id }).from(schema.holidayGroup).where(eq(schema.holidayGroup.id, id));
const tickRows = (groupId: string, holidayId: string) =>
  owner.db
    .select({ id: schema.holidayGroupHoliday.id })
    .from(schema.holidayGroupHoliday)
    .where(
      and(
        eq(schema.holidayGroupHoliday.holidayGroupId, groupId),
        eq(schema.holidayGroupHoliday.holidayId, holidayId),
      ),
    );

/** A holiday, a group, and the holiday ticked into the group — each proven to exist before any attempt. */
async function fixture() {
  const admin = adminCtx(b);
  const h = await createHoliday(admin, { country: 'MY', holidayDate: DATE_A, name: 'Fictional hotfix holiday' });
  const g = await createHolidayGroup(admin, {
    name: `Fictional hotfix group ${randomUUID().slice(0, 6)}`,
    states: ['Sabah'],
    holidayIds: [h.id],
  });
  expect(await holidayRows(h.id)).toHaveLength(1);
  expect(await groupRows(g.id)).toHaveLength(1);
  expect(await tickRows(g.id, h.id)).toHaveLength(1);
  return { h, g };
}

describe('a plain employee cannot change or remove holiday data', () => {
  it('is refused deleting a holiday, and the holiday is still there', async () => {
    const { h } = await fixture();
    await expect(deleteHoliday(employee, { id: h.id })).rejects.toThrow(REFUSAL);
    expect(await holidayRows(h.id)).toHaveLength(1);
  });

  it('is refused deleting a holiday group, and the group and its tick are still there', async () => {
    const { h, g } = await fixture();
    await expect(deleteHolidayGroup(employee, { id: g.id })).rejects.toThrow(REFUSAL);
    expect(await groupRows(g.id)).toHaveLength(1);
    expect(await tickRows(g.id, h.id)).toHaveLength(1);
  });

  it('is refused removing a group tick, by either route, and the tick is still there', async () => {
    const { h, g } = await fixture();
    await expect(setGroupHolidays(employee, { groupId: g.id, holidayIds: [] })).rejects.toThrow(REFUSAL);
    expect(await tickRows(g.id, h.id)).toHaveLength(1);
    await expect(updateHolidayGroup(employee, { id: g.id, holidayIds: [] })).rejects.toThrow(REFUSAL);
    expect(await tickRows(g.id, h.id)).toHaveLength(1);
  });

  it('is refused creating or editing a holiday or a group with the same message', async () => {
    const { h, g } = await fixture();
    await expect(
      createHoliday(employee, { country: 'MY', holidayDate: DATE_B, name: 'Fictional hotfix sneaky' }),
    ).rejects.toThrow(REFUSAL);
    await expect(updateHoliday(employee, { id: h.id, name: 'Fictional hotfix renamed' })).rejects.toThrow(REFUSAL);
    await expect(createHolidayGroup(employee, { name: 'Fictional hotfix sneaky group', states: [] })).rejects.toThrow(
      REFUSAL,
    );
    await expect(updateHolidayGroup(employee, { id: g.id, name: 'Fictional hotfix renamed group' })).rejects.toThrow(
      REFUSAL,
    );
    const [row] = await owner.db
      .select({ name: schema.holiday.name })
      .from(schema.holiday)
      .where(eq(schema.holiday.id, h.id));
    expect(row?.name).toBe('Fictional hotfix holiday');
    expect(
      await owner.db
        .select({ id: schema.holiday.id })
        .from(schema.holiday)
        .where(and(eq(schema.holiday.tenantId, b.tenantId), eq(schema.holiday.holidayDate, DATE_B))),
    ).toHaveLength(0);
  });
});

describe('an administrator can still remove holiday data', () => {
  it('removes a tick, deletes the holiday and deletes the group', async () => {
    const { h, g } = await fixture();
    const admin = adminCtx(b);
    await setGroupHolidays(admin, { groupId: g.id, holidayIds: [] });
    expect(await tickRows(g.id, h.id)).toHaveLength(0);
    await deleteHoliday(admin, { id: h.id });
    expect(await holidayRows(h.id)).toHaveLength(0);
    await deleteHolidayGroup(admin, { id: g.id });
    expect(await groupRows(g.id)).toHaveLength(0);
  });
});

/** The text of one top-level function, from its declaration to the next top-level declaration. */
function body(src: string, declaration: string): string {
  const start = src.indexOf(declaration);
  expect(start, `${declaration} exists`).toBeGreaterThan(-1);
  const rest = src.slice(start + declaration.length);
  // A top-level function ends at its first closing brace in column 0.
  const end = rest.indexOf('\n}');
  expect(end, `${declaration} closes`).toBeGreaterThan(-1);
  const text = declaration + rest.slice(0, end + 2);
  expect(text.length).toBeGreaterThan(declaration.length);
  return text;
}

describe('source: every holiday path checks the administrator', () => {
  it('every holiday and holiday-group server action opens with requireAdmin()', () => {
    const actions = read('app/admin/actions.ts');
    for (const name of [
      'saveHolidayAction',
      'deleteHolidayAction',
      'createHolidayGroupAction',
      'updateHolidayGroupAction',
      'deleteHolidayGroupAction',
    ]) {
      const text = body(actions, `export async function ${name}(`);
      const firstAwait = text.match(/const s = await (\w+)\(\);/);
      expect(firstAwait?.[1], `${name} resolves its session through requireAdmin`).toBe('requireAdmin');
      expect(text, name).not.toMatch(/await getSession\(/);
    }
    // No other exported action in the file writes holiday data: the actions above are the only callers.
    const exported = [...actions.matchAll(/export async function (\w*Holiday\w*)\(/g)].map((m) => m[1]).sort();
    expect(exported).toEqual(
      [
        'createHolidayGroupAction',
        'deleteHolidayAction',
        'deleteHolidayGroupAction',
        'saveHolidayAction',
        'updateHolidayGroupAction',
      ].sort(),
    );
  });

  it('every core writer of holiday, holiday_group and holiday_group_holiday checks before it writes', () => {
    const core = read('core/admin.ts');
    expect(core).toContain(`const HOLIDAY_ADMIN_MESSAGE = '${REFUSAL}';`);
    expect(core).toMatch(/function assertHolidayAdmin\(ctx: SessionContext\) \{\n\s+if \(!isAdmin\(ctx\)\) throw/);
    for (const declaration of [
      'export async function createHolidayTx(',
      'export async function addGroupHolidaysTx(',
      'export async function updateHoliday(',
      'export async function deleteHoliday(',
      'async function setGroupHolidaysTx(',
      'export async function setGroupHolidays(',
      'export async function createHolidayGroup(',
      'export async function updateHolidayGroup(',
      'export async function deleteHolidayGroup(',
    ]) {
      const text = body(core, declaration);
      const check = text.indexOf('assertHolidayAdmin(ctx);');
      expect(check, `${declaration} checks the administrator`).toBeGreaterThan(-1);
      for (const write of ['withTenant(', '.insert(', '.update(', '.delete(', 'lockAccessConfigurationWriteTx(']) {
        const at = text.indexOf(write);
        if (at > -1) expect(check, `${declaration} checks before ${write}`).toBeLessThan(at);
      }
    }
    // Every Drizzle write on the three tables in core/admin.ts sits inside one of the writers above.
    const writes = [...core.matchAll(/\.(?:insert|update|delete)\((holiday|holidayGroup|holidayGroupHoliday)\)/g)];
    expect(writes.length).toBeGreaterThan(0);
    const guarded = [
      'createHolidayTx(',
      'addGroupHolidaysTx(',
      'updateHoliday(',
      'deleteHoliday(',
      'setGroupHolidaysTx(',
      'createHolidayGroup(',
      'updateHolidayGroup(',
      'deleteHolidayGroup(',
    ];
    for (const m of writes) {
      const before = core.slice(0, m.index);
      const writer = [...before.matchAll(/\n(?:export )?(?:async )?function (\w+\()/g)].at(-1)?.[1];
      expect(guarded, `${m[0]} is inside a guarded writer`).toContain(writer);
    }
  });
});
