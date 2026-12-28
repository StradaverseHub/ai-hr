/**
 * c507f512, c7655244 — the address of the Leave Application History: what it asks for, and how to write it back. Since
 * c7655244 the list is a screen of its own, Leave › Approval Status (/leave/approval-status); until then it stood on
 * Leave Request (/leave).
 *
 * PURE and client-safe (no database, no clock, no translator).
 *
 * EVERY NAME STARTS WITH `h`. The retired administrators' register owned bare `from`, `to`, `type` and `status` on
 * this same address, and links carrying them are still saved in browsers. Reading them here would apply a filter
 * nobody asked for (5f2e20fb), so they stay inert.
 *
 * EVERY VALUE IS CHECKED BEFORE IT REACHES SQL. Dates go to `date` columns and ids to `uuid` columns, and PostgreSQL
 * answers a malformed literal, or a day that does not exist, with an error rather than with nothing. A bad value is
 * therefore no filter.
 */
import { isCalendarDate } from './calendar-date';
import { LEAVE_HISTORY_TABS, isLeaveHistoryTab } from './my-leave-history';

/** c7655244 — where the list lives. */
export const OWN_LEAVE_LIST_PATH = '/leave/approval-status';

/** The Status choices, in order: every application, then each status. */
export const LEAVE_LIST_STATUSES = ['all', ...LEAVE_HISTORY_TABS] as const;
export type LeaveListStatus = (typeof LEAVE_LIST_STATUSES)[number];

type Value = string | string[] | undefined;
export type OwnLeaveSearch = {
  hStatus?: Value;
  /** The status's older name, in links saved when the four statuses were tabs. */
  hTab?: Value;
  hType?: Value;
  hFrom?: Value;
  hTo?: Value;
  hSort?: Value;
  hAfter?: Value;
  hBefore?: Value;
  request?: Value;
};

export type OwnLeaveFilter = {
  status: LeaveListStatus;
  leaveTypeIds: string[];
  /** The leave touches the period between these two days, both included. */
  from?: string;
  to?: string;
  /** By submission date. */
  oldestFirst: boolean;
};

export type OwnLeaveView = OwnLeaveFilter & {
  after?: string;
  before?: string;
  /** The application whose details open with the page. */
  openId?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const list = (v: Value): string[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const day = (v: Value): string | undefined => { const [one] = list(v); return one && isCalendarDate(one) ? one : undefined; };
const id = (v: Value): string | undefined => { const [one] = list(v); return one && UUID.test(one) ? one.toLowerCase() : undefined; };

/**
 * c7655244 (decision D1) — the list opens on every status, latest first. From c507f512 until then it opened on Pending;
 * Pending is now one choice away, and an address that names it (`hStatus=pending`, or the older `hTab=pending`) still
 * opens on it.
 */
export function ownLeaveView(sp: OwnLeaveSearch): OwnLeaveView {
  const [status] = [...list(sp.hStatus), ...list(sp.hTab)];
  const after = id(sp.hAfter);
  return {
    status: status === 'all' || isLeaveHistoryTab(status) ? status : 'all',
    // An older link may name several types, one parameter each; the Leave Type box carries them on as one value.
    leaveTypeIds: [...new Set(list(sp.hType).flatMap((v) => v.split(',')).filter((v) => UUID.test(v)).map((v) => v.toLowerCase()))],
    from: day(sp.hFrom),
    to: day(sp.hTo),
    oldestFirst: list(sp.hSort)[0] === 'oldest',
    after,
    before: after ? undefined : id(sp.hBefore),
    openId: id(sp.request),
  };
}

/** From is after To: the screen says so and lists nothing, rather than guessing which was meant. */
export function ownLeaveDatesReversed(f: Pick<OwnLeaveFilter, 'from' | 'to'>): boolean {
  return f.from != null && f.to != null && f.from > f.to;
}

/** Dates or a leave type narrow the list, whatever the status. */
export function ownLeaveNarrowed(f: Pick<OwnLeaveFilter, 'from' | 'to' | 'leaveTypeIds'>): boolean {
  return f.from != null || f.to != null || f.leaveTypeIds.length > 0;
}

/** The address of a view, with changes. Only what differs from the opening view is written. */
export function ownLeaveParams(view: OwnLeaveFilter, page: { after?: string; before?: string } = {}): [string, string][] {
  const out: [string, string][] = [];
  if (view.from) out.push(['hFrom', view.from]);
  if (view.to) out.push(['hTo', view.to]);
  if (view.status !== 'all') out.push(['hStatus', view.status]);
  if (view.leaveTypeIds.length > 0) out.push(['hType', view.leaveTypeIds.join(',')]);
  if (view.oldestFirst) out.push(['hSort', 'oldest']);
  if (page.after) out.push(['hAfter', page.after]);
  else if (page.before) out.push(['hBefore', page.before]);
  return out;
}

/** The list's address with these parameters, in this order. */
export function ownLeaveListHref(params: Iterable<[string, string]> = []): string {
  const query = new URLSearchParams([...params]);
  return query.size ? `${OWN_LEAVE_LIST_PATH}?${query}` : OWN_LEAVE_LIST_PATH;
}

/** c7655244 — the parameters that ask for the list, by name. An address of Leave Request carrying any of them was written
 *  while the list stood there (c507f512), and is the list's now. */
export const OWN_LEAVE_LIST_PARAMS = ['request', 'hStatus', 'hTab', 'hType', 'hFrom', 'hTo', 'hSort', 'hAfter', 'hBefore'] as const;
export function asksForOwnLeaveList(sp: Record<string, Value>): boolean {
  return OWN_LEAVE_LIST_PARAMS.some((name) => list(sp[name]).length > 0);
}

/**
 * Where an address of the list's earlier homes lives now: the retired Leave Request Status page (/leave/history), and
 * Leave Request (/leave) while the list stood on it (c507f512 until c7655244). Its own parameters keep their meaning, the
 * message a save left on it (`error`, `toast`), the holiday warning and the chosen employment still show, and everything
 * else is dropped: a bare `from`, `to` or `status` meant nothing there either, and the leave year belongs to Leave Request.
 */
export function leaveHistoryRedirect(sp: Record<string, Value>): string {
  const out = new URLSearchParams(ownLeaveParams(ownLeaveView(sp), { after: id(sp.hAfter), before: id(sp.hBefore) }));
  for (const name of ['request', 'error', 'toast', 'warnHoliday', 'loaded', 'state', 'year', 'employmentId']) {
    const [value] = list(sp[name]);
    if (value) out.set(name, value);
  }
  return ownLeaveListHref(out);
}
