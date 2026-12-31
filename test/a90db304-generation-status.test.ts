/**
 * Board a90db304: THE COUNTS AND THE STATUS OF A GENERATION RUN (lib/leave-generation-status.ts), and the reasons a failure is
 * stored as (core/leave-generation-failure.ts). No database.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { DatabaseAdmissionError } from '../db/admission';
import { LeaveGenerationAccessLost, LeaveGenerationKeptChanging, generationFailureReasonOf, generationRunReference, logGenerationFailure } from '../core/leave-generation-failure';
import { generationRunsHref, generationRunsMovedTo, readGenerationRunsNarrowing } from '../lib/leave-generation-results';
import {
  GENERATION_FAILURE_REASONS, GENERATION_NOT_GRANTED_REASONS, GENERATION_RUN_STATUSES, countGenerationPairs, employeesProcessed, generationFailureReason,
  generationRunStatus, readGenerationTotals, type GenerationPairResult,
} from '../lib/leave-generation-status';

const LOCALES = ['en', 'ms', 'zh', 'ta', 'th', 'vi'] as const;
const pair = (employmentId: string, leaveTypeId: string, result: GenerationPairResult['result'], over: Partial<GenerationPairResult> = {}): GenerationPairResult =>
  ({ employmentId, leaveTypeId, result, ...over });

describe('the counts', () => {
  it('every employee is in exactly one of the three, and every pair in exactly one of its leave type’s', () => {
    const pairs = [
      pair('a', 'x', 'added', { days: 1.35 }), pair('a', 'y', 'up_to_date'),
      pair('b', 'x', 'added', { days: 0.1 }), pair('b', 'y', 'failed'),
      pair('c', 'x', 'not_granted', { reason: 'not_eligible' }), pair('c', 'y', 'not_granted', { reason: 'no_band' }),
      pair('d', 'x', 'not_granted', { reason: 'not_eligible' }), pair('d', 'y', 'up_to_date'),
    ];
    const { counts, totals, processed } = countGenerationPairs(pairs);
    expect(counts).toEqual({ successful: 2, notGranted: 1, failed: 1 });
    expect(employeesProcessed(counts)).toBe(4);
    expect(processed).toBe(true);
    expect(totals.types).toEqual([
      { leaveTypeId: 'x', added: 2, days: 1.45, upToDate: 0, notGranted: { not_eligible: 2 }, failed: 0 },
      { leaveTypeId: 'y', added: 0, days: 0, upToDate: 2, notGranted: { no_entitlement: 1 }, failed: 1 },
    ]);
    for (const t of totals.types) expect(t.added + t.upToDate + t.failed + Object.values(t.notGranted).reduce((n, v) => n + v, 0)).toBe(4);
    // One reason for each employee who was not granted: the one HR can act on.
    expect(totals.notGranted).toEqual({ no_entitlement: 1 });
    expect(readGenerationTotals(JSON.parse(JSON.stringify(totals)))).toEqual(totals);
  });

  it('nobody at all', () => {
    expect(countGenerationPairs([])).toEqual({ counts: { successful: 0, notGranted: 0, failed: 0 }, processed: false, totals: { v: 1, types: [], notGranted: {} } });
    for (const stored of [null, undefined, '', [], {}, { v: 2, types: [] }]) expect(readGenerationTotals(stored)).toBeNull();
  });
});

describe('the status', () => {
  it('Completed with no error, Partially Completed when the rest was processed, Failed when nothing was', () => {
    expect(generationRunStatus({ processed: true, error: false })).toBe('completed');
    expect(generationRunStatus({ processed: false, error: false })).toBe('completed');
    expect(generationRunStatus({ processed: true, error: true })).toBe('partial');
    expect(generationRunStatus({ processed: false, error: true })).toBe('failed');
  });
});

describe('the reason of a failure', () => {
  it('is one of four codes, whatever was thrown', () => {
    const database = (code: string) => Object.assign(new Error('relation "person" of Fictional Sdn Bhd'), { code, severity: 'ERROR' });
    expect(generationFailureReasonOf(new LeaveGenerationAccessLost('no'))).toBe('access_lost');
    expect(generationFailureReasonOf(new LeaveGenerationKeptChanging('changing'))).toBe('timeout');
    expect(generationFailureReasonOf(new DatabaseAdmissionError('queue-timeout'))).toBe('timeout');
    for (const code of ['57014', '55P03', '40P01', '40001']) expect(generationFailureReasonOf(database(code)), code).toBe('timeout');
    for (const thrown of [database('23514'), new Error('anything'), 'a string', null, undefined]) expect(generationFailureReasonOf(thrown)).toBe('engine_error');
    expect(generationFailureReason(null)).toBeNull();
    expect(generationFailureReason('timeout')).toBe('timeout');
    expect(generationFailureReason('something a later version stored')).toBe('engine_error');
  });

  it('the log for support has the reference and the database’s code, never its text', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const run = '7f4a1c2e-0000-4000-8000-000000000001';
    logGenerationFailure(run, Object.assign(new Error('Fictional Sdn Bhd'), { code: '23514', constraint_name: 'a_rule', table_name: 'leave_ledger', severity: 'ERROR' }));
    const text = JSON.stringify(said.mock.calls);
    expect(text).toContain(generationRunReference(run));
    expect(text).toContain('23514');
    expect(text).not.toContain('Fictional Sdn Bhd');
    said.mockRestore();
  });

  it('the kernel’s ending of a job that waited too long is still the one the record looks for', () => {
    expect(readFileSync('core/bulk-job-worker.ts', 'utf8')).toMatch(/kept the system busy/);
    expect(readFileSync('core/leave-cohort-worker.ts', 'utf8')).toContain('/kept the system busy/.test(job.error');
  });
});

describe('the words', () => {
  it.each(LOCALES)('%s has every status, group and reason', (locale) => {
    const { records: words, failed } = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).admin.leaveGenerate as Record<'records' | 'failed', Record<string, string>>;
    const keys = [
      ...GENERATION_RUN_STATUSES.map((s) => `status_${s}`), ...GENERATION_FAILURE_REASONS.map((r) => `stoppedReason_${r}`),
      ...GENERATION_NOT_GRANTED_REASONS.map((r) => `noDays_${r}`), 'group_existing', 'group_new_joiner', 'scheduler', 'manual', 'stopped',
    ];
    expect(keys.filter((k) => !words[k]?.trim())).toEqual([]);
    // 470dbc9d: for an employee, a failure has why, what to do and the words of its link.
    expect(GENERATION_FAILURE_REASONS.flatMap((r) => [`short_${r}`, `why_${r}`, `do_${r}`, `link_${r}`]).filter((k) => !failed[k]?.trim())).toEqual([]);
    for (const [key, placeholder] of [['reference', '{reference}'], ['onlyLeaveType', '{type}'], ['runByName', '{name}'], ['employees', '{count']]) expect(words[key], key).toContain(placeholder);
    expect(words.afterFix).toMatch(/<link>[^<]+<\/link>/);
  });
});

describe('the address of the records', () => {
  const read = (query: string) => readGenerationRunsNarrowing((key) => new URLSearchParams(query).get(key) ?? undefined);
  it('keeps what the records are narrowed to, and leaves out what it cannot mean', () => {
    const narrowed = { executionType: 'scheduler', status: 'partial', leaveTypeId: '7f4a1c2e-0000-4000-8000-000000000001' } as const;
    const href = generationRunsHref(narrowed, { runsPage: 2 });
    expect(href).toBe('/admin/leave-config/generate/history?runsExecution=scheduler&runsStatus=partial&runsLeaveType=7f4a1c2e-0000-4000-8000-000000000001&runsPage=2');
    expect(read(href.split('?')[1])).toEqual(narrowed);
    expect(generationRunsHref({})).toBe('/admin/leave-config/generate/history');
    expect(read("runsExecution=robot&runsStatus=done&runsLeaveType=1' or 1=1")).toEqual({});
  });

  // fed8129b revision 2 — the list left Generate Entitlement for a page of its own.
  it.each([
    ['a page of the list', 'runsPage=1&runsAfter=x', 'runsPage=1&runsAfter=x'],
    ['the page before one', 'runsBefore=y', 'runsBefore=y'],
    ['a filter, with the run it opens', 'results=r-1&runsExecution=scheduler&runsStatus=failed&runsLeaveType=t-1', 'runsExecution=scheduler&runsStatus=failed&runsLeaveType=t-1&results=r-1'],
    ['one run', 'results=r-1', 'results=r-1'],
    ['a page of the list with a run just made in the address', 'job=r-2&runsPage=1&runsAfter=x', 'runsPage=1&runsAfter=x'],
  ])('an old address of the screen leads to the list: %s', (_what, query, kept) => {
    const params = new URLSearchParams(query);
    expect(generationRunsMovedTo((key) => params.get(key) ?? undefined)).toBe(`/admin/leave-config/generate/history?${kept}`);
  });
  it.each([['the screen itself', ''], ['a run just made', 'job=r-1'], ['its results over the steps', 'job=r-1&results=r-1'], ['a refusal', 'error=busy'], ['an empty value', 'results=&runsPage=']])(
    'and an address that means the screen stays: %s', (_what, query) => {
      const params = new URLSearchParams(query);
      expect(generationRunsMovedTo((key) => params.get(key) ?? undefined)).toBeNull();
    });
});
