/**
 * ae9af453, 470dbc9d: THE READS BEHIND THE HISTORY LOG AND VIEW RESULTS, and who may ask who is selected, on a real database.
 *
 *  - Every run is reached, newest first and ten at a time, forwards and backwards, also when many were made in one instant.
 *  - A row says what was stored: who ran it, the leave types by name (an archived one too), the figures.
 *  - WHO MAY READ: an HR administrator, of their own tenant. The runs and their counts are the tenant's; the employees named are
 *    the ones this administrator may see. An employee and a manager are refused by the reads, by the page and by its actions.
 *  - What an administrator of one company selects covers that company's employees only, in the list and in the calculation.
 * All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
}));

import LeaveGenerationHistoryPage from '../app/admin/leave-config/generate/history/page';
import {
  readGenerationRunAction, readGenerationRunAddedAction, readGenerationRunFailedAction, readGenerationRunsAction, selectGenerationEmployeesAction,
} from '../app/admin/leave/generate/actions';
import {
  GENERATION_RUNS_PAGE, leaveGenerationRunAdded, leaveGenerationRunResults, listLeaveGenerationRunsPage, previewLeaveGeneration, readLeaveGenerationRuns,
  type LeaveGenerationRunsPage,
} from '../core/leave-generation';
import { leaveGenerationRunAgain } from '../core/leave-generation-failed';
import { hireEmployee } from '../core/org';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { parseKeysetPageQuery } from '../lib/pagination';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';

const YEAR = 2025;
const REFUSED = 'Only an HR administrator can see past Generate Entitlement runs.';
/** Twenty-three runs; the ninth to the fourteenth were made in one instant, across the end of the first page. */
const RUNS = 23;
const instantOf = (i: number) => new Date(Date.UTC(2026, 5, 30, 4, 0, 0, 123) - (i >= 8 && i < 14 ? 8 : i) * 3_600_000);

let b: Base;
let second: { companyId: string; deptId: string };
let archivedType = '';
const id: Record<string, string> = {};
/** Every run of the tenant, in the order the list must show them. */
let runs: string[] = [];

type RunValues = Partial<typeof schema.leaveGenerationRun.$inferInsert>;
async function addRun(over: RunValues = {}) {
  const [run] = await owner.db.insert(schema.leaveGenerationRun)
    .values({ tenantId: b.tenantId, actorUserId: b.adminUserId, leaveYear: YEAR, targetMode: 'criteria', ...over })
    .returning({ id: schema.leaveGenerationRun.id });
  return run.id;
}
async function hire(key: string, at: { companyId: string; deptId: string }, positionId?: string) {
  const { employmentId } = await hireEmployee(adminCtx(b), {
    person: { fullName: `Fictional ${key}`, primaryEmail: `records_${randomUUID().slice(0, 8)}@t.local` },
    companyId: at.companyId, departmentId: at.deptId, positionId, employmentType: 'full_time', hiredOn: '2020-01-01', employeeCode: `FR-${key}`,
  });
  id[key] = employmentId;
}
async function hrOf(companyId: string): Promise<SessionContext> {
  const userId = await createAppUser(b.tenantId, null, 'hr_admin');
  await owner.db.update(schema.roleAssignment).set({ companyId }).where(eq(schema.roleAssignment.appUserId, userId));
  return { ...adminCtx(b), userId, grants: [{ role: 'hr_admin', companyId }] };
}
async function plain(role: 'employee' | 'manager'): Promise<SessionContext> {
  return { ...adminCtx(b), userId: await createAppUser(b.tenantId, null, role), roles: [role] };
}
async function otherTenant(): Promise<SessionContext> {
  const [t] = await owner.db.insert(schema.tenant).values({ workosOrgId: `org_${randomUUID()}`, name: 'Fictional Other Group' }).returning({ id: schema.tenant.id });
  return { ...adminCtx(b), tenantId: t.id, userId: await createAppUser(t.id, null, 'hr_admin') };
}
/** The form's choices, with no filter and no leave type chosen. */
const everyone = { year: YEAR, leaveTypeIds: [] as string[], targetMode: 'criteria' as const, criteria: {}, employmentIds: [] as string[] };
const idsOf = (page: LeaveGenerationRunsPage) => page.rows.map((r) => r.id);

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Second Sdn Bhd' }).returning({ id: schema.company.id });
  const [d] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: c.id, name: 'Operations' }).returning({ id: schema.department.id });
  second = { companyId: c.id, deptId: d.id };
  const first = { companyId: b.companyId, deptId: b.deptA };
  await hire('Aina', first, b.positionId);
  await hire('Badrul', first);
  await hire('Devi', second);
  await seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays: 12, validFrom: '2020-01-01' });
  const [archived] = await owner.db.insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: 'OLDX', name: 'Fictional Old Leave', paid: true, archivedAt: new Date() })
    .returning({ id: schema.leaveType.id });
  archivedType = archived.id;

  const made: { id: string; at: number }[] = [];
  for (let i = 0; i < RUNS; i++) made.push({ id: await addRun({ createdAt: instantOf(i), granted: i }), at: instantOf(i).getTime() });
  runs = made.sort((x, y) => y.at - x.at || (x.id < y.id ? 1 : -1)).map((r) => r.id);
}, 300_000);
afterAll(closeAll);

describe('every run, a page at a time', () => {
  it('forwards to the end and back again, each run once, in one order, though six were made in the same instant', async () => {
    const ctx = adminCtx(b);
    const pages: LeaveGenerationRunsPage[] = [await listLeaveGenerationRunsPage(ctx, {})];
    while (pages.at(-1)!.hasNext) pages.push(await listLeaveGenerationRunsPage(ctx, { after: pages.at(-1)!.rows.at(-1)!.id }));
    expect(pages.map((p) => p.rows.length)).toEqual([GENERATION_RUNS_PAGE, GENERATION_RUNS_PAGE, RUNS - 2 * GENERATION_RUNS_PAGE]);
    expect(pages.flatMap(idsOf)).toEqual(runs);
    expect(pages.map((p) => [p.hasPrev, p.hasNext, p.anchorFound])).toEqual([[false, true, true], [true, true, true], [true, false, true]]);
    for (const p of pages) expect(p.total).toEqual({ count: RUNS, capped: false });

    const middle = await listLeaveGenerationRunsPage(ctx, { before: pages[2].rows[0].id });
    expect(idsOf(middle)).toEqual(idsOf(pages[1]));
    const start = await listLeaveGenerationRunsPage(ctx, { before: middle.rows[0].id });
    expect(idsOf(start)).toEqual(idsOf(pages[0]));
    expect([start.hasPrev, start.hasNext]).toEqual([false, true]);
  });

  it('ten to a page whatever size the address asks for, read as the page reads it', async () => {
    for (const size of [undefined, '50', 'all']) {
      const first = await listLeaveGenerationRunsPage(adminCtx(b), parseKeysetPageQuery({ size }));
      expect(idsOf(first), `size ${size}`).toEqual(runs.slice(0, GENERATION_RUNS_PAGE));
      expect(first.hasNext).toBe(true);
      const second = await listLeaveGenerationRunsPage(adminCtx(b), parseKeysetPageQuery({ size, page: '1', after: first.rows.at(-1)!.id }));
      expect(second.rows.length, `size ${size}`).toBe(GENERATION_RUNS_PAGE);
      expect([second.hasPrev, second.hasNext]).toEqual([size !== 'all', true]);
    }
  });

  it('an address that names a run which is gone, or another tenant’s, opens the first page', async () => {
    const [foreignTenant] = await owner.db.insert(schema.tenant).values({ workosOrgId: `org_${randomUUID()}`, name: 'Fictional Third Group' }).returning({ id: schema.tenant.id });
    const foreign = await addRun({ tenantId: foreignTenant.id, actorUserId: null, createdAt: instantOf(12) });
    for (const at of [{ after: randomUUID() }, { before: randomUUID() }, { after: foreign }, { before: foreign }]) {
      const page = await listLeaveGenerationRunsPage(adminCtx(b), at);
      expect(idsOf(page)).toEqual(runs.slice(0, GENERATION_RUNS_PAGE));
      expect(page).toMatchObject({ anchorFound: false, hasPrev: false, hasNext: true, total: { count: RUNS } });
    }
  });
});

describe('what a run says', () => {
  const only = async (runId: string) => {
    const [row] = (await listLeaveGenerationRunsPage(adminCtx(b), {})).rows;
    expect(row.id).toBe(runId);
    return row;
  };
  /** Newer than every run above, so it is the first row; removed again so the pages above stay as they are. */
  async function newest(over: RunValues, check: (runId: string) => Promise<void>) {
    const runId = await addRun({ createdAt: new Date('2026-07-01T06:05:04.321Z'), ...over });
    try {
      await check(runId);
    } finally {
      await owner.db.delete(schema.leaveGenerationRun).where(eq(schema.leaveGenerationRun.id, runId));
    }
  }

  it('its leave types by name, also one archived since; the figures as stored; and who was selected and never reached', async () => {
    const [p] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Fictional Officer', primaryEmail: `${randomUUID()}@t.local` }).returning({ id: schema.person.id });
    const officer = await createAppUser(b.tenantId, p.id, 'hr_admin');
    await newest({
      actorUserId: officer, leaveYear: 2027, targetMode: 'individual', leaveTypeIds: [archivedType, b.annualLeaveTypeId],
      employeesSelected: 128, employeesPassed: 120, employeesFailed: 5, granted: 240, skipped: 9, forfeits: 7,
    }, async (runId) => {
      const row = await only(runId);
      expect(row).toEqual({
        // a90db304: a run from before the execution records is a manual one, Completed, and nobody failed in it.
        id: runId, createdAt: '2026-07-01T06:05:04.321Z', executionType: 'manual', employeeGroup: null, status: 'completed', failureReason: null, stopped: false,
        runBy: 'Fictional Officer', leaveYear: 2027, untilMonth: null, leaveTypes: ['Annual Leave', 'Fictional Old Leave'], targetMode: 'individual',
        employeesSelected: 128, employeesProcessed: 125, employeesPassed: 120, employeesFailed: 5, employeesErrored: 0, employeesNotIncluded: 3, granted: 240, forfeits: 7,
        // fed8129b: made before the counts by status were kept, and with no line that says who was given leave.
        everyone: false, people: null, employeesGiven: null,
        // 470dbc9d: nor were the results.
        results: null,
      });
      expect(await leaveGenerationRunResults(adminCtx(b), { runId })).toEqual({
        ...row, startedAt: null, finishedAt: null, reference: null, failures: [], totals: null, employees: [], truncated: false,
      });
    });
  });

  it('no leave type chosen is every leave type, which is not the same as none', async () => {
    await newest({ leaveTypeIds: [] }, async (runId) => expect((await only(runId)).leaveTypes).toBeNull());
  });

  it('a run nobody can be named for says so, and is still listed', async () => {
    await newest({ actorUserId: null }, async (runId) => expect((await only(runId)).runBy).toBeNull());
  });
});

describe('who may read them', () => {
  it('an employee and a manager are refused, by every read and by the actions the page calls', async () => {
    for (const role of ['employee', 'manager'] as const) {
      const ctx = await plain(role);
      await expect(listLeaveGenerationRunsPage(ctx, {}), role).rejects.toThrow(REFUSED);
      await expect(leaveGenerationRunResults(ctx, { runId: runs[0] }), role).rejects.toThrow(REFUSED);
      await expect(leaveGenerationRunAdded(ctx, { runId: runs[0] }), role).rejects.toThrow(REFUSED);
      await expect(readLeaveGenerationRuns(ctx, [runs[0]]), role).rejects.toThrow(REFUSED);
      state.session = ctx;
      // fed8129b revision 2 — the list's own page.
      await expect(LeaveGenerationHistoryPage({ searchParams: Promise.resolve({ results: runs[0] }) }), role).rejects.toThrow('NEXT_REDIRECT /');
      await expect(readGenerationRunAction({ runId: runs[0] }), role).rejects.toThrow('NEXT_REDIRECT /');
      await expect(readGenerationRunAddedAction({ runId: runs[0], search: '', after: null }), role).rejects.toThrow('NEXT_REDIRECT /');
      await expect(readGenerationRunsAction({ runIds: [runs[0]] }), role).rejects.toThrow('NEXT_REDIRECT /');
      // 470dbc9d: who is selected, whom a run failed for, and the form opened for them again.
      await expect(selectGenerationEmployeesAction({ asked: everyone, search: '', after: null }), role).rejects.toThrow('NEXT_REDIRECT /');
      await expect(readGenerationRunFailedAction({ runId: runs[0], reason: null, search: '', after: null }), role).rejects.toThrow('NEXT_REDIRECT /');
      await expect(leaveGenerationRunAgain(ctx, { runId: runs[0] }), role).rejects.toThrow(REFUSED);
    }
  });

  it('another tenant’s administrator finds no run, and cannot open one by its id', async () => {
    const other = await otherTenant();
    expect(await listLeaveGenerationRunsPage(other, {})).toMatchObject({ rows: [], total: { count: 0, capped: false }, hasPrev: false, hasNext: false });
    expect(await listLeaveGenerationRunsPage(other, { after: runs[3] })).toMatchObject({ rows: [], total: { count: 0 } });
    expect(await leaveGenerationRunResults(other, { runId: runs[0] })).toBeNull();
    state.session = other;
    expect(await readGenerationRunAction({ runId: runs[0] })).toEqual({ ok: true, value: null });
    expect(await readGenerationRunAddedAction({ runId: runs[0], search: '', after: null })).toEqual({ ok: true, value: { rows: [], next: null, total: { count: 0, capped: false } } });
    expect(await readGenerationRunsAction({ runIds: runs.slice(0, 3) })).toEqual({ ok: true, value: [] });
    expect(await readGenerationRunFailedAction({ runId: runs[0], reason: null, search: '', after: null })).toEqual({ ok: true, value: null });
    expect(await leaveGenerationRunAgain(other, { runId: runs[0] })).toBeNull();
    // Employees of this tenant, posted by hand: nobody is selected.
    expect(await selectGenerationEmployeesAction({ asked: { ...everyone, targetMode: 'individual', employmentIds: Object.values(id) }, search: '', after: null })).toMatchObject({ ok: true, value: { rows: [], selected: 0 } });
  });

  it('an id that is no id names no run', async () => {
    state.session = adminCtx(b);
    for (const runId of ['not-a-run', '', "' or 1=1 --", randomUUID()]) {
      expect(await leaveGenerationRunResults(adminCtx(b), { runId })).toBeNull();
      expect(await readGenerationRunAction({ runId })).toEqual({ ok: true, value: null });
      expect(await readGenerationRunFailedAction({ runId, reason: null, search: '', after: null })).toEqual({ ok: true, value: null });
      expect(await leaveGenerationRunAgain(adminCtx(b), { runId })).toBeNull();
    }
    // The browser can send anything at all.
    expect(await readGenerationRunAction(undefined as never)).toEqual({ ok: true, value: null });
    expect(await readGenerationRunAddedAction(undefined as never)).toMatchObject({ ok: true, value: { rows: [] } });
    expect(await readGenerationRunsAction({ runIds: ['not-a-run'] })).toEqual({ ok: true, value: [] });
    expect(await readGenerationRunsAction(undefined as never)).toEqual({ ok: true, value: [] });
    expect(await readGenerationRunFailedAction(undefined as never)).toEqual({ ok: true, value: null });
    expect(await selectGenerationEmployeesAction(undefined as never)).toMatchObject({ ok: false });
    // Made up by hand: a year that is none is refused, and a mode nobody knows is the filters.
    expect(await selectGenerationEmployeesAction({ asked: { ...everyone, year: 1 }, search: '', after: null })).toMatchObject({ ok: false });
    expect(await selectGenerationEmployeesAction({ asked: { ...everyone, targetMode: 'everybody' as never }, search: '', after: 'not-an-id' }))
      .toMatchObject({ ok: true, value: { selected: (await previewLeaveGeneration(adminCtx(b), everyone)).employeesSelected } });
  });

  it('an administrator of one company is shown the employees of that company only', async () => {
    const runId = await addRun({ createdAt: new Date('2019-01-01T00:00:00Z'), employeesSelected: 3, employeesFailed: 3 });
    await owner.db.insert(schema.leaveGenerationRunItem).values(
      ['Aina', 'Badrul', 'Devi'].map((key) => ({ tenantId: b.tenantId, runId, employmentId: id[key], leaveTypeId: b.annualLeaveTypeId, outcome: 'no_entitlement' })),
    );
    try {
      const named = async (ctx: SessionContext) => (await leaveGenerationRunResults(ctx, { runId }))!.employees.map((e) => e.name);
      expect(await named(adminCtx(b))).toEqual(['Fictional Aina', 'Fictional Badrul', 'Fictional Devi']);
      expect(await named(await hrOf(b.companyId))).toEqual(['Fictional Aina', 'Fictional Badrul']);
      expect(await named(await hrOf(second.companyId))).toEqual(['Fictional Devi']);
    } finally {
      await owner.db.delete(schema.leaveGenerationRun).where(eq(schema.leaveGenerationRun.id, runId));
    }
  });
});

describe('who is selected, and what the calculation covers', () => {
  it('covers, for an administrator of one company, the employees of that company only, whichever way they are chosen', async () => {
    const ctx = await hrOf(second.companyId);
    const all = await previewLeaveGeneration(ctx, everyone);
    expect(all.employees.map((e) => e.name)).toEqual(['Fictional Devi']);
    expect(all.employeesSelected).toBe(1);
    // Somebody of another company, picked or pasted by id, is nobody to them: not covered, and not named.
    const picked = await previewLeaveGeneration(ctx, { ...everyone, targetMode: 'individual', employmentIds: [id.Aina, id.Devi] });
    expect(picked.employees.map((e) => e.name)).toEqual(['Fictional Devi']);
    expect(JSON.stringify(picked)).not.toContain('Fictional Aina');
    // 470dbc9d: the list in step 2, from the browser's own call.
    state.session = ctx;
    for (const asked of [everyone, { ...everyone, targetMode: 'tables' as const }, { ...everyone, targetMode: 'individual' as const, employmentIds: [id.Aina, id.Devi] }]) {
      const answer = await selectGenerationEmployeesAction({ asked, search: '', after: null });
      expect(answer.ok && [answer.value.selected, answer.value.rows.map((e) => e.name)], asked.targetMode).toEqual([1, ['Fictional Devi']]);
    }
  });

  it('carries the position each employee holds today: not one that ended, was replaced or has not started, and one line each', async () => {
    const positionOf = async (key: string) => {
      const found = (await previewLeaveGeneration(adminCtx(b), everyone)).employees.filter((e) => e.employmentId === id[key]);
      expect(found).toHaveLength(1);
      return found[0].position;
    };
    expect(await positionOf('Aina')).toBe('Executive');
    expect(await positionOf('Badrul')).toBeNull();
    const title = async (name: string) =>
      (await owner.db.insert(schema.position).values({ tenantId: b.tenantId, companyId: b.companyId, title: name }).returning({ id: schema.position.id }))[0].id;
    const placement = { tenantId: b.tenantId, employmentId: id.Badrul, departmentId: b.deptA, employmentType: 'full_time' as const };
    // A new date range for each, so no two of them are in force together.
    await owner.db.delete(schema.assignment).where(eq(schema.assignment.employmentId, id.Badrul));
    await owner.db.insert(schema.assignment).values([
      { ...placement, positionId: await title('Fictional Past'), validFrom: '2020-01-01', validTo: '2020-12-31' },
      { ...placement, positionId: await title('Fictional Corrected'), validFrom: '2021-01-01', validTo: null, supersededAt: new Date() },
      { ...placement, positionId: await title('Fictional Present'), validFrom: '2021-01-01', validTo: '2098-12-31' },
      { ...placement, positionId: await title('Fictional Future'), validFrom: '2099-01-01', validTo: null },
    ]);
    expect(await positionOf('Badrul')).toBe('Fictional Present');
  });
});
