/** Who an administrator's assessment report and KPI targets cover (migrations 19850 to 19853). All names are invented.
 * Two business groups, A (units A1, A2) and B (unit B1), in one cycle for the whole group, and another organisation.
 * Every read runs as the restricted application role through the page's own service; row security is not mocked. */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import * as perf from '../packs/performance/service';
import { getAssessmentAdminReport, getAssessmentAdminReportHistory } from '../packs/performance/onehr/admin-report-service';
import { getKpiTargets } from '../packs/performance/onehr/kpi-admin-service';
import { defaultPolicy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { todayInKualaLumpur } from '../lib/hr-date';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

const year = Number(todayInKualaLumpur().slice(0, 4));
const REFUSED = /administrator access is required/;
type Who = 'inA1' | 'inB1' | 'moved' | 'raterA1' | 'raterB1' | 'adminA' | 'late';
let b: Base, cycle: string, cycleB: string;
const unit = {} as Record<'A' | 'A1' | 'A2' | 'B' | 'B1', string>;
const dept = {} as Record<'A1' | 'A2' | 'B1', string>;
const people = {} as Record<Who, { personId: string; employmentId: string }>;
const as = {} as Record<'top' | 'coreOnly' | 'coreNoTick' | 'coreTicked' | 'a' | 'aNoTick' | 'a2' | 'b' | 'nobody' | 'elsewhere', SessionContext>;

/** Fixture writes that no screen makes in one step: as the owner, past the triggers that guard a live change. */
const fixture = (run: (tx: Pick<typeof owner.db, 'execute'>) => Promise<unknown>) =>
  owner.db.transaction(async (tx) => { await tx.execute(sql`set local session_replication_role = replica`); await run(tx); });

async function company(name: string, parent: string | null) {
  const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: name, parentCompanyId: parent }).returning({ id: schema.company.id });
  return c.id;
}
async function hire(who: Who, at: 'A1' | 'A2' | 'B1') {
  const made = await hireEmployee(await entitledCtx(b), { person: { fullName: `Invented ${who}`, primaryEmail: `${randomUUID()}@report-scope.test` }, companyId: unit[at], departmentId: dept[at], employmentType: 'full_time', hiredOn: `${year - 3}-01-02` });
  people[who] = { personId: made.personId, employmentId: made.employmentId };
}
/** A login, its OneHR admin role and the companies it is given over. `core` adds the group-wide Core grant. */
async function admin(items: string[] | null, over: string[], o: { core?: 'hr_admin' | 'super_admin'; personId?: string; base?: Base } = {}): Promise<SessionContext> {
  const tenantId = (o.base ?? b).tenantId, role = o.core ?? 'employee';
  const userId = await createAppUser(tenantId, o.personId ?? null, role);
  if (items) {
    const roleId = randomUUID();
    await owner.db.execute(sql`insert into onehr_admin_role(tenant_id,id,name,scope_kind) values(${tenantId}::uuid,${roleId}::uuid,${'Invented role ' + roleId},'company')`);
    for (const item of items) await owner.db.execute(sql`insert into onehr_admin_role_item(tenant_id,role_id,item) values(${tenantId}::uuid,${roleId}::uuid,${item})`);
    await owner.db.execute(sql`insert into onehr_admin_role_holder(tenant_id,app_user_id,role_id) values(${tenantId}::uuid,${userId}::uuid,${roleId}::uuid)`);
    for (const c of over) await owner.db.execute(sql`insert into onehr_admin_role_scope(tenant_id,app_user_id,company_id) values(${tenantId}::uuid,${userId}::uuid,${c}::uuid)`);
  }
  return { ...await entitledCtx(o.base ?? b, [role]), userId, personId: o.personId, grants: [{ role, companyId: null }] };
}
const reviewOf = async (who: Who) => (await owner.db.execute<{ id: string }>(sql`select id from performance_review where cycle_id=${cycle}::uuid and employment_id=${people[who].employmentId}::uuid`))[0].id;
async function rates(rater: Who, rated: Who, o: { done?: boolean; archived?: boolean } = {}) {
  const id = randomUUID(), review = await reviewOf(rated);
  await fixture(async (tx) => {
    await tx.execute(sql`insert into peer_feedback_request(id,tenant_id,review_id,subject_employment_id,peer_employment_id,subject_name,peer_name) values(${id}::uuid,${b.tenantId}::uuid,${review}::uuid,${people[rated].employmentId}::uuid,${people[rater].employmentId}::uuid,'Rated','Rater')`);
    await tx.execute(sql`insert into performance_onehr_panel(request_id,tenant_id,review_id,subject_employment_id,peer_employment_id,relationship,submitted_at,archived_at) values(${id}::uuid,${b.tenantId}::uuid,${review}::uuid,${people[rated].employmentId}::uuid,${people[rater].employmentId}::uuid,'peer',${o.done ? sql`now()` : null},${o.archived ? sql`now()` : null})`);
  });
}
const report = (ctx: SessionContext, params: Record<string, string>, id = cycle) => getAssessmentAdminReport(ctx, id, params);
const participants = (ctx: SessionContext, id = cycle) => report(ctx, { kind: 'participants', groupBy: 'person' }, id);
const tasks = (ctx: SessionContext) => report(ctx, { kind: 'progress', module: 'f360', groupBy: 'person' });
/** The invented people a report names, in order. */
const named = (r: { rows: unknown[][] }) => r.rows.flat().flatMap((v) => /^Invented (?!unit|group|desk)/.test(String(v)) ? [String(v).slice(9)] : []).sort();
const opens = async (ctx: SessionContext, id = cycle) => (await withTenant(ctx, (tx) => tx.execute<{ ok: boolean }>(sql`select app.onehr_report_opens(${id}::uuid) as ok`)))[0].ok;
const TICKS = ['reports.read', 'pm.read'];

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'performance', 'active');
  unit.A = await company('Invented group A', null); unit.B = await company('Invented group B', null);
  for (const [u, g] of [['A1', 'A'], ['A2', 'A'], ['B1', 'B']] as const) {
    unit[u] = await company(`Invented unit ${u}`, unit[g]);
    const [d] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: unit[u], name: `Invented desk ${u}` }).returning({ id: schema.department.id });
    dept[u] = d.id;
  }
  for (const [who, at] of [['inA1', 'A1'], ['moved', 'A1'], ['raterA1', 'A1'], ['adminA', 'A1'], ['inB1', 'B1'], ['raterB1', 'B1']] as const) await hire(who, at);
  const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
  await owner.db.execute(sql`update employment set grade_id=${grade.id}::uuid where tenant_id=${b.tenantId}::uuid`);
  as.top = await admin(null, [], { core: 'super_admin' });
  const maker = as.top;
  const open = async (name: string, companyId: string | null) => {
    const made = await perf.createCycle(maker, { name, companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` } as Parameters<typeof perf.createCycle>[1]);
    await perf.configureOnehrCycle(maker, made.cycleId, null, defaultPolicy(framework));
    await perf.openCycle(maker, { cycleId: made.cycleId });
    return made.cycleId;
  };
  cycleB = await open('Invented cycle for B1 alone', unit.B1);
  await fixture((tx) => tx.execute(sql`update review_cycle set status='closed' where id=${cycleB}::uuid`)); // one cycle is open at a time
  cycle = await open('Invented whole-group cycle', null);
  await hire('late', 'A2'); // after the cycle opened: nobody in A2 has a review
  await fixture((tx) => tx.execute(sql`update employment set company_id=${unit.B1}::uuid where id=${people.moved.employmentId}::uuid`));
  await rates('raterA1', 'inA1', { done: true });
  await rates('raterA1', 'inB1');
  await rates('raterA1', 'moved', { archived: true });
  await rates('raterB1', 'inA1');
  await fixture((tx) => tx.execute(sql`insert into performance_assessment_profit_achievement(tenant_id,cycle_id,company_id,achievement_pct) values(${b.tenantId}::uuid,${cycle}::uuid,${unit.A}::uuid,105),(${b.tenantId}::uuid,${cycle}::uuid,${unit.A2}::uuid,64)`));

  as.coreOnly = await admin(null, [], { core: 'hr_admin' });
  as.coreNoTick = await admin(['pm.read'], [unit.A], { core: 'hr_admin' });
  as.coreTicked = await admin(TICKS, [unit.A, unit.B], { core: 'hr_admin' });
  as.a = await admin(TICKS, [unit.A], { personId: people.adminA.personId });
  as.aNoTick = await admin(['people.read'], [unit.A]);
  as.a2 = await admin(TICKS, [unit.A2], { personId: people.late.personId });
  as.b = await admin(TICKS, [unit.B]);
  as.nobody = await admin(null, []);
  const other = await seedBase();
  await setModule(other.tenantId, 'performance', 'active');
  as.elsewhere = await admin(TICKS, [other.companyId], { base: other });
}, 120_000);
afterAll(closeAll);

describe('the report opens on the reports tick', () => {
  it('refuses a cycle administrator whose role lacks it, on every door', async () => {
    for (const who of ['coreOnly', 'coreNoTick'] as const) {
      await expect(participants(as[who]), who).rejects.toThrow(REFUSED);
      await expect(getAssessmentAdminReportHistory(as[who], cycle), who).rejects.toThrow(REFUSED);
      expect(await opens(as[who]), who).toBe(false);
    }
  });
  it('opens for the super administrator and a cycle administrator with the tick', async () => {
    for (const who of ['top', 'coreTicked'] as const) {
      expect(named(await participants(as[who])), who).toEqual(expect.arrayContaining(['inA1', 'inB1', 'late']));
      expect(await getAssessmentAdminReportHistory(as[who], cycle)).toEqual([]);
    }
  });
  it('refuses no tick, no role, another organisation, and a cycle that is only the other group’s', async () => {
    for (const who of ['aNoTick', 'nobody', 'elsewhere'] as const) await expect(participants(as[who]), who).rejects.toThrow(REFUSED);
    await expect(participants(as.a, cycleB)).rejects.toThrow(REFUSED);
    expect(named(await participants(as.b, cycleB))).toEqual(['inB1', 'moved', 'raterB1']);
  });
});

describe('the people a part-group administrator reads', () => {
  it('goes by where each person works now, the administrator’s own record included', async () => {
    expect(named(await participants(as.a))).toEqual(['adminA', 'inA1', 'late', 'raterA1']);
    expect(named(await participants(as.b))).toEqual(['inB1', 'moved', 'raterB1']);
    const pm = (ctx: SessionContext) => report(ctx, { kind: 'progress', module: 'pm', groupBy: 'person' });
    expect(named(await pm(as.a))).toEqual(['adminA', 'inA1', 'raterA1']);
    const ofB = await pm(as.b);
    expect(named(ofB)).toEqual(['inB1', 'moved', 'raterB1']);
    expect(JSON.stringify(ofB.rows)).not.toContain('unit A1');
  });
  it('lists KPI targets the same way, on the targets tick alone', async () => {
    const names = async (ctx: SessionContext) => (await withTenant(ctx, (tx) => tx.execute<{ name: string }>(sql`select name from app.onehr_kpi_targets(${cycle}::uuid)`))).map((r) => r.name.slice(9)).sort();
    expect(await names(as.a)).toEqual(['adminA', 'inA1', 'raterA1']);
    expect(await names(as.b)).toEqual(['inB1', 'moved', 'raterB1']);
    expect(await names(as.coreNoTick)).toEqual(['adminA', 'inA1', 'raterA1']);
    expect(await names(as.top)).toHaveLength(6);
    for (const who of ['coreOnly', 'aNoTick', 'nobody', 'elsewhere', 'a2'] as const) expect(await names(as[who]), who).toEqual([]);
    const page = async (who: 'a' | 'a2') => (await getKpiTargets(as[who], cycle))?.people.length;
    expect([await page('a'), await page('a2')]).toEqual([3, 0]); // the page itself opens, empty where nobody has a review
  });
  it('opens for a unit nobody has a review in, and lists its people', async () => {
    const r = await participants(as.a2);
    expect(named(r)).toEqual(['late']);
  });
});

describe('360 tasks by assessor', () => {
  const counted = async (ctx: SessionContext) => (await withTenant(ctx, (tx) => tx.execute<{ name: string; assigned: number; done: number }>(sql`select name,assigned,done from app.onehr_report_assessors(${cycle}::uuid)`))).map((r) => [r.name.slice(9), r.assigned, r.done]);
  it('counts open tasks by the assessor’s place, whoever they rate', async () => {
    expect(named(await tasks(as.a))).toEqual(['raterA1']);
    expect(await counted(as.a)).toEqual([['raterA1', 2, 1]]);
    expect(await counted(as.b)).toEqual([['raterB1', 1, 0]]);
    for (const who of ['coreOnly', 'aNoTick', 'nobody', 'elsewhere', 'a2'] as const) expect(await counted(as[who]), who).toEqual([]);
  });
  it('leaves out a rated person who takes no part, and keeps every task once the cycle closes', async () => {
    const set = (override: string | null, status: string) => fixture(async (tx) => {
      await tx.execute(sql`update performance_assessment_participation set override=${override} where cycle_id=${cycle}::uuid and employment_id=${people.inB1.employmentId}::uuid`);
      await tx.execute(sql`update review_cycle set status=${status} where id=${cycle}::uuid`);
    });
    try {
      await set('remove', 'open'); expect(await counted(as.a)).toEqual([['raterA1', 1, 1]]);
      await set('remove', 'closed'); expect(await counted(as.a)).toEqual([['raterA1', 2, 1]]);
    } finally { await set(null, 'open'); }
  });
});

it('shows a unit’s own profit figure only, never its group’s', async () => {
  for (const who of ['top', 'a'] as const) {
    const rows = (await report(as[who], { kind: 'pbt' })).rows;
    expect(rows.find((r) => r.includes('Invented unit A1')), who).toEqual(['Invented group A', 'Invented unit A1', '', 'Normal (not entered)', 'Not entered']);
    expect(rows.find((r) => r.includes('Invented unit A2')), who).toContain(64);
  }
});
