/**
 * 939767d3 — WHOSE CREDITS HR's Replacement Credit screen may show: the one rule its list, its summary, its Audit History and
 * its employee search all ask.
 *
 * An HR administrator or Super Admin, and only for the employees of the companies that role was given for, narrowed to the
 * companies chosen in the header. Row security alone would also show an employee of another company whom the administrator
 * manages or stands in for; those belong to that company's HR, so they are left out here.
 *
 * The companies are worked out once for a statement (migration 7760), never once for each row.
 */
import { sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import { anyUuid } from '../db/sql-arrays';
import { isAdmin } from '../lib/authz-model';
import { employeeSearchSql } from './employee-selection';

export class ReplacementCreditAccessError extends Error {
  constructor() {
    super('Only an HR administrator can see the Replacement Credits of employees.');
    this.name = 'ReplacementCreditAccessError';
  }
}

const ADMINISTERED_COMPANIES = sql`array(select c.id from company c, (select app.employment_admin_maps(true) -> 'a' as companies) managed
  where managed.companies -> 'all' is not null or managed.companies -> 'ids' -> c.id::text is not null)`;

/** The employees this session may see: their person record is read too, so one whose record is hidden is in no count either. */
export const CREDIT_EMPLOYEES = sql`employment e join person p on p.id = e.person_id`;
/** Which of them the screen covers, over `employment e`. */
export type CreditScope = { companyIds?: readonly string[]; employmentId?: string };
export function inCreditScope(p: CreditScope): SQL {
  return sql`e.company_id = any(${ADMINISTERED_COMPANIES})
    ${p.companyIds ? sql`and ${anyUuid(sql`e.company_id`, p.companyIds)}` : sql``}
    ${p.employmentId ? sql`and e.id = ${p.employmentId}::uuid` : sql``}`;
}

/** Employees the search box lists at once. */
export const CREDIT_EMPLOYEE_MATCHES = 20;
export type CreditEmployee = { id: string; name: string; employeeCode: string | null };

async function readAsHr(ctx: SessionContext, statement: SQL): Promise<CreditEmployee[]> {
  if (!isAdmin(ctx)) throw new ReplacementCreditAccessError();
  return withTenant(
    ctx,
    async (tx) =>
      Array.from(await tx.execute<{ id: string; name: string; code: string | null }>(statement), (r) => ({ id: r.id, name: r.name, employeeCode: r.code })),
    { readOnlySnapshot: true },
  );
}
const EMPLOYEES = sql`select e.id, p.full_name as name, e.employee_code as code from ${CREDIT_EMPLOYEES}`;

/** The Employee filter's search, by name or Employee ID. Somebody who has left is found too: their credits stay on record. */
export async function searchCreditEmployees(
  ctx: SessionContext,
  p: { companyIds: readonly string[]; search: string },
): Promise<{ rows: CreditEmployee[]; more: boolean }> {
  const rows = await readAsHr(ctx, sql`${EMPLOYEES}
    where ${inCreditScope(p)} and ${employeeSearchSql(p.search.slice(0, 100), sql`p.full_name`, sql`e.employee_code`)}
    order by p.full_name, e.id limit ${CREDIT_EMPLOYEE_MATCHES + 1}`);
  return { rows: rows.slice(0, CREDIT_EMPLOYEE_MATCHES), more: rows.length > CREDIT_EMPLOYEE_MATCHES };
}

/** The employee an address names, or null for one this administrator may not see and for one that does not exist. */
export async function creditEmployee(ctx: SessionContext, p: { companyIds: readonly string[]; employmentId: string }): Promise<CreditEmployee | null> {
  const [row] = await readAsHr(ctx, sql`${EMPLOYEES} where ${inCreditScope(p)}`);
  return row ?? null;
}
