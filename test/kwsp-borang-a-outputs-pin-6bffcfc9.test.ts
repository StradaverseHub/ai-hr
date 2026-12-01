/**
 * Board 6bffcfc9 — THE BORANG A OUTPUTS ARE PINNED ACROSS THE READ'S REFACTOR.
 *
 * The board item factors the Borang A read (localization/my/borang-a.ts) so the form and the new Detail Listing
 * share one slip query and one fold. The coordinator's condition: the PDF, the text copy and the i-Akaun file for an
 * existing fixture are BYTE-IDENTICAL before and after. The digests below were measured on the code BEFORE the
 * refactor (origin/main 4afcf2a1fb, alpha-focused-checks run 46574867719 on commit 3a707c5bb2) and are asserted after it.
 *
 * Deterministic on purpose: the clock is fixed (only `Date` is faked; pdf-lib's creation date, Tarikh DiCetak and the
 * file's own date all read it), names and numbers are fixed, and nothing random reaches a document (employment ids are
 * dropped from the row digest). The BBCD rides the same read, so its PDF is pinned too. All names are fictional.
 */
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { adminCtx, closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { setCompanyStatutoryMY } from '../localization/my/company-statutory';
import { upsertCompanyStatutoryAuthority } from '../core/statutory-authority';
import { createAdditionalRun, createBatch, generatePayslips, setPayrollInput } from '../core/payroll';
import { reportPreview } from '../core/reporting';
import { borangAFrom, borangATextExport } from '../lib/borang-a';
import { renderBorangAPdf } from '../lib/borang-a-pdf';
import { borangBbcdFrom } from '../lib/borang-bbcd';
import { renderBorangBbcdPdf } from '../lib/borang-bbcd-pdf';
import { borangAFileEmployeesFrom, buildBorangAFile } from '../lib/kwsp-borang-a-file';

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const NOW = new Date('2026-08-12T02:00:00.000Z');

let b: Base;
beforeAll(async () => {
  await migrateTestDb();
});
afterAll(closeAll);

let seq = 0;
async function hire(p: { name: string; salary: number; ic: string; epfNumber: string; exempt?: boolean }) {
  seq += 1;
  const a = adminCtx(b);
  const E = await hireEmployee(a, {
    person: { fullName: p.name, primaryEmail: `pin_${seq}_${randomUUID().slice(0, 6)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    positionId: b.positionId,
    employmentType: 'full_time',
    hiredOn: '2024-03-01',
    employeeCode: `PIN-${String(seq).padStart(3, '0')}`,
  });
  await setCompensation(a, { employmentId: E.employmentId, basicSalary: p.salary, effectiveFrom: '2024-03-01' });
  await setStatutoryProfileMY(a, {
    personId: E.personId,
    icNumber: p.ic,
    epfNumber: p.epfNumber,
    taxCategory: 1,
    numChildren: 0,
    ...(p.exempt ? { epfMode: 'exempt' as const } : {}),
  });
  return E;
}

type Digests = Record<string, string>;

/** Every output a Borang A selection produces, digested. `file` only when the caller says the form is complete. */
async function outputs(label: string, runSeqs: number[] | undefined, withFile: boolean): Promise<Digests> {
  const r = await reportPreview(adminCtx(b), { companyId: b.companyId, reportId: 'my.borang-a', periodKey: '2026-07', runSeqs });
  const form = borangAFrom({ header: r.meta.formHeader, rows: r.rows });
  const rows = form.pages.flatMap((p) => p.rows);
  const out: Digests = {
    [`${label}.rows`]: sha(JSON.stringify({
      rows: r.rows.map(({ employmentId: _id, ...rest }) => rest),
      totals: r.totals,
      summary: r.meta.summary,
      notes: r.meta.notes,
      header: r.meta.formHeader,
      batchStatus: r.meta.batchStatus,
      readiness: r.readiness.map((x) => ({ name: x.name, missing: x.missing })),
    })),
    [`${label}.pdf`]: sha(await renderBorangAPdf(form, { logo: null })),
    [`${label}.text`]: sha(borangATextExport(form)),
    [`${label}.bbcd`]: sha(await renderBorangBbcdPdf(borangBbcdFrom(form), { logo: null })),
  };
  if (withFile) {
    out[`${label}.file`] = sha(
      buildBorangAFile({
        employer: { epfRefNo: form.employerRef, code: 'DSK', periodMonth: 8, periodYear: 2026 },
        employees: borangAFileEmployeesFrom(rows.map((x) => ({ ...x, ic: x.icNumber }))),
        batchNo: 1,
        trailerControlNumber: '',
      }),
    );
  }
  return out;
}

/**
 * Measured on the pre-refactor read: alpha-focused-checks run 46574867719 (commit 3a707c5bb2, this file alone on
 * origin/main 4afcf2a1fb). A digest that changes means a document changed: find out why before touching
 * this table, and never refresh it to make the suite pass.
 */
const PINNED: Digests = {
  'gaps.month.rows': '29309842904425531dcc1adda1949ec0509d46530b57e13e452934a98577d6a2',
  'gaps.month.pdf': 'be3d7281cc37eec8deb20b836a5f16a010a026be00d257210a0224958a23cde9',
  'gaps.month.text': '0a5df4c3931f4030af8d3bbd27cfb1e4487ccfc43c41613e7b6b74d3b366e22b',
  'gaps.month.bbcd': '837f93600244b9ce5669a99c5028fc0e4fe6199205f3894ad3ec3acb58b41728',
  'complete.month.rows': 'dff3b60b06a6f5845e734c09940394442890e396d90ff0604e58a34048979996',
  'complete.month.pdf': '042821003f0746f5c260a6747dbab9021388980565d2db78bdbe9ec040a9455b',
  'complete.month.text': '05f8bf497ccd8989aa9399813c089dfa72940308f227f89adfc064b419a260cc',
  'complete.month.bbcd': '837f93600244b9ce5669a99c5028fc0e4fe6199205f3894ad3ec3acb58b41728',
  'complete.month.file': '04a9ed397da5ca5883b1ed343644d7220ef7a5718494c18b01914a9a8494a95a',
  'complete.run1.rows': '0cbad108702fa395342a547a4e9d042b8a0f3bc4a18bb503981b8c8cc2850c22',
  'complete.run1.pdf': 'ad2fce595ab38d8a3dedc6314db5a66d82dba00cfee587294f406f7fee5afae4',
  'complete.run1.text': '120413f9a6ec091af5ea102fb87a76e41663e9eab7f3c45080e0d5efc862d76e',
  'complete.run1.bbcd': 'c5653073e0f1dff0813e46fdb5cbf70956fbc42e8d75e70beb786ed09a96734a',
  'complete.run1.file': 'fc2f71a5bfa412436ce04d2b68697161c6ba6508f114dfadac030b7ad9a2f28c',
  'complete.run2.rows': 'b8a17ef1339b540121c4e87743d080fb3545bd26a855b9191a2db697ab926169',
  'complete.run2.pdf': 'c0669d2ee058647cfacdbef2a3810c2f68a35c9e00613353f4a3ec29baca95ee',
  'complete.run2.text': 'e4ae7e4f10629a124e8c473c6aca72d3a556c23fc1a4370638846e6808cc4ae4',
  'complete.run2.bbcd': 'fcc40592396698836051432f04bc609892af5109465a6c864b6d5eab5528d3f7',
  'complete.run2.file': '129ce0ce282551687eb538ea6d477722f9f98b6a84adb8385bf0a2f4e33e2aa9',
};

describe('the Borang A outputs, before and after the read refactor (board 6bffcfc9)', () => {
  it('are byte-identical for a fixed fixture: gaps, the whole month and one payroll cycle', async () => {
    await resetDb();
    b = await seedBase();
    await setCompanyStatutoryMY(adminCtx(b), { companyId: b.companyId, epfEmployerNo: '019632261' });
    await owner.db
      .update(schema.company)
      .set({ addressLine1: 'Level 12, Menara Contoh', city: 'Kuala Lumpur', state: 'Wilayah Persekutuan', postcode: '50450' })
      .where(eq(schema.company.id, b.companyId));
    const rep = await hire({ name: 'CONTOH WAKIL BINTI SATU', salary: 5200, ic: '910416145530', epfNumber: '17955667' });
    await upsertCompanyStatutoryAuthority(adminCtx(b), {
      companyId: b.companyId,
      authority: 'epf',
      phone: '0123000000',
      email: 'wakil@fixture.test',
      signatoryPersonId: rep.personId,
    });
    const bonus = await hire({ name: 'CONTOH BONUS BIN DUA', salary: 4100, ic: '880808085555', epfNumber: '19807671' });
    const gap = await hire({ name: 'CONTOH TIADA AHLI', salary: 3300, ic: '900101015555', epfNumber: '' });
    await hire({ name: 'CONTOH DIKECUALIKAN', salary: 2800, ic: '920202025555', epfNumber: '18690645', exempt: true });

    await setModule(b.tenantId, 'multi_cycle_payroll', 'active');
    const a = await entitledCtx(b);
    const reg = await createBatch(a, { companyId: b.companyId, payPeriod: '2026-07' });
    await generatePayslips(a, { batchId: reg.batchId });
    const extra = await createAdditionalRun(a, { companyId: b.companyId, payPeriod: '2026-07', runType: 'bonus' });
    await setPayrollInput(a, { batchId: extra.batchId, employmentId: bonus.employmentId, overtimeAmount: 0, bonusAmount: 1500 });
    await generatePayslips(a, { batchId: extra.batchId });

    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
    let measured: Digests;
    try {
      measured = { ...(await outputs('gaps.month', undefined, false)) };
      // The gap closed: the same month is complete, so the upload file builds too.
      vi.useRealTimers();
      const [g] = await owner.db
        .select({ personId: schema.employment.personId })
        .from(schema.employment)
        .where(eq(schema.employment.id, gap.employmentId));
      await owner.db.update(schema.employeeStatutoryMy).set({ epfNumber: '20000001' }).where(eq(schema.employeeStatutoryMy.personId, g.personId));
      vi.useFakeTimers({ toFake: ['Date'], now: NOW });
      Object.assign(measured, await outputs('complete.month', undefined, true));
      Object.assign(measured, await outputs('complete.run1', [1], true));
      Object.assign(measured, await outputs('complete.run2', [2], true));
    } finally {
      vi.useRealTimers();
    }
    console.info('BORANG_A_OUTPUT_PIN', JSON.stringify(measured));
    expect(Object.keys(measured).length).toBe(19);
    expect(measured).toEqual(PINNED);
  }, 120_000);
});
