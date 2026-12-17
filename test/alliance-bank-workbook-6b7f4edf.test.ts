/** Board 6b7f4edf stages 2 and 3 — the Alliance BizSmart Excel files, read back with SheetJS: the kind of file, sheet
 * names, headings, fixed labels, cell positions, number formats, merged cells, formulas and the hidden sheet of each
 * bank template, written out here by hand from the templates (not produced by the writer). No database; all names and
 * numbers are fictional. */
import {describe, expect, it} from 'vitest';
import * as XLSX from 'xlsx';
import {AllianceFileError, buildAllianceFile, type AllianceInput, type AllianceLhdnInput} from '../localization/my/alliance-file';
import {ALLIANCE_LHDN_EXCEL_ROWS, ALLIANCE_XLS_TYPE, ALLIANCE_XLSX_TYPE, buildAllianceWorkbook} from '../localization/my/alliance-workbook';
import {COUNTRIES} from '../lib/countries';

const dated = {paymentDate: '2027-02-10', periodKey: '2027-01', tapeId: 4};
const none = {status: '' as const, date: ''};
const read = (bytes: Uint8Array) => XLSX.read(bytes, {type: 'array', cellNF: true, cellFormula: true});
/** Each cell's type, value and number format (and formula when it has one), by address. */
const cells = (sheet: XLSX.WorkSheet, addresses: string[]) => Object.fromEntries(addresses.map(address => {
  const cell = sheet[address] as XLSX.CellObject | undefined;
  return [address, cell ? {t: cell.t, v: cell.v, ...(cell.z && cell.z !== 'General' ? {z: cell.z} : {}), ...(cell.f ? {f: cell.f} : {})} : null];
}));
const row = (sheet: XLSX.WorkSheet, r: number, columns: number) => Array.from({length: columns}, (_, c) => (sheet[XLSX.utils.encode_cell({r: r - 1, c})] as XLSX.CellObject | undefined)?.v ?? null);
const merges = (sheet: XLSX.WorkSheet) => (sheet['!merges'] ?? []).map(range => XLSX.utils.encode_range(range)).sort();
const problemsOf = (run: () => unknown): readonly string[] => {
  try { run(); } catch (error) { if (error instanceof AllianceFileError) return error.problems; throw error; }
  throw new Error('expected a refusal');
};
/** An Excel 97-2003 workbook is an OLE compound file; an .xlsx is a zip. */
const kind = (bytes: Uint8Array) => (bytes[0] === 0xd0 && bytes[1] === 0xcf ? 'xls' : bytes[0] === 0x50 && bytes[1] === 0x4b ? 'xlsx' : 'other');

describe('Alliance salary Excel files (.xlsx)', () => {
  const salary = (format: 'salary_bp' | 'salary_sbp'): AllianceInput => ({...dated, format, description: null, idCheck: true, rows: [
    {key: 'E001', name: 'FICTIONAL PAYEE ONE', employeeCode: 'E001', bank: 'alliance_bank', account: '142081213456789', amountCents: 123456, identity: '900101145678'},
    {key: 'E002', name: 'FICTIONAL PAYEE TWO', employeeCode: 'E002', bank: 'hong_leong_bank', account: '00100930757', amountCents: 100, identity: 'A1234567'},
  ]});
  it('writes the BP template: sheet "BP New FIle Format", its headings, one row per payee, account and IC as text, amount in ringgit', () => {
    const file = buildAllianceWorkbook(salary('salary_bp'));
    expect(file).toMatchObject({contentType: ALLIANCE_XLSX_TYPE, recordCount: 2, totalCents: 123556, filename: 'BP_20270210004.xlsx'});
    expect(kind(file.content)).toBe('xlsx');
    const book = read(file.content), sheet = book.Sheets['BP New FIle Format'];
    expect(book.SheetNames).toEqual(['BP New FIle Format']);
    expect(row(sheet, 1, 16)).toEqual(['Payment Mode', 'Beneficiary Name', 'Beneficiary Account', 'Beneficiary Bank Code', 'Amount', 'Payment Description', 'Payment Reference',
      'Beneficiary New IC No', 'Beneficiary Old IC No', 'Beneficiary Business Registration', 'Beneficiary Others', 'Payment Advice Indicator', 'Mobile Phone No',
      'Beneficiary Email 1', 'Beneficiary Email 2', 'Generic Payment Information']);
    expect(row(sheet, 1, 59).slice(16, 20)).toEqual(['Invoice Date 1', 'Invoice Amount 1', 'Payment Amount 1', 'Payment Description 1']);
    expect(row(sheet, 1, 59).slice(56)).toEqual(['Batch Reference No.', 'Payment Date', 'Beneficiary Address']);
    expect(row(sheet, 2, 12)).toEqual(['LIP', 'FICTIONAL PAYEE ONE', '142081213456789', 'MFBBMYKL', 1234.56, 'SALARY JAN 2027', 'E001', '900101145678', null, null, null, 'N']);
    expect(row(sheet, 3, 12)).toEqual(['LGP', 'FICTIONAL PAYEE TWO', '00100930757', 'HLBBMYKL', 1, 'SALARY JAN 2027', 'E002', null, null, null, 'A1234567', 'N']);
    expect(cells(sheet, ['C2', 'E2', 'H2'])).toEqual({C2: {t: 's', v: '142081213456789', z: '@'}, E2: {t: 'n', v: 1234.56, z: '0.00'}, H2: {t: 's', v: '900101145678', z: '@'}});
    expect(sheet['!ref']).toBe('A1:BG3');
  });
  it('writes the SBP template: Sheet1 with its 14 headings and no Payment Advice Indicator', () => {
    const file = buildAllianceWorkbook(salary('salary_sbp')), book = read(file.content), sheet = book.Sheets.Sheet1;
    expect([book.SheetNames, file.filename]).toEqual([['Sheet1'], 'SBP_20270210004.xlsx']);
    expect(row(sheet, 1, 14)).toEqual(['Payment Mode', 'Beneficiary Name', 'Beneficiary Account / DuitNow ID Number', 'Beneficiary Bank Code / DuitNow ID Type', 'Amount',
      'Payment Description', 'Payment Reference', 'Beneficiary New IC No', 'Beneficiary Old IC No', 'Beneficiary Business Registration', 'Beneficiary Others',
      'Beneficiary Address', 'Beneficiary Email 1', 'Beneficiary Email 2']);
    expect(row(sheet, 3, 14)).toEqual(['LGP', 'FICTIONAL PAYEE TWO', '00100930757', 'HLBBMYKL', 1, 'SALARY JAN 2027', 'E002', null, null, null, 'A1234567', null, null, null]);
  });
});

describe('Alliance statutory Excel files (.xls, as the bank gives them)', () => {
  it('KWSP: sheet EPF, the company block, headings in row 8, members from row 9 in sen, and the closing row', () => {
    const file = buildAllianceWorkbook({...dated, format: 'kwsp', employerNumber: '001234567', officer: 'FICTIONAL OFFICER', contactPhone: '0326043333', rows: [
      {key: 'E001', name: 'AHMAD BIN FICTIONAL', employeeCode: 'E001', memberNumber: '12345678', identity: '850101145555', oldIdentity: '', employerCents: 52800, employeeCents: 44000, wageCents: 400000},
      {key: 'E002', name: 'LIM FICTIONAL', employeeCode: 'E002', memberNumber: '', identity: '', oldIdentity: 'A1234567', employerCents: 1300, employeeCents: 1100, wageCents: 10000},
    ]});
    expect(file).toMatchObject({contentType: ALLIANCE_XLS_TYPE, recordCount: 2, totalCents: 99200, filename: 'KWSP_20270210004.xls'});
    expect(kind(file.content)).toBe('xls');
    const book = read(file.content), sheet = book.Sheets.EPF;
    expect(book.SheetNames).toEqual(['EPF']);
    expect([1, 2, 3, 4, 5, 7].map(r => row(sheet, r, 1)[0])).toEqual(['COMPANY INFO', 'Officer In Charge', 'Contact No', 'Employer Ref No', 'Month of Contribution', 'RECORDS']);
    expect(cells(sheet, ['B2', 'B3', 'B4', 'B5'])).toEqual({
      B2: {t: 's', v: 'FICTIONAL OFFICER'}, B3: {t: 'n', v: 326043333, z: '00000000000000000000'},
      B4: {t: 'n', v: 1234567, z: '0000000000000000000'}, B5: {t: 'n', v: 127, z: '0000'},
    });
    expect(row(sheet, 8, 9)).toEqual(['Member No', 'NRIC Prefix', 'NRIC No', 'Initial', 'Name', 'Employer Amount', 'Employee Amount', 'Employee ID', 'Employee Salary']);
    expect(row(sheet, 9, 9)).toEqual([12345678, null, '850101145555', 'ABF', 'AHMAD BIN FICTIONAL', 52800, 44000, 'E001', 400000]);
    expect(row(sheet, 10, 9)).toEqual([0, 'A', '1234567', 'LF', 'LIM FICTIONAL', 1300, 1100, 'E002', 10000]);
    expect(cells(sheet, ['A9', 'C9', 'F9', 'I9'])).toEqual({A9: {t: 'n', v: 12345678, z: '00000000'}, C9: {t: 's', v: '850101145555', z: '@'},
      F9: {t: 'n', v: 52800, z: '0000000000000'}, I9: {t: 'n', v: 400000, z: '0000000000000'}});
    expect(row(sheet, 11, 1)).toEqual(['DO NOT INSERT RECORD(s) BEYOND THIS ROW']);
    expect(merges(sheet)).toEqual(['A11:I11']);
  });
  it('SOCSO (November 2026): sheet SOCSO, employer as text, headings to SKBBK Amount, contribution, salary and SKBBK in sen', () => {
    const file = buildAllianceWorkbook({...dated, format: 'socso', employerCode: 'A1234567890B', registrationNo: '', rows: [
      {key: 'E001', name: 'AHMAD BIN FICTIONAL', identity: '850101145555', socsoNumber: 'B12345678', employerCents: 6925, employeeCents: 1975, skbbkCents: 1000, wageCents: 400000, change: none},
    ]});
    expect([file.filename, file.contentType, kind(file.content)]).toEqual(['SCEF_20270210004.xls', ALLIANCE_XLS_TYPE, 'xls']);
    const book = read(file.content), sheet = book.Sheets.SOCSO;
    expect(book.SheetNames).toEqual(['SOCSO']);
    expect(cells(sheet, ['A1', 'A2', 'B2', 'A3', 'B3', 'A7'])).toEqual({A1: {t: 's', v: 'COMPANY INFO'}, A2: {t: 's', v: 'Employer Ref No'}, B2: {t: 's', v: 'A1234567890B', z: '@'},
      A3: {t: 's', v: 'Month of Contribution'}, B3: {t: 'n', v: 127, z: '0000'}, A7: {t: 's', v: 'RECORDS'}});
    expect(row(sheet, 8, 7)).toEqual(['SOCSO No (Optional)', 'NRIC Prefix', 'NRIC No (*mandatory)', 'Name', 'Amount', 'Salary', 'SKBBK Amount']);
    expect(row(sheet, 9, 7)).toEqual(['B12345678', null, '850101145555', 'AHMAD BIN FICTIONAL', 8900, 400000, 1000]);
    expect(cells(sheet, ['E9', 'F9'])).toEqual({E9: {t: 'n', v: 8900, z: '0000'}, F9: {t: 'n', v: 400000, z: '0000000000000'}});
    expect([row(sheet, 10, 1)[0], merges(sheet)]).toEqual(['DO NOT INSERT RECORD(s) BEYOND THIS ROW', ['A10:G10']]);
  });
  it('EIS: sheet SOCSO with the empty Sheet2 and Sheet3, an old IC split into its prefix and digits', () => {
    const file = buildAllianceWorkbook({...dated, format: 'eis', employerCode: 'A1234567890B', registrationNo: '', rows: [
      {key: 'E001', name: 'AHMAD BIN FICTIONAL', identity: '850101145555', oldIdentity: '', socsoNumber: '', employerCents: 790, employeeCents: 790, change: none},
      {key: 'E002', name: 'TAN FICTIONAL', identity: '', oldIdentity: 'H1234567', socsoNumber: '', employerCents: 40, employeeCents: 40, change: none},
    ]});
    expect([file.filename, file.totalCents, kind(file.content)]).toEqual(['SEIS_20270210004.xls', 1660, 'xls']);
    const book = read(file.content), sheet = book.Sheets.SOCSO;
    expect(book.SheetNames).toEqual(['SOCSO', 'Sheet2', 'Sheet3']);
    expect(Object.keys(book.Sheets.Sheet2).filter(key => !key.startsWith('!'))).toEqual([]);
    expect(row(sheet, 8, 5)).toEqual(['SOCSO No (Optional)', 'NRIC Prefix', 'NRIC No (*mandatory)', 'Name', 'Amount']);
    expect(row(sheet, 9, 5)).toEqual([null, null, '850101145555', 'AHMAD BIN FICTIONAL', 1580]);
    expect(row(sheet, 10, 5)).toEqual([null, 'H', '1234567', 'TAN FICTIONAL', 80]);
    expect(merges(sheet)).toEqual(['A11:E11']);
  });
  it('LHDN: the CP39 template, its employer block, the SUM and COUNT formulas over rows 17 to 1921, and the hidden Kod Negara sheet', () => {
    const input: AllianceLhdnInput = {...dated, format: 'lhdn', employerNumber: '9005280-5',
      employer: {name: 'FICTIONAL SDN BHD', registrationNo: '202001012345', address: '1 JALAN FIKSYEN, 40000 SHAH ALAM, Selangor', phone: '0312345678', officer: 'FICTIONAL OFFICER'},
      rows: [
        {key: 'E001', name: 'FICTIONAL TAXPAYER', employeeCode: 'E001', taxNumber: 'SG 0265359309-0', identity: '850101015555', oldIdentity: '', passport: '', countryCode: '', pcbCents: 5500, cp38Cents: 5500},
        {key: 'E002', name: 'FICTIONAL VISITOR', employeeCode: 'E002', taxNumber: 'OG12345678902', identity: '', oldIdentity: '', passport: 'K1234567', countryCode: 'ID', pcbCents: 120000, cp38Cents: 0},
      ]};
    const file = buildAllianceWorkbook(input);
    expect([file.filename, file.contentType, file.recordCount, file.totalCents, kind(file.content)]).toEqual(['LHDN_20270210004.xls', ALLIANCE_XLS_TYPE, 2, 131000, 'xls']);
    const book = read(file.content), sheet = book.Sheets.Pekerja;
    expect(book.SheetNames).toEqual(['Pekerja', 'Kod Negara']);
    expect(book.Workbook?.Sheets?.map(one => [one.name, one.Hidden ?? 0])).toEqual([['Pekerja', 0], ['Kod Negara', 1]]);
    expect(cells(sheet, ['C4', 'E4', 'F4', 'G4', 'A5', 'A6', 'C6', 'E6', 'A7', 'C7', 'A8', 'C8', 'A9', 'C9', 'A10', 'E10', 'A11', 'C11', 'E11', 'A12', 'C12', 'E12', 'A13'])).toEqual({
      C4: {t: 's', v: 'Potongan bagi Bulan '}, E4: {t: 'n', v: 1, z: '00'}, F4: {t: 's', v: 'Tahun'}, G4: {t: 'n', v: 2027},
      A5: {t: 's', v: 'Butir - butir Majikan'}, A6: {t: 's', v: 'No. E'}, C6: {t: 's', v: '90052805', z: '@'}, E6: {t: 's', v: 'Butir-butir Pembayaran'},
      A7: {t: 's', v: 'No.Syarikat'}, C7: {t: 's', v: '202001012345', z: '@'}, A8: {t: 's', v: 'Nama Syarikat '}, C8: {t: 's', v: 'FICTIONAL SDN BHD'},
      A9: {t: 's', v: 'Alamat Syarikat'}, C9: {t: 's', v: '1 JALAN FIKSYEN, 40000 SHAH ALAM, Selangor'}, A10: {t: 's', v: 'Email'}, E10: {t: 's', v: 'No Cek'},
      A11: {t: 's', v: 'No. Telefon'}, C11: {t: 's', v: '0312345678', z: '@'}, E11: {t: 's', v: 'Tarikh'},
      A12: {t: 's', v: 'Nama Pegawai '}, C12: {t: 's', v: 'FICTIONAL OFFICER'}, E12: {t: 's', v: 'Nama & Cawangan Bank'}, A13: {t: 's', v: 'No.  K/P  Pegawai  '},
    });
    // The totals are the template's formulas, stored as formulas, each with its value.
    expect(cells(sheet, ['E7', 'G7', 'I7', 'J7', 'E8', 'G8', 'I8', 'J8', 'E9', 'G9', 'I9', 'J9'])).toEqual({
      E7: {t: 's', v: 'Jumlah PCB (RM)'}, G7: {t: 'n', v: 1255, z: '#,##0.00', f: 'SUM(H17:H1921)'}, I7: {t: 's', v: 'Bil PCB'}, J7: {t: 'n', v: 2, z: '#,##0', f: 'COUNT(H17:H1921)'},
      E8: {t: 's', v: 'Jumlah CP38 (RM)'}, G8: {t: 'n', v: 55, z: '#,##0.00', f: 'SUM(I17:I1921)'}, I8: {t: 's', v: 'Bil CP38'}, J8: {t: 'n', v: 1, f: 'COUNT(I17:I1921)'},
      E9: {t: 's', v: 'Jumlah Besar (RM)'}, G9: {t: 'n', v: 1310, z: '#,##0.00', f: 'SUM(G7:H8)'}, I9: {t: 's', v: 'Bil Pekerja'}, J9: {t: 'n', v: 2, f: 'COUNT(A17:A1921)'},
    });
    expect(row(sheet, 15, 10)).toEqual(['Bil', 'No. Fail Cukai Pendapatan', 'Nama Pekerja', 'No. KP Baru', 'No. KP Lama', 'No Paspot', 'Kod Negara', 'Potongan PCB', 'Potongan CP38', 'No Staf']);
    // Tax file number: the 10-digit reference then the Wife Code, as text. A CP38 of nothing leaves its cell empty, so COUNT counts deductions.
    expect(row(sheet, 17, 10)).toEqual([1, '02653593090', 'FICTIONAL TAXPAYER', '850101015555', null, null, null, 55, 55, 'E001']);
    expect(row(sheet, 18, 10)).toEqual([2, '12345678902', 'FICTIONAL VISITOR', null, null, 'K1234567', 'ID', 1200, null, 'E002']);
    expect(cells(sheet, ['B17', 'H17'])).toEqual({B17: {t: 's', v: '02653593090', z: '@'}, H17: {t: 'n', v: 55, z: '#,##0.00'}});
    expect(merges(sheet)).toEqual(['A10:B10', 'A11:B11', 'A12:B12', 'A13:B13', 'A5:D5', 'A6:B6', 'A7:B7', 'A8:B8', 'A9:B9', 'C10:D10', 'C11:D11', 'C12:D12', 'C13:D13', 'C4:D4',
      'C6:D6', 'C7:D7', 'C8:D8', 'C9:D9', 'E10:F10', 'E11:F11', 'E12:F13', 'E6:H6', 'E7:F7', 'E8:F8', 'E9:F9', 'G10:J10', 'G11:J11', 'G12:J13', 'G7:H7', 'G8:H8', 'G9:H9']);
    const countries = book.Sheets['Kod Negara'];
    expect(row(countries, 1, 2)).toEqual([COUNTRIES[0].name, COUNTRIES[0].code]);
    expect(countries['!ref']).toBe(`A1:B${COUNTRIES.length}`);
    // The text file of the same month carries the same totals.
    expect(buildAllianceFile(input).totalCents).toBe(file.totalCents);
  });
  it('LHDN: refuses more employees than the template rows hold, and points to the Text file', () => {
    const one = {key: 'E', name: 'FICTIONAL', employeeCode: '', taxNumber: 'SG10', identity: '850101015555', oldIdentity: '', passport: '', countryCode: '', pcbCents: 100, cp38Cents: 0};
    const rows = Array.from({length: ALLIANCE_LHDN_EXCEL_ROWS + 1}, (_, i) => ({...one, key: 'E' + i}));
    expect(problemsOf(() => buildAllianceWorkbook({...dated, format: 'lhdn', employerNumber: '1', rows})))
      .toEqual(["The bank's LHDN Excel template holds at most 1,905 employees. Use the Text file for this month."]);
    expect(buildAllianceWorkbook({...dated, format: 'lhdn', employerNumber: '1', rows: rows.slice(1)}).recordCount).toBe(1905);
  });
  it('Zakat: sheet Sample with its 17 headings, Selangor employees only, text identities and the year and amount as numbers', () => {
    const file = buildAllianceWorkbook({...dated, format: 'zakat', rows: [
      {key: 'E001', name: 'AHMAD BIN FICTIONAL', identity: '850101145555', oldIdentity: '', passport: '', zakatState: 'Selangor', addressLines: ['NO 1 JALAN FIKSYEN 1/2', 'TAMAN CONTOH', ''],
        city: 'SHAH ALAM', state: 'Selangor', postcode: '40000', phone: '012-345 6789', amountCents: 5000},
      {key: 'E002', name: 'SITI FICTIONAL', identity: '900202105566', oldIdentity: '', passport: '', zakatState: 'Johor', addressLines: ['', '', ''], city: '', state: '', postcode: '', phone: '', amountCents: 100},
    ]});
    expect([file.filename, file.recordCount, file.totalCents, file.notices, kind(file.content)]).toEqual(['ZAKAT_20270210004.xls', 1, 5000, [{key: 'E002', name: 'SITI FICTIONAL', state: 'Johor'}], 'xls']);
    const book = read(file.content), sheet = book.Sheets.Sample;
    expect(book.SheetNames).toEqual(['Sample']);
    expect(row(sheet, 1, 17)).toEqual(['Zakat Type Code', 'Applicant Name', 'Applicant New IC No', 'Applicant Old IC No', 'Applicant Business Registration Number', 'Applicant Others',
      'Address 1', 'Address 2', 'Address 3', 'Address 4', 'Address 5', 'Postcode', 'Mobile Phone No', 'Email Address 1', 'Email Address 2', 'Payment Year', 'Amount']);
    expect(row(sheet, 2, 17)).toEqual(['010', 'AHMAD BIN FICTIONAL', '850101145555', null, null, null, 'NO 1 JALAN FIKSYEN 1/2', 'TAMAN CONTOH', 'SHAH ALAM', 'Selangor', null, '40000', '0123456789', null, null, 2027, 50]);
    expect(cells(sheet, ['A2', 'L2', 'M2', 'P2', 'Q2'])).toEqual({A2: {t: 's', v: '010', z: '@'}, L2: {t: 's', v: '40000', z: '@'}, M2: {t: 's', v: '0123456789', z: '@'},
      P2: {t: 'n', v: 2027, z: '0'}, Q2: {t: 'n', v: 50, z: '0.00'}});
    expect(sheet['!ref']).toBe('A1:Q2');
  });
  it('refuses in Excel exactly what it refuses in Text', () => {
    const input: AllianceInput = {...dated, format: 'socso', employerCode: 'A1234567890B', registrationNo: '', rows: [
      {key: 'E009', name: 'FICTIONAL VISITOR', identity: '', socsoNumber: '', employerCents: 100, employeeCents: 100, skbbkCents: 0, wageCents: null, change: none}]};
    expect(problemsOf(() => buildAllianceWorkbook(input))).toEqual(problemsOf(() => buildAllianceFile(input)));
    expect(problemsOf(() => buildAllianceWorkbook(input))).toHaveLength(2);
  });
});
