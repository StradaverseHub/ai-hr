/** Board 6b7f4edf stages 2 and 3 — the Alliance KWSP, SOCSO, EIS and Zakat files and the Excel outputs through the
 * payment owner, against the database: saved payroll written as saved, each category's own setting choosing Text or
 * Excel, an Excel file stored as its bytes and type (9480) and replayed unchanged, Zakat for other states named in the
 * preview, and companies kept apart. All names and numbers are fictional. */
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';
import {createHash, randomUUID} from 'node:crypto';
import {eq, sql} from 'drizzle-orm';
import * as XLSX from 'xlsx';
import {adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base} from './harness';
import {hireEmployee, setEmploymentPaymentMethod} from '../core/org';
import {setCompensation} from '../core/comp';
import {createCompany} from '../core/admin';
import {createBatch, generatePayslips} from '../packs/payroll/service';
import {upsertCompanyBankProfile} from '../core/bank-profile';
import {setBankProfileMY, setStatutoryProfileMY} from '../localization/my/statutory';
import {ocbcBankPaymentFiles} from '../localization/my/ocbc-payment';
import {bankPaymentExport, companyStatutoryMy, employeeStatutoryMy, employment, payslip, person} from '../db/schema';
import {todayInKualaLumpur} from '../lib/hr-date';
import type {AlliancePaymentSettings} from '../lib/alliance-payment-settings';
import type {BankPaymentRequest} from '../localization/country-pack';

type Formats = AlliancePaymentSettings['formats'];
const settings = (formats: Partial<Formats>): AlliancePaymentSettings =>
  ({version: 1, salaryFileType: 'bp', description: null, formats: {salary: 'text', kwsp: null, socso: null, eis: null, lhdn: null, zakat: null, ...formats}});
const textOf = (file: {content: string | Uint8Array}) => { if (typeof file.content !== 'string') throw new Error('expected a text bank file'); return file.content; };
/** Saved payroll as a processed run holds it: EPF, SOCSO with SKBBK, EIS and zakat in ringgit, and the month's wages. */
const saved = {epfEmployee: 110, epfEmployer: 130, socsoEmployee: 4.95, socsoEmployer: 17.35, socsoSkbbk: 6.26, eisEmployee: 2, eisEmployer: 2, zakat: 50,
  bases: {epf: 1000, epfAdditional: 0, socsoEis: 1000}};

describe('Alliance statutory and Excel files through the payment owner (6b7f4edf stages 2 and 3)', () => {
  let b: Base;
  const day = todayInKualaLumpur(), period = day.slice(0, 7), start = day.slice(0, 4) + '-01-01';
  const mmyy = period.slice(5, 7) + period.slice(2, 4), mmyyyy = period.slice(5, 7) + period.slice(0, 4);
  beforeAll(migrateTestDb); beforeEach(async () => { await resetDb(); b = await seedBase(); }); afterAll(closeAll);

  async function payee(ctx: ReturnType<typeof adminCtx>, companyId: string, name: string, icNumber: string, zakatState: string | null) {
    const employee = await hireEmployee(ctx, {person: {fullName: name, primaryEmail: randomUUID() + '@example.invalid'}, companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: start});
    await setCompensation(ctx, {employmentId: employee.employmentId, basicSalary: 1000, monthlyAllowance: 0, effectiveFrom: start});
    await setStatutoryProfileMY(ctx, {personId: employee.personId, icNumber, epfNumber: '12345678', taxNumber: 'SG12345678900', bankName: 'Maybank', bankAccountNo: '512345678901'});
    await setBankProfileMY(ctx, {personId: employee.personId, employmentId: employee.employmentId, bankName: 'Maybank', bankAccountNo: '512345678901', bankPayeeResidency: 'resident'});
    await setEmploymentPaymentMethod(ctx, {employmentId: employee.employmentId, paymentMethod: 'bank_transfer'});
    await owner.db.update(employeeStatutoryMy).set({zakatState}).where(eq(employeeStatutoryMy.personId, employee.personId));
    await owner.db.update(person).set({permanentAddressLine1: 'NO 1 JALAN FIKSYEN 1/2', permanentAddressLine2: 'TAMAN CONTOH', permanentCity: 'SHAH ALAM', permanentState: 'Selangor',
      permanentPostcode: '40000', phone: '012-345 6789'}).where(eq(person.id, employee.personId));
    return employee;
  }
  async function fixture(formats: Partial<Formats>, ...others: {name: string; zakatState: string | null}[]) {
    const ctx = adminCtx(b);
    const employee = await payee(ctx, b.companyId, 'FICTIONAL ALLIANCE PAYEE', '900101011234', 'Selangor');
    const more: Awaited<ReturnType<typeof payee>>[] = [];
    for (const [i, other] of others.entries()) more.push(await payee(ctx, b.companyId, other.name, ['900202021234', '900303031234'][i], other.zakatState));
    // Joined on the 5th of this month, as the employment record (read as of the month) says.
    await owner.db.update(employment).set({joinDate: period + '-05'}).where(eq(employment.id, employee.employmentId));
    const {batchId} = await createBatch(ctx, {companyId: b.companyId, payPeriod: period}); await generatePayslips(ctx, {batchId});
    await owner.db.update(payslip).set({statutory: saved}).where(eq(payslip.batchId, batchId));
    await owner.db.insert(companyStatutoryMy).values({tenantId: b.tenantId, companyId: b.companyId, epfEmployerNo: '1234567', socsoEmployerCode: 'A1234567890B', ssmRegistrationNo: '201901012345'})
      .onConflictDoUpdate({target: companyStatutoryMy.companyId, set: {epfEmployerNo: '1234567', socsoEmployerCode: 'A1234567890B', ssmRegistrationNo: '201901012345'}});
    const profile = await upsertCompanyBankProfile(ctx, {companyId: b.companyId, bank: 'alliance_bank', corporateId: 'ALLIANCECORP', debitAccountNo: '142081213456789', orgName: 'FICTIONAL COMPANY',
      isPrimary: true, fileContactName: 'FICTIONAL OFFICER', fileContactPhone: '0326043333', alliancePaymentSettings: settings(formats)});
    const request = (formatId: string): BankPaymentRequest => ({companyId: b.companyId, bankProfileId: profile.id, formatId, periodKey: period, paymentDate: day, testFile: false, reference: 'STATUTORY'});
    const generate = async (formatId: string, requestKey = randomUUID()) => {
      const preview = await ocbcBankPaymentFiles.preview(ctx, request(formatId));
      return {preview, requestKey, file: await ocbcBankPaymentFiles.download(ctx, {...request(formatId), expectedDigest: preview.digest, requestKey})};
    };
    const [code] = await owner.db.select({code: employment.employeeCode}).from(employment).where(eq(employment.id, employee.employmentId));
    return {ctx, profile, request, generate, more, staff: (code.code ?? '').padEnd(10, ' ')};
  }
  const offered = async (ctx: ReturnType<typeof adminCtx>, companyId: string, category: 'kwsp' | 'socso' | 'eis' | 'lhdn' | 'zakat') =>
    (await ocbcBankPaymentFiles.submissionOptions(ctx, {companyId, category})).accounts.map(account => account.formatId);

  it('writes the saved KWSP, SOCSO with SKBBK, EIS and Zakat amounts into the text files each category is set to', async () => {
    const {ctx, generate, staff} = await fixture({kwsp: 'text', socso: 'text', eis: 'text', zakat: 'text'});
    expect(await Promise.all((['kwsp', 'socso', 'eis', 'zakat'] as const).map(category => offered(ctx, b.companyId, category))))
      .toEqual([['my.alliance.kwsp'], ['my.alliance.socso'], ['my.alliance.eis'], ['my.alliance.zakat']]);

    const kwsp = await generate('my.alliance.kwsp');
    expect(kwsp.preview).toMatchObject({recordCount: 1, totalCents: 24000});
    expect(textOf(kwsp.file).split('\r\n')).toEqual([
      '0' + 'EPF MTHLY FORM A' + 'FICTIONAL OFFICER'.padEnd(40) + '0326043333'.padStart(20, '0') + ' '.repeat(22),
      '1' + '1234567'.padStart(19, '0') + mmyy + '  N' + ' '.repeat(52),
      '2' + '12345678' + ' ' + '900101011234' + 'FAP' + 'FICTIONAL ALLIANCE PAYEE'.padEnd(34) + '0000000013000' + '0000000011000' + staff + '0000000100000',
      '3' + '0000012345678' + '00001' + '000000000013000' + '000000000011000' + ' '.repeat(46),
    ]);
    expect(kwsp.file.filename).toMatch(new RegExp(`^KWSP_${day.replace(/-/g, '')}\\d{3}\\.txt$`));

    const socso = await generate('my.alliance.socso');
    expect(socso.preview).toMatchObject({recordCount: 1, totalCents: 1735 + 495 + 626});
    expect(textOf(socso.file).split('\r\n')).toEqual([
      'HSOCSO12A',
      'D' + 'A1234567890B' + '900101011234' + ' '.repeat(9) + mmyyyy + 'FICTIONAL ALLIANCE PAYEE'.padEnd(150) + '00000000002230' + '201901012345'.padEnd(20)
        + '05' + mmyyyy + 'B' + ' '.repeat(12) + '00000000100000' + '00000000000626',
      'T' + '0000001' + '00000000002856',
    ]);

    const eis = await generate('my.alliance.eis');
    expect(textOf(eis.file).split('\r\n')).toEqual([
      'HEIS12A  ',
      'D' + 'A1234567890B' + '900101011234' + ' '.repeat(9) + mmyyyy + 'FICTIONAL ALLIANCE PAYEE'.padEnd(150) + '00000000000400' + '201901012345'.padEnd(20) + '05' + mmyyyy + 'B' + ' '.repeat(12),
      'T' + '0000001' + '00000000000400',
    ]);

    const zakat = await generate('my.alliance.zakat');
    expect(zakat.preview).toMatchObject({recordCount: 1, totalCents: 5000});
    expect(zakat.preview).not.toHaveProperty('notices');
    expect(textOf(zakat.file)).toBe(`010|FICTIONAL ALLIANCE PAYEE|900101011234||||NO 1 JALAN FIKSYEN 1/2|TAMAN CONTOH|SHAH ALAM|Selangor||40000|0123456789|||${period.slice(0, 4)}|50.00`);

    const stored = await owner.db.select({format: bankPaymentExport.format, content: bankPaymentExport.content, bytes: bankPaymentExport.contentBytes, type: bankPaymentExport.contentType})
      .from(bankPaymentExport).orderBy(bankPaymentExport.createdAt, bankPaymentExport.id);
    expect(stored.map(row => [row.format, row.content !== null, row.bytes, row.type])).toEqual([
      ['my.alliance.kwsp', true, null, null], ['my.alliance.socso', true, null, null], ['my.alliance.eis', true, null, null], ['my.alliance.zakat', true, null, null]]);
  });

  // Owner decision 15 December 2026: the bank's guides list M (died); it is written when the employment's leaving in the
  // month is a death, by Borang 8A's own rule (borang8AStatusFor). Every other leaving stays H; a join stays B.
  it('writes M for a death in the month and H for a resignation in the SOCSO and EIS text files; the Excel templates carry no status', async () => {
    const {ctx, profile, generate, more: [deceased, resigned]} = await fixture({socso: 'text', eis: 'text'},
      {name: 'FICTIONAL DECEASED PAYEE', zakatState: null}, {name: 'FICTIONAL RESIGNED PAYEE', zakatState: null});
    // Recorded as the termination movement records them, after the month's payroll was processed.
    await owner.db.update(employment).set({terminatedOn: period + '-20', terminationType: 'death'}).where(eq(employment.id, deceased.employmentId));
    await owner.db.update(employment).set({terminatedOn: period + '-25', terminationType: 'voluntary'}).where(eq(employment.id, resigned.employmentId));
    const at = (line: string, start: number, end: number) => line.slice(start - 1, end - 1);
    const details = (content: string) => content.split('\r\n').filter(line => line.startsWith('D'));
    const socso = details(textOf((await generate('my.alliance.socso')).file)), eis = details(textOf((await generate('my.alliance.eis')).file));
    const nameOf = (line: string) => at(line, 41, 191).trim();
    for (const [lines, length] of [[socso, 273], [eis, 245]] as const)
      // Sorted by name: the file's own order is by employee code, which this fixture does not fix.
      expect(lines.map(line => [nameOf(line), at(line, 14, 26), at(line, 225, 233), at(line, 233, 234), line.length]).sort((x, y) => String(x[0]).localeCompare(String(y[0])))).toEqual([
        ['FICTIONAL ALLIANCE PAYEE', '900101011234', '05' + mmyyyy, 'B', length],
        ['FICTIONAL DECEASED PAYEE', '900202021234', '20' + mmyyyy, 'M', length],
        ['FICTIONAL RESIGNED PAYEE', '900303031234', '25' + mmyyyy, 'H', length],
      ]);
    // The bank's SOCSO and EIS Excel templates have no status or date column: their headings end at SKBBK Amount and Amount.
    await upsertCompanyBankProfile(ctx, {id: profile.id, companyId: b.companyId, bank: 'alliance_bank', corporateId: 'ALLIANCECORP', debitAccountNo: '142081213456789', isPrimary: true,
      fileContactName: 'FICTIONAL OFFICER', fileContactPhone: '0326043333', alliancePaymentSettings: settings({socso: 'excel', eis: 'excel'})});
    for (const [formatId, last] of [['my.alliance.socso_excel', 'G'], ['my.alliance.eis_excel', 'E']] as const) {
      const sheet = XLSX.read((await generate(formatId)).file.content as Uint8Array, {type: 'array'}).Sheets.SOCSO;
      expect([sheet[last + '8']?.v, sheet[String.fromCharCode(last.charCodeAt(0) + 1) + '8'], [9, 10, 11].map(row => String(sheet['D' + row]?.v)).sort()])
        .toEqual([last === 'G' ? 'SKBBK Amount' : 'Amount', undefined, ['FICTIONAL ALLIANCE PAYEE', 'FICTIONAL DECEASED PAYEE', 'FICTIONAL RESIGNED PAYEE']]);
    }
  });

  it('stores an Excel file as its bytes and type, replays the same bytes, and hashes the bytes as the payroll audit does', async () => {
    const {ctx, generate, request} = await fixture({kwsp: 'excel', socso: null, eis: null, zakat: null});
    expect(await offered(ctx, b.companyId, 'kwsp')).toEqual(['my.alliance.kwsp_excel']);
    expect(await offered(ctx, b.companyId, 'socso')).toEqual([]);
    const first = await generate('my.alliance.kwsp_excel');
    expect(first.file).toMatchObject({contentType: 'application/vnd.ms-excel'});
    expect(first.file.filename).toMatch(new RegExp(`^KWSP_${day.replace(/-/g, '')}\\d{3}\\.xls$`));
    const bytes = first.file.content as Uint8Array;
    expect([bytes[0], bytes[1]]).toEqual([0xd0, 0xcf]);
    const sheet = XLSX.read(bytes, {type: 'array'}).Sheets.EPF;
    expect([sheet.B2?.v, sheet.B4?.v, sheet.B5?.v, sheet.A9?.v, sheet.C9?.v, sheet.F9?.v, sheet.G9?.v, sheet.I9?.v, sheet.A10?.v])
      .toEqual(['FICTIONAL OFFICER', 1234567, Number(mmyy), 12345678, '900101011234', 13000, 11000, 100000, 'DO NOT INSERT RECORD(s) BEYOND THIS ROW']);

    const [row] = await owner.db.select().from(bankPaymentExport);
    expect([row.content, row.contentType, row.format, row.recordCount, Number(row.totalCents)]).toEqual([null, 'application/vnd.ms-excel', 'my.alliance.kwsp_excel', 1, 24000]);
    expect(new Uint8Array(row.contentBytes!)).toEqual(bytes);
    // The same request key replays the stored file, byte for byte; nothing new is stored.
    const replay = await ocbcBankPaymentFiles.download(ctx, {...request('my.alliance.kwsp_excel'), expectedDigest: first.preview.digest, requestKey: first.requestKey});
    expect(replay).toEqual({content: bytes, filename: first.file.filename, contentType: 'application/vnd.ms-excel'});
    expect(await owner.db.select({id: bankPaymentExport.id}).from(bankPaymentExport)).toHaveLength(1);
    // core/payroll-audit/capture.ts hashes a text file's characters or an Excel file's bytes.
    const [hashed] = await owner.db.execute<{sha: string}>(sql`select coalesce(app.payroll_audit_hash(content),encode(sha256(content_bytes),'hex')) as sha from public.bank_payment_export`);
    expect(hashed.sha).toBe(createHash('sha256').update(bytes).digest('hex'));
    // A text file of the same account keeps the text column, as before.
    await upsertCompanyBankProfile(ctx, {id: row.bankProfileId, companyId: b.companyId, bank: 'alliance_bank', corporateId: 'ALLIANCECORP', debitAccountNo: '142081213456789', isPrimary: true,
      alliancePaymentSettings: settings({kwsp: 'text'})});
    const text = await generate('my.alliance.kwsp');
    expect(typeof text.file.content).toBe('string');
    expect(text.file).not.toHaveProperty('contentType');
  });

  it('names in the preview, and leaves out of the file, an employee whose zakat goes to another state', async () => {
    const {generate} = await fixture({zakat: 'excel'}, {name: 'FICTIONAL JOHOR PAYEE', zakatState: 'Johor'});
    const zakat = await generate('my.alliance.zakat_excel');
    expect(zakat.preview).toMatchObject({recordCount: 1, totalCents: 5000});
    expect(zakat.preview.notices).toEqual([expect.objectContaining({kind: 'zakat-state', name: 'FICTIONAL JOHOR PAYEE', state: 'Johor'})]);
    const sheet = XLSX.read(zakat.file.content as Uint8Array, {type: 'array'}).Sheets.Sample;
    expect([sheet.B2?.v, sheet.B3]).toEqual(['FICTIONAL ALLIANCE PAYEE', undefined]);
    expect(zakat.file.filename).toMatch(/^ZAKAT_\d{11}\.xls$/);
  });

  it('keeps each company to its own Alliance account, and offers SOCSO EIS / SIP only through Alliance', async () => {
    const {ctx, request} = await fixture({kwsp: 'text'});
    const second = (await createCompany(ctx, {legalName: 'Fictional Second Sdn Bhd', country: 'MY', currency: 'MYR'})).id;
    const secondProfile = await upsertCompanyBankProfile(ctx, {companyId: second, bank: 'alliance_bank', corporateId: 'SECOND', debitAccountNo: '142081299999999', isPrimary: true,
      alliancePaymentSettings: settings({kwsp: 'excel'})});
    // The first company's file cannot be made with the second company's account, whichever output that account chose.
    for (const formatId of ['my.alliance.kwsp', 'my.alliance.kwsp_excel'])
      await expect(ocbcBankPaymentFiles.preview(ctx, {...request(formatId), bankProfileId: secondProfile.id})).rejects.toThrow(/Choose a configured MYR bank account matching this file format and company/);
    // An OCBC primary account is offered nothing for EIS: only Alliance has an EIS / SIP file.
    await upsertCompanyBankProfile(ctx, {id: secondProfile.id, companyId: second, bank: 'ocbc_bank', corporateId: 'SECOND', debitAccountNo: '142081299999999', isPrimary: true});
    const eis = await ocbcBankPaymentFiles.submissionOptions(ctx, {companyId: second, category: 'eis'});
    expect([eis.accounts, eis.accountIssue]).toEqual([[], 'incompatible']);
    expect((await ocbcBankPaymentFiles.submissionOptions(ctx, {companyId: second, category: 'kwsp'})).accounts.map(account => account.formatId)).toEqual(['my.ocbc.kwsp']);
    await expect(ocbcBankPaymentFiles.preview(ctx, {...request('my.ocbc.eis'), companyId: second, bankProfileId: secondProfile.id})).rejects.toThrow(/Unknown bank payment format/);
  });
});
