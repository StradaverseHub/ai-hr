/**
 * Board 40efe4ea — Leave > HR > Application History: what the address asks for, and the lines the list and the panel print.
 *
 * A CLIENT-SAFE LEAF (no db, no core imports). The reader is core/leave-application-status.ts; the page is
 * app/leave/application-status. A malformed filter is refused, never ignored: a filter that is dropped shows more than was
 * asked for. The employee's own list is lib/own-leave-list.ts (Leave > Approval Status), a different screen.
 *
 * Board 46df174c — four statuses, each the status of the application itself, and filters that take several choices. How far an
 * approval has got is said on each row, not chosen; approved leave the employee asked to cancel is a filter within Approved.
 */
import { formatDmy, formatDmyTime } from './date-display';
import { todayInKualaLumpur } from './hr-date';
import { LEVEL_KINDS } from './leave-approval-kinds';
import { leaveStepLevels, openLeaveSteps } from './leave-open-steps';
import { InquiryQueryError, inquiryDate, type InquiryParams } from './leave-inquiry-query';
import { actingDeciderName, type LeaveTranslate } from './my-leave-history';
import { parseKeysetPageQuery, type KeysetHrefOver, type KeysetPageQuery } from './pagination';

export const APPLICATION_STATUS_PATH = '/leave/application-status';
/** The longest page this screen reads. "All rows" is not offered: HR narrows with the filters instead. */
export const APPLICATION_STATUS_MAX_PAGE = 200;
/** The line that says which rows are listed; the focus goes to it when the row it came from is decided and gone (46df174c). */
export const APPLICATION_STATUS_RANGE_ID = 'application-status-range';

/** The four boxes, in their order. The screen opens on `pending`: nobody has approved yet, or not everybody has. */
export const APPLICATION_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type ApplicationStatusChoice = (typeof APPLICATION_STATUSES)[number];
/** What an address written before 46df174c asked for, in today's words. */
const EARLIER_STATUS: Readonly<Record<string, ApplicationStatusChoice>> = {
  waiting: 'pending', not_started: 'pending', in_progress: 'pending', all: 'pending', cancellation: 'approved',
};
/** The most companies, departments or leave types one address names, of each. Their ids travel in the address, and twice in
 *  every request (its first line and its Referer) beside the sign-in cookies, inside the 16 KB a server accepts. */
export const APPLICATION_STATUS_MAX_CHOICES = 30;

/** The approvers a level can name without naming a person. */
export const APPROVER_ROLES = ['hr_admin', 'hr_manager', 'payroll', 'custom_role'] as const;
export type ApproverRole = (typeof APPROVER_ROLES)[number];
export type ApproverFilter = { employmentId: string } | { role: ApproverRole };

export type ApplicationStatusFilters = {
  q?: string;
  /** Any of these. Never an empty list: absent is "All". */
  companyIds?: string[];
  departmentIds?: string[];
  leaveTypeIds?: string[];
  /** Only approved leave the employee asked to cancel, not decided yet. Belongs to the status Approved. */
  cancelling?: true;
  approver?: ApproverFilter;
  appliedFrom?: string;
  appliedTo?: string;
  from?: string;
  to?: string;
};
export type ApplicationStatusQuery = {
  status: ApplicationStatusChoice;
  filters: ApplicationStatusFilters;
  page: KeysetPageQuery;
  /** The application whose panel is open. */
  requestId?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE_PREFIX = 'role:';

/** What waits for a decision is listed oldest application first; the others, newest first. */
export const oldestFirst = ({ status, filters }: Pick<ApplicationStatusQuery, 'status' | 'filters'>): boolean => status === 'pending' || filters.cancelling === true;

/** 0c66303a — the reference the search asks for: the start of the request's id, of which the screens print the first eight characters, with
 *  or without the # they print it with. As the first and the last id that begin with it, which an index can find. Null when no id does. */
export function referenceOf(q: string): { from: string; to: string } | null {
  const start = /^#?([0-9a-f-]{4,36})$/i.exec(q)?.[1]?.toLowerCase();
  if (start === undefined) return null;
  const [from, to] = ['0', 'f'].map((rest) => start + '00000000-0000-0000-0000-000000000000'.replaceAll('0', rest).slice(start.length));
  return UUID.test(from!) ? { from: from!, to: to! } : null;
}

/** The filters in use, each counted once: all of them, and those that stand under More Filters. */
export function applicationFiltersInUse(f: ApplicationStatusFilters): { all: number; more: number } {
  const used = (...values: unknown[]) => values.filter((value) => value !== undefined).length;
  const more = used(f.appliedFrom ?? f.appliedTo, f.approver, f.cancelling);
  return { all: used(f.from ?? f.to, f.companyIds, f.departmentIds, f.leaveTypeIds, f.q) + more, more };
}

/** Reads `?approver=`: an employment, or `role:hr_admin` and its like. */
export function approverFilter(value: string | undefined): ApproverFilter | undefined {
  if (value === undefined) return undefined;
  if (UUID.test(value)) return { employmentId: value.toLowerCase() };
  const role = value.startsWith(ROLE_PREFIX) ? value.slice(ROLE_PREFIX.length) : '';
  if ((APPROVER_ROLES as readonly string[]).includes(role)) return { role: role as ApproverRole };
  throw new InquiryQueryError('Invalid approver');
}
export const approverFilterValue = (approver: ApproverFilter | undefined): string =>
  approver === undefined ? '' : 'role' in approver ? ROLE_PREFIX + approver.role : approver.employmentId;

export function parseApplicationStatusQuery(sp: InquiryParams): ApplicationStatusQuery {
  const one = (key: string) => {
    const value = sp[key];
    if (Array.isArray(value)) throw new InquiryQueryError(`Repeated ${key}`);
    return value?.trim() || undefined;
  };
  const id = (key: string) => {
    const value = one(key);
    if (value !== undefined && !UUID.test(value)) throw new InquiryQueryError(`Invalid ${key}`);
    return value?.toLowerCase();
  };
  const ids = (key: string) => {
    const raw = sp[key];
    const values = (Array.isArray(raw) ? raw : [raw]).flatMap((value) => value?.trim() || []);
    if (values.some((value) => !UUID.test(value))) throw new InquiryQueryError(`Invalid ${key}`);
    const unique = [...new Set(values.map((value) => value.toLowerCase()))];
    if (unique.length > APPLICATION_STATUS_MAX_CHOICES) throw new InquiryQueryError(`Too many ${key}`);
    return unique.length > 0 ? unique : undefined;
  };
  const range = (fromKey: string, toKey: string) => {
    const from = one(fromKey), to = one(toKey);
    if ([from, to].some((v) => v !== undefined && !inquiryDate(v)) || (from && to && from > to)) throw new InquiryQueryError('Invalid date range');
    return [from, to] as const;
  };
  const asked = one('status') ?? 'pending', tick = one('cancelling');
  if (!(APPLICATION_STATUSES as readonly string[]).includes(asked) && !Object.hasOwn(EARLIER_STATUS, asked)) throw new InquiryQueryError('Invalid status');
  if (tick !== undefined && tick !== '1') throw new InquiryQueryError('Invalid cancelling');
  const cancelling = tick === '1' || asked === 'cancellation' ? true : undefined;
  const status = cancelling ? 'approved' : EARLIER_STATUS[asked] ?? asked;
  const q = one('q');
  if (q && q.length > 100) throw new InquiryQueryError('Search is too long');
  const [appliedFrom, appliedTo] = range('appliedFrom', 'appliedTo');
  const [from, to] = range('from', 'to');
  const size = one('size');
  // "All" was listed newest first and Pending is listed oldest first, so a place in that list is no place in this one.
  const place = asked === 'all' ? {} : { page: one('page'), after: one('after'), before: one('before'), last: one('last') };
  return {
    status: status as ApplicationStatusChoice,
    filters: { q, companyIds: ids('company'), departmentIds: ids('department'), leaveTypeIds: ids('type'), cancelling, approver: approverFilter(one('approver')), appliedFrom, appliedTo, from, to },
    page: parseKeysetPageQuery({ ...place, size: size === 'all' ? undefined : size, count: one('count') }),
    requestId: id('request'),
  };
}

type AddressOver = { status?: ApplicationStatusChoice; page?: Partial<KeysetHrefOver> | null; requestId?: string | null };
/** This view's address with something changed. `page: null` starts from the first row again; `requestId: null` closes the panel.
 *  "Only leave waiting to be cancelled" is a choice within Approved: the address of another status leaves it out, so that no
 *  status opens on a list it empties. */
export function applicationStatusHref(query: ApplicationStatusQuery, over: AddressOver = {}): string {
  const { filters: f, page: p } = query;
  const status = over.status ?? query.status;
  const at = over.page === null ? {} : over.page ?? { page: p.page, after: p.after, before: p.before, last: p.last, count: p.exactCount ? ('exact' as const) : undefined };
  const size = at.size ?? p.size;
  const requestId = over.requestId === undefined ? query.requestId : over.requestId;
  const out = new URLSearchParams();
  const set = (key: string, value: string | undefined | null) => { if (value) out.set(key, value); };
  const each = (key: string, values: readonly string[] | undefined) => { for (const value of values ?? []) out.append(key, value); };
  set('q', f.q);
  each('company', f.companyIds);
  each('department', f.departmentIds);
  each('type', f.leaveTypeIds);
  set('status', status === 'pending' ? undefined : status);
  set('cancelling', status === 'approved' && f.cancelling ? '1' : undefined);
  set('approver', approverFilterValue(f.approver));
  set('appliedFrom', f.appliedFrom);
  set('appliedTo', f.appliedTo);
  set('from', f.from);
  set('to', f.to);
  set('size', size === 25 ? undefined : String(size));
  set('page', at.page ? String(at.page) : undefined);
  set('after', at.after);
  set('before', at.before);
  set('last', at.last ? '1' : undefined);
  set('count', at.count);
  set('request', requestId);
  const qs = out.toString();
  return qs ? `${APPLICATION_STATUS_PATH}?${qs}` : APPLICATION_STATUS_PATH;
}

/** 0c66303a — the file of leave records: the filters in use, for the status shown or (`every`) for all four. */
export const APPLICATION_RECORDS_PATH = `${APPLICATION_STATUS_PATH}/export`;
export function applicationRecordsHref(query: ApplicationStatusQuery, { every, format }: { every: boolean; format: 'csv' | 'xlsx' }): string {
  const out = new URLSearchParams(applicationStatusHref({ ...query, page: { ...query.page, size: 25 } }, { page: null, requestId: null }).split('?')[1]);
  if (every) out.set('statuses', 'all');
  out.set('format', format);
  return `${APPLICATION_RECORDS_PATH}?${out.toString()}`;
}
export function parseApplicationRecordsQuery(sp: InquiryParams): { query: ApplicationStatusQuery; every: boolean; format: 'csv' | 'xlsx' } {
  const { statuses, format = 'csv', ...view } = sp;
  if (statuses !== undefined && statuses !== 'all') throw new InquiryQueryError('Invalid statuses');
  if (format !== 'csv' && format !== 'xlsx') throw new InquiryQueryError('Invalid format');
  return { query: parseApplicationStatusQuery(view), every: statuses === 'all', format };
}

// ── What the list and the panel print ────────────────────────────────────────────────────────────────────────────────

/** Somebody a step waits for. `name` is null for a role, and for a superior or unit head who is not set. */
export type StatusApprover = { kind: string; name: string | null; code: string | null };
/** One step of an approval. A level that asks everybody at once (bf9cab9e) has one for each of them. */
export type StatusLevel = {
  kind: string;
  status: string;
  /** The level the step belongs to, and whether it asks everybody at once; absent on an application from before that. */
  levelIndex?: number | null;
  openTogether?: boolean | null;
  /** Who a step still to be decided waits for. */
  approvers: StatusApprover[];
  decidedByName: string | null;
  decidedAt: Date | null;
  actingMode: string | null;
  onBehalfOfName: string | null;
};
export type StatusTextDeps = {
  /** The `leaveApplicationStatus` namespace. */
  t: LeaveTranslate;
  /** The `leave` namespace, for the acting wording the employee's history uses. */
  tLeave: LeaveTranslate;
  /** Several names as one phrase when any of them is enough ("Farah or Jason"), and when every one must approve
   *  ("Farah and Jason"). */
  either: (names: string[]) => string;
  every: (names: string[]) => string;
};

/** 46df174c — what became of one ticked application: decided, waiting for the next approver (in words), or not decided and why. */
export type ApplicationDecisionLine = { id: string } & (
  | { status: 'approved' | 'rejected' }
  | { status: 'pending'; next: string }
  | { status: 'failed'; reason: string });
/** A line for every ticked application, or why the whole list was refused before anything was decided. */
export type ApplicationSelectionAnswer = { lines: ApplicationDecisionLine[] } | { refused: string };

const isRole = (kind: string): kind is ApproverRole => (APPROVER_ROLES as readonly string[]).includes(kind);
/** The approver type in words, as the approval template names it (leaveApproval.*). A type this build does not know is an approver
 *  all the same, never a raw code. */
export const approverKindText = (t: LeaveTranslate, kind: string): string =>
  t(`kind.${(LEVEL_KINDS as readonly string[]).includes(kind) ? kind : 'other'}`);

/**
 * Who a level waits for, as two lines: the name(s), then the kind of approver. A role reads "HR" and "Any HR administrator".
 * A level whose superior or unit head is not set still says which approver it is, and that nobody is assigned: never a blank.
 * `everyone`: all of them have to approve, so an approver nobody is assigned to is named beside the others as well.
 */
export function approverText(approvers: readonly StatusApprover[], { t, either, every }: StatusTextDeps, everyone = false): { who: string; note: string | null } {
  const join = everyone ? every : either;
  const people = approvers.filter((a) => a.name !== null);
  const roles = approvers.filter((a) => a.name === null && isRole(a.kind));
  const unique = (values: string[]) => [...new Set(values)];
  if (people.length === 0 && roles.length === 0) {
    const missing = unique(approvers.map((a) => approverKindText(t, a.kind)));
    return missing.length ? { who: join(missing), note: t('noOneAssigned') } : { who: t('kind.other'), note: t('noOneAssigned') };
  }
  const names = people.map((a) => a.name!), others = everyone ? approvers.filter((a) => a.name === null) : roles;
  const who = join([...(everyone ? unique(names) : names), ...unique(others.map((a) => approverKindText(t, a.kind)))]);
  if (people.length === 0) return { who, note: roles.every((a) => a.kind === 'payroll') ? null : t('anyHr') };
  return { who, note: unique(people.map((a) => approverKindText(t, a.kind))).join(', ') };
}

export type ProgressLine = { state: 'done' | 'current' | 'upcoming' | 'rejected'; level: number | null; label: string; detail: string | null };

/** Whole Malaysian calendar days from an instant to another. */
export function malaysiaDaysBetween(from: Date, to: Date): number {
  const day = (d: Date) => Date.parse(`${todayInKualaLumpur(d)}T00:00:00Z`);
  return Math.max(0, Math.round((day(to) - day(from)) / 86_400_000));
}

/** The steps of one approval, in order. `since` is when the first level started to wait. A level that asks everybody at once
 *  has a line for each of them, all with its number; each waits from when the level opened, whatever the others decide. */
export function levelLines(levels: readonly StatusLevel[], since: Date | null, waiting: boolean, now: Date, deps: StatusTextDeps): ProgressLine[] {
  const { t, tLeave } = deps;
  const steps = levels.map((l, stepIndex) => ({ ...l, stepIndex }));
  const open = waiting ? openLeaveSteps(steps) : [];
  let decidedBefore = since;
  return leaveStepLevels(steps).flatMap((level, i) => {
   const waitingSince = decidedBefore;
   for (const { decidedAt } of level) if (decidedAt && (!decidedBefore || decidedAt > decidedBefore)) decidedBefore = decidedAt;
   return level.map((l) => {
    const kind = approverKindText(t, l.kind);
    if (l.status === 'approved' || l.status === 'rejected') {
      const who = l.decidedByName ? actingDeciderName(tLeave, l.decidedByName, l.actingMode, l.onBehalfOfName) : null;
      return {
        state: l.status === 'approved' ? 'done' as const : 'rejected' as const,
        level: i + 1,
        label: who ? t('levelLabel', { kind, who }) : kind,
        detail: l.decidedAt ? t(l.status === 'approved' ? 'approvedAt' : 'rejectedAt', { time: formatDmyTime(l.decidedAt) }) : t(l.status === 'approved' ? 'approvedNoTime' : 'rejectedNoTime'),
      };
    }
    const { who, note } = approverText(l.approvers, deps);
    // "Direct Superior: Daniel", "HR: Any HR administrator", "Direct Superior: No one assigned".
    // A level that no longer waits (the application was withdrawn first) names its approver type alone.
    const named = l.approvers.some((a) => a.name !== null);
    const label = l.approvers.length === 0 ? kind
      : named ? t('levelLabel', { kind: note ?? kind, who }) : note ? t('levelLabel', { kind: who, who: note }) : who;
    if (!open.includes(l)) return { state: 'upcoming' as const, level: i + 1, label, detail: waiting ? t('notReached') : null };
    return { state: 'current' as const, level: i + 1, label, detail: waitingSince ? t('waitingFor', { days: malaysiaDaysBetween(waitingSince, now) }) : t('waitingNow') };
   });
  });
}

/** "28-Jan-2027 to 29-Jan-2027", or the one date. */
export const leaveDatesText = (t: LeaveTranslate, start: string, end: string): string =>
  start === end ? formatDmy(start) : t('dateRange', { from: formatDmy(start), to: formatDmy(end) });

/** "2 days", "Half day (PM)", "4 hours". */
export function durationText(t: LeaveTranslate, r: { days: number; durationType: string; hours: number | null }): string {
  if (r.durationType === 'half_day_am') return t('halfDayAm');
  if (r.durationType === 'half_day_pm') return t('halfDayPm');
  if (r.durationType === 'hourly' && r.hours !== null) return t('hours', { hours: r.hours });
  return t('days', { days: r.days });
}
