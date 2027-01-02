import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as s from '../db/schema';
import { hireEmployee } from '../core/org';
import { collectInquiryExport, leaveInquirySnapshot, leaveInquiryContext, leaveInquiryBalancePairs, leaveInquiryRecordsKeysetPageTx, leaveInquiryRecordsPage, leaveInquiryRecordsPageTx } from '../core/leave-inquiry';
import { inquiryBalanceFile } from '../app/leave/balance-rows/inquiry-data';
import { parseInquiryQuery } from '../lib/leave-inquiry-query';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
let b: Base, workers: { employmentId: string; personId: string }[], typeId: string;
const today = todayInKualaLumpur();
const query = (params = {}, kind: 'balances' | 'records' = 'balances') => parseInquiryQuery({ asOf: today, ...params }, kind);
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb(); b = await seedBase(); const ctx = adminCtx(b); workers = [];
  for (const [code, name] of [['E-Z', 'Alpha employee'], ['E-A', 'Zulu employee']]) workers.push(await hireEmployee(ctx, { person: { fullName: name, primaryEmail: `${randomUUID()}@snapshot.test` }, employeeCode: code, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${Number(today.slice(0, 4)) - 1}-01-01` }));
  const [type] = await owner.db.insert(s.leaveType).values({ tenantId: b.tenantId, code: 'ZZZ', name: 'Second sorted type' }).returning(); typeId = type.id;
  await owner.db.insert(s.leaveLedger).values({ tenantId: b.tenantId, employmentId: workers[0].employmentId, leaveTypeId: b.annualLeaveTypeId, entryType: 'accrual', days: '5', effectiveOn: `${today.slice(0, 4)}-01-01` });
});

describe('23e87eef: global Leave Code ordering', () => {
  it.each(['asc', 'desc'] as const)('sorts the whole filtered set by Leave Code %s, with stable employee ties', async dir => {
    const ctx = adminCtx(b), q = query({ sort: 'type', dir, type: [b.annualLeaveTypeId, typeId] }), scope = await leaveInquiryContext(ctx, [b.companyId], q);
    const all = await leaveInquiryBalancePairs(ctx, scope, q, 'en');
    expect(all).toHaveLength(4);
    expect(all.map(r => r.code)).toEqual(dir === 'asc' ? ['ANNUAL', 'ANNUAL', 'ZZZ', 'ZZZ'] : ['ZZZ', 'ZZZ', 'ANNUAL', 'ANNUAL']);
    expect(all.map(r => r.employee.employeeCode)).toEqual(['E-A', 'E-Z', 'E-A', 'E-Z']);
    expect(await leaveInquiryBalancePairs(ctx, scope, q, 'en')).toEqual(all);
    expect(new Set(all.map(r => `${r.employee.employmentId}|${r.leaveTypeId}`)).size).toBe(4);
  });
  it('threads the Department filter through the records count and rows', async () => {
    const ctx = adminCtx(b);
    await owner.db.insert(s.leaveRequest).values({ tenantId: b.tenantId, employmentId: workers[0].employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: today, endDate: today, days: '1', status: 'pending' });
    const q = query({ department: b.deptB }, 'records'), scope = await leaveInquiryContext(ctx, [b.companyId], q);
    expect(await leaveInquiryRecordsPage(ctx, scope, q)).toEqual({ rows: [], total: 0 });
    expect((await leaveInquiryRecordsPage(ctx, scope, query({ department: b.deptA }, 'records'))).total).toBe(1);
  });
});

describe('23e87eef: one explicit authorized export snapshot', () => {
  it('retains all 2,400 original filtered IDs across OFFSET pages when an insertion and status change keep the total unchanged', async () => {
    const ctx = adminCtx(b), stamp = Date.parse(`${today}T00:00:00Z`), q = query({ status: 'pending', type: b.annualLeaveTypeId, sort: 'applied', dir: 'desc' }, 'records');
    const original = await owner.db.insert(s.leaveRequest).values(Array.from({ length: 2_400 }, (_, i) => ({ tenantId: b.tenantId, employmentId: workers[0].employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: today, endDate: today, days: '1', status: 'pending' as const, createdAt: new Date(stamp + i * 1000) }))).returning({ id: s.leaveRequest.id, createdAt: s.leaveRequest.createdAt });
    const oldest = [...original].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
    let inserted = '';
    const exported = await leaveInquirySnapshot(ctx, [b.companyId], q, async (tx, scope) => {
      const [state] = await tx.execute(sql`select current_setting('transaction_isolation') as isolation,current_setting('transaction_read_only') as readonly`) as unknown as { isolation: string; readonly: string }[];
      expect(state).toEqual({ isolation: 'repeatable read', readonly: 'on' });
      return collectInquiryExport(async step => {
        const page = await leaveInquiryRecordsKeysetPageTx(tx, ctx, scope, q, step);
        if (step.after === undefined) {
          expect(page.total).toEqual({ count: 2_400, capped: false }); expect(page.rows).toHaveLength(2_000); // a file is read in steps of 2,000 rows
          const [added] = await owner.db.insert(s.leaveRequest).values({ tenantId: b.tenantId, employmentId: workers[0].employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: today, endDate: today, days: '1', status: 'pending', createdAt: new Date(stamp + 5_000_000) }).returning({ id: s.leaveRequest.id }); inserted = added.id;
          await owner.db.update(s.leaveRequest).set({ status: 'approved' }).where(eq(s.leaveRequest.id, oldest.id));
        }
        return page;
      });
    });
    expect(exported).toHaveLength(2_400); expect(new Set(exported.map(r => r.id)).size).toBe(2_400);
    expect(new Set(exported.map(r => r.id))).toEqual(new Set(original.map(r => r.id))); expect(exported.some(r => r.id === inserted)).toBe(false);
    const freshScope = await leaveInquiryContext(ctx, [b.companyId], q), fresh = await Promise.all([0, 2_000].map(offset => leaveInquiryRecordsPage(ctx, freshScope, q, { limit: 2_000, offset })));
    const now = fresh.flatMap(page => page.rows.map(r => r.id));
    expect(fresh[0].total).toBe(2_400); expect(now).toHaveLength(2_400); expect(now).toContain(inserted); expect(now).not.toContain(oldest.id);
  });
  it('keeps authorized membership, type labels and canonical balance hydration in the same source snapshot', async () => {
    const ctx = adminCtx(b), q = query({ sort: 'type', type: [b.annualLeaveTypeId, typeId] });
    const result = await leaveInquirySnapshot(ctx, [b.companyId], q, async (tx, scope) => {
      const before = await inquiryBalanceFile(ctx, scope, q, 'en', tx);
      await owner.db.update(s.leaveType).set({ code: 'AAA', name: 'Changed concurrently' }).where(eq(s.leaveType.id, typeId));
      await owner.db.insert(s.leaveLedger).values({ tenantId: b.tenantId, employmentId: workers[0].employmentId, leaveTypeId: b.annualLeaveTypeId, entryType: 'adjustment', days: '3', effectiveOn: today });
      const after = await inquiryBalanceFile(ctx, scope, q, 'en', tx);
      return { before, after };
    });
    const facts = (file: typeof result.before) => file.map(r => ({ employee: r.employee.employmentId, type: r.leaveTypeId, code: r.code, name: r.leaveType, available: r.available, balance: r.balance }));
    expect(facts(result.after)).toEqual(facts(result.before)); expect(result.after.map(r => r.code)).toEqual(['ANNUAL', 'ANNUAL', 'ZZZ', 'ZZZ']);
    const scope = await leaveInquiryContext(ctx, [b.companyId], q), fresh = await inquiryBalanceFile(ctx, scope, q, 'en');
    expect(fresh.map(r => r.code)).toEqual(['AAA', 'AAA', 'ANNUAL', 'ANNUAL']);
    const value = (file: typeof fresh) => file.find(r => r.employee.employmentId === workers[0].employmentId && r.leaveTypeId === b.annualLeaveTypeId)!.available;
    expect(value(fresh)).toBe(value(result.before) + 3);
  });
  it('retains role/company fences and refuses an actual write inside the snapshot', async () => {
    const ctx = adminCtx(b), q = query();
    await expect(leaveInquirySnapshot({ ...ctx, roles: ['employee'] }, [b.companyId], q, async () => [])).rejects.toThrow('Forbidden');
    const other = await seedBase(), foreignCtx = adminCtx(other);
    const rows = await leaveInquirySnapshot(foreignCtx, [b.companyId], q, async (tx, scope) => leaveInquiryRecordsPageTx(tx, foreignCtx, scope, q));
    expect(rows).toEqual({ rows: [], total: 0 });
    await expect(leaveInquirySnapshot(ctx, [b.companyId], q, async (tx, scope) => leaveInquiryRecordsPageTx(tx, { ...ctx }, scope, q))).rejects.toThrow('Forbidden');
    await expect(leaveInquirySnapshot(ctx, [b.companyId], q, tx => tx.update(s.company).set({ legalName: 'Must never persist' }).where(eq(s.company.id, b.companyId)))).rejects.toThrow();
    expect((await owner.db.select().from(s.company).where(eq(s.company.id, b.companyId)))[0].legalName).toBe('Acme Sdn Bhd');
  });
});

// The concurrency checks exercise the owners; this contract pins the routes that must use them.
it('both export routes pass the same explicit snapshot through membership and canonical hydration', async () => {
  const { readFile } = await import('node:fs/promises');
  const balances = await readFile(new URL('../app/admin/leave-config/leave-management/export/route.ts', import.meta.url), 'utf8');
  const records = await readFile(new URL('../app/leave/employee-records/export/route.ts', import.meta.url), 'utf8');
  const hydration = await readFile(new URL('../app/leave/balance-rows/inquiry-data.ts', import.meta.url), 'utf8');
  const rows = await readFile(new URL('../app/leave/balance-rows/rows.ts', import.meta.url), 'utf8');
  for (const route of [balances, records]) {
    expect(route).toContain('leaveInquirySnapshot(session, scopeIds, query, async (tx, inquiry)');
    expect(route).not.toContain('await leaveInquiryContext(');
  }
  expect(balances).toContain('inquiryBalanceFile(session, inquiry, query, locale, tx)');
  expect(records).toContain('leaveInquiryRecordsKeysetPageTx(tx, session, inquiry, query, page)');
  expect(hydration).toContain('leaveInquiryBalancePairsTx(tx, ctx, scope, query, locale)');
  expect(hydration).toContain('employeeBalanceRowsOfManyTx(tx, hydrationContext, typesOf, query.asOf, locale)');
  expect(rows).toContain('readManyOwnLeaveInputsTx(tx, {');
  expect(rows).toContain('leaveBalancesOfManyTx(tx, ctx, employmentIds, locale, { includeHidden: true, includeArchived: true, includeIneligible: true }, inputs)');
  expect(rows).toContain('leaveBalancesTx(opts.tx, ctx, employmentId, locale, balanceOptions, inputs)');
  expect(rows).toContain('leaveEntitlementBreakdownTx(opts.tx, ctx, employmentId, id, asOf, locale, { derivation: true })');
});
