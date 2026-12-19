/**
 * Board a4c7243d, STAGE 1 — EMPLOYEES PER TIER, read set-based in the overlap check's ONE statement.
 *
 * Against the migrated test database with fictional employees hired on known dates: the named table's employees and
 * the default table's ("anyone not in another table") are split by completed years of service on the day, and bucketed
 * into the table's tiers exactly as the engine matches (exactly 2, 5 and 10 years fall in the higher tier). The
 * expected figures are computed independently from `employment.hired_on` with the engine's own counter. The check
 * still issues one overlap statement, with no per-tier or per-employee query. Every name is invented.
 */
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hireEmployee } from '../core/org';
import { createEntitlementTemplate, setLeaveTypeDefaultTemplate } from '../core/entitlement-template';
import { checkEntitlementTableOverlap, saveEntitlementTableSelection } from '../core/entitlement-selection';
import { resolveOrgCriteriaTargets } from '../core/org-criteria';
import { serviceYearsAt } from '../lib/completed-years';
import { todayInKualaLumpur } from '../lib/hr-date';
import { withTenant } from '../db/client';
import * as schema from '../db/schema';
import { tierCountsFromYears } from '../app/admin/leave/entitlements/templates/entitlement-tier-display';
import { observeStatements } from './helpers/statement-observer';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const TODAY = todayInKualaLumpur();
const TIERS = [
  { fromYears: 0, toYears: 2, days: 14 },
  { fromYears: 2, toYears: 5, days: 16 },
  { fromYears: 5, toYears: 10, days: 18 },
  { fromYears: 10, toYears: null, days: 20 },
];
let b: Base;
const tag = () => randomUUID().slice(0, 8);
const ctx = () => adminCtx(b);

/** The same calendar day `n` years before `iso` (29 Feb → 28 Feb), so "exactly n years" is exact on any run date. */
function yearsBefore(iso: string, n: number, dayOffset = 0): string {
  const [y, m, d] = iso.split('-').map(Number);
  const day = m === 2 && d === 29 ? 28 : d;
  const dt = new Date(Date.UTC(y - n, m - 1, day + dayOffset));
  return dt.toISOString().slice(0, 10);
}

async function hire(hiredOn: string) {
  const out = await hireEmployee(ctx(), {
    person: { fullName: `Fictional Tier ${tag()}`, primaryEmail: `${tag()}@example.test` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn,
    gradeId: null,
    grantLeaveTypes: [],
  });
  return out.employmentId;
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
}, 120_000);
afterAll(closeAll);

describe('a4c7243d · employees per tier', () => {
  it('splits a named table and the default table by completed service years, in the one overlap statement', async () => {
    const [type] = await owner.db
      .insert(schema.leaveType)
      .values({ tenantId: b.tenantId, code: `T${tag().toUpperCase()}`, name: `Tiers ${tag()}`, paid: true, counting: 'calendar_days' })
      .returning({ id: schema.leaveType.id });
    const named = await createEntitlementTemplate(ctx(), { leaveTypeId: type.id, name: 'Named tiers', serviceBands: TIERS, validFrom: '2020-01-01' });
    const fallback = await createEntitlementTemplate(ctx(), { leaveTypeId: type.id, name: 'Everyone else', serviceBands: TIERS, validFrom: '2020-01-01' });
    await setLeaveTypeDefaultTemplate(ctx(), { leaveTypeId: type.id, templateLineageId: fallback.lineageId });

    // Exactly 2, 5 and 10 years on the day, one day short of 2, and a recent joiner.
    const namedIds = [
      await hire(yearsBefore(TODAY, 0, -30)),
      await hire(yearsBefore(TODAY, 2, 1)),
      await hire(yearsBefore(TODAY, 2)),
      await hire(yearsBefore(TODAY, 5)),
      await hire(yearsBefore(TODAY, 10)),
    ];
    // Two more who stay in no named table, so they fall to the default table.
    await hire(yearsBefore(TODAY, 3));
    await hire(yearsBefore(TODAY, 12));
    await saveEntitlementTableSelection(ctx(), {
      templateLineageId: named.lineageId,
      selection: { mode: 'named', ops: [{ kind: 'add', employmentIds: namedIds }] },
      today: TODAY,
    });

    const observed = await observeStatements(() => checkEntitlementTableOverlap(ctx(), { leaveTypeIds: [type.id], asOf: TODAY }));
    const report = observed.result;
    expect(
      observed.statements.filter((s) => /sel\(employment_id, lineage_id, leave_type_id\) as \(/i.test(s.sql)),
      'one overlap statement, nothing per tier or per employee',
    ).toHaveLength(1);
    expect(observed.statements.some((s) => /members_years/.test(s.sql))).toBe(true);

    // Independent expectation: hired_on read back, counted with the engine's own anniversary counter.
    const hiredOn = async (ids: string[]) =>
      (await owner.db.select({ id: schema.employment.id, hiredOn: schema.employment.hiredOn }).from(schema.employment).where(inArray(schema.employment.id, ids)));
    const perTier = (rows: { hiredOn: string }[]) => {
      const out = TIERS.map(() => 0);
      for (const r of rows) {
        const y = serviceYearsAt(r.hiredOn, TODAY);
        out[TIERS.findIndex((t) => y >= t.fromYears && (t.toYears == null || y < t.toYears))] += 1;
      }
      return out;
    };

    const namedTiers = tierCountsFromYears(TIERS, report.membersByTableYears.get(named.lineageId));
    expect(namedTiers).toEqual(perTier(await hiredOn(namedIds)));
    // Written out: the joiner and the one a day short of 2 years in the first tier; exactly 2 in the second; exactly
    // 5 in the third; exactly 10 in the last.
    expect(namedTiers).toEqual([2, 1, 1, 1]);
    expect(namedTiers.reduce((a, n) => a + n, 0)).toBe(report.membersByTable.get(named.lineageId));

    // The default table is a fallback, not a selection: its tiers split everyone no other table holds.
    expect(report.membersByTableYears.has(fallback.lineageId)).toBe(false);
    const everyone = await withTenant(ctx(), (tx) => resolveOrgCriteriaTargets(tx, { criteria: {}, asOf: TODAY }));
    const rest = everyone.filter((id) => !namedIds.includes(id));
    expect(rest.length, 'non-vacuous').toBeGreaterThanOrEqual(2);
    const fallbackTiers = tierCountsFromYears(TIERS, report.uncoveredYearsByType.get(type.id));
    expect(fallbackTiers).toEqual(perTier(await hiredOn(rest)));
    expect(fallbackTiers.reduce((a, n) => a + n, 0)).toBe(report.uncoveredByType.get(type.id));

    // No figure moved: the tables are stored exactly as written.
    const [stored] = await owner.db
      .select({ bands: schema.entitlementTemplate.serviceBands })
      .from(schema.entitlementTemplate)
      .where(eq(schema.entitlementTemplate.id, named.id));
    expect(stored.bands).toEqual(TIERS);
  });

  it('a leave type with no tables reports no tier counts', async () => {
    const report = await checkEntitlementTableOverlap(ctx(), { leaveTypeIds: [], asOf: TODAY });
    expect(report.membersByTableYears.size).toBe(0);
    expect(report.uncoveredYearsByType.size).toBe(0);
  });
});
