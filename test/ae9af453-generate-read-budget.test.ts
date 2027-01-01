/**
 * ADR 0181 read budgets for boards ae9af453, fed8129b and 470dbc9d (docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3), Generate Entitlement:
 *  - the page (app/admin/leave-config/generate/page.tsx): the three steps' choices, the run that has just ended, and no employee,
 *    unless the address asks to generate again for the ones a run failed for (470dbc9d);
 *  - its History Log (app/admin/leave-config/generate/history/page.tsx, fed8129b revision 2): ten past runs, and nothing else;
 *  - View Results of a past run (app/admin/leave/generate/actions.ts#readGenerationRunAction), the employees it added leave for
 *    (#readGenerationRunAddedAction) and the runs of a page asked for again while one is running (#readGenerationRunsAction);
 *  - fed8129b: everybody of a past run, twenty-five at a time (#readGenerationRunEmployeesAction);
 *  - 470dbc9d: who is selected in step 2, twenty-five at a time (#readGenerationSelectionAction), and whom a run failed for
 *    (#readGenerationRunFailedAction).
 *
 * On the fictional 71-company group fixture (test/helpers/ai-centre-scale-fixture.ts) at 5,000 employments with 1,201 runs, two
 * of them of everybody, each is called as the browser calls it (real modules; session and translations mocked at the Next.js
 * edge only) for the group administrator, the administrator granted all 71 companies one by one, and an administrator of one
 * company. It proves:
 *  - budget: no measurement exceeds BUDGETS. Budgets only go down; raising one needs an ADR note;
 *  - no per-company, per-run or per-employee loop: 71 companies cost no more statements than one, a run of everybody no more
 *    than a run of three, and a selection of 5,000 employees no more than one of three;
 *  - the answers are right, against counts the database owner makes.
 *
 * UPDATED FOR 470dbc9d revision 2, on purpose: the rehearsal of step 3 (2.6 seconds for 3,000 employees on 29 December 2026) and the
 * pages of it are withdrawn with that step. What the form asks instead is the selection alone, measured and budgeted here.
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

import LeaveGenerationHistoryPage from '../app/admin/leave-config/generate/history/page';
import LeaveConfigGeneratePage from '../app/admin/leave-config/generate/page';
import {
  readGenerationRunAction, readGenerationRunAddedAction, readGenerationRunEmployeesAction, readGenerationRunFailedAction, readGenerationRunsAction, readGenerationSelectionAction,
} from '../app/admin/leave/generate/actions';
import { GenerateForm } from '../components/leave/generate-form';
import { GenerateRecords } from '../components/leave/generate-records';
import { GenerateRunCard } from '../components/leave/generate-run-card';
import { GenerateRunPanel } from '../components/leave/generate-run-panel';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { createLeaveGenerationJob } from '../core/leave-cohort-job';
import { todayInKualaLumpur } from '../lib/hr-date';
import { GENERATION_PEOPLE_PAGE } from '../lib/leave-generation-people';
import { GENERATION_PERSON_STATUSES, statusLetter, type GenerationCompanyCounts, type GenerationPersonStatus, type GenerationTargetMode } from '../lib/leave-generation-status';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';

type Key = 'page' | 'page_again' | 'history' | 'results' | 'added' | 'again' | 'people' | 'selection' | 'failed';
/** The largest (transactions, statements) allowed over every persona below. */
const BUDGETS: Record<Key, { transactions: number; statements: number }> = {
  // fed8129b revision 2: 23 statements while the ten past runs were on it.
  page: { transactions: 11, statements: 22 },
  // 470dbc9d: the same page with the failed employees of a run chosen. It stays within the 23 recorded for the page before.
  page_again: { transactions: 11, statements: 23 },
  history: { transactions: 1, statements: 3 },
  results: { transactions: 1, statements: 3 },
  added: { transactions: 1, statements: 3 },
  again: { transactions: 1, statements: 2 },
  people: { transactions: 1, statements: 7 },
  selection: { transactions: 1, statements: 6 },
  failed: { transactions: 1, statements: 3 },
};
type Persona = 'group' | 'multi' | 'single';
const PERSONAS: Persona[] = ['group', 'multi', 'single'];
const YEAR = 2026;
const EMPLOYMENTS = 5000;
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
/** fed8129b: a manual run of everybody that kept the status of each. */
let keptRun = '';
/** What it kept: of every ten employees one was given leave, seven had it, a rule left one out and one waits for HR. */
const KEPT: GenerationPersonStatus[] = ['ready', ...Array<GenerationPersonStatus>(7).fill('granted'), 'not_eligible', 'needs_review'];
const OUTCOME = { ready: 'granted', granted: 'already_open', not_eligible: 'no_entitlement', needs_review: 'information_correction_review' } as const;
let kept: { id: string; companyId: string; name: string; status: GenerationPersonStatus }[] = [];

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
  const everyone = [...(await owner.db.execute<{ id: string; company: string; name: string }>(sql`
    select e.id, e.company_id as company, p.full_name as name from employment e join person p on p.id = e.person_id where e.tenant_id = ${b.tenantId}::uuid order by p.full_name, e.id`))];
  kept = everyone.map((e, i) => ({ id: e.id, companyId: e.company, name: e.name, status: KEPT[i % KEPT.length] }));
  const companies: Record<string, GenerationCompanyCounts> = {};
  for (const e of kept) {
    const n = (companies[e.companyId] ??= [0, 0, 0, 0, 0, 0, 0]);
    n[GENERATION_PERSON_STATUSES.indexOf(e.status)] += 1;
    if (e.status !== 'needs_review') n[e.status === 'not_eligible' ? 5 : 4] += 1;
  }
  const inAll = (status: GenerationPersonStatus) => kept.filter((e) => e.status === status).length;
  const statuses = [...kept].sort((x, y) => (x.id < y.id ? -1 : 1)).map((e) => statusLetter(e.status)).join('');
  const [keeping] = await owner.db.insert(schema.leaveGenerationRun).values({
    tenantId: b.tenantId, actorUserId: b.adminUserId, leaveYear: YEAR, targetMode: 'criteria', leaveTypeIds: [b.annualLeaveTypeId, medical], createdAt: new Date('2020-02-01T00:00:00Z'),
    employeesSelected: kept.length, employeesPassed: inAll('ready') + inAll('granted'), employeesFailed: inAll('not_eligible'), granted: inAll('ready'),
    summary: { v: 1, types: [], notGranted: {}, people: { total: kept.length, ready: inAll('ready'), granted: inAll('granted'), notEligible: inAll('not_eligible'), needsReview: inAll('needs_review'), statuses, companies } },
  }).returning({ id: schema.leaveGenerationRun.id });
  keptRun = keeping.id;
  await owner.db.execute(sql`insert into leave_generation_run_item (tenant_id, run_id, employment_id, leave_type_id, outcome, days)
    select ${b.tenantId}::uuid, ${keptRun}::uuid, (k ->> 'id')::uuid, t.id, k ->> 'outcome', case when k ->> 'outcome' = 'granted' then 12 else 0 end
      from jsonb_array_elements(${JSON.stringify(kept.map((e) => ({ id: e.id, outcome: OUTCOME[e.status] })))}::jsonb) k cross join (values (${b.annualLeaveTypeId}::uuid), (${medical}::uuid)) t(id)`);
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
  const size = key === 'page' || key === 'page_again' || key === 'history' ? {} : sizeOf(observed.result);
  console.log('AE9AF453_BUDGET ' + JSON.stringify({ key, label, persona, transactions: observed.transactions, statements, ms: Math.round(observed.ms), ...size }));
  expect(observed.transactions, `${key} ${label} ${persona} transactions`).toBeGreaterThan(0);
  return { value: observed.result, statements, transactions: observed.transactions, texts: observed.statements.map((s) => s.sql) };
}
async function measure<T>(key: Key, label: string, persona: Persona, work: () => Promise<T>) {
  const seen = await observe(key, label, persona, work);
  expect.soft(seen.transactions, `${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
  expect.soft(seen.statements, `${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
  return seen;
}
const count = async (query: ReturnType<typeof sql>): Promise<number> => Number([...(await owner.db.execute<{ n: number }>(query))][0].n);
/** The company an administrator is limited to, for the owner's own counts. fed8129b: their own record is in another company, where they
 *  are not HR, and is in no run of theirs. */
const within = (persona: Persona) => persona === 'single' ? sql`e.company_id = ${fixture.singleCompanyId}::uuid` : sql`true`;
const people = (persona: Persona) => count(sql`select count(*)::int as n from employment e where e.tenant_id = ${b.tenantId}::uuid and ${within(persona)}`);

type Props<C extends (props: never) => unknown> = Parameters<C>[0];
/** What the page hands to one of its parts. */
function propsOf<C extends (props: never) => unknown>(node: ReactNode, part: C): Props<C> | null {
  if (Array.isArray(node)) return node.map((child) => propsOf(child, part)).find(Boolean) ?? null;
  if (!isValidElement(node)) return null;
  const el = node as ReactElement<{ children?: ReactNode }>;
  return (el.type as unknown) === part ? (el.props as unknown as Props<C>) : propsOf(el.props.children, part);
}

describe(`Generate Entitlement at group scale (71 companies, ${EMPLOYMENTS} employments, ${OTHERS + 4} runs)`, () => {
  it('the page costs the same for one company and for 71, and reads no past run and no employee', async () => {
    const costs: number[] = [];
    for (const persona of PERSONAS) {
      const opened = await measure('page', 'open', persona, () => LeaveConfigGeneratePage({ searchParams: Promise.resolve({}) }));
      // The choices, and nobody's name: employees are searched for when HR picks them.
      const form = propsOf(opened.value, GenerateForm)!;
      expect(form.leaveTypes).toHaveLength(3);
      expect(JSON.stringify([form.leaveTypes, form.criteriaSections])).not.toContain('Fictional Person');
      expect(propsOf(opened.value, GenerateRecords)).toBeNull();
      expect(propsOf(opened.value, GenerateRunPanel)?.rows).toEqual([]);
      expect(opened.texts.length, 'non-vacuous').toBeGreaterThan(5);
      expect(opened.texts.filter((text) => text.includes('leave_generation_run')), 'fed8129b revision 2: the past runs are on a page of their own').toEqual([]);
      costs.push(opened.statements);
    }
    expect(new Set(costs).size, `one cost: ${costs.join(', ')}`).toBe(1);
  }, 600_000);

  it('the History Log costs the same for one company and for 71, on its first page, on a later one and narrowed', async () => {
    const costs: number[] = [];
    const typesOf = new Map([...(await owner.db.execute<{ id: string; n: number }>(sql`select id, coalesce(jsonb_array_length(leave_type_ids), 0) as n from leave_generation_run`))].map((r) => [r.id, r.n]));
    for (const persona of PERSONAS) {
      const open = (params: Record<string, string>) => () => LeaveGenerationHistoryPage({ searchParams: Promise.resolve(params) });
      const first = await measure('history', 'open', persona, open({}));
      const records = propsOf(first.value, GenerateRecords)!;
      expect(records.rows).toHaveLength(10);
      expect(records.rows[0]).toMatchObject({ id: everybodyRun, leaveTypes: null });
      // Every leave type, one or three, as each was made.
      for (const r of records.rows.slice(1)) expect(r.leaveTypes?.length ?? 0, `run ${r.id}`).toBe(typesOf.get(r.id));
      // fed8129b: made before the counts by status were kept, and nothing is worked out for them now.
      expect(records.rows.every((r) => r.people === null)).toBe(true);
      expect(records.rows.slice(1).every((r) => r.runBy?.startsWith('Fictional ')), 'each names who ran it').toBe(true);
      expect(records.total).toEqual({ count: 1000, capped: true });
      const later = await measure('history', 'a later page of records', persona, open({ runsPage: '1', runsAfter: records.rows.at(-1)!.id }));
      const next = propsOf(later.value, GenerateRecords)!;
      expect(next.rows).toHaveLength(10);
      expect(next.from).toBe(11);
      expect(next.rows.map((r) => r.id).filter((id) => records.rows.some((r) => r.id === id))).toEqual([]);
      // a90db304: narrowed by a leave type, to how a run ended and to how it was started.
      const narrowed = await measure('history', 'narrowed records', persona, open({ runsLeaveType: b.annualLeaveTypeId, runsStatus: 'completed', runsExecution: 'manual' }));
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

  it('fed8129b · everybody of a past run, a page at a time: the same for one company and for 71, filtered or searched', async () => {
    for (const persona of PERSONAS) {
      const mine = persona === 'single' ? kept.filter((e) => e.companyId === fixture.singleCompanyId) : kept;
      const read = async (label: string, at: { status?: GenerationPersonStatus; search?: string; after?: string | null }) => {
        const { value } = await measure('people', label, persona, () => readGenerationRunEmployeesAction({ runId: keptRun, status: at.status ?? null, search: at.search ?? '', after: at.after ?? null }));
        if (!value.ok || !value.value) throw new Error(value.ok ? 'The run kept nobody' : value.error);
        return value.value;
      };
      const first = await read('page 1', {});
      expect(first.total).toEqual({ count: mine.length, capped: false });
      expect(first.rows.map((r) => [r.employmentId, r.status])).toEqual(mine.slice(0, GENERATION_PEOPLE_PAGE).map((e) => [e.id, e.status]));
      for (const row of first.rows) {
        expect(row.days, row.name).toBe(row.status === 'ready' ? 24 : null);
        expect(row.why.map((w) => w.code), row.name).toEqual(
          { ready: ['added', 'added'], granted: ['up_to_date', 'up_to_date'], not_eligible: ['no_entitlement', 'no_entitlement'], needs_review: ['information_correction_review'] }[row.status]);
      }
      const second = await read('page 2', { after: first.next });
      expect(second.rows.map((r) => r.employmentId)).toEqual(mine.slice(GENERATION_PEOPLE_PAGE, 2 * GENERATION_PEOPLE_PAGE).map((e) => e.id));
      const review = mine.filter((e) => e.status === 'needs_review');
      const filtered = await read('needs review', { status: 'needs_review' });
      expect(filtered.total.count).toBe(review.length);
      expect(filtered.rows.map((r) => r.employmentId)).toEqual(review.slice(0, GENERATION_PEOPLE_PAGE).map((e) => e.id));
      const sought = mine[mine.length >> 1];
      const found = await read('one name', { search: sought.name });
      expect(found.rows.map((r) => r.employmentId)).toContain(sought.id);
      expect(found.rows.every((r) => r.name.includes(sought.name))).toBe(true);
      // An administrator of one company cannot find somebody of another by name either.
      if (persona === 'single') {
        const other = kept.find((e) => e.companyId !== fixture.singleCompanyId && !mine.some((m) => m.name.includes(e.name)))!;
        expect(await read('a name of another company', { search: other.name })).toMatchObject({ rows: [], total: { count: 0 } });
      }
      const again = await measure('again', 'the run that kept them', persona, () => readGenerationRunsAction({ runIds: [keptRun] }));
      const counts = again.value.ok ? again.value.value[0].people : null;
      expect(counts, 'the counts are of the same employees').toEqual({
        total: mine.length, ready: mine.filter((e) => e.status === 'ready').length, granted: mine.filter((e) => e.status === 'granted').length,
        notEligible: mine.filter((e) => e.status === 'not_eligible').length, needsReview: review.length,
      });
    }
  }, 600_000);

  it('470dbc9d · who is selected: the same for three employees and for 5,000, for one company and for 71, whichever way they are chosen', async () => {
    // Two tables of one leave type, each for some of the companies: the one way in which being in a table is asked of every employee.
    const [care] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'FXCARE', name: 'Fictional Care', paid: true }).returning({ id: schema.leaveType.id });
    const others = [...(await owner.db.execute<{ id: string }>(sql`select company_id as id from employment where company_id <> ${fixture.singleCompanyId}::uuid group by company_id order by count(*) desc limit 1`))][0].id;
    for (const [companyId, name] of [[fixture.singleCompanyId, 'Fictional care of one'], [others, 'Fictional care of another']]) {
      await seedEntitlement(adminCtx(b), { leaveTypeId: care.id, annualDays: 3, validFrom: '2020-01-01', companyId, name });
    }
    await owner.client.unsafe('analyze public.entitlement_template, public.entitlement_eligibility_rule, public.leave_type');
    const today = todayInKualaLumpur();
    const YEAR_OF_TODAY = Number(today.slice(0, 4));
    // Employed on 1 January or today, as the run selects them.
    const employed = sql`(select e.id, e.company_id from employment e where e.tenant_id = ${b.tenantId}::uuid and (
      (e.hired_on <= ${`${YEAR_OF_TODAY}-01-01`}::date and (e.terminated_on is null or e.terminated_on >= ${`${YEAR_OF_TODAY}-01-01`}::date))
      or (e.hired_on <= ${today}::date and (e.terminated_on is null or e.terminated_on >= ${today}::date))))`;
    const costs: Record<string, number[]> = {};
    for (const persona of PERSONAS) {
      const ask = async (label: string, asked: { targetMode: GenerationTargetMode; leaveTypeIds?: string[]; criteria?: Record<string, string[]>; employmentIds?: string[] }, at: { search?: string; after?: string | null } = {}) => {
        const { value, statements } = await measure('selection', label, persona, () => readGenerationSelectionAction({
          asked: { year: YEAR_OF_TODAY, leaveTypeIds: [], criteria: {}, employmentIds: [], ...asked }, search: at.search ?? '', after: at.after ?? null,
        }));
        if (!value.ok) throw new Error(value.error);
        (costs[persona] ??= []).push(statements);
        return value.value;
      };
      const everyone = await count(sql`select count(*)::int as n from ${employed} e where ${within(persona)}`);
      const all = await ask('no filter chosen', { targetMode: 'criteria' });
      expect(all).toMatchObject({ selected: everyone, total: { count: everyone, capped: false }, outside: null });
      expect(all.rows).toHaveLength(Math.min(everyone, GENERATION_PEOPLE_PAGE));
      const second = await ask('no filter chosen, page 2', { targetMode: 'criteria' }, { after: all.next });
      expect(second.rows.filter((r) => all.rows.some((x) => x.employmentId === r.employmentId))).toEqual([]);
      const found = await ask('no filter chosen, one Employee ID', { targetMode: 'criteria' }, { search: second.rows[0].employeeCode! });
      expect(found.rows.map((r) => r.employmentId)).toContain(second.rows[0].employmentId);
      expect(found.selected).toBe(everyone);
      const ofOne = await count(sql`select count(*)::int as n from ${employed} e where e.company_id = ${fixture.singleCompanyId}::uuid`);
      expect((await ask('one company', { targetMode: 'criteria', criteria: { companyIds: [fixture.singleCompanyId] } })).selected).toBe(ofOne);
      const three = kept.filter((e) => e.companyId === fixture.singleCompanyId).slice(0, 3).map((e) => e.id);
      expect((await ask('three picked', { targetMode: 'individual', employmentIds: three })).selected).toBe(3);

      // In a table: everybody's, and the two of one leave type that are not.
      expect(await ask('the tables of every leave type', { targetMode: 'tables' })).toMatchObject({ selected: everyone, outside: { employees: 0 } });
      const inTables = await count(sql`select count(*)::int as n from ${employed} e where ${within(persona)} and e.company_id in (${fixture.singleCompanyId}::uuid, ${others}::uuid)`);
      const held = await ask('tables for some of the companies', { targetMode: 'tables', leaveTypeIds: [care.id] });
      expect([held.selected, held.outside?.leaveType]).toEqual([inTables, { id: care.id, name: 'Fictional Care' }]);
      expect(held.outside!.employees).toBe(await count(sql`select count(*)::int as n from employment e where e.tenant_id = ${b.tenantId}::uuid and ${within(persona)} and e.company_id not in (${fixture.singleCompanyId}::uuid, ${others}::uuid)
        and e.hired_on <= ${today}::date and (e.terminated_on is null or e.terminated_on >= ${today}::date)`));
    }
    // The number of statements does not follow the companies: the administrator granted all 71 costs what one of one company costs.
    expect(costs.multi).toEqual(costs.single);
    expect(Math.max(...costs.group)).toBeLessThanOrEqual(Math.max(...costs.single));
  }, 900_000);

  it('470dbc9d · whom a run failed for, a page at a time, and the form opened for them again', async () => {
    const costs: string[] = [];
    for (const persona of PERSONAS) {
      const mine = persona === 'single' ? kept.filter((e) => e.companyId === fixture.singleCompanyId) : kept;
      const noTable = mine.filter((e) => e.status === 'not_eligible');
      const review = mine.filter((e) => e.status === 'needs_review');
      const read = async (label: string, at: { reason?: string; search?: string; after?: string | null }) => {
        const { value, statements } = await measure('failed', label, persona, () => readGenerationRunFailedAction({ runId: keptRun, reason: at.reason ?? null, search: at.search ?? '', after: at.after ?? null }));
        if (!value.ok || !value.value) throw new Error(value.ok ? 'There is no such run' : value.error);
        return { ...value.value, statements };
      };
      const first = await read('page 1', {});
      // Two leave types for each employee no table covers, and one row for each who waits for a review.
      expect(first).toMatchObject({
        employees: noTable.length + review.length, again: noTable.length, total: { count: noTable.length * 2 + review.length, capped: false },
        reasons: [{ reason: 'no_entitlement', employees: noTable.length }, { reason: 'information_correction', employees: review.length }],
      });
      expect(first.rows).toHaveLength(GENERATION_PEOPLE_PAGE);
      const second = await read('page 2', { after: first.next });
      const keyOf = (r: { employmentId: string; leaveTypeId: string | null }) => `${r.employmentId}|${r.leaveTypeId}`;
      expect(second.rows.map(keyOf).filter((key) => first.rows.map(keyOf).includes(key))).toEqual([]);
      const waiting = await read('one reason', { reason: 'information_correction' });
      expect(waiting.rows.map((r) => [r.employmentId, r.leaveTypeId])).toEqual(review.slice(0, GENERATION_PEOPLE_PAGE).map((e) => [e.id, null]));
      const found = await read('one name', { search: review[0].name });
      expect(found.rows.map((r) => r.employmentId)).toContain(review[0].id);
      costs.push(`${first.statements}`, `${second.statements}`, `${waiting.statements}`, `${found.statements}`);

      const again = await measure('page_again', 'generating again', persona, () => LeaveConfigGeneratePage({ searchParams: Promise.resolve({ again: keptRun }) }));
      const form = propsOf(again.value, GenerateForm)!;
      expect(form.again).toMatchObject({ runId: keptRun, year: YEAR, leaveTypeIds: expect.arrayContaining([b.annualLeaveTypeId]) });
      expect(form.again!.employees.map((e) => e.id).sort()).toEqual(noTable.map((e) => e.id).sort());
    }
    expect(new Set(costs).size, `one cost: ${costs.join(', ')}`).toBe(1);
  }, 600_000);

  it('fed8129b · the page right after a run reads that one run, for its card and its results', async () => {
    for (const persona of PERSONAS) {
      const ctx = fixture.personas[persona];
      const job = await createLeaveGenerationJob(ctx, { year: YEAR, targetMode: 'criteria', leaveTypeIds: [], criteria: {}, employmentIds: [] });
      await owner.db.execute(sql`update bulk_job set state = 'completed', finished_at = now(), notified_at = now() where id = ${job.id}::uuid`);
      const [run] = await owner.db.insert(schema.leaveGenerationRun).values({
        id: job.id, tenantId: b.tenantId, actorUserId: ctx.userId, leaveYear: YEAR, targetMode: 'criteria', createdAt: new Date(Date.now() + 60_000), employeesSelected: 8, employeesPassed: 6, employeesFailed: 1, granted: 2,
        summary: { v: 1, types: [], notGranted: {}, people: { total: 8, ready: 2, granted: 4, notEligible: 1, needsReview: 1, statuses: '', results: { given: 2, already: 4, failed: 2, notApplicable: 0 }, companies: { [fixture.singleCompanyId]: [2, 4, 1, 1, 6, 1, 0, 2, 4, 2, 0] } } },
      }).returning({ id: schema.leaveGenerationRun.id });
      const { value } = await measure('page', 'after a run', persona, () => LeaveConfigGeneratePage({ searchParams: Promise.resolve({ job: run.id }) }));
      expect(propsOf(value, GenerateRunCard)?.run).toMatchObject({ id: run.id, people: { total: 8, ready: 2, granted: 4, notEligible: 1, needsReview: 1 }, results: { given: 2, already: 4, failed: 2, notApplicable: 0 } });
      expect(propsOf(value, GenerateRunPanel)?.rows.map((r) => r.id)).toEqual([run.id]);
      // An address from when the list was on this page leads to it, before anything of the page is read.
      const moved = await observeStatements(() => LeaveConfigGeneratePage({ searchParams: Promise.resolve({ results: run.id, runsPage: '1', runsAfter: everybodyRun }) }).catch((e: Error) => e.message));
      expect(moved.result).toBe(`NEXT_REDIRECT /admin/leave-config/generate/history?runsPage=1&runsAfter=${everybodyRun}&results=${run.id}`);
      expect(moved.statements).toEqual([]);
    }
  }, 600_000);
});
