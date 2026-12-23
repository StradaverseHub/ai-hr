/**
 * Board 16282297 (plan revision 2), phase B — THE NEW LEAVE TYPE'S SET-UP: Basic Leave Info → Entitlement Tables →
 * Review, drawn by the leave type screen while its address carries `?setup=<id>&step=…`.
 *
 * Against the migrated test database, through the real server actions (session, translations and Next.js navigation
 * mocked at the edge only), with fictional employees in two departments:
 *  A. "+ Add New Leave" lands on Step 1 of the new type; Next's code check refuses a code another type holds and
 *     ignores the type's own; Step 1 saves through the leave type tab writer and Back shows what was saved; leaving
 *     after Step 1 keeps the type, with no table;
 *  B. Step 2's table writes return to Step 2 (a refusal with its reason), a forged return target is ignored, and an
 *     in-use table's delete is refused as today;
 *  C. the Review lists every table with its tiers, employees and problems; Complete is refused on the server while a
 *     table holds nobody, a tier has no days, or anybody is in two tables, and finishes when none is left, opening the
 *     type on its tabs; the employees in no table are listed exactly;
 *  D. each step renders from the leave type screen's own page.
 * Every name is invented.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

let actionCtx: import('../db/client').SessionContext | null = null;
class RedirectError extends Error {
  constructor(public path: string) {
    super(`NEXT_REDIRECT:${path}`);
  }
}
vi.mock('../lib/session', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  getSession: vi.fn(async () => actionCtx),
  getBrowserCommandSession: vi.fn(async () => actionCtx),
}));
vi.mock('../lib/authz', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  requireAdmin: vi.fn(async () => actionCtx),
}));
vi.mock('next/navigation', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  redirect: (p: string): never => {
    throw new RedirectError(p);
  },
  notFound: vi.fn(() => undefined),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(() => undefined), revalidateTag: vi.fn(() => undefined) }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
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
  };
});

import { hireEmployee } from '../core/org';
import { createEntitlementTemplate, listEntitlementTemplates } from '../core/entitlement-template';
import {
  LeaveTypeSetupIncompleteError,
  OverlappingEntitlementSelectionError,
  completeLeaveTypeSetup,
  getLeaveTypeSetupBasics,
  listLeaveTypeUncoveredEmployees,
  reviewLeaveTypeSetup,
  saveEntitlementTableSelection,
  setupTableProblems,
} from '../core/entitlement-selection';
import { resolveOrgCriteriaTargets } from '../core/org-criteria';
import { createLeaveTypeAction, saveLeaveTypeTabAction } from '../app/admin/actions';
import {
  createEntitlementTemplateAction,
  deleteEntitlementTemplateAction,
  updateEntitlementTemplateAction,
} from '../app/admin/leave/entitlements/templates/actions';
import { checkLeaveTypeCodeAction, listLeaveTypeUncoveredEmployeesAction } from '../app/admin/leave/entitlements/templates/selection-actions';
import { completeLeaveTypeSetupAction } from '../app/admin/leave-config/types/setup/actions';
import LeaveConfigTypesPage from '../app/admin/leave-config/types/page';
import { leaveTypeSetupHref, leaveTypeSetupStep } from '../lib/leave-type-setup';
import { todayInKualaLumpur } from '../lib/hr-date';
import { withTenant } from '../db/client';
import * as schema from '../db/schema';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const TODAY = todayInKualaLumpur();
const BANDS = [
  { fromYears: 0, toYears: 2, days: 12 },
  { fromYears: 2, toYears: null, days: 16 },
];
let b: Base;
const deptA: string[] = [];
const deptB: string[] = [];

const tag = () => randomUUID().slice(0, 8);
const ctx = () => adminCtx(b);

/** Run an action that ends in redirect(); return the address it went to. */
async function landing(run: () => Promise<unknown>): Promise<URL> {
  try {
    await run();
  } catch (e) {
    if (e instanceof RedirectError) return new URL(e.path, 'http://setup.test');
    throw e;
  }
  throw new Error('the action did not redirect');
}

const fd = (fields: Record<string, string>): FormData => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

function expectSetupStep(url: URL, leaveTypeId: string, step: string) {
  expect(url.pathname).toBe('/admin/leave-config/types');
  expect(url.searchParams.get('setup')).toBe(leaveTypeId);
  expect(url.searchParams.get('step')).toBe(step);
}

async function hire(name: string, departmentId: string) {
  const out = await hireEmployee(ctx(), {
    person: { fullName: name, primaryEmail: `${tag()}@example.test` },
    companyId: b.companyId,
    departmentId,
    employmentType: 'full_time',
    hiredOn: '2019-03-01',
    gradeId: null,
    grantLeaveTypes: [],
  });
  return out.employmentId;
}

/** "+ Add New Leave", as the category's dialog posts it; returns the new type's id from the address it lands on. */
async function addNewLeave(name: string): Promise<{ id: string; code: string; landed: URL }> {
  const code = `FIC_${tag().toUpperCase()}`;
  // a32e894e Stage 1 — what the one Add dialog posts: no category, no Description, Paid as a hidden "on".
  const landed = await landing(() => createLeaveTypeAction(fd({ code, name, paid: 'on' })));
  expect(landed.searchParams.get('error'), 'the add was refused').toBeNull();
  return { id: landed.searchParams.get('setup') ?? '', code, landed };
}

const addTable = (leaveTypeId: string, name: string, bands: unknown = BANDS) =>
  landing(() =>
    createEntitlementTemplateAction(
      fd({ setupLeaveTypeId: leaveTypeId, leaveTypeId, name, serviceBands: JSON.stringify(bands), validFrom: '2026-01-01' }),
    ),
  );

async function lineageOf(leaveTypeId: string, name: string): Promise<string> {
  const rows = await listEntitlementTemplates(ctx(), { leaveTypeId });
  const row = rows.find((r) => r.name === name);
  expect(row, `table ${name}`).toBeTruthy();
  return row!.lineageId;
}

/** Every node of a server tree snapshot carrying this data-testid. */
function byTestId(snapshot: unknown, id: string, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(snapshot)) {
    for (const child of snapshot) byTestId(child, id, out);
    return out;
  }
  if (snapshot && typeof snapshot === 'object') {
    const node = snapshot as Record<string, unknown>;
    const props = node.props as Record<string, unknown> | undefined;
    if (props && props['data-testid'] === id) out.push(node);
    for (const value of Object.values(node)) byTestId(value, id, out);
  }
  return out;
}

const renderStep = async (leaveTypeId: string, step: string) =>
  serverTreeSnapshot(await LeaveConfigTypesPage({ searchParams: Promise.resolve({ setup: leaveTypeId, step }) }));

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  actionCtx = adminCtx(b);
  for (let i = 0; i < 3; i++) deptA.push(await hire(`Fictional Aina Setup ${i} ${tag()}`, b.deptA));
  for (let i = 0; i < 2; i++) deptB.push(await hire(`Fictional Badrul Setup ${i} ${tag()}`, b.deptB));
}, 120_000);
afterAll(closeAll);

describe('A · Step 1, Basic Leave Info', () => {
  it('"+ Add New Leave" lands on Step 1 of the new type, which is saved and on the list from that moment', async () => {
    const { id, code, landed } = await addNewLeave('Fictional Study Leave');
    expectSetupStep(landed, id, 'basic');
    expect(landed.toString()).toContain(leaveTypeSetupHref(id, 'basic'));
    const basics = await getLeaveTypeSetupBasics(ctx(), { leaveTypeId: id });
    expect(basics).toMatchObject({ id, code, name: 'Fictional Study Leave', paid: true, archived: false, defaultTableLineageId: null });
    // Leaving after Step 1 keeps the type as saved, with no table (the leave type's notice says so).
    expect(await listEntitlementTemplates(ctx(), { leaveTypeId: id })).toEqual([]);
  });

  it('Next refuses a code another leave type holds, naming it, and does not count the type itself', async () => {
    const first = await addNewLeave('Fictional Exam Leave');
    const second = await addNewLeave('Fictional Exam Leave Two');
    const taken = await checkLeaveTypeCodeAction({ code: first.code.toLowerCase(), excludeLeaveTypeId: second.id });
    expect(taken).toMatchObject({ ok: true, taken: { code: first.code, name: 'Fictional Exam Leave' } });
    expect(taken.ok && taken.message).toBeTruthy();
    expect(await checkLeaveTypeCodeAction({ code: first.code, excludeLeaveTypeId: first.id })).toMatchObject({ ok: true, taken: null });
    expect(await checkLeaveTypeCodeAction({ code: `FREE_${tag().toUpperCase()}` })).toMatchObject({ ok: true, taken: null });
  });

  it('Next saves the three cards through the tab writer, and Back shows what was saved', async () => {
    const { id, code } = await addNewLeave('Fictional Volunteer Leave');
    const name = 'Fictional Community Leave';
    // Exactly the cards basic-step.tsx posts on Next.
    const res = await saveLeaveTypeTabAction({
      leaveTypeId: id,
      tab: 'identity',
      cards: [
        {
          kind: 'type',
          entries: [
            ['id', id],
            ['identity', '1'],
            ['visual', '1'],
            ['name', name],
            ['code', code],
            // a32e894e Stage 1 — Description left the step (a stored description is kept).
            ['icon', ''],
            ['color', ''],
          ],
        },
        { kind: 'type', entries: [['id', id], ['name', name], ['yearCycle', '1'], ['yearCycleValue', 'c2c']] },
        { kind: 'type', entries: [['id', id], ['name', name], ['payrollImpact', '1'], ['sendToPayroll', 'on']] },
        // a32e894e Stage 1 — Paid is the "Unpaid leave" box with its own marker (ticked here).
        { kind: 'type', entries: [['id', id], ['name', name], ['paidSetting', '1'], ['unpaid', 'on']] },
      ],
    });
    expect(res).toMatchObject({ ok: true });
    const saved = await getLeaveTypeSetupBasics(ctx(), { leaveTypeId: id });
    // bcf3c0ce — "Employees can apply" left the set-up: the basics no longer carry it.
    expect(saved).not.toHaveProperty('employeeCanApply');
    expect(saved).toMatchObject({
      name,
      code,
      paid: false,
      yearCycleOverride: 'c2c',
      sendToPayroll: true,
    });
    // Back to Step 1 draws the saved values (the step's own read, passed to the form).
    const snapshot = await renderStep(id, 'basic');
    const text = JSON.stringify(snapshot);
    expect(text).toContain('"name":"Fictional Community Leave"');
    expect(text).toContain('"yearCycleOverride":"c2c"');
    expect(text).toContain(`"nextHref":"${leaveTypeSetupHref(id, 'tables')}"`);
  });
});

describe('B · Step 2, Entitlement Tables', () => {
  it('a table saved or refused from the set-up returns to Step 2; a forged return target is ignored; an in-use table is not deleted', async () => {
    const { id } = await addNewLeave('Fictional Sabbatical');
    const added = await addTable(id, 'Fictional Finance table');
    expectSetupStep(added, id, 'tables');
    expect(added.searchParams.get('toast')).toContain('Fictional Finance table');
    expect(added.searchParams.get('error')).toBeNull();

    const refused = await addTable(id, 'Fictional Empty tiers', []);
    expectSetupStep(refused, id, 'tables');
    expect(refused.searchParams.get('error'), 'the refusal carries its reason').toBeTruthy();
    expect((await listEntitlementTemplates(ctx(), { leaveTypeId: id })).map((r) => r.name)).toEqual(['Fictional Finance table']);

    const forged = await landing(() =>
      createEntitlementTemplateAction(
        fd({ setupLeaveTypeId: 'https://elsewhere.example/x', leaveTypeId: id, name: 'Fictional Ops table', serviceBands: JSON.stringify(BANDS), validFrom: '2026-01-01' }),
      ),
    );
    expect(forged.host).toBe('setup.test');
    expect(forged.searchParams.get('setup'), 'not a leave type id: the standalone screen').toBeNull();

    // Rename and new tiers, from the set-up.
    const fin = await lineageOf(id, 'Fictional Finance table');
    const renamed = await landing(() =>
      updateEntitlementTemplateAction(
        fd({ setupLeaveTypeId: id, lineageId: fin, name: 'Fictional Finance JG1', serviceBands: JSON.stringify([{ fromYears: 0, toYears: null, days: 18 }]), validFrom: '2026-01-01' }),
      ),
    );
    expectSetupStep(renamed, id, 'tables');
    expect(renamed.searchParams.get('error')).toBeNull();
    const open = (await listEntitlementTemplates(ctx(), { leaveTypeId: id })).filter((r) => r.lineageId === fin && r.validTo === null);
    expect(open.map((r) => r.name)).toEqual(['Fictional Finance JG1']);
    expect(open[0].serviceBands.map((x) => x.days)).toEqual([18]);

    // A table with a selection is in use: its delete is refused as today, back on Step 2 with the reason.
    await saveEntitlementTableSelection(ctx(), { templateLineageId: fin, selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: [deptA[0]] }] }, today: TODAY });
    const inUse = await landing(() => deleteEntitlementTemplateAction(fd({ setupLeaveTypeId: id, lineageId: fin, name: 'Fictional Finance JG1' })));
    expectSetupStep(inUse, id, 'tables');
    expect(inUse.searchParams.get('error')).toMatch(/cannot be deleted/);
    // A table nothing points at is deleted, back on Step 2.
    const ops = await lineageOf(id, 'Fictional Ops table');
    const gone = await landing(() => deleteEntitlementTemplateAction(fd({ setupLeaveTypeId: id, lineageId: ops, name: 'Fictional Ops table' })));
    expectSetupStep(gone, id, 'tables');
    expect(gone.searchParams.get('error')).toBeNull();
    expect([...new Set((await listEntitlementTemplates(ctx(), { leaveTypeId: id })).map((r) => r.lineageId))]).toEqual([fin]);
  });
});

describe('C · Step 3, Review and Complete', () => {
  it('lists every table with its problems, refuses Complete on the server until none is left, then opens the type on its tabs', async () => {
    const { id } = await addNewLeave('Fictional Long Service Leave');
    await addTable(id, 'Fictional Finance table');
    await addTable(id, 'Fictional Operations table');
    const fin = await lineageOf(id, 'Fictional Finance table');
    const opsT = await lineageOf(id, 'Fictional Operations table');

    // Two new tables, neither holding anybody: both are problems, and Complete is refused with the reason.
    let review = (await reviewLeaveTypeSetup(ctx(), { leaveTypeId: id }))!;
    expect(review.tables.map((t) => t.name)).toEqual(['Fictional Finance table', 'Fictional Operations table']);
    expect(review.tables.map((t) => t.problems)).toEqual([['no_employees'], ['no_employees']]);
    expect(review.tables.map((t) => t.serviceBands.map((x) => x.days))).toEqual([[12, 16], [12, 16]]);
    expect(review.ready).toBe(false);
    await expect(completeLeaveTypeSetup(ctx(), { leaveTypeId: id })).rejects.toBeInstanceOf(LeaveTypeSetupIncompleteError);
    const incomplete = await landing(() => completeLeaveTypeSetupAction(fd({ leaveTypeId: id })));
    expectSetupStep(incomplete, id, 'review');
    expect(incomplete.searchParams.get('error')).toBe('admin.leaveTypeSetup.completeRefusedIncomplete');

    // Both selections saved; then a legacy rule written straight to the table (as before this change) puts
    // deptA[0] in both: the Review names the employee and both tables, and Complete is refused for it.
    await saveEntitlementTableSelection(ctx(), { templateLineageId: fin, selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: deptA }] }, today: TODAY });
    await saveEntitlementTableSelection(ctx(), { templateLineageId: opsT, selection: { mode: 'criteria', criteria: { departmentIds: [b.deptB] } }, today: TODAY });
    // Independent expectation: the criteria resolver's own answer for department B.
    const inB = await withTenant(ctx(), (tx) => resolveOrgCriteriaTargets(tx, { criteria: { departmentIds: [b.deptB] }, asOf: TODAY }));
    expect(inB.length, 'non-vacuous').toBeGreaterThanOrEqual(deptB.length);
    review = (await reviewLeaveTypeSetup(ctx(), { leaveTypeId: id }))!;
    expect(review.tables.map((t) => [t.name, t.employees, t.problems])).toEqual([
      ['Fictional Finance table', deptA.length, []],
      ['Fictional Operations table', inB.length, []],
    ]);
    expect(review.ready).toBe(true);
    const ruleId = randomUUID();
    await owner.db.insert(schema.entitlementEligibilityRule).values({
      id: ruleId,
      tenantId: b.tenantId,
      lineageId: ruleId,
      name: 'Fictional legacy scheme',
      templateLineageId: opsT,
      criteria: { departmentIds: [b.deptA] },
      validFrom: '2026-01-01',
    });
    review = (await reviewLeaveTypeSetup(ctx(), { leaveTypeId: id }))!;
    expect(review.conflictCount).toBe(deptA.length);
    expect(review.conflicts.map((c) => c.employmentId).sort()).toEqual([...deptA].sort());
    expect(review.tables.map((t) => t.inConflict)).toEqual([true, true]);
    expect(review.ready).toBe(false);
    await expect(completeLeaveTypeSetup(ctx(), { leaveTypeId: id })).rejects.toBeInstanceOf(OverlappingEntitlementSelectionError);
    const overlap = await landing(() => completeLeaveTypeSetupAction(fd({ leaveTypeId: id })));
    expectSetupStep(overlap, id, 'review');
    expect(overlap.searchParams.get('error')).toBe(`admin.leaveTypeSetup.completeRefusedOverlap${JSON.stringify({ count: deptA.length })}`);
    const conflictView = await renderStep(id, 'review');
    expect(byTestId(conflictView, `setup-review-table-${fin}`)).toHaveLength(1);
    expect(JSON.stringify(byTestId(conflictView, `setup-review-table-${opsT}`)[0])).toContain('border-red-400');

    // Fixed: the legacy rule removed. Complete finishes and opens the type on its tabs.
    await owner.db.delete(schema.entitlementEligibilityRule).where(eq(schema.entitlementEligibilityRule.id, ruleId));
    const done = await landing(() => completeLeaveTypeSetupAction(fd({ leaveTypeId: id })));
    expect(done.pathname).toBe('/admin/leave-config/types');
    expect(done.searchParams.get('setup')).toBeNull();
    expect(done.searchParams.get('error')).toBeNull();
    expect(done.searchParams.get('toast')).toContain('admin.leaveTypeSetup.completed');
    expect(done.searchParams.get('leaveType')).toBe(id);
  });

  it('a tier without days is a problem; the default table holding nobody is not', async () => {
    const { id } = await addNewLeave('Fictional Marriage Leave');
    // A tier without days cannot be saved through the writers; a table made before them can still carry one.
    const lineage = randomUUID();
    await owner.db.insert(schema.entitlementTemplate).values({
      id: lineage,
      tenantId: b.tenantId,
      lineageId: lineage,
      leaveTypeId: id,
      name: 'Fictional old table',
      serviceBands: [{ fromYears: 0, toYears: null }] as never,
      validFrom: '2026-01-01',
    });
    const fallback = (await createEntitlementTemplate(ctx(), { leaveTypeId: id, name: 'Fictional everyone else', serviceBands: BANDS, validFrom: '2026-01-01' })).lineageId;
    await owner.db.update(schema.leaveType).set({ defaultEntitlementTemplateLineageId: fallback }).where(eq(schema.leaveType.id, id));
    const review = (await reviewLeaveTypeSetup(ctx(), { leaveTypeId: id }))!;
    const byName = Object.fromEntries(review.tables.map((t) => [t.name, t]));
    expect(byName['Fictional old table'].problems).toEqual(['tier_without_days', 'no_employees']);
    expect(byName['Fictional everyone else']).toMatchObject({ isDefault: true, problems: [] });
    const view = await renderStep(id, 'review');
    expect(byTestId(view, `setup-review-problems-${lineage}`)).toHaveLength(1);
    expect(byTestId(view, `setup-review-problems-${fallback}`)).toHaveLength(0);
    await expect(completeLeaveTypeSetup(ctx(), { leaveTypeId: id })).rejects.toBeInstanceOf(LeaveTypeSetupIncompleteError);
  });

  it('the employees in no table are listed exactly, a page at a time, and the default table never covers them', async () => {
    const { id } = await addNewLeave('Fictional Paternity Leave');
    const t = (await createEntitlementTemplate(ctx(), { leaveTypeId: id, name: 'Fictional finance only', serviceBands: BANDS, validFrom: '2026-01-01' })).lineageId;
    await saveEntitlementTableSelection(ctx(), { templateLineageId: t, selection: { mode: 'criteria', criteria: { departmentIds: [b.deptA] } }, today: TODAY });
    const fallback = (await createEntitlementTemplate(ctx(), { leaveTypeId: id, name: 'Fictional fallback', serviceBands: BANDS, validFrom: '2026-01-01' })).lineageId;
    await owner.db.update(schema.leaveType).set({ defaultEntitlementTemplateLineageId: fallback }).where(eq(schema.leaveType.id, id));

    // Independent expectation: every active employee the criteria resolver sees, less the department's.
    const everyone = await withTenant(ctx(), (tx) => resolveOrgCriteriaTargets(tx, { criteria: {}, asOf: TODAY }));
    const inA = new Set(await withTenant(ctx(), (tx) => resolveOrgCriteriaTargets(tx, { criteria: { departmentIds: [b.deptA] }, asOf: TODAY })));
    const expected = everyone.filter((e) => !inA.has(e)).sort();
    expect(expected.length, 'non-vacuous').toBeGreaterThanOrEqual(deptB.length);
    for (const e of deptB) expect(expected).toContain(e);

    const review = (await reviewLeaveTypeSetup(ctx(), { leaveTypeId: id }))!;
    expect(review.uncovered).toBe(expected.length);
    expect(review.tables.find((x) => x.lineageId === fallback)?.employees, 'the default table takes them').toBe(expected.length);
    const listed: string[] = [];
    let after: { name: string; id: string } | undefined;
    for (;;) {
      const page = await listLeaveTypeUncoveredEmployees(ctx(), { leaveTypeId: id, after, today: TODAY });
      listed.push(...page.rows.map((r) => r.employmentId));
      if (!page.more) break;
      const last = page.rows[page.rows.length - 1];
      after = { name: last.name, id: last.employmentId };
    }
    expect(listed.sort()).toEqual(expected);
    const viaAction = await listLeaveTypeUncoveredEmployeesAction({ leaveTypeId: id });
    expect(viaAction.ok && viaAction.value.rows.length).toBe(Math.min(expected.length, 50));
    const view = await renderStep(id, 'review');
    expect(byTestId(view, 'setup-uncovered')).toHaveLength(1);
  });
});

describe('D · the steps draw from the leave type screen', () => {
  it('each step renders its own part under one step bar; an unknown step opens Step 1; an unknown type says so', async () => {
    const { id } = await addNewLeave('Fictional Compassionate Leave');
    await addTable(id, 'Fictional only table');
    for (const step of ['basic', 'tables', 'review'] as const) {
      const view = await renderStep(id, step);
      expect(byTestId(view, 'leave-type-setup'), step).toHaveLength(1);
      expect(byTestId(view, 'setup-step-bar'), step).toHaveLength(1);
      expect(byTestId(view, 'setup-table-form').length > 0, `${step}: the table form`).toBe(step === 'tables');
      expect(byTestId(view, 'setup-complete').length > 0, `${step}: Complete`).toBe(step === 'review');
    }
    expect(leaveTypeSetupStep('elsewhere')).toBe('basic');
    const unknownStep = JSON.stringify(await renderStep(id, 'elsewhere'));
    expect(unknownStep).toContain(`"nextHref":"${leaveTypeSetupHref(id, 'tables')}"`);
    const missing = await renderStep(randomUUID(), 'basic');
    expect(byTestId(missing, 'setup-not-found')).toHaveLength(1);
    // An archived type is not set up.
    await owner.db.update(schema.leaveType).set({ archivedAt: sql`now()` }).where(eq(schema.leaveType.id, id));
    expect(byTestId(await renderStep(id, 'tables'), 'setup-not-found')).toHaveLength(1);
  });

  it('the problems are decided by one pure rule', () => {
    const base = { name: 'Fictional', serviceBands: BANDS, isDefault: false, inForce: true, employees: 3 };
    expect(setupTableProblems(base)).toEqual([]);
    expect(setupTableProblems({ ...base, name: '  ' })).toEqual(['no_name']);
    expect(setupTableProblems({ ...base, serviceBands: [] })).toEqual(['tier_without_days']);
    expect(setupTableProblems({ ...base, serviceBands: [{ fromYears: 0, toYears: null }] })).toEqual(['tier_without_days']);
    expect(setupTableProblems({ ...base, employees: 0 })).toEqual(['no_employees']);
    expect(setupTableProblems({ ...base, employees: 0, isDefault: true })).toEqual([]);
    expect(setupTableProblems({ ...base, employees: 0, inForce: false })).toEqual([]);
  });
});
