/**
 * Board 1472380d — FOLLOW THIS TABLE FOR A DAY STILL TO COME, and what the balances do on that day. On the real database, through
 * the server actions of both panels, on a leave type given in full at the start of the year:
 *  - a table starts on 1 May and shares two employees with the table for everybody. HR settles it in March: they follow the new one;
 *  - the move starts no recalculation, because one made in March finds the tables of March; it says from which day it counts, and
 *    names the table to save;
 *  - on 1 May every reader answers with the new table and THE BALANCES ARE STILL THOSE OF THE OLD ONE: nothing recalculates by itself
 *    when a table, a selection or a move starts. This is the limit the panel, the guide and the ADR state. A test that finds it
 *    repaired should be changed together with those words;
 *  - Save Selection of the named table, with nothing changed in it, brings them up to date and changes nobody else;
 *  - a move for today still starts its recalculation at once.
 * And which table the panel names: one the administrator can save as it stands, or none. Every name is invented.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/entitlement-tables' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en', getTranslations: async (namespace: string) => (key: string) => `${namespace}.${key}` }));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import { followEntitlementTableAction, searchEntitlementOverlapAction } from '../app/admin/leave/entitlements/templates/overlap-actions';
import { saveEntitlementSelectionAction, searchEntitlementSelectionAction } from '../app/admin/leave/entitlements/templates/selection-actions';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { buildTemplateEntitlementResolver } from '../core/entitlement-template';
import { openLeaveYear } from '../core/leave';
import { leaveRecalcJobHandler } from '../core/leave-follow-up-worker';
import type { OrgCriteria } from '../core/org-criteria';
import { hireEmployee } from '../core/org';
import { withTenant } from '../db/client';
import * as schema from '../db/schema';
import type { SelectionOp } from '../packs/leave/service';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { leaveTypeWith, type CoverageType } from './helpers/entitlement-coverage-fixture';

const MARCH = '2026-03-02', MAY = '2026-05-01';
const at = (day: string) => vi.setSystemTime(new Date(`${day}T10:00:00+08:00`));
const flat = (days: number) => [{ fromYears: 0, toYears: null, days }];
const everybody: SelectionOp[] = [{ kind: 'addFiltered', filter: { search: '', criteria: {} } }];

let b: Base;
let people: { senior: string[]; others: string[] };
let type: CoverageType;
let criteria: Record<string, OrgCriteria>;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  state.session = adminCtx(b);
  const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: 'FS', name: 'Fictional Senior' }).returning({ id: schema.jobGrade.id });
  const hired: string[] = [];
  for (const name of ['Fictional Aisyah', 'Fictional Bala', 'Fictional Chong', 'Fictional Dina']) {
    const { employmentId } = await hireEmployee(adminCtx(b), {
      person: { fullName: name, primaryEmail: `${name.slice(10).toLowerCase()}@t.local` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2019-02-04',
    });
    hired.push(employmentId);
  }
  people = { senior: hired.slice(0, 2), others: hired.slice(2) };
  await owner.client`update employment set grade_id = ${grade.id}::uuid where id = any(${people.senior}::uuid[])`;
  criteria = { 'All Staff': { companyIds: [b.companyId] }, 'Seniors from May': { companyIds: [b.companyId], gradeIds: [grade.id] } };
  type = await leaveTypeWith(b, 'Later Leave', [
    { name: 'All Staff', bands: flat(14), rules: [{ name: 'All Staff', criteria: criteria['All Staff'] }] },
    { name: 'Seniors from May', bands: flat(20), validFrom: MAY, rules: [{ name: 'Seniors from May', criteria: criteria['Seniors from May'], validFrom: MAY }] },
  ]);
  vi.useFakeTimers({ toFake: ['Date'] });
  at(MARCH);
  await openLeaveYear(adminCtx(b), { year: 2026, leaveTypeIds: [type.id] });
});
afterEach(() => { vi.useRealTimers(); });

const ok = <T,>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.value;
};
/** The days each of these employees has of this leave type for the year. */
const balances = async (ids: string[]) => {
  const rows = Array.from(await owner.db.execute<{ id: string; days: number }>(sql`select employment_id as id, sum(days)::float8 as days from leave_ledger where leave_type_id = ${type.id}::uuid group by 1`));
  return ids.map((id) => rows.find((r) => r.id === id)?.days ?? 0);
};
const tableOf = async (ids: string[], asOf: string) => {
  const resolver = await withTenant(adminCtx(b), (tx) => buildTemplateEntitlementResolver(tx, { employmentIds: ids, leaveTypeIds: [type.id], asOf }));
  return ids.map((id) => resolver.winnerFor(id, type.id)?.templateName ?? null);
};
const jobs = async () => Array.from(await owner.db.execute<{ state: string }>(sql`select state from bulk_job where tenant_id = ${b.tenantId}::uuid`));
async function runJobs() {
  for (let i = 0; i < 500; i++) {
    if ((await jobs()).every((j) => j.state === 'completed')) return;
    if (!(await runBulkJobTick(owner.client, { handlers: [leaveRecalcJobHandler] }))) await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('the recalculation did not finish');
}
async function follow(asOf: string, keep: string, ops: SelectionOp[] = everybody) {
  const ask = { leaveTypeId: type.id, asOf, keepLineageId: type.tables[keep], ops };
  const { overview } = ok(await searchEntitlementOverlapAction(ask));
  const done = ok(await followEntitlementTableAction({ ...ask, basis: overview!.basis }));
  expect(done.balancesTable, 'the confirmation named the same table').toBe(overview!.move!.balancesTable);
  return done;
}
/** Select Eligible Employees of a table, opened and saved with nothing changed. */
async function saveAsItStands(table: string) {
  const selection = { mode: 'criteria' as const, criteria: criteria[table] };
  const { check } = ok(await searchEntitlementSelectionAction({ templateLineageId: type.tables[table], selection }));
  return ok(await saveEntitlementSelectionAction({ templateLineageId: type.tables[table], ...selection, basis: check!.basis }));
}

describe('1472380d: a move for a day still to come', () => {
  it('counts from that day, leaves the balances as they are on it, and a save of the table brings them up to date', async () => {
    expect(await balances([...people.senior, ...people.others]), 'given for the year from the table of today').toEqual([14, 14, 14, 14]);
    const done = await follow(MAY, 'Seniors from May');
    expect(done).toEqual({ table: 'Seniors from May', employees: 2, from: ['All Staff'], startsOn: MAY, recalculating: null, balancesTable: 'Seniors from May' });
    expect(await jobs(), 'no recalculation that would find nothing to do').toEqual([]);
    expect(await tableOf(people.senior, MARCH), 'until then nothing changes').toEqual(['All Staff', 'All Staff']);

    at(MAY);
    expect(await tableOf([...people.senior, ...people.others], MAY)).toEqual(['Seniors from May', 'Seniors from May', 'All Staff', 'All Staff']);
    expect(await balances(people.senior), 'THE LIMIT: nothing recalculated by itself on the day').toEqual([14, 14]);

    expect(await saveAsItStands(done.balancesTable!)).toMatchObject({ employees: 2, startsOn: null, recalculating: true });
    await runJobs();
    expect(await balances([...people.senior, ...people.others]), 'only the two who moved').toEqual([20, 20, 14, 14]);
    expect(await tableOf(people.senior, MAY), 'and they are still out of the other table').toEqual(['Seniors from May', 'Seniors from May']);
  }, 120_000);

  it('one for today starts its recalculation at once', async () => {
    at(MAY);
    expect(await follow(MAY, 'Seniors from May')).toMatchObject({ startsOn: null, recalculating: true, balancesTable: 'Seniors from May' });
    await runJobs();
    expect(await balances([...people.senior, ...people.others])).toEqual([20, 20, 14, 14]);
  }, 120_000);

  it('names a table that can be saved as it stands: none that still shares employees, has nobody, or is somebody else\'s', async () => {
    const named = async (keep: string, ops: SelectionOp[], session: unknown = adminCtx(b)) => {
      state.session = session;
      return ok(await searchEntitlementOverlapAction({ leaveTypeId: type.id, asOf: MAY, keepLineageId: type.tables[keep], ops })).overview!.move!.balancesTable;
    };
    expect(await named('Seniors from May', [{ kind: 'add', employmentIds: [people.senior[0]] }]), 'the other one is still in both').toBeNull();
    expect(await named('All Staff', everybody)).toBe('All Staff');
    // The table to follow reaches a second company as well: the administrator of the first one can save only the table they leave.
    const [other] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Second Company' }).returning({ id: schema.company.id });
    await owner.db
      .update(schema.entitlementEligibilityRule)
      .set({ criteria: { ...criteria['Seniors from May'], companyIds: [b.companyId, other.id] } })
      .where(eq(schema.entitlementEligibilityRule.templateLineageId, type.tables['Seniors from May']));
    const [scoped] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}` }).returning({ id: schema.appUser.id });
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: scoped.id, role: 'hr_admin', companyId: b.companyId });
    const ofOneCompany = { ...adminCtx(b), userId: scoped.id, grants: [{ role: 'hr_admin', companyId: b.companyId }] };
    expect(await named('Seniors from May', everybody, ofOneCompany)).toBe('All Staff');
    expect(await named('Seniors from May', everybody)).toBe('Seniors from May');
  }, 120_000);
});
