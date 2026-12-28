/**
 * Board 4a310717 — Review & Activate's warnings about the entitlement tables, read from the database and drawn by the real
 * page, and "Make active" with all of them open.
 *
 *   · a leave type with an ended selection, a selection that ends soon, a table nobody is selected for, a job grade without a
 *     table and a maximum balance of 0 shows each of them, inactive and active;
 *   · none of them stops activation: the action answers as it does for a leave type without them;
 *   · `leaveTypeHealthRows` reads the leave type's own rows, those the Leave Balance Health page derives from, in the same
 *     number of statements however many tables, selections and grades there are;
 *   · a leave type with days per event says none of it.
 *
 * Which of the derivation's findings are shown: test/leave-review-health-4a310717.test.ts. Session and translations are
 * mocked at the Next.js edge only. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}`, url });
  }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { archiveLeaveTypeAction } from '../app/admin/actions';
import LeaveTypesPage from '../app/admin/leave-config/types/page';
import { loadEntitlementTablesData } from '../app/admin/leave/entitlements/templates/entitlement-tables-block';
import { reviewHealthWarnings } from '../app/admin/leave-config/policy/review-health';
import { leaveTypeHealthRows, listEligibilityRules, listEntitlementTemplates } from '../core/entitlement-template';
import { healthLeaveType } from '../core/leave-config-health-input';
import { listLeaveTypes } from '../core/read';
import { todayInKualaLumpur } from '../lib/hr-date';
import { addDaysIso, leaveConfigHealthAll, leaveTypeConfigHealth } from '../lib/leave-config-health';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { serverTreeSnapshot } from './helpers/server-tree-snapshot';
import { observeStatements } from './helpers/statement-observer';

const today = todayInKualaLumpur();
const ended = addDaysIso(today, -6);
const ending = addDaysIso(today, 30);
let b: Base;
let ctx: SessionContext;
let grades: { id: string; name: string }[];

async function newType(name: string, values: Partial<typeof schema.leaveType.$inferInsert> = {}) {
  const [row] = await owner.db
    .insert(schema.leaveType)
    .values({ tenantId: b.tenantId, code: `F${randomUUID().slice(0, 7).toUpperCase()}`, name, paid: true, counting: 'calendar_days', yearCycleOverride: 'c2c', archivedAt: new Date('2026-01-01T00:00:00Z'), ...values })
    .returning({ id: schema.leaveType.id });
  return row.id;
}
async function newTable(leaveTypeId: string, name: string, over: Partial<typeof schema.entitlementTemplate.$inferInsert> = {}) {
  const lineageId = randomUUID();
  await owner.db.insert(schema.entitlementTemplate).values({ id: lineageId, lineageId, tenantId: b.tenantId, leaveTypeId, name, serviceBands: [{ fromYears: 0, toYears: null, days: 10 }], validFrom: '2020-01-01', ...over });
  return lineageId;
}
async function select(templateLineageId: string, name: string, over: Partial<typeof schema.entitlementEligibilityRule.$inferInsert> = {}) {
  const lineageId = randomUUID();
  await owner.db.insert(schema.entitlementEligibilityRule).values({ id: lineageId, lineageId, tenantId: b.tenantId, name, templateLineageId, criteria: {}, validFrom: '2020-01-01', ...over });
  return lineageId;
}
/** A leave type with no rule of its own, so its tables' maximum balance is the one the engine reads. */
async function withEverything(name: string) {
  const id = await newType(name);
  const a = await newTable(id, 'Fictional Table A', { serviceBands: [{ fromYears: 0, toYears: null, days: 10, maxBalanceDays: 0 }] });
  await newTable(id, 'Fictional Table B');
  await select(a, 'Fictional Contract Staff', { validTo: ended });
  await select(a, 'Fictional Executives', { criteria: { gradeIds: [grades[0].id] }, validTo: ending });
  return id;
}
const stored = async (id: string) => (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0];
/** Every node's props in a snapshot of the page. */
function propsIn(node: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(node)) {
    for (const child of node) propsIn(child, out);
  } else if (node && typeof node === 'object') {
    const record = node as Record<string, unknown>;
    if (record.props && typeof record.props === 'object') out.push(record.props as Record<string, unknown>);
    for (const value of Object.values(record)) propsIn(value, out);
  }
  return out;
}
async function review(leaveTypeId: string) {
  const tree = await serverTreeSnapshot(await LeaveTypesPage({ searchParams: Promise.resolve({ view: 'review', leaveType: leaveTypeId }) }));
  const props = propsIn(tree);
  const testIds = props.map((p) => p['data-testid']).filter((v): v is string => typeof v === 'string');
  return { text: JSON.stringify(tree), testIds, checks: testIds.filter((v) => v.startsWith('review-check-')).map((v) => v.slice('review-check-'.length)) };
}
const makeActive = async (id: string) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ id, archived: 'false', returnTo: 'review' })) fd.set(k, v);
  try {
    await archiveLeaveTypeAction(fd);
  } catch (e) {
    const url = (e as { url?: string }).url;
    if (url) return url;
    throw e;
  }
  throw new Error('expected a redirect');
};
const TABLE_WARNINGS = ['table_without_rule', 'rule_expired', 'rule_expiring', 'grades_without_table', 'max_balance_zero'];

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  ctx = adminCtx(b);
  state.session = ctx;
  grades = await owner.db
    .insert(schema.jobGrade)
    .values(['Fictional Grade 1', 'Fictional Grade 2'].map((name, rank) => ({ tenantId: b.tenantId, code: `RH${rank}`, name, rank: 90 + rank })))
    .returning({ id: schema.jobGrade.id, name: schema.jobGrade.name });
}, 600_000);
afterAll(() => closeAll());

describe('4a310717 · Review & Activate with the warnings the tables had on Leave Policy', () => {
  it('shows each once while the leave type is inactive, lets it be made active, and shows them still', async () => {
    const id = await withEverything('Fictional Study Leave');
    const before = await review(id);
    expect(before.checks.filter((c) => TABLE_WARNINGS.includes(c))).toEqual(TABLE_WARNINGS);
    for (const said of ['no_rule_in_force', 'no_entitlement_table', 'noTableInForce']) expect(before.checks, said).not.toContain(said);
    expect(before.text).toContain('Fictional Contract Staff');
    expect(before.text).toContain('Fictional Executives');
    expect(before.testIds).toContain('review-activate');
    expect(before.testIds).not.toContain('review-to-fix');

    expect(await makeActive(id), 'back to the page, with no refusal').toBe(`/admin/leave-config/types?view=review&leaveType=${id}`);
    expect((await stored(id)).archivedAt).toBeNull();
    const after = await review(id);
    expect(after.checks).toEqual(before.checks);
    expect(after.testIds).not.toContain('review-activation');
  }, 300_000);

  it('activation answers the same for a leave type with none of them, and is still refused for what must be fixed', async () => {
    const healthy = await newType('Fictional Healthy Leave');
    await newTable(healthy, 'Fictional Only Table');
    expect((await review(healthy)).checks.filter((c) => TABLE_WARNINGS.includes(c) || c === 'no_rule_in_force'), 'the only table goes to everyone').toEqual([]);
    expect(await makeActive(healthy)).toBe(`/admin/leave-config/types?view=review&leaveType=${healthy}`);

    const broken = await withEverything('Fictional Rounding Leave');
    await owner.db.update(schema.leaveType).set({ entitlementRoundingMethod: 'custom', entitlementRoundingBands: [{ from: '0.50', to: '0.20', roundTo: 'up' }] }).where(eq(schema.leaveType.id, broken));
    expect((await review(broken)).testIds).toContain('review-activate-blocked');
    expect(await makeActive(broken)).toContain('&error=');
    expect((await stored(broken)).archivedAt, 'refused: still inactive').not.toBeNull();
  }, 300_000);

  it('a default table in force ends the warnings about who is left out; the ended selection is still named', async () => {
    const id = await newType('Fictional Default Leave');
    const main = await newTable(id, 'Fictional Main Table');
    const other = await newTable(id, 'Fictional Other Table');
    await select(other, 'Fictional Seasonal Staff', { validTo: ended });
    expect((await review(id)).checks).toEqual(expect.arrayContaining(['no_rule_in_force', 'rule_expired']));
    await owner.db.update(schema.leaveType).set({ defaultEntitlementTemplateLineageId: main }).where(eq(schema.leaveType.id, id));
    const checks = (await review(id)).checks;
    expect(checks).not.toContain('no_rule_in_force');
    expect(checks).toEqual(expect.arrayContaining(['table_without_rule', 'rule_expired']));
  }, 300_000);

  it('days per event come from no table: nothing is said about the tables such a leave type still stores', async () => {
    const id = await withEverything('Fictional Event Leave');
    expect((await review(id)).checks).toEqual(expect.arrayContaining(TABLE_WARNINGS));
    await owner.db.update(schema.leaveType).set({ yearCycleOverride: 'event', eventDaysPerEvent: '3.00' }).where(eq(schema.leaveType.id, id));
    expect((await review(id)).checks.filter((c) => TABLE_WARNINGS.includes(c))).toEqual([]);
  }, 300_000);
});

describe('4a310717 · the rows behind them', () => {
  it('are the leave type\'s own, every version, and derive what Leave Balance Health derives', async () => {
    const id = await withEverything('Fictional Compared Leave');
    await newTable(id, 'Fictional Stopped Table', { validTo: ended });
    await owner.db.update(schema.leaveType).set({ archivedAt: null }).where(eq(schema.leaveType.id, id));
    const rows = await leaveTypeHealthRows(ctx, { leaveTypeId: id });
    expect(rows.templates).toEqual(await listEntitlementTemplates(ctx, { leaveTypeId: id }));
    expect(rows.templates.map((x) => x.name).sort()).toEqual(['Fictional Stopped Table', 'Fictional Table A', 'Fictional Table B']);
    const own = new Set(rows.templates.map((x) => x.lineageId));
    const all = await listEligibilityRules(ctx);
    expect(rows.rules).toEqual(all.filter((r) => own.has(r.templateLineageId)));
    expect(rows.rules.map((r) => r.name)).toEqual(['Fictional Contract Staff', 'Fictional Executives']);
    expect(all.length, 'other leave types have selections too').toBeGreaterThan(rows.rules.length);
    const active = await owner.db.select({ id: schema.jobGrade.id }).from(schema.jobGrade).where(and(eq(schema.jobGrade.tenantId, b.tenantId), isNull(schema.jobGrade.archivedAt)));
    expect(rows.grades.map((g) => g.id).sort()).toEqual(active.map((g) => g.id).sort());

    const listed = (await listLeaveTypes(ctx, { includeArchived: true })).find((x) => x.id === id)!;
    const mine = leaveTypeConfigHealth({ leaveType: healthLeaveType(listed, false), ...rows, today });
    const { leaveTypes, templates, rules, activeGrades } = await loadEntitlementTablesData(ctx);
    const page = leaveConfigHealthAll({ leaveTypes, templates, rules, grades: activeGrades, today }).find((h) => h.leaveTypeId === id)!;
    expect({ ...mine, gradesWithoutTable: [...mine.gradesWithoutTable].sort() }).toEqual({ ...page, gradesWithoutTable: [...page.gradesWithoutTable].sort() });
    expect(reviewHealthWarnings(mine, { tableMaximumsUsed: true }).map((w) => w.code)).toEqual(TABLE_WARNINGS);
  }, 300_000);

  it('cost the same with twelve more tables, selections and grades', async () => {
    const id = await withEverything('Fictional Counted Leave');
    const read = async () => {
      const seen = await observeStatements(() => leaveTypeHealthRows(ctx, { leaveTypeId: id }));
      return { rows: seen.result, transactions: seen.transactions, statements: seen.statements.length };
    };
    await read(); // The first read on a connection asks the driver's own question as well.
    const few = await read();
    expect([few.transactions, few.statements], 'one transaction: who asks, then tables, selections and grades').toEqual([1, 4]);
    for (let n = 0; n < 12; n++) {
      await select(await newTable(id, `Fictional Extra Table ${n}`), `Fictional extra ${n}`);
      await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: `RX${n}`, name: `Fictional Extra Grade ${n}`, rank: 200 + n });
    }
    const many = await read();
    expect([many.rows.templates.length, many.rows.rules.length]).toEqual([few.rows.templates.length + 12, few.rows.rules.length + 12]);
    expect(many.rows.grades.length).toBe(few.rows.grades.length + 12);
    expect([many.transactions, many.statements]).toEqual([few.transactions, few.statements]);
  }, 300_000);
});
