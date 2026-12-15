import 'server-only';

import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { uuidArrayParam } from '../db/sql-arrays';
import {
  personnelExportLabels, type PersonnelExportLabels, type PersonnelLabelRequest, type PersonnelOptionLabelRow,
  type PersonnelOrgLabelRow,
} from '../lib/personnel-export-labels';
import { PROFILE_LABEL_CATEGORIES } from '../lib/system-label-definition';

const CATEGORIES: ReadonlySet<string> = new Set(PROFILE_LABEL_CATEGORIES);

/**
 * Board 07593f98 — the System Labels an export prints, read ONCE per export in the caller's read-only transaction, never
 * per row or per company (docs/SCALE-AND-RELEASE-RULES.md rule 2): at most two statements, whatever the number of
 * employees or companies, each with one array parameter per list.
 *  1. profile_option: the active options of the printed categories whose company scope is unscoped or includes one of
 *     the exported companies (the profile's catalogue: listAllProfileOptions(activeOnly, companyId)). Which company's
 *     option applies to an employee is decided per employee in lib/personnel-export-labels.ts.
 *  2. department, position, business_unit, job_grade: the rows the exported employees reference, by id, with the
 *     fields the profile's pickers pass to organisationChoiceLabel; and cost_center, by EMPLOYMENT: the listing row
 *     carries the Cost Centre's name, not its id, so the same statement finds each exported employment's Cost Centre
 *     the way the listing does (app.personnel_overview_page_rows, migration 7770: the assignment in force on the list
 *     day, else, for a leaver, the latest one starting by their last employed day, app.personnel_display_day) and
 *     returns its name with it; lib/personnel-export-labels.ts uses the label only when that name is the one the row
 *     shows. One row per exported employment, one array parameter, whatever the number of employees.
 * The catalogue tables are tenant-readable (tenant_isolation; job_grade also keeps its own label read scope), and
 * employment and assignment are read under the caller's own row security, so a Label never reveals a row the reader
 * cannot read: an unreadable row keeps the exported text. The explicit tenant predicates keep every branch on its tenant
 * indexes. Display only: nothing here takes the Access lock or writes.
 */
export async function readPersonnelExportLabelsTx(
  ctx: SessionContext, tx: Tx, request: PersonnelLabelRequest,
): Promise<PersonnelExportLabels> {
  const categories = request.categories.filter((category) => CATEGORIES.has(category));
  const options = categories.length
    ? await tx.execute<PersonnelOptionLabelRow>(sql`
        select o.category, o.value, o.label, o.description, o.scope_company_ids as "scopeCompanyIds"
        from profile_option o
        where o.tenant_id = ${ctx.tenantId}::uuid and o.is_active
          and o.category = any(${'{' + categories.join(',') + '}'}::text[])
          and (o.scope_company_ids is null or o.scope_company_ids && ${uuidArrayParam(request.companyIds)})`)
    : [];
  const ids = request.orgIds;
  const asOf = sql`${request.asOf}::date`;
  const inForce = sql`(x.valid_from <= ${asOf} and (x.valid_to is null or x.valid_to > ${asOf}))`;
  const orgs = ids
    ? await tx.execute<PersonnelOrgLabelRow>(sql`
        select 'department' as owner, d.id::text as id, d.name, d.name as code, d.label, d.description, null::text as title,
          null::text as listed
        from department d where d.tenant_id = ${ctx.tenantId}::uuid and d.id = any(${uuidArrayParam(ids.department)})
        union all
        select 'position', p.id::text, null::text, p.title, p.label, p.description, p.title, null::text
        from position p where p.tenant_id = ${ctx.tenantId}::uuid and p.id = any(${uuidArrayParam(ids.position)})
        union all
        select 'business_unit', b.id::text, b.name, b.code, b.label, null::text, null::text, null::text
        from business_unit b where b.tenant_id = ${ctx.tenantId}::uuid and b.id = any(${uuidArrayParam(ids.business_unit)})
        union all
        -- core/read.ts listJobGrades: a grade's configured label is its name.
        select 'job_grade', g.id::text, g.name, g.code, g.name, g.description, null::text, null::text
        from job_grade g where g.tenant_id = ${ctx.tenantId}::uuid and g.id = any(${uuidArrayParam(ids.job_grade)})
        union all
        -- core/admin.ts listCostCenters: code, name and label. Keyed by the employment; a join, not id = any(array).
        select 'cost_center', e.id::text, cc.name, cc.code, cc.label, null::text, null::text, cc.name
        from unnest(${uuidArrayParam(ids.cost_center)}) as requested(id)
        join employment e on e.id = requested.id and e.tenant_id = ${ctx.tenantId}::uuid
        cross join lateral (
          select x.cost_center_id from assignment x
          where x.employment_id = e.id and x.tenant_id = e.tenant_id and x.superseded_at is null
            and (${inForce} or (coalesce(e.terminated_on <= ${asOf}, false)
              and x.valid_from <= least(${asOf}, greatest(e.terminated_on - 1, e.hired_on))))
          order by ${inForce} desc, x.valid_from desc, x.id desc
          limit 1
        ) a
        join cost_center cc on cc.id = a.cost_center_id and cc.tenant_id = e.tenant_id`)
    : [];
  return personnelExportLabels([...options], [...orgs]);
}
