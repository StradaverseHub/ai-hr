/**
 * Board 1472380d — A TABLE CREATED WITH ITS EMPLOYEES (core/entitlement-table-create.ts), on the fictional group of 71 companies and
 * 1,000 employments. The judge is `buildTemplateEntitlementResolver`, the reader Generate Entitlement and every balance use, asked
 * about a TWIN leave type in which the same table was stored beforehand: who the table would hold is its answer, never this service's.
 *  A. every employee before and after a creation: the ones the table holds and HR lets follow it receive it and match no other; the
 *     ones HR lets follow another table keep that one; nobody else's table, days or matches change, and no earlier day does; the
 *     figures HR confirmed are those numbers, and the coverage, the overlap check and View list agree;
 *  B. what is refused with nothing written: figures that are out of date, an overlap HR has not settled, nobody chosen, a table that
 *     would be left empty, companies the administrator does not manage, a faulty table, no administrator, the second of two at once, and
 *     (10581fd1) carry forward settings that are not the leave type's any more, when HR was told they are;
 *     45febbb2: the employees HR unticks in a group are in none of it, and the history names them;
 *  C. without employees the table is the one that was always created, and who loses the leave type's only table is counted;
 *  D. an administrator of one company creates a table for their own company only.
 * Employees with a Leave Benefit Date to come keep their earlier Job Grade's table throughout. Every name is invented.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkEntitlementTableOverlapTx } from '../core/entitlement-selection';
import { buildTemplateEntitlementResolver } from '../core/entitlement-template';
import { withTenant, type SessionContext } from '../db/client';
import { uuidArrayParam } from '../db/sql-arrays';
import type { OverlapRow } from '../lib/entitlement-overlap';
import { NEW_TABLE_ID, SETTLED_MAX, type NewTableAnswer, type NewTableCheck, type SettledOverlap } from '../lib/entitlement-table-draft';
import {
  checkNewEntitlementTable,
  createEntitlementTableWithSelection,
  createEntitlementTemplate,
  entitlementCoverageSummary,
  listEntitlementTableEmployees,
  type SelectionOp,
} from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { COVERAGE_DAY, addCoverageDetails, leaveTypeWith, type CoverageDetails, type CoverageType, type SelectionSpec, type TableSpec } from './helpers/entitlement-coverage-fixture';

const today = COVERAGE_DAY;
const YESTERDAY = '2026-11-30';
const LATER = '2027-02-01';
const EARLIER = '2026-03-01';
const NEW = 'New table';
type Persona = 'group' | 'multi' | 'single';

let b: Base;
let fixture: ScaleFixture;
let details: CoverageDetails;
const ctxOf = (persona: Persona): SessionContext => ({ ...fixture.personas[persona] });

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
}, 600_000);
afterAll(closeAll);

/** Employed on `asOf` in the companies this persona manages, by the owner's reading. */
async function people(persona: Persona, asOf: string): Promise<string[]> {
  const rows = await owner.db.execute<{ id: string; company_id: string }>(sql`select e.id, e.company_id from employment e
    where e.tenant_id = ${b.tenantId}::uuid and e.hired_on <= ${asOf}::date and (e.terminated_on is null or e.terminated_on >= ${asOf}::date) order by e.id`);
  return Array.from(rows).filter((e) => persona !== 'single' || e.company_id === fixture.singleCompanyId).map((e) => e.id);
}

/** What the resolver says of an employee: the table, its days, and the selections that match, by name. */
type Resolved = { table: string | null; days: unknown; matches: string[] };
async function resolved(persona: Persona, type: CoverageType, asOf: string): Promise<Map<string, Resolved>> {
  const ids = await people(persona, asOf);
  const resolver = await withTenant(ctxOf(persona), (tx) => buildTemplateEntitlementResolver(tx, { employmentIds: ids, leaveTypeIds: [type.id], asOf }));
  return new Map(
    ids.map((id) => {
      const winner = resolver.winnerFor(id, type.id);
      return [
        id,
        {
          table: winner?.templateName ?? null,
          days: [0, 3, 7].map((years) => resolver.bandFor(id, type.id, years)?.days ?? null),
          matches: (winner?.ruleName ? [winner.ruleName, ...winner.alsoMatched.map((m) => m.ruleName)] : []).sort(),
        },
      ];
    }),
  );
}

type Draft = { leaveTypeId: string; name: string; validFrom: string; selection: unknown; settled: SettledOverlap<SelectionOp>[] };
const DAYS = 11;
const bands = [{ fromYears: 0, toYears: null, days: DAYS }];
const everybody: SelectionOp[] = [{ kind: 'addFiltered', filter: { search: '', criteria: {} } }];
const ask = (persona: Persona, draft: Draft, more: Record<string, unknown> = {}): Promise<NewTableAnswer> => checkNewEntitlementTable(ctxOf(persona), { ...draft, ...more, today });

/** Every employee the overlap panel still lists. */
async function listed(persona: Persona, draft: Draft): Promise<OverlapRow[]> {
  const rows: OverlapRow[] = [];
  let total: number | null = null;
  for (let after: { name: string; id: string } | null = null; ; ) {
    const { page, check }: NewTableAnswer = await ask(persona, draft, { after });
    expect(check === null, 'only the first page carries the figures').toBe(total !== null);
    total ??= page.overview!.matching;
    rows.push(...page.rows);
    if (!page.more) break;
    const last = page.rows.at(-1)!;
    after = { name: last.name, id: last.employmentId };
    expect(rows.length).toBeLessThan(2000);
  }
  expect(rows).toHaveLength(total!);
  return rows;
}

type Step = { keep: string; ops: (rows: readonly OverlapRow[]) => SelectionOp[] };
/** HR's choices, one after another, as the panel makes them: each is a question first, and what it answered is kept with it. */
async function settle(persona: Persona, type: CoverageType, draft: Draft, steps: readonly Step[]): Promise<Draft> {
  let now = draft;
  for (const step of steps) {
    const keepLineageId = step.keep === NEW ? NEW_TABLE_ID : type.tables[step.keep];
    const ops = step.ops(await listed(persona, now));
    const { page } = await ask(persona, now, { keepLineageId, ops });
    expect(page.overview!.move, step.keep).toMatchObject({ keep: { lineageId: keepLineageId }, refusal: null });
    now = { ...now, settled: [...now.settled, { keepLineageId, ops, employees: page.overview!.move!.employees }] };
  }
  return now;
}
async function create(persona: Persona, draft: Draft) {
  const check = (await ask(persona, draft)).check!;
  return { check, created: await createEntitlementTableWithSelection(ctxOf(persona), { ...draft, serviceBands: bands, basis: check.basis, today }) };
}

/** Everything a creation can write. */
async function stored(leaveTypeId: string) {
  const [row] = Array.from(
    await owner.db.execute<Record<'tables' | 'rules' | 'members' | 'out' | 'events', number>>(sql`with l as (select distinct lineage_id from entitlement_template where leave_type_id = ${leaveTypeId}::uuid),
        r as (select x.* from entitlement_eligibility_rule x join l on l.lineage_id = x.template_lineage_id)
      select (select count(*)::int from entitlement_template where leave_type_id = ${leaveTypeId}::uuid) as tables,
        (select count(*)::int from r) as rules,
        (select count(*)::int from entitlement_eligibility_member m join r on r.id = m.rule_id) as members,
        (select count(*)::int from entitlement_eligibility_exclusion x join r on r.id = x.rule_id) as out,
        (select count(*)::int from domain_event e where e.tenant_id = ${b.tenantId}::uuid and (e.event_type like 'entitlement-eligibility.%' or e.event_type like 'entitlement-template.%')) as events`),
  );
  return row;
}
const refusal = (work: Promise<unknown>) => work.then(() => 'created', (e: unknown) => (e as { code?: string }).code ?? String((e as Error).message));

/** The first employees of a Job Grade, as it is today. */
const ofGrade = async (gradeId: string, count: number): Promise<string[]> =>
  Array.from(await owner.db.execute<{ id: string }>(sql`select e.id from employment e where e.id = any(${uuidArrayParam(await people('group', today))}) and e.grade_id = ${gradeId}::uuid order by e.id limit ${count}`)).map((r) => r.id);
const flat = (days: number) => [{ fromYears: 0, toYears: null, days }];
const all = () => ({ companyIds: [...fixture.companyIds] });
const everySeventh = () => fixture.activeEmploymentIds.filter((_, i) => i % 7 === 0);
const staff = (): TableSpec => ({ name: 'All staff', bands: flat(20), rules: [{ name: 'All staff', criteria: all() }] });
const executives = (): TableSpec => ({ name: 'Executives', bands: flat(12), rules: [{ name: 'Executives', criteria: { ...all(), gradeIds: [details.executive] } }] });
const finance = (): TableSpec => ({ name: 'Finance', bands: flat(15), rules: [{ name: 'Finance', criteria: { departmentIds: details.finance } }] });
const chosen = (): TableSpec => ({ name: 'Chosen', bands: flat(9), rules: [{ name: 'Chosen', criteria: all(), named: everySeventh() }] });

type Case = {
  tables: () => TableSpec[];
  /** The new table's employees, as the panel sends them and as the twin stores them. */
  group?: () => SelectionSpec['criteria'];
  names?: () => string[] | Promise<string[]>;
  /** 45febbb2: of that group, the employees HR unticked. */
  out?: () => Promise<string[]>;
  /** The panel's changes that make that list; ticked one by one when absent. */
  ops?: SelectionOp[];
  validFrom?: string;
  steps?: Step[];
};
const CASES: Record<string, Case> = {
  'nobody is in another table': { tables: () => [executives()], group: () => ({ ...all(), gradeIds: [details.clerk] }) },
  'the first table of a leave type': { tables: () => [], group: () => ({ ...all(), gradeIds: [details.clerk] }) },
  'all of them follow the new table': { tables: () => [staff()], group: () => ({ ...all(), gradeIds: [details.executive] }), steps: [{ keep: NEW, ops: () => everybody }] },
  'a few follow the new table and the others stay': {
    tables: () => [staff()],
    group: () => ({ ...all(), gradeIds: [details.executive] }),
    steps: [
      { keep: NEW, ops: (rows) => [{ kind: 'add', employmentIds: rows.slice(2, 9).map((r) => r.employmentId) }] },
      { keep: 'All staff', ops: () => everybody },
    ],
  },
  'two other tables, three choices': {
    tables: () => [executives(), finance()],
    group: all,
    steps: [
      { keep: 'Finance', ops: (rows) => [{ kind: 'add', employmentIds: rows.filter((r) => r.tables.length === 3).slice(0, 5).map((r) => r.employmentId) }] },
      { keep: 'Executives', ops: () => [{ kind: 'addFiltered', filter: { search: 'Tan', criteria: {} } }] },
      { keep: NEW, ops: () => everybody },
    ],
  },
  'the other table is a list of names': { tables: () => [chosen()], group: () => ({ ...all(), gradeIds: [details.clerk] }), steps: [{ keep: NEW, ops: () => everybody }] },
  'chosen by name, and some stay where they are': {
    tables: () => [staff(), executives()],
    names: () => fixture.activeEmploymentIds.slice(10, 60),
    steps: [
      { keep: 'All staff', ops: (rows) => [{ kind: 'add', employmentIds: rows.slice(0, 4).map((r) => r.employmentId) }] },
      { keep: NEW, ops: () => everybody },
    ],
  },
  'by name with "Tick all matching", which takes the employees of another table too': {
    tables: () => [executives()],
    names: () => people('group', today),
    ops: everybody,
    steps: [{ keep: 'Executives', ops: () => everybody }],
  },
  'it starts in February': { tables: () => [staff()], group: () => ({ ...all(), gradeIds: [details.executive] }), validFrom: LATER, steps: [{ keep: NEW, ops: () => everybody }] },
  'its first day has passed': { tables: () => [staff()], group: () => ({ ...all(), gradeIds: [details.executive] }), validFrom: EARLIER, steps: [{ keep: NEW, ops: () => everybody }] },
  'some of the group are unticked': { tables: () => [executives()], group: () => ({ ...all(), gradeIds: [details.clerk] }), out: () => ofGrade(details.clerk, 25) },
  'some are unticked, and of the others some stay in another table': {
    tables: () => [staff()],
    group: () => ({ ...all(), gradeIds: [details.executive] }),
    out: () => ofGrade(details.executive, 40),
    steps: [
      { keep: 'All staff', ops: (rows) => [{ kind: 'add', employmentIds: rows.slice(0, 6).map((r) => r.employmentId) }] },
      { keep: NEW, ops: () => everybody },
    ],
  },
  'the default table is no overlap': { tables: () => [executives(), { name: 'Everyone else', bands: flat(5), isDefault: true }], group: () => ({ ...all(), gradeIds: [details.clerk] }) },
};

describe('1472380d A: the table holds the employees HR confirmed, and nobody else changes', () => {
  it.each(Object.keys(CASES))('%s', async (title) => {
    const c = CASES[title];
    const validFrom = c.validFrom ?? today;
    const asOf = validFrom > today ? validFrom : today;
    const names = await c.names?.();
    const out = await c.out?.();
    if (out) expect(out.length, 'non-vacuous').toBeGreaterThan(20);
    const type = await leaveTypeWith(b, `Create ${title}`.slice(0, 60), c.tables());
    // The same leave type with the table in it: whom it would hold, by the resolver alone.
    const twin = await leaveTypeWith(b, `Twin ${title}`.slice(0, 60), [
      ...c.tables(),
      { name: NEW, bands, validFrom, rules: [{ name: NEW, criteria: c.group?.() ?? all(), ...(names ? { named: names } : {}), ...(out ? { takenOut: [{ employmentIds: out }] } : {}), validFrom: asOf }] },
    ]);
    const before = await resolved('group', type, asOf);
    const dayBefore = asOf === today ? YESTERDAY : today;
    const untouched = await resolved('group', type, dayBefore);
    const held = new Map([...(await resolved('group', twin, asOf))].map(([id, r]) => [id, r.matches]));
    const inNew = [...held].filter(([, m]) => m.includes(NEW)).map(([id]) => id);
    const shared = inNew.filter((id) => held.get(id)!.length > 1);
    expect(inNew.length, 'non-vacuous').toBeGreaterThan(10);
    expect(shared.length > 0).toBe((c.steps ?? []).length > 0);
    if (!c.ops && c.group !== all) expect(inNew.length).toBeLessThan(before.size);

    const selection = names ? { mode: 'named', ops: c.ops ?? [{ kind: 'add', employmentIds: names }] } : { mode: 'criteria', criteria: c.group!(), everyone: false, ...(out ? { takeOut: out } : {}) };
    const blank: Draft = { leaveTypeId: type.id, name: NEW, validFrom, selection, settled: [] };
    const start = (await ask('group', blank)).check!;
    expect(start).toMatchObject({ asOf, startsLater: asOf > today, matching: inNew.length, employees: inNew.length - shared.length, losing: 0, refusal: null, settled: [], settledChanged: false });
    expect(start.overlapping.employees).toBe(shared.length);
    expect(new Map(start.overlapping.tables.map((x) => [x.name, x.employees]))).toEqual(
      new Map([...new Set(shared.flatMap((id) => held.get(id)!))].filter((n) => n !== NEW).map((n) => [n, shared.filter((id) => held.get(id)!.includes(n)).length])),
    );
    expect((await listed('group', blank)).map((r) => r.employmentId).sort()).toEqual([...shared].sort());

    const draft = await settle('group', type, blank, c.steps ?? []);
    const was = await stored(type.id);
    const { check, created } = await create('group', draft);
    expect(check.overlapping, 'nothing is left to settle').toEqual({ employees: 0, tables: [] });
    expect(check.settled.map((s) => s.employees)).toEqual(draft.settled.map((s) => s.employees));

    // Everybody, after it: the resolver's answer against HR's choices.
    const after = await resolved('group', type, asOf);
    const now = { new: 0, kept: new Map<string, number>() };
    for (const [id, r] of after) {
      const matches = held.get(id)!;
      if (!matches.includes(NEW)) {
        expect(r, 'not in the new table: nothing changes').toEqual(before.get(id));
      } else if (r.table === NEW) {
        now.new++;
        expect(r).toEqual({ table: NEW, days: [DAYS, DAYS, DAYS], matches: [NEW] });
      } else {
        expect(matches.length, 'only somebody another table has too can stay out of it').toBeGreaterThan(1);
        expect(r.matches, 'in the one table HR chose').toHaveLength(1);
        expect(r.table).toBe(r.matches[0]);
        expect(matches).toContain(r.table);
        now.kept.set(r.table!, (now.kept.get(r.table!) ?? 0) + 1);
      }
    }
    const byKeep = new Map<string, number>();
    draft.settled.forEach((s, i) => byKeep.set(c.steps![i].keep, (byKeep.get(c.steps![i].keep) ?? 0) + s.employees));
    expect(now.new).toBe(check.employees);
    expect(now.new).toBe(inNew.length - shared.length + (byKeep.get(NEW) ?? 0));
    expect(now.kept).toEqual(new Map([...byKeep].filter(([name]) => name !== NEW)));
    expect(await resolved('group', type, dayBefore), 'no earlier day changes').toEqual(untouched);

    // What HR confirmed about the other tables is what the resolver says of them.
    const holds = (of: Map<string, Resolved>, name: string) => [...of.values()].filter((r) => r.matches.includes(name)).length;
    for (const x of check.leaving) {
      expect({ before: x.before, after: x.after }, x.name).toEqual({ before: holds(before, x.name), after: holds(after, x.name) });
      expect(x.before - x.after).toBe(x.employees);
    }
    for (const name of Object.keys(type.tables)) {
      if (!check.leaving.some((x) => x.name === name)) expect(holds(after, name), `${name} is as it was`).toBe(holds(before, name));
    }
    // Somebody promoted keeps the earlier Job Grade's table until a Leave Benefit Date. When no table had that grade they followed today's,
    // and now they follow the new one: nothing to choose, and the review counts them.
    const byEarlierGrade = [...held].filter(([id, m]) => m.length === 1 && m[0] === NEW && before.get(id)!.matches.length > 0);
    expect(check.byEarlierGrade).toBe(byEarlierGrade.length);
    for (const [id] of byEarlierGrade) expect(after.get(id)!.table).toBe(NEW);
    if (title === 'two other tables, three choices' || title === 'nobody is in another table') expect(byEarlierGrade.length, 'non-vacuous').toBeGreaterThan(0);

    // The other readers.
    type.tables[NEW] = created.lineageId;
    expect(created).toEqual({
      lineageId: created.lineageId,
      leaveTypeId: type.id,
      name: NEW,
      validFrom: asOf,
      employees: now.new,
      settled: draft.settled.map((s, i) => ({ table: c.steps![i].keep, employees: s.employees })),
    });
    // The check behind a save goes by the Job Grade of today. So it still names somebody who keeps an earlier Job Grade's table until a
    // Leave Benefit Date, and nobody else.
    const keeping = new Set(
      Array.from(await owner.db.execute<{ id: string }>(sql`select employment_id as id from employment_leave_benefit_date where tenant_id = ${b.tenantId}::uuid and ended_at is null and benefit_on > ${asOf}::date`)).map((r) => r.id),
    );
    const report = await withTenant(ctxOf('group'), (tx) => checkEntitlementTableOverlapTx(tx, { leaveTypeIds: [type.id], asOf, ofTable: created.lineageId, limit: 2000 }));
    expect(report.conflicts).toHaveLength(report.conflictCount);
    expect(report.conflicts.filter((x) => !keeping.has(x.employmentId)), 'the check behind a save finds it in nobody else\'s way').toEqual([]);
    if (title === 'all of them follow the new table') expect(report.conflictCount, 'non-vacuous').toBeGreaterThan(0);
    if (asOf === today) {
      const summary = await entitlementCoverageSummary(ctxOf('group'), { leaveTypeId: type.id, asOf: today });
      expect(summary.perTable.find((x) => x.lineageId === created.lineageId)?.employees).toBe(now.new);
      const list = await listEntitlementTableEmployees(ctxOf('group'), { templateLineageId: created.lineageId, today });
      // The list goes by the Job Grade of today, so it can also name somebody who keeps an earlier Job Grade's table for now.
      const elsewhere = new Set([...after].filter(([id, r]) => held.get(id)!.includes(NEW) && r.table !== NEW).map(([id]) => id));
      expect(list.rows.filter((r) => elsewhere.has(r.employmentId)), 'nobody who follows another table').toEqual([]);
      expect(list.rows.length).toBeGreaterThan(0);
    }

    // What was written: one table, one selection with its first day, a name for each employee who follows it, and nothing else.
    const is = await stored(type.id);
    expect(is.tables - was.tables).toBe(1);
    expect(is.rules - was.rules).toBe(1);
    expect(is.members - was.members).toBe(names ? now.new : 0);
    if (out) {
      for (const id of out) expect(after.get(id)?.matches ?? [], 'whoever HR unticked is not in the new table').not.toContain(NEW);
      const [event] = Array.from(await owner.db.execute<{ ids: string[] }>(sql`select payload -> 'takenOutEmploymentIds' as ids from domain_event
        where event_type = 'entitlement-eligibility.selection-saved' and payload ->> 'templateLineageId' = ${created.lineageId}`));
      expect(event.ids).toEqual([...out].sort());
    }
    const [rule] = Array.from(
      await owner.db.execute<{ mode: string; valid_from: string; valid_to: string | null; name: string }>(
        sql`select selection_mode::text as mode, valid_from::text, valid_to::text, name from entitlement_eligibility_rule where template_lineage_id = ${created.lineageId}::uuid`,
      ),
    );
    expect(rule).toEqual({ mode: names ? 'named' : 'criteria', valid_from: asOf, valid_to: null, name: NEW });
    const [version] = Array.from(await owner.db.execute<{ valid_from: string }>(sql`select valid_from::text from entitlement_template where lineage_id = ${created.lineageId}::uuid`));
    expect(version.valid_from, 'the table keeps the day HR typed').toBe(validFrom);
  }, 600_000);

  it('the history names who moved, out of which table and into which', async () => {
    const type = await leaveTypeWith(b, 'Create history', [staff(), executives()]);
    const blank: Draft = { leaveTypeId: type.id, name: NEW, validFrom: today, selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: fixture.activeEmploymentIds.slice(0, 12) }] }, settled: [] };
    const draft = await settle('group', type, blank, [{ keep: NEW, ops: () => everybody }]);
    const { created } = await create('group', draft);
    const events = Array.from(
      await owner.db.execute<{ event_type: string; payload: Record<string, unknown> }>(sql`select event_type, payload from domain_event where tenant_id = ${b.tenantId}::uuid
        and (payload ->> 'templateLineageId' = ${created.lineageId} or payload::text like ${`%${created.lineageId}%`})`),
    );
    expect(events.filter((e) => e.event_type === 'entitlement-eligibility.selection-saved')).toHaveLength(1);
    const moved = events.filter((e) => e.event_type === 'entitlement-eligibility.employees-moved');
    expect(moved.length).toBeGreaterThan(0);
    for (const e of moved) expect(JSON.stringify(e.payload)).toContain(created.lineageId);
    expect(new Set(moved.flatMap((e) => (e.payload.employmentIds as string[]) ?? [])).size).toBe(12);
  }, 600_000);
});

describe('1472380d B: refused, with nothing written', () => {
  const group = () => ({ mode: 'criteria', criteria: { ...all(), gradeIds: [details.executive] }, everyone: false });
  const attempt = (persona: Persona, draft: Draft, over: Record<string, unknown> = {}) =>
    ask(persona, draft).then(({ check }) => refusal(createEntitlementTableWithSelection(ctxOf(persona), { ...draft, serviceBands: bands, basis: check!.basis, today, ...over })));

  it('an overlap HR has not settled, figures that are out of date, and a choice made for another overlap', async () => {
    const type = await leaveTypeWith(b, 'Create refused', [staff()]);
    const blank: Draft = { leaveTypeId: type.id, name: NEW, validFrom: today, selection: group(), settled: [] };
    const settled = await settle('group', type, blank, [{ keep: NEW, ops: () => everybody }]);
    const { check } = await ask('group', settled);
    const was = await stored(type.id);
    expect(await attempt('group', blank)).toBe('unsettled');
    expect(await attempt('group', settled, { basis: '' })).toBe('stale');
    expect(await attempt('group', settled, { basis: check!.basis.replace(/^./, (x) => (x === 'a' ? 'b' : 'a')) })).toBe('stale');
    const miscounted = { ...settled, settled: settled.settled.map((s) => ({ ...s, employees: s.employees - 1 })) };
    expect((await ask('group', miscounted)).check!.settledChanged).toBe(true);
    expect(await attempt('group', miscounted)).toBe('stale');
    // Somebody else changes the other table between the review and the creation.
    await owner.client`update entitlement_eligibility_rule set criteria = ${JSON.stringify({ companyIds: fixture.companyIds.slice(0, 5) })}::jsonb where template_lineage_id = ${type.tables['All staff']}::uuid`;
    expect(await attempt('group', settled, { basis: check!.basis })).toBe('stale');
    expect(await stored(type.id)).toEqual(was);
  }, 600_000);

  it('one more employee matches than HR confirmed, though nobody is in two tables', async () => {
    const type = await leaveTypeWith(b, 'Create with one more', []);
    const draft: Draft = { leaveTypeId: type.id, name: NEW, validFrom: today, selection: group(), settled: [] };
    const { check } = await ask('group', draft);
    expect(check!.employees).toBeGreaterThan(20);
    const was = await stored(type.id);
    const [joins] = Array.from(await owner.db.execute<{ id: string }>(sql`select e.id from employment e where e.id = any(${uuidArrayParam(fixture.activeEmploymentIds)}) and e.grade_id = ${details.clerk}::uuid
      and not exists (select 1 from employment_leave_benefit_date d where d.employment_id = e.id) order by e.id limit 1`));
    await owner.client`update employment set grade_id = ${details.executive}::uuid where id = ${joins.id}::uuid`;
    try {
      expect((await ask('group', draft)).check!.employees).toBe(check!.employees + 1);
      expect(await attempt('group', draft, { basis: check!.basis })).toBe('stale');
      expect(await stored(type.id)).toEqual(was);
    } finally {
      await owner.client`update employment set grade_id = ${details.clerk}::uuid where id = ${joins.id}::uuid`;
    }
    expect(await attempt('group', draft, { basis: check!.basis }), 'and with the employees HR saw it is created').toBe('created');
  }, 600_000);

  it('a selection nobody matches, a table all of whose employees follow another one, and a list of names left empty', async () => {
    const type = await leaveTypeWith(b, 'Create emptied', [staff(), chosen()]);
    const was = await stored(type.id);
    const base = { leaveTypeId: type.id, name: NEW, validFrom: today, settled: [] };
    expect(await attempt('group', { ...base, selection: { mode: 'named', ops: [] } })).toBe('nobody');
    const blank: Draft = { ...base, selection: group() };
    const other = await settle('group', type, blank, [{ keep: 'All staff', ops: () => everybody }]);
    expect((await ask('group', other)).check).toMatchObject({ refusal: 'emptied', refusedTables: [], employees: 0 });
    expect(await attempt('group', other)).toBe('emptied');

    const names: Draft = { ...base, selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: everySeventh() }] } };
    const ops = everybody;
    const { page } = await ask('group', names, { keepLineageId: NEW_TABLE_ID, ops });
    expect(page.overview!.move!.refusal).toEqual({ code: 'table_emptied', tables: ['Chosen'] });
    const forced = { ...names, settled: [{ keepLineageId: NEW_TABLE_ID, ops, employees: page.overview!.move!.employees }] };
    expect((await ask('group', forced)).check).toMatchObject({ refusal: 'emptied', refusedTables: ['Chosen'] });
    expect(await attempt('group', forced)).toBe('emptied');
    expect(await stored(type.id)).toEqual(was);
  }, 600_000);

  it('a table without a name, without tiers, with a faulty tier or a faulty carry forward; and a post that is no draft', async () => {
    const type = await leaveTypeWith(b, 'Create faulty', []);
    const was = await stored(type.id);
    const draft: Draft = { leaveTypeId: type.id, name: NEW, validFrom: today, selection: group(), settled: [] };
    expect(await attempt('group', { ...draft, name: '  ' })).toMatch(/name/i);
    expect(await attempt('group', draft, { serviceBands: [] })).not.toBe('created');
    expect(await attempt('group', draft, { serviceBands: [{ fromYears: 0, toYears: 2, days: 8 }, { fromYears: 1, toYears: null, days: 12 }] })).not.toBe('created');
    expect(await attempt('group', draft, { carry: { method: 'percent', days: null, percent: 0, expiryMode: 'date', expiryMonths: null, expiryMonth: null, expiryDay: null } })).toMatch(/percentage/i);
    const post = (over: Partial<Record<keyof Draft, unknown>>) => refusal(checkNewEntitlementTable(ctxOf('group'), { ...draft, ...over, today } as never));
    expect(await post({ leaveTypeId: 'x' })).toBe('invalid');
    expect(await post({ validFrom: '2026-02-30' })).toBe('invalid');
    expect(await post({ selection: { mode: 'both' } })).toBe('invalid');
    expect(await post({ selection: { mode: 'criteria', criteria: {}, everyone: false } })).toBe('empty_criteria');
    expect(await post({ settled: 'all' })).toBe('invalid');
    expect(await post({ settled: [{ keepLineageId: 'x', ops: [], employees: 1 }] })).toBe('invalid');
    expect(await post({ settled: Array.from({ length: SETTLED_MAX + 1 }, () => ({ keepLineageId: NEW_TABLE_ID, ops: [], employees: 0 })) })).toBe('too_many_changes');
    expect(await stored(type.id)).toEqual(was);
  }, 600_000);

  // 10581fd1 — the leave type can be saved while the draft of a table is open, by the same administrator or by another one.
  it('the leave type\'s Carry Forward as the page showed it, which it is not any more; settings of the table\'s own are HR\'s', async () => {
    const type = await leaveTypeWith(b, 'Create on old carry', []);
    const saved = (max: number) => owner.client`update leave_type set carry_forward_enabled = true, carry_forward_max = ${max}, carry_forward_percent = null,
      carry_forward_expiry_mode = 'months', carry_forward_expiry_months = 3, carry_forward_expiry_month = null, carry_forward_expiry_day = null where id = ${type.id}::uuid`;
    await saved(5);
    const draft: Draft = { leaveTypeId: type.id, name: NEW, validFrom: today, selection: null, settled: [] };
    const shown = (await ask('group', draft)).check!;
    expect(shown.typeCarry).toMatchObject({ method: 'fixed', days: 5, expiryMode: 'months', expiryMonths: 3 });
    await saved(8);
    const was = await stored(type.id);
    expect(await attempt('group', draft, { carry: shown.typeCarry, sameCarry: true })).toBe('carry_changed');
    expect(await stored(type.id)).toEqual(was);
    // What the page shows after that is the new one, and it is what the table gets.
    const now = (await ask('group', draft)).check!;
    expect(now.typeCarry).toMatchObject({ method: 'fixed', days: 8 });
    expect(await attempt('group', draft, { carry: now.typeCarry, sameCarry: true })).toBe('created');
    // The same figures typed by HR for this table are the table's own.
    expect(await attempt('group', { ...draft, name: 'Own settings' }, { carry: shown.typeCarry })).toBe('created');
    const rows = await owner.client`select name, carry_method, carry_days::float8 as days, carry_expiry_months as months from entitlement_template where leave_type_id = ${type.id}::uuid order by name`;
    expect([...rows]).toEqual([{ name: NEW, carry_method: 'fixed', days: 8, months: 3 }, { name: 'Own settings', carry_method: 'fixed', days: 5, months: 3 }]);
  }, 600_000);

  it('of two administrators who create at once, one is told that it changed', async () => {
    const type = await leaveTypeWith(b, 'Create at once', [staff()]);
    const blank: Draft = { leaveTypeId: type.id, name: NEW, validFrom: today, selection: group(), settled: [] };
    const draft = await settle('group', type, blank, [{ keep: NEW, ops: () => everybody }]);
    const { check } = await ask('group', draft);
    const both = await Promise.all((['group', 'multi'] as const).map((p) => refusal(createEntitlementTableWithSelection(ctxOf(p), { ...draft, serviceBands: bands, basis: check!.basis, today }))));
    expect(both.sort()).toEqual(['created', 'stale']);
    expect(await stored(type.id)).toMatchObject({ tables: 2, rules: 2 });
  }, 600_000);

  it('anybody who is not an HR administrator', async () => {
    const type = await leaveTypeWith(b, 'Create without the role', []);
    const draft: Draft = { leaveTypeId: type.id, name: NEW, validFrom: today, selection: group(), settled: [] };
    for (const roles of [['employee'], ['manager'], []]) {
      const ctx = { ...ctxOf('group'), roles, grants: [] } as SessionContext;
      expect(await refusal(checkNewEntitlementTable(ctx, { ...draft, today }))).toBe('out_of_scope');
      expect(await refusal(createEntitlementTableWithSelection(ctx, { ...draft, serviceBands: bands, basis: '', today }))).toBe('out_of_scope');
    }
    expect((await stored(type.id)).tables).toBe(0);
  }, 600_000);
});

describe('1472380d C: a table without employees', () => {
  it('is stored as the older creation stores it, and nobody is chosen for it', async () => {
    const type = await leaveTypeWith(b, 'Create without employees', []);
    const old = await leaveTypeWith(b, 'Create the older way', []);
    const carry = { method: 'fixed' as const, days: 5, percent: null, expiryMode: 'months' as const, expiryMonths: 3, expiryMonth: null, expiryDay: null };
    const draft: Draft = { leaveTypeId: type.id, name: NEW, validFrom: EARLIER, selection: null, settled: [] };
    const { check } = await ask('group', draft);
    expect(check).toMatchObject({ matching: 0, employees: 0, losing: 0, refusal: null, leaving: [] });
    const created = await createEntitlementTableWithSelection(ctxOf('group'), { ...draft, serviceBands: bands, carry, basis: check!.basis, today });
    expect(created).toMatchObject({ employees: null, settled: [] });
    await createEntitlementTemplate(ctxOf('group'), { leaveTypeId: old.id, name: NEW, serviceBands: bands, validFrom: EARLIER, carry });
    const row = async (id: string) => {
      const [x] = Array.from(await owner.db.execute<{ row: Record<string, unknown> }>(sql`select to_jsonb(t) - 'id' - 'lineage_id' - 'leave_type_id' - 'created_at' - 'updated_at' as row from entitlement_template t where leave_type_id = ${id}::uuid`));
      return x.row;
    };
    expect(await row(type.id)).toEqual(await row(old.id));
    expect(await stored(type.id)).toMatchObject({ tables: 1, rules: 0, members: 0, out: 0 });
    // The leave type's one table reaches everybody, as it always did.
    expect(new Set([...(await resolved('group', type, today)).values()].map((r) => r.table))).toEqual(new Set([NEW]));
  }, 600_000);

  it('counts who loses the leave type\'s only table, and they do lose it', async () => {
    const type = await leaveTypeWith(b, 'Create a second', [{ name: 'The only one', bands: flat(14) }]);
    const everyone = (await people('group', today)).length;
    const none: Draft = { leaveTypeId: type.id, name: NEW, validFrom: today, selection: null, settled: [] };
    expect((await ask('group', none)).check!.losing).toBe(everyone);
    const some: Draft = { ...none, selection: { mode: 'criteria', criteria: { ...all(), gradeIds: [details.executive] }, everyone: false } };
    const { check } = await create('group', some);
    expect(check.losing).toBe(everyone - check.employees);
    expect(check.losing).toBeGreaterThan(0);
    const after = [...(await resolved('group', type, today)).values()];
    expect(after.filter((r) => r.table === null)).toHaveLength(check.losing);
    expect(after.filter((r) => r.table === NEW)).toHaveLength(check.employees);
  }, 600_000);
});

describe("1472380d D: one company's administrator", () => {
  it('creates a table for their own company, and is refused a table without a company or one other companies are in', async () => {
    const own = { companyIds: [fixture.singleCompanyId] };
    const type = await leaveTypeWith(b, 'Create in one company', [staff(), { name: 'Own staff', bands: flat(17), rules: [{ name: 'Own staff', criteria: own }] }]);
    const mine: NewTableCheck['refusal'][] = [];
    const start = (criteria: Record<string, unknown>, everyone = false): Draft => ({ leaveTypeId: type.id, name: NEW, validFrom: today, selection: { mode: 'criteria', criteria, everyone }, settled: [] });
    mine.push((await ask('single', start({ gradeIds: [details.executive] }))).check!.refusal);
    mine.push((await ask('single', start({ ...all(), gradeIds: [details.executive] }))).check!.refusal);
    expect(mine).toEqual(['company_needed', 'out_of_scope']);

    // All staff has other companies too, so taking employees out of it is not theirs to do.
    const blank = start({ ...own, gradeIds: [details.executive] });
    const rows = await listed('single', blank);
    expect(rows.length).toBeGreaterThan(0);
    const { page } = await ask('single', blank, { keepLineageId: NEW_TABLE_ID, ops: everybody });
    expect(page.overview!.move!.refusal).toMatchObject({ code: 'out_of_scope', tables: ['All staff'] });
    const forced = { ...blank, settled: [{ keepLineageId: NEW_TABLE_ID, ops: everybody, employees: page.overview!.move!.employees }] };
    const { check } = await ask('single', forced);
    expect(check).toMatchObject({ refusal: 'out_of_scope', refusedTables: ['All staff'] });
    expect(await refusal(createEntitlementTableWithSelection(ctxOf('single'), { ...forced, serviceBands: bands, basis: check!.basis, today }))).toBe('out_of_scope');

    // A leave type whose tables are their own company's.
    const local = await leaveTypeWith(b, 'Create in their company', [{ name: 'Own staff', bands: flat(17), rules: [{ name: 'Own staff', criteria: own }] }]);
    const before = await resolved('group', local, today);
    const draft = await settle('single', local, { ...blank, leaveTypeId: local.id }, [{ keep: NEW, ops: () => everybody }]);
    const made = await create('single', draft);
    const after = await resolved('group', local, today);
    const changed = [...after].filter(([id, r]) => r.table !== before.get(id)!.table);
    expect(changed).toHaveLength(made.check.employees);
    const own_ = new Set(await people('single', today));
    for (const [id, r] of changed) {
      expect(own_.has(id)).toBe(true);
      expect(r.table).toBe(NEW);
    }
  }, 600_000);
});
