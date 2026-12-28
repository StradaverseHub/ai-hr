/** Board 6e7d2d2f — the Transaction Submission rules that need no database (lib/payroll-txn-submission-model.ts):
 * the state machine (mirrored by migration 10180's guard), the row checks, the template reader and attachment
 * sniffing. Expected values are literals. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  SUBMISSION_STATUSES, SUBMISSION_TEMPLATE_HEADERS, attachmentType, canTransition, importedDate, importedMonth, importedRows, importedUnit,
  isEditableBySubmitter, isTransferable, lineSignature, lineValueProblems, normaliseLine, parseDecimal, safeFileName, submissionReference,
} from '../lib/payroll-txn-submission-model';

describe('6e7d2d2f: submission states', () => {
  it('lets the submitter edit only drafts and returned work, and moves forward only by the allowed steps', () => {
    expect(SUBMISSION_STATUSES.filter(isEditableBySubmitter)).toEqual(['draft', 'returned']);
    expect(SUBMISSION_STATUSES.filter(isTransferable)).toEqual(['confirmed', 'transfer_failed', 'partly_transferred']);
    expect(canTransition('submitter', 'draft', 'submitted')).toBe(true);
    expect(canTransition('submitter', 'returned', 'resubmitted')).toBe(true);
    expect(canTransition('submitter', 'in_review', 'withdrawn')).toBe(false);
    expect(canTransition('submitter', 'submitted', 'confirmed')).toBe(false);
    expect(canTransition('reviewer', 'submitted', 'confirmed')).toBe(false);
    expect(canTransition('reviewer', 'in_review', 'confirmed')).toBe(true);
    expect(canTransition('reviewer', 'transferred', 'partly_transferred')).toBe(false);
    expect(canTransition('reviewer', 'rejected', 'in_review')).toBe(false);
  });
  it('lets HR return a confirmed or failed one, and never one with rows already transferred (stage 2)', () => {
    expect(SUBMISSION_STATUSES.filter((from) => canTransition('reviewer', from, 'returned'))).toEqual(['in_review', 'confirmed', 'transfer_failed']);
    expect(SUBMISSION_STATUSES.filter((to) => canTransition('reviewer', 'transfer_failed', to))).toEqual(['returned', 'transfer_failed', 'partly_transferred', 'transferred']);
    expect(SUBMISSION_STATUSES.filter((to) => canTransition('submitter', 'transfer_failed', to) || canTransition('submitter', 'confirmed', to))).toEqual([]);
  });
  it('lets HR reject one that is back with its submitter, and nothing else', () => {
    expect(SUBMISSION_STATUSES.filter((to) => canTransition('reviewer', 'returned', to))).toEqual(['rejected']);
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
    const r = importedRows([{ cells: heads, line: 1 }, { cells: ['E1', '', '11/2026', 'OT', '5/11/2026', 'Hours', '3', '', 'Night'], line: 2 }, { cells: heads.map(() => ''), line: 3 }]);
    expect(r).toEqual({ rows: [{ rowNumber: 2, employeeCode: 'E1', employeeName: '', month: '11/2026', payCycle: '', payItem: 'OT', txnDate: '5/11/2026',
      inputType: 'Hours', quantity: '3', amount: '', remarks: 'Night' }] });
    // The template has no Pay Cycle (c464e05a: HR chooses it); a file made from an older one still says what stood there.
    expect(heads).not.toContain('Pay Cycle');
    expect(importedRows([{ cells: ['Employee ID', 'Pay Cycle', 'Pay Item', 'Effective Date'], line: 1 }, { cells: ['E1', 'Monthly', 'OT', '5/11/2026'], line: 2 }]))
      .toMatchObject({ rows: [{ employeeCode: 'E1', payCycle: 'Monthly', payItem: 'OT' }] });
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
    expect(parseSubmissionNotice('payroll.txn-submission.partly-transferred', text!.title, text!.body)).toEqual({ key: 'partlyTransferred', reference: 'TS-2026-00007', period: '2026-11', company: '' });
    expect(parseSubmissionNotice('payroll.txn-submission.submitted', text!.title, text!.body)).toBeNull();
    expect(parseSubmissionNotice('payroll.txn-submission.partly-transferred', text!.title, 'TS-2026-00007 · 2026-11 · Fictional\nSdn Bhd')).toBeNull();
    expect(parseSubmissionNotice('payroll.txn-submission.partly-transferred', text!.title, `TS-2026-00007 · 2026-11 · ${'x'.repeat(201)}`)).toBeNull();
    expect(parseSubmissionNotice('payroll.txn-submission.partly-transferred', text!.title, 'TS-2026-00007 · · Fictional Sdn Bhd')).toBeNull();
  });

  it('names the company after the pay month (owner, 19 Dec 2026), cleaned to one line of at most 200 characters', async () => {
    const { submissionNoticeText, parseSubmissionNotice, noticeCompanyName } = await import('../lib/payroll-txn-submission-model');
    const text = submissionNoticeText('payroll.txn-submission.submitted', { reference: 'TS-2026-00008', payPeriod: '2026-12', company: '  Fictional\nTimber   Sdn Bhd ' });
    expect(text).toEqual({ title: 'payroll.transactionSubmission.notification.submitted.title', body: 'TS-2026-00008 · 2026-12 · Fictional Timber Sdn Bhd' });
    expect(parseSubmissionNotice('payroll.txn-submission.submitted', text!.title, text!.body))
      .toEqual({ key: 'submitted', reference: 'TS-2026-00008', period: '2026-12', company: 'Fictional Timber Sdn Bhd' });
    expect(noticeCompanyName('y'.repeat(250))).toHaveLength(200);
    expect(noticeCompanyName(42)).toBe('');
    // Without a well-formed month the company is left out (the body keeps its shape).
    expect(submissionNoticeText('payroll.txn-submission.submitted', { reference: 'TS-2026-00008', company: 'Fictional Timber Sdn Bhd' })!.body).toBe('TS-2026-00008');
  });
});

describe('6e7d2d2f owner answers (19 Dec 2026): cut-off day and import limits', () => {
  it('places the cut-off on the day in the payroll month, clamped to its last day, and marks only a later send late', async () => {
    const { submissionCutoffDate, isLateSubmission } = await import('../lib/payroll-txn-submission-model');
    expect(submissionCutoffDate('2026-11', 25)).toBe('2026-11-25');
    expect(submissionCutoffDate('2026-02', 31)).toBe('2026-02-28');
    expect(submissionCutoffDate('2028-02', 30)).toBe('2028-02-29');
    expect(submissionCutoffDate('2026-11', null)).toBeNull();
    expect(submissionCutoffDate('2026-11', 0)).toBeNull();
    expect(submissionCutoffDate('2026-11', 32)).toBeNull();
    expect(submissionCutoffDate('2026-13', 5)).toBeNull();
    expect(isLateSubmission('2026-11-25', '2026-11-25')).toBe(false);
    expect(isLateSubmission('2026-11-26', '2026-11-25')).toBe(true);
    expect(isLateSubmission('2026-12-01', null)).toBe(false);
    expect(isLateSubmission('not-a-day', '2026-11-25')).toBe(false);
  });

  it('reads up to the background ceiling only when asked, and keeps the in-request cap by default', async () => {
    const { importedRows, SUBMISSION_IMPORT_MAX_ROWS, SUBMISSION_IMPORT_JOB_MAX_ROWS, SUBMISSION_MAX_LINES } = await import('../lib/payroll-txn-submission-model');
    expect([SUBMISSION_IMPORT_MAX_ROWS, SUBMISSION_IMPORT_JOB_MAX_ROWS, SUBMISSION_MAX_LINES]).toEqual([2000, 20_000, 20_000]);
    const head = { cells: ['Employee ID', 'Pay Item', 'Effective Date', 'Amount'], line: 1 };
    const rows = (n: number) => [head, ...Array.from({ length: n }, (_, i) => ({ cells: ['FX-1', 'TS_ALLOW', '2026-11-05', '1.00'], line: i + 2 }))];
    expect(importedRows(rows(2001))).toEqual({ problem: 'tooManyRows' });
    const big = importedRows(rows(2001), SUBMISSION_IMPORT_JOB_MAX_ROWS);
    expect('rows' in big && big.rows.length).toBe(2001);
    expect(importedRows(rows(20_001), SUBMISSION_IMPORT_JOB_MAX_ROWS)).toEqual({ problem: 'tooManyRows' });
  });
});

describe('6e7d2d2f: a time read from the database', () => {
  it('becomes ISO text the date formatter reads, whichever way the driver answered it', async () => {
    const { isoInstant } = await import('../lib/payroll-txn-submission-model');
    const { formatDmyTime } = await import('../lib/date-display');
    expect(isoInstant('2026-12-22 17:36:18.726386+08')).toBe('2026-12-22T09:36:18.726Z');
    expect(isoInstant('2026-12-22 09:36:18+00')).toBe('2026-12-22T09:36:18.000Z');
    expect(isoInstant('2026-12-22 15:06:18.5+05:30')).toBe('2026-12-22T09:36:18.500Z');
    expect(isoInstant(new Date('2026-12-22T09:36:18.726Z'))).toBe('2026-12-22T09:36:18.726Z');
    expect(formatDmyTime(isoInstant('2026-12-22 17:36:18.726386+08'))).toBe('22-Dec-2026 17:36');
    // A calendar date is not a time, and nothing is nothing.
    expect(isoInstant('2026-12-22')).toBe('2026-12-22');
    expect(isoInstant(null)).toBeNull();
  });
});

describe('6e7d2d2f: a row Individual Transaction refused', () => {
  it('says why in words, in every language, for every reason a row can carry', async () => {
    const { TRANSFER_PROBLEMS } = await import('../lib/payroll-txn-submission-model');
    for (const locale of ['en', 'ms', 'zh', 'ta', 'th', 'vi']) {
      const words = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).payroll.transactionSubmission.transferError as Record<string, string>;
      expect(Object.keys(words).sort(), locale).toEqual([...TRANSFER_PROBLEMS].sort());
    }
  });
});
