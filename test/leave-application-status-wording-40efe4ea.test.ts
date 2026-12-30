/** Board 40efe4ea — Leave > HR > Application Status without a database: what an address asks for, how it is written back, and
 *  the lines the list and the panel print, in the real English wording. Board 46df174c: four statuses, several choices of a
 *  filter, and the addresses from before. Fictional people. */
import { readFileSync } from 'node:fs';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { locales } from '../i18n/config';
import en from '../messages/en.json';
import {
  APPLICATION_STATUSES, APPLICATION_STATUS_MAX_CHOICES, applicationFiltersInUse, applicationStatusHref, approverFilterValue, approverText, durationText, leaveDatesText, levelLines, malaysiaDaysBetween,
  oldestFirst, parseApplicationStatusQuery, type StatusApprover, type StatusLevel, type StatusTextDeps,
} from '../lib/leave-application-status';
import { LEVEL_KINDS } from '../lib/leave-approval-kinds';
import { InquiryQueryError } from '../lib/leave-inquiry-query';
import { ORGANISATION_NAME_DEFAULTS, fillOrganisationCatalog } from '../lib/organisation-names';

const A = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', B = '1b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d', C = '2b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const PATH = '/leave/application-status';
/** As Next gives a page its address: a parameter written once is a text, written again a list. */
const read = (query: string) => {
  const asked = new URLSearchParams(query);
  return parseApplicationStatusQuery(Object.fromEntries([...new Set(asked.keys())].map((key) => { const all = asked.getAll(key); return [key, all.length === 1 ? all[0]! : all]; })));
};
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
  it('opens on Pending, with no filter, 25 to a page and no panel', () => {
    const query = read('');
    expect(query).toMatchObject({ status: 'pending', page: { limit: 25, last: false, exactCount: false }, requestId: undefined });
    expect(Object.values(query.filters).every((v) => v === undefined)).toBe(true);
    expect(applicationFiltersInUse(query.filters)).toEqual({ all: 0, more: 0 });
    expect(applicationStatusHref(query)).toBe(PATH);
  });

  it('reads every filter and writes back the same address', () => {
    const address = `q=farah&company=${A}&company=${B}&department=${B}&type=${A}&type=${C}&status=rejected&approver=${B}&appliedFrom=2026-12-01&appliedTo=2026-12-31&from=2027-01-01&to=2027-01-31&size=50&page=2&after=${A}&request=${B}`;
    const query = read(address);
    expect(query.filters).toEqual({ q: 'farah', companyIds: [A, B], departmentIds: [B], leaveTypeIds: [A, C], approver: { employmentId: B }, appliedFrom: '2026-12-01', appliedTo: '2026-12-31', from: '2027-01-01', to: '2027-01-31' });
    expect(applicationStatusHref(query)).toBe(`${PATH}?${address}`);
    expect(applicationStatusHref(query, { requestId: null })).not.toContain('request=');
    // Another box starts from the first page, keeps the filters and closes nothing but what is asked.
    const other = new URLSearchParams(applicationStatusHref(query, { status: 'cancelled', page: null, requestId: null }).split('?')[1]);
    expect([other.get('status'), other.get('after'), other.get('page'), other.getAll('company'), other.getAll('type'), other.get('q'), other.get('size')]).toEqual(['cancelled', null, null, [A, B], [A, C], 'farah', '50']);
    expect(applicationStatusHref(read('status=approved'), { status: 'pending' })).toBe(PATH);
  });

  it('several of one filter: doubles are one, whatever their case, and blanks are none', () => {
    expect(read(`company=${A}&company=${A.toUpperCase()}&company=&company=${B}`).filters.companyIds).toEqual([A, B]);
    for (const key of ['company', 'department', 'type']) expect(applicationFiltersInUse(read(`${key}=&${key}=`).filters).all, key).toBe(0);
    const many = Array.from({ length: APPLICATION_STATUS_MAX_CHOICES + 1 }, (_, i) => `0b1c2d3e-4f50-4a6b-8c7d-${String(i).padStart(12, '0')}`);
    for (const key of ['company', 'department', 'type']) {
      const address = (ids: string[]) => ids.map((id) => `${key}=${id}`).join('&');
      expect(applicationStatusHref(read(address(many.slice(1)))), key).toBe(`${PATH}?${address(many.slice(1))}`);
      expect(() => read(address(many)), key).toThrow(InquiryQueryError);
      // One that is no id among good ones: the whole address is refused, not read without it.
      expect(() => read(`${address(many.slice(0, 2))}&${key}=x`), key).toThrow(InquiryQueryError);
    }
  });

  it('an address from before the four statuses opens Pending, or the leave waiting to be cancelled', () => {
    for (const status of ['waiting', 'not_started', 'in_progress', 'all']) expect(applicationStatusHref(read(`status=${status}&company=${A}&q=farah`)), status).toBe(`${PATH}?q=farah&company=${A}`);
    expect(applicationStatusHref(read(`status=cancellation&department=${B}`))).toBe(`${PATH}?department=${B}&status=approved&cancelling=1`);
    // The others mean what they meant.
    for (const status of ['approved', 'rejected', 'cancelled']) expect(applicationStatusHref(read(`status=${status}`))).toBe(`${PATH}?status=${status}`);
    // A page of "All" was a place in another list; the other old lists keep their order, and so their place.
    expect(applicationStatusHref(read(`status=all&page=2&after=${A}&size=50`))).toBe(`${PATH}?size=50`);
    expect(applicationStatusHref(read(`status=waiting&page=2&after=${A}`))).toBe(`${PATH}?page=2&after=${A}`);
  });

  it('"Only leave waiting to be cancelled" means Approved, and another box opens without it', () => {
    for (const address of ['cancelling=1', 'status=approved&cancelling=1', 'status=pending&cancelling=1', 'status=rejected&cancelling=1']) {
      const query = read(address);
      expect([query.status, query.filters.cancelling, oldestFirst(query)], address).toEqual(['approved', true, true]);
      expect(applicationStatusHref(query), address).toBe(`${PATH}?status=approved&cancelling=1`);
    }
    const query = read(`cancelling=1&company=${A}&q=farah&appliedFrom=2026-12-01`);
    for (const [status, own] of [['pending', ''], ['rejected', '&status=rejected'], ['cancelled', '&status=cancelled']] as const)
      expect(applicationStatusHref(query, { status, page: null, requestId: null }), status).toBe(`${PATH}?q=farah&company=${A}${own}&appliedFrom=2026-12-01`);
    // Approved itself keeps it: the box is the list on the screen.
    expect(applicationStatusHref(query, { status: 'approved' })).toContain('cancelling=1');
  });

  it('counts what narrows the list, each filter once, and what of it stands under More Filters', () => {
    const uses = (query: string) => { const { all, more } = applicationFiltersInUse(read(query).filters); return [all, more]; };
    expect(uses('from=2026-12-01&to=2026-12-31')).toEqual([1, 0]);
    expect(uses(`to=2026-12-31&company=${A}&company=${B}&department=${A}&type=${C}&q=farah`)).toEqual([5, 0]);
    expect(uses('appliedTo=2026-12-31')).toEqual([1, 1]);
    expect(uses(`q=farah&appliedFrom=2026-12-01&appliedTo=2026-12-31&approver=role:hr_admin&cancelling=1`)).toEqual([4, 3]);
    // A status, a page and an open panel narrow nothing.
    expect(uses(`status=rejected&size=50&page=2&after=${A}&request=${B}`)).toEqual([0, 0]);
  });

  it('an approver is a person or a kind of approver', () => {
    for (const role of ['hr_admin', 'hr_manager', 'payroll', 'custom_role']) {
      expect(read(`approver=role:${role}`).filters.approver).toEqual({ role });
      expect(approverFilterValue({ role } as Parameters<typeof approverFilterValue>[0])).toBe(`role:${role}`);
    }
    expect(approverFilterValue(undefined)).toBe('');
  });

  it.each(['status=ALL', 'status=constructor', 'status=toString', 'cancelling=0', 'cancelling=true', 'company=1', 'department=x', 'type=%25', 'approver=role:direct_manager', 'approver=role:', 'approver=Farah', 'appliedFrom=01-12-2026',
    'appliedFrom=2026-02-30', 'from=2027-02-01&to=2027-01-01', 'request=latest', `q=${'x'.repeat(101)}`])('refuses %s, and never shows more than was asked for', (query) => {
    expect(() => read(query)).toThrow(InquiryQueryError);
  });
  it('refuses twice what can be given once', () => {
    for (const key of ['q', 'status', 'cancelling', 'approver', 'appliedFrom', 'to', 'request', 'after']) expect(() => parseApplicationStatusQuery({ [key]: [A, B] }), key).toThrow(InquiryQueryError);
  });

  it('never reads more than its longest page', () => {
    expect(read('size=all').page.limit).toBe(25);
    expect(read('size=100000').page.limit).toBeLessThanOrEqual(200);
  });

  it('four statuses, and only Pending is listed oldest first', () => {
    expect(APPLICATION_STATUSES).toEqual(['pending', 'approved', 'rejected', 'cancelled']);
    expect(APPLICATION_STATUSES.filter((status) => oldestFirst(read(`status=${status}`)))).toEqual(['pending']);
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
