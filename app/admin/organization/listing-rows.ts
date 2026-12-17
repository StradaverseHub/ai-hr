import type { CompanyRegistrationStatus } from '@/lib/company-registration-readiness';

/**
 * Organization → Companies: the LISTING's pure row model — search, Status filter, sort (defd4644), then the
 * Statutory filter, display groups and display order (board c8fceddc moved those here from page.tsx unchanged).
 *
 * No React, no database: so it is unit-testable directly, and so the Organisation report's route handler
 * (app/admin/organization/report) lists exactly the screen's rows without importing the table's components.
 * app/admin/organization/company-rows.tsx re-exports all of it, so existing imports are unchanged.
 */

/** The subset of a `listCompanies` row this listing reads. */
export type CompanyListInput = {
  id: string;
  name: string;
  /** The company's short code / abbreviation (company.company_label) — the reporter's "code" column. */
  companyLabel: string | null;
  registrationNo: string | null;
  archivedAt: Date | null;
};

export type CompanyRow = {
  id: string;
  code: string | null;
  name: string;
  registrationNo: string | null;
  parentId: string | null;
  parentName: string | null;
  archived: boolean;
  statutoryStatus?: CompanyRegistrationStatus;
  activeEmployees?: number;
  displayGroup?: string;
};

/** Sort keys are a CLOSED set — an unknown `?sort=` falls back to name rather than throwing or
 *  silently ordering by something nobody asked for (the /admin/notice-board convention). */
export const COMPANY_SORT_KEYS = ['code', 'name', 'regNo', 'parent', 'status'] as const;
export type CompanySortKey = (typeof COMPANY_SORT_KEYS)[number];

export const COMPANY_STATUS_FILTERS = ['active', 'archived'] as const;
export type CompanyStatusFilter = (typeof COMPANY_STATUS_FILTERS)[number];

export function parseCompanySort(raw: string | undefined | null): CompanySortKey {
  return COMPANY_SORT_KEYS.includes(raw as CompanySortKey) ? (raw as CompanySortKey) : 'name';
}

/** null = no status filter (show both active and archived). */
export function parseCompanyStatus(raw: string | undefined | null): CompanyStatusFilter | null {
  return COMPANY_STATUS_FILTERS.includes(raw as CompanyStatusFilter)
    ? (raw as CompanyStatusFilter)
    : null;
}

const byText = (a: string | null, b: string | null) => (a ?? '').localeCompare(b ?? '');

/**
 * Resolve the visible rows from the ALREADY-SCOPED company list. This never widens anything: it takes
 * whatever `listCompanies(..., { adminOnly: true })` returned and only ever narrows it. The scope
 * boundary is the query's `app.is_admin_for`, not this function.
 */
export function selectCompanyRows(
  companies: readonly CompanyListInput[],
  parentBy: ReadonlyMap<string, string | null>,
  opts: { q?: string; status?: string; sort?: string } = {},
): CompanyRow[] {
  const nameById = new Map(companies.map((c) => [c.id, c.name]));
  const needle = (opts.q ?? '').trim().toLowerCase();
  const wanted = parseCompanyStatus(opts.status);
  const sort = parseCompanySort(opts.sort);

  const rows: CompanyRow[] = companies.map((c) => {
    const parentId = parentBy.get(c.id) ?? null;
    return {
      id: c.id,
      code: c.companyLabel,
      name: c.name,
      registrationNo: c.registrationNo,
      parentId,
      // A parent outside the administrable set is not named — `parentBy` already re-roots those to
      // null, and this second lookup means a future caller passing a raw tree still cannot leak one.
      parentName: parentId ? (nameById.get(parentId) ?? null) : null,
      archived: c.archivedAt != null,
    };
  });

  const matched = rows
    .filter((r) =>
      needle
        ? (r.code ?? '').toLowerCase().includes(needle) ||
          r.name.toLowerCase().includes(needle) ||
          (r.registrationNo ?? '').toLowerCase().includes(needle)
        : true,
    )
    .filter((r) => (wanted === null ? true : (wanted === 'archived') === r.archived));

  // Name is the tiebreaker on every key, so two companies sharing a code / status / parent still come
  // out in a stable, readable order rather than in whatever order the query happened to return.
  return matched.sort((a, b) => {
    switch (sort) {
      case 'code':
        return byText(a.code, b.code) || byText(a.name, b.name);
      case 'regNo':
        return byText(a.registrationNo, b.registrationNo) || byText(a.name, b.name);
      case 'parent':
        return byText(a.parentName, b.parentName) || byText(a.name, b.name);
      case 'status':
        return Number(a.archived) - Number(b.archived) || byText(a.name, b.name);
      default:
        return byText(a.name, b.name);
    }
  });
}

/** A company's display-group caption as the listing prints it: "<Employment Field> · <code – label>". */
export function displayGroupText(
  group: { field: string; code: string | null; label: string | null },
  t: (key: string) => string,
): string {
  const field = t(`displayGrouping.fields.${group.field}`);
  const value = group.label && group.code && group.label !== group.code
    ? `${group.code} – ${group.label}`
    : group.label ?? t('displayGrouping.unavailable');
  return `${field} · ${value}`;
}

/** What the listing knows about a company's statutory registration (core/company-registration-readiness.ts). */
export type ListingRegistration = { status: CompanyRegistrationStatus; activeEmployees: number; counted: boolean };

export type OrganizationListingRow = CompanyRow & {
  displayGroup?: string;
  statutoryStatus: CompanyRegistrationStatus;
  activeEmployees: number;
  registrationCounted: boolean;
};

/**
 * Board c8fceddc — THE LISTING'S STATUTORY FILTER AND DISPLAY ORDER, MOVED HERE UNCHANGED from page.tsx so the
 * Organisation report reads exactly the rows the screen lists, in the screen's order, from the same code.
 *
 * Takes `selectCompanyRows`' output (search, Status filter and the chosen sort already applied) and:
 *  1. attaches each row's display group, statutory status and active headcount;
 *  2. applies the Statutory filter: a known value keeps only that status, and `missing` keeps only companies the
 *     readiness totals count (grouping nodes, archived and test entities are not "missing");
 *  3. orders by display group (companies without one last) when any company has one, then companies with active
 *     employees first. The sort is stable, so the chosen sort decides everything else.
 */
export function organizationListingRows(
  selected: readonly CompanyRow[],
  o: {
    registration: ReadonlyMap<string, ListingRegistration>;
    displayGroups: ReadonlyMap<string, string>;
    statutory?: string;
    hasGroups: boolean;
  },
): OrganizationListingRow[] {
  const wanted = ['complete', 'missing', 'not_required'].includes(o.statutory ?? '') ? o.statutory : undefined;
  const rows = selected
    .map((row) => ({
      ...row,
      displayGroup: o.displayGroups.get(row.id),
      statutoryStatus: (o.registration.get(row.id)?.status ?? 'missing') as CompanyRegistrationStatus,
      activeEmployees: o.registration.get(row.id)?.activeEmployees ?? 0,
      registrationCounted: o.registration.get(row.id)?.counted ?? false,
    }))
    .filter((row) => !wanted || (row.statutoryStatus === wanted && (wanted !== 'missing' || row.registrationCounted)));
  rows.sort((a, b) => {
    if (o.hasGroups) {
      const byGroup = Number(!a.displayGroup) - Number(!b.displayGroup) ||
        (a.displayGroup ?? '').localeCompare(b.displayGroup ?? '');
      if (byGroup) return byGroup;
    }
    return Number(b.activeEmployees > 0) - Number(a.activeEmployees > 0);
  });
  return rows;
}
