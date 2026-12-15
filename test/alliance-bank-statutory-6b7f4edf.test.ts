/** Board 6b7f4edf stages 2 and 3 — the Alliance BizSmart KWSP, SOCSO (November 2026), EIS and Zakat text files, byte for
 * byte. No database. Every expected record is written out by hand from the bank's field tables (KWSP Upload File
 * Format, SOCSO 12 Digit Text With Header Nov 2026, EIS Contribution Payment 12-digit, Zakat Payment via Payroll), field by
 * field at the guide's widths, not produced by the writer. All names and numbers are fictional. */
import {describe, expect, it} from 'vitest';
import {AllianceFileError, allianceInitials, buildAllianceEisFile, buildAllianceFile, buildAllianceKwspFile, buildAllianceSocsoFile, buildAllianceZakatFile,
  type AllianceEisInput, type AllianceKwspInput, type AllianceSocsoInput, type AllianceZakatInput, type AllianceZakatRow} from '../localization/my/alliance-file';

const problemsOf = (run: () => unknown): readonly string[] => {
  try { run(); } catch (error) { if (error instanceof AllianceFileError) return error.problems; throw error; }
  throw new Error('expected a refusal');
};
const spaces = (n: number) => ' '.repeat(n);

describe('Alliance KWSP / EPF text file (EPF MTHLY FORM A)', () => {
  const kwsp = (over: Partial<AllianceKwspInput> = {}): AllianceKwspInput => ({
    format: 'kwsp', paymentDate: '2027-02-10', periodKey: '2027-01', tapeId: 3, employerNumber: '001234567', officer: 'FICTIONAL OFFICER', contactPhone: '03-2604 3333',
    rows: [
      {key: 'E001', name: 'AHMAD BIN FICTIONAL', employeeCode: 'E001', memberNumber: '12345678', identity: '850101-14-5555', oldIdentity: '', employerCents: 52800, employeeCents: 44000, wageCents: 400000},
      {key: 'E002', name: 'LIM FICTIONAL MEI LING', employeeCode: 'E002', memberNumber: '', identity: '', oldIdentity: 'A1234567', employerCents: 1300, employeeCents: 1100, wageCents: 10000},
    ], ...over});

  it('writes the header, employer record, one detail per member and the trailer at the guide widths', () => {
    const file = buildAllianceKwspFile(kwsp());
    const lines = file.content.split('\r\n');
    expect(lines).toEqual([
      // 1.1 '0', 1.2 file name 16, 1.3 officer 40, 1.4 contact 20 (digits, leading zeros), 1.5 fillers 22.
      '0' + 'EPF MTHLY FORM A' + 'FICTIONAL OFFICER' + spaces(23) + '0000000000' + '0326043333' + spaces(22),
      // 2.1 '1', 2.2 employer reference 19 with leading zeros, 2.3 month MMYY, 2.4 two spaces then N, 2.5 fillers 52.
      '1' + '0000000000001234567' + '0127' + '  N' + spaces(52),
      // 3.1 '2', member 8, prefix 1, IC 12, initials 3, name 34, employer 13, employee 13, employee ID 10, salary 13 (sen).
      '2' + '12345678' + ' ' + '850101145555' + 'ABF' + 'AHMAD BIN FICTIONAL' + spaces(15) + '0000000052800' + '0000000044000' + 'E001' + spaces(6) + '0000000400000',
      // No membership number: zeros. An old IC: its letter in the prefix, digits padded with trailing spaces.
      '2' + '00000000' + 'A' + '1234567' + spaces(5) + 'LFM' + 'LIM FICTIONAL MEI LING' + spaces(12) + '0000000001300' + '0000000001100' + 'E002' + spaces(6) + '0000000010000',
      // 4.1 '3', hash 13 = sum of membership numbers, count 5, employer total 15, employee total 15, fillers 46.
      '3' + '0000012345678' + '00002' + '000000000054100' + '000000000045100' + spaces(46),
    ]);
    expect(lines.map(line => line.length)).toEqual([99, 79, 108, 108, 95]);
    expect(file).toMatchObject({recordCount: 2, totalCents: 99200, filename: 'KWSP_20270210003.txt'});
  });
  it('writes zeros for a member with neither membership number nor IC prefix, and initials from the first three words', () => {
    expect(['SITI', 'NUR AINA', 'TAN AH KOW BIN', '  WONG   FICTIONAL '].map(allianceInitials)).toEqual(['S', 'NA', 'TAK', 'WF']);
    const [, , detail] = buildAllianceKwspFile(kwsp({rows: [{key: 'E009', name: 'SITI', employeeCode: '', memberNumber: '7', identity: '', oldIdentity: '', employerCents: 0, employeeCents: 0, wageCents: 0}]})).content.split('\r\n');
    expect(detail).toBe('2' + '00000007' + ' ' + '000000000000' + 'S  ' + 'SITI' + spaces(30) + '0'.repeat(13) + '0'.repeat(13) + spaces(10) + '0'.repeat(13));
  });
  it('names the company settings and each member problem, field by field', () => {
    expect(problemsOf(() => buildAllianceKwspFile(kwsp({officer: ' ', contactPhone: 'N/A', employerNumber: ''})))).toEqual([
      'Contact name (Bank Account settings, Officer In Charge) is missing.',
      'Contact phone (Bank Account settings) must be digits only, at most 20.',
      'Company EPF employer no. (Statutory settings) must have 1 to 19 digits.',
    ]);
    const base = kwsp().rows[0];
    expect(problemsOf(() => buildAllianceKwspFile(kwsp({rows: [
      {...base, key: 'E003', memberNumber: '123456789'},
      {...base, key: 'E004', memberNumber: '', identity: '', oldIdentity: '', name: 'X'.repeat(35)},
      {...base, key: 'E005', identity: '1234'},
      {...base, key: 'E006', employerCents: -1},
    ]})))).toEqual([
      'E003: EPF member number must be digits only, at most 8.',
      'E004: EPF member number is missing, and there is no IC number to identify the member.',
      "E004: Employee name is longer than the bank's 34 characters.",
      'E005: New IC number must be 12 digits.',
      'E006: Employer EPF must be a saved nonnegative amount.',
    ]);
    expect(problemsOf(() => buildAllianceKwspFile(kwsp({rows: []})))).toEqual(['There are no EPF contributions for the selected month.']);
  });
});

describe('Alliance SOCSO / PERKESO text file with SKBBK (November 2026 layout)', () => {
  const socso = (over: Partial<AllianceSocsoInput> = {}): AllianceSocsoInput => ({
    format: 'socso', paymentDate: '2027-02-15', periodKey: '2027-01', tapeId: 1, employerCode: 'A1234567890B', registrationNo: '201901012345',
    rows: [
      {key: 'E001', name: 'AHMAD BIN FICTIONAL', identity: '850101-14-5555', socsoNumber: '850101145555', employerCents: 6925, employeeCents: 1975, skbbkCents: 1000, wageCents: 400000, change: {status: '', date: ''}},
      {key: 'E002', name: 'SITI FICTIONAL', identity: '900202105566', socsoNumber: 'B12345678', employerCents: 1745, employeeCents: 495, skbbkCents: 0, wageCents: 100000, change: {status: 'B', date: '2027-01-15'}},
    ], ...over});

  it('writes HSOCSO12A, 273-character details at the guide positions and the trailer of contributions plus SKBBK', () => {
    const file = buildAllianceSocsoFile(socso());
    const lines = file.content.split('\r\n');
    expect(lines).toEqual([
      'HSOCSO12A',
      // D, employer 12, IC 12, member 9 (blank when it is the IC), MMYYYY, name 150, employer + employee SOCSO 14 (sen),
      // Myco/SSM 20, date 8, status 1, filler 12, salary 14, SKBBK 14.
      'D' + 'A1234567890B' + '850101145555' + spaces(9) + '012027' + 'AHMAD BIN FICTIONAL' + spaces(131) + '00000000008900' + '201901012345' + spaces(8) + spaces(8) + ' ' + spaces(12) + '00000000400000' + '00000000001000',
      'D' + 'A1234567890B' + '900202105566' + 'B12345678' + '012027' + 'SITI FICTIONAL' + spaces(136) + '00000000002240' + '201901012345' + spaces(8) + '15012027' + 'B' + spaces(12) + '00000000100000' + '00000000000000',
      'T' + '0000002' + '00000000012140',
    ]);
    expect(lines.map(line => line.length)).toEqual([9, 273, 273, 22]);
    // The guide's start and end positions (record type "1 to 2", so a field runs from its start to just before its end):
    // contribution 191–205, Myco 205–225, date 225–233, status 233–234, salary 246–260, SKBBK 260–274.
    const at = (line: string, start: number, end: number) => line.slice(start - 1, end - 1);
    expect([at(lines[1], 191, 205), at(lines[1], 205, 225).trim(), at(lines[2], 225, 233), at(lines[2], 233, 234), at(lines[1], 246, 260), at(lines[1], 260, 274)])
      .toEqual(['00000000008900', '201901012345', '15012027', 'B', '00000000400000', '00000000001000']);
    expect(file).toMatchObject({recordCount: 2, totalCents: 12140, filename: 'SCEF_20270215001.txt'});
  });
  // Owner decision 15 December 2026: the guide's M (died) is written; every other leaving stays H.
  it('writes M with the date for a death in the month and H for any other leaving, at status position 233', () => {
    const base = socso().rows[0], at = (line: string, start: number, end: number) => line.slice(start - 1, end - 1);
    const lines = buildAllianceSocsoFile(socso({rows: [{...base, key: 'E006', change: {status: 'M', date: '2027-01-09'}}, {...base, key: 'E007', change: {status: 'H', date: '2027-01-20'}}]}))
      .content.split('\r\n');
    expect(lines.slice(1, 3).map(line => [at(line, 225, 233), at(line, 233, 234), line.length])).toEqual([['09012027', 'M', 273], ['20012027', 'H', 273]]);
  });
  it('refuses an employee without a Malaysian new IC by name, a month with no recorded wage, and a change outside the month', () => {
    const base = socso().rows[0];
    expect(problemsOf(() => buildAllianceSocsoFile(socso({rows: [
      {...base, key: 'E003', name: 'FICTIONAL VISITOR', identity: '', socsoNumber: ''},
      {...base, key: 'E004', wageCents: null},
      {...base, key: 'E005', change: {status: 'H', date: '2026-12-31'}},
    ]})))).toEqual([
      "E003: FICTIONAL VISITOR has no Malaysian new IC number (12 digits); the bank's SOCSO file has no passport field.",
      "E004: No SOCSO wage was recorded for this month, or the month's runs disagree about it. Review the payroll before downloading.",
      'E005: Employment date must fall in the contribution month.',
    ]);
    expect(problemsOf(() => buildAllianceSocsoFile(socso({employerCode: 'A123 456'})))).toEqual(['Company SOCSO employer code (Statutory settings) must be 1 to 12 letters and digits, with no space.']);
  });
});

describe('Alliance EIS / SIP text file (12-digit employer reference)', () => {
  const eis = (over: Partial<AllianceEisInput> = {}): AllianceEisInput => ({
    format: 'eis', paymentDate: '2027-02-15', periodKey: '2027-01', tapeId: 2, employerCode: 'A1234567890B', registrationNo: '',
    rows: [
      {key: 'E001', name: 'AHMAD BIN FICTIONAL', identity: '850101145555', oldIdentity: '', socsoNumber: '', employerCents: 790, employeeCents: 790, change: {status: 'H', date: '2027-01-31'}},
      {key: 'E002', name: 'TAN FICTIONAL', identity: '', oldIdentity: 'A1234567', socsoNumber: '', employerCents: 40, employeeCents: 40, change: {status: '', date: ''}},
    ], ...over});

  it('writes the 9-character header, 245-character details with the IC right-justified, and the trailer', () => {
    const file = buildAllianceEisFile(eis());
    const lines = file.content.split('\r\n');
    expect(lines).toEqual([
      // H, then the file name EIS12A in its 8-character field.
      'H' + 'EIS12A' + spaces(2),
      // D, employer 12, IC 12 right-justified, member 9, MMYYYY, name 150, employer + employee EIS 14 (sen), Myco 20, date 8, status 1, filler 12.
      'D' + 'A1234567890B' + '850101145555' + spaces(9) + '012027' + 'AHMAD BIN FICTIONAL' + spaces(131) + '00000000001580' + spaces(20) + '31012027' + 'H' + spaces(12),
      'D' + 'A1234567890B' + spaces(4) + 'A1234567' + spaces(9) + '012027' + 'TAN FICTIONAL' + spaces(137) + '00000000000080' + spaces(20) + spaces(8) + ' ' + spaces(12),
      'T' + '0000002' + '00000000001660',
    ]);
    expect(lines.map(line => line.length)).toEqual([9, 245, 245, 22]);
    expect(file).toMatchObject({recordCount: 2, totalCents: 1660, filename: 'SEIS_20270215002.txt'});
  });
  it('writes M with the date for a death in the month and H for any other leaving, at status position 233', () => {
    const base = eis().rows[0], at = (line: string, start: number, end: number) => line.slice(start - 1, end - 1);
    const lines = buildAllianceEisFile(eis({rows: [{...base, key: 'E006', change: {status: 'M', date: '2027-01-09'}}, {...base, key: 'E007', change: {status: 'H', date: '2027-01-20'}}]}))
      .content.split('\r\n');
    expect(lines.slice(1, 3).map(line => [at(line, 225, 233), at(line, 233, 234), line.length])).toEqual([['09012027', 'M', 245], ['20012027', 'H', 245]]);
  });
  it('refuses an employee with only a passport, by name', () => {
    expect(problemsOf(() => buildAllianceEisFile(eis({rows: [{...eis().rows[0], key: 'E003', name: 'FICTIONAL VISITOR', identity: '', oldIdentity: ''}]}))))
      .toEqual(["E003: FICTIONAL VISITOR has no Malaysian IC number (new or old); the bank's EIS file has no passport field."]);
  });
});

describe('Alliance Zakat text file (Lembaga Zakat Selangor)', () => {
  const selangor: AllianceZakatRow = {key: 'E001', name: 'AHMAD BIN FICTIONAL', identity: '850101145555', oldIdentity: '', passport: '', zakatState: 'Selangor',
    addressLines: ['NO 1 JALAN FIKSYEN 1/2', 'TAMAN CONTOH', ''], city: 'SHAH ALAM', state: 'Selangor', postcode: '40000', phone: '+6012-345 6789', amountCents: 5000};
  const zakat = (rows: AllianceZakatRow[]): AllianceZakatInput => ({format: 'zakat', paymentDate: '2027-02-10', periodKey: '2027-01', tapeId: 1, rows});
  const johor = {...selangor, key: 'E002', name: 'SITI FICTIONAL', zakatState: 'Johor'}, unrecorded = {...selangor, key: 'E003', name: 'NUR FICTIONAL', zakatState: null};

  it('writes 17 pipe-separated fields per Selangor employee, one identity only, and lists everyone else as a notice', () => {
    const file = buildAllianceZakatFile(zakat([selangor, johor, unrecorded,
      {...selangor, key: 'E004', name: 'TAN FICTIONAL', identity: '', oldIdentity: 'A1234567', addressLines: ['LOT 5', '', ''], city: 'KLANG', state: 'SELANGOR', postcode: '41000', phone: '0123456789', amountCents: 123456}]));
    expect(file.content.split('\r\n')).toEqual([
      // Code | name | new IC | old IC | business reg. | others | address 1–5 | postcode | contact | email 1 | email 2 | year | amount.
      '010|AHMAD BIN FICTIONAL|850101145555||||NO 1 JALAN FIKSYEN 1/2|TAMAN CONTOH|SHAH ALAM|Selangor||40000|60123456789|||2027|50.00',
      '010|TAN FICTIONAL||A1234567|||LOT 5|KLANG|SELANGOR|||41000|0123456789|||2027|1234.56',
    ]);
    expect(file.notices).toEqual([{key: 'E002', name: 'SITI FICTIONAL', state: 'Johor'}, {key: 'E003', name: 'NUR FICTIONAL', state: null}]);
    expect(file).toMatchObject({recordCount: 2, totalCents: 128456, filename: 'ZAKAT_20270210001.txt'});
  });
  it('refuses when nobody pays Lembaga Zakat Selangor, naming who pays elsewhere', () => {
    expect(problemsOf(() => buildAllianceZakatFile(zakat([johor, unrecorded])))).toEqual([
      'There is no zakat for Lembaga Zakat Selangor in the selected month.',
      "E002: SITI FICTIONAL's zakat goes to Johor, not Lembaga Zakat Selangor.",
      'E003: NUR FICTIONAL has no zakat state recorded.',
    ]);
  });
  it('names a missing identity, a short address, a missing postcode and a missing phone', () => {
    expect(problemsOf(() => buildAllianceZakatFile(zakat([{...selangor, key: 'E005', identity: '', addressLines: ['NO 2', '', ''], city: '', state: '', postcode: '', phone: ''}])))).toEqual([
      'E005: An IC or passport number is required.',
      'E005: Permanent address (Contact & address) needs at least three parts: address lines, city and state.',
      'E005: Permanent address postcode (Contact & address) is missing.',
      'E005: Mobile Phone Number (Contact & address) is missing.',
    ]);
    expect(problemsOf(() => buildAllianceZakatFile(zakat([{...selangor, phone: '+60 12-345 678901'}])))).toEqual(['E001: Mobile Phone Number (Contact & address) must be digits only, at most 12.']);
  });
  it('is reached through the one dispatcher, as every other Alliance file is', () => {
    expect(buildAllianceFile(zakat([selangor])).content).toBe(buildAllianceZakatFile(zakat([selangor])).content);
  });
});
