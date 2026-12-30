/**
 * Board 1472380d — WHAT CREATING AN ENTITLEMENT TABLE WITH ITS EMPLOYEES COSTS (ADR 0181 read budgets;
 * docs/SCALE-AND-RELEASE-RULES.md rules 2 and 3): the two server actions of
 * app/admin/leave/entitlements/templates/create-actions.ts, called as the browser calls them.
 *
 * On the fictional 71-company group fixture at 5,000 employments, for the group administrator, the administrator granted all 71
 * companies one by one, and an administrator of one company:
 *  - budget: no call exceeds BUDGETS. Budgets only go down;
 *  - no per-company, per-table, per-decision or per-employee loop: 71 companies cost no more statements than one, and a table whose
 *    every employee leaves another one costs no more than a table with one employee, but for the event of each table left;
 *  - the answers: the counts are an owner's own count of the same employees;
 *  - a post from anybody without the role is turned away, and a forged one writes nothing.
 * Every measurement is printed as one `CREATE_BUDGET_1472380D {json}` line. Every name is invented.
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

import { checkNewEntitlementTableAction, createEntitlementTableAction } from '../app/admin/leave/entitlements/templates/create-actions';
import type { SessionContext } from '../db/client';
import { NEW_TABLE_ID, type NewTableCheck, type TableDraft } from '../lib/entitlement-table-draft';
import { todayInKualaLumpur } from '../lib/hr-date';
import type { SelectionOp } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { leaveTypeWith, type CoverageType } from './helpers/entitlement-coverage-fixture';
import { observeStatements } from './helpers/statement-observer';

const TODAY = todayInKualaLumpur();
/** The ceilings this was built to: the selection panel's and the selection save's own
 *  (test/entitlement-selection-read-budget-16282297.test.ts). A creation is its one write and the recalculation job it starts. */
const BUDGETS = {
  checkNewEntitlementTableAction: { transactions: 1, statements: 10 },
  createEntitlementTableAction: { transactions: 2, statements: 45 },
} as const;
type Persona = 'group' | 'multi' | 'single';
const PERSONAS: Persona[] = ['group', 'multi', 'single'];
const everybody: SelectionOp[] = [{ kind: 'addFiltered', filter: { search: '', criteria: {} } }];
const serviceBands = [{ fromYears: 0, toYears: 2, days: 8 }, { fromYears: 2, toYears: null, days: 12 }];

let b: Base;
let fixture: ScaleFixture;
let type: CoverageType;
let own: CoverageType;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 5000, events: 200 });
  type = await leaveTypeWith(b, 'Create Budget Leave', [
    { name: 'First forty', rules: [{ name: 'First forty', criteria: { companyIds: fixture.companyIds.slice(0, 40) } }] },
    { name: 'By name', rules: [{ name: 'By name', criteria: { companyIds: [...fixture.companyIds] }, named: fixture.activeEmploymentIds.filter((_, i) => i % 3 === 0) }] },
    { name: 'Everyone else', isDefault: true },
  ]);
  own = await leaveTypeWith(b, 'Create Own Leave', [{ name: 'Own staff', rules: [{ name: 'Own staff', criteria: { companyIds: [fixture.singleCompanyId] } }] }]);
  await owner.client.unsafe('analyze public.employment, public.person, public.company, public.entitlement_eligibility_rule, public.entitlement_eligibility_member, public.entitlement_eligibility_exclusion');
}, 600_000);
afterAll(closeAll);

const ctxOf = (persona: Persona): SessionContext => ({ ...fixture.personas[persona] });
async function measure<T>(key: keyof typeof BUDGETS, label: string, persona: Persona, work: () => Promise<T>) {
  state.session = ctxOf(persona);
  const observed = await observeStatements(work);
  const row = { key, label, persona, transactions: observed.transactions, statements: observed.statements.length, ms: Math.round(observed.ms) };
  console.log('CREATE_BUDGET_1472380D ' + JSON.stringify(row));
  expect(row.transactions, `${key} ${label} ${persona}`).toBeGreaterThan(0);
  expect(row.transactions, `${key} ${label} ${persona} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
  expect(row.statements, `${key} ${label} ${persona} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
  return { value: observed.result, statements: row.statements };
}
const ok = <T,>(r: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`);
  return r.value;
};
const companiesOf = (persona: Persona) => (persona === 'single' ? [fixture.singleCompanyId] : [...fixture.companyIds]);
const draftFor = (persona: Persona, over: Partial<TableDraft> = {}): TableDraft => ({
  leaveTypeId: type.id, name: 'New table', validFrom: TODAY, selection: { mode: 'criteria', criteria: { companyIds: companiesOf(persona) }, everyone: false }, settled: [], ...over,
});
/** Employed today in these companies, and how many of them another table has too, by the owner's reading. */
async function counts(persona: Persona): Promise<{ matching: number; overlapping: number }> {
  const [row] = Array.from(
    await owner.db.execute<{ matching: number; overlapping: number }>(sql`select count(*)::int as matching,
        count(*) filter (where e.company_id = any(${`{${fixture.companyIds.slice(0, 40).join(',')}}`}::uuid[])
          or exists (select 1 from entitlement_eligibility_member m join entitlement_eligibility_rule r on r.id = m.rule_id
              where m.employment_id = e.id and r.template_lineage_id = ${type.tables['By name']}::uuid))::int as overlapping
      from employment e where e.tenant_id = ${b.tenantId}::uuid and e.hired_on <= ${TODAY}::date and (e.terminated_on is null or e.terminated_on >= ${TODAY}::date)
        and e.company_id = any(${`{${companiesOf(persona).join(',')}}`}::uuid[])`),
  );
  return row;
}
const checked = async (persona: Persona, draft: TableDraft): Promise<NewTableCheck> => {
  state.session = ctxOf(persona);
  return ok(await checkNewEntitlementTableAction({ draft })).check!;
};
const tables = async (leaveTypeId: string) => {
  const [{ n }] = Array.from(await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from entitlement_template where leave_type_id = ${leaveTypeId}::uuid`));
  return n;
};

describe('1472380d: creating a table at group scale (71 companies, 5,000 employments)', () => {
  it('the figures cost the same over 71 companies as over one, whatever is chosen, ticked, settled or searched', async () => {
    const cost: Record<string, number> = {};
    for (const persona of PERSONAS) {
      const draft = draftFor(persona);
      const expected = await counts(persona);
      expect(expected.overlapping, 'non-vacuous').toBeGreaterThan(persona === 'single' ? 0 : 2000);
      const opened = await measure('checkNewEntitlementTableAction', 'a group', persona, () => checkNewEntitlementTableAction({ draft }));
      const value = ok(opened.value);
      expect(value.check).toMatchObject({ matching: expected.matching, overlapping: { employees: expected.overlapping }, employees: expected.matching - expected.overlapping });
      expect(value.page.overview).toMatchObject({ employees: expected.overlapping, matching: expected.overlapping, selected: 0 });
      const ticked = await measure('checkNewEntitlementTableAction', 'everybody ticked', persona, () => checkNewEntitlementTableAction({ draft, keepLineageId: NEW_TABLE_ID, ops: everybody, search: 'Tan' }));
      expect(ok(ticked.value).page.overview).toMatchObject({ selected: expected.overlapping });
      const tan = ok(ticked.value).page.overview!.matching;
      const settled = await measure('checkNewEntitlementTableAction', 'two decisions', persona, () =>
        checkNewEntitlementTableAction({
          draft: { ...draft, settled: [{ keepLineageId: type.tables['By name'], ops: [{ kind: 'addFiltered', filter: { search: 'Tan', criteria: {} } }], employees: tan }, { keepLineageId: NEW_TABLE_ID, ops: everybody, employees: expected.overlapping - tan }] },
        }),
      );
      expect(ok(settled.value).check!.settled.reduce((n, s) => n + s.employees, 0)).toBe(expected.overlapping);
      expect(ok(settled.value).check!.overlapping.employees).toBe(0);
      const names = await measure('checkNewEntitlementTableAction', 'by name, everybody', persona, () => checkNewEntitlementTableAction({ draft: { ...draft, selection: { mode: 'named', ops: everybody } } }));
      expect(ok(names.value).check!.matching, 'whoever this administrator manages').toBe(expected.matching);
      const none = await measure('checkNewEntitlementTableAction', 'without employees', persona, () => checkNewEntitlementTableAction({ draft: { ...draft, selection: null } }));
      expect(ok(none.value).check).toMatchObject({ matching: 0, employees: 0, refusal: null });
      cost[persona] = Math.max(opened.statements, ticked.statements, settled.statements, names.statements);
    }
    expect(cost.group, '71 companies').toBeLessThanOrEqual(cost.single);
    expect(cost.multi, '71 grants').toBeLessThanOrEqual(cost.single);
  }, 600_000);

  it('a table that takes everybody from the others costs no more than one with a single employee, but for an event for each table left', async () => {
    /** Every employee of the draft who is in another table follows the new one, as HR settles it; then the creation, measured. */
    const createAll = async (label: string, persona: Persona, draft: TableDraft) => {
      const start = await checked(persona, draft);
      const { employees } = start.overlapping;
      const settled = { ...draft, settled: employees ? [{ keepLineageId: NEW_TABLE_ID, ops: everybody, employees }] : [] };
      const check = await checked(persona, settled);
      expect(check).toMatchObject({ refusal: null, overlapping: { employees: 0 }, employees: start.matching });
      const { value, statements } = await measure('createEntitlementTableAction', label, persona, () => createEntitlementTableAction({ draft: settled, serviceBands, carry: {}, basis: check.basis }));
      expect(ok(value)).toEqual({ lineageId: ok(value).lineageId, name: draft.name, employees: check.employees, startsOn: null, recalculating: true });
      return { statements, check };
    };
    // By name, so that a list is written; the only one of the leave type's others a list may be emptied of is not touched.
    const alone = fixture.activeEmploymentIds.filter((_, i) => i % 3 !== 0).at(-1)!;
    const small = await createAll('one employee', 'group', draftFor('group', { name: 'One employee', selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: [alone] }] } }));
    expect(small.check.employees).toBe(1);

    const wide = await leaveTypeWith(b, 'Create Wide Leave', [
      { name: 'First forty', rules: [{ name: 'First forty', criteria: { companyIds: fixture.companyIds.slice(0, 40) } }] },
      { name: 'The rest', rules: [{ name: 'The rest', criteria: { companyIds: fixture.companyIds.slice(40) } }] },
    ]);
    const large = await createAll('everybody, by name', 'multi', draftFor('multi', { leaveTypeId: wide.id, name: 'Everybody', selection: { mode: 'named', ops: everybody } }));
    expect(large.check.employees).toBeGreaterThan(4000);
    expect(large.check.leaving).toHaveLength(2);
    expect(large.statements, 'nothing for each employee').toBeLessThanOrEqual(small.statements + 2 * large.check.leaving.length + 2);

    const mine = await createAll("one company's own table", 'single', draftFor('single', { leaveTypeId: own.id, name: 'Our table' }));
    expect(mine.statements).toBeLessThanOrEqual(large.statements);
  }, 600_000);

  it('a post without the figures, with a faulty table or with nothing in it writes nothing', async () => {
    const was = await tables(type.id);
    state.session = ctxOf('group');
    const draft = draftFor('group', { name: 'Forged' });
    const settled = { ...draft, settled: [{ keepLineageId: NEW_TABLE_ID, ops: everybody, employees: 1 }] };
    const forged = await measure('createEntitlementTableAction', 'without the figures', 'group', () => createEntitlementTableAction({ draft: settled, serviceBands, carry: {}, basis: '' }));
    expect(forged.value).toMatchObject({ ok: false, stale: true });
    const { basis } = await checked('group', draft);
    expect(await createEntitlementTableAction({ draft, serviceBands, carry: {}, basis })).toMatchObject({ ok: false, stale: true, error: expect.stringMatching(/^admin\.entitlementSelection\.create\.refused\.unsettled/) });
    for (const over of [{ serviceBands: 'none' }, { serviceBands: [{ fromYears: 1, toYears: null, days: 8 }] }, { draft: undefined }, { draft: { ...draft, name: ' ' } }]) {
      expect(await createEntitlementTableAction({ draft, serviceBands, carry: {}, basis, ...over } as never)).toMatchObject({ ok: false });
    }
    expect(await createEntitlementTableAction(undefined as never)).toMatchObject({ ok: false });
    expect(await checkNewEntitlementTableAction(undefined as never)).toMatchObject({ ok: false });
    expect(await tables(type.id)).toBe(was);
  }, 600_000);

  it('a post from anybody who is not an HR administrator is turned away by both actions', async () => {
    const was = await tables(type.id);
    for (const roles of [['employee'], ['manager'], []]) {
      state.session = { ...ctxOf('group'), roles, grants: [] };
      await expect(checkNewEntitlementTableAction({ draft: draftFor('group') })).rejects.toThrow('NEXT_REDIRECT /');
      await expect(createEntitlementTableAction({ draft: draftFor('group'), serviceBands, carry: {}, basis: '' })).rejects.toThrow('NEXT_REDIRECT /');
    }
    expect(await tables(type.id)).toBe(was);
  }, 600_000);
});
