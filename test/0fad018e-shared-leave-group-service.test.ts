/**
 * 0fad018e — what the Shared Leave Groups pages read and save (core/leave-shared-group.ts and the page's two actions), on
 * the real database under row security, with fictional data.
 *
 *  §1 the save rules: a name already used in other capitals or spacing, a leave type in another group (both named), fewer
 *     than two types, a type that is unknown, archived or another tenant's;
 *  §2 an edit: nothing written when nothing changed, an archived member kept, a blank maximum and description cleared,
 *     what the audit records;
 *  §3 delete: refused with the number while pending or approved leave of this year or later counts, allowed when only last
 *     year's, rejected or cancelled leave does, and refused for an administrator of some companies who cannot see the rest;
 *  §4 the list: search by group or leave type, every sort, and pages that neither repeat nor miss a group;
 *  §5 the form's data: the archived member, the holder of a taken type, the number of applications;
 *  §6 the actions: a forged post by a non-administrator is sent away and writes nothing; a refusal comes back against the
 *     field it is about; another tenant's group cannot be read, saved or deleted.
 *
 * The limits themselves are the leave engine's and did not change: test/combined-leave-limit.test.ts and its siblings.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => ({
  getLocale: async () => 'en',
  getTranslations: async () => (key: string, values?: Record<string, unknown>) => `${key}${values ? JSON.stringify(values) : ''}`,
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { deleteLeaveSharedGroupAction, saveLeaveSharedGroupAction } from '../app/admin/leave-config/shared-groups/actions';
import {
  createLeaveSharedGroup,
  deleteLeaveSharedGroup,
  leaveSharedGroupForm,
  leaveSharedGroupName,
  leaveSharedGroupsPage,
  listLeaveSharedGroups,
  updateLeaveSharedGroup,
  SHARED_GROUP_SORTS,
  type LeaveSharedGroupInput,
} from '../core/leave-shared-group';
import { hireEmployee } from '../core/org';
import { todayInKualaLumpur } from '../lib/hr-date';
import { SHARED_GROUPS_PAGE_SIZE } from '../lib/leave-shared-group-rules';
import { adminCtx, closeAll, entitledCtx, latestEventPayload, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  state.session = adminCtx(b);
});

const YEAR = Number(todayInKualaLumpur().slice(0, 4));

async function leaveType(name: string, over: { tenantId?: string; archived?: boolean } = {}): Promise<string> {
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({
      tenantId: over.tenantId ?? b.tenantId,
      code: `SLG${randomUUID().slice(0, 6).toUpperCase()}`,
      name,
      paid: true,
      counting: 'calendar_days',
      archivedAt: over.archived ? new Date('2020-01-01T00:00:00Z') : null,
    })
    .returning({ id: schema.leaveType.id });
  return row.id;
}
const archive = (id: string) =>
  owner.db.update(schema.leaveType).set({ archivedAt: new Date('2020-01-01T00:00:00Z') }).where(eq(schema.leaveType.id, id));

/** Compassionate, Marriage, Paternity and Study: fictional members to choose from. */
async function types() {
  return {
    comp: await leaveType('Compassionate Leave'),
    marr: await leaveType('Marriage Leave'),
    pat: await leaveType('Paternity Leave'),
    study: await leaveType('Study Leave'),
  };
}
const group = (leaveTypeIds: string[], over: Partial<LeaveSharedGroupInput> = {}): LeaveSharedGroupInput => ({
  name: 'Special Leave',
  description: 'Approved special circumstances',
  totalLimitDays: 10,
  maxDaysPerApplication: 3,
  essPlacement: 'primary',
  leaveTypeIds,
  ...over,
});
const events = async (groupId: string) =>
  (await owner.db
    .select({ type: schema.domainEvent.eventType })
    .from(schema.domainEvent)
    .where(and(eq(schema.domainEvent.tenantId, b.tenantId), eq(schema.domainEvent.aggregateId, groupId)))
    .orderBy(schema.domainEvent.sequence)).map((e) => e.type);

async function employee(companyId = b.companyId, departmentId: string = b.deptA): Promise<{ employmentId: string; personId: string }> {
  return hireEmployee(adminCtx(b), {
    person: { fullName: 'Fictional Aisyah', primaryEmail: `${randomUUID()}@fixture.test` },
    companyId,
    departmentId,
    employmentType: 'full_time',
    hiredOn: '2020-01-01',
  });
}
type Status = 'pending' | 'approved' | 'rejected' | 'cancelled';
const applied = (employmentId: string, leaveTypeId: string, startDate: string, status: Status) =>
  owner.db.insert(schema.leaveRequest).values({ tenantId: b.tenantId, employmentId, leaveTypeId, startDate, endDate: startDate, days: '1', status });

/** An administrator whose role covers the given companies only. */
async function administratorOf(companyIds: string[]): Promise<SessionContext> {
  const { personId } = await employee();
  const [user] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId }).returning({ id: schema.appUser.id });
  const grants = companyIds.map((companyId) => ({ role: 'hr_admin' as const, companyId }));
  await owner.db.insert(schema.roleAssignment).values(grants.map((g) => ({ tenantId: b.tenantId, appUserId: user.id, ...g })));
  return { ...(await entitledCtx(b, ['hr_admin'])), userId: user.id, personId, roles: ['hr_admin'], grants } as SessionContext;
}
async function secondCompany() {
  const [company] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Second Sdn Bhd' }).returning({ id: schema.company.id });
  const [department] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: company.id, name: 'Fictional Sales' }).returning({ id: schema.department.id });
  return { companyId: company.id, departmentId: department.id };
}

describe('§1 what a save refuses', () => {
  it('a name already used, whatever its capitals and spacing; the stored name is in the refusal', async () => {
    const t = await types();
    await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr], { name: '  Special  Leave ' }));
    await expect(createLeaveSharedGroup(adminCtx(b), group([t.pat, t.study], { name: 'SPECIAL LEAVE' }))).rejects.toMatchObject({
      name: 'LeaveSharedGroupNameTakenError',
      groupName: 'Special  Leave',
    });
    expect(await listLeaveSharedGroups(adminCtx(b))).toHaveLength(1);
    // A different name is a different group.
    await createLeaveSharedGroup(adminCtx(b), group([t.pat, t.study], { name: 'Special Leave 2' }));
    expect(await listLeaveSharedGroups(adminCtx(b))).toHaveLength(2);
  });

  it('a leave type in another group, naming the type and that group', async () => {
    const t = await types();
    await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr], { name: 'Family Care' }));
    await expect(createLeaveSharedGroup(adminCtx(b), group([t.marr, t.study]))).rejects.toMatchObject({
      name: 'LeaveTypeAlreadyGroupedError',
      leaveTypeName: 'Marriage Leave',
      groupName: 'Family Care',
    });
    const other = await createLeaveSharedGroup(adminCtx(b), group([t.pat, t.study]));
    await expect(updateLeaveSharedGroup(adminCtx(b), { id: other.id, ...group([t.pat, t.study, t.comp]) })).rejects.toMatchObject({ groupName: 'Family Care' });
    const rows = await listLeaveSharedGroups(adminCtx(b));
    expect(rows.map((r) => [r.name, [...r.leaveTypeIds].sort()])).toEqual([
      ['Family Care', [t.comp, t.marr].sort()],
      ['Special Leave', [t.pat, t.study].sort()],
    ]);
  });

  it('fewer than two leave types, counting a repeated one once', async () => {
    const t = await types();
    for (const ids of [[], [t.comp], [t.comp, t.comp]])
      await expect(createLeaveSharedGroup(adminCtx(b), group(ids))).rejects.toMatchObject({ field: 'leaveTypeIds', reason: 'tooFewTypes' });
    expect(await listLeaveSharedGroups(adminCtx(b))).toEqual([]);
  });

  it("a leave type that is unknown, not an id, archived, or another tenant's", async () => {
    const t = await types();
    const other = await seedBase();
    const foreign = await leaveType('Other Tenant Leave', { tenantId: other.tenantId });
    const old = await leaveType('Retired Leave', { archived: true });
    for (const id of [randomUUID(), 'not-an-id', foreign, old])
      await expect(createLeaveSharedGroup(adminCtx(b), group([t.comp, id])), id).rejects.toMatchObject({ field: 'leaveTypeIds', reason: 'typeUnavailable' });
    expect(await listLeaveSharedGroups(adminCtx(b))).toEqual([]);
    expect(await owner.db.select().from(schema.leaveSharedGroupMember).where(eq(schema.leaveSharedGroupMember.leaveTypeId, foreign))).toEqual([]);
  });

  it.each([
    [{ name: '   ' }, 'name', 'nameRequired'],
    [{ name: 'x'.repeat(121) }, 'name', 'nameTooLong'],
    [{ description: 'x'.repeat(501) }, 'description', 'descriptionTooLong'],
    [{ totalLimitDays: null }, 'totalLimitDays', 'limitRequired'],
    [{ totalLimitDays: 0.001 }, 'totalLimitDays', 'limitNotPositive'],
    [{ totalLimitDays: 1000 }, 'totalLimitDays', 'limitTooLarge'],
    [{ maxDaysPerApplication: 0 }, 'maxDaysPerApplication', 'maxNotPositive'],
    [{ maxDaysPerApplication: Number.NaN }, 'maxDaysPerApplication', 'maxNotPositive'],
  ] as const)('%j', async (over, field, reason) => {
    const t = await types();
    await expect(createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr], over))).rejects.toMatchObject({ field, reason });
    expect(await listLeaveSharedGroups(adminCtx(b))).toEqual([]);
  });

  it('a new group starts Hidden unless a placement is chosen, and an unknown one is Hidden', async () => {
    const t = await types();
    await createLeaveSharedGroup(adminCtx(b), { name: 'Quiet', totalLimitDays: 5, leaveTypeIds: [t.comp, t.marr] });
    await createLeaveSharedGroup(adminCtx(b), group([t.pat, t.study], { name: 'Tampered', essPlacement: 'everywhere' }));
    expect((await listLeaveSharedGroups(adminCtx(b))).map((r) => r.essPlacement)).toEqual(['hidden', 'hidden']);
  });
});

describe('§2 an edit', () => {
  it('saved without a change writes nothing and records nothing', async () => {
    const t = await types();
    const { id } = await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr]));
    const stored = () => owner.db.select().from(schema.leaveSharedGroup).where(eq(schema.leaveSharedGroup.id, id));
    const before = await stored();
    const opened = (await leaveSharedGroupForm(adminCtx(b), id))!.group!;
    await updateLeaveSharedGroup(adminCtx(b), { ...opened, id });
    expect(await stored()).toEqual(before);
    expect(await events(id)).toEqual(['leave-shared-group.created']);
  });

  it('keeps a member archived since, until it is removed, and does not take it back', async () => {
    const t = await types();
    const { id } = await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr, t.pat]));
    await archive(t.pat);
    await updateLeaveSharedGroup(adminCtx(b), { id, ...group([t.comp, t.marr, t.pat], { totalLimitDays: 12 }) });
    const [kept] = await listLeaveSharedGroups(adminCtx(b));
    expect(kept.totalLimitDays).toBe(12);
    expect([...kept.leaveTypeIds].sort()).toEqual([t.comp, t.marr, t.pat].sort());
    await updateLeaveSharedGroup(adminCtx(b), { id, ...group([t.comp, t.marr]) });
    await expect(updateLeaveSharedGroup(adminCtx(b), { id, ...group([t.comp, t.marr, t.pat]) })).rejects.toMatchObject({ reason: 'typeUnavailable' });
  });

  it('a blank maximum and a blank description clear them, and the audit has both sides', async () => {
    const t = await types();
    const { id } = await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr]));
    await updateLeaveSharedGroup(adminCtx(b), { id, ...group([t.marr, t.study], { name: 'Special', description: '  ', maxDaysPerApplication: null, essPlacement: 'hidden' }) });
    const saved = (await leaveSharedGroupForm(adminCtx(b), id))!.group!;
    expect(saved).toMatchObject({ id, name: 'Special', description: null, totalLimitDays: 10, maxDaysPerApplication: null, essPlacement: 'hidden' });
    expect([...saved.leaveTypeIds].sort()).toEqual([t.marr, t.study].sort());
    expect(await latestEventPayload(b.tenantId, id, 'leave-shared-group.updated')).toEqual({
      name: 'Special',
      before: {
        name: 'Special Leave', description: 'Approved special circumstances', totalLimitDays: '10.00', maxDaysPerApplication: '3.00',
        essPlacement: 'primary', leaveTypeIds: [t.comp, t.marr].sort(),
      },
      after: { name: 'Special', description: null, totalLimitDays: '10.00', maxDaysPerApplication: null, essPlacement: 'hidden', leaveTypeIds: [t.marr, t.study].sort() },
    });
  });

  it('a group can be saved under its own name in other capitals, but not under another group\'s', async () => {
    const t = await types();
    const { id } = await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr]));
    await createLeaveSharedGroup(adminCtx(b), group([t.pat, t.study], { name: 'Family Care' }));
    await updateLeaveSharedGroup(adminCtx(b), { id, ...group([t.comp, t.marr], { name: 'SPECIAL leave' }) });
    expect(await leaveSharedGroupName(adminCtx(b), id)).toBe('SPECIAL leave');
    await expect(updateLeaveSharedGroup(adminCtx(b), { id, ...group([t.comp, t.marr], { name: 'family  care' }) })).rejects.toMatchObject({ groupName: 'Family Care' });
  });
});

describe('§3 delete', () => {
  it('is refused with the number while pending or approved leave of this year or later counts', async () => {
    const t = await types();
    const { id } = await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr]));
    const { employmentId } = await employee();
    await applied(employmentId, t.comp, `${YEAR}-01-01`, 'pending');
    await applied(employmentId, t.marr, `${YEAR}-12-31`, 'approved');
    await applied(employmentId, t.marr, `${YEAR + 1}-02-01`, 'approved');
    // Not counted: last year's, a refused, a cancelled, and leave of a type outside the group.
    await applied(employmentId, t.comp, `${YEAR - 1}-12-31`, 'approved');
    await applied(employmentId, t.comp, `${YEAR}-03-01`, 'rejected');
    await applied(employmentId, t.comp, `${YEAR}-03-02`, 'cancelled');
    await applied(employmentId, t.study, `${YEAR}-03-03`, 'approved');
    await expect(deleteLeaveSharedGroup(adminCtx(b), { id })).rejects.toMatchObject({ name: 'LeaveSharedGroupInUseError', groupName: 'Special Leave', applications: 3 });
    expect((await leaveSharedGroupForm(adminCtx(b), id))!.applications).toBe(3);
    expect(await listLeaveSharedGroups(adminCtx(b))).toHaveLength(1);
    expect(await events(id)).toEqual(['leave-shared-group.created']);
  });

  it("is allowed when only last year's, rejected or cancelled leave exists; the leave types and the leave stay", async () => {
    const t = await types();
    const { id } = await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr]));
    const { employmentId } = await employee();
    await applied(employmentId, t.comp, `${YEAR - 1}-12-31`, 'approved');
    await applied(employmentId, t.comp, `${YEAR}-03-01`, 'rejected');
    await applied(employmentId, t.marr, `${YEAR}-03-02`, 'cancelled');
    expect(await deleteLeaveSharedGroup(adminCtx(b), { id })).toEqual({ name: 'Special Leave' });
    expect(await listLeaveSharedGroups(adminCtx(b))).toEqual([]);
    expect(await owner.db.select().from(schema.leaveSharedGroupMember).where(eq(schema.leaveSharedGroupMember.groupId, id))).toEqual([]);
    const kept = await owner.db.select({ id: schema.leaveType.id, archivedAt: schema.leaveType.archivedAt }).from(schema.leaveType).where(eq(schema.leaveType.id, t.comp));
    expect(kept).toEqual([{ id: t.comp, archivedAt: null }]);
    expect(await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, employmentId))).toHaveLength(3);
    expect(await latestEventPayload(b.tenantId, id, 'leave-shared-group.deleted')).toMatchObject({ name: 'Special Leave', before: { totalLimitDays: '10.00' }, after: null });
    // The types are free again.
    await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr]));
  });

  it('an administrator of some companies cannot delete it over leave they cannot see', async () => {
    const t = await types();
    const { id } = await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr]));
    const second = await secondCompany();
    const elsewhere = await employee(second.companyId, second.departmentId);
    await applied(elsewhere.employmentId, t.comp, `${YEAR}-05-04`, 'approved');
    const scoped = await administratorOf([b.companyId]);
    expect((await leaveSharedGroupForm(scoped, id))!.applications, 'the leave is out of their sight').toBe(0);
    await expect(deleteLeaveSharedGroup(scoped, { id })).rejects.toMatchObject({ name: 'LeaveSharedGroupOtherCompaniesError', groupName: 'Special Leave' });
    expect(await listLeaveSharedGroups(adminCtx(b))).toHaveLength(1);

    // One who administers every company, each by a role of its own, sees it, and may delete once nothing counts.
    const every = await administratorOf([b.companyId, second.companyId]);
    await expect(deleteLeaveSharedGroup(every, { id })).rejects.toMatchObject({ applications: 1 });
    await owner.db.update(schema.leaveRequest).set({ status: 'cancelled' }).where(eq(schema.leaveRequest.employmentId, elsewhere.employmentId));
    await expect(deleteLeaveSharedGroup(scoped, { id }), 'still not known to them').rejects.toMatchObject({ name: 'LeaveSharedGroupOtherCompaniesError' });
    expect(await deleteLeaveSharedGroup(every, { id })).toEqual({ name: 'Special Leave' });
  });
});

describe('§4 the list', () => {
  /** 45 groups of two types each, so three pages, with ties in every column but the name. */
  async function many() {
    const pairs = Array.from({ length: 45 }, (_, i) => String(i).padStart(2, '0'));
    const members = await owner.db
      .insert(schema.leaveType)
      .values(pairs.flatMap((n) => ['A', 'B'].map((side) => ({ tenantId: b.tenantId, code: `M${n}${side}${randomUUID().slice(0, 4)}`, name: `Fictional ${n}${side}`, paid: true, counting: 'calendar_days' as const }))))
      .returning({ id: schema.leaveType.id, name: schema.leaveType.name });
    const groups = await owner.db
      .insert(schema.leaveSharedGroup)
      .values(pairs.map((n, i) => ({
        tenantId: b.tenantId, name: `Group ${n}`, totalLimitDays: String((i % 4) + 1), maxDaysPerApplication: i % 3 === 0 ? null : String((i % 3) + 1),
        essPlacement: (['primary', 'secondary', 'hidden'] as const)[i % 3],
      })))
      .returning({ id: schema.leaveSharedGroup.id, name: schema.leaveSharedGroup.name });
    const byName = new Map(members.map((m) => [m.name, m.id]));
    await owner.db.insert(schema.leaveSharedGroupMember).values(
      groups.flatMap((g) => ['A', 'B'].map((side) => ({ tenantId: b.tenantId, groupId: g.id, leaveTypeId: byName.get(`Fictional ${g.name.slice(6)}${side}`)! }))),
    );
  }

  it('finds a group by its own name or by one of its leave types, in any capitals, and reads % and _ as typed', async () => {
    const t = await types();
    await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr]));
    await createLeaveSharedGroup(adminCtx(b), group([t.pat, t.study], { name: 'Family 100%' }));
    const found = async (search: string) => (await leaveSharedGroupsPage(adminCtx(b), { search })).rows.map((r) => r.name);
    expect(await found('')).toEqual(['Family 100%', 'Special Leave']);
    expect(await found('SPECIAL')).toEqual(['Special Leave']);
    expect(await found('  study ')).toEqual(['Family 100%']);
    expect(await found('marriage')).toEqual(['Special Leave']);
    expect(await found('0%')).toEqual(['Family 100%']);
    expect(await found('_')).toEqual([]);
    expect(await leaveSharedGroupsPage(adminCtx(b), { search: 'nothing like it' })).toEqual({ rows: [], total: 0, from: 0, hasPrevious: false, hasNext: false });
  });

  it('shows a row as the page prints it, the archived member marked', async () => {
    const t = await types();
    await createLeaveSharedGroup(adminCtx(b), group([t.marr, t.comp], { maxDaysPerApplication: null, totalLimitDays: 7.5 }));
    await archive(t.marr);
    const page = await leaveSharedGroupsPage(adminCtx(b));
    expect(page).toEqual({
      rows: [{
        id: page.rows[0].id, name: 'Special Leave', description: 'Approved special circumstances', totalLimitDays: 7.5, maxDaysPerApplication: null, essPlacement: 'primary',
        leaveTypes: [{ name: 'Compassionate Leave', archived: false }, { name: 'Marriage Leave', archived: true }],
      }],
      total: 1, from: 1, hasPrevious: false, hasNext: false,
    });
  });

  it('every sort, both ways, pages through all the groups once, forwards and back', async () => {
    await many();
    // What each column must be ordered by, worked out from the rows themselves.
    const place = { primary: 1, secondary: 2, hidden: 3 };
    type Row = Awaited<ReturnType<typeof leaveSharedGroupsPage>>['rows'][number];
    const value: Record<(typeof SHARED_GROUP_SORTS)[number], (r: Row) => number | string> = {
      name: (r) => r.name.toLowerCase(),
      allowance: (r) => r.totalLimitDays,
      types: (r) => r.leaveTypes.length,
      maximum: (r) => r.maxDaysPerApplication ?? Number.POSITIVE_INFINITY,
      display: (r) => place[r.essPlacement],
    };
    const compare = (x: number | string, y: number | string) => (x < y ? -1 : x > y ? 1 : 0);
    for (const sort of SHARED_GROUP_SORTS) {
      for (const descending of [false, true]) {
        const label = `${sort} ${descending ? 'descending' : 'ascending'}`;
        const pages = [await leaveSharedGroupsPage(adminCtx(b), { sort, descending })];
        while (pages.at(-1)!.hasNext) pages.push(await leaveSharedGroupsPage(adminCtx(b), { sort, descending, after: pages.at(-1)!.rows.at(-1)!.id }));
        expect(pages.map((p) => [p.from, p.rows.length, p.total, p.hasPrevious, p.hasNext]), label).toEqual([
          [1, SHARED_GROUPS_PAGE_SIZE, 45, false, true], [21, SHARED_GROUPS_PAGE_SIZE, 45, true, true], [41, 5, 45, true, false],
        ]);
        const rows = pages.flatMap((p) => p.rows);
        expect(new Set(rows.map((r) => r.id)).size, label).toBe(45);
        const expected = [...rows].sort((x, y) => (descending ? -1 : 1) * compare(value[sort](x), value[sort](y)) || compare(x.name, y.name));
        expect(rows.map((r) => r.name), label).toEqual(expected.map((r) => r.name));
        // Back from the last page is the page before it.
        const back = await leaveSharedGroupsPage(adminCtx(b), { sort, descending, before: pages[2].rows[0].id });
        expect(back, label).toEqual(pages[1]);
        expect(await leaveSharedGroupsPage(adminCtx(b), { sort, descending, before: pages[1].rows[0].id }), label).toEqual(pages[0]);
      }
    }
  });

  it('an address that points at a group that is gone opens the first page', async () => {
    await many();
    const first = await leaveSharedGroupsPage(adminCtx(b));
    expect(await leaveSharedGroupsPage(adminCtx(b), { after: randomUUID() })).toEqual(first);
    expect(await leaveSharedGroupsPage(adminCtx(b), { before: "x' or 1=1" })).toEqual(first);
  });
});

describe('§5 what the form opens with', () => {
  it('Create offers the active leave types by name, each taken one with its group', async () => {
    const t = await types();
    await leaveType('Retired Leave', { archived: true });
    await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr], { name: 'Family Care' }));
    const data = (await leaveSharedGroupForm(adminCtx(b), null))!;
    expect(data.group).toBeNull();
    expect(data.applications).toBe(0);
    expect(data.leaveTypes.map((o) => [o.name, o.heldBy, o.archived])).toEqual([
      ['Annual Leave', null, false], ['Compassionate Leave', 'Family Care', false], ['Marriage Leave', 'Family Care', false], ['Paternity Leave', null, false], ['Study Leave', null, false],
    ]);
  });

  it("Edit never disables the group's own members, and includes its archived one", async () => {
    const t = await types();
    const { id } = await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr]));
    await createLeaveSharedGroup(adminCtx(b), group([t.pat, t.study], { name: 'Family Care' }));
    await archive(t.marr);
    await archive(t.study);
    const data = (await leaveSharedGroupForm(adminCtx(b), id))!;
    expect([...data.group!.leaveTypeIds].sort()).toEqual([t.comp, t.marr].sort());
    expect(data.leaveTypes.map((o) => [o.name, o.heldBy, o.archived])).toEqual([
      ['Annual Leave', null, false], ['Compassionate Leave', null, false], ['Marriage Leave', null, true], ['Paternity Leave', 'Family Care', false],
    ]);
  });
});

describe('§6 the actions', () => {
  const form = (entries: [string, string][]) => {
    const fd = new FormData();
    for (const [key, value] of entries) fd.append(key, value);
    return fd;
  };
  const posted = (ids: string[], over: Record<string, string> = {}) => {
    const values = { name: 'Special Leave', description: '', totalLimitDays: '10', maxDaysPerApplication: '', essPlacement: 'hidden', ...over };
    return form([...Object.entries(values), ...ids.map((id): [string, string] => ['leaveTypeIds', id])]);
  };

  it('save creates, then edits by id, and an empty maximum is no limit', async () => {
    const t = await types();
    const created = await saveLeaveSharedGroupAction(posted([t.comp, t.marr], { maxDaysPerApplication: '3' }));
    if (!created.ok) throw new Error('the group was not created');
    expect(await listLeaveSharedGroups(adminCtx(b))).toMatchObject([{ id: created.id, maxDaysPerApplication: 3 }]);
    expect(await saveLeaveSharedGroupAction(posted([t.comp, t.marr], { id: created.id, totalLimitDays: '7.5' }))).toEqual({ ok: true, id: created.id });
    expect(await listLeaveSharedGroups(adminCtx(b))).toMatchObject([{ id: created.id, totalLimitDays: 7.5, maxDaysPerApplication: null }]);
    expect(await deleteLeaveSharedGroupAction(form([['id', created.id]]))).toEqual({ ok: true, name: 'Special Leave' });
    expect(await deleteLeaveSharedGroupAction(form([['id', created.id]]))).toEqual({ ok: false, message: 'errorNotFound' });
  });

  it('a refusal comes back against the field it is about', async () => {
    const t = await types();
    await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr], { name: 'Family Care' }));
    expect(await saveLeaveSharedGroupAction(posted([t.pat, t.study], { name: 'FAMILY care' }))).toEqual({ ok: false, errors: { name: 'errorNameTaken{"name":"Family Care"}' } });
    expect(await saveLeaveSharedGroupAction(posted([t.pat, t.marr]))).toEqual({
      ok: false, errors: { leaveTypeIds: 'errorAlreadyGrouped{"type":"Marriage Leave","group":"Family Care"}' },
    });
    expect(await saveLeaveSharedGroupAction(posted([t.pat, t.study], { totalLimitDays: 'ten' }))).toEqual({ ok: false, errors: { totalLimitDays: 'issue.limitNotPositive{"max":0}' } });
    expect(await saveLeaveSharedGroupAction(posted([t.pat, t.study], { id: randomUUID() }))).toEqual({ ok: false, errors: { form: 'errorNotFound' } });
    expect(await listLeaveSharedGroups(adminCtx(b))).toHaveLength(1);
  });

  it('a delete that is refused says how many applications count', async () => {
    const t = await types();
    const { id } = await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr]));
    const { employmentId } = await employee();
    await applied(employmentId, t.comp, `${YEAR}-06-01`, 'pending');
    expect(await deleteLeaveSharedGroupAction(form([['id', id]]))).toEqual({ ok: false, message: 'deleteInUse{"count":1}' });
  });

  it('a forged post by someone who is not an administrator is sent away and writes nothing; the service refuses them too', async () => {
    const t = await types();
    const { id } = await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr]));
    const before = await listLeaveSharedGroups(adminCtx(b));
    for (const role of ['employee', 'manager', 'payroll_partner'] as const) {
      const ctx = { tenantId: b.tenantId, userId: b.adminUserId, roles: [role] } as SessionContext;
      state.session = ctx;
      await expect(saveLeaveSharedGroupAction(posted([t.pat, t.study], { name: 'Forged' })), role).rejects.toThrow('NEXT_REDIRECT /');
      await expect(saveLeaveSharedGroupAction(posted([t.pat, t.study], { id })), role).rejects.toThrow('NEXT_REDIRECT /');
      await expect(deleteLeaveSharedGroupAction(form([['id', id]])), role).rejects.toThrow('NEXT_REDIRECT /');
      const refused = { name: 'LeaveSharedGroupAdminRequiredError' };
      await expect(createLeaveSharedGroup(ctx, group([t.pat, t.study], { name: 'Forged' })), role).rejects.toMatchObject(refused);
      await expect(updateLeaveSharedGroup(ctx, { id, ...group([t.pat, t.study]) }), role).rejects.toMatchObject(refused);
      await expect(deleteLeaveSharedGroup(ctx, { id }), role).rejects.toMatchObject(refused);
      await expect(leaveSharedGroupsPage(ctx), role).rejects.toMatchObject(refused);
      await expect(leaveSharedGroupForm(ctx, id), role).rejects.toMatchObject(refused);
    }
    expect(await listLeaveSharedGroups(adminCtx(b))).toEqual(before);
  });

  it("another tenant's group cannot be read, saved or deleted, and its name is free to use", async () => {
    const other = await seedBase();
    const foreignTypes = [await leaveType('Other A', { tenantId: other.tenantId }), await leaveType('Other B', { tenantId: other.tenantId })];
    const { id } = await createLeaveSharedGroup(adminCtx(other), group(foreignTypes));
    const t = await types();
    expect(await leaveSharedGroupForm(adminCtx(b), id)).toBeNull();
    expect(await leaveSharedGroupForm(adminCtx(b), 'not-an-id')).toBeNull();
    expect(await leaveSharedGroupName(adminCtx(b), id)).toBeNull();
    expect(await saveLeaveSharedGroupAction(posted([t.comp, t.marr], { id, name: 'Taken over' }))).toEqual({ ok: false, errors: { form: 'errorNotFound' } });
    expect(await deleteLeaveSharedGroupAction(form([['id', id]]))).toEqual({ ok: false, message: 'errorNotFound' });
    await createLeaveSharedGroup(adminCtx(b), group([t.comp, t.marr]));
    expect((await leaveSharedGroupsPage(adminCtx(b))).total).toBe(1);
    expect(await listLeaveSharedGroups(adminCtx(other))).toMatchObject([{ id, name: 'Special Leave' }]);
  });
});
