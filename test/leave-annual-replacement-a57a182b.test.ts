/** Board a57a182b — the rules of "approved Sick Leave takes its dates out of approved Annual Leave" without a database: which leave
 * types may, which part of a day each date takes, what goes back to the balance, and every sentence in all six languages. */
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import {
  ANNUAL_REPLACEMENT_BLOCKS, ANNUAL_REPLACEMENT_REASONS, annualLeavePlan, annualReplacementReasonOf, chargeRemainingLeave, leaveDayPart, leaveDayPartsClash,
  leaveTypeReplacesAnnualLeave, leaveTypeStartsReplacingAnnualLeave, replacesAnnualLeaveRefusedFor, type AnnualReplacementOverlap, type AnnualReplacementPreview, type CountedLeave,
} from '../lib/leave-annual-replacement';
import { REPLACEMENT_BLOCK_KEY, annualReplacementPlain, annualReplacementWords, replacementDatesText, replacementNote, replacementRefusalText, type ReplacementAudience } from '../lib/leave-annual-replacement-words';

const day = (n: number) => `2027-01-${String(n).padStart(2, '0')}`;
/** An application of the days `from` to `to` of January 2027; each date counts, with its weight. */
const leave = (from: number, to: number, over: Partial<CountedLeave> & { weight?: number } = {}): CountedLeave => {
  const { weight = 1, ...rest } = over;
  return { durationType: 'full_day', startDate: day(from), endDate: day(to), halfDayEdge: null, counted: Array.from({ length: to - from + 1 }, (_, i) => ({ date: day(from + i), weight })), ...rest };
};
const annual = (from: number, to: number, charged: number | null, unpaid = 0, over: Parameters<typeof leave>[2] = {}) => ({ ...leave(from, to, over), charged, unpaid });
const THIS_YEAR = '2027-01-01';

describe('which leave types may replace Annual Leave', () => {
  it('not Annual Leave, Emergency Leave or a No Balance leave type', () => {
    expect([{ role: 'annual', code: 'AL' }, { role: null, code: 'ANNUAL' }, { role: 'emergency', code: 'EL' }, { role: 'sick', code: 'MC', entitlementType: 'none' }, { role: 'sick', code: 'MC', entitlementType: 'balance' }].map(replacesAnnualLeaveRefusedFor))
      .toEqual(['annual', 'annual', 'emergency', 'noBalance', null]);
  });
  it('only with the tick, and a tick on one that may not have it does nothing', () => {
    const type = { role: null, code: 'X', entitlementType: 'balance', replacesAnnualLeave: true };
    expect([type, { ...type, role: 'sick' }, { ...type, replacesAnnualLeave: false }, { ...type, replacesAnnualLeave: null }, { ...type, role: 'annual' }, { ...type, entitlementType: 'none' }, null].map(leaveTypeReplacesAnnualLeave))
      .toEqual([true, true, false, false, false, false, false]);
  });
  it('starts on for the three by role, or by the whole code when there is no role', () => {
    const on = (role: string | null, code: string) => leaveTypeStartsReplacingAnnualLeave({ role, code });
    expect(['sick', 'hospitalization', 'maternity', 'paternity', 'marriage', 'replacement'].map((role) => on(role, 'ANY'))).toEqual([true, true, true, false, false, false]);
    expect(['SICK', 'HOSPITALIZATION', 'MATERNITY', 'MC', 'mc', 'MC2', 'SICKNESS', 'ML'].map((code) => on(null, code))).toEqual([true, true, true, true, true, false, false, false]);
    // A role says what the leave type is; its code then does not.
    expect(on('paternity', 'MC')).toBe(false);
  });
  it('the reason names Maternity Leave, and the others are Sick Leave', () => {
    expect([{ role: 'maternity' }, { role: 'sick' }, { role: 'hospitalization' }, { code: 'MATERNITY' }, { code: 'MC' }].map(annualReplacementReasonOf))
      .toEqual(['maternity_leave_approved', 'sick_leave_approved', 'sick_leave_approved', 'maternity_leave_approved', 'sick_leave_approved']);
  });
});

describe('the part of each date', () => {
  it('the half day of the first or the last date, and a full day between', () => {
    const both = { durationType: 'full_day', startDate: day(4), endDate: day(6), halfDayEdge: 'both' };
    expect([4, 5, 6].map((n) => leaveDayPart(both, day(n)))).toEqual(['pm', 'full', 'am']);
    expect([4, 6].map((n) => leaveDayPart({ ...both, halfDayEdge: 'first' }, day(n)))).toEqual(['pm', 'full']);
    expect([4, 6].map((n) => leaveDayPart({ ...both, halfDayEdge: 'last' }, day(n)))).toEqual(['full', 'am']);
    expect(['half_day_am', 'half_day_pm', 'hourly'].map((durationType) => leaveDayPart({ durationType, startDate: day(4), endDate: day(4) }, day(4)))).toEqual(['am', 'pm', 'hourly']);
  });
  it('only the two halves of a day go together', () => {
    const parts = ['full', 'am', 'pm', 'hourly'] as const;
    expect(parts.flatMap((a) => parts.filter((b) => !leaveDayPartsClash(a, b)).map((b) => `${a}+${b}`))).toEqual(['am+pm', 'pm+am']);
  });
});

describe('what goes back to the balance', () => {
  it.each([
    ['the whole application', leave(4, 7), { dates: [4, 5, 6, 7], days: 4, whole: true }],
    ['the first date', leave(2, 4), { dates: [4], days: 1, whole: false }],
    ['the middle', leave(5, 6), { dates: [5, 6], days: 2, whole: false }],
    ['the last date', leave(7, 9), { dates: [7], days: 1, whole: false }],
    ['none of them', leave(10, 12), { dates: [], days: 0, whole: false }],
  ] as const)('%s', (_name, sick, expected) => {
    expect(annualLeavePlan(sick, annual(4, 7, 4), THIS_YEAR)).toEqual({ dates: expected.dates.map(day), halfDay: [], whole: expected.whole, days: expected.days, unpaidDays: 0, closedYearDays: 0 });
  });
  it('half a day of Annual Leave gives half a day back', () => {
    expect(annualLeavePlan(leave(4, 4), annual(4, 4, 0.5, 0, { durationType: 'half_day_am', weight: 0.5 }), THIS_YEAR)).toMatchObject({ dates: [day(4)], days: 0.5, whole: true });
  });
  it('a half day of Sick Leave replaces nothing: on a full day it is refused, on the other half both stand', () => {
    const half = leave(4, 4, { durationType: 'half_day_am', weight: 0.5 });
    expect(annualLeavePlan(half, annual(4, 5, 2), THIS_YEAR)).toMatchObject({ dates: [], halfDay: [day(4)], days: 0 });
    expect(annualLeavePlan(half, annual(4, 4, 0.5, 0, { durationType: 'half_day_pm', weight: 0.5 }), THIS_YEAR)).toMatchObject({ dates: [], halfDay: [], days: 0 });
  });
  it('the unpaid days go first', () => {
    // Four days of which one was unpaid: two sick days take the unpaid one, and one goes back.
    expect(annualLeavePlan(leave(6, 7), annual(4, 7, 3, 1), THIS_YEAR)).toMatchObject({ days: 1, unpaidDays: 1 });
    // Three of the four were unpaid: both replaced days were, and nothing goes back.
    expect(annualLeavePlan(leave(6, 7), annual(4, 7, 1, 3), THIS_YEAR)).toMatchObject({ days: 0, unpaidDays: 2 });
    // All of it unpaid.
    expect(annualLeavePlan(leave(4, 7), annual(4, 7, 0, 4), THIS_YEAR)).toMatchObject({ days: 0, unpaidDays: 4, whole: true });
    expect(chargeRemainingLeave(3, [1, 1.5, 2])).toEqual({ parts: [{ charged: 1, unpaid: 0 }, { charged: 1.5, unpaid: 0 }, { charged: 0.5, unpaid: 1.5 }], returned: 0 });
  });
  it('the days of a leave year that is over are told apart', () => {
    // Annual Leave of 30 December to 3 January, whole: it was charged on its first day, in the year before.
    const counted = ['2026-12-30', '2026-12-31', day(1), day(2), day(3)].map((date) => ({ date, weight: 1 }));
    const across = { durationType: 'full_day', startDate: '2026-12-30', endDate: day(3), halfDayEdge: null, counted, charged: 5, unpaid: 0 };
    expect(annualLeavePlan(leave(1, 3), across, THIS_YEAR)).toMatchObject({ days: 3, closedYearDays: 3 });
    expect(annualLeavePlan({ ...leave(1, 1), startDate: '2026-12-30', counted: counted.slice(0, 2) }, across, THIS_YEAR)).toMatchObject({ days: 2, closedYearDays: 2 });
    expect(annualLeavePlan(leave(1, 3), across, '2026-01-01')).toMatchObject({ days: 3, closedYearDays: 0 });
  });
  it('makes up no figure for a reader who may not see the charge', () => {
    expect(annualLeavePlan(leave(5, 6), annual(4, 7, null), THIS_YEAR)).toMatchObject({ dates: [day(5), day(6)], days: null, closedYearDays: 0 });
  });
});

// ─── The words ────────────────────────────────────────────────────────────────────────

const CATALOGUES = { en, ms, ta, th, vi, zh };
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];
/** A missing sentence, or a value one of them needs, fails here. */
const words = (locale: Locale) => {
  // Six whole catalogues as one type are more than the compiler follows; the sentences are asked for by name.
  const open = createTranslator as unknown as (from: object) => { markup: (key: string, values?: Record<string, unknown>) => string };
  const t = open({ locale, messages: CATALOGUES[locale], namespace: 'leave.annualReplacement', onError: (error: Error) => { throw error; } });
  return (key: string, values?: Record<string, unknown>) => t.markup(key, values);
};
const overlap = (over: Partial<AnnualReplacementOverlap> = {}): AnnualReplacementOverlap => ({ annualStart: day(18), annualEnd: day(21), dates: [day(18), day(19)], days: 2, unpaidDays: 0, block: null, ...over });
const said = (preview: AnnualReplacementPreview, audience: ReplacementAudience, last = true, locale: Locale = 'en') =>
  annualReplacementPlain(preview, words(locale) as never, { typeName: 'Medical Leave', audience, last, locale });
const of = (...overlaps: AnnualReplacementOverlap[]): AnnualReplacementPreview => ({ overlaps, closedYear: null });

describe('what the employee and the approver read', () => {
  it('the dates, and the days that go back', () => {
    expect(said(of(overlap()), 'own')).toEqual({ stop: false, heading: 'Replaces approved Annual Leave', lines: [
      '18-Jan-2027 and 19-Jan-2027 are in your approved Annual Leave (18-Jan-2027 to 21-Jan-2027).', 'When this Medical Leave is approved, 2 days go back to your Annual Leave. Until then nothing changes.'] });
    expect(said(of(overlap({ dates: [day(18)], days: 1 })), 'approver')!.lines).toEqual([
      '18-Jan-2027 is in the approved Annual Leave (18-Jan-2027 to 21-Jan-2027).', 'If you approve, 1 day goes back to the employee\'s Annual Leave. Until then nothing changes.']);
    // Their own approval is not the last one: nothing moves when they press Approve.
    expect(said(of(overlap()), 'approver', false)!.lines[1]).toBe('When this Medical Leave is approved, 2 days go back to the employee\'s Annual Leave. Until then nothing changes.');
  });
  it('two applications are added up, and a long run of dates is a period', () => {
    expect(said(of(overlap({ dates: [18, 19, 20, 21].map(day), days: 4 }), overlap({ annualStart: day(25), annualEnd: day(25), dates: [day(25)], days: 0.5 })), 'other')!.lines).toEqual([
      '18-Jan-2027 to 21-Jan-2027 are in the approved Annual Leave (18-Jan-2027 to 21-Jan-2027).', '25-Jan-2027 is in the approved Annual Leave (25-Jan-2027).',
      'When this Medical Leave is approved, 4.5 days go back to the employee\'s Annual Leave. Until then nothing changes.']);
  });
  it('unpaid days, and a leave year that is over', () => {
    expect(said(of(overlap({ days: 1, unpaidDays: 1 })), 'own')!.lines.slice(1)).toEqual([
      'When this Medical Leave is approved, 1 day goes back to your Annual Leave. Until then nothing changes.', '1 unpaid day is also taken out of that Annual Leave.']);
    expect(said(of(overlap({ days: 0, unpaidDays: 2 })), 'own')!.lines.slice(1)).toEqual(['When this Medical Leave is approved, those dates are taken out of your Annual Leave. They were unpaid, so no days go back. Until then nothing changes.']);
    expect(said({ overlaps: [overlap()], closedYear: { days: 2, endedOn: '2026-12-31' } }, 'own')!.lines[2]).toBe('2 days belong to the leave year that ended on 31-Dec-2026. The carry forward rule of Annual Leave may take them away again.');
  });
  it('one date that cannot be replaced stops all of them, and then nothing is said to go back', () => {
    const stopped = said(of(overlap(), overlap({ annualStart: day(25), annualEnd: day(25), dates: [day(25)], days: 0, block: 'emergency' })), 'own')!;
    expect(stopped).toEqual({ stop: true, heading: 'Approved Annual Leave on the same dates', lines: ['The Annual Leave on 25-Jan-2027 is part of your Emergency Leave application. HR must cancel that Annual Leave before this Medical Leave can be approved.'] });
  });
  it('an approver who may not read the working days is told that it happens, without a date or a count', () => {
    const lines = said(of(overlap({ dates: null, days: null })), 'approver')!.lines;
    expect(lines).toEqual(['Some of these dates are in the approved Annual Leave (18-Jan-2027 to 21-Jan-2027).', 'If you approve, the days on the same dates go back to the employee\'s Annual Leave. Until then nothing changes.']);
  });
  it('an approver from outside reads the dates of this application, and not how long the Annual Leave is', () => {
    const inside = { annualStart: day(18), annualEnd: day(19), inside: true as const };
    expect(said(of(overlap(inside)), 'approver')!.lines).toEqual(['18-Jan-2027 and 19-Jan-2027 are in approved Annual Leave.', 'If you approve, 2 days go back to the employee\'s Annual Leave. Until then nothing changes.']);
    expect(said(of(overlap({ ...inside, dates: null, days: null })), 'approver')!.lines[0]).toBe('Some of these dates are in approved Annual Leave.');
    expect(said(of(overlap({ ...inside, dates: [day(18)], block: 'emergency' })), 'approver')!.lines).toEqual(['This Medical Leave cannot be approved yet. The Annual Leave on 18-Jan-2027 is part of an Emergency Leave application. Ask HR to cancel that Annual Leave first.']);
  });
  it('nothing for an application that meets no Annual Leave', () => { expect([said(of(), 'own'), annualReplacementPlain(null, words('en') as never, { typeName: 'X', audience: 'own', last: true, locale: 'en' })]).toEqual([null, null]); });

  it.each(LOCALES)('%s has every sentence, with every value in it', (locale) => {
    const cases: AnnualReplacementPreview[] = [
      of(overlap()), of(overlap({ dates: [day(18)], days: 1 })), of(overlap({ days: 0, unpaidDays: 2 })), of(overlap({ days: 1, unpaidDays: 1 })), of(overlap({ dates: null, days: null })),
      of(overlap({ inside: true })), of(overlap({ inside: true, dates: [day(18)], days: 1 })), of(overlap({ inside: true, dates: null, days: null })),
      of(overlap({ block: 'emergency' })), of(overlap({ block: 'halfDay' })), { overlaps: [overlap()], closedYear: { days: 1, endedOn: '2026-12-31' } },
    ];
    const seen = new Set<string>();
    for (const preview of cases) for (const audience of ['own', 'other', 'approver'] as const) for (const last of [true, false]) {
      const text = said(preview, audience, last, locale)!;
      for (const line of text.lines) { expect(line, line).not.toMatch(/[{}<>]/); seen.add(line); }
      for (const { key } of annualReplacementWords(preview, { typeName: 'X', audience, last, locale, range: (a, b) => `${a}-${b}` }).lines) expect(Object.keys(CATALOGUES[locale].leave.annualReplacement)).toContain(key);
    }
    expect(seen.size).toBeGreaterThan(20);
    const refusals = [...ANNUAL_REPLACEMENT_BLOCKS.map((block) => REPLACEMENT_BLOCK_KEY[block]), 'fullDayOwn', 'fullDayOther', 'annualTaken'];
    for (const key of refusals) {
      const text = replacementRefusalText({ key, dates: [day(18), day(19)] }, 'Medical Leave', locale, words(locale));
      expect(text).toContain('18-Jan-2027'); expect(text).toContain('Medical Leave'); expect(text).not.toMatch(/[{}]/);
    }
    for (const reason of ANNUAL_REPLACEMENT_REASONS) expect(words(locale)(`reason_${reason}`).length).toBeGreaterThan(5);
  });
});

describe('dates in a sentence', () => {
  it('one, two, and a run of three or more', () => {
    const text = (days: number[], locale = 'en') => replacementDatesText(days.map(day), locale, (from, to) => `${from} to ${to}`);
    expect([text([18]), text([18, 19]), text([18, 19, 20]), text([18, 20]), text([18, 19, 20, 22])])
      .toEqual(['18-Jan-2027', '18-Jan-2027 and 19-Jan-2027', '18-Jan-2027 to 20-Jan-2027', '18-Jan-2027 and 20-Jan-2027', '18-Jan-2027 to 20-Jan-2027 and 22-Jan-2027']);
  });
});

describe('what stored leave says about it', () => {
  const note = (mark: Parameters<typeof replacementNote>[0]) => replacementNote(mark, words('en'));
  it('replaced, adjusted, and the leave that did it', () => {
    expect(note({ replacedBy: { id: 's1', reason: 'sick_leave_approved', startDate: day(18), endDate: day(19) }, adjusted: null, replaced: [] }))
      .toEqual({ adjusted: null, text: 'Automatically replaced by approved Sick Leave', others: [{ id: 's1', period: '18-Jan-2027 to 19-Jan-2027' }] });
    expect(note({ replacedBy: null, adjusted: { replaced: 2, total: 4, on: day(18) }, replaced: [] })).toEqual({ adjusted: 'Adjusted', text: '2 of 4 days replaced on 18-Jan-2027', others: [] });
    expect(note({ replacedBy: null, adjusted: null, replaced: [{ id: 'a1', startDate: day(18), endDate: day(18) }] })).toEqual({ adjusted: null, text: 'Replaced Annual Leave', others: [{ id: 'a1', period: '18-Jan-2027' }] });
    expect([note(null), note({ replacedBy: null, adjusted: null, replaced: [] })]).toEqual([null, null]);
  });
});
