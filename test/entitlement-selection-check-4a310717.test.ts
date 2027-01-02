/**
 * Board 4a310717 — THE CHECK EQUALS THE RESULT (core/entitlement-selection-check.ts), on the fictional group of 71 companies and
 * 1,000 employments, for a group administrator, an administrator granted every company one by one, and the administrator of one
 * company. For each kind of configuration and each kind of choice, for every employee:
 *  A. "table today" is `buildTemplateEntitlementResolver`'s own table before the save, and "after saving" is its table after the
 *     real save, on the day the save takes effect; the figures and the list behind each figure are those employees counted;
 *  B. the employees in another table are the ones the save refuses, and a table that starts later is announced;
 *  C. an administrator of one company is given no name and no number of another company.
 * 1472380d: the same where HR took employees out of a table: they stay out with a save, and come back only when HR puts them back.
 * 45febbb2: the same where HR unticks employees of a group, and where some are unticked and others put back in one save.
 * Employees with a Leave Benefit Date to come keep their earlier Job Grade's table, before and after. Every name is invented.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrgCriteria } from '../core/org-criteria';
import { resolveOrgCriteriaTargets } from '../core/org-criteria';
import { buildTemplateEntitlementResolver } from '../core/entitlement-template';
import { withTenant, type SessionContext } from '../db/client';
import {
  OverlappingEntitlementSelectionError,
  saveEntitlementTableSelection,
  searchEntitlementSelection,
  type EntitlementSelectionCheck,
  type EntitlementSelectionPage,
  type SelectionCheckRow,
  type SelectionInput,
  type SelectionView,
} from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { COVERAGE_DAY, addCoverageDetails, leaveTypeWith, type CoverageDetails, type CoverageType, type TableSpec } from './helpers/entitlement-coverage-fixture';

const today = COVERAGE_DAY;
const LATER = '2027-02-01';
const PERSONAS = ['group', 'multi', 'single'] as const;
type Persona = (typeof PERSONAS)[number];

let b: Base;
let fixture: ScaleFixture;
let details: CoverageDetails;
let companyNames: Map<string, string>;
const ctxOf = (persona: Persona): SessionContext => ({ ...fixture.personas[persona] });

type Person = { id: string; company_id: string };
/** Employed on `asOf` in the companies this persona manages, by the owner's reading, in the order the list shows. */
async function people(persona: Persona, asOf: string): Promise<Person[]> {
  const rows = await owner.db.execute<Person>(sql`select e.id, e.company_id from employment e join person p on p.id = e.person_id
    where e.tenant_id = ${b.tenantId}::uuid and e.hired_on <= ${asOf}::date and (e.terminated_on is null or e.terminated_on >= ${asOf}::date)
    order by p.full_name, e.id`);
  return Array.from(rows).filter((e) => persona !== 'single' || e.company_id === fixture.singleCompanyId);
}
async function resolved(persona: Persona, ids: string[], leaveTypeId: string, asOf: string) {
  const resolver = await withTenant(ctxOf(persona), (tx) => buildTemplateEntitlementResolver(tx, { employmentIds: ids, leaveTypeIds: [leaveTypeId], asOf }));
  return new Map(ids.map((id) => [id, resolver.winnerFor(id, leaveTypeId)?.templateLineageId ?? null]));
}

/** Every page of one view, and the first page's check. */
async function read(ctx: SessionContext, p: { templateLineageId: string; selection: unknown; view?: SelectionView; filter?: unknown; size?: number }) {
  const rows: SelectionCheckRow[] = [];
  let check: EntitlementSelectionCheck | null = null;
  let matching = 0;
  for (let after: { name: string; id: string } | null = null, page = 0; ; page++) {
    const answer: EntitlementSelectionPage = await searchEntitlementSelection(ctx, { ...p, after, today });
    expect(answer.rows.length).toBeLessThanOrEqual(p.size ?? 50);
    expect(answer.check === null, 'only the first page carries the figures').toBe(page > 0);
    if (page === 0) {
      check = answer.check;
      matching = answer.matching!;
    }
    rows.push(...answer.rows);
    if (!answer.more) break;
    const last = answer.rows.at(-1)!;
    after = { name: last.name, id: last.employmentId };
    expect(page).toBeLessThan(40);
  }
  expect(rows, 'the figure over the list is its length').toHaveLength(matching);
  return { rows, check: check! };
}
const ids = (rows: readonly { employmentId: string }[]) => rows.map((r) => r.employmentId);

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  details = await addCoverageDetails(b, fixture.companyIds);
  await owner.client.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    // Three in ten of those with a Job Grade keep the other grade's table until June 2027.
    await tx`insert into employment_leave_benefit_date (tenant_id, employment_id, grade_id, kept_grade_id, grade_started_on, benefit_on)
      select tenant_id, id, grade_id, case when grade_id = ${details.executive}::uuid then ${details.clerk}::uuid else ${details.executive}::uuid end, '2026-07-01'::date, '2027-06-01'::date
      from (select e.*, (row_number() over (order by e.id)) % 10 as n from employment e where e.tenant_id = ${b.tenantId}::uuid and e.grade_id is not null) x where n < 3`;
  });
  await owner.client.unsafe('analyze public.employment_leave_benefit_date');
  companyNames = new Map(
    Array.from(await owner.db.execute<{ id: string; name: string }>(sql`select id, legal_name as name from company where tenant_id = ${b.tenantId}::uuid`)).map((c) => [c.id, c.name]),
  );
}, 600_000);
afterAll(closeAll);

type Case = {
  tables: (d: CoverageDetails) => TableSpec[];
  /** The table whose employees HR chooses. */
  table: string;
  selection: (d: CoverageDetails) => SelectionInput;
  asOf?: string;
  /** What the case is there to show, so a fixture change cannot empty it. */
  shows: ('joining' | 'leaving' | 'withoutAfter' | 'nobodyElse')[];
};
const criteria = (c: OrgCriteria, everyone?: boolean): SelectionInput => ({ mode: 'criteria', criteria: c, ...(everyone ? { everyone } : {}) });
const everySeventh = () => fixture.employmentIds.filter((_, i) => i % 7 === 0);

const CASES: Record<string, Case> = {
  'a group narrowed, beside another group': {
    tables: (d) => [
      { name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] },
      { name: 'Clerks', rules: [{ name: 'Clerks', criteria: { gradeIds: [d.clerk] } }] },
    ],
    table: 'Executives',
    selection: (d) => criteria({ gradeIds: [d.executive], companyIds: fixture.companyIds.slice(0, 5) }),
    shows: ['leaving', 'withoutAfter'],
  },
  'a group turned into names': {
    tables: (d) => [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] }, { name: 'Other' }],
    table: 'Executives',
    selection: (d) => ({ mode: 'named', ops: [{ kind: 'addFiltered', filter: { criteria: { gradeIds: [d.executive] } } }, { kind: 'removeFiltered', filter: { search: 'Tan' } }] }),
    shows: ['leaving'],
  },
  'names changed': {
    tables: () => [{ name: 'Chosen', rules: [{ name: 'Chosen', criteria: { companyIds: [...fixture.companyIds] }, named: everySeventh() }] }, { name: 'Other' }],
    table: 'Chosen',
    selection: () => ({ mode: 'named', ops: [{ kind: 'removeFiltered', filter: { search: 'Lim' } }, { kind: 'add', employmentIds: fixture.activeEmploymentIds.slice(200, 260) }] }),
    shows: ['joining', 'leaving'],
  },
  'the only table, which covers everybody until somebody is chosen for it': {
    tables: () => [{ name: 'The only table' }],
    table: 'The only table',
    selection: (d) => criteria({ departmentIds: d.finance }),
    shows: ['leaving', 'withoutAfter', 'nobodyElse'],
  },
  'beside a default table': {
    tables: (d) => [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] }, { name: 'Everyone else', isDefault: true }],
    table: 'Executives',
    selection: (d) => criteria({ gradeIds: [d.clerk] }),
    shows: ['joining', 'leaving'],
  },
  'the default table itself, with a more exact group than the other': {
    tables: (d) => [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] }, { name: 'Everyone else', isDefault: true }],
    table: 'Everyone else',
    selection: (d) => criteria({ departmentIds: d.finance, orgBranch: ['Head Office'] }),
    shows: ['joining'],
  },
  'the default table for all active employees, which gives way to every other group': {
    tables: (d) => [
      { name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] }, validFrom: '2026-03-01' }] },
      { name: 'Everyone else', isDefault: true, rules: [{ name: 'Finance at head office', criteria: { departmentIds: d.finance, orgBranch: ['Head Office'] } }] },
    ],
    table: 'Everyone else',
    selection: () => criteria({}, true),
    shows: ['leaving'],
  },
  'a stopped default table': {
    tables: (d) => [
      { name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] },
      { name: 'Everyone else', isDefault: true, validTo: '2026-06-01' },
    ],
    table: 'Executives',
    selection: (d) => criteria({ gradeIds: [d.clerk], employmentTypes: ['full_time', 'part_time'] }),
    shows: ['joining', 'leaving', 'withoutAfter'],
  },
  'a table that starts in February': {
    tables: (d) => [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] }, { name: 'From February', validFrom: LATER }],
    table: 'From February',
    selection: (d) => criteria({ gradeIds: [d.clerk], hiredFrom: '2012-01-01' }),
    asOf: LATER,
    shows: ['joining', 'withoutAfter'],
  },
  'a selection that itself starts in February': {
    tables: (d) => [
      { name: 'Women', rules: [{ name: 'Women', criteria: { genders: ['female'] }, validFrom: LATER }] },
      { name: 'Clerks', rules: [{ name: 'Clerks', criteria: { gradeIds: [d.clerk], genders: ['male'] } }] },
    ],
    table: 'Women',
    selection: () => criteria({ genders: ['female'], maxYearsOfService: 9 }),
    asOf: LATER,
    shows: ['leaving'],
  },
  'changed on its first day, tied with the default table': {
    tables: () => [
      { name: 'Full time', rules: [{ name: 'Full time', criteria: { employmentTypes: ['full_time'] }, validFrom: today }] },
      { name: 'Everyone else', isDefault: true, rules: [{ name: 'Contract too', criteria: { employmentTypes: ['full_time', 'contract'] }, validFrom: today, createdAt: '2026-03-01T00:00:00Z' }] },
    ],
    table: 'Full time',
    selection: () => criteria({ employmentTypes: ['part_time', 'contract'] }),
    shows: [],
  },
  'changed later, tied with the default table': {
    tables: () => [
      { name: 'Full time', rules: [{ name: 'Full time', criteria: { employmentTypes: ['full_time'] } }] },
      { name: 'Everyone else', isDefault: true, rules: [{ name: 'Contract too', criteria: { employmentTypes: ['full_time', 'contract'] }, createdAt: '2026-03-01T00:00:00Z' }] },
    ],
    table: 'Full time',
    selection: () => criteria({ employmentTypes: ['full_time', 'contract'] }),
    shows: ['joining'],
  },
  'an older table with two selections becomes one': {
    tables: (d) => [
      { name: 'Two of them', rules: [{ name: 'Finance', criteria: { departmentIds: d.finance } }, { name: 'Stores', criteria: { departmentIds: d.stores }, validFrom: '2026-05-01' }] },
      { name: 'Other' },
    ],
    table: 'Two of them',
    selection: (d) => criteria({ departmentIds: d.finance }),
    shows: ['leaving'],
  },
  'limits the panel does not offer': {
    tables: () => [{ name: 'Older staff', rules: [{ name: 'Older staff', criteria: { hiredTo: '2015-12-31', minYearsOfService: 3 } }] }, { name: 'Other' }],
    table: 'Older staff',
    selection: () => criteria({ hiredTo: '2015-12-31', minYearsOfService: 3, companyIds: fixture.companyIds.slice(0, 12), nationalities: ['Malaysian'], confirmationStatuses: ['confirmed'] }),
    shows: ['leaving'],
  },
  'a group HR took employees out of, made wider': {
    tables: (d) => [
      { name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] }, takenOut: [{ employmentIds: everySeventh() }] }] },
      { name: 'Chosen', rules: [{ name: 'Chosen', criteria: { companyIds: [...fixture.companyIds] }, named: everySeventh() }] },
    ],
    table: 'Executives',
    selection: (d) => criteria({ gradeIds: [d.executive, d.clerk], hiredFrom: '2010-01-01' }),
    // Every seventh employee of the wider group is in the other table, and stays out of this one: nobody is in two.
    shows: ['joining', 'leaving'],
  },
  'some of the employees taken out are put back': {
    tables: (d) => [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] }, takenOut: [{ employmentIds: everySeventh() }] }] }, { name: 'Other' }],
    table: 'Executives',
    selection: (d) => ({ mode: 'criteria', criteria: { gradeIds: [d.executive] }, putBack: everySeventh().slice(0, 100) }),
    shows: ['joining', 'withoutAfter'],
  },
  'all of them are put back, the one who was to leave in February too': {
    tables: (d) => [
      { name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] }, takenOut: [{ employmentIds: everySeventh().slice(10) }, { employmentIds: everySeventh().slice(0, 10), from: LATER }] }] },
      { name: 'Other' },
    ],
    table: 'Executives',
    selection: (d) => ({ mode: 'criteria', criteria: { gradeIds: [d.executive] }, putBack: 'all' }),
    shows: ['joining'],
  },
  'names, one of them taken out, become other names': {
    tables: () => [{ name: 'Chosen', rules: [{ name: 'Chosen', criteria: { companyIds: [...fixture.companyIds] }, named: everySeventh(), takenOut: [{ employmentIds: everySeventh().slice(0, 40) }] }] }, { name: 'Other' }],
    table: 'Chosen',
    selection: () => ({ mode: 'named', ops: [{ kind: 'add', employmentIds: everySeventh().slice(20, 30) }, { kind: 'removeFiltered', filter: { search: 'Lim' } }] }),
    shows: ['joining', 'leaving'],
  },
  'some of a group are unticked, beside a default table': {
    tables: (d) => [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] }, { name: 'Everyone else', isDefault: true }],
    table: 'Executives',
    selection: (d) => ({ mode: 'criteria', criteria: { gradeIds: [d.executive] }, takeOut: everySeventh().slice(0, 100) }),
    shows: ['leaving'],
  },
  'some of a group are unticked on its first day, the one who was to leave in February too': {
    tables: (d) => [
      { name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] }, validFrom: today, takenOut: [{ employmentIds: everySeventh().slice(0, 10), from: LATER }] }] },
      { name: 'Other' },
    ],
    table: 'Executives',
    selection: (d) => ({ mode: 'criteria', criteria: { gradeIds: [d.executive] }, takeOut: everySeventh().slice(0, 60) }),
    shows: ['leaving', 'withoutAfter'],
  },
  'some of a wider group are unticked, others of whom HR took out are put back': {
    tables: (d) => [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] }, takenOut: [{ employmentIds: everySeventh() }] }] }, { name: 'Other' }],
    table: 'Executives',
    // Two of them HR took out before and unticks again: they are out already, and stay out.
    selection: (d) => ({ mode: 'criteria', criteria: { gradeIds: [d.executive, d.clerk] }, putBack: everySeventh().slice(0, 50), takeOut: [...everySeventh().slice(50, 52), ...fixture.activeEmploymentIds.filter((id) => !everySeventh().includes(id)).slice(0, 200)] }),
    shows: ['joining', 'leaving', 'withoutAfter'],
  },
  'everybody is put back, but for the ones unticked': {
    tables: (d) => [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] }, takenOut: [{ employmentIds: everySeventh() }] }] }, { name: 'Other' }],
    table: 'Executives',
    selection: (d) => ({ mode: 'criteria', criteria: { gradeIds: [d.executive] }, putBack: 'all', takeOut: everySeventh().slice(0, 50) }),
    shows: ['joining', 'withoutAfter'],
  },
  'some are unticked in a table that starts in February': {
    tables: (d) => [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] }, { name: 'From February', validFrom: LATER }],
    table: 'From February',
    selection: (d) => ({ mode: 'criteria', criteria: { gradeIds: [d.clerk] }, takeOut: everySeventh() }),
    asOf: LATER,
    shows: ['joining', 'withoutAfter'],
  },
  'names chosen in a group whose ticks were all cleared': {
    tables: (d) => [{ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [d.executive] } }] }, { name: 'Other' }],
    table: 'Executives',
    selection: () => ({ mode: 'named', ops: [{ kind: 'clear' }, { kind: 'add', employmentIds: fixture.activeEmploymentIds.slice(0, 30) }] }),
    shows: ['leaving', 'withoutAfter'],
  },
};
/** The figures, from who has which table before and after: the independent count. */
function figures(all: readonly string[], before: ReadonlyMap<string, string | null>, after: ReadonlyMap<string, string | null>, lineage: string) {
  const of = (when: (now: string | null, then: string | null) => boolean) => all.filter((id) => when(before.get(id)!, after.get(id)!));
  return {
    joining: of((x, y) => y === lineage && x !== lineage),
    leaving: of((x, y) => x === lineage && y !== lineage),
    withoutBefore: of((x) => x === null),
    withoutAfter: of((_, y) => y === null),
    losing: of((x, y) => x !== null && y === null),
  };
}

describe('4a310717 A: the check is the resolver before the save, and after it', () => {
  it.each(Object.keys(CASES))('%s', async (name) => {
    const c = CASES[name];
    const asOf = c.asOf ?? today;
    const type = await leaveTypeWith(b, `Check ${name}`.slice(0, 60), c.tables(details));
    const lineage = type.tables[c.table];
    const selection = c.selection(details);
    const ask = { templateLineageId: lineage, selection };
    const seen: Record<string, { persons: Person[]; before: Map<string, string | null>; rows: SelectionCheckRow[]; check: EntitlementSelectionCheck; views: Record<string, string[]> }> = {};
    for (const persona of PERSONAS) {
      const persons = await people(persona, asOf);
      expect(persons.length).toBeGreaterThan(persona === 'single' ? 9 : 900);
      const { rows, check } = await read(ctxOf(persona), ask);
      expect(ids(rows), `${persona}: everyone once, by name`).toEqual(persons.map((e) => e.id));
      const views: Record<string, string[]> = {};
      for (const view of ['chosen', 'inOther', 'joining', 'leaving', 'noTable', 'losing'] as const) views[view] = ids((await read(ctxOf(persona), { ...ask, view, size: 500 })).rows);
      seen[persona] = { persons, before: await resolved(persona, persons.map((e) => e.id), type.id, asOf), rows, check, views };
      expect(check, persona).toMatchObject({ asOf, startsLater: asOf > today, someCompaniesOnly: persona !== 'group' });
      expect(check.basis, 'every administrator reads one configuration').toBe(seen.group.check.basis);
    }

    const saved = await saveEntitlementTableSelection(ctxOf('group'), { ...ask, today, basis: seen.group.check.basis });
    expect(saved.validFrom).toBe(asOf);
    if (selection.mode === 'named') expect(saved.memberCount).toBe(seen.group.check.chosen);

    for (const persona of PERSONAS) {
      const { persons, before, rows, check, views } = seen[persona];
      const all = persons.map((e) => e.id);
      const after = await resolved(persona, all, type.id, asOf);
      expect(new Map(rows.map((r) => [r.employmentId, r.tableNow?.lineageId ?? null])), `${persona}: before`).toEqual(before);
      expect(new Map(rows.map((r) => [r.employmentId, r.tableAfter?.lineageId ?? null])), `${persona}: after`).toEqual(after);

      const f = figures(all, before, after, lineage);
      expect({ joining: views.joining, leaving: views.leaving, noTable: views.noTable, losing: views.losing }, `${persona}: the lists behind the figures`).toEqual({
        joining: f.joining, leaving: f.leaving, noTable: f.withoutAfter, losing: f.losing,
      });
      expect(views.chosen, persona).toEqual(ids(rows.filter((r) => r.selected)));
      expect(views.inOther, `${persona}: nobody in two tables, or the save would have been refused`).toEqual([]);
      expect(check.inOther).toEqual({ employees: 0, tables: [] });
      expect({ chosen: check.chosen, joining: check.joining, leaving: check.leaving.employees, before: check.withoutTable.before, after: check.withoutTable.after }, persona).toEqual({
        chosen: views.chosen.length, joining: f.joining.length, leaving: f.leaving.length, before: f.withoutBefore.length, after: f.withoutAfter.length,
      });
      const destination = new Map<string | null, number>();
      for (const id of f.leaving) destination.set(after.get(id)!, (destination.get(after.get(id)!) ?? 0) + 1);
      expect(new Map(check.leaving.to.map((d) => [d.table?.lineageId ?? null, d.employees])), `${persona}: where they go`).toEqual(destination);
      for (const t of check.tables) {
        const at = (m: Map<string, string | null>) => all.filter((id) => m.get(id) === t.lineageId).length;
        expect({ before: t.before, after: t.after }, `${persona}: ${t.name}`).toEqual({ before: at(before), after: at(after) });
        expect(t.after - t.before).toBe(t.joining - t.leaving);
      }
      if (persona !== 'group') continue;
      for (const figure of c.shows) {
        if (figure === 'nobodyElse') expect(check.tables).toHaveLength(1);
        else expect(f[figure].length, `the case shows ${figure}`).toBeGreaterThan(0);
      }
    }
  }, 300_000);
});

describe('4a310717 B: in two tables, and a table that starts later', () => {
  it('the employees counted as being in another table are exactly the ones the save refuses, and "Tick all matching" passes over them', async () => {
    const { executive, clerk, finance, stores } = details;
    const type = await leaveTypeWith(b, 'Two Tables Leave', [
      { name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [executive] } }] },
      { name: 'Finance clerks', rules: [{ name: 'Finance clerks', criteria: { gradeIds: [clerk], departmentIds: finance } }] },
      { name: 'New table' },
      { name: 'Everyone else', isDefault: true, rules: [{ name: 'Stores', criteria: { departmentIds: stores } }] },
    ]);
    const ask = { templateLineageId: type.tables['New table'], selection: criteria({ orgBranch: ['Head Office'] }) };
    for (const persona of PERSONAS) {
      const { check, rows } = await read(ctxOf(persona), { ...ask, view: 'inOther' });
      const scope = (await people(persona, today)).map((e) => e.id);
      const held = await withTenant(ctxOf(persona), async (tx) => {
        const at = (c: OrgCriteria) => resolveOrgCriteriaTargets(tx, { criteria: c, asOf: today, employmentIds: scope });
        const office = new Set(await at({ orgBranch: ['Head Office'] }));
        return { executives: (await at({ gradeIds: [executive] })).filter((id) => office.has(id)), clerks: (await at({ gradeIds: [clerk], departmentIds: finance })).filter((id) => office.has(id)) };
      });
      expect(held.executives.length).toBeGreaterThan(0);
      expect(new Map(check.inOther.tables.map((t) => [t.name, t.employees])), `${persona}: by table, never the default one`).toEqual(
        new Map([['Executives', held.executives.length] as const, ['Finance clerks', held.clerks.length] as const].filter(([, n]) => n > 0)),
      );
      expect(ids(rows).sort()).toEqual([...held.executives, ...held.clerks].sort());
      expect(rows.every((r) => r.selected && r.other !== null)).toBe(true);
    }
    const group = await searchEntitlementSelection(ctxOf('group'), { ...ask, today });
    const refused = await saveEntitlementTableSelection(ctxOf('group'), { ...ask, today, basis: group.check!.basis }).then(() => null, (e: unknown) => e);
    expect(refused).toBeInstanceOf(OverlappingEntitlementSelectionError);
    expect((refused as OverlappingEntitlementSelectionError).conflictCount).toBe(group.check!.inOther.employees);

    const all: SelectionInput = { mode: 'named', ops: [{ kind: 'addFiltered', filter: { criteria: { orgBranch: ['Head Office'] } } }] };
    const ticked = await read(ctxOf('group'), { ...ask, selection: all, filter: { criteria: { orgBranch: ['Head Office'] } } });
    expect(ticked.rows.some((r) => r.other)).toBe(true);
    for (const r of ticked.rows) expect(r.selected, r.name).toBe(r.other === null);
    expect(ticked.check.inOther.employees).toBe(0);
    const saved = await saveEntitlementTableSelection(ctxOf('group'), { ...ask, selection: all, today, basis: ticked.check.basis });
    expect(saved.memberCount, 'the save leaves out the same employees').toBe(ticked.check.chosen);
  }, 300_000);

  it('names a saved employee who is in another table as a conflict: only "Tick all matching" passes over them', async () => {
    const { executive } = details;
    const members = (await people('group', today)).slice(0, 40).map((e) => e.id);
    const type = await leaveTypeWith(b, 'Older Conflict Leave', [
      { name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [executive] } }] },
      { name: 'By name', rules: [{ name: 'By name', criteria: { companyIds: [...fixture.companyIds] }, named: members }] },
    ]);
    const { check, rows } = await read(ctxOf('group'), { templateLineageId: type.tables['By name'], selection: { mode: 'named', ops: [] }, view: 'inOther' });
    expect(check.chosen).toBe(members.length);
    expect(check.inOther.employees).toBeGreaterThan(0);
    expect(rows.every((r) => members.includes(r.employmentId))).toBe(true);
  }, 120_000);

  it('announces the latest table that starts afterwards, with the employees who would then be in two', async () => {
    const { executive, clerk } = details;
    const type = await leaveTypeWith(b, 'Later Table Leave', [
      { name: 'New table' },
      { name: 'From January', validFrom: '2027-01-01', rules: [{ name: 'Executives', criteria: { gradeIds: [executive] }, validFrom: '2027-01-01' }] },
      { name: 'From February', validFrom: LATER, rules: [{ name: 'Clerks', criteria: { gradeIds: [clerk] }, validFrom: LATER }] },
    ]);
    const ask = { templateLineageId: type.tables['New table'], today };
    const page = await searchEntitlementSelection(ctxOf('group'), { ...ask, selection: criteria({ orgBranch: ['Head Office'] }) });
    const scope = (await people('group', LATER)).map((e) => e.id);
    const both = await withTenant(ctxOf('group'), (tx) => resolveOrgCriteriaTargets(tx, { criteria: { orgBranch: ['Head Office'], gradeIds: [clerk, executive] }, asOf: LATER, employmentIds: scope }));
    expect(both.length).toBeGreaterThan(0);
    expect(page.check!.later).toEqual({ lineageId: type.tables['From February'], name: 'From February', startsOn: LATER, employees: both.length });
    expect(page.check!.inOther.employees, 'nobody is in two tables today').toBe(0);
    await expect(saveEntitlementTableSelection(ctxOf('group'), { ...ask, selection: criteria({ orgBranch: ['Head Office'] }), basis: page.check!.basis }), 'a note, not a refusal').resolves.toMatchObject({ mode: 'criteria' });
  }, 120_000);
});

describe('4a310717 C: one company\'s administrator', () => {
  it('is given the names, the companies and the numbers of their own company only', async () => {
    const { executive } = details;
    const type = await leaveTypeWith(b, 'One Company Leave', [
      { name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [executive] } }] },
      { name: 'Named', rules: [{ name: 'Named', criteria: { companyIds: [...fixture.companyIds] }, named: fixture.activeEmploymentIds }] },
    ]);
    const mine = new Set((await people('single', today)).map((e) => e.id));
    const own = companyNames.get(fixture.singleCompanyId)!;
    for (const [table, selection] of [
      ['Executives', criteria({}, true)],
      ['Executives', criteria({ companyIds: [...fixture.companyIds] })],
      ['Named', { mode: 'named', ops: [] }],
      ['Executives', { mode: 'named', ops: [{ kind: 'add', employmentIds: fixture.activeEmploymentIds.slice(0, 500) }] }],
    ] as const) {
      for (const view of ['matching', 'chosen', 'inOther', 'joining', 'leaving', 'noTable', 'losing'] as const) {
        const { rows, check } = await read(ctxOf('single'), { templateLineageId: type.tables[table], selection, view });
        for (const r of rows) {
          expect(mine.has(r.employmentId)).toBe(true);
          expect(r.company).toBe(own);
        }
        expect(check.chosen).toBeLessThanOrEqual(mine.size);
        expect(check.tables.reduce((n, t) => n + t.before, check.withoutTable.before), 'the figures add up to their own employees').toBe(mine.size);
        expect(check.tables.reduce((n, t) => n + t.after, check.withoutTable.after)).toBe(mine.size);
        expect(check.refusal, `${table}: they cannot save a table of other companies`).not.toBeNull();
      }
    }
  }, 300_000);
});
