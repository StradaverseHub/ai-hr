/**
 * Board 1472380d — WHAT THE OVERLAPPED TABLES PANEL AND FOLLOW THIS TABLE COST (ADR 0181 read budgets;
 * docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3): the two server actions of
 * app/admin/leave/entitlements/templates/overlap-actions.ts, called as the browser calls them, and the two reads the table lists add.
 *
 * On the fictional 71-company group fixture at 5,000 employments, for the group administrator, the administrator granted all 71
 * companies one by one, and an administrator of one company:
 *  - budget: no call exceeds BUDGETS. Budgets only go down;
 *  - no per-company, per-table or per-employee loop: 71 companies cost no more statements than one, and moving every overlapping
 *    employee costs no more than moving one;
 *  - the answers: the counts are an owner's own count of the same employees; "Select all" is applied on the server, from the filter;
 *  - a post from anybody without the role is turned away, and a forged one writes nothing.
 * Every measurement is printed as one `OVERLAP_BUDGET_1472380D {json}` line. Every name is invented.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/entitlement-tables' }),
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
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` });
  }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import { followEntitlementTableAction, searchEntitlementOverlapAction } from '../app/admin/leave/entitlements/templates/overlap-actions';
import { withTenant, type SessionContext } from '../db/client';
import { uuidArrayParam } from '../db/sql-arrays';
import { todayInKualaLumpur } from '../lib/hr-date';
import { addDaysIso } from '../lib/roster-month';
import { entitlementOverlapsAhead, entitlementOverlapsToday, takenOutOfSelections, type SelectionOp } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { leaveTypeWith, type CoverageType } from './helpers/entitlement-coverage-fixture';
import { observeStatements } from './helpers/statement-observer';

const TODAY = todayInKualaLumpur();
const SOON = addDaysIso(TODAY, 40);
/** The ceilings this was built to: the panel's and the save's own (test/entitlement-selection-read-budget-16282297.test.ts). A move is
 *  the write and the recalculation job it starts; the days ahead are one statement each, at most three. */
const BUDGETS = {
  searchEntitlementOverlapAction: { transactions: 1, statements: 8 },
  followEntitlementTableAction: { transactions: 2, statements: 45 },
  entitlementOverlapsAhead: { transactions: 1, statements: 10 },
  takenOutOfSelections: { transactions: 1, statements: 4 },
  entitlementOverlapsToday: { transactions: 1, statements: 3 },
} as const;
type Persona = 'group' | 'multi' | 'single';
const PERSONAS: Persona[] = ['group', 'multi', 'single'];
const everybody: SelectionOp[] = [{ kind: 'addFiltered', filter: { search: '', criteria: {} } }];

let b: Base;
let fixture: ScaleFixture;
let type: CoverageType;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 5000, events: 200 });
  const first = { companyIds: fixture.companyIds.slice(0, 40) };
  type = await leaveTypeWith(b, 'Overlap Budget Leave', [
    { name: 'All companies', rules: [{ name: 'All companies', criteria: { companyIds: [...fixture.companyIds] } }] },
    { name: 'First forty', rules: [{ name: 'First forty', criteria: first }] },
    { name: 'By name', rules: [{ name: 'By name', criteria: { companyIds: [...fixture.companyIds] }, named: fixture.activeEmploymentIds.filter((_, i) => i % 3 === 0) }] },
    { name: 'Soon', validFrom: SOON, rules: [{ name: 'Soon', criteria: { companyIds: [...fixture.companyIds] }, validFrom: SOON }] },
  ]);
  await owner.client.unsafe('analyze public.employment, public.person, public.company, public.entitlement_eligibility_rule, public.entitlement_eligibility_member, public.entitlement_eligibility_exclusion');
}, 600_000);
afterAll(closeAll);

const ctxOf = (persona: Persona): SessionContext => ({ ...fixture.personas[persona] });
async function measure<T>(key: keyof typeof BUDGETS, label: string, persona: Persona, work: () => Promise<T>) {
  state.session = ctxOf(persona);
  const observed = await observeStatements(work);
  const row = { key, label, persona, transactions: observed.transactions, statements: observed.statements.length, ms: Math.round(observed.ms) };
  console.log('OVERLAP_BUDGET_1472380D ' + JSON.stringify(row));
  expect(row.transactions, `${key} ${label} ${persona}`).toBeGreaterThan(0);
  expect(row.transactions, `${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
  expect(row.statements, `${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
  return { value: observed.result, statements: row.statements, ms: row.ms };
}
const ok = <T,>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.value;
};
/** Active employees in the wide table and in one of the two others, by the owner's reading. */
async function overlapping(persona: Persona): Promise<number> {
  const [{ n }] = Array.from(
    await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from employment e
      where e.tenant_id = ${b.tenantId}::uuid and e.hired_on <= ${TODAY}::date and (e.terminated_on is null or e.terminated_on >= ${TODAY}::date)
        ${persona === 'single' ? sql`and e.company_id = ${fixture.singleCompanyId}::uuid` : sql``}
        and not exists (select 1 from entitlement_eligibility_exclusion x join entitlement_eligibility_rule r on r.id = x.rule_id
              where x.employment_id = e.id and r.template_lineage_id = ${type.tables['All companies']}::uuid)
        and (e.company_id = any(${`{${fixture.companyIds.slice(0, 40).join(',')}}`}::uuid[])
          or exists (select 1 from entitlement_eligibility_member m join entitlement_eligibility_rule r on r.id = m.rule_id
              where m.employment_id = e.id and r.template_lineage_id = ${type.tables['By name']}::uuid))`),
  );
  return n;
}

describe('1472380d: the Overlapped Tables panel at group scale (71 companies, 5,000 employments)', () => {
  it('one page costs the same over 71 companies as over one, whatever is chosen, ticked or searched', async () => {
    // The first connection of a process asks the database for its array types; that is no part of the page.
    await withTenant(ctxOf('group'), (tx) => tx.execute(sql`select 1`));
    const cost: Record<string, number> = {};
    for (const persona of PERSONAS) {
      const ask = { leaveTypeId: type.id, asOf: TODAY };
      const opened = await measure('searchEntitlementOverlapAction', 'opened', persona, () => searchEntitlementOverlapAction(ask));
      const value = ok(opened.value);
      const expected = await overlapping(persona);
      expect(expected, 'non-vacuous').toBeGreaterThan(persona === 'single' ? 0 : 2000);
      expect(value.overview).toMatchObject({ employees: expected, matching: expected, selected: 0, matchingSelected: 0, move: null });
      expect(value.rows).toHaveLength(Math.min(50, expected));
      const all = await measure('searchEntitlementOverlapAction', 'everybody ticked', persona, () =>
        searchEntitlementOverlapAction({ ...ask, keepLineageId: type.tables['All companies'], ops: everybody }),
      );
      expect(ok(all.value).overview).toMatchObject({ selected: expected, matchingSelected: expected });
      const searched = ok(
        (await measure('searchEntitlementOverlapAction', 'searched', persona, () => searchEntitlementOverlapAction({ ...ask, search: 'Tan', ops: [{ kind: 'addFiltered', filter: { search: 'Tan' } }] }))).value,
      );
      expect(searched.overview!.matching).toBe(searched.overview!.matchingSelected);
      for (const r of searched.rows) expect(r.name).toMatch(/Tan/);
      if (value.more) {
        const last = value.rows.at(-1)!;
        const next = ok((await measure('searchEntitlementOverlapAction', 'second page', persona, () => searchEntitlementOverlapAction({ ...ask, after: { name: last.name, id: last.employmentId } }))).value);
        expect(next.overview).toBeNull();
        expect(next.rows.some((r) => value.rows.some((x) => x.employmentId === r.employmentId))).toBe(false);
      }
      cost[persona] = Math.max(opened.statements, all.statements);
    }
    expect(cost.group, '71 companies').toBeLessThanOrEqual(cost.single);
    expect(cost.multi, '71 grants').toBeLessThanOrEqual(cost.single);
  }, 600_000);

  it('the days ahead and the employees taken out are bounded reads too', async () => {
    for (const persona of PERSONAS) {
      const ahead = await measure('entitlementOverlapsAhead', 'one day to come', persona, () => entitlementOverlapsAhead(ctxOf(persona), { leaveTypeId: type.id }));
      expect(ahead.value.map((d) => d.asOf)).toEqual([SOON]);
      expect(ahead.value[0].employees).toBeGreaterThan(0);
      await measure('takenOutOfSelections', 'the list', persona, () => takenOutOfSelections(ctxOf(persona)));
    }
  }, 600_000);

  it('the list of every leave type counts the shared employees of all its tables in one statement, and of none it reads nobody', async () => {
    const counts = new Map<Persona, ReadonlyMap<string, number>>();
    for (const persona of PERSONAS) {
      const one = await measure('entitlementOverlapsToday', 'one leave type', persona, () => entitlementOverlapsToday(ctxOf(persona)));
      expect(one.value.get(type.tables['All companies'])).toBe(await overlapping(persona));
      expect(one.value.has(type.tables.Soon), 'a table still to come has nobody yet').toBe(false);
      expect(one.statements).toBe(BUDGETS.entitlementOverlapsToday.statements);
      counts.set(persona, one.value);
    }
    const parts: CoverageType[] = [];
    for (let i = 0; i < 14; i++) {
      parts.push(
        await leaveTypeWith(b, `List Leave ${i}`, [
          { name: 'Wide', rules: [{ name: 'Wide', criteria: { companyIds: [...fixture.companyIds] } }] },
          { name: 'Part', rules: [{ name: 'Part', criteria: { companyIds: fixture.companyIds.slice(i, i + 20) } }] },
          { name: 'Everyone else', isDefault: true, rules: [{ name: 'Everyone else', criteria: {} }] },
        ]),
      );
    }
    for (const persona of PERSONAS) {
      const every = await measure('entitlementOverlapsToday', 'fifteen leave types', persona, () => entitlementOverlapsToday(ctxOf(persona)));
      expect(every.statements).toBe(BUDGETS.entitlementOverlapsToday.statements);
      expect(every.ms, 'a page can wait for it').toBeLessThan(5000);
      for (const [lineageId, n] of counts.get(persona)!) expect(every.value.get(lineageId)).toBe(n);
      // The default table never counts, although its own selection holds everybody.
      for (const made of parts) {
        expect(every.value.get(made.tables.Wide)).toBe(every.value.get(made.tables.Part));
        expect(every.value.has(made.tables['Everyone else'])).toBe(false);
      }
      if (persona !== 'single') expect(every.value.size).toBeGreaterThanOrEqual(2 * parts.length);
    }
    // No leave type with two tables in force that select: the configuration answers, and no employee is read.
    const closed = sql`template_lineage_id = any(${uuidArrayParam([...parts, type].flatMap((made) => Object.entries(made.tables).flatMap(([name, lineageId]) => (['Wide', 'All companies'].includes(name) ? [] : [lineageId]))))})`;
    await owner.db.execute(sql`update entitlement_eligibility_rule set valid_to = ${TODAY}::date where ${closed} and valid_from < ${TODAY}::date and valid_to is null`);
    const none = await measure('entitlementOverlapsToday', 'nothing can overlap', 'group', () => entitlementOverlapsToday(ctxOf('group')));
    expect([none.value.size, none.statements]).toEqual([0, 2]);
    await owner.db.execute(sql`update entitlement_eligibility_rule set valid_to = null where ${closed} and valid_to = ${TODAY}::date`);
  }, 600_000);

  it('a move of everybody costs no more statements than a move of one, and is refused to an administrator of one company', async () => {
    const ask = { leaveTypeId: type.id, asOf: TODAY, keepLineageId: type.tables['First forty'] };
    const basisOf = async (persona: Persona, keepLineageId = ask.keepLineageId, ops: SelectionOp[] = []) => {
      state.session = ctxOf(persona);
      return ok(await searchEntitlementOverlapAction({ ...ask, keepLineageId, ops })).overview!;
    };
    state.session = ctxOf('group');
    const page = ok(await searchEntitlementOverlapAction(ask));
    const one: SelectionOp[] = [{ kind: 'add', employmentIds: [page.rows[0].employmentId] }];
    const small = await measure('followEntitlementTableAction', 'one employee', 'group', () => followEntitlementTableAction({ ...ask, ops: one, basis: page.overview!.basis }));
    expect(ok(small.value)).toMatchObject({ employees: 1, table: 'First forty', startsOn: null, recalculating: true });

    const single = await basisOf('single', type.tables['All companies'], everybody);
    const refused = await measure('followEntitlementTableAction', 'tables of other companies', 'single', () =>
      followEntitlementTableAction({ ...ask, keepLineageId: type.tables['All companies'], ops: everybody, basis: single.basis }),
    );
    expect(refused.value).toMatchObject({ ok: false });
    expect(refused.value.ok ? '' : refused.value.error).toMatch(/^admin\.entitlementSelection\.overlap\.off\.scope/);

    const forged = await measure('followEntitlementTableAction', 'without the basis', 'group', () => followEntitlementTableAction({ ...ask, ops: everybody, basis: '' }));
    expect(forged.value).toMatchObject({ ok: false, stale: true });

    const all = await basisOf('multi', ask.keepLineageId, everybody);
    expect(all.move!.employees).toBeGreaterThan(1000);
    const large = await measure('followEntitlementTableAction', 'everybody in the table', 'multi', () => followEntitlementTableAction({ ...ask, ops: everybody, basis: all.basis }));
    expect(ok(large.value)).toMatchObject({ employees: all.move!.employees, from: all.move!.from.map((f) => f.name) });
    expect(large.statements, 'one event for each table left, and nothing for each employee').toBeLessThanOrEqual(small.statements + 1);
    const after = await basisOf('group');
    expect(after.employees).toBe(await overlappingNow());
  }, 600_000);

  it('a post from anybody who is not an HR administrator is turned away by both actions', async () => {
    for (const roles of [['employee'], ['manager'], []]) {
      state.session = { ...ctxOf('group'), roles, grants: [] };
      await expect(searchEntitlementOverlapAction({ leaveTypeId: type.id, asOf: TODAY })).rejects.toThrow('NEXT_REDIRECT /');
      await expect(followEntitlementTableAction({ leaveTypeId: type.id, asOf: TODAY, keepLineageId: type.tables['First forty'], ops: everybody, basis: '' })).rejects.toThrow('NEXT_REDIRECT /');
    }
  });
});

/** After the moves into the first forty: who is still in the wide table and in the list of names, outside those companies. */
async function overlappingNow(): Promise<number> {
  const [{ n }] = Array.from(
    await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from employment e
      where e.tenant_id = ${b.tenantId}::uuid and e.hired_on <= ${TODAY}::date and (e.terminated_on is null or e.terminated_on >= ${TODAY}::date)
        and not e.company_id = any(${`{${fixture.companyIds.slice(0, 40).join(',')}}`}::uuid[])
        and exists (select 1 from entitlement_eligibility_member m join entitlement_eligibility_rule r on r.id = m.rule_id
              where m.employment_id = e.id and r.template_lineage_id = ${type.tables['By name']}::uuid)`),
  );
  return n;
}
