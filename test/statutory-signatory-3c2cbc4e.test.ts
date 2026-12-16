/**
 * Board 3c2cbc4e (plan revision 1) — THE AUTHORISED SIGNATORY, ACROSS THE COMPANIES AN ADMINISTRATOR MANAGES.
 *
 * Against the migrated database, with real authorized fixtures:
 *   1. the search (core/read.ts `searchSignatoryCandidates`): active employees of every company the caller
 *      administers payroll for, the edited company's first, one row per person, bounded; nothing for a company the
 *      caller does not administer, and nothing for an employee;
 *   2. the save rules (core/statutory-authority.ts): a NEWLY chosen signatory must be an active employee of any
 *      administered company; an UNCHANGED signatory who has left is kept only with "Keep this signatory for now",
 *      which the event records; the server checks on every save;
 *   3. the one shared owner (migration 9680): `app.statutory_signatory_officers` answers only an administrator of the
 *      company's payroll, names a signatory employed by a sister company with their position there, and its private
 *      helper is not executable by the application role;
 *   4. the forms that print the signatory — Borang A, CP39, the EA and CP22A — for a same-company and a
 *      cross-company signatory, for a group administrator and for a payroll administrator of the filing company only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { setCompanyStatutoryMY } from '../localization/my/company-statutory';
import { createBatch, generatePayslips } from '../core/payroll';
import { cp22aParticulars, employeeEaStatement, reportPreview } from '../core/reporting';
import { searchSignatoryCandidates } from '../core/read';
import {
  listSavedSignatories,
  SIGNATORY_INACTIVE_KEEP_MESSAGE,
  SIGNATORY_NOT_ACTIVE_MESSAGE,
  upsertCompanyStatutoryAuthority,
} from '../core/statutory-authority';

let b: Base;
beforeAll(async () => {
  await migrateTestDb();
});
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
});

/** An administrator of the filing company only (company-scoped HR administrator, who administers its payroll). */
const onlyFilingCompany = (): SessionContext => ({ ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: b.companyId }] });

/**
 * The filing company A (the base company) and a SISTER company B beside it, not below it, so an administrator of A
 * alone does not manage B. Aminah is an employee of A; Datuk Lim is a director employed by B only.
 */
async function world() {
  const a = adminCtx(b);
  const [sister] = await owner.db
    .insert(schema.company)
    .values({ tenantId: b.tenantId, legalName: 'Sister Holdings Sdn Bhd', country: 'MY' })
    .returning({ id: schema.company.id });
  const [board] = await owner.db
    .insert(schema.department)
    .values({ tenantId: b.tenantId, companyId: sister.id, name: 'Board' })
    .returning({ id: schema.department.id });
  const [director] = await owner.db
    .insert(schema.position)
    .values({ tenantId: b.tenantId, companyId: sister.id, title: 'Group Director' })
    .returning({ id: schema.position.id });
  const lim = await hireEmployee(a, {
    person: { fullName: 'Datuk Lim Signatory', primaryEmail: `lim_${randomUUID()}@sister.test` },
    companyId: sister.id,
    departmentId: board.id,
    positionId: director.id,
    employeeCode: 'GRP-0001',
    employmentType: 'full_time',
    hiredOn: '2020-01-01',
  });
  const aminah = await hireEmployee(a, {
    person: { fullName: 'Aminah Signatory', primaryEmail: `aminah_${randomUUID()}@filing.test` },
    companyId: b.companyId,
    departmentId: b.deptA,
    positionId: b.positionId, // seedBase titles this 'Executive'
    employeeCode: 'FIL-0001',
    employmentType: 'full_time',
    hiredOn: '2020-01-01',
  });
  await setStatutoryProfileMY(a, { personId: lim.personId, icNumber: '700101145001', taxCategory: 1, numChildren: 0 });
  await setStatutoryProfileMY(a, {
    personId: aminah.personId,
    icNumber: '800101145002',
    epfNumber: '17955668',
    taxNumber: 'SG23607354001',
    taxCategory: 1,
    numChildren: 0,
  });
  // Both are paid employees, so a payroll run of either company has nobody it must refuse to process.
  await setCompensation(a, { employmentId: lim.employmentId, basicSalary: 12000, effectiveFrom: '2020-01-01' });
  await setCompensation(a, { employmentId: aminah.employmentId, basicSalary: 6000, effectiveFrom: '2020-01-01' });
  const [filing] = await owner.db
    .select({ name: schema.company.legalName })
    .from(schema.company)
    .where(eq(schema.company.id, b.companyId));
  return { a, sister: sister.id, lim, aminah, filingName: filing.name };
}

describe('3c2cbc4e · the search', () => {
  it('finds active employees of every administered company, the edited company first, one row per person', async () => {
    const { a, sister, lim, aminah, filingName } = await world();
    // A leaver of the filing company is never offered.
    const leaver = await hireEmployee(a, {
      person: { fullName: 'Former Signatory', primaryEmail: `former_${randomUUID()}@filing.test` },
      companyId: b.companyId,
      departmentId: b.deptA,
      employmentType: 'full_time',
      hiredOn: '2020-01-01',
    });
    await owner.db.update(schema.employment).set({ terminatedOn: '2025-06-30' }).where(eq(schema.employment.id, leaver.employmentId));

    const rows = await searchSignatoryCandidates(a, { companyId: b.companyId, q: 'Signatory' });
    expect(rows.map((r) => r.personId)).toEqual([aminah.personId, lim.personId]);
    expect(rows[0]).toMatchObject({ employeeCode: 'FIL-0001', company: filingName, companyId: b.companyId, sameCompany: true, position: 'Executive' });
    expect(rows[1]).toMatchObject({
      employeeCode: 'GRP-0001',
      company: 'Sister Holdings Sdn Bhd',
      companyId: sister,
      sameCompany: false,
      position: 'Group Director',
      department: 'Board',
    });
    expect(['active', 'probation']).toContain(rows[1].status);
    expect(rows.some((r) => r.personId === leaver.personId), 'a leaver is not offered').toBe(false);
    // By Employee ID.
    expect((await searchSignatoryCandidates(a, { companyId: b.companyId, q: 'GRP-00' })).map((r) => r.personId)).toEqual([lim.personId]);
    // A LIKE wildcard typed by the administrator is text, not a pattern.
    expect(await searchSignatoryCandidates(a, { companyId: b.companyId, q: '%' })).toEqual([]);

    // A person employed by both companies appears once, as the edited company's employee.
    await owner.db.insert(schema.employment).values({
      tenantId: b.tenantId,
      companyId: b.companyId,
      personId: lim.personId,
      employeeCode: 'FIL-0002',
      hiredOn: '2021-01-01',
    });
    const both = await searchSignatoryCandidates(a, { companyId: b.companyId, q: 'Datuk Lim' });
    expect(both).toHaveLength(1);
    expect(both[0]).toMatchObject({ personId: lim.personId, companyId: b.companyId, sameCompany: true, employeeCode: 'FIL-0002' });
  });

  it('answers an administrator of one company with that company only, and nothing for another company', async () => {
    const { sister, aminah } = await world();
    const scoped = onlyFilingCompany();
    expect((await searchSignatoryCandidates(scoped, { companyId: b.companyId, q: 'Signatory' })).map((r) => r.personId)).toEqual([
      aminah.personId,
    ]);
    expect(await searchSignatoryCandidates(scoped, { companyId: sister, q: 'Signatory' })).toEqual([]);
  });

  it('answers an employee, an empty query and a malformed company with nothing', async () => {
    await world();
    const employee: SessionContext = { ...adminCtx(b), roles: ['employee'], grants: [{ role: 'employee', companyId: b.companyId }] };
    expect(await searchSignatoryCandidates(employee, { companyId: b.companyId, q: 'Signatory' })).toEqual([]);
    expect(await searchSignatoryCandidates(adminCtx(b), { companyId: b.companyId, q: '   ' })).toEqual([]);
    expect(await searchSignatoryCandidates(adminCtx(b), { companyId: 'not-a-company', q: 'Signatory' })).toEqual([]);
  });
});

describe('3c2cbc4e · the save rules', () => {
  it('accepts an active employee of another administered company, and refuses one outside the caller’s companies', async () => {
    const { a, lim } = await world();
    await expect(
      upsertCompanyStatutoryAuthority(onlyFilingCompany(), { companyId: b.companyId, authority: 'epf', signatoryPersonId: lim.personId }),
    ).rejects.toThrow(SIGNATORY_NOT_ACTIVE_MESSAGE);
    await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'epf', signatoryPersonId: lim.personId });
    const [row] = await owner.db
      .select({ signatory: schema.companyStatutoryAuthority.signatoryPersonId })
      .from(schema.companyStatutoryAuthority)
      .where(and(eq(schema.companyStatutoryAuthority.companyId, b.companyId), eq(schema.companyStatutoryAuthority.authority, 'epf')));
    expect(row.signatory).toBe(lim.personId);
    // The filing company's own administrator may keep editing the card with the sister company's director on it.
    await upsertCompanyStatutoryAuthority(onlyFilingCompany(), {
      companyId: b.companyId,
      authority: 'epf',
      signatoryPersonId: lim.personId,
      phone: '03-1111 2222',
    });
  });

  it('keeps an unchanged signatory who has left only on "Keep this signatory for now", and records it', async () => {
    const { a, aminah, lim } = await world();
    const { id } = await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'socso', signatoryPersonId: aminah.personId });
    await owner.db.update(schema.employment).set({ terminatedOn: '2025-06-30' }).where(eq(schema.employment.personId, aminah.personId));

    await expect(
      upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'socso', signatoryPersonId: aminah.personId, phone: '03-9999' }),
    ).rejects.toThrow(SIGNATORY_INACTIVE_KEEP_MESSAGE);
    await upsertCompanyStatutoryAuthority(a, {
      companyId: b.companyId,
      authority: 'socso',
      signatoryPersonId: aminah.personId,
      phone: '03-9999',
      keepInactiveSignatory: true,
    });
    const [kept] = await owner.db
      .select({ payload: schema.domainEvent.payload })
      .from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, id), eq(schema.domainEvent.eventType, 'company-statutory-authority.set')))
      .orderBy(desc(schema.domainEvent.sequence))
      .limit(1);
    expect(kept.payload).toMatchObject({ keptInactiveSignatory: true });

    // Choosing someone else, or clearing the box, needs no tick.
    await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'socso', signatoryPersonId: lim.personId });
    await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'socso', signatoryPersonId: null });
    // …and a leaver cannot be chosen anew, tick or not.
    await expect(
      upsertCompanyStatutoryAuthority(a, {
        companyId: b.companyId,
        authority: 'socso',
        signatoryPersonId: aminah.personId,
        keepInactiveSignatory: true,
      }),
    ).rejects.toThrow(SIGNATORY_NOT_ACTIVE_MESSAGE);
  });
});

describe('3c2cbc4e · the one shared signatory owner (migration 9680)', () => {
  it('describes each saved signatory wherever they work, without IC or e-mail, to the company’s administrators only', async () => {
    const { a, sister, lim, aminah, filingName } = await world();
    const [external] = await owner.db
      .insert(schema.person)
      .values({ tenantId: b.tenantId, fullName: 'External Company Secretary', primaryEmail: `ext_${randomUUID()}@sec.test` })
      .returning({ id: schema.person.id });
    await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'epf', signatoryPersonId: lim.personId });
    await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'lhdn', signatoryPersonId: aminah.personId });
    await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'socso', phone: '03-1' });
    // A person with no employment, stored through the FK the schema has always allowed.
    await owner.client`update company_statutory_authority set signatory_person_id = ${external.id} where company_id = ${b.companyId} and authority = 'socso'`;

    const expected = [
      { authority: 'epf', personId: lim.personId, name: 'Datuk Lim Signatory', employeeCode: 'GRP-0001', position: 'Group Director',
        companyName: 'Sister Holdings Sdn Bhd', sameCompany: false, active: true, employed: true },
      { authority: 'lhdn', personId: aminah.personId, name: 'Aminah Signatory', employeeCode: 'FIL-0001', position: 'Executive',
        companyName: filingName, sameCompany: true, active: true, employed: true },
      { authority: 'socso', personId: external.id, name: 'External Company Secretary', employeeCode: null, position: null,
        companyName: null, sameCompany: false, active: false, employed: false },
    ];
    expect(await listSavedSignatories(a, b.companyId)).toEqual(expected);
    // The filing company's own administrator sees the same, including the sister company's director.
    expect(await listSavedSignatories(onlyFilingCompany(), b.companyId)).toEqual(expected);
    // An administrator of the sister company only sees nothing of the filing company's configuration.
    const onlySister: SessionContext = { ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: sister }] };
    expect(await listSavedSignatories(onlySister, b.companyId)).toEqual([]);
    // Neither does an employee.
    const employee: SessionContext = { ...adminCtx(b), roles: ['employee'], grants: [{ role: 'employee', companyId: b.companyId }] };
    expect(await listSavedSignatories(employee, b.companyId)).toEqual([]);
  });

  it('keeps its per-person helper owner-only', async () => {
    const { lim } = await world();
    const [grants] = await owner.client<{ helper: boolean; projection: boolean; ea: boolean }[]>`
      select has_function_privilege('ai_hr_app', 'app.statutory_signatory_officer(uuid,uuid)', 'EXECUTE') as helper,
        has_function_privilege('ai_hr_app', 'app.statutory_signatory_officers(uuid)', 'EXECUTE') as projection,
        has_function_privilege('ai_hr_app', 'app.ea_signatory(uuid,uuid,text)', 'EXECUTE') as ea`;
    expect(grants).toEqual({ helper: false, projection: true, ea: true });
    // The query wrapper re-throws as "Failed query: …" with the Postgres error as its cause (42501 = insufficient_privilege).
    const err = await withTenant(adminCtx(b), (tx) =>
      tx.execute(sql`select * from app.statutory_signatory_officer(${b.companyId}::uuid, ${lim.personId}::uuid)`),
    ).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err, 'the application role cannot call the private helper').toBeTruthy();
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    expect(cause?.code === '42501' || /permission denied/i.test(`${cause?.message ?? ''} ${(err as Error).message}`)).toBe(true);
  });
});

describe('3c2cbc4e · the forms print the shared owner’s answer', () => {
  /** A paid employee of the filing company, one processed July 2026 run, and the employer numbers both forms need. */
  async function payroll(a: SessionContext) {
    await setCompanyStatutoryMY(a, { companyId: b.companyId, epfEmployerNo: '019632261', lhdnEmployerNo: 'E 908915-10' });
    const payee = await hireEmployee(a, {
      person: { fullName: 'Payee Bin Satu', primaryEmail: `payee_${randomUUID()}@filing.test` },
      companyId: b.companyId,
      departmentId: b.deptA,
      positionId: b.positionId,
      employmentType: 'full_time',
      hiredOn: '2024-03-01',
    });
    await setCompensation(a, { employmentId: payee.employmentId, basicSalary: 4000, effectiveFrom: '2024-03-01' });
    await setStatutoryProfileMY(a, {
      personId: payee.personId,
      icNumber: '860208105128',
      epfNumber: '17955667',
      taxNumber: 'SG23607354000',
      taxCategory: 1,
      numChildren: 0,
    });
    const batch = await createBatch(a, { companyId: b.companyId, payPeriod: '2026-07' });
    await generatePayslips(a, { batchId: batch.batchId });
    return payee;
  }
  const header = async (ctx: SessionContext, reportId: 'my.borang-a' | 'my.cp39') =>
    (await reportPreview(ctx, { companyId: b.companyId, reportId, periodKey: '2026-07' })).meta.formHeader!;

  it('Borang A and CP39: a same-company and a cross-company signatory, for both administrators', async () => {
    const { a, lim, aminah } = await world();
    await payroll(a);
    await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'epf', signatoryPersonId: lim.personId });
    await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'lhdn', signatoryPersonId: aminah.personId });
    for (const ctx of [a, onlyFilingCompany()]) {
      const borangA = await header(ctx, 'my.borang-a');
      // Before 9680 the position was blank for a signatory employed elsewhere, and so was the name for an
      // administrator of the filing company only (the person was outside their row security).
      expect([borangA.repName, borangA.repIc, borangA.repPosition]).toEqual(['Datuk Lim Signatory', '700101145001', 'Group Director']);
      const cp39 = await header(ctx, 'my.cp39');
      expect([cp39.preparerName, cp39.preparerIc, cp39.preparerPosition]).toEqual(['Aminah Signatory', '800101145002', 'Executive']);
    }
    // The same person on both bodies prints the same block on both forms.
    await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'lhdn', signatoryPersonId: lim.personId });
    for (const ctx of [a, onlyFilingCompany()]) {
      const cp39 = await header(ctx, 'my.cp39');
      expect([cp39.preparerName, cp39.preparerIc, cp39.preparerPosition]).toEqual(['Datuk Lim Signatory', '700101145001', 'Group Director']);
    }
  }, 120_000);

  it('the EA: a same-company and a cross-company signatory, for both administrators and the employee', async () => {
    const { a, lim, aminah } = await world();
    const payee = await payroll(a);
    await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'lhdn', signatoryPersonId: aminah.personId });
    for (const ctx of [a, onlyFilingCompany()]) {
      const ea = await employeeEaStatement(ctx, { employmentId: payee.employmentId, year: '2026' });
      expect([ea!.employer.officerName, ea!.employer.officerPosition]).toEqual(['Aminah Signatory', 'Executive']);
    }
    await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'lhdn', signatoryPersonId: lim.personId });
    for (const ctx of [a, onlyFilingCompany()]) {
      const ea = await employeeEaStatement(ctx, { employmentId: payee.employmentId, year: '2026' });
      // Before 9680 the EA printed no designation for a signatory employed by a sister company.
      expect([ea!.employer.officerName, ea!.employer.officerPosition]).toEqual(['Datuk Lim Signatory', 'Group Director']);
    }
  }, 120_000);

  it('CP22A: a same-company and a cross-company signatory, for both administrators', async () => {
    const { a, lim, aminah } = await world();
    const payee = await payroll(a);
    // The leaver the form is for (set directly, as r413 does: CP22A is about the leaving, not the termination flow).
    await owner.db
      .update(schema.employment)
      .set({ terminatedOn: '2026-07-31', terminationType: 'voluntary' })
      .where(eq(schema.employment.id, payee.employmentId));
    await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'lhdn', signatoryPersonId: aminah.personId });
    for (const ctx of [a, onlyFilingCompany()]) {
      const cp22a = (await cp22aParticulars(ctx, { employmentId: payee.employmentId }))!;
      expect(cp22a.officer).toMatchObject({ name: 'Aminah Signatory', designation: 'Executive' });
      expect(cp22a.officer.email).toMatch(/^aminah_/);
    }
    await upsertCompanyStatutoryAuthority(a, { companyId: b.companyId, authority: 'lhdn', signatoryPersonId: lim.personId });
    for (const ctx of [a, onlyFilingCompany()]) {
      const cp22a = (await cp22aParticulars(ctx, { employmentId: payee.employmentId }))!;
      expect(cp22a.officer).toMatchObject({ name: 'Datuk Lim Signatory', designation: 'Group Director' });
      expect(cp22a.officer.email).toMatch(/^lim_/);
    }
  }, 120_000);
});
