/** Performance Core — the four pages and the correction action on a real Postgres: who reads what under row-level
 * security, and the read budgets (ADR 0181; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * The four Core tables come from the UNAPPLIED draft packs/performance/onehr/core-record.draft.sql: this file creates them
 * in its own test database and drops them again, so it is also the first proof that the draft installs. Measured on the
 * fictional 71-company group fixture (1,000 employments), with a KPI record for every person of one operating company:
 *  - transactions and statements stay within BUDGETS and are the same for one person's page and the whole tenant's list;
 *  - each viewer reads the people of their own relation and nobody else; the HR master's row-level security is narrower
 *    than the leader seats today, so a HOD, BU CEO, BG CEO or Group Chief reads fewer people here than their seat covers.
 * Budgets only go down. All names are invented. */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-pathname': '/performance/core/my-kpis' }), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }) }));
vi.mock('next/navigation', async (original) => ({ ...await original<typeof import('next/navigation')>(), redirect: vi.fn((url: string) => { throw Error(`NEXT_REDIRECT ${url}`); }) }));
vi.mock('../lib/session', async (original) => ({ ...await original<typeof import('../lib/session')>(), getSession: async () => state.session, getBrowserCommandSession: async () => state.session }));

import KpiListPage from '../app/performance/core/kpi-list/page';
import { correctKpiRecordAction } from '../app/performance/core/kpi-list/actions';
import LeaderPage from '../app/performance/core/leader/page';
import MyKpisPage from '../app/performance/core/my-kpis/page';
import TeamPage from '../app/performance/core/team/page';
import { hireEmployee } from '../core/org';
import { withTenant, type SessionContext } from '../db/client';
import { onehrKpiCorrection, onehrKpiLine, onehrKpiPlan, onehrResultHistory } from '../db/onehr-core-schema';
import * as s from '../db/schema';
import { loadCoreImport } from '../packs/performance/onehr/core-intake-store';
import type { CoreImportFile } from '../packs/performance/onehr/core-intake-import';
import type { PersonView } from '../packs/performance/onehr/core-read-service';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';

type Key = 'my-kpis' | 'team' | 'leader' | 'kpi-list' | 'correctKpiRecordAction';
const BUDGETS: Record<Key, { transactions: number; statements: number }> = {
  'my-kpis': { transactions: 2, statements: 14 }, team: { transactions: 2, statements: 14 }, leader: { transactions: 2, statements: 14 },
  'kpi-list': { transactions: 2, statements: 14 }, correctKpiRecordAction: { transactions: 1, statements: 15 },
};
const TABLES = ['onehr_kpi_line', 'onehr_kpi_plan', 'onehr_kpi_correction', 'onehr_result_history'];
const dropTables = async () => { await owner.client.unsafe(`drop table if exists ${TABLES.join(', ')}`); await owner.client.unsafe('drop function if exists app.onehr_core_corrector()'); };
const HIRED = '2020-01-01';
const PEOPLE = ['staff', 'colleague', 'manager', 'topManager', 'hod', 'buCeo', 'bgCeo', 'chief', 'unitAdmin', 'groupAdmin', 'hrAdmin', 'superAdmin', 'partner', 'outsider'] as const;
type Name = (typeof PEOPLE)[number];
let b: Base, fixture: ScaleFixture, unit: string;
const P = {} as Record<Name, { employmentId: string; personId: string }>, U = {} as Record<Name, SessionContext>;
const measured: Record<string, unknown> = {};

const as = async <T,>(name: Name, work: () => Promise<T>) => { state.session = U[name]; return work(); };
async function measure<T>(key: Key, name: Name, work: () => Promise<T>) {
  const o = await as(name, () => observeStatements(work));
  const row = { transactions: o.transactions, statements: o.statements.length, ms: Math.round(o.ms) };
  measured[`${key}|${name}`] = row;
  expect(row.transactions, `${key} ${name} transactions`).toBeLessThanOrEqual(BUDGETS[key].transactions);
  expect(row.statements, `${key} ${name} statements`).toBeLessThanOrEqual(BUDGETS[key].statements);
  return { ...row, result: o.result };
}
/** The rendered screen's own props: a page returns one element, a screen or the refusal. */
type Props = { message?: string; people?: PersonView[]; reaches?: { reach: string; people: PersonView[]; units: { people: number }[] }[]; view?: { record: { employmentId: string; lines: { id: string }[] } | null; history: unknown[] }; canCorrect?: boolean };
const props = (element: unknown) => (element as { props: Props }).props;
const nameOf = (id: string) => PEOPLE.find((n) => P[n].employmentId === id) ?? 'fixture person';
const names = (people: readonly PersonView[] | undefined) => [...new Set((people ?? []).map((p) => nameOf(p.employmentId)))].sort();

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'performance', 'active');
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  unit = fixture.singleCompanyId;
  await dropTables();
  for (const statement of readFileSync('packs/performance/onehr/core-record.draft.sql', 'utf8').split('--> statement-breakpoint')) if (statement.trim()) await owner.client.unsafe(statement);

  const root = adminCtx(b);
  const [dept] = await owner.db.insert(s.department).values({ tenantId: b.tenantId, companyId: unit, name: 'Fictional Works' }).returning({ id: s.department.id });
  const [apart] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: 'Fictional Apart Sdn Bhd' }).returning({ id: s.company.id });
  const [apartDept] = await owner.db.insert(s.department).values({ tenantId: b.tenantId, companyId: apart.id, name: 'Fictional Apart Works' }).returning({ id: s.department.id });
  const grants: Partial<Record<Name, { role: 'manager' | 'hr_admin' | 'super_admin' | 'performance_comp_partner'; companyId: string | null }>> = {
    manager: { role: 'manager', companyId: null }, topManager: { role: 'manager', companyId: null },
    unitAdmin: { role: 'hr_admin', companyId: unit }, groupAdmin: { role: 'hr_admin', companyId: b.companyId },
    hrAdmin: { role: 'hr_admin', companyId: null }, superAdmin: { role: 'super_admin', companyId: null },
    partner: { role: 'performance_comp_partner', companyId: unit },
  };
  for (const name of PEOPLE) {
    const out = name === 'outsider';
    P[name] = await hireEmployee(root, { person: { fullName: `Fictional ${name}`, primaryEmail: `${randomUUID()}@fixture.test` }, companyId: out ? apart.id : unit, departmentId: out ? apartDept.id : dept.id, employmentType: 'full_time', hiredOn: HIRED });
    const grant = grants[name] ?? { role: 'employee' as const, companyId: null };
    const [login] = await owner.db.insert(s.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId: P[name].personId }).returning({ id: s.appUser.id });
    await owner.db.insert(s.roleAssignment).values({ tenantId: b.tenantId, appUserId: login.id, ...grant });
    U[name] = { tenantId: b.tenantId, userId: login.id, personId: P[name].personId, roles: [grant.role], grants: [grant], entitlements: root.entitlements };
  }
  const line = (sub: Name, mgr: Name) => ({ tenantId: b.tenantId, subordinateEmploymentId: P[sub].employmentId, managerEmploymentId: P[mgr].employmentId, lineType: 'administrative' as const, validFrom: HIRED });
  await owner.db.insert(s.reportingLine).values([line('staff', 'manager'), line('manager', 'topManager')]);
  // The seat tables' own triggers want the acting administrator, so these rows go in through their session.
  await withTenant(root, async (tx) => {
    const dated = { tenantId: b.tenantId, validFrom: HIRED, source: 'import', createdBy: b.adminUserId };
    await tx.insert(s.hodAssignment).values({ ...dated, subjectEmploymentId: P.staff.employmentId, hodEmploymentId: P.hod.employmentId });
    const [group] = await tx.insert(s.calibrationGroup).values({ tenantId: b.tenantId, name: 'Fictional group', createdBy: b.adminUserId }).returning({ id: s.calibrationGroup.id });
    await tx.insert(s.calibrationGroupMember).values({ ...dated, groupId: group.id, employmentId: P.staff.employmentId });
    for (const seat of [
      { seatType: 'bu_ceo', companyId: unit, holderEmploymentId: P.buCeo.employmentId },
      { seatType: 'bg_ceo', companyId: b.companyId, holderEmploymentId: P.bgCeo.employmentId },
      { seatType: 'group_chief', calibrationGroupId: group.id, holderEmploymentId: P.chief.employmentId },
    ]) await tx.insert(s.leaderSeat).values({ ...dated, ...seat });
  });
  const held = [...(await owner.db.select({ id: s.employment.id }).from(s.employment).where(eq(s.employment.companyId, unit))).map((e) => e.id), P.outsider.employmentId];
  const base = { tenantId: b.tenantId, sourceRef: 'fixture' };
  await owner.db.insert(onehrKpiLine).values(held.flatMap((employmentId) => [1, 2, 3].map((position) => ({ ...base, sourceRef: `fixture:${position}`, employmentId, year: 2027, position, kpiName: `Fictional KPI ${position}`, method: 'higher', weight: '30' }))));
  await owner.db.insert(onehrKpiPlan).values(held.map((employmentId) => ({ ...base, employmentId, year: 2027, experience70: 'Fictional plan' })));
  await owner.db.insert(onehrResultHistory).values(held.map((employmentId) => ({ ...base, employmentId, cycleLabel: '2026 Year-End', kind: 'pm', band: 'ME', stage: 'final', kpiTotal: '87.5', releasedToPersonAt: employmentId === P.staff.employmentId ? new Date() : null })));
}, 600_000);
afterAll(async () => { console.log('ONEHR_CORE_BUDGET ' + JSON.stringify(measured)); await dropTables(); await closeAll(); });

describe('Performance Core on a real database', () => {
  const refusals = { team: 'My team is for line managers.', leader: 'The Leader view is for HODs, BU CEOs, calibrators, BG CEOs and Group Chiefs.', list: 'The KPI list is for Group People admins.' };

  it('My KPIs: each person reads their own record, and a result only once it is released to them', async () => {
    for (const name of PEOPLE) {
      const view = props((await measure('my-kpis', name, MyKpisPage)).result).view!;
      expect(view.record?.employmentId, name).toBe(P[name].employmentId);
      expect(view.record?.lines).toHaveLength(3);
      expect(view.history, name).toHaveLength(name === 'staff' ? 1 : 0);
    }
  }, 120_000);

  it('My team: a line manager reads their direct reports only, everyone else is refused', async () => {
    const reports: Partial<Record<Name, Name[]>> = { manager: ['staff'], topManager: ['manager'] };
    for (const name of PEOPLE) {
      const p = props((await measure('team', name, TeamPage)).result);
      if (reports[name]) expect(names(p.people), name).toEqual(reports[name]);
      else expect(p.message, name).toBe(refusals.team);
    }
    // Released to the person is not released to leaders: the manager reads the record, and no result until then.
    const seen = async () => props(await as('manager', TeamPage)).people!.map((p) => [Boolean(p.record), p.history.map((h) => h.band)]);
    const release = (at: Date | null) => owner.db.update(onehrResultHistory).set({ releasedToLeadersAt: at }).where(eq(onehrResultHistory.employmentId, P.staff.employmentId));
    expect(await seen()).toEqual([[true, []]]);
    await release(new Date());
    expect(await seen()).toEqual([[true, ['ME']]]);
    await release(null);
  }, 120_000);

  it('Leader: a seat never reaches past its scope; the HR master hides seat holders\' people today, so they read nobody', async () => {
    const seats: Partial<Record<Name, string>> = { buCeo: 'unit', bgCeo: 'business_group', chief: 'calibration_group' };
    for (const name of PEOPLE) {
      const p = props((await measure('leader', name, LeaderPage)).result);
      if (!seats[name]) { expect(p.message, name).toBe(refusals.leader); continue; }
      expect(p.reaches?.map((r) => r.reach), name).toEqual([seats[name]]);
      // KNOWN GAP: app.visible_employment_ids has no arm for performance_leader_seat / performance_hod_assignment. When it
      // gains one, these become the seat's own people; until then the page is narrower than OneHR, never wider.
      expect(p.reaches?.flatMap((r) => r.people), name).toEqual([]);
    }
  }, 120_000);

  it('KPI list: a unit admin, a group admin and the super admin read their own scope; a tenant-wide hr_admin is refused', async () => {
    const list = async (name: Name) => props((await measure('kpi-list', name, KpiListPage)).result);
    const inUnit = await owner.db.select({ id: s.employment.id }).from(s.employment).where(eq(s.employment.companyId, unit));
    const unitList = await list('unitAdmin'), groupList = await list('groupAdmin'), all = await list('superAdmin'), partnerList = await list('partner');
    const own = new Set(inUnit.map((e) => e.id));
    expect(unitList.people!.length).toBeGreaterThan(PEOPLE.length);
    expect(unitList.people!.every((p) => own.has(p.employmentId) && p.employmentId !== P.unitAdmin.employmentId)).toBe(true);
    expect(groupList.people!.length).toBeGreaterThan(900);
    expect(names(groupList.people)).not.toContain('outsider');
    expect(names(all.people)).toContain('outsider');
    expect([unitList.canCorrect, groupList.canCorrect, all.canCorrect, partnerList.canCorrect]).toEqual([false, false, true, false]);
    // A company's performance partner reads that company's records too, as on performance_goal: never "no record" for one held.
    expect(partnerList.people!.length).toBeGreaterThan(0);
    expect(partnerList.people!.every((p) => own.has(p.employmentId) && p.employmentId !== P.partner.employmentId && p.hasRecord)).toBe(true);
    // The list runs in the browser: the Total KPI score and a result's stage are held, and never sent.
    const sent = all.people!.flatMap((p) => p.history);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((h) => h.band === 'ME' && h.kpiTotal === null && h.stage === null)).toBe(true);
    for (const name of PEOPLE.filter((n) => !['unitAdmin', 'groupAdmin', 'superAdmin', 'partner'].includes(n))) expect((await list(name)).message, name).toBe(refusals.list);
  }, 120_000);

  const lineOf = async (name: Name) => (await owner.db.select().from(onehrKpiLine).where(and(eq(onehrKpiLine.employmentId, P[name].employmentId), eq(onehrKpiLine.position, 1))))[0]!;
  const correction = (employmentId: string, target: string, field: string, after: string, reason = '') => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ employmentId, target, field, after, reason })) form.set(k, v);
    return () => correctKpiRecordAction(null, form);
  };

  it('correction: the super admin changes one field and leaves one audit row; everyone else and a wrong target are refused', async () => {
    const line = await lineOf('staff'), id = P.staff.employmentId;
    for (const name of ['staff', 'manager', 'buCeo', 'unitAdmin', 'groupAdmin', 'hrAdmin'] as const)
      expect((await measure('correctKpiRecordAction', name, correction(id, `line:${line.id}`, 'weight', '50'))).result, name).toEqual({ error: 'Only the super admin corrects a KPI record.' });
    // Another person's line under a picked person, and an id that is no id at all, are both simply not found.
    for (const target of [`line:${(await lineOf('colleague')).id}`, `line:${randomUUID()}`, 'line:not-an-id'])
      expect(await as('superAdmin', correction(id, target, 'weight', '50')), target).toEqual({ error: 'That KPI record is not found.' });
    expect((await lineOf('staff')).weight).toBe('30.00');
    expect(await owner.db.$count(onehrKpiCorrection)).toBe(0);

    expect((await measure('correctKpiRecordAction', 'superAdmin', correction(id, `line:${line.id}`, 'weight', '45.5'))).result).toEqual({ ok: true, message: 'Corrected.' });
    expect((await lineOf('staff')).weight).toBe('45.50');
    const audit = await owner.db.select().from(onehrKpiCorrection);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ employmentId: id, targetId: line.id, field: 'weight', beforeValue: '30', afterValue: '45.5', actorUserId: U.superAdmin.userId });
  }, 120_000);

  it('a correction waits for one already under way, and its audit line says what that one wrote', async () => {
    const line = await lineOf('colleague'), id = P.colleague.employmentId;
    let mine!: Promise<unknown>;
    await owner.db.transaction(async (tx) => {
      await tx.update(onehrKpiLine).set({ weight: '41' }).where(eq(onehrKpiLine.id, line.id));
      mine = as('superAdmin', correction(id, `line:${line.id}`, 'weight', '42'));
      const waiting = async () => (await tx.execute(sql`select 1 from pg_stat_activity where pg_backend_pid() = any(pg_blocking_pids(pid))`)).length > 0;
      await vi.waitFor(async () => expect(await waiting()).toBe(true), { timeout: 20_000, interval: 50 });
    });
    expect(await mine).toEqual({ ok: true, message: 'Corrected.' });
    const audit = (await owner.db.select().from(onehrKpiCorrection)).filter((a) => a.targetId === line.id);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ beforeValue: '41', afterValue: '42' });
  }, 120_000);

  it('two corrections to the same order at once: the second is told the order is taken, and writes nothing', async () => {
    const line = await lineOf('manager'), id = P.manager.employmentId;
    const other = (await owner.db.select().from(onehrKpiLine).where(and(eq(onehrKpiLine.employmentId, id), eq(onehrKpiLine.position, 2))))[0]!;
    let mine!: Promise<unknown>;
    await owner.db.transaction(async (tx) => {
      await tx.update(onehrKpiLine).set({ position: 7 }).where(eq(onehrKpiLine.id, other.id));
      mine = as('superAdmin', correction(id, `line:${line.id}`, 'position', '7'));
      const waiting = async () => (await tx.execute(sql`select 1 from pg_stat_activity where pg_backend_pid() = any(pg_blocking_pids(pid))`)).length > 0;
      await vi.waitFor(async () => expect(await waiting()).toBe(true), { timeout: 20_000, interval: 50 });
    });
    expect(await mine).toEqual({ error: 'The order is a whole number from 1 to 999, not used by another line.' });
    expect((await owner.db.select().from(onehrKpiCorrection)).filter((a) => a.targetId === line.id)).toEqual([]);
    expect((await lineOf('manager')).id).toBe(line.id);
  }, 120_000);

  it('the loader takes a file larger than one statement, keeps UTC times, and never loads a moved line twice', async () => {
    const people = (await owner.db.select({ id: s.employment.id }).from(s.employment).where(eq(s.employment.tenantId, b.tenantId))).map((e) => e.id);
    const at = '2030-12-20 01:00:00';
    const kpiLines = people.flatMap((employmentId) => [1, 2, 3, 4, 5].map((position) => ({
      employmentId, year: 2031, position, kpiName: `Fictional KPI ${position}`, description: null, method: 'higher', unit: null, weight: '20',
      midYearTarget: null, yearEndTarget: '1', buKpiRef: null, csfLabel: null, sourceRef: `fixture:load:${position}`, approvedAt: at,
    })));
    expect(kpiLines.length * 15).toBeGreaterThan(65_535);
    const file = { historyYear: 2030, kpiYear: 2031, kpiLines, history: [{ employmentId: people[0]!, cycleLabel: '2030 Year-End', kind: 'pm', band: 'ME', stage: 'Final', scoreValid: true, releasedToPersonAt: at, releasedToLeadersAt: null, sourceRef: 'fixture:load' }], report: {} } as unknown as CoreImportFile;
    const load = () => owner.db.transaction((tx) => loadCoreImport(tx as never, b.tenantId, file));
    expect(await load()).toEqual({ history: 1, kpiLines: kpiLines.length });
    const [one] = await owner.db.select().from(onehrKpiLine).where(and(eq(onehrKpiLine.employmentId, people[0]!), eq(onehrKpiLine.year, 2031), eq(onehrKpiLine.position, 1)));
    expect(one!.approvedAt!.toISOString()).toBe('2030-12-20T01:00:00.000Z');
    await owner.db.update(onehrKpiLine).set({ position: 9 }).where(eq(onehrKpiLine.id, one!.id));
    expect(await load()).toEqual({ history: 0, kpiLines: 0 });
    // A new line whose place another line holds stops the load; it is never dropped unseen.
    const clash = { ...file, kpiLines: [{ ...kpiLines[0]!, position: 2, sourceRef: 'fixture:load:new' }] } as CoreImportFile;
    await expect(owner.db.transaction((tx) => loadCoreImport(tx as never, b.tenantId, clash))).rejects.toEqual(expect.objectContaining({ cause: expect.objectContaining({ code: '23505' }) }));
    await owner.db.delete(onehrKpiLine).where(eq(onehrKpiLine.year, 2031));
    await owner.db.delete(onehrResultHistory).where(eq(onehrResultHistory.cycleLabel, '2030 Year-End'));
  }, 120_000);

  it('the draft SQL holds the write rules by itself: no other session changes a record, and no request writes history or audit rows', async () => {
    const line = await lineOf('staff');
    for (const name of ['staff', 'manager', 'unitAdmin', 'groupAdmin', 'hrAdmin'] as const) {
      expect(await withTenant(U[name], (tx) => tx.update(onehrKpiLine).set({ weight: '1' }).where(eq(onehrKpiLine.id, line.id)).returning({ id: onehrKpiLine.id })), name).toEqual([]);
      expect(await withTenant(U[name], (tx) => tx.select().from(onehrKpiCorrection)), name).toEqual([]);
    }
    const denied = expect.objectContaining({ cause: expect.objectContaining({ code: '42501' }) });
    for (const statement of [sql`update onehr_kpi_correction set after_value = '1'`, sql`delete from onehr_kpi_correction`, sql`update onehr_result_history set band = 'OS'`, sql`delete from onehr_kpi_line`, sql`update onehr_kpi_line set employment_id = employment_id`, sql`update onehr_kpi_plan set source_ref = 'x'`])
      await expect(withTenant(U.superAdmin, (tx) => tx.execute(statement))).rejects.toEqual(denied);
    // The per-row visibility function is refused in a read policy across this schema (test/r395-policy-visibility-guard.test.ts).
    const policies = await owner.client.unsafe(`select tablename, qual from pg_policies where tablename in (${TABLES.map((t) => `'${t}'`).join(',')}) and cmd = 'SELECT'`);
    expect(policies).toHaveLength(4);
    expect(policies.filter((p) => /can_see_(employment|person)\(/.test(String(p.qual)))).toEqual([]);
  }, 120_000);
});
