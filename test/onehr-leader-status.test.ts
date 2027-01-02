/**
 * WP-A3 — leader status data for the home cards (app.onehr_leader_status, 0666; getLeaderStatus), against real
 * RLS as ai_hr_app.
 *
 * Writes are the super admin's app-role session, as starting a cycle and picking an HOD from another unit are theirs (seats, HOD assignments, calibration groups, calibration
 * rows as generation would write them, releases through the release service). `owner` only builds fixture
 * state no service under test owns: the org tree, grades, the line manager's confirmed band and, for the
 * between-cycles tally, the cycle's closed status. Dates come from todayInKualaLumpur().
 *
 * Org: Holding (business group node) <- Acme (unit, seedBase), Beta, Gamma and Delta (units; Gamma and Delta
 * have nobody). Elsewhere is a separate root holding the seat holders, so they never count in a seat's people.
 *   Acme: hodA (Finance) heads A1, A2; hodA2 (Operations) heads A3.   Beta: hodB (Sales) heads B1, B2.
 *   Seats: buA (Acme), buB (Beta), bgCeo (Holding, and Gamma's BU seat), hodA2 (Delta's BU seat), chief (group
 *   of A1, A2 and B1, B1 in batch "North"). outsider holds nothing.
 * W3-F6 (D-P1-22 E7, ADR-0150): a seat or HOD assignment whose holder employment is out of the cycle by the unit
 * rule gives no card and no tally, per acting employment (D9); rules are saved and ended through the service.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { createCompany, createDepartment } from '../core/admin';
import { hireEmployee, setReportingLine } from '../core/org';
import * as perf from '../packs/performance/service';
import { loadLpCounts } from '../packs/performance/onehr/leader-progress-counts';
import { defaultPolicy, type Policy } from '../packs/performance/onehr/model';
import { submittedHodLine, submittedStrip } from '../packs/performance/onehr/submitted-model';
import { getPerformanceHome } from '../packs/performance/onehr/performance-home-service';
import { getLedCycles, getSubmittedCounts } from '../packs/performance/onehr/submitted-service';
import framework from '../packs/performance/onehr/framework.json';
import { closeAll, createAppUser, entitledCtx, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { todayInKualaLumpur } from '../lib/hr-date';
import { bringBack, exclude, moveTo } from './performance-unit-exclusion-fixture';

// Only the year is read at load (a run across New Year is out of scope); every HR day is read where it is used.
const year = Number(todayInKualaLumpur().slice(0, 4));
/** A date the service stamped between two reads of the HR day: one of them, so a run across midnight still passes. */
const hrDayBetween = (before: string, after: string) => expect.stringMatching(new RegExp(`^(${before}|${after})$`));
const BAND = /\b(UA|BE|ME|AE|OU|Low|Mid|High|Super Star|Star|Solid Core|PIP)\b/;
/** Every key the projection may carry, at any depth. Anything else is a leak by construction. */
const ALLOWED_KEYS = new Set([
  'seat', 'mode', 'cycleId', 'midYear', 'units', 'companyId', 'label', 'people', 'departments', 'state', 'axes', 'axis', 'lockedOn', 'in', 'of',
  'depts', 'name', 'performanceInOn', 'potentialInOn', 'ready', 'locked', 'total', 'rows', 'gated', 'performance', 'potential', 'talent',
  'released', 'waiting', 'departmentReviews', 'bands',
]);
/** The only keys inside a tally's `bands` array: an aggregate count per band, never a person. */
const BAND_ENTRY_KEYS = ['band', 'n'];
/** The value with every tally `bands` array removed, and the entries that were removed. */
function withoutBands(value: unknown, removed: unknown[] = []): unknown {
  if (Array.isArray(value)) return value.map((v) => withoutBands(v, removed));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => {
    if (k === 'bands') { if (Array.isArray(v)) removed.push(...v); return [k, null]; }
    return [k, withoutBands(v, removed)];
  }));
  return value;
}
const PEOPLE = ['hodA', 'hodA2', 'hodB', 'A1', 'A2', 'A3', 'B1', 'B2', 'buA', 'buB', 'bgCeo', 'chief', 'outsider'] as const;
type Name = (typeof PEOPLE)[number];
type Hired = { employmentId: string; personId: string };
/** The between-cycles tally (BU CEO, BG CEO, HOD); a group chief's record carries none. */
type Tally = Extract<perf.LeaderStatus, { mode: 'record'; performance: unknown }>;

let b: Base, a: SessionContext, holding: string, beta: string, gamma: string, delta: string, cycleId: string;
const P = {} as Record<Name, Hired>;
const U = {} as Record<Name, SessionContext>;
const R = {} as Record<Name, string>;

const hire = (name: string, companyId: string, departmentId: string, ctx = a) => hireEmployee(ctx, { person: { fullName: name, primaryEmail: `${randomUUID()}@leader-status.test` }, companyId, departmentId, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
async function login(person: Hired, tenantId = b.tenantId, entitlements = a.entitlements): Promise<SessionContext> {
  const userId = await createAppUser(tenantId, person.personId, 'manager');
  return { tenantId, userId, personId: person.personId, roles: ['manager'], grants: [{ role: 'manager', companyId: null }], entitlements };
}
/** The super admin of a tenant: the only one who starts a cycle or picks an HOD from any business group. */
async function superCtx(of: Base): Promise<SessionContext> {
  return { ...await entitledCtx(of, ['super_admin']), userId: await createAppUser(of.tenantId, null, 'super_admin'), personId: null, grants: [{ role: 'super_admin', companyId: null }] };
}
async function gradeEveryone(tenantId: string) {
  const [grade] = await owner.db.insert(schema.jobGrade).values({ tenantId, code: '12', name: 'Grade 12' }).returning();
  await owner.db.update(schema.employment).set({ gradeId: grade.id }).where(eq(schema.employment.tenantId, tenantId));
}
/** A tenant-wide OneHR cycle, so every unit's people take part. */
async function openCycle(name: string, kind: Policy['kind'] = 'year_end') {
  const { cycleId: id } = await perf.createCycle(a, { name, companyId: null, periodStart: `${year}-01-01`, periodEnd: kind === 'mid_year' ? `${year}-06-30` : `${year}-12-31` });
  const policy = defaultPolicy(framework); policy.kind = kind;
  await perf.configureOnehrCycle(a, id, null, policy);
  await perf.openCycle(a, { cycleId: id });
  return id;
}
async function reviewOf(cycle: string, e: Hired) {
  const [r] = await owner.db.select().from(schema.performanceReview).where(and(eq(schema.performanceReview.cycleId, cycle), eq(schema.performanceReview.employmentId, e.employmentId)));
  expect(r, 'the opened cycle has a review for the fixture person').toBeDefined();
  return r.id;
}
async function assignHod(subjects: Hired[], hod: Hired) {
  const input = { subjectEmploymentIds: subjects.map((s) => s.employmentId), hodEmploymentId: hod.employmentId };
  const preview = await perf.previewHodChange(a, input);
  return perf.applyHodChange(a, { ...input, fingerprint: preview.fingerprint, acknowledged: true });
}
const seatOn = (seatType: 'bu_ceo' | 'bg_ceo', companyId: string, holder: Hired, ctx = a) => perf.appointLeaderSeat(ctx, { seatType, companyId, holderEmploymentId: holder.employmentId });
type Entry = { reviewId: string; employmentId: string; performance?: string | null; potential?: string | null; performanceLockedAt?: Date | null; lockedAt?: Date | null };
/** One calibration scope as generation writes it, by the HR administrator's own session, with its entries. */
async function scope(cycle: string, values: { tier: 'hod' | 'bu' | 'bg' | 'group' | 'final'; companyId?: string | null; anchorKind?: string; anchorEmploymentId?: string; performanceLockedAt?: Date | null; potentialLockedAt?: Date | null }, entries: Entry[] = []) {
  return withTenant(a, async (tx) => {
    const id = randomUUID();
    await tx.insert(schema.onehrCalibration).values({ id, tenantId: b.tenantId, cycleId: cycle, companyId: b.companyId, name: `${values.tier} scope`, reviewerUserIds: [], ...values });
    for (const e of entries) await tx.insert(schema.onehrCalibrationEntry).values({ tenantId: b.tenantId, sessionId: id, ...e });
    return id;
  });
}
const hodReview = (cycle: string, hod: Hired, locks: { performance?: boolean; potential?: boolean }) =>
  scope(cycle, { tier: 'hod', companyId: holding, anchorKind: 'hod', anchorEmploymentId: hod.employmentId, performanceLockedAt: locks.performance ? new Date() : null, potentialLockedAt: locks.potential ? new Date() : null });
const status = (ctx: SessionContext, cycle?: string) => perf.getLeaderStatus(ctx, cycle);
const raw = (ctx: SessionContext, cycle: string) => withTenant(ctx, async (tx) => (await tx.execute<{ v: unknown }>(sql`select app.onehr_leader_status(${cycle}::uuid) as v`))[0].v);
const waiting = (of: number, inn = 0) => ({ state: 'waiting', lockedOn: null, in: inn, of });
/** The employment's company and its current assignment's department (fixture read-back; one assignment each). */
async function homeOf(e: Hired) {
  const rows = await owner.db.select({ companyId: schema.employment.companyId, departmentId: schema.assignment.departmentId }).from(schema.employment)
    .innerJoin(schema.assignment, eq(schema.assignment.employmentId, schema.employment.id))
    .where(and(eq(schema.employment.id, e.employmentId), isNull(schema.assignment.supersededAt)));
  expect(rows, 'the fixture person has one current assignment').toHaveLength(1);
  expect(rows[0].departmentId, 'the fixture person has a department').toBeTruthy();
  return { companyId: rows[0].companyId, departmentId: rows[0].departmentId! };
}
function keysOf(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => keysOf(v, into));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { into.add(k); keysOf(v, into); }
  return into;
}

beforeEach(async () => {
  await resetDb(); b = await seedBase();
  await setModule(b.tenantId, 'performance', 'active');
  a = await superCtx(b);
  ({ id: holding } = await createCompany(a, { legalName: 'Holding Group Bhd' }));
  ({ id: beta } = await createCompany(a, { legalName: 'Beta Sdn Bhd' }));
  ({ id: gamma } = await createCompany(a, { legalName: 'Gamma Sdn Bhd' }));
  ({ id: delta } = await createCompany(a, { legalName: 'Delta Sdn Bhd' }));
  const { id: elsewhere } = await createCompany(a, { legalName: 'Elsewhere Bhd' });
  await owner.db.update(schema.company).set({ parentCompanyId: holding }).where(inArray(schema.company.id, [b.companyId, beta, gamma, delta]));
  const [sales] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: beta, name: 'Sales' }).returning({ id: schema.department.id });
  const [office] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: elsewhere, name: 'Office' }).returning({ id: schema.department.id });
  const where: Record<Name, [string, string]> = {
    hodA: [b.companyId, b.deptA], A1: [b.companyId, b.deptA], A2: [b.companyId, b.deptA], hodA2: [b.companyId, b.deptB], A3: [b.companyId, b.deptB],
    hodB: [beta, sales.id], B1: [beta, sales.id], B2: [beta, sales.id],
    buA: [elsewhere, office.id], buB: [elsewhere, office.id], bgCeo: [elsewhere, office.id], chief: [elsewhere, office.id], outsider: [elsewhere, office.id],
  };
  for (const name of PEOPLE) P[name] = await hire(`Person ${name}`, ...where[name]);
  await gradeEveryone(b.tenantId);
  await assignHod([P.A1, P.A2], P.hodA);
  await assignHod([P.A3], P.hodA2);
  await assignHod([P.B1, P.B2], P.hodB);
  await seatOn('bu_ceo', b.companyId, P.buA);
  await seatOn('bu_ceo', beta, P.buB);
  await seatOn('bg_ceo', holding, P.bgCeo);
  await seatOn('bu_ceo', gamma, P.bgCeo);
  await seatOn('bu_ceo', delta, P.hodA2);
  const groupId = await perf.createCalibrationGroup(a, { name: 'Group calibration' });
  await perf.addCalibrationGroupMembers(a, groupId, { employmentIds: [P.A1.employmentId, P.A2.employmentId] });
  await perf.addCalibrationGroupMembers(a, groupId, { employmentIds: [P.B1.employmentId], segment: 'North' });
  await perf.appointLeaderSeat(a, { seatType: 'group_chief', calibrationGroupId: groupId, holderEmploymentId: P.chief.employmentId });
  for (const name of PEOPLE) U[name] = await login(P[name]);
  cycleId = await openCycle('Annual assessment');
  for (const name of PEOPLE) R[name] = await reviewOf(cycleId, P[name]);
}, 180_000);
afterAll(closeAll);

describe('while the cycle runs', () => {
  it('a BU CEO sees their own unit only: people, departments, each axis and each department review as states and dates', async () => {
    // hodA2 holds a BU CEO seat: no Department Review of theirs to wait for, until the seat is somebody else's.
    expect(await status(U.buA, cycleId)).toMatchObject({ units: [{ people: 5, departments: 1, axes: [waiting(1), waiting(1)], depts: [{ name: 'Finance' }] }] });
    await seatOn('bu_ceo', delta, P.outsider);
    expect(await status(U.buA, cycleId)).toEqual({ seat: 'bu', mode: 'running', cycleId, midYear: false, units: [{
      companyId: b.companyId, label: 'Acme Sdn Bhd', people: 5, departments: 2, state: 'open',
      axes: [{ axis: 'performance', ...waiting(2) }, { axis: 'potential', ...waiting(2) }],
      depts: [{ name: 'Finance', performanceInOn: null, potentialInOn: null }, { name: 'Operations', performanceInOn: null, potentialInOn: null }],
    }] });
    let before = todayInKualaLumpur();
    await hodReview(cycleId, P.hodA, { performance: true, potential: true });
    let after = todayInKualaLumpur();
    let unit = (await status(U.buA, cycleId)) as Extract<perf.LeaderStatus, { seat: 'bu'; mode: 'running' }>;
    expect(unit.units[0].axes).toEqual([{ axis: 'performance', ...waiting(2, 1) }, { axis: 'potential', ...waiting(2, 1) }]);
    expect(unit.units[0].depts).toEqual([{ name: 'Operations', performanceInOn: null, potentialInOn: null }, { name: 'Finance', performanceInOn: hrDayBetween(before, after), potentialInOn: hrDayBetween(before, after) }]);
    await hodReview(cycleId, P.hodA2, { performance: true });
    unit = (await status(U.buA, cycleId)) as typeof unit;
    expect(unit.units[0].axes).toEqual([{ axis: 'performance', state: 'ready', lockedOn: null, in: 2, of: 2 }, { axis: 'potential', ...waiting(2, 1) }]);
    expect(unit.units[0].depts.map((d) => d.name)).toEqual(['Operations', 'Finance']);
    before = todayInKualaLumpur();
    await scope(cycleId, { tier: 'bu', companyId: b.companyId, performanceLockedAt: new Date() });
    after = todayInKualaLumpur();
    unit = (await status(U.buA, cycleId)) as typeof unit;
    expect(unit.units[0]).toMatchObject({ state: 'part', axes: [{ axis: 'performance', state: 'locked', lockedOn: hrDayBetween(before, after), in: 2, of: 2 }, { axis: 'potential', state: 'waiting', in: 1, of: 2 }] });
    // Cross-company: the other unit's CEO sees their own unit, and neither sees the other's labels.
    const other = await status(U.buB, cycleId);
    expect(other).toEqual({ seat: 'bu', mode: 'running', cycleId, midYear: false, units: [{
      companyId: beta, label: 'Beta Sdn Bhd', people: 3, departments: 1, state: 'open',
      axes: [{ axis: 'performance', ...waiting(1) }, { axis: 'potential', ...waiting(1) }], depts: [{ name: 'Sales', performanceInOn: null, potentialInOn: null }],
    }] });
    expect(JSON.stringify(unit)).not.toMatch(/Beta|Sales/);
    expect(JSON.stringify(other)).not.toMatch(/Acme|Finance|Operations/);
  }, 120_000);

  it('a BG CEO sees one row per business unit: calibrating, ready once both BU axes lock, locked once the unit is locked in the Talent Box', async () => {
    await seatOn('bu_ceo', delta, P.outsider);
    expect(await status(U.bgCeo, cycleId)).toEqual({ seat: 'bg', mode: 'running', cycleId, midYear: false, ready: 0, locked: 0, total: 2, rows: [
      { companyId: b.companyId, label: 'Acme Sdn Bhd', people: 5, state: 'calibrating', lockedOn: null, in: 0, of: 2 },
      { companyId: beta, label: 'Beta Sdn Bhd', people: 3, state: 'calibrating', lockedOn: null, in: 0, of: 1 },
    ] });
    const before = todayInKualaLumpur();
    await scope(cycleId, { tier: 'bu', companyId: beta, performanceLockedAt: new Date(), potentialLockedAt: new Date() });
    const acme = (['hodA', 'hodA2', 'A1', 'A2', 'A3'] as const).map((n) => ({ reviewId: R[n], employmentId: P[n].employmentId, lockedAt: new Date() }));
    await scope(cycleId, { tier: 'bg', companyId: holding }, acme);
    const after = todayInKualaLumpur();
    expect(await status(U.bgCeo, cycleId)).toEqual({ seat: 'bg', mode: 'running', cycleId, midYear: false, ready: 1, locked: 1, total: 2, rows: [
      { companyId: beta, label: 'Beta Sdn Bhd', people: 3, state: 'ready', lockedOn: hrDayBetween(before, after), in: 0, of: 1 },
      { companyId: b.companyId, label: 'Acme Sdn Bhd', people: 5, state: 'locked', lockedOn: hrDayBetween(before, after), in: 0, of: 2 },
    ] });
  }, 120_000);

  it('a group chief sees one row per batch (the segment, else the department): ready once every rating is confirmed, locked by their calls', async () => {
    expect(await status(U.chief, cycleId)).toEqual({ seat: 'group', mode: 'running', cycleId, midYear: false, ready: 0, locked: 0, total: 2, rows: [
      { label: 'Finance', people: 2, state: 'calibrating', lockedOn: null, in: 0, of: 2 },
      { label: 'North', people: 1, state: 'calibrating', lockedOn: null, in: 0, of: 1 },
    ] });
    await owner.db.update(schema.onehrReview).set({ managerPerformance: 'ME' }).where(eq(schema.onehrReview.reviewId, R.B1));
    const before = todayInKualaLumpur();
    await scope(cycleId, { tier: 'group' }, (['A1', 'A2'] as const).map((n) => ({ reviewId: R[n], employmentId: P[n].employmentId, performanceLockedAt: new Date() })));
    const after = todayInKualaLumpur();
    expect(await status(U.chief, cycleId)).toEqual({ seat: 'group', mode: 'running', cycleId, midYear: false, ready: 1, locked: 1, total: 2, rows: [
      { label: 'North', people: 1, state: 'ready', lockedOn: null, in: 1, of: 1 },
      { label: 'Finance', people: 2, state: 'locked', lockedOn: hrDayBetween(before, after), in: 0, of: 2 },
    ] });
  }, 120_000);

  it('the highest seat wins; an HOD, a non-leader and an administrator get nothing', async () => {
    // BG CEO who also holds a BU seat: the BG card only.
    expect((await status(U.bgCeo, cycleId))?.seat).toBe('bg');
    // HOD who also holds a BU seat: the BU card for their unit (nobody in it), never the department.
    expect(await status(U.hodA2, cycleId)).toEqual({ seat: 'bu', mode: 'running', cycleId, midYear: false, units: [{
      companyId: delta, label: 'Delta Sdn Bhd', people: 0, departments: 0, state: 'open',
      axes: [{ axis: 'performance', state: 'ready', lockedOn: null, in: 0, of: 0 }, { axis: 'potential', state: 'ready', lockedOn: null, in: 0, of: 0 }], depts: [],
    }] });
    for (const ctx of [U.hodA, U.hodB, U.outsider, U.A1, a]) {
      expect(await status(ctx, cycleId)).toBeNull();
      expect(await raw(ctx, cycleId)).toBeNull();
    }
    expect(await status(U.hodA)).toBeNull();
  }, 120_000);

  it('Mid-Year: one department-review count per unit, and the newest running cycle is the default', async () => {
    await seatOn('bu_ceo', delta, P.outsider);
    // One assessment cycle runs at a time; an older open one is fixture state from before that rule.
    await owner.db.update(schema.reviewCycle).set({ status: 'closed' }).where(eq(schema.reviewCycle.id, cycleId));
    const mid = await openCycle('Mid-year assessment', 'mid_year');
    await owner.db.update(schema.reviewCycle).set({ status: 'open' }).where(eq(schema.reviewCycle.id, cycleId));
    expect(await status(U.buA, mid)).toMatchObject({ seat: 'bu', midYear: true, units: [{ people: 5, departments: 2, axes: [{ axis: 'departmentReviews', state: 'waiting', lockedOn: null, in: 0, of: 2 }] }] });
    await hodReview(mid, P.hodA, { performance: true, potential: true });
    await hodReview(mid, P.hodA2, { performance: true, potential: true });
    expect(await status(U.buA, mid)).toMatchObject({ units: [{ axes: [{ axis: 'departmentReviews', state: 'ready', lockedOn: null, in: 2, of: 2 }] }] });
    expect(await status(U.bgCeo, mid)).toMatchObject({ seat: 'bg', midYear: true, ready: 1, locked: 0, rows: [
      { label: 'Acme Sdn Bhd', state: 'ready', lockedOn: null, in: 2, of: 2 }, { label: 'Beta Sdn Bhd', state: 'calibrating', lockedOn: null, in: 0, of: 1 },
    ] });
    // The annual cycle ends later than the Mid-Year one, so it is the default and is untouched by the Mid-Year reviews.
    expect(await status(U.buA)).toMatchObject({ cycleId, midYear: false, units: [{ axes: [{ axis: 'performance', in: 0, of: 2 }, { axis: 'potential', in: 0, of: 2 }] }] });
  }, 120_000);

  it('an ended seat shows nothing at once; the successor sees the unit with no rewrite, never counting themself', async () => {
    const seat = (await perf.listLeaderSeats(a, { seatType: 'bu_ceo', liveOnly: true })).find((s) => s.companyId === b.companyId)!;
    // No validTo: the seat ends on the service's own HR day, so a run across midnight cannot ask for yesterday.
    await perf.endLeaderSeat(a, seat.id);
    expect(await status(U.buA, cycleId)).toBeNull();
    await seatOn('bu_ceo', b.companyId, P.A3);
    expect(await status(await login(P.A3), cycleId)).toMatchObject({ seat: 'bu', units: [{ companyId: b.companyId, people: 4, departments: 1, depts: [{ name: 'Finance' }] }] });
    // A3 is not counted, so neither is the department review over A3 alone.
  }, 120_000);

  it('cross-tenant: a cycle of another tenant reads as nothing both ways; the other tenant counts its own people only', async () => {
    const b2 = await seedBase(); await setModule(b2.tenantId, 'performance', 'active');
    const a2 = await superCtx(b2);
    const holder = await hire('Foreign holder', b2.companyId, b2.deptA, a2);
    await hire('Foreign person', b2.companyId, b2.deptA, a2);
    await gradeEveryone(b2.tenantId);
    const { cycleId: foreign } = await perf.createCycle(a2, { name: 'Foreign annual', companyId: b2.companyId, periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` });
    await perf.configureOnehrCycle(a2, foreign, null, defaultPolicy(framework)); await perf.openCycle(a2, { cycleId: foreign });
    await seatOn('bu_ceo', b2.companyId, holder, a2);
    const foreignCeo = await login(holder, b2.tenantId, a2.entitlements);
    expect(await status(foreignCeo, foreign)).toMatchObject({ seat: 'bu', units: [{ companyId: b2.companyId, people: 1, departments: 0 }] });
    expect(await status(foreignCeo, cycleId)).toBeNull();
    expect(await raw(foreignCeo, cycleId)).toBeNull();
    expect(await status(U.buA, foreign)).toBeNull();
    expect(await raw(U.bgCeo, foreign)).toBeNull();
  }, 120_000);
});

describe('W3-F6: leader-off while a unit is out of the cycle (D-P1-22 E7)', () => {
  it('a seat holder whose unit is out gets no card while the cycle runs; a leader who takes part keeps theirs; Bring back restores it', async () => {
    const seats = [U.buA, U.buB, U.bgCeo, U.chief];
    const before = await Promise.all(seats.map((ctx) => status(ctx, cycleId)));
    expect(before.map((x) => x?.seat), 'non-vacuous: every seat has a card before the rule').toEqual(['bu', 'bu', 'bg', 'group']);
    const delta0 = await status(U.hodA2, cycleId);
    const office = await homeOf(P.buA);
    expect(await homeOf(P.chief), 'the seat holders share one department').toEqual(office);
    const { saved } = await exclude(a, cycleId, office.companyId, office.departmentId);
    for (const ctx of seats) {
      expect(await status(ctx, cycleId)).toBeNull();
      expect(await raw(ctx, cycleId)).toBeNull();
    }
    expect(await status(U.hodA2, cycleId), 'the HOD with a BU seat takes part').toEqual(delta0);
    await bringBack(a, cycleId, saved.ruleId);
    expect(await Promise.all(seats.map((ctx) => status(ctx, cycleId)))).toEqual(before);
  }, 120_000);

  it('per acting employment (D9): a seat held through the employment that takes part keeps its card; held through the left-out one, none', async () => {
    const out = (await createDepartment(a, { companyId: b.companyId, name: 'Left out' })).id;
    // The Beta CEO's person also holds a second live employment, in a left-out department of Acme.
    const second = await hireEmployee(a, { person: { id: P.buB.personId }, companyId: b.companyId, departmentId: out, employmentType: 'full_time', hiredOn: `${year - 2}-01-01` });
    const beta0 = await status(U.buB, cycleId);
    expect(beta0, 'non-vacuous: the Beta card before the rule').toMatchObject({ seat: 'bu', units: [{ companyId: beta, people: 3 }] });
    const { saved } = await exclude(a, cycleId, b.companyId, out);
    expect(await status(U.buB, cycleId), 'the seat is held through the employment that takes part').toEqual(beta0);
    await seatOn('bu_ceo', beta, second);
    expect(await status(U.buB, cycleId)).toBeNull();
    expect(await raw(U.buB, cycleId)).toBeNull();
    await bringBack(a, cycleId, saved.ruleId);
    expect(await status(U.buB, cycleId)).toEqual(beta0);
  }, 120_000);

  it('E1: a person whose unit is out leaves every running count unless their result is frozen; Bring back returns them', async () => {
    // A2's result is frozen first, as the release tests freeze one: the line manager's band, the rating record and
    // locked HOD, BU and BG decisions written by the HR administrator, then the freeze service.
    await owner.db.update(schema.onehrReview).set({ managerPerformance: 'ME' }).where(eq(schema.onehrReview.reviewId, R.A2));
    await owner.db.insert(schema.assessmentRatingRecord).values({ reviewId: R.A2, tenantId: b.tenantId, lastEvent: 'admin_capture', recordedBy: b.adminUserId,
      snapshot: { selfBand: 'BE', managerBand: 'ME', valid: true, computedPotential: 'Mid', competencyStatus: null, potential360Pct: 50, competencySelf: null, competencyMax: null, configuration: { weight360: 4000, lowMaxPct: 40, midMaxPct: 74.29 } } });
    for (const tier of ['hod', 'bu', 'bg'] as const) await scope(cycleId, { tier, performanceLockedAt: new Date(), potentialLockedAt: new Date() }, [{ reviewId: R.A2, employmentId: P.A2.employmentId, performance: 'AE', potential: 'Mid' }]);
    await perf.freezeOnehrReview(a, R.A2, (await perf.getOnehrReview(a, R.A2))!.revision);
    expect(await owner.db.select({ id: schema.onehrResult.id }).from(schema.onehrResult).where(eq(schema.onehrResult.reviewId, R.A2)), 'A2 is frozen').toHaveLength(1);
    const counts = async () => {
      const bu = (await status(U.buA, cycleId)) as unknown as { units: { companyId: string; people: number }[] };
      const bg = (await status(U.bgCeo, cycleId)) as unknown as { rows: { companyId: string; people: number }[] };
      const chief = (await status(U.chief, cycleId)) as unknown as { rows: { people: number }[] };
      return { bu: bu.units.find((u) => u.companyId === b.companyId)!.people, bg: bg.rows.find((r) => r.companyId === b.companyId)!.people, chief: chief.rows.reduce((n, r) => n + r.people, 0) };
    };
    expect(await counts(), 'non-vacuous: Acme has five people, the group three').toEqual({ bu: 5, bg: 5, chief: 3 });
    const out = (await createDepartment(a, { companyId: b.companyId, name: 'Left out' })).id;
    for (const p of [P.A1, P.A2]) await moveTo(p, out);
    const { saved } = await exclude(a, cycleId, b.companyId, out);
    expect(await counts(), 'A1 leaves (E1); A2 stays with a frozen result (D7)').toEqual({ bu: 4, bg: 4, chief: 2 });
    await bringBack(a, cycleId, saved.ruleId);
    expect(await counts()).toEqual({ bu: 5, bg: 5, chief: 3 });
  }, 180_000);
});

describe('between cycles', () => {
  /**
   * Final bands: A1 ME/Mid (Solid Core), A2 OU/High (Super Star), A3 AE/Low (Solid Core), B1 ME/Mid, B2 BE/Mid.
   * Released to leaders: A1's performance and talent status. A2's performance was released, then revoked.
   */
  async function closedWithReleases(afterFinals?: () => Promise<void>) {
    const finals: Record<string, [string, string]> = { A1: ['ME', 'Mid'], A2: ['OU', 'High'], A3: ['AE', 'Low'], B1: ['ME', 'Mid'], B2: ['BE', 'Mid'] };
    await scope(cycleId, { tier: 'final', companyId: holding }, (['A1', 'A2', 'A3', 'B1', 'B2'] as const).map((n) => ({ reviewId: R[n], employmentId: P[n].employmentId, performance: finals[n][0], potential: finals[n][1] })));
    // A calibration entry needs a participating review, so a unit rule is saved after the final decisions.
    if (afterFinals) await afterFinals();
    const release = (reviewIds: string[], result: 'performance' | 'talent', action: 'release' | 'revoke') => perf.releaseOnehrResults(a, { cycleId, reviewIds, result, step: 'leaders', action });
    await release([R.A1, R.A2], 'performance', 'release');
    await release([R.A2], 'performance', 'revoke');
    await release([R.A1], 'talent', 'release');
    await owner.db.update(schema.reviewCycle).set({ status: 'closed' }).where(eq(schema.reviewCycle.id, cycleId));
  }
  const pm = (UA: number, BE: number, ME: number, AE: number, OU: number) => Object.entries({ UA, BE, ME, AE, OU }).map(([band, n]) => ({ band, n }));
  const pot = (Low: number, Mid: number, High: number) => Object.entries({ Low, Mid, High }).map(([band, n]) => ({ band, n }));

  it('counts only people released to the BU CEO or HOD, with band counts over them alone; a revoke moves a person back', async () => {
    await closedWithReleases();
    expect(await status(U.buA, cycleId)).toEqual({ seat: 'bu', mode: 'record', cycleId, midYear: false, gated: true, people: 5,
      performance: { released: 1, waiting: 2, bands: pm(0, 0, 1, 0, 0) },
      potential: { released: 0, waiting: 3, bands: pot(0, 0, 0) },
      talent: { released: 1, waiting: 2, bands: [{ band: 'Solid Core', n: 1 }] },
      departmentReviews: { in: 0, of: 2 } });
    expect(await status(U.hodA, cycleId)).toEqual({ seat: 'hod', mode: 'record', cycleId, midYear: false, gated: true, people: 2,
      performance: { released: 1, waiting: 1, bands: pm(0, 0, 1, 0, 0) },
      potential: { released: 0, waiting: 2, bands: null }, talent: { released: 1, waiting: 1, bands: null }, departmentReviews: null });
    expect(await status(U.outsider, cycleId)).toBeNull();
    expect(await status(U.A1, cycleId)).toBeNull();
  }, 120_000);

  it('W3-F6: an HOD whose unit was out on the close day gets no tally (the pin, D8); the BU CEO above still gets theirs', async () => {
    const out = (await createDepartment(a, { companyId: b.companyId, name: 'Left out' })).id;
    await moveTo(P.hodA, out);
    await exclude(a, cycleId, b.companyId, out);
    // The close transaction pins the rule's employments; this fixture closes the cycle directly, so it pins first.
    await withTenant(a, (tx) => tx.execute(sql`select app.assessment_unit_exclusion_pin(${cycleId}::uuid)`));
    const pinned = await owner.db.select({ employmentId: schema.assessmentUnitExclusionPin.employmentId }).from(schema.assessmentUnitExclusionPin).where(eq(schema.assessmentUnitExclusionPin.cycleId, cycleId));
    expect(pinned.map((r) => r.employmentId), 'the HOD alone is out; the people they head take part').toEqual([P.hodA.employmentId]);
    await closedWithReleases();
    expect(await status(U.hodA, cycleId)).toBeNull();
    expect(await raw(U.hodA, cycleId)).toBeNull();
    expect(await status(U.buA, cycleId)).toMatchObject({ seat: 'bu', mode: 'record', performance: { released: 1 } });
  }, 120_000);

  it('E1: a person whose unit was out on the close day is in no tally and no band count (the pin, D8)', async () => {
    await closedWithReleases(async () => {
      const out = (await createDepartment(a, { companyId: b.companyId, name: 'Left out' })).id;
      await moveTo(P.A1, out);
      await exclude(a, cycleId, b.companyId, out);
      await withTenant(a, (tx) => tx.execute(sql`select app.assessment_unit_exclusion_pin(${cycleId}::uuid)`));
    });
    // As the first tally test, without A1 (ME/Mid, Solid Core, the only person released to leaders): A1 has no card,
    // so the releases in closedWithReleases skip A1 too.
    expect(await status(U.buA, cycleId)).toEqual({ seat: 'bu', mode: 'record', cycleId, midYear: false, gated: true, people: 4,
      performance: { released: 0, waiting: 2, bands: pm(0, 0, 0, 0, 0) },
      potential: { released: 0, waiting: 2, bands: pot(0, 0, 0) },
      talent: { released: 0, waiting: 2, bands: [] },
      departmentReviews: { in: 0, of: 2 } });
    expect(await status(U.hodA, cycleId)).toEqual({ seat: 'hod', mode: 'record', cycleId, midYear: false, gated: true, people: 1,
      performance: { released: 0, waiting: 1, bands: pm(0, 0, 0, 0, 0) },
      potential: { released: 0, waiting: 1, bands: null }, talent: { released: 0, waiting: 1, bands: null }, departmentReviews: null });
  }, 120_000);

  it('a person not yet released to the viewer is absent from every band count, though their band exists', async () => {
    await closedWithReleases();
    // A2 (OU, High, Super Star) is not released to leaders on any component.
    for (const ctx of [U.buA, U.hodA]) {
      const s = (await status(ctx, cycleId)) as Tally;
      expect(s.performance.bands!.find((x) => x.band === 'OU')).toEqual({ band: 'OU', n: 0 });
      expect(s.performance.bands!.reduce((sum, x) => sum + x.n, 0)).toBe(s.performance.released);
      expect((s.potential.bands ?? []).find((x) => x.band === 'High')?.n ?? 0).toBe(0);
      expect((s.talent.bands ?? []).map((x) => x.band)).not.toContain('Super Star');
    }
    // Non-vacuity on the one ungated path the source has: a BG CEO who takes the unit's BU CEO seat reads their own
    // business group at once (dash_led passes no viewer), so the same person's bands are counted.
    const acmeSeat = (await perf.listLeaderSeats(a, { seatType: 'bu_ceo', liveOnly: true })).find((x) => x.companyId === b.companyId)!;
    await perf.endLeaderSeat(a, acmeSeat.id);
    await seatOn('bu_ceo', b.companyId, P.bgCeo);
    expect(await status(U.bgCeo, cycleId)).toEqual({ seat: 'bu', mode: 'record', cycleId, midYear: false, gated: false, people: 5,
      performance: { released: 3, waiting: 0, bands: pm(0, 0, 1, 1, 1) },
      potential: { released: 3, waiting: 0, bands: pot(1, 1, 1) },
      talent: { released: 3, waiting: 0, bands: [{ band: 'Super Star', n: 1 }, { band: 'Solid Core', n: 2 }] },
      departmentReviews: { in: 0, of: 2 } });
  }, 120_000);

  it('a BG CEO gets a tally only with a BU CEO or HOD seat, and then that seat\'s tally; a BG CEO alone gets none', async () => {
    await closedWithReleases();
    // The fixture's BG CEO also holds Gamma's BU seat (nobody in it): the BU CEO's tally for Gamma, not the group's.
    expect(await status(U.bgCeo, cycleId)).toEqual({ seat: 'bu', mode: 'record', cycleId, midYear: false, gated: false, people: 0,
      performance: { released: 0, waiting: 0, bands: pm(0, 0, 0, 0, 0) }, potential: { released: 0, waiting: 0, bands: pot(0, 0, 0) },
      talent: { released: 0, waiting: 0, bands: [] }, departmentReviews: { in: 0, of: 0 } });
    const gammaSeat = (await perf.listLeaderSeats(a, { seatType: 'bu_ceo', liveOnly: true })).find((x) => x.companyId === gamma)!;
    await perf.endLeaderSeat(a, gammaSeat.id);
    expect(await status(U.bgCeo, cycleId)).toEqual({ seat: 'bg', mode: 'record', cycleId, midYear: false, gated: false, people: 8 });
    expect(await raw(U.bgCeo, cycleId)).toEqual({ seat: 'bg', mode: 'record', cycleId, midYear: false, gated: false, people: 8 });
  }, 120_000);

  it('a group chief gets no tally between cycles, as in the source: only how many people they led', async () => {
    await closedWithReleases();
    expect(await status(U.chief, cycleId)).toEqual({ seat: 'group', mode: 'record', cycleId, midYear: false, gated: false, people: 3 });
    expect(await raw(U.chief, cycleId)).toEqual({ seat: 'group', mode: 'record', cycleId, midYear: false, gated: false, people: 3 });
  }, 120_000);
});

describe('what the projection carries', () => {
  it('only the documented keys, band codes only as aggregate counts, never a per-person band, a name or a person id, in every seat and mode', async () => {
    await owner.db.update(schema.onehrReview).set({ managerPerformance: 'OU' }).where(inArray(schema.onehrReview.reviewId, Object.values(R)));
    await hodReview(cycleId, P.hodA, { performance: true, potential: true });
    await scope(cycleId, { tier: 'group' }, [{ reviewId: R.A1, employmentId: P.A1.employmentId, performance: 'OU', performanceLockedAt: new Date() }]);
    await scope(cycleId, { tier: 'final', companyId: holding }, (['A1', 'A2', 'A3', 'B1', 'B2', 'hodA', 'hodB'] as const).map((n) => ({ reviewId: R[n], employmentId: P[n].employmentId, performance: 'OU', potential: 'High' })));
    await perf.releaseOnehrResults(a, { cycleId, reviewIds: [R.A1, R.B1], result: 'three', step: 'leaders', action: 'release' });
    const running = await Promise.all([U.buA, U.buB, U.bgCeo, U.chief, U.hodA2].map((ctx) => status(ctx, cycleId)));
    await owner.db.update(schema.reviewCycle).set({ status: 'closed' }).where(eq(schema.reviewCycle.id, cycleId));
    const record = await Promise.all([U.buA, U.hodA, U.bgCeo, U.chief].map((ctx) => status(ctx, cycleId)));
    const all = [...running, ...record];
    expect(all.every((s) => s !== null)).toBe(true);
    expect(all.map((s) => `${s!.seat}:${s!.mode}`)).toEqual(['bu:running', 'bu:running', 'bg:running', 'group:running', 'bu:running', 'bu:record', 'hod:record', 'bu:record', 'group:record']);
    // Band codes appear only as aggregate {band, n} entries inside a tally's bands; nowhere else.
    const entries: unknown[] = [];
    const stripped = withoutBands(all, entries);
    expect([...keysOf(stripped)].filter((k) => !ALLOWED_KEYS.has(k))).toEqual([]);
    expect(JSON.stringify(stripped)).not.toMatch(BAND);
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(Object.keys(e as object).sort()).toEqual(BAND_ENTRY_KEYS);
      expect((e as { band: string }).band).toMatch(/^(UA|BE|ME|AE|OU|Low|Mid|High|Super Star|Star|Solid Core|PIP\/Improvement)$/);
      expect(Number.isInteger((e as { n: number }).n)).toBe(true);
    }
    // Only the record seats carry bands; the running cards carry none.
    expect(JSON.stringify(withoutBands(running))).toBe(JSON.stringify(running));
    const text = JSON.stringify(all);
    for (const name of PEOPLE) {
      expect(text).not.toContain(`Person ${name}`);
      expect(text).not.toContain(P[name].employmentId);
      expect(text).not.toContain(P[name].personId);
      expect(text).not.toContain(R[name]);
    }
    // The database payload itself, not only the parsed one, has the same key set.
    expect([...keysOf(withoutBands(await raw(U.buA, cycleId)))].filter((k) => !ALLOWED_KEYS.has(k))).toEqual([]);
  }, 120_000);

  it('is granted to the app role only, as a definer with a pinned search path; its helpers are not callable', async () => {
    const rows = await owner.client`select p.proname, p.prosecdef, p.proconfig, has_function_privilege('ai_hr_app', p.oid, 'EXECUTE') as app, exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0) as pub
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app' and p.proname like 'onehr_leader_status%' order by p.proname`;
    expect(rows.map((r) => [r.proname, r.prosecdef, r.app, r.pub])).toEqual([
      ['onehr_leader_status', true, true, false],
      ['onehr_leader_status_department', true, false, false],
      ['onehr_leader_status_depts', true, false, false],
      ['onehr_leader_status_people', true, false, false],
    ]);
    expect(rows.every((r) => (r.proconfig as string[]).includes('search_path=public, pg_temp'))).toBe(true);
  });
});

const ABILITY = { hod: 'hod.progress', bu: 'bu.progress', cg: 'cg.progress', bg: 'bg.progress', gc: 'gc.progress' } as const;
type Counted = { kind: string; scope_id: string | null; lead_id: string | null; department: string | null; company: string | null; part: string; n: number; done: number };
/** The database's own answer, before any shaping, for a session of any kind. */
const countedRows = (ctx: SessionContext, cycle = cycleId) => withTenant(ctx, async (tx) => [...await tx.execute<Counted>(sql`select * from app.onehr_submitted_counts(${cycle}::uuid)`)]);
const ledRows = (ctx: SessionContext) => withTenant(ctx, async (tx) => [...await tx.execute(sql`select * from app.onehr_led_cycle_lines()`)]);
const tally = (rows: Counted[]) => Object.fromEntries(rows.map((r) => [`${r.kind}:${r.part}`, `${r.done}/${r.n}`]));
const counts = async (ctx: SessionContext) => tally(await countedRows(ctx));
const expected = (kind: string, pm: string, tc: string, idp: string, f360: string) => ({ [`${kind}:pm_results`]: pm, [`${kind}:tc_self`]: tc, [`${kind}:idp_self`]: idp, [`${kind}:f360`]: f360 });
const switchOff = (ability: string) => owner.db.execute(sql`insert into onehr_leader_ability (tenant_id, ability, allowed) values (${b.tenantId}::uuid, ${ability}, false)
  on conflict (tenant_id, ability) do update set allowed = false`);
const signedOut = (): SessionContext => ({ ...U.buA, userId: null, personId: null } as unknown as SessionContext);

describe('who has submitted', () => {
  /**
   * Everyone holds the Full role except B2 (Basic: a Career Plan, no KPI, competency or 360). In: KPI check-in from A1,
   * hodA and B1; competency from A2; a Career Plan from A1. A2 gave their one 360; A1 gave one of two; B1 rates B2 only.
   */
  beforeEach(async () => {
    for (const [i, name] of PEOPLE.entries()) {
      await owner.db.execute(sql`insert into onehr_ye_person (tenant_id, id, employment_id, role, full_name, business_group, company)
        values (${b.tenantId}::uuid, ${i + 1}, ${P[name].employmentId}::uuid, 'user', ${`Person ${name}`}, 'Fictional group', 'Fictional unit')`);
      if (name !== 'B2') await owner.db.execute(sql`update employment set final_confirmation_date = hired_on where id = ${P[name].employmentId}::uuid`);
    }
    const all = inArray(schema.onehrReview.reviewId, Object.values(R));
    // Given lists as a closed assignment left them: the assignment's own guards belong to other tests.
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`update performance_onehr_review set kpis = '[{"id":"k1","title":"Fictional line"}]'::jsonb, competencies = '[{"id":"skill-1","name":"Fictional skill"}]'::jsonb where ${inArray(sql`review_id`, Object.values(R))}`);
    });
    expect(await owner.db.select({ id: schema.onehrReview.reviewId }).from(schema.onehrReview).where(all)).toHaveLength(PEOPLE.length);
    await owner.db.update(schema.onehrReview).set({ resultsSubmittedAt: new Date() }).where(inArray(schema.onehrReview.reviewId, [R.A1, R.hodA, R.B1]));
    await owner.db.update(schema.onehrReview).set({ competencyStatus: 'submitted' }).where(eq(schema.onehrReview.reviewId, R.A2));
    await owner.db.execute(sql`insert into performance_onehr_plan (tenant_id, employment_id, review_id, plan_year, status) values (${b.tenantId}::uuid, ${P.A1.employmentId}::uuid, ${R.A1}::uuid, ${year + 1}, 'shared')`);
    for (const [rater, subject, given] of [['A1', 'A2', true], ['A1', 'A3', false], ['A2', 'A1', true], ['B1', 'B2', false]] as const) {
      const [{ id }] = await owner.db.insert(schema.peerFeedbackRequest).values({ tenantId: b.tenantId, reviewId: R[subject], subjectEmploymentId: P[subject].employmentId, peerEmploymentId: P[rater].employmentId, subjectName: `Person ${subject}`, peerName: `Person ${rater}`, cycleName: 'Annual assessment' }).returning({ id: schema.peerFeedbackRequest.id });
      await owner.db.insert(schema.onehrPanel).values({ requestId: id, tenantId: b.tenantId, reviewId: R[subject], subjectEmploymentId: P[subject].employmentId, peerEmploymentId: P[rater].employmentId, relationship: 'peer', submittedAt: given ? new Date() : null });
    }
  }, 120_000);
  const unitGroup = async (calibrator: Hired, member: Hired) => owner.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    const [g] = [...await tx.execute<{ id: string }>(sql`insert into performance_onehr_bu_group (tenant_id, company_id, name, calibrator_employment_id, created_by) values (${b.tenantId}::uuid, ${b.companyId}::uuid, 'Fictional set', ${calibrator.employmentId}::uuid, ${a.userId}::uuid) returning id`)];
    await tx.execute(sql`insert into performance_onehr_bu_group_member (tenant_id, group_id, employment_id, created_by) values (${b.tenantId}::uuid, ${g.id}::uuid, ${member.employmentId}::uuid, ${a.userId}::uuid)`);
    return g.id;
  });
  const HOD = expected('hod', '1/2', '1/2', '1/2', '1/2'), ACME = expected('bu', '2/5', '1/5', '1/5', '1/2'), BETA = expected('bu', '1/2', '0/2', '0/3', '0/0');
  const GROUP = expected('bg', '3/7', '1/7', '1/8', '1/2'), CHIEF = expected('gc', '2/3', '1/3', '1/3', '1/2');
  // The BG CEO also holds the seat of a unit with nobody in it.
  const TWO_SEATS = { ...GROUP, ...expected('bu', '0/0', '0/0', '0/0', '0/0') };
  const without = (rows: Record<string, string>, kind: string) => Object.fromEntries(Object.entries(rows).filter(([k]) => !k.startsWith(`${kind}:`)));

  it('each seat counts its own people and nobody else\'s; a plain person, an administrator and a signed-out session get nothing', async () => {
    const set = await unitGroup(P.outsider, P.A1);
    expect(await counts(U.hodA)).toEqual(HOD);
    expect(await counts(U.buA)).toEqual(ACME);
    expect(await counts(U.buB)).toEqual(BETA);
    expect(await counts(U.outsider)).toEqual(expected('cg', '1/1', '0/1', '1/1', '0/1'));
    expect(await counts(U.bgCeo)).toEqual(TWO_SEATS);
    expect(await counts(U.chief)).toEqual(CHIEF);
    expect((await countedRows(U.buA)).every((r) => r.scope_id === b.companyId)).toBe(true);
    expect((await countedRows(U.outsider)).every((r) => r.scope_id === set)).toBe(true);
    // hodA2 heads A3 but holds a BU CEO seat, which takes the HOD's role away; that unit has nobody, and says so.
    expect(await counts(U.hodA2)).toEqual(expected('bu', '0/0', '0/0', '0/0', '0/0'));
    for (const ctx of [U.A1, a, await entitledCtx(b), signedOut()]) expect(await countedRows(ctx)).toEqual([]);
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: U.buA.userId!, role: 'hr_admin', companyId: null });
    expect(await countedRows(U.buA), 'an administrator who also holds a seat').toEqual([]);
  }, 120_000);

  it('a seat whose tick is off gets nothing, and only that seat; a BU CEO with it off does not fall back to HOD', async () => {
    await unitGroup(P.outsider, P.A1);
    const seats = { hod: [U.hodA, HOD], bu: [U.buA, ACME], cg: [U.outsider, expected('cg', '1/1', '0/1', '1/1', '0/1')], bg: [U.bgCeo, TWO_SEATS], gc: [U.chief, CHIEF] } as const;
    for (const kind of Object.keys(seats)) {
      await switchOff(ABILITY[kind as keyof typeof ABILITY]);
      for (const [seat, [them, theirs]] of Object.entries(seats)) expect(await counts(them), `${seat} while ${kind} is off`).toEqual(without(theirs, kind));
      await owner.db.execute(sql`update onehr_leader_ability set allowed = true where tenant_id = ${b.tenantId}::uuid and ability = ${ABILITY[kind as keyof typeof ABILITY]}`);
    }
    await switchOff('bu.progress');
    expect(await countedRows(U.hodA2)).toEqual([]);
  }, 180_000);

  it('the Executive Chairman gets nothing, whatever else they hold; an ended seat and a blocked login get nothing', async () => {
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`insert into performance_chair_seat (tenant_id, holder_employment_id, valid_from, created_by) values (${b.tenantId}::uuid, ${P.bgCeo.employmentId}::uuid, ${todayInKualaLumpur()}::date, ${a.userId}::uuid)`);
    });
    expect(await countedRows(U.bgCeo)).toEqual([]);
    const seat = (await perf.listLeaderSeats(a, { seatType: 'bu_ceo', liveOnly: true })).find((x) => x.companyId === beta)!;
    await perf.endLeaderSeat(a, seat.id);
    expect(await countedRows(U.buB)).toEqual([]);
    await owner.db.execute(sql`update app_user set archived_at = now() where id = ${U.chief.userId}::uuid`);
    expect(await countedRows(U.chief)).toEqual([]);
  }, 120_000);

  /** The card's figures for a unit, worked out from what the progress emails count. */
  const emailed = async (companyId: string) => {
    const lp = await withTenant(a, (tx) => loadLpCounts(tx, b.tenantId, cycleId, todayInKualaLumpur()));
    const sums: Record<string, [number, number]> = { pm_results: [0, 0], tc_self: [0, 0], idp_self: [0, 0], f360: [0, 0] };
    for (const p of lp.people.values()) if (!p.left && p.companyId === companyId) for (const part of Object.keys(sums)) {
      const one = p.parts[part as 'pm_results'];
      if (one) { sums[part]![0] += 1; sums[part]![1] += one[1] >= one[0] ? 1 : 0; }
    }
    return { lp, unit: Object.fromEntries(Object.entries(sums).map(([part, [n, done]]) => [`bu:${part}`, `${done}/${n}`])) };
  };
  const person = (lp: Awaited<ReturnType<typeof emailed>>['lp'], name: Name) => [...lp.people.values()].find((p) => p.employmentId === P[name].employmentId)!;
  const ratings = (ctx: SessionContext) => withTenant(ctx, async (tx) => [...await tx.execute<{ employment_id: string; n: number; done: number }>(sql`select * from app.onehr_progress_ratings(${cycleId}::uuid)`)]);

  it('the card and the progress email count the same people and the same ratings', async () => {
    const acme = await emailed(b.companyId);
    expect(acme.unit).toEqual(ACME);
    expect(await counts(U.buA)).toEqual(acme.unit);
    expect((await emailed(beta)).unit).toEqual(await counts(U.buB));
    expect(person(acme.lp, 'A1').parts.f360).toEqual([2, 1]);
    expect(person(acme.lp, 'A2').parts.f360).toEqual([1, 1]);
    expect(person(acme.lp, 'A3').parts.f360).toBeUndefined();
  }, 120_000);

  it('the email\'s rating counts answer a tenant-wide super admin and nobody else', async () => {
    const all = await ratings(a);
    expect(all).toHaveLength(PEOPLE.length);
    expect(Object.keys(all[0]!).sort()).toEqual(['done', 'employment_id', 'n']);
    for (const name of PEOPLE) expect(await ratings(U[name]), name).toEqual([]);
    expect(await ratings(signedOut())).toEqual([]);
    for (const [role, companyId] of [['hr_admin', null], ['hr_admin', b.companyId]] as const) {
      const userId = await createAppUser(b.tenantId, null, 'employee');
      await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: userId, role, companyId });
      expect(await ratings({ ...a, userId, roles: [role], grants: [{ role, companyId }] } as SessionContext), role).toEqual([]);
    }
    await owner.db.execute(sql`update app_user set archived_at = now() where id = ${a.userId}::uuid`);
    expect(await ratings(a), 'an archived super admin').toEqual([]);
  }, 120_000);

  it('someone with no review in the cycle is counted for their 360, and for their Career Plan while they take part, on the card and in the email', async () => {
    const late = await hire('Person late', b.companyId, b.deptA);
    const [{ id }] = await owner.db.insert(schema.peerFeedbackRequest).values({ tenantId: b.tenantId, reviewId: R.A3, subjectEmploymentId: P.A3.employmentId, peerEmploymentId: late.employmentId, subjectName: 'Person A3', peerName: 'Person late', cycleName: 'Annual assessment' }).returning({ id: schema.peerFeedbackRequest.id });
    await owner.db.insert(schema.onehrPanel).values({ requestId: id, tenantId: b.tenantId, reviewId: R.A3, subjectEmploymentId: P.A3.employmentId, peerEmploymentId: late.employmentId, relationship: 'peer', submittedAt: new Date() });
    await owner.db.execute(sql`delete from performance_onehr_review where employment_id = ${late.employmentId}::uuid`);
    const { lp, unit } = await emailed(b.companyId);
    expect(unit).toEqual(expected('bu', '2/5', '1/5', '1/6', '2/3'));
    expect(await counts(U.buA)).toEqual(unit);
    // Hired after the Year-End records came over: counted under their unit's own names, with no record to point at.
    expect([...lp.people.values()].filter((p) => p.id < 0)).toMatchObject([{ employmentId: late.employmentId, company: 'Fictional unit', bg: 'Fictional group', left: false, taking: true, parts: { idp_self: [1, 0], f360: [1, 1] } }]);
    // Out by the one-year rule, by grade H and by the lowest job grade: the rating still counts, the plan does not.
    const change = (set: ReturnType<typeof sql>) => owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(set);
    });
    const grade = async (code: string) => (await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code, name: `Grade ${code}` }).returning())[0]!.id;
    const both = async (idp: string, why: string) => {
      const now = (await emailed(b.companyId)).unit;
      expect(now, why).toEqual(expected('bu', '2/5', '1/5', idp, '2/3'));
      expect(await counts(U.buA), why).toEqual(now);
    };
    await change(sql`update employment set hired_on = ${todayInKualaLumpur()}::date - 30 where id = ${late.employmentId}::uuid`);
    await both('1/5', 'new and not confirmed');
    await change(sql`update employment set hired_on = ${`${year - 2}-01-01`}::date, grade_id = ${await grade('JG H')}::uuid where id = ${late.employmentId}::uuid`);
    await both('1/5', 'grade H');
    await change(sql`update employment set grade_id = ${await grade('3')}::uuid where id = ${late.employmentId}::uuid`);
    await both('1/6', 'a grade with no lowest set');
    await change(sql`update performance_onehr_cycle set min_job_grade = 5 where cycle_id = ${cycleId}::uuid`);
    await both('1/5', 'below the lowest job grade');
  }, 120_000);

  it('someone with no Year-End record counts like anyone else, unless they administer or have left', async () => {
    await owner.db.execute(sql`delete from onehr_ye_person where employment_id = ${P.A1.employmentId}::uuid`);
    const { lp, unit } = await emailed(b.companyId);
    expect(unit).toEqual(ACME);
    expect(await counts(U.buA)).toEqual(ACME);
    const a1 = person(lp, 'A1');
    expect(a1).toMatchObject({ appUserId: U.A1.userId, department: 'Finance', taking: true, left: false });
    expect(lp.people.get(a1.hodId!)?.employmentId).toBe(P.hodA.employmentId);
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: U.A1.userId!, role: 'hr_admin', companyId: null });
    expect((await emailed(b.companyId)).unit).toEqual(expected('bu', '1/4', '1/4', '0/4', '1/1'));
    expect(await counts(U.buA)).toEqual(expected('bu', '1/4', '1/4', '0/4', '1/1'));
    await owner.db.execute(sql`update onehr_ye_person set left_at = '2026-01-01' where employment_id = ${P.A2.employmentId}::uuid`);
    expect((await emailed(b.companyId)).unit).toEqual(expected('bu', '1/3', '0/3', '0/3', '0/0'));
    expect(await counts(U.buA)).toEqual(expected('bu', '1/3', '0/3', '0/3', '0/0'));
  }, 120_000);

  it('an HOD of several departments has a line for each, the first by name shown, even with nobody taking part', async () => {
    await assignHod([P.hodA2], P.hodA);
    await assignHod([P.B2], P.hodA);
    const rows = await countedRows(U.hodA);
    expect(rows.filter((r) => r.part === 'pm_results').map((r) => [r.department, r.company, r.done, r.n])).toEqual([
      ['Finance', 'Acme Sdn Bhd', 1, 2], ['Operations', 'Acme Sdn Bhd', 0, 1], ['Sales', 'Beta Sdn Bhd', 0, 0],
    ]);
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`update performance_assessment_participation set override = 'remove' where cycle_id = ${cycleId}::uuid and employment_id in (${P.A1.employmentId}::uuid, ${P.A2.employmentId}::uuid)`);
    });
    expect(submittedHodLine(await getSubmittedCounts(U.hodA, cycleId))).toEqual({ department: 'Finance', company: null, part: 'pm_results', n: 0, done: 0 });
  }, 120_000);

  it('units calibrated together are counted one by one; the card shows the seat\'s own unit', async () => {
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      for (const companyId of [b.companyId, beta]) await tx.insert(schema.onehrUnitJoin).values({ tenantId: b.tenantId, cycleId, businessGroupCompanyId: holding, companyId, leadCompanyId: b.companyId, curveCompanyId: b.companyId, createdBy: a.userId! });
    });
    expect(await counts(U.buA)).toEqual(ACME);
    expect(await counts(U.buB)).toEqual(BETA);
    expect((await countedRows(U.buB)).every((r) => r.scope_id === beta && r.lead_id === b.companyId)).toBe(true);
    expect(submittedStrip(await getSubmittedCounts(U.buB, cycleId), 'bu', b.companyId)).toEqual([{ part: 'pm_results', n: 2, done: 1 }, { part: 'tc_self', n: 2, done: 0 }]);
  }, 120_000);

  it('a rater who takes no part still counts for the unit\'s 360, and for nothing else; an HOD\'s people are those taking part', async () => {
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`update performance_assessment_participation set override = 'remove' where cycle_id = ${cycleId}::uuid and employment_id = ${P.A2.employmentId}::uuid`);
    });
    // A1's own subject A2 is out, so A1 owes A3 only.
    expect(await counts(U.buA)).toEqual(expected('bu', '2/4', '0/4', '1/4', '1/2'));
    expect(await counts(U.hodA)).toEqual(expected('hod', '1/1', '0/1', '1/1', '0/1'));
  }, 120_000);

  it('the service gives counts only, for the parts that have opened, and the HOD line names their department', async () => {
    const rows = await getSubmittedCounts(U.hodA, cycleId);
    expect(rows.map((r) => r.part)).toEqual(['pm_results', 'tc_self', 'idp_self', 'f360']);
    expect(submittedHodLine(rows)).toEqual({ department: 'Finance', company: null, part: 'pm_results', n: 2, done: 1 });
    const text = JSON.stringify([rows, await getSubmittedCounts(U.bgCeo, cycleId)]);
    for (const name of PEOPLE) for (const word of [`Person ${name}`, P[name].employmentId, P[name].personId, R[name]]) expect(text).not.toContain(word);
    await owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{windows}', jsonb_build_object('pm_results', jsonb_build_object('opensAt', to_char((now() + interval '9 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'closesAt', null))) where cycle_id = ${cycleId}::uuid`);
    expect((await getSubmittedCounts(U.hodA, cycleId)).map((r) => r.part)).toEqual(['tc_self', 'idp_self', 'f360']);
    expect(await getSubmittedCounts(signedOut(), cycleId)).toEqual([]);
    await owner.db.update(schema.reviewCycle).set({ status: 'closed' }).where(eq(schema.reviewCycle.id, cycleId));
    expect(await countedRows(U.buA), 'a closed cycle').toEqual([]);
  }, 120_000);
});

describe('cycles you led', () => {
  const close = () => owner.db.update(schema.reviewCycle).set({ status: 'closed' }).where(eq(schema.reviewCycle.id, cycleId));
  const results = () => owner.db.insert(schema.onehrResult).values(PEOPLE.map((n) => ({ tenantId: b.tenantId, reviewId: R[n], cycleId, employmentId: P[n].employmentId, result: { version: 1 }, digest: 'fictional' })));
  const entry = (n: Name, lockedAt: Date | null) => ({ reviewId: R[n], employmentId: P[n].employmentId, lockedAt });
  const ACME_PEOPLE = ['hodA', 'hodA2', 'A1', 'A2', 'A3'] as const;
  it('only a BG CEO or Group Chief has lines, once the cycle closes, each with their own people; not locked until it is', async () => {
    await results();
    expect(await getLedCycles(U.bgCeo), 'a running cycle').toEqual([]);
    await close();
    const line = { id: cycleId, name: 'Annual assessment', closedOn: `${year}-12-31`, midYear: false, lockedOn: null };
    expect(await getLedCycles(U.bgCeo)).toEqual([{ ...line, seat: 'bg', units: 0, people: 8 }]);
    expect(await getLedCycles(U.chief)).toEqual([{ ...line, seat: 'group', units: null, people: 3 }]);
    for (const ctx of [U.hodA, U.buA, U.hodA2, U.outsider, U.A1, a, signedOut()]) expect(await ledRows(ctx)).toEqual([]);
  }, 120_000);

  it('the lock line counts a business unit once everyone in it is locked; a chief\'s own calls give theirs', async () => {
    const before = todayInKualaLumpur();
    await scope(cycleId, { tier: 'bg', companyId: holding }, [...ACME_PEOPLE.map((n) => entry(n, new Date())), entry('B1', new Date()), entry('B2', null)]);
    await scope(cycleId, { tier: 'group' }, [{ reviewId: R.A1, employmentId: P.A1.employmentId, performanceLockedAt: new Date() }]);
    await results();
    await close();
    const on = hrDayBetween(before, todayInKualaLumpur());
    expect(await getLedCycles(U.bgCeo)).toMatchObject([{ seat: 'bg', lockedOn: on, units: 1, people: 8 }]);
    expect(await getLedCycles(U.chief)).toMatchObject([{ seat: 'group', lockedOn: on, units: null, people: 3 }]);
  }, 120_000);

  it('a closed cycle with neither a result nor a lock is not listed; a locked one is, whoever held the seat then', async () => {
    await close();
    expect(await getLedCycles(U.bgCeo)).toEqual([]);
    expect(await getLedCycles(U.chief)).toEqual([]);
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      const id = randomUUID();
      await tx.insert(schema.onehrCalibration).values({ id, tenantId: b.tenantId, cycleId, companyId: holding, name: 'bg scope', reviewerUserIds: [], tier: 'bg' });
      await tx.insert(schema.onehrCalibrationEntry).values(ACME_PEOPLE.map((n) => ({ tenantId: b.tenantId, sessionId: id, ...entry(n, new Date()) })));
    });
    const line = [{ id: cycleId, seat: 'bg', units: 1, people: 0 }];
    expect(await getLedCycles(U.bgCeo)).toMatchObject(line);
    expect(await getLedCycles(U.chief)).toEqual([]);
    for (const seat of await perf.listLeaderSeats(a, { seatType: 'bg_ceo', liveOnly: true })) await perf.endLeaderSeat(a, seat.id);
    expect(await getLedCycles(U.bgCeo), 'no longer in the seat').toEqual([]);
    await seatOn('bg_ceo', holding, P.outsider);
    expect(await getLedCycles(U.outsider), 'new in the seat').toMatchObject(line);
  }, 120_000);

  it('shows while the next cycle runs, and for a running cycle with only its 360 left', async () => {
    await results();
    const modules = (on: boolean) => owner.db.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{modules}', coalesce(policy -> 'modules', '{}') || ${JSON.stringify({ pm: on, idp: on, review: on })}::jsonb) where cycle_id = ${cycleId}::uuid`);
    await modules(false);
    expect(await getLedCycles(U.bgCeo)).toMatchObject([{ id: cycleId, people: 8 }]);
    await modules(true);
    expect(await getLedCycles(U.bgCeo)).toEqual([]);
    await close();
    const next = await openCycle('Next assessment');
    const home = await getPerformanceHome(U.bgCeo);
    expect(home.rail?.cycleId).toBe(next);
    expect(home.ledCycles).toMatchObject([{ id: cycleId, seat: 'bg', people: 8 }]);
    expect((await getPerformanceHome(U.buA)).ledCycles ?? []).toEqual([]);
  }, 120_000);
});

describe('the dashboard and email reads', () => {
  it('are granted to the app role only, as definers with a pinned search path; the shared rules are not callable', async () => {
    const rows = await owner.client`select p.proname, p.prosecdef, p.proconfig, has_function_privilege('ai_hr_app', p.oid, 'EXECUTE') as app, exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0) as pub
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app' and p.proname in ('onehr_admin_login', 'onehr_counted_people', 'onehr_led_cycle_lines', 'onehr_person_takes_part', 'onehr_progress_ratings', 'onehr_ratings_owed', 'onehr_submitted_counts', 'onehr_user_role_gives') order by p.proname`;
    expect(rows.map((r) => [r.proname, r.prosecdef, r.app, r.pub])).toEqual([
      ['onehr_admin_login', true, false, false], ['onehr_counted_people', true, false, false], ['onehr_led_cycle_lines', true, true, false],
      ['onehr_person_takes_part', true, false, false], ['onehr_progress_ratings', true, true, false], ['onehr_ratings_owed', true, false, false], ['onehr_submitted_counts', true, true, false], ['onehr_user_role_gives', true, false, false],
    ]);
    expect(rows.every((r) => (r.proconfig as string[]).some((c) => c.startsWith('search_path=pg_catalog, public, pg_temp')))).toBe(true);
  });
});

/**
 * Two different readers of a closed cycle. "What you led": whoever leads the person today, from before their time too; a former leader reads
 * nothing there. "History": whoever led them when it closed, former leaders included; released bands only.
 * Everything here was held from ten days back, the cycle closed five days ago, and every seat and line changed hands today.
 * Out to leaders: A1 (ME/Mid, with talent status) and A2 (OU/High, without). A3 waits. Everyone else has no result.
 */
describe('past cycles: who leads today, and who led then', () => {
  const N = {} as Record<'lm' | 'hod' | 'bu' | 'bg', SessionContext>;
  let lmThen: SessionContext;
  const day = (ago: number) => sql`((now() at time zone 'Asia/Kuala_Lumpur')::date - ${ago}::int)`;
  const quietly = (work: (tx: Parameters<Parameters<typeof owner.db.transaction>[0]>[0]) => Promise<unknown>) => owner.db.transaction(async (tx) => { await tx.execute(sql`set local session_replication_role = replica`); await work(tx); });
  const putOut = (n: Name, talent: boolean) => owner.db.insert(schema.assessmentRelease).values({ tenantId: b.tenantId, reviewId: R[n], performanceLeaderReleasedAt: new Date(), potentialLeaderReleasedAt: new Date(), talentLeaderReleasedAt: talent ? new Date() : null });
  const led = async (ctx: SessionContext) => { const d = await perf.listOnehrLedPeople(ctx); return Object.fromEntries(await Promise.all(d.tabs.map(async ({ key }) => [key, (await perf.listOnehrLedPeople(ctx, { tab: key })).people.map((p) => p.name.slice(7)).sort()]))); };
  const history = async (ctx: SessionContext) => { const d = await perf.listOnehrHistory(ctx); return Object.fromEntries(await Promise.all(d.tabs.map(async ({ key }) => [key, (await perf.listOnehrHistory(ctx, { tab: key })).people.map((p) => p.name.slice(7)).sort()]))); };
  const row = async (ctx: SessionContext, n: Name) => (await perf.listOnehrHistory(ctx)).people.find((p) => p.reviewId === R[n]);
  const ACME = ['A1', 'A2', 'A3', 'hodA', 'hodA2'], BETA = ['B1', 'B2', 'hodB'];

  beforeEach(async () => {
    const home = await homeOf(P.outsider), hired = {} as Record<keyof typeof N, Hired>;
    for (const key of ['lm', 'hod', 'bu', 'bg'] as const) { hired[key] = await hire(`Next ${key}`, home.companyId, home.departmentId); N[key] = await login(hired[key]); }
    await owner.db.execute(sql`update employment set final_confirmation_date = hired_on where tenant_id = ${b.tenantId}::uuid`);
    const finals: Partial<Record<Name, object>> = { A1: { performance: 'ME', potential: 'Mid', potentialSource: 'hr', talent: 'Solid Core' }, A2: { performance: 'OU', potential: 'High', potentialSource: 'hr', talent: 'Super Star' }, A3: { performance: 'AE', potential: 'Low', potentialSource: 'hr', talent: 'Solid Core' } };
    await scope(cycleId, { tier: 'hod', companyId: holding, performanceLockedAt: new Date(), potentialLockedAt: new Date() }, [{ reviewId: R.A1, employmentId: P.A1.employmentId, performance: 'AE', potential: 'Mid' }]);
    await scope(cycleId, { tier: 'bu', companyId: holding, performanceLockedAt: new Date(), potentialLockedAt: new Date() }, [{ reviewId: R.A1, employmentId: P.A1.employmentId, performance: 'ME', potential: 'Mid' }]);
    await quietly(async (tx) => {
      await tx.execute(sql`update performance_leader_seat set valid_from = ${day(10)}`);
      await tx.execute(sql`update performance_hod_assignment set valid_from = ${day(10)}`);
      await tx.execute(sql`update performance_calibration_group_member set valid_from = ${day(10)}`);
      await tx.execute(sql`update performance_review set reviewer_employment_id = ${P.B1.employmentId}::uuid where id = ${R.A1}::uuid`);
      await tx.insert(schema.onehrResult).values(PEOPLE.map((n) => ({ tenantId: b.tenantId, reviewId: R[n], cycleId, employmentId: P[n].employmentId, result: { version: 1, ...finals[n] }, digest: 'fictional', frozenAt: new Date(Date.now() - 5 * 86_400_000) })));
      await tx.execute(sql`update review_cycle set status = 'closed' where id = ${cycleId}::uuid`);
    });
    lmThen = U.B1;
    await setReportingLine(a, { subordinateEmploymentId: P.A1.employmentId, managerEmploymentId: hired.lm.employmentId, lineType: 'administrative', validFrom: todayInKualaLumpur() });
    await assignHod([P.A1, P.A2], hired.hod);
    for (const [seatType, companyId, holder] of [['bu_ceo', b.companyId, hired.bu], ['bg_ceo', holding, hired.bg]] as const) {
      const seat = (await perf.listLeaderSeats(a, { seatType, liveOnly: true })).find((x) => x.companyId === companyId)!;
      await perf.endLeaderSeat(a, seat.id);
      await seatOn(seatType, companyId, holder);
    }
  }, 120_000);

  it('What you led is today\'s leaders\', for a cycle from before their time; History is the leaders\' of that time, and neither reads the other', async () => {
    await putOut('A1', true); await putOut('A2', false);
    expect(await led(N.lm)).toEqual({ direct: ['A1'] });
    expect(await led(N.hod)).toEqual({ dept: ['A1', 'A2'] });
    expect(await led(N.bu)).toEqual({ bu: ACME });
    expect(await led(N.bg)).toEqual({ bg: [...ACME, ...BETA].sort() });
    expect(await led(U.chief)).toEqual({ group: ['A1', 'A2', 'B1'] });
    for (const ctx of [lmThen, U.hodA, U.buA, U.bgCeo]) { expect(await led(ctx)).toEqual({}); expect(await perf.getOnehrLedPerson(ctx, R.A1)).toBeNull(); }
    expect(await history(lmThen)).toEqual({ team: ['A1'] });
    expect(await history(U.hodA)).toEqual({ dept: ['A1', 'A2'] });
    expect(await history(U.buA)).toEqual({ bu: ACME });
    expect(await history(U.bgCeo)).toEqual({ bg: [...ACME, ...BETA].sort() });
    for (const ctx of Object.values(N)) expect(await history(ctx)).toEqual({});
    // OneHR records a Group Chief's own scope and draws no tab for it; someone with a CEO seat holds no HOD role.
    expect(await history(U.chief)).toEqual({});
    expect(await history(U.hodA2)).toEqual({});
    expect(await led(U.hodA2)).toEqual({});
    for (const ctx of [U.A2, a, signedOut()]) { expect(await led(ctx)).toEqual({}); expect(await history(ctx)).toEqual({}); }
    expect(await perf.hasLedPeople(U.hodA)).toBe(true);
    expect(await perf.hasLedPeople(U.A2)).toBe(false);
  }, 120_000);

  it('someone who moved unit or left is under today\'s unit in What you led, and stays with the leaders of that time in History', async () => {
    await putOut('A1', true); await putOut('B1', false);
    await quietly(async (tx) => {
      await tx.execute(sql`update employment set company_id = ${beta}::uuid where id = ${P.A2.employmentId}::uuid`);
      await tx.execute(sql`update employment set terminated_on = ${day(1)} where id = ${P.A3.employmentId}::uuid`);
    });
    expect(await led(N.bu)).toEqual({ bu: ['A1', 'hodA', 'hodA2'] });
    expect(await led(U.buB)).toEqual({ bu: ['A2', ...BETA] });
    expect(await history(U.buA)).toEqual({ bu: ACME });
    expect(await history(U.buB)).toEqual({ bu: BETA });
    // A CEO with a review of their own is on neither list.
    await quietly((tx) => tx.execute(sql`update performance_leader_seat set holder_employment_id = ${P.hodB.employmentId}::uuid where seat_type = 'bu_ceo' and company_id = ${beta}::uuid`));
    expect((await led(U.hodB)).bu).toEqual(['A2', 'B1', 'B2']);
    expect((await history(U.hodB)).bu).toEqual(['B1', 'B2']);
  }, 120_000);

  it('a CEO\'s tab opens with the first Year-End result out to leaders; a Mid-Year one opens nothing; a line manager, HOD and Group Chief never wait', async () => {
    for (const ctx of [N.bu, N.bg]) { expect(await led(ctx)).toEqual({}); expect(await perf.getOnehrLedPerson(ctx, R.A1)).toBeNull(); }
    expect(await led(N.lm)).toEqual({ direct: ['A1'] });
    expect(await led(N.hod)).toEqual({ dept: ['A1', 'A2'] });
    expect(await led(U.chief)).toEqual({ group: ['A1', 'A2', 'B1'] });
    await putOut('A1', false);
    const kind = (k: string) => quietly((tx) => tx.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{kind}', ${JSON.stringify(k)}::jsonb) where cycle_id = ${cycleId}::uuid`));
    await kind('mid_year');
    expect(await led(N.bu)).toEqual({});
    await kind('year_end');
    expect(await led(N.bu)).toEqual({ bu: ACME });
    expect((await perf.getOnehrLedPerson(N.bu, R.A1))?.role).toBe('bu');
  }, 120_000);

  it('a CEO\'s tab opened by one cycle is open in the next one too, and shut in both while no Year-End result is out', async () => {
    await owner.db.execute(sql`update employment set grade_id = (select grade_id from employment where id = ${P.A1.employmentId}::uuid) where tenant_id = ${b.tenantId}::uuid and grade_id is null`);
    const next = await openCycle('Next assessment');
    const seen = (ctx: SessionContext, id: string) => withTenant(ctx, async (tx) => [...await tx.execute<{ tabs: string[] }>(sql`select tabs from app.onehr_led_people(${id}::uuid)`)].map((r) => r.tabs.join()).sort());
    const kind = (k: string) => quietly((tx) => tx.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{kind}', ${JSON.stringify(k)}::jsonb) where cycle_id = ${cycleId}::uuid`));
    for (const id of [cycleId, next]) expect(await seen(N.bu, id)).toEqual([]);
    await putOut('A1', false);
    for (const id of [cycleId, next]) expect(await seen(N.bu, id)).toEqual(ACME.map(() => 'bu'));
    // a result out in a Mid-Year opens neither
    await kind('mid_year');
    for (const id of [cycleId, next]) expect(await seen(N.bu, id)).toEqual([]);
  }, 120_000);

  it('a cycle still in draft and an Early Year one are in nobody\'s list of cycles', async () => {
    const listed = (ctx: SessionContext) => withTenant(ctx, async (tx) => JSON.stringify([...await tx.execute(sql`select * from app.onehr_led_open_cycles()`)]).includes(cycleId));
    const set = (status: string, kind: string) => quietly(async (tx) => {
      await tx.execute(sql`update review_cycle set status = ${status} where id = ${cycleId}::uuid`);
      await tx.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{kind}', ${JSON.stringify(kind)}::jsonb) where cycle_id = ${cycleId}::uuid`);
    });
    expect(await listed(N.hod)).toBe(true);
    await set('draft', 'year_end'); expect(await listed(N.hod)).toBe(false);
    await set('closed', 'early_year'); expect(await listed(N.hod)).toBe(false);
    await set('closed', 'year_end'); expect(await listed(N.hod)).toBe(true);
  }, 120_000);

  it('the list names each person\'s leader role from the tabs, and opens the same result as the person\'s own page', async () => {
    await putOut('A1', true);
    // B1's HOD is now B1's line manager too: two tabs on one person.
    await setReportingLine(a, { subordinateEmploymentId: P.B1.employmentId, managerEmploymentId: P.hodB.employmentId, lineType: 'administrative', validFrom: todayInKualaLumpur() });
    // a running cycle reads the line manager on the review, a closed one today's line
    await quietly(async (tx) => {
      await tx.execute(sql`update performance_review set reviewer_employment_id = (select id from employment where person_id = ${N.lm.personId}::uuid) where id = ${R.A1}::uuid`);
      await tx.execute(sql`update performance_review set reviewer_employment_id = ${P.hodB.employmentId}::uuid where id = ${R.B1}::uuid`);
    });
    for (const status of ['closed', 'open']) {
      await quietly((tx) => tx.execute(sql`update review_cycle set status = ${status} where id = ${cycleId}::uuid`));
      const roles = new Set<string>(); let doubles = 0;
      for (const ctx of [N.lm, N.hod, N.bu, N.bg, U.chief, U.hodB]) {
        const rows = await withTenant(ctx, (tx) => tx.execute(sql`select p.review_id, p.tabs, p.chain = app.onehr_leader_result(p.review_id) as same, p.chain ->> 'role' as role, app.onehr_leader_role(p.review_id) as asked from app.onehr_led_people(${cycleId}::uuid) p`)) as unknown as { tabs: string[]; same: boolean; role: string; asked: string }[];
        expect(rows.length, status).toBeGreaterThan(0);
        for (const r of rows) { expect(r.same).toBe(true); expect(r.role).toBe(r.asked); roles.add(r.role); if (r.tabs.length > 1) doubles += 1; }
      }
      expect([...roles].sort()).toEqual(['bg', 'bu', 'group', 'hod', 'lm']);
      expect(doubles).toBeGreaterThan(0);
    }
  }, 120_000);

  it('a History row carries bands only once every band is out, talent status only on its own release, and a count of moves, never a step or a reason', async () => {
    await putOut('A1', true); await putOut('A2', false);
    const shown = { name: 'Person A1', state: 'released', performance: 'ME', potential: 'Mid', talent: 'Solid Core', moves: 1, midYear: false };
    expect(await row(U.buA, 'A1')).toMatchObject(shown);
    expect(Object.keys((await row(U.buA, 'A1'))!).sort()).toEqual(['department', 'midYear', 'moves', 'name', 'performance', 'potential', 'reviewId', 'state', 'talent']);
    expect(await row(U.buA, 'A2')).toMatchObject({ state: 'released', performance: 'OU', potential: 'High', talent: null });
    const nothing = { performance: null, potential: null, talent: null, moves: null };
    expect(await row(U.buA, 'A3')).toMatchObject({ state: 'waiting', ...nothing });
    expect(await row(U.buA, 'hodA')).toMatchObject({ state: 'none', ...nothing });
    await quietly((tx) => tx.execute(sql`update performance_assessment_release set potential_leader_released_at = null where review_id = ${R.A1}::uuid`));
    expect(await row(U.bgCeo, 'A1')).toMatchObject({ state: 'waiting', ...nothing });
    // A potential worked out from the 360 waits for the 360's own rule when the reader was only the line manager.
    await quietly(async (tx) => {
      await tx.execute(sql`update performance_assessment_release set potential_leader_released_at = now() where review_id = ${R.A1}::uuid`);
      await tx.execute(sql`update performance_onehr_result set result = result || '{"potentialSource":"manager"}' where review_id = ${R.A1}::uuid`);
    });
    expect(await row(lmThen, 'A1')).toMatchObject({ state: 'waiting', ...nothing });
    expect(await row(U.hodA, 'A1')).toMatchObject(shown);
  }, 120_000);

  it('History needs a role that opens Results and is not Basic, a live login and no admin role; a running cycle is never in it', async () => {
    await putOut('A1', true);
    await owner.db.execute(sql`update employment set final_confirmation_date = null where id = ${P.hodA.employmentId}::uuid`);
    expect(await history(U.hodA), 'the built-in Basic role').toEqual({});
    await owner.db.execute(sql`update app_user set archived_at = now() where id = ${lmThen.userId}::uuid`);
    expect(await history(lmThen), 'a closed login').toEqual({});
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: U.buA.userId!, role: 'hr_admin', companyId: null });
    expect(await history(U.buA), 'an administrator').toEqual({});
    expect(await history(U.bgCeo)).not.toEqual({});
    await quietly((tx) => tx.execute(sql`update review_cycle set status = 'open' where id = ${cycleId}::uuid`));
    expect(await history(U.bgCeo), 'a running cycle').toEqual({});
  }, 120_000);

  /** Seats and HOD assignments of the fixture change hands `ago` days back instead of today. */
  const handedOver = (ago: number) => quietly(async (tx) => {
    for (const table of ['performance_leader_seat', 'performance_hod_assignment']) {
      await tx.execute(sql`update ${sql.identifier(table)} set valid_to = ${day(ago)} where valid_to is not null`);
      await tx.execute(sql`update ${sql.identifier(table)} set valid_from = ${day(ago)} where valid_from = ${day(0)}`);
    }
  });
  const closedOn = (ago: number | null) => quietly((tx) => tx.execute(sql`update performance_onehr_cycle set closed_on = ${ago === null ? null : day(ago)} where cycle_id = ${cycleId}::uuid`));
  const closeEvent = (ago: number, type = 'onehr.cycle-closed') => quietly((tx) => tx.insert(schema.domainEvent).values({ tenantId: b.tenantId, aggregateType: 'onehr', aggregateId: cycleId, eventType: type, payload: {}, actorType: 'user' as const, actorId: a.userId!, occurredAt: new Date(Date.now() - ago * 86_400_000) }));
  const before = async () => { expect(await history(U.hodA)).toEqual({ dept: ['A1', 'A2'] }); expect(await history(U.buA)).toEqual({ bu: ACME }); expect(await history(U.bgCeo)).toEqual({ bg: [...ACME, ...BETA].sort() }); for (const ctx of [N.hod, N.bu, N.bg]) expect(await history(ctx)).toEqual({}); };
  const after = async () => { expect(await history(N.hod)).toEqual({ dept: ['A1', 'A2'] }); expect(await history(N.bu)).toEqual({ bu: ACME }); expect(await history(N.bg)).toEqual({ bg: [...ACME, ...BETA].sort() }); for (const ctx of [U.hodA, U.buA, U.bgCeo]) expect(await history(ctx)).toEqual({}); };
  const shownDay = async (ctx: SessionContext) => (await perf.listOnehrHistory(ctx)).cycles[0]?.closedOn;
  const dayText = async (ago: number) => (await owner.db.execute<{ d: string }>(sql`select ${day(ago)}::text as d`))[0].d;

  it('History is the leaders\' of the day the cycle closed: results fixed, then a handover, then the Close, with a fixed result and without one', async () => {
    await putOut('A1', true); await handedOver(3);
    await quietly((tx) => tx.delete(schema.onehrResult).where(eq(schema.onehrResult.reviewId, R.A2)));
    await closedOn(1); await after();
    expect(await row(N.bu, 'A1')).toMatchObject({ state: 'released', performance: 'ME' });
    expect(await shownDay(N.bu)).toBe(await dayText(1));
    await closedOn(4); await before();
    // no stored day: the day of the cycle-closed event, and no other event
    await closedOn(null); await closeEvent(4); await closeEvent(1, 'onehr.updated'); await before();
  }, 120_000);

  it('Close stores the day it ran and gives History to the leaders of that day; closing again writes the later day', async () => {
    const shut = (stored: number | null) => quietly(async (tx) => { await tx.execute(sql`update performance_onehr_cycle set closed_on = ${stored === null ? null : day(stored)} where cycle_id = ${cycleId}::uuid`); await tx.execute(sql`update review_cycle set status = 'open' where id = ${cycleId}::uuid`); });
    const stored = async () => (await owner.db.select({ on: schema.onehrCycle.closedOn }).from(schema.onehrCycle).where(eq(schema.onehrCycle.cycleId, cycleId)))[0].on;
    const now = new Date(); await handedOver(3);
    await quietly(async (tx) => {
      // what Close asks for: every result released to the person, and the Talent Box locked
      await tx.insert(schema.assessmentRelease).values((['A1', 'A2', 'A3'] as const).map((n) => ({ tenantId: b.tenantId, reviewId: R[n], performanceLeaderReleasedAt: now, potentialLeaderReleasedAt: now, talentLeaderReleasedAt: now, performanceReleasedAt: now, potentialReleasedAt: now, talentReleasedAt: now })));
      await tx.insert(schema.onehrCalibration).values({ tenantId: b.tenantId, cycleId, companyId: holding, name: 'bg scope', reviewerUserIds: [], tier: 'bg', performanceLockedAt: now, potentialLockedAt: now });
    });
    for (const earlier of [null, 4]) {
      await shut(earlier);
      const from = todayInKualaLumpur();
      await perf.closeCycle(a, { cycleId });
      expect(await stored()).toEqual(hrDayBetween(from, todayInKualaLumpur()));
      await after();
    }
  }, 120_000);

  it('a cycle closed twice is its last Close\'s, by the stored day and by the events alone', async () => {
    await putOut('A1', true); await handedOver(3);
    await closedOn(4); await before(); await closedOn(1); await after();
    await closeEvent(4); await after();
    await closedOn(null); await before();
    await closeEvent(1); await after();
  }, 120_000);

  it('a cycle brought in closed, with no day and no event: the day each result was fixed, else the cycle\'s last day', async () => {
    await putOut('A1', true); await handedOver(3); await before();
    await quietly((tx) => tx.delete(schema.onehrResult).where(eq(schema.onehrResult.reviewId, R.A2)));
    await quietly((tx) => tx.execute(sql`update review_cycle set period_end = ${day(1)} where id = ${cycleId}::uuid`));
    expect(await history(U.hodA)).toEqual({ dept: ['A1'] });
    expect(await history(N.hod)).toEqual({ dept: ['A2'] });
  }, 120_000);

  it('a History row carries the department of the day the cycle closed', async () => {
    await putOut('A1', true);
    const home = await homeOf(P.A1);
    const [{ id: other }] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: home.companyId, name: 'Invented new home' }).returning();
    await quietly(async (tx) => {
      const [was] = await tx.select().from(schema.assignment).where(and(eq(schema.assignment.employmentId, P.A1.employmentId), isNull(schema.assignment.supersededAt)));
      await tx.execute(sql`update assignment set valid_to = ${day(3)} where id = ${was.id}::uuid`);
      await tx.execute(sql`insert into assignment (tenant_id, employment_id, department_id, employment_type, valid_from) values (${b.tenantId}::uuid, ${P.A1.employmentId}::uuid, ${other}::uuid, 'full_time', ${day(3)})`);
    });
    await closedOn(1); expect((await row(U.buA, 'A1'))?.department).toBe('Invented new home');
    await closedOn(4); expect((await row(U.buA, 'A1'))?.department).not.toBe('Invented new home');
  }, 120_000);

  it('someone in Grade H today is on no tab of What you led and in no count, in a past cycle and a running one; History keeps them', async () => {
    await putOut('A1', true);
    const counts = async (ctx: SessionContext) => Number((await withTenant(ctx, (tx) => tx.execute<{ people: number }>(sql`select people from app.onehr_led_open_cycles() where cycle_id = ${cycleId}::uuid`)))[0]?.people ?? 0);
    expect(await counts(N.bu)).toBe(ACME.length);
    const [h] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code: 'JG h', name: 'Invented top grade' }).returning();
    await owner.db.update(schema.employment).set({ gradeId: h.id }).where(eq(schema.employment.id, P.A1.employmentId));
    await owner.db.update(schema.employment).set({ gradeId: null }).where(eq(schema.employment.id, P.A2.employmentId));
    const rest = ACME.filter((n) => n !== 'A1');
    // their result alone opens no CEO tab, as in OneHR
    expect(await led(N.bu)).toEqual({});
    await putOut('A2', true);
    for (const st of ['closed', 'open']) {
      await quietly((tx) => tx.execute(sql`update review_cycle set status = ${st} where id = ${cycleId}::uuid`));
      await quietly((tx) => tx.execute(sql`update performance_review set reviewer_employment_id = (select id from employment where person_id = ${N.lm.personId}::uuid) where id = ${R.A1}::uuid`));
      expect(await led(N.lm), st).toEqual({});
      expect(await led(N.hod), st).toEqual({ dept: ['A2'] });
      expect(await led(N.bu), st).toEqual({ bu: rest });
      expect(await led(N.bg), st).toEqual({ bg: [...rest, ...BETA].sort() });
      expect(await led(U.chief), st).toEqual({ group: ['A2', 'B1'] });
      expect(await counts(N.bu), st).toBe(rest.length);
      expect(await perf.getOnehrLedPerson(N.bu, R.A1), st).toBeNull();
    }
    await quietly((tx) => tx.execute(sql`update review_cycle set status = 'closed' where id = ${cycleId}::uuid`));
    expect(await history(U.buA)).toEqual({ bu: ACME });
  }, 120_000);

  it('one person\'s bands asked for directly follow the tab: shut until a result is out to leaders, then open', async () => {
    const ask = (ctx: SessionContext, n: Name) => withTenant(ctx, async (tx) => (await tx.execute<{ v: { role: string } | null }>(sql`select app.onehr_leader_result(${R[n]}::uuid) as v`))[0]?.v ?? null);
    for (const ctx of [N.bu, N.bg]) expect(await ask(ctx, 'A1')).toBeNull();
    expect((await ask(N.hod, 'A1'))?.role).toBe('hod');
    expect((await ask(N.lm, 'A1'))?.role).toBe('lm');
    await putOut('A1', true);
    expect((await ask(N.bu, 'A1'))?.role).toBe('bu');
    expect((await ask(N.bg, 'A1'))?.role).toBe('bg');
    for (const ctx of [U.buA, U.hodA, lmThen]) expect(await ask(ctx, 'A1')).toBeNull();
  }, 120_000);

  it('one person asked for directly answers exactly as the leader\'s whole list does, for every leader and person', async () => {
    const both = (ctx: SessionContext) => owner.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${ctx.tenantId}, true), set_config('app.user_id', ${ctx.userId}, true)`);
      return [...await tx.execute<{ id: string; one: boolean; list: boolean }>(sql`select o.review_id as id, app.onehr_led_person_open(o.review_id) as one, exists (select 1 from app.onehr_led_open_tabs(o.cycle_id) t where t.review_id = o.review_id) as list from performance_onehr_review o order by 1`)];
    });
    const b2 = await seedBase(); await setModule(b2.tenantId, 'performance', 'active');
    const everyone = [N.bu, N.bg, N.hod, N.lm, lmThen, U.buA, U.buB, U.hodA, U.chief, a, await superCtx(b2)].filter(Boolean);
    const opened = async () => {
      let n = 0;
      for (const ctx of everyone) for (const row of await both(ctx)) { expect(row.one, `${everyone.indexOf(ctx)} ${row.id}`).toBe(row.list); if (row.one) n++; }
      return n;
    };
    const before = await opened();
    await putOut('A1', false);
    expect(await opened()).toBeGreaterThan(before);
    expect(before).toBeGreaterThan(0);
  }, 120_000);

  it('the leader card with no cycle named takes a past cycle only through an open tab', async () => {
    for (const ctx of [N.bu, N.bg]) expect(await status(ctx)).toBeNull();
    await putOut('A1', true);
    for (const ctx of [N.bu, N.bg]) expect(await status(ctx)).toMatchObject({ mode: 'record', cycleId });
  }, 120_000);

  it('another tenant reads nothing of a closed cycle, its day included', async () => {
    await putOut('A1', true); await closedOn(1);
    const b2 = await seedBase(); await setModule(b2.tenantId, 'performance', 'active');
    const a2 = await superCtx(b2), foreign = await login(await hire('Foreign leader', b2.companyId, b2.deptA, a2), b2.tenantId, a2.entitlements);
    for (const ctx of [foreign, a2]) {
      expect(await history(ctx)).toEqual({});
      expect([...await withTenant(ctx, (tx) => tx.execute(sql`select review_id from app.onehr_history_people(${cycleId}::uuid)`))]).toEqual([]);
      expect((await withTenant(ctx, (tx) => tx.execute<{ v: unknown }>(sql`select app.onehr_leader_result(${R.A1}::uuid) as v`)))[0]?.v ?? null).toBeNull();
    }
    const dayFor = (tenant: string) => owner.db.transaction(async (tx) => { await tx.execute(sql`select set_config('app.tenant_id', ${tenant}, true)`); return (await tx.execute<{ d: string | null }>(sql`select app.onehr_closed_day(${R.A1}::uuid)::text as d`))[0].d; });
    expect(await dayFor(b.tenantId)).toBe(await dayText(1));
    expect(await dayFor(b2.tenantId)).toBeNull();
  }, 120_000);

  it('only the reads a page calls are granted to the app role; every one is a definer with a pinned search path', async () => {
    const rows = await owner.client`select p.proname, p.prosecdef, p.proconfig, has_function_privilege('ai_hr_app', p.oid, 'EXECUTE') as app, exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.grantee = 0) as pub
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app' and p.proname in ('onehr_360_result_out', 'onehr_calibrator_on', 'onehr_closed_day', 'onehr_closed_subject_now', 'onehr_history_cycles', 'onehr_history_people', 'onehr_history_tabs', 'onehr_leader_role_as', 'onehr_led_all', 'onehr_led_cycle_counts', 'onehr_led_cycle_rows', 'onehr_led_cycle_rows_of', 'onehr_led_open_cycles', 'onehr_led_open_rows', 'onehr_led_open_tabs', 'onehr_led_person_open', 'onehr_led_shut', 'onehr_led_tabs_of', 'onehr_result_as', 'onehr_result_counted', 'onehr_user_role_held')`;
    expect(rows).toHaveLength(21);
    expect(rows.filter((r) => r.app).map((r) => r.proname).sort()).toEqual(['onehr_history_cycles', 'onehr_history_people', 'onehr_led_open_cycles']);
    expect(rows.every((r) => r.prosecdef && !r.pub && (r.proconfig as string[]).some((c) => c.startsWith('search_path=')))).toBe(true);
  });

  it('the Executive Chairman with no seat of his own sees no past cycle; his rating step counts the running Year-End only, and nobody else has it', async () => {
    await putOut('A1', true); await putOut('B1', true);
    await owner.db.execute(sql`update employment set grade_id = (select grade_id from employment where id = ${P.A1.employmentId}::uuid) where tenant_id = ${b.tenantId}::uuid and grade_id is null`);
    const next = await openCycle('Next Year-End'), nextB1 = await reviewOf(next, P.B1);
    const asked = (reviewId: string, subject: Name) => ({ requestId: randomUUID(), tenantId: b.tenantId, reviewId, subjectEmploymentId: P[subject].employmentId, peerEmploymentId: P.outsider.employmentId, relationship: 'peer' });
    await quietly(async (tx) => {
      await tx.execute(sql`insert into performance_chair_seat (tenant_id, holder_employment_id, valid_from, created_by) values (${b.tenantId}::uuid, ${P.outsider.employmentId}::uuid, ${day(0)}, ${a.userId}::uuid)`);
      await tx.insert(schema.onehrPanel).values([asked(R.A1, 'A1'), asked(R.A2, 'A2'), asked(nextB1, 'B1')] as never);
      await tx.execute(sql`insert into onehr_ye_cycle (tenant_id, id, name, is_active, half) values (${b.tenantId}::uuid, 1, 'Next Year-End', 1, 2)`);
    });
    const steps = (ctx: SessionContext) => withTenant(ctx, async (tx) => (await tx.execute<{ v: unknown }>(sql`select app.onehr_ye_chair_steps() as v`))[0]?.v ?? null);
    // The closed cycle ends later, so its two asks would be the ones counted if a closed cycle could be picked.
    await quietly((tx) => tx.execute(sql`update review_cycle set period_end = period_end + 365 where id = ${cycleId}::uuid`));
    expect(await steps(U.outsider)).toEqual({ cycle: 'Next Year-End', n: 1, done: 0, released_at: null });
    const kind = (value: string) => quietly((tx) => tx.execute(sql`update performance_onehr_cycle set policy = jsonb_set(policy, '{kind}', to_jsonb(${value}::text)) where cycle_id = ${next}::uuid`));
    await kind('mid_year');
    expect(await steps(U.outsider)).toEqual({ cycle: 'Next Year-End', n: 0, done: 0, released_at: null });
    await kind('year_end');
    expect(await led(U.outsider)).toEqual({});
    expect(await history(U.outsider)).toEqual({});
    expect(await perf.getOnehrLedPerson(U.outsider, R.A1)).toBeNull();
    for (const ctx of [N.bg, N.bu, U.bgCeo, U.hodA, a]) expect(await steps(ctx)).toBeNull();
  }, 120_000);

  it('a calibrator\'s Department Review is shut in a past cycle too; the HOD of that time keeps it in History, with bands once they are out', async () => {
    const unitGroup = (calibrator: string, name: string, companyId: string) => quietly((tx) => tx.execute(sql`insert into performance_onehr_bu_group (tenant_id, company_id, name, calibrator_employment_id, created_by, created_at) values (${b.tenantId}::uuid, ${companyId}::uuid, ${name}, ${calibrator}::uuid, ${a.userId}::uuid, now())`));
    expect(await led(N.hod)).toEqual({ dept: ['A1', 'A2'] });
    const open = (ctx: SessionContext) => perf.getOnehrLedPerson(ctx, R.A1);
    await putOut('A1', true);
    expect((await open(N.hod))?.role).toBe('hod');
    for (const [ctx, unit] of [[N.hod, beta], [U.hodA, delta]] as const) {
      const [holder] = await owner.db.select({ id: schema.employment.id }).from(schema.employment).where(eq(schema.employment.personId, ctx.personId!));
      await unitGroup(holder.id, `Group of ${unit}`, unit);
    }
    expect(Object.keys(await led(N.hod))).not.toContain('dept');
    expect((await open(N.hod))?.role ?? null).not.toBe('hod');
    expect(await history(N.hod)).toEqual({});
    expect(await history(U.hodA)).toEqual({ dept: ['A1', 'A2'] });
    expect(JSON.stringify(await row(U.hodA, 'A1'))).toContain('Solid Core');
    expect(JSON.stringify(await row(U.hodA, 'A2'))).not.toContain('Super Star');
  }, 120_000);
});

/** OneHR: a calibrator holds no HOD role, in every cycle type. Grade H is the exception: only a BU CEO or BG CEO seat takes it away there. */
describe('a calibrator holds no HOD role in a running cycle', () => {
  const quietly = (work: (tx: Parameters<Parameters<typeof owner.db.transaction>[0]>[0]) => Promise<unknown>) => owner.db.transaction(async (tx) => { await tx.execute(sql`set local session_replication_role = replica`); await work(tx); });
  const tabs = (ctx: SessionContext) => withTenant(ctx, async (tx) => Object.fromEntries([...await tx.execute<{ review_id: string; tabs: string[] }>(sql`select review_id, tabs from app.onehr_led_people(${cycleId}::uuid)`)].map((r) => [PEOPLE.find((n) => R[n] === r.review_id)!, r.tabs])));
  const roleOf = (ctx: SessionContext, n: Name) => withTenant(ctx, async (tx) => (await tx.execute<{ r: string | null }>(sql`select app.onehr_leader_role(${R[n]}::uuid) as r`))[0].r);
  /** A seat from today, or a calibration group of one unit, held by hodA. */
  const today = sql`(now() at time zone 'Asia/Kuala_Lumpur')::date`;
  const seat = (type: string, company: string | null) => quietly((tx) => tx.execute(sql`insert into performance_leader_seat (tenant_id, seat_type, company_id, calibration_group_id, holder_employment_id, valid_from, source, created_by)
    values (${b.tenantId}::uuid, ${type}, ${company}::uuid, ${company ? null : sql`(select id from performance_calibration_group where tenant_id = ${b.tenantId}::uuid limit 1)`}, ${P.hodA.employmentId}::uuid, ${today}, 'admin', ${a.userId}::uuid)`));
  const unitGroup = () => quietly((tx) => tx.execute(sql`insert into performance_onehr_bu_group (tenant_id, company_id, name, calibrator_employment_id, created_by) values (${b.tenantId}::uuid, ${beta}::uuid, 'North', ${P.hodA.employmentId}::uuid, ${a.userId}::uuid)`));
  const links = async () => Number((await owner.db.execute<{ n: number }>(sql`select count(*) as n from performance_hod_assignment where hod_employment_id = ${P.hodA.employmentId}::uuid and valid_to is null`))[0].n);
  const handBack = () => quietly(async (tx) => {
    await tx.execute(sql`delete from performance_leader_seat where holder_employment_id = ${P.hodA.employmentId}::uuid`);
    await tx.execute(sql`delete from performance_onehr_bu_group where calibrator_employment_id = ${P.hodA.employmentId}::uuid`);
  });
  beforeEach(async () => {
    await owner.db.execute(sql`update employment set final_confirmation_date = hired_on where tenant_id = ${b.tenantId}::uuid`);
    // somebody else holds the group and the two free units, so hodA's seats are the only ones in play
    await quietly((tx) => tx.execute(sql`delete from performance_leader_seat where (seat_type = 'bu_ceo' and company_id in (${gamma}::uuid, ${delta}::uuid)) or seat_type = 'group_chief'`));
  }, 60_000);

  it('each of the four seats takes Department Review away at once and keeps the HOD links; without one it is back', async () => {
    const asHod = { A1: ['dept'], A2: ['dept'] };
    expect(await tabs(U.hodA)).toEqual(asHod);
    expect(await roleOf(U.hodA, 'A1')).toBe('hod');
    const held: [string, () => Promise<unknown>, string | null][] = [
      ['a BU CEO seat', () => seat('bu_ceo', gamma), null], ['a unit calibration group', unitGroup, null],
      ['a BG CEO seat', () => seat('bg_ceo', delta), null], ['a Group Chief group', () => seat('group_chief', null), 'group'],
    ];
    const then = (kind: string) => owner.db.transaction(async (tx) => { await tx.execute(sql`select set_config('app.tenant_id', ${b.tenantId}, true)`); return (await tx.execute<{ ok: boolean }>(sql`select app.onehr_led_then(${R.A1}::uuid, ${kind}, ${P.hodA.employmentId}::uuid) as ok`))[0].ok; });
    expect(await then('hod')).toBe(true);
    const department = () => owner.db.transaction(async (tx) => { await tx.execute(sql`select set_config('app.tenant_id', ${b.tenantId}, true), set_config('app.user_id', ${a.userId}, true)`); return [...await tx.execute<{ hod: string }>(sql`select hod from app.onehr_leader_status_depts(${cycleId}::uuid, array[${P.A1.employmentId}::uuid])`)].map((d) => d.hod); });
    expect(await department()).toEqual([P.hodA.employmentId]);
    for (const [what, take, role] of held) {
      await take();
      expect(await department(), what).toEqual([]);
      expect([await then('hod'), await then('bu_ceo')], what).toEqual([false, true]);
      expect(Object.values(await tabs(U.hodA)).flat(), what).not.toContain('dept');
      expect(await roleOf(U.hodA, 'A1'), what).toBe(role);
      expect((await perf.getOnehrLedPerson(U.hodA, R.A1))?.role ?? null, what).toBe(role);
      expect(await links(), what).toBe(2);
      await handBack();
      expect(await tabs(U.hodA), `${what}, handed back`).toEqual(asHod);
    }
  }, 120_000);

  it('a BG CEO who is also a BU CEO keeps both of those roles and loses Department Review; a line manager with a seat stays the line manager', async () => {
    // the CEO tabs open with one result out to leaders
    await quietly((tx) => tx.execute(sql`insert into performance_assessment_release (tenant_id, review_id, performance_leader_released_at, potential_leader_released_at) values (${b.tenantId}::uuid, ${R.B1}::uuid, now(), now())`));
    await quietly(async (tx) => {
      await tx.execute(sql`update performance_leader_seat set holder_employment_id = ${P.hodA.employmentId}::uuid where seat_type = 'bg_ceo' and company_id = ${holding}::uuid`);
      await tx.execute(sql`update performance_leader_seat set holder_employment_id = ${P.hodA.employmentId}::uuid where seat_type = 'bu_ceo' and company_id = ${beta}::uuid`);
    });
    const seen = await tabs(U.hodA);
    expect(seen.B1).toEqual(['bg', 'bu']);
    expect(seen.A1).toEqual(['bg']);
    expect(Object.values(seen).flat()).not.toContain('dept');
    await handBack();
    await setReportingLine(a, { subordinateEmploymentId: P.A1.employmentId, managerEmploymentId: P.hodA.employmentId, lineType: 'administrative', validFrom: todayInKualaLumpur() });
    await quietly((tx) => tx.execute(sql`update performance_review set reviewer_employment_id = ${P.hodA.employmentId}::uuid where id = ${R.A1}::uuid`));
    await unitGroup();
    expect(await tabs(U.hodA)).toEqual({ A1: ['direct'] });
    expect(await roleOf(U.hodA, 'A1')).toBe('lm');
  }, 120_000);

  it('a Group Chief whose calibration group is retired is an HOD again from that day; the days before keep the calibrator role', async () => {
    await seat('group_chief', null);
    await quietly((tx) => tx.execute(sql`update performance_leader_seat set valid_from = ${today} - 3 where holder_employment_id = ${P.hodA.employmentId}::uuid`));
    expect(Object.values(await tabs(U.hodA)).flat()).not.toContain('dept');
    expect(await roleOf(U.hodA, 'A1')).not.toBe('hod');
    await quietly((tx) => tx.execute(sql`update performance_calibration_group set retired_at = now(), retired_by = ${a.userId}::uuid where tenant_id = ${b.tenantId}::uuid`));
    expect(await tabs(U.hodA)).toEqual({ A1: ['dept'], A2: ['dept'] });
    expect(await roleOf(U.hodA, 'A1')).toBe('hod');
    const on = (ago: number) => owner.db.transaction(async (tx) => { await tx.execute(sql`select set_config('app.tenant_id', ${b.tenantId}, true)`); return (await tx.execute<{ ok: boolean }>(sql`select app.onehr_calibrator_on(${P.hodA.employmentId}::uuid, ${today} - ${ago}::int) as ok`))[0].ok; });
    expect([await on(1), await on(0)]).toEqual([true, false]);
  }, 120_000);

  it('Grade H keeps its own rule: a unit calibrator or a Group Chief is still the HOD there, a CEO is not', async () => {
    await quietly((tx) => tx.execute(sql`insert into onehr_gradeh_person (tenant_id, cycle_id, employment_id, route, added_by, added_reason) values (${b.tenantId}::uuid, ${cycleId}::uuid, ${P.A1.employmentId}::uuid, 'A', ${a.userId}::uuid, 'Invented for the test')`));
    const hods = () => owner.db.transaction(async (tx) => { await tx.execute(sql`select set_config('app.tenant_id', ${b.tenantId}, true), set_config('app.user_id', ${U.hodA.userId}, true)`); const rows = await tx.execute<{ hod_employment_id: string }>(sql`select hod_employment_id from app.onehr_gradeh_hods(${cycleId}::uuid)`); const [role] = await tx.execute<{ r: boolean }>(sql`select app.onehr_gradeh_hod_role() as r`); const lined = await tx.execute<{ h: string | null }>(sql`select hod_user as h from app.onehr_gradeh_lines(${cycleId}::uuid) union all select hod_user from app.onehr_gradeh_hod_lines(${cycleId}::uuid)`); return [rows.map((r) => r.hod_employment_id), role.r, lined.map((l) => l.h).filter(Boolean)]; });
    const still = [[P.hodA.employmentId], true, [U.hodA.userId, U.hodA.userId]], gone = [[], false, []];
    expect(await hods()).toEqual(still);
    for (const [take, want] of [[unitGroup, still], [() => seat('group_chief', null), still], [() => seat('bu_ceo', gamma), gone], [() => seat('bg_ceo', delta), gone]] as const) {
      await take(); expect(await hods()).toEqual(want); await handBack();
    }
  }, 120_000);
});
