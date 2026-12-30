/**
 * Performance Core — the KPI list, one page at a time (ADR 0181 keyset standard).
 *
 * The page used to load every person in the admin's reach with their record, and search them in the browser. This reader
 * finds one page's people in SQL: the companies the admin's grant covers (`adminCompanyIds`, core-intake.ts, the same
 * rule `peopleInReach` applies) go in as one array, and the search over name, Employee ID and department runs in the
 * database. Who is listed is unchanged: live employments of those companies, never the viewer's own person, under the
 * viewer's row security. The order is the People directory's: name, then employment id.
 *
 * Statements, whatever the size of the group: two for the scope, one for the page and one for the count (one more page
 * read only when a link's row is no longer there).
 */
import { sql, type SQL } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { uuidArrayParam } from '../../../db/sql-arrays';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { cappedTotal, keysetReadLimit, keysetSlice, listCountCap, type KeysetPageQuery } from '../../../lib/pagination';
import { loadAdminItems } from './access-store';
import { createIntake } from './core-intake';
import { loadAdminScopeSnapshot, onehrGrants } from './core-intake-store';
import type { CoreRole, CoreScope } from './core-permissions';
import type { AdminListQuery, AdminPeoplePage, CorePerson } from './core-read-service';

/** The longest search text used; the rest of a longer one is ignored. */
export const KPI_LIST_SEARCH_MAX = 100;
/** The search as it is used and shown: trimmed, cut to length, without the NUL character the database refuses. */
export const kpiListSearch = (raw: string | undefined): string => (raw ?? '').replaceAll('\u0000', '').trim().slice(0, KPI_LIST_SEARCH_MAX);
const contains = (v: string) => `%${v.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

type Row = { employment_id: string; employee_code: string | null; name: string; company_id: string; department: string | null };

/** The signed-in admin's Core roles and their list reader. */
export async function adminListForSession(tx: Tx, s: SessionContext, viewerEmploymentId: string): Promise<{
  roles: CoreRole[];
  adminPeoplePage(viewer: string, reach: CoreScope, q: AdminListQuery, historyLabel: string): Promise<AdminPeoplePage>;
}> {
  const today = todayInKualaLumpur();
  const snapshot = await loadAdminScopeSnapshot(tx, s.tenantId, viewerEmploymentId, today);
  const intake = createIntake(snapshot);
  const grants = await onehrGrants(tx, s);
  const companyName = new Map(snapshot.companies.map((c) => [c.id, c.name]));
  const viewerPersonId = snapshot.employments[0]?.personId ?? null;

  return {
    roles: intake.viewerRolesOf(viewerEmploymentId, grants),
    async adminPeoplePage(viewer, reach, q, historyLabel) {
      const none: AdminPeoplePage = { people: [], hasResults: false, total: cappedTotal(0, 0), hasPrev: false, hasNext: false, anchorFound: true };
      const companyIds = [...intake.adminCompanyIds(reach, grants)];
      if (viewer !== viewerEmploymentId || !viewerPersonId || !companyIds.length) return none;
      if (!(await loadAdminItems(tx, s)).has('pm.read')) return none;

      const search = kpiListSearch(q.search);
      const term = contains(search);
      const tenant = sql`${s.tenantId}::uuid`;
      const currentAssignment = (a: SQL) => sql`${a}.superseded_at is null and ${a}.valid_from <= ${today}::date and (${a}.valid_to is null or ${a}.valid_to > ${today}::date)`;
      const population = sql`from employment e join person p on p.id = e.person_id
        where e.tenant_id = ${tenant} and e.company_id = any(${uuidArrayParam(companyIds)})
          and (e.terminated_on is null or e.terminated_on > ${today}::date) and e.person_id <> ${viewerPersonId}::uuid
          ${search ? sql`and (p.full_name ilike ${term} or e.employee_code ilike ${term} or e.id in (
            select a.employment_id from assignment a join department d on d.id = a.department_id
            where a.tenant_id = ${tenant} and ${currentAssignment(sql`a`)} and d.name ilike ${term}))` : sql``}`;

      const read = async (cursor: Pick<KeysetPageQuery, 'after' | 'before' | 'last'>): Promise<Row[]> => {
        const backwards = cursor.before !== undefined || cursor.last;
        const anchor = (id: string) => sql`(select ap.full_name, ae.id from employment ae join person ap on ap.id = ae.person_id where ae.id = ${id}::uuid)`;
        const seek = cursor.after ? sql`and (p.full_name, e.id) > ${anchor(cursor.after)}`
          : cursor.before ? sql`and (p.full_name, e.id) < ${anchor(cursor.before)}` : sql``;
        const order = (name: SQL, id: SQL) => (backwards ? sql`${name} desc, ${id} desc` : sql`${name}, ${id}`);
        // The department is looked up for the page's rows only, after the page is cut.
        return Array.from(await tx.execute<Row>(sql`
          with listed as (
            select e.id as employment_id, e.employee_code, p.full_name as name, e.company_id
            ${population} ${seek} order by ${order(sql`p.full_name`, sql`e.id`)} limit ${keysetReadLimit(q.page)})
          select l.employment_id, l.employee_code, l.name, l.company_id,
            (select d.name from assignment a join department d on d.id = a.department_id
              where a.employment_id = l.employment_id and ${currentAssignment(sql`a`)} order by a.valid_from desc, a.id limit 1) as department
          from listed l order by ${order(sql`l.name`, sql`l.employment_id`)}`));
      };

      const cursor = { after: q.page.after, before: q.page.before, last: q.page.last };
      let fetched = await read(cursor);
      let anchorFound = true;
      if (!fetched.length && (cursor.after || cursor.before)) { // the link's row has gone: open the first page
        anchorFound = false;
        fetched = await read({ last: false });
      }
      const page = keysetSlice(fetched, { ...(anchorFound ? cursor : { last: false }), limit: q.page.limit }, anchorFound);

      const cap = listCountCap(q.page.size);
      const counted = q.page.exactCount ? sql`(select count(*)::int ${population})`
        : sql`(select count(*)::int from (select 1 ${population} limit ${cap + 1}) bounded)`;
      const [facts] = await tx.execute<{ n: number; has_results: boolean }>(sql`select ${counted} as n,
        exists(select 1 from onehr_result_history h where h.tenant_id = ${tenant} and h.cycle_label = ${historyLabel}
          and h.band is not null and h.employment_id <> ${viewerEmploymentId}::uuid) as has_results`);

      return {
        people: page.rows.map((r): CorePerson => ({
          employmentId: r.employment_id, employeeNo: r.employee_code ?? '', name: r.name,
          businessGroup: companyName.get(intake.businessGroupOf(r.company_id)) ?? null, company: companyName.get(r.company_id) ?? null,
          department: r.department, leaderRelation: 'admin', // every row is inside the admin's own companies
        })),
        hasResults: facts?.has_results === true,
        total: cappedTotal(Number(facts?.n ?? 0), cap, q.page.exactCount), hasPrev: page.hasPrev, hasNext: page.hasNext, anchorFound,
      };
    },
  };
}
