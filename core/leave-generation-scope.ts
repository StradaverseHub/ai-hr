/**
 * fed8129b — WHOSE EMPLOYEES A GENERATE ENTITLEMENT RUN, ITS PREVIEW AND ITS RECORDS ARE ABOUT, for an HR administrator of some
 * companies: the companies the role was given for, and those below them. Row security alone lets a person see more than that: somebody
 * who is HR in one company and a manager in another sees their team there too, and the HR role does not count there.
 */
import { and, sql, type SQL } from 'drizzle-orm';

import type { SessionContext, Tx } from '../db/client';
import { employment } from '../db/schema';
import { anyUuid } from '../db/sql-arrays';
import { isGroupAdmin, withEffectiveGrants } from '../lib/authz-model';

/** An administrator of the whole group, whom row security treats so too. */
export const administersEveryCompany = (ctx: SessionContext): boolean => isGroupAdmin(withEffectiveGrants(ctx));

/** The ids of the companies this administrator's role covers, as the database reads its own grants (7360). */
export const ownCompanyIds: SQL = sql`(select app.admin_company_ids())::uuid[]`;

/** "This company is one of theirs", or undefined for an administrator of every company, whom nothing narrows. */
export const inOwnCompanies = (ctx: SessionContext, companyId: unknown): SQL | undefined =>
  administersEveryCompany(ctx) ? undefined : sql`${companyId} = any(${ownCompanyIds})`;

/** Those of these employments that are in one of their companies, in the order given; all of them for an administrator of every company. */
export async function ownEmploymentsOf(tx: Tx, ctx: SessionContext, ids: string[]): Promise<string[]> {
  const own = inOwnCompanies(ctx, employment.companyId);
  if (!own || ids.length === 0) return ids;
  const theirs = new Set((await tx.select({ id: employment.id }).from(employment).where(and(anyUuid(employment.id, ids), own))).map((e) => e.id));
  return ids.filter((id) => theirs.has(id));
}
