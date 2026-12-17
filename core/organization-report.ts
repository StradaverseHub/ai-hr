import 'server-only';
import { withTenant, type SessionContext } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { listAllCompanyBankProfiles } from './bank-profile';
import { listProfileOptions } from './profile-options';
import { listAllCompanyStatutoryAuthorities } from '../packs/payroll/service';
import { packFor } from '../localization/registry';
import type { ReportAuthority, ReportBankProfile, ReportFieldKey, ReportIdentity } from '../lib/organization-report';

/**
 * Board c8fceddc — the Organisation report's detail reads and its audit record.
 *
 * READS ARE SET-BASED, A FIXED NUMBER WHATEVER THE NUMBER OF COMPANIES (docs/SCALE-AND-RELEASE-RULES.md rule 2, ADR
 * 0181 rule 7). Each concern is ONE statement over every company the caller administers, through its existing owner:
 *  - bank accounts: core/bank-profile.ts `listAllCompanyBankProfiles` (row security: admin-for-company);
 *  - statutory payment rows: the payroll pack facade's `listAllCompanyStatutoryAuthorities` (same);
 *  - the Malaysian filing identity: the MY pack's `companyStatutory.list`, through the pack registry;
 *  - the State captions: `listProfileOptions(…, 'state')`, as the company's read-only view resolves them.
 * Each runs only when a ticked column needs it, and the result is narrowed in memory to `companyIds` — the companies
 * the listing's own scoped read returned and the filters kept — so a company outside that set never reaches a cell,
 * whatever row security would also allow. No reader is called once per company.
 */
export async function readOrganizationReportDetails(
  ctx: SessionContext,
  companyIds: readonly string[],
  need: { bankProfiles: boolean; authorities: boolean; identities: boolean; states: boolean },
): Promise<{
  bankProfiles: ReportBankProfile[];
  authorities: ReportAuthority[];
  identities: ReportIdentity[];
  stateLabels: Map<string, string> | null;
}> {
  if (companyIds.length === 0) return { bankProfiles: [], authorities: [], identities: [], stateLabels: null };
  const wanted = new Set(companyIds);
  const my = need.identities ? packFor('MY') : null;
  const [bankProfiles, authorities, identities, states] = await Promise.all([
    need.bankProfiles ? listAllCompanyBankProfiles(ctx) : [],
    need.authorities ? listAllCompanyStatutoryAuthorities(ctx) : [],
    my ? my.companyStatutory.list(ctx) : [],
    need.states ? listProfileOptions(ctx, 'state', { activeOnly: false }) : null,
  ]);
  return {
    bankProfiles: bankProfiles.filter((bp) => wanted.has(bp.companyId)),
    authorities: authorities.filter((a) => wanted.has(a.companyId))
      .map((a) => ({ companyId: a.companyId, authority: a.authority, accountNo: a.accountNo, bankProfileId: a.bankProfileId })),
    identities: identities.filter((i) => wanted.has(i.companyId)).map((i) => ({
      companyId: i.companyId, epfEmployerNo: i.epfEmployerNo, socsoEmployerCode: i.socsoEmployerCode,
      lhdnEmployerNo: i.lhdnEmployerNo, hrdfStatus: i.hrdfStatus,
    })),
    stateLabels: states ? new Map(states.map((o) => [o.value, o.label] as const)) : null,
  };
}

/** What the audit trail keeps about one download: who (the actor), when (the event time), which fields, how many. */
export type OrganizationReportExportRecord = {
  fields: readonly ReportFieldKey[];
  companyCount: number;
  rowCount: number;
  columnCount: number;
  /** The listing filters, as KEYS: the closed Status and Statutory values, and only whether a search was applied. */
  filters: { search: boolean; status: string | null; statutory: string | null; sort: string };
};

/**
 * Record one download in the audit trail as 'organization.report.exported'. The payload is field KEYS and COUNTS
 * only — never a company name, a number or the search text — because a bank account number in the append-only log
 * would outlive every correction of it (ADR-0030 Layer-0, as core/bank-profile.ts redacts its own events).
 */
export async function recordOrganizationReportExport(ctx: SessionContext, record: OrganizationReportExportRecord): Promise<void> {
  if (!ctx.userId) throw new Error('Sign in to continue.');
  await withTenant(ctx, (tx) => appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'organization-report',
    aggregateId: ctx.tenantId,
    eventType: 'organization.report.exported',
    actor: actorOf(ctx),
    payload: {
      version: 1,
      fields: [...record.fields],
      companyCount: record.companyCount,
      rowCount: record.rowCount,
      columnCount: record.columnCount,
      filters: record.filters,
    },
  }));
}
