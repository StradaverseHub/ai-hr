/**
 * Board 66b9acc6, stage 2 — the plain-SQL switch rehearsal (scripts/rehearse-holiday-group-year-ticks.sql) prints exactly
 * what the TypeScript rehearsal (core/holiday-group-year-rehearsal.ts, which runs the resolver itself) prints, on
 * fixtures with and without differences.
 *
 * The release coordinator runs the SQL file over read-only psql as the migration owner, with no application session,
 * across every tenant, BEFORE migration 10320. So the test runs the file's body the same way: on the owner connection,
 * inside a REPEATABLE READ / READ ONLY transaction, with no tenant setting, and compares each tenant's block line for
 * line with formatHolidayGroupYearRehearsal over rehearseHolidayGroupYearTicksTx for that tenant.
 *
 *  Tenant A: every group shape of the pre-Stage-2 rule (Standard with states and a hand tick, Extended, Custom with a
 *            tick and an extra day, parent and linked child with extra days, two states, nothing set), an employee with
 *            no group, one with a work state, one moved to another company mid-year, one with dated calendar periods,
 *            one hired mid-year. Zero difference first; then a company-wide calendar is added for 2026, which makes the
 *            known residual (the Standard group's hand-ticked Johor day) a difference in both rehearsals.
 *  Tenant B: other years, one state group. Zero difference.
 *  Tenant C: no holidays at all ("loaded years: none").
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../db/client';
import * as schema from '../db/schema';
import { createHolidayGroup } from '../core/admin';
import { hireEmployee, setEmploymentHolidayCalendar, transferEmploymentCompanyTx } from '../core/org';
import { HOLIDAY_GROUP_YEAR_TICKS_SELECT } from '../core/holiday-group-year-ticks';
import { formatHolidayGroupYearRehearsal, rehearseHolidayGroupYearTicksTx } from '../core/holiday-group-year-rehearsal';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const FILE = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'rehearse-holiday-group-year-ticks.sql'), 'utf8');
const START = '-- REHEARSAL BODY START';
const END = '-- REHEARSAL BODY END';
const BODY = FILE.slice(FILE.indexOf(START) + START.length, FILE.indexOf(END)).trim();

/** The SQL file's body, run as the coordinator runs it: owner role, no session settings, read-only snapshot. */
const sqlLines = async (): Promise<string[]> =>
  owner.client.begin('isolation level repeatable read read only', async (sql) =>
    (await sql.unsafe<{ line: string }[]>(BODY)).map((r) => r.line),
  ) as Promise<string[]>;

/** The TypeScript rehearsal's lines for one tenant. */
const tsLines = async (b: Base) => {
  const r = await withTenant(adminCtx(b), (tx) => rehearseHolidayGroupYearTicksTx(tx, b.tenantId), { readOnlySnapshot: true });
  return { r, lines: formatHolidayGroupYearRehearsal(b.tenantId, r) };
};

/** One tenant's block of the SQL output: from its "tenant <id>" line to its "  RESULT:" line. */
const blockOf = (lines: string[], tenantId: string) => {
  const from = lines.indexOf(`tenant ${tenantId}`);
  expect(from, `tenant ${tenantId} block`).toBeGreaterThanOrEqual(0);
  const to = lines.findIndex((l, i) => i > from && l.startsWith('  RESULT: '));
  expect(to).toBeGreaterThan(from);
  return lines.slice(from, to + 1);
};

const hireIn = async (b: Base, hiredOn = '2024-01-01') =>
  (await hireEmployee(adminCtx(b), {
    person: { fullName: 'Fictional Rehearsal Person', primaryEmail: `rh_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn,
  })).employmentId;

let A: Base;
let B: Base;
let C: Base;
let stdEmployment: string;
const JH = '2026-07-24';

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  A = await seedBase();
  B = await seedBase();
  C = await seedBase();
  const ctx = adminCtx(A);
  await owner.db.update(schema.company).set({ defaultWorkState: null }).where(eq(schema.company.id, A.companyId));
  const gazette = await owner.db
    .insert(schema.holiday)
    .values([
      { tenantId: A.tenantId, country: 'MY', state: null, holidayDate: '2026-07-21', name: 'Fictional National Day' },
      { tenantId: A.tenantId, country: 'MY', state: 'Sarawak', holidayDate: '2026-07-22', name: 'Fictional Sarawak Day' },
      { tenantId: A.tenantId, country: 'MY', state: 'Sabah', holidayDate: '2026-07-23', name: 'Fictional Sabah Day' },
      { tenantId: A.tenantId, country: 'MY', state: 'Johor', holidayDate: JH, name: 'Fictional Johor Day' },
      { tenantId: A.tenantId, country: 'MY', state: null, holidayDate: '2027-01-01', name: 'Fictional New Year' },
    ])
    .returning({ id: schema.holiday.id, d: schema.holiday.holidayDate });
  const idOn = (d: string) => gazette.find((r) => r.d === d)!.id;
  const G = {
    std: (await createHolidayGroup(ctx, { name: 'Fictional Standard Sarawak', states: ['Sarawak'], archetype: 'standard', holidayIds: [idOn(JH)] })).id,
    ext: (await createHolidayGroup(ctx, { name: 'Fictional Extended Sabah', states: ['Sabah'], archetype: 'extended' })).id,
    cus: (await createHolidayGroup(ctx, { name: 'Fictional Custom', states: [], archetype: 'custom', holidayIds: [idOn('2026-07-21')] })).id,
    par: (await createHolidayGroup(ctx, { name: 'Fictional Parent Sarawak', states: ['Sarawak'], archetype: 'standard' })).id,
    two: (await createHolidayGroup(ctx, { name: 'Fictional Sabah and Johor', states: ['Sabah', 'Johor'] })).id,
    empty: (await createHolidayGroup(ctx, { name: 'Fictional New Screen Group' })).id,
  } as Record<string, string>;
  G.chd = (await createHolidayGroup(ctx, { name: 'Fictional Linked Child', states: ['Johor'], archetype: 'standard', parentGroupId: G.par })).id;
  await owner.db.insert(schema.holiday).values([
    { tenantId: A.tenantId, country: 'MY', holidayGroupId: G.cus, holidayDate: '2026-07-27', name: 'Fictional Custom Family Day', holidayType: 'company' },
    { tenantId: A.tenantId, country: 'MY', holidayGroupId: G.par, holidayDate: '2026-07-28', name: 'Fictional Parent Family Day', holidayType: 'company' },
    { tenantId: A.tenantId, country: 'MY', holidayGroupId: G.chd, holidayDate: '2026-07-29', name: 'Fictional Child Family Day', holidayType: 'company' },
  ]);

  await hireIn(A); // no group, no state
  const ws = await hireIn(A);
  await owner.db.update(schema.employment).set({ workState: 'Sarawak' }).where(eq(schema.employment.id, ws));
  for (const k of ['std', 'ext', 'cus', 'par', 'chd', 'two', 'empty']) {
    const e = await hireIn(A);
    await setEmploymentHolidayCalendar(ctx, { employmentId: e, selection: { kind: 'group', groupId: G[k] } });
    if (k === 'std') stdEmployment = e;
  }
  // Moved mid-year to a company whose default state is Sabah (dated company history).
  const moved = await hireIn(A);
  const [destination] = await owner.db
    .insert(schema.company)
    .values({ tenantId: A.tenantId, legalName: 'Fictional Sabah Destination', country: 'MY', defaultWorkState: 'Sabah' })
    .returning();
  const [department] = await owner.db
    .insert(schema.department)
    .values({ tenantId: A.tenantId, companyId: destination.id, name: 'Fictional Destination Department' })
    .returning();
  await withTenant(ctx, (tx) =>
    transferEmploymentCompanyTx(tx, ctx, {
      employmentId: moved,
      newCompanyId: destination.id,
      effectiveDate: '2026-07-23',
      placement: { departmentId: department.id },
      movement: { type: 'entityTransfer', groupId: randomUUID() },
    }),
  );
  // Dated calendar periods: Johor by state until 25 July 2026, then the parent group.
  const dated = await hireIn(A);
  await owner.db.insert(schema.employmentHolidayCalendar).values([
    { tenantId: A.tenantId, employmentId: dated, validFrom: '2026-01-01', validTo: '2026-07-25', kind: 'state', workState: 'Johor', recordedBy: A.adminUserId },
    { tenantId: A.tenantId, employmentId: dated, validFrom: '2026-07-25', kind: 'group', holidayGroupId: G.par, recordedBy: A.adminUserId },
  ]);
  await hireIn(A, '2026-07-23'); // tenure starts mid-window

  // Tenant B: other years, one state group.
  const ctxB = adminCtx(B);
  await owner.db.insert(schema.holiday).values([
    { tenantId: B.tenantId, country: 'MY', state: null, holidayDate: '2025-08-31', name: 'Fictional B National' },
    { tenantId: B.tenantId, country: 'MY', state: 'Johor', holidayDate: '2025-03-23', name: 'Fictional B Johor' },
  ]);
  const gB = (await createHolidayGroup(ctxB, { name: 'Fictional B Johor Group', states: ['Johor'], archetype: 'standard' })).id;
  const eB = await hireIn(B);
  await setEmploymentHolidayCalendar(ctxB, { employmentId: eB, selection: { kind: 'group', groupId: gB } });
  await hireIn(B);
  await hireIn(C); // Tenant C: no holidays
}, 240_000);
afterAll(closeAll);

describe('66b9acc6 stage 2 — the plain-SQL rehearsal file', () => {
  it('is one read-only transaction around one SELECT that holds 10320\'s SELECT verbatim, and writes nothing', () => {
    expect(FILE).toMatch(/^begin transaction isolation level repeatable read read only;$/m);
    expect(FILE.trimEnd().endsWith('rollback;')).toBe(true);
    expect(BODY.length).toBeGreaterThan(1000);
    expect(BODY).toContain(HOLIDAY_GROUP_YEAR_TICKS_SELECT);
    // Comments and string literals (the printed lines) out: what is left is the SQL that runs.
    const code = FILE.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");
    for (const forbidden of [/\binsert\b/i, /\bupdate\b/i, /\bdelete\b/i, /\btruncate\b/i, /\bcreate\b/i, /\bdrop\b/i, /\balter\b/i,
      /\bgrant\b/i, /\bset_config\b/i, /\bset\s+(local\s+)?[a-z_.]+\s*(=|to)\b/i, /\bcopy\b/i, /\bcall\b/i, /\btemp(orary)?\b/i])
      expect(code, String(forbidden)).not.toMatch(forbidden);
    // Exactly three statements: begin, the SELECT, rollback.
    expect(code.split(';').map((s) => s.trim()).filter(Boolean)).toHaveLength(3);
  });
});

describe('66b9acc6 stage 2 — SQL and TypeScript rehearsals agree', () => {
  it('zero difference: every tenant block is the TypeScript rehearsal line for line; final line ZERO DIFFERENCE', async () => {
    const lines = await sqlLines();
    for (const b of [A, B, C]) {
      const ts = await tsLines(b);
      expect(blockOf(lines, b.tenantId)).toEqual(ts.lines);
      expect(ts.r.employmentYearsDiffering).toBe(0);
    }
    const a = await tsLines(A);
    expect(a.r.loadedYears).toEqual([2026, 2027]);
    expect(a.r.employments).toBe(12);
    expect(a.r.ticksToInsert).toBeGreaterThan(0);
    expect((await tsLines(C)).lines[1]).toBe('  loaded years: none');
    expect(lines.some((l) => l.startsWith('difference: '))).toBe(false);
    expect(lines.at(-1)).toBe('RESULT: ZERO DIFFERENCE');
  });

  it('differences (the known residual under a company-wide calendar): same counts, samples, DIFFERENCES FOUND', async () => {
    const [co] = await owner.db
      .insert(schema.holiday)
      .values({ tenantId: A.tenantId, country: 'MY', companyId: A.companyId, holidayDate: '2026-07-30', name: 'Fictional Company Day', holidayType: 'company' })
      .returning({ id: schema.holiday.id });
    try {
      const lines = await sqlLines();
      const a = await tsLines(A);
      expect(a.r.employmentYearsDiffering).toBeGreaterThan(0);
      expect(a.r.holidaysMissingAfter).toBeGreaterThan(0);
      expect(blockOf(lines, A.tenantId)).toEqual(a.lines);
      for (const b of [B, C]) expect(blockOf(lines, b.tenantId)).toEqual((await tsLines(b)).lines);
      // The residual itself is among the samples: the Standard group's hand-ticked Johor day, in before, out after.
      const samples = lines.filter((l) => l.startsWith('difference: '));
      expect(samples.length).toBeGreaterThan(0);
      expect(samples.length).toBeLessThanOrEqual(20);
      expect(samples).toContainEqual(expect.stringMatching(
        new RegExp(`^difference: tenant ${A.tenantId} employment ${stdEmployment} year 2026 date ${JH} holiday [0-9a-f-]{36} before in after out$`)));
      expect(lines.at(-2)).toMatch(/^all tenants: employment-years compared \d+, differing [1-9]\d*$/);
      expect(lines.at(-1)).toBe('RESULT: DIFFERENCES FOUND');
    } finally {
      await owner.db.delete(schema.holiday).where(eq(schema.holiday.id, co.id));
    }
  });
});
