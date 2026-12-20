/** Board 6b7f4edf stage 1 — Alliance BizSmart salary and LHDN writers, byte for byte, and the settings schema. No database.
 * Stages 2 and 3: test/alliance-bank-statutory-6b7f4edf.test.ts (text) and test/alliance-bank-workbook-6b7f4edf.test.ts (Excel).
 * Expected records are written out by hand from the Alliance guides and samples (BP V1.8, SBP V1.2, PCB upload 2010),
 * not produced by the writer. All names and numbers are fictional. */
import {describe, expect, it} from 'vitest';
import {AllianceFileError, ALLIANCE_PROBLEMS_SHOWN, allianceReceivingBank, buildAllianceLhdnFile, buildAllianceSalaryFile, defaultAllianceDescription,
  type AllianceLhdnRow, type AllianceSalaryRow} from '../localization/my/alliance-file';
import {MY_BANKS} from '../lib/my-banks';
import {ALLIANCE_FILE_CATEGORIES, ALLIANCE_LAYOUTS, alliancePaymentSettingsSchema, DEFAULT_ALLIANCE_PAYMENT_SETTINGS, savedAllianceSettings} from '../lib/alliance-payment-settings';

const intra: AllianceSalaryRow = {key: 'E001', name: 'FICTIONAL PAYEE ONE', employeeCode: 'E001', bank: 'alliance_bank', account: '142081213456789', amountCents: 123456, identity: '900101145678'};
const ibg: AllianceSalaryRow = {key: 'E002', name: 'FICTIONAL PAYEE TWO', employeeCode: 'E002', bank: 'hong_leong_bank', account: '00100930757', amountCents: 100, identity: 'A1234567'};
const salary = (over: Partial<Parameters<typeof buildAllianceSalaryFile>[0]> = {}) =>
  buildAllianceSalaryFile({format: 'salary_bp', paymentDate: '2027-01-28', periodKey: '2027-01', tapeId: 7, description: null, idCheck: false, rows: [intra, ibg], ...over});
const problemsOf = (run: () => unknown): readonly string[] => {
  try { run(); } catch (error) { if (error instanceof AllianceFileError) return error.problems; throw error; }
  throw new Error('expected a refusal');
};

describe('Alliance salary files', () => {
  it('writes Payroll / Bulk Payment records as the BP sample does: 12 fields, blank optional fields as one space, a trailing pipe, CRLF between records only', () => {
    const file = salary();
    expect(file.content).toBe(
      'LIP|FICTIONAL PAYEE ONE|142081213456789|MFBBMYKL|1234.56|SALARY JAN 2027|E001| | | | |N|\r\n' +
      'LGP|FICTIONAL PAYEE TWO|00100930757|HLBBMYKL|1.00|SALARY JAN 2027|E002| | | | |N|');
    expect(file).toMatchObject({recordCount: 2, totalCents: 123556, filename: 'BP_20270128007.txt'});
  });
  it('writes Bulk Single Payment records as the SBP sample does: 11 fields, blank fields empty, no trailing pipe', () => {
    const file = salary({format: 'salary_sbp', idCheck: true, description: 'BONUS DEC'});
    expect(file.content).toBe(
      'LIP|FICTIONAL PAYEE ONE|142081213456789|MFBBMYKL|1234.56|BONUS DEC|E001|900101145678|||\r\n' +
      'LGP|FICTIONAL PAYEE TWO|00100930757|HLBBMYKL|1.00|BONUS DEC|E002||||A1234567');
    expect(file.content.split('\r\n').map(line => line.split('|').length)).toEqual([11, 11]);
    expect(file.filename).toBe('SBP_20270128007.txt');
  });
  it('sends the ID for the bank check only when the account asks for it: a 12-digit IC as New IC, anything else as Others', () => {
    const [one, two] = salary({idCheck: true}).content.split('\r\n');
    expect(one.split('|')[7]).toBe('900101145678');
    expect(two.split('|').slice(7, 11)).toEqual([' ', ' ', ' ', 'A1234567']);
    expect(salary().content).not.toContain('900101145678');
  });
  it('defaults the description to SALARY and the paid month', () => {
    expect(['2027-01', '2027-09', '2027-12'].map(defaultAllianceDescription)).toEqual(['SALARY JAN 2027', 'SALARY SEP 2027', 'SALARY DEC 2027']);
  });
  it('routes by the receiving bank: Alliance group intrabank, other IBG banks by IBG, never RENTAS', () => {
    expect(allianceReceivingBank('alliance_bank', '1')).toEqual({code: 'MFBBMYKL', mode: 'LIP'});
    expect(allianceReceivingBank('maybank', '512345678901')).toEqual({code: 'MBBEMYKL', mode: 'LGP'});
    expect(allianceReceivingBank('maybank', '152345678901')).toEqual({code: 'MBISMYKL', mode: 'LGP'});
    expect(allianceReceivingBank('icbc', '1')).toEqual({code: 'ICBKMYKL', mode: 'LGP'});
    expect(() => allianceReceivingBank('rbs', '1')).toThrow(/no Alliance BizSmart bank code/);
    expect(() => allianceReceivingBank('not a bank', '1')).toThrow(/no Alliance BizSmart bank code/);
    // Every bank the shared picker can resolve reaches Alliance by intrabank or IBG; none falls to RENTAS.
    const routed = MY_BANKS.filter(bank => bank.key !== 'rbs').map(bank => allianceReceivingBank(bank.key, '1').mode);
    expect(routed.filter(mode => mode === 'LIP')).toHaveLength(1);
    expect(routed).toHaveLength(MY_BANKS.length - 1);
  });
  it('names every problem of every employee in one refusal and never truncates', () => {
    const problems = problemsOf(() => salary({idCheck: true, rows: [
      {...intra, account: ''},
      {...ibg, name: 'X'.repeat(141), amountCents: 500_000_01, identity: ''},
      {...ibg, key: 'E003', employeeCode: 'E003', name: 'NAMA|PIPE', bank: 'rbs'},
    ]}));
    expect(problems).toEqual([
      'E001: Bank account number is missing.',
      "E002: Bank account holder name is longer than the bank's 140 characters.",
      'E002: Net pay exceeds the RM500,000 IBG limit for one record.',
      'E002: An IC or passport number is required for the bank ID check.',
      'E003: Bank account holder name contains a character the bank file cannot carry (use printable English, without | or ").',
      'E003: Receiving bank has no Alliance BizSmart bank code. Correct the employee bank record.',
    ]);
  });
  it('allows more than RM500,000 within Alliance and refuses only beyond the 12(2) amount field', () => {
    expect(salary({rows: [{...intra, amountCents: 500_000_01}]}).content).toContain('|500000.01|');
    expect(problemsOf(() => salary({rows: [{...intra, amountCents: 1_000_000_000_000}]}))).toEqual(['E001: Net pay exceeds the bank amount field.']);
  });
  it('refuses a saved description the bank cannot carry, and an empty run', () => {
    expect(problemsOf(() => salary({description: 'X'.repeat(21)}))).toEqual(["Payment Description (Bank Account settings) is longer than the bank's 20 characters."]);
    expect(problemsOf(() => salary({rows: []}))).toEqual(['There are no payable records for the selected run.']);
  });
  it('lists at most the first problems and counts the rest', () => {
    const rows = Array.from({length: ALLIANCE_PROBLEMS_SHOWN + 5}, (_, i) => ({...intra, key: 'E' + i, account: ''}));
    let message = '';
    try { salary({rows}); } catch (error) { message = (error as Error).message; }
    expect(message.split('\n')).toHaveLength(ALLIANCE_PROBLEMS_SHOWN + 2);
    expect(message).toMatch(/^55 problems must be corrected/);
    expect(message).toMatch(/… and 5 more\.$/);
  });
});

describe('Alliance LHDN / PCB file', () => {
  const row: AllianceLhdnRow = {key: 'E001', name: 'FICTIONAL TAXPAYER', employeeCode: 'E001', taxNumber: 'SG 0265359309-0', identity: '850101015555', oldIdentity: '', passport: '', countryCode: '', pcbCents: 5500, cp38Cents: 5500};
  const foreign: AllianceLhdnRow = {...row, key: 'E002', employeeCode: 'E002', name: 'FICTIONAL VISITOR', taxNumber: 'OG12345678902', identity: '', passport: 'K1234567', countryCode: 'ID', pcbCents: 120000, cp38Cents: 0};
  it('writes the 57-character header and 136-character details of the PCB upload guide', () => {
    const file = buildAllianceLhdnFile({format: 'lhdn', paymentDate: '2027-02-10', periodKey: '2027-01', tapeId: 1, employerNumber: '9005280-5', rows: [row, foreign]});
    const [header, one, two, extra] = file.content.split('\r\n');
    expect(extra).toBeUndefined();
    expect(header).toBe('H' + '0090052805' + '0090052805' + '2027' + '01' + '0000125500' + '00002' + '0000005500' + '00001');
    expect(one).toBe('D' + '0265359309' + '0' + 'FICTIONAL TAXPAYER'.padEnd(60) + ' '.repeat(12) + '850101015555' + ' '.repeat(12) + '  ' + '00005500' + '00005500' + 'E001      ');
    expect(two).toBe('D' + '1234567890' + '2' + 'FICTIONAL VISITOR'.padEnd(60) + ' '.repeat(24) + 'K1234567    ' + 'ID' + '00120000' + '00000000' + 'E002      ');
    expect([header.length, one.length, two.length]).toEqual([57, 136, 136]);
    expect(file).toMatchObject({recordCount: 2, totalCents: 131000, filename: 'LHDN_20270210001.txt'});
  });
  it('refuses, by employee, a tax number it would have to cut and a passport without its country', () => {
    expect(problemsOf(() => buildAllianceLhdnFile({format: 'lhdn', paymentDate: '2027-02-10', periodKey: '2027-01', tapeId: 1, employerNumber: '9005280', rows: [
      {...row, taxNumber: 'SG 123456789012'}, {...foreign, countryCode: ''},
    ]}))).toEqual([
      'E001: Personnel → Income Tax (PCB) → Tax Number must be the reference digits followed by the Wife Code digit (at most 11 digits).',
      'E002: Passport issuing country must be the saved two-letter code.',
    ]);
    expect(problemsOf(() => buildAllianceLhdnFile({format: 'lhdn', paymentDate: '2027-02-10', periodKey: '2027-01', tapeId: 1, employerNumber: '', rows: [row]})))
      .toEqual(['Company LHDN employer number (Statutory settings) must have 1 to 10 digits.']);
  });
});

describe('Alliance file settings', () => {
  it('keeps each category its own output, every category offering Text and Excel since stage 3', () => {
    // The form's first-time choice is every built text layout, which is now every category.
    expect(DEFAULT_ALLIANCE_PAYMENT_SETTINGS.formats).toEqual({salary: 'text', kwsp: 'text', socso: 'text', eis: 'text', lhdn: 'text', zakat: 'text'});
    expect(ALLIANCE_FILE_CATEGORIES.map(category => [category, ALLIANCE_LAYOUTS[category]])).toEqual(ALLIANCE_FILE_CATEGORIES.map(category => [category, ['text', 'excel']]));
    const base = {version: 1, salaryFileType: 'sbp', description: ' SALARY ', formats: {salary: 'text', kwsp: null, socso: null, eis: null, lhdn: null, zakat: null}};
    expect(alliancePaymentSettingsSchema.parse(base)).toEqual({...base, description: 'SALARY'});
    expect(alliancePaymentSettingsSchema.parse({...base, description: '  '}).description).toBeNull();
    const mixed = {salary: 'excel', kwsp: 'text', socso: 'excel', eis: null, lhdn: 'text', zakat: 'excel'};
    expect(alliancePaymentSettingsSchema.parse({...base, formats: mixed}).formats).toEqual(mixed);
    expect(alliancePaymentSettingsSchema.safeParse({...base, formats: {...base.formats, kwsp: 'csv'}}).success).toBe(false);
    expect(alliancePaymentSettingsSchema.safeParse({...base, formats: {...base.formats, payroll: 'text'}}).success).toBe(false);
    expect(alliancePaymentSettingsSchema.safeParse({...base, extra: 1}).success).toBe(false);
    expect(alliancePaymentSettingsSchema.safeParse({...base, description: 'X|Y'}).success).toBe(false);
    expect(savedAllianceSettings({version: 2})).toBeNull();
  });
});
