/**
 * Board fed8129b: the one rule for the four statuses, the counts, and the sentence of a reason. No database.
 */
import { describe, expect, it } from 'vitest';

import { whyInLog } from '../core/leave-generation-log';
import { INFORMATION_LEAVE_FIELDS } from '../lib/information-correction';
import { GENERATION_WHY_SENTENCES, orderWhy, storedVerdict, whySentence, type GenerationWhy } from '../lib/leave-generation-people';
import { NOT_INCLUDED_REASONS, generationLineVerdict, notIncludedVerdict, storedOutcome } from '../lib/leave-generation-results';
import {
  GENERATION_FAILURE_REASONS, GENERATION_NOT_GRANTED_REASONS, GENERATION_PERSON_STATUSES, GENERATION_REASON_DETAILS, countPeople, generationPairStatuses, generationPersonStatus, peopleInStatus, readGenerationPeople,
  statusLetter, statusOfLetter, type GenerationPersonStatus,
} from '../lib/leave-generation-status';

describe('the status of an employee', () => {
  it.each<[string, string[], GenerationPersonStatus]>([
    ['one type is missing, whatever the others say', ['up_to_date', 'added', 'frozen', 'unconfigured_method'], 'ready'],
    ['everything is there', ['up_to_date', 'up_to_date'], 'granted'],
    ['something is there and the rest is not theirs', ['not_eligible', 'up_to_date', 'no_entitlement'], 'granted'],
    ['no table covers them', ['no_entitlement'], 'not_eligible'],
    ['nothing was reached for them', [], 'not_eligible'],
    ['no earning method, beside a rule', ['no_entitlement', 'unconfigured_method'], 'needs_review'],
    ['country rules that are not active', ['pack_blocked'], 'needs_review'],
    ['a correction waits', ['information_correction'], 'needs_review'],
    ['one type failed though another was given', ['added', 'engine_error'], 'needs_review'],
  ])('%s', (_, verdicts, status) => {
    expect(generationPersonStatus(verdicts)).toBe(status);
    expect(generationPersonStatus([...verdicts].reverse())).toBe(status);
  });

  it('every reason the engines know leads to one of the four', () => {
    const review = [...GENERATION_FAILURE_REASONS, 'unconfigured_method', 'pack_blocked'];
    for (const reason of [...GENERATION_NOT_GRANTED_REASONS, ...GENERATION_FAILURE_REASONS]) {
      expect([reason, generationPersonStatus([reason])]).toEqual([reason, review.includes(reason) ? 'needs_review' : 'not_eligible']);
    }
    for (const reason of NOT_INCLUDED_REASONS) {
      expect([reason, generationPersonStatus([notIncludedVerdict(reason)])]).toEqual([reason, reason === 'information_correction_review' ? 'needs_review' : 'not_eligible']);
    }
  });

  it('a grant of 0 days gives nothing: they are not Ready to Generate', () => {
    const line = { outcome: 'granted' as const, earnedAccrual: null, earnedMethodNotAnnualLeave: false };
    expect([generationLineVerdict({ ...line, days: 14 }), generationLineVerdict({ ...line, days: 0 })]).toEqual(['added', 'up_to_date']);
    expect(generationLineVerdict({ ...line, days: 14, failure: 'timeout' })).toBe('timeout');
  });
});

describe('the counts', () => {
  it('add up to the employees, each in one place, and are read back as they were stored', () => {
    const statuses: GenerationPersonStatus[] = ['ready', 'granted', 'granted', 'needs_review', 'not_eligible', 'ready', 'granted'];
    const people = countPeople(statuses);
    expect(people).toEqual({ total: 7, ready: 2, granted: 3, notEligible: 1, needsReview: 1 });
    expect(GENERATION_PERSON_STATUSES.map((s) => peopleInStatus(people, s)).reduce((a, b) => a + b)).toBe(people.total);
    expect(readGenerationPeople({ ...people, statuses: 'rggwnrg', companies: {} })).toEqual(people);
    for (const absent of [null, undefined, {}, { ready: 1 }, { ...people, granted: '3' }, 'x']) expect(readGenerationPeople(absent)).toBeNull();
    expect(GENERATION_PERSON_STATUSES.map((s) => statusOfLetter(statusLetter(s)))).toEqual([...GENERATION_PERSON_STATUSES]);
    expect(statusOfLetter('?')).toBeNull();
  });

  it('an automatic run counts its pairs by the same rule', () => {
    const pair = (employmentId: string, leaveTypeId: string, result: 'added' | 'up_to_date' | 'not_granted' | 'failed', reason?: string) => ({ employmentId, leaveTypeId, result, reason });
    expect([...generationPairStatuses([
      pair('a', 'x', 'up_to_date'), pair('a', 'y', 'added'), pair('b', 'x', 'up_to_date'), pair('c', 'x', 'not_granted', 'frozen'), pair('d', 'x', 'added'), pair('d', 'y', 'failed'),
      pair('e', 'x', 'not_granted', 'unconfigured_method'), pair('f', 'x', 'not_granted', 'a reason of a later version'),
    ])]).toEqual([['a', 'ready'], ['b', 'granted'], ['c', 'not_eligible'], ['d', 'needs_review'], ['e', 'needs_review'], ['f', 'not_eligible']]);
  });
});

describe('the reason', () => {
  const why = (code: string, over: Partial<GenerationWhy> = {}): GenerationWhy => ({ leaveTypeId: 't', leaveTypeName: 'Annual Leave', code, ...over });

  it('what decided the status is said first, then the rest by what HR can act on', () => {
    const all = [why('up_to_date', { leaveTypeName: 'A' }), why('not_eligible', { leaveTypeName: 'B' }), why('no_entitlement', { leaveTypeName: 'C' }), why('added', { leaveTypeName: 'D' })];
    expect(orderWhy('ready', all).map((w) => w.leaveTypeName)).toEqual(['D', 'A', 'C', 'B']);
    expect(orderWhy('granted', all.slice(0, 3)).map((w) => w.leaveTypeName)).toEqual(['A', 'C', 'B']);
  });

  it('every reason has a sentence of its own', () => {
    const codes = [...GENERATION_REASON_DETAILS, ...GENERATION_NOT_GRANTED_REASONS, ...GENERATION_FAILURE_REASONS, ...NOT_INCLUDED_REASONS, 'added', 'up_to_date', 'no_band', 'joined_after_month'];
    for (const code of codes) {
      const { key } = whySentence(why(code));
      expect(Object.keys(GENERATION_WHY_SENTENCES)).toContain(key);
      if (code !== 'not_reached') expect([code, key]).not.toEqual([code, 'not_reached']);
      expect(whyInLog(why(code), 2026)).not.toMatch(/[{}]|undefined|null/);
    }
  });

  it('in the log: the words of the approved plan, with dates and days as they are written everywhere', () => {
    expect(whyInLog(why('added', { days: 14 }), 2026)).toBe('14.00 days of Annual Leave added by this run');
    expect(whyInLog(why('up_to_date', { days: 14, on: '2026-01-02' }), 2026)).toBe('14.00 days granted on 02-Jan-2026');
    expect(whyInLog(why('up_to_date', { days: 9, on: '2026-09-01', parts: true }), 2026)).toBe('9.00 days granted, the last on 01-Sep-2026');
    expect(whyInLog(why('no_entitlement'), 2026)).toBe('No Annual Leave entitlement table covers this employee');
    // 470dbc9d: a run keeps which of the reasons it was, and what the sentence needs.
    const table = { on: '2027-01-01', tableId: 'x', tableName: 'Annual Leave: Office' };
    expect(whyInLog(why('no_table', { detail: { kind: 'no_table', on: '2027-01-01' } }), 2027)).toBe('Not in any Annual Leave table');
    expect(whyInLog(why('no_tier', { detail: { kind: 'no_tier', ...table, years: 0, fromYears: 1 } }), 2027)).toContain('Annual Leave: Office');
    expect(whyInLog(why('table_later', { detail: { kind: 'table_later', ...table, years: 3 } }), 2027)).toContain('01-Jan-2027');
    expect(whyInLog(why('information_correction_review', { on: '2026-03-01', fields: ['gradeId', 'confirmationDate'] }), 2026)).toBe(
      'Job Grade, Confirmation Date corrected from 01-Mar-2026. Check the days, then add them in Leave Adjustments.');
    expect(whyInLog(why('left_before_year', { hiredOn: '2020-01-02', terminatedOn: '2025-11-30' }), 2026)).toBe('Left on 30-Nov-2025, before 2026');
    for (const field of INFORMATION_LEAVE_FIELDS) expect(whyInLog(why('information_correction_review', { on: '2026-03-01', fields: [field] }), 2026)).toMatch(/^[A-Z][a-z]+( [A-Z][a-z]+)* corrected from/);
  });

  it('a line is stored with its own reason, where the outcome of the engine stands for more than one', () => {
    const line = { outcome: 'earned_method' as const, earnedAccrual: null, earnedMethodNotAnnualLeave: false };
    expect(storedOutcome(line)).toBe('earned_method');
    expect(storedOutcome({ ...line, earnedAccrual: 'topped_up' })).toBe('earned_method');
    expect(storedOutcome({ ...line, earnedMethodNotAnnualLeave: true })).toBe('unconfigured_method');
    expect(storedOutcome({ ...line, outcome: 'no_entitlement', noEntitlementDetail: 'prorated_to_zero' })).toBe('prorated_to_zero');
    // The same reason in two words: it keeps the one it always had.
    expect(storedOutcome({ ...line, outcome: 'no_entitlement', noEntitlementDetail: 'no_band' })).toBe('no_entitlement');
    for (const outcome of ['granted', 'already_open', 'frozen', 'pack_blocked', 'not_eligible', 'unconfigured_method', 'no_balance'] as const) expect(storedOutcome({ ...line, outcome })).toBe(outcome);
  });

  it('a stored line reads as the run left it', () => {
    const line = { outcome: 'earned_method', days: '0.00', earnedDays: null, failure: null };
    expect(storedVerdict(line)).toBe('earned_method');
    expect(storedVerdict({ ...line, outcome: 'unconfigured_method' })).toBe('unconfigured_method');
    expect(storedVerdict({ ...line, earnedDays: '0.00' })).toBe('up_to_date');
    expect(storedVerdict({ ...line, earnedDays: '1.50' })).toBe('added');
    expect(storedVerdict({ ...line, outcome: 'already_open' })).toBe('up_to_date');
    expect(storedVerdict({ ...line, earnedDays: '1.50', failure: 'timeout' })).toBe('timeout');
  });
});
