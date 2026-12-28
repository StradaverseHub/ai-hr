/** Performance Core — the four pages and the correction action on a real Postgres: who reads what under row-level
 * security, and the read budgets (ADR 0181; docs/SCALE-AND-RELEASE-RULES.md).
 *
 * The four Core tables come from migration 10710 (db/migrations/10710_performance_core_record.sql). Measured on the
 * fictional 71-company group fixture (1,000 employments), with a KPI record for every person of one operating company:
 *  - transactions and statements stay within BUDGETS and are the same for one person's page and the whole tenant's list;
 *  - the KPI list, walked page by page or searched, holds exactly the people the full reader (`adminKpiList`) lists;
 *  - each viewer reads the people of their own relation and nobody else; the HR master's row-level security is narrower
 *    than the leader seats today, so a HOD, BU CEO, BG CEO or Group Chief reads fewer people here than their seat covers.
 * Budgets only go down. All names are invented. */
import { randomUUID } from 'node:crypto';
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
import { adminKpiList, type PersonView } from '../packs/performance/onehr/core-read-service';
import { coreViewsRuntime } from '../packs/performance/onehr/core-views-runtime';
import type { KeysetPageState } from '../lib/pagination';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import { observeStatements } from './helpers/statement-observer';

type Key = 'my-kpis' | 'team' | 'leader' | 'kpi-list' | 'correctKpiRecordAction';
const BUDGETS: Record<Key, { transactions: number; statements: number }> = {
  'my-kpis': { transactions: 2, statements: 14 }, team: { transactions: 2, statements: 14 }, leader: { transactions: 2, statements: 14 },
  'kpi-list': { transactions: 2, statements: 12 }, correctKpiRecordAction: { transactions: 1, statements: 15 },
};
const TABLES = ['onehr_kpi_line', 'onehr_kpi_plan', 'onehr_kpi_correction', 'onehr_result_history'];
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
type Props = { message?: string; showResults?: boolean; search?: string; pager?: { props: { state: KeysetPageState } }; people?: PersonView[]; reaches?: { reach: string; people: PersonView[]; units: { people: number }[] }[]; view?: { record: { employmentId: string; lines: { id: string }[] } | null; history: unknown[] }; canCorrect?: boolean };
const props = (element: unknown) => (element as { props: Props }).props;
const nameOf = (id: string) => PEOPLE.find((n) => P[n].employmentId === id) ?? 'fixture person';
const names = (people: readonly PersonView[] | undefined) => [...new Set((people ?? []).map((p) => nameOf(p.employmentId)))].sort();

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'performance', 'active');
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  unit = fixture.singleCompanyId;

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
  await owner.db.insert(onehrKpiLine).values(held.flatMap((employmentId) => [1, 2, 3].map((position) => ({ ...base, sourceRef: `fixture:${position}`, employmentId, year: 2027, position, kpiName: `Fictional KPI ${position}`, method: 'more', weight: '30' }))));
  await owner.db.insert(onehrKpiPlan).values(held.map((employmentId) => ({ ...base, employmentId, year: 2027, experience70: 'Fictional plan' })));
  await owner.db.insert(onehrResultHistory).values(held.map((employmentId) => ({ ...base, employmentId, cycleLabel: '2026 Year-End', kind: 'pm', band: 'ME', stage: 'final', kpiTotal: '87.5', releasedToPersonAt: employmentId === P.staff.employmentId ? new Date() : null })));
}, 600_000);
afterAll(async () => { console.log('ONEHR_CORE_BUDGET ' + JSON.stringify(measured)); await closeAll(); });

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

  type Query = Record<string, string>;
  const openList = async (name: Name, query: Query = {}) => props((await measure('kpi-list', name, () => KpiListPage({ searchParams: Promise.resolve(query) }))).result);
  const shownIds = (p: Props) => p.people!.map((x) => x.employmentId);
  /** Follow Next (or, from the last page, Previous) to the end, as a reader would. */
  const walk = async (name: Name, query: Query = {}, back = false) => {
    const pages: string[][] = [];
    let at: Query = { size: '200', ...query, ...(back ? { last: '1' } : {}) };
    for (;;) {
      const p = await openList(name, at), state = p.pager!.props.state;
      if (back) pages.unshift(shownIds(p)); else pages.push(shownIds(p));
      if (!(back ? state.hasPrev : state.hasNext)) return pages.flat();
      expect(pages.length, 'the walk ends').toBeLessThan(20);
      at = { size: '200', ...query, page: String(state.page + (back ? -1 : 1)), ...(back ? { before: state.firstId! } : { after: state.lastId! }) };
    }
  };
  const ADMINS = ['unitAdmin', 'groupAdmin', 'superAdmin', 'partner'] as const;
  /** Everyone the full reader lists: the download and the correction still ask it. */
  const everyone = (name: Name) => withTenant(U[name], async (tx) => { const rt = await coreViewsRuntime(tx, U[name]); return adminKpiList(rt.store, rt.viewer!, rt.options); });

  it('KPI list: a unit admin, a group admin and the super admin read their own scope; a tenant-wide hr_admin is refused', async () => {
    const inUnit = await owner.db.select({ id: s.employment.id }).from(s.employment).where(eq(s.employment.companyId, unit));
    const own = new Set(inUnit.map((e) => e.id));
    for (const name of ADMINS) {
      const p = await openList(name);
      expect(p.people!.length, name).toBeLessThanOrEqual(25);
      expect(p.people!.length, name).toBeGreaterThan(0);
      expect(p.canCorrect, name).toBe(name === 'superAdmin');
      expect(p.showResults, name).toBe(true);
      if (name === 'unitAdmin' || name === 'partner') expect(p.people!.every((x) => own.has(x.employmentId) && x.employmentId !== P[name].employmentId), name).toBe(true);
    }
    // A company's performance partner reads that company's records too, as on performance_goal: never "no record" for one held.
    expect((await openList('partner', { size: '200' })).people!.every((x) => x.hasRecord && x.record!.lines.length === 3)).toBe(true);
    // The screen is given only what it shows: the Total KPI score and a result's stage are held, and never sent.
    const sent = (await openList('superAdmin', { q: 'Fictional staff' })).people!.flatMap((x) => x.history);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((h) => h.band === 'ME' && h.kpiTotal === null && h.stage === null)).toBe(true);
    for (const name of PEOPLE.filter((n) => !(ADMINS as readonly string[]).includes(n))) expect((await openList(name)).message, name).toBe(refusals.list);
  }, 120_000);

  it('KPI list: every page together is the full list, nobody twice or missing, forwards and backwards', async () => {
    const sizes: Record<string, number> = {};
    for (const name of ADMINS) {
      const full = (await everyone(name)).map((x) => x.employmentId).sort();
      const forwards = await walk(name);
      sizes[name] = forwards.length;
      expect([...forwards].sort(), name).toEqual(full);
      expect(new Set(forwards).size, name).toBe(forwards.length);
      expect(forwards, name).not.toContain(P[name].employmentId);
      expect(await walk(name, {}, true), name).toEqual(forwards);
    }
    expect(sizes.unitAdmin).toBeGreaterThan(PEOPLE.length);
    expect(sizes.groupAdmin).toBeGreaterThan(900);
    expect(await walk('superAdmin')).toContain(P.outsider.employmentId);
    expect(await walk('groupAdmin')).not.toContain(P.outsider.employmentId);
  }, 300_000);

  it('KPI list: a page carries the same record, results and names as the full list', async () => {
    const full = new Map((await everyone('superAdmin')).map((x) => [x.employmentId, x]));
    const p = await openList('superAdmin', { q: 'Fictional', size: '200' });
    expect(p.people!.length).toBeGreaterThan(PEOPLE.length - 2);
    for (const x of p.people!) {
      const want = full.get(x.employmentId)!;
      expect(x).toEqual({ ...want, history: want.history.map((h) => ({ ...h, stage: null, kpiTotal: null })) });
    }
  }, 120_000);

  it('KPI list: the search runs over the whole list by name, Employee ID or department, and reads its signs as plain text', async () => {
    const full = await everyone('superAdmin');
    const by = (test: (x: PersonView) => boolean) => full.filter(test).map((x) => x.employmentId).sort();
    const found = async (name: Name, q: string) => [...await walk(name, { q })].sort();
    expect(await found('superAdmin', 'fictional STAFF')).toEqual([P.staff.employmentId]);
    const code = full.find((x) => x.employmentId === P.colleague.employmentId)!.employeeNo;
    expect(code).not.toBe('');
    expect(await found('superAdmin', `  ${code}  `)).toContain(P.colleague.employmentId);
    const works = by((x) => [x.name, x.employeeNo, x.department ?? ''].some((v) => v.toLowerCase().includes('works')));
    expect(works.length).toBeGreaterThan(PEOPLE.length - 3);
    expect(await found('superAdmin', 'works')).toEqual(works);
    // Someone outside the grant is not found by it, whatever is typed.
    expect(await found('superAdmin', 'Fictional outsider')).toEqual([P.outsider.employmentId]);
    expect(await found('groupAdmin', 'Fictional outsider')).toEqual([]);
    expect(await found('unitAdmin', 'Fictional unitAdmin')).toEqual([]);
    const plain = (sign: string) => by((x) => [x.name, x.employeeNo, x.department ?? ''].some((v) => v.includes(sign)));
    for (const sign of ['%', '_', '\\', "'"]) expect(await found('superAdmin', sign), sign).toEqual(plain(sign));
    expect((await openList('superAdmin', { q: 'staff\u0000' })).search).toBe('staff');
  }, 300_000);

  it('KPI list: a link whose person has gone, or that is no id at all, opens the first page; a repeated value is ignored', async () => {
    const first = shownIds(await openList('superAdmin'));
    for (const query of [{ after: randomUUID(), page: '3' }, { before: randomUUID(), page: '3' }, { after: "x' or 1=1" }, { size: 'all' }, { q: '   ' }]) {
      const p = await openList('superAdmin', query as unknown as Query);
      expect(shownIds(p).slice(0, first.length), JSON.stringify(query)).toEqual(first);
      expect(p.pager!.props.state.page, JSON.stringify(query)).toBe(0);
      expect(p.people!.length).toBeLessThanOrEqual(200);
    }
    const twice = props(await as('superAdmin', () => KpiListPage({ searchParams: Promise.resolve({ q: ['staff', 'manager'], after: [first[0]!, first[1]!] }) })));
    expect(shownIds(twice)).toEqual(first);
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
      employmentId, year: 2031, position, kpiName: `Fictional KPI ${position}`, description: null, method: 'more', unit: null, weight: '20',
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

  it('the database holds the write rules by itself: no other session changes a record, and no request writes history or audit rows', async () => {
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
