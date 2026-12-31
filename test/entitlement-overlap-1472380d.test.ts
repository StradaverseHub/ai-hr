/**
 * Board 1472380d — FOLLOW THIS TABLE (core/entitlement-overlap.ts), on the fictional group of 71 companies and 1,000 employments,
 * for a group administrator, an administrator granted every company one by one, and the administrator of one company. The judge is
 * `buildTemplateEntitlementResolver`, the reader Generate Entitlement and every balance use:
 *  A. for each kind of overlap, every employee before and after: the ones HR ticked receive the chosen table and match no other,
 *     nobody else's table, days or matches change, and no day before the move does either; no selection is changed, and the
 *     coverage figures, the overlap check, View list, the panel and Generate Entitlement leave out the same employees;
 *  B. what is refused with nothing written: another overlap than the one shown, nobody ticked, an empty list of names, a table of
 *     companies the administrator does not manage, anybody who is not an HR administrator, and the second of two at once;
 *  C. an employee taken out stays out whatever changes, through every save, until HR puts them back;
 *  D. an administrator of one company sees and moves employees of their own company only.
 * Employees with a Leave Benefit Date to come keep their earlier Job Grade's table throughout. Every name is invented.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrgCriteria } from '../core/org-criteria';
import { buildTemplateEntitlementResolver, explainEntitlementEligibilityFor, updateEntitlementTemplate } from '../core/entitlement-template';
import { checkEntitlementTableOverlap } from '../core/entitlement-selection';
import { previewLeaveGeneration } from '../core/leave-generation';
import { withTenant, type SessionContext } from '../db/client';
import type { EntitlementOverlapPage, OverlapRow } from '../lib/entitlement-overlap';
import {
  EntitlementOverlapError,
  OverlappingEntitlementSelectionError,
  entitlementCoverageSummary,
  entitlementOverlapsAhead,
  entitlementOverlapsToday,
  listEntitlementTableEmployees,
  resolveEntitlementOverlap,
  saveEntitlementTableSelection,
  searchEntitlementOverlap,
  searchEntitlementSelection,
  takenOutOfSelections,
  type SelectionInput,
  type SelectionOp,
} from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { COVERAGE_DAY, addCoverageDetails, leaveTypeWith, type CoverageDetails, type CoverageType, type TableSpec } from './helpers/entitlement-coverage-fixture';

const today = COVERAGE_DAY;
const YESTERDAY = '2026-11-30';
const LATER = '2027-02-01';
/** Until then an employee with a new Job Grade keeps the earlier one's table. */
const BENEFIT_ON = '2027-06-01';
const PERSONAS = ['group', 'multi', 'single'] as const;
type Persona = (typeof PERSONAS)[number];

let b: Base;
let fixture: ScaleFixture;
let details: CoverageDetails;
const ctxOf = (persona: Persona): SessionContext => ({ ...fixture.personas[persona] });

type Person = { id: string; company_id: string; grade_id: string | null };
/** Employed on `asOf` in the companies this persona manages, by the owner's reading, in the order the lists show. */
async function people(persona: Persona, asOf: string): Promise<Person[]> {
  const rows = await owner.db.execute<Person>(sql`select e.id, e.company_id, e.grade_id from employment e join person p on p.id = e.person_id
    where e.tenant_id = ${b.tenantId}::uuid and e.hired_on <= ${asOf}::date and (e.terminated_on is null or e.terminated_on >= ${asOf}::date)
    order by p.full_name, e.id`);
  return Array.from(rows).filter((e) => persona !== 'single' || e.company_id === fixture.singleCompanyId);
}

/** What the resolver says of an employee: the table, its days, and the selections that match, the winner first. */
type Resolved = { table: string | null; days: unknown; matches: string[] };
async function resolved(persona: Persona, type: CoverageType, asOf: string): Promise<Map<string, Resolved>> {
  const ids = (await people(persona, asOf)).map((e) => e.id);
  const resolver = await withTenant(ctxOf(persona), (tx) => buildTemplateEntitlementResolver(tx, { employmentIds: ids, leaveTypeIds: [type.id], asOf }));
  return new Map(
    ids.map((id) => {
      const winner = resolver.winnerFor(id, type.id);
      return [
        id,
        {
          table: winner?.templateName ?? null,
          days: [0, 3, 7].map((years) => resolver.bandFor(id, type.id, years)?.days ?? null),
          matches: winner?.ruleName ? [winner.ruleName, ...winner.alsoMatched.map((m) => m.ruleName)] : [],
        },
      ];
    }),
  );
}

/** Every page of the panel, and the first page's figures. */
async function panel(ctx: SessionContext, p: { leaveTypeId: string; asOf?: string; keepLineageId?: string; ops?: SelectionOp[]; search?: string }) {
  const rows: OverlapRow[] = [];
  let first: EntitlementOverlapPage | null = null;
  for (let after: { name: string; id: string } | null = null; ; ) {
    const page: EntitlementOverlapPage = await searchEntitlementOverlap(ctx, { ...p, after, today });
    expect(page.overview === null, 'only the first page carries the figures').toBe(first !== null);
    first ??= page;
    rows.push(...page.rows);
    if (!page.more) break;
    const last = page.rows.at(-1)!;
    after = { name: last.name, id: last.employmentId };
    expect(rows.length).toBeLessThan(2000);
  }
  expect(rows, 'the count over the list is its length').toHaveLength(first.overview!.matching);
  return { rows, asOf: first.asOf, startsLater: first.startsLater, overview: first.overview! };
}
const ids = (rows: readonly { employmentId: string }[]) => rows.map((r) => r.employmentId);
const everybody: SelectionOp[] = [{ kind: 'addFiltered', filter: { search: '', criteria: {} } }];

/** Everything a move can write, and what it must not. */
async function stored(type: CoverageType) {
  const lineages = sql.join(Object.values(type.tables).map((l) => sql`${l}::uuid`), sql`, `);
  const [row] = Array.from(
    await owner.db.execute<{ rules: string; members: string; out: number; events: number }>(sql`select
      (select coalesce(jsonb_agg(to_jsonb(r) order by r.id), '[]')::text from entitlement_eligibility_rule r where r.template_lineage_id in (${lineages})) as rules,
      (select coalesce(jsonb_agg(m.rule_id::text || m.employment_id order by m.rule_id, m.employment_id), '[]')::text from entitlement_eligibility_member m
         join entitlement_eligibility_rule r on r.id = m.rule_id where r.template_lineage_id in (${lineages})) as members,
      (select count(*)::int from entitlement_eligibility_exclusion x join entitlement_eligibility_rule r on r.id = x.rule_id where r.template_lineage_id in (${lineages})) as out,
      (select count(*)::int from domain_event e where e.tenant_id = ${b.tenantId}::uuid and e.event_type = 'entitlement-eligibility.employees-moved') as events`),
  );
  return row;
}
const refusal = (work: Promise<unknown>) => work.then(() => 'saved', (e: unknown) => (e as { code?: string }).code ?? String(e));

async function follow(persona: Persona, type: CoverageType, keep: string, ops: SelectionOp[], asOf = today) {
  const ctx = ctxOf(persona);
  const ask = { leaveTypeId: type.id, asOf, keepLineageId: type.tables[keep], ops };
  const { overview } = await panel(ctx, ask);
  return resolveEntitlementOverlap(ctx, { ...ask, basis: overview.basis, today });
}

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
      select tenant_id, id, grade_id, case when grade_id = ${details.executive}::uuid then ${details.clerk}::uuid else ${details.executive}::uuid end, '2026-07-01'::date, ${BENEFIT_ON}::date
      from (select e.*, (row_number() over (order by e.id)) % 10 as n from employment e where e.tenant_id = ${b.tenantId}::uuid and e.grade_id is not null) x where n < 3`;
  });
  await owner.client.unsafe('analyze public.employment_leave_benefit_date');
}, 600_000);
afterAll(closeAll);

const all = () => ({ companyIds: [...fixture.companyIds] });
const everySeventh = () => fixture.activeEmploymentIds.filter((_, i) => i % 7 === 0);
const flat = (days: number) => [{ fromYears: 0, toYears: null, days }];
const staff = (): TableSpec => ({ name: 'All staff', bands: flat(20), rules: [{ name: 'All staff', criteria: all() }] });
/** Two conditions, so it wins over the wide table while nobody has chosen. */
const executives = (): TableSpec => ({ name: 'Executives', bands: flat(12), rules: [{ name: 'Executives', criteria: { ...all(), gradeIds: [details.executive] } }] });

type Case = {
  tables: () => TableSpec[];
  keep: string;
  /** From the employees listed: which ones HR ticks. */
  ops: (listed: readonly OverlapRow[]) => SelectionOp[];
  asOf?: string;
  /** The tables the ticked employees leave. */
  from: string[];
};
const CASES: Record<string, Case> = {
  'one group inside another, all of them': { tables: () => [executives(), staff()], keep: 'Executives', ops: () => everybody, from: ['All staff'] },
  'the wider group is followed': { tables: () => [executives(), staff()], keep: 'All staff', ops: () => everybody, from: ['Executives'] },
  'chosen by name, they follow the group': {
    tables: () => [{ name: 'Chosen', bands: flat(9), rules: [{ name: 'Chosen', criteria: all(), named: everySeventh() }] }, executives()],
    keep: 'Executives',
    ops: () => everybody,
    from: ['Chosen'],
  },
  'a group, they follow the list of names': {
    tables: () => [{ name: 'Chosen', bands: flat(9), rules: [{ name: 'Chosen', criteria: all(), named: everySeventh() }] }, staff()],
    keep: 'Chosen',
    ops: () => everybody,
    from: ['All staff'],
  },
  'three tables at once': {
    tables: () => [executives(), staff(), { name: 'Finance', bands: flat(15), rules: [{ name: 'Finance', criteria: { departmentIds: details.finance } }] }],
    keep: 'Finance',
    ops: () => everybody,
    from: ['All staff', 'Executives'],
  },
  'a few of them, one by one': { tables: () => [executives(), staff()], keep: 'Executives', ops: (rows) => [{ kind: 'add', employmentIds: ids(rows.slice(3, 9)) }], from: ['All staff'] },
  'everyone a search finds but one': {
    tables: () => [executives(), staff()],
    keep: 'Executives',
    ops: (rows) => [{ kind: 'addFiltered', filter: { search: 'Tan', criteria: {} } }, { kind: 'remove', employmentIds: [rows.find((r) => r.name.includes('Tan'))!.employmentId] }],
    from: ['All staff'],
  },
  'a table that starts in February': {
    tables: () => [staff(), { ...executives(), validFrom: LATER, rules: [{ name: 'Executives', criteria: { gradeIds: [details.executive] }, validFrom: LATER }] }],
    keep: 'Executives',
    ops: () => everybody,
    asOf: LATER,
    from: ['All staff'],
  },
  'a table changed again in February, settled today': {
    tables: () => [
      executives(),
      {
        ...staff(),
        rules: [
          { name: 'All staff', criteria: all(), validTo: LATER },
          { name: 'All staff', criteria: {}, validFrom: LATER },
        ],
      },
    ],
    keep: 'Executives',
    ops: () => everybody,
    from: ['All staff'],
  },
  'the default table has a narrower selection of its own, which would still win': {
    tables: () => [
      executives(),
      staff(),
      { name: 'Everyone else', bands: flat(5), isDefault: true, rules: [{ name: 'Everyone else', criteria: { gradeIds: [details.executive], departmentIds: details.finance } }] },
    ],
    keep: 'All staff',
    ops: () => everybody,
    from: ['Executives', 'Everyone else'],
  },
  'an older table with two selections': {
    tables: () => [executives(), { name: 'Two of them', bands: flat(9), rules: [{ name: 'Finance', criteria: { departmentIds: details.finance } }, { name: 'Office', criteria: { orgBranch: ['Head Office'] } }] }],
    keep: 'Executives',
    ops: () => everybody,
    from: ['Two of them'],
  },
};

describe('1472380d A: the ones HR ticked, and nobody else', () => {
  it.each(Object.keys(CASES))('%s', async (name) => {
    const c = CASES[name];
    const asOf = c.asOf ?? today;
    const type = await leaveTypeWith(b, `Follow ${name}`.slice(0, 60), c.tables());
    const ruleOf = new Map(c.tables().flatMap((t) => (t.rules ?? []).map((r) => [r.name, t] as const)));
    /** The tables whose selections match, without the default one: by the resolver alone. */
    const heldBy = (r: Resolved) => [...new Set(r.matches.map((m) => ruleOf.get(m)!).filter((t) => !t.isDefault).map((t) => t.name))];
    const before = await resolved('group', type, asOf);
    const dayBefore = asOf === today ? YESTERDAY : today;
    const untouched = await resolved('group', type, dayBefore);
    const was = await stored(type);
    const expected = [...before].filter(([, r]) => heldBy(r).length > 1).map(([id]) => id);
    expect(expected.length, 'the case has an overlap').toBeGreaterThan(20);

    // The panel lists them, by name, each with the tables that hold them; the label counts them.
    const { rows, overview, startsLater } = await panel(ctxOf('group'), { leaveTypeId: type.id, asOf });
    expect(ids(rows).sort()).toEqual([...expected].sort());
    expect(rows.every((r) => !r.selected)).toBe(true);
    expect(startsLater).toBe(asOf > today);
    for (const r of rows) expect(r.tables.map((t) => t.name).sort(), r.name).toEqual(heldBy(before.get(r.employmentId)!).sort());
    expect(overview.employees).toBe(expected.length);
    for (const t of overview.tables) {
      const own = [...before.values()].filter((r) => r.matches.some((m) => ruleOf.get(m)!.name === t.name));
      expect({ employees: t.employees, overlapping: t.overlapping }, t.name).toEqual({ employees: own.length, overlapping: own.filter((r) => heldBy(r).length > 1).length });
    }
    const labels =
      asOf === today
        ? (await entitlementCoverageSummary(ctxOf('group'), { leaveTypeId: type.id, asOf })).perTable.map((t) => [t.lineageId, t.overlapping] as const)
        : (await entitlementOverlapsAhead(ctxOf('group'), { leaveTypeId: type.id, today })).find((d) => d.asOf === asOf)!.perTable.map((t) => [t.lineageId, t.overlapping] as const);
    expect(new Map(labels.filter(([, n]) => n > 0))).toEqual(new Map(overview.tables.map((t) => [t.lineageId, t.overlapping])));

    // Ticked: the figures of the confirmation.
    const ops = c.ops(rows);
    const chosen = await panel(ctxOf('group'), { leaveTypeId: type.id, asOf, keepLineageId: type.tables[c.keep], ops });
    const moved = new Set(ids(chosen.rows.filter((r) => r.selected)));
    expect(moved.size).toBeGreaterThan(2);
    expect(chosen.overview).toMatchObject({ selected: moved.size, matchingSelected: moved.size, basis: overview.basis });
    const move = chosen.overview.move!;
    expect(move.refusal).toBeNull();
    expect(move.from.map((f) => f.name).sort()).toEqual([...c.from].sort());

    const saved = await resolveEntitlementOverlap(ctxOf('group'), { leaveTypeId: type.id, asOf, keepLineageId: type.tables[c.keep], ops, basis: chosen.overview.basis, today });
    expect(saved).toMatchObject({ employees: moved.size, validFrom: asOf, keep: { name: c.keep } });
    expect(saved.assignments).toBe(move.from.reduce((n, f) => n + f.leaving, 0));

    const after = await resolved('group', type, asOf);
    for (const [id, then] of after) {
      if (!moved.has(id)) {
        expect(then, 'nobody else changes').toEqual(before.get(id));
        continue;
      }
      expect(then.table, 'they follow the table').toBe(c.keep);
      expect(heldBy(then), 'and are in no other').toEqual([c.keep]);
    }
    expect(await resolved('group', type, dayBefore), 'the days before the move are as they were').toEqual(untouched);
    if (asOf === today) {
      for (const [id, then] of await resolved('group', type, LATER)) if (moved.has(id)) expect(then.table, 'and in February they still do').toBe(c.keep);
    }

    // No selection changed: only who is taken out of it, and one line in the audit history for each table left.
    const now = await stored(type);
    expect({ rules: now.rules, members: now.members }).toEqual({ rules: was.rules, members: was.members });
    expect(now.out).toBeGreaterThanOrEqual(saved.assignments);
    expect(now.events - was.events).toBe(c.from.length);
    const events = Array.from(
      await owner.db.execute<{ payload: { fromTemplateLineageId: string; toTemplateLineageId: string; employmentIds: string[]; validFrom: string }; actor: string | null }>(sql`
        select payload, actor_id::text as actor from domain_event where tenant_id = ${b.tenantId}::uuid and event_type = 'entitlement-eligibility.employees-moved' and payload->>'leaveTypeId' = ${type.id}`),
    );
    for (const f of move.from) {
      const event = events.find((e) => e.payload.fromTemplateLineageId === f.lineageId)!;
      expect(event.payload).toMatchObject({ toTemplateLineageId: type.tables[c.keep], validFrom: asOf });
      expect(event.payload.employmentIds).toHaveLength(f.leaving);
      expect(event.payload.employmentIds.every((id) => moved.has(id))).toBe(true);
    }

    // Every other reader leaves out the same employees.
    const rest = expected.filter((id) => !moved.has(id));
    const left = await panel(ctxOf('group'), { leaveTypeId: type.id, asOf });
    expect(ids(left.rows).sort()).toEqual([...rest].sort());
    if (asOf !== today) return;
    const summary = await entitlementCoverageSummary(ctxOf('group'), { leaveTypeId: type.id, asOf });
    expect(summary.severalTables).toBe(rest.length);
    expect(summary.perTable.length).toBeGreaterThan(1);
    for (const [name, lineageId] of Object.entries(type.tables)) {
      const figure = summary.perTable.find((t) => t.lineageId === lineageId);
      if (figure) expect(figure.employees, name).toBe([...after.values()].filter((r) => r.table === name).length);
    }
    /** Executives of today who keep the clerks' table for now. */
    const keepingClerk = new Set(
      Array.from(
        await owner.db.execute<{ id: string }>(sql`select employment_id as id from employment_leave_benefit_date where tenant_id = ${b.tenantId}::uuid and ended_at is null
          and grade_id = ${details.executive}::uuid and kept_grade_id = ${details.clerk}::uuid and benefit_on > ${today}::date`),
      ).map((r) => r.id),
    );
    for (const f of move.from) {
      const listed: string[] = [];
      for (let cursor: { name: string; id: string } | null = null; ; ) {
        const page: Awaited<ReturnType<typeof listEntitlementTableEmployees>> = await listEntitlementTableEmployees(ctxOf('group'), { templateLineageId: f.lineageId, after: cursor, today });
        listed.push(...ids(page.rows));
        if (!page.more) break;
        cursor = { name: page.rows.at(-1)!.name, id: page.rows.at(-1)!.employmentId };
      }
      const takenOut = events.find((e) => e.payload.fromTemplateLineageId === f.lineageId)!.payload.employmentIds;
      expect(listed.filter((id) => takenOut.includes(id)), `View list of ${f.name}`).toEqual([]);
      // View list goes by the Job Grade of today, the label, the panel and Employee Coverage by the one kept until the Leave Benefit
      // Date. So a table chosen by Job Grade still lists the ones who keep another grade's table: it did not hold them, and they were
      // taken out of the tables that did.
      const byGrade = c.tables().find((t) => t.name === f.name)!.rules!.some((r) => 'gradeIds' in r.criteria);
      const stillListed = listed.filter((id) => moved.has(id));
      expect(stillListed.sort(), `still on the list of ${f.name}`).toEqual(byGrade ? [...moved].filter((id) => keepingClerk.has(id)).sort() : []);
      if (name === 'three tables at once' && f.name === 'Executives') expect(stillListed.length, 'non-vacuous').toBeGreaterThan(0);
      expect(f.before - f.after).toBe(f.leaving);
    }
  }, 300_000);

  it('Generate Entitlement gives them the days of the table they follow, and one of the others the days they had', async () => {
    const type = await leaveTypeWith(b, 'Generated Leave', [executives(), staff()]);
    const { rows } = await panel(ctxOf('group'), { leaveTypeId: type.id });
    const held = await resolved('group', type, today);
    // Hired long ago, so the year is not in part; in the same table on 1 January 2027 as today.
    const old = new Set(Array.from(await owner.db.execute<{ id: string }>(sql`select id from employment where tenant_id = ${b.tenantId}::uuid and hired_on < '2020-01-01'`)).map((r) => r.id));
    const [mover, stayer] = rows.filter((r) => old.has(r.employmentId) && held.get(r.employmentId)!.table === 'Executives').map((r) => r.employmentId);
    const days = async () => {
      const preview = await previewLeaveGeneration(ctxOf('group'), { year: 2027, leaveTypeIds: [type.id], targetMode: 'individual', employmentIds: [mover, stayer] });
      return new Map(preview.lines.map((l) => [l.employmentId, l.days]));
    };
    expect(await days()).toEqual(new Map([[mover, 12], [stayer, 12]]));
    await follow('group', type, 'All staff', [{ kind: 'add', employmentIds: [mover] }]);
    expect(await days()).toEqual(new Map([[mover, 20], [stayer, 12]]));
    const explained = await explainEntitlementEligibilityFor(ctxOf('group'), { employmentId: mover, leaveTypeId: type.id, asOf: today });
    expect(explained.rules.find((r) => r.ruleName === 'Executives')).toMatchObject({ matched: false, takenOut: true, firstFailure: null, failsOnCombination: false });
  }, 300_000);

  it('a leave type in which nobody was taken out is resolved as an identical one beside it that has somebody out, for everybody else', async () => {
    const out = everySeventh().slice(0, 30);
    const tables = (takenOut?: string[]) => [
      executives(),
      { ...staff(), rules: [{ name: 'All staff', criteria: all(), ...(takenOut ? { takenOut: [{ employmentIds: takenOut }] } : {}) }] },
    ];
    const plain = await leaveTypeWith(b, 'Nobody Out Leave', tables());
    const some = await leaveTypeWith(b, 'Somebody Out Leave', tables(out));
    for (const persona of PERSONAS) {
      const [one, two] = [await resolved(persona, plain, today), await resolved(persona, some, today)];
      for (const [id, r] of one) if (!out.includes(id)) expect(two.get(id)).toEqual(r);
      // The plain one by its own conditions: everybody is in the wide table, and the executives' own wins.
      for (const r of one.values()) expect(r.matches.at(-1)).toBe('All staff');
    }
    const counts = await takenOutOfSelections(ctxOf('group'), { today });
    const rule = [...some.rules].find(([, name]) => name === 'All staff')![0];
    expect(counts.filter((x) => x.ruleId === rule)).toEqual([{ ruleId: rule, from: today, employees: out.length }]);
    expect(counts.some((x) => plain.rules.has(x.ruleId))).toBe(false);
  }, 300_000);
});

describe('1472380d B: refused, with nothing written', () => {
  it('another overlap than the one shown, nobody ticked, an unknown day or table, and no word of what was shown', async () => {
    const type = await leaveTypeWith(b, 'Refusals Leave', [executives(), staff(), { name: 'Without anybody', bands: flat(3) }]);
    const ctx = ctxOf('group');
    const ask = { leaveTypeId: type.id, asOf: today, keepLineageId: type.tables.Executives, ops: everybody };
    const { overview } = await panel(ctx, ask);
    const was = await stored(type);
    const post = (over: Partial<typeof ask & { basis: string }>) => refusal(resolveEntitlementOverlap(ctx, { ...ask, basis: overview.basis, today, ...over }));
    expect(await post({ basis: '' })).toBe('stale');
    expect(await post({ asOf: LATER }), 'a day nothing starts on').toBe('stale');
    expect(await post({ keepLineageId: type.tables['Without anybody'] }), 'nobody ticked is in it').toBe('nobody');
    expect(await post({ keepLineageId: fixture.companyIds[0] }), 'not a table of this leave type').toBe('stale');
    expect(await post({ ops: [] })).toBe('nobody');
    const single = [...(await resolved('group', type, today))].find(([, r]) => r.matches.length === 1)![0];
    expect(await post({ ops: [{ kind: 'add', employmentIds: [single] }] }), 'an employee in one table only').toBe('nobody');
    expect(await post({ leaveTypeId: 'not a leave type' })).toBe('invalid');
    // An employee joined the grade after HR opened the panel.
    await owner.client`update employment set grade_id = ${details.executive}::uuid where id = ${single}::uuid`;
    expect(await post({})).toBe('stale');
    expect(await stored(type)).toEqual(was);
    // Read again, it is saved.
    const again = await panel(ctx, ask);
    expect(again.overview.employees).toBe(overview.employees + 1);
    expect(await post({ basis: again.overview.basis })).toBe('saved');
  }, 300_000);

  it('a list of names that would be left with nobody', async () => {
    const sixty = (await people('group', today)).filter((e) => e.grade_id === details.executive).slice(0, 60).map((e) => e.id);
    const type = await leaveTypeWith(b, 'Emptied Leave', [{ name: 'Chosen', bands: flat(9), rules: [{ name: 'Chosen', criteria: all(), named: sixty }] }, staff()]);
    const ctx = ctxOf('group');
    const ask = { leaveTypeId: type.id, asOf: today, keepLineageId: type.tables['All staff'], ops: everybody };
    const was = await stored(type);
    const { overview } = await panel(ctx, ask);
    expect(overview.move?.refusal).toEqual({ code: 'table_emptied', tables: ['Chosen'] });
    const refused = await resolveEntitlementOverlap(ctx, { ...ask, basis: overview.basis, today }).then(() => null, (e: unknown) => e);
    expect(refused).toBeInstanceOf(EntitlementOverlapError);
    expect(refused).toMatchObject({ code: 'table_emptied', tables: ['Chosen'] });
    expect(await stored(type)).toEqual(was);
    await expect(follow('group', type, 'All staff', [{ kind: 'add', employmentIds: sixty.slice(1) }])).resolves.toMatchObject({ employees: sixty.length - 1 });
  }, 120_000);

  it('of two administrators who choose at once, one is applied and the other is told that it changed', async () => {
    const type = await leaveTypeWith(b, 'At Once Leave', [executives(), staff()]);
    const { overview } = await panel(ctxOf('group'), { leaveTypeId: type.id });
    const press = (persona: Persona, keep: string) =>
      resolveEntitlementOverlap(ctxOf(persona), { leaveTypeId: type.id, asOf: today, keepLineageId: type.tables[keep], ops: everybody, basis: overview.basis, today }).then(
        () => keep,
        (e: unknown) => (e as { code?: string }).code ?? String(e),
      );
    const answers = await Promise.all([press('group', 'Executives'), press('multi', 'All staff')]);
    expect(answers.filter((x) => x === 'stale')).toHaveLength(1);
    const winner = answers.find((x) => x !== 'stale')!;
    const after = await resolved('group', type, today);
    const moved = [...after.values()].filter((r) => r.table === winner && r.matches.length === 1);
    expect(moved.length).toBeGreaterThanOrEqual(overview.employees);
    expect((await panel(ctxOf('group'), { leaveTypeId: type.id })).overview.employees).toBe(0);
  }, 120_000);

  it('anybody who is not an HR administrator', async () => {
    const type = await leaveTypeWith(b, 'No Permission Leave', [executives(), staff()]);
    const { overview } = await panel(ctxOf('group'), { leaveTypeId: type.id });
    for (const roles of [['employee'], ['manager'], []]) {
      const ctx = { ...ctxOf('group'), roles, grants: [] } as SessionContext;
      expect(await refusal(searchEntitlementOverlap(ctx, { leaveTypeId: type.id, today }))).toBe('out_of_scope');
      expect(await refusal(entitlementOverlapsAhead(ctx, { leaveTypeId: type.id, today }))).toBe('out_of_scope');
      expect(await refusal(takenOutOfSelections(ctx, { today }))).toBe('out_of_scope');
      expect(await refusal(resolveEntitlementOverlap(ctx, { leaveTypeId: type.id, asOf: today, keepLineageId: type.tables.Executives, ops: everybody, basis: overview.basis, today }))).toBe('out_of_scope');
    }
  });
});

describe('1472380d C: out stays out, until HR puts them back', () => {
  afterAll(() => owner.client`update employment_leave_benefit_date set benefit_on = ${BENEFIT_ON}::date where tenant_id = ${b.tenantId}::uuid`);

  it('through a change of the employee, of the table and of its group, and back again by name or all at once', async () => {
    const type = await leaveTypeWith(b, 'Stays Out Leave', [executives(), staff()]);
    const { rows } = await panel(ctxOf('group'), { leaveTypeId: type.id });
    // Without a Leave Benefit Date to come, so their own Job Grade decides.
    const kept = new Set(Array.from(await owner.db.execute<{ id: string }>(sql`select employment_id as id from employment_leave_benefit_date where tenant_id = ${b.tenantId}::uuid`)).map((r) => r.id));
    const [first, second, third] = rows.filter((r) => !kept.has(r.employmentId)).map((r) => r.employmentId);
    const three = [first, second, third];
    await follow('group', type, 'Executives', [{ kind: 'add', employmentIds: three }]);
    const tableOf = async (id: string, asOf = today) => (await resolved('group', type, asOf)).get(id)!.table;
    const lineageId = type.tables['All staff'];
    const save = async (selection: SelectionInput & { putBack?: 'all' | string[] }) => {
      const page = await searchEntitlementSelection(ctxOf('group'), { templateLineageId: lineageId, selection, today });
      return { check: page.check!, saved: saveEntitlementTableSelection(ctxOf('group'), { templateLineageId: lineageId, selection, basis: page.check!.basis, today }) };
    };

    // Another Job Grade: they match only the wide group, which HR took them out of. HR decides, not a detail.
    await owner.client`update employment set grade_id = ${details.clerk}::uuid where id = ${first}::uuid`;
    expect(await tableOf(first)).toBeNull();
    // A new version of the table itself, and a wider group.
    await updateEntitlementTemplate(ctxOf('group'), { lineageId, serviceBands: flat(21), validFrom: '2027-01-01', today });
    expect(await tableOf(second, '2027-01-02')).toBe('Executives');

    // The others are still in two tables, so the group cannot be saved before they are settled.
    const blocked = await save({ mode: 'criteria', criteria: {}, everyone: true } as SelectionInput);
    await expect(blocked.saved).rejects.toBeInstanceOf(OverlappingEntitlementSelectionError);
    await follow('group', type, 'Executives', everybody);
    const outNow = (await searchEntitlementSelection(ctxOf('group'), { templateLineageId: lineageId, selection: { mode: 'criteria', criteria: all() }, view: 'takenOut', today })).check!.takenOut!;
    expect(outNow.puttingBack).toBe(0);
    expect(outNow.staying).toBe(rows.length);
    // THE LIMIT, as before this item: the save's own check reads the Job Grade of today, also of somebody who keeps the earlier one's
    // table until their Leave Benefit Date. The panel lists them from that date, and then they are settled like anybody else.
    const wide = { mode: 'criteria', criteria: {}, everyone: true } as SelectionInput;
    await expect((await save(wide)).saved).rejects.toBeInstanceOf(OverlappingEntitlementSelectionError);
    await owner.client`update employment_leave_benefit_date set benefit_on = ${today}::date where tenant_id = ${b.tenantId}::uuid`;
    const late = await panel(ctxOf('group'), { leaveTypeId: type.id });
    expect(late.rows.length).toBeGreaterThan(50);
    expect(late.rows.every((r) => kept.has(r.employmentId))).toBe(true);
    await follow('group', type, 'Executives', everybody);
    const settled = rows.length + late.rows.length;
    const wider = await save(wide);
    await wider.saved;
    expect(wider.check.takenOut).toEqual({ staying: settled, puttingBack: 0 });
    expect([await tableOf(first), await tableOf(second)]).toEqual([null, 'Executives']);
    expect(await tableOf(first, YESTERDAY), 'the selection closed today still says who it covered').not.toBeNull();

    // Put back by name: the one who is in no other table comes back; one who follows the other table is refused.
    const twice = await save({ mode: 'criteria', criteria: {}, everyone: true, putBack: [second] } as SelectionInput);
    expect(twice.check).toMatchObject({ takenOut: { staying: settled - 1, puttingBack: 1 }, inOther: { employees: 1 } });
    await expect(twice.saved).rejects.toBeInstanceOf(OverlappingEntitlementSelectionError);
    const back = await save({ mode: 'criteria', criteria: {}, everyone: true, putBack: [first] } as SelectionInput);
    await back.saved;
    expect(await tableOf(first)).toBe('All staff');
    expect((await takenOutOfSelections(ctxOf('group'), { today })).find((x) => x.employees === settled - 1)).toMatchObject({ from: today });
    const [event] = Array.from(
      await owner.db.execute<{ ids: string[] }>(sql`select payload->'putBackEmploymentIds' as ids from domain_event
        where tenant_id = ${b.tenantId}::uuid and event_type = 'entitlement-eligibility.selection-saved' and payload ? 'putBackEmploymentIds' order by occurred_at desc limit 1`),
    );
    expect(event.ids).toEqual([first]);

    // The other table stops: everybody is put back at once.
    await owner.client`update entitlement_eligibility_rule set valid_to = ${today}::date where template_lineage_id = ${type.tables.Executives}::uuid`;
    const everyoneBack = await save({ mode: 'criteria', criteria: {}, everyone: true, putBack: 'all' } as SelectionInput);
    await everyoneBack.saved;
    expect(new Set([...(await resolved('group', type, today)).values()].map((r) => r.table))).toEqual(new Set(['All staff']));
    const report = await checkEntitlementTableOverlap(ctxOf('group'), { leaveTypeIds: [type.id], asOf: today });
    expect(report.conflictCount).toBe(0);
  }, 300_000);
});

describe('1472380d D: one company\'s administrator', () => {
  it('sees their own employees only, moves them between tables of their company, and is refused a table of others', async () => {
    const own: OrgCriteria = { companyIds: [fixture.singleCompanyId] };
    const mine = new Set((await people('single', today)).map((e) => e.id));
    const wide = await leaveTypeWith(b, 'Wide Leave', [{ name: 'Own company', bands: flat(9), rules: [{ name: 'Own company', criteria: own }] }, staff(), { name: 'Anybody', bands: flat(4), rules: [{ name: 'Anybody', criteria: {} }] }]);
    const seen = await panel(ctxOf('single'), { leaveTypeId: wide.id, keepLineageId: wide.tables['Own company'], ops: everybody });
    expect(new Set(ids(seen.rows))).toEqual(mine);
    expect(seen.overview.employees).toBe(mine.size);
    expect(seen.overview.move?.refusal).toEqual({ code: 'out_of_scope', tables: ['All staff', 'Anybody'] });
    const was = await stored(wide);
    await expect(follow('single', wide, 'Own company', everybody)).rejects.toMatchObject({ code: 'out_of_scope', tables: ['All staff', 'Anybody'] });
    expect(await stored(wide)).toEqual(was);

    const narrow = await leaveTypeWith(b, 'Own Company Leave', [
      { name: 'Own company', bands: flat(9), rules: [{ name: 'Own company', criteria: own }] },
      { name: 'Own executives', bands: flat(11), rules: [{ name: 'Own executives', criteria: { ...own, gradeIds: [details.executive] } }] },
    ]);
    const others = await resolved('group', narrow, today);
    const saved = await follow('single', narrow, 'Own executives', everybody);
    expect(saved.employees).toBeGreaterThan(0);
    const after = await resolved('group', narrow, today);
    for (const [id, r] of after) {
      if (mine.has(id) && others.get(id)!.matches.length === 2) expect(r).toMatchObject({ table: 'Own executives', matches: ['Own executives'] });
      else expect(r).toEqual(others.get(id));
    }
  }, 300_000);
});

describe('1472380d E: the list of every leave type', () => {
  it('counts for every table what its leave type\'s own page counts, whoever looks and on every day', async () => {
    const types: CoverageType[] = [];
    for (const [name, c] of Object.entries(CASES)) types.push(await leaveTypeWith(b, `List ${name}`.slice(0, 60), c.tables()));
    const fullTime: OrgCriteria = { gradeIds: [details.clerk], employmentTypes: ['full_time'] };
    types.push(
      await leaveTypeWith(b, 'List Every Detail Leave', [
        { name: 'By name', rules: [{ name: 'By name', criteria: { gradeIds: [details.executive] }, named: everySeventh(), takenOut: [{ employmentIds: everySeventh().slice(0, 20) }] }] },
        { name: 'One of the same', rules: [{ name: 'One of the same', criteria: fullTime }] },
        { name: 'Two of the same', rules: [{ name: 'Two of the same', criteria: fullTime, takenOut: [{ employmentIds: fixture.activeEmploymentIds.slice(0, 300), from: LATER }] }] },
        { name: 'Finance', rules: [{ name: 'Finance', criteria: { departmentIds: details.finance } }] },
        { name: 'Women', rules: [{ name: 'Women', criteria: { genders: ['female'] } }, { name: 'Office', criteria: { orgBranch: ['Head Office'] } }] },
      ]),
      await leaveTypeWith(b, 'List Default By Grade Leave', [
        executives(),
        { name: 'Clerks', rules: [{ name: 'Clerks in finance', criteria: { gradeIds: [details.clerk], departmentIds: details.finance } }] },
        { name: 'Finance', rules: [{ name: 'Finance', criteria: { departmentIds: details.finance } }] },
        { name: 'Everyone else', isDefault: true },
      ]),
      await leaveTypeWith(b, 'List One Table Leave', [staff(), { name: 'Nobody chosen' }]),
    );
    const kept = Array.from(await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from employment_leave_benefit_date where tenant_id = ${b.tenantId}::uuid and benefit_on > ${LATER}::date`));
    expect(kept[0].n, 'some keep an earlier Job Grade\'s table on the first two days').toBeGreaterThan(0);
    for (const persona of PERSONAS) {
      for (const day of [today, LATER, BENEFIT_ON]) {
        const list = await entitlementOverlapsToday(ctxOf(persona), { today: day });
        const page = new Map<string, number>();
        for (const type of types) {
          const { perTable } = await entitlementCoverageSummary(ctxOf(persona), { leaveTypeId: type.id, asOf: day });
          for (const x of perTable) if (x.overlapping > 0) page.set(x.lineageId, x.overlapping);
        }
        const own = new Set(types.flatMap((type) => Object.values(type.tables)));
        expect(new Map([...list].filter(([lineageId]) => own.has(lineageId)).sort()), `${persona}, ${day}`).toEqual(new Map([...page].sort()));
        expect(page.size).toBeGreaterThan(4);
      }
    }
  }, 600_000);
});
