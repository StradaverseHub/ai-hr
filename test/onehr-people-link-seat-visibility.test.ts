/**
 * A seat holder reads exactly the people the seat covers, and nobody else does (app.onehr_seat_people, migrations
 * 11050 and 11500; CORE-DEF.md, "Leader seats and row-level security"). Invented people, read as the application role.
 * Every refusal first shows that the viewer does read, changes one thing, shows that they no longer do, and puts it back.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveEntitlementsTx } from '../core/entitlements';
import { withTenant, type SessionContext } from '../db/client';
import * as s from '../db/schema';
import { peopleLink } from '../packs/performance/onehr/people-link';
import { runPeopleLink } from '../packs/performance/onehr/people-link-load';
import { readOnehrPeople } from '../packs/performance/onehr/people-link-source';
import { loadPeopleIntoAiHr, PEOPLE_FIXTURE as F, type LoadedPeople, type PeopleFixture } from '../scripts/fixtures/onehr-people-link/aihr';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { onehrPeopleDb } from './helpers/people-link-onehr';

/** The second tenant: the same shape under its own Employee IDs, unit names and sign-ins. */
const OTHER = JSON.parse(JSON.stringify(F).replace(/"(FX|fx)(\d{3})"/g, '"$1$2-T2"').replace(/"(1002\d\d)"/g, '"$1-T2"').replace(/Fictional /g, 'Other Fictional ')) as PeopleFixture;

interface World { b: Base; loaded: LoadedPeople }
let here: World, there: World;
type OwnerTx = Parameters<Parameters<typeof owner.db.transaction>[0]>[0];

/** Writes as the owner, past the writers' own rules: these tests are about what is read. */
const unchecked = (run: (tx: OwnerTx) => Promise<unknown>) => owner.db.transaction(async (tx) => {
  await tx.execute(sql`set local session_replication_role = replica`);
  await run(tx);
});
const session = async (code: string, w: World = here): Promise<SessionContext> => {
  const p = w.loaded.people.get(code)!, tenantId = w.b.tenantId;
  const grants = await owner.db.select({ role: s.roleAssignment.role, companyId: s.roleAssignment.companyId }).from(s.roleAssignment).where(eq(s.roleAssignment.appUserId, p.userId));
  const entitlements = await owner.db.transaction((tx) => resolveEntitlementsTx(tx, tenantId));
  return { tenantId, userId: p.userId, personId: p.personId, roles: grants.map((g) => g.role), grants, entitlements };
};
const load = async (fixture: PeopleFixture): Promise<World> => {
  const b = await seedBase();
  await setModule(b.tenantId, 'performance', 'active');
  const w = { b, loaded: await loadPeopleIntoAiHr(owner, b.tenantId, fixture) };
  const source = readOnehrPeople(onehrPeopleDb(fixture)), admin = await session(fixture.admins.find((a) => a.scope === 'tenant')!.code, w);
  const dry = await runPeopleLink(admin, source);
  await runPeopleLink(admin, source, { apply: true, fingerprint: dry.fingerprint });
  // No reporting lines, so a line manager's reach cannot stand in for a seat: what is read here comes from the seat.
  await unchecked((tx) => tx.delete(s.reportingLine).where(eq(s.reportingLine.tenantId, b.tenantId)));
  return w;
};

beforeAll(async () => {
  await migrateTestDb(); await resetDb();
  here = await load(F); there = await load(OTHER);
}, 600_000);
afterAll(closeAll);

const person = (code: string) => here.loaded.people.get(code)!;
const ids = (ctx: SessionContext) => withTenant(ctx, async (tx) => (await tx.execute<{ employment_id: string }>(sql`select employment_id from app.onehr_seat_people()`)).map((r) => r.employment_id));
const code = (employmentId: string, w: World = here) => [...w.loaded.people].find(([, p]) => p.employmentId === employmentId)?.[0] ?? `unknown ${employmentId}`;
/** What the function answers this person, by Employee ID. */
const seats = async (viewer: string, w: World = here) => (await ids(await session(viewer, w))).map((id) => code(id, w)).sort();
const inUnit = (...units: string[]) => F.people.filter((p) => units.includes(p.unit)).map((p) => p.code).sort();
const north = F.businessGroups[0], south = F.businessGroups[1];
const PENDING = '00000000-0000-4000-8000-000000000777';
/** Every viewer and the people their seat covers. An admin of the fixture reads by grant; the rest hold none. */
const expected: Record<string, string[]> = {
  FX001: [],
  FX002: [],
  FX003: ['FX001', 'FX002'], // head of department
  FX004: inUnit(north.units[0]), // BU CEO: the unit, not the HOD link on fx007 and nobody above it
  FX005: inUnit(north.name, ...north.units), // BG CEO
  FX006: ['100203', 'FX004'], // Group Chief: the members
  fx007: [],
  '100201': [],
  '100202': ['100201'],
  '100203': inUnit(south.units[0]),
};

/** Proves the viewer reads `expected`, makes one change, proves they read `then`, undoes it, and proves it is undone. */
async function whileChanged(viewer: string, then: string[], change: (tx: OwnerTx) => Promise<unknown>, undo: (tx: OwnerTx) => Promise<unknown>) {
  expect(await seats(viewer), 'before').toEqual(expected[viewer]);
  expect(expected[viewer].length).toBeGreaterThan(then.length);
  try {
    await unchecked(change);
    expect(await seats(viewer), 'changed').toEqual(then);
  } finally {
    await unchecked(undo);
  }
  expect(await seats(viewer), 'put back').toEqual(expected[viewer]);
}
const employmentChange = (who: string, set: Partial<typeof s.employment.$inferInsert>) => (tx: OwnerTx) => tx.update(s.employment).set(set).where(eq(s.employment.id, person(who).employmentId));

/** A void as the schema takes it: who, why and which import, with the Employee ID moved aside. */
const voided = (who: string) => employmentChange(who, { voidedAt: new Date(), voidedBy: person('FX005').userId, voidReason: 'Fictional reverted import', voidedImportAttemptId: PENDING, voidedEmployeeCode: who, employeeCode: null });
const unvoided = (who: string) => employmentChange(who, { voidedAt: null, voidedBy: null, voidReason: null, voidedImportAttemptId: null, voidedEmployeeCode: null, employeeCode: who });

describe('a seat holder reads the people the seat covers', () => {
  // [seat, viewer, one person that seat covers and no line or admin grant gives them, the relation expected]
  it.each([
    ['head of department', 'FX003', 'FX001', 'hod'],
    ['BU CEO', 'FX004', 'FX001', 'buceo'],
    ['BU CEO of the other group', '100203', '100201', 'buceo'],
    ['BG CEO', 'FX005', 'FX001', 'bgceo'],
  ])('%s', async (_seat, viewer, subject, relation) => {
    const ctx = await session(viewer);
    const got = await withTenant(ctx, async (tx) => (await peopleLink(tx, ctx)).relationTo(person(subject).employmentId));
    expect(got).toBe(relation);
  });
});

describe('exactly the seat’s people, and nobody else', () => {
  it.each(Object.entries(expected))('%s', async (viewer, people) => expect(await seats(viewer)).toEqual(people));

  it('opens nothing else on the HR master', async () => {
    const admins = new Set(F.admins.map((a) => a.code));
    for (const viewer of F.people.map((p) => p.code).filter((c) => !admins.has(c))) {
      const ctx = await session(viewer);
      const master = await withTenant(ctx, async (tx) => (await tx.select({ id: s.employment.id }).from(s.employment)).map((r) => code(r.id)));
      expect(master, viewer).toEqual([viewer]);
    }
  });
  it('gives no pay to a seat holder', async () => {
    await owner.db.insert(s.compensation).values({ tenantId: here.b.tenantId, employmentId: person('100201').employmentId, basicSalary: '1000.00', validFrom: '2020-01-01' });
    expect(await seats('100203')).toContain('100201');
    const ctx = await session('100203');
    const rows = await withTenant(ctx, (tx) => tx.select({ id: s.compensation.employmentId }).from(s.compensation));
    expect(rows).toEqual([]);
  });
});

describe('stops with the seat', () => {
  const buSeat = () => and(eq(s.leaderSeat.holderEmploymentId, person('100203').employmentId), eq(s.leaderSeat.seatType, 'bu_ceo'));
  const reseat = async (set: Partial<typeof s.leaderSeat.$inferInsert>) => {
    const [was] = await owner.db.select().from(s.leaderSeat).where(buSeat());
    await whileChanged('100203', [], (tx) => tx.update(s.leaderSeat).set(set).where(buSeat()), (tx) => tx.update(s.leaderSeat).set({ validFrom: was.validFrom, validTo: was.validTo }).where(buSeat()));
  };
  it('not yet started', () => reseat({ validFrom: '2999-01-01' }));
  it('ended', () => reseat({ validFrom: '2020-01-01', validTo: '2020-02-01' }));
  it('a head of department link that ended', async () => {
    const link = and(eq(s.hodAssignment.subjectEmploymentId, person('FX001').employmentId), eq(s.hodAssignment.hodEmploymentId, person('FX003').employmentId));
    const [was] = await owner.db.select().from(s.hodAssignment).where(link);
    await whileChanged('FX003', ['FX002'], (tx) => tx.update(s.hodAssignment).set({ validFrom: '2020-01-01', validTo: '2020-02-01' }).where(link),
      (tx) => tx.update(s.hodAssignment).set({ validFrom: was.validFrom, validTo: was.validTo }).where(link));
  });
  it('a group membership that ended', async () => {
    const member = eq(s.calibrationGroupMember.employmentId, person('FX004').employmentId);
    const [was] = await owner.db.select().from(s.calibrationGroupMember).where(member);
    await whileChanged('FX006', ['100203'], (tx) => tx.update(s.calibrationGroupMember).set({ validFrom: '2020-01-01', validTo: '2020-02-01' }).where(member),
      (tx) => tx.update(s.calibrationGroupMember).set({ validFrom: was.validFrom, validTo: was.validTo }).where(member));
  });
  it('a retired group', () => {
    const group = eq(s.calibrationGroup.tenantId, here.b.tenantId);
    return whileChanged('FX006', [], (tx) => tx.update(s.calibrationGroup).set({ retiredAt: new Date(), retiredBy: person('FX006').userId }).where(group),
      (tx) => tx.update(s.calibrationGroup).set({ retiredAt: null, retiredBy: null }).where(group));
  });
});

describe('stops with the holder', () => {
  it('who has left', () => whileChanged('100203', [], employmentChange('100203', { terminatedOn: '2020-03-01' }), employmentChange('100203', { terminatedOn: null })));
  it('whose sign-in is blocked', () => whileChanged('100203', [], employmentChange('100203', { lastWorkingDate: '2020-03-01' }), employmentChange('100203', { lastWorkingDate: null })));
  it('whose employment is voided', () => whileChanged('100203', [], voided('100203'), unvoided('100203')));
  it('whose employment is an unreleased import', () => whileChanged('100203', [], employmentChange('100203', { importPendingAttemptId: PENDING }), employmentChange('100203', { importPendingAttemptId: null })));
  it('whose person record is voided', () => {
    const who = eq(s.person.id, person('100203').personId);
    return whileChanged('100203', [], (tx) => tx.update(s.person).set({ voidedAt: new Date() }).where(who), (tx) => tx.update(s.person).set({ voidedAt: null }).where(who));
  });
  it('whose account is archived', () => {
    const user = eq(s.appUser.id, person('FX005').userId);
    return whileChanged('FX005', [], (tx) => tx.update(s.appUser).set({ archivedAt: new Date() }).where(user), (tx) => tx.update(s.appUser).set({ archivedAt: null }).where(user));
  });
});

describe('leaves out a covered person', () => {
  const left = expected['100203'].filter((c) => c !== '100201');
  it('who has left', () => whileChanged('100203', left, employmentChange('100201', { terminatedOn: '2020-03-01' }), employmentChange('100201', { terminatedOn: null })));
  it('whose employment is voided', () => whileChanged('100203', left, voided('100201'), unvoided('100201')));
  it('whose employment is an unreleased import', () => whileChanged('100203', left, employmentChange('100201', { importPendingAttemptId: PENDING }), employmentChange('100201', { importPendingAttemptId: null })));
  it('two levels below the business group: only its direct units are the BG CEO’s', () => {
    const under = (id: string, name: string) => (tx: OwnerTx) => tx.update(s.company).set({ parentCompanyId: here.loaded.companies.get(name)! }).where(eq(s.company.id, id));
    const unitA = here.loaded.companies.get(north.units[0])!;
    return whileChanged('FX005', inUnit(north.name), under(unitA, south.units[0]), under(unitA, north.name));
  });
});

describe('two employments, one person', () => {
  it('a seat on the second takes the HOD role off the first, in the function and in the link alike', async () => {
    const second = randomUUID(), first = person('FX003');
    const unitB = here.loaded.companies.get(south.units[0])!;
    const seat = and(eq(s.leaderSeat.companyId, unitB), eq(s.leaderSeat.seatType, 'bu_ceo'));
    const link = async () => {
      const ctx = await session('FX003');
      return withTenant(ctx, async (tx) => {
        const l = await peopleLink(tx, ctx);
        return { roles: l.roles, hod: l.relationTo(person('FX001').employmentId), unit: l.relationTo(person('100201').employmentId) };
      });
    };
    expect(await link()).toMatchObject({ hod: 'hod', unit: null });
    await unchecked(async (tx) => {
      const [was] = await tx.select().from(s.employment).where(eq(s.employment.id, first.employmentId));
      await tx.insert(s.employment).values({ tenantId: here.b.tenantId, id: second, personId: first.personId, companyId: unitB, employeeCode: 'FX003-2', gradeId: was.gradeId, hiredOn: was.hiredOn });
    });
    try {
      expect(await seats('FX003')).toEqual(expected.FX003);
      await unchecked((tx) => tx.update(s.leaderSeat).set({ holderEmploymentId: second }).where(seat));
      const covered = (await ids(await session('FX003'))).filter((id) => id !== second).map((id) => code(id)).sort();
      expect(covered).toEqual(expected['100203']);
      const now = await link();
      expect(now).toMatchObject({ hod: null, unit: 'buceo' });
      expect(now.roles).toContain('bu_ceo');
      expect(now.roles).not.toContain('hod');
    } finally {
      await unchecked(async (tx) => {
        await tx.update(s.leaderSeat).set({ holderEmploymentId: person('100203').employmentId }).where(seat);
        await tx.delete(s.employment).where(eq(s.employment.id, second));
      });
    }
    expect(await seats('FX003')).toEqual(expected.FX003);
  });
});

describe('reading outside the seat answers nothing', () => {
  it('each tenant reads its own people only', async () => {
    expect(await seats('FX005-T2', there)).toEqual(expected.FX005.map((c) => `${c}-T2`));
    expect(await seats('FX005')).toEqual(expected.FX005);
  });
  it('a session naming the other tenant, or the other tenant’s user', async () => {
    const mine = await session('FX005'), theirs = await session('FX005-T2', there);
    expect(await ids(mine)).not.toEqual([]);
    expect(await ids({ ...mine, tenantId: there.b.tenantId })).toEqual([]);
    expect(await ids({ ...mine, userId: theirs.userId })).toEqual([]);
  });
  it('no signed-in user of this tenant', async () => {
    expect(await ids({ ...(await session('FX005')), userId: '00000000-0000-4000-8000-000000000999' })).toEqual([]);
  });
  it('while the Performance module is off: the function answers nobody and the link refuses', async () => {
    const ctx = await session('FX005');
    expect(await seats('FX005')).toEqual(expected.FX005);
    try {
      await setModule(here.b.tenantId, 'performance', 'disabled');
      expect(await ids(ctx)).toEqual([]);
      // The session was opened while the module was on; the link asks again.
      await expect(withTenant(ctx, (tx) => peopleLink(tx, ctx))).rejects.toThrow();
    } finally {
      await setModule(here.b.tenantId, 'performance', 'active');
    }
    expect(await seats('FX005')).toEqual(expected.FX005);
  });
});

describe('who may run it, and as whom', () => {
  class Undo extends Error {}
  const rolledBack = async (run: (tx: OwnerTx) => Promise<void>) => {
    await owner.db.transaction(async (tx) => { await run(tx); throw new Undo(); }).catch((e: unknown) => { if (!(e instanceof Undo)) throw e; });
  };
  it('refuses a role that is not the application role', async () => {
    const role = `seat_none_${randomUUID().replaceAll('-', '').slice(0, 10)}`;
    await rolledBack(async (tx) => {
      await tx.execute(sql.raw(`CREATE ROLE ${role} NOLOGIN NOSUPERUSER NOBYPASSRLS`));
      await tx.execute(sql.raw(`GRANT USAGE ON SCHEMA public, app TO ${role}`));
      const may = async (r: string) => (await tx.execute<{ ok: boolean }>(sql`select has_function_privilege(${r}, 'app.onehr_seat_people()', 'EXECUTE') as ok`))[0].ok;
      expect([await may('ai_hr_app'), await may(role)]).toEqual([true, false]);
    });
  });
  it('answers the same when an ordinary role owns it, as on an installation', async () => {
    const ctx = await session('100203');
    await rolledBack(async (tx) => {
      const [{ exists }] = await tx.execute<{ exists: boolean }>(sql`select exists(select 1 from pg_roles where rolname = 'ai_hr_owner') as exists`);
      if (!exists) await tx.execute(sql`CREATE ROLE ai_hr_owner NOLOGIN NOSUPERUSER NOBYPASSRLS`);
      await tx.execute(sql`GRANT USAGE, CREATE ON SCHEMA public, app TO ai_hr_owner`);
      // Every table and every app function goes to the owner role, so nothing is answered by a superuser's rights.
      await tx.execute(sql.raw(`DO $do$ DECLARE r record; BEGIN
        FOR r IN SELECT c.oid::regclass AS t FROM pg_class c WHERE c.relnamespace IN ('public'::regnamespace, 'app'::regnamespace) AND c.relkind IN ('r', 'p') LOOP EXECUTE format('ALTER TABLE %s OWNER TO ai_hr_owner', r.t); END LOOP;
        FOR r IN SELECT p.oid::regprocedure AS f FROM pg_proc p WHERE p.pronamespace = 'app'::regnamespace AND p.prokind = 'f' LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO ai_hr_owner', r.f); END LOOP;
      END $do$`));
      const [as] = await tx.execute<{ owner: string; super: boolean; bypass: boolean }>(sql`select r.rolname as owner, r.rolsuper as super, r.rolbypassrls as bypass from pg_proc p join pg_roles r on r.oid = p.proowner where p.oid = 'app.onehr_seat_people()'::regprocedure`);
      expect(as).toEqual({ owner: 'ai_hr_owner', super: false, bypass: false });
      await tx.execute(sql`select set_config('app.tenant_id', ${ctx.tenantId}, true), set_config('app.user_id', ${ctx.userId}, true), set_config('app.person_id', ${ctx.personId}, true)`);
      await tx.execute(sql`SET LOCAL ROLE ai_hr_app`);
      const rows = await tx.execute<{ employment_id: string }>(sql`select employment_id from app.onehr_seat_people()`);
      expect(rows.map((r) => code(r.employment_id)).sort()).toEqual(expected['100203']);
      await tx.execute(sql`RESET ROLE`);
    });
  });
});
