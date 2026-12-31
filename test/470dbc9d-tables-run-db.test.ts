/**
 * Board 470dbc9d — "ALL EMPLOYEES IN THE ENTITLEMENT TABLES". On a real database.
 *
 * A. WHO IS IN A TABLE HAS ONE ANSWER. For thirteen ways of setting tables up, on the fictional group of 71 companies and 1,000
 *    employments, and for three administrators, the employees a run for the tables is made for are exactly the ones
 *    `buildTemplateEntitlementResolver` finds a table for on either of the run's two dates: the reader the engine itself uses, asked
 *    employee by employee. So are the number in no table, and what a run plans.
 * B. THE LIST IN STEP 2 IS THE RUN. The three ways of choosing, two years, three administrators, somebody who joined during the year,
 *    somebody who left during it: the same employees are listed before the run and recorded by it, whichever way the run is made.
 * C. By filters and by the tables, the same employees get the same leave, row for row; and a second run adds nothing.
 * D. ⚠️ AN EMPTY LIST MEANS EVERYONE TO THE ENGINE. Tables that hold nobody give nobody anything, and never everybody.
 * E. Who is in a table is worked out by the server when the run starts, and never taken from what is posted.
 * F. An employee who is put into a table after the day leave is worked out for is not given it by another run: the screen says so.
 * Every name is invented.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { asOfForLeaveYear } from '../core/leave';
import { createLeaveGenerationJob, leaveGenerationJobInput, leaveGenerationRequestOf } from '../core/leave-cohort-job';
import { leaveGenerationSelectionTx, planLeaveGeneration, runLeaveGeneration, type LeaveGenerationRequest } from '../core/leave-generation';
import { leaveGenerationRunAgain, leaveGenerationRunFailed } from '../core/leave-generation-failed';
import { leaveGenerationRunEmployees, leaveGenerationSelectionPage } from '../core/leave-generation-list';
import { buildTemplateEntitlementResolver, createEntitlementTemplate } from '../core/entitlement-template';
import { saveEntitlementTableSelection } from '../core/entitlement-selection';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { COVERAGE_DAY, addCoverageDetails, leaveTypeWith, type CoverageDetails, type CoverageType, type TableSpec } from './helpers/entitlement-coverage-fixture';
import { generationPeopleWorld, type GenerationPeopleWorld } from './helpers/generation-people-world';
import { NOW, TODAY, everyone } from './helpers/until-month-world';

beforeAll(migrateTestDb);
afterAll(closeAll);

const inTables = (leaveTypeIds: string[], year = 2026): LeaveGenerationRequest => ({ year, leaveTypeIds, targetMode: 'tables' });

// ── A ────────────────────────────────────────────────────────────────────────────────────────────────
describe('A: the employees of a run for the tables are the resolver’s own', () => {
  const PERSONAS = ['group', 'multi', 'single'] as const;
  type Persona = (typeof PERSONAS)[number];
  let b: Base;
  let fixture: ScaleFixture;
  let details: CoverageDetails;
  const ctxOf = (persona: Persona): SessionContext => ({ ...fixture.personas[persona] });
  const every = (nth: number, from = 0) => fixture.activeEmploymentIds.filter((_, i) => i % nth === from);

  beforeAll(async () => {
    await resetDb();
    b = await seedBase();
    fixture = await buildScaleFixture(b, { employments: 1000, events: 0 });
    details = await addCoverageDetails(b, fixture.companyIds);
    // Three in ten of those with a Job Grade keep the other grade's table until June 2027.
    await owner.client.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`insert into employment_leave_benefit_date (tenant_id, employment_id, grade_id, kept_grade_id, grade_started_on, benefit_on)
        select tenant_id, id, grade_id, case when grade_id = ${details.executive}::uuid then ${details.clerk}::uuid else ${details.executive}::uuid end, '2026-07-01'::date, '2027-06-01'::date
        from (select e.*, (row_number() over (order by e.id)) % 10 as n from employment e where e.tenant_id = ${b.tenantId}::uuid and e.grade_id is not null) x where n < 3`;
    });
    await owner.client.unsafe('analyze public.employment_leave_benefit_date');
    vi.setSystemTime(new Date(`${COVERAGE_DAY}T12:00:00+08:00`));
  }, 600_000);
  afterAll(() => { vi.useRealTimers(); });

  /** Employed on a day in the companies of this administrator, by the owner's reading. */
  const employed = async (persona: Persona, on: string) => (await owner.client<{ id: string; company_id: string }[]>`select id, company_id from employment
    where tenant_id = ${b.tenantId}::uuid and hired_on <= ${on}::date and (terminated_on is null or terminated_on >= ${on}::date) order by id`)
    .filter((e) => persona !== 'single' || e.company_id === fixture.singleCompanyId).map((e) => e.id);

  /** The judge: every employee of both dates, one after the other. Whoever is in no table is employed on the last date and in the run
   *  on neither: somebody a table held on 1 January only is in the run. */
  async function judged(persona: Persona, leaveTypeIds: string[], year: number) {
    const last = asOfForLeaveYear(year, COVERAGE_DAY);
    const inside = new Set<string>();
    let atTheEnd: string[] = [];
    for (const on of [`${year}-01-01`, last]) {
      const ids = await employed(persona, on);
      const resolver = await withTenant(ctxOf(persona), (tx) => buildTemplateEntitlementResolver(tx, { employmentIds: ids, leaveTypeIds, asOf: on }));
      const held = ids.filter((id) => leaveTypeIds.some((type) => resolver.winnerFor(id, type, null) !== null || resolver.winnerFor(id, type) !== null));
      for (const id of held) inside.add(id);
      if (on === last) atTheEnd = ids;
    }
    return { employmentIds: [...inside].sort(), outside: atTheEnd.filter((id) => !inside.has(id)).length };
  }
  async function asked(persona: Persona, leaveTypeIds: string[], year: number) {
    const { employmentIds, tables } = await withTenant(ctxOf(persona), (tx) => leaveGenerationSelectionTx(tx, ctxOf(persona), inTables(leaveTypeIds, year), COVERAGE_DAY));
    return { employmentIds, outside: tables!.outside };
  }

  const executives = (more: Partial<TableSpec> = {}): TableSpec => ({ name: 'Executives', rules: [{ name: 'Executives', criteria: { gradeIds: [details.executive] } }], ...more });
  /** `some`: in 2026 there are employees in a table and employees in none, so the case says something. */
  const CASES: Record<string, { tables: () => TableSpec[]; in2026: 'some' | 'everybody' | 'nobody' }> = {
    'no table at all': { tables: () => [], in2026: 'nobody' },
    'its only table, for nobody in particular': { tables: () => [{ name: 'Only' }], in2026: 'everybody' },
    'one chosen by Job Grade, one by name': { tables: () => [executives(), { name: 'Chosen', rules: [{ name: 'Chosen', criteria: {}, named: every(7) }] }], in2026: 'some' },
    'by department, branch, employment type, gender and years of service': {
      tables: () => [
        { name: 'Finance', rules: [{ name: 'Finance', criteria: { departmentIds: details.finance, employmentTypes: ['full_time'] } }, { name: 'Officers', criteria: { positionIds: details.positions, genders: ['male'] } }] },
        { name: 'North', rules: [{ name: 'North', criteria: { orgBranch: ['Fictional North'], genders: ['female'] } }] },
        { name: 'Long service', rules: [{ name: 'Ten years', criteria: { minYearsOfService: 10, nationalities: ['Indonesian'] } }] },
      ],
      in2026: 'some',
    },
    'by company': { tables: () => [{ name: 'Some companies', rules: [{ name: 'Some companies', criteria: { companyIds: fixture.companyIds.filter((_, i) => i % 2 === 0) } }] }], in2026: 'some' },
    'a default table beside a narrower one': { tables: () => [executives(), { name: 'Everyone else', isDefault: true }], in2026: 'everybody' },
    'a default table stopped in June': { tables: () => [executives(), { name: 'Clerks', rules: [{ name: 'Clerks', criteria: { gradeIds: [details.clerk] } }] }, { name: 'Everyone else', isDefault: true, validTo: '2026-06-01' }], in2026: 'everybody' },
    'one until June, another from July': {
      tables: () => [
        { name: 'Clerks', validTo: '2026-07-01', rules: [{ name: 'Clerks', criteria: { gradeIds: [details.clerk], employmentTypes: ['contract'] }, validTo: '2026-07-01' }] },
        executives({ validFrom: '2026-07-01', rules: [{ name: 'Executives', criteria: { gradeIds: [details.executive], employmentTypes: ['part_time'] }, validFrom: '2026-07-01' }] }),
      ],
      in2026: 'some',
    },
    'one between the two dates of the year': { tables: () => [{ name: 'Spring', validFrom: '2026-02-01', validTo: '2026-06-01' }], in2026: 'nobody' },
    'its only table, whose selection has stopped': { tables: () => [executives({ rules: [{ name: 'Executives', criteria: { gradeIds: [details.executive] }, validTo: '2026-03-01' }] })], in2026: 'everybody' },
    'its only table left, beside a stopped one whose selection has not': { tables: () => [executives({ validTo: '2026-06-01' }), { name: 'New', validFrom: '2026-06-01' }], in2026: 'some' },
    'a group without the employees HR took out, some from June': {
      tables: () => [{ name: 'All staff', rules: [{ name: 'All staff', criteria: { companyIds: [...fixture.companyIds] }, takenOut: [{ employmentIds: every(5) }, { employmentIds: every(5, 1), from: '2026-06-01' }] }] }],
      in2026: 'some',
    },
    'names, some of them taken out': { tables: () => [{ name: 'Chosen', rules: [{ name: 'Chosen', criteria: { departmentIds: details.stores }, named: every(3), takenOut: [{ employmentIds: every(6) }] }] }], in2026: 'some' },
  };
  const types = new Map<string, CoverageType>();
  const typeOf = async (name: string) => {
    const known = types.get(name) ?? (await leaveTypeWith(b, name.slice(0, 60), CASES[name].tables()));
    types.set(name, known);
    return known.id;
  };

  it.each(Object.keys(CASES))('%s', async (name) => {
    const id = await typeOf(name);
    for (const persona of PERSONAS) {
      for (const year of [2025, 2026, 2027]) {
        const got = await asked(persona, [id], year);
        expect(got, `${persona}, ${year}`).toEqual(await judged(persona, [id], year));
        // What the run is planned for: the same people, whatever else is posted with it.
        const { plan, empty } = await planLeaveGeneration(ctxOf(persona), { ...inTables([id], year), employmentIds: every(2), criteria: { gradeIds: [details.clerk] } }, COVERAGE_DAY);
        expect(plan?.targets ?? [], `${persona}, ${year}: the plan`).toEqual(got.employmentIds);
        expect(empty?.lines ?? [], 'nobody is worked out when nobody is in a table').toEqual([]);
      }
    }
    const [n, everybody] = [(await asked('group', [id], 2026)).employmentIds.length, new Set([...(await employed('group', '2026-01-01')), ...(await employed('group', COVERAGE_DAY))]).size];
    if (CASES[name].in2026 === 'some') expect([n > 20, everybody - n > 20], `${n} of ${everybody}`).toEqual([true, true]);
    else expect(n).toBe(CASES[name].in2026 === 'nobody' ? 0 : everybody);
  }, 240_000);

  it('several leave types: whoever is in a table of any of them, once; and a No Balance type holds nobody', async () => {
    const some = await Promise.all(['one chosen by Job Grade, one by name', 'one until June, another from July', 'one between the two dates of the year'].map(typeOf));
    for (const persona of PERSONAS) expect(await asked(persona, some, 2026), persona).toEqual(await judged(persona, some, 2026));
    const plain = await leaveTypeWith(b, 'Leave without a balance', [{ name: 'Only' }]);
    expect((await asked('group', [plain.id], 2026)).employmentIds.length).toBeGreaterThan(900);
    // Unpaid and paid (d5444f97 revision 5): neither gives days from a table.
    for (const paid of [false, true]) {
      await owner.client`update leave_type set entitlement_type = 'none', paid = ${paid}, allow_unpaid_leave = ${!paid} where id = ${plain.id}::uuid`;
      expect((await asked('group', [plain.id], 2026)).employmentIds).toEqual([]);
      expect(await asked('group', [plain.id, some[1]], 2026)).toEqual(await judged('group', [some[1]], 2026));
    }
  }, 240_000);

  it('the pages of step 2 hold the same employees, and lead to a leave type whose list shows the others', async () => {
    const id = await typeOf('one chosen by Job Grade, one by name');
    const [none, all] = [await typeOf('no table at all'), await asked('single', [id], 2026)];
    const seen: string[] = [];
    let after: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof leaveGenerationSelectionPage>> = await leaveGenerationSelectionPage(ctxOf('single'), { request: inTables([none, id]), after });
      expect([page.selected, page.total.count, page.outside]).toEqual([all.employmentIds.length, all.employmentIds.length, { employees: all.outside, leaveType: { id, name: 'Fictional one chosen by Job Grade, one by name' } }]);
      seen.push(...page.rows.map((r) => r.employmentId));
      after = page.next;
    } while (after);
    expect([...seen].sort()).toEqual(all.employmentIds);
    expect(all.outside).toBeGreaterThan(0);
  }, 240_000);
});

// ── The run ──────────────────────────────────────────────────────────────────────────────────────────
describe('the run', () => {
  let b: Base;
  let w: GenerationPeopleWorld;
  const fresh = async () => {
    await resetDb();
    b = await seedBase();
    w = generationPeopleWorld(b);
  };
  beforeEach(async () => {
    await fresh();
    vi.setSystemTime(NOW);
  });
  afterEach(() => { vi.useRealTimers(); });

  const HOW = ['at once', 'in the background'] as const;
  type Rows = { rows: { name: string }[]; next: string | null } | null;
  const names = async (page: (after: string | null) => Promise<Rows>) => {
    const out: string[] = [];
    let after: string | null = null;
    do {
      const got: Rows = await page(after);
      if (!got) return null;
      out.push(...got.rows.map((r) => r.name.replace('Fictional ', '')));
      after = got.next;
    } while (after);
    return out;
  };
  const listed = (ctx: SessionContext, request: LeaveGenerationRequest) => names((after) => leaveGenerationSelectionPage(ctx, { request, after }));
  const recorded = (ctx: SessionContext, runId: string) => names((after) => leaveGenerationRunEmployees(ctx, { runId, after }));
  const runs = async () => (await owner.db.select({ id: schema.leaveGenerationRun.id }).from(schema.leaveGenerationRun).where(eq(schema.leaveGenerationRun.tenantId, b.tenantId))).length;
  /** A leave type given at the start of the year to the employees of these companies. */
  const typeFor = async (name: string, days: number, ...companyIds: string[]) => {
    const id = await w.addType(`T${randomUUID().slice(0, 7).toUpperCase()}`, name);
    for (const companyId of companyIds) await seedEntitlement(w.ctx, { leaveTypeId: id, annualDays: days, validFrom: '2020-01-01', companyId, name: `${name} ${companyId.slice(0, 4)}` });
    return id;
  };

  it('B: who step 2 lists is who the run is recorded for, for each way of choosing, year and administrator', async () => {
    const second = await w.secondCompany();
    const care = await typeFor('Care Leave', 3, b.companyId);
    const id = {
      aina: await w.hire('Fictional Aina'),
      badrul: await w.hire('Fictional Badrul', '2023-01-02', '2026-03-31'),
      chitra: await second.hire('Fictional Chitra'),
      dayang: await w.hire('Fictional Dayang', '2026-05-04'),
      emir: await w.hire('Fictional Emir', '2023-01-02', '2025-06-30'),
      farid: await w.hire('Fictional Farid'),
    };
    await owner.db.update(schema.employment).set({ hiredOn: '2027-03-01' }).where(eq(schema.employment.id, id.farid));
    const [hr, other] = [await w.hrOf(b.companyId), await w.hrOf(second.id)];
    const base = { leaveTypeIds: [care] };
    /** Selected in 2026, then in 2027. Whoever is picked by name is listed whatever the dates: the run says why they get nothing. */
    const EXPECTED: [string, SessionContext, Omit<LeaveGenerationRequest, 'year'>, string[], string[]][] = [
      ['no filter', w.ctx, { ...base, targetMode: 'criteria', criteria: {} }, ['Aina', 'Badrul', 'Chitra', 'Dayang'], ['Aina', 'Chitra', 'Dayang', 'Farid']],
      ['a filter', w.ctx, { ...base, targetMode: 'criteria', criteria: { companyIds: [second.id] } }, ['Chitra'], ['Chitra']],
      ['picked', w.ctx, { ...base, targetMode: 'individual', employmentIds: [id.aina, id.emir, id.farid, id.chitra] }, ['Aina', 'Chitra', 'Emir', 'Farid'], ['Aina', 'Chitra', 'Emir', 'Farid']],
      ['the tables', w.ctx, { ...base, targetMode: 'tables' }, ['Aina', 'Badrul', 'Dayang'], ['Aina', 'Dayang', 'Farid']],
      ['no filter, one company', hr, { ...base, targetMode: 'criteria', criteria: {} }, ['Aina', 'Badrul', 'Dayang'], ['Aina', 'Dayang', 'Farid']],
      ['picked, one company', hr, { ...base, targetMode: 'individual', employmentIds: [id.aina, id.chitra] }, ['Aina'], ['Aina']],
      ['the tables, one company', hr, { ...base, targetMode: 'tables' }, ['Aina', 'Badrul', 'Dayang'], ['Aina', 'Dayang', 'Farid']],
      ['the tables of the other company', other, { ...base, targetMode: 'tables' }, [], []],
    ];
    for (const [what, ctx, request, in2026, in2027] of EXPECTED) {
      for (const [year, people] of [[2026, in2026], [2027, in2027]] as const) {
        const asked = { ...request, year };
        expect(await listed(ctx, asked), `${what}, ${year}`).toEqual(people);
        for (const how of HOW) {
          const [before, count] = [await w.ledger(), await runs()];
          const runId = await w.by[how](asked, ctx);
          if (people.length > 0) expect(await recorded(ctx, runId), `${what}, ${year}, ${how}`).toEqual(people);
          else expect([await runs(), await w.ledger()], `${what}, ${year}, ${how}: nobody`).toEqual([count, before]);
        }
      }
    }
    // Each of them holds the leave once for each year, however often the runs above were made. What is left of 2026 lapses when the
    // days of 2027 are given, as it always did.
    expect(await Promise.all([id.aina, id.dayang, id.chitra, id.emir].map((e) => w.rows(e, care)))).toEqual([
      ['3 on 2026-01-01 accrual', '-3 on 2027-01-01 adjustment', '3 on 2027-01-01 accrual'], ['3 on 2026-05-04 accrual', '-3 on 2027-01-01 adjustment', '3 on 2027-01-01 accrual'], [], [],
    ]);
  }, 600_000);

  it.each(HOW)('C: by filters and by the tables, the same employees get the same leave, and running it again adds nothing (%s)', async (how) => {
    const made = async (choice: (companyId: string) => Pick<LeaveGenerationRequest, 'targetMode' | 'criteria'>) => {
      await fresh();
      const [care, second] = [await typeFor('Care Leave', 3, b.companyId), await w.secondCompany()];
      // Annual Leave earns by the month. Both leave types have tables for the first company only.
      await w.setType(w.annual, { accrualMethod: 'earned_monthly' });
      await seedEntitlement(w.ctx, { leaveTypeId: w.annual, serviceBands: [{ fromYears: 0, toYears: 2, days: 12 }, { fromYears: 2, toYears: null, days: 18 }], validFrom: '2020-01-01', companyId: b.companyId });
      for (const [name, hiredOn, left] of [['Aina', '2020-02-10', null], ['Badrul', '2023-01-02', '2026-03-31'], ['Dayang', '2026-05-04', null], ['Emir', '2024-08-15', null]] as const) await w.hire(`Fictional ${name}`, hiredOn, left);
      await second.hire('Fictional Chitra');
      const request: LeaveGenerationRequest = { year: 2026, untilMonth: 9, leaveTypeIds: [care, w.annual], ...choice(b.companyId) };
      const { selected } = await leaveGenerationSelectionPage(w.ctx, { request });
      await w.by[how](request);
      const rows = await owner.client<{ line: string }[]>`select concat_ws(' ', p.full_name, t.name, l.days, l.effective_on, l.entry_type, l.reason) as line
        from leave_ledger l join employment e on e.id = l.employment_id join person p on p.id = e.person_id join leave_type t on t.id = l.leave_type_id order by 1`;
      const whole = await w.ledger();
      await w.by[how](request);
      expect(await w.ledger(), 'the second run').toEqual(whole);
      return { selected, rows: rows.map((r) => r.line) };
    };
    const filters = await made((companyId) => ({ targetMode: 'criteria', criteria: { companyIds: [companyId] } }));
    const tables = await made(() => ({ targetMode: 'tables' }));
    expect(tables).toEqual(filters);
    expect(tables.selected).toBe(4);
    expect(tables.rows.filter((line) => line.includes('Care Leave')).length).toBeGreaterThanOrEqual(3);
    expect(tables.rows.filter((line) => !line.includes('Care Leave')).length).toBeGreaterThanOrEqual(3);
    expect(tables.rows.filter((line) => line.includes('Chitra'))).toEqual([]);
  }, 600_000);

  it.each(HOW)('D: tables that hold nobody, and filters nobody matches: nobody gets a day, and never everybody (%s)', async (how) => {
    const second = await w.secondCompany();
    const [sick, bare] = [await typeFor('Sick Leave', 14, b.companyId), await w.addType('FICT_BARE', 'Bare Leave')];
    const aina = await w.hire('Fictional Aina');
    await second.hire('Fictional Chitra');
    const other = await w.hrOf(second.id);
    const [empty] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: b.companyId, name: 'Fictional Empty' }).returning({ id: schema.department.id });
    const before = await w.ledger();
    for (const [what, ctx, request, outside] of [
      ['no table at all', w.ctx, inTables([bare]), { employees: 2, leaveType: { id: bare, name: 'Bare Leave' } }],
      ['tables of another company', other, inTables([sick]), { employees: 1, leaveType: { id: sick, name: 'Sick Leave' } }],
      ['a department without employees', w.ctx, everyone(undefined, { leaveTypeIds: [sick], criteria: { departmentIds: [empty.id] } }), null],
    ] as const) {
      expect(await leaveGenerationSelectionPage(ctx, { request }), what).toEqual({ rows: [], next: null, total: { count: 0, capped: false }, selected: 0, outside });
      await w.by[how](request, ctx);
      expect([await w.ledger(), await runs()], what).toEqual([before, 0]);
    }
    // Nobody has run for the one employee who is in a table: she would have been the first of a run for everybody.
    await w.by[how](inTables([sick]));
    expect([await w.rows(aina, sick), await runs()]).toEqual([['14 on 2026-01-01 accrual'], 1]);
  }, 300_000);

  it('E: worked out when the run starts, by the server: whoever joined since is in it, and nothing posted beside it counts', async () => {
    const second = await w.secondCompany();
    const care = await typeFor('Care Leave', 3, b.companyId);
    await w.hire('Fictional Aina');
    const chitra = await second.hire('Fictional Chitra');
    const hr = await w.hrOf(b.companyId);
    const posted = { ...inTables([care]), employmentIds: [chitra], criteria: { companyIds: [second.id] } };
    const job = await createLeaveGenerationJob(hr, posted);
    // What is queued names nobody, and the same choices are the same run.
    const [{ input }] = await owner.client<{ input: Record<string, unknown> }[]>`select input from bulk_job where id = ${job.id}::uuid`;
    expect(JSON.stringify(input)).not.toMatch(new RegExp(`${chitra}|${second.id}`));
    expect(input).toEqual({ year: -2026, leaveTypeIds: [care], targetMode: 'tables' });
    expect((await createLeaveGenerationJob(hr, inTables([care]))).id).toBe(job.id);
    await w.hire('Fictional Badrul');
    expect(await w.finish(job.id)).toBe('completed');
    expect(await recorded(hr, job.id)).toEqual(['Aina', 'Badrul']);
    expect(await w.rows(chitra, care)).toEqual([]);
    const [run] = await owner.db.select({ mode: schema.leaveGenerationRun.targetMode, criteria: schema.leaveGenerationRun.criteria, picked: schema.leaveGenerationRun.employmentIds })
      .from(schema.leaveGenerationRun).where(eq(schema.leaveGenerationRun.id, job.id));
    expect(run).toEqual({ mode: 'tables', criteria: {}, picked: [] });
  }, 300_000);

  it('a worker from before this version refuses such a run, and writes nothing: it would read it as everybody', async () => {
    const care = await typeFor('Care Leave', 3, b.companyId);
    await w.hire('Fictional Aina');
    const before = await w.stored();
    for (const request of [inTables([care]), { ...inTables([care]), untilMonth: 9 }]) {
      const input = leaveGenerationJobInput(request);
      expect(leaveGenerationRequestOf(input)).toEqual(request);
      // The worker of before Generate Until Month hands on what is queued; the one after it takes the year from `untilYear` when there
      // is one. Both read any word but 'individual' as filters, and here none is chosen.
      const { untilYear, ...rest } = input;
      for (const read of [input, untilYear === undefined ? rest : { ...rest, year: untilYear }]) {
        await expect(runLeaveGeneration(w.ctx, { ...read, targetMode: 'criteria', criteria: {} })).rejects.toThrow('Choose an entitlement year between 2020 and 2100.');
      }
    }
    expect(await w.stored()).toEqual(before);
  });

  it('F: an employee added to a table today is told that Leave Adjustments gives the days, because another run does not', async () => {
    const second = await w.secondCompany();
    const sick = await typeFor('Sick Leave', 14, b.companyId);
    const chitra = await second.hire('Fictional Chitra');
    const request: LeaveGenerationRequest = { year: 2026, leaveTypeIds: [sick], targetMode: 'individual', employmentIds: [chitra] };
    const failed = async (runId: string) => (await leaveGenerationRunFailed(w.ctx, { runId }))!;
    const first = await runLeaveGeneration(w.ctx, request);
    expect(await failed(first.runId!)).toMatchObject({ employees: 1, again: 1, rows: [{ employmentId: chitra, reason: 'no_table', detail: { kind: 'no_table', on: '2026-01-01' } }] });

    // HR does what the list says, on the screen that does it: the selection starts today, whatever day the table started on.
    const tpl = await createEntitlementTemplate(w.ctx, { leaveTypeId: sick, name: 'Second company', serviceBands: [{ fromYears: 0, toYears: null, days: 10 }], validFrom: '2020-01-01' });
    const saved = await saveEntitlementTableSelection(w.ctx, { templateLineageId: tpl.lineageId, selection: { mode: 'criteria', criteria: { companyIds: [second.id] } }, today: TODAY });
    expect(saved.validFrom).toBe(TODAY);

    // The engine asks which table held her on 1 January, and gives nothing. The list names the table and leads to Leave Adjustments.
    const again = await runLeaveGeneration(w.ctx, request);
    expect(await w.rows(chitra, sick)).toEqual([]);
    expect(await failed(again.runId!)).toMatchObject({
      employees: 1, again: 0,
      rows: [{ employmentId: chitra, reason: 'table_later', detail: { kind: 'table_later', on: '2026-01-01', tableId: tpl.lineageId, tableName: 'Second company' } }],
    });
    expect(await leaveGenerationRunAgain(w.ctx, { runId: again.runId! })).toBeNull();
    // Next year the table holds her from the first day.
    await runLeaveGeneration(w.ctx, { ...request, year: 2027 });
    expect(await w.rows(chitra, sick)).toEqual(['10 on 2027-01-01 accrual']);
  }, 300_000);
});
