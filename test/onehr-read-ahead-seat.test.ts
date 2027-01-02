/** OneHR's readings for calibrators: whose turn it is, asked as each kind of storage owner. Invented people, units and figures. */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
// The timer runs at all only with one kind approved; the jobs below are of the other, so none is read.
vi.mock('../lib/ai/onehr-read-ahead-approvals', async (importActual) => ({ ...await importActual<typeof import('../lib/ai/onehr-read-ahead-approvals')>(), readAheadReviewStatus: (kind: string) => kind === 'comp_lm' ? 'approved' : 'pending' }));
import type { SessionContext, Tx } from '../db/client';
import { createCompany } from '../core/admin';
import { mySeatTurnTx, runReadAhead, seatsDue, seatTurn, type Seat } from '../packs/performance/onehr/read-ahead';
import { closeAll, owner } from './harness';
import { buildFixture, kpiLine, reviewOf, year, type Fixture } from './performance-unit-exclusion-fixture';

// S is read about. M1 is S's HOD, M2 their unit's BU CEO, R the business group's; E holds the second unit's seat (E2).
// F calibrates a unit group and C a calibration group, each with nobody in it until a case adds them; A and T hold nothing.
let f: Fixture, S: string, holding: string;
const id = Object.fromEntries(['hod', 'bu', 'bg', 'bu2', 'group', 'chief', 'hand', 'unitGroup', 'chiefGroup', 'seatA', 'seatB', 'seatBg'].map((k) => [k, randomUUID()])) as Record<string, string>;
type Session = 'hod' | 'bu' | 'bg' | 'bu2' | 'group' | 'chief' | 'hand';
const emp = (name: string) => f.P[name].employmentId;
const user = (name: string) => f.U[name].userId as string;
const START = `${year - 1}-01-01`;
const raw = (query: SQL) => owner.db.transaction(async (tx) => { await tx.execute(sql`set local session_replication_role = replica`); await tx.execute(query); });

beforeAll(async () => {
  f = await buildFixture();
  S = await reviewOf(f.cycleId, f.P.S);
  holding = (await createCompany(f.a, { legalName: 'Invented Holding Sdn Bhd' })).id;
  const t = f.b.tenantId, by = f.a.userId;
  await raw(sql`update company set parent_company_id = ${holding} where id in (${f.b.companyId}, ${f.companyB})`);
  await raw(sql`update performance_onehr_review set results_submitted_at = now(), kpis = ${JSON.stringify([kpiLine({ title: 'Invented line', moderator: emp('M0'), locked: true }), kpiLine({ title: 'Another line', moderator: emp('M0'), locked: true })])}::jsonb where review_id = ${S}`);
  await raw(sql`insert into performance_hod_assignment (tenant_id, subject_employment_id, hod_employment_id, valid_from, source, created_by) values (${t}, ${emp('S')}, ${emp('M1')}, ${START}, 'admin', ${by})`);
  await raw(sql`insert into performance_onehr_bu_group (id, tenant_id, company_id, name, calibrator_employment_id, created_by) values (${id.unitGroup}, ${t}, ${f.b.companyId}, 'Invented team', ${emp('F')}, ${by})`);
  await raw(sql`insert into performance_calibration_group (id, tenant_id, name, created_by) values (${id.chiefGroup}, ${t}, 'Invented function', ${by})`);
  await raw(sql`insert into performance_leader_seat (id, tenant_id, seat_type, company_id, calibration_group_id, holder_employment_id, valid_from, source, created_by) values
    (${id.seatA}, ${t}, 'bu_ceo', ${f.b.companyId}, null, ${emp('M2')}, ${START}, 'admin', ${by}), (${id.seatB}, ${t}, 'bu_ceo', ${f.companyB}, null, ${emp('E2')}, ${START}, 'admin', ${by}),
    (${id.seatBg}, ${t}, 'bg_ceo', ${holding}, null, ${emp('R')}, ${START}, 'admin', ${by}), (${randomUUID()}, ${t}, 'group_chief', null, ${id.chiefGroup}, ${emp('C')}, ${START}, 'admin', ${by})`);
  const session = (key: Session, tier: string, kind: string | null, over: { company?: string; hod?: string; group?: string; chief?: string; list?: string[] } = {}) => raw(sql`
    insert into performance_onehr_calibration (id, tenant_id, cycle_id, name, tier, anchor_kind, company_id, anchor_employment_id, bu_group_id, calibration_group_id, reviewer_user_ids)
    values (${id[key]}, ${t}, ${f.cycleId}, ${`Invented ${key}`}, ${tier}, ${kind}, ${over.company ?? null}, ${over.hod ?? null}, ${over.group ?? null}, ${over.chief ?? null}, ${`{${(over.list ?? []).join(',')}}`}::uuid[])`);
  await session('hod', 'hod', 'hod', { hod: emp('M1') });
  await session('bu', 'bu', 'bu_ceo', { company: f.b.companyId, list: [user('A')] });
  await session('bu2', 'bu', 'bu_ceo', { company: f.companyB });
  await session('bg', 'bg', 'bg_ceo', { company: holding });
  await session('group', 'bu', 'bu_group', { company: f.b.companyId, group: id.unitGroup });
  await session('chief', 'group', 'group_chief', { chief: id.chiefGroup });
  await session('hand', 'hod', null, { company: f.b.companyId, list: [user('A'), user('M1')] });
  for (const key of ['hod', 'bu', 'bg'] as const) await raw(entry(key));
}, 120_000);
afterAll(closeAll);

const entry = (key: Session) => sql`insert into performance_onehr_calibration_entry (tenant_id, session_id, review_id, employment_id) values (${f.b.tenantId}, ${id[key]}, ${S}, ${emp('S')})`;
const noEntry = (key: Session) => sql`delete from performance_onehr_calibration_entry where session_id = ${id[key]}`;
const submit = (key: Session) => sql`update performance_onehr_calibration set performance_locked_at = now() where id = ${id[key]}`;
const confirm = (key: Session) => sql`update performance_onehr_calibration_entry set performance_locked_at = now() where session_id = ${id[key]}`;
const kind = (value: string) => sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{kind}', ${JSON.stringify(value)}::jsonb) where cycle_id = ${f.cycleId}`;
const holder = (seat: string, name: string) => sql`update performance_leader_seat set holder_employment_id = ${emp(name)} where id = ${id[seat]}`;
const seatEnded = (seat: string) => sql`update performance_leader_seat set valid_to = ${`${year - 1}-06-01`} where id = ${id[seat]}`;
const hodIs = (name: string) => sql`update performance_hod_assignment set hod_employment_id = ${emp(name)}`;
const inUnitGroup = () => sql`insert into performance_onehr_bu_group_member (tenant_id, group_id, employment_id, created_by) values (${f.b.tenantId}, ${id.unitGroup}, ${emp('S')}, ${f.a.userId})`;
const joined = () => sql`insert into performance_onehr_unit_join (tenant_id, cycle_id, business_group_company_id, company_id, lead_company_id, curve_company_id, created_by)
  select ${f.b.tenantId}, ${f.cycleId}, ${holding}, c, ${f.companyB}, ${f.companyB}, ${f.a.userId} from unnest(${`{${f.b.companyId},${f.companyB}}`}::uuid[]) c`;
const unitB = () => sql`update employment set company_id = ${f.companyB} where id = ${emp('S')}`;
/** What has happened by the time each seat's turn comes. */
const before: Record<Seat, () => SQL[]> = { hod: () => [], bu: () => [submit('hod')], bg: () => [submit('hod'), submit('bu')] };
const SEATS = { hod: 'M1', bu: 'M2', bg: 'R' } as const;

class Undo extends Error {}
/** Makes the changes, runs `ask` as the given owner with nobody signed in, and takes everything back. */
async function trial<T>(as: string | null, changes: SQL[], ask: (tx: Tx) => Promise<T>): Promise<T> {
  let out!: T;
  await owner.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    for (const change of changes) await tx.execute(change);
    await tx.execute(sql`set local session_replication_role = origin`);
    if (as) await tx.execute(sql.raw(`set local role ${as}`));
    await tx.execute(sql`select set_config('app.tenant_id', ${f.b.tenantId}, true), set_config('app.user_id', '', true), set_config('app.roles', '', true), set_config('app.grants', '', true)`);
    out = await ask(tx as unknown as Tx);
    throw new Undo();
  }).catch((error) => { if (!(error instanceof Undo)) throw error; });
  return out;
}
const turn = (key: Session, name: string, reader = () => user(name)) => async (tx: Tx) =>
  Array.from(await tx.execute<{ v: boolean | null }>(sql`select app.onehr_read_ahead_seat_turn(${id[key]}::uuid, ${S}::uuid, ${reader()}::uuid) v`))[0].v;
const due = async (tx: Tx) => Array.from(await tx.execute<{ session_id: string; seat: string; reader_user_id: string }>(sql`select * from app.onehr_read_ahead_seats_due(${S}::uuid)`))
  .map((r) => [r.seat, Object.keys(id).find((k) => id[k] === r.session_id), Object.keys(f.U).find((n) => user(n) === r.reader_user_id)]);
/** The application's login, signed in as this person. */
const signedIn = async (tx: Tx, ctx: SessionContext) => {
  await tx.execute(sql`set local role ai_hr_app`);
  await tx.execute(sql`select set_config('app.tenant_id', ${ctx.tenantId}, true), set_config('app.user_id', ${ctx.userId ?? ''}, true), set_config('app.roles', ${ctx.roles.join(',')}, true), set_config('app.grants', ${JSON.stringify(ctx.grants ?? ctx.roles.map((role) => ({ role, companyId: null })))}, true)`);
};

// The second owner: no superuser, no row-level security exemption, as on a real server. Its name is this run's own.
// A run that already gives the whole storage to such a role (AIHR_TEST_OWNER_ROLE) uses that one.
const HANDED = process.env.AIHR_TEST_OWNER_ROLE || null;
const RESTRICTED = HANDED ?? `seat_rule_owner_${process.pid}`;
describe.each([['the superuser who owns the test storage', null], ['an owner with no special rights', RESTRICTED]] as const)('whose turn it is, for %s', (_name, as) => {
  beforeAll(async () => {
    if (!as) return;
    if (!HANDED) {
      await owner.db.execute(sql.raw(`create role ${as} nologin nosuperuser nobypassrls`));
      const objects = await owner.db.execute<{ command: string }>(sql`
        select format('ALTER SCHEMA %I OWNER TO %I', nspname, ${as}::text) command from pg_namespace where nspname in ('app','public','drizzle')
        union all select format('ALTER %s %I.%I OWNER TO %I', case c.relkind when 'v' then 'VIEW' when 'S' then 'SEQUENCE' else 'TABLE' end, n.nspname, c.relname, ${as}::text)
          from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('app','public','drizzle') and c.relkind in ('r','p','v','S')
          and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype in ('a','i','e'))
        union all select format('ALTER %s %I.%I(%s) OWNER TO %I', case p.prokind when 'p' then 'PROCEDURE' when 'a' then 'AGGREGATE' else 'FUNCTION' end, n.nspname, p.proname, pg_get_function_identity_arguments(p.oid), ${as}::text)
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('app','public')
          and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')`);
      await owner.db.transaction(async (tx) => { for (const o of objects) await tx.execute(sql.raw(o.command)); });
    }
  }, 120_000);
  afterAll(async () => {
    if (!as) return;
    if (HANDED) return;
    await owner.db.execute(sql.raw(`reassign owned by ${as} to current_user`));
    await owner.db.execute(sql.raw(`drop owned by ${as}`));
    await owner.db.execute(sql.raw(`drop role ${as}`));
  }, 120_000);

  it('is asked as that owner, who has the special rights its name says', async () => {
    const [who] = await trial(as, [], async (tx) => Array.from(await tx.execute(sql`select (rolsuper or rolbypassrls) special, app.acting_as_owner() owner,
      (select relowner = r.oid from pg_class where oid = 'public.performance_onehr_calibration'::regclass) holds from pg_roles r where rolname = current_user`)));
    expect(who).toEqual({ special: !as, owner: true, holds: !HANDED || !!as });
  });

  it.each(Object.keys(SEATS) as Seat[])('is the %s holder\'s turn once those before them are done, and nobody else\'s', async (seat) => {
    for (const name of ['M1', 'M2', 'R', 'E1', 'F', 'C', 'A', 'M0', 'S']) expect([name, await trial(as, before[seat](), turn(seat, name))]).toEqual([name, name === SEATS[seat]]);
    expect(await trial(as, before[seat](), due)).toEqual([[seat, seat, SEATS[seat]]]);
    // An administrator and someone on a session's own list can open it; neither holds the seat.
    expect(await trial(as, before[seat](), turn(seat, 'admin', () => f.a.userId as string))).toBe(false);
  });

  const refusals: [string, () => SQL][] = [
    ['results are not submitted', () => sql`update performance_onehr_review set results_submitted_at = null where review_id = ${S}`],
    ['one KPI is not locked', () => sql`update performance_onehr_review set kpis = jsonb_set(kpis, '{1,locked}', 'false') where review_id = ${S}`],
    ['there is no KPI', () => sql`update performance_onehr_review set kpis = '[]' where review_id = ${S}`],
    ['the cycle is closed', () => sql`update review_cycle set status = 'closed' where id = ${f.cycleId}`],
    ['the person has left', () => sql`update employment set terminated_on = current_date - 5 where id = ${emp('S')}`],
    ['the person was taken out of the cycle', () => sql`update performance_assessment_participation set override = 'remove' where employment_id = ${emp('S')}`],
    ['the result is kept', () => sql`insert into performance_onehr_result (tenant_id, review_id, cycle_id, employment_id, result, digest) values (${f.b.tenantId}, ${S}, ${f.cycleId}, ${emp('S')}, '{}', ${'0'.repeat(64)})`],
    ['the result is released', () => sql`insert into performance_assessment_release (tenant_id, review_id, performance_released_at) values (${f.b.tenantId}, ${S}, now())`],
    ['the result is released to leaders', () => sql`insert into performance_assessment_release (tenant_id, review_id, performance_leader_released_at) values (${f.b.tenantId}, ${S}, now())`],
  ];
  describe.each(Object.keys(SEATS) as Seat[])('the %s seat waits or stops when', (seat) => {
    it.each(refusals)('%s', async (_why, change) => {
      expect(await trial(as, [...before[seat](), change()], turn(seat, SEATS[seat]))).toBe(false);
    });
    it('the reader\'s account is archived', async () => {
      expect(await trial(as, [...before[seat](), sql`update app_user set archived_at = now() where id = ${user(SEATS[seat])}`], turn(seat, SEATS[seat]))).toBe(false);
    });
    it('this tier or one above it is locked, for the person or for the session', async () => {
      const order = ['hod', 'bu', 'bg', 'chief'] as const;
      for (const key of order.slice(order.indexOf(seat))) for (const lock of [submit, confirm])
        expect([key, await trial(as, [...before[seat](), ...(key === 'chief' ? [entry('chief')] : []), lock(key)], turn(seat, SEATS[seat]))]).toEqual([key, false]);
    });
    it('the person is not in the session', async () => {
      expect(await trial(as, [...before[seat](), noEntry(seat)], turn(seat, SEATS[seat]))).toBe(false);
    });
  });

  it('waits for every lower tier, and a department is confirmed by its submit alone', async () => {
    expect(await trial(as, [], turn('bu', 'M2'))).toBe(false);
    expect(await trial(as, [confirm('hod')], turn('bu', 'M2'))).toBe(false);
    expect(await trial(as, [submit('hod')], turn('bg', 'R'))).toBe(false);
    expect(await trial(as, [submit('bu')], turn('bg', 'R'))).toBe(false);
    expect(await trial(as, [submit('hod'), confirm('bu')], turn('bg', 'R'))).toBe(true);
  });
  it('waits where a lower tier the person has was never set up', async () => {
    expect(await trial(as, [noEntry('hod')], turn('bu', 'M2'))).toBe(false);
    expect(await trial(as, [submit('hod'), noEntry('bu')], turn('bg', 'R'))).toBe(false);
  });
  it('waits for a second department review of the person that is still open', async () => {
    const second = () => [submit('hod'), entry('hand'), sql`update performance_onehr_calibration set anchor_kind = 'hod', company_id = null, anchor_employment_id = ${emp('T')} where id = ${id.hand}`];
    expect(await trial(as, second(), turn('bu', 'M2'))).toBe(false);
    expect(await trial(as, [...second(), submit('hand')], turn('bu', 'M2'))).toBe(true);
  });
  it('goes straight to the BU seat for someone with no HOD', async () => {
    expect(await trial(as, [noEntry('hod'), sql`delete from performance_hod_assignment`], turn('bu', 'M2'))).toBe(true);
  });

  it.each(Object.keys(SEATS) as Seat[])('never the person themselves, though they hold the %s seat', async (seat) => {
    // Their own second employment holds the seat, so only who they are tells them apart.
    const second = [sql`update employment set person_id = ${f.P.S.personId} where id = ${emp(SEATS[seat])}`, sql`update app_user set person_id = null where id = ${user(SEATS[seat])}`];
    const changes = [...before[seat](), ...second];
    const held = await trial(null, changes, async (tx) => {
      await tx.execute(sql`select set_config('app.grants', '[{"role":"hr_admin","companyId":null}]', true)`);
      return Array.from(await tx.execute<{ v: boolean }>(sql`select ${user('S')}::uuid = any(app.onehr_calibration_seat_users(${id[seat]}::uuid)) v`))[0].v;
    });
    expect([held, await trial(as, changes, turn(seat, 'S'))]).toEqual([true, false]);
  });

  it('gives no HOD seat to someone who calibrates, a unit group\'s calibrator included', async () => {
    const calibrates: Record<string, SQL> = {
      'BU CEO': holder('seatB', 'M1'), 'BG CEO': holder('seatBg', 'M1'),
      'Group Chief': sql`update performance_leader_seat set holder_employment_id = ${emp('M1')} where seat_type = 'group_chief'`,
      'unit group': sql`update performance_onehr_bu_group set calibrator_employment_id = ${emp('M1')}`,
    };
    for (const [what, change] of Object.entries(calibrates)) {
      expect([what, await trial(as, [change], turn('hod', 'M1'))]).toEqual([what, false]);
      // Nobody has that department review to confirm, so the BU seat does not wait for it.
      expect([what, await trial(as, [change], turn('bu', 'M2'))]).toEqual([what, true]);
    }
    expect(await trial(as, [holder('seatB', 'M1'), seatEnded('seatB')], turn('hod', 'M1'))).toBe(true);
    expect(await trial(as, [sql`update performance_onehr_bu_group set calibrator_employment_id = ${emp('M1')}, retired_at = now(), retired_by = ${f.a.userId}`], turn('hod', 'M1'))).toBe(true);
  });
  it('follows the HOD named today, not the one the session was made for', async () => {
    expect(await trial(as, [hodIs('T')], turn('hod', 'M1'))).toBe(false);
    expect(await trial(as, [hodIs('T')], turn('hod', 'T'))).toBe(false);
  });

  it('reads the HOD seat in every cycle but a quarterly one, and the BU and BG seats at Year-End only', async () => {
    for (const k of ['year_end', 'mid_year', 'early_year', 'quarterly']) for (const seat of Object.keys(SEATS) as Seat[])
      expect([k, seat, await trial(as, [...before[seat](), kind(k)], turn(seat, SEATS[seat]))]).toEqual([k, seat, seat === 'hod' ? k !== 'quarterly' : k === 'year_end']);
  });

  it('stops the day the seat ends, and moves to its new holder', async () => {
    for (const [seat, row] of [['bu', 'seatA'], ['bg', 'seatBg']] as const) {
      expect(await trial(as, [...before[seat](), seatEnded(row)], turn(seat, SEATS[seat]))).toBe(false);
      expect(await trial(as, [...before[seat](), holder(row, 'T')], turn(seat, SEATS[seat]))).toBe(false);
      expect(await trial(as, [...before[seat](), holder(row, 'T')], turn(seat, 'T'))).toBe(true);
    }
  });
  it('gives a unit group\'s calibrator the BU seat in place of the BU CEO', async () => {
    const both = () => [submit('hod'), entry('group')], grouped = () => [...both(), inUnitGroup()];
    expect([await trial(as, both(), turn('bu', 'M2')), await trial(as, both(), turn('group', 'F'))]).toEqual([true, false]);
    expect([await trial(as, grouped(), turn('bu', 'M2')), await trial(as, grouped(), turn('group', 'F'))]).toEqual([false, true]);
    expect(await trial(as, [...grouped(), kind('mid_year')], turn('group', 'F'))).toBe(false);
    expect(await trial(as, [...grouped(), sql`update performance_onehr_bu_group set retired_at = now(), retired_by = ${f.a.userId}`], turn('bu', 'M2'))).toBe(true);
  });
  it('uses the lead unit\'s scope where units are joined, and the new unit\'s after a move', async () => {
    const both = () => [submit('hod'), entry('bu2')];
    expect([await trial(as, both(), turn('bu', 'M2')), await trial(as, both(), turn('bu2', 'E1'))]).toEqual([true, false]);
    for (const change of [joined, unitB]) expect([await trial(as, [...both(), change()], turn('bu', 'M2')), await trial(as, [...both(), change()], turn('bu2', 'E1'))]).toEqual([false, true]);
  });
  it('follows the business group the unit belongs to today', async () => {
    expect(await trial(as, [...before.bg(), sql`update company set parent_company_id = null where id = ${f.b.companyId}`], turn('bg', 'R'))).toBe(false);
  });
  it('leaves out a hand-made session and a Group Chief\'s', async () => {
    for (const name of ['A', 'M1']) expect(await trial(as, [entry('hand')], turn('hand', name))).toBe(false);
    expect(await trial(as, [...before.bg(), submit('bg'), entry('chief')], turn('chief', 'C'))).toBe(false);
    expect(await trial(as, [...before.bg(), submit('bg'), entry('chief')], due)).toEqual([]);
  });
  it('gives one person with two seats each in its own turn', async () => {
    const two = () => [submit('hod'), holder('seatBg', 'M2')];
    expect(await trial(as, two(), due)).toEqual([['bu', 'bu', 'M2']]);
    expect(await trial(as, [...two(), submit('bu')], due)).toEqual([['bg', 'bg', 'M2']]);
  });

  it('answers for the tenant set and no other, whoever is signed in', async () => {
    const set = (key: string, value: string) => (tx: Tx) => tx.execute(sql`select set_config(${key}, ${value}, true)`);
    expect(await trial(as, [], async (tx) => { await set('app.tenant_id', randomUUID())(tx); return turn('hod', 'M1')(tx); })).toBe(false);
    const after = await trial(as, [], async (tx) => {
      await set('app.user_id', user('T'))(tx);
      const v = await turn('hod', 'M1')(tx);
      return [v, Array.from(await tx.execute<{ u: string }>(sql`select current_setting('app.user_id') u`))[0].u];
    });
    expect(after).toEqual([true, user('T')]);
  });

  it('leaves who is signed in, their roles and the rule\'s own switch as they were after every call', async () => {
    const settings = async (tx: Tx) => Array.from(await tx.execute(sql`select current_setting('app.user_id', true) u, current_setting('app.roles', true) r, current_setting('app.grants', true) g, coalesce(current_setting('app.onehr_seat_rule', true), '') s`))[0];
    const calls = {
      hod_role: sql`select app.onehr_read_ahead_hod_role(${emp('M1')}::uuid)`,
      seat_turn: sql`select app.onehr_read_ahead_seat_turn(${id.hod}::uuid, ${S}::uuid, ${user('M1')}::uuid)`,
      seats_due: sql`select * from app.onehr_read_ahead_seats_due(${S}::uuid)`,
      hold_review: sql`select app.onehr_read_ahead_hold_review(${S}::uuid)`,
      marked_reviews: sql`select * from app.onehr_read_ahead_marked_reviews('employment', ${emp('M1')}::uuid)`,
      cycles: sql`select * from app.onehr_read_ahead_cycles()`,
      queue_seats: sql`select app.onehr_read_ahead_queue_seats(array[${S}]::uuid[], array[now()], null)`,
    };
    const changed = await trial(as, [], async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${user('T')}, true), set_config('app.roles', 'employee', true), set_config('app.grants', '[]', true), set_config('app.onehr_seat_rule', 'off', true)`);
      const before = await settings(tx), out: string[] = [];
      for (const [name, call] of Object.entries(calls)) {
        // Each answers with a row, so each ran through to its end.
        if (!Array.from(await tx.execute(call)).length) out.push(`${name} gave nothing`);
        if (JSON.stringify(await settings(tx)) !== JSON.stringify(before)) out.push(name);
      }
      return out;
    });
    expect(changed).toEqual([]);
  });

  it('keeps the app\'s settings out of the functions\' headers, which only a superuser may put there', async () => {
    const headers = await owner.db.execute<{ f: string; config: string[] | null }>(sql`select p.proname f, p.proconfig config from pg_proc p where p.proname ~ '^onehr_read_ahead_' order by 1`);
    expect(headers.length).toBeGreaterThan(7);
    expect(Array.from(headers).filter((x) => x.config?.some((c) => c.startsWith('app.'))).map((x) => x.f)).toEqual([]);
  });

  it('tells a signed-in reader about their own turn, in the transaction they write in', async () => {
    const mine = (ctx: () => SessionContext, changes: SQL[] = []) => trial(null, changes, async (tx) => { await signedIn(tx, ctx()); return mySeatTurnTx(tx, id.hod, S); });
    expect([await mine(() => f.U.M1), await mine(() => f.U.A), await mine(() => f.a)]).toEqual([true, false, false]);
    expect(await mine(() => f.U.M1, [submit('hod')])).toBe(false);
    // A lock made earlier in the same transaction counts at once.
    expect(await trial(null, [], async (tx) => {
      await signedIn(tx, f.U.M1);
      const first = await mySeatTurnTx(tx, id.hod, S);
      await tx.execute(sql`reset role`);
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(submit('hod'));
      await signedIn(tx, f.U.M1);
      return [first, await mySeatTurnTx(tx, id.hod, S)];
    })).toEqual([true, false]);
  });
  it('leaves the application\'s login with what it could read and call before', async () => {
    const calls = await owner.db.execute<{ f: string; may: boolean }>(sql`select p.proname f, has_function_privilege('ai_hr_app', p.oid, 'execute') may from pg_proc p where p.proname ~ '^onehr_read_ahead_(hod_role|seat_turn|seats_due|my_turn|scope)$' order by 1`);
    expect(Array.from(calls)).toEqual([{ f: 'onehr_read_ahead_hod_role', may: false }, { f: 'onehr_read_ahead_my_turn', may: true }, { f: 'onehr_read_ahead_scope', may: false }, { f: 'onehr_read_ahead_seat_turn', may: false }, { f: 'onehr_read_ahead_seats_due', may: false }]);
    const seen = (on: string) => trial(null, [sql`insert into performance_assessment_release (tenant_id, review_id, performance_released_at) values (${f.b.tenantId}, ${S}, now())`], async (tx) => {
      await signedIn(tx, f.U.T);
      await tx.execute(sql`select set_config('app.onehr_seat_rule', ${on}, true)`);
      return Array.from(await tx.execute(sql`select (select count(*)::int from performance_assessment_participation) taking_part, (select count(*)::int from performance_assessment_release) released`));
    });
    expect(await seen('on')).toEqual(await seen('off'));
  });
});

describe('the timer\'s jobs', () => {
  it('asks the rule for one tenant at a time', async () => {
    expect(await seatsDue(owner.db, f.b.tenantId, S)).toEqual([{ session_id: id.hod, seat: 'hod', reader_user_id: user('M1') }]);
    const t = { sessionId: id.hod, reviewId: S, readerUserId: user('M1') };
    expect([await seatTurn(owner.db, f.b.tenantId, t), await seatTurn(owner.db, randomUUID(), t)]).toEqual([true, false]);
  });
  it('keeps the seat and its session, one job for each seat of one reader', async () => {
    const add = (seat: string | null, context: string) => sql`insert into onehr_read_ahead_job (tenant_id, kind, review_id, context_id, reader_user_id, seat) values (${f.b.tenantId}, ${seat ? 'pm_calib' : 'pm_lm'}, ${S}, ${context}, ${user('M2')}, ${seat})`;
    const ranks = await trial(null, [add('bu', id.bu), add('bg', id.bg), add(null, S), add('hod', id.hod)], async (tx) => Array.from(await tx.execute<{ seat: string | null; seat_rank: number }>(sql`select seat, seat_rank from onehr_read_ahead_job order by seat_rank`)));
    expect(ranks).toEqual([{ seat: null, seat_rank: 0 }, { seat: 'hod', seat_rank: 1 }, { seat: 'bu', seat_rank: 2 }, { seat: 'bg', seat_rank: 3 }]);
    await expect(trial(null, [add('chief', id.chief)], async () => null)).rejects.toThrow();
    await expect(trial(null, [add('bu', S)], async () => null)).rejects.toThrow();
  });
  it('takes line managers first, then the seats, the longest due first', async () => {
    const rows: [string, string | null, string, number][] = [['bg', 'bg', id.bg, 9], ['bu', 'bu', id.bu, 8], ['hod new', 'hod', id.hod, 6], ['hod old', 'hod', id.hand, 7], ['line', null, S, 1]];
    for (const [, seat, context, age] of rows) await owner.db.execute(sql`insert into onehr_read_ahead_job (tenant_id, kind, review_id, context_id, reader_user_id, seat, due_at) values (${f.b.tenantId}, ${seat ? 'pm_calib' : 'pm_lm'}, ${S}, ${context}, ${user('M2')}, ${seat}, now() - make_interval(hours => ${age}))`);
    let taken: (string | undefined)[] = [];
    await owner.db.execute(sql`create table public.seat_rule_taken (n serial, context uuid)`);
    await owner.db.execute(sql`create function public.seat_rule_taken() returns trigger language plpgsql as $$ begin if new.claim is distinct from old.claim and new.claim is not null then insert into public.seat_rule_taken (context) values (new.context_id); end if; return new; end $$`);
    await owner.db.execute(sql`create trigger seat_rule_taken before update on onehr_read_ahead_job for each row execute function public.seat_rule_taken()`);
    try {
      vi.stubEnv('ONEHR_READ_AHEAD', '1');
      const url = process.env.TEST_MIGRATION_DATABASE_URL; if (!url) throw Error('Timer database missing');
      const ran = await runReadAhead(url, () => ({ db: owner.db, close: async () => {} }), [f.b.tenantId]);
      expect(ran).toMatchObject({ state: 'ran', done: 0, skipped: 5 });
      taken = Array.from(await owner.db.execute<{ context: string }>(sql`select context from public.seat_rule_taken order by n`)).map((r) => rows.find((row) => row[2] === r.context)?.[0]);
    } finally {
      vi.unstubAllEnvs();
      await owner.db.execute(sql`drop trigger seat_rule_taken on onehr_read_ahead_job`);
      await owner.db.execute(sql`drop function public.seat_rule_taken()`);
      await owner.db.execute(sql`drop table public.seat_rule_taken`);
      await owner.db.execute(sql`delete from onehr_read_ahead_job`);
    }
    expect(taken).toEqual(['line', 'bg', 'bu', 'hod old', 'hod new']);
  });
});
