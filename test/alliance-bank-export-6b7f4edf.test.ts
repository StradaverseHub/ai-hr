/** Board 6b7f4edf stage 1 — Alliance Bank files through the payment owner, against the database: the account's own
 * settings choose the file, saved payroll is written as saved, a refusal is recorded without a file, and settings stay
 * with their account and company. All names and numbers are fictional. */
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {and, eq} from 'drizzle-orm';
import {adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base} from './harness';
import {hireEmployee, setEmploymentPaymentMethod} from '../core/org';
import {setCompensation} from '../core/comp';
import {createCompany} from '../core/admin';
import {createBatch, generatePayslips} from '../packs/payroll/service';
import {upsertCompanyBankProfile} from '../core/bank-profile';
import {setBankProfileMY, setStatutoryProfileMY} from '../localization/my/statutory';
import {ocbcBankPaymentFiles} from '../localization/my/ocbc-payment';
import {AllianceFileError} from '../localization/my/alliance-file';
import {bankPaymentExport, companyBankProfile, companyStatutoryMy, domainEvent, employeeStatutoryMy, payslip} from '../db/schema';
import {todayInKualaLumpur} from '../lib/hr-date';
import type {AlliancePaymentSettings} from '../lib/alliance-payment-settings';
import type {BankPaymentRequest} from '../localization/country-pack';
/** A bank download is text or Excel bytes; these files are text. */
const textOf = (file: {content: string | Uint8Array}) => { if (typeof file.content !== 'string') throw new Error('expected a text bank file'); return file.content; };

const settings = (over: Partial<AlliancePaymentSettings> = {}): AlliancePaymentSettings =>
  ({version: 1, salaryFileType: 'bp', description: null, formats: {salary: 'text', kwsp: null, socso: null, eis: null, lhdn: 'text', zakat: null}, ...over});

describe('Alliance Bank files through the payment owner (6b7f4edf)', () => {
  let b: Base;
  const day = todayInKualaLumpur(), period = day.slice(0, 7), start = day.slice(0, 4) + '-01-01';
  const month = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][Number(period.slice(5, 7)) - 1];
  beforeAll(migrateTestDb); beforeEach(async () => { await resetDb(); b = await seedBase(); }); afterAll(closeAll);

  async function payee(ctx: ReturnType<typeof adminCtx>, name: string, bankName: string, bankAccountNo: string, icNumber = '900101011234') {
    const employee = await hireEmployee(ctx, {person: {fullName: name, primaryEmail: randomUUID() + '@example.invalid'}, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: start});
    await setCompensation(ctx, {employmentId: employee.employmentId, basicSalary: 1000, monthlyAllowance: 0, effectiveFrom: start});
    await setStatutoryProfileMY(ctx, {personId: employee.personId, icNumber, epfNumber: '12345678', taxNumber: 'SG12345678900', bankName, bankAccountNo});
    await setBankProfileMY(ctx, {personId: employee.personId, employmentId: employee.employmentId, bankName, bankAccountNo, bankPayeeResidency: 'resident'});
    await setEmploymentPaymentMethod(ctx, {employmentId: employee.employmentId, paymentMethod: 'bank_transfer'});
    return employee;
  }
  async function fixture(extra?: {name: string; bankName: string; account: string}) {
    const ctx = adminCtx(b);
    const employee = await payee(ctx, 'FICTIONAL ALLIANCE PAYEE', 'Maybank', '512345678901');
    const other = extra ? await payee(ctx, extra.name, extra.bankName, extra.account || '000000000001', '900202021234') : null;
    const {batchId} = await createBatch(ctx, {companyId: b.companyId, payPeriod: period}); await generatePayslips(ctx, {batchId});
    // Bank Transfer now needs an account number when it is chosen, so a missing account can only be older saved data:
    // the payee is set up complete, then the saved account is emptied, as a record from before that rule would be.
    if (other && !extra!.account) await owner.db.update(employeeStatutoryMy).set({bankAccountNo: ''}).where(eq(employeeStatutoryMy.personId, other.personId));
    const profile = await upsertCompanyBankProfile(ctx, {companyId: b.companyId, bank: 'alliance_bank', corporateId: 'ALLIANCECORP', debitAccountNo: '142081213456789', orgName: 'FICTIONAL COMPANY', isPrimary: true, alliancePaymentSettings: settings()});
    const request: BankPaymentRequest = {companyId: b.companyId, bankProfileId: profile.id, formatId: 'my.alliance.salary_bp', periodKey: period, paymentDate: day, runSeq: 1, testFile: false, reference: 'PAYROLL'};
    return {ctx, request, batchId, employee, profile};
  }

  it('writes the saved net pay into a BP file chosen by the account settings, and records it', async () => {
    const {ctx, request, batchId, employee} = await fixture();
    const [slip] = await owner.db.select({net: payslip.netPay}).from(payslip).where(and(eq(payslip.batchId, batchId), eq(payslip.employmentId, employee.employmentId)));
    const net = Number(slip.net).toFixed(2);
    const preview = await ocbcBankPaymentFiles.preview(ctx, request);
    expect(preview).toMatchObject({recordCount: 1, totalCents: Math.round(Number(slip.net) * 100)});
    expect(await owner.db.select().from(bankPaymentExport)).toHaveLength(0);
    const file = await ocbcBankPaymentFiles.download(ctx, {...request, expectedDigest: preview.digest, requestKey: randomUUID()});
    const [code] = textOf(file).split('|').slice(6, 7);
    expect(code).not.toBe(' ');
    expect(file.content).toBe(`LGP|FICTIONAL ALLIANCE PAYEE|512345678901|MBBEMYKL|${net}|SALARY ${month} ${period.slice(0, 4)}|${code}| | | | |N|`);
    expect(file.filename).toMatch(new RegExp(`^BP_${day.replace(/-/g, '')}\\d{3}\\.txt$`));
    const events = await owner.db.select({payload: domainEvent.payload}).from(domainEvent).where(eq(domainEvent.eventType, 'bank-payment-file.generated'));
    expect(events.map(event => (event.payload as {format: string}).format)).toEqual(['my.alliance.salary_bp']);
  });

  it('writes the saved PCB and CP38 into the LHDN file, with the employer and tax numbers as the PCB upload guide asks', async () => {
    const {ctx, request, batchId} = await fixture();
    // Saved payroll amounts, as a processed run holds them; the file never recalculates them.
    await owner.db.update(payslip).set({statutory: {pcb: 123.45, cp38: 20}}).where(eq(payslip.batchId, batchId));
    await owner.db.insert(companyStatutoryMy).values({tenantId: b.tenantId, companyId: b.companyId, lhdnEmployerNo: 'E 908915-10'})
      .onConflictDoUpdate({target: companyStatutoryMy.companyId, set: {lhdnEmployerNo: 'E 908915-10'}});
    const {runSeq: _run, ...monthly} = request, p = {...monthly, formatId: 'my.alliance.lhdn'};
    const preview = await ocbcBankPaymentFiles.preview(ctx, p);
    expect(preview).toMatchObject({recordCount: 1, totalCents: 14345});
    const file = await ocbcBankPaymentFiles.download(ctx, {...p, expectedDigest: preview.digest, requestKey: randomUUID()});
    const [header, detail, extra] = textOf(file).split('\r\n');
    expect(extra).toBeUndefined();
    expect(header).toBe('H' + '0090891510' + '0090891510' + period.slice(0, 4) + period.slice(5, 7) + '0000012345' + '00001' + '0000002000' + '00001');
    const staff = detail.slice(126, 136);
    expect(staff.trim()).not.toBe('');
    // Saved tax number SG12345678900: reference 1234567890, Wife Code 0; the new IC goes in columns 85–96.
    expect(detail).toBe('D' + '1234567890' + '0' + 'FICTIONAL ALLIANCE PAYEE'.padEnd(60) + ' '.repeat(12) + '900101011234' + ' '.repeat(12) + '  ' + '00012345' + '00002000' + staff);
    expect(file.filename).toMatch(new RegExp(`^LHDN_${day.replace(/-/g, '')}\\d{3}\\.txt$`));
    const [stored] = await owner.db.select({format: bankPaymentExport.format, content: bankPaymentExport.content, totalCents: bankPaymentExport.totalCents}).from(bankPaymentExport);
    expect(stored).toEqual({format: 'my.alliance.lhdn', content: file.content, totalCents: 14345});
  });

  it('offers exactly the file each category is set to, and nothing for a category that is off', async () => {
    const {ctx, profile} = await fixture();
    const offered = async (category: 'salary' | 'lhdn' | 'kwsp') => (await ocbcBankPaymentFiles.submissionOptions(ctx, {companyId: b.companyId, category})).accounts.map(account => account.formatId);
    expect(await offered('salary')).toEqual(['my.alliance.salary_bp']);
    expect(await offered('lhdn')).toEqual(['my.alliance.lhdn']);
    expect(await offered('kwsp')).toEqual([]);
    await upsertCompanyBankProfile(ctx, {id: profile.id, companyId: b.companyId, bank: 'alliance_bank', corporateId: 'ALLIANCECORP', debitAccountNo: '142081213456789', isPrimary: true,
      alliancePaymentSettings: settings({salaryFileType: 'sbp', formats: {salary: 'text', kwsp: null, socso: null, eis: null, lhdn: null, zakat: null}})});
    expect(await offered('salary')).toEqual(['my.alliance.salary_sbp']);
    expect(await offered('lhdn')).toEqual([]);
  });

  it('keeps settings with their own account and company, and clears them when the account leaves Alliance', async () => {
    const {ctx, profile} = await fixture();
    const other = (await createCompany(ctx, {legalName: 'Fictional Second Sdn Bhd', country: 'MY', currency: 'MYR'})).id;
    const second = await upsertCompanyBankProfile(ctx, {companyId: other, bank: 'alliance_bank', corporateId: 'SECOND', debitAccountNo: '142081299999999', isPrimary: true, alliancePaymentSettings: settings({salaryFileType: 'sbp', description: 'WAGES'})});
    const read = async (id: string) => (await owner.db.select({value: companyBankProfile.alliancePaymentSettings}).from(companyBankProfile).where(eq(companyBankProfile.id, id)))[0].value;
    expect(await read(profile.id)).toEqual(settings());
    expect(await read(second.id)).toEqual(settings({salaryFileType: 'sbp', description: 'WAGES'}));
    await upsertCompanyBankProfile(ctx, {id: profile.id, companyId: b.companyId, bank: 'maybank', corporateId: 'ALLIANCECORP', debitAccountNo: '142081213456789', isPrimary: true});
    expect(await read(profile.id)).toBeNull();
    expect(await read(second.id)).toEqual(settings({salaryFileType: 'sbp', description: 'WAGES'}));
    // The shape check (9030) refuses Alliance settings on any other bank, whoever writes them.
    await expect(owner.db.update(companyBankProfile).set({alliancePaymentSettings: settings()}).where(eq(companyBankProfile.id, profile.id))).rejects.toMatchObject({cause: {code: '23514', constraint_name: 'alliance_payment_settings_shape'}});
    // Since stage 3 every category can be Excel; the choice stays with its own account.
    await upsertCompanyBankProfile(ctx, {id: second.id, companyId: other, bank: 'alliance_bank', corporateId: 'SECOND', debitAccountNo: '142081299999999', isPrimary: true,
      alliancePaymentSettings: settings({formats: {salary: 'excel', kwsp: null, socso: null, eis: null, lhdn: null, zakat: null}})});
    expect((await read(second.id) as AlliancePaymentSettings).formats.salary).toBe('excel');
    expect(await read(profile.id)).toBeNull();
  });

  it('refuses with every problem named, stores no file, and records the refusal with its count only', async () => {
    const {ctx, request} = await fixture({name: 'FICTIONAL UNROUTABLE PAYEE', bankName: 'Royal Bank of Scotland', account: ''});
    const refusal = await ocbcBankPaymentFiles.preview(ctx, request).catch(error => error);
    expect(refusal).toBeInstanceOf(AllianceFileError);
    expect((refusal as AllianceFileError).problems).toHaveLength(2);
    expect((refusal as AllianceFileError).problems.join('\n')).toMatch(/: Bank account number is missing\.\n.*: Receiving bank has no Alliance BizSmart bank code/);
    expect(await owner.db.select().from(bankPaymentExport)).toHaveLength(0);
    const events = await owner.db.select({payload: domainEvent.payload, aggregateId: domainEvent.aggregateId}).from(domainEvent).where(eq(domainEvent.eventType, 'bank-payment-file.refused'));
    expect(events).toEqual([{aggregateId: request.bankProfileId, payload: {companyId: b.companyId, bankProfileId: request.bankProfileId, format: 'my.alliance.salary_bp', periodKey: period, runSeq: 1, problemCount: 2}}]);
    expect(JSON.stringify(events)).not.toContain('UNROUTABLE');
  });
});
