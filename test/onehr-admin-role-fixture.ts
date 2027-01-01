import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { openCycle } from '@/core/performance';
import * as schema from '@/db/schema';
import { entitledCtx, owner, type Base } from './harness';

/** Gives a login a OneHR admin role of its own: the items it ticks and the companies it is given over. */
export async function giveOnehrRole(tenantId: string, userId: string, items: string[], over: string[]) {
  const roleId = randomUUID();
  await owner.db.execute(sql`insert into onehr_admin_role(tenant_id,id,name,scope_kind) values(${tenantId}::uuid,${roleId}::uuid,${'Invented role ' + roleId},'company')`);
  for (const item of items) await owner.db.execute(sql`insert into onehr_admin_role_item(tenant_id,role_id,item) values(${tenantId}::uuid,${roleId}::uuid,${item})`);
  await owner.db.execute(sql`insert into onehr_admin_role_holder(tenant_id,app_user_id,role_id) values(${tenantId}::uuid,${userId}::uuid,${roleId}::uuid)`);
  for (const c of over) await owner.db.execute(sql`insert into onehr_admin_role_scope(tenant_id,app_user_id,company_id) values(${tenantId}::uuid,${userId}::uuid,${c}::uuid)`);
}

/**
 * Starts a OneHR cycle as the group's super admin, the only one who may. One assessment cycle runs at a
 * time, so any other running one is set aside as the owner while this one starts, then put back.
 */
export async function startOnehrCycle(b: Base, cycleId: string) {
  const boss = { ...(await entitledCtx(b, ['super_admin'])), grants: [{ role: 'super_admin', companyId: null }] };
  const aside = (await owner.db.execute(sql`select c.id::text as id, c.status::text as status from review_cycle c join performance_onehr_cycle o on o.cycle_id=c.id where c.tenant_id=${b.tenantId}::uuid and c.status in ('open','calibration')`)) as unknown as { id: string; status: string }[];
  const put = (status: (c: { status: string }) => string) => owner.db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    for (const c of aside) await tx.update(schema.reviewCycle).set({ status: status(c) as 'open' }).where(eq(schema.reviewCycle.id, c.id));
  });
  await put(() => 'closed');
  try { return await openCycle(boss, { cycleId }); } finally { await put((c) => c.status); }
}
