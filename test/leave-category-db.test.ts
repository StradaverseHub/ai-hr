/**
 * Board 030d6d8d (r4) — leave type categories against the migrated database (head, migration 10030 applied).
 *
 *  §A createLeaveType stores the category of the button the type was added from — whatever the name rule would
 *     say — and refuses a missing or forged one without writing anything. The created event records it.
 *  §B nothing after creation moves it: updateLeaveType ignores a posted category; archive and unarchive keep it.
 *  §C the database: a CHECK refuses a forged value, NOT NULL refuses a cleared one, the fill trigger places an
 *     insert that names none (as the application role too) by the one rule, and a category-only change does not
 *     move the rule version while any other edit still does.
 *  §D the SQL rule and lib/leave-category.ts give the same answer, name by name, decided-by included.
 *  §E the product's other writers name the rule's answer: the country catalogue and Replacement Leave.
 *  §F listLeaveTypeCategories reads the tenant's own types, archived included, and nobody else's.
 *  §G THE SNAPSHOT the plan asks for: entitlement, eligibility and approval outputs for one employee and one leave
 *     type are identical under all four categories (the category moved by the operator's data fix path).
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant } from '../db/client';
import { archiveLeaveType, createLeaveType, updateLeaveType } from '../core/admin';
import { listLeaveTypeCategories, leaveEntitlementBreakdown } from '../core/read';
import { hireEmployee, setReportingLine } from '../core/org';
import { previewApprovalChain, previewLeaveTypeApproval } from '../core/leave';
import { assignApprovalTemplate } from '../core/leave-approval-template';
import {
  createEligibilityRule,
  createEntitlementTemplate,
  explainEntitlementEligibilityFor,
  resolveEntitlementForEmployment,
} from '../core/entitlement-template';
import { setToilPolicy } from '../core/toil';
import { seedReferenceDataMY } from '../localization/my/provision';
import { MY_LEAVE_TYPES } from '../localization/my/leave';
import { LEAVE_CATEGORIES, leaveCategoryFor, type LeaveCategory } from '../lib/leave-category';
import {
  adminCtx,
  closeAll,
  entitledCtx,
  latestEventPayload,
  migrateTestDb,
  owner,
  resetDb,
  seedBase,
  setModule,
  type Base,
} from './harness';
import { createStoredTemplate } from './helpers/older-approval-sources';

let b: Base;
const ctx = () => adminCtx(b);
const code = () => `CAT_${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, '')}`;

/** rule_version is a database column the Drizzle schema does not declare (0925), so the row is read in SQL. */
const row = async (id: string) =>
  (
    await owner.client<{ category: string; name: string; ruleVersion: number; archivedAt: Date | null }[]>`
      select category,name,rule_version::int as "ruleVersion",archived_at as "archivedAt" from public.leave_type where id=${id}`
  )[0];

/** A raw insert by the database owner, naming the columns given and nothing else (so an absent category is absent). */
async function ownerInsert(values: { code: string; name: string; role?: string | null; category?: string | null }) {
  const id = randomUUID();
  const cols = ['id', 'tenant_id', 'code', 'name', ...('role' in values ? ['role'] : []), ...('category' in values ? ['category'] : [])];
  const params = [id, b.tenantId, values.code, values.name, ...('role' in values ? [values.role] : []), ...('category' in values ? [values.category] : [])];
  await owner.client.unsafe(
    `insert into public.leave_type(${cols.join(',')}) values(${params.map((_, i) => `$${i + 1}`).join(',')})`,
    params as never,
  );
  return id;
}

beforeAll(async () => {
  await migrateTestDb();
});
afterAll(async () => {
  await closeAll();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
});

describe('§A 030d6d8d · createLeaveType stores the category it was added to', () => {
  it.each(LEAVE_CATEGORIES)('%s: the button decides, not the name', async (category) => {
    // A name the rule would place elsewhere for three of the four, so the stored value can only be the button's.
    const { id } = await createLeaveType(ctx(), { counting: 'calendar_days', category, code: code(), name: `Sick Leave Plus ${category}`, paid: true });
    expect((await row(id)).category).toBe(category);
    expect(await latestEventPayload(b.tenantId, id, 'leave-type.created')).toMatchObject({ category });
  });

  // a32e894e Stage 1 (owner-approved plan) — "+ Add New Leave" asks for no category. An OMITTED category is no longer
  // refused: the insert names none and the trigger leave_type_category_fill stores the rule's answer. A category that
  // IS passed is still checked before anything is written.
  it('a32e894e: an omitted category is filled by the database rule', async () => {
    for (const name of ['Sick Leave Plus', 'Study Leave', 'Fictional Wellness Day']) {
      const { id } = await createLeaveType(ctx(), { counting: 'calendar_days', code: code(), name, paid: true });
      const [{ role }] = await owner.db.select({ role: schema.leaveType.role }).from(schema.leaveType).where(eq(schema.leaveType.id, id));
      expect((await row(id)).category, name).toBe(leaveCategoryFor({ role, name }));
    }
  });

  it('refuses a forged category and writes nothing', async () => {
    const forged: unknown[] = [null, '', 'Statutory', 'special-event', 'archived', ' operational', 1, ['statutory']];
    for (const category of forged) {
      const c = code();
      await expect(
        createLeaveType(ctx(), { counting: 'calendar_days', category: category as LeaveCategory, code: c, name: `Forged ${c}` }),
        JSON.stringify(category) ?? 'undefined',
      ).rejects.toThrow(/Choose the category to add the leave type to/);
      expect(await owner.db.select({ id: schema.leaveType.id }).from(schema.leaveType).where(eq(schema.leaveType.code, c))).toEqual([]);
    }
  });
});

describe('§B 030d6d8d · nothing after creation moves it', () => {
  it('updateLeaveType ignores a posted category, and archive / unarchive keep it', async () => {
    const { id } = await createLeaveType(ctx(), { counting: 'calendar_days', category: 'extended', code: code(), name: 'Caregiver Leave' });
    await updateLeaveType(ctx(), { id, name: 'Annual Caregiver Leave', category: 'statutory' } as never);
    expect(await row(id)).toMatchObject({ name: 'Annual Caregiver Leave', category: 'extended' });
    await archiveLeaveType(ctx(), { id, archived: true });
    expect(await row(id)).toMatchObject({ category: 'extended', archivedAt: expect.anything() });
    await archiveLeaveType(ctx(), { id, archived: false });
    expect(await row(id)).toMatchObject({ category: 'extended', archivedAt: null });
  });
});

describe('§C 030d6d8d · the database keeps it valid', () => {
  it('refuses a forged value and a cleared one', async () => {
    await expect(ownerInsert({ code: code(), name: 'Forged', category: 'Statutory' })).rejects.toMatchObject({ code: '23514' });
    const id = await ownerInsert({ code: code(), name: 'Plain', category: 'extended' });
    await expect(owner.client`update public.leave_type set category='bogus' where id=${id}`).rejects.toMatchObject({ code: '23514' });
    await expect(owner.client`update public.leave_type set category=null where id=${id}`).rejects.toMatchObject({ code: '23502' });
    expect((await row(id)).category).toBe('extended');
  });

  it('places an insert that names no category by the rule, and keeps one that names it', async () => {
    const cases: [Parameters<typeof ownerInsert>[0], LeaveCategory][] = [
      [{ code: code(), name: 'Compassionate Leave' }, 'special_event'],
      [{ code: code(), name: 'Birthday Leave' }, 'operational'],
      [{ code: code(), name: 'Birthday Leave B', role: 'marriage' }, 'special_event'],
      [{ code: code(), name: 'Study Leave', category: null }, 'extended'],
      [{ code: code(), name: 'Study Leave B', category: 'statutory' }, 'statutory'],
    ];
    for (const [values, expected] of cases) expect((await row(await ownerInsert(values))).category, values.name).toBe(expected);
  });

  it('the fill trigger works for the application role (the previous release inserts without the column)', async () => {
    const c = code();
    await withTenant(ctx(), (tx) =>
      tx.execute(sql`insert into public.leave_type(tenant_id,code,name) values(${b.tenantId},${c},'Natural Disaster Leave')`),
    );
    const [created] = await owner.db
      .select({ category: schema.leaveType.category })
      .from(schema.leaveType)
      .where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, c)));
    expect(created.category).toBe('special_event');
    const privileges = await owner.client`select
      has_function_privilege('ai_hr_app','app.leave_type_category_rule(text,text)','EXECUTE') as app_rule,
      has_function_privilege('public','app.leave_type_category_rule(text,text)','EXECUTE') as public_rule,
      has_function_privilege('public','app.leave_type_category_fill()','EXECUTE') as public_fill,
      (select p.prosecdef from pg_proc p where p.oid='app.leave_type_category_fill()'::regprocedure) as fill_definer,
      (select p.provolatile from pg_proc p where p.oid='app.leave_type_category_rule(text,text)'::regprocedure) as rule_volatility`;
    expect([...privileges]).toEqual([{ app_rule: true, public_rule: false, public_fill: false, fill_definer: false, rule_volatility: 'i' }]);
  });

  it('a category-only change keeps the rule version; any other edit still moves it', async () => {
    const { id } = await createLeaveType(ctx(), { counting: 'calendar_days', category: 'operational', code: code(), name: 'Unpaid Leave' });
    const before = (await row(id)).ruleVersion;
    await owner.client`update public.leave_type set category='extended' where id=${id}`;
    expect(await row(id)).toMatchObject({ category: 'extended', ruleVersion: before });
    await owner.client`update public.leave_type set name='Unpaid Leave (renamed)' where id=${id}`;
    expect((await row(id)).ruleVersion).toBe(before + 1);
    await owner.client`update public.leave_type set category='operational', paid=not paid where id=${id}`;
    expect((await row(id)).ruleVersion).toBe(before + 2);
  });
});

describe('§D 030d6d8d · the SQL rule is the lib rule', () => {
  it('gives the same category for every name and role in the matrix, and says which rule decided', async () => {
    const names = [
      'Annual Leave', 'Annual Leave (C)', 'Sick Leave', 'Medical Leave', 'Hospitalisation Leave', 'HOSPITALIZATION',
      'Maternity Leave', 'Paternity Leave', 'Replacement Leave', 'Replacement Leave (in lieu)', 'Unpaid Leave',
      'Emergency Leave', 'Compassionate Leave', 'Marriage Leave', 'Examination Leave', 'Graduation Leave',
      'Natural Disaster Leave', 'Study Leave', 'Caregiver Leave', 'Special Leave', 'Unpaid Sick Leave',
      'Special Marriage Leave', 'Emergency Exam Leave', 'Birthday Leave', 'Cuti Tahunan', 'Cuti Sakit', '特别假', '',
      'SICK Leave', 'SİCK Leave', 'aNnUaL', 'Exams', 'graduate', 'SPECIAL', 'Medic', 'hospital',
    ];
    const roles = [null, 'annual', 'sick', 'hospitalization', 'maternity', 'paternity', 'emergency', 'replacement', 'marriage', 'unpaid', 'toString'];
    const pairs = roles.flatMap((role) => names.map((name) => ({ role, name })));
    const rows = await owner.client<{ i: number; category: string; decided_by: string }[]>`
      select x.i::int as i,r.category,r.decided_by
      from jsonb_array_elements(${JSON.stringify(pairs)}::jsonb) with ordinality as x(v,i)
      cross join lateral app.leave_type_category_rule(x.v->>'role',x.v->>'name') r
      order by x.i`;
    expect(rows).toHaveLength(pairs.length);
    const mismatches = rows
      .map((r) => ({ ...pairs[r.i - 1], sql: r.category, js: leaveCategoryFor(pairs[r.i - 1]) }))
      .filter((r) => r.sql !== r.js);
    expect(mismatches).toEqual([]);
    const decided = (role: string | null, name: string) => rows[pairs.findIndex((p) => p.role === role && p.name === name)].decided_by;
    expect(decided('marriage', 'Birthday Leave')).toBe('role');
    expect(decided(null, 'Exams')).toBe('name');
    expect(decided(null, 'Birthday Leave')).toBe('fallback');
    expect(decided('toString', 'Birthday Leave')).toBe('fallback');
  });
});

describe("§E 030d6d8d · the product's other writers name the rule's answer", () => {
  it("a new tenant's country catalogue is placed as migration 10030 placed an existing one", async () => {
    const [t] = await owner.db
      .insert(schema.tenant)
      .values({ workosOrgId: `org_${randomUUID()}`, name: 'Fictional Category Group' })
      .returning({ id: schema.tenant.id });
    const ids = await owner.db.transaction((tx) => seedReferenceDataMY(tx as never, t.id));
    expect(Object.keys(ids).length).toBe(MY_LEAVE_TYPES.length);
    const rows = await owner.db
      .select({ name: schema.leaveType.name, role: schema.leaveType.role, category: schema.leaveType.category })
      .from(schema.leaveType)
      .where(eq(schema.leaveType.tenantId, t.id));
    expect(rows.length).toBe(MY_LEAVE_TYPES.length);
    for (const r of rows) expect(r.category, r.name).toBe(leaveCategoryFor({ role: null, name: r.name }));
    expect(new Set(rows.map((r) => r.category)).has('statutory')).toBe(true);
  });

  it('Replacement Leave, created when the TOIL policy is switched on, is Operational', async () => {
    await setModule(b.tenantId, 'toil', 'active');
    await setToilPolicy(await entitledCtx(b), {
      companyId: b.companyId,
      enabled: true,
      accrualBasis: 'hours_worked',
      expiryDays: 90,
      onExpiry: 'convert_to_pay',
      allowFirstScheduleEligible: false,
      autoAccrueOnApproval: false,
      carryForwardAtYearEnd: false,
    });
    const rows = await owner.db
      .select({ name: schema.leaveType.name, category: schema.leaveType.category })
      .from(schema.leaveType)
      .where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, 'REPLACEMENT')));
    expect(rows).toEqual([{ name: 'Replacement Leave (in lieu)', category: 'operational' }]);
  });
});

describe('§F 030d6d8d · the rail reader', () => {
  it("reads every one of the tenant's types, archived included, and no other tenant's", async () => {
    const active = await createLeaveType(ctx(), { counting: 'calendar_days', category: 'extended', code: code(), name: 'Study Leave' });
    const archived = await createLeaveType(ctx(), { counting: 'calendar_days', category: 'special_event', code: code(), name: 'Exam Leave', active: false });
    const [other] = await owner.db
      .insert(schema.tenant)
      .values({ workosOrgId: `org_${randomUUID()}`, name: 'Fictional Other Group' })
      .returning({ id: schema.tenant.id });
    const foreign = randomUUID();
    await owner.client`insert into public.leave_type(id,tenant_id,code,name,category) values(${foreign},${other.id},'FOREIGN','Foreign Leave','extended')`;
    const read = await listLeaveTypeCategories(ctx());
    const byId = new Map(read.map((r) => [r.id, r.category]));
    expect(byId.get(active.id)).toBe('extended');
    expect(byId.get(archived.id)).toBe('special_event');
    expect(byId.get(b.annualLeaveTypeId)).toBe('statutory');
    expect(byId.has(foreign)).toBe(false);
    const all = await owner.db.select({ id: schema.leaveType.id }).from(schema.leaveType).where(eq(schema.leaveType.tenantId, b.tenantId));
    expect(read).toHaveLength(all.length);
  });
});

describe('§G 030d6d8d · entitlement, eligibility and approval outputs do not depend on the category', () => {
  it('one employee, one leave type: every output is identical under all four categories', async () => {
    const { id: leaveTypeId } = await createLeaveType(ctx(), { counting: 'calendar_days', category: 'statutory', code: code(), name: 'Medical Leave Plus' });
    const tpl = await createEntitlementTemplate(ctx(), {
      leaveTypeId,
      name: 'Fictional category snapshot table',
      serviceBands: [
        { fromYears: 0, toYears: 2, days: 14 },
        { fromYears: 2, toYears: null, days: 18 },
      ],
      validFrom: '2026-01-01',
    });
    await createEligibilityRule(ctx(), {
      name: 'Fictional category snapshot rule',
      templateLineageId: tpl.lineageId,
      criteria: {} as never,
      validFrom: '2026-01-01',
    });
    const hire = (fullName: string) =>
      hireEmployee(ctx(), {
        person: { fullName, primaryEmail: `cat_${randomUUID().slice(0, 8)}@t.local` },
        companyId: b.companyId,
        departmentId: b.deptA,
        employmentType: 'full_time',
        hiredOn: '2023-03-01',
      });
    const subject = await hire('Fictional Subject');
    const manager = await hire('Fictional Superior');
    await setReportingLine(ctx(), {
      subordinateEmploymentId: subject.employmentId,
      managerEmploymentId: manager.employmentId,
      lineType: 'administrative',
      validFrom: '2023-03-01',
    });
    const { id: templateId } = await createStoredTemplate(ctx(), {
      name: 'Fictional category snapshot chain',
      description: null,
      levels: ['direct_manager', 'hr_admin'],
    });
    await assignApprovalTemplate(ctx(), { templateId, companyIds: [b.companyId], leaveTypeIds: [leaveTypeId] });

    const asOf = '2026-06-30';
    const p = { employmentId: subject.employmentId, leaveTypeId, asOf };
    const snapshot = async () => ({
      resolved: await withTenant(ctx(), (tx) => resolveEntitlementForEmployment(tx, p)),
      explained: await explainEntitlementEligibilityFor(ctx(), p),
      breakdown: await leaveEntitlementBreakdown(ctx(), subject.employmentId, leaveTypeId, asOf, 'en'),
      chain: await previewApprovalChain(ctx(), { employmentId: subject.employmentId, leaveTypeId, days: 2 }),
      approval: await previewLeaveTypeApproval(ctx(), { employmentId: subject.employmentId, leaveTypeId, days: 2 }),
      ruleVersion: (await row(leaveTypeId)).ruleVersion,
    });

    const first = await snapshot();
    // Non-empty outputs, so equality below is about real answers rather than nulls.
    expect(first.resolved).not.toBeNull();
    expect(first.breakdown).not.toBeNull();
    expect(first.chain).not.toBeNull();
    expect(first.approval).not.toBeNull();
    expect(JSON.stringify(first.explained)).toContain('Fictional category snapshot rule');

    for (const category of LEAVE_CATEGORIES.filter((c) => c !== 'statutory')) {
      // The support path of the ADR: an operator's one-row data fix.
      await owner.client`update public.leave_type set category=${category} where id=${leaveTypeId}`;
      expect((await row(leaveTypeId)).category).toBe(category);
      expect(await snapshot(), category).toEqual(first);
    }
  });
});
