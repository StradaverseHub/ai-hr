import type {SQL} from 'drizzle-orm';
import type {SessionContext} from '@/db/client';
import {listCompanies, listDepartments, readPersonnelOverviewTx} from '@/core/read';
import {personnelPrivateCriteriaFrom, personnelPrivateCriteriaSql} from '@/core/personnel-private-search';
import {employeeListColumnsFrom, LIST_PREFERENCES_SQL} from '@/core/employee-list-prefs';
import {administratorPhotoRowsSql, employmentPhotoIdsTx} from '@/core/person-photo';
import {listConfigs} from '@/core/employee-id-config';
import {settingEnabledOrDefault} from '@/core/entitlements';
import {listHiringTemplateChoices} from '@/core/hiring-templates';
import {workEmailCompaniesSql, workEmailCompanyIds, type WorkEmailCompanies} from '@/core/work-email-generator';
import {isAdmin as isAdministrator} from '@/lib/authz-model';
import {rehiredAsForEmploymentsTx} from '@/core/rehire';
import type {WorkforcePageRead} from '@/lib/workforce-authz';
import {sql} from 'drizzle-orm';
import type {PageQuery} from '@/lib/pagination';
import {readPersonnelDraftList} from './draft-list-read';
import {draftListScope, headcountFilters, type PersonnelListQuery} from './list-query';

/** The reader's saved Personnel columns and, for an administrator, the companies the work email is filled in for (board
 * 59c30760), selected in the gate's bounds statement (see below). */
export const personnelPageExtra = (session: SessionContext): SQL => sql`jsonb_build_object('columns', ${session.userId ? LIST_PREFERENCES_SQL : sql`null::jsonb`},
  'workEmail', ${isAdministrator(session) ? workEmailCompaniesSql : sql`null::jsonb`})`;
type PersonnelPageExtra = {columns: unknown; workEmail: WorkEmailCompanies | null} | null;

/** Everything the Personnel screen reads, inside the ONE read-only snapshot its Workforce gate opens.
 *
 * It used to open nine or ten separate transactions per render (Workforce scope, maintenance scope, the
 * overview, companies, departments, drafts, saved columns, Employee ID rules and photos), each paying its
 * own BEGIN, session settings and COMMIT — about fifty statements and up to ten pooled connections for one
 * page. Every read below is the same owner it was; the access and preference values ride in the snapshot's
 * bounds statement, and the private-search criteria and administrator photos in the overview statement. */
export async function readPersonnelPageTx(access: WorkforcePageRead, p: {
  query: PersonnelListQuery; page: PageQuery; isAdmin: boolean;
  overviewInput: (scopeIds: string[]) => Parameters<typeof readPersonnelOverviewTx>[2];
}) {
  const {s: session, tx, snapshot, scopeIds} = access;
  const {query, page, isAdmin} = p;
  const maintainIds = new Set(access.maintainIds);
  const canCreate = isAdmin && maintainIds.size > 0;
  const criteria = query.filters.privateSearch ? personnelPrivateCriteriaSql(query.filters.privateSearch, scopeIds) : null;
  const overview = await readPersonnelOverviewTx(tx, session, p.overviewInput(scopeIds), headcountFilters(query), snapshot, {
    attach: criteria ? {criteria} : undefined,
    pagePhotos: ids => administratorPhotoRowsSql(session, ids),
  });
  const extra = access.extra as PersonnelPageExtra;
  const workforceIds = new Set(access.companyIds);
  const companies = (await listCompanies(session, {}, tx)).filter(row => workforceIds.has(row.id));
  const departments = scopeIds.length ? await listDepartments(session, {companyIds: scopeIds, usage: false}, tx) : [];
  // b1b1879d — drafts follow the TOP-BAR company scope exactly as the employees do.
  const drafts = isAdmin
    ? await readPersonnelDraftList(session, draftListScope(scopeIds, access.allowedCount), query, page.offset === 0, tx)
    : {rows: [], count: 0};
  const idConfigs = canCreate ? await listConfigs(session, scopeIds, tx) : [];
  // 85115f2d — the create prompt's templates: one read, and only while Hiring Default Templates are On.
  const hiringTemplates = canCreate && settingEnabledOrDefault(session, 'people.hiring_templates_enabled') ? await listHiringTemplateChoices(session, tx) : null;
  const employees = query.draftOnly ? [] : overview.employees.rows;
  // 597c810a — photos for the page's own rows only, after the rows are known.
  const photoIds = overview.pagePhotos ?? await employmentPhotoIdsTx(tx, session, employees.map(e => e.employmentId));
  // Board 511aa74a — "Rehired as {code}" for the page's own rows: one bounded statement, only when a row has
  // ended (only an ended period can have been rehired from).
  const ended = employees.filter(e => e.terminatedOn || e.lastWorkingDate || e.resignationDate).map(e => e.employmentId);
  const rehiredAs = ended.length ? await rehiredAsForEmploymentsTx(tx, ended) : new Map<string, {employmentId: string; employeeCode: string | null}>();
  return {
    session, scopeIds, maintainIds, canCreate, overview,
    privateCriteria: criteria ? personnelPrivateCriteriaFrom(overview.attached.criteria) : null,
    companies, departments, drafts, savedColumns: employeeListColumnsFrom(extra?.columns), idConfigs, hiringTemplates, photoIds, rehiredAs,
    workEmailCompanyIds: canCreate ? workEmailCompanyIds(extra?.workEmail, companies.filter(row => maintainIds.has(row.id)).map(row => row.id)) : null,
  };
}
