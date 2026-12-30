/**
 * The people link's invented people (scripts/fixtures/onehr-people-link) into a LOCAL ai-hr, for the side-by-side
 * walks with a scratch OneHR. Run after db:seed:
 *   node --env-file=.env.local --import tsx scripts/onehr-people-link-fixture.ts
 * then run scripts/onehr-people-link.ts with the tenant and actor it prints. Refuses real authentication and a
 * non-demo production; a second run changes nothing. Never run by deploy.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { createDb } from '../db/client';
import * as s from '../db/schema';
import { DEMO_TENANT_ID, demoSeedRefusal } from '../db/seed-guard';
import { loadPeopleIntoAiHr, PEOPLE_FIXTURE } from './fixtures/onehr-people-link/aihr';

const refusal = demoSeedRefusal(process.env);
if (refusal) throw new Error(refusal);

async function main() {
  const owner = createDb(process.env.MIGRATION_DATABASE_URL!);
  const tenantId = DEMO_TENANT_ID;
  try {
    const [tenant] = await owner.db.select().from(s.tenant).where(eq(s.tenant.id, tenantId));
    if (!tenant) throw new Error('Run db:seed first.');
    const [module] = await owner.db.select().from(s.tenantModule)
      .where(and(eq(s.tenantModule.tenantId, tenantId), eq(s.tenantModule.moduleCode, 'performance'), isNull(s.tenantModule.companyId)));
    if (!module) await owner.db.insert(s.tenantModule).values({ tenantId, moduleCode: 'performance', status: 'active' });
    else if (module.status !== 'active') await owner.db.update(s.tenantModule).set({ status: 'active' }).where(eq(s.tenantModule.id, module.id));
    const admin = PEOPLE_FIXTURE.admins.find((a) => a.scope === 'tenant')!.code;
    const signIn = async () => (await owner.db.select({ id: s.appUser.id }).from(s.appUser)
      .where(and(eq(s.appUser.tenantId, tenantId), eq(s.appUser.workosUserId, `people-link:${admin}`))))[0]?.id;
    if (!(await signIn())) await loadPeopleIntoAiHr(owner, tenantId);
    console.log(`Invented people are loaded. --tenant ${tenantId} --actor ${await signIn()}`);
  } finally {
    await owner.client.end();
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
