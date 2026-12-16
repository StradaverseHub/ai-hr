import 'server-only';
import type { SessionContext } from '@/db/client';
import { companyDisplayGroups } from '@/core/company-display-group';
import { companyRegistrationOverview } from '@/core/company-registration-readiness';
import { companyTree } from '@/core/read';
import { readOrganizationReportDetails } from '@/core/organization-report';
import { reportNeeds, type ReportCompany, type ReportFieldKey, type ReportSource, type ReportTranslate } from '@/lib/organization-report';
import { displayGroupText, organizationListingRows, selectCompanyRows } from '../listing-rows';
import { resolveGroupTree } from '../group-tree';

/** The Organization screen's applied filters, exactly as its GET form puts them in the address. */
export type OrganizationListingFilters = { q?: string; status?: string; statutory?: string; sort?: string };

/** Read one filter value: a single bounded string, or nothing. Anything else is ignored as the screen ignores it. */
export function listingFiltersFrom(params: URLSearchParams): OrganizationListingFilters {
  const one = (key: string) => {
    const v = params.get(key);
    return v == null ? undefined : v.slice(0, 200);
  };
  return { q: one('q'), status: one('status'), statutory: one('statutory'), sort: one('sort') };
}

/**
 * Board c8fceddc — the report's source: THE ORGANIZATION LISTING'S OWN ROWS, then the ticked detail.
 *
 * The listing half is the page's (app/admin/organization/page.tsx): the same three scoped reads
 * (`companyRegistrationOverview`, whose company list is `listCompanies(…, { adminOnly: true })` — the database's own
 * `app.is_admin_for`, the boundary the company Edit page refuses by — plus `companyTree` and `companyDisplayGroups`),
 * then the same `selectCompanyRows` and `organizationListingRows`. So the report holds every company the screen
 * would list across ALL its pages, in the screen's order, and nothing it would not.
 *
 * The detail half is core/organization-report.ts: one set-based statement per ticked concern, never one per company.
 */
export async function organizationReportSource(
  s: SessionContext,
  filters: OrganizationListingFilters,
  fields: readonly ReportFieldKey[],
  org: ReportTranslate,
): Promise<ReportSource> {
  const [statutory, tree, groups] = await Promise.all([
    companyRegistrationOverview(s),
    companyTree(s),
    companyDisplayGroups(s),
  ]);
  const companies = statutory.map((row) => row.company);
  const statBy = new Map(statutory.map((r) => [r.id, r]));
  const { parentBy } = resolveGroupTree(companies, tree);
  const groupByCompany = new Map(groups.map((group) => [group.companyId, displayGroupText(group, (key) => org(key))] as const));
  const rows = organizationListingRows(
    selectCompanyRows(companies, parentBy, { q: filters.q, status: filters.status, sort: filters.sort }),
    { registration: statBy, displayGroups: groupByCompany, statutory: filters.statutory, hasGroups: groups.length > 0 },
  );
  const byId = new Map(companies.map((c) => [c.id, c] as const));
  const reportCompanies: ReportCompany[] = rows.map((row) => {
    const c = byId.get(row.id)!;
    return {
      id: c.id, code: c.companyLabel, name: c.name, registrationNo: c.registrationNo,
      statutoryStatus: row.statutoryStatus, displayGroup: row.displayGroup ?? null, parentName: row.parentName,
      archived: row.archived, country: c.country, currency: c.currency, industry: c.industry,
      businessType: c.businessType, website: c.website, addressLine1: c.addressLine1, addressLine2: c.addressLine2,
      addressLine3: c.addressLine3, city: c.city, state: c.state, postcode: c.postcode,
      addressCountry: c.addressCountry, phone: c.phone, fax: c.fax, defaultPayrollCycle: c.defaultPayrollCycle,
    };
  });
  const need = reportNeeds(fields);
  const details = await readOrganizationReportDetails(s, reportCompanies.map((c) => c.id), need);
  return { companies: reportCompanies, ...details };
}
