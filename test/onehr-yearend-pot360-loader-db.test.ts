// Step 8b and 8c: the batched 360 loader over the migrated tables, on 8a's cases (scripts/onehr-parity/yearend_8a.py, invented people).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inspect, isDeepStrictEqual } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sql, type SQL } from 'drizzle-orm';
import * as y from '../db/onehr-yearend-schema';
import { hireEmployee } from '../core/org';
import { createDb, withTenant, type SessionContext, type Tx } from '../db/client';
import { adminCtx, closeAll, createAppUser, owner, seedBase, type Base } from './harness';
import { calcTestUrl, openYearend, closeYearend, truncateYearend } from './support/yearend-release-db';
import { readChairBox, saveChair } from '../packs/performance/onehr/chair-service';
import { createPot360, type Pot360LoaderDeps } from '../packs/performance/onehr/yearend-pot360-loader';
import type { Pot360Row, Pot360Rules, Pot360Subject } from '../packs/performance/onehr/yearend-pot360-model';

type Answer = { isFuture: number | null; answer: string | null; statement: number };
interface Case {
  id: number; rules: Pot360Rules; expected: Pot360Row[]; statementRows: [number, number | null, number][];
  subjects: (Omit<Pot360Subject, 'ratings'> & { ratings: { assessorId: number; answers: Answer[] }[] })[];
}
const { cases } = JSON.parse(readFileSync('scripts/onehr-parity/fixtures/yearend-8a-1b5dee4a.json', 'utf8')) as { cases: Case[] };

const CHAIR = 200;
const FILLER = 900;
const ENV = { ONEHR_CHAIR: '1' };
/** The seeded worlds' active cycle, which carries the minimum rater count. */
const DEPS: Pot360LoaderDeps = { env: ENV, configCycleId: 2 };
let ctx: SessionContext;
let hr: SessionContext;
let calc: ReturnType<typeof createDb>;
/** The employment of each tenant's Executive Chairman: the seat names it, and his Year-End person row carries it. */
const chairJob = new Map<string, string>();

const signIn = async (b: Base, role: 'super_admin' | 'hr_admin'): Promise<SessionContext> =>
  ({ ...adminCtx(b), userId: await createAppUser(b.tenantId, null, role), roles: [role] });
type ChairChange = { chair?: string | null; team?: string[] };
/** The seat and its switches as the super admin saves them on the Leaders page. */
const setChair = async (as: SessionContext, change: ChairChange): Promise<void> => {
  await saveChair(as, { was: (await readChairBox(as, ENV))!.was, ...change }, ENV);
};
/** A tenant whose Executive Chairman is seated, every switch off. */
async function seatedTenant(): Promise<{ admin: SessionContext; hr: SessionContext }> {
  const b = await seedBase();
  const admin = await signIn(b, 'super_admin');
  const { employmentId } = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Invented chair', primaryEmail: `${randomUUID()}@example.invalid` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2020-01-01',
  });
  chairJob.set(b.tenantId, employmentId);
  await setChair(admin, { chair: employmentId });
  return { admin, hr: await signIn(b, 'hr_admin') };
}

beforeAll(async () => {
  await openYearend();
  ({ admin: ctx, hr } = await seatedTenant());
  calc = createDb(calcTestUrl(), { max: 1 });
});
beforeEach(async () => { await truncateYearend(); });
afterAll(async () => { await calc?.client.end(); await closeYearend(); await closeAll(); });

async function put(table: Parameters<typeof owner.db.insert>[0], rows: Record<string, unknown>[], tenantId = ctx.tenantId): Promise<void> {
  for (let i = 0; i < rows.length; i += 500) await owner.db.insert(table).values(rows.slice(i, i + 500).map((r) => ({ tenantId, ...r })) as never);
}

/** A case's inputs as table rows. Assignment ids run against assessor id order, so only the loader's ORDER BY gives OneHR's order. */
async function seed(c: Case, tenantId = ctx.tenantId): Promise<void> {
  const { rules } = c;
  const cy = rules.cycle;
  const cycle = (id: number, isActive: number, minValid: number | null, more: object = {}) => ({ id, name: `Cycle ${id}`, isActive, minValid, ...more });
  await put(y.onehrYeCycle, [
    ...(cy ? [cycle(1, 0, 9, {
      noPotential: cy.noPotential, tiersJson: cy.tiersJson, lowMax: cy.lowMax, midMax: cy.midMax,
      pts360Dc: cy.pts360[0], pts360Dn: cy.pts360[1], pts360Vc: cy.pts360[2], pts360Vn: cy.pts360[3],
      ptsTcDc: cy.ptsTc[0], ptsTcDn: cy.ptsTc[1], ptsTcVc: cy.ptsTc[2], ptsTcVn: cy.ptsTc[3],
    })] : []),
    cycle(2, 1, rules.configMinValid),
  ], tenantId);
  await put(y.onehrYeAppSetting, Object.entries(rules.settings)
    .flatMap(([key, value]) => (value === null || value === undefined ? [] : [{ key, value }])), tenantId);
  await put(y.onehrYeCycleStatement, c.statementRows.map(([id, tierN, isFuture]) => ({ id, cycleId: 1, tierN, isFuture })), tenantId);
  await put(y.onehrYeTcBandWeight, rules.bandWeights.map((w) => ({ ...w })), tenantId);

  const assignments: Record<string, unknown>[] = [];
  const responses: Record<string, unknown>[] = [];
  const assessments: Record<string, unknown>[] = [];
  const lines: Record<string, unknown>[] = [];
  const scores: Record<string, unknown>[] = [];
  const marked = new Map<number, { total: number; yes: number; no: number }>();
  const rate = (subjectId: number, assessorId: number, answers: { statementId: number; answer: string | null }[], more: object = {}): void => {
    const id = assignments.length + 1;
    assignments.push({ id, cycleId: 1, subjectId, assessorId, status: 'submitted', archived: 0, ...more });
    responses.push(...answers.map((a) => ({ assignmentId: id, ...a })));
  };
  for (const s of c.subjects) {
    for (const r of [...s.ratings].sort((a, b) => b.assessorId - a.assessorId)) {
      rate(s.subjectId, r.assessorId, r.answers.map((a) => ({ statementId: a.statement, answer: a.answer })));
      const m = marked.get(r.assessorId) ?? { total: 0, yes: 0, no: 0 };
      for (const a of r.answers) { m.total += 1; if (a.answer === 'yes') m.yes += 1; if (a.answer === 'no') m.no += 1; }
      marked.set(r.assessorId, m);
    }
    // Neither counts: not submitted, and archived.
    const loud = c.statementRows.map(([id]) => ({ statementId: id, answer: 'yes' }));
    rate(s.subjectId, 108, loud, { status: 'pending' });
    rate(s.subjectId, 109, loud, { archived: 1 });
    if (s.tc) {
      const id = assessments.length + 1;
      // 8a's cases also say 'draft', which OneHR's table refuses; it counts no more than 'pending' does
      assessments.push({ id, cycleId: 1, subjectId: s.subjectId, status: s.tc.status === 'draft' ? 'pending' : s.tc.status });
      for (const line of s.tc.lines) {
        const lineId = lines.length + 1;
        lines.push({ id: lineId, cycleId: 1, subjectId: s.subjectId, skillId: lineId, isFuture: line.isFuture });
        scores.push({ assignmentId: lineId, assessmentId: id, answer: line.answer, managerAnswer: line.managerAnswer });
      }
    }
  }
  // The raters' marks on people outside this ask.
  let filler = 100_000;
  for (const mark of rules.raterMarks) {
    const have = marked.get(mark.assessorId) ?? { total: 0, yes: 0, no: 0 };
    // none is left to add where one subject is cloned many times
    const yes = Math.max(0, mark.yes - have.yes);
    const no = Math.max(0, mark.no - have.no);
    const rest = Math.max(0, mark.total - have.total - yes - no);
    const answers = [...Array(yes).fill('yes'), ...Array(no).fill('no'), ...Array(rest).fill('unsure')] as string[];
    if (answers.length) rate(FILLER, mark.assessorId, answers.map((answer) => ({ statementId: (filler += 1), answer })));
  }
  const person = (id: number, more: object = {}) => ({ id, role: 'user', fullName: `Invented ${id}`, isDemo: 0, ...more });
  await put(y.onehrYePerson, [
    ...c.subjects.map((s) => person(s.subjectId, { jobGrade: s.jobGrade, managerId: s.tcUnreviewedCounts ? CHAIR : null })),
    ...[...new Set(assignments.map((a) => a.assessorId as number))].map((id) => person(id, { role: id === 106 ? 'admin' : 'user', isDemo: id === 107 ? 1 : 0 })),
    person(CHAIR, { employmentId: chairJob.get(tenantId) }),
  ], tenantId);
  await put(y.onehrYeAssignment, assignments, tenantId);
  await put(y.onehrYeResponse, responses, tenantId);
  await put(y.onehrYeTcAssessment, assessments, tenantId);
  await put(y.onehrYeTcAssignment, lines, tenantId);
  await put(y.onehrYeTcScore, scores, tenantId);
}

const load = (c: Case, as: SessionContext = ctx, deps: Pot360LoaderDeps = DEPS, ids = c.subjects.map((s) => s.subjectId)): Promise<Pot360Row[]> =>
  withTenant(as, (tx) => createPot360(tx, as.tenantId, deps)(1, ids));
const byId = (id: number): Case => cases.find((c) => c.id === id)!;
const PRIVATE = byId(1000);

describe('createPot360', () => {
  it('matches OneHR on every case', async () => {
    const wrong: number[] = [];
    for (const c of cases) {
      await truncateYearend();
      await seed(c);
      if (!isDeepStrictEqual(await load(c), c.expected)) wrong.push(c.id);
    }
    expect(wrong).toEqual([]);
  }, 600_000);

  it("gives the calculation's login OneHR's answer too, the Executive Chairman's direct reports among them", async () => {
    for (const c of [byId(126), byId(1006), PRIVATE]) {
      await truncateYearend();
      await seed(c);
      const ids = c.subjects.map((s) => s.subjectId);
      expect(await calc.withTenant({ tenantId: ctx.tenantId } as SessionContext, (tx: Tx) => createPot360(tx, ctx.tenantId, DEPS)(1, ids)), String(c.id)).toEqual(c.expected);
    }
  });

  it.each([['1', 10], ['0', 9]] as const)('asks the same number of queries for 10 and for 500 people (extreme raters %s)', async (on, asked) => {
    const ids = Array.from({ length: 500 }, (_, i) => i + 1);
    await seed({ ...PRIVATE, rules: { ...PRIVATE.rules, settings: { ...PRIVATE.rules.settings, extremes_adjust_enabled: on } }, subjects: ids.map((subjectId) => ({ ...PRIVATE.subjects[0]!, subjectId: subjectId + 1000 })) });
    const count = (n: number) => withTenant(ctx, async (tx) => {
      let queries = 0;
      const counted = new Proxy(tx, { get: (o, key) => {
        if (key === 'select' || key === 'execute') queries += 1;
        const v = Reflect.get(o, key, o) as unknown;
        return typeof v === 'function' ? v.bind(o) : v;
      } });
      const rows = await createPot360(counted, ctx.tenantId, DEPS)(1, ids.slice(0, n).map((i) => i + 1000));
      return { queries, rows: rows.length };
    });
    expect([await count(10), await count(500)]).toEqual([{ queries: asked, rows: 10 }, { queries: asked, rows: 500 }]);
  });

  it('hands back a band and whether there were enough raters, and nothing of any rating, in its result or logs', async () => {
    await seed(PRIVATE);
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k));
    const rows = await load(PRIVATE);
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(['band', 'scoreValid', 'subjectId']);
    for (const spy of spies) { expect(spy).not.toHaveBeenCalled(); spy.mockRestore(); }
  });

  it('refuses anyone but the tenant-wide super admin, loudly and without a word about the ratings', async () => {
    await seed(PRIVATE);
    await expect(load(PRIVATE, hr)).rejects.toThrow(/^yearend: the 360 answers can be read by the tenant-wide super admin only$/);
    const seen = (as: SessionContext) => withTenant(as, async (tx) => (await Promise.all(
      [y.onehrYeResponse, y.onehrYeCycleStatement, y.onehrYeTcAssessment, y.onehrYeTcAssignment, y.onehrYeTcScore, y.onehrYeTcBandWeight]
        .map(async (t) => (await tx.select().from(t)).length))));
    expect(await seen(hr)).toEqual([0, 0, 0, 0, 0, 0]);
    expect((await seen(ctx))[0]).toBeGreaterThan(0);
  });

  it('names no rater in the error a bad setting raises', async () => {
    await seed({ ...PRIVATE, rules: { ...PRIVATE.rules, settings: { low_max: 'low' } } });
    const e = await load(PRIVATE).then(() => null, (x: unknown) => x);
    expect(e).not.toBeNull();
    expect(inspect(e)).not.toMatch(/assessor|Invented/i);
  });

  it('takes a rater as extreme only when every mark they gave is the same, not when any is', async () => {
    // four current statements (0 to 4 points); Low up to 1, Mid up to 3, High above; the adjustment moves an extreme rater to 4 or 0
    await world(ctx.tenantId, { lowMax: 1, midMax: 3, ratings: [
      [1, 11, 'yes yes no no'], // 2
      [2, 12, 'no no no unsure'], // 0, not all "no"
      [3, 13, 'yes yes yes unsure'], // 3, not all "yes"
      [4, 14, 'no no no no'], // all "no": up to 4
      [5, 15, 'yes yes yes yes'], // all "yes": down to 0
    ] });
    const rows = await withTenant(ctx, (tx) => createPot360(tx, ctx.tenantId, DEPS)(1, [1, 2, 3, 4, 5]));
    expect(rows.map((r) => r.band)).toEqual(['Mid', 'Low', 'Mid', 'High', 'Low']);
  });

  it('reads the scored cycle only: another cycle of the same people changes nothing', async () => {
    await ownWorld(ctx.tenantId);
    const ids = [1, 2, 5, 6, 7, 8, 9, 10];
    const before = await load(PRIVATE, ctx, DEPS, ids);
    await otherCycle(ctx.tenantId, ids);
    expect(await load(PRIVATE, ctx, DEPS, ids)).toEqual(before);
  });

  it("takes the minimum rater count from the cycle the caller names, not from the active one", async () => {
    await world(ctx.tenantId, { lowMax: 1, midMax: 3, ratings: [[1, 11, 'yes yes no no']] });
    await put(y.onehrYeCycle, [{ id: 4, name: 'Cycle 4', isActive: 0, minValid: 9 }]);
    const valid = async (configCycleId: number) => (await load(PRIVATE, ctx, { env: ENV, configCycleId }, [1]))[0]!.scoreValid;
    expect([await valid(2), await valid(4)]).toEqual([true, false]);
  });

  it("counts an unreviewed assessment only under a seated Chairman whose Competency tick is off, with the Chairman view on", async () => {
    await world(ctx.tenantId, { lowMax: 0.5, midMax: 4, ratings: [[1, 11, 'no no no unsure']], persons: { 1: { managerId: CHAIR } } });
    await put(y.onehrYePerson, [{ id: CHAIR, role: 'user', fullName: 'Invented chair', isDemo: 0, employmentId: chairJob.get(ctx.tenantId) }]);
    await put(y.onehrYeTcBandWeight, [{ jobGrade: '12', w360: 50, wTech: 50 }]);
    await put(y.onehrYeTcAssessment, [{ id: 1, cycleId: 1, subjectId: 1, status: 'submitted' }]);
    await put(y.onehrYeTcAssignment, [{ id: 1, cycleId: 1, subjectId: 1, skillId: 1, isFuture: 0 }]);
    await put(y.onehrYeTcScore, [{ assessmentId: 1, assignmentId: 1, answer: 'yes' }]);
    const band = async (env: Record<string, string>) => (await load(PRIVATE, ctx, { env, configCycleId: 2 }, [1]))[0]!.band;
    const counted = await band(ENV);
    const flagOff = await band({});
    const after = async (change: ChairChange) => { await setChair(ctx, change); return band(ENV); };
    try {
      expect({ counted, flagOff, ticked: await after({ team: ['competency'] }), otherTicks: await after({ team: ['moderate', 'behalf', 'plan'] }), unseated: await after({ chair: null }) })
        .toEqual({ counted: 'Mid', flagOff: 'Low', ticked: 'Low', otherTicks: 'Mid', unseated: 'Low' });
    } finally {
      await setChair(ctx, { chair: chairJob.get(ctx.tenantId)!, team: [] });
    }
    expect(await band(ENV)).toBe('Mid');
  });

  // The other tenant holds the same ids in every table with other values, so that leaving out any one tenant filter changes a row.
  // Seeded before and after this tenant: a leak into a first-match or last-wins read shows in one of the two.
  it.each(['before', 'after'] as const)("reads this tenant's rows only, the other one seeded %s it", async (order) => {
    const other = (await seatedTenant()).admin.tenantId; // a Chairman of its own, with the same person id
    const ids = [1, 2, 5, 6, 7, 8, 9, 10];
    if (order === 'before') await otherWorld(other, ids);
    await ownWorld(ctx.tenantId);
    if (order === 'after') await otherWorld(other, ids);
    // the owner connection skips RLS, so only the query's own tenant filter stands
    const rows = await owner.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${ctx.tenantId}, true)`); // what the Chairman's seat is read by
      let asked = 0;
      return createPot360(new Proxy(tx, { get: (o, key) => {
        if (key === 'execute' && (asked += 1) === 1) return async () => [{ ok: true }]; // who may read, which comes first
        const v = Reflect.get(o, key, o) as unknown;
        return typeof v === 'function' ? v.bind(o) : v;
      } }), ctx.tenantId, DEPS)(1, ids);
    });
    expect(rows).toEqual([['Low', 1], ['Mid', 2], ['Low', 5], ['Mid', 6], ['Mid', 7], ['Mid', 8], ['Low', 9], ['Low', 10]]
      .map(([band, subjectId]) => ({ subjectId, band, scoreValid: true })));
  });
});

const SIX = ['response', 'cycle_statement', 'tc_assessment', 'tc_assignment', 'tc_score', 'tc_band_weight'] as const;
/** One row for each of the six input tables, as the database names its columns. */
const sample = (tenantId: string, n: number): Record<(typeof SIX)[number], SQL> => ({
  response: sql`insert into onehr_ye_response (tenant_id, assignment_id, statement_id) values (${tenantId}, ${n}, ${n})`,
  cycle_statement: sql`insert into onehr_ye_cycle_statement (tenant_id, id, cycle_id) values (${tenantId}, ${n}, 1)`,
  tc_assessment: sql`insert into onehr_ye_tc_assessment (tenant_id, id, cycle_id, subject_id, status) values (${tenantId}, ${n}, 1, ${n}, 'pending')`,
  tc_assignment: sql`insert into onehr_ye_tc_assignment (tenant_id, id, cycle_id, subject_id, skill_id) values (${tenantId}, ${n}, 1, ${n}, 1)`,
  tc_score: sql`insert into onehr_ye_tc_score (tenant_id, assignment_id, assessment_id) values (${tenantId}, ${n}, ${n})`,
  tc_band_weight: sql`insert into onehr_ye_tc_band_weight (tenant_id, job_grade, w_360, w_tech) values (${tenantId}, ${String(n)}, 50, 50)`,
});
const table = (name: string): SQL => sql.raw(`onehr_ye_${name}`);
/** The database's own words for a refused statement. */
const refusal = (p: Promise<unknown>): Promise<string> => p.then(() => 'allowed', (e: { cause?: { message?: string }; message: string }) => e.cause?.message ?? e.message);
const run = (as: SessionContext, q: SQL): Promise<unknown> => withTenant(as, (tx) => tx.execute(q));

describe('the six input tables', () => {
  it('lets the app write none of them, not even for the tenant-wide super admin', async () => {
    for (const name of SIX) {
      for (const q of [sample(ctx.tenantId, 1)[name], sql`update ${table(name)} set tenant_id = tenant_id`, sql`delete from ${table(name)}`]) {
        expect(await refusal(run(ctx, q)), name).toBe(`permission denied for table onehr_ye_${name}`);
      }
    }
  });

  // the policy's WITH CHECK, which only a role that may write reaches: the writes are granted here and taken back
  it("takes a new or moved row only for the caller's own tenant, from its tenant-wide super admin", async () => {
    const other = (await seedBase()).tenantId;
    const grant = async (verb: 'grant' | 'revoke'): Promise<void> => {
      for (const name of SIX) await owner.db.execute(sql`${sql.raw(verb)} insert, update on ${table(name)} ${sql.raw(verb === 'grant' ? 'to' : 'from')} ai_hr_app`);
    };
    await grant('grant');
    try {
      for (const name of SIX) {
        const denied = `new row violates row-level security policy for table "onehr_ye_${name}"`;
        expect(await refusal(run(ctx, sample(ctx.tenantId, 1)[name])), name).toBe('allowed');
        expect(await refusal(run(ctx, sample(other, 2)[name])), name).toBe(denied);
        expect(await refusal(run(hr, sample(ctx.tenantId, 3)[name])), name).toBe(denied);
        expect(await refusal(run(ctx, sql`update ${table(name)} set tenant_id = ${other}`)), name).toBe(denied);
      }
    } finally {
      await grant('revoke');
    }
  });
});

/** Cycle 3 of the same tenant and people, with rows that would change `ownWorld`'s results if they were read. */
async function otherCycle(tenantId: string, subjects: number[]): Promise<void> {
  await put(y.onehrYeCycle, [{ id: 3, name: 'Cycle 3', isActive: 0, lowMax: 100, midMax: 200 }], tenantId);
  await put(y.onehrYeCycleStatement, [101, 102, 103, 104, 105, 106, 107, 108].map((id) => ({ id, cycleId: 3, tierN: 1, isFuture: 1 })), tenantId);
  // a new rater of every subject, all "yes", and rater 11's marks made all of one kind if both cycles were counted
  await put(y.onehrYeAssignment, subjects.map((subjectId) => (
    { id: 500 + subjectId, cycleId: 3, subjectId, assessorId: 12, status: 'submitted', archived: 0 })), tenantId);
  await put(y.onehrYeResponse, subjects.flatMap((s) => CURRENT.map((statementId) => ({ assignmentId: 500 + s, statementId, answer: 'yes' }))), tenantId);
  // subject 9 gets an assessment only here, and subject 5 gets more lines
  await put(y.onehrYeTcAssessment, [{ id: 60, cycleId: 3, subjectId: 9, status: 'reviewed' }], tenantId);
  await put(y.onehrYeTcScore, [{ assessmentId: 60, assignmentId: 9, answer: 'yes' }], tenantId);
  await put(y.onehrYeTcAssignment, [2, 3, 4].map((skillId) => ({ id: 700 + skillId, cycleId: 3, subjectId: 7, skillId, isFuture: 0 })), tenantId);
}

const CURRENT = [1, 2, 3, 4];
/** A rating: subject, rater, and the answers to statements 1 to 4 in order. */
type Rating = [subjectId: number, assessorId: number, answers: string];

/** A small hand-set cycle: four current statements, every rating submitted, extreme raters adjusted all the way. */
async function world(tenantId: string, w: { lowMax: number; midMax: number; ratings: Rating[]; persons?: Record<number, object> }): Promise<void> {
  await put(y.onehrYeCycle, [
    { id: 1, name: 'Cycle 1', isActive: 0, lowMax: w.lowMax, midMax: w.midMax },
    { id: 2, name: 'Cycle 2', isActive: 1, minValid: 1 },
  ], tenantId);
  await put(y.onehrYeAppSetting, Object.entries({
    extremes_adjust_enabled: '1', extremes_bonus_points: '100', extremes_penalty_points: '100',
  }).map(([key, value]) => ({ key, value })), tenantId);
  await put(y.onehrYeCycleStatement, CURRENT.map((id) => ({ id, cycleId: 1, tierN: 1, isFuture: 0 })), tenantId);
  await put(y.onehrYeAssignment, w.ratings.map(([subjectId, assessorId], i) => (
    { id: i + 1, cycleId: 1, subjectId, assessorId, status: 'submitted', archived: 0 })), tenantId);
  await put(y.onehrYeResponse, w.ratings.flatMap(([, , answers], i) => answers.split(' ')
    .map((answer, n) => ({ assignmentId: i + 1, statementId: n + 1, answer }))), tenantId);
  const people = [...new Set(w.ratings.flatMap(([subjectId, assessorId]) => [subjectId, assessorId]))];
  await put(y.onehrYePerson, people.map((id) => (
    { id, role: 'user', fullName: `Invented ${id}`, isDemo: 0, jobGrade: '12', ...w.persons?.[id] })), tenantId);
}

/** This tenant's rows for the tenant test. Each subject is the one that moves when a particular filter is missing. */
async function ownWorld(tenantId: string): Promise<void> {
  const mixed = 'yes yes no no';
  const grade = { jobGrade: '14' };
  await world(tenantId, {
    lowMax: 2.5, midMax: 4,
    ratings: [
      [1, 11, mixed], [2, 12, 'no no no no'], [5, 11, mixed], [6, 16, 'yes yes yes yes'],
      [7, 11, mixed], [8, 11, mixed], [9, 11, mixed], [10, 11, mixed],
    ],
    persons: { 5: { jobGrade: '13' }, 7: grade, 8: grade, 9: grade, 10: { ...grade, managerId: CHAIR }, 16: { role: 'admin' } },
  });
  // the Chairman has left, so the report's submitted-but-unreviewed assessment does not count
  await put(y.onehrYePerson, [{ id: CHAIR, role: 'user', fullName: 'Invented chair', isDemo: 0, leftAt: '2020-01-01 00:00:00', employmentId: chairJob.get(tenantId) }], tenantId);
  await put(y.onehrYeTcBandWeight, [{ jobGrade: '14', w360: 50, wTech: 50 }], tenantId);
  // subject 9 has a line and an answer but no assessment: the answer's assessment id is the other tenant's
  await put(y.onehrYeTcAssessment, [[7, 'reviewed'], [8, 'reviewed'], [10, 'submitted']]
    .map(([id, status]) => ({ id, cycleId: 1, subjectId: id, status })), tenantId);
  await put(y.onehrYeTcAssignment, [5, 7, 8, 9, 10].map((id) => ({ id, cycleId: 1, subjectId: id, skillId: 1, isFuture: 0 })), tenantId);
  await put(y.onehrYeTcScore, [[5, 5], [7, 7], [8, 8], [50, 9], [10, 10]]
    .map(([assessmentId, assignmentId]) => ({ assessmentId, assignmentId, answer: 'yes' })), tenantId);
  await put(y.onehrYeTcAssessment, [{ id: 5, cycleId: 1, subjectId: 5, status: 'reviewed' }], tenantId);
}

/** The same ids in another tenant, with values that would change `ownWorld`'s rows if they were read. */
async function otherWorld(tenantId: string, subjects: number[]): Promise<void> {
  const ownRatings = [1, 2, 3, 4, 5, 6, 7, 8];
  await put(y.onehrYeCycle, [
    { id: 1, name: 'Other 1', isActive: 0, lowMax: 100, midMax: 200 },
    { id: 2, name: 'Other 2', isActive: 1, minValid: 9 },
  ], tenantId);
  await put(y.onehrYeAppSetting, [{ key: 'points_360', value: '[0,0,9,9]' }], tenantId);
  await put(y.onehrYeCycleStatement, [...CURRENT, 5, 6, 7, 8].map((id) => ({ id, cycleId: 1, tierN: 1, isFuture: 1 })), tenantId);
  // their own ratings of the same subjects, then answers under this tenant's assignment ids
  await put(y.onehrYeAssignment, subjects.map((subjectId) => (
    { id: 500 + subjectId, cycleId: 1, subjectId, assessorId: 31, status: 'submitted', archived: 0 })), tenantId);
  await put(y.onehrYeResponse, ownRatings.flatMap((assignmentId) => [101, 102, 103, 104, 105]
    .map((statementId) => ({ assignmentId, statementId, answer: 'yes' }))), tenantId);
  await put(y.onehrYePerson, [...subjects, 11, 12, 16, CHAIR].map((id) => (
    { id, role: 'user', fullName: `Other ${id}`, isDemo: 0, jobGrade: '20', employmentId: id === CHAIR ? chairJob.get(tenantId) : null })), tenantId);
  await put(y.onehrYeTcBandWeight, [{ jobGrade: '13', w360: 0, wTech: 100 }, { jobGrade: '14', w360: 100, wTech: 0 }], tenantId);
  await put(y.onehrYeTcAssessment, [{ id: 50, cycleId: 1, subjectId: 9, status: 'reviewed' }], tenantId);
  await put(y.onehrYeTcAssignment, Array.from({ length: 9 }, (_, i) => ({ id: 900 + i, cycleId: 1, subjectId: 7, skillId: i + 1, isFuture: 0 })), tenantId);
  await put(y.onehrYeTcScore, [{ assessmentId: 8, assignmentId: 8, answer: 'no' }], tenantId);
}
