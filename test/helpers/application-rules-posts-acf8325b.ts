/**
 * acf8325b — WHAT HR DOES ON APPLICATION RULES, as lists of steps, and what each made the page send before the change: the fixture
 * test/fixtures/application-rules-before-acf8325b.json, recorded from 6369fb05c5104031a51461b7e0f5b0e4f24a67b1.
 *
 * df384f3d, revision 3 (31 December 2026), changed the Reason setting itself: Not shown is gone, and Optional posts the ticked reasons
 * too. The recorded posts were brought in line by hand, as the fixture says; what a page from before gets now is in
 * test/leave-type-reasons-df384f3d-actions.test.ts.
 *
 * The page's test (application-rules-when-needed-acf8325b.dom) asks that the page sends `postedNow` of it, and the database test
 * (application-rules-save-acf8325b) that both store the same row. Plain data, so both can read it. Fictional data only.
 */
import type { LeaveTypeTabsData } from '../../app/admin/leave-config/types/leave-type-tabs';

export const ID = '0aaaaaaa-0000-4000-8000-0000acf8325b';
export const NAME = 'Fictional Leave';
export const REASONS = [
  { id: '0aaaaaaa-0000-4000-8000-00000000aa01', name: 'Family matter (fictional)', active: true, ticked: true },
  { id: '0aaaaaaa-0000-4000-8000-00000000aa02', name: 'Moving house (fictional)', active: true, ticked: false },
];

/** Nothing is limited, required or switched on; or everything is. */
export const BASES = {
  off: {},
  on: {
    minDaysPerApplication: 1,
    customMessages: { minDaysPerApplication: 'Take one day or more (fictional).', applyNotice: 'Hand over your work first (fictional).' },
    maxConsecutiveDays: 14,
    maxConsecutiveUnit: 'working_days',
    maxDaysPerLeaveYear: 20,
    maxDaysPeriod: 'calendar_year',
    requiresDocument: true,
    mandatoryAfterDays: 2,
    maxDocBytes: 5 * 1024 * 1024,
    allowedMimeTypes: ['application/pdf', 'image/jpeg'],
    hrRemarkRequired: true,
    employeeRemarkRequired: true,
    employeeCancelApproved: true,
    cancelNoticeDays: 3,
    cancelAutoApprove: true,
    cancelNotify: true,
    minAdvanceDays: 3,
    minAdvanceDayType: 'working_days',
    backdatingLimitDays: 7,
    dayTypeInclusion: { restDay: true },
    halfShiftFullDeduction: true,
  },
} satisfies Record<string, Partial<LeaveTypeTabsData>>;

/** The leave types that are drawn differently somewhere on this page. */
export const KINDS = {
  plain: {},
  emergency: { code: 'EMERGENCY', role: 'emergency' },
  replacement: { code: 'REPLACEMENT', role: 'replacement' },
  annual: { code: 'ANNUAL', role: 'annual' },
  sick: { code: 'SICK', role: 'sick' },
  noBalance: { entitlementType: 'none', paid: false },
  event: { yearCycleOverride: 'event', eventDaysPerEvent: 3, eventMaxEvents: 2 },
  keptDurations: { minDaysPerApplication: 1, keptDurations: ['half_day_am'] },
  inUse: { hasApplications: true },
} satisfies Record<string, Partial<LeaveTypeTabsData>>;

export type Limit = { max: string; counts?: string } | null;
export type Step =
  | ['minimum', string | null]
  | ['minimumMessage', string]
  | ['consecutive', Limit]
  | ['year', Limit]
  | ['attachment', 'required' | 'optional']
  | ['document', { after?: string | null; size?: string; types?: string[]; hrRemark?: boolean }]
  | ['reason', 'required' | 'optional']
  | ['apply', string | true | null]
  | ['cancel', { notice?: string; approval?: 'auto' | 'reapproval'; notify?: boolean } | null]
  | ['notice', { days: string; counts?: string }]
  | ['backdating', string]
  | ['counting', 'calendar_days' | 'working_days']
  | ['dayType', string];
export type Case = { base: keyof typeof BASES; kind?: keyof typeof KINDS; steps: Step[] };

const EVERY_LIMIT: Step[] = [
  ['minimum', '0.5'],
  ['consecutive', { max: '5', counts: 'calendar_days' }],
  ['year', { max: '12', counts: 'leave_year' }],
];
/** The cards the page sends for these steps: every one with its kind and its whole post. */
export type Sent = { kind: string; entries: [string, string][] }[];

/** What HR may do on the page and save. Each list ends in something the page before the change could send too. */
export const CASES: Record<string, Case> = {
  'a minimum': { base: 'off', steps: [['minimum', '0.5']] },
  'a minimum with a message': { base: 'off', steps: [['minimum', '2'], ['minimumMessage', 'Two days or more (fictional).']] },
  'a maximum in working days': { base: 'off', steps: [['consecutive', { max: '5', counts: 'working_days' }]] },
  'a maximum, its unit as it stands': { base: 'off', steps: [['consecutive', { max: '5' }]] },
  'a maximum once in the employment': { base: 'off', steps: [['year', { max: '12.5', counts: 'employment' }]] },
  'every limit': { base: 'off', steps: EVERY_LIMIT },
  'attachment required': { base: 'off', steps: [['attachment', 'required']] },
  'attachment required, with its rules': { base: 'off', steps: [['attachment', 'required'], ['document', { after: '3', size: '8', types: ['image/png'], hrRemark: true }]] },
  'reason required': { base: 'off', steps: [['reason', 'required']] },
  'attachment and reason': { base: 'off', steps: [['attachment', 'required'], ['reason', 'required']] },
  'an apply message': { base: 'off', steps: [['apply', 'Tell your manager first (fictional).']] },
  'an apply message without words': { base: 'off', steps: [['apply', true]] },
  'cancellation on': { base: 'off', steps: [['cancel', {}]] },
  'cancellation on, with its settings': { base: 'off', steps: [['cancel', { notice: '5', approval: 'auto', notify: true }]] },
  'the timing': { base: 'off', steps: [['notice', { days: '4', counts: 'working_days' }], ['backdating', '2'], ['dayType', 'restDay']] },
  'calendar days': { base: 'off', steps: [['counting', 'calendar_days']] },

  'no minimum': { base: 'on', steps: [['minimum', null]] },
  'another minimum': { base: 'on', steps: [['minimum', '2']] },
  'another message': { base: 'on', steps: [['minimumMessage', 'One day at least (fictional).']] },
  'no maximum': { base: 'on', steps: [['consecutive', null]] },
  'another unit': { base: 'on', steps: [['consecutive', { max: '14', counts: 'calendar_days' }]] },
  'no maximum in the year': { base: 'on', steps: [['year', null]] },
  'another period': { base: 'on', steps: [['year', { max: '20', counts: 'employment' }]] },
  'no limit at all': { base: 'on', steps: [['minimum', null], ['consecutive', null], ['year', null]] },
  'attachment optional': { base: 'on', steps: [['attachment', 'optional']] },
  'other document rules': { base: 'on', steps: [['document', { after: null, size: '10', types: [], hrRemark: false }]] },
  'reason optional': { base: 'on', steps: [['reason', 'optional']] },
  'no apply message': { base: 'on', steps: [['apply', null]] },
  'another apply message': { base: 'on', steps: [['apply', 'Ask before you book (fictional).']] },
  'cancellation off': { base: 'on', steps: [['cancel', null]] },
  'other cancellation settings': { base: 'on', steps: [['cancel', { notice: '0', approval: 'reapproval', notify: false }]] },
  'everything off': {
    base: 'on',
    steps: [['minimum', null], ['consecutive', null], ['year', null], ['attachment', 'optional'], ['reason', 'optional'], ['apply', null], ['cancel', null]],
  },
  'other timing': { base: 'on', steps: [['notice', { days: '9', counts: 'calendar_days' }], ['backdating', '1'], ['dayType', 'offDay']] },

  'Emergency Leave: every limit': { base: 'off', kind: 'emergency', steps: EVERY_LIMIT },
  'Emergency Leave: no limit at all': { base: 'on', kind: 'emergency', steps: [['minimum', null], ['consecutive', null], ['year', null]] },
  'Replacement Leave: cancellation on': { base: 'off', kind: 'replacement', steps: [['cancel', { notice: '2', notify: true }]] },
  'Replacement Leave: everything off': { base: 'on', kind: 'replacement', steps: [['minimum', null], ['consecutive', null], ['year', null], ['attachment', 'optional'], ['apply', null], ['cancel', null]] },
  'Annual Leave: every limit': { base: 'off', kind: 'annual', steps: EVERY_LIMIT },
  'Sick Leave: attachment required': { base: 'off', kind: 'sick', steps: [['attachment', 'required'], ['document', { after: '1' }]] },
  'No Balance: every limit': { base: 'off', kind: 'noBalance', steps: EVERY_LIMIT },
  'Event / Lifetime Quota: every limit': { base: 'off', kind: 'event', steps: EVERY_LIMIT },
  'kept durations: a maximum': { base: 'off', kind: 'keptDurations', steps: [['consecutive', { max: '5' }]] },
  'kept durations: another minimum': { base: 'off', kind: 'keptDurations', steps: [['minimum', '0.5']] },
  'with applications: every limit': { base: 'off', kind: 'inUse', steps: EVERY_LIMIT },
};

const value = (card: Sent[number], name: string) => card.entries.find(([field]) => field === name)?.[1];
const without = (card: Sent[number], ...names: string[]) => ({ ...card, entries: card.entries.filter(([field]) => !names.includes(field)) });
const REASON = ['leaveReasonSetting', 'leaveTypeReasonIds'];
/** The page's order since the change: the document rules are under the attachment, then the reason, then the message. */
const ORDER = ['applicationFields', 'document', 'leaveReasonSetting', 'applyNotice', 'cancelApproved'];
const placeOf = (card: Sent[number]) => ORDER.findIndex((name) => value(card, name) !== undefined);

/**
 * What the page sends now where it sent `before`. Everything it does not say is the same, field by field:
 *
 *   · a maximum that is Unlimited is posted blank, as a blank field was, and what it would count is not posted with it;
 *   · the message for a short application is not posted while there is no minimum;
 *   · the attachment and the reason are two cards, and only the one that changed is sent.
 */
export function postedNow(before: Sent, base: keyof typeof BASES): Sent {
  const { requiresDocument = false } = BASES[base] as Partial<LeaveTypeTabsData>;
  const attachment = requiresDocument ? 'required' : 'optional', reason = base === 'on' ? 'required' : 'optional';
  const now = before.flatMap((card) => {
    if (value(card, 'minDays')) {
      return [without(
        card,
        ...(value(card, 'minDaysPerApplication') === '' ? ['customMessageMinDays'] : []),
        ...(value(card, 'maxConsecutiveDays') === '' ? ['maxConsecutiveUnit'] : []),
        ...(value(card, 'maxDaysPerLeaveYear') === '' ? ['maxDaysPeriod'] : []),
      )];
    }
    if (!value(card, 'applicationFields')) return [card];
    return [
      ...(value(card, 'requiresDocumentValue') === attachment ? [] : [without(card, ...REASON)]),
      ...(value(card, 'leaveReasonSetting') === reason ? [] : [without(card, 'applicationFields', 'requiresDocumentValue')]),
    ];
  });
  return [...now.filter((card) => placeOf(card) < 0), ...now.filter((card) => placeOf(card) >= 0).sort((a, b) => placeOf(a) - placeOf(b))];
}

/** A post as a record: the fields by name. Where a card stands two fields the other way round, it says the same. */
export const asRecord = (sent: Sent) => sent.map(({ kind, entries }) => ({ kind, entries: [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) }));
