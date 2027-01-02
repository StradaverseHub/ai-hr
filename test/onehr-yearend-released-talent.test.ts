// @vitest-environment node
/** Who reads an imported talent status, and from when: migration 12040's function on Postgres, owned as an installation owns it. */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hireEmployee } from '../core/org';
import { withTenant, type SessionContext } from '../db/client';
import * as y from '../db/onehr-yearend-schema';
import * as s from '../db/schema';
import { releasedImportedTalent } from '../packs/performance/onehr/yearend-released-talent';
import { adminCtx, closeAll, createAppUser, owner, seedBase, type Base } from './harness';
import { testOwnerRole } from './helpers/owner-rights-mode';
import { closeYearend, load, openYearend, ownAsInstallation, RELEASED_TALENT_TABLES, rowsOf, SEAT_TABLES, truncateYearend } from './support/yearend-release-db';

const FN = 'app.onehr_ye_released_imported_talent(integer, integer[])';
const FNS = [FN, 'app.onehr_ye_me()', 'app.onehr_ye_seats_over(integer, integer[])', 'app.onehr_ye_confirmed(integer[])', 'app.onehr_ye_reach(text)'];
let giveBack: () => Promise<void>;
const STAR = { category: 'Star', performanceBand: 'AE', potentialBand: 'High' };
const UNIT = { business_group: 'BGA', company: 'CoA' };
const YE = 5;
type Row = Record<string, unknown>;
type Who = { employmentId: string; ctx: SessionContext };
let base: Base;
let other: Base;
let subject: Who;
let lead: Who;
let outsider: Who;

async function worker(b: Base, name: string): Promise<Who> {
  const e = await hireEmployee(adminCtx(b), { person: { fullName: name, primaryEmail: `${randomUUID()}@example.invalid` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2020-01-01' });
  const userId = await createAppUser(b.tenantId, e.personId, 'employee');
  return { employmentId: e.employmentId, ctx: { tenantId: b.tenantId, userId, personId: e.personId, roles: ['employee'] } as SessionContext };
}

/** `load` skips a table or column it doesn't know; a fixture here must not. */
const put = async (name: string, rows: Row[], tenantId = base.tenantId): Promise<void> => {
  await load(tenantId, name, rows);
  const [held] = rows.length ? await rowsOf(tenantId, name) : [];
  for (const column of new Set(rows.flatMap((r) => Object.keys(r)))) if (!held || !(column in held)) throw new Error(`fixture ${name}.${column} was not loaded`);
};
/**
 * Person 1 (the subject), 50 (the caller whose seats change), 2 (a colleague in the same unit), 3 (someone in another business group).
 * Cycle 5 is the 2026 Year-End, 4 its Mid-Year, 3 the 2025 Year-End. Everyone is confirmed, so Full, which holds Results.
 */
async function world(more: Record<string, Row[]> = {}, person: Row = {}, leader: Row = {}, confirmedOn: string | null = '2020-01-01'): Promise<void> {
  // The confirmation date is Personnel's (18151), not the loaded person's.
  for (const [who, on] of [[subject, confirmedOn], [lead, '2020-01-01']] as const) {
    await owner.db.update(s.employment).set({ confirmationDate: on, extendedConfirmationDate: null, finalConfirmationDate: on }).where(eq(s.employment.id, who.employmentId));
  }
  await put('users', [
    { id: 1, employee_id: 'E1', employment_id: subject.employmentId, ...UNIT, department: 'D1', ...person },
    { id: 2, employee_id: 'E2', ...UNIT, department: 'D1' }, { id: 3, employee_id: 'E3', business_group: 'BGB', company: 'CoB' },
    { id: 50, employee_id: 'E50', employment_id: lead.employmentId, business_group: 'BGZ', company: 'CoZ', ...leader },
  ]);
  await put('cycles', [{ id: YE, name: 'FY2026 Year-End', year: 2026, half: 2 }, { id: 4, name: 'FY2026 Mid-Year', year: 2026, half: 1 }, { id: 3, name: 'FY2025 Year-End', year: 2025, half: 2 }]);
  await put('user_roles', [{ id: 1, builtin: 'full' }, { id: 2, builtin: 'basic' }, { id: 3 }]);
  await put('user_role_modules', [{ role_id: 1, module: 'results' }, { role_id: 2, module: 'review' }, { role_id: 3, module: 'results' }]);
  await put('talent_status_history', [2026, 2025].map((year) => ({ id: year, subject_id: 1, year, category: 'Star', performance_band: 'AE', potential_band: 'High', source: 'import' })));
  for (const [name, rows] of Object.entries(more)) await put(name, rows);
}
const toPerson = (cycle = YE): Promise<void> => put('talent_releases', [{ cycle_id: cycle, subject_id: 1 }]);
const toLeaders = (kind = 'talent', id = 1, cycle = YE): Promise<void> => put('leader_releases', [{ cycle_id: cycle, subject_id: id, kind }]);
const pin = (detail: unknown): Promise<void> => put('result_pins', [{ cycle_id: YE, subject_id: 1, kind: 'talent', detail: typeof detail === 'string' ? detail : JSON.stringify(detail) }]);
const PINNED = { imported: true, name: 'Solid Core', perf: 'ME', pot: 'Mid' };
const recorded = (): Promise<void> => put('rating_records', [{ cycle_id: YE, subject_id: 1, employee_id: 'E1' }]);
const run = (text: string): Promise<unknown> => owner.db.execute(sql.raw(text));
const answer = (who: Who, cycle = YE, ids = [1]) => withTenant(who.ctx, (tx) => releasedImportedTalent(tx, cycle, ids));
const sees = async (who: Who, cycle = YE, ids = [1]): Promise<unknown> => {
  const t = (await answer(who, cycle, ids)).get(1);
  return t ? { category: t.name, performanceBand: t.perf, potentialBand: t.pot } : null;
};

beforeAll(async () => {
  await openYearend();
  giveBack = await ownAsInstallation([...SEAT_TABLES, ...RELEASED_TALENT_TABLES], FNS);
  base = await seedBase();
  other = await seedBase();
  subject = await worker(base, 'Person One');
  lead = await worker(base, 'Leader Fifty');
  outsider = await worker(other, 'Someone Elsewhere');
});
beforeEach(truncateYearend);
afterAll(async () => {
  await giveBack?.();
  await closeYearend();
  await closeAll();
});

describe('the person', () => {
  it('nothing before their own release, a leader release included; then the status and both bands', async () => {
    await world();
    await toLeaders();
    expect(await sees(subject)).toBeNull();
    await toPerson();
    expect(await sees(subject)).toEqual(STAR);
    expect(await sees(subject, 3)).toBeNull(); // released for one year only
  });

  it('gets a row only for the people asked for, their own included', async () => {
    await world();
    await toPerson();
    expect([...(await answer(subject, YE, [2])).keys()]).toEqual([]);
    expect([...(await answer(subject, YE, [])).keys()]).toEqual([]);
    expect([...(await answer(subject, YE, [1, 2])).keys()]).toEqual([1]);
  });

  it('needs the Results right: a role given by hand first, then Full once confirmed, else Basic', async () => {
    const day = (offset: number): string => new Date(Date.now() + 8 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
    const cases: [string, Row, Row[], boolean, (string | null)?][] = [
      ['confirmed today', {}, [], true, day(0)],
      ['confirmed tomorrow', {}, [], false, day(1)],
      ['not confirmed', {}, [], false, null],
      ['long service, not counted', { years_of_service: 3 }, [], false, null],
      ['long service, counted', { years_of_service: 3 }, [{ key: 'urole_service_counts', value: '1' }], true, null],
      ['one year exactly, counted', { years_of_service: 1 }, [{ key: 'urole_service_counts', value: '1' }], false, null],
      ['Basic by hand, though confirmed', { user_role_id: 2 }, [], false],
      ['a custom role by hand, not confirmed', { user_role_id: 3 }, [], true, null],
      ['a role that is gone counts as none', { user_role_id: 9 }, [], true],
    ];
    for (const [name, set, settings, shown, on = '2020-01-01'] of cases) {
      await truncateYearend();
      await world({ app_settings: settings }, set, {}, on);
      await toPerson();
      expect(await sees(subject), name).toEqual(shown ? STAR : null);
    }
    await run('truncate onehr_ye_user_role, onehr_ye_user_role_module');
    expect(await sees(subject)).toBeNull(); // no roles loaded: OneHR opens everything, this refuses
  });

  it('reads the pin, so a later import changes nothing for them; with no readable pin, the history', async () => {
    await world();
    await pin(PINNED);
    await recorded();
    expect(await sees(subject)).toBeNull();
    await toPerson();
    expect(await sees(subject)).toEqual({ category: 'Solid Core', performanceBand: 'ME', potentialBand: 'Mid' });
    for (const [detail, shown] of [
      [{ ...PINNED, imported: false }, null], [{ name: 'Star', perf: 'AE', pot: 'High' }, null], [{ ...PINNED, imported: 'true' }, null], [{ ...PINNED, name: 'Unknown' }, null],
      ['not json', STAR], ['[1]', STAR], ['null', STAR],
    ] as const) {
      await truncateYearend();
      await world();
      await toPerson();
      await pin(detail);
      expect(await sees(subject), JSON.stringify(detail)).toEqual(shown);
    }
    await recorded(); // unreadable pin beside our own record: OneHR would work the bands out, this refuses
    expect(await sees(subject)).toBeNull();
  });

  it('a leaver, or someone matching two people, sees nothing', async () => {
    await world({}, { left_at: '2026-12-01' });
    await toPerson();
    expect(await sees(subject)).toBeNull();
    await truncateYearend();
    await world({ users: [{ id: 7, employee_id: 'E7', employment_id: subject.employmentId }] });
    await toPerson();
    expect(await sees(subject)).toBeNull();
  });
});

type Seat = { more?: Record<string, Row[]>; person?: Row; leader?: Row };
const group = (id: number, calibrator: number): Row => ({ id, business_group: 'BGA', company: 'CoA', name: `G${id}`, calibrator_id: calibrator, active: 1 });
const LINE: Record<string, Seat> = {
  'line manager': { person: { manager_id: 50 } },
  HOD: { person: { hod_id: 50 } },
  'BU calibrator': { more: { calib_bu_groups: [group(1, 50)], calib_bu_group_left: [{ group_id: 1, ...UNIT }] } },
};
const BU: Seat = { more: { buceo_seats: [{ user_id: 50, ...UNIT }] } };
const BG: Seat = { leader: { bgceo_bg: 'BGA' } };
const CHIEF: Record<string, Row[]> = { pm_calibration_groups: [{ id: 1, calibrator_id: 50 }], pm_calibration_group_members: [{ group_id: 1, subject_id: 1 }] };
const seat = (x: Seat): Promise<void> => world(x.more, x.person, x.leader);

describe('their leaders', () => {
  it.each(Object.entries(LINE))('%s: once released to leaders, with both bands', async (_name, x) => {
    await seat(x);
    await toPerson();
    for (const kind of ['pm', 'pot']) await toLeaders(kind);
    await toLeaders('talent', 2);
    await toLeaders('talent', 1, 3);
    expect(await sees(lead)).toBeNull(); // released to the person, another result, a colleague, another year: none is this release
    await toLeaders();
    expect(await sees(lead)).toEqual(STAR);
  });

  it('BU CEO: once released to leaders', async () => {
    await seat(BU);
    await toPerson();
    await toLeaders('talent', 2); // opens the seat, not this person
    expect(await sees(lead)).toBeNull();
    await toLeaders();
    expect(await sees(lead)).toEqual(STAR);
  });

  it('BU CEO: a past year waits until the seat opens', async () => {
    await seat(BU);
    await toLeaders('talent', 1, 3);
    expect(await sees(lead, 3)).toBeNull();
    await toLeaders('pm', 2);
    expect(await sees(lead, 3)).toEqual(STAR);
    expect(await sees(lead)).toBeNull();
  });

  it('BG CEO: at once, after the first Year-End release from 2026 on to leaders in their group', async () => {
    await seat(BG);
    await put('users', [
      { id: 60, employee_id: 'E60', ...UNIT, left_at: '2026-11-01' }, { id: 61, employee_id: 'E61', ...UNIT, role: 'admin' }, { id: 62, employee_id: 'E62', ...UNIT, job_grade: ' h ' },
    ]);
    await toPerson();
    await toLeaders('pm', 2, 3); // before 2026
    await toLeaders('pm', 2, 4); // a Mid-Year
    for (const id of [3, 50, 60, 61, 62]) await toLeaders('pm', id); // another group, themselves, a leaver, an admin account, Grade H
    expect(await sees(lead)).toBeNull();
    await toLeaders('pm', 2);
    expect(await sees(lead)).toEqual(STAR);
  });

  it('a shut CEO seat: the line manager, HOD-role and Group Chief routes stay open, the BU calibrator route does not', async () => {
    await world({}, { manager_id: 50 }, BG.leader);
    expect(await sees(lead)).toEqual(STAR); // BG CEO and line manager: at once
    await truncateYearend();
    await world(CHIEF, {}, BG.leader);
    expect(await sees(lead)).toEqual(STAR);
    await truncateYearend();
    await world(BU.more, { manager_id: 50 });
    expect(await sees(lead)).toBeNull(); // a BU CEO who is the line manager still waits for the release
    await truncateYearend();
    await world(LINE['BU calibrator']!.more, {}, BG.leader);
    await toLeaders('talent', 1, 3);
    expect(await sees(lead, 3)).toBeNull(); // a 2025 release opens no seat
  });

  it('Group Chief: at once, for the people of their group', async () => {
    await world(CHIEF);
    expect(await sees(lead)).toEqual(STAR);
    await run('truncate onehr_ye_pm_group_member');
    expect(await sees(lead)).toBeNull();
  });

  it('Group Chief: someone listed in two groups is read through the higher-numbered one, as in OneHR', async () => {
    const two = (mine: number, theirs: number): Record<string, Row[]> => ({ pm_calibration_groups: [{ id: mine, calibrator_id: 50 }, { id: theirs, calibrator_id: 3 }],
      pm_calibration_group_members: [{ group_id: 1, subject_id: 1 }, { group_id: 2, subject_id: 1 }] });
    await world(two(2, 1));
    expect(await sees(lead)).toEqual(STAR);
    await truncateYearend();
    await world(two(1, 2));
    expect(await sees(lead)).toBeNull();
  });

  it('BU CEO: leading a joint calibration opens nobody in the joined unit', async () => {
    await world({ buceo_seats: [{ user_id: 50, business_group: 'BGA', company: 'CoL' }],
      calib_unit_joins: [1, 2, 3].flatMap((cycle_id) => ['CoL', UNIT.company].map((company) => ({ cycle_id, business_group: 'BGA', company, lead: 'CoL' }))) });
    await toLeaders();
    expect(await sees(lead)).toBeNull();
  });

  it('an HOD who holds any calibrating seat has no HOD role', async () => {
    const seats: Seat[] = [
      { leader: { bgceo_bg: 'BGB' } }, { leader: { buceo_company: 'CoB' } }, { more: { buceo_seats: [{ user_id: 50, business_group: 'BGB', company: 'CoB' }] } },
      { more: { calib_bu_groups: [{ ...group(1, 50), business_group: 'BGB', company: 'CoB' }] } }, { more: { pm_calibration_groups: [{ id: 1, calibrator_id: 50 }] } },
    ];
    for (const x of seats) {
      await truncateYearend();
      await seat({ ...x, person: { hod_id: 50 } });
      await toLeaders();
      expect(await sees(lead), JSON.stringify(x)).toBeNull();
    }
    await truncateYearend();
    await world({ calib_bu_groups: [{ ...group(1, 50), active: 0 }] }, { hod_id: 50 });
    await toLeaders();
    expect(await sees(lead)).toEqual(STAR); // a closed group is no seat
  });

  it('nobody else: no link, another business group, a leaver or admin leader', async () => {
    for (const x of [{}, { leader: { bgceo_bg: 'BGB' } }, { more: { buceo_seats: [{ user_id: 50, business_group: 'BGA', company: 'CoB' }] } },
      { person: { manager_id: 50 }, leader: { left_at: '2026-12-01' } }, { person: { manager_id: 50 }, leader: { role: 'admin' } }] as Seat[]) {
      await truncateYearend();
      await seat(x);
      await toLeaders();
      await toLeaders('pm', 2);
      await toLeaders('pm', 3);
      expect(await sees(lead), JSON.stringify(x)).toBeNull();
    }
  });

  it('not over a leaver, an admin account or Grade H, nor a unit moved for calibration through a BU seat', async () => {
    for (const set of [{ left_at: '2026-12-01' }, { role: 'admin' }, { job_grade: ' h' }]) {
      await truncateYearend();
      await world({}, { manager_id: 50, ...set });
      await toLeaders();
      expect(await sees(lead), JSON.stringify(set)).toBeNull();
    }
    for (const x of [BU, LINE['BU calibrator']!]) {
      await truncateYearend();
      await seat({ ...x, person: { calib_company: 'CoB' } });
      await toLeaders();
      await toLeaders('pm', 2);
      expect(await sees(lead)).toBeNull();
    }
  });

  it('never themselves as a leader', async () => {
    await put('users', [{ id: 1, employee_id: 'E1', employment_id: subject.employmentId, ...UNIT, manager_id: 1 }]);
    await put('cycles', [{ id: YE, name: 'FY2026 Year-End', year: 2026, half: 2 }]);
    await put('talent_status_history', [{ id: 1, subject_id: 1, year: 2026, category: 'Star', performance_band: 'AE', potential_band: 'High', source: 'import' }]);
    await toLeaders();
    expect(await sees(subject)).toBeNull();
  });

  it('reads the live history, not the pin, and only with no rating record of our own', async () => {
    await seat(LINE['line manager']!);
    await toLeaders();
    await pin(PINNED);
    expect(await sees(lead)).toEqual(STAR);
    await recorded();
    expect(await sees(lead)).toBeNull();
  });
});

describe('what counts as an imported status', () => {
  it('a Year-End with its year and half', async () => {
    await seat(LINE['line manager']!);
    for (const id of [4, YE]) { await toLeaders('talent', 1, id); await toPerson(id); }
    expect(await sees(lead, 4)).toBeNull();
    expect(await sees(subject, 4)).toBeNull();
    for (const hole of ['half', 'year']) {
      await run(`update onehr_ye_cycle set year = 2026, half = 2 where id = ${YE}`);
      expect(await sees(lead)).toEqual(STAR);
      await run(`update onehr_ye_cycle set ${hole} = null where id = ${YE}`);
      expect(await sees(lead), hole).toBeNull();
      expect(await sees(subject), hole).toBeNull();
    }
  });

  it('a current imported row with one of the four statuses; bands both or neither', async () => {
    await seat(LINE['line manager']!);
    await toLeaders();
    await toPerson();
    for (const [set, shown] of [
      ["source = 'system'", null], ["ended_at = '2026-12-01'", null], ["category = 'Unknown'", null],
      ["performance_band = 'EE'", { ...STAR, performanceBand: null, potentialBand: null }], ['potential_band = null', { ...STAR, performanceBand: null, potentialBand: null }],
    ] as const) {
      await run("update onehr_ye_talent_history set source = 'import', ended_at = null, category = 'Star', performance_band = 'AE', potential_band = 'High'");
      await run(`update onehr_ye_talent_history set ${set} where year = 2026`);
      expect(await sees(lead), set).toEqual(shown);
      expect(await sees(subject), set).toEqual(shown);
    }
  });
});

describe('the door itself', () => {
  it('another tenant: neither way', async () => {
    await seat(LINE['line manager']!);
    await toPerson();
    await toLeaders();
    // the other tenant's person 50 "manages" its own person 1, who has no history there
    await put('users', [{ id: 1, employee_id: 'E1', manager_id: 50 }, { id: 50, employee_id: 'E50', employment_id: outsider.employmentId }], other.tenantId);
    await put('cycles', [{ id: YE, name: 'FY2026 Year-End', year: 2026, half: 2 }], other.tenantId);
    await put('leader_releases', [{ cycle_id: YE, subject_id: 1, kind: 'talent' }], other.tenantId);
    expect(await sees(outsider)).toBeNull();
    expect(await sees(lead)).toEqual(STAR);
  });

  it('an archived login sees nothing', async () => {
    await seat(LINE['line manager']!);
    await toLeaders();
    await run(`update app_user set archived_at = now() where id = '${lead.ctx.userId}'`);
    try { expect(await sees(lead)).toBeNull(); } finally { await run(`update app_user set archived_at = null where id = '${lead.ctx.userId}'`); }
    expect(await sees(lead)).toEqual(STAR);
  });

  it('only for the people asked about', async () => {
    await seat(LINE['line manager']!);
    await toLeaders();
    expect(await sees(lead, YE, [2])).toBeNull();
    expect(await sees(lead, YE, [])).toBeNull();
    expect(await answer(lead, YE, [2, 1, 1])).toEqual(new Map([[1, { name: 'Star', slug: 'star', imported: true, perf: 'AE', pot: 'High' }]]));
  });

  it('pins, talent history and leader releases stay shut to the person and their leader, who reads only that their own people are released', async () => {
    await seat(LINE['line manager']!);
    await toLeaders();
    await toPerson();
    await put('talent_releases', [{ cycle_id: YE, subject_id: 3 }]); // nobody of this leader's
    await pin(PINNED);
    const read = async (who: Who, t: typeof y.onehrYeResultPin): Promise<Row[]> => withTenant(who.ctx, (tx) => tx.select().from(t));
    for (const who of [subject, lead]) for (const t of [y.onehrYeResultPin, y.onehrYeTalentHistory, y.onehrYeLeaderRelease]) {
      expect(await read(who, t as never)).toEqual([]);
    }
    for (const t of [y.onehrYeTalentRelease, y.onehrYeUserRole]) expect(await read(subject, t as never)).toEqual([]);
    // 12820: which of their own people are released, and the names of the user roles.
    const seen = await read(lead, y.onehrYeTalentRelease as never);
    expect(seen.map((r) => [r.cycleId, r.subjectId])).toEqual([[YE, 1]]);
    expect(Object.keys(seen[0]!).sort()).toEqual(['cycleId', 'releasedAt', 'releasedBy', 'releasedByUser', 'subjectId', 'tenantId']);
    expect((await read(lead, y.onehrYeUserRole as never)).map((r) => r.id).sort()).toEqual([1, 2, 3]);
  });

  it('runs as an owner with no BYPASSRLS, for the app role alone', async () => {
    const [f] = await owner.db.execute(sql`select r.rolname as owner, r.rolbypassrls or r.rolsuper as free, has_function_privilege('ai_hr_app', p.oid, 'execute') as app,
      has_function_privilege('ai_hr_ye_calc', p.oid, 'execute') as calc from pg_proc p join pg_roles r on r.oid = p.proowner where p.oid = ${FN}::regprocedure`) as unknown as Row[];
    expect(f).toEqual({ owner: testOwnerRole() ?? 'ai_hr_owner', free: false, app: true, calc: false });
  });
});

describe('an unreleased result, before release', () => {
  it("is the super admin's to read, not a tenant-wide HR admin's or performance partner's", async () => {
    await world();
    await pin(PINNED);
    await recorded();
    await put('tb_rounds', [{ id: 1, period_id: 1, cycle_id: YE, business_group: 'BGA', company: 'CoA' }]);
    const held = [y.onehrYeResultPin, y.onehrYeRatingRecord, y.onehrYeTbRound];
    const see = async (role: string): Promise<{ held: number[]; people: number }> => {
      const [p] = await owner.db.insert(s.person).values({ tenantId: base.tenantId, fullName: role, primaryEmail: `${randomUUID()}@example.invalid` }).returning({ id: s.person.id });
      const userId = await createAppUser(base.tenantId, p!.id, role as 'hr_admin');
      return withTenant({ tenantId: base.tenantId, userId, personId: p!.id, roles: [role] } as SessionContext, async (tx) => {
        const counts: number[] = [];
        for (const t of held) counts.push((await tx.select().from(t)).length);
        await tx.update(y.onehrYeResultPin).set({ band: role });
        return { held: counts, people: (await tx.select().from(y.onehrYePerson)).length };
      });
    };
    for (const role of ['hr_admin', 'performance_comp_partner', 'performance_partner']) expect(await see(role), role).toMatchObject({ held: [0, 0, 0] });
    expect((await owner.db.select().from(y.onehrYeResultPin)).map((r) => r.band)).toEqual([null]);
    expect(await see('super_admin')).toEqual({ held: [1, 1, 1], people: 4 });
    expect((await owner.db.select().from(y.onehrYeResultPin)).map((r) => r.band)).toEqual(['super_admin']);
  });
});
