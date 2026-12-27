/**
 * Board 4972accf (API Builder, stage 1) — the small reads the screens need beside the objects themselves: what the
 * person may do and in which companies (with the companies' names), and the names of the people shown on a page
 * (requested by, approved by, started by). Never a grant: every service checks the permission again, and the tables'
 * row security filters every read.
 */
import 'server-only';

import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../../db/client';
import { uuidArrayParam } from '../../db/sql-arrays';
import { ApiBuilderError, apiBuilderAbilitiesTx, type ApiBuilderAbilities } from './access';

export type ApiBuilderCompany = { id: string; name: string; manage: boolean; approve: boolean };
export type ApiBuilderPageContext = { abilities: ApiBuilderAbilities; companies: ApiBuilderCompany[] };

const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** The person's API Builder reach (three permission lists) and the names of the companies in it. Refuses someone
 * without View anywhere, so a page never renders for them. */
export async function apiBuilderPageContext(ctx: SessionContext): Promise<ApiBuilderPageContext> {
  if (!ctx.userId) throw new ApiBuilderError('forbidden');
  return withTenant(ctx, async tx => {
    const abilities = await apiBuilderAbilitiesTx(tx);
    if (!abilities.view) throw new ApiBuilderError('forbidden');
    const ids = abilities.companies.view.slice(0, 500);
    const rows = await tx.execute<{ id: string; name: string }>(sql`
      select c.id, c.legal_name as name from company c where c.id = any(${uuidArrayParam(ids)}) order by c.legal_name, c.id limit 500`);
    const manage = new Set(abilities.companies.manage), approve = new Set(abilities.companies.approve);
    return { abilities, companies: Array.from(rows).map(row => ({ ...row, manage: manage.has(row.id), approve: approve.has(row.id) })) };
  }, { readOnlySnapshot: true });
}

/** Display names for the people a page mentions (at most 200). A person the reader may not see stays unnamed. */
export async function apiBuilderPeople(ctx: SessionContext, userIds: readonly (string | null | undefined)[]): Promise<Record<string, string>> {
  const ids = [...new Set(userIds.filter((id): id is string => typeof id === 'string' && isUuid(id)))].slice(0, 200);
  if (!ids.length) return {};
  return withTenant(ctx, async tx => {
    const rows = await tx.execute<{ id: string; name: string | null }>(sql`
      select u.id, p.full_name as name from app_user u left join person p on p.id = u.person_id and p.tenant_id = u.tenant_id
      where u.id = any(${uuidArrayParam(ids)})`);
    return Object.fromEntries(Array.from(rows).filter(row => row.name).map(row => [row.id, row.name as string]));
  }, { readOnlySnapshot: true });
}
