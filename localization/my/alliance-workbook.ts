/** Board 6b7f4edf stages 2 and 3 — Alliance BizSmart Excel files.
 *
 * Each workbook copies the bank's own template from its Download Payment Template page (read 15 December 2026; the
 * templates are bank material and are not committed): the same sheet name, headings, fixed labels, cell positions,
 * merged cells, number formats and column widths, and the same kind of file the bank gives. Statutory and Zakat
 * files are Excel 97-2003 workbooks (.xls, as the bank's templates are); salary files are .xlsx. The templates'
 * macros only insert rows and are not written; nor is the "Add New Record / Ctrl + Shift + A" hint that names one.
 *
 * Every value comes from the validated records of alliance-file.ts, so the Excel and Text outputs of one category
 * carry the same data and refuse the same problems. IC, account, reference and employee numbers are text cells;
 * amounts are numbers in the template's own unit and format (sen in the KWSP, SOCSO and EIS templates, ringgit in
 * the salary, LHDN and Zakat templates). Loaded only when an Excel output is chosen, so SheetJS stays off the pack's
 * static graph.
 */
import * as XLSX from 'xlsx';
import {COUNTRIES} from '../../lib/countries';
import {AllianceFileError, prepareAllianceEis, prepareAllianceKwsp, prepareAllianceLhdn, prepareAllianceSalary, prepareAllianceSocso, prepareAllianceZakat,
  type AllianceInput, type AllianceLhdnInput, type AllianceNotice} from './alliance-file';

export const ALLIANCE_XLS_TYPE = 'application/vnd.ms-excel';
export const ALLIANCE_XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export type AllianceWorkbookType = typeof ALLIANCE_XLS_TYPE | typeof ALLIANCE_XLSX_TYPE;
export type AllianceWorkbook = {content: Uint8Array; contentType: AllianceWorkbookType; recordCount: number; totalCents: number; filename: string; notices?: AllianceNotice[]};

/** An Excel 97-2003 sheet has 65,536 rows. */
const XLS_ROWS = 65_536;
/** The LHDN template's totals are formulas over rows 17 to 1921: at most 1,905 employees. */
export const ALLIANCE_LHDN_EXCEL_ROWS = 1905;
const END_ROW = 'DO NOT INSERT RECORD(s) BEYOND THIS ROW';

type Cells = Record<string, XLSX.CellObject>;
const at = (row: number, col: number) => XLSX.utils.encode_cell({r: row - 1, c: col});
const text = (v: string, z?: string): XLSX.CellObject => (z ? {t: 's', v, z} : {t: 's', v});
const num = (v: number, z?: string): XLSX.CellObject => (z ? {t: 'n', v, z} : {t: 'n', v});
const ringgit = (cents: number) => cents / 100;
/** A number of up to 15 digits is written as the template's number cell (exact in Excel); a longer one stays text. */
const digits = (value: string, z: string) => (/^\d{1,15}$/.test(value) ? num(Number(value), z) : text(value));
/** Writes one row of values from column A; empty strings and undefined leave the cell empty. */
function row(cells: Cells, r: number, values: readonly (XLSX.CellObject | string | undefined)[]) {
  values.forEach((value, c) => {
    if (value === undefined || value === '') return;
    cells[at(r, c)] = typeof value === 'string' ? text(value) : value;
  });
}
function sheet(cells: Cells, lastRow: number, lastCol: number, widths: readonly number[], merges: readonly string[] = []): XLSX.WorkSheet {
  return {...cells, '!ref': XLSX.utils.encode_range({s: {r: 0, c: 0}, e: {r: lastRow - 1, c: lastCol}}), '!cols': widths.map(wch => ({wch})), '!merges': merges.map(range => XLSX.utils.decode_range(range))};
}
function write(sheets: readonly {name: string; sheet: XLSX.WorkSheet; hidden?: boolean}[], bookType: 'biff8' | 'xlsx'): Uint8Array {
  const book = XLSX.utils.book_new();
  for (const one of sheets) XLSX.utils.book_append_sheet(book, one.sheet, one.name);
  book.Workbook = {Sheets: sheets.map(one => ({name: one.name, Hidden: one.hidden ? 1 : 0}))};
  return new Uint8Array(XLSX.write(book, {type: 'buffer', bookType, compression: bookType === 'xlsx'}) as Buffer);
}
function fits(records: number, firstRow: number, limit = XLS_ROWS) {
  // The record rows plus the template's closing row must stay inside the sheet.
  if (firstRow + records > limit) throw new AllianceFileError([`The bank's Excel template holds at most ${(limit - firstRow).toLocaleString('en')} employees. Use the Text file for this month.`]);
}

/** A formula the .xls writer stores as parsed tokens (SheetJS writes a BIFF8 formula only from `bf`): one built-in
 *  function of one area argument, both ends relative. SUM is function 4 and COUNT function 0 of the BIFF8 table. */
function formula(f: 'SUM' | 'COUNT', range: string, value: number, z: string): XLSX.CellObject {
  const area = XLSX.utils.decode_range(range), tokens = Buffer.alloc(13);
  tokens[0] = 0x25; // tAreaR
  tokens.writeUInt16LE(area.s.r, 1); tokens.writeUInt16LE(area.e.r, 3);
  tokens.writeUInt16LE(area.s.c | 0xc000, 5); tokens.writeUInt16LE(area.e.c | 0xc000, 7);
  tokens[9] = 0x42; tokens[10] = 1; tokens.writeUInt16LE(f === 'SUM' ? 4 : 0, 11); // tFuncVarV, one argument
  const parsed = Buffer.alloc(2 + tokens.length);
  parsed.writeUInt16LE(tokens.length, 0); tokens.copy(parsed, 2);
  return {t: 'n', v: value, f: `${f}(${range})`, z, bf: parsed} as XLSX.CellObject;
}

const SALARY_BP_HEADINGS = ['Payment Mode', 'Beneficiary Name', 'Beneficiary Account', 'Beneficiary Bank Code', 'Amount', 'Payment Description', 'Payment Reference',
  'Beneficiary New IC No', 'Beneficiary Old IC No', 'Beneficiary Business Registration', 'Beneficiary Others', 'Payment Advice Indicator', 'Mobile Phone No',
  'Beneficiary Email 1', 'Beneficiary Email 2', 'Generic Payment Information',
  ...Array.from({length: 10}, (_, i) => [`Invoice Date ${i + 1}`, `Invoice Amount ${i + 1}`, `Payment Amount ${i + 1}`, `Payment Description ${i + 1}`]).flat(),
  'Batch Reference No.', 'Payment Date', 'Beneficiary Address'];
const SALARY_SBP_HEADINGS = ['Payment Mode', 'Beneficiary Name', 'Beneficiary Account / DuitNow ID Number', 'Beneficiary Bank Code / DuitNow ID Type', 'Amount',
  'Payment Description', 'Payment Reference', 'Beneficiary New IC No', 'Beneficiary Old IC No', 'Beneficiary Business Registration', 'Beneficiary Others',
  'Beneficiary Address', 'Beneficiary Email 1', 'Beneficiary Email 2'];

/** Payroll / Bulk Payment (sheet "BP New FIle Format", the bank's spelling) or Bulk Single Payment (Sheet1): one
 *  heading row and one row per payee from row 2; the BP invoice columns stay empty. */
function salaryWorkbook(p: Extract<AllianceInput, {format: 'salary_bp' | 'salary_sbp'}>): AllianceWorkbook {
  const s = prepareAllianceSalary(p), bp = p.format === 'salary_bp', headings = bp ? SALARY_BP_HEADINGS : SALARY_SBP_HEADINGS, cells: Cells = {};
  row(cells, 1, headings);
  s.records.forEach((r, i) => row(cells, i + 2, [r.mode, r.name, text(r.account, '@'), r.bankCode, num(ringgit(r.amountCents), '0.00'), r.description, r.reference,
    r.newIc ? text(r.newIc, '@') : undefined, undefined, undefined, r.other, bp ? 'N' : undefined]));
  const widths = bp ? [20.18, 23.91, 23.91, 20.18, 20.18, 20.18, 20.18, 20.18, 20.18, 20.18, 20.18, 20.18] : [13.18, 27, 23.36, 14.09, 16, 39.73, 22, 19.55, 19, 30, 20.27, 22.36, 25.64, 23.73];
  const content = write([{name: bp ? 'BP New FIle Format' : 'Sheet1', sheet: sheet(cells, s.recordCount + 1, headings.length - 1, widths)}], 'xlsx');
  return {content, contentType: ALLIANCE_XLSX_TYPE, recordCount: s.recordCount, totalCents: s.totalCents, filename: s.stem + '.xlsx'};
}

/** KWSP (sheet EPF): company block in B2 to B5, headings in row 8, members from row 9, then the closing row. */
function kwspWorkbook(p: Extract<AllianceInput, {format: 'kwsp'}>): AllianceWorkbook {
  const k = prepareAllianceKwsp(p), cells: Cells = {}, amount = '0000000000000';
  fits(k.recordCount, 9);
  row(cells, 1, ['COMPANY INFO']);
  row(cells, 2, ['Officer In Charge', k.officer]);
  row(cells, 3, ['Contact No', digits(k.contact, '00000000000000000000')]);
  row(cells, 4, ['Employer Ref No', digits(k.employer, '0000000000000000000')]);
  row(cells, 5, ['Month of Contribution', num(Number(k.month), '0000')]);
  row(cells, 7, ['RECORDS']);
  row(cells, 8, ['Member No', 'NRIC Prefix', 'NRIC No', 'Initial', 'Name', 'Employer Amount', 'Employee Amount', 'Employee ID', 'Employee Salary']);
  k.records.forEach((r, i) => row(cells, 9 + i, [num(r.member, '00000000'), r.prefix.trim(), text(r.ic || '0'.repeat(12), '@'), r.initials, r.name,
    num(r.employerCents, amount), num(r.employeeCents, amount), r.employeeId ? text(r.employeeId, '@') : undefined, num(r.wageCents, amount)]));
  const end = 9 + k.recordCount;
  row(cells, end, [END_ROW]);
  const content = write([{name: 'EPF', sheet: sheet(cells, end, 8, [20.77, 21.08, 12.77, 9.08, 16.62, 16.85, 17.38, 11.77, 15.77], [`A${end}:I${end}`])}], 'biff8');
  return {content, contentType: ALLIANCE_XLS_TYPE, recordCount: k.recordCount, totalCents: k.totalCents, filename: k.stem + '.xls'};
}

const MMYY = (periodKey: string) => num(Number(periodKey.slice(5, 7) + periodKey.slice(2, 4)), '0000');

/** SOCSO, November 2026 template (sheet SOCSO): employer and month in B2 and B3, headings in row 8 up to SKBBK Amount. */
function socsoWorkbook(p: Extract<AllianceInput, {format: 'socso'}>): AllianceWorkbook {
  const s = prepareAllianceSocso(p), cells: Cells = {};
  fits(s.recordCount, 9);
  row(cells, 1, ['COMPANY INFO']);
  row(cells, 2, ['Employer Ref No', text(s.employer, '@')]);
  row(cells, 3, ['Month of Contribution', MMYY(p.periodKey)]);
  row(cells, 7, ['RECORDS']);
  row(cells, 8, ['SOCSO No (Optional)', 'NRIC Prefix', 'NRIC No (*mandatory)', 'Name', 'Amount', 'Salary', 'SKBBK Amount']);
  s.records.forEach((r, i) => row(cells, 9 + i, [r.member ? text(r.member, '@') : undefined, undefined, text(r.ic, '@'), r.name,
    num(r.contributionCents, '0000'), num(r.wageCents, '0000000000000'), num(r.skbbkCents)]));
  const end = 9 + s.recordCount;
  row(cells, end, [END_ROW]);
  const content = write([{name: 'SOCSO', sheet: sheet(cells, end, 6, [20.86, 21.07, 21.07, 16.64, 16.86, 17.43, 19.79], [`A${end}:G${end}`])}], 'biff8');
  return {content, contentType: ALLIANCE_XLS_TYPE, recordCount: s.recordCount, totalCents: s.totalCents, filename: s.stem + '.xls'};
}

/** EIS (sheet SOCSO, with the template's empty Sheet2 and Sheet3): headings up to Amount. An old IC's letter goes in
 *  NRIC Prefix and its digits in NRIC No. */
function eisWorkbook(p: Extract<AllianceInput, {format: 'eis'}>): AllianceWorkbook {
  const e = prepareAllianceEis(p), cells: Cells = {};
  fits(e.recordCount, 9);
  row(cells, 1, ['COMPANY INFO']);
  row(cells, 2, ['Employer Ref No', text(e.employer, '@')]);
  row(cells, 3, ['Month of Contribution', MMYY(p.periodKey)]);
  row(cells, 7, ['RECORDS']);
  row(cells, 8, ['SOCSO No (Optional)', 'NRIC Prefix', 'NRIC No (*mandatory)', 'Name', 'Amount']);
  e.records.forEach((r, i) => {
    const prefix = /^[A-Z]/.test(r.ic) ? r.ic[0] : '';
    row(cells, 9 + i, [r.member ? text(r.member, '@') : undefined, prefix, text(r.ic.slice(prefix.length), '@'), r.name, num(r.amountCents, '0000')]);
  });
  const end = 9 + e.recordCount;
  row(cells, end, [END_ROW]);
  const content = write([
    {name: 'SOCSO', sheet: sheet(cells, end, 4, [20.43, 20.71, 20.71, 16.29, 16.57], [`A${end}:E${end}`])},
    {name: 'Sheet2', sheet: {}}, {name: 'Sheet3', sheet: {}},
  ], 'biff8');
  return {content, contentType: ALLIANCE_XLS_TYPE, recordCount: e.recordCount, totalCents: e.totalCents, filename: e.stem + '.xls'};
}

const LHDN_MERGES = ['G10:J10', 'G11:J11', 'G12:J13', 'E6:H6', 'E10:F10', 'E11:F11', 'E12:F13', 'C9:D9', 'A5:D5', 'G7:H7', 'G8:H8', 'G9:H9', 'E7:F7', 'E9:F9', 'E8:F8',
  'A9:B9', 'C4:D4', 'A6:B6', 'A7:B7', 'A8:B8', 'C8:D8', 'C7:D7', 'C6:D6', 'C13:D13', 'A11:B11', 'A10:B10', 'A13:B13', 'A12:B12', 'C12:D12', 'C11:D11', 'C10:D10'];

/** LHDN / PCB, the CP39 template (sheet Pekerja and the hidden country-code sheet Kod Negara). Totals in G7 to J9 are
 *  the template's SUM and COUNT formulas over rows 17 to 1921, written as formulas with their values. PCB and CP38
 *  cells are written only when there is a deduction, so the COUNT formulas count deductions as the template does. */
function lhdnWorkbook(p: AllianceLhdnInput): AllianceWorkbook {
  const l = prepareAllianceLhdn(p), cells: Cells = {}, employer = p.employer;
  if (l.recordCount > ALLIANCE_LHDN_EXCEL_ROWS) throw new AllianceFileError([`The bank's LHDN Excel template holds at most ${ALLIANCE_LHDN_EXCEL_ROWS.toLocaleString('en')} employees. Use the Text file for this month.`]);
  row(cells, 4, [undefined, undefined, 'Potongan bagi Bulan ', undefined, num(Number(p.periodKey.slice(5, 7)), '00'), 'Tahun', num(Number(p.periodKey.slice(0, 4)))]);
  row(cells, 5, ['Butir - butir Majikan']);
  row(cells, 6, ['No. E', undefined, text(l.employer, '@'), undefined, 'Butir-butir Pembayaran']);
  row(cells, 7, ['No.Syarikat', undefined, employer?.registrationNo ? text(employer.registrationNo, '@') : undefined, undefined, 'Jumlah PCB (RM)', undefined,
    formula('SUM', 'H17:H1921', ringgit(l.pcbCents), '#,##0.00'), undefined, 'Bil PCB', formula('COUNT', 'H17:H1921', l.pcbCount, '#,##0')]);
  row(cells, 8, ['Nama Syarikat ', undefined, employer?.name, undefined, 'Jumlah CP38 (RM)', undefined,
    formula('SUM', 'I17:I1921', ringgit(l.cp38Cents), '#,##0.00'), undefined, 'Bil CP38', formula('COUNT', 'I17:I1921', l.cp38Count, 'General')]);
  row(cells, 9, ['Alamat Syarikat', undefined, employer?.address, undefined, 'Jumlah Besar (RM)', undefined,
    formula('SUM', 'G7:H8', ringgit(l.totalCents), '#,##0.00'), undefined, 'Bil Pekerja', formula('COUNT', 'A17:A1921', l.recordCount, 'General')]);
  row(cells, 10, ['Email', undefined, undefined, undefined, 'No Cek']);
  row(cells, 11, ['No. Telefon', undefined, employer?.phone ? text(employer.phone, '@') : undefined, undefined, 'Tarikh']);
  row(cells, 12, ['Nama Pegawai ', undefined, employer?.officer, undefined, 'Nama & Cawangan Bank']);
  row(cells, 13, ['No.  K/P  Pegawai  ']);
  row(cells, 15, ['Bil', 'No. Fail Cukai Pendapatan', 'Nama Pekerja', 'No. KP Baru', 'No. KP Lama', 'No Paspot', 'Kod Negara', 'Potongan PCB', 'Potongan CP38', 'No Staf']);
  // The template's row 16 carries the field masks of LHDN's converter; it is kept as the template has it.
  row(cells, 16, [undefined, undefined, '999999999PPPPPOOOOOIIIIIUUUUUYYYYYTTTTT', undefined, undefined, text('9999999999', '@')]);
  l.records.forEach((r, i) => row(cells, 17 + i, [num(i + 1), text(r.taxNumber.padStart(10, '0') + r.wifeCode, '@'), r.name, r.ic ? text(r.ic, '@') : undefined,
    r.old ? text(r.old, '@') : undefined, r.passport ? text(r.passport, '@') : undefined, r.country,
    r.pcbCents > 0 ? num(ringgit(r.pcbCents), '#,##0.00') : undefined, r.cp38Cents > 0 ? num(ringgit(r.cp38Cents), '#,##0.00') : undefined,
    r.staff ? text(r.staff, '@') : undefined]));
  const countries: Cells = {};
  COUNTRIES.forEach((country, i) => row(countries, i + 1, [country.name, country.code]));
  const content = write([
    {name: 'Pekerja', sheet: sheet(cells, 16 + Math.max(l.recordCount, 1), 9, [2.29, 10.14, 38.71, 9, 6.43, 7.57, 5.29, 7.29, 7.29, 6], LHDN_MERGES)},
    {name: 'Kod Negara', sheet: sheet(countries, COUNTRIES.length, 1, [34.71, 8.86]), hidden: true},
  ], 'biff8');
  return {content, contentType: ALLIANCE_XLS_TYPE, recordCount: l.recordCount, totalCents: l.totalCents, filename: l.stem + '.xls'};
}

const ZAKAT_HEADINGS = ['Zakat Type Code', 'Applicant Name', 'Applicant New IC No', 'Applicant Old IC No', 'Applicant Business Registration Number', 'Applicant Others',
  'Address 1', 'Address 2', 'Address 3', 'Address 4', 'Address 5', 'Postcode', 'Mobile Phone No', 'Email Address 1', 'Email Address 2', 'Payment Year', 'Amount'];

/** Zakat (sheet Sample of the bank's Excel sample): one heading row, one applicant per row from row 2. */
function zakatWorkbook(p: Extract<AllianceInput, {format: 'zakat'}>): AllianceWorkbook {
  const z = prepareAllianceZakat(p), cells: Cells = {};
  fits(z.recordCount, 2);
  row(cells, 1, ZAKAT_HEADINGS);
  const t = (value: string) => (value ? text(value, '@') : undefined);
  z.records.forEach((r, i) => row(cells, i + 2, [t(r.code), t(r.name), t(r.newIc), t(r.oldIc), t(r.registration), t(r.others), ...r.address.map(t), t(r.postcode), t(r.contact),
    undefined, undefined, num(Number(r.year), '0'), num(ringgit(r.amountCents), '0.00')]));
  const content = write([{name: 'Sample', sheet: sheet(cells, z.recordCount + 1, 16, [11.57, 43.86, 21.57, 21.57, 21.57, 21.57, 27, 27, 27, 27, 27, 12.57, 16, 28.14, 28.14, 10.43, 21.57])}], 'biff8');
  return {content, contentType: ALLIANCE_XLS_TYPE, recordCount: z.recordCount, totalCents: z.totalCents, filename: z.stem + '.xls', notices: z.notices};
}

export function buildAllianceWorkbook(p: AllianceInput): AllianceWorkbook {
  switch (p.format) {
    case 'salary_bp': case 'salary_sbp': return salaryWorkbook(p);
    case 'kwsp': return kwspWorkbook(p);
    case 'socso': return socsoWorkbook(p);
    case 'eis': return eisWorkbook(p);
    case 'lhdn': return lhdnWorkbook(p);
    case 'zakat': return zakatWorkbook(p);
  }
}
