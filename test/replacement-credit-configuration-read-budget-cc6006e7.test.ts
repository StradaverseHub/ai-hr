/**
 * ADR 0181 read budgets for board cc6006e7 stage 1 (docs/architecture/FUTURE-BUILD-CONTRACT.md "Database read cost";
 * docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3): Replacement Credit Configuration and the credit's details panel.
 *  - the page itself (app/admin/leave-config/leave-credit/rules/page.tsx);
 *  - its seven actions: saveReplacementCreditSettingsAction, saveReplacementCreditCompaniesAction, setReplacementCreditInUseAction,
 *    searchReplacementRequestSelectionAction, saveReplacementRequestSelectionAction,
 *    listReplacementRequestEmployeesAction, listReplacementCreditHistoryAction;
 *  - readReplacementCreditDetailsAction (HR > Replacement Credit, one credit's details).
 *
 * On the fictional 71-company group fixture at 5,000 employments (test/helpers/ai-centre-scale-fixture.ts), each is called
 * as the browser calls it (real modules; session and translations mocked at the Next.js edge only) for the group
 * administrator, the administrator granted all 71 companies one by one, and a company-scoped administrator, and its
 * statements and transactions are counted with observeStatements (the driver's own type lookup on a new connection is
 * connection set-up and left out, as test/leave-type-setup-read-budget-16282297.test.ts does). It proves:
 *  - budget: no measurement exceeds BUDGETS. Budgets only go down; raising one needs an ADR note;
 *  - no per-company or per-employee loop: 71 managed companies cost no more statements than one, the largest company no
 *    more than a small one, and saving everybody in it no more than saving three people;
 *  - several companies at once (29246f3d stage 2): opening, saving and starting 80 of them takes no more than one does;
 *  - the answers are right, against counts the database owner makes.
 * Every measurement is printed as one `CC6006E7_BUDGET {json}` line. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq, inArray, sql } from 'drizzle-orm';
import type { ReactElement } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/leave-credit/rules' }),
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
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import {
  listReplacementCreditHistoryAction,
  listReplacementRequestEmployeesAction,
  saveReplacementCreditCompaniesAction,
  saveReplacementCreditSettingsAction,
  saveReplacementRequestSelectionAction,
  searchReplacementRequestSelectionAction,
  setReplacementCreditInUseAction,
} from '../app/admin/leave-config/leave-credit/rules/actions';
import { readReplacementCreditDetailsAction } from '../app/admin/leave-config/leave-credit/actions';
import ReplacementCreditConfigurationPage from '../app/admin/leave-config/leave-credit/rules/page';
import type { ReplacementCreditConfigurationProps } from '../app/admin/leave-config/leave-credit/rules/configuration';
import type { ReplacementCreditSeveralCompaniesProps } from '../app/admin/leave-config/leave-credit/rules/several-companies';
import { ensureReplacementLeaveTypeForSweepTx } from '../core/toil';
import { todayInKualaLumpur } from '../lib/hr-date';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';

type Key = 'page' | 'save' | 'inUse' | 'severalPage' | 'severalSave' | 'severalStart' | 'search' | 'saveSelection' | 'viewList' | 'history' | 'details';
/** The largest (transactions, statements) allowed over every persona and company below. The page reads the panel's filter
 *  lists (departments, grades, positions, business units, labels, locations), one transaction each, beside the company
 *  list, the settings and the counts. */
const BUDGETS: Record<Key, { transactions: number; statements: number }> = {
  page: { transactions: 9, statements: 21 },
  save: { transactions: 2, statements: 10 },
  inUse: { transactions: 1, statements: 10 },
  // Several companies: what one costs, without the panel's filter lists and counts, which stay with one company at a time.
  severalPage: { transactions: 2, statements: 8 },
  severalSave: { transactions: 2, statements: 10 },
  severalStart: { transactions: 1, statements: 10 },
  search: { transactions: 1, statements: 5 },
  saveSelection: { transactions: 1, statements: 11 },
  viewList: { transactions: 1, statements: 4 },
  history: { transactions: 1, statements: 6 },
  details: { transactions: 1, statements: 6 },
};
type Persona = 'group' | 'multi' | 'single';
const PERSONAS: Persona[] = ['group', 'multi', 'single'];
const TODAY = todayInKualaLumpur();
let b: Base;
let fixture: ScaleFixture;
let small = '';
let largest = '';
let creditId = '';
const measured: Record<string, { transactions: number; statements: number }> = {};
/** The driver's own array-type lookup, sent once on each connection the pool newly opens. */
const driverSetUp = (text: string) => /^\s*select b\.oid, b\.typarray\s+from pg_catalog\.pg_type\b/i.test(text);

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  fixture = await buildScaleFixture(b, { employments: 5000, events: 200 });
  small = fixture.singleCompanyId;
  largest = b.companyId;
  const policies = await owner.db
    .insert(schema.toilPolicy)
    .values(fixture.companyIds.map((companyId) => ({ tenantId: b.tenantId, companyId, enabled: true, employeeRequestEnabled: true, requestEligibility: { companyIds: [companyId] } })))
    .returning({ id: schema.toilPolicy.id, companyId: schema.toilPolicy.companyId });
  // A company that uses Replacement Credit has the leave type already; creating it is Start's work, once per customer.
  const group = personaCtx('group');
  await withTenant(group, (tx) => ensureReplacementLeaveTypeForSweepTx(tx, group));
  // Sixty recorded saves per company measured, each naming an administrator, so a page of history is full.
  const actor = fixture.personas.group.userId;
  for (const p of policies.filter((x) => x.companyId === small || x.companyId === largest))
    await owner.db.insert(schema.domainEvent).values(Array.from({ length: 60 }, (_, i) => ({
      tenantId: b.tenantId, aggregateType: 'toil-policy', aggregateId: p.id, eventType: 'toil-policy.updated', actorType: 'user' as const, actorId: actor,
      payload: { companyId: p.companyId, expiryDays: 31 + i, previous: { expiryDays: 30 + i } },
    })));
  const [someone] = await owner.db.select({ id: schema.employment.id }).from(schema.employment).where(eq(schema.employment.companyId, small)).limit(1);
  const [credit] = await owner.db
    .insert(schema.toilAccrual)
    .values({ tenantId: b.tenantId, employmentId: someone.id, workedDate: '2026-07-04', otMinutes: 480, daysCredited: '1.00', accrualBasis: 'hours_worked', approvedOn: new Date('2026-07-06T03:00:00Z'), expiresOn: '2026-10-04', source: 'roster', workedDayKind: 'rest_day' })
    .returning({ id: schema.toilAccrual.id });
  creditId = credit.id;
  await owner.db.insert(schema.domainEvent).values({
    tenantId: b.tenantId, aggregateType: 'toil-accrual', aggregateId: creditId, eventType: 'toil.accrued', actorType: 'user', actorId: actor, subjectEmploymentId: someone.id,
    payload: { accrualBasis: 'hours_worked', conversionRule: { v: 1, days: 'measured', halfDayMinutes: 240, fullDayMinutes: 480, breakMinutes: 0, graceMinutes: 0 } },
  });
  await owner.client.unsafe('analyze public.employment, public.person, public.company, public.toil_policy, public.toil_request_member, public.domain_event');
}, 600_000);
afterAll(async () => {
  console.log('CC6006E7_BUDGET_SUMMARY ' + JSON.stringify(measured));
  await closeAll();
});

const personaCtx = (persona: Persona): SessionContext => ({ ...fixture.personas[persona] });
/** A company-scoped administrator is measured on their own company, the other two on both. */
const places = (persona: Persona): [string, string][] => (persona === 'single' ? [['small', small]] : [['small', small], ['largest', largest]]);

async function measure<T>(key: Key, label: string, persona: Persona, work: () => Promise<T>) {
  state.session = personaCtx(persona);
  const observed = await observeStatements(work);
  const sent = observed.statements.filter((s) => !driverSetUp(s.sql));
  const row = { key, label, persona, transactions: observed.transactions, statements: sent.length, ms: Math.round(observed.ms) };
  console.log('CC6006E7_BUDGET ' + JSON.stringify(row));
  measured[`${key}|${label}|${persona}`] = { transactions: row.transactions, statements: row.statements };
  expect(row.transactions, `${key} ${label} ${persona} transactions`).toBeGreaterThan(0);
  expect(row.transactions, `${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
  expect(row.statements, `${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
  return { ...observed, row };
}
/** Every persona and place in turn; the cost must be the same whoever asks and however large the company is. `prepare` runs
 *  before the count, in the same session: what the browser already holds when it calls. */
async function everywhere<P, T>(
  key: Key,
  label: string,
  prepare: (companyId: string) => Promise<P>,
  work: (companyId: string, held: P) => Promise<T>,
  check: (value: T, companyId: string, persona: Persona) => Promise<void> | void,
) {
  const costs: string[] = [];
  for (const persona of PERSONAS)
    for (const [size, companyId] of places(persona)) {
      state.session = personaCtx(persona);
      const held = await prepare(companyId);
      const observed = await measure(key, `${label}, ${size} company`, persona, () => work(companyId, held));
      await check(observed.result, companyId, persona);
      costs.push(`${observed.row.transactions}/${observed.row.statements}`);
    }
  expect(new Set(costs).size, `${key} ${label}: one cost for one company or 71, small or large: ${costs.join(', ')}`).toBe(1);
}
const nothing = async () => undefined;
async function activeIn(companyId: string): Promise<number> {
  const [{ n }] = Array.from(await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from employment
    where company_id = ${companyId}::uuid and hired_on <= ${TODAY}::date and (terminated_on is null or terminated_on >= ${TODAY}::date)`));
  return Number(n);
}
const ok = <T,>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.value;
};
const page = async (companyId: string) => (await ReplacementCreditConfigurationPage({ searchParams: Promise.resolve({ company: companyId }) })) as ReactElement<ReplacementCreditConfigurationProps>;

const everyone = [{ kind: 'clear' }, { kind: 'addFiltered', filter: { criteria: {} } }];
const saving = (companyId: string, version: string, ops: unknown) => saveReplacementRequestSelectionAction({ companyId, version, mode: 'named', ops });

describe('Replacement Credit Configuration at group scale (71 companies, 5,000 employments)', () => {
  it('the page reads one company, whoever manages however many', async () => {
    expect(await activeIn(largest), 'the two companies differ in size').toBeGreaterThan((await activeIn(small)) * 1.5);
    await everywhere('page', 'open', nothing, page, async ({ props }, companyId, persona) => {
      const active = await activeIn(companyId);
      expect(active, 'non-vacuous').toBeGreaterThan(20);
      expect(props.company.id).toBe(companyId);
      expect(props.companies).toHaveLength(persona === 'single' ? 1 : fixture.companyIds.length);
      expect(props.requests).toMatchObject({ active, mayAsk: active, pendingRequests: 0 });
      expect(props.filterFields).toHaveLength(11);
    });
  }, 300_000);

  it('Save, Stop and Start cost the same for every administrator and change that company only', async () => {
    const others = async (companyId: string) =>
      Number(Array.from(await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from toil_policy where company_id <> ${companyId}::uuid and enabled and expiry_days = 90`))[0].n);
    await everywhere(
      'save', 'every setting',
      async (companyId) => {
        await owner.db.update(schema.toilPolicy).set({ expiryDays: 90 });
        const { props } = await page(companyId);
        return { version: props.version, settings: { ...props.settings, expiryDays: 45 } };
      },
      (companyId, held) => saveReplacementCreditSettingsAction({ companyId, ...held }),
      async (value, companyId) => {
        expect(value).toMatchObject({ ok: true });
        expect(await others(companyId)).toBe(fixture.companyIds.length - 1);
      },
    );
    await owner.db.update(schema.toilPolicy).set({ expiryDays: 90 });
    for (const inUse of [false, true])
      await everywhere(
        'inUse', inUse ? 'start' : 'stop',
        async (companyId) => { await owner.db.update(schema.toilPolicy).set({ enabled: !inUse }).where(eq(schema.toilPolicy.companyId, companyId)); },
        (companyId) => setReplacementCreditInUseAction({ companyId, inUse }),
        async (value, companyId) => {
          expect(value).toEqual({ ok: true });
          expect(await others(companyId)).toBe(fixture.companyIds.length - 1);
          await owner.db.update(schema.toilPolicy).set({ enabled: true }).where(eq(schema.toilPolicy.companyId, companyId));
        },
      );
  }, 300_000);

  it('a page of the panel costs the same for a small and a large company, with and without "select all filtered"', async () => {
    await everywhere('search', 'first page', nothing, (companyId) => searchReplacementRequestSelectionAction({ companyId, filter: {}, ops: [] }), async (answer, companyId) => {
      const value = ok(answer);
      const active = await activeIn(companyId);
      expect(value.matching).toBe(active);
      expect(value.rows).toHaveLength(Math.min(50, active));
      expect(value.selected).toBe(0);
    });
    await everywhere('search', 'searched, all ticked', nothing, (companyId) => searchReplacementRequestSelectionAction({ companyId, filter: { search: 'Tan' }, ops: everyone }), async (answer, companyId) => {
      const value = ok(answer);
      expect(value.rows.length).toBeGreaterThan(0);
      for (const r of value.rows) expect([/Tan/.test(r.name), r.selected]).toEqual([true, true]);
      expect(value.selected).toBe(await activeIn(companyId));
    });
  }, 300_000);

  it('Save Selection writes a whole company in the statements three people take, and View list pages it', async () => {
    const version = async (companyId: string) => (await page(companyId)).props.requests!.selection.version;
    const three = async (companyId: string) => (await owner.db.select({ id: schema.employment.id }).from(schema.employment)
      .where(sql`${schema.employment.companyId} = ${companyId}::uuid and ${schema.employment.terminatedOn} is null`).orderBy(schema.employment.id).limit(3)).map((r) => r.id);
    const stored = async (companyId: string) => Number(Array.from(await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from toil_request_member m
      join toil_policy p on p.id = m.policy_id where p.company_id = ${companyId}::uuid`))[0].n);
    const clear = async () => {
      await owner.db.delete(schema.toilRequestMember);
      await owner.db.update(schema.toilPolicy).set({ requestSelectionMode: null, requestCriteria: null });
    };
    await everywhere(
      'saveSelection', 'three people',
      async (companyId) => { await clear(); return { version: await version(companyId), ids: await three(companyId) }; },
      (companyId, held) => saving(companyId, held.version, [{ kind: 'clear' }, { kind: 'add', employmentIds: held.ids }]),
      async (value, companyId) => { expect(value).toEqual({ ok: true }); expect(await stored(companyId)).toBe(3); },
    );
    await everywhere(
      'saveSelection', 'everybody',
      async (companyId) => { await clear(); return version(companyId); },
      (companyId, held) => saving(companyId, held, everyone),
      async (value, companyId) => { expect(value).toEqual({ ok: true }); expect(await stored(companyId)).toBe(await activeIn(companyId)); },
    );
    const cost = (label: string) => measured[`saveSelection|${label}, largest company|group`];
    expect(cost('everybody'), 'hundreds of people cost no more than three').toEqual(cost('three people'));
    await everywhere(
      'viewList', 'first page',
      async (companyId) => { await clear(); await saving(companyId, await version(companyId), everyone); },
      (companyId) => listReplacementRequestEmployeesAction({ companyId }),
      async (answer, companyId) => {
        const value = ok(answer);
        const active = await activeIn(companyId);
        expect([value.rows.length, value.more]).toEqual([Math.min(50, active), active > 50]);
      },
    );
  }, 300_000);

  it('a full page of Change history, and one credit, cost the same for every administrator', async () => {
    await everywhere('history', 'first page', nothing, (companyId) => listReplacementCreditHistoryAction({ companyId }), (answer) => {
      const value = ok(answer);
      expect([value.entries.length, value.more]).toEqual([20, true]);
      expect(value.entries.every((e) => e.by !== null)).toBe(true);
    });
    for (const persona of PERSONAS) {
      const found = await measure('details', 'one credit', persona, () => readReplacementCreditDetailsAction({ accrualId: creditId }));
      expect(ok(found.result)).toMatchObject({ countedMinutes: 480, daysCredited: 1, source: 'roster', rule: { kind: 'measured', accrualBasis: 'hours_worked' }, grantedBy: 'Fictional Group Administrator GRP1' });
      const none = await measure('details', 'unknown credit', persona, () => readReplacementCreditDetailsAction({ accrualId: randomUUID() }));
      expect(none.result).toMatchObject({ ok: false });
    }
  }, 300_000);

  it('80 companies open, save and start in the statements two take, one event each', async () => {
    // The fixture has 71 companies; nine more bring the group to the 80 of the plan. The group administrator manages them all.
    const added = await owner.db.insert(schema.company).values(Array.from({ length: 80 - fixture.companyIds.length }, (_, i) => ({ tenantId: b.tenantId, legalName: `Fictional Added Company ${i + 1}` }))).returning({ id: schema.company.id });
    const all = [...fixture.companyIds, ...added.map((c) => c.id)];
    expect(all).toHaveLength(80);
    await owner.db.insert(schema.toilPolicy).values(added.map((c) => ({ tenantId: b.tenantId, companyId: c.id, enabled: true })));
    // Every company its own number of days and break, so a save that copied one company's settings to the others is seen.
    await owner.db.execute(sql`update toil_policy p set expiry_unit = 'days', expiry_days = 30 + r.n, extended_break_minutes = r.n
      from (select id, row_number() over (order by company_id)::int as n from toil_policy) r where r.id = p.id`);
    const own = async () => Array.from(await owner.db.execute<{ company_id: string; expiry_days: number; extended_break_minutes: number; extended_grace_minutes: number; enabled: boolean }>(
      sql`select company_id, expiry_days, extended_break_minutes, extended_grace_minutes, enabled from toil_policy order by company_id`)).map((r) => ({ ...r }));
    const recorded = async (type: string) => Number(Array.from(await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from domain_event where event_type = ${type}`))[0].n);
    const open = async (company: string | string[]) => (await ReplacementCreditConfigurationPage({ searchParams: Promise.resolve({ company }) })) as ReactElement<ReplacementCreditSeveralCompaniesProps>;
    const cost = (row: { transactions: number; statements: number }) => `${row.transactions}/${row.statements}`;
    const costs: Record<string, string[]> = { page: [], save: [], start: [] };

    for (const chosen of [all.slice(0, 2), all]) {
      const label = `${chosen.length} companies`;
      const opened = await measure('severalPage', label, 'group', () => open(chosen));
      const { inUse, notInUse, companies } = opened.result.props;
      expect([inUse.length, notInUse.length, companies.length]).toEqual([chosen.length, 0, 80]);
      expect(new Set(inUse.map((c) => c.settings.expiryDays)).size, 'each has its own').toBe(chosen.length);
      costs.page.push(cost(opened.row));

      const [before, events] = [await own(), await recorded('toil-policy.updated')];
      const grace = chosen.length === 2 ? 5 : 10;
      const saved = await measure('severalSave', label, 'group', () => saveReplacementCreditCompaniesAction({ versions: inUse.map((c) => ({ companyId: c.id, version: c.version })), changes: { extendedGraceMinutes: grace } }));
      expect(saved.result).toMatchObject({ ok: true });
      expect(await own()).toEqual(before.map((r) => (chosen.includes(r.company_id) ? { ...r, extended_grace_minutes: grace } : r)));
      expect(await recorded('toil-policy.updated')).toBe(events + chosen.length);
      costs.save.push(cost(saved.row));

      await owner.db.update(schema.toilPolicy).set({ enabled: false }).where(inArray(schema.toilPolicy.companyId, chosen));
      const starts = await recorded('toil-policy.started');
      const started = await measure('severalStart', label, 'group', () => setReplacementCreditInUseAction({ companyIds: chosen, inUse: true }));
      expect(started.result).toEqual({ ok: true });
      expect((await own()).filter((r) => r.enabled)).toHaveLength(80);
      expect(await recorded('toil-policy.started')).toBe(starts + chosen.length);
      costs.start.push(cost(started.row));
    }
    for (const [what, [two, eighty]] of Object.entries(costs)) expect(eighty, `${what}: 80 companies cost what two do`).toBe(two);
    // The address says "all" for all of them, and opens the same page.
    expect((await open('all')).props.inUse).toHaveLength(80);
  }, 300_000);
});
