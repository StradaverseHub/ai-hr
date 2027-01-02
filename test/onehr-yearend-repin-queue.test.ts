import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { getTableName, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hireEmployee } from '../core/org';
import { createDb, withTenant, type SessionContext, type Tx } from '../db/client';
import * as y from '../db/onehr-yearend-schema';
import { assertYearendCalcUrl, YearendCalcConnectionError } from '../db/yearend-calc';
import { adminCtx, closeAll, createAppUser, owner, seedBase, type Base } from './harness';
import { calcTestUrl, closeYearend, load, openYearend, ownAsInstallation, SEAT_TABLES, truncateYearend } from './support/yearend-release-db';

// Year-End step 8d: who may touch the re-pin queue, and what the calculation's login may read. Every value here is invented.
let admin: SessionContext; let other: SessionContext; let plain: SessionContext;
let boss: SessionContext; let otherBoss: SessionContext; let caller: SessionContext; let callerJob: string;
let calc: ReturnType<typeof createDb>;
const superOf = async (b: Base): Promise<SessionContext> => ({ tenantId: b.tenantId, userId: await createAppUser(b.tenantId, null, 'super_admin'), roles: ['super_admin'] } as SessionContext);
const CALC = (tenantId: string): SessionContext => ({ tenantId } as SessionContext);

beforeAll(async () => {
  await openYearend();
  const base = await seedBase();
  admin = adminCtx(base);
  const base2 = await seedBase();
  other = adminCtx(base2);
  plain = { ...admin, userId: await createAppUser(base.tenantId, null, 'employee'), roles: ['employee'] };
  boss = await superOf(base); otherBoss = await superOf(base2);
  const hired = await hireEmployee(admin, {
    person: { fullName: 'Person Fifty', primaryEmail: `${randomUUID()}@example.invalid` }, companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: '2020-01-01',
  });
  caller = { ...plain, userId: await createAppUser(base.tenantId, hired.personId, 'employee'), personId: hired.personId };
  callerJob = hired.employmentId;
  calc = createDb(calcTestUrl(), { max: 2 });
});
beforeEach(truncateYearend);
afterAll(async () => { await calc?.client.end(); await closeYearend(); await closeAll(); });

const refused = async (p: Promise<unknown>): Promise<string> => p.then(() => 'accepted', (e: { message: string; cause?: { message: string } }) => e.cause?.message ?? e.message);
/** A row put there by the installation, for the tests that only need one to exist. */
const put = (as: SessionContext, event = 'pm_final_band', axes: string[] | null = null) => owner.db.insert(y.onehrYeRepinQueue).values({ tenantId: as.tenantId, cycleId: 1, subjectId: 1, event, axes, requestedBy: as.userId! });
type Ask = { cycle?: number | null; axes?: string[] | null; config?: number | null };
const ask = (as: SessionContext, ids: (number | null)[], event: string, { cycle = 1, axes = null, config = null }: Ask = {}): Promise<string> => {
  const list = (v: unknown[] | null, type: string) => (v === null ? sql.raw('null') : sql.raw(`array[${v.map((x) => (x === null ? 'null' : `'${String(x)}'`)).join(',')}]::${type}[]`));
  return refused(withTenant(as, (tx) => tx.execute(sql`select app.onehr_ye_repin_ask(${cycle}::int, ${list(ids, 'int')}, ${event}, ${list(axes, 'text')}, ${config}::int)`)));
};
const queued = async () => (await owner.db.select().from(y.onehrYeRepinQueue)).map((q) => [q.tenantId, q.cycleId, q.subjectId, q.event, q.configCycleId, q.requestedBy]);
const asCalc = <T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> => calc.withTenant(CALC(tenantId), fn);
const seen = async (tenantId: string, table: string): Promise<number> => asCalc(tenantId, async (tx) => (await tx.execute(sql.raw(`select tenant_id from ${table}`))).length);
/** Year-End tables the re-pin never reads. A new table must be put on app.onehr_ye_calc_attach()'s list or here. */
const HIDDEN = ['activity_log', 'calib_bu_panel_unit', 'calib_unit_join', 'chair_call', 'curve_pass', 'cycle_exclusion', 'cycle_module', 'cycle_participant', 'offline_band', 'offline_result',
  'pbt_achievement', 'profile_follow', 'profile_refusal', 'release_facts', 'report_release', 'scope_move', 'tb_round', 'tb_round1_mark', 'tbox_person', 'tbox_saved', 'user_role', 'user_role_module'];
/** And the ones it reads: 44 whole, and some columns of a person, a calibrator's move and a leader's release. */
const READ = 44 + 3;
const OWN_TENANT = '(tenant_id = ( SELECT app.current_tenant_id() AS current_tenant_id))';
const DENIED = /permission denied for table/;

describe('an ordinary app user', () => {
  it('can\'t add a row by hand, for their own tenant or another', async () => {
    for (const as of [plain, caller, admin, boss]) for (const tenantId of [as.tenantId, other.tenantId]) {
      expect(await refused(withTenant(as, (tx) => tx.execute(sql`insert into onehr_ye_repin_queue (tenant_id, cycle_id, subject_id, event, requested_by) values (${tenantId}, 1, 1, 'pm_final_band', ${as.userId})`)))).toMatch(DENIED);
    }
    expect(await queued()).toEqual([]);
  });
  it('can\'t ask whose seat anyone holds, and is told only their own person id', async () => {
    for (const as of [boss, caller]) expect(await refused(withTenant(as, (tx) => tx.execute(sql`select app.onehr_ye_seats_over(50, array[1])`)))).toMatch(/permission denied for function/);
    await load(caller.tenantId, 'users', [{ id: 50, employee_id: 'EX50', full_name: 'Person Fifty', role: 'user', employment_id: callerJob }, { id: 51, employee_id: 'EX51', full_name: 'Person Fifty-one', role: 'user' }]);
    const me = async (as: SessionContext) => [...await withTenant(as, (tx) => tx.execute<{ id: number | null }>(sql`select app.onehr_ye_me() as id`))][0].id;
    expect([await me(caller), await me(plain), await me(boss), await me({ ...caller, tenantId: other.tenantId })]).toEqual([50, null, null, null]);
  });
  it('can\'t set the retry columns, read the queue, change it or empty it: nor can an admin', async () => {
    await put(plain);
    for (const as of [plain, admin]) {
      for (const q of ['select id from onehr_ye_repin_queue', 'update onehr_ye_repin_queue set attempts = 0', 'delete from onehr_ye_repin_queue',
        `insert into onehr_ye_repin_queue (tenant_id, cycle_id, subject_id, event, requested_by, attempts) values ('${as.tenantId}', 1, 1, 'x', '${as.userId}', 9)`]) {
        expect(await refused(withTenant(as, (tx) => tx.execute(sql.raw(q)))), q).toMatch(DENIED);
      }
    }
  });
  it('sees no pin and no 360 answer', async () => {
    await load(plain.tenantId, 'result_pins', [{ cycle_id: 1, subject_id: 1, kind: 'pm', band: 'ME' }]);
    await load(plain.tenantId, 'responses', [{ id: 1, assignment_id: 1, statement_id: 1, answer: 'H' }]);
    for (const t of ['onehr_ye_result_pin', 'onehr_ye_response']) {
      expect(await seen(plain.tenantId, t), t).toBe(1);
      expect((await withTenant(plain, (tx) => tx.execute(sql.raw(`select 1 from ${t}`)))).length, t).toBe(0);
    }
  });
});

// ── app.onehr_ye_repin_ask: the only way in ──
type World = Record<string, Record<string, unknown>[]>;
type Seat = 'super' | 'hod' | 'bu' | 'bgceo' | 'group';
const PM = ['pm']; const POT = ['pot']; const BOTH = ['pm', 'pot'];
/** Every event the re-pin knows: the seat its OneHR route asks for, and the axes it can move. */
const EVENTS: Record<string, [Seat, string[]]> = {
  pm_super_override: ['super', PM], pm_super_override_clear: ['super', PM], pm_final_band: ['super', PM], pm_final_band_clear: ['super', BOTH], pot_final_band: ['super', POT],
  pm_group_reopen: ['super', BOTH], chair_lock: ['super', BOTH], calib_unlock_hod: ['super', BOTH], calib_unlock_buceo: ['super', BOTH], calib_unlock_bugrp: ['super', BOTH],
  calib_unlock_bgceo: ['super', BOTH], calib_unlock_group: ['super', BOTH],
  pm_calib_lock_hod: ['hod', PM], pot_calib_lock_hod: ['hod', POT],
  pm_calib_lock_buceo: ['bu', PM], pot_calib_lock_buceo: ['bu', POT], talent_box_lock_buceo: ['bu', BOTH],
  pm_calib_lock_bgceo: ['bgceo', PM], pot_calib_lock_bgceo: ['bgceo', POT], talent_box_lock_bgceo: ['bgceo', BOTH], talent_box_lock_bu: ['bgceo', BOTH],
  pm_group_lock: ['group', BOTH], pm_calib_lock_group: ['group', BOTH], talent_box_lock_group: ['group', BOTH],
};
const UNIT = { business_group: 'BGA', company: 'CoA' };
const bg = (id: number, calibrator_id: number, set = {}) => ({ id, business_group: 'BGA', company: 'CoA', name: `Group ${id}`, calibrator_id, active: 1, ...set });
/** Person 1 is in the caller's unit, person 2 in another group; the caller is person 50. */
async function world(extra: World = {}, me: Record<string, unknown> = {}, one: Record<string, unknown> = {}): Promise<void> {
  const base: World = {
    cycles: [{ id: 1, name: 'Cycle A', half: 2, is_active: 1 }, { id: 2, name: 'Cycle B', half: 2, is_active: 0 }],
    users: [{ id: 1, employee_id: 'EX1', role: 'user', ...UNIT, department: 'D1', ...one }, { id: 2, employee_id: 'EX2', role: 'user', business_group: 'BGB', company: 'CoB', department: 'D1' },
      { id: 50, employee_id: 'EX50', role: 'user', business_group: 'BGA', company: 'CoZ', department: 'D9', employment_id: callerJob, ...me }],
  };
  for (const [name, rows] of Object.entries({ ...base, ...extra })) await load(caller.tenantId, name, rows);
}
const SEATS: Record<string, { seat: Seat | null; put: () => Promise<void> }> = {
  'no seat': { seat: null, put: () => world() },
  'their line manager only': { seat: null, put: () => world({}, {}, { manager_id: 50 }) },
  'their HOD': { seat: 'hod', put: () => world({}, {}, { hod_id: 50 }) },
  'the BU CEO of their unit': { seat: 'bu', put: () => world({ buceo_seats: [{ user_id: 50, ...UNIT }] }) },
  'the calibrator of the group they are named in': { seat: 'bu', put: () => world({ calib_bu_groups: [bg(1, 50)], calib_bu_group_people: [{ group_id: 1, business_group: 'BGA', user_id: 1 }] }) },
  'the calibrator of the group holding their department': { seat: 'bu', put: () => world({ calib_bu_groups: [bg(1, 50)], calib_bu_group_units: [{ group_id: 1, ...UNIT, department: 'D1' }] }) },
  'the calibrator of whoever is left of the unit': { seat: 'bu', put: () => world({ calib_bu_groups: [bg(1, 50)], calib_bu_group_left: [{ group_id: 1, ...UNIT }] }) },
  'their BG CEO': { seat: 'bgceo', put: () => world({}, { bgceo_bg: 'BGA' }) },
  'their Group Chief': { seat: 'group', put: () => world({ pm_calibration_groups: [{ id: 1, name: 'Chiefs', calibrator_id: 50 }], pm_calibration_group_members: [{ group_id: 1, subject_id: 1 }] }) },
};
const NOT_YOURS = 'yearend: not yours to re-pin';

describe('asking for a re-pin', () => {
  it.each(Object.entries(SEATS))('%s: only the events of that seat, only for their own people', async (_name, { seat, put: seated }) => {
    await seated();
    for (const [event, [needs]] of Object.entries(EVENTS)) {
      expect(await ask(caller, [1], event), event).toBe(needs === seat ? 'accepted' : NOT_YOURS);
      expect(await ask(caller, [2], event), `${event}, someone else's`).toBe(NOT_YOURS);
      expect(await ask(caller, [1, 2], event), `${event}, one of two`).toBe(NOT_YOURS);
      expect(await ask(caller, [50], event), `${event}, themselves`).toBe(seat === 'bgceo' && needs === 'bgceo' ? 'accepted' : seat === 'bu' && needs === 'bu' && _name.startsWith('the calibrator') ? 'accepted' : NOT_YOURS);
    }
    const rows = (await queued()).filter((r) => r[2] === 1);
    expect(rows.map((r) => r[3]).sort()).toEqual(Object.keys(EVENTS).filter((e) => EVENTS[e][0] === seat).sort());
    for (const r of rows) expect(r).toEqual([caller.tenantId, 1, 1, r[3], 1, caller.userId]);
  });
  it('the super admin: every event, each on its own axes and no other', async () => {
    await world();
    for (const [event, [, axes]] of Object.entries(EVENTS)) {
      expect(await ask(boss, [1, 2, 2], event), event).toBe('accepted');
      for (const axis of BOTH) expect(await ask(boss, [1], event, { axes: [axis] }), `${event} ${axis}`).toBe(axes.includes(axis) ? 'accepted' : 'yearend: this event does not re-pin that axis');
      for (const wrong of [[], ['kpi'], [null as unknown as string], [...axes, 'kpi']]) expect(await ask(boss, [1], event, { axes: wrong }), `${event} ${wrong}`).toBe('yearend: this event does not re-pin that axis');
    }
    expect((await queued()).filter((r) => r[3] === 'chair_lock' && r[2] === 2).length).toBe(1); // named twice, queued once
  });
  it('an unknown event is refused, whoever asks', async () => {
    await world({}, {}, { hod_id: 50 });
    for (const as of [boss, caller]) for (const event of ['', 'pm_calib_lock', 'pm_calib_lock_HOD', 'late_band', 'pm_group_lock ']) expect(await ask(as, [1], event), event).toBe('yearend: this event re-pins nothing');
    expect(await queued()).toEqual([]);
  });
  it('an HR admin, or a user no person is linked to, holds no seat', async () => {
    await world({}, {}, { hod_id: 50 });
    for (const as of [admin, plain]) for (const event of Object.keys(EVENTS)) expect(await ask(as, [1], event), event).toBe(NOT_YOURS);
  });
  it.each([
    ['who has left', { left_at: '2026-01-01T00:00:00Z' }], ['whose account is an admin\'s', { role: 'admin' }],
  ])('a HOD %s asks for nothing', async (_name, me) => {
    await world({}, me, { hod_id: 50 });
    expect(await ask(caller, [1], 'pm_calib_lock_hod')).toBe(NOT_YOURS);
  });
  it.each<[string, Record<string, unknown>, string]>([
    ['one of them left', { left_at: '2026-01-01T00:00:00Z' }, 'accepted'], ['one of them an admin account', { role: 'admin' }, 'accepted'], ['both current', {}, NOT_YOURS],
  ])('a HOD with two records, %s: the current one counts, and two current ones are nobody', async (_name, second, answer) => {
    await world({}, {}, { hod_id: 50 });
    await load(caller.tenantId, 'users', [{ id: 51, employee_id: 'EX51', role: 'user', ...UNIT, department: 'D1', employment_id: callerJob, ...second }]);
    expect(await ask(caller, [1], 'pm_calib_lock_hod')).toBe(answer);
  });
  it.each<[string, World, Record<string, unknown>]>([
    ['a BU CEO seat', { buceo_seats: [{ user_id: 50, business_group: 'BGC', company: 'CoC' }] }, {}], ['the older BU CEO mark', {}, { buceo_company: 'CoC' }],
    ['a BG CEO seat', {}, { bgceo_bg: 'BGC' }], ['a calibration group', { calib_bu_groups: [bg(1, 50)] }, {}], ['a Group Chief group', { pm_calibration_groups: [{ id: 1, name: 'Chiefs', calibrator_id: 50 }] }, {}],
  ])('a HOD who also holds %s has no HOD role', async (_name, extra, me) => {
    await world(extra, me, { hod_id: 50 });
    expect(await ask(caller, [1], 'pm_calib_lock_hod')).toBe(NOT_YOURS);
  });
  it.each<[string, World]>([
    ['the group is switched off', { calib_bu_groups: [bg(1, 50, { active: 0 })], calib_bu_group_left: [{ group_id: 1, ...UNIT }] }],
    ['they are named in another\'s group', { calib_bu_groups: [bg(1, 50), bg(2, 2)], calib_bu_group_left: [{ group_id: 1, ...UNIT }], calib_bu_group_people: [{ group_id: 2, business_group: 'BGA', user_id: 1 }] }],
    ['another\'s group holds their department', { calib_bu_groups: [bg(1, 50), bg(2, 2)], calib_bu_group_left: [{ group_id: 1, ...UNIT }], calib_bu_group_units: [{ group_id: 2, ...UNIT, department: 'D1' }] }],
    ['the group leaves them out', { calib_bu_groups: [bg(1, 50)], calib_bu_group_units: [{ group_id: 1, ...UNIT, department: 'D1' }], calib_bu_group_left: [{ group_id: 1, ...UNIT }], calib_bu_group_out: [{ group_id: 1, business_group: 'BGA', user_id: 1 }] }],
  ])('a calibrator is refused when %s', async (_name, extra) => {
    await world(extra);
    expect(await ask(caller, [1], 'pm_calib_lock_buceo')).toBe(NOT_YOURS);
  });
  it('another tenant\'s people, cycles and seats don\'t count', async () => {
    await world({}, {}, { hod_id: 50 });
    await load(other.tenantId, 'users', [{ id: 7, employee_id: 'EX7', role: 'user', hod_id: 50, ...UNIT }]);
    await load(other.tenantId, 'cycles', [{ id: 9, name: 'Cycle C', half: 2, is_active: 1 }]);
    await load(other.tenantId, 'buceo_seats', [{ user_id: 50, ...UNIT }]);
    for (const as of [boss, caller]) expect(await ask(as, [7], 'pm_calib_lock_hod')).toBe('yearend: no such person to re-pin');
    for (const as of [boss, caller]) expect(await ask(as, [1], 'pm_calib_lock_hod', { cycle: 9 })).toBe('yearend: no such cycle to re-pin');
    expect(await ask(boss, [1], 'pm_calib_lock_hod', { config: 9 })).toBe('yearend: no such cycle to re-pin');
    expect(await ask(caller, [1], 'pm_calib_lock_buceo')).toBe(NOT_YOURS); // the seat row is the other tenant's
    expect(await ask(otherBoss, [1], 'pm_final_band', { cycle: 9 })).toBe('yearend: no such person to re-pin');
    expect(await ask(caller, [1], 'pm_calib_lock_hod')).toBe('accepted'); // and the other tenant's seat takes no HOD role away
    expect(await queued()).toEqual([[caller.tenantId, 1, 1, 'pm_calib_lock_hod', 1, caller.userId]]);
  });
  describe('units calibrated together', () => {
    const JOIN = [{ cycle_id: 1, business_group: 'BGA', company: 'CoL', lead: 'CoL' }, { cycle_id: 1, business_group: 'BGA', company: 'CoA', lead: 'CoL' }];
    const LOCKS = ['pm_calib_lock_buceo', 'pot_calib_lock_buceo'];
    const ceo = (company: string, more: World = {}): Promise<void> => world({ buceo_seats: [{ user_id: 50, business_group: 'BGA', company }], ...more });
    const answers = async (ids: number[]) => Object.fromEntries(await Promise.all([...LOCKS, 'talent_box_lock_buceo'].map(async (e) => [e, await ask(caller, ids, e)] as const)));
    const all = (locks: string, box: string) => ({ pm_calib_lock_buceo: locks, pot_calib_lock_buceo: locks, talent_box_lock_buceo: box });

    it('the lead unit\'s CEO locks the joined unit with their own, in one ask; the Talent Box lock stays one unit\'s', async () => {
      await ceo('CoL', { calib_unit_joins: JOIN });
      await load(caller.tenantId, 'users', [{ id: 3, employee_id: 'EX3', role: 'user', business_group: 'BGA', company: 'CoL' }]);
      expect(await answers([1, 3])).toEqual(all('accepted', NOT_YOURS));
      expect(await answers([3])).toEqual(all('accepted', 'accepted'));
      expect(await answers([1, 2, 3])).toEqual(all(NOT_YOURS, NOT_YOURS));
    });
    it('the joined unit\'s own CEO locks neither', async () => {
      await ceo('CoA', { calib_unit_joins: JOIN });
      expect(await answers([1])).toEqual(all(NOT_YOURS, 'accepted'));
    });
    it.each<[string, Record<string, unknown>[]]>([
      ['no unit is joined', []], ['another unit is joined', [JOIN[0], { ...JOIN[1], company: 'CoX' }]], ['the join is another cycle\'s', JOIN.map((j) => ({ ...j, cycle_id: 2 }))],
      ['the join is another business group\'s', JOIN.map((j) => ({ ...j, business_group: 'BGB' }))],
    ])('the lead unit\'s CEO is refused when %s, and the unit\'s own CEO is not', async (_name, calib_unit_joins) => {
      await ceo('CoL', { calib_unit_joins });
      expect(await answers([1])).toEqual(all(NOT_YOURS, NOT_YOURS));
      await load(caller.tenantId, 'buceo_seats', [{ user_id: 50, ...UNIT }]);
      expect(await answers([1])).toEqual(all('accepted', 'accepted'));
    });
    it('another tenant\'s join counts for nobody here', async () => {
      await ceo('CoL');
      await load(other.tenantId, 'cycles', [{ id: 1, name: 'Cycle A', half: 2, is_active: 1 }]);
      await load(other.tenantId, 'calib_unit_joins', JOIN);
      expect(await answers([1])).toEqual(all(NOT_YOURS, NOT_YOURS));
    });
  });
  describe('the unit\'s CEO locks only their own box', () => {
    const seat = [{ user_id: 50, ...UNIT }];
    const theirs = { calib_bu_groups: [bg(1, 2)] };
    const cfo = (panel: Record<string, unknown> = {}, group: Record<string, unknown> = {}): World => ({
      calib_bu_groups: [bg(1, 1, { panel_id: 5, ...group })], calib_bu_panels: [{ id: 5, ...UNIT, name: 'Panel', active: 1, tag: 'BGCFO', ...panel }],
    });
    const EVERY = ['pm_calib_lock_buceo', 'pot_calib_lock_buceo', 'talent_box_lock_buceo'];
    const answers = (ids: number[]) => Promise.all(EVERY.map((e) => ask(caller, ids, e)));
    it.each<[string, World, number]>([
      ['named in another\'s calibration group', { ...theirs, calib_bu_group_people: [{ group_id: 1, business_group: 'BGA', user_id: 1 }] }, 1],
      ['in a department another\'s group holds', { ...theirs, calib_bu_group_units: [{ group_id: 1, ...UNIT, department: 'D1' }] }, 1],
      ['left over, and taken by another\'s group', { ...theirs, calib_bu_group_left: [{ group_id: 1, ...UNIT }] }, 1],
      ['the BG CFO', cfo(), 1],
    ])('not someone %s', async (_name, extra, id) => {
      await world({ buceo_seats: seat, ...extra });
      expect(await answers([id])).toEqual([NOT_YOURS, NOT_YOURS, NOT_YOURS]);
    });
    // One seat a unit, so the unit's CEO as a subject is the caller, placed in their own unit.
    it('not the unit\'s CEO themself', async () => {
      await world({ buceo_seats: seat }, UNIT);
      expect(await answers([50])).toEqual([NOT_YOURS, NOT_YOURS, NOT_YOURS]);
      expect(await answers([1])).toEqual(['accepted', 'accepted', 'accepted']);
    });
    it.each<[string, World]>([
      ['a group that is switched off names them', { calib_bu_groups: [bg(1, 2, { active: 0 })], calib_bu_group_people: [{ group_id: 1, business_group: 'BGA', user_id: 1 }] }],
      ['the group holding their department leaves them out', { ...theirs, calib_bu_group_units: [{ group_id: 1, ...UNIT, department: 'D1' }], calib_bu_group_left: [{ group_id: 1, ...UNIT }], calib_bu_group_out: [{ group_id: 1, business_group: 'BGA', user_id: 1 }] }],
      ['their own group holds their department', { calib_bu_groups: [bg(1, 1)], calib_bu_group_units: [{ group_id: 1, ...UNIT, department: 'D1' }] }],
      ['their panel is not the BG CFO\'s', cfo({ tag: 'CG' })], ['the BG CFO panel is switched off', cfo({ active: 0 })], ['their BG CFO group is switched off', cfo({}, { active: 0 })],
      ['their BG CFO group is another business group\'s', cfo({}, { business_group: 'BGB' })], ['they hold the CEO seat of another unit', { buceo_seats: [...seat, { user_id: 1, business_group: 'BGA', company: 'CoL' }] }],
    ])('still someone when %s', async (_name, extra) => {
      await world({ buceo_seats: seat, ...extra });
      expect(await answers([1])).toEqual(['accepted', 'accepted', 'accepted']);
    });
  });
  it.each([[1, 2], [2, 1]])('someone listed in two Group Chief groups is in both locks: the caller leads group %i', async (mine, theirs) => {
    await world({ pm_calibration_groups: [{ id: mine, name: 'Mine', calibrator_id: 50 }, { id: theirs, name: 'Theirs', calibrator_id: 2 }],
      pm_calibration_group_members: [{ group_id: 1, subject_id: 1 }, { group_id: 2, subject_id: 1 }] });
    expect(await ask(caller, [1], 'pm_calib_lock_group')).toBe('accepted');
    expect(await ask(caller, [1, 2], 'pm_calib_lock_group')).toBe(NOT_YOURS);
  });
  it('a cycle that isn\'t the active one, or its settings, is the super admin\'s alone', async () => {
    await world({}, {}, { hod_id: 50 });
    for (const other of [{ cycle: 2 }, { config: 2 }, { cycle: 2, config: 2 }]) expect(await ask(caller, [1], 'pm_calib_lock_hod', other)).toBe('yearend: only the super admin re-pins another cycle');
    for (const cycle of [3, null]) for (const as of [boss, caller]) expect(await ask(as, [1], 'pm_calib_lock_hod', { cycle })).toBe('yearend: no such cycle to re-pin');
    expect(await ask(caller, [1], 'pm_calib_lock_hod', { config: 1 })).toBe('accepted');
    expect(await ask(boss, [1], 'pm_calib_lock_hod', { cycle: 2 })).toBe('accepted');
    expect(await ask(boss, [1], 'pm_calib_lock_hod', { cycle: 2, config: 2 })).toBe('accepted');
    expect((await queued()).map((r) => [r[1], r[4]]).sort()).toEqual([[1, 1], [2, 1], [2, 2]]); // none named: the active one, set here and not at the drain
  });
  it('takes 1 to 5000 people, all of them real', async () => {
    await world();
    const many = Array.from({ length: 5001 }, (_, i) => i + 1000);
    await owner.db.execute(sql`insert into onehr_ye_person (tenant_id, id, employee_id, full_name, role) select ${boss.tenantId}, i, 'EXAMPLE-' || i, 'Example ' || i, 'user' from generate_series(1000, 6000) i`);
    expect(await ask(boss, many, 'pm_final_band')).toBe('yearend: a re-pin takes 1 to 5000 people');
    expect(await ask(boss, [], 'pm_final_band')).toBe('yearend: a re-pin takes 1 to 5000 people');
    for (const ids of [[999], [1, 999], [null], [1, null]]) expect(await ask(boss, ids, 'pm_final_band')).toBe('yearend: no such person to re-pin');
    expect(await queued()).toEqual([]);
    expect(await ask(boss, many.slice(1), 'pm_final_band')).toBe('accepted');
    expect((await queued()).length).toBe(5000);
  });
  it('needs a signed-in user, and is the app\'s to call and nobody else\'s', async () => {
    await world();
    expect(await ask({ ...boss, userId: undefined } as unknown as SessionContext, [1], 'pm_final_band')).toBe('yearend: a re-pin needs a signed-in user');
    expect(await refused(asCalc(boss.tenantId, (tx) => tx.execute(sql`select app.onehr_ye_repin_ask(1, array[1], 'pm_final_band', null, null)`)))).toMatch(/permission denied for function/);
    const fns = [...await owner.db.execute(sql`select p.proname as name, p.prosecdef as definer, p.proconfig as config, has_function_privilege('ai_hr_app', p.oid, 'EXECUTE') as app,
      exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0) as everyone
      from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in ('onehr_ye_me', 'onehr_ye_seats_over', 'onehr_ye_repin_ask') order by 1`)];
    const pinned = { definer: true, config: ['search_path=pg_catalog, public, pg_temp'], everyone: false };
    expect(fns).toEqual([{ name: 'onehr_ye_me', app: true, ...pinned }, { name: 'onehr_ye_repin_ask', app: true, ...pinned }, { name: 'onehr_ye_seats_over', app: false, ...pinned }]);
  });
  it('the table itself refuses a malformed event or axis, even from the installation', async () => {
    for (const [event, axes] of [['', null], ['Not an event', null], ['e', ['kpi']], ['e', ['talent']], ['e', []]] as [string, string[] | null][]) expect(await refused(put(admin, event, axes))).toMatch(/check constraint/);
  });
});

// Everywhere else here the functions belong to the test's superuser. On an installation they and their tables are ai_hr_owner's, which has no
// BYPASSRLS and reads its own tables only because their row security is not forced: this proves the functions work as that owner.
describe('asking for a re-pin, with everything owned as on an installation', () => {
  let giveBack: () => Promise<void>;
  beforeAll(async () => {
    giveBack = await ownAsInstallation([...SEAT_TABLES, getTableName(y.onehrYeRepinQueue)], ['app.onehr_ye_me()', 'app.onehr_ye_seats_over(integer, integer[])', 'app.onehr_ye_repin_ask(integer, integer[], text, text[], integer)']);
  });
  afterAll(async () => { await giveBack?.(); });

  it.each(Object.entries(SEATS))('%s: the same answers', async (_name, { seat, put: seated }) => {
    await seated();
    for (const [event, [needs]] of Object.entries(EVENTS)) expect(await ask(caller, [1], event), event).toBe(needs === seat ? 'accepted' : NOT_YOURS);
    expect(await ask(boss, [1, 2], 'pm_final_band')).toBe('accepted');
  });
});

describe('the calculation\'s login', () => {

  it('is a plain login: no BYPASSRLS, nothing above it, a member of nothing', async () => {
    expect([...await owner.db.execute(sql`select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication,
      (select count(*)::int from pg_auth_members m where m.member = r.oid or m.roleid = r.oid) as memberships from pg_roles r where rolname = 'ai_hr_ye_calc'`)])
      .toEqual([{ rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false, rolreplication: false, memberships: 0 }]);
  });
  it('reads only the tables the re-pin needs, and none outside Year-End but what every session reads', async () => {
    const rows = [...await owner.db.execute(sql`select c.relname as name, has_any_column_privilege('ai_hr_ye_calc', c.oid, 'SELECT') as read,
      has_any_column_privilege('ai_hr_ye_calc', c.oid, 'INSERT') as add, has_any_column_privilege('ai_hr_ye_calc', c.oid, 'UPDATE') as change,
      has_table_privilege('ai_hr_ye_calc', c.oid, 'DELETE, TRUNCATE') as remove
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm') order by 1`)] as { name: string; read: boolean; add: boolean; change: boolean; remove: boolean }[];
    const ye = rows.filter((r) => r.name.startsWith('onehr_ye_'));
    expect(ye.filter((r) => !r.read).map((r) => r.name.slice('onehr_ye_'.length))).toEqual(HIDDEN);
    expect(rows.filter((r) => !r.name.startsWith('onehr_ye_') && (r.read || r.change || r.remove || r.add)).map((r) => r.name)).toEqual([]);
    expect(rows.filter((r) => r.add).map((r) => r.name)).toEqual([]);
    expect(rows.filter((r) => r.change).map((r) => r.name)).toEqual(['onehr_ye_repin_queue', 'onehr_ye_result_pin']);
    expect(rows.filter((r) => r.remove).map((r) => r.name)).toEqual(['onehr_ye_repin_queue']);
  });
  it('is refused a person\'s contact and employment details, and a calibrator\'s reason, and when a leader was shown a result', async () => {
    for (const q of ['email from onehr_ye_person', 'employee_id from onehr_ye_person', 'employment_id from onehr_ye_person', 'confirmation_date from onehr_ye_person', 'justification from onehr_ye_calib_adjustment',
      'released_at from onehr_ye_leader_release']) {
      expect(await refused(asCalc(admin.tenantId, (tx) => tx.execute(sql.raw(`select ${q}`)))), q).toMatch(DENIED);
    }
  });
  it('is held to its tenant by every policy written for it', async () => {
    const rows = [...await owner.db.execute(sql`select p.polname as name, pg_get_expr(p.polqual, p.polrelid) as reads, pg_get_expr(p.polwithcheck, p.polrelid) as writes, p.polcmd as cmd
      from pg_policy p where 'ai_hr_ye_calc'::regrole = any(p.polroles)`)] as { name: string; reads: string; writes: string | null; cmd: string }[];
    expect(rows.length).toBe(READ + 3); // a read policy on each table it reads; the pin's correction; the queue's retry and removal
    for (const r of rows) expect([r.reads, r.writes], r.name).toEqual([OWN_TENANT, r.cmd === 'w' ? OWN_TENANT : null]);
  });
  it('sees its own tenant\'s rows and no other\'s, and nothing with no tenant set', async () => {
    for (const t of [admin.tenantId, other.tenantId]) {
      await load(t, 'result_pins', [{ cycle_id: 1, subject_id: 1, kind: 'pm', band: 'ME' }]);
      await load(t, 'users', [{ id: 1, employee_id: 'EX1', full_name: 'Person One', role: 'user' }]);
      await load(t, 'responses', [{ id: 1, assignment_id: 1, statement_id: 1, answer: 'H' }]);
    }
    await put(admin); await put(other);
    for (const t of ['onehr_ye_result_pin', 'onehr_ye_person', 'onehr_ye_response', 'onehr_ye_repin_queue']) {
      expect([...await asCalc(admin.tenantId, (tx) => tx.execute(sql.raw(`select tenant_id from ${t}`)))], t).toEqual([{ tenant_id: admin.tenantId }]);
      const bare = await calc.db.execute(sql.raw(`select 1 from ${t}`)).then((r) => r.length, () => 0);
      expect(bare, `${t}, no tenant`).toBe(0);
    }
    await asCalc(admin.tenantId, (tx) => tx.execute(sql`update onehr_ye_result_pin set band = 'EE'`));
    await asCalc(admin.tenantId, (tx) => tx.execute(sql`delete from onehr_ye_repin_queue`));
    expect((await owner.db.select().from(y.onehrYeResultPin)).map((r) => [r.tenantId === admin.tenantId, r.band]).sort()).toEqual([[false, 'ME'], [true, 'EE']]);
    expect((await owner.db.select().from(y.onehrYeRepinQueue)).map((r) => r.tenantId)).toEqual([other.tenantId]);
  });
  it('corrects a pin\'s band, and can\'t make, move or remove one', async () => {
    for (const q of [`insert into onehr_ye_result_pin (tenant_id, cycle_id, subject_id, kind) values ('${admin.tenantId}', 1, 1, 'pm')`, 'update onehr_ye_result_pin set subject_id = 2',
      'update onehr_ye_result_pin set pinned_at = null', 'delete from onehr_ye_result_pin', 'update onehr_ye_repin_queue set subject_id = 2',
      'update onehr_ye_rating_record set frozen_at = null', 'update onehr_ye_response set answer = null']) {
      expect(await refused(asCalc(admin.tenantId, (tx) => tx.execute(sql.raw(q)))), q).toMatch(DENIED);
    }
  });
});

describe('attaching the login', () => {
  const shape = async () => [...await owner.db.execute(sql`select c.relname, c.relrowsecurity, c.relforcerowsecurity, (select string_agg(x, ',' order by x) from unnest(c.relacl::text[]) x) as acl,
    (select string_agg(a.attname || a.attacl::text, ',' order by a.attname) from pg_attribute a where a.attrelid = c.oid and a.attacl is not null) as columns,
    (select string_agg(p.polname, ',' order by p.polname) from pg_policy p where p.polrelid = c.oid) as policies
    from pg_class c where c.relkind = 'r' and c.relname like 'onehr\_ye\_%' order by 1`)];
  const attach = async () => [...await owner.db.execute<{ n: number }>(sql`select app.onehr_ye_calc_attach() as n`)][0].n;

  it('a second run changes nothing and keeps the rows; a grant it does not give is taken back', async () => {
    await put(admin);
    const before = await shape();
    expect(await attach()).toBe(READ);
    expect(before.length).toBe(READ + HIDDEN.length);
    expect(await shape()).toEqual(before);
    expect(before.find((r) => r.relname === getTableName(y.onehrYeRepinQueue))).toMatchObject({ relrowsecurity: true, relforcerowsecurity: false });
    expect((await owner.db.select().from(y.onehrYeRepinQueue)).length).toBe(1);
    await owner.db.execute(sql`grant select on onehr_ye_activity_log to ai_hr_ye_calc`);
    await owner.db.execute(sql`grant insert (band) on onehr_ye_result_pin to ai_hr_ye_calc`);
    await attach();
    expect(await shape()).toEqual(before);
  });
  it('is the owner\'s to run, never the app\'s or the login\'s own', async () => {
    expect(await refused(withTenant(boss, (tx) => tx.execute(sql`select app.onehr_ye_calc_attach()`)))).toContain('permission denied for function');
    expect(await refused(asCalc(admin.tenantId, (tx) => tx.execute(sql`select app.onehr_ye_calc_attach()`)))).toContain('permission denied for function');
  });
});

describe('the calc login\'s setting', () => {
  const URLS = { DATABASE_URL: 'postgres://ai_hr_app:pw@db.example.test/x', MIGRATION_DATABASE_URL: 'postgres://ai_hr_owner:pw@db.example.test/x', PLATFORM_DATABASE_URL: 'postgres://ai_hr_platform:pw@db.example.test/x' };
  it('has no fallback, and refuses any other login of the app under any spelling', () => {
    const own = 'postgres://ai_hr_ye_calc:pw@db.example.test/x';
    expect(assertYearendCalcUrl({ ...URLS, YEAREND_CALC_DATABASE_URL: own })).toBe(own);
    for (const stranger of ['postgres://someone_else:pw@db.example.test/x', 'postgres://AI_HR_YE_CALC:pw@db.example.test/x', 'postgres://db.example.test/x']) {
      expect(() => assertYearendCalcUrl({ ...URLS, YEAREND_CALC_DATABASE_URL: stranger }), stranger).toThrow('must be the ai_hr_ye_calc login');
    }
    for (const bad of [undefined, '  ', ...Object.values(URLS), 'postgres://ai_hr_app:pw@other.example.test/x?sslmode=require']) {
      expect(() => assertYearendCalcUrl({ ...URLS, YEAREND_CALC_DATABASE_URL: bad }), String(bad)).toThrow(YearendCalcConnectionError);
    }
  });
});

// The file an installation runs by hand, through psql as it says there. The role is the whole cluster's and other test files are using it,
// so only the re-run is tested here; creating it, and a role it must refuse, were run by hand.
const PSQL = ['/opt/homebrew/opt/postgresql@16/bin/psql', '/usr/lib/postgresql/16/bin/psql', '/usr/bin/psql', '/usr/local/bin/psql'].find((p) => existsSync(p));
describe.skipIf(!PSQL)('the DBA\'s file that makes the login', () => {
  const run = (): string => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.AIHR_BOOTSTRAP_YE_CALC_PW;
    return execFileSync(PSQL!, ['-Xq', '-f', 'deploy/runner-control/yearend-calc-role.sql', process.env.TEST_MIGRATION_DATABASE_URL!], { env, encoding: 'utf8', stdio: 'pipe' });
  };
  it('runs again with no password on an existing role, printing nothing and changing nothing', async () => {
    const role = async () => [...await owner.db.execute(sql`select rolcanlogin, rolsuper, rolbypassrls, rolpassword from pg_authid where rolname = 'ai_hr_ye_calc'`)];
    const before = await role();
    expect(run()).toBe('');
    expect(run()).toBe('');
    expect(await role()).toEqual(before);
    expect([...await owner.db.execute(sql`select has_database_privilege('ai_hr_ye_calc', current_database(), 'CONNECT') as ok`)]).toEqual([{ ok: true }]);
    expect(await seen(admin.tenantId, 'onehr_ye_cycle')).toBe(0); // the login still works
  });
});
