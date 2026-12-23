/**
 * Board a32e894e revision 4, plan points 9 to 12 — THE DELETE RULE OF A LEAVE TYPE.
 *
 *  §1 what is deleted, settings and all: never used; tables only; approval rules only, before and after the conversion,
 *     in every version; an inactive copy. The deletion record keeps what went;
 *  §2 what is not, and the one reason given: records in any company, a leave type whose balance comes from it, employees
 *     entitled today (its table or the default table), Replacement Credit switched on, approval rules of a company the
 *     administrator does not administer. The dialog's answer and the delete's are the same rule;
 *  §3 another company's facts block an administrator who cannot see them, with the reason only: no count, no name;
 *  §4 who may: not an employee, not another tenant, in the service, by a direct DELETE, or by asking the two database
 *     answers. An approval rule version cannot be removed on its own;
 *  §5 an application, or any other write, at the same moment, in both orders;
 *  §6 the Replacement Credit type stays active while a company has it switched on.
 *
 * Fictional data only. "Today" is the HR date owner's.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { withTenant, type SessionContext, type Tx } from '../db/client';
import * as schema from '../db/schema';
import { archiveLeaveType, deleteLeaveType, duplicateLeaveType } from '../core/admin';
import { AdminDeleteForbiddenError } from '../core/admin-delete-guard';
import { requestLeave } from '../core/leave';
import { lockLeaveDependenciesWaitTx, lockLeaveDependencyConfigurationTx } from '../core/leave-dependency-lock';
import {
  LeaveTypeDeleteBlockedError, LeaveTypeGoneError, LeaveTypeJustUsedError, leaveTypeDeleteCheck, type LeaveTypeDeleteBlocker,
} from '../core/leave-type-delete';
import { buildTemplateEntitlementResolver, createEligibilityRule, createEntitlementTemplate } from '../core/entitlement-template';
import { hireEmployee } from '../core/org';
import { todayInKualaLumpur } from '../lib/hr-date';
import { pgSqlState } from '../lib/db-error';
import {
  adminCtx, closeAll, createAppUser, harnessSnapshot, latestEventPayload, migrateTestDb, owner, resetDb, seedBase, type Base,
} from './harness';
import { bookableWeekdays } from './helpers/leave-year-days';

let b: Base;
/** The second company of the tenant, its department, and an administrator of the first company only. */
let otherCompanyId: string;
let otherDepartmentId: string;
let scopedAdmin: SessionContext;
let employee: { ctx: SessionContext; employmentId: string };
const [DAY] = bookableWeekdays(1);
const BANDS = [{ fromYears: 0, toYears: null, days: 3 }];
const uniq = (p: string) => `${p}_${randomUUID().slice(0, 6).toUpperCase()}`;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  const [other] = await owner.db
    .insert(schema.company)
    .values({ tenantId: b.tenantId, legalName: 'Fictional Second Company' })
    .returning({ id: schema.company.id });
  otherCompanyId = other.id;
  const [department] = await owner.db
    .insert(schema.department)
    .values({ tenantId: b.tenantId, companyId: otherCompanyId, name: 'Fictional Second Department' })
    .returning({ id: schema.department.id });
  otherDepartmentId = department.id;
  const [scoped] = await owner.db
    .insert(schema.appUser)
    .values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}` })
    .returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: scoped.id, role: 'hr_admin', companyId: b.companyId });
  scopedAdmin = {
    tenantId: b.tenantId, userId: scoped.id, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: b.companyId }],
    entitlements: harnessSnapshot(b.tenantId),
  };
});

async function hire(companyId = b.companyId, departmentId = b.deptA) {
  const { employmentId, personId } = await hireEmployee(adminCtx(b), {
    person: { fullName: `Fictional ${uniq('Person')}`, primaryEmail: `fic_${randomUUID().slice(0, 8)}@t.local` },
    companyId, departmentId, employmentType: 'full_time', hiredOn: '2020-01-01',
  });
  const ctx: SessionContext = {
    tenantId: b.tenantId, userId: await createAppUser(b.tenantId, personId, 'employee'), personId, roles: ['employee'],
    grants: [{ role: 'employee', companyId: null }], entitlements: harnessSnapshot(b.tenantId),
  };
  return { employmentId, ctx };
}

async function leaveType(extra: Partial<typeof schema.leaveType.$inferInsert> = {}): Promise<string> {
  const [r] = await owner.db
    .insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: uniq('FIC'), name: uniq('Fictional'), paid: true, counting: 'calendar_days', allowNegativeBalance: true, ...extra })
    .returning({ id: schema.leaveType.id });
  return r.id;
}
const row = async (id: string) => (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0];
const table = (leaveTypeId: string, name = uniq('Table')) =>
  createEntitlementTemplate(adminCtx(b), { leaveTypeId, name, serviceBands: BANDS, validFrom: '2026-01-01' });
const ledger = (leaveTypeId: string, employmentId: string) => ({
  tenantId: b.tenantId, employmentId, leaveTypeId, entryType: 'adjustment' as const, days: '1.00', effectiveOn: '2026-01-05', reason: 'fictional',
});
async function approvalRule(leaveTypeId: string, companyIds: string[], versions = 1): Promise<void> {
  const [template] = await owner.db
    .insert(schema.leaveApprovalTemplate)
    .values({ tenantId: b.tenantId, name: uniq('Fictional chain'), levels: ['hr_admin'] })
    .returning({ id: schema.leaveApprovalTemplate.id });
  const lineageId = randomUUID();
  for (let version = 1; version <= versions; version++) {
    await owner.db.insert(schema.leaveApprovalRule).values({
      tenantId: b.tenantId, lineageId, version, leaveTypeId, companyIds, priority: 1, criteria: {}, templateId: template.id,
      supersededAt: version < versions ? new Date() : null,
    });
  }
}
const ruleVersions = async (leaveTypeId: string) =>
  owner.db.select().from(schema.leaveApprovalRule).where(eq(schema.leaveApprovalRule.leaveTypeId, leaveTypeId));
const refusal = (work: Promise<unknown>): Promise<Error> =>
  work.then(() => { throw new Error('expected a refusal, and it went through'); }, (e: unknown) => e as Error);

/** The dialog and the delete give the same answer, and a refused delete leaves the type where it was. */
async function expectBlocked(ctx: SessionContext, id: string, blockers: LeaveTypeDeleteBlocker[]) {
  const verdict = await leaveTypeDeleteCheck(ctx, { leaveTypeId: id });
  expect(verdict?.blockers).toEqual(blockers);
  const e = await refusal(deleteLeaveType(ctx, { id }));
  expect(e).toBeInstanceOf(LeaveTypeDeleteBlockedError);
  expect((e as LeaveTypeDeleteBlockedError).verdict).toEqual(verdict);
  expect(await row(id), 'the refused type is still there').toBeTruthy();
  return verdict!;
}
async function expectDeleted(ctx: SessionContext, id: string) {
  expect((await leaveTypeDeleteCheck(ctx, { leaveTypeId: id }))?.blockers).toEqual([]);
  await deleteLeaveType(ctx, { id });
  expect(await row(id)).toBeUndefined();
}

describe('§1 deleted, with its settings', () => {
  it('a leave type nobody ever used', async () => {
    await expectDeleted(adminCtx(b), await leaveType());
  });

  it('one with entitlement tables that reach nobody, and their selections go too', async () => {
    const id = await leaveType();
    const t = await table(id, 'Fictional table one');
    await createEligibilityRule(adminCtx(b), { name: 'Fictional selection', templateLineageId: t.lineageId, criteria: { companyIds: [otherCompanyId] }, validFrom: '2026-01-01' });
    await expectDeleted(adminCtx(b), id);
    expect(await owner.db.select().from(schema.entitlementTemplate).where(eq(schema.entitlementTemplate.leaveTypeId, id))).toEqual([]);
    expect(await owner.db.select().from(schema.entitlementEligibilityRule).where(eq(schema.entitlementEligibilityRule.templateLineageId, t.lineageId))).toEqual([]);
    expect(await latestEventPayload(b.tenantId, id, 'leave-type.deleted')).toMatchObject({ tables: [{ lineageId: t.lineageId, name: 'Fictional table one' }] });
  });

  it('one with approval rules only: the rows of before the conversion, and every version of after it', async () => {
    const id = await leaveType({ name: 'Fictional Ruled Leave' });
    await owner.db.insert(schema.leaveApprovalPolicy).values({ tenantId: b.tenantId, companyId: b.companyId, leaveTypeId: id, ruleName: 'Fictional old rule' });
    await approvalRule(id, [b.companyId, otherCompanyId], 3);
    const code = (await row(id)).code;
    await expectDeleted(adminCtx(b), id);
    expect(await ruleVersions(id)).toEqual([]);
    expect(await owner.db.select().from(schema.leaveApprovalPolicy).where(eq(schema.leaveApprovalPolicy.leaveTypeId, id))).toEqual([]);
    const payload = (await latestEventPayload(b.tenantId, id, 'leave-type.deleted')) as { approvalRuleVersions: { version: number }[] };
    expect(payload).toMatchObject({ code, name: 'Fictional Ruled Leave', approvalRules: [{ ruleName: 'Fictional old rule' }] });
    expect(payload.approvalRuleVersions.map((v) => v.version)).toEqual([1, 2, 3]);
  });

  it('an inactive copy, though its original is entitled and has records', async () => {
    await hire();
    const source = await leaveType();
    const t = await table(source);
    await owner.db.update(schema.leaveType).set({ defaultEntitlementTemplateLineageId: t.lineageId }).where(eq(schema.leaveType.id, source));
    const copy = await duplicateLeaveType(adminCtx(b), { sourceId: source, code: uniq('COPY'), name: uniq('Fictional copy') });
    expect(copy.tablesCopied).toBe(1);
    await expectBlocked(adminCtx(b), source, ['entitledToday']);
    await expectDeleted(adminCtx(b), copy.id);
  });
});

describe('§2 refused, with the reason', () => {
  it('records, whether the type is active or inactive', async () => {
    const { employmentId } = await hire();
    const id = await leaveType();
    await owner.db.insert(schema.leaveLedger).values(ledger(id, employmentId));
    expect(await expectBlocked(adminCtx(b), id, ['records'])).toMatchObject({ inactive: false });
    await archiveLeaveType(adminCtx(b), { id, archived: true });
    expect(await expectBlocked(adminCtx(b), id, ['records'])).toMatchObject({ inactive: true });
  });

  it('another leave type takes its balance from it, even an inactive one; allowed once that is changed', async () => {
    const id = await leaveType();
    const taker = await leaveType({ name: 'Fictional Caregiver Leave', balanceSourceTypeId: id, archivedAt: new Date() });
    expect(await expectBlocked(adminCtx(b), id, ['balanceSource'])).toMatchObject({ balanceTakers: ['Fictional Caregiver Leave'] });
    expect((await row(taker)).balanceSourceTypeId, 'the other type is not changed behind the administrator').toBe(id);
    await owner.db.update(schema.leaveType).set({ balanceSourceTypeId: null }).where(eq(schema.leaveType.id, taker));
    await expectDeleted(adminCtx(b), id);
  });

  it('employees are entitled today, through a table or the default table; allowed once the type is inactive', async () => {
    await hire();
    const selected = await leaveType();
    const t = await table(selected);
    await createEligibilityRule(adminCtx(b), { name: 'Fictional everyone', templateLineageId: t.lineageId, criteria: {}, validFrom: '2026-01-01' });
    await expectBlocked(adminCtx(b), selected, ['entitledToday']);

    const fallback = await leaveType();
    const d = await table(fallback);
    await table(fallback);
    expect((await leaveTypeDeleteCheck(adminCtx(b), { leaveTypeId: fallback }))?.blockers, 'two tables, and nobody was given either').toEqual([]);
    await owner.db.update(schema.leaveType).set({ defaultEntitlementTemplateLineageId: d.lineageId }).where(eq(schema.leaveType.id, fallback));
    await expectBlocked(adminCtx(b), fallback, ['entitledToday']);

    for (const id of [selected, fallback]) {
      await archiveLeaveType(adminCtx(b), { id, archived: true });
      await expectDeleted(adminCtx(b), id);
    }
  });

  it('the only table of a type without selections is everyone’s, as the engine gives it, until a selection is made', async () => {
    const { employmentId } = await hire();
    const id = await leaveType();
    const only = await table(id);
    const answers = () => withTenant(adminCtx(b), async (tx) => {
      const given = await buildTemplateEntitlementResolver(tx, { employmentIds: [employmentId], leaveTypeIds: [id], asOf: todayInKualaLumpur() });
      return given.winnerFor(employmentId, id)?.templateLineageId ?? null;
    });
    expect(await answers(), 'the engine gives it to an employee nobody selected').toBe(only.lineageId);
    await expectBlocked(adminCtx(b), id, ['entitledToday']);

    // A selection for a company without employees: the engine gives the table to nobody else any more.
    await createEligibilityRule(adminCtx(b), { name: 'Fictional elsewhere', templateLineageId: only.lineageId, criteria: { companyIds: [otherCompanyId] }, validFrom: '2026-01-01' });
    expect(await answers()).toBeNull();
    await expectDeleted(adminCtx(b), id);
  });

  it('every reason that applies is known, the records first', async () => {
    const { employmentId } = await hire();
    const id = await leaveType();
    const t = await table(id);
    await owner.db.update(schema.leaveType).set({ defaultEntitlementTemplateLineageId: t.lineageId }).where(eq(schema.leaveType.id, id));
    await leaveType({ balanceSourceTypeId: id });
    await owner.db.insert(schema.leaveLedger).values(ledger(id, employmentId));
    await expectBlocked(adminCtx(b), id, ['records', 'balanceSource', 'entitledToday']);
  });
});

describe('§3 another company of the tenant', () => {
  it('its records block an administrator who cannot see them, who learns that they exist and nothing more', async () => {
    const { employmentId } = await hire(otherCompanyId, otherDepartmentId);
    const id = await leaveType({ name: 'Fictional Shared Leave' });
    await owner.db.insert(schema.leaveLedger).values(ledger(id, employmentId));
    const seen = await withTenant(scopedAdmin, (tx) => tx.select({ id: schema.leaveLedger.id }).from(schema.leaveLedger).where(eq(schema.leaveLedger.leaveTypeId, id)));
    expect(seen, 'row security hides the record itself').toEqual([]);
    expect(await expectBlocked(scopedAdmin, id, ['records'])).toEqual({
      leaveTypeId: id, name: 'Fictional Shared Leave', inactive: false, blockers: ['records'], balanceTakers: [],
    });
  });

  it('its employees count as entitled; a table for the administrator’s own companies does not reach them', async () => {
    await hire(otherCompanyId, otherDepartmentId);
    const fallback = await leaveType();
    const d = await table(fallback);
    await owner.db.update(schema.leaveType).set({ defaultEntitlementTemplateLineageId: d.lineageId }).where(eq(schema.leaveType.id, fallback));
    await expectBlocked(scopedAdmin, fallback, ['entitledToday']);

    const only = await leaveType();
    await table(only);
    await expectBlocked(scopedAdmin, only, ['entitledToday']);
    await table(only);
    await expectDeleted(scopedAdmin, only);

    const own = await leaveType();
    const t = await table(own);
    await createEligibilityRule(adminCtx(b), { name: 'Fictional own', templateLineageId: t.lineageId, criteria: { companyIds: [b.companyId] }, validFrom: '2026-01-01' });
    await expectDeleted(scopedAdmin, own);

    const theirs = await leaveType();
    const u = await table(theirs);
    await createEligibilityRule(adminCtx(b), { name: 'Fictional theirs', templateLineageId: u.lineageId, criteria: { companyIds: [otherCompanyId] }, validFrom: '2026-01-01' });
    await expectBlocked(scopedAdmin, theirs, ['entitledToday']);
    await archiveLeaveType(adminCtx(b), { id: theirs, archived: true });
    await expectDeleted(scopedAdmin, theirs);
  });

  it('nobody working there any more: the type can go', async () => {
    const { employmentId } = await hire(otherCompanyId, otherDepartmentId);
    await owner.db.update(schema.employment).set({ terminatedOn: '2021-01-31' }).where(eq(schema.employment.id, employmentId));
    const id = await leaveType();
    const d = await table(id);
    await owner.db.update(schema.leaveType).set({ defaultEntitlementTemplateLineageId: d.lineageId }).where(eq(schema.leaveType.id, id));
    await expectDeleted(scopedAdmin, id);
  });

  it('an approval rule naming it, in any version, is for an administrator of every company named', async () => {
    const id = await leaveType();
    await approvalRule(id, [b.companyId], 2);
    const shared = await leaveType();
    await approvalRule(shared, [b.companyId, otherCompanyId], 1);
    await expectBlocked(scopedAdmin, shared, ['approvalRules']);
    expect(await ruleVersions(shared)).toHaveLength(1);
    await expectDeleted(scopedAdmin, id);
    await expectDeleted(adminCtx(b), shared);
  });
});

describe('§4 who may', () => {
  it('an employee is refused by the service, by a direct DELETE, and by the two database answers', async () => {
    employee = await hire();
    const id = await leaveType();
    await expect(deleteLeaveType(employee.ctx, { id })).rejects.toBeInstanceOf(AdminDeleteForbiddenError);
    await expect(leaveTypeDeleteCheck(employee.ctx, { leaveTypeId: id })).rejects.toBeInstanceOf(AdminDeleteForbiddenError);
    const removed = await withTenant(employee.ctx, (tx) => tx.delete(schema.leaveType).where(eq(schema.leaveType.id, id)).returning({ id: schema.leaveType.id }));
    expect(removed, 'row security removes nothing').toEqual([]);
    expect(await row(id)).toBeTruthy();
    for (const ask of [sql`select app.leave_type_record_kinds(${id}::uuid)`, sql`select app.leave_type_reaches_unseen(${id}::uuid, ${todayInKualaLumpur()}::date)`]) {
      expect(pgSqlState(await refusal(withTenant(employee.ctx, (tx) => tx.execute(ask))))).toBe('42501');
    }
    // Positive control: the same direct DELETE by an administrator is what the service does.
    const mine = await withTenant(adminCtx(b), (tx) => tx.delete(schema.leaveType).where(eq(schema.leaveType.id, id)).returning({ id: schema.leaveType.id }));
    expect(mine).toEqual([{ id }]);
  });

  it('an administrator of another tenant finds no such type, and learns nothing about it', async () => {
    const id = await leaveType();
    const elsewhere = await seedBase();
    expect(elsewhere.tenantId).not.toBe(b.tenantId);
    const foreign = adminCtx(elsewhere);
    expect(await leaveTypeDeleteCheck(foreign, { leaveTypeId: id })).toBeNull();
    await expect(deleteLeaveType(foreign, { id })).rejects.toBeInstanceOf(LeaveTypeGoneError);
    for (const ask of [sql`select app.leave_type_record_kinds(${id}::uuid)`, sql`select app.leave_type_reaches_unseen(${id}::uuid, ${todayInKualaLumpur()}::date)`]) {
      expect(pgSqlState(await refusal(withTenant(foreign, (tx) => tx.execute(ask))))).toBe('42501');
    }
    expect(await row(id)).toBeTruthy();
  });

  it('an approval rule version cannot be removed while its leave type stays, nor by an administrator of some of its companies', async () => {
    const id = await leaveType();
    await approvalRule(id, [b.companyId, otherCompanyId], 2);
    const remove = (ctx: SessionContext) =>
      withTenant(ctx, (tx) => tx.delete(schema.leaveApprovalRule).where(eq(schema.leaveApprovalRule.leaveTypeId, id)).returning({ id: schema.leaveApprovalRule.id }));
    expect(await remove(scopedAdmin), 'row security: not all of its companies').toEqual([]);
    expect(pgSqlState(await refusal(remove(adminCtx(b)))), 'the commit is refused').toBe('23001');
    expect(await ruleVersions(id)).toHaveLength(2);
  });

  it('the functions are fixed to their schemas and granted to the application only', async () => {
    const facts = await owner.db.execute<{ fn: string; definer: boolean; path: string; app: boolean; pub: boolean }>(sql`
      select p.oid::regprocedure::text as fn, p.prosecdef as definer, array_to_string(p.proconfig, ',') as path,
             has_function_privilege('ai_hr_app', p.oid, 'EXECUTE') as app,
             exists(select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'app'
       where p.proname in ('leave_type_record_kinds', 'leave_type_reaches_unseen', 'leave_approval_rule_remove_guard') order by 1`);
    const shape = { definer: true, path: 'search_path=pg_catalog, public, pg_temp', pub: false };
    expect([...facts]).toEqual([
      { fn: 'app.leave_approval_rule_remove_guard()', app: false, ...shape },
      { fn: 'app.leave_type_reaches_unseen(uuid,date)', app: true, ...shape },
      { fn: 'app.leave_type_record_kinds(uuid)', app: true, ...shape },
    ]);
  });
});

describe('§5 at the same moment as somebody using it', () => {
  /** A transaction held open until `release`, with its outcome. */
  function hold<T>(ctx: SessionContext | null, work: (tx: Tx) => Promise<T>) {
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const inside = new Promise<void>((r) => { entered = r; });
    const body = async (tx: Tx) => { const out = await work(tx); entered(); await gate; return out; };
    const done: Promise<T> = ctx ? withTenant(ctx, body) : owner.db.transaction(body);
    done.catch(() => entered());
    return { inside, release, done };
  }

  it('an application is being saved: the delete is refused as busy, then because of the application', async () => {
    employee = await hire();
    const id = await leaveType();
    const application = hold(employee.ctx, async (tx) => {
      await lockLeaveDependenciesWaitTx(tx, b.tenantId, [employee.employmentId]);
      await tx.insert(schema.leaveRequest).values({ tenantId: b.tenantId, employmentId: employee.employmentId, leaveTypeId: id, startDate: DAY, endDate: DAY, days: '1.00', status: 'pending' });
    });
    await application.inside;
    expect(await refusal(deleteLeaveType(adminCtx(b), { id }))).toMatchObject({ name: 'LeaveDependencyUnavailable', reason: 'busy' });
    application.release();
    await application.done;
    await expectBlocked(adminCtx(b), id, ['records']);
  });

  it('a delete is being saved: the application waits, then finds the type gone and writes nothing', async () => {
    employee = await hire();
    const id = await leaveType();
    const removal = hold(adminCtx(b), async (tx) => {
      await lockLeaveDependencyConfigurationTx(tx, b.tenantId);
      await tx.delete(schema.leaveType).where(eq(schema.leaveType.id, id));
    });
    await removal.inside;
    const application = refusal(requestLeave(employee.ctx, { employmentId: employee.employmentId, leaveTypeId: id, startDate: DAY, endDate: DAY }));
    await new Promise((r) => setTimeout(r, 200));
    removal.release();
    await removal.done;
    expect(await application).toMatchObject({ name: 'LeaveTypeNotOfferedError' });
    expect(await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.leaveTypeId, id))).toEqual([]);
  });

  it('both pressed together, again and again: never an application without its leave type', async () => {
    employee = await hire();
    const outcomes = new Set<string>();
    for (let round = 0; round < 8; round++) {
      const id = await leaveType();
      const work = [
        () => requestLeave(employee.ctx, { employmentId: employee.employmentId, leaveTypeId: id, startDate: bookableWeekdays(round + 1)[round], endDate: bookableWeekdays(round + 1)[round] }),
        () => deleteLeaveType(adminCtx(b), { id }),
      ];
      const [first, second] = await Promise.allSettled((round % 2 ? work.reverse() : work).map((run) => run()));
      const [applied, deleted] = round % 2 ? [second, first] : [first, second];
      const requests = await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.leaveTypeId, id));
      expect(requests).toHaveLength(applied.status === 'fulfilled' ? 1 : 0);
      expect(!!(await row(id)), 'the type is there exactly when it was not deleted').toBe(deleted.status === 'rejected');
      expect(applied.status === 'fulfilled' && deleted.status === 'fulfilled', 'never both').toBe(false);
      if (applied.status === 'rejected') expect(['LeaveTypeNotOfferedError', 'LeaveDependencyUnavailable']).toContain((applied.reason as Error).name);
      if (deleted.status === 'rejected') expect(['LeaveDependencyUnavailable', 'LeaveTypeDeleteBlockedError', 'LeaveTypeJustUsedError']).toContain((deleted.reason as Error).name);
      outcomes.add(`${applied.status}/${deleted.status}`);
    }
    expect(outcomes.size).toBeGreaterThan(0);
  }, 120_000);

  it('a writer outside the lock, an import say: "just been used", never a database error', async () => {
    const { employmentId } = await hire();
    const id = await leaveType();
    const writer = hold(null, async (tx) => { await tx.insert(schema.leaveLedger).values(ledger(id, employmentId)); });
    await writer.inside;
    const deletion = refusal(deleteLeaveType(adminCtx(b), { id }));
    // The delete has decided and now waits for the writer's row: wait until the database says so.
    await expect.poll(async () => {
      const [w] = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from pg_locks where not granted`);
      return w.n;
    }, { timeout: 10_000 }).toBeGreaterThan(0);
    writer.release();
    await writer.done;
    expect(await deletion).toBeInstanceOf(LeaveTypeJustUsedError);
    expect(await row(id)).toBeTruthy();
    expect(await owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.leaveTypeId, id))).toHaveLength(1);
  }, 60_000);
});

describe('§6 the type Replacement Credit adds to', () => {
  it('cannot be deleted or made inactive while a company has it on, and no second one appears', async () => {
    const id = await leaveType({ code: 'REPLACEMENT', name: 'Fictional Replacement Leave' });
    const types = async () => (await owner.db.select({ id: schema.leaveType.id }).from(schema.leaveType).where(eq(schema.leaveType.tenantId, b.tenantId))).length;
    const before = await types();
    await owner.db.insert(schema.toilPolicy).values({ tenantId: b.tenantId, companyId: otherCompanyId, enabled: true });
    // Seen by an administrator of the first company too: the setting is another company's.
    for (const ctx of [adminCtx(b), scopedAdmin]) {
      await expectBlocked(ctx, id, ['replacementInUse']);
      expect(await refusal(archiveLeaveType(ctx, { id, archived: true }))).toMatchObject({ name: 'LeaveTypeReplacementInUseError', typeName: 'Fictional Replacement Leave' });
    }
    expect((await row(id)).archivedAt).toBeNull();
    expect(await types()).toBe(before);

    await owner.db.update(schema.toilPolicy).set({ enabled: false }).where(eq(schema.toilPolicy.tenantId, b.tenantId));
    await archiveLeaveType(adminCtx(b), { id, archived: true });
    expect((await row(id)).archivedAt).not.toBeNull();
    await expectDeleted(adminCtx(b), id);
  });

  it('another leave type is not affected by Replacement Credit', async () => {
    await leaveType({ code: 'REPLACEMENT', name: 'Fictional Replacement Leave' });
    await owner.db.insert(schema.toilPolicy).values({ tenantId: b.tenantId, companyId: b.companyId, enabled: true });
    const id = await leaveType();
    await archiveLeaveType(adminCtx(b), { id, archived: true });
    await expectDeleted(adminCtx(b), id);
  });
});
