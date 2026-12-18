/** Board 6e7d2d2f — the Transaction Submission rules that need no database (lib/payroll-txn-submission-model.ts):
 * the state machine (mirrored by migration 10180's guard), the row checks, the template reader and attachment
 * sniffing. Expected values are literals. */
import { describe, expect, it } from 'vitest';
import {
  SUBMISSION_STATUSES, SUBMISSION_TEMPLATE_HEADERS, attachmentType, canTransition, importedDate, importedMonth, importedRows, importedUnit,
  isEditableBySubmitter, isTransferable, lineSignature, lineValueProblems, normaliseLine, parseDecimal, safeFileName, submissionReference,
} from '../lib/payroll-txn-submission-model';

describe('6e7d2d2f: submission states', () => {
  it('lets the submitter edit only drafts and returned work, and moves forward only by the allowed steps', () => {
    expect(SUBMISSION_STATUSES.filter(isEditableBySubmitter)).toEqual(['draft', 'returned']);
    expect(SUBMISSION_STATUSES.filter(isTransferable)).toEqual(['confirmed', 'partly_transferred']);
    expect(canTransition('submitter', 'draft', 'submitted')).toBe(true);
    expect(canTransition('submitter', 'returned', 'resubmitted')).toBe(true);
    expect(canTransition('submitter', 'in_review', 'withdrawn')).toBe(false);
    expect(canTransition('submitter', 'submitted', 'confirmed')).toBe(false);
    expect(canTransition('reviewer', 'submitted', 'confirmed')).toBe(false);
    expect(canTransition('reviewer', 'in_review', 'confirmed')).toBe(true);
    expect(canTransition('reviewer', 'transferred', 'partly_transferred')).toBe(false);
    expect(canTransition('reviewer', 'rejected', 'in_review')).toBe(false);
  });
  it('numbers references TS-year-five digits', () => {
    expect(submissionReference(2026, 7)).toBe('TS-2026-00007');
    expect(submissionReference(2027, 12345)).toBe('TS-2027-12345');
  });
});

describe('6e7d2d2f: row checks', () => {
  const base = { txnDate: '2026-11-10', unit: null, quantity: null, amount: null, remarks: null } as const;
  it('needs a positive two-decimal amount for a typed-amount Pay Item', () => {
    expect(lineValueProblems({ ...base, amount: 120.5 }, { mode: 'amount' })).toEqual([]);
    expect(lineValueProblems({ ...base, amount: 0 }, { mode: 'amount' })).toEqual(['amount']);
    expect(lineValueProblems({ ...base, amount: 1.234 }, { mode: 'amount' })).toEqual(['amount']);
    expect(lineValueProblems({ ...base, txnDate: '2026-02-30', amount: 5 }, { mode: 'amount' })).toEqual(['date']);
  });
  it('takes a quantity in the rule\'s unit, never an amount, for a priced Pay Item', () => {
    expect(lineValueProblems({ ...base, unit: 'days', quantity: 3 }, { mode: 'quantity', unit: 'days' })).toEqual([]);
    expect(lineValueProblems({ ...base, unit: 'hours', quantity: 3, amount: 10 }, { mode: 'quantity', unit: 'days' })).toEqual(['amountNotAllowed', 'unit']);
    expect(normaliseLine({ ...base, employmentId: 'e', componentId: 'c', unit: 'hours', quantity: 2, amount: 9 }, { mode: 'quantity', unit: 'days' }))
      .toEqual({ ...base, employmentId: 'e', componentId: 'c', unit: 'days', quantity: 2, amount: null });
  });
  it('reads decimals with thousands separators and refuses words', () => {
    expect(parseDecimal('1,250.50')).toBe(1250.5);
    expect(parseDecimal('')).toBeNull();
    expect(parseDecimal('ten')).toBe('invalid');
  });
  it('signs a row by employee, Pay Item, date and value, so the same row twice is a duplicate', () => {
    const row = { employmentId: 'e', componentId: 'c', txnDate: '2026-11-10', unit: null, quantity: null, amount: 5 };
    expect(lineSignature(row)).toBe(lineSignature({ ...row }));
    expect(lineSignature(row)).not.toBe(lineSignature({ ...row, amount: 6 }));
  });
});

describe('6e7d2d2f: template and attachments', () => {
  it('reads the template by header and keeps spreadsheet row numbers', () => {
    const heads = [...SUBMISSION_TEMPLATE_HEADERS];
    const r = importedRows([{ cells: heads, line: 1 }, { cells: ['E1', '', '11/2026', '', 'OT', '5/11/2026', 'Hours', '3', '', 'Night'], line: 2 }, { cells: heads.map(() => ''), line: 3 }]);
    expect(r).toEqual({ rows: [{ rowNumber: 2, employeeCode: 'E1', employeeName: '', month: '11/2026', payCycle: '', payItem: 'OT', txnDate: '5/11/2026',
      inputType: 'Hours', quantity: '3', amount: '', remarks: 'Night' }] });
    expect(importedRows([{ cells: ['Name'], line: 1 }])).toEqual({ problem: 'missingColumns', columns: ['employee id', 'pay item', 'effective date'] });
    expect(importedMonth('11/2026')).toBe('2026-11');
    expect(importedDate('5/11/2026')).toBe('2026-11-05');
    expect(importedUnit('Hours')).toBe('hours');
    expect(importedUnit('litres')).toBe('invalid');
  });
  it('accepts an attachment only when its first bytes match its declared type', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(attachmentType('claim.pdf', enc('%PDF-1.7'))).toBe('pdf');
    expect(attachmentType('claim.pdf', enc('MZ'))).toBeNull();
    expect(attachmentType('claim.exe', enc('MZ'))).toBeNull();
    expect(safeFileName('C:\\Users\\x\\claim\u0000.pdf')).toBe('claim.pdf');
  });
});

describe('6e7d2d2f notices (plan point 7)', () => {
  it('stores a title key and a reference · pay month body, and the bell parses only that exact shape', async () => {
    const { submissionNoticeText, parseSubmissionNotice, SUBMISSION_NOTICE_EVENTS } = await import('../lib/payroll-txn-submission-model');
    expect(Object.keys(SUBMISSION_NOTICE_EVENTS)).toHaveLength(6);
    const text = submissionNoticeText('payroll.txn-submission.partly-transferred', { reference: 'TS-2026-00007', payPeriod: '2026-11', counts: { rows: 2 }, amount: '99.00' });
    expect(text).toEqual({ title: 'payroll.transactionSubmission.notification.partlyTransferred.title', body: 'TS-2026-00007 · 2026-11' });
    expect(submissionNoticeText('payroll.txn-submission.withdrawn', { reference: 'TS-2026-00007' })).toBeNull();
    expect(submissionNoticeText('payroll.txn-submission.submitted', { reference: '<b>x</b>', payPeriod: 'bad' })).toEqual({ title: 'payroll.transactionSubmission.notification.submitted.title', body: '' });
    expect(parseSubmissionNotice('payroll.txn-submission.partly-transferred', text!.title, text!.body)).toEqual({ key: 'partlyTransferred', reference: 'TS-2026-00007', period: '2026-11' });
    expect(parseSubmissionNotice('payroll.txn-submission.submitted', text!.title, text!.body)).toBeNull();
    expect(parseSubmissionNotice('payroll.txn-submission.partly-transferred', text!.title, 'TS-2026-00007 · 2026-11 · 99.00')).toBeNull();
  });
});
