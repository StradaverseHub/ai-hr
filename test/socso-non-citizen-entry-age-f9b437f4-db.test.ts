/**
 * Board f9b437f4 — Auto SOCSO category for a non-citizen follows PERKESO's entry-age rule (database half).
 *
 * Through the real payroll kernel (createBatch / generatePayslips / reprocess), the statutory setter, the date-of-birth
 * setter and the anomaly engine, with fictional fixtures only:
 *  - a foreign worker who entered PERKESO at 30 is in the First Category (Invalidity on both sides), keeps SKBBK
 *    (employee only) and pays no EIS; entered at exactly 55 → Second; the day before 55 → First; 60+ who entered at 40
 *    → Second; no "Date first registered with PERKESO" → the employment's own Group Join Date (`hired_on`, not the
 *    current-company Join Date) is the estimate and a payroll check says so;
 *    no date of birth → Second plus a payroll check;
 *  - citizens and PRs are unchanged and carry no basis in their trace; a manual First / Second / No contribution is
 *    unchanged for a foreign worker and carries no basis either;
 *  - Nationality not Malaysian while the EPF citizenship status says citizen → a payroll check;
 *  - a change to the EPF citizenship status, the entry date or the date of birth marks the processed run Reprocess
 *    Required (category statutory), and reprocessing applies the new category; a closed run is never marked.
 * Every ringgit figure is read by hand from the PERKESO tables (see test/socso-non-citizen-entry-age-f9b437f4.test.ts).
 *
 * Revision 3 (15 December 2026): "foreign" for SOCSO and EIS is a filled-in Nationality that is not Malaysian (without the
 * Permanent Resident tick), not EPF citizenship, so every foreign fixture here names its Nationality and the PR fixture
 * carries the tick. The revision 3 cases themselves are in test/socso-eis-residency-f9b437f4-r3-db.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { setPersonComplianceFields } from '../core/profile';
import { setStatutoryProfileMY, type StatutoryInput } from '../localization/my/statutory';
import { closeBatch, createBatch, generatePayslips, listRecalcChangeCategories, reprocessSelectedEmployees } from '../core/payroll';
import { evaluateBatchAnomalies } from '../core/payroll-anomaly';
import { listPayComponents, seedPayComponentCatalog, setEmploymentPayComponent } from '../core/pay-components';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

const BASIC = 4100;
// PERKESO, wage band RM4,000.01–RM4,100.00 (hand-read): First Category employer 70.85 / employee 20.25; Second Category
// employer 50.60 / employee 0; SKBBK 30.35 (employee only, either category).
const FIRST = { socsoEmployer: 70.85, socsoEmployee: 20.25, socsoSkbbk: 30.35 };
const SECOND = { socsoEmployer: 50.6, socsoEmployee: 0, socsoSkbbk: 30.35 };

type Fixture = Omit<StatutoryInput, 'personId' | 'icNumber'> & {
  icNumber?: string | null; dateOfBirth: string | null; nationality?: string | null;
  /** Group Join Date (`employment.hired_on`); default 2026-01-01. `joinDate` is the current-company Join Date. */
  hiredOn?: string; joinDate?: string;
};
type Stat = Record<string, number> & { statutoryTrace?: { socso: Record<string, unknown> } };

describe('f9b437f4 — a foreign worker\'s SOCSO category on a real payroll run', () => {
  let base: Base;
  let ctx: SessionContext;
  let ic = 610000;
  beforeAll(migrateTestDb);
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    await setModule(base.tenantId, 'multi_cycle_payroll', 'active');
    await setModule(base.tenantId, 'typed_pay_components', 'active');
    ctx = await entitledCtx(base);
    ic = 610000;
    await seedPayComponentCatalog(ctx);
  });
  afterAll(closeAll);

  const codeId = async (code: string) => (await listPayComponents(ctx, { includeArchived: true })).find((c) => c.code === code)!.id;
  const profileOf = (personId: string, f: Fixture): StatutoryInput => {
    const { dateOfBirth: _d, nationality: _n, hiredOn: _h, joinDate: _j, icNumber, ...rest } = f;
    return { personId, icNumber: icNumber === undefined ? (rest.epfCitizenship === 'non_citizen' ? null : `900101${++ic}`) : icNumber, subjectToSkbbk: true, ...rest };
  };
  async function hire(name: string, f: Fixture) {
    const e = await hireEmployee(ctx, {
      person: { fullName: name, primaryEmail: `${randomUUID()}@f9b437f4.test` },
      companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn: f.hiredOn ?? '2026-01-01',
    });
    if (f.joinDate) await owner.db.update(schema.employment).set({ joinDate: f.joinDate }).where(eq(schema.employment.id, e.employmentId));
    const profile = profileOf(e.personId, f);
    await setStatutoryProfileMY(ctx, profile);
    await owner.db.update(schema.person).set({ dateOfBirth: f.dateOfBirth, nationality: f.nationality ?? null }).where(eq(schema.person.id, e.personId));
    await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: BASIC, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
    await setEmploymentPayComponent(ctx, { employmentId: e.employmentId, componentId: await codeId('BASIC'), amount: BASIC, effectiveFrom: '2026-01-01' });
    return { ...e, profile };
  }
  async function processed(period: string) {
    const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: period });
    await generatePayslips(ctx, { batchId });
    return batchId;
  }
  const statOf = async (batchId: string, employmentId: string) => {
    const [row] = await owner.db.select().from(schema.payslip)
      .where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId)));
    expect(row, 'payslip').toBeDefined();
    return row!.statutory as Stat;
  };
  const socsoOf = (st: Stat) => ({ socsoEmployer: st.socsoEmployer, socsoEmployee: st.socsoEmployee, socsoSkbbk: st.socsoSkbbk });
  const batchRow = async (batchId: string) => (await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, batchId)))[0]!;
  const clearMarks = (batchId: string) => owner.db.update(schema.payrollBatch).set({ needsRecalcAt: null, recalcEmploymentIds: null }).where(eq(schema.payrollBatch.id, batchId));
  async function reprocess(batchId: string, employmentIds: string[]) {
    const key = randomUUID();
    await reprocessSelectedEmployees(ctx, { batchId, employmentIds, idempotencyKey: key });
    const [job] = await owner.db.select().from(schema.payrollReprocessJob).where(eq(schema.payrollReprocessJob.idempotencyKey, key));
    expect(job.status).toBe('completed');
  }
  /** The live anomaly findings of a batch, per employment: the checks a payroll administrator sees. */
  async function checksOf(batchId: string) {
    await evaluateBatchAnomalies(ctx, { batchId });
    const rows = await owner.db.select({ employmentId: schema.payrollAnomalyVerdict.employmentId, detectorId: schema.payrollAnomalyFinding.detectorId,
      severity: schema.payrollAnomalyFinding.severity, facts: schema.payrollAnomalyFinding.facts })
      .from(schema.payrollAnomalyFinding)
      .innerJoin(schema.payrollAnomalyVerdict, eq(schema.payrollAnomalyVerdict.id, schema.payrollAnomalyFinding.verdictId))
      .where(and(eq(schema.payrollAnomalyVerdict.batchId, batchId), isNull(schema.payrollAnomalyVerdict.supersededAt)));
    const socsoChecks = new Set(['socso-entry-date-estimated', 'socso-entry-age-unknown', 'citizenship-nationality-mismatch']);
    const out = new Map<string, { detectorId: string; severity: string; facts: Record<string, unknown> }[]>();
    for (const r of rows) {
      if (!socsoChecks.has(r.detectorId)) continue;
      out.set(r.employmentId, [...(out.get(r.employmentId) ?? []), { detectorId: r.detectorId, severity: r.severity, facts: r.facts }]);
    }
    // In check order, so a person with two checks reads the same every run.
    return (employmentId: string) => [...(out.get(employmentId) ?? [])].sort((x, y) => x.detectorId.localeCompare(y.detectorId));
  }

  it('one run: entry at 30, exactly 55, the day before 55, 60+ entered at 40, an estimate, no date of birth', async () => {
    const at30 = await hire('Entered Thirty', { epfCitizenship: 'non_citizen', dateOfBirth: '1990-06-01', perkesoFirstRegisteredOn: '2020-07-01', nationality: 'Indonesian' });
    const at55 = await hire('Entered Fifty Five', { epfCitizenship: 'non_citizen', dateOfBirth: '1968-03-10', perkesoFirstRegisteredOn: '2023-03-10', nationality: 'Nepalese' });
    const at54 = await hire('Entered Day Before', { epfCitizenship: 'non_citizen', dateOfBirth: '1968-03-10', perkesoFirstRegisteredOn: '2023-03-09', nationality: 'Nepalese' });
    const over60 = await hire('Over Sixty', { epfCitizenship: 'non_citizen', dateOfBirth: '1964-05-01', perkesoFirstRegisteredOn: '2004-06-01', nationality: 'Bangladeshi' });
    // No recorded date. Group Join Date 2020-01-01 (entered at 50 ⇒ First); the current-company Join Date 2026-01-01
    // would say 56 (⇒ Second), so the category proves which date was read.
    const estimated = await hire('Estimated Entry', { epfCitizenship: 'non_citizen', dateOfBirth: '1970-01-01', hiredOn: '2020-01-01', joinDate: '2026-01-01', nationality: 'Indonesian' });
    const noDob = await hire('No Birth Date', { epfCitizenship: 'non_citizen', dateOfBirth: null, perkesoFirstRegisteredOn: '2020-01-01', nationality: 'Myanmar' });
    const batchId = await processed('2026-11');

    const expectSlip = async (who: { employmentId: string }, category: 1 | 2, basis: unknown, money: typeof FIRST) => {
      const st = await statOf(batchId, who.employmentId);
      expect(st.statutoryTrace?.socso.category, `category ${who.employmentId}`).toBe(category);
      expect(st.statutoryTrace?.socso.categoryBasis).toEqual(basis);
      expect(socsoOf(st)).toEqual(money);
      // EIS stays off for a non-citizen, whichever SOCSO category applies.
      expect([st.eisEmployee, st.eisEmployer]).toEqual([0, 0]);
    };
    await expectSlip(at30, 1, { rule: 'non_citizen_entry_age', entrySource: 'recorded', entryDate: '2020-07-01', entryAge: 30 }, FIRST);
    await expectSlip(at55, 2, { rule: 'non_citizen_entry_age', entrySource: 'recorded', entryDate: '2023-03-10', entryAge: 55 }, SECOND);
    await expectSlip(at54, 1, { rule: 'non_citizen_entry_age', entrySource: 'recorded', entryDate: '2023-03-09', entryAge: 54 }, FIRST);
    // The estimate IS the employment's own Group Join Date, read back from the row the run paid.
    const [estimatedRow] = await owner.db.select({ hiredOn: schema.employment.hiredOn, joinDate: schema.employment.joinDate })
      .from(schema.employment).where(eq(schema.employment.id, estimated.employmentId));
    expect(estimatedRow).toEqual({ hiredOn: '2020-01-01', joinDate: '2026-01-01' });
    await expectSlip(estimated, 1, { rule: 'non_citizen_entry_age', entrySource: 'estimated_from_hire', entryDate: estimatedRow.hiredOn, entryAge: 50 }, FIRST);
    await expectSlip(noDob, 2, { rule: 'non_citizen_entry_age', entrySource: 'recorded', entryDate: '2020-01-01', entryAge: null }, SECOND);
    // 62 at the period end, though they entered PERKESO at 40: Second Category, employer only.
    const old = await statOf(batchId, over60.employmentId);
    expect(old.statutoryTrace?.socso.category).toBe(2);
    expect(old.statutoryTrace?.socso.categoryBasis).toEqual({ rule: 'non_citizen_entry_age', entrySource: 'recorded', entryDate: '2004-06-01', entryAge: 40 });
    expect([old.socsoEmployer, old.socsoEmployee, old.eisEmployee, old.eisEmployer]).toEqual([50.6, 0, 0, 0]);

    const checks = await checksOf(batchId);
    expect(checks(estimated.employmentId)).toEqual([{ detectorId: 'socso-entry-date-estimated', severity: 'review', facts: { entryAge: 50, socsoCategory: 1, entryDate: '2020-01-01' } }]);
    expect(checks(noDob.employmentId)).toEqual([{ detectorId: 'socso-entry-age-unknown', severity: 'review', facts: { socsoCategory: 2, entrySource: 'recorded' } }]);
    for (const quiet of [at30, at55, at54, over60]) expect(checks(quiet.employmentId), quiet.employmentId).toEqual([]);
  });

  it('Malaysians, ticked PRs and every manual category are unchanged and record no basis; the nationality conflict is a check', async () => {
    const citizen = await hire('Citizen Thirty', { epfCitizenship: 'citizen', dateOfBirth: '1990-06-01', nationality: 'Malaysian' });
    // Revision 3 — a Permanent Resident of another nationality is recognised by the tick (the migration ticks every
    // existing pr row with a non-Malaysian Nationality), not by the EPF status.
    const pr = await hire('Resident Thirty', { epfCitizenship: 'pr', dateOfBirth: '1990-06-01', nationality: 'Indonesian', socsoEisPermanentResident: true });
    const conflict = await hire('Citizen Foreign Nationality', { epfCitizenship: 'citizen', dateOfBirth: '1990-06-01', nationality: 'Indonesian' });
    const blankNationality = await hire('Citizen No Nationality', { epfCitizenship: 'citizen', dateOfBirth: '1990-06-01', nationality: null });
    const forcedSecond = await hire('Forced Second', { epfCitizenship: 'non_citizen', dateOfBirth: '1990-06-01', perkesoFirstRegisteredOn: '2020-07-01', socsoCategory: 'second', nationality: 'Indonesian' });
    const forcedFirst = await hire('Forced First', { epfCitizenship: 'non_citizen', dateOfBirth: '1960-01-01', perkesoFirstRegisteredOn: '2020-07-01', socsoCategory: 'first', nationality: 'Indonesian' });
    const none = await hire('No Contribution', { epfCitizenship: 'non_citizen', dateOfBirth: '1990-06-01', socsoCategory: 'none', nationality: 'Indonesian' });
    const batchId = await processed('2026-11');

    for (const who of [citizen, pr, blankNationality]) {
      const st = await statOf(batchId, who.employmentId);
      expect(st.statutoryTrace?.socso.category, who.employmentId).toBe(1);
      expect('categoryBasis' in (st.statutoryTrace?.socso ?? {}), who.employmentId).toBe(false);
      expect(socsoOf(st), who.employmentId).toEqual(FIRST);
    }
    const second = await statOf(batchId, forcedSecond.employmentId);
    expect([second.statutoryTrace?.socso.category, 'categoryBasis' in (second.statutoryTrace?.socso ?? {})]).toEqual([2, false]);
    expect(socsoOf(second)).toEqual(SECOND);
    const first = await statOf(batchId, forcedFirst.employmentId);
    expect([first.statutoryTrace?.socso.category, 'categoryBasis' in (first.statutoryTrace?.socso ?? {})]).toEqual([1, false]);
    expect([first.socsoEmployer, first.socsoEmployee]).toEqual([FIRST.socsoEmployer, FIRST.socsoEmployee]);
    const off = await statOf(batchId, none.employmentId);
    expect([off.socsoEmployer, off.socsoEmployee]).toEqual([0, 0]);
    expect('categoryBasis' in (off.statutoryTrace?.socso ?? {})).toBe(false);

    // Revision 3 — the EPF citizen with an Indonesian Nationality is foreign for SOCSO and EIS: SOCSO by the entry age
    // (estimated from the Group Join Date: 35 ⇒ First), no EIS; EPF stays the citizen's.
    const foreign = await statOf(batchId, conflict.employmentId);
    expect(foreign.statutoryTrace?.socso.category).toBe(1);
    expect(foreign.statutoryTrace?.socso.categoryBasis).toEqual({ rule: 'non_citizen_entry_age', entrySource: 'estimated_from_hire', entryDate: '2026-01-01', entryAge: 35 });
    expect(socsoOf(foreign)).toEqual(FIRST);
    expect([foreign.eisEmployee, foreign.eisEmployer]).toEqual([0, 0]);

    const checks = await checksOf(batchId);
    expect(checks(conflict.employmentId)).toEqual([
      { detectorId: 'socso-entry-date-estimated', severity: 'review', facts: { entryAge: 35, socsoCategory: 1, entryDate: '2026-01-01' } },
      { detectorId: 'citizenship-nationality-mismatch', severity: 'review', facts: { eisEmployee: 0, socsoEmployee: FIRST.socsoEmployee } },
    ].sort((x, y) => x.detectorId.localeCompare(y.detectorId)));
    for (const quiet of [citizen, pr, blankNationality, forcedSecond, forcedFirst, none]) expect(checks(quiet.employmentId), quiet.employmentId).toEqual([]);
  });

  it('a change to citizenship, the entry date or the date of birth marks the processed run; reprocessing applies it', async () => {
    const e = await hire('Changes Later', { epfCitizenship: 'non_citizen', dateOfBirth: '1968-03-10', perkesoFirstRegisteredOn: '2024-01-01', nationality: 'Nepalese' });
    const batchId = await processed('2026-11');
    expect((await statOf(batchId, e.employmentId)).statutoryTrace?.socso.category).toBe(2); // entered at 55
    expect((await batchRow(batchId)).needsRecalcAt).toBeNull();

    // Saving the same values again changes nothing, so marks nothing.
    await setStatutoryProfileMY(ctx, e.profile);
    expect((await batchRow(batchId)).needsRecalcAt).toBeNull();

    // HR corrects the entry date: entered at 41 → marked, and reprocessing moves the worker to the First Category.
    await setStatutoryProfileMY(ctx, { ...e.profile, perkesoFirstRegisteredOn: '2009-06-01' });
    expect((await batchRow(batchId)).recalcEmploymentIds).toEqual([e.employmentId]);
    expect(await listRecalcChangeCategories(ctx, { batchId })).toEqual({ [e.employmentId]: ['statutory'] });
    await reprocess(batchId, [e.employmentId]);
    const after = await statOf(batchId, e.employmentId);
    expect(after.statutoryTrace?.socso.category).toBe(1);
    expect(socsoOf(after)).toEqual(FIRST);
    expect((await batchRow(batchId)).needsRecalcAt).toBeNull();

    // A save that leaves the entry date out keeps the stored one (and marks nothing).
    const { perkesoFirstRegisteredOn: _kept, ...withoutDate } = e.profile;
    await setStatutoryProfileMY(ctx, withoutDate);
    expect((await batchRow(batchId)).needsRecalcAt).toBeNull();
    const [row] = await owner.db.select({ d: schema.employeeStatutoryMy.perkesoFirstRegisteredOn }).from(schema.employeeStatutoryMy).where(eq(schema.employeeStatutoryMy.personId, e.personId));
    expect(row?.d).toBe('2009-06-01');

    // The EPF citizenship status changes → marked.
    await clearMarks(batchId);
    await setStatutoryProfileMY(ctx, { ...e.profile, perkesoFirstRegisteredOn: '2009-06-01', epfCitizenship: 'pr' });
    expect((await batchRow(batchId)).recalcEmploymentIds).toEqual([e.employmentId]);

    // The date of birth changes → marked; the same date again → not.
    await clearMarks(batchId);
    await setPersonComplianceFields(ctx, { employmentId: e.employmentId, dateOfBirth: '1968-03-10' });
    expect((await batchRow(batchId)).needsRecalcAt).toBeNull();
    await setPersonComplianceFields(ctx, { employmentId: e.employmentId, dateOfBirth: '1970-03-10' });
    expect((await batchRow(batchId)).recalcEmploymentIds).toEqual([e.employmentId]);
    expect(await listRecalcChangeCategories(ctx, { batchId })).toEqual({ [e.employmentId]: ['statutory'] });
  });

  it('a closed run is never marked by any of the three changes', async () => {
    const e = await hire('Closed Month', { epfCitizenship: 'non_citizen', dateOfBirth: '1990-06-01', perkesoFirstRegisteredOn: '2020-07-01', nationality: 'Nepalese' });
    const batchId = await processed('2026-10');
    await closeBatch(ctx, { batchId });
    expect((await batchRow(batchId)).status).toBe('closed');
    const before = await statOf(batchId, e.employmentId);

    await setStatutoryProfileMY(ctx, { ...e.profile, perkesoFirstRegisteredOn: '2025-01-01' }).catch(() => undefined);
    await setStatutoryProfileMY(ctx, { ...e.profile, epfCitizenship: 'pr' }).catch(() => undefined);
    await setPersonComplianceFields(ctx, { employmentId: e.employmentId, dateOfBirth: '1950-01-01' }).catch(() => undefined);
    const row = await batchRow(batchId);
    expect(row.needsRecalcAt).toBeNull();
    expect(row.recalcEmploymentIds ?? []).toEqual([]);
    expect(await statOf(batchId, e.employmentId)).toEqual(before);
  });
});
