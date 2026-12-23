/**
 * r415 (item 79f3f64d, step 3) — `cp21Particulars`, the read behind the CP21, against a real payroll; the
 * routes and the event screen that reach it; and the proof that the CP22A and EA outputs did not move.
 *
 * THE FIXTURE IS TWO YEARS AND A DRAFT SLIP, because each way the year's sums can be wrong needs its own
 * slip to be wrong ON:
 *   2025-12 processed     — the PREVIOUS year: must not count.
 *   2026-01..03 processed — the year so far: must count.
 *   2026-04 DRAFT         — not yet processed: must not count ("processed payslips only").
 *   2026-05 processed     — AFTER the departure month (or after today): must not count.
 * Every slip's statutory pcb / zakat / epfEmployee is stamped to a distinct figure, so a wrongly included
 * slip shows up as a wrong total rather than as a coincidence.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { PDFDocument } from 'pdf-lib';
import * as schema from '../db/schema';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { createBatch, generatePayslips } from '../core/payroll';
import { upsertCompanyStatutoryAuthority } from '../core/statutory-authority';
import {
  CP21_ESOS_ITEM,
  activeStaff,
  complianceWorklist,
  cp21LinesFrom,
  cp21Particulars,
  cp22aParticulars,
  employeeEaStatement,
} from '../core/reporting';
import { renderCp22aPdf } from '../lib/cp22a-pdf';
import { todayInKualaLumpur } from '../lib/hr-date';
import { MY_OFFICIAL_ARTWORK, MY_PLANNED_FORMS, MY_STATUTORY_LINKS } from '../localization/my/reports';

let scope: { s: SessionContext; scopeIds: string[] };
vi.mock('@/lib/scope', () => ({ scopedAdmin: vi.fn(async () => scope) }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (k: string, v?: Record<string, unknown>) => (v ? `${k}:${JSON.stringify(v)}` : k),
  getLocale: async () => 'en',
}));

import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { GET as pdfGET } from '../app/payroll/cp21/[employmentId]/pdf/route';
import Cp21PreviewPage from '../app/payroll/cp21/[employmentId]/preview/page';
import EventPage from '../app/payroll/statutory-forms/event/page';
import { GET as continueGET } from '../app/payroll/statutory-forms/event/continue/route';

const ROOT = path.resolve(__dirname, '..');
const BASELINE = 'f6a540b0';
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const STAMP: Record<string, { pcb: number; zakat: number; epf: number }> = {
  '2025-12': { pcb: 7000, zakat: 700, epf: 7700 },
  '2026-01': { pcb: 100, zakat: 10, epf: 550 },
  '2026-02': { pcb: 200, zakat: 20, epf: 551 },
  '2026-03': { pcb: 300, zakat: 30, epf: 552 },
  '2026-04': { pcb: 4000, zakat: 400, epf: 4400 },
  '2026-05': { pcb: 5000, zakat: 500, epf: 5500 },
};
const PROCESSED = new Set(['2025-12', '2026-01', '2026-02', '2026-03', '2026-05']);

const thrown = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  return 'did not throw';
};

const stable = async (bytes: Uint8Array): Promise<string> => {
  const doc = await PDFDocument.load(bytes);
  doc.setCreationDate(new Date(0));
  doc.setModificationDate(new Date(0));
  return Buffer.from(await doc.save({ useObjectStreams: false })).toString('latin1');
};

let base: Base;
let employmentId: string;
let personId: string;

beforeAll(async () => {
  await migrateTestDb();
});
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
  const a = adminCtx(base);
  await owner.db.insert(schema.companyStatutoryMy).values({ tenantId: base.tenantId, companyId: base.companyId, lhdnEmployerNo: 'E 1234567890' });
  const e = await hireEmployee(a, {
    person: { fullName: 'Lim Wei Ming', primaryEmail: `weiming_${randomUUID()}@acme.test` },
    companyId: base.companyId,
    departmentId: base.deptA,
    positionId: base.positionId,
    employmentType: 'full_time',
    hiredOn: '2025-01-01',
  });
  employmentId = e.employmentId;
  personId = e.personId;
  await owner.db.update(schema.person).set({ nationality: 'Malaysian', dateOfBirth: '1990-01-01' }).where(eq(schema.person.id, personId));
  await setCompensation(a, { employmentId, basicSalary: 5000, effectiveFrom: '2025-01-01' });
  await setStatutoryProfileMY(a, { personId, icNumber: '900101101234', taxNumber: 'IG12345678090', taxCategory: 1, numChildren: 2 });
  for (const period of Object.keys(STAMP)) {
    const batch = await createBatch(a, { companyId: base.companyId, payPeriod: period });
    await generatePayslips(a, { batchId: batch.batchId });
    const st = STAMP[period];
    await owner.db
      .update(schema.payslip)
      .set({
        statutory: sql`coalesce(${schema.payslip.statutory}, '{}'::jsonb) || ${JSON.stringify({ pcb: st.pcb, zakat: st.zakat, epfEmployee: st.epf })}::jsonb`,
      })
      .where(and(eq(schema.payslip.batchId, batch.batchId), eq(schema.payslip.employmentId, employmentId)));
    await owner.db
      .update(schema.payrollBatch)
      .set({ status: PROCESSED.has(period) ? 'processed' : 'draft' })
      .where(eq(schema.payrollBatch.id, batch.batchId));
  }
  scope = { s: a, scopeIds: [base.companyId] };
});

describe('r415 · cp21Particulars — the year so far, from processed payroll, up to the departure month', () => {
  /**
   * NON-VACUITY: drop `processedOnly: true` from `lhdnYearSoFar`'s eaStatement call → D2 becomes 4600 (the
   * April draft counts); pass `today.slice(0, 7)` instead of `anchor.slice(0, 7)` as throughPeriod with
   * today 2026-06-10 → 5600 (May counts) on the first case.
   */
  it('sums D2 / D3 / D4 over 2026-01..03 only when leaving in April — not last year, not the draft, not May', async () => {
    const p = (await cp21Particulars(adminCtx(base), { employmentId, today: '2026-06-10', departureDate: '2026-04-15' }))!;
    expect(p).not.toBeNull();
    expect(p.year).toBe('2026');
    expect(p.deductions).toEqual({ pcb: 600, zakat: 60, epf: 1653 });
    expect(p.pay.from).toBe('2026-01-01');
    expect(p.pay.to).toBe('2026-03-31');
  });

  it('without a departure date, counts up to today’s month — May included once it is processed and past', async () => {
    const early = (await cp21Particulars(adminCtx(base), { employmentId, today: '2026-03-25' }))!;
    expect(early.deductions).toEqual({ pcb: 600, zakat: 60, epf: 1653 });
    const later = (await cp21Particulars(adminCtx(base), { employmentId, today: '2026-06-10' }))!;
    expect(later.deductions).toEqual({ pcb: 5600, zakat: 560, epf: 7153 });
    expect(later.pay.to).toBe('2026-05-31');
  });

  /** NON-VACUITY: pass `capAt: null` from cp21Particulars and this returns 2026-04-30. */
  it('caps "hingga" at the typed departure date once the departure month is processed', async () => {
    await owner.db
      .update(schema.payrollBatch)
      .set({ status: 'processed' })
      .where(and(eq(schema.payrollBatch.companyId, base.companyId), eq(schema.payrollBatch.payPeriod, '2026-04')));
    const p = (await cp21Particulars(adminCtx(base), { employmentId, today: '2026-06-10', departureDate: '2026-04-15' }))!;
    expect(p.pay.to).toBe('2026-04-15');
    expect(p.deductions!.pcb).toBe(4600);
  });

  it('takes the year from the departure date — a departure next year with nothing processed is blank', async () => {
    const p = (await cp21Particulars(adminCtx(base), { employmentId, today: '2026-06-10', departureDate: '2027-01-20' }))!;
    expect(p.year).toBe('2027');
    expect(p.pay).toEqual({ from: null, to: null, lines: {}, line11Items: [] });
    expect(p.deductions).toEqual({ pcb: null, zakat: null, epf: null });
  });

  it('takes line 1 from the EA engine over the same slips, and leaves unmapped lines out (blank)', async () => {
    const p = (await cp21Particulars(adminCtx(base), { employmentId, today: '2026-06-10', departureDate: '2026-04-15' }))!;
    const slips = await owner.db
      .select({ basic: schema.payslip.basicSalary, ot: schema.payslip.overtimePay, period: schema.payrollBatch.payPeriod })
      .from(schema.payslip)
      .innerJoin(schema.payrollBatch, eq(schema.payrollBatch.id, schema.payslip.batchId))
      .where(eq(schema.payslip.employmentId, employmentId));
    const expected = slips
      .filter((s) => ['2026-01', '2026-02', '2026-03'].includes(s.period))
      .reduce((n, s) => n + Number(s.basic) + Number(s.ot ?? 0), 0);
    expect(expected).toBeGreaterThan(0);
    expect(p.pay.lines[1]).toBeCloseTo(expected, 2);
    expect(Object.keys(p.pay.lines).sort()).toEqual(['1', '3', '6']);
    expect(p.pay.line11Items).toEqual([]);
  });

  /** The line-6 rule, CP22A's, through the shared derivation. NON-VACUITY: drop `bearsTax` from the call → fails. */
  it('leaves line 6 blank when the employer bears the tax and no pay item carries it; A17 says Ya', async () => {
    const before = (await cp21Particulars(adminCtx(base), { employmentId, today: '2026-03-25' }))!;
    expect(before.employee.taxBorneByEmployer).toBe(false);
    expect(before.pay.lines[6]).not.toBeUndefined();
    await owner.db.update(schema.employeeStatutoryMy).set({ employerBearsTax: true }).where(eq(schema.employeeStatutoryMy.personId, personId));
    const p = (await cp21Particulars(adminCtx(base), { employmentId, today: '2026-03-25' }))!;
    expect(p.employee.taxBorneByEmployer).toBe(true);
    expect(p.pay.lines[6]).toBeUndefined();
  });

  /**
   * CP21 [Pin.1/2025] has no share-scheme line and its line 11 is CP22A's line 12. NON-VACUITY: drop the
   * `pay.esos` term from `cp21LinesFrom` and the first case fails (575 → 75); map CP22A's 10/11 across and
   * the second fails (a line with no source would appear).
   */
  it('renumbers CP22A’s lines onto CP21’s: 12 + ESOS → 11, named; absent stays absent; a zero stays a zero', () => {
    const full = cp21LinesFrom({ lines: { 1: 100, 3: 0, 6: 5, 12: 75 }, line12Items: ['Tunggakan gaji'], esos: 500 });
    expect(full.lines).toEqual({ 1: 100, 3: 0, 6: 5, 11: 575 });
    expect(full.line11Items).toEqual(['Tunggakan gaji', CP21_ESOS_ITEM]);
    const bare = cp21LinesFrom({ lines: { 1: 100 }, line12Items: [], esos: null });
    expect(bare).toEqual({ lines: { 1: 100 }, line11Items: [] });
    const esosOnly = cp21LinesFrom({ lines: { 1: 1 }, line12Items: [], esos: 0 });
    expect(esosOnly.lines[11], 'a mapped ESOS item that paid nothing is a fact, 0.00').toBe(0);
    expect(esosOnly.line11Items).toEqual([]);
  });

  it('fills the identity boxes from the records CP22 reads: IC, TIN, E number, nationality, title, joining date', async () => {
    const p = (await cp21Particulars(adminCtx(base), { employmentId, today: '2026-03-25' }))!;
    expect(p.employee.icNo).toBe('900101101234');
    expect(p.employee.taxNo).toBe('IG12345678090');
    expect(p.employer.eNumber).toBe('E 1234567890');
    expect(p.employee.citizen).toBe('Malaysian');
    expect(p.employee.dateOfBirth).toBe('1990-01-01');
    expect(p.employee.commencementDate).toBe('2025-01-01');
    const [pos] = await owner.db.select({ title: schema.position.title }).from(schema.position).where(eq(schema.position.id, base.positionId));
    expect(p.employee.natureOfEmployment).toBe(pos.title);
  });

  /**
   * A4 — the configured scheme: employment_tax_selection_my first, else the legacy profile.
   * NON-VACUITY: read only employee_statutory_my.tax_residency and the third case fails (the selection's
   * non_resident is ignored).
   */
  it('reads A4 from the configured tax scheme — resident Ya, non-resident Tidak, the selection winning', async () => {
    const a = adminCtx(base);
    expect((await cp21Particulars(a, { employmentId }))!.employee.resident).toBe(true);
    await owner.db.update(schema.employeeStatutoryMy).set({ taxResidency: 'non_resident', isResident: false }).where(eq(schema.employeeStatutoryMy.personId, personId));
    await owner.db.delete(schema.employmentTaxSelectionMy).where(eq(schema.employmentTaxSelectionMy.employmentId, employmentId));
    expect((await cp21Particulars(a, { employmentId }))!.employee.resident).toBe(false);
    await owner.db.update(schema.employeeStatutoryMy).set({ taxResidency: 'resident', isResident: true }).where(eq(schema.employeeStatutoryMy.personId, personId));
    await owner.db.insert(schema.employmentTaxSelectionMy).values({
      tenantId: base.tenantId,
      employmentId,
      companyId: base.companyId,
      scheme: 'non_resident',
      transitionState: 'resolved',
      source: 'explicit',
      provenance: { reason: 'test', declarationIds: [] },
    });
    expect((await cp21Particulars(a, { employmentId }))!.employee.resident).toBe(false);
    await owner.db.update(schema.employmentTaxSelectionMy).set({ scheme: 'knowledge_worker', version: sql`${schema.employmentTaxSelectionMy.version} + 1` }).where(eq(schema.employmentTaxSelectionMy.employmentId, employmentId));
    expect((await cp21Particulars(a, { employmentId }))!.employee.resident).toBe(true);
  });

  it('leaves A4 and A17 blank (null) when there is no statutory record and no selection', async () => {
    await owner.db.delete(schema.employmentTaxSelectionMy).where(eq(schema.employmentTaxSelectionMy.employmentId, employmentId));
    await owner.db.delete(schema.employeeStatutoryMy).where(eq(schema.employeeStatutoryMy.personId, personId));
    const p = (await cp21Particulars(adminCtx(base), { employmentId }))!;
    expect(p).not.toBeNull();
    expect(p.employee.resident).toBeNull();
    expect(p.employee.taxBorneByEmployer).toBeNull();
  });

  it('signs section E with the company’s LHDN signatory when one is set, else leaves it blank for an admin with no person', async () => {
    const a = adminCtx(base);
    expect((await cp21Particulars(a, { employmentId }))!.officer).toEqual({ name: null, designation: null, email: null });
    const officer = await hireEmployee(a, {
      person: { fullName: 'Siti Officer', primaryEmail: `siti_${randomUUID()}@acme.test` },
      companyId: base.companyId,
      departmentId: base.deptA,
      positionId: base.positionId,
      employmentType: 'full_time',
      hiredOn: '2020-01-01',
    });
    await upsertCompanyStatutoryAuthority(a, { companyId: base.companyId, authority: 'lhdn', signatoryPersonId: officer.personId });
    const signed = (await cp21Particulars(a, { employmentId }))!;
    expect(signed.officer.name).toBe('Siti Officer');
    expect(signed.officer.email).toMatch(/^siti_/);
  });

  it('is still a CP21 for someone with a leaving date (they may still be leaving the country)', async () => {
    await owner.db.update(schema.employment).set({ terminatedOn: '2026-04-20', terminationType: 'voluntary' }).where(eq(schema.employment.id, employmentId));
    expect(await cp21Particulars(adminCtx(base), { employmentId })).not.toBeNull();
  });
});

describe('r415 · CP22A and the EA did not move — the base commit’s own read, run on the same payroll', () => {
  /**
   * The base commit's core/reporting.ts is written beside the current one (so its relative imports resolve
   * to this tree's modules) and imported as it stood. Its cp22aParticulars and employeeEaStatement and
   * this branch's are run on the same record. Equal objects, and byte-identical CP22A PDFs.
   * NON-VACUITY: drop the `capAt` cap in lhdnYearSoFar (`const to = periodEnd;`) and the "April processed"
   * comparison fails; skip the line-6 rule there and the "employer bears tax" comparison fails.
   */
  it('cp22aParticulars, its rendered PDF and the EA are identical to the base commit’s', async () => {
    const tmp = path.join(ROOT, 'core', `__r415_baseline_reporting_${process.pid}.ts`);
    fs.writeFileSync(tmp, execFileSync('git', ['show', `${BASELINE}:core/reporting.ts`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }));
    try {
      const then = (await import(tmp)) as typeof import('../core/reporting');
      const a = adminCtx(base);
      // A leaver with a death and a retirement exercised elsewhere; here a resignation in April, before and after
      // the April payroll is processed (the "hingga" cap), and with the employer bearing the tax (line 6).
      await owner.db.update(schema.employment).set({ terminatedOn: '2026-04-20', terminationType: 'voluntary' }).where(eq(schema.employment.id, employmentId));
      const template = new Uint8Array(fs.readFileSync(path.join(ROOT, 'public', 'forms', 'cp22a-pin-1-2023.pdf')));
      const compare = async (label: string) => {
        const now = await cp22aParticulars(a, { employmentId, today: '2026-03-25' });
        const old = await then.cp22aParticulars(a, { employmentId, today: '2026-03-25' });
        expect(now, label).not.toBeNull();
        expect(now, label).toEqual(old);
        const [x, y] = await Promise.all([renderCp22aPdf(template, now!), renderCp22aPdf(template, old!)]);
        const [sx, sy] = [await stable(x), await stable(y)];
        expect(sx.length, label).toBeGreaterThan(100_000);
        expect(sx === sy, label).toBe(true);
        for (const year of ['2025', '2026']) {
          expect(await employeeEaStatement(a, { employmentId, year }), `${label} EA ${year}`).toEqual(
            await then.employeeEaStatement(a, { employmentId, year }),
          );
        }
      };
      await compare('resigned, April draft');
      await owner.db.update(schema.payrollBatch).set({ status: 'processed' }).where(and(eq(schema.payrollBatch.companyId, base.companyId), eq(schema.payrollBatch.payPeriod, '2026-04')));
      await compare('April processed (hingga capped)');
      await owner.db.update(schema.employeeStatutoryMy).set({ employerBearsTax: true }).where(eq(schema.employeeStatutoryMy.personId, personId));
      await compare('employer bears tax (line 6)');
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    expect(fs.existsSync(tmp)).toBe(false);
  });

  /**
   * The EA projection is `eaStatement` plus its routing, non-cash, reporting and stored-payslip-line
   * readers. The payroll calculation owner evolves independently; the preceding real-payroll comparison
   * pins the legacy CP22A/EA output instead of freezing the entire kernel. reports.ts is held by its
   * own SLICE, found and long; projection leaves by whole file. lib/ea-pdf.ts changed in one comment.
   */
  it('the EA financial body and PDF remain byte-identical; Mine only adds its guarded read snapshot', () => {
    const show = (f: string) => execFileSync('git', ['show', `${BASELINE}:${f}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
    // 929ea296 (PR126) appends ONE helper to ea-routing.ts: the pre-correction EA contribution of an issued
    // payslip, so a tax-basis correction can be swapped in. Everything before it stays byte-identical.
    const eaRoutingAddition = `
/** The exact pre-correction contribution already included in the report's selected routing mode. */
export function eaIncomePartsForSource(source:{basic:unknown;overtime:unknown;bonus:unknown;allowance:unknown;statutory:unknown},exempt:number,mapping:ReadonlyMap<string,string|null>,targets:Readonly<Record<string,EaField>>,routingActive:boolean):Partial<Record<EaField,number>>{
 const lines=(source.statutory as {componentLines?:StoredComponentLine[]}|null)?.componentLines??[];
 const parts:Partial<Record<EaField,number>>={grossSalary:Number(source.basic??0)+Number(source.overtime??0),bonus:Number(source.bonus??0),allowances:Number(source.allowance??0)-exempt};
 for(const [field,amount]of Object.entries(accumulateEaRouting(lines,mapping,targets,routingActive).deltas))parts[field as EaField]=(parts[field as EaField]??0)+(amount??0);
 return parts;
}
`;
    for (const f of ['localization/my/ea-routing.ts', 'localization/my/ea-noncash.ts', 'localization/my/ea-reporting.ts', 'core/payslip-earning-lines.ts']) {
      const now = fs.readFileSync(path.join(ROOT, f), 'utf8');
      expect(now.length, f).toBeGreaterThan(1000);
      const unchanged = f === 'localization/my/ea-routing.ts' && now.endsWith(eaRoutingAddition) ? now.slice(0, -eaRoutingAddition.length) : now;
      if(f==='core/payslip-earning-lines.ts'){
        // Approved940ea724 adds display-category/quantity readers. Keep its entire finite delta
        // pinned and prove the prior source was exactly the CP21 financial baseline.
        const approved='940ea7246e44900b58f0d1c9671f08aee254d331';
        const gitSource=(ref:string)=>execFileSync('git',['show',`${ref}:${f}`],{cwd:ROOT,encoding:'utf8',maxBuffer:1<<26});
        expect(gitSource(approved+'^')).toBe(show(f));
        const payrollDisplay = gitSource('e895de97d49738068d9009c00413441447607892');
        const addedStart = payrollDisplay.indexOf('export type PayslipQuantitySource =');
        const addedEnd = payrollDisplay.indexOf('/** Descriptive transaction quantity', addedStart);
        expect(addedStart).toBeGreaterThan(0);
        expect(addedEnd).toBeGreaterThan(addedStart);
        const displayAddition = payrollDisplay.slice(addedStart, addedEnd);
        expect(payrollDisplay.replace(displayAddition, '')).toBe(gitSource(approved));
        const followup = gitSource('211e4aa36');
        const overtimeReader = (source: string) => {
          const start = source.indexOf('export function payslipOvertimeLines(');
          const end = source.indexOf('\n}\n', start);
          expect(start).toBeGreaterThanOrEqual(0);
          expect(end).toBeGreaterThan(start);
          return source.slice(start, end + 2);
        };
        // 2026-11-13 (deduction grouping, owner-approved payslip display change): restorePayItemQuantities
        // restores a keyed day count for every deduction code, not only ABSENT. Its only callers are the
        // payslip overtime/deduction display readers — outside EA's financial path. Undo exactly that one
        // edit (it must occur once) and the rest of the file must still match the pinned history byte-for-byte.
        const groupingNow = `    // 2026-11-13 — every deduction code, not only ABSENT: a keyed unpaid-leave day count (unit 'days') is
    // restored the same way, so a grouped row can say "3 days". A bare null unit is still ABSENT-only below.
    if (!code) continue;`;
        const groupingWas = `    if (!code || (kind === 'deduction' && code !== 'ABSENT')) continue;`;
        // 2026-12-17 — 0f4f9b77 (PR 560, owner-approved Minutes input type): a keyed Minutes quantity is carried for the
        // payslip display only. It widens PayItemInputQuantity['unit'], adds the unit-word mapping every renderer shares,
        // and lets storedInputQuantity accept 'minutes'. No EA file reads inputQuantity or the unit word; no amount moves.
        // Undo exactly those three edits (each must occur once) and the rest of the file must match the pinned history.
        const minutesEdits: Array<[string, string]> = [
          [
            [
              '/** A pay item as a renderer needs it: its own code, its own description, and what it contributed.',
              ' *  0f4f9b77 — a keyed Minutes quantity is carried as minutes, exactly as keyed; it is never read as hours. */',
              "export type PayItemInputQuantity = { qty: number; unit: 'hours' | 'days' | 'qty' | 'units' | 'amount' | 'minutes' | null };",
              '',
            ].join('\n'),
            [
              '/** A pay item as a renderer needs it: its own code, its own description, and what it contributed. */',
              "export type PayItemInputQuantity = { qty: number; unit: 'hours' | 'days' | 'qty' | 'units' | 'amount' | null };",
              '',
            ].join('\n'),
          ],
          [
            [
              '/** The payslip word printed after a line\'s quantity ("10 hours", "2 days", "90 minutes"), as the label key every',
              ' *  renderer resolves from its own catalogue (`me.payslip.*` on screen, PayslipPdfLabels in the document). Null for a',
              ' *  bare count (Qty, Units, a `qty_rate` detail), which is printed with no unit word, exactly as before. One mapping, so',
              ' *  the payslip screen, the History panel and the PDF cannot name a quantity differently. */',
              "export type PayItemQuantityUnitWord = 'hourUnit' | 'hoursUnit' | 'dayUnit' | 'daysUnit' | 'minuteUnit' | 'minutesUnit';",
              'export function payItemQuantityUnitWord(q: { qty: number; unit: string | null }): PayItemQuantityUnitWord | null {',
              '  const one = q.qty === 1;',
              "  if (q.unit === 'hours') return one ? 'hourUnit' : 'hoursUnit';",
              "  if (q.unit === 'days') return one ? 'dayUnit' : 'daysUnit';",
              "  if (q.unit === 'minutes') return one ? 'minuteUnit' : 'minutesUnit';",
              '  return null;',
              '}',
              '',
              '',
            ].join('\n'),
            '',
          ],
          [
            "  if (input.unit != null && !['hours','days','qty','units','amount','minutes'].includes(String(input.unit))) return null;",
            "  if (input.unit != null && !['hours','days','qty','units','amount'].includes(String(input.unit))) return null;",
          ],
        ];
        let beforeMinutes = unchanged;
        for (const [nowText, wasText] of minutesEdits) {
          expect(beforeMinutes.split(nowText).length).toBe(2);
          beforeMinutes = beforeMinutes.replace(nowText, () => wasText);
        }
        expect(beforeMinutes.split(groupingNow).length).toBe(2);
        const beforeGrouping = beforeMinutes.replace(groupingNow, groupingWas);
        // The follow-up changes only the overtime presentation reader, outside EA's financial path.
        expect(beforeGrouping.replace(overtimeReader(followup), overtimeReader(payrollDisplay))).toBe(payrollDisplay);
      }else expect(unchanged === show(f), f).toBe(true);
    }
    const slice = (src: string) => {
      const start = src.indexOf('export async function eaStatement(');
      const end = src.indexOf('\n}\n', start);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeGreaterThan(start);
      return src.slice(start, end);
    };
    const reports = fs.readFileSync(path.join(ROOT, 'localization/my/reports.ts'), 'utf8');
    expect(code(reports)).toContain("import { storedComponentLines } from '../../core/payslip-earning-lines';");
    // 2026-12-01 ADR (EA corrected income, totals-only originals) — the money section of eaStatement moved
    // VERBATIM into the pure `computeEaIncome`, which eaStatement and CP8D's set-based `eaIncomeForEmployments`
    // now share. Put that body back at its call site, then undo ONLY these exact reviewed changes: the four
    // reads now made by the callers (corrected bases, TP1, catalogue, amendments), `p.year` → `input.year`, and
    // the one financial change — a corrected payslip with NO saved Pay Item lines is reversed on its totals.
    // Everything else must still match the pinned history byte-for-byte, exactly as before the split.
    const eaIncomeCallStart = "    const correctedBases = await (await import('../../packs/payroll/service')).readEffectiveTaxBasesTx(tx, ctx, slips.map(s => s.id));\n";
    const eaIncomeCallEnd = "      computeEaIncome({ year: p.year, slips, correctedBases, catalogue, tp1ReliefTotal, overrideRows });\n";
    const eaIncomeExtraction: readonly [string, string][] = [
      ["    const originalSlips = slips.map(s => ({...s}));\n    const taxBasisCorrections = [...correctedBases.values()].flatMap(value => value.correction?[value.correction]:[]);",
       "    const originalSlips = slips.map(s => ({...s}));\n    const correctedBases = await (await import('../../packs/payroll/service')).readEffectiveTaxBasesTx(tx, ctx, slips.map(s => s.id));\n    const taxBasisCorrections = [...correctedBases.values()].flatMap(value => value.correction?[value.correction]:[]);"],
      ["    // `gross` override exists, in which case that wins. The merge appends NO event — it is a pure read.\n",
       "    // `gross` override exists, in which case that wins. The merge appends NO event — it is a pure read.\n    // da4fc817 — the year's TP1 relief, through THE rule rather than a second sum of `tp1_relief`.\n    // `status = 'approved'` and the whole year's rows, exactly as core/payroll.ts reads them; the\n    // effective-from and one-row-per-month decisions live inside `tp1CountForYear` and stay there.\n    /**\n     * ⚠️ TWO THINGS ARE DELIBERATE HERE: WHERE this comes from, and WHEN it is loaded.\n     *\n     * WHERE — the payroll pack FACADE, never the boundary module behind it. TP1 counting sits inside the\n     * payroll pack's boundary (ADR-0080 D9), and a pack file reaching straight past the facade is exactly\n     * what test/payroll-pack-drift.test.ts refuses. The facade re-exports the same symbols, so this calls\n     * THE rule the payroll feed and the limit check call — the invariant that matters — through the seam\n     * the ADR defines. Do not \"simplify\" this to the boundary path: the ratchet is not a formality, and\n     * its allowlist only ever shrinks.\n     *\n     * WHEN — at the call, not at module scope, because there is a real cycle tsc cannot see: the boundary\n     * module loads the country registry, the registry loads this pack, and this pack's index re-exports\n     * this file. A top-level version throws `Cannot access '__vite_ssr_import_1__' before initialization`\n     * at RUN TIME with a green typecheck; it was found by two EA suites failing to load at all.\n     */\n    const { TP1_COUNTABLE_COLUMNS, tp1CountForYear } = await import('../../packs/payroll/service');\n    const tp1Rows = await tx\n      .select({ personId: tp1Relief.personId, ...TP1_COUNTABLE_COLUMNS })\n      .from(informationReportRelation('tp1_relief',p.companyId,p.year))\n      .where(\n        and(\n          eq(tp1Relief.personId, info.personId),\n          eq(tp1Relief.assessmentYear, Number(p.year)),\n          eq(tp1Relief.status, 'approved'),\n        ),\n      );\n    // `throughMonth: null` — an EA covers the WHOLE year, where the payroll feed asks month by month.\n    const tp1ReliefTotal = tp1CountForYear(tp1Rows, { throughMonth: null }).total;\n"],
      ["    const routed: Partial<Record<EaField, number>> = {};\n    let routingActive = Number(input.year) >= EA_ROUTING_FROM_YEAR;\n    /** Pay items whose money reached this form but which no one has mapped — the reporter's §7/§8. */",
       "    const routed: Partial<Record<EaField, number>> = {};\n    let routingActive = Number(p.year) >= EA_ROUTING_FROM_YEAR;\n    /** Pay items whose money reached this form but which no one has mapped — the reporter's §7/§8. */"],
      ["    if (slips.length) {\n      const catalogue = input.catalogue;\n      const lineOf = new Map(catalogue.map((c) => [c.code, c.eaLine]));",
       "    if (slips.length) {\n      const catalogue = await tx\n        .select({ code: payComponent.code, name: payComponent.name, eaLine: payComponent.eaFormLine })\n        .from(payComponent);\n      const lineOf = new Map(catalogue.map((c) => [c.code, c.eaLine]));"],
      ["    };\n    // b7b22514 — which amendments APPLY (the current employer's form only) is decided by the caller, which\n    // passes only those rows; see the note at both call sites.\n    const ovRows = input.overrideRows;\n    // The original routing stamp remains evidence. Imported display-only lines cannot qualify.\n    //\n    // 2026-12-01 ADR (amends ADR-0167) — A PAYSLIP WITH NO SAVED PAY ITEM LINES IS ITS OWN COMPLETE EVIDENCE.\n    // Imported history and some older processed payslips carry totals only. When the year was summed above,\n    // such a payslip had nothing to route (`accumulateEaRouting` over no lines returns no deltas), so all it\n    // put on this form was its basic + overtime, bonus and allowance less exemptions — and\n    // `eaIncomePartsForSource` takes out exactly those same columns. Removing it is therefore exact, and no\n    // display line is read as routing evidence. A payslip that HAS lines still needs them complete.\n    if (correctedBases.size) {\n      const mapping = new Map(input.catalogue.map(c => [c.code,c.eaLine]));\n      for (const original of originalSlips) {\n        const correction = correctedBases.get(original.id); if (!correction) continue;\n        if (!hasNoStoredEaLines(original) && !hasCompleteHistoricalEaProvenance([original],mapping))\n          throw new PayrollTaxBasisError('The corrected income has incomplete original EA routing evidence. Review the source before generating this tax report.');",
       "    };\n    // b7b22514 — AN AMENDMENT IS APPLIED TO EXACTLY ONE OF A TRANSFER YEAR'S FORMS.\n    //\n    // ea_override is keyed (employment, year, field) — it was designed when a year had one employer, so it\n    // carries no company. With two forms in play the same row would overlay BOTH, and an amendment meant to\n    // correct one employer's figure would be counted twice across the group. Under-applying is recoverable\n    // (HR sees the underived figure and re-amends); double-applying silently inflates the group total in a\n    // statutory filing, so the amendment lands on the CURRENT employer's form only.\n    //\n    // Every override row that exists today was written in a single-company world, so this is byte-identical\n    // for them. Keying the table by company is the follow-up that makes a past employer's form amendable.\n    const overridesApply = employerId === info.companyId && p.applyOverrides !== false;\n    const ovRows = overridesApply\n      ? await tx\n          .select({ field: eaOverride.field, amount: eaOverride.amount, reason: eaOverride.reason })\n          .from(informationReportRelation('ea_override',p.companyId,p.year))\n          .where(and(eq(eaOverride.employmentId, p.employmentId), eq(eaOverride.year, p.year)))\n      : [];\n    // The original routing stamp remains evidence. Imported display-only lines cannot qualify.\n    if (correctedBases.size) {\n      const catalogue = await tx.select({code:payComponent.code,eaLine:payComponent.eaFormLine}).from(payComponent);\n      const mapping = new Map(catalogue.map(c => [c.code,c.eaLine]));\n      for (const original of originalSlips) {\n        const correction = correctedBases.get(original.id); if (!correction) continue;\n        if (!hasCompleteHistoricalEaProvenance([original],mapping))\n          throw new PayrollTaxBasisError('The corrected income has incomplete original EA routing evidence. Review the source before generating this tax report.');"],
    ];
    const inlineEaIncome = (src: string, statement: string) => {
      const pureStart = src.indexOf('function computeEaIncome(input: {');
      const bodyMarker = '  const tp1ReliefTotal = input.tp1ReliefTotal;\n';
      const bodyStart = src.indexOf(bodyMarker, pureStart);
      const bodyEnd = src.indexOf('  return { merged, overrides, exemptAllowances, taxBasisCorrections, routingActive, nonCashEa, unmappedPayItems, mappedFields };', pureStart);
      expect(pureStart).toBeGreaterThanOrEqual(0);
      expect(bodyStart).toBeGreaterThan(pureStart);
      expect(bodyEnd).toBeGreaterThan(bodyStart);
      const body = src.slice(bodyStart + bodyMarker.length, bodyEnd).split('\n').map((l) => (l ? `  ${l}` : l)).join('\n');
      expect(body.length).toBeGreaterThan(3000);
      expect(statement.split(eaIncomeCallStart)).toHaveLength(2);
      expect(statement.split(eaIncomeCallEnd)).toHaveLength(2);
      const a = statement.indexOf(eaIncomeCallStart);
      const b = statement.indexOf(eaIncomeCallEnd) + eaIncomeCallEnd.length;
      let combined = statement.slice(0, a) + body + statement.slice(b);
      for (const [current, original] of eaIncomeExtraction) {
        expect(combined.split(current), current).toHaveLength(2);
        combined = combined.replace(current, original);
      }
      return combined;
    };
    const now = inlineEaIncome(reports, slice(reports));
    expect(now.length).toBeGreaterThan(3000);
    // Board2 adds an own-only availability precondition and repeatable-read snapshot, without
    // changing a single financial projection byte. Strip ONLY these exact verified additions.
    const option = `    /** Mine withholds the entire form while any canonical contributing source is unavailable. */
    selfService?: boolean;
`;
    const precondition = `    if(p.selfService) {
      if(!p.companyId || !ctx.personId)return null;
      const [available]=await tx.execute(sql\`select app.my_ea_source_available(\${p.employmentId}::uuid,\${p.companyId}::uuid,\${p.year}) as ok\`) as unknown as {ok:boolean}[];
      if(available?.ok!==true)return null;
    }
`;
    const snapshot = '},p.selfService?{readOnlySnapshot:true}:undefined);';
    for (const addition of [option, precondition, snapshot]) expect(now.split(addition), addition).toHaveLength(2);
    let withoutMineBoundary = now.replace(option, '').replace(precondition, '').replace(snapshot, '});');
    // ADR-0163 adds only these exact dated identity/display bindings. Every remaining financial
    // projection byte and the complete PDF/routing owners still match the original baseline.
    const historicalBindings:readonly [string,string][]=[
      ["        hiredOn: employmentInformationAt('hiredOn',sql`${p.year+'-12-31'}`,sql`${employment.hiredOn}`),","        hiredOn: employment.hiredOn,"],
      ["        companyId: employmentInformationAt('companyId',sql`${p.year+'-12-31'}`,sql`${employment.companyId}`),","        companyId: employment.companyId,"],
      ["      .innerJoin(company, eq(company.id,sql`${employmentInformationAt('companyId',sql`${p.year+'-12-31'}`,sql`${employment.companyId}`)}::uuid`))","      .innerJoin(company, eq(company.id, employment.companyId))"],
    ];
    for(const [dated,original] of historicalBindings){expect(withoutMineBoundary.split(dated),dated).toHaveLength(2);withoutMineBoundary=withoutMineBoundary.replace(dated,original);}
    const reportTables=[['employment','employment',1],['person','person',1],['employee_statutory_my','employeeStatutoryMy',1],['assignment','assignment',1],['payslip','payslip',1],['tp1_relief','tp1Relief',1],['ea_override','eaOverride',1]] as const;
    for(const [table,original,count] of reportTables){const wrapper=`informationReportRelation('${table}',p.companyId,p.year)`;expect(withoutMineBoundary.split(wrapper),wrapper).toHaveLength(count+1);withoutMineBoundary=withoutMineBoundary.replaceAll(wrapper,original);}
    // 929ea296 (PR126) — the tax-basis correction overlay: read each payslip's id, keep the original rows as
    // routing evidence, swap in the corrected statutory snapshot, re-derive the affected Part B income and
    // report the correction references. Strip ONLY these exact reviewed additions; nothing else may move.
    const taxBasisAdditions = [`id: payslip.id,
        `,
      `
    const originalSlips = slips.map(s => ({...s}));
    const correctedBases = await (await import('../../packs/payroll/service')).readEffectiveTaxBasesTx(tx, ctx, slips.map(s => s.id));
    const taxBasisCorrections = [...correctedBases.values()].flatMap(value => value.correction?[value.correction]:[]);
    for (const slip of slips) {
      const corrected = correctedBases.get(slip.id);
      if (corrected) slip.statutory = corrected.statutory;
    }
`,
      `// The original routing stamp remains evidence. Imported display-only lines cannot qualify.
    if (correctedBases.size) {
      const catalogue = await tx.select({code:payComponent.code,eaLine:payComponent.eaFormLine}).from(payComponent);
      const mapping = new Map(catalogue.map(c => [c.code,c.eaLine]));
      for (const original of originalSlips) {
        const correction = correctedBases.get(original.id); if (!correction) continue;
        if (!hasCompleteHistoricalEaProvenance([original],mapping))
          throw new PayrollTaxBasisError('The corrected income has incomplete original EA routing evidence. Review the source before generating this tax report.');
        const oldExemption = Object.entries(correction.basis.exemptionUsed).reduce((n,[code,value])=>code.startsWith('PCB_')?n+num(value):n,0);
        const oldParts=eaIncomePartsForSource(original,oldExemption,mapping,EA_LINE_TO_FIELD,routingActive);
        for (const field of EA_PART_B_COMPONENTS) derived[field]=round2(derived[field]-(oldParts[field]??0));
        for (const item of correction.basis.items) {
          if (item.latestTreatment==='Taxable remuneration deduction') { derived.grossSalary=round2(derived.grossSalary-item.amount);continue; }
          if (!item.taxable) continue;
          const classification=mapping.get(item.code)??null;
          const target: EaField|undefined=classification===null?'grossSalary':(EA_LINE_TO_FIELD as Readonly<Record<string,EaField>>)[classification];
          if (!target || !(EA_PART_B_COMPONENTS as readonly string[]).includes(target))
            throw new PayrollTaxBasisError('A corrected taxable Pay Item needs a supported EA income mapping.');
          derived[target]=round2(derived[target]+item.taxable);
        }
      }
    }
    `,
      `,
      ...(taxBasisCorrections.length ? {taxBasisCorrections} : {})`];
    for (const addition of taxBasisAdditions) { expect(withoutMineBoundary.split(addition), addition).toHaveLength(2); withoutMineBoundary = withoutMineBoundary.replace(addition, ''); }
    // 0a107ca2 (17 Dec 2026) — Job Designation prints the Position's display name (organisationChoiceLabel), not
    // its bare internal title. A Part A identity field only: which assignment is read, and every financial byte,
    // are unchanged. Undo ONLY these exact reviewed changes (the select of the three position columns with its
    // note, and the jobTitle projection); nothing else may move.
    const jobDesignation: readonly [string, string][] = [
      ["    //\n    // 0a107ca2 — the box prints the Position's DISPLAY NAME, exactly as Profile › Employment › Position shows it\n    // (organisationChoiceLabel: label, else description, else title), never the bare internal code a tenant\n    // keeps in `title` (e.g. J0255). The single-row helper on purpose: no \"(code)\" collision qualifier on a\n    // statutory form. Which assignment is read is unchanged.\n    const [asg] = await tx\n      .select({ positionTitle: position.title, positionLabel: position.label, positionDescription: position.description })",
       "    const [asg] = await tx\n      .select({ jobTitle: position.title })"],
      ["        jobTitle:\n          asg?.positionTitle == null\n            ? null\n            : organisationChoiceLabel({\n                title: asg.positionTitle,\n                label: asg.positionLabel,\n                description: asg.positionDescription,\n              }) || null,",
       "        jobTitle: asg?.jobTitle ?? null,"],
    ];
    for (const [current, original] of jobDesignation) { expect(withoutMineBoundary.split(current), current).toHaveLength(2); withoutMineBoundary = withoutMineBoundary.replace(current, original); }
    // 07fa93d7 (23 Dec 2026) — a payslip that carries no version is named by the built-in set of the statement's own YEAR,
    // no longer always by the 2026 one. A provenance label only: which payslips are read, and every amount, are unchanged.
    const versionByYear: readonly [string, string] = ['versionOf(slips.map((s) => s.statutory), String(p.year)),', 'versionOf(slips.map((s) => s.statutory)),'];
    expect(withoutMineBoundary.split(versionByYear[0]), versionByYear[0]).toHaveLength(2);
    withoutMineBoundary = withoutMineBoundary.replace(...versionByYear);
    expect(withoutMineBoundary).toBe(slice(show('localization/my/reports.ts')));
    const ea = fs.readFileSync(path.join(ROOT, 'lib/ea-pdf.ts'), 'utf8');
    expect(code(ea).length).toBeGreaterThan(2000);
    expect(code(ea)).toBe(code(show('lib/ea-pdf.ts')));
  });
});

describe('r415 · the PDF route and the preview', () => {
  const pdfCall = (id: string, qs = 'inline=1') =>
    pdfGET(new Request(`http://localhost/payroll/cp21/${id}/pdf?${qs}`), { params: Promise.resolve({ employmentId: id }) });

  it('serves the CP21 — two pages of LHDN’s A4 form — to an admin scoped to that company', async () => {
    const res = await pdfCall(employmentId, 'inline=1&a3=2026-04-15&a18=yes');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/pdf');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    const doc = await PDFDocument.load(Buffer.from(await res.arrayBuffer()));
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getPage(0).getSize().width).toBeCloseTo(595.32, 2);
    const f = doc.getForm();
    expect(f.getTextField('departureDate').getText()).toBe('15');
    expect(f.getTextField('schemeYes').getText()).toBe('X');
  });

  /**
   * ⚠️ THE CROSS-COMPANY REFUSAL. NON-VACUITY: delete the `scopeIds.includes(...)` line in
   * app/payroll/cp21/[employmentId]/pdf/route.ts and the PDF case returns 200; delete
   * `|| !scopeIds.includes(particulars.companyId)` from the preview page and it renders.
   */
  it('is a bare 404 — PDF and preview — to an admin scoped to ANOTHER company', async () => {
    const [fc] = await owner.db
      .insert(schema.company)
      .values({ tenantId: base.tenantId, legalName: `Foreign ${randomUUID().slice(0, 6)}`, country: 'MY' })
      .returning({ id: schema.company.id });
    scope = { s: adminCtx(base), scopeIds: [fc.id] };
    const res = await pdfCall(employmentId);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('Not found');
    const props = { params: Promise.resolve({ employmentId }), searchParams: Promise.resolve({}) };
    expect(await thrown(Cp21PreviewPage(props))).toBe('NEXT_NOT_FOUND');
  });

  it('is the same bare 404 for a malformed id and for an unknown one', async () => {
    expect((await pdfCall('not-a-uuid')).status).toBe(404);
    expect((await pdfCall(randomUUID())).status).toBe(404);
    expect(await thrown(Cp21PreviewPage({ params: Promise.resolve({ employmentId: randomUUID() }), searchParams: Promise.resolve({}) }))).toBe('NEXT_NOT_FOUND');
  });

  it('the preview renders the A4 viewer, carries the typed answers, and names what it dropped', async () => {
    const html = renderToStaticMarkup(createElement(NextIntlClientProvider, {
      locale: 'en', messages,
      children: await Cp21PreviewPage({
        params: Promise.resolve({ employmentId }),
        searchParams: Promise.resolve({ a3: '2026-04-15', a16: '2026-04-01', a18: 'yes' }),
      }),
    }));
    expect(html).toContain('data-statutory-pdf-viewer');
    expect(html).toContain('aspect-[210/297]');
    expect(html).toContain(`/payroll/cp21/${employmentId}/pdf?a3=2026-04-15&amp;a18=yes&amp;inline=1`);
    // A return before the departure is dropped AND said to be dropped.
    expect(html).toContain('data-cp21-rejected');
    expect(html).toContain('rejectedNote:{&quot;codes&quot;:&quot;A16&quot;}');
    expect(html).toContain('data-cp21-blanks');
    expect(html).toContain('periodNoteDeparture');
  });

  it('page and PDF route both run the company-scope check (source guard; slice found and long)', () => {
    for (const f of ['app/payroll/cp21/[employmentId]/preview/page.tsx', 'app/payroll/cp21/[employmentId]/pdf/route.ts']) {
      const src = code(fs.readFileSync(path.join(ROOT, f), 'utf8'));
      expect(src.length, f).toBeGreaterThan(800);
      expect(src, f).toMatch(/scopeIds\.includes\(particulars\.companyId\)/);
      expect(src, f).toContain('scopedAdmin()');
    }
  });
});

describe('r415 · the event screen lists every ACTIVE employee for CP21', () => {
  // The screen reads the tenant's clock (todayInKualaLumpur), so the fixture does too — never a UTC slice.
  const today = todayInKualaLumpur();
  const dayOffset = (n: number) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };

  beforeEach(async () => {
    const a = adminCtx(base);
    const hire = async (name: string, hiredOn: string) =>
      (
        await hireEmployee(a, {
          person: { fullName: name, primaryEmail: `${name.split(' ')[0].toLowerCase()}_${randomUUID()}@acme.test` },
          companyId: base.companyId,
          departmentId: base.deptA,
          positionId: base.positionId,
          employmentType: 'full_time',
          hiredOn,
        })
      ).employmentId;
    const gone = await hire('Gone Already', '2020-01-01');
    await owner.db.update(schema.employment).set({ terminatedOn: dayOffset(-3), terminationType: 'voluntary' }).where(eq(schema.employment.id, gone));
    const notice = await hire('Serving Notice', '2020-01-01');
    await owner.db.update(schema.employment).set({ terminatedOn: dayOffset(20), terminationType: 'voluntary' }).where(eq(schema.employment.id, notice));
    await hire('Future Joiner', dayOffset(10));
  });

  /** NON-VACUITY: drop the `terminatedOn` clause from `activeStaff` and "Gone Already" is listed. */
  it('activeStaff: on the payroll today — not someone who left, not someone yet to join; notice-servers stay', async () => {
    const names = (await activeStaff(adminCtx(base), { companyId: base.companyId, today })).map((r) => r.name);
    expect(names).toContain('Lim Wei Ming');
    expect(names).toContain('Serving Notice');
    expect(names).not.toContain('Gone Already');
    expect(names).not.toContain('Future Joiner');
    expect([...names].sort((x, y) => x.localeCompare(y))).toEqual(names.slice().sort((x, y) => x.localeCompare(y)));
    const hit = await activeStaff(adminCtx(base), { companyId: base.companyId, today, nameQuery: 'wei MING' });
    expect(hit.map((r) => r.name)).toEqual(['Lim Wei Ming']);
  });

  it('the screen draws them with name, position and joining date — no event, due date or status', async () => {
    const html = renderToStaticMarkup(await EventPage({ searchParams: Promise.resolve({ form: 'my.cp21', companyId: base.companyId }) }));
    expect(html).toContain('data-event-active');
    expect(html).toContain('Lim Wei Ming');
    expect(html).toContain('Serving Notice');
    expect(html).not.toContain('Gone Already');
    expect(html).toContain(`value="${employmentId}"`);
    for (const col of ['colName', 'colPosition', 'colJoined', 'colSelect', 'windowActive']) expect(html).toContain(col);
    for (const col of ['colDueBy', 'colStatus', 'colEventDate']) expect(html).not.toContain(col);
    expect(html).toContain('01/01/2025');
  });

  it('says why an empty search is empty and disables Continue', async () => {
    const html = renderToStaticMarkup(await EventPage({ searchParams: Promise.resolve({ form: 'my.cp21', companyId: base.companyId, q: 'nobody' }) }));
    expect(html).toContain('data-event-empty');
    expect(html).toContain('emptySearch');
    expect(html).toMatch(/<button data-event-continue="true" disabled=""/);
  });

  it('CP22A’s list on the same screen is still the worklist’s leavers — the notice-server, not the whole staff', async () => {
    const html = renderToStaticMarkup(await EventPage({ searchParams: Promise.resolve({ form: 'my.cp22a', companyId: base.companyId }) }));
    expect(html).not.toContain('data-event-active');
    expect(html).toContain('Serving Notice');
    expect(html).not.toContain('Lim Wei Ming');
    const rows = await complianceWorklist(adminCtx(base), { companyId: base.companyId, form: 'CP22A' });
    expect(rows.map((r) => r.name).sort()).toEqual(['Gone Already', 'Serving Notice']);
  });

  it('Continue sends a chosen CP21 employee to the CP21 viewer, the catalog’s path', async () => {
    expect(await thrown(continueGET(new Request(`http://localhost/payroll/statutory-forms/event/continue?form=my.cp21&employmentId=${employmentId}`)))).toBe(
      `NEXT_REDIRECT:/payroll/cp21/${employmentId}/preview`,
    );
  });
});

describe('r415 · the catalog', () => {
  it('CP21 left MY_PLANNED_FORMS and joined MY_STATUTORY_LINKS at the same shelf position, official', () => {
    expect(MY_PLANNED_FORMS.map((p) => p.id)).not.toContain('lhdn.cp21');
    const cp21 = MY_STATUTORY_LINKS.find((l) => l.id === 'my.cp21')!;
    expect(cp21).toBeDefined();
    expect(cp21.shelfOrder).toBe(8);
    expect(cp21.body).toBe('lhdn');
    expect(cp21.fidelity).toBe('official');
    expect(cp21.event).toEqual({ form: 'CP21', previewPath: '/payroll/cp21/{employmentId}/preview', people: 'active' });
    expect(MY_OFFICIAL_ARTWORK.find((o) => o.id === 'my.cp21')).toEqual({
      id: 'my.cp21',
      edition: 'CP21 [Pin.1/2025]',
      artwork: 'public/forms/cp21-pin-1-2025.pdf',
      fieldMap: 'lib/cp21-fields.ts',
    });
  });

  it('retires the planned keys in all six catalogues and gives every locale its own CP21 text', () => {
    const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'messages/en.json'), 'utf8'));
    for (const l of ['en', 'ms', 'ta', 'th', 'vi', 'zh']) {
      const m = JSON.parse(fs.readFileSync(path.join(ROOT, `messages/${l}.json`), 'utf8'));
      const sf = m.payroll.statutoryForms;
      expect(sf.planned_lhdn_cp21, l).toMatch(/^\[retired r415/);
      expect(sf.planned_lhdn_cp21_hint, l).toMatch(/^\[retired r415/);
      expect(sf.link_cp21, l).toMatch(/^CP21/);
      expect(Object.keys(m.payroll.cp21).sort(), l).toEqual(Object.keys(en.payroll.cp21).sort());
      if (l !== 'en') expect(sf.link_cp21_hint, `${l} is still English`).not.toBe(en.payroll.statutoryForms.link_cp21_hint);
    }
    // And no source still asks for a retired key.
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(e.name) && /'planned_lhdn_cp21(_hint)?'/.test(fs.readFileSync(p, 'utf8'))) hits.push(p);
      }
    };
    for (const d of ['app', 'components', 'lib', 'core', 'localization']) walk(path.join(ROOT, d));
    expect(hits).toEqual([]);
  });
});
