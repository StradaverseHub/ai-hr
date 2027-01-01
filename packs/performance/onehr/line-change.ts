import { sql } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';

type OwnerTenant=typeof import('../../../db/client').withTenant;

/** The daily step for a line dated ahead: open reviews move to the manager whose line starts today. A change dated today
 *  or earlier has already moved them when it was saved. Runs on the owner connection; the app role cannot call the function. */
export async function followLineManagersToday(ctx:SessionContext,ownerTenant:OwnerTenant):Promise<number> {
  return ownerTenant(ctx,async tx=>(await tx.execute<{moved:number}>(sql`select app.onehr_follow_line_manager(${ctx.tenantId}::uuid,null,null) as moved`))[0].moved);
}
