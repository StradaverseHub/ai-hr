/** Board 639fc85c — Leave Management › Leave Entitlement lists the employee's own leave types, against the database.
 *
 *  - One employee and one leave type for every way in and out: a table with a rule, the only table, the default table, a table
 *    that gives 0 days, Replacement Credits, per event, days recorded without a table (an adjustment, leave taken, leave
 *    pending), tables that all miss the employee, no table at all, and a leave type that uses another one's balance. The list
 *    and its order are written out, and so is the number of the ones left out.
 *  - Another job grade, someone who has left, and a past year each give their own list.
 *  - THE READER STILL RETURNS EVERY LEAVE TYPE: a comparison with the leave really taken needs all of them, and finds a
 *    difference on a leave type the Leave Entitlement tab does not list.
 *  - Every figure that is listed is Employee Balances' figure; the brought forward and adjustment a leave type borrows are a
 *    dash here and stay printed there.
 *  - The page itself, as a server render runs it: its rows, the line with the link, the panel, its picker and the closed note.
 * All names are invented. The dates are the start of this year and of last year, so nothing depends on the day of the run. */
import { randomUUID } from 'node:crypto';
import { createElement } from 'react';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/leave-management' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? `${namespace}.` : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return {
    getLocale: async () => 'en',
    getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace),
    getFormatter: async () => ({ dateTime: (value: Date) => new Date(value).toISOString(), number: (value: number) => String(value), list: (values: string[]) => values.join(', ') }),
  };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session, getBrowserCommandSession: async () => state.session,
}));

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import LeaveManagementPage from '../app/admin/leave-config/leave-management/page';
import { leaveEntitlementOverviewTx } from '../app/admin/leave-config/leave-management/overview-data';
import { inquiryBalancePage } from '../app/leave/employee-balances/inquiry-data';
import { createEntitlementTemplate, setLeaveTypeDefaultTemplate } from '../core/entitlement-template';
import { leaveInquirySnapshot } from '../core/leave-inquiry';
import { leaveManagementTakenTx, reconcileLeaveTaken } from '../core/leave-management';
import { hireEmployee } from '../core/org';
import { todayInKualaLumpur } from '../lib/hr-date';
import { applicableOverview, zeroBalanceReason } from '../lib/leave-entitlement-overview';
import { parseInquiryQuery } from '../lib/leave-inquiry-query';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, setModule, type Base } from './harness';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';

const TODAY = todayInKualaLumpur(), YEAR = Number(TODAY.slice(0, 4)), JAN = `${YEAR}-01-01`, LAST_JAN = `${YEAR - 1}-01-01`;
let b: Base, ctx: SessionContext, five: string, six: string;
/** Leave types by code. The code is also the order of the list. */
const id: Record<string, string> = {};
const who: Record<'aina' | 'badrul' | 'chong', string> = {} as never;

async function type(code: string, over: Partial<typeof schema.leaveType.$inferInsert> = {}) {
  const [row] = await owner.db.insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code, name: `Fictional ${code}`, paid: true, counting: 'calendar_days', allowNegativeBalance: true, ...over })
    .returning({ id: schema.leaveType.id });
  id[code] = row.id;
  return row.id;
}
const table = (leaveTypeId: string, days: number, name: string, validFrom = LAST_JAN) =>
  createEntitlementTemplate(ctx, { leaveTypeId, name, serviceBands: [{ fromYears: 0, toYears: null, days }], validFrom });
const ledger = (employmentId: string, code: string, entryType: 'accrual' | 'debit' | 'adjustment', days: string, effectiveOn = JAN, sourceRequestId?: string) =>
  owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId, leaveTypeId: id[code], entryType, days, effectiveOn, sourceRequestId });
const request = async (employmentId: string, code: string, status: 'approved' | 'pending') =>
  (await owner.db.insert(schema.leaveRequest).values({ tenantId: b.tenantId, employmentId, leaveTypeId: id[code], startDate: JAN, endDate: JAN, days: '1', status }).returning({ id: schema.leaveRequest.id }))[0].id;
const hire = async (name: string, gradeId: string) =>
  (await hireEmployee(ctx, { person: { fullName: `Fictional ${name}`, primaryEmail: `${randomUUID()}@fixture.invalid` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${YEAR - 3}-01-01`, gradeId })).employmentId;

const query = (emp: string) => parseInquiryQuery({ emp }, 'balances');
const read = (emp: string, rawYear?: string) => {
  const q = query(emp);
  return leaveInquirySnapshot(ctx, [b.companyId], q, (tx, scope) => leaveEntitlementOverviewTx(tx, ctx, scope, q, { today: TODAY, rawYear, locale: 'en' }));
};
/** What the page lists, by code, and how many it says it leaves out. */
const listed = async (emp: string, rawYear?: string) => {
  const { rows, notCovered } = applicableOverview((await read(emp, rawYear)).rows);
  return { codes: rows.map((r) => r.code), notCovered };
};

type Leaf = Record<string, unknown>;
function leaves(tree: unknown, match: (node: Leaf) => boolean): Leaf[] {
  const out: Leaf[] = [];
  const walk = (node: unknown) => {
    if (node === null || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const n = node as Leaf;
    if (n.props && match(n)) out.push(n.props as Leaf);
    Object.values(n).forEach(walk);
  };
  walk(tree);
  return out;
}
const byTestId = (tree: unknown, testId: string) => leaves(tree, (n) => (n.props as Leaf)['data-testid'] === testId);
const page = (sp: Record<string, string>) => serverTreeSnapshot(createElement(LeaveManagementPage, { searchParams: Promise.resolve(sp) }));

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  ctx = { ...(await entitledCtx(b)), grants: [{ role: 'hr_admin', companyId: null }] };
  state.session = ctx;
  await owner.db.insert(schema.toilPolicy).values({ tenantId: b.tenantId, companyId: b.companyId, enabled: true, employeeRequestEnabled: true });
  [{ id: five }, { id: six }] = await owner.db.insert(schema.jobGrade)
    .values([{ tenantId: b.tenantId, code: 'FG5', name: 'Fictional Grade Five' }, { tenantId: b.tenantId, code: 'FG6', name: 'Fictional Grade Six' }]).returning({ id: schema.jobGrade.id });

  await type('A01'); await seedEntitlement(ctx, { leaveTypeId: id.A01, annualDays: 10, gradeId: five, validFrom: LAST_JAN, name: 'A01 grade five' });
  // Its two days left over may be carried: Brought Forward is what is left over within the limit.
  await type('A02', { carryForwardEnabled: true, carryForwardMax: '5' }); await table(id.A02, 5, 'A02 the only table');
  await type('A03'); await table(id.A03, 3, 'A03 first'); const chosen = await table(id.A03, 4, 'A03 the default');
  await setLeaveTypeDefaultTemplate(ctx, { leaveTypeId: id.A03, templateLineageId: chosen.lineageId });
  await type('A04'); await table(id.A04, 0, 'A04 gives 0 days');
  await type('A05', { role: 'replacement', followReplacementCredit: true });
  await type('A06', { yearCycleOverride: 'event', eventDaysPerEvent: '3.00', eventMaxEvents: 1 });
  await type('A07'); // no table, nothing recorded
  await type('A08'); // no table, an adjustment
  await type('A09'); // no table, leave taken
  await type('A10'); // no table, leave pending
  await type('A11'); await seedEntitlement(ctx, { leaveTypeId: id.A11, annualDays: 8, gradeId: six, validFrom: LAST_JAN, name: 'A11 grade six' });
  await type('A12'); await seedEntitlement(ctx, { leaveTypeId: id.A12, annualDays: 9, gradeId: six, validFrom: LAST_JAN, name: 'A12 grade six' });
  await type('A13', { balanceSourceTypeId: id.A02 }); // uses a balance that is listed
  await type('A14', { balanceSourceTypeId: id.A11 }); // uses a balance that is not listed
  await type('A15', { eligibility: { gender: ['female'] } as never }); // its own conditions exclude them, as before

  who.aina = await hire('Aina', five);
  who.badrul = await hire('Badrul', six);
  who.chong = await hire('Chong', five);
  const people = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment);
  for (const { personId } of people) await owner.db.update(schema.person).set({ gender: 'male' }).where(eq(schema.person.id, personId));

  // Aina. The shared balance holds a brought forward and an adjustment, so that a borrower has something to repeat.
  await ledger(who.aina, 'A02', 'accrual', '5');
  await ledger(who.aina, 'A02', 'accrual', '2', LAST_JAN);
  await ledger(who.aina, 'A02', 'adjustment', '1');
  await ledger(who.aina, 'A08', 'adjustment', '2');
  await ledger(who.aina, 'A09', 'debit', '-1', JAN, await request(who.aina, 'A09', 'approved'));
  await request(who.aina, 'A10', 'pending');
  // Approved, but never deducted from a balance, as imported history can be: 0.00 here, one day really taken.
  await request(who.aina, 'A12', 'approved');
}, 600_000);
afterAll(closeAll);

describe('639fc85c the employee\'s own leave types', () => {
  it('lists each leave type that applies or holds days, in order, and counts the ones no table gives', async () => {
    const all = await read(who.aina);
    expect(Object.fromEntries(all.rows.map((r) => [r.code, r.entitlementStatus]))).toMatchObject({
      A01: 'not_generated', A02: 'granted', A03: 'not_generated', A04: 'zero_entitlement', A05: 'from_credits', A06: 'no_entitlement_table', A07: 'no_entitlement_table',
      A08: 'no_entitlement_table', A09: 'no_entitlement_table', A10: 'no_entitlement_table', A11: 'no_eligibility_match', A12: 'no_eligibility_match',
      A13: 'granted', A14: 'no_eligibility_match',
    });
    expect(all.rows.map((r) => r.code), 'the reader leaves nothing out').toEqual(['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A08', 'A09', 'A10', 'A11', 'A12', 'A13', 'A14', 'ANNUAL']);
    expect(await listed(who.aina)).toEqual({ codes: ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A08', 'A09', 'A10', 'A13'], notCovered: 2 });
  });

  it('says why in grey where no table is missing, and in amber only where HR must act', async () => {
    const { rows } = applicableOverview((await read(who.aina)).rows);
    expect(Object.fromEntries(rows.map((r) => { const z = zeroBalanceReason(r); return [r.code, z && `${z.kind === 'status' ? z.labelKey : z.kind} ${z.tone}`]; }))).toEqual({
      A01: 'statusNotGenerated warn', A02: null, A03: 'statusNotGenerated warn', A04: 'statusZeroEntitlement muted', A05: null, A06: 'per_event muted',
      A08: 'recorded_only muted', A09: 'recorded_only muted', A10: 'recorded_only muted', A13: 'pooled muted',
    });
  });

  it('gives an employee in another job grade another list from the same leave types', async () => {
    expect(await listed(who.badrul)).toEqual({ codes: ['A02', 'A03', 'A04', 'A05', 'A06', 'A11', 'A12', 'A13', 'A14'], notCovered: 1 });
  });

  it('reads a past year with the tables and the days of that year', async () => {
    // A07 had a table for grade five last year only; it holds nothing in either year.
    const old = await seedEntitlement(ctx, { leaveTypeId: id.A07, annualDays: 6, gradeId: five, validFrom: LAST_JAN, name: 'A07 last year' });
    await owner.db.update(schema.entitlementTemplate).set({ validTo: JAN }).where(eq(schema.entitlementTemplate.lineageId, old.lineageId));
    await owner.db.update(schema.entitlementEligibilityRule).set({ validTo: JAN }).where(eq(schema.entitlementEligibilityRule.templateLineageId, old.lineageId));
    try {
      const last = await read(who.aina, String(YEAR - 1));
      expect(last.selectedYear).toBe(YEAR - 1);
      expect(last.years, 'the years offered are counted from every leave type').toEqual([YEAR, YEAR - 1]);
      // A08, A09 and A10 hold days this year only.
      expect(await listed(who.aina, String(YEAR - 1))).toEqual({ codes: ['A01', 'A02', 'A03', 'A04', 'A05', 'A06', 'A07', 'A13'], notCovered: 2 });
      expect((await listed(who.aina)).codes).not.toContain('A07');
    } finally {
      await owner.db.delete(schema.entitlementEligibilityRule).where(eq(schema.entitlementEligibilityRule.templateLineageId, old.lineageId));
      await owner.db.delete(schema.entitlementTemplate).where(eq(schema.entitlementTemplate.lineageId, old.lineageId));
    }
  });

  it('keeps what someone who has left holds, and drops what a rule no longer gives them', async () => {
    await ledger(who.chong, 'A12', 'accrual', '9', LAST_JAN);
    expect((await listed(who.chong)).codes).toContain('A01');
    await owner.db.update(schema.employment).set({ terminatedOn: `${YEAR - 1}-06-30` }).where(eq(schema.employment.id, who.chong));
    const { codes, notCovered } = await listed(who.chong);
    // A rule asks whether they are still employed; the only table and the default table do not. A12 still holds 9 days.
    expect(codes).not.toContain('A01');
    expect(codes).toEqual(expect.arrayContaining(['A02', 'A03', 'A04', 'A12']));
    expect(notCovered).toBe(2);
  });

  it('leaves the comparison with the leave really taken whole: a leave type that is not listed still shows its difference', async () => {
    const q = query(who.aina);
    const { sources, rows } = await leaveInquirySnapshot(ctx, [b.companyId], q, async (tx, scope) => ({
      sources: (await leaveManagementTakenTx(tx, ctx, scope, q, { from: JAN, to: `${YEAR}-12-31` })).sources,
      rows: (await leaveEntitlementOverviewTx(tx, ctx, scope, q, { today: TODAY, rawYear: String(YEAR), locale: 'en' })).rows,
    }));
    expect((await listed(who.aina)).codes).not.toContain('A12');
    const figures = rows.filter((r) => r.sharedBalance == null && r.taken != null && r.cycleStart != null)
      .map((r) => ({ leaveTypeId: r.leaveTypeId, leaveType: r.leaveType, taken: Number(r.taken), cycleStart: r.cycleStart!, asOf: r.asOf }));
    expect(reconcileLeaveTaken(sources, YEAR, TODAY, figures)).toEqual([
      { leaveTypeId: id.A12, leaveType: 'Fictional A12', entitlement: 0, taken: 1, notYetTaken: 0, startedEarlier: 0, continuesLater: 0, notDeducted: 1, other: 0 },
    ]);
  });

  it('prints Employee Balances\' own figures for every leave type it lists', async () => {
    const { rows } = applicableOverview((await read(who.aina)).rows);
    const q = parseInquiryQuery({ emp: who.aina, asOf: TODAY, type: rows.map((r) => r.leaveTypeId) }, 'balances');
    const balances = await leaveInquirySnapshot(ctx, [b.companyId], q, (tx, scope) => inquiryBalancePage(ctx, scope, q, 'en', q.pq, tx));
    expect(balances.rows).toHaveLength(rows.length);
    const theirs = new Map(balances.rows.map((r) => [r.leaveTypeId, r]));
    for (const r of rows) for (const col of ['fullEntitlement', 'ytdEntitled', 'broughtForward', 'forfeitedBf', 'adjustment', 'taken', 'pending', 'available', 'overutilized', 'balance', 'share', 'pendingShare'] as const) {
      expect(r[col], `${r.code} ${col}`).toEqual(theirs.get(r.leaveTypeId)![col]);
    }
    // The control: the shared balance has a brought forward and an adjustment, and Employee Balances prints them twice.
    for (const code of ['A02', 'A13']) expect(theirs.get(id[code]), code).toMatchObject({ broughtForward: 2, adjustment: 1 });
  });

  it('draws that list on the page: the rows, the line with its link, the panel and its picker', async () => {
    const tree = await page({ emp: who.aina });
    const codes = Object.fromEntries(Object.entries(id).map(([code, typeId]) => [typeId, code]));
    const rows = byTestId(tree, 'leave-entitlement-overview-row').map((r) => codes[String(r['data-leave-type-id'])]);
    // The leave type that uses A02's balance stands under it.
    expect(rows).toEqual(['A01', 'A02', 'A13', 'A03', 'A04', 'A05', 'A06', 'A08', 'A09', 'A10']);
    const line = JSON.stringify(byTestId(tree, 'leave-entitlement-overview-not-covered'));
    expect(line).toContain('notCoveredNotice{\\"count\\":2}');
    expect(line, 'the link opens this employee in the Entitlement Table step').toContain(`/admin/leave-config/entitlement-tables?employee=${who.aina}&asOf=${TODAY}`);
    const cells = (code: string, col: string) => {
      const [row] = leaves(tree, (n) => (n.props as Leaf).id === `leave-entitlement-row-${id[code]}`);
      return JSON.stringify(leaves(row, (n) => (n.props as Leaf)['data-col'] === col));
    };
    for (const col of ['broughtForward', 'adjustment']) {
      expect(cells('A13', col), `the borrower's ${col}`).toContain('—');
      expect(cells('A02', col), `the balance's ${col}`).toContain(col === 'adjustment' ? '1.00' : '2.00');
    }

    // The panel opens on a listed leave type and its picker offers exactly the list; for any other it says why it closed.
    const open = await page({ emp: who.aina, type: id.A13 });
    const [drawer] = leaves(open, (n) => n.type === 'EntitlementDrawer') as unknown as { open?: unknown; typeId: string; options: { id: string }[]; figures: { key: string; value: string; title?: string }[] }[];
    expect(drawer.typeId).toBe(id.A13);
    expect(drawer.options.map((o) => codes[o.id])).toEqual(rows);
    expect(drawer.figures.filter((f) => ['broughtForward', 'adjustment'].includes(f.key)).map((f) => f.value)).toEqual(['—', '—']);
    const closed = await page({ emp: who.aina, type: id.A12 });
    expect(byTestId(closed, 'leave-details-closed-note')).toHaveLength(1);
    expect(byTestId(tree, 'leave-details-closed-note')).toHaveLength(0);
  }, 120_000);
});
