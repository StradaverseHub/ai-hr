/** Board 6b7f4edf — Alliance Bank BizSmart files. Pure, strict ASCII text writers, and the validated records both the
 *  text writers and the Excel writers (alliance-workbook.ts) are made from, so the two outputs carry the same data.
 *
 * Sources (private reporter attachments and the bank's public Download Payment Template page; not committed):
 *  - Alliance BizSmart Bulk Payment & Payroll File Format V1.8 (Aug 2023) and its text sample: BP_ files.
 *  - Alliance BizSmart Single Submission Bulk Payment File Format V1.2 (Sep 2025) and its text sample: SBP_ files.
 *  - Upload PCB Payment file format (LHDN, 2010) and its BizSmart sample: the LHDN / PCB file.
 *  - KWSP Upload File Format (EPF MTHLY FORM A) and its text sample: the KWSP / EPF file.
 *  - SOCSO 12 Digit Text With Header, November 2026 onwards (SCEF_), and its text sample: the SOCSO / PERKESO file.
 *  - EIS Contribution Payment, 12-digit employer reference (SEIS_), and its text sample: the EIS / SIP file.
 *  - Zakat Payment via Payroll file format (Lembaga Zakat Selangor) and its text and Excel samples: the Zakat file.
 *
 * The two salary layouts share their first 11 fields (Payment Mode … Beneficiary Others). Each record follows the bank's
 * own sample exactly, because the guide does not say how a record ends or how an empty field is written:
 *  - BP: those 11 fields plus Payment Advice Indicator 'N', a trailing '|', and an empty optional field written as one
 *    space (the BP sample's own "…|456789012345| | | |N|" record);
 *  - SBP: those 11 fields, an empty field written as nothing, and no trailing '|' (the SBP sample's IBG records).
 * Records are separated by CRLF with none after the last, as in every sample. Payment mode is decided here, never
 * guessed: an Alliance receiving bank is LIP (intrabank), any other bank on Alliance's IBG list is LGP and at most
 * RM500,000 per record. RENTAS (LSP) and Instant Transfer (LIC) need details the payroll does not hold, so a receiving
 * bank that only takes those is refused. Every problem of every record is collected and returned together, named by
 * employee; a value is never truncated, rounded or invented.
 *
 * Where a statutory guide and its own sample disagree, the written guide is followed (ADR alliance-bank-files, stage 2):
 * the KWSP trailer hash is the sum of the membership numbers; the SOCSO trailer total is every contribution plus every
 * SKBBK amount; an EIS detail record is the guide's full 245 characters.
 */
import {BankPaymentFileError} from '../country-pack';
import {maybankReceivingBank, MaybankFileError} from './maybank-v74-file';

export type AllianceFormat = 'salary_bp' | 'salary_sbp' | 'kwsp' | 'socso' | 'eis' | 'lhdn' | 'zakat';
export class AllianceFileError extends BankPaymentFileError {
  constructor(readonly problems: readonly string[]) {
    super(problems.length === 1 ? problems[0] : `${problems.length} problems must be corrected before this file can be made:\n${problems.slice(0, ALLIANCE_PROBLEMS_SHOWN).join('\n')}${problems.length > ALLIANCE_PROBLEMS_SHOWN ? `\n… and ${problems.length - ALLIANCE_PROBLEMS_SHOWN} more.` : ''}`);
    this.name = 'AllianceFileError';
  }
}
/** The refusal names at most this many problems; the count says how many there are. */
export const ALLIANCE_PROBLEMS_SHOWN = 50;

export type AllianceSalaryRow = {
  key: string; name: string; employeeCode: string; bank: string; account: string; amountCents: number;
  /** The employee's identity for the bank's ID check: a 12-digit new IC, or a passport / other ID. Empty when none. */
  identity: string;
};
export type AllianceLhdnRow = {
  key: string; name: string; employeeCode: string; taxNumber: string | null; identity: string; oldIdentity: string;
  passport: string; countryCode: string; pcbCents: number; cp38Cents: number;
};
/** One employee's month for KWSP: the saved EPF legs and the month's EPF wage (Upah), all in sen. */
export type AllianceKwspRow = {
  key: string; name: string; employeeCode: string; memberNumber: string; identity: string; oldIdentity: string;
  employerCents: number; employeeCents: number; wageCents: number;
};
/** The employee's join or leave in the contribution month, from the employment record, as Borang 8A reads it: B with
 *  the join date, M with the leave date when the leaving is a death, H with the leave date for every other leaving, or
 *  nothing. The guides' M follows the written guide (owner decision 15 December 2026); their S and T are not written. */
export type AllianceEmploymentChange = {status: '' | 'B' | 'H' | 'M'; date: string};
/** One employee's month for SOCSO (November 2026 layout): employer plus employee SOCSO, the SKBBK leg and the month's
 *  SOCSO wage, in sen. `wageCents` null means no run of the month recorded one (refused, never a zero). */
export type AllianceSocsoRow = {
  key: string; name: string; identity: string; socsoNumber: string; employerCents: number; employeeCents: number;
  skbbkCents: number; wageCents: number | null; change: AllianceEmploymentChange;
};
/** One employee's month for EIS / SIP: employer plus employee EIS, in sen. */
export type AllianceEisRow = {
  key: string; name: string; identity: string; oldIdentity: string; socsoNumber: string; employerCents: number;
  employeeCents: number; change: AllianceEmploymentChange;
};
/** One employee's salary-deducted zakat for the month, with the home address and phone the zakat body asks for. */
export type AllianceZakatRow = {
  key: string; name: string; identity: string; oldIdentity: string; passport: string; zakatState: string | null;
  addressLines: [string, string, string]; city: string; state: string; postcode: string; phone: string; amountCents: number;
};
type Dated = {paymentDate: string; periodKey: string; tapeId: number};
export type AllianceSalaryInput = Dated & {
  format: 'salary_bp' | 'salary_sbp';
  /** The saved Payment Description, or null for "SALARY <MON> <YEAR>" of the period. */
  description: string | null; idCheck: boolean; rows: AllianceSalaryRow[];
};
/** The employer block of the LHDN Excel template (sheet Pekerja, rows 6 to 13). Text files do not carry it. */
export type AllianceLhdnEmployer = {name: string; registrationNo: string; address: string; phone: string; officer: string};
export type AllianceLhdnInput = Dated & {format: 'lhdn'; employerNumber: string; employer?: AllianceLhdnEmployer; rows: AllianceLhdnRow[]};
export type AllianceKwspInput = Dated & {format: 'kwsp'; employerNumber: string; officer: string; contactPhone: string; rows: AllianceKwspRow[]};
export type AllianceSocsoInput = Dated & {format: 'socso'; employerCode: string; registrationNo: string; rows: AllianceSocsoRow[]};
export type AllianceEisInput = Dated & {format: 'eis'; employerCode: string; registrationNo: string; rows: AllianceEisRow[]};
export type AllianceZakatInput = Dated & {format: 'zakat'; rows: AllianceZakatRow[]};
export type AllianceInput = AllianceSalaryInput | AllianceLhdnInput | AllianceKwspInput | AllianceSocsoInput | AllianceEisInput | AllianceZakatInput;
/** An employee left out of a file for a stated reason the operator must see (not a problem: the file is still right). */
export type AllianceNotice = {key: string; name: string; state: string | null};
export type AllianceBuilt = {content: string; recordCount: number; totalCents: number; filename: string; notices?: AllianceNotice[]};

/** Receiving banks Alliance BizSmart routes within Alliance (Payment Mode LIP). */
const INTRABANK = new Set(['MFBBMYKL', 'ALSRMYKL', 'MBAMMYKL', 'MBAMMY21']);
/** Receiving banks listed for IBG in BOTH supplied Alliance bank-code lists (BP, Aug 2023; SBP, Sep 2025). A bank listed
 *  for RENTAS only in either list is left out: a salary record never falls back to RENTAS. */
const IBG = new Set([
  'PHBMMYKL', 'AIBBMYKL', 'AGOBMYKL', 'RJHIMYKL', 'ARBKMYKL', 'AISLMYKL', 'BIMBMYKL', 'BKRMMYKL', 'BMMBMYKL', 'BOFAMY2X',
  'BKCHMYKL', 'BOTKMYKX', 'BSNAMYK1', 'BNPAMYKL', 'CIBBMYKL', 'CTBBMYKL', 'CITIMYKL', 'DEUTMYKL', 'HLBBMYKL', 'HLIBMYKL',
  'HBMBMYKL', 'HMABMYKL', 'ICBKMYKL', 'CHASMYKX', 'KFHOMYKL', 'MBBEMYKL', 'AFBQMYKL', 'MBISMYKL', 'MHCBMYKA', 'OABBMYKL',
  'OCBCMYKL', 'PBBEMYKL', 'PIBEMYK1', 'RHBBMYKL', 'RHBAMYKL', 'SCBLMYKX', 'SCSRMYKK', 'SMBCMYKL', 'UOVBMYKL',
]);
/** IBG's per-transaction ceiling, from the BP guide's own routing rule ("equal or less than RM500,000"). */
const IBG_LIMIT_CENTS = 500_000_00;
/** Amount 12(2): at most twelve digits, two of them after the decimal point. */
const AMOUNT_MAX_CENTS = 999_999_999_999;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** Lembaga Zakat Selangor is the only zakat body the BizSmart zakat file pays; 010 is its code for zakat on income. */
export const ALLIANCE_ZAKAT_STATE = 'Selangor';
export const ALLIANCE_ZAKAT_CODE = '010';

/** The receiving bank's BizSmart code and payment mode. Reuses the verified receiving-BIC resolution (Islamic variants
 *  by account prefix) and admits only what Alliance's own lists route. */
export function allianceReceivingBank(bank: string, account: string): {code: string; mode: 'LIP' | 'LGP'} {
  let code: string;
  try {
    code = maybankReceivingBank(bank, account).code;
  } catch (error) {
    if (error instanceof MaybankFileError) throw new AllianceFileError(['Receiving bank has no Alliance BizSmart bank code. Correct the employee bank record.']);
    throw error;
  }
  if (INTRABANK.has(code)) return {code, mode: 'LIP'};
  if (IBG.has(code)) return {code, mode: 'LGP'};
  throw new AllianceFileError([`Receiving bank ${code} is not on Alliance's IBG list; a salary payment cannot be sent by RENTAS from this file.`]);
}

/** Printable English with no field separator, quote or line break; never truncated. */
function field(value: string, max: number, label: string, problems: string[], required = true): string {
  const v = value.trim();
  if (required && !v) problems.push(`${label} is missing.`);
  else if (v.length > max) problems.push(`${label} is longer than the bank's ${max} characters.`);
  else if (!/^[\x20-\x7e]*$/.test(v) || /[|"]/.test(v)) problems.push(`${label} contains a character the bank file cannot carry (use printable English, without | or ").`);
  return v;
}
const decimal = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
const zeros = (value: number, width: number) => String(value).padStart(width, '0');
const compact = (value: string | null | undefined) => (value ?? '').trim().replace(/[-\s]/g, '');

function validDates(paymentDate: string, periodKey: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(paymentDate) || new Date(paymentDate + 'T00:00:00Z').toISOString().slice(0, 10) !== paymentDate) throw new AllianceFileError(['Choose a valid payment date.']);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey)) throw new AllianceFileError(['Choose a valid payroll month.']);
}
function validTape(tapeId: number) {
  if (!Number.isInteger(tapeId) || tapeId < 1 || tapeId > 999) throw new AllianceFileError(['Tape ID must be between 001 and 999.']);
}
function sum(values: number[]) {
  const total = values.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(total)) throw new AllianceFileError(['The file total exceeds supported precision.']);
  return total;
}
const output = (lines: string[]) => {
  const content = lines.join('\r\n');
  // Independent output check: one line per record, printable ASCII only.
  if (!/^[\x20-\x7e\r\n]*$/.test(content)) throw new Error('Alliance output verification failed');
  return content;
};
/** A whole-sen amount the bank field can hold; the problem names the field. */
function amount(cents: number, width: number, label: string, problems: string[]) {
  if (!Number.isSafeInteger(cents) || cents < 0) problems.push(`${label} must be a saved nonnegative amount.`);
  else if (String(cents).length > width) problems.push(`${label} exceeds the bank amount field.`);
  return cents;
}
/** Each record's own problems, prefixed by the employee; the record is kept only when it has none. */
function collect<R, T>(rows: readonly R[], key: (row: R) => string, make: (row: R, own: string[]) => T): T[] {
  const problems: string[] = [];
  const out = rows.map(row => {
    const own: string[] = [];
    const made = make(row, own);
    problems.push(...own.map(problem => `${key(row)}: ${problem}`));
    return made;
  });
  if (problems.length) throw new AllianceFileError(problems);
  return out;
}
/** The file name's tail: payment date and Tape ID, as stage 1 names BP_, SBP_ and LHDN_ files. */
export const allianceFileStem = (prefix: string, paymentDate: string, tapeId: number) => `${prefix}_${paymentDate.replace(/-/g, '')}${zeros(tapeId, 3)}`;

export function defaultAllianceDescription(periodKey: string) {
  return `SALARY ${MONTHS[Number(periodKey.slice(5, 7)) - 1]} ${periodKey.slice(0, 4)}`;
}

/** One validated salary record: the fields both the text file and the Excel template carry, blank fields empty. */
export type AllianceSalaryRecord = {mode: 'LIP' | 'LGP'; name: string; account: string; bankCode: string; amountCents: number; description: string; reference: string; newIc: string; other: string};
export function prepareAllianceSalary(p: AllianceSalaryInput) {
  validDates(p.paymentDate, p.periodKey);
  validTape(p.tapeId);
  if (!p.rows.length) throw new AllianceFileError(['There are no payable records for the selected run.']);
  const header: string[] = [];
  const description = field(p.description ?? defaultAllianceDescription(p.periodKey), 20, 'Payment Description (Bank Account settings)', header);
  if (header.length) throw new AllianceFileError(header);
  const records = collect(p.rows, row => row.key, (row, own): AllianceSalaryRecord => {
    const name = field(row.name, 140, 'Bank account holder name', own);
    const account = row.account.trim();
    if (!account) own.push('Bank account number is missing.');
    else if (!/^\d{1,19}$/.test(account)) own.push('Bank account number must be digits only, at most 19.');
    let routing: {code: string; mode: 'LIP' | 'LGP'} | null = null;
    if (!row.bank.trim()) own.push('Bank is missing.');
    else try { routing = allianceReceivingBank(row.bank, account); } catch (error) {
      if (error instanceof AllianceFileError) own.push(...error.problems); else throw error;
    }
    if (!Number.isSafeInteger(row.amountCents) || row.amountCents <= 0) own.push('Net pay must be a positive saved amount.');
    else if (row.amountCents > AMOUNT_MAX_CENTS) own.push('Net pay exceeds the bank amount field.');
    else if (routing?.mode === 'LGP' && row.amountCents > IBG_LIMIT_CENTS) own.push('Net pay exceeds the RM500,000 IBG limit for one record.');
    const reference = field(row.employeeCode, 20, 'Employee ID (Payment Reference)', own, false);
    let newIc = '', other = '';
    if (p.idCheck) {
      const id = row.identity.trim();
      if (/^\d{12}$/.test(id)) newIc = id;
      else if (!id) own.push('An IC or passport number is required for the bank ID check.');
      else other = field(id, 20, 'Passport or other ID (Beneficiary Others)', own);
    }
    return {mode: routing?.mode ?? 'LIP', name, account, bankCode: routing?.code ?? '', amountCents: row.amountCents, description, reference, newIc, other};
  });
  return {records, recordCount: records.length, totalCents: sum(records.map(row => row.amountCents)), stem: allianceFileStem(p.format === 'salary_bp' ? 'BP' : 'SBP', p.paymentDate, p.tapeId)};
}

export function buildAllianceSalaryFile(p: AllianceSalaryInput): AllianceBuilt {
  const prepared = prepareAllianceSalary(p);
  const blank = p.format === 'salary_bp' ? ' ' : '';
  const lines = prepared.records.map(row => {
    const shared = [row.mode, row.name, row.account, row.bankCode, decimal(row.amountCents), row.description, row.reference || blank, row.newIc || blank, blank, blank, row.other || blank];
    return p.format === 'salary_bp' ? [...shared, 'N'].join('|') + '|' : shared.join('|');
  });
  return {content: output(lines), recordCount: prepared.recordCount, totalCents: prepared.totalCents, filename: prepared.stem + '.txt'};
}

/** The saved income tax number, without its SG / OG prefix, is the LHDN reference followed by one Wife Code digit
 *  (0–9, per the PCB upload guide). Never truncated: a reference longer than 10 digits is refused. */
export function lhdnTaxIdentity(saved: string | null | undefined, problems: string[]): {taxNumber: string; wifeCode: string} {
  const raw = (saved ?? '').replace(/[-\s()]/g, '').replace(/^(SG|OG)/i, '');
  if (!/^\d{2,11}$/.test(raw)) { problems.push('Personnel → Income Tax (PCB) → Tax Number must be the reference digits followed by the Wife Code digit (at most 11 digits).'); return {taxNumber: '', wifeCode: ''}; }
  return {taxNumber: raw.slice(0, -1), wifeCode: raw.slice(-1)};
}

export type AllianceLhdnRecord = {taxNumber: string; wifeCode: string; name: string; ic: string; old: string; passport: string; country: string; pcbCents: number; cp38Cents: number; staff: string};
export function prepareAllianceLhdn(p: AllianceLhdnInput) {
  validDates(p.paymentDate, p.periodKey);
  validTape(p.tapeId);
  if (!p.rows.length) throw new AllianceFileError(['There are no PCB or CP38 deductions for the selected month.']);
  const employer = p.employerNumber.replace(/\D/g, '');
  if (!employer || employer.length > 10) throw new AllianceFileError(['Company LHDN employer number (Statutory settings) must have 1 to 10 digits.']);
  const records = collect(p.rows, row => row.key, (row, own): AllianceLhdnRecord => {
    const tax = lhdnTaxIdentity(row.taxNumber, own);
    const name = field(row.name, 60, 'Employee name', own);
    const ic = row.identity.trim(), old = row.oldIdentity.trim(), passport = row.passport.trim();
    if (ic && !/^\d{12}$/.test(ic)) own.push('New IC number must be 12 digits.');
    field(old, 12, 'Old IC number', own, false); field(passport, 12, 'Passport number', own, false);
    if (!ic && !old && !passport) own.push('An IC or passport number is required.');
    const country = passport && !ic && !old ? row.countryCode.trim() : '';
    if (passport && !ic && !old && !/^[A-Z]{2}$/.test(country)) own.push('Passport issuing country must be the saved two-letter code.');
    const staff = field(row.employeeCode, 10, 'Employee ID', own, false);
    if (!Number.isSafeInteger(row.pcbCents) || !Number.isSafeInteger(row.cp38Cents) || row.pcbCents < 0 || row.cp38Cents < 0) own.push('PCB and CP38 must be saved nonnegative amounts.');
    else if (row.pcbCents > 99_999_999 || row.cp38Cents > 99_999_999) own.push('PCB or CP38 exceeds the bank amount field.');
    return {...tax, name, ic, old, passport: ic || old ? '' : passport, country, pcbCents: row.pcbCents, cp38Cents: row.cp38Cents, staff};
  });
  const pcb = sum(records.map(row => row.pcbCents)), cp38 = sum(records.map(row => row.cp38Cents));
  if (pcb > 9_999_999_999 || cp38 > 9_999_999_999) throw new AllianceFileError(['The month total exceeds the bank header field.']);
  return {employer, records, pcbCents: pcb, cp38Cents: cp38, pcbCount: records.filter(row => row.pcbCents > 0).length, cp38Count: records.filter(row => row.cp38Cents > 0).length,
    recordCount: records.length, totalCents: pcb + cp38, stem: allianceFileStem('LHDN', p.paymentDate, p.tapeId)};
}

/** Upload PCB Payment file: H (57) then one D (136) per employee, amounts in sen, right-aligned with leading zeros. */
export function buildAllianceLhdnFile(p: AllianceLhdnInput): AllianceBuilt {
  const prepared = prepareAllianceLhdn(p);
  const details = prepared.records.map(row => ['D', row.taxNumber.padStart(10, '0'), row.wifeCode, row.name.padEnd(60, ' '), row.old.padEnd(12, ' '), row.ic.padEnd(12, ' '),
    row.passport.padEnd(12, ' '), row.country.padEnd(2, ' '), zeros(row.pcbCents, 8), zeros(row.cp38Cents, 8), row.staff.padEnd(10, ' ')].join(''));
  const header = ['H', prepared.employer.padStart(10, '0'), prepared.employer.padStart(10, '0'), p.periodKey.slice(0, 4), p.periodKey.slice(5, 7),
    zeros(prepared.pcbCents, 10), zeros(prepared.pcbCount, 5), zeros(prepared.cp38Cents, 10), zeros(prepared.cp38Count, 5)].join('');
  const lines = [header, ...details];
  if (header.length !== 57 || details.some(line => line.length !== 136)) throw new Error('Alliance LHDN layout width mismatch');
  return {content: output(lines), recordCount: prepared.recordCount, totalCents: prepared.totalCents, filename: prepared.stem + '.txt'};
}

/** Initials for KWSP: the first character of each word of the name, at most three. */
export const allianceInitials = (name: string) => name.trim().split(/\s+/).filter(Boolean).slice(0, 3).map(word => word[0]).join('');

export type AllianceKwspRecord = {member: number; prefix: string; ic: string; initials: string; name: string; employerCents: number; employeeCents: number; employeeId: string; wageCents: number};
/** KWSP (EPF MTHLY FORM A). Membership number 8 digits, zeros when the member has none; the IC is the 12-digit new IC,
 *  or the old IC with its A / H / K prefix in the prefix field, zeros when none. One of the two must identify the member. */
export function prepareAllianceKwsp(p: AllianceKwspInput) {
  validDates(p.paymentDate, p.periodKey);
  validTape(p.tapeId);
  if (!p.rows.length) throw new AllianceFileError(['There are no EPF contributions for the selected month.']);
  const company: string[] = [];
  const officer = field(p.officer, 40, 'Contact name (Bank Account settings, Officer In Charge)', company);
  const contact = compact(p.contactPhone);
  if (!contact) company.push('Contact phone (Bank Account settings) is missing.');
  else if (!/^\d{1,20}$/.test(contact)) company.push('Contact phone (Bank Account settings) must be digits only, at most 20.');
  const employer = compact(p.employerNumber);
  if (!/^\d{1,19}$/.test(employer)) company.push('Company EPF employer no. (Statutory settings) must have 1 to 19 digits.');
  if (company.length) throw new AllianceFileError(company);
  const records = collect(p.rows, row => row.key, (row, own): AllianceKwspRecord => {
    const memberText = compact(row.memberNumber);
    if (memberText && !/^\d{1,8}$/.test(memberText)) own.push('EPF member number must be digits only, at most 8.');
    const newIc = compact(row.identity), oldIc = compact(row.oldIdentity).toUpperCase();
    let prefix = ' ', ic = '', icProblem = false;
    if (/^\d{12}$/.test(newIc)) ic = newIc;
    else if (newIc) { icProblem = true; own.push('New IC number must be 12 digits.'); }
    else if (/^[AHK]\d{1,11}$/.test(oldIc)) { prefix = oldIc[0]; ic = oldIc.slice(1); }
    else if (/^\d{1,12}$/.test(oldIc)) ic = oldIc;
    else if (oldIc) { icProblem = true; own.push('Old IC number must be digits, optionally after an A, H or K prefix, at most 12.'); }
    if (!memberText && !ic && !icProblem) own.push('EPF member number is missing, and there is no IC number to identify the member.');
    const name = field(row.name, 34, 'Employee name', own);
    const employeeId = field(row.employeeCode, 10, 'Employee ID', own, false);
    amount(row.employerCents, 13, 'Employer EPF', own); amount(row.employeeCents, 13, 'Employee EPF', own); amount(row.wageCents, 13, 'EPF wage', own);
    return {member: memberText && /^\d{1,8}$/.test(memberText) ? Number(memberText) : 0, prefix, ic, initials: allianceInitials(name), name,
      employerCents: row.employerCents, employeeCents: row.employeeCents, employeeId, wageCents: row.wageCents};
  });
  const employerTotal = sum(records.map(row => row.employerCents)), employeeTotal = sum(records.map(row => row.employeeCents)), hash = sum(records.map(row => row.member));
  if (String(employerTotal).length > 15 || String(employeeTotal).length > 15 || String(hash).length > 13 || records.length > 99_999) throw new AllianceFileError(['The month total exceeds the bank trailer field.']);
  return {officer, contact, employer, month: p.periodKey.slice(5, 7) + p.periodKey.slice(2, 4), records, hash, employerTotal, employeeTotal,
    recordCount: records.length, totalCents: employerTotal + employeeTotal, stem: allianceFileStem('KWSP', p.paymentDate, p.tapeId)};
}

/** KWSP text: header 99, employer record 79, one 108-character detail per member, trailer 95; amounts in sen. */
export function buildAllianceKwspFile(p: AllianceKwspInput): AllianceBuilt {
  const k = prepareAllianceKwsp(p);
  const header = '0' + 'EPF MTHLY FORM A' + k.officer.padEnd(40, ' ') + k.contact.padStart(20, '0') + ' '.repeat(22);
  const employer = '1' + k.employer.padStart(19, '0') + k.month + '  N' + ' '.repeat(52);
  const details = k.records.map(row => '2' + zeros(row.member, 8) + row.prefix + (row.ic || '0'.repeat(12)).padEnd(12, ' ') + row.initials.padEnd(3, ' ') + row.name.padEnd(34, ' ')
    + zeros(row.employerCents, 13) + zeros(row.employeeCents, 13) + row.employeeId.padEnd(10, ' ') + zeros(row.wageCents, 13));
  const trailer = '3' + zeros(k.hash, 13) + zeros(k.recordCount, 5) + zeros(k.employerTotal, 15) + zeros(k.employeeTotal, 15) + ' '.repeat(46);
  if (header.length !== 99 || employer.length !== 79 || details.some(line => line.length !== 108) || trailer.length !== 95) throw new Error('Alliance KWSP layout width mismatch');
  return {content: output([header, employer, ...details, trailer]), recordCount: k.recordCount, totalCents: k.totalCents, filename: k.stem + '.txt'};
}

/** The SOCSO / EIS employer code: 1 to 12 letters and digits with no space, left-justified. */
function socsoEmployer(code: string, registration: string) {
  const company: string[] = [];
  const employer = code.trim();
  if (!/^[A-Za-z0-9]{1,12}$/.test(employer)) company.push('Company SOCSO employer code (Statutory settings) must be 1 to 12 letters and digits, with no space.');
  const myco = field(registration, 20, 'Company SSM registration no. (Statutory settings)', company, false);
  if (company.length) throw new AllianceFileError(company);
  return {employer, myco};
}
/** The SOCSO membership number when it is not simply the IC: at most 9 characters, otherwise left blank as the guides
 *  allow for an employee without one. */
function socsoMember(saved: string, ic: string, own: string[]) {
  const member = compact(saved);
  if (!member || member === ic) return '';
  if (!/^[A-Za-z0-9]{1,9}$/.test(member)) { own.push('SOCSO number must be at most 9 letters and digits (or the IC number).'); return ''; }
  return member;
}
/** DDMMYYYY of the join or leave in the contribution month, with its status; blank otherwise. */
function employmentChange(change: AllianceEmploymentChange, periodKey: string, own: string[]) {
  if (!change.status) return {date: '', status: ''};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(change.date) || change.date.slice(0, 7) !== periodKey) { own.push('Employment date must fall in the contribution month.'); return {date: '', status: ''}; }
  return {date: change.date.slice(8, 10) + change.date.slice(5, 7) + change.date.slice(0, 4), status: change.status};
}
const SOCSO_IC = (name: string) => `${name.trim() || 'This employee'} has no Malaysian new IC number (12 digits); the bank's SOCSO file has no passport field.`;
const EIS_IC = (name: string) => `${name.trim() || 'This employee'} has no Malaysian IC number (new or old); the bank's EIS file has no passport field.`;

export type AllianceSocsoRecord = {ic: string; member: string; name: string; contributionCents: number; wageCents: number; skbbkCents: number; date: string; status: string};
/** SOCSO with SKBBK, November 2026 layout (SCEF_). The older layout is not offered. */
export function prepareAllianceSocso(p: AllianceSocsoInput) {
  validDates(p.paymentDate, p.periodKey);
  validTape(p.tapeId);
  if (!p.rows.length) throw new AllianceFileError(['There are no SOCSO contributions for the selected month.']);
  const {employer, myco} = socsoEmployer(p.employerCode, p.registrationNo);
  const records = collect(p.rows, row => row.key, (row, own): AllianceSocsoRecord => {
    const ic = compact(row.identity);
    if (!/^\d{12}$/.test(ic)) own.push(SOCSO_IC(row.name));
    const member = socsoMember(row.socsoNumber, ic, own);
    const name = field(row.name, 150, 'Employee name', own);
    const contributionCents = amount(row.employerCents + row.employeeCents, 14, 'SOCSO contribution', own);
    const skbbkCents = amount(row.skbbkCents, 14, 'SKBBK amount', own);
    if (row.wageCents === null) own.push('No SOCSO wage was recorded for this month, or the month\'s runs disagree about it. Review the payroll before downloading.');
    else amount(row.wageCents, 14, 'SOCSO wage', own);
    const change = employmentChange(row.change, p.periodKey, own);
    return {ic, member, name, contributionCents, wageCents: row.wageCents ?? 0, skbbkCents, ...change};
  });
  const contributions = sum(records.map(row => row.contributionCents)), skbbk = sum(records.map(row => row.skbbkCents));
  if (String(contributions + skbbk).length > 14 || records.length > 9_999_999) throw new AllianceFileError(['The month total exceeds the bank trailer field.']);
  return {employer, myco, records, contributionCents: contributions, skbbkCents: skbbk, recordCount: records.length, totalCents: contributions + skbbk,
    stem: allianceFileStem('SCEF', p.paymentDate, p.tapeId)};
}

/** SOCSO text: HSOCSO12A, one 273-character detail per employee, trailer with count and contributions plus SKBBK. */
export function buildAllianceSocsoFile(p: AllianceSocsoInput): AllianceBuilt {
  const s = prepareAllianceSocso(p);
  const month = p.periodKey.slice(5, 7) + p.periodKey.slice(0, 4);
  const details = s.records.map(row => 'D' + s.employer.padEnd(12, ' ') + row.ic + row.member.padEnd(9, ' ') + month + row.name.padEnd(150, ' ') + zeros(row.contributionCents, 14)
    + s.myco.padEnd(20, ' ') + row.date.padEnd(8, ' ') + row.status.padEnd(1, ' ') + ' '.repeat(12) + zeros(row.wageCents, 14) + zeros(row.skbbkCents, 14));
  const trailer = 'T' + zeros(s.recordCount, 7) + zeros(s.totalCents, 14);
  if (details.some(line => line.length !== 273) || trailer.length !== 22) throw new Error('Alliance SOCSO layout width mismatch');
  return {content: output(['HSOCSO12A', ...details, trailer]), recordCount: s.recordCount, totalCents: s.totalCents, filename: s.stem + '.txt'};
}

export type AllianceEisRecord = {ic: string; member: string; name: string; amountCents: number; date: string; status: string};
/** EIS / SIP for an employer with a 12-character SOCSO reference (SEIS_). A new IC, or an old IC, identifies the
 *  employee; employer plus employee EIS only, never SOCSO. */
export function prepareAllianceEis(p: AllianceEisInput) {
  validDates(p.paymentDate, p.periodKey);
  validTape(p.tapeId);
  if (!p.rows.length) throw new AllianceFileError(['There are no EIS contributions for the selected month.']);
  const {employer, myco} = socsoEmployer(p.employerCode, p.registrationNo);
  const records = collect(p.rows, row => row.key, (row, own): AllianceEisRecord => {
    const newIc = compact(row.identity), oldIc = compact(row.oldIdentity).toUpperCase();
    let ic = '';
    if (/^\d{12}$/.test(newIc)) ic = newIc;
    else if (newIc) own.push('New IC number must be 12 digits.');
    else if (/^[A-Z0-9]{1,12}$/.test(oldIc)) ic = oldIc;
    else own.push(EIS_IC(row.name));
    const member = socsoMember(row.socsoNumber, ic, own);
    const name = field(row.name, 150, 'Employee name', own);
    const amountCents = amount(row.employerCents + row.employeeCents, 14, 'EIS contribution', own);
    const change = employmentChange(row.change, p.periodKey, own);
    return {ic, member, name, amountCents, ...change};
  });
  const total = sum(records.map(row => row.amountCents));
  if (String(total).length > 14 || records.length > 9_999_999) throw new AllianceFileError(['The month total exceeds the bank trailer field.']);
  return {employer, myco, records, recordCount: records.length, totalCents: total, stem: allianceFileStem('SEIS', p.paymentDate, p.tapeId)};
}

/** EIS text: H + EIS12A padded to 8, one 245-character detail per employee (IC right-justified), trailer. */
export function buildAllianceEisFile(p: AllianceEisInput): AllianceBuilt {
  const e = prepareAllianceEis(p);
  const month = p.periodKey.slice(5, 7) + p.periodKey.slice(0, 4);
  const details = e.records.map(row => 'D' + e.employer.padEnd(12, ' ') + row.ic.padStart(12, ' ') + row.member.padEnd(9, ' ') + month + row.name.padEnd(150, ' ') + zeros(row.amountCents, 14)
    + e.myco.padEnd(20, ' ') + row.date.padEnd(8, ' ') + row.status.padEnd(1, ' ') + ' '.repeat(12));
  const header = 'H' + 'EIS12A'.padEnd(8, ' '), trailer = 'T' + zeros(e.recordCount, 7) + zeros(e.totalCents, 14);
  if (header.length !== 9 || details.some(line => line.length !== 245) || trailer.length !== 22) throw new Error('Alliance EIS layout width mismatch');
  return {content: output([header, ...details, trailer]), recordCount: e.recordCount, totalCents: e.totalCents, filename: e.stem + '.txt'};
}

export type AllianceZakatRecord = {code: string; name: string; newIc: string; oldIc: string; registration: string; others: string; address: [string, string, string, string, string]; postcode: string; contact: string; email1: string; email2: string; year: string; amountCents: number};
/** Zakat via payroll for Lembaga Zakat Selangor. Only employees whose zakat state is Selangor go in; every other one is
 *  returned as a notice with the state, so nobody is missed. One identity type only. */
export function prepareAllianceZakat(p: AllianceZakatInput) {
  validDates(p.paymentDate, p.periodKey);
  validTape(p.tapeId);
  const notices: AllianceNotice[] = p.rows.filter(row => row.zakatState !== ALLIANCE_ZAKAT_STATE).map(row => ({key: row.key, name: row.name, state: row.zakatState}));
  const payable = p.rows.filter(row => row.zakatState === ALLIANCE_ZAKAT_STATE);
  if (!payable.length) throw new AllianceFileError(['There is no zakat for Lembaga Zakat Selangor in the selected month.',
    ...notices.map(row => row.state ? `${row.key}: ${row.name}'s zakat goes to ${row.state}, not Lembaga Zakat Selangor.` : `${row.key}: ${row.name} has no zakat state recorded.`)]);
  const records = collect(payable, row => row.key, (row, own): AllianceZakatRecord => {
    const name = field(row.name, 50, 'Employee name', own);
    const newIc = compact(row.identity), oldIc = compact(row.oldIdentity), passport = row.passport.trim();
    let identity = {newIc: '', oldIc: '', others: ''};
    if (/^\d{12}$/.test(newIc)) identity = {...identity, newIc};
    else if (newIc) own.push('New IC number must be 12 digits.');
    else if (oldIc) identity = {...identity, oldIc: field(oldIc, 8, 'Old IC number', own)};
    else if (passport) identity = {...identity, others: field(passport, 20, 'Passport number (Applicant Others)', own)};
    else own.push('An IC or passport number is required.');
    const parts = [...row.addressLines, row.city, row.state].map(part => part.trim()).filter(Boolean);
    if (parts.length < 3) own.push('Permanent address (Contact & address) needs at least three parts: address lines, city and state.');
    const address = [0, 1, 2, 3, 4].map(index => field(parts[index] ?? '', 50, `Permanent address part ${index + 1}`, own, false)) as AllianceZakatRecord['address'];
    const postcode = field(row.postcode, 50, 'Permanent address postcode (Contact & address)', own);
    const contact = compact(row.phone).replace(/^\+/, '').replace(/[()]/g, '');
    if (!contact) own.push('Mobile Phone Number (Contact & address) is missing.');
    else if (!/^\d{1,12}$/.test(contact)) own.push('Mobile Phone Number (Contact & address) must be digits only, at most 12.');
    if (!Number.isSafeInteger(row.amountCents) || row.amountCents <= 0) own.push('Zakat must be a positive saved amount.');
    else if (row.amountCents > AMOUNT_MAX_CENTS) own.push('Zakat exceeds the bank amount field.');
    return {code: ALLIANCE_ZAKAT_CODE, name, ...identity, registration: '', address, postcode, contact, email1: '', email2: '', year: p.periodKey.slice(0, 4), amountCents: row.amountCents};
  });
  return {records, notices, recordCount: records.length, totalCents: sum(records.map(row => row.amountCents)), stem: allianceFileStem('ZAKAT', p.paymentDate, p.tapeId)};
}

/** Zakat text: 17 fields separated by '|', no heading, amount with two decimals, CRLF between records only. */
export function buildAllianceZakatFile(p: AllianceZakatInput): AllianceBuilt {
  const z = prepareAllianceZakat(p);
  const lines = z.records.map(row => [row.code, row.name, row.newIc, row.oldIc, row.registration, row.others, ...row.address, row.postcode, row.contact, row.email1, row.email2, row.year, decimal(row.amountCents)].join('|'));
  if (lines.some(line => line.split('|').length !== 17)) throw new Error('Alliance Zakat layout field count mismatch');
  return {content: output(lines), recordCount: z.recordCount, totalCents: z.totalCents, filename: z.stem + '.txt', notices: z.notices};
}

export function buildAllianceFile(p: AllianceInput): AllianceBuilt {
  switch (p.format) {
    case 'salary_bp': case 'salary_sbp': return buildAllianceSalaryFile(p);
    case 'lhdn': return buildAllianceLhdnFile(p);
    case 'kwsp': return buildAllianceKwspFile(p);
    case 'socso': return buildAllianceSocsoFile(p);
    case 'eis': return buildAllianceEisFile(p);
    case 'zakat': return buildAllianceZakatFile(p);
  }
}
