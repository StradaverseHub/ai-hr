/** Migrations 12110, 12120 and 12140: every way the app reads or changes 360 panel rows, and the rating record, timed with EXPLAIN ANALYZE as ai_hr_app
 * on the 71-company / 1,000-employment scale fixture: one group cycle with a review for every active employee and
 * RATERS raters each, plus a cycle of one company. The statements are the services' own, captured as they are sent.
 * Personas: super (super admin), group / multi / single (HR administrators), a line manager with REPORTS reports, a rater. */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { publishWorkforceCapabilities } from '../deploy/access/publish-workforce-capabilities';
import framework from '../packs/performance/onehr/framework.json';
import { defaultPolicy } from '../packs/performance/onehr/model';
import { changePanelMember, lockPanelMember, panelMembers } from '../packs/performance/onehr/panel-membership';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { isIdentityStatement, observeStatements, type Captured } from './helpers/statement-observer';
import { explainSteady } from './helpers/steady-explain';

const RATERS = 8;
const REPORTS = 12;
/** Ceilings per statement on the CI runner, EXPLAIN ANALYZE overhead included; buffers are of the whole statement.
 * The house limits of the other policy timing tests: a slow read is changed, never its limit. */
const PLAN_LIMITS = {
  list: { executionMs: 300, planningMs: 300, buffers: 20_000 },
  one: { executionMs: 100, planningMs: 300, buffers: 5_000 },
  write: { executionMs: 100, planningMs: 300, buffers: 5_000 },
} as const;

let b: Base;
let fixture: ScaleFixture;
let superAdmin: SessionContext, manager: SessionContext, rater: SessionContext;
let groupCycle: string, companyCycle: string, reviews: number, companyReviews: number;
/** A review of the line manager's report, inside the single administrator's company, and three of its rows. */
let review: string, openRow: string, submittedRow: string, archivedRow: string, raterOpenRow: string, freePeer: { id: string; name: string };
let subject: string;

type Row = Record<string, string>;
const personaOf = async (employmentId: string, role: 'employee' | 'manager'): Promise<SessionContext> => {
  const [e] = await owner.client<Row[]>`select person_id::text as person from employment where id=${employmentId}::uuid`;
  const [had] = await owner.client<Row[]>`select id::text from app_user where person_id=${e.person}::uuid limit 1`;
  const userId = had?.id ?? await createAppUser(b.tenantId, e.person, role);
  return { ...fixture.personas.single, userId, personId: e.person, roles: [role], grants: [{ role, companyId: null }] };
};

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  superAdmin = await entitledCtx(b, ['super_admin']);
  const inCompany = await owner.client<Row[]>`select e.id::text from employment e where e.company_id=${fixture.singleCompanyId}::uuid and e.id=any(${fixture.activeEmploymentIds}::uuid[])
    and not exists(select 1 from app_user u where u.person_id=e.person_id) order by e.id`;
  expect(inCompany.length, 'the one company has enough people').toBeGreaterThan(3);
  const managerId = inCompany[0].id, raterId = inCompany[1].id;
  subject = inCompany[2].id;
  manager = await personaOf(managerId, 'manager');
  rater = await personaOf(raterId, 'employee');
  const policy = JSON.stringify(defaultPolicy(framework as never));
  await owner.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role=replica`);
    const cycle = async (companyId: string | null, name: string) => {
      const [c] = await tx.insert(schema.reviewCycle).values({ tenantId: b.tenantId, companyId, name, periodStart: '2027-01-01', periodEnd: '2027-12-31', status: 'open', ratingScale: {} } as never).returning({ id: schema.reviewCycle.id });
      await tx.execute(sql`insert into performance_onehr_cycle(cycle_id,tenant_id,policy) values(${c.id}::uuid,${b.tenantId}::uuid,${policy}::text::jsonb)`);
      return c.id;
    };
    groupCycle = await cycle(b.companyId, 'Fictional group cycle');
    companyCycle = await cycle(fixture.singleCompanyId, 'Fictional company cycle');
    const active = sql`select e.id,row_number() over(order by e.id)-1 n,count(*) over() total,e.company_id from employment e where e.id=any(${sql.param(fixture.activeEmploymentIds)}::uuid[])`;
    for (const cycleId of [groupCycle, companyCycle]) {
      const only = cycleId === companyCycle ? sql`and p.company_id=${fixture.singleCompanyId}::uuid` : sql``;
      await tx.execute(sql`with p as (${active}),mine as (select id from p where company_id=${fixture.singleCompanyId}::uuid and id not in(${managerId}::uuid,${raterId}::uuid) order by id=${subject}::uuid desc,id limit ${REPORTS}::int)
        insert into performance_review(tenant_id,cycle_id,employment_id,reviewer_employment_id,status)
        select ${b.tenantId}::uuid,${cycleId}::uuid,p.id,case when p.id in(select id from mine) then ${managerId}::uuid else (select q.id from p q where q.n=(p.n+20)%p.total) end,'not_started' from p where true ${only}`);
      await tx.execute(sql`insert into performance_onehr_review(review_id,tenant_id,cycle_id,employment_id,company_id,grade)
        select r.id,r.tenant_id,r.cycle_id,r.employment_id,e.company_id,'14' from performance_review r join employment e on e.id=r.employment_id where r.cycle_id=${cycleId}::uuid`);
      await tx.execute(sql`insert into performance_assessment_participation(tenant_id,cycle_id,employment_id,eligible_at_open,reason)
        select tenant_id,cycle_id,employment_id,true,'confirmed' from performance_review where cycle_id=${cycleId}::uuid`);
      // Every review's raters: its RATERS neighbours by number, the first of the subject's being the rater persona.
      await tx.execute(sql`with p as (${active}),pairs as (select r.id review_id,r.employment_id subject_id,q.id peer_id,k.k from performance_review r join p on p.id=r.employment_id
          cross join generate_series(1,${RATERS}::int) k(k) join p q on q.n=(p.n+k.k)%p.total where r.cycle_id=${cycleId}::uuid),
        fixed as (select review_id,subject_id,case when subject_id=${subject}::uuid and k=1 then ${raterId}::uuid else peer_id end peer_id,k from pairs),
        f as (insert into peer_feedback_request(tenant_id,review_id,subject_employment_id,peer_employment_id,subject_name,peer_name,cycle_name,requested_by_user_id,status)
          select distinct on(review_id,peer_id) ${b.tenantId}::uuid,review_id,subject_id,peer_id,'Fictional subject','Fictional rater','Fictional cycle',${superAdmin.userId}::uuid,'pending' from fixed order by review_id,peer_id,k
          returning id,tenant_id,review_id,subject_employment_id,peer_employment_id)
        insert into performance_onehr_panel(request_id,tenant_id,review_id,subject_employment_id,peer_employment_id,relationship)
        select id,tenant_id,review_id,subject_employment_id,peer_employment_id,'peer' from f`);
    }
    // Of each review's rows: one left out, half submitted with answers, the rest waiting. The rater persona's stay waiting.
    await tx.execute(sql`with n as (select request_id,row_number() over(partition by review_id order by request_id) k from performance_onehr_panel where peer_employment_id<>${raterId}::uuid)
      update performance_onehr_panel p set archived_at=case when n.k=1 then now() end,archive_reason=case when n.k=1 then 'Fictional reason' end,
       submitted_at=case when n.k between 2 and 5 then now() end,answers=case when n.k between 2 and 5 then jsonb_build_object('a1',4,'a2',5) end,remark=case when n.k between 2 and 5 then 'Fictional remark' else '' end
      from n where n.request_id=p.request_id and n.k<=5`);
    // Every review signed off once.
    await tx.execute(sql`insert into performance_assessment_rating_record(review_id,tenant_id,snapshot,last_event)
      select review_id,tenant_id,jsonb_build_object('name','Invented Person '||left(review_id::text,8),'company','Invented Company','selfScore',3,'managerScore',3,'leadershipScore',17.5,'leadershipMax',35,'submitted',4,'valid',true,
        'potentialScore',30,'potentialMax',37.5,'potential360Pct',50,'potentialBasis','combined','computedPotential','High','potential','High','potentialSource','calculated'),'f360_submit'
      from performance_onehr_review where cycle_id in(${groupCycle}::uuid,${companyCycle}::uuid) on conflict(review_id) do nothing`);
  });
  await pinAccess();
  await owner.client.unsafe(`analyze public.performance_assessment_rating_record, public.performance_onehr_result, public.performance_onehr_panel, public.peer_feedback_request, public.performance_review, public.performance_onehr_review,
    public.performance_onehr_cycle, public.review_cycle, public.performance_assessment_participation, public.employment, public.app_user, public.domain_event`);
  const count = async (id: string) => (await owner.client<{ n: number }[]>`select count(*)::int n from performance_review where cycle_id=${id}::uuid`)[0].n;
  reviews = await count(groupCycle);
  companyReviews = await count(companyCycle);
  [{ id: review }] = await owner.client<Row[]>`select id::text from performance_review where cycle_id=${companyCycle}::uuid and employment_id=${subject}::uuid`;
  const row = async (where: string) => (await owner.client.unsafe<Row[]>(`select request_id::text id from performance_onehr_panel where review_id='${review}' and ${where} order by request_id limit 1`))[0].id;
  raterOpenRow = await row(`peer_employment_id='${raterId}'`);
  openRow = await row(`submitted_at is null and archived_at is null and peer_employment_id<>'${raterId}'`);
  submittedRow = await row('submitted_at is not null');
  archivedRow = await row('archived_at is not null');
  [freePeer] = await owner.client<{ id: string; name: string }[]>`select e.id::text,'Fictional newcomer' as name from employment e where e.id=any(${fixture.activeEmploymentIds}::uuid[]) and e.id<>${subject}::uuid
    and not exists(select 1 from performance_onehr_panel p where p.review_id=${review}::uuid and p.peer_employment_id=e.id) order by e.id limit 1`;
}, 600_000);
afterAll(async () => {
  try { await restoreAccess(); } finally { await closeAll(); }
});

/** The read steps' modes as staging runs them. */
const STAGING_STEPS: Record<string, 'legacy' | 'shadow' | 'precomputed'> = {
  p1_tax_reader_guards: 'precomputed', p2_admin_companies: 'precomputed', p3_own_payslips: 'precomputed', p4_history_filter: 'precomputed',
  f_history_summary: 'precomputed', employment_admin_companies: 'precomputed', person_admin_companies: 'precomputed',
  audit_filter_anchors: 'precomputed', workforce_company_access: 'precomputed', admin_scope_memo: 'shadow',
};
const CAPABILITIES = ['workforce.view', 'workforce.maintain', 'profile.review'];
type Trust = { tenant_id: string; step: string; trusted: boolean; last_compared_at: Date | null; last_users: number; last_difference_count: string };
let prior: { capabilities: { id: string; supported: boolean; bindings: unknown }[]; steps: { step: string; mode: string }[]; precompute: string; trust: Trust[] } | undefined;

async function pinAccess() {
  prior = {
    capabilities: await owner.client<{ id: string; supported: boolean; bindings: unknown }[]>`select id,supported,bindings from access_capability where id=any(${CAPABILITIES}::text[]) order by id`,
    steps: await owner.client<{ step: string; mode: string }[]>`select step,mode from payroll_read_access_control order by step`,
    precompute: (await owner.client<{ mode: string }[]>`select mode from access_precompute_control where singleton`)[0].mode,
    trust: await owner.client<Trust[]>`select tenant_id::text,step,trusted,last_compared_at,last_users,last_difference_count from payroll_read_access_tenant where tenant_id=${b.tenantId}::uuid`,
  };
  await owner.client`update access_capability set supported=false,bindings='[]'::jsonb where id=any(${CAPABILITIES}::text[])`;
  await publishWorkforceCapabilities(owner.client);
  await owner.client`select app.access_precompute_set_mode('precomputed')`;
  const verified = await owner.client<Record<string, unknown>[]>`select * from app.access_effective_company_verify(${b.tenantId}::uuid)`;
  expect(verified[0], 'the stored company access is clean').toMatchObject({ closure_missing: 0, closure_extra: 0, rows_missing: 0, rows_extra: 0, trusted: true });
  for (const [step, mode] of Object.entries(STAGING_STEPS)) await owner.client`select app.payroll_read_access_set_mode(${step},${mode})`;
  const [compared] = await owner.client<{ r: Record<string, unknown> }[]>`select app.payroll_read_access_compare('workforce_company_access',${b.tenantId}::uuid) as r`;
  expect(compared.r, 'workforce_company_access compares clean, so it serves the tenant').toMatchObject({ valuesDiffer: 0, raisesDiffer: 0, storedDiffer: 0, trusted: true });
  const steps = await owner.client<{ step: string; mode: string }[]>`select step,mode from payroll_read_access_control order by step`;
  expect(Object.fromEntries(steps.map((r) => [r.step, r.mode])), 'every read step in its staging mode').toEqual(STAGING_STEPS);
}
/** Exactly the state before pinAccess, so later files in this worker are unaffected. */
async function restoreAccess() {
  if (!prior) return;
  const p = prior;
  prior = undefined;
  for (const c of p.capabilities) await owner.client`update access_capability set supported=${c.supported},bindings=${JSON.stringify(c.bindings)}::text::jsonb where id=${c.id}`;
  for (const s of p.steps) await owner.client`select app.payroll_read_access_set_mode(${s.step},${s.mode})`;
  await owner.client`select app.access_precompute_set_mode(${p.precompute})`;
  await owner.client`delete from payroll_read_access_tenant where tenant_id=${b.tenantId}::uuid`;
  for (const t of p.trust)
    await owner.client`insert into payroll_read_access_tenant(tenant_id,step,trusted,last_compared_at,last_users,last_difference_count)
      values(${t.tenant_id}::uuid,${t.step},${t.trusted},${t.last_compared_at},${t.last_users},${t.last_difference_count})`;
}

type PlanNode = {
  'Node Type': string; 'Relation Name'?: string; 'Index Name'?: string; 'Subplan Name'?: string; 'Actual Rows'?: number; 'Actual Loops'?: number;
  'Shared Hit Blocks'?: number; 'Shared Read Blocks'?: number; Filter?: string; 'Index Cond'?: string; Plans?: PlanNode[];
};
type Explained = { plan: PlanNode; executionMs: number; planningMs: number; profile: { role: string; bypass: boolean; rowSecurity: string; jit: string } };
const nodes = (n: PlanNode): PlanNode[] => [n, ...(n.Plans ?? []).flatMap(nodes)];

/** The second run: the first fills the cache. */
const explainWarm = (identity: Captured, statement: Captured) => explainSteady<PlanNode>(identity, statement);
function statementOf(observed: { statements: Captured[] }, match: RegExp): { identity: Captured; statement: Captured } {
  const index = observed.statements.findIndex((s) => match.test(s.sql));
  expect(index, `a statement matching ${match}`).toBeGreaterThan(0);
  const identity = [...observed.statements.slice(0, index)].reverse().find((s) => isIdentityStatement(s.sql));
  expect(identity, 'its identity statement').toBeTruthy();
  return { identity: identity!, statement: observed.statements[index] };
}
/** Holds one captured statement to its ceilings. A function scan reports the function's own time and buffers. */
function expectBounded(label: string, kind: keyof typeof PLAN_LIMITS, explained: Explained) {
  const buffers = (explained.plan['Shared Hit Blocks'] ?? 0) + (explained.plan['Shared Read Blocks'] ?? 0);
  console.log('POLICY_TIMING_12120 ' + JSON.stringify({ label, kind, executionMs: Math.round(explained.executionMs * 100) / 100, planningMs: Math.round(explained.planningMs * 100) / 100, buffers,
    slowest: nodes(explained.plan).slice(0, 6).map((n) => ({ node: n['Node Type'], relation: n['Relation Name'] ?? n['Index Name'] ?? null, rows: n['Actual Rows'] ?? 0, loops: n['Actual Loops'] ?? 0 })) }));
  expect.soft(explained.profile, `${label} runs as the application role under row security`).toEqual({ role: 'ai_hr_app', bypass: false, rowSecurity: 'on', jit: 'off' });
  expect.soft(explained.executionMs, `${label}: execution ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].executionMs);
  expect.soft(explained.planningMs, `${label}: planning ms`).toBeLessThanOrEqual(PLAN_LIMITS[kind].planningMs);
  expect.soft(buffers, `${label}: shared buffers`).toBeLessThanOrEqual(PLAN_LIMITS[kind].buffers);
}
type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];
/** Runs `work` as the persona, then times the one statement of it that matches. The run is rolled back when `undo`. */
const UNDO = new Error('undone on purpose');
async function time<T>(label: string, kind: keyof typeof PLAN_LIMITS, ctx: SessionContext, match: RegExp, work: (tx: Tx) => PromiseLike<T>, undo = false): Promise<T> {
  let result: T;
  const observed = await observeStatements(() => withTenant(ctx, async (tx) => { result = await work(tx); if (undo) throw UNDO; }).catch((error) => { if (error !== UNDO) throw error; }));
  const { identity, statement } = statementOf(observed, match);
  expectBounded(label, kind, await explainWarm(identity, statement));
  return result!;
}
const admins = (): [string, SessionContext][] => [['super', superAdmin], ['group', fixture.personas.group], ['multi', fixture.personas.multi], ['single', fixture.personas.single]];
const rowsOf = (r: unknown) => [...(r as Iterable<Record<string, unknown>>)];

describe('360 panel rows at group scale (71 companies, 1,000 employments)', () => {
  it('has the volume it claims', async () => {
    expect(fixture.companyIds).toHaveLength(71);
    expect(reviews).toBeGreaterThan(800);
    const [n] = await owner.client<{ n: number; answered: number }[]>`select count(*)::int n,count(answers)::int answered from performance_onehr_panel`;
    expect(n.n).toBeGreaterThan(reviews * (RATERS - 1));
    expect(n.answered).toBeGreaterThan(n.n / 3);
  });

  it('who is on the panels: every review, one cycle, one review', async () => {
    for (const [label, ctx] of admins()) {
      const all = await time(`every review | ${label}`, 'list', ctx, /onehr_panel_members/, (tx) => tx.select().from(panelMembers(tx)));
      const cycle = await time(`one cycle | ${label}`, 'list', ctx, /onehr_panel_members/, (tx) => tx.select().from(panelMembers(tx, { cycleId: groupCycle })));
      const one = await time(`one review | ${label}`, 'one', ctx, /onehr_panel_members/, (tx) => tx.select().from(panelMembers(tx, [review])));
      console.log('POLICY_ROWS_12120 ' + JSON.stringify({ label, all: all.length, cycle: cycle.length, one: one.length }));
      expect(one.length, `${label} sees the review's panel`).toBeGreaterThanOrEqual(RATERS - 1);
      expect(all.length, `${label} sees at least the company's cycle`).toBeGreaterThan(companyReviews * (RATERS - 2));
      if (label !== 'single') expect(cycle.length, `${label} sees the group cycle`).toBeGreaterThan(reviews * (RATERS - 2));
    }
  }, 300_000);

  it('the rows of one review read directly', async () => {
    for (const [label, ctx] of admins()) {
      const direct = await time(`direct read of one review | ${label}`, 'one', ctx, /from "performance_onehr_panel"/i, (tx) => tx.select().from(schema.onehrPanel).where(eq(schema.onehrPanel.reviewId, review)));
      if (label === 'super') { expect(direct.length).toBeGreaterThan(0); expect(direct.every((r) => r.submittedAt)).toBe(true); } else expect(direct, label).toEqual([]);
    }
  }, 300_000);

  it('the rating records of one cycle, and the reviews the reader takes part in', async () => {
    for (const [label, ctx] of admins()) {
      const records = rowsOf(await time(`rating records | ${label}`, 'list', ctx, /onehr_rating_records/, (tx) => tx.execute(sql`select * from app.onehr_rating_records(${groupCycle}::uuid)`)));
      if (label !== 'single') expect(records.length, `${label} reads the group cycle's records`).toBeGreaterThan(reviews / 2);
      await time(`own part | ${label}`, 'list', ctx, /onehr_panel_party_reviews/, (tx) => tx.execute(sql`select * from app.onehr_panel_party_reviews(${groupCycle}::uuid)`));
    }
    const mine = rowsOf(await time('own part | manager', 'list', manager, /onehr_panel_party_reviews/, (tx) => tx.execute(sql`select * from app.onehr_panel_party_reviews(${groupCycle}::uuid)`)));
    expect(mine.length).toBeGreaterThanOrEqual(REPORTS);
  }, 300_000);

  it('the whole table read directly', async () => {
    for (const [label, ctx] of [...admins(), ['manager', manager], ['rater', rater]] as [string, SessionContext][])
      await time(`direct count | ${label}`, 'list', ctx, /count\(\*\)/, (tx) => tx.select({ n: sql<number>`count(*)::int` }).from(schema.onehrPanel));
  }, 300_000);

  it('the line manager reads their report\'s panel', async () => {
    const rows = rowsOf(await time('manager panel | manager', 'one', manager, /onehr_manager_panel/, (tx) => tx.execute(sql`select * from app.onehr_manager_panel(${review}::uuid)`)));
    expect(rows.length).toBeGreaterThanOrEqual(RATERS - 1);
  }, 300_000);

  it('the rater reads the cards waiting for them', async () => {
    const own = await time('waiting cards | rater', 'one', rater, /onehr_feedback_card/, (tx) => tx.select({ id: schema.onehrPanel.requestId, card: sql<unknown>`app.onehr_feedback_card(${schema.onehrPanel.requestId})` })
      .from(schema.onehrPanel).where(and(isNull(schema.onehrPanel.submittedAt), isNull(schema.onehrPanel.archivedAt))));
    expect(own.map((r) => r.id)).toContain(raterOpenRow);
    const one = await time('one card | rater', 'one', rater, /from "performance_onehr_panel"/i, (tx) => tx.select().from(schema.onehrPanel).where(eq(schema.onehrPanel.requestId, raterOpenRow)));
    expect(one).toHaveLength(1);
  }, 300_000);

  it('the writes: a new rater, an answer, and an administrator\'s lock and changes', async () => {
    for (const [label, ctx] of [...admins(), ['manager', manager]] as [string, SessionContext][]) {
      // The request the row belongs to, as the service writes it just before.
      const [request] = await owner.db.insert(schema.peerFeedbackRequest).values({ tenantId: b.tenantId, reviewId: review, subjectEmploymentId: subject, peerEmploymentId: freePeer.id, subjectName: 'Fictional subject', peerName: freePeer.name, cycleName: 'Fictional cycle', requestedByUserId: ctx.userId } as never).returning({ id: schema.peerFeedbackRequest.id });
      try {
        await time(`blank insert | ${label}`, 'write', ctx, /insert into "performance_onehr_panel"/i, (tx) => tx.insert(schema.onehrPanel).values({ requestId: request.id, tenantId: b.tenantId, reviewId: review, subjectEmploymentId: subject, peerEmploymentId: freePeer.id, relationship: 'peer' } as never), true);
      } finally { await owner.db.delete(schema.peerFeedbackRequest).where(eq(schema.peerFeedbackRequest.id, request.id)); }
    }
    const saved = await time('submit | rater', 'write', rater, /update "performance_onehr_panel"/i, (tx) => tx.update(schema.onehrPanel).set({ answers: { a1: 4 }, remark: 'Fictional remark', submittedAt: new Date() }).where(eq(schema.onehrPanel.requestId, raterOpenRow)).returning({ id: schema.onehrPanel.requestId }), true);
    expect(saved).toHaveLength(1);
    for (const [label, ctx] of admins()) {
      await time(`lock | ${label}`, 'write', ctx, /onehr_admin_panel_lock/, (tx) => lockPanelMember(tx, review, openRow), true);
      await time(`archive | ${label}`, 'write', ctx, /onehr_admin_panel_member/, (tx) => changePanelMember(tx, openRow, 'archive', null, 'Fictional reason'), true);
      await time(`restore | ${label}`, 'write', ctx, /onehr_admin_panel_member/, (tx) => changePanelMember(tx, archivedRow, 'restore'), true);
      await time(`reset | ${label}`, 'write', ctx, /onehr_admin_panel_member/, (tx) => changePanelMember(tx, submittedRow, 'reset', null, 'Fictional reason'), true);
    }
  }, 300_000);

  /** 12110's function asks once for the statement; this is the rule it replaced, asked of every review. Last, so its rows time nothing. */
  it('an administrator holds exactly the reviews the per-review rule gave', async () => {
    const F = fixture, single = F.singleCompanyId;
    const mixed = await owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role=replica`);
      const [c] = await tx.insert(schema.reviewCycle).values({ tenantId: b.tenantId, companyId: single, name: 'Fictional mixed cycle', periodStart: '2027-01-01', periodEnd: '2027-12-31', status: 'open', ratingScale: {} } as never).returning({ id: schema.reviewCycle.id });
      await tx.execute(sql`insert into performance_onehr_cycle(cycle_id,tenant_id,policy) values(${c.id}::uuid,${b.tenantId}::uuid,${JSON.stringify(defaultPolicy(framework as never))}::text::jsonb)`);
      await tx.execute(sql`insert into performance_review(tenant_id,cycle_id,employment_id,reviewer_employment_id,status)
        select ${b.tenantId}::uuid,${c.id}::uuid,e.id,${subject}::uuid,'not_started' from employment e where e.id=any(${sql.param(F.activeEmploymentIds)}::uuid[])`);
      // Half of the single company's people were in another company when their review was opened.
      await tx.execute(sql`insert into performance_onehr_review(review_id,tenant_id,cycle_id,employment_id,company_id,grade)
        select r.id,r.tenant_id,r.cycle_id,r.employment_id,case when e.company_id=${single}::uuid and row_number() over(partition by e.company_id order by e.id)%2=0 then ${b.companyId}::uuid else e.company_id end,'14'
        from performance_review r join employment e on e.id=r.employment_id where r.cycle_id=${c.id}::uuid`);
      await tx.execute(sql`with f as (insert into peer_feedback_request(tenant_id,review_id,subject_employment_id,peer_employment_id,subject_name,peer_name,cycle_name,requested_by_user_id,status)
          select r.tenant_id,r.id,r.employment_id,(select e.id from employment e where e.id=any(${sql.param(F.activeEmploymentIds)}::uuid[]) and e.id<>r.employment_id order by e.id limit 1),'Fictional subject','Fictional rater','Fictional cycle',${superAdmin.userId}::uuid,'pending'
          from performance_review r where r.cycle_id=${c.id}::uuid returning id,tenant_id,review_id,subject_employment_id,peer_employment_id)
        insert into performance_onehr_panel(request_id,tenant_id,review_id,subject_employment_id,peer_employment_id,relationship) select id,tenant_id,review_id,subject_employment_id,peer_employment_id,'peer' from f`);
      return c.id;
    });
    const [other] = await owner.client<Row[]>`select id::text from employment where id=any(${F.activeEmploymentIds}::uuid[]) and company_id<>${single}::uuid and company_id<>${b.companyId}::uuid order by id limit 1`;
    /** A new person of the group company, holding `role` on `companyId`; `leads` reports to them. */
    const persona = async (role: string, companyId: string | null, leads?: string): Promise<SessionContext> => {
      const [p] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: 'Fictional holder', primaryEmail: `${crypto.randomUUID()}@fixture.test` }).returning({ id: schema.person.id });
      const [e] = await owner.db.insert(schema.employment).values({ tenantId: b.tenantId, personId: p.id, companyId: b.companyId, employeeCode: `FX-${p.id.slice(0, 8)}`, hiredOn: '2020-01-01' }).returning({ id: schema.employment.id });
      const userId = await createAppUser(b.tenantId, p.id, 'employee');
      await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: userId, companyId, role: role as 'hr_admin' });
      if (leads) await owner.db.insert(schema.reportingLine).values({ tenantId: b.tenantId, subordinateEmploymentId: leads, managerEmploymentId: e.id, lineType: 'administrative', validFrom: '2020-01-01' });
      return { ...F.personas.single, userId, personId: p.id, roles: [role] as SessionContext['roles'], grants: [{ role, companyId }] as SessionContext['grants'] };
    };
    const people: [string, SessionContext][] = [...admins(), ['manager', manager], ['rater', rater],
      ['pay partner, company', await persona('performance_comp_partner', single)], ['pay partner, group', await persona('performance_comp_partner', null)],
      ['performance partner, company', await persona('performance_partner', single)], ['single who also leads elsewhere', await persona('hr_admin', single, other.id)]];
    const wanted = (await owner.client<Row[]>`select id::text from performance_review where cycle_id=any(${[mixed, companyCycle]}::uuid[])`).map((r) => r.id);
    await owner.client.unsafe(`create function app.test_panel_admin_reviews_each(wanted uuid[]) returns table(review_id uuid) language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
      select r.id from public.performance_review r where r.tenant_id=app.current_tenant_id() and r.id=any(wanted)
       and exists(select 1 from public.performance_onehr_panel a where a.review_id=r.id and a.tenant_id=r.tenant_id) and app.onehr_cycle_admin(r.cycle_id)
       and not exists(select 1 from public.employment e where e.id=r.employment_id and e.tenant_id=app.current_tenant_id() and app.is_self_person(e.person_id))
       and (app.can_see_employment(r.employment_id) or app.can_admin_perfcomp_employment(r.employment_id) or app.onehr_partner_panel_request(r.id,r.employment_id)) $$;
      grant execute on function app.test_panel_admin_reviews_each(uuid[]) to ai_hr_app`);
    const held: Record<string, number> = {};
    try {
      for (const [label, ctx] of people) {
        const ids = (q: ReturnType<typeof sql>) => withTenant(ctx, async (tx) => rowsOf(await tx.execute(q)).map((r) => String(r.id)).sort());
        const each = await ids(sql`select review_id::text id from app.test_panel_admin_reviews_each(${sql.param(wanted)}::uuid[])`);
        const now = await ids(sql`select distinct review_id::text id from app.onehr_panel_members(${sql.param(wanted)}::uuid[])`);
        expect(now, label).toEqual(each);
        // Asked for by cycle, the same reviews.
        for (const cycle of [mixed, companyCycle]) {
          const inCycle = (await owner.client<Row[]>`select id::text from performance_review where cycle_id=${cycle}::uuid`).map((r) => r.id);
          expect(await ids(sql`select distinct review_id::text id from app.onehr_panel_members(null::uuid[],${cycle}::uuid)`), `${label}, by cycle`).toEqual(each.filter((id) => inCycle.includes(id)));
        }
        held[label] = now.length;
      }
    } finally { await owner.client.unsafe('drop function app.test_panel_admin_reviews_each(uuid[])'); }
    // The table's own read rule asks once a statement; the same rule asked of every row gives the same cards.
    const sample = (await owner.client<Row[]>`(select distinct a.review_id::text id from performance_onehr_panel a join employment e on e.id=a.peer_employment_id where e.person_id=${rater.personId!}::uuid limit 12)
      union (select distinct review_id::text from performance_onehr_panel where submitted_at is not null order by 1 limit 12) union select ${review}::text
      union (select id::text from performance_review where cycle_id=${mixed}::uuid order by id limit 12)`).map((r) => r.id);
    const cards = async () => { const out: Record<string, string[]> = {}; for (const [label, ctx] of people) out[label] = await withTenant(ctx, async (tx) => rowsOf(await tx.execute(sql`select request_id::text id from performance_onehr_panel where review_id=any(${sql.param(sample)}::uuid[])`)).map((r) => String(r.id)).sort()); return out; };
    const once = await cards();
    const [kept] = await owner.client<{ rule: string }[]>`select pg_get_expr(polqual,polrelid) rule from pg_policy where polname='onehr_panel_read'`;
    try {
      await owner.client.unsafe(`alter policy onehr_panel_read on performance_onehr_panel using(tenant_id=app.current_tenant_id() and not exists(select 1 from employment sub where sub.id=subject_employment_id and app.is_self_person(sub.person_id))
        and ((submitted_at is not null and exists(select 1 from app.current_grants() g where g.role='super_admin') and app.onehr_cycle_admin((select cycle_id from performance_review where id=review_id))) or app.onehr_feedback_card(request_id) is not null))`);
      expect(once).toEqual(await cards());
    } finally { await owner.client.unsafe(`alter policy onehr_panel_read on performance_onehr_panel using(${kept.rule})`); }
    console.log('POLICY_CARDS_12120 ' + JSON.stringify(Object.fromEntries(Object.entries(once).map(([k, v]) => [k, v.length]))));
    expect(once.super.length).toBeGreaterThan(0);
    expect(once.rater.length).toBeGreaterThan(0);
    expect(once.single).toEqual([]);
    console.log('POLICY_HELD_12110 ' + JSON.stringify({ wanted: wanted.length, held }));
    expect(held.manager).toBe(0);
    expect(held.rater).toBe(0);
    expect(held.super).toBe(wanted.length);
    expect(held.single, 'some held, others not').toBeGreaterThan(0);
    expect(held.single).toBeLessThan(wanted.length);
    expect(held['single who also leads elsewhere'], 'the one they lead in another company').toBe(held.single + 1);
    expect(held['pay partner, company']).toBeGreaterThan(0);
    expect(held['performance partner, company'], 'not the reviews opened in another company').toBeGreaterThan(0);
    expect(held['performance partner, company']).toBeLessThan(held['pay partner, company']);
  }, 300_000);
});
