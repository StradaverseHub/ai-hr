/**
 * Board f9b437f4 revision 3 — SOCSO and EIS on Auto follow the NATIONALITY (database half).
 *
 * Through the real payroll kernel (createBatch / generatePayslips / reprocess), the multi-cycle worksheet, the statutory
 * setter, the Personnel profile writer, the approved self-service change, the profile section import, the anomaly engine
 * and the migration's own backfill statement, with fictional fixtures only:
 *  - Singaporean + EPF citizen + Auto: EIS 0 / 0, SOCSO by the PERKESO entry age (29 → First, 55 → Second, 60+ →
 *    Second), SKBBK employee only, EPF the citizen's; Malaysian + EPF non-citizen: Malaysian SOCSO and EIS, EPF the
 *    non-citizen's; the Permanent Resident tick and its removal; a blank Nationality calculated as Malaysian with the
 *    "Nationality not recorded" check only when EPF says non-citizen or PR; manual categories still win;
 *  - the worksheet's replay agrees with what the kernel paid;
 *  - a Nationality change (Personnel, approved self-service, import) and a tick change mark the processed run Reprocess
 *    Required; a closed run is never marked or changed;
 *  - the tick is tenant-isolated; migration 9580's backfill ticks only pr rows with a non-Malaysian Nationality.
 * Every ringgit figure is read by hand from the tables (see test/socso-eis-residency-f9b437f4-r3.test.ts).
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { hireEmployee, updatePerson } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY, type StatutoryInput } from '../localization/my/statutory';
import { closeBatch, createAdditionalRun, createBatch, generatePayslips, listRecalcChangeCategories, reprocessSelectedEmployees, setPayrollInput } from '../core/payroll';
import { evaluateBatchAnomalies } from '../core/payroll-anomaly';
import { listPayComponents, seedPayComponentCatalog, setEmploymentPayComponent } from '../core/pay-components';
import { commitSectionImport } from '../core/import-sections';
import { readOwnProfileWorkspace, submitOwnProfileEdit } from '../core/profile-edit';
import { saveProfileEditPolicy } from '../core/profile-edit-policy';
import { decideProfileChange } from '../core/profile';
import { multiCycleWorksheetMY } from '../localization/my/multicycle-worksheet';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

const BASIC = 4100;
// Hand-read at RM4,100: SOCSO First 70.85 / 20.25, Second 50.60 / 0, SKBBK 30.35; EIS 8.10 / 8.10; EPF Part A 451 / 533;
// non-citizen EPF 2% / 2% = 82 / 82.
const FIRST = { socsoEmployer: 70.85, socsoEmployee: 20.25, socsoSkbbk: 30.35 };
const SECOND = { socsoEmployer: 50.6, socsoEmployee: 0, socsoSkbbk: 30.35 };
const EIS = [8.1, 8.1];
const NATIONALITY = 'profile.personal_details.nationality';

type Fixture = Omit<StatutoryInput, 'personId' | 'icNumber'> & { dateOfBirth: string | null; nationality: string | null; hiredOn?: string };
type Stat = Record<string, number> & { statutoryTrace?: { socso: Record<string, unknown>; eis: Record<string, unknown>; skbbk: Record<string, unknown>; socsoEisResidency?: unknown } };

let base: Base;
let ctx: SessionContext;
let ic = 720000;
beforeAll(migrateTestDb);
afterAll(closeAll);

const codeId = async (code: string) => (await listPayComponents(ctx, { includeArchived: true })).find((c) => c.code === code)!.id;
async function hire(name: string, f: Fixture, opts: { typed?: boolean; at?: Base; as?: SessionContext } = {}) {
  const at = opts.at ?? base, as = opts.as ?? ctx;
  const email = `${randomUUID()}@f9b437f4-r3.test`;
  const e = await hireEmployee(as, {
    person: { fullName: name, primaryEmail: email },
    companyId: at.companyId, departmentId: at.deptA, employmentType: 'full_time', hiredOn: f.hiredOn ?? '2026-01-01',
  });
  const { dateOfBirth, nationality, hiredOn: _h, ...rest } = f;
  const profile: StatutoryInput = { personId: e.personId, icNumber: rest.epfCitizenship === 'non_citizen' ? null : `900101${++ic}`, subjectToSkbbk: true, ...rest };
  await setStatutoryProfileMY(as, profile);
  await owner.db.update(schema.person).set({ dateOfBirth, nationality }).where(eq(schema.person.id, e.personId));
  await owner.db.update(schema.employment).set({ employeeCode: `R3-${++ic}` }).where(eq(schema.employment.id, e.employmentId));
  await setCompensation(as, { employmentId: e.employmentId, basicSalary: BASIC, monthlyAllowance: 0, effectiveFrom: '2026-01-01' });
  if (opts.typed !== false) await setEmploymentPayComponent(as, { employmentId: e.employmentId, componentId: await codeId('BASIC'), amount: BASIC, effectiveFrom: '2026-01-01' });
  const [row] = await owner.db.select({ code: schema.employment.employeeCode }).from(schema.employment).where(eq(schema.employment.id, e.employmentId));
  return { ...e, profile, name, email, code: row!.code! };
}
async function processed(period: string) {
  const { batchId } = await createBatch(ctx, { companyId: base.companyId, payPeriod: period });
  await generatePayslips(ctx, { batchId });
  return batchId;
}
const statOf = async (batchId: string, employmentId: string) => {
  const [row] = await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, employmentId)));
  expect(row, 'payslip').toBeDefined();
  return row!.statutory as Stat;
};
const socsoOf = (st: Stat) => ({ socsoEmployer: st.socsoEmployer, socsoEmployee: st.socsoEmployee, socsoSkbbk: st.socsoSkbbk });
const eisOf = (st: Stat) => [st.eisEmployee, st.eisEmployer];
const epfOf = (st: Stat) => [st.epfEmployee, st.epfEmployer];
const batchRow = async (batchId: string) => (await owner.db.select().from(schema.payrollBatch).where(eq(schema.payrollBatch.id, batchId)))[0]!;
const clearMarks = (batchId: string) => owner.db.update(schema.payrollBatch).set({ needsRecalcAt: null, recalcEmploymentIds: null }).where(eq(schema.payrollBatch.id, batchId));
const tickOf = async (personId: string) => (await owner.db.select({ v: schema.employeeStatutoryMy.socsoEisPermanentResident })
  .from(schema.employeeStatutoryMy).where(eq(schema.employeeStatutoryMy.personId, personId)))[0]?.v;
async function reprocess(batchId: string, employmentIds: string[]) {
  const key = randomUUID();
  await reprocessSelectedEmployees(ctx, { batchId, employmentIds, idempotencyKey: key });
  const [job] = await owner.db.select().from(schema.payrollReprocessJob).where(eq(schema.payrollReprocessJob.idempotencyKey, key));
  expect(job.status).toBe('completed');
}
const RESIDENCY_CHECKS = new Set(['nationality-not-recorded', 'citizenship-nationality-mismatch', 'socso-entry-date-estimated', 'socso-entry-age-unknown']);
async function checksOf(batchId: string) {
  await evaluateBatchAnomalies(ctx, { batchId });
  const rows = await owner.db.select({ employmentId: schema.payrollAnomalyVerdict.employmentId, detectorId: schema.payrollAnomalyFinding.detectorId,
    severity: schema.payrollAnomalyFinding.severity, facts: schema.payrollAnomalyFinding.facts })
    .from(schema.payrollAnomalyFinding)
    .innerJoin(schema.payrollAnomalyVerdict, eq(schema.payrollAnomalyVerdict.id, schema.payrollAnomalyFinding.verdictId))
    .where(and(eq(schema.payrollAnomalyVerdict.batchId, batchId), isNull(schema.payrollAnomalyVerdict.supersededAt)));
  return (employmentId: string) => rows.filter((r) => r.employmentId === employmentId && RESIDENCY_CHECKS.has(r.detectorId))
    .map(({ detectorId, severity, facts }) => ({ detectorId, severity, facts }))
    .sort((x, y) => x.detectorId.localeCompare(y.detectorId));
}

describe('f9b437f4 r3 — SOCSO and EIS by Nationality on a real payroll run', () => {
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    await setModule(base.tenantId, 'multi_cycle_payroll', 'active');
    await setModule(base.tenantId, 'typed_pay_components', 'active');
    ctx = await entitledCtx(base);
    await seedPayComponentCatalog(ctx);
  });

  it('Singaporean + EPF citizen: no EIS, SOCSO by entry age, SKBBK employee only, EPF the citizen rate', async () => {
    const at29 = await hire('Singapore Twenty Nine', { epfCitizenship: 'citizen', dateOfBirth: '1990-06-01', perkesoFirstRegisteredOn: '2019-08-01', nationality: 'Singaporean' });
    const at55 = await hire('Singapore Fifty Five', { epfCitizenship: 'citizen', dateOfBirth: '1968-06-01', perkesoFirstRegisteredOn: '2023-08-01', nationality: 'Singaporean' });
    const over60 = await hire('Singapore Sixty Two', { epfCitizenship: 'citizen', dateOfBirth: '1964-05-01', perkesoFirstRegisteredOn: '2004-06-01', nationality: 'Singaporean' });
    const control = await hire('Malaysia Twenty Nine', { epfCitizenship: 'citizen', dateOfBirth: '1990-06-01', nationality: 'Malaysian' });
    const batchId = await processed('2026-11');

    const sg = await statOf(batchId, at29.employmentId);
    expect(eisOf(sg)).toEqual([0, 0]);
    expect(sg.statutoryTrace!.eis).toMatchObject({ notApplicable: 'non_citizen', employee: 0, employer: 0 });
    expect(socsoOf(sg)).toEqual(FIRST);
    expect(sg.statutoryTrace!.socso.categoryBasis).toEqual({ rule: 'non_citizen_entry_age', entrySource: 'recorded', entryDate: '2019-08-01', entryAge: 29 });
    expect(sg.statutoryTrace!.skbbk).toMatchObject({ employee: 30.35, employer: 0 });
    expect(sg.statutoryTrace!.socsoEisResidency).toEqual({ residency: 'foreign', basis: 'nationality' });
    expect(epfOf(sg)).toEqual([451, 533]);
    expect(socsoOf(await statOf(batchId, at55.employmentId))).toEqual(SECOND);
    const old = await statOf(batchId, over60.employmentId);
    expect([old.socsoEmployer, old.socsoEmployee, ...eisOf(old)]).toEqual([50.6, 0, 0, 0]);
    // The same pay as a Malaysian citizen differs only in EIS.
    const my = await statOf(batchId, control.employmentId);
    expect([epfOf(my), socsoOf(my), eisOf(my)]).toEqual([[451, 533], FIRST, EIS]);
    expect(my.statutoryTrace!.socsoEisResidency).toEqual({ residency: 'malaysian', basis: 'nationality' });
  });

  it('Malaysian + EPF non-citizen: Malaysian SOCSO and EIS; EPF stays the non-citizen 2% / 2%', async () => {
    const e = await hire('Malaysia Non Citizen EPF', { epfCitizenship: 'non_citizen', dateOfBirth: '1990-06-01', nationality: 'Malaysian' });
    const st = await statOf(await processed('2026-11'), e.employmentId);
    expect(socsoOf(st)).toEqual(FIRST);
    expect('categoryBasis' in st.statutoryTrace!.socso).toBe(false);
    expect(eisOf(st)).toEqual(EIS);
    expect(epfOf(st)).toEqual([82, 82]);
  });

  it('the Permanent Resident tick calculates as a Malaysian; removing it marks the run and reprocessing applies foreign rules', async () => {
    const e = await hire('Indonesia Resident', { epfCitizenship: 'pr', dateOfBirth: '1968-06-01', perkesoFirstRegisteredOn: '2023-08-01',
      nationality: 'Indonesian', socsoEisPermanentResident: true });
    const batchId = await processed('2026-11');
    const ticked = await statOf(batchId, e.employmentId);
    expect([socsoOf(ticked), eisOf(ticked)]).toEqual([FIRST, EIS]);
    expect(ticked.statutoryTrace!.socsoEisResidency).toEqual({ residency: 'permanent_resident', basis: 'pr_tick' });

    // A save that does not name the tick keeps it, and marks nothing.
    const { socsoEisPermanentResident: _kept, ...without } = e.profile;
    await setStatutoryProfileMY(ctx, without);
    expect(await tickOf(e.personId)).toBe(true);
    expect((await batchRow(batchId)).needsRecalcAt).toBeNull();

    await setStatutoryProfileMY(ctx, { ...e.profile, socsoEisPermanentResident: false });
    expect(await tickOf(e.personId)).toBe(false);
    expect((await batchRow(batchId)).recalcEmploymentIds).toEqual([e.employmentId]);
    expect(await listRecalcChangeCategories(ctx, { batchId })).toEqual({ [e.employmentId]: ['statutory'] });
    // The audit records the change with its before and after.
    const [statRow] = await owner.db.select({ id: schema.employeeStatutoryMy.id }).from(schema.employeeStatutoryMy).where(eq(schema.employeeStatutoryMy.personId, e.personId));
    const [event] = await owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.tenantId, base.tenantId), eq(schema.domainEvent.aggregateType, 'employee-statutory-my'),
        eq(schema.domainEvent.aggregateId, statRow!.id), eq(schema.domainEvent.eventType, 'statutory.my.updated')))
      .orderBy(sql`${schema.domainEvent.sequence} desc`).limit(1);
    const controls = (event?.payload as { statutoryControls?: { before?: Record<string, unknown>; after?: Record<string, unknown> } } | undefined)?.statutoryControls;
    expect([controls?.before?.socsoEisPermanentResident, controls?.after?.socsoEisPermanentResident]).toEqual([true, false]);

    await reprocess(batchId, [e.employmentId]);
    const unticked = await statOf(batchId, e.employmentId);
    // Registered with PERKESO at 55 ⇒ Second Category, and no EIS; EPF (permanent resident) does not move.
    expect([socsoOf(unticked), eisOf(unticked)]).toEqual([SECOND, [0, 0]]);
    expect(epfOf(unticked)).toEqual(epfOf(ticked));
  });

  it('a blank Nationality is calculated as Malaysian; "Nationality not recorded" only when EPF says non-citizen or PR on Auto', async () => {
    const nonCitizen = await hire('Blank Non Citizen', { epfCitizenship: 'non_citizen', dateOfBirth: '1990-06-01', nationality: null });
    const pr = await hire('Blank Resident', { epfCitizenship: 'pr', dateOfBirth: '1990-06-01', nationality: '  ' });
    const citizen = await hire('Blank Citizen', { epfCitizenship: 'citizen', dateOfBirth: '1990-06-01', nationality: null });
    const manual = await hire('Blank Manual', { epfCitizenship: 'non_citizen', dateOfBirth: '1990-06-01', nationality: null, socsoCategory: 'first', eisCategory: 'none' });
    const filled = await hire('Filled Non Citizen', { epfCitizenship: 'non_citizen', dateOfBirth: '1990-06-01', nationality: 'Nepalese', perkesoFirstRegisteredOn: '2019-08-01' });
    const batchId = await processed('2026-11');

    for (const who of [nonCitizen, pr, citizen]) {
      const st = await statOf(batchId, who.employmentId);
      expect([socsoOf(st), eisOf(st)], who.name).toEqual([FIRST, EIS]);
      expect(st.statutoryTrace!.socsoEisResidency, who.name).toEqual({ residency: 'malaysian', basis: 'nationality_blank' });
    }
    const checks = await checksOf(batchId);
    expect(checks(nonCitizen.employmentId)).toEqual([{ detectorId: 'nationality-not-recorded', severity: 'review', facts: { epfCitizenship: 'non_citizen', eisEmployee: 8.1 } }]);
    expect(checks(pr.employmentId)).toEqual([{ detectorId: 'nationality-not-recorded', severity: 'review', facts: { epfCitizenship: 'pr', eisEmployee: 8.1 } }]);
    for (const quiet of [citizen, manual, filled]) expect(checks(quiet.employmentId), quiet.name).toEqual([]);
  });

  it('manual categories still win for a foreign worker, and record no basis', async () => {
    const second = await hire('Singapore Forced Second', { epfCitizenship: 'citizen', dateOfBirth: '1990-06-01', perkesoFirstRegisteredOn: '2019-08-01', nationality: 'Singaporean', socsoCategory: 'second' });
    const first = await hire('Singapore Forced First', { epfCitizenship: 'citizen', dateOfBirth: '1960-01-01', nationality: 'Singaporean', socsoCategory: 'first' });
    const none = await hire('Malaysia No EIS', { epfCitizenship: 'citizen', dateOfBirth: '1990-06-01', nationality: 'Malaysian', eisCategory: 'none' });
    const batchId = await processed('2026-11');
    const s = await statOf(batchId, second.employmentId);
    expect([socsoOf(s), 'categoryBasis' in s.statutoryTrace!.socso, eisOf(s)]).toEqual([SECOND, false, [0, 0]]);
    const f = await statOf(batchId, first.employmentId);
    expect([f.socsoEmployer, f.socsoEmployee, 'categoryBasis' in f.statutoryTrace!.socso]).toEqual([FIRST.socsoEmployer, FIRST.socsoEmployee, false]);
    const n = await statOf(batchId, none.employmentId);
    expect([eisOf(n), n.statutoryTrace!.eis.notApplicable]).toEqual([[0, 0], 'category_none']);
  });

  it('a Nationality change marks the processed run, from Personnel, an approved self-service change and an import', async () => {
    const e = await hire('Changes Nationality', { epfCitizenship: 'citizen', dateOfBirth: '1990-06-01', perkesoFirstRegisteredOn: '2019-08-01', nationality: 'Malaysian' });
    const batchId = await processed('2026-11');
    expect(eisOf(await statOf(batchId, e.employmentId))).toEqual(EIS);

    // Personnel: the same Nationality again marks nothing; a different one marks the run, category statutory.
    await updatePerson(ctx, { personId: e.personId, fullName: e.name, primaryEmail: e.email, nationality: 'Malaysian' });
    expect((await batchRow(batchId)).needsRecalcAt).toBeNull();
    await updatePerson(ctx, { personId: e.personId, fullName: e.name, primaryEmail: e.email, nationality: 'Singaporean' });
    expect((await batchRow(batchId)).recalcEmploymentIds).toEqual([e.employmentId]);
    expect(await listRecalcChangeCategories(ctx, { batchId })).toEqual({ [e.employmentId]: ['statutory'] });
    await reprocess(batchId, [e.employmentId]);
    const after = await statOf(batchId, e.employmentId);
    expect([eisOf(after), socsoOf(after)]).toEqual([[0, 0], FIRST]);
    expect((await batchRow(batchId)).needsRecalcAt).toBeNull();

    // An approved self-service change: nothing is marked while it waits; the approval marks the run.
    const userId = await createAppUser(base.tenantId, e.personId, 'employee');
    const ess: SessionContext = { ...ctx, userId, personId: e.personId, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
    const hr: SessionContext = { ...ctx, grants: [{ role: 'hr_admin', companyId: null }] };
    await saveProfileEditPolicy(hr, { keys: [NATIONALITY], withdrawnReason: 'Field restricted' });
    const view = await readOwnProfileWorkspace(ess, { employmentId: e.employmentId });
    const result = await submitOwnProfileEdit(ess, { employmentId: e.employmentId,
      proposal: { v: 2, fields: [{ fieldId: NATIONALITY, before: view.baselines[NATIONALITY], value: 'Malaysian' }], registers: [] } });
    expect(result.waiting).toEqual([NATIONALITY]);
    expect((await batchRow(batchId)).needsRecalcAt).toBeNull();
    await decideProfileChange(hr, { requestId: result.requestId!, decision: 'approved' });
    const [approved] = await owner.db.select({ n: schema.person.nationality }).from(schema.person).where(eq(schema.person.id, e.personId));
    expect(approved.n).toBe('Malaysian');
    expect((await batchRow(batchId)).recalcEmploymentIds).toEqual([e.employmentId]);
    expect(await listRecalcChangeCategories(ctx, { batchId })).toEqual({ [e.employmentId]: ['statutory'] });

    // The profile section import.
    await clearMarks(batchId);
    const imported = await commitSectionImport(ctx, { section: 'profile', records: [{ employee_code: e.code, nationality: 'Indonesian' }] });
    expect(imported, JSON.stringify(imported)).toMatchObject({ updated: 1, failed: [] });
    expect((await batchRow(batchId)).recalcEmploymentIds).toEqual([e.employmentId]);
  });

  it('a closed run is never marked or changed by a Nationality or tick change', async () => {
    const e = await hire('Closed Resident', { epfCitizenship: 'pr', dateOfBirth: '1990-06-01', nationality: 'Indonesian', socsoEisPermanentResident: true });
    const batchId = await processed('2026-10');
    await closeBatch(ctx, { batchId });
    expect((await batchRow(batchId)).status).toBe('closed');
    const before = await statOf(batchId, e.employmentId);
    expect(eisOf(before)).toEqual(EIS);

    await setStatutoryProfileMY(ctx, { ...e.profile, socsoEisPermanentResident: false });
    await updatePerson(ctx, { personId: e.personId, fullName: e.name, primaryEmail: e.email, nationality: 'Singaporean' });
    // Both changes landed on the record (so the run's silence below is the rule, not a refused save).
    const [person] = await owner.db.select({ n: schema.person.nationality }).from(schema.person).where(eq(schema.person.id, e.personId));
    expect([await tickOf(e.personId), person.n]).toEqual([false, 'Singaporean']);
    const row = await batchRow(batchId);
    expect(row.needsRecalcAt).toBeNull();
    expect(row.recalcEmploymentIds ?? []).toEqual([]);
    // EIS charged on the closed run stays charged: it is not refunded.
    expect(await statOf(batchId, e.employmentId)).toEqual(before);
  });

  it('the tick is tenant-isolated', async () => {
    const mine = await hire('Mine Resident', { epfCitizenship: 'pr', dateOfBirth: '1990-06-01', nationality: 'Indonesian', socsoEisPermanentResident: true });
    const other = await seedBase();
    await setModule(other.tenantId, 'typed_pay_components', 'active');
    const otherCtx = await entitledCtx(other);
    const theirs = await hire('Theirs Resident', { epfCitizenship: 'pr', dateOfBirth: '1990-06-01', nationality: 'Indonesian', socsoEisPermanentResident: true },
      { at: other, as: otherCtx, typed: false });

    // Tenant A cannot read B's tick, and cannot change it.
    const seen = await withTenant(ctx, (tx) => tx.select({ v: schema.employeeStatutoryMy.socsoEisPermanentResident })
      .from(schema.employeeStatutoryMy).where(eq(schema.employeeStatutoryMy.personId, theirs.personId)));
    expect(seen).toEqual([]);
    await setStatutoryProfileMY(ctx, { ...theirs.profile, socsoEisPermanentResident: false }).catch(() => undefined);
    expect(await tickOf(theirs.personId)).toBe(true);
    const strays = await owner.db.select({ id: schema.employeeStatutoryMy.id }).from(schema.employeeStatutoryMy)
      .where(and(eq(schema.employeeStatutoryMy.tenantId, base.tenantId), eq(schema.employeeStatutoryMy.personId, theirs.personId)));
    expect(strays).toEqual([]);
    // …and B's own change leaves A's alone.
    await setStatutoryProfileMY(otherCtx, { ...theirs.profile, socsoEisPermanentResident: false });
    expect([await tickOf(theirs.personId), await tickOf(mine.personId)]).toEqual([false, true]);
  });
});

describe('f9b437f4 r3 — the multi-cycle worksheet replays what the kernel paid', () => {
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    await setModule(base.tenantId, 'multi_cycle_payroll', 'active');
    ctx = await entitledCtx(base);
  });

  it('a Singaporean EPF citizen and a Malaysian EPF non-citizen: regular + bonus run reconcile, no EIS difference', async () => {
    const sg = await hire('Worksheet Singapore', { epfCitizenship: 'citizen', dateOfBirth: '1990-06-01', perkesoFirstRegisteredOn: '2019-08-01', nationality: 'Singaporean' }, { typed: false });
    const my = await hire('Worksheet Malaysia', { epfCitizenship: 'non_citizen', dateOfBirth: '1990-06-01', nationality: 'Malaysian' }, { typed: false });
    const regular = await createBatch(ctx, { companyId: base.companyId, payPeriod: '2026-07' });
    await generatePayslips(ctx, { batchId: regular.batchId });
    const extra = await createAdditionalRun(ctx, { companyId: base.companyId, payPeriod: '2026-07', runType: 'bonus' });
    for (const who of [sg, my]) await setPayrollInput(ctx, { batchId: extra.batchId, employmentId: who.employmentId, overtimeAmount: 0, bonusAmount: 2000 });
    await generatePayslips(ctx, { batchId: extra.batchId });

    const w = await multiCycleWorksheetMY(ctx, { companyIds: [base.companyId], year: '2026' });
    const rowOf = (employmentId: string) => w.rows.find((r) => r.employmentId === employmentId);
    const s = rowOf(sg.employmentId), m = rowOf(my.employmentId);
    expect(s, 'the Singaporean month reaches the comparison').toBeDefined();
    expect(m, 'the Malaysian month reaches the comparison').toBeDefined();
    expect([s!.paid.eisEmployee, s!.paid.eisEmployer, s!.monthAsOne.eisEmployee, s!.monthAsOne.eisEmployer]).toEqual([0, 0, 0, 0]);
    expect(m!.paid.eisEmployee).toBeGreaterThan(0);
    expect(m!.monthAsOne.eisEmployee).toBe(m!.paid.eisEmployee);
    for (const r of [s!, m!]) {
      expect(['agree', 'already_aggregated'], r.employmentId).toContain(r.verdict);
      expect([r.difference.socsoEmployee, r.difference.socsoEmployer, r.difference.eisEmployee, r.difference.eisEmployer]).toEqual([0, 0, 0, 0]);
    }
    expect(w.verdicts.unexplained).toBe(0);
  });
});

describe('f9b437f4 r3 — migration 9580\'s one-time backfill', () => {
  beforeEach(async () => {
    await resetDb();
    base = await seedBase();
    ctx = await entitledCtx(base);
  });
  const MIGRATION = fs.readFileSync(path.join(__dirname, '..', 'db/migrations/9580_socso_eis_permanent_resident.sql'), 'utf8');
  const BACKFILL = /UPDATE public\.employee_statutory_my s SET socso_eis_permanent_resident=true[\s\S]*?;/.exec(MIGRATION)?.[0];

  it('is one set-based statement in the migration (no loop)', () => {
    expect(BACKFILL).toBeDefined();
    expect(MIGRATION.match(/UPDATE /g)).toHaveLength(1);
    expect(BACKFILL).not.toMatch(/\bLOOP\b|\bFOR\b/i);
  });

  it('ticks only pr rows whose Nationality is filled in and not Malaysian; nothing else changes; running it again changes nothing', async () => {
    const cases: [string, 'citizen' | 'pr' | 'non_citizen', string | null, boolean][] = [
      ['PR Indonesian', 'pr', 'Indonesian', true],
      ['PR Singaporean padded', 'pr', '  Singaporean ', true],
      ['PR Malaysian', 'pr', 'Malaysian', false],
      ['PR Malaysia lower padded', 'pr', ' malaysia ', false],
      ['PR MY', 'pr', 'MY', false],
      ['PR blank', 'pr', null, false],
      ['PR spaces', 'pr', '   ', false],
      ['Citizen Singaporean', 'citizen', 'Singaporean', false],
      ['Non citizen Indonesian', 'non_citizen', 'Indonesian', false],
    ];
    const people: { name: string; personId: string; expected: boolean }[] = [];
    for (const [name, epfCitizenship, nationality, expected] of cases) {
      const e = await hire(name, { epfCitizenship, dateOfBirth: '1990-06-01', nationality }, { typed: false });
      people.push({ name, personId: e.personId, expected });
    }
    const snapshot = async () => Object.fromEntries((await owner.db.select().from(schema.employeeStatutoryMy)
      .where(eq(schema.employeeStatutoryMy.tenantId, base.tenantId))).map((r) => [r.personId, r]));
    const before = await snapshot();
    expect(Object.values(before).every((r) => r.socsoEisPermanentResident === false)).toBe(true);

    await owner.db.execute(sql.raw(BACKFILL!));
    const after = await snapshot();
    for (const p of people) expect(after[p.personId].socsoEisPermanentResident, p.name).toBe(p.expected);
    // Nothing else on any row moved.
    for (const p of people) {
      const { socsoEisPermanentResident: _a, updatedAt: _b, ...was } = before[p.personId];
      const { socsoEisPermanentResident: _c, updatedAt: _d, ...now } = after[p.personId];
      expect(now, p.name).toEqual(was);
    }

    // Idempotent: a second run touches no row.
    const again = await owner.db.execute(sql.raw(BACKFILL!.replace(/;\s*$/, ' RETURNING s.id;')));
    expect(Array.from(again as unknown as unknown[])).toHaveLength(0);
    expect(await snapshot()).toEqual(after);
  });
});
