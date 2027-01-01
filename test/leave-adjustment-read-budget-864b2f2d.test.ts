/**
 * ADR 0181 read budgets for board 864b2f2d (docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3), Leave Adjustments:
 *  - its three pages: the list, View History and Add Adjustment (app/admin/leave-config/adjustments/**);
 *  - its six actions (app/admin/leave/adjustments/actions.ts): the details drawer, View Employees, the review, the live
 *    count, and the two saves.
 *
 * On the fictional 71-company group fixture at 1,000 employments (test/helpers/ai-centre-scale-fixture.ts) with 1,201
 * adjustments, one of them of everybody, each is called as the browser calls it (real modules; session and translations
 * mocked at the Next.js edge only) for the group administrator, the administrator granted all 71 companies one by one, and
 * an administrator of one company. It proves:
 *  - budget: no measurement exceeds BUDGETS. Budgets only go down; raising one needs an ADR note;
 *  - no per-company, per-adjustment or per-employee loop: 71 companies cost no more statements than one, a full page no more
 *    than a page of one, and an adjustment of everybody no more than one of three people;
 *  - the answers are right, against counts the database owner makes.
 * Every measurement is printed as one `ADJ864B_BUDGET {json}` line. All names are invented.
 */
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/adjustments' }),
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

import AdjustmentHistoryPage from '../app/admin/leave-config/adjustments/history/page';
import NewAdjustmentPage from '../app/admin/leave-config/adjustments/new/page';
import AdjustmentsPage from '../app/admin/leave-config/adjustments/page';
import {
  applyLeaveAdjustmentAction,
  getAdjustmentReviewAction,
  listAdjustmentAudienceAction,
  previewLeaveAdjustmentAction,
  readLeaveAdjustmentDetailsAction,
  reverseLeaveAdjustmentAction,
} from '../app/admin/leave/adjustments/actions';
import { AdjustmentForm } from '../components/leave/adjustment-form';
import { AdjustmentTable } from '../components/leave/adjustment-list';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import type { LeaveAdjustmentRow } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';

type Key = 'list' | 'history' | 'new' | 'details' | 'audience' | 'review' | 'preview' | 'apply' | 'reverse';
/** The largest (transactions, statements) allowed over every persona below. */
const BUDGETS: Record<Key, { transactions: number; statements: number }> = {
  list: { transactions: 3, statements: 20 },
  history: { transactions: 3, statements: 20 },
  new: { transactions: 9, statements: 45 },
  details: { transactions: 1, statements: 10 },
  audience: { transactions: 1, statements: 10 },
  review: { transactions: 1, statements: 10 },
  preview: { transactions: 1, statements: 10 },
  apply: { transactions: 3, statements: 40 },
  reverse: { transactions: 1, statements: 40 },
};
type Persona = 'group' | 'multi' | 'single';
const PERSONAS: Persona[] = ['group', 'multi', 'single'];
const EVERYBODY = 'Fictional everybody';
const ON = '2026-06-01';
/** Distinct adjustments beside the one of everybody. */
const OTHERS = 1200;
let b: Base;
let fixture: ScaleFixture;
let leaveTypeIds: string[] = [];
let everybodyId = '';

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  leaveTypeIds = (await owner.db.insert(schema.leaveType)
    .values(['Annual', 'Medical', 'Study'].map((name) => ({ tenantId: b.tenantId, code: `FX${name.toUpperCase()}`, name: `Fictional ${name}`, paid: true })))
    .returning({ id: schema.leaveType.id })).map((r) => r.id);
  // Adjustment i, i hours ago, of the three people from i on and one of the leave types; every seventh takes days away.
  await owner.db.execute(sql`with people as (
      select id, row_number() over (order by id) - 1 as n, count(*) over () as many from employment where tenant_id = ${b.tenantId}::uuid),
    made as (
      insert into leave_adjustment_batch (tenant_id, actor_user_id, days, effective_on, reason, target_mode, targeted_count, written_count, created_at)
      select ${b.tenantId}::uuid, ${b.adminUserId}::uuid, case when i % 7 = 0 then -1 else 1 end, ${ON}::date, 'Fictional adjustment ' || i, 'individual', 3, 3, now() - i * interval '1 hour'
        from generate_series(1, ${OTHERS}) i returning id, tenant_id, days, effective_on, reason)
    insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, reason, adjustment_batch_id)
    select m.tenant_id, p.id, (${JSON.stringify(leaveTypeIds)}::jsonb ->> (split_part(m.reason, ' ', 3)::int % 3))::uuid, 'adjustment', m.days, m.effective_on, m.reason, m.id
      from made m join people p on (p.n - split_part(m.reason, ' ', 3)::int + p.many * 10) % p.many < 3`);
  const [everybody] = await owner.db.insert(schema.leaveAdjustmentBatch)
    .values({ tenantId: b.tenantId, actorUserId: b.adminUserId, days: '2.00', effectiveOn: ON, reason: EVERYBODY, targetMode: 'criteria', targetedCount: 0, writtenCount: 0 })
    .returning({ id: schema.leaveAdjustmentBatch.id });
  everybodyId = everybody.id;
  await owner.db.execute(sql`with wrote as (
      insert into leave_ledger (tenant_id, employment_id, leave_type_id, entry_type, days, effective_on, reason, adjustment_batch_id)
      select e.tenant_id, e.id, ${leaveTypeIds[0]}::uuid, 'adjustment', 2, ${ON}::date, ${EVERYBODY}, ${everybodyId}::uuid from employment e where e.tenant_id = ${b.tenantId}::uuid
      returning 1)
    update leave_adjustment_batch set targeted_count = (select count(*) from wrote), written_count = (select count(*) from wrote) where id = ${everybodyId}::uuid`);
  await owner.client.unsafe('analyze public.leave_ledger, public.leave_adjustment_batch, public.employment, public.person');
}, 600_000);
afterAll(closeAll);

/** The driver's own array-type lookup, sent once on each connection the pool newly opens. */
const driverSetUp = (text: string) => /^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);
async function measure<T>(key: Key, label: string, persona: Persona, work: () => Promise<T>): Promise<{ value: T; statements: number; transactions: number }> {
  state.session = { ...fixture.personas[persona] } satisfies SessionContext;
  const observed = await observeStatements(work);
  const statements = observed.statements.filter((s) => !driverSetUp(s.sql)).length;
  console.log('ADJ864B_BUDGET ' + JSON.stringify({ key, label, persona, transactions: observed.transactions, statements, ms: Math.round(observed.ms) }));
  expect(observed.transactions, `${key} ${label} ${persona} transactions`).toBeGreaterThan(0);
  expect.soft(observed.transactions, `${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
  expect.soft(statements, `${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
  return { value: observed.result, statements, transactions: observed.transactions };
}
const ok = <T,>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.value;
};
const count = async (query: ReturnType<typeof sql>): Promise<number> => Number([...(await owner.db.execute<{ n: number }>(query))][0].n);
/** The company an administrator is limited to, for the owner's own counts. A person also sees their own record. */
const within = (persona: Persona) => persona === 'single'
  ? sql`(e.company_id = ${fixture.singleCompanyId}::uuid or e.person_id = ${fixture.personas.single.personId}::uuid)` : sql`true`;

/** What the Add Adjustment page has chosen already in its form. */
function chosenIn(node: ReactNode): Parameters<typeof AdjustmentForm>[0]['chosen'] {
  if (Array.isArray(node)) return node.map(chosenIn).find(Boolean);
  if (!isValidElement(node)) return undefined;
  const el = node as ReactElement<{ children?: ReactNode; chosen?: Parameters<typeof AdjustmentForm>[0]['chosen'] }>;
  return el.type === AdjustmentForm ? el.props.chosen : chosenIn(el.props.children);
}

type Table = { rows: LeaveAdjustmentRow[]; filtered: boolean };
/** Draws the page's own server component and finds the table in what it returned. */
async function tableOf(page: Promise<ReactNode>): Promise<Table> {
  const drawn = (await page) as ReactElement<Record<string, unknown>>;
  const tree = await (drawn.type as (props: unknown) => Promise<ReactNode>)(drawn.props);
  const find = (node: ReactNode): Table | null => {
    if (Array.isArray(node)) return node.map(find).find(Boolean) ?? null;
    if (!isValidElement(node)) return null;
    const el = node as ReactElement<{ children?: ReactNode }>;
    return el.type === AdjustmentTable ? (el.props as unknown as Table) : find(el.props.children);
  };
  const table = find(tree);
  if (!table) throw new Error('the page drew no table');
  return table;
}

describe('Leave Adjustments at group scale (71 companies, 1,000 employments, 1,201 adjustments)', () => {
  it('the list and its history cost the same for one company and for 71, for a full page and for one row', async () => {
    const costs: number[] = [];
    for (const [key, page] of [['list', AdjustmentsPage], ['history', AdjustmentHistoryPage]] as const) {
      for (const persona of PERSONAS) {
        const open = (params: Record<string, string>) => () => tableOf(page({ searchParams: Promise.resolve(params) }));
        const visible = await count(sql`select count(distinct l.adjustment_batch_id)::int as n from leave_ledger l join employment e on e.id = l.employment_id where ${within(persona)}`);
        expect(visible, 'non-vacuous').toBeGreaterThan(5);
        const full = await measure(key, 'open', persona, open({}));
        expect(full.value.rows).toHaveLength(Math.min(25, visible));
        expect(full.value.rows[0]).toMatchObject({ reason: EVERYBODY, employees: await count(sql`select count(*)::int as n from employment e where ${within(persona)} and e.tenant_id = ${b.tenantId}::uuid
          and exists (select 1 from leave_ledger l where l.employment_id = e.id and l.adjustment_batch_id = ${everybodyId}::uuid)`), reversible: persona !== 'single' });
        const one = await measure(key, 'one row', persona, open({ q: 'Fictional Person', leaveType: leaveTypeIds[0], from: '2020-01-01', direction: 'add', company: fixture.singleCompanyId, size: '100' }));
        expect(one.value.rows.length).toBeGreaterThan(0);
        const cursor = await measure(key, 'a later page', persona, open({ page: '1', after: full.value.rows.at(-1)!.id }));
        if (visible > 25) expect(cursor.value.rows[0].id).not.toBe(full.value.rows[0].id);
        costs.push(full.statements, one.statements, cursor.statements);
      }
    }
    expect(new Set(costs).size, `one cost: ${costs.join(', ')}`).toBe(1);
  }, 600_000);

  it('Add Adjustment reads its choices and no list of employees; 470dbc9d: with an employee in its address, them alone, at the same limit', async () => {
    const [mine] = [...(await owner.db.execute<{ id: string }>(sql`select id from employment where company_id = ${fixture.singleCompanyId}::uuid and terminated_on is null order by id limit 1`))];
    const [theirs] = [...(await owner.db.execute<{ id: string }>(sql`select id from employment where company_id <> ${fixture.singleCompanyId}::uuid and terminated_on is null and person_id <> ${fixture.personas.single.personId}::uuid order by id limit 1`))];
    const costs = new Set<string>();
    for (const persona of PERSONAS) {
      const open = (address: Record<string, string>) => () => NewAdjustmentPage({ searchParams: Promise.resolve(address) });
      const plain = await measure('new', 'open', persona, open({}));
      expect(chosenIn(plain.value)).toEqual({ leaveTypeIds: [], employees: [] });
      const named = await measure('new', 'with an employee', persona, open({ employee: mine.id, leaveType: leaveTypeIds[1] }));
      expect(chosenIn(named.value)).toMatchObject({ leaveTypeIds: [leaveTypeIds[1]], employees: [{ id: mine.id }] });
      // Somebody of a company this administrator does not have, or no id at all, is nobody.
      const other = await measure('new', 'with somebody else', persona, open({ employee: persona === 'single' ? theirs.id : 'not-an-id', leaveType: 'not-an-id' }));
      expect(chosenIn(other.value)).toEqual({ leaveTypeIds: [], employees: [] });
      costs.add(`${plain.transactions} and ${named.transactions} transactions, ${plain.statements} and ${named.statements} statements`);
    }
    expect(costs.size, `one cost: ${[...costs].join('; ')}`).toBe(1);
  }, 300_000);

  it('the details, View Employees, the review and the live count cost the same for three people and for everybody', async () => {
    const [few] = [...(await owner.db.execute<{ id: string }>(sql`select l.adjustment_batch_id as id from leave_ledger l join employment e on e.id = l.employment_id
      where e.company_id = ${fixture.singleCompanyId}::uuid and l.adjustment_batch_id <> ${everybodyId}::uuid order by 1 limit 1`))];
    for (const persona of PERSONAS) {
      const all = await count(sql`select count(*)::int as n from leave_ledger l join employment e on e.id = l.employment_id where l.adjustment_batch_id = ${everybodyId}::uuid and ${within(persona)}`);
      const details = await measure('details', 'of everybody', persona, () => readLeaveAdjustmentDetailsAction({ id: everybodyId, search: '', after: null }));
      expect(ok(details.value)).toMatchObject({ details: { employees: all }, total: { count: Math.min(all, 1000), capped: all > 1000 } });
      expect(ok(details.value).rows).toHaveLength(Math.min(20, all));
      const small = await measure('details', 'of three', persona, () => readLeaveAdjustmentDetailsAction({ id: few.id, search: '', after: null }));
      expect(ok(small.value).rows.length).toBeGreaterThan(0);
      expect(details.statements).toBeLessThanOrEqual(small.statements);

      const active = await count(sql`select count(*)::int as n from employment e where e.tenant_id = ${b.tenantId}::uuid and ${within(persona)}
        and e.hired_on <= ${ON}::date and (e.terminated_on is null or e.terminated_on >= ${ON}::date)`);
      const three = [...(await owner.db.execute<{ id: string }>(sql`select id from employment where company_id = ${fixture.singleCompanyId}::uuid and terminated_on is null order by id limit 3`))].map((r) => r.id);
      const everyone = { effectiveOn: ON, targetMode: 'criteria' as const, criteria: {}, employmentIds: [] as string[] };
      const picked = { ...everyone, targetMode: 'individual' as const, employmentIds: three };
      for (const [label, who, people] of [['three', picked, 3], ['everybody', everyone, active]] as const) {
        const asked = { ...who, leaveTypeIds: leaveTypeIds.slice(0, 2), days: 1, search: '', after: null };
        const audience = await measure('audience', label, persona, () => listAdjustmentAudienceAction(asked));
        expect(ok(audience.value).total).toEqual({ count: Math.min(people, 1000), capped: people > 1000 });
        const review = await measure('review', label, persona, () => getAdjustmentReviewAction(asked));
        expect(ok(review.value).total).toEqual({ count: Math.min(people * 2, 1000), capped: people * 2 > 1000 });
        const preview = await measure('preview', label, persona, () => previewLeaveAdjustmentAction(asked));
        expect(preview.value).toMatchObject({ employees: people, targeted: people * 2 });
      }
    }
  }, 600_000);

  it('applying and reversing cost no more statements for a whole company than for three people', async () => {
    const [{ id: large }] = [...(await owner.db.execute<{ id: string }>(sql`select company_id as id from employment group by company_id order by count(*) desc limit 1`))];
    for (const persona of PERSONAS) {
      const companyId = persona === 'single' ? fixture.singleCompanyId : large;
      const three = [...(await owner.db.execute<{ id: string }>(sql`select id from employment where company_id = ${companyId}::uuid and terminated_on is null order by id limit 3`))].map((r) => r.id);
      const costs: Record<string, number[]> = { apply: [], reverse: [] };
      for (const whole of [false, true]) {
        const label = whole ? 'a company' : 'three';
        const reason = `Fictional save ${persona} ${label}`;
        const form = new FormData();
        for (const [k, v] of [['leaveTypeIds', leaveTypeIds[1]], ['adjustmentType', 'add'], ['days', '1'], ['effectiveOn', ON], ['reason', reason]]) form.append(k, v);
        form.append('targetMode', whole ? 'criteria' : 'individual');
        if (whole) form.append('companyIds', companyId);
        else for (const id of three) form.append('employmentIds', id);
        const applied = await measure('apply', label, persona, () => applyLeaveAdjustmentAction(form));
        expect(applied.value).toMatchObject({ navigate: expect.stringContaining('/admin/leave-config/adjustments?toast=') });
        const [batch] = [...(await owner.db.execute<{ id: string; written: number }>(sql`select id, written_count as written from leave_adjustment_batch where reason = ${reason}`))];
        if (whole) expect(batch.written).toBeGreaterThan(5);
        else expect(batch.written).toBe(3);
        const reversal = new FormData();
        reversal.append('batchId', batch.id);
        const reversed = await measure('reverse', label, persona, () => reverseLeaveAdjustmentAction(reversal));
        expect(reversed.value).toMatchObject({ navigate: expect.stringContaining('/admin/leave-config/adjustments?toast=') });
        expect(await count(sql`select count(*)::int as n from leave_ledger where adjustment_batch_id = ${batch.id}::uuid`)).toBe(batch.written * 2);
        costs.apply.push(applied.statements);
        costs.reverse.push(reversed.statements);
      }
      // Picking people one by one costs one read more: the list a pasted reference is checked against.
      expect(costs.apply[1], `apply ${costs.apply.join(', ')}`).toBeLessThanOrEqual(costs.apply[0]);
      expect(costs.reverse[1], `reverse ${costs.reverse.join(', ')}`).toBeLessThanOrEqual(costs.reverse[0]);
    }
  }, 600_000);
});
