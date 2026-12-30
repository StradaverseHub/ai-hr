/**
 * Access-rule timing for migration 12080 (ADR 0181 rule 2) on the fictional 71-company scale fixture: a Group Chief's
 * group and its members, under the first rule text (a seat lookup and app.onehr_own_employment per row) and the current
 * one (every answer once per statement), and the same read by a group administrator, whom neither chief rule serves.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as s from '../db/schema';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { measureAgainWhenSlow } from './helpers/timing-retake';

const LIMITS = { executionMs: 300, planningMs: 200 };
const MEMBERS = 400;
const TODAY = "(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date";
/** The first rule text of 12080, kept here only to time it against the current one. */
const firstText = (column: string) => `tenant_id = app.current_tenant_id() AND EXISTS (SELECT 1 FROM performance_leader_seat s
  WHERE s.tenant_id = app.current_tenant_id() AND s.seat_type = 'group_chief' AND s.calibration_group_id = ${column}
   AND s.ended_at IS NULL AND s.valid_from <= ${TODAY} AND (s.valid_to IS NULL OR s.valid_to > ${TODAY})
   AND app.onehr_own_employment(s.holder_employment_id))`;
const RULES = [
  ['performance_calibration_group', 'performance_calibration_group_chief_read', 'performance_calibration_group.id'],
  ['performance_calibration_group_member', 'performance_calibration_group_member_chief_read', 'performance_calibration_group_member.group_id'],
] as const;

let b: Base;
let fixture: ScaleFixture;
let chief: SessionContext;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'performance', 'active');
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  const [chiefEmployment, ...members] = fixture.activeEmploymentIds;
  const [{ personId }] = Array.from(await owner.db.execute<{ personId: string }>(sql`select person_id as "personId" from employment where id = ${chiefEmployment}::uuid`));
  const userId = await createAppUser(b.tenantId, personId, 'employee');
  chief = { ...(await entitledCtx(b, ['employee'])), userId, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
  const actor = fixture.personas.group.userId;
  // Bulk rows for timing only: the writers' checks (who is asking, from today) are not under test, so they are off here.
  const checked = ['performance_calibration_group', 'performance_calibration_group_member', 'performance_leader_seat'];
  for (const t of checked) await owner.client.unsafe(`alter table ${t} disable trigger ${t}_validate`);
  try {
    const groups = await owner.db.insert(s.calibrationGroup)
      .values(Array.from({ length: 8 }, (_, i) => ({ tenantId: b.tenantId, name: `Fictional group ${i}`, createdBy: actor })))
      .returning({ id: s.calibrationGroup.id });
    await owner.db.insert(s.calibrationGroupMember).values(members.slice(0, MEMBERS).map((employmentId, i) => ({
      tenantId: b.tenantId, groupId: groups[i % groups.length].id, employmentId, validFrom: '2020-01-01', source: 'person' as const, createdBy: actor,
    })));
    await owner.db.insert(s.leaderSeat).values({ tenantId: b.tenantId, seatType: 'group_chief', calibrationGroupId: groups[0].id, holderEmploymentId: chiefEmployment, validFrom: '2020-01-01', source: 'admin', createdBy: actor });
  } finally {
    for (const t of checked) await owner.client.unsafe(`alter table ${t} enable trigger ${t}_validate`);
  }
  await owner.client.unsafe('analyze public.performance_calibration_group, public.performance_calibration_group_member, public.performance_leader_seat, public.employment, public.person');
}, 600_000);
afterAll(closeAll);

type Plan = { 'Actual Loops'?: number; 'Subplan Name'?: string; Plans?: Plan[] };
const nodes = (n: Plan): Plan[] => [n, ...(n.Plans ?? []).flatMap(nodes)];
async function measure(label: string, ctx: SessionContext, table: string, bounded: boolean) {
  let rows = 0;
  await measureAgainWhenSlow(label, async (within) => {
    await withTenant(ctx, async (tx) => {
      const [profile] = await tx.execute<{ role: string }>(sql`select current_user::text as role`);
      expect(profile.role).toBe('ai_hr_app');
      rows = Number((await tx.execute<{ n: number }>(sql.raw(`select count(*)::int as n from ${table}`)))[0].n);
      const out = await tx.execute<Record<string, unknown>>(sql.raw(`explain (analyze, buffers, format json) select * from ${table}`));
      const [r] = out[0]['QUERY PLAN'] as [{ Plan: Plan; 'Execution Time': number; 'Planning Time': number }];
      console.log('POLICY_TIMING_12080 ' + JSON.stringify({ label, rows, executionMs: r['Execution Time'], planningMs: r['Planning Time'] }));
      if (!bounded) return;
      const once = nodes(r.Plan).filter((n) => /^InitPlan/.test(n['Subplan Name'] ?? ''));
      expect(Math.max(0, ...once.map((n) => n['Actual Loops'] ?? 0)), `${label}: every InitPlan runs once`).toBeLessThanOrEqual(1);
      within(`${label}: execution ms`, r['Execution Time'], LIMITS.executionMs);
      within(`${label}: planning ms`, r['Planning Time'], LIMITS.planningMs);
    });
  });
  return rows;
}

describe('12080 Group Chief read rules at group scale (71 companies, 1,000 employments)', () => {
  it('serves the chief one group and its members, each answer worked out once, and costs others little', async () => {
    const read = async (text: 'current' | 'first') => {
      const got: number[] = [];
      for (const [table] of RULES)
        got.push(await measure(`${text} | chief | ${table}`, chief, table, text === 'current'), await measure(`${text} | group administrator | ${table}`, fixture.personas.group, table, text === 'current'));
      return got;
    };
    const current = await read('current');
    expect(current).toEqual([1, 8, MEMBERS / 8, MEMBERS]);
    const kept = Array.from(await owner.db.execute<{ name: string; table: string; qual: string }>(sql`select policyname as name, tablename as "table", qual from pg_policies where policyname like 'performance_calibration_group%chief_read'`));
    expect(kept).toHaveLength(2);
    try {
      for (const [table, name, column] of RULES) await owner.client.unsafe(`alter policy ${name} on ${table} using (${firstText(column)})`);
      expect(await read('first')).toEqual(current);
    } finally {
      for (const p of kept) await owner.client.unsafe(`alter policy ${p.name} on ${p.table} using (${p.qual})`);
    }
  }, 300_000);
});
