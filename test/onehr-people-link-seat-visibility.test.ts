/**
 * A seat holder reads exactly the people the seat covers, and nobody else does (app.onehr_seat_people, migration
 * 11050; CORE-DEF.md, "Leader seats and row-level security"). Invented people, read as the application role.
 */
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveEntitlementsTx } from '../core/entitlements';
import { withTenant, type SessionContext } from '../db/client';
import * as s from '../db/schema';
import { peopleLink } from '../packs/performance/onehr/people-link';
import { runPeopleLink } from '../packs/performance/onehr/people-link-load';
import { readOnehrPeople } from '../packs/performance/onehr/people-link-source';
import { loadPeopleIntoAiHr, PEOPLE_FIXTURE as F, type LoadedPeople } from '../scripts/fixtures/onehr-people-link/aihr';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { onehrPeopleDb } from './helpers/people-link-onehr';

let b: Base, loaded: LoadedPeople;
const session = async (code: string): Promise<SessionContext> => {
  const p = loaded.people.get(code)!;
  const grants = await owner.db.select({ role: s.roleAssignment.role, companyId: s.roleAssignment.companyId }).from(s.roleAssignment).where(eq(s.roleAssignment.appUserId, p.userId));
  const entitlements = await owner.db.transaction((tx) => resolveEntitlementsTx(tx, b.tenantId));
  return { tenantId: b.tenantId, userId: p.userId, personId: p.personId, roles: grants.map((g) => g.role), grants, entitlements };
};

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'performance', 'active');
  loaded = await loadPeopleIntoAiHr(owner, b.tenantId);
  const source = readOnehrPeople(onehrPeopleDb(F)), admin = await session('FX006');
  const dry = await runPeopleLink(admin, source);
  await runPeopleLink(admin, source, { apply: true, fingerprint: dry.fingerprint });
  // No reporting lines, so a line manager's reach cannot stand in for a seat: what is read here comes from the seat.
  await owner.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    await tx.delete(s.reportingLine).where(eq(s.reportingLine.tenantId, b.tenantId));
  });
}, 600_000);
afterAll(closeAll);

describe('a seat holder reads the people the seat covers', () => {
  // [seat, viewer, one person that seat covers and no line or admin grant gives them, the relation expected]
  it.each([
    ['head of department', 'FX003', 'FX001', 'hod'],
    ['BU CEO', 'FX004', 'FX001', 'buceo'],
    ['BU CEO of the other group', '100203', '100201', 'buceo'],
    ['BG CEO', 'FX005', 'FX001', 'bgceo'],
  ])('%s', async (_seat, viewer, subject, relation) => {
    const ctx = await session(viewer);
    const got = await withTenant(ctx, async (tx) => (await peopleLink(tx, ctx)).relationTo(loaded.people.get(subject)!.employmentId));
    expect(got).toBe(relation);
  });
});

describe('exactly the seat’s people, and nobody else', () => {
  const code = (employmentId: string) => [...loaded.people].find(([, p]) => p.employmentId === employmentId)![0];
  /** What the function answers this person, and what the same session reads straight from the HR master. */
  const read = async (viewer: string) => {
    const ctx = await session(viewer);
    return withTenant(ctx, async (tx) => ({
      seats: (await tx.execute<{ employment_id: string }>(sql`select employment_id from app.onehr_seat_people()`)).map((r) => code(r.employment_id)).sort(),
      master: (await tx.select({ id: s.employment.id }).from(s.employment)).map((r) => code(r.id)).sort(),
    }));
  };
  const inUnit = (...units: string[]) => F.people.filter((p) => units.includes(p.unit)).map((p) => p.code).sort();
  const north = F.businessGroups[0], south = F.businessGroups[1];
  /** Admins of the fixture read by their grant; everyone else here has none. */
  const expected: Record<string, string[]> = {
    FX001: [],
    FX003: ['FX001', 'FX002'], // head of department
    FX004: inUnit(north.units[0]), // BU CEO: the unit, not the HOD link on fx007 and nobody above it
    FX005: inUnit(north.name, ...north.units), // BG CEO
    FX006: ['100203', 'FX004'], // Group Chief: the members
    fx007: [],
    '100201': [],
    '100202': ['100201'],
    '100203': inUnit(south.units[0]),
  };

  it.each(Object.entries(expected))('%s', async (viewer, people) => expect((await read(viewer)).seats).toEqual(people));
  it('opens nothing else on the HR master', async () => {
    for (const viewer of ['FX003', 'FX004', '100203']) {
      const { seats, master } = await read(viewer);
      expect(seats.filter((c) => c !== viewer && !master.includes(c)).length, viewer).toBeGreaterThan(0);
    }
    expect((await read('100202')).master).not.toContain('100201');
  });
  it('gives no pay to a seat holder', async () => {
    const ctx = await session('100203');
    const rows = await withTenant(ctx, (tx) => tx.select({ id: s.compensation.employmentId }).from(s.compensation));
    expect(rows).toEqual([]);
  });
  it('stops with the seat: ended, not yet started, or the holder gone', async () => {
    const holder = loaded.people.get('100203')!.employmentId;
    const seat = and(eq(s.leaderSeat.holderEmploymentId, holder), eq(s.leaderSeat.seatType, 'bu_ceo'));
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.update(s.leaderSeat).set({ validFrom: '2999-01-01' }).where(seat);
    });
    expect((await read('100203')).seats).toEqual([]);
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.update(s.leaderSeat).set({ validFrom: '2020-01-01', validTo: '2020-02-01' }).where(seat);
    });
    expect((await read('100203')).seats).toEqual([]);
    await owner.db.update(s.employment).set({ terminatedOn: '2020-03-01' }).where(eq(s.employment.id, loaded.people.get('FX001')!.employmentId));
    expect((await read('FX003')).seats).toEqual(['FX002']);
  });
});

// Each reads outside the seat, and runs after the block above: it only takes reach away.
describe('reading outside the seat answers nothing', () => {
  const rows = async (ctx: SessionContext) => (await withTenant(ctx, (tx) => tx.execute<{ employment_id: string }>(sql`select employment_id from app.onehr_seat_people()`))).length;
  const unchecked = (run: (tx: Parameters<Parameters<typeof owner.db.transaction>[0]>[0]) => Promise<unknown>) => owner.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    await run(tx);
  });
  it('another tenant’s session, naming this user', async () => {
    const ctx = await session('FX005');
    expect(await rows(ctx)).toBeGreaterThan(0);
    expect(await rows({ ...ctx, tenantId: '00000000-0000-4000-8000-000000000999' })).toBe(0);
  });
  it('no signed-in user of this tenant', async () => {
    expect(await rows({ ...(await session('FX005')), userId: '00000000-0000-4000-8000-000000000999' })).toBe(0);
  });
  it('an archived account', async () => {
    const ctx = await session('FX005');
    await unchecked((tx) => tx.update(s.appUser).set({ archivedAt: new Date() }).where(eq(s.appUser.id, ctx.userId!)));
    expect(await rows(ctx)).toBe(0);
  });
  it('a Group Chief of a membership that ended, then of a retired group', async () => {
    const ctx = await session('FX006'), member = loaded.people.get('FX004')!.employmentId;
    expect(await rows(ctx)).toBe(2);
    await unchecked((tx) => tx.update(s.calibrationGroupMember).set({ validFrom: '2020-01-01', validTo: '2020-02-01' }).where(eq(s.calibrationGroupMember.employmentId, member)));
    expect(await rows(ctx)).toBe(1);
    await unchecked((tx) => tx.update(s.calibrationGroup).set({ retiredAt: new Date(), retiredBy: ctx.userId }).where(eq(s.calibrationGroup.tenantId, b.tenantId)));
    expect(await rows(ctx)).toBe(0);
  });
});
