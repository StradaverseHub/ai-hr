/** Read cost of migration 10830 (superiors up to the fifth level) on the fictional 71-company / 1,000-employment group.
 *
 * 781 employees stand in one reporting tree, five to each superior and four levels deep, so the person at the top is the
 * fourth person above 625 of them. The first 500, from the top down, work in one company; the others across the group. Every
 * employee has fifteen decided requests and one waiting.
 *
 * Home, the bell, the phone and the Approvals page ask `app.leave_waiting_outside` for every signed-in employee, so:
 *  - nobody:   an ordinary employee pays next to nothing, whether or not workflows use the higher levels;
 *  - top:      while no waiting step asks beyond the first level, the person at the top pays for their five reports, not for
 *              the tree; once steps do, for what is below them;
 *  - middle:   a superior in the middle, for the people below them;
 *  - standIn:  the stand-in of the person at the top, whose cover is asked about the employee and everybody between.
 * The rows are counted apart from the functions, from the tree itself. Each figure is EXPLAIN (ANALYZE, BUFFERS) of the
 * statement in the application role, warm, printed as one `LEAVE_LEVELS_TIMING {json}` line. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture } from './helpers/ai-centre-scale-fixture';

const NODES = 781, HOME = 500, WIDTH = 5;
type Node = { id: string; person_id: string; company_id: string };
let b: Base, tree: Node[];
let nobody: SessionContext, top: SessionContext, middle: SessionContext, standIn: SessionContext;
const parent = (i: number) => Math.floor((i - 1) / WIDTH);
/** The places on the way up from a node, itself first, the top last. */
const way = (i: number): number[] => (i === 0 ? [0] : [i, ...way(parent(i))]);
const leaves = () => tree.map((_, i) => i).filter((i) => way(i).length === 5);
const login = async (node: Node): Promise<SessionContext> => {
  const userId = await createAppUser(b.tenantId, node.person_id, 'employee');
  return { tenantId: b.tenantId, userId, personId: node.person_id, roles: ['employee'], entitlements: harnessSnapshot(b.tenantId) };
};
const uuids = (ids: string[]) => sql`${`{${ids.join(',')}}`}::uuid[]`;

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase();
  const scale = await buildScaleFixture(b, { employments: 1000, events: 200 });
  await owner.db.execute(sql`delete from reporting_line where tenant_id=${b.tenantId}::uuid`);
  const people = [...await owner.db.execute<Node>(sql`select e.id,e.person_id,e.company_id from employment e where e.tenant_id=${b.tenantId}::uuid and e.terminated_on is null and e.voided_at is null
    and not exists(select 1 from app_user u where u.person_id=e.person_id) order by e.id limit ${NODES + 2}`)];
  expect(people).toHaveLength(NODES + 2);
  tree = people.slice(0, NODES);
  // A company with none under it. A superior in a parent company sees their people in its subsidiaries in the ordinary way (7240),
  // so with a home drawn by chance the number that comes through the turn depended on which company it was.
  const home = scale.operatingCompanyIds[0]!, [cover, ordinary] = people.slice(NODES);
  const homely = [...tree.slice(0, HOME), cover!];
  await owner.db.execute(sql`update employment set company_id=${home}::uuid where id=any(${uuids(homely.map((n) => n.id))})`);
  for (const node of homely) node.company_id = home;
  await owner.db.execute(sql`insert into reporting_line(tenant_id,subordinate_employment_id,manager_employment_id,line_type,valid_from)
    select ${b.tenantId}::uuid,sub,mgr,'administrative',date '2024-01-01' from unnest(${uuids(tree.slice(1).map((n) => n.id))},${uuids(tree.slice(1).map((_, i) => tree[parent(i + 1)]!.id))}) as t(sub,mgr)`);
  top = await login(tree[0]!); middle = await login(tree[1]!); standIn = await login(cover!); nobody = await login(ordinary!);
  await owner.db.insert(schema.reportingLine).values({ tenantId: b.tenantId, subordinateEmploymentId: tree[0]!.id, managerEmploymentId: cover!.id, lineType: 'delegate', validFrom: '2024-01-01', reason: 'Fictional cover' });
  await owner.db.execute(sql`insert into leave_request(tenant_id,employment_id,leave_type_id,start_date,end_date,days,status,created_at)
    select ${b.tenantId}::uuid,e.id,${b.annualLeaveTypeId}::uuid,date '2027-01-04'+(n*7),date '2027-01-04'+(n*7),1,(case when n=0 then 'pending' else 'approved' end)::leave_request_status,now()-(n||' days')::interval
    from employment e cross join generate_series(0,15) n where e.tenant_id=${b.tenantId}::uuid and e.terminated_on is null and e.voided_at is null`);
  await owner.client.unsafe('analyze');
}, 300_000);
afterAll(closeAll);

/** Every waiting request of these places asks this level; the ones before it are gone. */
const ask = async (places: number[], kind: string) => {
  await owner.db.execute(sql`insert into leave_approval_step(tenant_id,leave_request_id,subject_employment_id,step_index,approver_kind,status)
    select q.tenant_id,q.id,q.employment_id,0,${kind},'pending' from leave_request q where q.status='pending' and q.employment_id=any(${uuids(places.map((i) => tree[i]!.id))})`);
  await owner.client.unsafe('analyze leave_approval_step');
};
type Plan = { 'Shared Hit Blocks'?: number; 'Shared Read Blocks'?: number; 'Actual Rows'?: number };
const measure = async (label: string, ctx: SessionContext, statement: ReturnType<typeof sql>) => {
  const run = () => withTenant(ctx, async (tx) => {
    const [row] = await tx.execute<Record<string, unknown>>(sql`explain (analyze,buffers,format json) ${statement}`);
    const [{ Plan: plan, 'Execution Time': executionMs }] = row!['QUERY PLAN'] as [{ Plan: Plan; 'Execution Time': number }];
    return { rows: plan['Actual Rows'] ?? 0, executionMs, buffers: (plan['Shared Hit Blocks'] ?? 0) + (plan['Shared Read Blocks'] ?? 0) };
  });
  await run();
  const runs = [await run(), await run(), await run()].sort((x, y) => x.executionMs - y.executionMs);
  console.log('LEAVE_LEVELS_TIMING ' + JSON.stringify({ label, ...runs[1] }));
  return runs[1]!;
};
const requests = sql`select * from app.leave_waiting_outside('leave.application')`;
const cancellations = sql`select * from app.leave_waiting_outside('leave.cancellation')`;

describe('what waits for a superior', () => {
  it('costs next to nothing while no workflow asks beyond the first level', async () => {
    const idle = await measure('nobody, levels unused', nobody, requests);
    expect([idle.rows, idle.buffers < 400, idle.executionMs < 25]).toEqual([0, true, true]);
    // Without a written level a request waits for the first person above: five for the top, all in their own company.
    const first = await measure('top, levels unused', top, requests);
    expect(first.rows).toBe(0);
    expect(first.executionMs).toBeLessThan(50);
    const other = await measure('top, cancellations, levels unused', top, cancellations);
    expect([other.rows, other.executionMs < 50]).toEqual([0, true]);
  }, 120_000);

  it('follows what is below the person once levels do, and an ordinary employee still pays next to nothing', async () => {
    const four = leaves();
    expect(four).toHaveLength(625);
    await ask(four, 'fourth_level_manager');
    // Seen in the ordinary way when everybody on the way works in the top's own company; otherwise through the turn.
    const elsewhere = four.filter((i) => way(i).some((place) => tree[place]!.company_id !== tree[0]!.company_id));
    expect(elsewhere.length).toBeGreaterThan(200);
    const all = await measure('top', top, requests);
    expect(all.rows).toBe(elsewhere.length);
    expect(all.executionMs).toBeLessThan(1_500);

    const idle = await measure('nobody', nobody, requests);
    expect([idle.rows, idle.buffers < 400, idle.executionMs < 25]).toEqual([0, true, true]);
    // The person below the top holds the third level of the same employees, which nothing here asks.
    const between = await measure('middle', middle, requests);
    expect(between.rows).toBe(0);
    expect(between.executionMs).toBeLessThan(500);

    const reached = four.filter((i) => way(i).slice(0, -1).every((place) => tree[place]!.company_id === tree[0]!.company_id));
    expect(reached.length).toBeGreaterThan(200);
    const covered = await measure('standIn', standIn, requests);
    expect(covered.rows).toBe(reached.length);
    expect(covered.executionMs).toBeLessThan(1_500);
  }, 120_000);

  it('walks up in one statement: one employee, and all 625', async () => {
    const four = leaves(), one = await measure('walk, one', top, sql`select * from app.leave_superiors(array[${tree[four[0]!]!.id}::uuid])`);
    expect([one.rows, one.executionMs < 25]).toEqual([4, true]);
    const all = await measure('walk, 625', top, sql`select * from app.leave_superiors(${uuids(four.map((i) => tree[i]!.id))})`);
    expect(all.rows).toBe(625 * 4);
    expect(all.executionMs).toBeLessThan(500);
    // Somebody of another company: the companies are drawn by chance, and one of the top's own is seen in the ordinary way instead.
    const target = tree[four.filter((i) => tree[i]!.company_id !== tree[0]!.company_id).at(-1)!]!;
    const [request] = await owner.db.execute<{ id: string }>(sql`select id from leave_request where status='pending' and employment_id=${target.id}::uuid`);
    const opened = await measure('top, one request', top, sql`select * from app.leave_requests_waiting_outside(${request!.id}::uuid,1)`);
    expect(opened.rows).toBe(1);
    expect(opened.executionMs).toBeLessThan(1_500);
  }, 120_000);

  // Board bf9cab9e, stage 2 (migration 10920): several steps of one request are open, so each request is looked at for each of them.
  it('a level that asks three superiors at once: each request once for each of them, within the same limits', async () => {
    const four = leaves();
    await owner.db.execute(sql`delete from leave_approval_step where tenant_id=${b.tenantId}::uuid`);
    await owner.db.execute(sql`insert into leave_approval_step(tenant_id,leave_request_id,subject_employment_id,step_index,approver_kind,status,level_index,open_together)
      select q.tenant_id,q.id,q.employment_id,k.n-1,k.kind,'pending',0,true from leave_request q cross join unnest(array['direct_manager','third_level_manager','fourth_level_manager']) with ordinality k(kind,n)
      where q.status='pending' and q.employment_id=any(${uuids(four.map((i) => tree[i]!.id))})`);
    await owner.client.unsafe('analyze leave_approval_step');
    // The people below `place` whom its holder does not see in the ordinary way: somebody on the way up to it works in another company.
    const unseen = (place: number) => four.filter((i) => way(i).includes(place)
      && way(i).slice(0, way(i).indexOf(place)).some((on) => tree[on]!.company_id !== tree[place]!.company_id));
    // The fourth of the five below the top: the third person above 125 employees, who all work across the group.
    const third = await login(tree[4]!);
    expect([unseen(0).length > 200, unseen(1).length, unseen(4).length > 100]).toEqual([true, 0, true]);
    for (const [label, ctx, rows] of [['top, at once', top, unseen(0).length], ['middle, at once', middle, 0], ['third above, at once', third, unseen(4).length]] as const) {
      const waiting = await measure(label, ctx, requests);
      expect([label, waiting.rows, waiting.executionMs < 1_500]).toEqual([label, rows, true]);
    }
    const listed = await measure('top, at once, the list', top, sql`select * from app.leave_requests_waiting_outside(null::uuid,200)`);
    expect([listed.rows, listed.executionMs < 3_000]).toEqual([200, true]);
    const idle = await measure('nobody, at once', nobody, requests);
    expect([idle.rows, idle.buffers < 400, idle.executionMs < 25]).toEqual([0, true, true]);
  }, 120_000);
});
