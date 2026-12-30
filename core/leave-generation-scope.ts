/**
 * fed8129b — WHOSE EMPLOYEES A GENERATE ENTITLEMENT RUN, ITS PREVIEW AND ITS RECORDS ARE ABOUT, for an HR administrator of some
 * companies: the companies the role was given for, and those below them. Row security alone lets a person see more than that: somebody
 * who is HR in one company and a manager in another sees their team there too, and the HR role does not count there.
 */
import { sql, type SQL } from 'drizzle-orm';

import type { SessionContext } from '../db/client';
import { isGroupAdmin, withEffectiveGrants } from '../lib/authz-model';

/** An administrator of the whole group, whom row security treats so too. */
export const administersEveryCompany = (ctx: SessionContext): boolean => isGroupAdmin(withEffectiveGrants(ctx));

/** The ids of the companies this administrator's role covers, as the database reads its own grants (7360). */
export const ownCompanyIds: SQL = sql`(select app.admin_company_ids())::uuid[]`;

/** "This company is one of theirs", or undefined for an administrator of every company, whom nothing narrows. */
export const inOwnCompanies = (ctx: SessionContext, companyId: unknown): SQL | undefined =>
  administersEveryCompany(ctx) ? undefined : sql`${companyId} = any(${ownCompanyIds})`;
