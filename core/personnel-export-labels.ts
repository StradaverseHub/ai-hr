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
 *  2. department, position, business_unit: the rows the exported employees' assignments reference, by id, with the
 *     fields the profile's pickers pass to organisationChoiceLabel.
 * Both are tenant-readable catalogue tables (tenant_isolation row security); the explicit tenant predicate also keeps
 * them on their tenant indexes. Display only: nothing here takes the Access lock or writes.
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
  const orgs = ids
    ? await tx.execute<PersonnelOrgLabelRow>(sql`
        select 'department' as owner, d.id::text as id, d.name, d.name as code, d.label, d.description, null::text as title
        from department d where d.tenant_id = ${ctx.tenantId}::uuid and d.id = any(${uuidArrayParam(ids.department)})
        union all
        select 'position', p.id::text, null::text, p.title, p.label, p.description, p.title
        from position p where p.tenant_id = ${ctx.tenantId}::uuid and p.id = any(${uuidArrayParam(ids.position)})
        union all
        select 'business_unit', b.id::text, b.name, b.code, b.label, null::text, null::text
        from business_unit b where b.tenant_id = ${ctx.tenantId}::uuid and b.id = any(${uuidArrayParam(ids.business_unit)})`)
    : [];
  return personnelExportLabels([...options], [...orgs]);
}
