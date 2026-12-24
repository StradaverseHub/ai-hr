/**
 * Board 6e7d2d2f (stage 1) — Payroll > Transaction Submission: the dependency-free rules shared by the screens, the
 * Excel template and the service (core/payroll-txn-submission.ts). No database, no React.
 *
 * A submission is one company, one payroll month and one payroll cycle under one configuration, keyed by a Master Employee of
 * it (core/payroll-txn-submission-config.ts). The company's payroll administrators review it; none acts on
 * their own submission or on one with their own pay, and only confirmed rows are transferred into Individual Transaction
 * (source 'submission', one row per line).
 */
import { TXN_UNITS, isTxnUnit, type TxnUnit } from './payroll-transaction-units';
import type { PayrollPeriodState } from './payroll-collecting-run';

export const SUBMISSION_STATUSES = [
  'draft', 'submitted', 'in_review', 'returned', 'resubmitted', 'confirmed', 'transfer_failed', 'partly_transferred', 'transferred', 'rejected', 'withdrawn',
] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];
export const isSubmissionStatus = (v: unknown): v is SubmissionStatus => SUBMISSION_STATUSES.includes(v as SubmissionStatus);

/** Who may move a submission from one status to another. Mirrored by the database guard (app.payroll_txn_submission_guard,
 *  migrations 10180 to 10690), which refuses any other change whatever the screen sent. Back to the submitter after
 *  confirming only while no row has been transferred and no transfer runs (the guard asks both). A returned one can be
 *  rejected by HR: when its submitter has left, it is keyed again by someone else. */
export type SubmissionActor = 'submitter' | 'reviewer';
export const SUBMISSION_TRANSITIONS: Readonly<Record<SubmissionActor, readonly (readonly [SubmissionStatus, SubmissionStatus])[]>> = Object.freeze({
  submitter: [
    ['draft', 'draft'], ['draft', 'submitted'], ['draft', 'withdrawn'],
    ['returned', 'returned'], ['returned', 'resubmitted'],
    ['submitted', 'withdrawn'], ['resubmitted', 'withdrawn'],
  ],
  reviewer: [
    ['submitted', 'in_review'], ['resubmitted', 'in_review'],
    ['in_review', 'returned'], ['in_review', 'rejected'], ['in_review', 'confirmed'], ['returned', 'rejected'],
    ['confirmed', 'confirmed'], ['confirmed', 'transferred'], ['confirmed', 'partly_transferred'], ['confirmed', 'transfer_failed'], ['confirmed', 'returned'],
    ['transfer_failed', 'transfer_failed'], ['transfer_failed', 'transferred'], ['transfer_failed', 'partly_transferred'], ['transfer_failed', 'returned'],
    ['partly_transferred', 'partly_transferred'], ['partly_transferred', 'transferred'],
  ],
});
export function canTransition(actor: SubmissionActor, from: SubmissionStatus, to: SubmissionStatus): boolean {
  return SUBMISSION_TRANSITIONS[actor].some(([a, b]) => a === from && b === to);
}
/** The submitter may change rows and attachments only while the submission is a draft or returned for correction. */
export const isEditableBySubmitter = (status: SubmissionStatus) => status === 'draft' || status === 'returned';
/** Statuses waiting for a reviewer (the Review & Confirmation queue's default view). */
export const REVIEW_QUEUE_STATUSES: readonly SubmissionStatus[] = ['submitted', 'resubmitted', 'in_review', 'confirmed', 'transfer_failed', 'partly_transferred'];
/** Statuses that can still change: neither transferred in full nor rejected or withdrawn. */
export const isOpenSubmission = (status: SubmissionStatus) => status === 'draft' || status === 'returned' || REVIEW_QUEUE_STATUSES.includes(status);
/** Confirmed, and not every row transferred yet. A partly transferred submission whose remaining rows were closed is finished
 *  (rest_closed_at, migration 10490): the screens and the service ask for that beside the status. */
export const isTransferable = (status: SubmissionStatus) => status === 'confirmed' || status === 'transfer_failed' || status === 'partly_transferred';

/** TS-2026-00042: tenant-wide sequence per calendar year of creation. */
export function submissionReference(year: number, seq: number): string {
  return `TS-${year}-${String(seq).padStart(5, '0')}`;
}

export const PAY_PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const ISO_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export function isIsoDate(v: unknown): v is string {
  if (typeof v !== 'string' || !ISO_DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
/** A time read from the database as ISO text. A raw statement answers it as Postgres writes it ("2026-12-22 17:36:18.72+08"),
 *  which the date formatter does not read. */
export function isoInstant(v: unknown): string | null {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString();
  const s = String(v);
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?)([+-]\d{2})(?::?(\d{2}))?$/.exec(s);
  const at = m ? new Date(`${m[1]}T${m[2].slice(0, 12)}${m[3]}:${m[4] ?? '00'}`) : null;
  return at && !Number.isNaN(at.getTime()) ? at.toISOString() : s;
}
export function payPeriodEnd(payPeriod: string): string {
  const [y, m] = payPeriod.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** What a configuration does with a new submission after its monthly cut-off day (plan aa66fa72, D1): 'refuse' it, or accept it
 *  and mark it 'late'. One HR returned is accepted and marked late either way (D2). */
export const AFTER_CUTOFF = ['refuse', 'late'] as const;
export type AfterCutoff = (typeof AFTER_CUTOFF)[number];
/** A configuration's optional monthly cut-off day. The cut-off date of a payroll month is that day of the month (the month's last
 *  day when the month is shorter). Null without a cut-off day. */
export function submissionCutoffDate(payPeriod: string, cutoffDay: number | null): string | null {
  if (cutoffDay == null || !Number.isInteger(cutoffDay) || cutoffDay < 1 || cutoffDay > 31 || !PAY_PERIOD_RE.test(payPeriod)) return null;
  const last = Number(payPeriodEnd(payPeriod).slice(8, 10));
  return `${payPeriod}-${String(Math.min(cutoffDay, last)).padStart(2, '0')}`;
}
/** Sent after the cut-off date: the cut-off day itself is in time (today is the HR date, lib/hr-date.ts todayInKualaLumpur). */
export function isLateSubmission(today: string, cutoffOn: string | null): boolean {
  return cutoffOn != null && isIsoDate(today) && today > cutoffOn;
}

/** Limits. The transfer runs on the background job kernel, one step per row. A file of up to SUBMISSION_IMPORT_MAX_ROWS
 *  rows is added in the request; a larger one (owner, 19 Dec 2026: no maximum given) is added by the background import
 *  job (core/payroll-txn-submission-transfer.ts payrollTxnSubmissionImportJobHandler) up to SUBMISSION_IMPORT_JOB_MAX_ROWS, the ceiling named by the
 *  coordinator in the absence of an established bulk-import ceiling for this kind of file. A submission holds at most
 *  that many rows; its screen reads them a page (SUBMISSION_LINES_PAGE) at a time. */
export const SUBMISSION_MAX_LINES = 20_000;
export const SUBMISSION_IMPORT_MAX_ROWS = 2000;
export const SUBMISSION_IMPORT_MAX_CSV_BYTES = 900_000;
export const SUBMISSION_IMPORT_JOB_MAX_ROWS = 20_000;
export const SUBMISSION_IMPORT_JOB_MAX_CSV_BYTES = 9_000_000;
/** Rows added per step of the background import (one transaction each). */
export const SUBMISSION_IMPORT_JOB_CHUNK = 500;
export const SUBMISSION_LINES_PAGE = 500;
/** Employees of a configuration listed at a time on the entry page (plan aa66fa72), and rows of one employee shown there. */
export const SUBMISSION_EMPLOYEES_PAGE = 50;
export const SUBMISSION_ENTRY_ROWS = 200;
/** Owner, 19 Dec 2026 (Q7): submissions, rows, versions and attachments are kept seven years (nightly removal). */
export const SUBMISSION_RETENTION_YEARS = 7;
export const SUBMISSION_DESCRIPTION_MAX = 500;
export const SUBMISSION_REMARKS_MAX = 500;
export const SUBMISSION_REASON_MAX = 1000;
/** What a submitter chooses for the regular payroll when the company has cycles but none for it. Stored as no cycle. */
export const REGULAR_PAYROLL = 'regular';
/** The payroll cycles of a company and month as its submitters choose from them, each with whether it still takes transactions. */
export type SubmissionPeriodChoices = { cycles: { id: string; name: string; state: PayrollPeriodState }[];
  /** The regular payroll, and whether it is a choice: the company has no active cycle for it. */
  regular: PayrollPeriodState; offersRegular: boolean };
/** What can be chosen: the company's cycles, led by its regular payroll when it has cycles but none for that. Empty without any
 *  cycle: then there is only the regular payroll. */
export const cycleOptions = (choices: SubmissionPeriodChoices | null, regular = ''): SubmissionPeriodChoices['cycles'] => (!choices?.cycles.length ? []
  : [...(choices.offersRegular ? [{ id: REGULAR_PAYROLL, name: regular, state: choices.regular }] : []), ...choices.cycles]);
/** The state of the cycle a form shows. */
export const cycleState = (choices: SubmissionPeriodChoices | null, cycleId: string): PayrollPeriodState | undefined =>
  (choices && !choices.cycles.length ? choices.regular : cycleOptions(choices).find((c) => c.id === cycleId)?.state);
/** The cycle a form shows: the one picked while it can be chosen, else the only one there is, else none. */
export const cycleShown = (choices: SubmissionPeriodChoices | null, picked: string): string => {
  const options = cycleOptions(choices);
  return options.some((c) => c.id === picked) ? picked : options.length === 1 ? options[0].id : '';
};
/** …as it is stored: the regular payroll where there are no cycles; null while one must still be chosen. */
export const cycleChosen = (choices: SubmissionPeriodChoices, picked: string): string | null =>
  (choices.cycles.length ? cycleShown(choices, picked) || null : REGULAR_PAYROLL);
/** The badge of a status. Its submitter sees what needs them (returned) and what is finished (transferred) in a colour. */
export const submissionTone = (status: SubmissionStatus, own: boolean): 'danger' | 'warning' | 'success' | undefined =>
  (status === 'transfer_failed' ? 'danger' : !own ? undefined : status === 'returned' ? 'warning' : status === 'transferred' ? 'success' : undefined);
/** How amounts of a company are headed: its own currency, ringgit by its usual sign. */
export const currencyMark = (code: string): string => (code === 'MYR' ? 'RM' : code);
export const SUBMISSION_AMOUNT_MAX = 9_999_999_999.99;
export const ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
export const ATTACHMENT_MAX_FILES = 10;

/** How a Pay Item is keyed by a submitter. 'amount': the submitter keys the amount (an optional quantity is kept as
 *  description). 'quantity': the Pay Item's own rule prices it, so the submitter keys the quantity in `unit` and never
 *  sees an amount; Individual Transaction's existing rule prices it at transfer. 'none': the rule prices it with no
 *  input (for example a fixed formula on salary); the row carries no amount or quantity. */
export type PayItemEntry = { mode: 'amount' } | { mode: 'quantity'; unit: 'hours' | 'days' } | { mode: 'none' };

export type SubmissionLineInput = {
  employmentId: string;
  componentId: string;
  txnDate: string;
  unit: TxnUnit | null;
  quantity: number | null;
  amount: number | null;
  remarks: string | null;
};

export type LineProblem =
  // 'employee': nobody has that Employee ID, or it names two. 'notEligible': not one of the configuration's employees.
  | 'employee' | 'notEligible' | 'employeeNotEmployed' | 'payItem' | 'date' | 'unit' | 'quantity' | 'amount' | 'amountNotAllowed'
  | 'remarks' | 'duplicate' | 'self';

/** Why Individual Transaction refused a row, as stored on it (core/payroll-txn-submission-transfer.ts transferErrorCode)
 *  and shown translated (payroll.transactionSubmission.transferError). */
export const TRANSFER_PROBLEMS = [
  'forbidden', 'invalid', 'afterLastDay', 'otherCompany', 'notInRun', 'notEmployed', 'excluded', 'payItem', 'amount', 'duplicate', 'date', 'quantity',
  'dailyRate', 'noRun', 'month', 'cycle', 'runClosed', 'refused', 'amountDiffers', 'amountTooLarge', 'priceChanged',
] as const;
export type TransferProblem = (typeof TRANSFER_PROBLEMS)[number];

/** The same money, to the cent. */
export const sameAmount = (a: string | number, b: string | number): boolean => Math.round(Number(a) * 100) === Math.round(Number(b) * 100);
const twoDp = (n: number) => Number(n.toFixed(2)) === n;
export function parseDecimal(raw: unknown): number | null | 'invalid' {
  if (raw == null) return null;
  const s = String(raw).trim().replace(/,/g, '');
  if (s === '') return null;
  if (!/^-?\d+(\.\d+)?$/.test(s)) return 'invalid';
  const n = Number(s);
  return Number.isFinite(n) ? n : 'invalid';
}

/** The field checks a line needs beyond who and which Pay Item (those are set lookups in the service). */
export function lineValueProblems(line: Omit<SubmissionLineInput, 'employmentId' | 'componentId'>, entry: PayItemEntry): LineProblem[] {
  const out: LineProblem[] = [];
  if (!isIsoDate(line.txnDate)) out.push('date');
  if (line.remarks != null && line.remarks.length > SUBMISSION_REMARKS_MAX) out.push('remarks');
  if (entry.mode === 'amount') {
    if (line.amount == null || !(line.amount > 0) || line.amount > SUBMISSION_AMOUNT_MAX || !twoDp(line.amount)) out.push('amount');
    if (line.quantity != null && (!(line.quantity > 0) || !twoDp(line.quantity) || line.quantity > SUBMISSION_AMOUNT_MAX)) out.push('quantity');
    if (line.quantity != null && (line.unit == null || line.unit === 'amount')) out.push('unit');
    if (line.unit != null && !isTxnUnit(line.unit)) out.push('unit');
  } else if (entry.mode === 'quantity') {
    if (line.amount != null) out.push('amountNotAllowed');
    if (line.quantity == null || !(line.quantity > 0) || !twoDp(line.quantity) || line.quantity > SUBMISSION_AMOUNT_MAX) out.push('quantity');
    if (line.unit !== entry.unit) out.push('unit');
  } else {
    if (line.amount != null) out.push('amountNotAllowed');
    if (line.quantity != null) out.push('quantity');
  }
  return out;
}

/** Normalise a line to the stored shape for its Pay Item (quantity-priced rows always carry the rule's unit). */
export function normaliseLine(line: SubmissionLineInput, entry: PayItemEntry): SubmissionLineInput {
  if (entry.mode === 'quantity') return { ...line, unit: entry.unit, amount: null };
  if (entry.mode === 'none') return { ...line, unit: null, quantity: null, amount: null };
  return { ...line, unit: line.quantity == null ? null : line.unit };
}

/** Two rows of one submission that would post the same money twice. */
export function lineSignature(l: Pick<SubmissionLineInput, 'employmentId' | 'componentId' | 'txnDate' | 'unit' | 'quantity' | 'amount'>): string {
  return [l.employmentId, l.componentId, l.txnDate, l.unit ?? '', l.quantity ?? '', l.amount ?? ''].join('|');
}

// ── Excel template ──────────────────────────────────────────────────────────────────────────────────────────────────
/** The Individual Transaction monthly layout (lib/payroll-txn-import-schema.ts INDIVIDUAL_IMPORT_HEADERS.monthly). */
export const SUBMISSION_TEMPLATE_HEADERS = ['Employee ID', 'Employee Name (Optional)', 'Month with Year', 'Pay Cycle', 'Pay Item', 'Effective Date', 'Input Type', 'Quantity', 'Amount', 'Remark'] as const;
export const SUBMISSION_TEMPLATE_SHEET = 'Monthly Transactions';
const header = (h: string) => h.trim().toLowerCase().replace(/\s+/g, ' ');
const COLUMN_OF: Record<string, keyof ImportedRow> = {
  'employee id': 'employeeCode', 'employee name (optional)': 'employeeName', 'employee name': 'employeeName', 'month with year': 'month',
  'pay cycle': 'payCycle', 'pay item': 'payItem', 'effective date': 'txnDate', 'input type': 'inputType', 'quantity': 'quantity',
  'amount': 'amount', 'remark': 'remarks', 'remarks': 'remarks',
};
export type ImportedRow = {
  rowNumber: number; employeeCode: string; employeeName: string; month: string; payCycle: string; payItem: string; txnDate: string;
  inputType: string; quantity: string; amount: string; remarks: string;
};
export type ImportHeaderProblem = 'empty' | 'missingColumns' | 'tooManyRows';
export const IMPORT_REQUIRED_COLUMNS = ['employee id', 'pay item', 'effective date'] as const;

/** Rows of a template converted to CSV text (lib/spreadsheet workbookToCsvText), with their spreadsheet row numbers. */
export function importedRows(cells: readonly { cells: string[]; line: number }[], maxRows: number = SUBMISSION_IMPORT_MAX_ROWS):
  { rows: ImportedRow[] } | { problem: ImportHeaderProblem; columns?: string[] } {
  if (!cells.length) return { problem: 'empty' };
  const heads = cells[0].cells.map(header);
  const missing = IMPORT_REQUIRED_COLUMNS.filter((c) => !heads.includes(c));
  if (missing.length) return { problem: 'missingColumns', columns: [...missing] };
  const data = cells.slice(1).filter((r) => r.cells.some((c) => c.trim() !== ''));
  if (!data.length) return { problem: 'empty' };
  if (data.length > maxRows) return { problem: 'tooManyRows' };
  return {
    rows: data.map((r) => {
      const row: ImportedRow = { rowNumber: r.line, employeeCode: '', employeeName: '', month: '', payCycle: '', payItem: '', txnDate: '', inputType: '', quantity: '', amount: '', remarks: '' };
      heads.forEach((h, i) => { const key = COLUMN_OF[h]; if (key && key !== 'rowNumber') (row as Record<string, unknown>)[key] = (r.cells[i] ?? '').trim(); });
      return row;
    }),
  };
}

/** A template date cell: ISO, or the d/m/yyyy Excel writes for a typed date. */
export function importedDate(raw: string): string | null {
  const s = raw.trim();
  if (isIsoDate(s)) return s;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (!m) return null;
  const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return isIsoDate(iso) ? iso : null;
}
/** "Month with Year" cell: 2026-12, 12/2026, Dec 2026 or December 2026. Blank means the submission's own month. */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function importedMonth(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (PAY_PERIOD_RE.test(s)) return s;
  let m = /^(\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) return `${m[2]}-${m[1].padStart(2, '0')}`;
  m = /^([a-z]{3})[a-z]*[\s-]+(\d{4})$/.exec(s);
  if (m && MONTHS.includes(m[1])) return `${m[2]}-${String(MONTHS.indexOf(m[1]) + 1).padStart(2, '0')}`;
  return null;
}
export function importedUnit(raw: string): TxnUnit | null | 'invalid' {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  const alias: Record<string, TxnUnit> = { amount: 'amount', qty: 'qty', quantity: 'qty', hour: 'hours', hours: 'hours', day: 'days', days: 'days', unit: 'units', units: 'units', minute: 'minutes', minutes: 'minutes' };
  return alias[s] ?? 'invalid';
}
export { TXN_UNITS };

// ── Attachments ─────────────────────────────────────────────────────────────────────────────────────────────────────
export const ATTACHMENT_TYPES = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  csv: 'text/csv',
  png: 'image/png',
  jpg: 'image/jpeg',
} as const;
export type AttachmentType = keyof typeof ATTACHMENT_TYPES;
export const ATTACHMENT_ACCEPT = '.pdf,.xlsx,.xls,.docx,.csv,.png,.jpg,.jpeg';

const startsWith = (b: Uint8Array, sig: readonly number[]) => sig.every((v, i) => b[i] === v);
/** The declared extension must agree with the file's own first bytes; otherwise the file is refused. */
export function attachmentType(fileName: string, bytes: Uint8Array): AttachmentType | null {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  const declared: AttachmentType | null = ext === 'jpeg' ? 'jpg' : (ext in ATTACHMENT_TYPES ? (ext as AttachmentType) : null);
  if (!declared || bytes.length === 0) return null;
  const zip = startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]);
  switch (declared) {
    case 'pdf': return startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]) ? 'pdf' : null;
    case 'xlsx': case 'docx': return zip ? declared : null;
    case 'xls': return startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) ? 'xls' : null;
    case 'png': return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ? 'png' : null;
    case 'jpg': return startsWith(bytes, [0xff, 0xd8, 0xff]) ? 'jpg' : null;
    case 'csv': return bytes.subarray(0, 4096).every((v) => v !== 0) ? 'csv' : null;
  }
}
/** A stored file name: no path, no control characters, at most 200 characters. */
export function safeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (clean || 'attachment').slice(0, 200);
}

/** Plan point 7 notices (core/notification-registry.ts). Each event's notice is stored as a message KEY title and a
 * plain "reference · pay month" body; the bell translates the title in the reader's language. No amount, row count,
 * employee or reason ever enters a notice. */
export const SUBMISSION_NOTICE_EVENTS = {
  'payroll.txn-submission.submitted': 'submitted',
  'payroll.txn-submission.resubmitted': 'resubmitted',
  'payroll.txn-submission.returned': 'returned',
  'payroll.txn-submission.rejected': 'rejected',
  'payroll.txn-submission.transferred': 'transferred',
  'payroll.txn-submission.partly-transferred': 'partlyTransferred',
} as const;
export type SubmissionNoticeEvent = keyof typeof SUBMISSION_NOTICE_EVENTS;
export type SubmissionNoticeKey = (typeof SUBMISSION_NOTICE_EVENTS)[SubmissionNoticeEvent];
export const SUBMISSION_NOTICE_PREFIX = 'payroll.transactionSubmission.notification.';
const REFERENCE_RE = /^TS-\d{4}-\d{5}$/;
/** Title key and body for one event; null for an event that sends no notice. */
export function submissionNoticeText(eventType: string, payload: Record<string, unknown> | null): { title: string; body: string } | null {
  const key = (SUBMISSION_NOTICE_EVENTS as Record<string, SubmissionNoticeKey | undefined>)[eventType];
  if (!key) return null;
  const reference = typeof payload?.reference === 'string' && REFERENCE_RE.test(payload.reference) ? payload.reference : '';
  const period = typeof payload?.payPeriod === 'string' && PAY_PERIOD_RE.test(payload.payPeriod) ? payload.payPeriod : '';
  // Owner, 19 Dec 2026: the notice names the company (its name as stored on the event; the label is translated).
  const company = period ? noticeCompanyName(payload?.company) : '';
  return { title: `${SUBMISSION_NOTICE_PREFIX}${key}.title`, body: [reference, period, company].filter(Boolean).join(' · ') };
}
/** A company name fit for a one-line notice body: no control characters, at most 200 characters. */
export function noticeCompanyName(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) : '';
}
/** The bell's inverse: only an exact known title key with a well-formed body is translated. */
export function parseSubmissionNotice(kind: string, title: string, body: string): { key: SubmissionNoticeKey; reference: string; period: string; company: string } | null {
  const key = (SUBMISSION_NOTICE_EVENTS as Record<string, SubmissionNoticeKey | undefined>)[kind];
  if (!key || title !== `${SUBMISSION_NOTICE_PREFIX}${key}.title`) return null;
  const m = /^(TS-\d{4}-\d{5})(?: · (\d{4}-(?:0[1-9]|1[0-2]))(?: · ([^\n]{1,200}))?)?$/.exec(body);
  return m ? { key, reference: m[1], period: m[2] ?? '', company: m[3] ?? '' } : null;
}
