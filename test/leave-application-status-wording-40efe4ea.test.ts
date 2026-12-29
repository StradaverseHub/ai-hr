/** Board 40efe4ea — Leave > HR > Application Status without a database: what an address asks for, how it is written back, and
 *  the lines the list and the panel print, in the real English wording. Fictional people. */
import { readFileSync } from 'node:fs';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { locales } from '../i18n/config';
import en from '../messages/en.json';
import {
  APPLICATION_STATUSES, APPLICATION_STATUS_CARDS, applicationStatusHref, approverFilterValue, approverText, durationText, isWaitingChoice, leaveDatesText, levelLines, malaysiaDaysBetween,
  parseApplicationStatusQuery, type StatusApprover, type StatusLevel, type StatusTextDeps,
} from '../lib/leave-application-status';
import { LEVEL_KINDS } from '../lib/leave-approval-kinds';
import { InquiryQueryError } from '../lib/leave-inquiry-query';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const A = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', B = '1b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const PATH = '/leave/application-status';
const read = (query: string) => parseApplicationStatusQuery(Object.fromEntries(new URLSearchParams(query)));
const messages = fillOrganisationCatalog(en, ORGANISATION_NAME_DEFAULTS.en) as unknown as typeof en;
/** The wording of one part of the catalogue, typed as plain text so the compiler does not build every key. */
const wording = (part: object) => createTranslator({ locale: 'en', messages: { screen: part as Record<string, string> }, namespace: 'screen' }) as unknown as StatusTextDeps['t'];
const say = wording(messages.leaveApplicationStatus);
const deps: StatusTextDeps = {
  t: say, tLeave: wording(messages.leave),
  either: (names) => new Intl.ListFormat('en', { type: 'disjunction' }).format(names),
  every: (names) => new Intl.ListFormat('en', { type: 'conjunction' }).format(names),
};

describe('what an address asks for', () => {
  it('opens on what waits for approval, with no filter, 25 to a page and no panel', () => {
    const query = read('');
    expect(query).toMatchObject({ status: 'waiting', page: { limit: 25, last: false, exactCount: false }, requestId: undefined });
    expect(Object.values(query.filters).every((v) => v === undefined)).toBe(true);
    expect(applicationStatusHref(query)).toBe(PATH);
  });

  it('reads every filter and writes back the same address', () => {
    const address = `q=farah&company=${A}&department=${B}&type=${A}&status=in_progress&approver=${B}&appliedFrom=2026-12-01&appliedTo=2026-12-31&from=2027-01-01&to=2027-01-31&size=50&page=2&after=${A}&request=${B}`;
    const query = read(address);
    expect(query.filters).toEqual({ q: 'farah', companyId: A, departmentId: B, leaveTypeId: A, approver: { employmentId: B }, appliedFrom: '2026-12-01', appliedTo: '2026-12-31', from: '2027-01-01', to: '2027-01-31' });
    expect(applicationStatusHref(query)).toBe(`${PATH}?${address}`);
    expect(applicationStatusHref(query, { requestId: null })).not.toContain('request=');
    // Another total starts from the first page, keeps the filters and closes nothing but what is asked.
    const other = new URLSearchParams(applicationStatusHref(query, { status: 'not_started', page: null, requestId: null }).split('?')[1]);
    expect([other.get('status'), other.get('after'), other.get('page'), other.get('q'), other.get('size')]).toEqual(['not_started', null, null, 'farah', '50']);
    expect(applicationStatusHref(read('status=approved'), { status: 'waiting' })).toBe(PATH);
  });

  it('an approver is a person or a kind of approver', () => {
    for (const role of ['hr_admin', 'hr_manager', 'payroll', 'custom_role']) {
      expect(read(`approver=role:${role}`).filters.approver).toEqual({ role });
      expect(approverFilterValue({ role } as Parameters<typeof approverFilterValue>[0])).toBe(`role:${role}`);
    }
    expect(approverFilterValue(undefined)).toBe('');
  });

  it.each(['status=pending', 'status=ALL', 'status=constructor', 'company=1', 'department=x', 'type=%25', 'approver=role:direct_manager', 'approver=role:', 'approver=Farah', 'appliedFrom=01-12-2026',
    'appliedFrom=2026-02-30', 'from=2027-02-01&to=2027-01-01', 'request=latest', `q=${'x'.repeat(101)}`])('refuses %s, and never shows more than was asked for', (query) => {
    expect(() => read(query)).toThrow(InquiryQueryError);
  });
  it('refuses a filter given twice', () => {
    for (const key of ['q', 'status', 'company', 'approver', 'request', 'after']) expect(() => parseApplicationStatusQuery({ [key]: [A, B] }), key).toThrow(InquiryQueryError);
  });

  it('never reads more than its longest page', () => {
    expect(read('size=all').page.limit).toBe(25);
    expect(read('size=100000').page.limit).toBeLessThanOrEqual(200);
  });

  it('the four totals are the first four choices, and only they wait', () => {
    expect(APPLICATION_STATUSES.slice(0, 4)).toEqual([...APPLICATION_STATUS_CARDS]);
    expect(APPLICATION_STATUSES.filter(isWaitingChoice)).toEqual(['waiting', 'not_started', 'in_progress', 'cancellation']);
  });
});

const person = (name: string, kind = 'specific_employee'): StatusApprover => ({ kind, name, code: 'FIC-1' });
const role = (kind: string): StatusApprover => ({ kind, name: null, code: null });

describe('who it waits for', () => {
  it.each<[string, StatusApprover[], string, string | null]>([
    ['the direct superior', [person('Daniel Contoh', 'direct_manager')], 'Daniel Contoh', 'Direct Superior'],
    ['any one of two', [person('Farah Contoh'), person('Jason Contoh')], 'Farah Contoh or Jason Contoh', 'Selected Employees'],
    ['any one of three', [person('Farah'), person('Jason'), person('Devi')], 'Farah, Jason, or Devi', 'Selected Employees'],
    ['HR', [role('hr_admin')], 'HR', 'Any HR administrator'],
    ['HR Manager, whose level HR administrators clear', [role('hr_manager')], 'HR Manager', 'Any HR administrator'],
    ['Payroll', [role('payroll')], 'Payroll', null],
    ['a person or HR', [person('Marcus Contoh', 'direct_manager'), role('hr_admin')], 'Marcus Contoh or HR', 'Direct Superior'],
    ['a superior who is not set', [role('direct_manager')], 'Direct Superior', 'No one is assigned'],
    ['a level this screen does not know', [role('somebody_new')], 'Approver', 'No one is assigned'],
    ['a level that names nobody at all', [], 'Approver', 'No one is assigned'],
  ])('%s', (_name, approvers, who, note) => {
    expect(approverText(approvers, deps)).toEqual({ who, note });
  });
});

describe('the kinds of approver', () => {
  /** The words of the approval template for the people above the employee, first to fifth. */
  const TEMPLATE = { direct_manager: 'directSuperior', manager_manager: 'managerManager', third_level_manager: 'thirdLevelManager', fourth_level_manager: 'fourthLevelManager', fifth_level_manager: 'fifthLevelManager' } as const;
  it.each([...locales])('%s: each superior reads here as in the approval template, and no two alike', (locale) => {
    // Read as text: the six catalogues as types take the compiler minutes to compare.
    const catalogue = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as { leaveApplicationStatus: { kind: Record<string, string> }; leaveApproval: Record<string, string> };
    const here = catalogue.leaveApplicationStatus.kind, there = catalogue.leaveApproval;
    for (const [kind, key] of Object.entries(TEMPLATE)) { expect(here[kind], kind).toBeTruthy(); expect(here[kind], kind).toBe(there[key]); }
    for (const kind of LEVEL_KINDS) expect(here[kind], kind).toBeTruthy();
    expect(new Set(LEVEL_KINDS.map((kind) => here[kind])).size).toBe(LEVEL_KINDS.length);
  });
  it('names the superior asked, by level', () => {
    expect((['direct_manager', 'manager_manager', 'third_level_manager', 'fourth_level_manager', 'fifth_level_manager'] as const).map((kind) => approverText([person('Dewi Contoh', kind)], deps).note))
      .toEqual(['Direct Superior', 'Second-Level Direct Superior', 'Third-Level Direct Superior', 'Fourth-Level Direct Superior', 'Fifth-Level Direct Superior']);
    expect(approverText([role('fifth_level_manager')], deps)).toEqual({ who: 'Fifth-Level Direct Superior', note: 'No one is assigned' });
  });
});

describe('the approval in lines', () => {
  const level = (over: Partial<StatusLevel>): StatusLevel => ({ kind: 'direct_manager', status: 'pending', approvers: [], decidedByName: null, decidedAt: null, actingMode: null, onBehalfOfName: null, ...over });
  const submitted = new Date('2026-12-20T01:00:00Z'), decided = new Date('2026-12-22T00:05:00Z'), now = new Date('2026-12-28T04:00:00Z');

  it('two levels, the first approved: when, who it waits for, and for how many days since', () => {
    const lines = levelLines([level({ status: 'approved', decidedByName: 'Daniel Contoh', decidedAt: decided }), level({ kind: 'hr_admin', approvers: [role('hr_admin')] })], submitted, true, now, deps);
    expect(lines).toEqual([
      { state: 'done', level: 1, label: 'Direct Superior: Daniel Contoh', detail: 'Approved, 22-Dec-2026 08:05' },
      { state: 'current', level: 2, label: 'HR: Any HR administrator', detail: 'Waiting for approval, 6 days' },
    ]);
  });
  it('nothing approved yet: the days since it was sent, and the next level is not reached', () => {
    const lines = levelLines([level({ approvers: [person('Daniel Contoh', 'direct_manager')] }), level({ kind: 'hr_admin', approvers: [role('hr_admin')] })], submitted, true, now, deps);
    expect(lines.map((l) => [l.state, l.label, l.detail])).toEqual([['current', 'Direct Superior: Daniel Contoh', 'Waiting for approval, 8 days'], ['upcoming', 'HR: Any HR administrator', 'Not reached yet']]);
  });
  it('a level nobody is set for says so, and a rejected one says when', () => {
    expect(levelLines([level({ approvers: [role('direct_manager')] })], now, true, now, deps)).toEqual([{ state: 'current', level: 1, label: 'Direct Superior: No one is assigned', detail: 'Waiting for approval, since today' }]);
    expect(levelLines([level({ status: 'rejected', decidedByName: 'Daniel Contoh', decidedAt: decided }), level({ kind: 'hr_admin' })], submitted, false, now, deps).map((l) => [l.state, l.label, l.detail]))
      .toEqual([['rejected', 'Direct Superior: Daniel Contoh', 'Rejected, 22-Dec-2026 08:05'], ['upcoming', 'HR', null]]);
  });
  it('counts Malaysian calendar days, not 24-hour ones', () => {
    // 23:30 and, an hour later, 00:30 the next day in Malaysia.
    expect(malaysiaDaysBetween(new Date('2026-12-27T15:30:00Z'), new Date('2026-12-27T16:30:00Z'))).toBe(1);
    expect(malaysiaDaysBetween(new Date('2026-12-26T16:30:00Z'), new Date('2026-12-27T15:30:00Z'))).toBe(0);
  });
});

it('dates and durations as the other leave screens write them', () => {
  expect(leaveDatesText(say, '2027-01-28', '2027-01-29')).toBe('28-Jan-2027 to 29-Jan-2027');
  expect(leaveDatesText(say, '2027-01-28', '2027-01-28')).toBe('28-Jan-2027');
  const of = (days: number, durationType = 'full_day', hours: number | null = null) => durationText(say, { days, durationType, hours });
  expect([of(1), of(2), of(1.5), of(0.5, 'half_day_am'), of(0.5, 'half_day_pm'), of(0.5, 'hourly', 4), of(0.13, 'hourly', 1)])
    .toEqual(['1 day', '2 days', '1.5 days', 'Half day (AM)', 'Half day (PM)', '4 hours', '1 hour']);
});
