/**
 * Correct hire details, another company: the Business Group the form shows is the one that is saved.
 *
 * The form asks Group structure with the employee, the company chosen on the form and the join date. What is stored is
 * decided by the database when the assignment is written again for that company. Every case here reads the answer first,
 * saves the correction, and compares the two:
 *   · a mapping covers both companies; the chosen company is not in it; it begins after the hire;
 *   · the employee was recorded in that company before, so its own Business Group comes back;
 *   · nothing is published, so HR's choice counts, and a group the company cannot use is refused.
 * The later records the form names for a corrected Company are the ones the save writes.
 * A company the person may not maintain is neither read nor saved. Fictional fixtures only.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createBusinessUnit } from '../core/admin';
import { companyOrganisationRunReport, decideCompanyOrganisationRun, prepareCompanyOrganisationRun, processCompanyOrganisationRun } from '../core/company-organisation';
import { derivedOrganisationForForm } from '../core/derived-organisation-display';
import { correctHireDetails } from '../core/hire-correction';
import { createMovementEvent, hireCorrectionFormView } from '../core/movement';
import { hireEmployee } from '../core/org';
import { setLabelGlobal } from '../core/system-labels';
import { WorkforceAccessError } from '../core/workforce-access';
import type { SessionContext } from '../db/client';
import * as s from '../db/schema';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const HIRED = '2025-03-01', BEFORE = '2025-01-01', AFTER = '2026-01-01';
let b: Base, ctx: SessionContext, harbour: string, consumer: string, retail: string, marine: string, employee: string;

const unit = async (code: string, everywhere: boolean) => {
  const { id } = await createBusinessUnit(ctx, { companyId: b.companyId, code, name: `Fictional ${code}` });
  if (everywhere) await setLabelGlobal(ctx, { kind: 'business_unit', labelId: id, isGlobal: true });
  return id;
};
const hire = async (businessUnitId: string) => (await hireEmployee(ctx, {
  person: { fullName: 'Fictional Nadia Rahman', primaryEmail: `nadia-${randomUUID().slice(0, 8)}@fixture.invalid` },
  companyId: b.companyId, departmentId: b.deptA, businessUnitId, employmentType: 'full_time', hiredOn: HIRED,
})).employmentId;
/** A reviewed mapping, in use from `effectiveOn`. */
async function publish(effectiveOn: string, groups: Record<string, string>) {
  const checker = { ...ctx, userId: await createAppUser(b.tenantId, null, 'hr_admin') };
  const id = await prepareCompanyOrganisationRun(ctx, {
    kind: 'mapping', companyIds: Object.keys(groups), effectiveOn,
    changes: Object.entries(groups).map(([companyId, businessUnitId]) => ({ companyId, businessUnitId, parentCompanyId: null })),
  });
  const { run } = await companyOrganisationRunReport(checker, id);
  await decideCompanyOrganisationRun(checker, { id, digest: run.digest, approve: true, reason: 'Reviewed exact fictional scope and mapping' });
  let result = await processCompanyOrganisationRun(ctx, id);
  for (let i = 0; result.state === 'staging' && i < 20; i++) result = await processCompanyOrganisationRun(ctx, id);
  expect(result.state).toBe('published');
}
/** What the form is told for a company chosen on it. */
const shown = (companyId: string, as: SessionContext = ctx) => derivedOrganisationForForm(as, { employmentId: employee, companyId, asOf: HIRED });
const save = (companyId: string, changes: Parameters<typeof correctHireDetails>[1]['changes'] = {}, as: SessionContext = ctx) =>
  correctHireDetails(as, { employmentId: employee, changes, hireInformation: { companyId }, reason: 'Fictional original company was keyed incorrectly' });
const stored = () => owner.db.select({ companyId: s.assignment.companyId, businessUnitId: s.assignment.businessUnitId }).from(s.assignment)
  .where(and(eq(s.assignment.employmentId, employee), isNull(s.assignment.supersededAt))).orderBy(asc(s.assignment.validFrom));

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  ctx = adminCtx(b);
  await owner.db.update(s.company).set({ country: 'MY' }).where(eq(s.company.id, b.companyId));
  [{ id: harbour }] = await owner.db.insert(s.company).values({ tenantId: b.tenantId, legalName: 'Fictional Harbour Logistics Sdn Bhd', country: 'MY' }).returning({ id: s.company.id });
  await setLabelGlobal(ctx, { kind: 'department', labelId: b.deptA, isGlobal: true });
  consumer = await unit('CONSUMER', false);
  retail = await unit('RETAIL', true);
  marine = await unit('MARINE', true);
  employee = await hire(consumer);
});

describe('another company on Correct hire details: what is shown is what is saved', () => {
  it('a mapping covers both companies: the chosen company gives the Business Group', async () => {
    await publish(BEFORE, { [b.companyId]: retail, [harbour]: marine });
    expect(await shown(b.companyId), 'the recorded company').toMatchObject({ companyId: b.companyId, businessUnitId: retail, status: 'ready' });
    const answer = await shown(harbour);
    await save(harbour);
    expect(await stored(), 'saved for the chosen company').toEqual([{ companyId: harbour, businessUnitId: marine }]);
    expect(answer, 'shown for the chosen company').toMatchObject({ companyId: harbour, businessUnitId: marine, businessUnitName: 'MARINE', status: 'ready' });
  });

  it('the chosen company is not in the mapping: none is shown and none is saved', async () => {
    await publish(BEFORE, { [b.companyId]: retail });
    const answer = await shown(harbour);
    await save(harbour);
    expect(await stored()).toEqual([{ companyId: harbour, businessUnitId: null }]);
    expect(answer).toMatchObject({ companyId: harbour, businessUnitId: null, businessUnitName: null, status: 'pending' });
  });

  it('the mapping begins after the hire: the other company has none, and the first company gets its own back', async () => {
    await publish(AFTER, { [b.companyId]: retail, [harbour]: marine });
    expect(await shown(b.companyId), 'the recorded company keeps the stored one').toMatchObject({ companyId: b.companyId, businessUnitId: consumer, status: 'legacy', managed: true });
    const there = await shown(harbour);
    await save(harbour);
    expect((await stored())[0]).toEqual({ companyId: harbour, businessUnitId: null });
    expect(there).toMatchObject({ companyId: harbour, businessUnitId: null, businessUnitName: null, status: 'legacy', managed: true });

    const back = await shown(b.companyId);
    await save(b.companyId);
    expect((await stored())[0], 'the one it was recorded with there').toEqual({ companyId: b.companyId, businessUnitId: consumer });
    expect(back).toMatchObject({ companyId: b.companyId, businessUnitId: consumer, businessUnitName: 'CONSUMER', status: 'legacy', managed: true });
  });

  it('nothing is published: the choice of HR is saved for the chosen company', async () => {
    const answer = await shown(harbour);
    await save(harbour, { businessUnitId: marine });
    expect(await stored()).toEqual([{ companyId: harbour, businessUnitId: marine }]);
    expect(answer).toMatchObject({ companyId: harbour, status: 'legacy', managed: false });
  });

  it('nothing is published: a Business Group the chosen company cannot use is refused, not saved', async () => {
    await expect(save(harbour)).rejects.toThrow();
    expect(await stored()).toEqual([{ companyId: b.companyId, businessUnitId: consumer }]);
  });
});

describe('the later records a corrected Company is saved into', () => {
  it('are the ones the form names', async () => {
    await publish(BEFORE, { [b.companyId]: retail, [harbour]: marine });
    await setLabelGlobal(ctx, { kind: 'department', labelId: b.deptB, isGlobal: true });
    await createMovementEvent(ctx, { employmentId: employee, kind: 'transfer', effectiveDate: '2025-06-01', departmentId: b.deptB });
    const { informationLater } = await hireCorrectionFormView(ctx, employee);
    const taken = { carriesInto: [{ kind: 'transfer', effectiveDate: '2025-06-01' }], stoppedBy: null };
    expect(informationLater).toEqual({ companyId: taken, employmentType: taken });
    await save(harbour);
    expect(await stored(), 'the hire and the Transfer').toEqual([{ companyId: harbour, businessUnitId: marine }, { companyId: harbour, businessUnitId: marine }]);
  });
});

describe('a company the person may not maintain', () => {
  let scoped: SessionContext;
  beforeEach(async () => {
    await publish(BEFORE, { [b.companyId]: retail, [harbour]: marine });
    const userId = await createAppUser(b.tenantId, null, 'hr_admin');
    await owner.db.update(s.roleAssignment).set({ companyId: b.companyId }).where(eq(s.roleAssignment.appUserId, userId));
    scoped = { ...ctx, userId, grants: [{ role: 'hr_admin', companyId: b.companyId }] };
  });

  it('is not read, and is refused in the same words as a company that does not exist', async () => {
    expect(await shown(b.companyId, scoped), 'their own company').toMatchObject({ companyId: b.companyId, businessUnitId: retail });
    const refused = await shown(harbour, scoped).then((answer) => answer, (error: unknown) => error);
    const missing = await shown(randomUUID(), scoped).then((answer) => answer, (error: unknown) => error);
    expect(refused).toBeInstanceOf(WorkforceAccessError);
    expect(missing).toBeInstanceOf(WorkforceAccessError);
    expect((refused as Error).message).toBe((missing as Error).message);
  });

  it('is not saved', async () => {
    await expect(save(harbour, {}, scoped)).rejects.toThrow('You must maintain every company whose hire history this correction affects.');
    expect((await stored())[0]).toMatchObject({ companyId: b.companyId });
  });

  it('naming a company they maintain does not open an employee they do not', async () => {
    await save(harbour);
    await expect(shown(b.companyId, scoped)).rejects.toBeInstanceOf(WorkforceAccessError);
  });
});
