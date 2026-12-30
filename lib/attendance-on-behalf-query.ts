/**
 * Board 1d8bcf8e — Attendance > Approve On Behalf: what the address asks for, and the address of every step on the page.
 *
 * A CLIENT-SAFE LEAF (no db, no core imports). The reader is core/attendance-on-behalf-pending.ts; the page is
 * app/attendance/on-behalf/approve. The address IS the view: the filters, the page of approvers, the one opened approver and
 * the request under review. A decision posts this address back, and the server rebuilds it through this same parser, so a
 * posted address can only ever open this page. A malformed filter is refused, never ignored: a filter that is dropped shows
 * more than was asked for. The cursors are row identifiers, so no name travels in a paging link.
 */
import { isCalendarDate } from './calendar-date';
import { parseKeysetPageQuery, type KeysetPageQuery } from './pagination';

export const ON_BEHALF_APPROVE_PATH = '/attendance/on-behalf/approve';
export const ON_BEHALF_REQUEST_TYPES = ['irregularity', 'self_overtime'] as const;
export type OnBehalfRequestType = (typeof ON_BEHALF_REQUEST_TYPES)[number];
/** "Waiting for": this many whole days or more. */
export const ON_BEHALF_WAITING_DAYS = [3, 7, 14, 30] as const;
/** Approvers on one page, and requests on one page of an opened approver. */
export const ON_BEHALF_APPROVERS_PER_PAGE = 20;
export const ON_BEHALF_REQUESTS_PER_PAGE = 25;

export type OnBehalfFilters = {
  /** Name or Employee ID of the approver / of the employee the request is about. */
  approver?: string;
  employee?: string;
  type?: OnBehalfRequestType;
  /** Submission date, Malaysian calendar, both ends included. */
  from?: string;
  to?: string;
  waiting?: number;
};
/** The row a page continues after, or steps back before; neither is the first page. */
export type OnBehalfPosition = Pick<KeysetPageQuery, 'after' | 'before'>;
export type OnBehalfQuery = {
  filters: OnBehalfFilters;
  /** Where the list of approvers stands, and where the opened approver's own list stands. */
  approvers: OnBehalfPosition;
  requests: OnBehalfPosition;
  /** The approver whose list is open. */
  open?: string;
  /** The request under review in that list. */
  review?: string;
};
export class OnBehalfQueryError extends Error {}

type Params = Record<string, string | string[] | undefined>;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function parseOnBehalfQuery(sp: Params): OnBehalfQuery {
  const one = (key: string) => {
    const value = sp[key];
    if (Array.isArray(value)) throw new OnBehalfQueryError(`Repeated ${key}`);
    return value?.trim() || undefined;
  };
  const search = (key: string) => {
    const value = one(key);
    if (value !== undefined && value.length > 100) throw new OnBehalfQueryError(`${key} is too long`);
    return value;
  };
  const id = (key: string) => {
    const value = one(key);
    if (value !== undefined && !UUID.test(value)) throw new OnBehalfQueryError(`Invalid ${key}`);
    return value?.toLowerCase();
  };
  const type = one('type');
  if (type !== undefined && !(ON_BEHALF_REQUEST_TYPES as readonly string[]).includes(type)) throw new OnBehalfQueryError('Invalid type');
  const from = one('from'), to = one('to');
  if ([from, to].some(v => v !== undefined && !isCalendarDate(v)) || (from && to && from > to)) throw new OnBehalfQueryError('Invalid date range');
  const waiting = one('waiting');
  if (waiting !== undefined && !ON_BEHALF_WAITING_DAYS.some(days => String(days) === waiting)) throw new OnBehalfQueryError('Invalid waiting time');
  const position = (afterKey: string, beforeKey: string): OnBehalfPosition => {
    const { after, before } = parseKeysetPageQuery({ after: one(afterKey), before: one(beforeKey) });
    return { after, before };
  };
  const open = id('open');
  return {
    filters: { approver: search('approver'), employee: search('employee'), type: type as OnBehalfRequestType | undefined, from, to, waiting: waiting === undefined ? undefined : Number(waiting) },
    approvers: position('after', 'before'),
    requests: open ? position('rowAfter', 'rowBefore') : {},
    open,
    review: open ? id('review') : undefined,
  };
}

export type OnBehalfHrefOver = {
  /** `null` starts from the first approver / the first request again. */
  approvers?: OnBehalfPosition | null;
  requests?: OnBehalfPosition | null;
  open?: string | null;
  review?: string | null;
};
/** This view's address with something changed. Opening another approver, or none, starts its list and closes the review. */
export function onBehalfHref(query: OnBehalfQuery, over: OnBehalfHrefOver = {}): string {
  const f = query.filters, moved = over.open !== undefined && over.open !== (query.open ?? null);
  const open = over.open === undefined ? query.open : over.open;
  const approvers = over.approvers === undefined ? query.approvers : over.approvers;
  const requests = over.requests !== undefined ? over.requests : moved ? null : query.requests;
  const review = over.review !== undefined ? over.review : moved || over.requests !== undefined || over.approvers !== undefined ? null : query.review;
  const out = new URLSearchParams();
  const set = (key: string, value: string | number | undefined | null) => { if (value) out.set(key, String(value)); };
  set('approver', f.approver);
  set('employee', f.employee);
  set('type', f.type);
  set('from', f.from);
  set('to', f.to);
  set('waiting', f.waiting);
  set('after', approvers?.after);
  set('before', approvers?.before);
  if (open) {
    set('open', open);
    set('rowAfter', requests?.after);
    set('rowBefore', requests?.before);
    set('review', review);
  }
  const qs = out.toString();
  return qs ? `${ON_BEHALF_APPROVE_PATH}?${qs}` : ON_BEHALF_APPROVE_PATH;
}

/** Where a decision returns to: the same filters, the same approver open, no request under review. `raw` is what the form
 *  posted; anything but this page's own address gives the page with the approver opened. */
export function onBehalfReturnHref(raw: unknown, approver: string): string {
  if (typeof raw === 'string' && raw.length <= 2048 && (raw === ON_BEHALF_APPROVE_PATH || raw.startsWith(`${ON_BEHALF_APPROVE_PATH}?`))) {
    const sp = new URLSearchParams(raw.slice(ON_BEHALF_APPROVE_PATH.length));
    const params: Params = {};
    for (const key of new Set(sp.keys())) { const all = sp.getAll(key); params[key] = all.length > 1 ? all : all[0]; }
    try { return onBehalfHref(parseOnBehalfQuery(params), { review: null }); }
    catch (error) { if (!(error instanceof OnBehalfQueryError)) throw error; }
  }
  return onBehalfHref({ filters: {}, approvers: {}, requests: {} }, { open: approver });
}
/** The address with a message for the page's toast. */
export const withOnBehalfFeedback = (href: string, key: 'toast' | 'error', message: string): string =>
  `${href}${href.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(message)}`;
