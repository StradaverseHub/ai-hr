/** Board 6b7f4edf, stage 1 — Alliance Bank BizSmart text files. Pure, strict ASCII writers.
 *
 * Sources (private reporter attachments, not committed):
 *  - Alliance BizSmart Bulk Payment & Payroll File Format V1.8 (Aug 2023) and its text sample: BP_ files.
 *  - Alliance BizSmart Single Submission Bulk Payment File Format V1.2 (Sep 2025) and its text sample: SBP_ files.
 *  - Upload PCB Payment file format (LHDN, 2010) and its BizSmart sample: the LHDN / PCB file.
 *
 * The two salary layouts share their first 11 fields (Payment Mode … Beneficiary Others). Each record follows the bank's
 * own sample exactly, because the guide does not say how a record ends or how an empty field is written:
 *  - BP: those 11 fields plus Payment Advice Indicator 'N', a trailing '|', and an empty optional field written as one
 *    space (the BP sample's own "…|456789012345| | | |N|" record);
 *  - SBP: those 11 fields, an empty field written as nothing, and no trailing '|' (the SBP sample's IBG records).
 * Records are separated by CRLF with none after the last, as in all three samples. Payment mode is decided here, never
 * guessed: an Alliance receiving bank is LIP (intrabank), any other bank on Alliance's IBG list is LGP and at most
 * RM500,000 per record. RENTAS (LSP) and Instant Transfer (LIC) need details the payroll does not hold, so a receiving
 * bank that only takes those is refused. Every problem of every record is collected and returned together, named by
 * employee; a value is never truncated, rounded or invented.
 */
import {BankPaymentFileError} from '../country-pack';
import {maybankReceivingBank, MaybankFileError} from './maybank-v74-file';

export type AllianceFormat = 'salary_bp' | 'salary_sbp' | 'lhdn';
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
export type AllianceSalaryInput = {
  format: 'salary_bp' | 'salary_sbp'; paymentDate: string; periodKey: string; tapeId: number;
  /** The saved Payment Description, or null for "SALARY <MON> <YEAR>" of the period. */
  description: string | null; idCheck: boolean; rows: AllianceSalaryRow[];
};
export type AllianceLhdnInput = {format: 'lhdn'; paymentDate: string; periodKey: string; tapeId: number; employerNumber: string; rows: AllianceLhdnRow[]};
export type AllianceInput = AllianceSalaryInput | AllianceLhdnInput;
export type AllianceBuilt = {content: string; recordCount: number; totalCents: number; filename: string};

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

function validDates(paymentDate: string, periodKey: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(paymentDate) || new Date(paymentDate + 'T00:00:00Z').toISOString().slice(0, 10) !== paymentDate) throw new AllianceFileError(['Choose a valid payment date.']);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey)) throw new AllianceFileError(['Choose a valid payroll month.']);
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

export function defaultAllianceDescription(periodKey: string) {
  return `SALARY ${MONTHS[Number(periodKey.slice(5, 7)) - 1]} ${periodKey.slice(0, 4)}`;
}

export function buildAllianceSalaryFile(p: AllianceSalaryInput): AllianceBuilt {
  validDates(p.paymentDate, p.periodKey);
  if (!Number.isInteger(p.tapeId) || p.tapeId < 1 || p.tapeId > 999) throw new AllianceFileError(['Tape ID must be between 001 and 999.']);
  if (!p.rows.length) throw new AllianceFileError(['There are no payable records for the selected run.']);
  const header: string[] = [];
  const description = field(p.description ?? defaultAllianceDescription(p.periodKey), 20, 'Payment Description (Bank Account settings)', header);
  if (header.length) throw new AllianceFileError(header);
  const problems: string[] = [];
  const blank = p.format === 'salary_bp' ? ' ' : '';
  const lines = p.rows.map(row => {
    const own: string[] = [];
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
    if (own.length) { problems.push(...own.map(problem => `${row.key}: ${problem}`)); return ''; }
    const shared = [routing!.mode, name, account, routing!.code, decimal(row.amountCents), description, reference || blank, newIc || blank, blank, blank, other || blank];
    return p.format === 'salary_bp' ? [...shared, 'N'].join('|') + '|' : shared.join('|');
  });
  if (problems.length) throw new AllianceFileError(problems);
  const prefix = p.format === 'salary_bp' ? 'BP' : 'SBP';
  return {content: output(lines), recordCount: p.rows.length, totalCents: sum(p.rows.map(row => row.amountCents)),
    filename: `${prefix}_${p.paymentDate.replace(/-/g, '')}${zeros(p.tapeId, 3)}.txt`};
}

/** The saved income tax number, without its SG / OG prefix, is the LHDN reference followed by one Wife Code digit
 *  (0–9, per the PCB upload guide). Never truncated: a reference longer than 10 digits is refused. */
export function lhdnTaxIdentity(saved: string | null | undefined, problems: string[]): {taxNumber: string; wifeCode: string} {
  const raw = (saved ?? '').replace(/[-\s()]/g, '').replace(/^(SG|OG)/i, '');
  if (!/^\d{2,11}$/.test(raw)) { problems.push('Personnel → Income Tax (PCB) → Tax Number must be the reference digits followed by the Wife Code digit (at most 11 digits).'); return {taxNumber: '', wifeCode: ''}; }
  return {taxNumber: raw.slice(0, -1), wifeCode: raw.slice(-1)};
}

/** Upload PCB Payment file: H (57) then one D (136) per employee, amounts in sen, right-aligned with leading zeros. */
export function buildAllianceLhdnFile(p: AllianceLhdnInput): AllianceBuilt {
  validDates(p.paymentDate, p.periodKey);
  if (!Number.isInteger(p.tapeId) || p.tapeId < 1 || p.tapeId > 999) throw new AllianceFileError(['Tape ID must be between 001 and 999.']);
  if (!p.rows.length) throw new AllianceFileError(['There are no PCB or CP38 deductions for the selected month.']);
  const employer = p.employerNumber.replace(/\D/g, '');
  if (!employer || employer.length > 10) throw new AllianceFileError(['Company LHDN employer number (Statutory settings) must have 1 to 10 digits.']);
  const problems: string[] = [];
  const details = p.rows.map(row => {
    const own: string[] = [];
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
    if (own.length) { problems.push(...own.map(problem => `${row.key}: ${problem}`)); return ''; }
    return ['D', tax.taxNumber.padStart(10, '0'), tax.wifeCode, name.padEnd(60, ' '), old.padEnd(12, ' '), ic.padEnd(12, ' '),
      (ic || old ? '' : passport).padEnd(12, ' '), country.padEnd(2, ' '), zeros(row.pcbCents, 8), zeros(row.cp38Cents, 8), staff.padEnd(10, ' ')].join('');
  });
  if (problems.length) throw new AllianceFileError(problems);
  const pcb = sum(p.rows.map(row => row.pcbCents)), cp38 = sum(p.rows.map(row => row.cp38Cents));
  if (pcb > 9_999_999_999 || cp38 > 9_999_999_999) throw new AllianceFileError(['The month total exceeds the bank header field.']);
  const header = ['H', employer.padStart(10, '0'), employer.padStart(10, '0'), p.periodKey.slice(0, 4), p.periodKey.slice(5, 7),
    zeros(pcb, 10), zeros(p.rows.filter(row => row.pcbCents > 0).length, 5), zeros(cp38, 10), zeros(p.rows.filter(row => row.cp38Cents > 0).length, 5)].join('');
  const lines = [header, ...details];
  if (header.length !== 57 || details.some(line => line.length !== 136)) throw new Error('Alliance LHDN layout width mismatch');
  return {content: output(lines), recordCount: p.rows.length, totalCents: pcb + cp38, filename: `LHDN_${p.paymentDate.replace(/-/g, '')}${zeros(p.tapeId, 3)}.txt`};
}

export function buildAllianceFile(p: AllianceInput): AllianceBuilt {
  return p.format === 'lhdn' ? buildAllianceLhdnFile(p) : buildAllianceSalaryFile(p);
}
