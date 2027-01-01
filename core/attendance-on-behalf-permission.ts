/** 96a54ed2 — the permission-key half of Request/Approve On Behalf. A leaf (no Attendance owner imports) so the
 * workflow decision owner can ask it inside its own transaction. Company-scoped override rows win over tenant rows,
 * which win over the defaults in lib/payroll-permissions.ts. */
import { and, eq, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../db/client';
import { payrollPermissionGrant } from '../db/schema';
import { decidePayrollPermission, type PayrollPermissionKey } from '../lib/payroll-permissions';

export type AttendanceOnBehalfPurpose = 'request' | 'approve';
export const ATTENDANCE_ON_BEHALF_KEYS = { request: 'attendance.request_on_behalf', approve: 'attendance.approve_on_behalf' } as const;
const KEYS = ATTENDANCE_ON_BEHALF_KEYS;

/** Companies of the tenant where the caller holds the key. One read of override rows and one of company ids. */
export const permittedCompaniesTx = (tx: Tx, ctx: SessionContext, purpose: AttendanceOnBehalfPurpose): Promise<string[]> => companiesWithPermissionTx(tx, ctx, KEYS[purpose]);

/** The same for any permission key decided per company (77cc26d7: attendance.close and attendance.unlock). `asRole`: only companies
 *  where the caller also holds one of these roles, for a write that the database gives to those roles alone. */
export async function companiesWithPermissionTx(tx: Tx, ctx: SessionContext, key: PayrollPermissionKey, asRole?: readonly string[]): Promise<string[]> {
  const overrides = await tx.select({ role: payrollPermissionGrant.role, allowed: payrollPermissionGrant.allowed, companyId: payrollPermissionGrant.companyId })
    .from(payrollPermissionGrant).where(and(eq(payrollPermissionGrant.tenantId, ctx.tenantId), eq(payrollPermissionGrant.permissionKey, key)));
  // Roles count only for the company they cover and that the database confirms (app.has_role_for), one set-based
  // statement over the tenant's companies, as core/payroll.ts resolves company-scoped payroll permissions. 1d8bcf8e: the company a
  // role was given for is compared first, and the company tree is walked only for a company no such role covers. Somebody given
  // 71 companies one by one had every pair of them walked, 0.6 s on every opening.
  const candidates = ctx.grants ?? (ctx.roles ?? []).map(role => ({ role, companyId: null }));
  const held = await tx.execute<{ id: string; roles: string[] }>(sql`with candidate as materialized (
     select distinct given.role,given."companyId" from jsonb_to_recordset(${JSON.stringify(candidates)}::jsonb) as given(role text,"companyId" uuid))
    select c.id,array(select r.role from (select distinct candidate.role from candidate) r
     where case when exists(select 1 from candidate own where own.role=r.role and (own."companyId" is null or own."companyId"=c.id))
       or exists(select 1 from candidate above where above.role=r.role and app.is_company_descendant(c.id,above."companyId")) then app.has_role_for(r.role,c.id) else false end order by r.role) as roles
    from company c where c.tenant_id=${ctx.tenantId}::uuid`);
  const companies = held.map(row => ({ id: row.id, callerRoles: row.roles }));
  return companies.filter(row => !asRole || row.callerRoles.some(role => asRole.includes(role))).filter(row => decidePayrollPermission({ key, callerRoles: row.callerRoles,
    overrides: overrides.filter(o => o.companyId == null || o.companyId === row.id).map(o => ({ role: o.role, allowed: o.allowed, companyScoped: o.companyId != null })) })).map(row => row.id);
}

/** Permission-key half of Approve On Behalf for one application's company; the SQL owner proves the rest. */
export async function canApproveOnBehalfForCompanyTx(tx: Tx, ctx: SessionContext, companyId: string) {
  return (await permittedCompaniesTx(tx, ctx, 'approve')).includes(companyId);
}

/** The caller's administrative downline, once, set-based: mirrors app.is_admin_report_of (company-clamped, active). */
export const administrativeDownline = (personId: string) => sql`with recursive me as (
    select e.id,e.company_id from employment e where e.person_id=${personId}::uuid and e.tenant_id=app.current_tenant_id() and e.terminated_on is null
  ), down as (
    select l.subordinate_employment_id as id,me.company_id as root from reporting_line l join me on me.id=l.manager_employment_id
     join employment sub on sub.id=l.subordinate_employment_id
     where l.tenant_id=app.current_tenant_id() and l.line_type='administrative' and l.superseded_at is null and l.valid_from<=current_date and (l.valid_to is null or l.valid_to>current_date)
      and sub.terminated_on is null and app.is_company_descendant(sub.company_id,me.company_id)
    union
    select l.subordinate_employment_id,d.root from reporting_line l join down d on d.id=l.manager_employment_id
     join employment sub on sub.id=l.subordinate_employment_id
     where l.tenant_id=app.current_tenant_id() and l.line_type='administrative' and l.superseded_at is null and l.valid_from<=current_date and (l.valid_to is null or l.valid_to>current_date)
      and sub.terminated_on is null and app.is_company_descendant(sub.company_id,d.root)
  ) select distinct id from down`;
