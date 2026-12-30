/**
 * ADR 0181 read budgets for board ae9af453 (docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3), Generate Entitlement:
 *  - the page (app/admin/leave-config/generate/page.tsx): the four steps' choices and ten past runs, and no employee;
 *  - View Results of a past run (app/admin/leave/generate/actions.ts#readGenerationRunAction), the employees it added leave for
 *    (#readGenerationRunAddedAction) and the runs of a page asked for again while one is running (#readGenerationRunsAction).
 *
 * On the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts) at 3,000 employments with 1,201 runs, one
 * of them of everybody, each is called as the browser calls it (real modules; session and translations mocked at the Next.js
 * edge only) for the group administrator, the administrator granted all 71 companies one by one, and an administrator of one
 * company. It proves:
 *  - budget: no measurement exceeds BUDGETS. Budgets only go down; raising one needs an ADR note;
 *  - no per-company, per-run or per-employee loop: 71 companies cost no more statements than one, a run of everybody no more
 *    than a run of three;
 *  - the answers are right, against counts the database owner makes.
 *
 * THE REHEARSAL (previewLeaveGenerationAction) IS MEASURED AND NOT BUDGETED. Its calculation is as it was; its time, statements
 * and answer size for 3,000 employees are printed, and its answer is checked against the owner's own counts.
 * Every measurement is printed as one `AE9AF453_BUDGET {json}` line. All names are invented.
 */
import { gzipSync } from 'node:zlib';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/generate' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import LeaveConfigGeneratePage from '../app/admin/leave-config/generate/page';
import { previewLeaveGenerationAction, readGenerationRunAction, readGenerationRunAddedAction, readGenerationRunsAction } from '../app/admin/leave/generate/actions';
import { GenerateForm } from '../components/leave/generate-form';
import { GenerateRecords } from '../components/leave/generate-records';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { generationFigures } from '../lib/leave-generation-results';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';

type Key = 'page' | 'results' | 'added' | 'again';
/** The largest (transactions, statements) allowed over every persona below. */
const BUDGETS: Record<Key, { transactions: number; statements: number }> = {
  page: { transactions: 11, statements: 23 },
  results: { transactions: 1, statements: 3 },
  added: { transactions: 1, statements: 3 },
  again: { transactions: 1, statements: 2 },
};
type Persona = 'group' | 'multi' | 'single';
const PERSONAS: Persona[] = ['group', 'multi', 'single'];
const YEAR = 2026;
const EMPLOYMENTS = 3000;
/** Distinct runs beside the one of everybody, which is the newest. */
const OTHERS = 1200;
/** Lines View Results reads at most. */
const RESULT_LINES = 2000;
let b: Base;
let fixture: ScaleFixture;
let everybodyRun = '';
let runOfThree = '';
/** a90db304: an automatic run, from before every other, that added two leave types for everybody. */
let automaticRun = '';

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: EMPLOYMENTS, events: 200 });
  const [medical, study] = (await owner.db.insert(schema.leaveType)
    .values(['Medical', 'Study'].map((name) => ({ tenantId: b.tenantId, code: `FX${name.toUpperCase()}`, name: `Fictional ${name}`, paid: true })))
    .returning({ id: schema.leaveType.id })).map((r) => r.id);
  await seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays: 12, validFrom: '2020-01-01' });
  await seedEntitlement(adminCtx(b), { leaveTypeId: medical, annualDays: 14, validFrom: '2020-01-01' });
  // Run i, i hours ago, by each administrator in turn, of every leave type, of one or of three; twelve share each instant.
  const types = [[], [medical], [b.annualLeaveTypeId, medical, study]];
  const makers = PERSONAS.map((p) => fixture.personas[p].userId);
  await owner.db.execute(sql`insert into leave_generation_run (tenant_id, actor_user_id, leave_year, leave_type_ids, target_mode, employees_selected, employees_passed, employees_failed, granted, created_at)
    select ${b.tenantId}::uuid, (${JSON.stringify(makers)}::jsonb ->> (i % 3))::uuid, 2025, ${JSON.stringify(types)}::jsonb -> (i % 3), 'criteria', 3, 1, 1, i, now() - (i / 12 + 1) * interval '1 hour'
      from generate_series(1, ${OTHERS}) i`);
  const [everybody, three] = (await owner.db.insert(schema.leaveGenerationRun).values([
    { tenantId: b.tenantId, actorUserId: b.adminUserId, leaveYear: YEAR, targetMode: 'criteria', createdAt: new Date() },
    { tenantId: b.tenantId, actorUserId: b.adminUserId, leaveYear: YEAR, targetMode: 'individual', createdAt: new Date('2020-01-01T00:00:00Z') },
  ]).returning({ id: schema.leaveGenerationRun.id })).map((r) => r.id);
  everybodyRun = everybody;
  runOfThree = three;
  await owner.db.execute(sql`insert into leave_generation_run_item (tenant_id, run_id, employment_id, leave_type_id, outcome)
    select e.tenant_id, ${everybody}::uuid, e.id, ${study}::uuid, 'no_entitlement' from employment e where e.tenant_id = ${b.tenantId}::uuid`);
  await owner.db.execute(sql`insert into leave_generation_run_item (tenant_id, run_id, employment_id, leave_type_id, outcome)
    select e.tenant_id, ${three}::uuid, e.id, ${study}::uuid, 'no_entitlement' from employment e where e.company_id = ${fixture.singleCompanyId}::uuid order by e.id limit 3`);
  const slot = new Date('2019-12-31T16:00:00Z');
  const [automatic] = await owner.db.insert(schema.leaveGenerationRun).values({
    tenantId: b.tenantId, leaveYear: 2020, targetMode: 'criteria', executionType: 'scheduler', employeeGroup: 'existing', slotAt: slot, startedAt: slot, finishedAt: slot, createdAt: slot,
    leaveTypeIds: [b.annualLeaveTypeId, medical], employeesSelected: EMPLOYMENTS, employeesPassed: EMPLOYMENTS,
  }).returning({ id: schema.leaveGenerationRun.id });
  automaticRun = automatic.id;
  await owner.db.execute(sql`insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, generation_run_id)
    select e.tenant_id, e.id, t.id, 'accrual', t.days, '2020-01-01', ${automatic.id}::uuid
      from employment e cross join (values (${b.annualLeaveTypeId}::uuid, 1.0), (${medical}::uuid, 0.5)) t(id, days) where e.tenant_id = ${b.tenantId}::uuid`);
  await owner.client.unsafe('analyze public.leave_generation_run, public.leave_generation_run_item, public.leave_ledger, public.employment, public.person');
}, 600_000);
afterAll(closeAll);

/** The driver's own array-type lookup, sent once on each connection the pool newly opens. */
const driverSetUp = (text: string) => /^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);
const kb = (bytes: number) => Math.round(bytes / 1024);
function sizeOf(answer: unknown) {
  const text = JSON.stringify(answer);
  return { answerKb: kb(Buffer.byteLength(text)), gzipKb: kb(gzipSync(text).length) };
}
async function observe<T>(key: string, label: string, persona: Persona, work: () => Promise<T>) {
  state.session = { ...fixture.personas[persona] } satisfies SessionContext;
  const observed = await observeStatements(work);
  const statements = observed.statements.filter((s) => !driverSetUp(s.sql)).length;
  const size = key === 'page' ? {} : sizeOf(observed.result);
  console.log('AE9AF453_BUDGET ' + JSON.stringify({ key, label, persona, transactions: observed.transactions, statements, ms: Math.round(observed.ms), ...size }));
  expect(observed.transactions, `${key} ${label} ${persona} transactions`).toBeGreaterThan(0);
  return { value: observed.result, statements, transactions: observed.transactions };
}
async function measure<T>(key: Key, label: string, persona: Persona, work: () => Promise<T>) {
  const seen = await observe(key, label, persona, work);
  expect.soft(seen.transactions, `${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
  expect.soft(seen.statements, `${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
  return seen;
}
const count = async (query: ReturnType<typeof sql>): Promise<number> => Number([...(await owner.db.execute<{ n: number }>(query))][0].n);
/** The company an administrator is limited to, for the owner's own counts. A person also sees their own record. */
const within = (persona: Persona) => persona === 'single'
  ? sql`(e.company_id = ${fixture.singleCompanyId}::uuid or e.person_id = ${fixture.personas.single.personId}::uuid)` : sql`true`;
const people = (persona: Persona) => count(sql`select count(*)::int as n from employment e where e.tenant_id = ${b.tenantId}::uuid and ${within(persona)}`);

type Props<C extends (props: never) => unknown> = Parameters<C>[0];
/** What the page hands to one of its parts. */
function propsOf<C extends (props: never) => unknown>(node: ReactNode, part: C): Props<C> | null {
  if (Array.isArray(node)) return node.map((child) => propsOf(child, part)).find(Boolean) ?? null;
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<{ children?: ReactNode }>;
  return (el.type as unknown) === part ? (el.props as unknown as Props<C>) : propsOf(el.props.children, part);
}

describe(`Generate Entitlement at group scale (71 companies, ${EMPLOYMENTS} employments, ${OTHERS + 3} runs)`, () => {
  it('the page costs the same for one company and for 71, on its first page of records and on a later one', async () => {
    const costs: number[] = [];
    for (const persona of PERSONAS) {
      const open = (params: Record<string, string>) => () => LeaveConfigGeneratePage({ searchParams: Promise.resolve(params) });
      const first = await measure('page', 'open', persona, open({}));
      const records = propsOf(first.value, GenerateRecords)!;
      expect(records.rows).toHaveLength(10);
      expect(records.rows[0]).toMatchObject({ id: everybodyRun, leaveTypes: null });
      // Every leave type, one or three, as run i (which granted i) was made.
      for (const r of records.rows.slice(1)) expect(r.leaveTypes?.length ?? 0, `run ${r.granted}`).toBe([0, 1, 3][r.granted! % 3]);
      expect(records.rows.slice(1).every((r) => r.runBy?.startsWith('Fictional ')), 'each names who ran it').toBe(true);
      expect(records.total).toEqual({ count: 1000, capped: true });
      // The choices, and nobody's name: employees are searched for when HR picks them.
      const form = propsOf(first.value, GenerateForm)!;
      expect(form.leaveTypes).toHaveLength(3);
      expect(JSON.stringify([form.leaveTypes, form.criteriaSections])).not.toContain('Fictional Person');
      const later = await measure('page', 'a later page of records', persona, open({ runsPage: '1', runsAfter: records.rows.at(-1)!.id }));
      const next = propsOf(later.value, GenerateRecords)!;
      expect(next.rows).toHaveLength(10);
      expect(next.from).toBe(11);
      expect(next.rows.map((r) => r.id).filter((id) => records.rows.some((r) => r.id === id))).toEqual([]);
      // a90db304: narrowed by a leave type, to how a run ended and to how it was started.
      const narrowed = await measure('page', 'narrowed records', persona, open({ runsLeaveType: b.annualLeaveTypeId, runsStatus: 'completed', runsExecution: 'manual' }));
      const only = propsOf(narrowed.value, GenerateRecords)!;
      expect(only.leaveType).toBe('Annual Leave');
      // Of every leave type, or of the three with this one among them.
      expect(only.rows.map((r) => r.leaveTypes?.length ?? 0).every((n) => n !== 1), 'no run of Medical alone').toBe(true);
      expect(only.rows).toHaveLength(10);
      costs.push(first.statements, later.statements, narrowed.statements);
    }
    expect(new Set(costs).size, `one cost: ${costs.join(', ')}`).toBe(1);
  }, 600_000);

  it('View Results costs the same for three employees and for everybody', async () => {
    const costs: number[] = [];
    for (const persona of PERSONAS) {
      const visible = await people(persona);
      const all = await measure('results', 'of everybody', persona, () => readGenerationRunAction({ runId: everybodyRun }));
      expect(all.value).toMatchObject({ ok: true, value: { id: everybodyRun, truncated: visible > RESULT_LINES } });
      expect(all.value.ok && all.value.value!.employees).toHaveLength(Math.min(visible, RESULT_LINES));
      const three = await measure('results', 'of three', persona, () => readGenerationRunAction({ runId: runOfThree }));
      expect(three.value.ok && three.value.value!.employees).toHaveLength(3);
      costs.push(all.statements, three.statements);
    }
    expect(new Set(costs).size, `one cost: ${costs.join(', ')}`).toBe(1);
  }, 600_000);

  it('the employees a run added leave for, and the runs asked for again, cost the same for one company and for 71', async () => {
    const added = await count(sql`select count(distinct l.employment_id)::int as n from leave_ledger l where l.generation_run_id = ${automaticRun}::uuid`);
    // Everybody of the customer: the fixture's employees, and its administrators, who are employees too.
    expect(added).toBe(await people('group'));
    expect(added).toBeGreaterThanOrEqual(EMPLOYMENTS);
    const costs: number[] = [];
    for (const persona of PERSONAS) {
      const visible = await people(persona);
      const seen: string[] = [];
      let after: string | null = null;
      for (let i = 0; i < 3; i++) {
        const { value, statements } = await measure('added', `page ${i + 1}`, persona, () => readGenerationRunAddedAction({ runId: automaticRun, search: '', after }));
        if (!value.ok) throw new Error(value.error);
        expect(value.value.total).toEqual({ count: visible, capped: false });
        expect(value.value.rows.every((r) => r.days === 1.5 && r.leaveTypes.length === 2)).toBe(true);
        seen.push(...value.value.rows.map((r) => r.employmentId));
        costs.push(statements);
        after = value.value.next;
        if (after === null) break;
      }
      expect(new Set(seen).size).toBe(Math.min(visible, 150));
      const again = await measure('again', 'a page of runs', persona, () => readGenerationRunsAction({ runIds: [everybodyRun, runOfThree, automaticRun] }));
      expect(again.value.ok && again.value.value.map((r) => r.id).sort()).toEqual([everybodyRun, runOfThree, automaticRun].sort());
    }
    expect(new Set(costs).size, `one cost: ${costs.join(', ')}`).toBe(1);
  }, 600_000);

  it('the rehearsal covers everybody the administrator may see, and its cost is printed', async () => {
    const everyone = { year: YEAR, leaveTypeIds: [] as string[], targetMode: 'criteria' as const, criteria: {}, employmentIds: [] as string[] };
    for (const persona of PERSONAS) {
      const visible = await people(persona);
      const { value } = await observe('rehearsal', 'every leave type', persona, () => previewLeaveGenerationAction(everyone));
      const figures = generationFigures(value.employees);
      expect(figures.matched).toBe(visible);
      expect(figures.granted + figures.alreadyGranted + figures.toReview).toBe(visible);
      expect(value.employees.filter((e) => e.employeeCode === null || !e.name)).toEqual([]);
    }
    const one = await observe('rehearsal', 'one leave type', 'group', () => previewLeaveGenerationAction({ ...everyone, leaveTypeIds: [b.annualLeaveTypeId] }));
    expect(one.value.employees).toHaveLength(await people('group'));
    const few = await observe('rehearsal', 'one leave type, three employees', 'group', () =>
      previewLeaveGenerationAction({ ...everyone, leaveTypeIds: [b.annualLeaveTypeId], targetMode: 'individual', employmentIds: fixture.activeEmploymentIds.slice(0, 3) }));
    expect(few.value.employees).toHaveLength(3);
  }, 900_000);
});
