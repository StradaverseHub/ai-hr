/**
 * Board ef42c78b — WHO IS COVERED BY WHICH ENTITLEMENT TABLE (core/entitlement-coverage.ts), on the fictional group of 71
 * companies and 1,000 employments, for a group administrator, an administrator granted every company one by one, and the
 * administrator of one company:
 *  A. for every employee and every kind of configuration the answer is `buildTemplateEntitlementResolver`'s own: the table, the
 *     days, how it was reached, the selections that matched in order and why the first won;
 *  B. every active employee is in exactly one of the three counts, a table's service ranges add up to its employees, and the
 *     employees in several tables are the ones the Entitlement tab's own overlap check counts;
 *  C. why: the missing details named are the ones the employee has not got, and only those a selection filters by;
 *  D. the list: every filter alone and together, the search, the pages, an unusable cursor;
 *  E. one company's administrator learns nothing of another company or group, and anybody else is refused.
 * 1472380d: with employees HR took out of a group, out of a list of names, and out of a table from a later day on, too.
 * test/entitlement-coverage-scale-ef42c78b.test.ts holds the statements and the time at 5,000. Every name is invented.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkEntitlementTableOverlap } from '../core/entitlement-selection';
import { buildTemplateEntitlementResolver } from '../core/entitlement-template';
import { withTenant, type SessionContext } from '../db/client';
import { serviceYearsAt } from '../lib/completed-years';
import type { EntitlementCoverageFilter, EntitlementCoverageRow } from '../lib/entitlement-coverage';
import { todayInKualaLumpur } from '../lib/hr-date';
import { entitlementCoverageDetail, entitlementCoveragePage, entitlementCoverageSummary } from '../packs/leave/service';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { buildScaleFixture, type ScaleFixture } from './helpers/ai-centre-scale-fixture';
import {
  COVERAGE_DAY,
  RANGES,
  SHARED_NAME,
  addCoverageDetails,
  leaveTypeWith,
  numberOf,
  recorded,
  type CoverageDetails,
  type CoverageType,
} from './helpers/entitlement-coverage-fixture';

const asOf = COVERAGE_DAY;
const PERSONAS = ['group', 'multi', 'single'] as const;
type Persona = (typeof PERSONAS)[number];

let b: Base;
let elsewhere: Base;
let fixture: ScaleFixture;
let details: CoverageDetails;
const types: Record<string, CoverageType> = {};
/** Employed on the day, by the owner's reading: id, name, employee ID, company, hire date. */
type Person = { id: string; name: string; code: string | null; company_id: string; hired_on: string };
let everyone: Person[];

const ctxOf = (persona: Persona): SessionContext => ({ ...fixture.personas[persona] });
const seenBy = (persona: Persona) => (persona === 'single' ? everyone.filter((e) => e.company_id === fixture.singleCompanyId) : everyone);

async function allRows(ctx: SessionContext, leaveTypeId: string, filter: EntitlementCoverageFilter = {}) {
  const rows: EntitlementCoverageRow[] = [];
  let cursor: string | null = null;
  let pages = 0;
  let total = 0;
  do {
    const page: Awaited<ReturnType<typeof entitlementCoveragePage>> = await entitlementCoveragePage(ctx, { leaveTypeId, asOf, filter, cursor });
    expect(page.rows.length).toBeLessThanOrEqual(50);
    expect(page.totalIsCapped).toBe(false);
    if (pages) expect(page.total, 'every page counts the same').toBe(total);
    total = page.total;
    rows.push(...page.rows);
    cursor = page.nextCursor;
    if (cursor) expect(cursor, 'the cursor is the last employee shown, not a name').toBe(page.rows.at(-1)!.employmentId);
    expect(++pages).toBeLessThan(60);
  } while (cursor);
  expect(rows).toHaveLength(total);
  return rows;
}
const idsOf = (rows: readonly { employmentId: string }[]) => rows.map((r) => r.employmentId).sort();
const refusal = (work: Promise<unknown>) => work.then(() => 'answered', (e: unknown) => (e as { code?: string }).code ?? String(e));

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  elsewhere = await seedBase();
  b = await seedBase();
  fixture = await buildScaleFixture(b, { employments: 1000, events: 200 });
  details = await addCoverageDetails(b, fixture.companyIds);
  const { executive, clerk, finance, stores, positions } = details;
  const everySeventh = fixture.employmentIds.filter((_, i) => i % 7 === 0);
  const later = '2026-03-01T00:00:00Z';

  types.criteria = await leaveTypeWith(b, 'Criteria Leave', [
    { name: 'By grade', rules: [{ name: 'Executives', criteria: { gradeIds: [executive] } }] },
    { name: 'By department', bands: [{ fromYears: 0, toYears: null, days: 10 }], rules: [{ name: 'Finance', criteria: { departmentIds: finance } }] },
    { name: 'By branch', rules: [{ name: 'Head office clerks', criteria: { orgBranch: ['Head Office'], gradeIds: [clerk] } }] },
  ]);
  types.named = await leaveTypeWith(b, 'Named Leave', [
    { name: 'Chosen', rules: [{ name: 'By name', criteria: { companyIds: [...fixture.companyIds] }, named: everySeventh }] },
    { name: 'First companies', rules: [{ name: 'First 40', criteria: { companyIds: fixture.companyIds.slice(0, 40) } }] },
    { name: 'Two axes', rules: [{ name: 'Executives in finance', criteria: { gradeIds: [executive], departmentIds: finance } }] },
  ]);
  types.ties = await leaveTypeWith(b, 'Tied Leave', [
    { name: 'Tie one', rules: [{ name: 'Same one', criteria: { employmentTypes: ['full_time'] } }] },
    { name: 'Tie two', rules: [{ name: 'Same two', criteria: { employmentTypes: ['full_time'] } }] },
    { name: 'Starts later', rules: [{ name: 'Started February', criteria: { employmentTypes: ['part_time'] }, validFrom: '2026-02-01' }] },
    { name: 'Starts first', rules: [{ name: 'Started January', criteria: { employmentTypes: ['part_time', 'contract'] } }] },
    { name: 'Created later', rules: [{ name: 'Created March', criteria: { orgBranch: ['Fictional North'] }, createdAt: later }] },
  ]);
  types.fallback = await leaveTypeWith(b, 'Default Leave', [
    { name: 'By grade', rules: [{ name: 'Executives', criteria: { gradeIds: [executive] } }] },
    { name: 'By branch', rules: [{ name: 'Head office', criteria: { orgBranch: ['Head Office'] } }] },
    { name: 'Everyone else', isDefault: true, bands: [{ fromYears: 0, toYears: 10, days: 8 }, { fromYears: 10, toYears: null, days: 12 }] },
  ]);
  types.fallbackWithRule = await leaveTypeWith(b, 'Default With Selection Leave', [
    { name: 'By grade', rules: [{ name: 'Executives', criteria: { gradeIds: [executive] } }] },
    { name: 'Everyone else', isDefault: true, rules: [{ name: 'Finance or not', criteria: { departmentIds: finance, orgBranch: ['Head Office'] } }] },
  ]);
  types.stoppedDefault = await leaveTypeWith(b, 'Stopped Default Leave', [
    { name: 'By grade', rules: [{ name: 'Executives', criteria: { gradeIds: [executive] } }] },
    { name: 'Everyone else', isDefault: true, validTo: '2026-06-01' },
  ]);
  types.sole = await leaveTypeWith(b, 'Only Table Leave', [{ name: 'The only table', rules: [{ name: 'Ended', criteria: { gradeIds: [executive] }, validTo: asOf }] }]);
  types.soleBesideStopped = await leaveTypeWith(b, 'Stopped Selection Leave', [
    { name: 'Still in force' },
    { name: 'Stopped', validTo: asOf, rules: [{ name: 'Everyone once', criteria: {} }] },
  ]);
  types.scheduled = await leaveTypeWith(b, 'Scheduled Leave', [{ name: 'Next year', validFrom: '2027-01-01', isDefault: true, rules: [{ name: 'All', criteria: {} }] }]);
  types.none = await leaveTypeWith(b, 'No Table Leave', []);
  types.versions = await leaveTypeWith(b, 'Versioned Leave', [
    {
      name: 'Changed today',
      validFrom: asOf,
      earlier: [{ bands: [{ fromYears: 0, toYears: null, days: 5 }], validFrom: '2024-01-01', validTo: asOf }],
      rules: [{ name: 'Starts today', criteria: { departmentIds: stores }, validFrom: asOf }],
    },
    { name: 'Unreadable ranges', bands: [{ fromYears: 3, toYears: null, days: 9 }], rules: [{ name: 'Finance', criteria: { departmentIds: finance } }] },
  ]);
  types.axes = await leaveTypeWith(b, 'Every Filter Leave', [
    { name: 'Women', rules: [{ name: 'Women', criteria: { genders: ['female'] } }] },
    { name: 'Abroad', rules: [{ name: 'Indonesian men', criteria: { genders: ['male'], nationalities: ['Indonesian'] } }] },
    { name: 'Officers', rules: [{ name: 'Officers', criteria: { positionIds: positions } }] },
    { name: 'Middle years', rules: [{ name: 'Five to ten years', criteria: { minYearsOfService: 5, maxYearsOfService: 10 } }] },
    { name: 'Probation', rules: [{ name: 'On probation', criteria: { confirmationStatuses: ['probation'], employmentStatuses: ['probation'] } }] },
    { name: 'Recent', rules: [{ name: 'Hired since 2024', criteria: { hiredFrom: '2024-01-01' } }] },
    { name: 'All of it', rules: [{ name: 'Executives in finance at head office', criteria: { gradeIds: [executive], departmentIds: finance, orgBranch: ['Head Office'] } }] },
  ]);
  // 1472380d: every seventh employee follows another table, and three more groups leave on, before and after the day asked about.
  const groups = [2, 3, 4].map((left) => fixture.employmentIds.filter((_, i) => i % 7 === left));
  types.takenOut = await leaveTypeWith(b, 'Taken Out Leave', [
    {
      name: 'All staff',
      rules: [
        {
          name: 'Everyone',
          criteria: { companyIds: [...fixture.companyIds] },
          takenOut: [{ employmentIds: everySeventh }, { employmentIds: groups[0], from: asOf }, { employmentIds: groups[1], from: '2026-12-02' }],
        },
      ],
    },
    { name: 'By grade', bands: [{ fromYears: 0, toYears: null, days: 10 }], rules: [{ name: 'Executives', criteria: { gradeIds: [executive] }, takenOut: [{ employmentIds: groups[2] }] }] },
    { name: 'Chosen', rules: [{ name: 'By name', criteria: { companyIds: [...fixture.companyIds] }, named: [...everySeventh, ...groups[2]], takenOut: [{ employmentIds: groups[2] }] }] },
  ]);
  types.takenOutBesideDefault = await leaveTypeWith(b, 'Taken Out Beside Default Leave', [
    { name: 'By grade', rules: [{ name: 'Executives', criteria: { gradeIds: [executive] }, takenOut: [{ employmentIds: everySeventh }] }] },
    { name: 'Everyone else', isDefault: true, rules: [{ name: 'Finance', criteria: { departmentIds: finance }, takenOut: [{ employmentIds: groups[0] }] }] },
  ]);
  everyone = [
    ...(await owner.db.execute<Person>(sql`select e.id, p.full_name as name, e.employee_code as code, e.company_id, e.hired_on::text as hired_on
      from employment e join person p on p.id = e.person_id
      where e.tenant_id = ${b.tenantId}::uuid and e.hired_on <= ${asOf}::date and (e.terminated_on is null or e.terminated_on >= ${asOf}::date)
      order by p.full_name, e.id`)),
  ];
}, 600_000);
afterAll(closeAll);

describe('ef42c78b: the coverage answer is the resolver’s, for every employee', () => {
  it('the fixture has every kind of employee the cases need', () => {
    expect(everyone.length).toBeGreaterThan(900);
    expect(seenBy('single').length).toBeGreaterThan(9);
    expect(seenBy('single').length).toBeLessThan(200);
    expect(everyone.some((e) => numberOf(e.code) === 14), 'joins next year').toBe(false);
    expect(everyone.some((e) => numberOf(e.code) === 7), 'left in June').toBe(false);
  });

  const cases = [
    'criteria', 'named', 'ties', 'fallback', 'fallbackWithRule', 'stoppedDefault', 'sole', 'soleBesideStopped', 'scheduled', 'none', 'versions', 'axes', 'takenOut', 'takenOutBesideDefault',
  ] as const;
  const seenVia = new Set<string>();
  const seenWinReasons = new Set<string>();
  it.each(cases)('%s', async (key) => {
    const type = types[key];
    for (const persona of PERSONAS) {
      const ctx = ctxOf(persona);
      const people = seenBy(persona);
      const ids = people.map((e) => e.id);
      const label = `${key}, ${persona}`;
      const resolver = await withTenant(ctx, (tx) => buildTemplateEntitlementResolver(tx, { employmentIds: ids, leaveTypeIds: [type.id], asOf }));
      const rows = await allRows(ctx, type.id);
      expect(rows.map((r) => r.employmentId), `${label}: everyone once, by name`).toEqual(ids);

      const expected = people.map((e) => {
        const winner = resolver.winnerFor(e.id, type.id);
        const years = serviceYearsAt(e.hired_on, asOf);
        return {
          employmentId: e.id,
          table: winner ? { lineageId: winner.templateLineageId, name: winner.templateName } : null,
          years,
          entitledDays: resolver.bandFor(e.id, type.id, years)?.days ?? null,
        };
      });
      expect(rows.map(({ employmentId, table, years, entitledDays }) => ({ employmentId, table, years, entitledDays })), label).toEqual(expected);

      // The counts are the same employees, added up.
      const summary = await entitlementCoverageSummary(ctx, { leaveTypeId: type.id, asOf });
      const count = (status: string) => rows.filter((r) => r.status === status).length;
      expect({ covered: summary.covered, uncovered: summary.uncovered, review: summary.review }, label).toEqual({
        covered: count('covered'),
        uncovered: count('uncovered'),
        review: count('review'),
      });
      expect(summary.covered + summary.uncovered + summary.review, `${label}: everyone is counted once`).toBe(people.length);
      expect(summary.uncovered, `${label}: uncovered is no table`).toBe(rows.filter((r) => !r.table).length);
      expect(summary.tables).toBe(summary.perTable.length);
      for (const t of summary.perTable) {
        const own = rows.filter((r) => r.table?.lineageId === t.lineageId);
        expect(t.employees, label).toBe(own.length);
        const byRange = new Map<number, number>();
        for (const r of own) {
          const from = resolver.bandFor(r.employmentId, type.id, r.years)?.fromYears;
          if (from !== undefined) byRange.set(from, (byRange.get(from) ?? 0) + 1);
        }
        expect(t.bands.filter((x) => x.employees > 0).map((x) => [x.fromYears, x.employees]), `${label}: service ranges`).toEqual([...byRange].sort((x, y) => x[0] - y[0]));
      }

      // The Entitlement tab's overlap check counts the same conflicts.
      const overlap = await checkEntitlementTableOverlap(ctx, { leaveTypeIds: [type.id], asOf });
      expect(rows.filter((r) => r.reason?.kind === 'several_tables').length, `${label}: conflicts`).toBe(overlap.conflictCountByType.get(type.id) ?? 0);
      // 4a310717: the summary itself says how many.
      expect(summary.severalTables, `${label}: conflicts in the summary`).toBe(overlap.conflictCountByType.get(type.id) ?? 0);

      // One employee opened: which selections, in what order, and why the first one won.
      const opened = persona === 'single' ? people : people.filter((_, i) => i % 47 === 0);
      for (const person of opened) {
        const winner = resolver.winnerFor(person.id, type.id);
        const detail = await entitlementCoverageDetail(ctx, { leaveTypeId: type.id, employmentId: person.id, asOf });
        const { hiredOn, band, via, winReason, matches, defaultTable, ...row } = detail!;
        expect(row, `${label}: the row itself`).toEqual(rows.find((r) => r.employmentId === person.id));
        expect(hiredOn).toBe(person.hired_on);
        expect(defaultTable).toBe(summary.defaultTable);
        const names = winner?.ruleName ? [winner.ruleName, ...winner.alsoMatched.map((m) => m.ruleName)] : [];
        expect(matches.map((m) => type.rules.get(m.ruleId)), `${label}: selections in the resolver's order`).toEqual(names);
        expect(winReason, label).toBe(winner?.winReason ?? null);
        expect(via, label).toBe(!winner ? null : winner.viaSoleTemplate ? 'sole' : winner.viaDefaultTemplate ? 'default' : 'rule');
        const range = resolver.bandFor(person.id, type.id, row.years);
        expect(band, label).toEqual(range ? { fromYears: range.fromYears, toYears: range.toYears } : null);
        if (via) seenVia.add(via);
        if (winReason) seenWinReasons.add(winReason);
      }
    }
  }, 300_000);

  it('between them the cases reach a table every way there is, and win for every reason there is', () => {
    expect([...seenVia].sort()).toEqual(['default', 'rule', 'sole']);
    expect([...seenWinReasons].sort()).toEqual(['arbitrary', 'later_created', 'later_start', 'more_specific', 'sole_candidate']);
  });
});

describe('ef42c78b: what each configuration answers', () => {
  const summaryOf = (key: string) => entitlementCoverageSummary(ctxOf('group'), { leaveTypeId: types[key].id, asOf });

  it('says whether the default table is in force, stopped or not chosen, and how many tables are in force', async () => {
    const seen: Record<string, unknown> = {};
    for (const key of ['criteria', 'fallback', 'stoppedDefault', 'scheduled', 'none', 'versions']) {
      const s = await summaryOf(key);
      seen[key] = [s.tables, s.defaultTable];
    }
    expect(seen).toEqual({ criteria: [3, 'none'], fallback: [3, 'in_force'], stoppedDefault: [1, 'stopped'], scheduled: [0, 'stopped'], none: [0, 'none'], versions: [2, 'none'] });
  });

  it('the only table covers everyone; not once a selection names a table of the type, even a stopped one', async () => {
    expect(await summaryOf('sole')).toMatchObject({ covered: everyone.length, uncovered: 0, review: 0 });
    expect(await summaryOf('soleBesideStopped')).toMatchObject({ covered: 0, uncovered: everyone.length, review: 0, tables: 1 });
    expect(await summaryOf('scheduled')).toMatchObject({ covered: 0, uncovered: everyone.length, perTable: [] });
  });

  it('a table shows every one of its ranges, empty ones too, and none when the engine cannot read them', async () => {
    const s = await summaryOf('versions');
    const of = (name: string) => s.perTable.find((t) => t.lineageId === types.versions.tables[name])!;
    expect(of('Changed today').bands.map((x) => x.fromYears)).toEqual(RANGES.map((r) => r.fromYears));
    expect(of('Unreadable ranges').employees).toBeGreaterThan(0);
    expect(of('Unreadable ranges').bands).toEqual([]);
  });

  it('answers for today when no day is given', async () => {
    expect((await entitlementCoverageSummary(ctxOf('single'), { leaveTypeId: types.sole.id })).asOf).toBe(todayInKualaLumpur());
  });

  it('says when the leave type has its own rule on who is eligible, and which employees it leaves out', async () => {
    const women = await leaveTypeWith(b, 'Women Leave', [{ name: 'For women' }], { eligibility: { gender: ['female'] }, probationEligibility: 'confirmed_only' });
    const summary = await entitlementCoverageSummary(ctxOf('group'), { leaveTypeId: women.id, asOf });
    expect(summary).toMatchObject({ hasOwnEligibility: true, covered: everyone.length });
    expect((await summaryOf('sole')).hasOwnEligibility).toBe(false);
    const rows = (await allRows(ctxOf('group'), women.id)).filter((r) => numberOf(r.employeeCode) !== null);
    // Every sixth employee is confirmed in March 2027 only.
    const expected = rows.map((r) => recorded.gender(numberOf(r.employeeCode)!) === 'female' && numberOf(r.employeeCode)! % 6 !== 0);
    expect(rows.map((r) => r.eligibleForLeaveType)).toEqual(expected);
    expect(new Set(expected)).toEqual(new Set([true, false]));
    const open = await allRows(ctxOf('single'), types.sole.id);
    expect(open.every((r) => r.eligibleForLeaveType)).toBe(true);
  }, 120_000);
});

describe('ef42c78b: why', () => {
  /** The fields of `asked` employee `n` has nothing recorded for. */
  const empty = (n: number | null, asked: readonly string[]) =>
    asked.filter((field) => {
      if (n === null) return true;
      if (field === 'gradeIds') return !recorded.grade(n);
      if (field === 'departmentIds') return !recorded.placed(n);
      return !recorded.branch(n);
    });

  it('an uncovered employee: the missing details the selections ask for, or that nothing matches', async () => {
    const rows = (await allRows(ctxOf('group'), types.criteria.id)).filter((r) => r.status === 'uncovered');
    const kinds = { missing_details: 0, no_matching_criteria: 0 };
    for (const r of rows) {
      const fields = empty(numberOf(r.employeeCode), ['gradeIds', 'departmentIds', 'orgBranch']);
      const reason = r.reason!;
      expect(reason.kind, r.employeeCode ?? '').toBe(fields.length ? 'missing_details' : 'no_matching_criteria');
      if (reason.kind === 'missing_details') expect([...reason.fields].sort()).toEqual([...fields].sort());
      kinds[reason.kind as keyof typeof kinds]++;
    }
    expect(kinds.missing_details).toBeGreaterThan(0);
    expect(kinds.no_matching_criteria).toBeGreaterThan(0);
  });

  it('1472380d: an employee HR took out, whom no other table selects, has no table and is told so, whatever their details say', async () => {
    const type = await leaveTypeWith(b, 'Taken Out Of One Leave', [
      { name: 'By grade', rules: [{ name: 'Executives', criteria: { gradeIds: [details.executive] }, takenOut: [{ employmentIds: fixture.employmentIds.filter((_, i) => i % 7 === 0) }] }] },
      { name: 'Other' },
    ]);
    const rows = (await allRows(ctxOf('group'), type.id)).filter((r) => r.reason?.kind === 'taken_out');
    expect(rows.length).toBeGreaterThan(50);
    for (const r of rows) expect(r).toMatchObject({ status: 'uncovered', table: null });
    expect(new Set(rows.map((r) => recorded.grade(numberOf(r.employeeCode)!)))).toEqual(new Set(['Fictional Executive', 'Fictional Clerk', null]));
  });

  it('a default table reached with details missing needs review; with everything recorded it is covered', async () => {
    const rows = (await allRows(ctxOf('group'), types.fallback.id)).filter((r) => r.table?.name === 'Everyone else');
    const statuses = new Set<string>();
    for (const r of rows) {
      const fields = empty(numberOf(r.employeeCode), ['gradeIds', 'orgBranch']);
      statuses.add(r.status);
      expect(r.status, r.employeeCode ?? '').toBe(fields.length ? 'review' : 'covered');
      if (r.reason?.kind === 'default_with_missing_details') expect([...r.reason.fields].sort()).toEqual([...fields].sort());
      else expect(r.reason).toBeNull();
    }
    expect([...statuses].sort()).toEqual(['covered', 'review']);
  });

  it('the default table’s own selection asks for nothing: its department and branch are never missing details', async () => {
    const rows = await allRows(ctxOf('group'), types.fallbackWithRule.id);
    const fields = rows.flatMap((r) => (r.reason && 'fields' in r.reason ? r.reason.fields : []));
    expect(new Set(fields)).toEqual(new Set(['gradeIds']));
    expect(rows.some((r) => r.reason?.kind === 'several_tables'), 'and it is never a second table').toBe(false);
  });

  it('several tables: the number of tables, and the one received is still named', async () => {
    const rows = (await allRows(ctxOf('group'), types.criteria.id)).filter((r) => r.reason?.kind === 'several_tables');
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const n = numberOf(r.employeeCode)!;
      const tables = [recorded.grade(n) === 'Fictional Executive', recorded.department(n) === 'finance', recorded.grade(n) === 'Fictional Clerk' && recorded.branch(n) === 'Head Office'];
      expect(r.reason).toEqual({ kind: 'several_tables', tables: tables.filter(Boolean).length });
      expect(r.status).toBe('review');
      expect(r.table).not.toBeNull();
    }
  });
});

describe('ef42c78b: the list', () => {
  let full: EntitlementCoverageRow[];
  let leaveTypeId: string;
  const n = (r: EntitlementCoverageRow) => numberOf(r.employeeCode) ?? -1;
  beforeAll(async () => {
    leaveTypeId = types.fallback.id;
    full = await allRows(ctxOf('group'), leaveTypeId);
  }, 120_000);

  it('shows what is recorded, and nothing where nothing is', () => {
    const own = full.filter((r) => n(r) >= 0);
    expect(own.map((r) => r.gradeName)).toEqual(own.map((r) => recorded.grade(n(r))));
    expect(own.map((r) => r.employmentType)).toEqual(own.map((r) => recorded.employmentType(n(r))));
    expect(own.every((r) => r.companyName.length > 0)).toBe(true);
    expect(own.some((r) => r.gradeName === null) && own.some((r) => r.employmentType === null)).toBe(true);
  });

  it('each filter alone finds exactly its employees', async () => {
    const twoCompanies = fixture.companyIds.slice(1, 3);
    const inTwo = new Set(everyone.filter((e) => twoCompanies.includes(e.company_id)).map((e) => e.id));
    const grade = types.fallback.tables['By grade'];
    const checks: [string, EntitlementCoverageFilter, (r: EntitlementCoverageRow) => boolean][] = [
      ['company', { companyIds: twoCompanies }, (r) => inTwo.has(r.employmentId)],
      ['grade', { gradeIds: [details.clerk] }, (r) => r.gradeName === 'Fictional Clerk'],
      ['employment type', { employmentTypes: ['contract', 'intern'] }, (r) => r.employmentType === 'contract'],
      ['table', { tableLineageIds: [grade] }, (r) => r.table?.lineageId === grade],
      ['covered', { statuses: ['covered'] }, (r) => r.status === 'covered'],
      ['review', { statuses: ['review'] }, (r) => r.status === 'review'],
      ['two statuses', { statuses: ['uncovered', 'review'] }, (r) => r.status !== 'covered'],
      ['part of a name', { q: '  tan ' }, (r) => /tan/i.test(r.employeeName)],
      ['part of an ID', { q: 'FX-012' }, (r) => (r.employeeCode ?? '').startsWith('FX-012')],
      ['an ID without its dash', { q: 'fx0345' }, (r) => r.employeeCode === 'FX-0345'],
      ['together', { companyIds: twoCompanies, gradeIds: [details.executive], employmentTypes: ['full_time'], statuses: ['covered'], tableLineageIds: [grade], q: 'Fictional' },
        (r) => inTwo.has(r.employmentId) && r.gradeName === 'Fictional Executive' && r.employmentType === 'full_time' && r.status === 'covered' && r.table?.lineageId === grade],
    ];
    for (const [label, filter, belongs] of checks) {
      const expected = full.filter(belongs);
      expect(expected.length, `${label}: there are some`).toBeGreaterThan(0);
      expect(await allRows(ctxOf('group'), leaveTypeId, filter), label).toEqual(expected);
    }
  }, 180_000);

  it('a filter left empty filters nothing, and a wildcard is an ordinary character', async () => {
    const first = await entitlementCoveragePage(ctxOf('group'), { leaveTypeId, asOf, filter: {} });
    expect(await entitlementCoveragePage(ctxOf('group'), { leaveTypeId, asOf, filter: { q: ' ', companyIds: [], gradeIds: [], employmentTypes: [], tableLineageIds: [], statuses: [] } })).toEqual(first);
    for (const q of ['%', '_', "x' or 1=1"]) expect(await entitlementCoveragePage(ctxOf('group'), { leaveTypeId, asOf, filter: { q } })).toEqual({ rows: [], total: 0, totalIsCapped: false, nextCursor: null });
  });

  it('employees who share a name are each listed once, across a page boundary too', async () => {
    const same = full.filter((r) => r.employeeName === SHARED_NAME);
    expect(same.length).toBeGreaterThan(5);
    const at = full.findIndex((r) => r.employeeName === SHARED_NAME) + 2;
    const page = await entitlementCoveragePage(ctxOf('group'), { leaveTypeId, asOf, filter: {}, cursor: full[at].employmentId });
    expect(page.rows).toEqual(full.slice(at + 1, at + 51));
    expect(page.total).toBe(full.length);
  });

  it('the last page has no next one, and exactly one page of matches is one page', async () => {
    const last = await entitlementCoveragePage(ctxOf('group'), { leaveTypeId, asOf, filter: {}, cursor: full[full.length - 3].employmentId });
    expect(last.rows).toEqual(full.slice(-2));
    expect(last.nextCursor).toBeNull();
    const beyond = await entitlementCoveragePage(ctxOf('group'), { leaveTypeId, asOf, filter: {}, cursor: full.at(-1)!.employmentId });
    expect(beyond).toMatchObject({ rows: [], total: full.length, nextCursor: null });
  });

  it('a cursor that is nobody opens the first page', async () => {
    const first = await entitlementCoveragePage(ctxOf('group'), { leaveTypeId, asOf, filter: {} });
    expect(first.rows).toHaveLength(50);
    for (const cursor of [null, '', 'not-an-id', "x' or 1=1", randomUUID()])
      expect(await entitlementCoveragePage(ctxOf('group'), { leaveTypeId, asOf, filter: {}, cursor })).toEqual(first);
  });
});

describe('ef42c78b: who may ask, and about whom', () => {
  it('one company’s administrator sees that company only, whatever ids they send', async () => {
    const ctx = ctxOf('single');
    const leaveTypeId = types.named.id;
    const own = seenBy('single');
    const outside = everyone.find((e) => e.company_id === fixture.companyIds[0])!;
    const rows = await allRows(ctx, leaveTypeId);
    expect(idsOf(rows)).toEqual(own.map((e) => e.id).sort());
    expect(new Set(rows.map((r) => r.companyName)).size, 'one company').toBe(1);
    const summary = await entitlementCoverageSummary(ctx, { leaveTypeId, asOf });
    expect(summary.covered + summary.uncovered + summary.review).toBe(own.length);

    const first = await entitlementCoveragePage(ctx, { leaveTypeId, asOf, filter: {} });
    expect(await entitlementCoveragePage(ctx, { leaveTypeId, asOf, filter: {}, cursor: outside.id }), 'another company’s employee as the cursor').toEqual(first);
    const nobody = { rows: [], total: 0, totalIsCapped: false, nextCursor: null };
    expect(await entitlementCoveragePage(ctx, { leaveTypeId, asOf, filter: { companyIds: [outside.company_id] } })).toEqual(nobody);
    expect(await entitlementCoveragePage(ctx, { leaveTypeId, asOf, filter: { q: outside.code! } })).toEqual(nobody);
    expect(await entitlementCoverageDetail(ctx, { leaveTypeId, employmentId: outside.id, asOf })).toBeNull();
    expect(await entitlementCoverageDetail(ctxOf('group'), { leaveTypeId, employmentId: outside.id, asOf }), 'the same employee, for the group').not.toBeNull();
  });

  it('another group’s leave type and employees are not found', async () => {
    expect(await refusal(entitlementCoverageSummary(ctxOf('group'), { leaveTypeId: elsewhere.annualLeaveTypeId, asOf }))).toBe('invalid');
    const own = await entitlementCoverageSummary(adminCtx(elsewhere), { leaveTypeId: elsewhere.annualLeaveTypeId, asOf });
    expect(own.covered + own.uncovered + own.review, 'that group has nobody employed').toBe(0);
    expect(await entitlementCoverageDetail(adminCtx(elsewhere), { leaveTypeId: elsewhere.annualLeaveTypeId, employmentId: everyone[0].id, asOf })).toBeNull();
  });

  it('nobody but an HR administrator is answered', async () => {
    for (const role of ['employee', 'manager'] as const) {
      const ctx: SessionContext = { ...ctxOf('group'), roles: [role], grants: [{ role, companyId: null }] };
      const p = { leaveTypeId: types.sole.id, asOf };
      expect(await refusal(entitlementCoverageSummary(ctx, p)), role).toBe('out_of_scope');
      expect(await refusal(entitlementCoveragePage(ctx, { ...p, filter: {} })), role).toBe('out_of_scope');
      expect(await refusal(entitlementCoverageDetail(ctx, { ...p, employmentId: everyone[0].id })), role).toBe('out_of_scope');
    }
  });

  it('somebody who has left, or joins later, has no answer on the day', async () => {
    for (const code of ['FX-0007', 'FX-0014']) {
      const [{ id }] = await owner.db.execute<{ id: string }>(sql`select id from employment where tenant_id = ${b.tenantId}::uuid and employee_code = ${code}`);
      expect(await entitlementCoverageDetail(ctxOf('group'), { leaveTypeId: types.sole.id, employmentId: id, asOf }), code).toBeNull();
    }
  });

  it('refuses what is not a question it answers', async () => {
    const ctx = ctxOf('group');
    const leaveTypeId = types.sole.id;
    const asked: Record<string, () => Promise<unknown>> = {
      'a leave type that is not an id': () => entitlementCoverageSummary(ctx, { leaveTypeId: 'annual', asOf }),
      'a leave type nobody has': () => entitlementCoverageSummary(ctx, { leaveTypeId: randomUUID(), asOf }),
      'a day that does not exist': () => entitlementCoverageSummary(ctx, { leaveTypeId, asOf: '2026-02-30' }),
      'a status that does not exist': () => entitlementCoveragePage(ctx, { leaveTypeId, asOf, filter: { statuses: ['everyone' as never] } }),
      'an employment type that does not exist': () => entitlementCoveragePage(ctx, { leaveTypeId, asOf, filter: { employmentTypes: ['robot'] } }),
      'a company that is not an id': () => entitlementCoveragePage(ctx, { leaveTypeId, asOf, filter: { companyIds: ["x' or 1=1"] } }),
      'more ids than a filter takes': () => entitlementCoveragePage(ctx, { leaveTypeId, asOf, filter: { gradeIds: Array.from({ length: 501 }, () => randomUUID()) } }),
      'an employee that is not an id': () => entitlementCoverageDetail(ctx, { leaveTypeId, asOf, employmentId: 'FX-0001' }),
    };
    for (const [label, ask] of Object.entries(asked)) expect(await refusal(ask()), label).toBe('invalid');
  });
});
