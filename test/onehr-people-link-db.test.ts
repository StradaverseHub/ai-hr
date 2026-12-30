/** The people link on a real Postgres: the load writes through ai-hr's own leader writers, and each seat reads
 *  people under row-level security. All names are invented (scripts/fixtures/onehr-people-link/people.json). */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveEntitlementsTx } from '../core/entitlements';
import { withTenant, type SessionContext } from '../db/client';
import * as s from '../db/schema';
import { peopleLink } from '../packs/performance/onehr/people-link';
import { runPeopleLink } from '../packs/performance/onehr/people-link-load';
import { readOnehrPeople } from '../packs/performance/onehr/people-link-source';
import { appointLeaderSeat } from '../packs/performance/onehr/leader-seat-service';
import { loadPeopleIntoAiHr, PEOPLE_FIXTURE as F, type LoadedPeople } from '../scripts/fixtures/onehr-people-link/aihr';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { onehrPeopleDb, type OnehrDb } from './helpers/people-link-onehr';

let b: Base, loaded: LoadedPeople, onehr: OnehrDb;
const session = async (code: string): Promise<SessionContext> => {
  const p = loaded.people.get(code)!;
  const grants = await owner.db.select({ role: s.roleAssignment.role, companyId: s.roleAssignment.companyId }).from(s.roleAssignment).where(eq(s.roleAssignment.appUserId, p.userId));
  const entitlements = await owner.db.transaction((tx) => resolveEntitlementsTx(tx, b.tenantId));
  return { tenantId: b.tenantId, userId: p.userId, personId: p.personId, roles: grants.map((g) => g.role), grants, entitlements };
};
const code = (employmentId: string) => [...loaded.people].find(([, p]) => p.employmentId === employmentId)![0];
const run = async (opts: Parameters<typeof runPeopleLink>[2] = {}) => runPeopleLink(await session('FX006'), readOnehrPeople(onehr), opts);
const load = async () => { const dry = await run(); return run({ apply: true, fingerprint: dry.fingerprint }); };
/** What ai-hr holds today, by Employee ID. */
async function held() {
  const hod = await owner.db.select().from(s.hodAssignment).where(and(eq(s.hodAssignment.tenantId, b.tenantId), isNull(s.hodAssignment.endedAt)));
  const seats = await owner.db.select().from(s.leaderSeat).where(and(eq(s.leaderSeat.tenantId, b.tenantId), isNull(s.leaderSeat.endedAt)));
  const members = await owner.db.select().from(s.calibrationGroupMember).where(and(eq(s.calibrationGroupMember.tenantId, b.tenantId), isNull(s.calibrationGroupMember.endedAt)));
  return {
    hod: hod.map((h) => `${code(h.subjectEmploymentId)}>${code(h.hodEmploymentId)}:${h.source}`).sort(),
    seats: seats.map((x) => `${x.seatType}:${code(x.holderEmploymentId)}:${x.source}`).sort(),
    members: members.map((m) => `${code(m.employmentId)}:${m.source}`).sort(),
  };
}
const rowCount = async () => (await owner.db.execute<{ n: number }>(sql`select (select count(*) from performance_hod_assignment) + (select count(*) from performance_leader_seat)
  + (select count(*) from performance_calibration_group) + (select count(*) from performance_calibration_group_member) as n`))[0];

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'performance', 'active');
  loaded = await loadPeopleIntoAiHr(owner, b.tenantId);
  onehr = onehrPeopleDb(F);
}, 600_000);
afterAll(closeAll);

describe('the load', () => {
  it('writes nothing on a dry run', async () => {
    const dry = await run();
    expect(dry.applied).toBe(false);
    expect(Number((await rowCount()).n)).toBe(0);
  });
  it('refuses to apply without the fingerprint, and refuses a narrower administrator', async () => {
    await expect(run({ apply: true, fingerprint: 'x' })).rejects.toThrow('dry run');
    await expect(runPeopleLink(await session('FX002'), readOnehrPeople(onehr))).rejects.toThrow();
    expect(Number((await rowCount()).n)).toBe(0);
  });
  it('writes OneHR’s heads of department, seats and group', async () => {
    const done = await load();
    expect(done.plan.held).toEqual([]);
    expect(await held()).toEqual({
      hod: ['100201>100202:import', 'FX001>FX003:import', 'FX002>FX003:import', 'fx007>FX004:import'],
      seats: ['bg_ceo:FX005:import', 'bu_ceo:100203:import', 'bu_ceo:FX004:import', 'group_chief:FX006:import'],
      members: ['100203:import', 'FX004:import'],
    });
  });
  it('changes nothing on a second run', async () => {
    const before = await rowCount();
    const again = await load();
    expect([again.plan.hodRows, again.plan.seatRows, again.plan.groupsToCreate, again.plan.membersToAdd, again.plan.membersToEnd].flat()).toEqual([]);
    expect(await rowCount()).toEqual(before);
  });
});

describe('what each seat reads, under row-level security', () => {
  const read = async (viewer: string) => {
    const ctx = await session(viewer);
    return withTenant(ctx, async (tx) => {
      const link = await peopleLink(tx, ctx);
      const mine = loaded.people.get(viewer)!.employmentId;
      return {
        me: link.me?.employeeNo, manager: link.managerOf(mine)?.employeeNo ?? null, grade: link.me?.jobGrade,
        relations: Object.fromEntries(F.people.map((p) => [p.code, link.relationTo(loaded.people.get(p.code)!.employmentId)]).filter(([, r]) => r !== null)),
      };
    });
  };
  const north = ['FX001', 'FX002', 'FX003', 'FX004', 'FX005', 'FX006', 'fx007'], south = ['100201', '100202', '100203'];

  it('an employee reads themself and no colleague', async () => {
    const r = await read('FX001');
    expect([r.me, r.grade, r.relations]).toEqual(['FX001', '12', { FX001: 'self' }]);
  });
  it('a unit admin reads their unit, never the other group', async () => {
    const r = await read('FX002');
    expect(r.relations.FX001).toBe('admin');
    for (const c of south) expect(r.relations[c]).toBeUndefined();
  });
  it('the other group’s head of department and CEO read nothing of this group', async () => {
    for (const viewer of ['100202', '100203']) {
      const r = await read(viewer);
      for (const c of north) expect(r.relations[c], `${viewer} on ${c}`).toBeUndefined();
    }
  });
  it('no seat reads more than its seat covers', async () => {
    const covers: Record<string, string[]> = { FX003: ['FX001', 'FX002', 'FX003', 'FX004'], FX004: ['FX001', 'FX002', 'FX003', 'FX004', 'fx007'], FX005: north, '100202': south };
    for (const [viewer, allowed] of Object.entries(covers)) {
      const seen = Object.keys((await read(viewer)).relations);
      expect(seen.filter((c) => !allowed.includes(c)), viewer).toEqual([]);
    }
  });
});

describe('following a change in OneHR', () => {
  const id = (c: string) => `(SELECT id FROM users WHERE employee_id='${c}')`;
  it('moves a head of department, ends a seat and a membership, and keeps what an administrator made', async () => {
    onehr.exec(`UPDATE users SET hod_id=${id('FX002')} WHERE employee_id='FX001';
      UPDATE users SET bgceo_bg=NULL WHERE employee_id='FX005';
      DELETE FROM pm_calibration_group_members WHERE subject_id=${id('100203')};`);
    await appointLeaderSeat(await session('FX006'), { seatType: 'bu_ceo', companyId: loaded.companies.get('Fictional Unit B Sdn Bhd'), holderEmploymentId: loaded.people.get('100202')!.employmentId });
    const done = await load();
    expect(done.plan.keptFromAiHr).toEqual([{ item: 'bu_ceo', ref: 'Fictional Unit B Sdn Bhd' }]);
    expect(await held()).toEqual({
      hod: ['100201>100202:import', 'FX001>FX002:import', 'FX002>FX003:import', 'fx007>FX004:import'],
      seats: ['bu_ceo:100202:admin', 'bu_ceo:FX004:import', 'group_chief:FX006:import'],
      members: ['FX004:import'],
    });
  });
});
