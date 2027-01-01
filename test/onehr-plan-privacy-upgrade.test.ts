/** Migrations 12280 to 12320 over a POPULATED database: nothing here assumes the tables are empty. A scratch database is
 * brought to the migration before 12280, filled with a cycle that the services made (a shared plan, a draft plan, KPI lines
 * with answers in them, an event written the earlier way, stored summaries), and upgraded with the ordinary migrator. It proves:
 *  - every plan, career profile, review and event keeps every value it had;
 *  - stored career summaries are cleared, and made again when asked for;
 *  - the reading rules hold for the rows that were already there;
 *  - a second run of the migrator changes nothing.
 * Invented rows only. */
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, expect, it } from 'vitest';
import { createDb, withTenant, type SessionContext } from '../db/client';
import { appendEvent } from '../db/events';
import * as schema from '../db/schema';
import { hireEmployee, setReportingLine } from '../core/org';
import * as perf from '../packs/performance/service';
import { defaultPolicy } from '../packs/performance/onehr/model';
import framework from '../packs/performance/onehr/framework.json';
import { closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';

const TAG = '12280_onehr_plan_privacy';
const KEPT = ['performance_onehr_plan', 'performance_assessment_career_profile', 'performance_onehr_review', 'performance_assessment_draft', 'domain_event'];
const CLEARED = ['idp', 'talent', 'talent_idp'];

afterAll(closeAll);

/** One cycle as the services leave it, in the ordinary test database. */
async function seed() {
  await resetDb();
  const b = await seedBase();
  await setModule(b.tenantId, 'performance', 'active');
  const a = await entitledCtx(b);
  const year = Number(todayInKualaLumpur().slice(0, 4));
  const hire = (name: string) => hireEmployee(a, { person: { fullName: name, primaryEmail: `${randomUUID()}@plan-upgrade.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
  const [sharer, drafter, manager] = [await hire('Invented Sharer'), await hire('Invented Drafter'), await hire('Invented Manager')];
  const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: '12', name: 'Grade 12' }).returning();
  await owner.db.update(schema.employment).set({ gradeId: grade.id }).where(eq(schema.employment.tenantId, b.tenantId));
  for (const e of [sharer, drafter]) await setReportingLine(a, { subordinateEmploymentId: e.employmentId, managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom: `${year - 2}-01-01` });
  const user = async (personId: string, role: 'employee' | 'manager'): Promise<SessionContext> => ({ ...a, userId: await createAppUser(b.tenantId, personId, role), personId, roles: [role], grants: undefined });
  const self = await user(sharer.personId, 'employee'), self2 = await user(drafter.personId, 'employee'), mgr = await user(manager.personId, 'manager');

  const { cycleId } = await perf.createCycle(a, { name: 'Upgrade cycle', companyId: b.companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` });
  await perf.configureOnehrCycle(a, cycleId, null, defaultPolicy(framework));
  await perf.openCycle(a, { cycleId });
  const reviewOf = async (employmentId: string) =>
    (await owner.db.select().from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId, cycleId), eq(schema.performanceReview.employmentId, employmentId))))[0].id;
  const shared = await reviewOf(sharer.employmentId), draft = await reviewOf(drafter.employmentId);
  const plan = (aspiration: string, area: string) => ({
    career: { aspiration, mobility: 'stay', mobilityNote: '', targetProfileId: null },
    goals: [{ id: randomUUID(), area, dueOn: '', onJob: `Practise ${area}`, fromOthers: '', formalLearning: '', status: 'not_started' as const }],
  });
  await perf.saveOnehrPlan(self, shared, null, plan('Shared invented words', 'Facilitation'), true);
  await perf.saveOnehrPlan(self2, draft, null, plan('Draft invented words', 'Negotiation'));

  // Rows in the earlier format, for the upgrade to carry over: answers on an unsubmitted line, an event with the words, stored summaries.
  await owner.db.update(schema.onehrReview).set({ kpis: [{ id: randomUUID(), title: 'Invented units', actual: 4, note: 'Earlier answer' }] as never }).where(eq(schema.onehrReview.reviewId, draft));
  await withTenant(a, (tx) => appendEvent(tx, { tenantId: b.tenantId, aggregateType: 'onehr', aggregateId: draft, eventType: 'onehr.career-profile-saved', actor: { type: 'user', id: a.userId }, payload: { previous: null, next: { aspiration: 'Earlier event words' } } }));
  await owner.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    for (const kind of [...CLEARED, 'tc']) await tx.execute(sql`insert into performance_assessment_summary(tenant_id,review_id,actor_user_id,context_id,fingerprint,kind,source,data)
      values(${b.tenantId}::uuid,${shared}::uuid,${mgr.userId}::uuid,${shared}::uuid,${'0'.repeat(64)},${kind},'plain','{"text":"Stored earlier"}'::jsonb)`);
  });
  return { a, companyId: b.companyId, self, self2, mgr, cycleId, sharer, drafter };
}

/** Every row of every table, as the owner holds it. */
async function copyRows(to: ReturnType<typeof createDb>) {
  const tables = await owner.client<{ name: string; columns: string }[]>`
    select c.relname as name, string_agg(quote_ident(a.attname), ',' order by a.attnum) as columns
    from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and left(c.relname, 1) <> '_' group by c.relname order by c.relname`;
  await to.client.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx.unsafe(`truncate ${tables.map((t) => `public."${t.name}"`).join(',')} cascade`);
    for (const t of tables) {
      const [{ rows }] = await owner.client.unsafe<{ rows: string | null }[]>(`select jsonb_agg(to_jsonb(t))::text as rows from public."${t.name}" t`);
      if (rows) await tx.unsafe(`insert into public."${t.name}" (${t.columns}) overriding system value select ${t.columns} from jsonb_populate_recordset(null::public."${t.name}", $1::text::jsonb)`, [rows]);
    }
  });
}

it('keeps every stored plan, answer and event, and reads them by the new rules', async () => {
  const s = await seed();
  const sourceUrl = new URL(process.env.TEST_MIGRATION_DATABASE_URL!);
  expect(['127.0.0.1', 'localhost']).toContain(sourceUrl.hostname);
  expect(sourceUrl.pathname).toMatch(/^\/ai_hr_test/);
  const name = 'ai_hr_plan_privacy_' + randomUUID().replaceAll('-', '');
  const at = (url: string, database: string) => { const u = new URL(url); u.pathname = '/' + database; return u.toString(); };
  const admin = postgres(at(sourceUrl.toString(), 'postgres'), { max: 1 });
  const before = mkdtempSync(join(tmpdir(), 'aihr-pre11400-'));
  const journal = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as { entries: { tag: string }[] };
  const start = journal.entries.findIndex((entry) => entry.tag === TAG);
  expect(start).toBeGreaterThan(0);
  mkdirSync(join(before, 'meta'));
  writeFileSync(join(before, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries: journal.entries.slice(0, start) }));
  for (const entry of journal.entries.slice(0, start)) copyFileSync(join('db/migrations', entry.tag + '.sql'), join(before, entry.tag + '.sql'));
  let target: ReturnType<typeof createDb> | undefined, app: ReturnType<typeof createDb> | undefined;
  try {
    await admin.unsafe(`CREATE DATABASE "${name}"`);
    const db = (target = createDb(at(sourceUrl.toString(), name), { max: 1 }));
    await migrate(db.db, { migrationsFolder: before });
    await copyRows(db);

    const held = async () => {
      const out: Record<string, unknown> = {};
      for (const table of KEPT) out[table] = (await db.client.unsafe<{ rows: unknown }[]>(`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]') as rows from ${table} t`))[0].rows;
      return out;
    };
    const kinds = async () => (await db.client<{ kind: string }[]>`select kind from performance_assessment_summary order by kind`).map((r) => r.kind);
    const ledger = async () => [...(await db.client`select hash, created_at::text from drizzle.__drizzle_migrations order by created_at, id`)];
    const old = await held();
    expect(old.performance_onehr_plan).toHaveLength(2);
    expect(JSON.stringify(old)).toContain('Earlier event words');
    expect(await kinds()).toEqual([...CLEARED, 'tc'].sort());

    await migrate(db.db, { migrationsFolder: 'db/migrations' });
    expect(await held()).toEqual(old);
    expect(await kinds()).toEqual(['tc']);
    const applied = await ledger();
    expect(applied).toHaveLength(journal.entries.length);

    // The rows that were already there, read as the application's own role.
    const reader = (app = createDb(at(process.env.TEST_DATABASE_URL!, name), { max: 1 }));
    const [{ bound }] = await reader.client<{ bound: boolean }[]>`select not (rolsuper or rolbypassrls) as bound from pg_roles where rolname = current_user`;
    expect(bound, 'the reader is bound by row security').toBe(true);
    const seen = (ctx: SessionContext) => reader.withTenant(ctx, async (tx) => JSON.stringify([
      await tx.execute(sql`select career, goals from performance_onehr_plan`),
      await tx.execute(sql`select career from performance_assessment_career_profile`),
    ]));
    const eventWords = (ctx: SessionContext) => reader.withTenant(ctx, async (tx) =>
      JSON.stringify(await tx.execute(sql`select payload from domain_event where event_type = 'onehr.career-profile-saved'`)).includes('Earlier event words'));
    expect(await seen(s.self)).toContain('Shared invented words');
    expect(await seen(s.self2)).toContain('Draft invented words');
    expect(await seen(s.mgr)).toContain('Shared invented words');
    for (const ctx of [s.self, s.mgr]) expect(await seen(ctx)).not.toMatch(/Draft invented words|Negotiation/);
    expect(await seen(s.a), 'the administrator reads both, as before').toMatch(/Draft invented words/);
    const companyAdmin: SessionContext = { ...s.a, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: s.companyId }] };
    for (const ctx of [companyAdmin, s.mgr, s.self]) expect(await eventWords(ctx)).toBe(false);
    const groupSuper: SessionContext = { ...s.a, roles: ['super_admin'], grants: [{ role: 'super_admin', companyId: null }] };
    expect(await eventWords(groupSuper), 'the event is there, and only its readers changed').toBe(true);
    const statuses = await reader.withTenant(s.a, (tx) => tx.execute<{ employment_id: string; status: string }>(sql`select employment_id, status from app.onehr_plan_reminder_status(${s.cycleId}::uuid)`));
    expect(Object.fromEntries(statuses.map((r) => [r.employment_id, r.status]))).toEqual({ [s.sharer.employmentId]: 'shared', [s.drafter.employmentId]: 'draft' });

    await migrate(db.db, { migrationsFolder: 'db/migrations' });
    expect(await ledger()).toEqual(applied);
    expect(await held()).toEqual(old);
    expect(await kinds()).toEqual(['tc']);
  } finally {
    if (app) await app.client.end();
    if (target) await target.client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
    rmSync(before, { recursive: true, force: true });
  }
}, 420_000);
