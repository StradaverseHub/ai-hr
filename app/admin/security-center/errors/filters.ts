/** Board a8305c22 — Search Error ID's address (filters, order) as the reader's filters. Pure: tested without a server. */
import {ERROR_KINDS, ERROR_STATUSES, type ErrorKind, type ErrorStatus} from '@/core/error-record';
import type {ErrorRecordFilters} from '@/core/error-record-read';
import {normalizeErrorSearch} from '@/lib/error-id';
import {instantFromKualaLumpurLocal} from '@/lib/hr-date';

export type ErrorSearchParams = {
  q?: string; from?: string; to?: string; module?: string; screen?: string; kind?: string; status?: string; company?: string;
  user?: string; employee?: string; order?: string;
  /** Paging (lib/pagination.ts). */
  page?: string; size?: string; after?: string; before?: string; last?: string; count?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 86_400_000;
const day = (value: string | undefined) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? instantFromKualaLumpurLocal(`${value}T00:00`) : null);
const short = (value: string | undefined, max: number) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
};

/**
 * The filters the address asks for. A typed search that is not an Error ID or reference is reported (`invalidSearch`)
 * instead of silently listing everything. Dates are Kuala Lumpur calendar days; "to" includes its whole day.
 */
export function errorFiltersFromParams(sp: ErrorSearchParams): {filters: ErrorRecordFilters; invalidSearch: boolean; active: Record<string, string | undefined>} {
  const typed = short(sp.q, 64);
  const search = typed ? normalizeErrorSearch(typed) ?? undefined : undefined;
  const from = day(sp.from), to = day(sp.to);
  const filters: ErrorRecordFilters = {
    search,
    from: from !== null ? new Date(from) : undefined,
    to: to !== null ? new Date(to + DAY_MS) : undefined,
    module: sp.module && /^[a-z][a-z0-9-]{0,39}$/.test(sp.module) ? sp.module : undefined,
    route: short(sp.screen, 200),
    kind: (ERROR_KINDS as readonly string[]).includes(sp.kind ?? '') ? sp.kind as ErrorKind : undefined,
    status: (ERROR_STATUSES as readonly string[]).includes(sp.status ?? '') ? sp.status as ErrorStatus : undefined,
    companyId: sp.company && UUID.test(sp.company) ? sp.company.toLowerCase() : undefined,
    user: short(sp.user, 100),
    employee: short(sp.employee, 100),
    order: sp.order === 'oldest' ? 'oldest' : 'newest',
  };
  const active = {
    q: typed, from: from !== null ? sp.from : undefined, to: to !== null ? sp.to : undefined, module: filters.module, screen: filters.route,
    kind: filters.kind, status: filters.status, company: filters.companyId, user: filters.user, employee: filters.employee,
    order: filters.order === 'oldest' ? 'oldest' : undefined,
  };
  return {filters, invalidSearch: Boolean(typed && !search), active};
}
