/**
 * FAILS TODAY, on purpose (CORE-DEF.md, "Known gap: leader seats and row-level security"): row security has no arm for
 * heads of department, leader seats or calibration groups, so a seat holder's people are hidden from them. It must pass
 * before any leader screen is used. Each case: a real seat on invented people, read as the application role.
 */
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveEntitlementsTx } from '../core/entitlements';
import { withTenant, type SessionContext } from '../db/client';
import * as s from '../db/schema';
import { peopleLink } from '../packs/performance/onehr/people-link';
import { runPeopleLink } from '../packs/performance/onehr/people-link-load';
import { readOnehrPeople } from '../packs/performance/onehr/people-link-source';
import { loadPeopleIntoAiHr, PEOPLE_FIXTURE as F, type LoadedPeople } from '../scripts/fixtures/onehr-people-link/aihr';
import { closeAll, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { onehrPeopleDb } from './helpers/people-link-onehr';

let b: Base, loaded: LoadedPeople;
const session = async (code: string): Promise<SessionContext> => {
  const p = loaded.people.get(code)!;
  const grants = await owner.db.select({ role: s.roleAssignment.role, companyId: s.roleAssignment.companyId }).from(s.roleAssignment).where(eq(s.roleAssignment.appUserId, p.userId));
  const entitlements = await owner.db.transaction((tx) => resolveEntitlementsTx(tx, b.tenantId));
  return { tenantId: b.tenantId, userId: p.userId, personId: p.personId, roles: grants.map((g) => g.role), grants, entitlements };
};

beforeAll(async () => {
  await migrateTestDb(); await resetDb(); b = await seedBase(); await setModule(b.tenantId, 'performance', 'active');
  loaded = await loadPeopleIntoAiHr(owner, b.tenantId);
  const source = readOnehrPeople(onehrPeopleDb(F)), admin = await session('FX006');
  const dry = await runPeopleLink(admin, source);
  await runPeopleLink(admin, source, { apply: true, fingerprint: dry.fingerprint });
}, 600_000);
afterAll(closeAll);

describe('a seat holder reads the people the seat covers', () => {
  // [seat, viewer, one person that seat covers and no line or admin grant gives them, the relation expected]
  it.each([
    ['head of department', 'FX003', 'FX001', 'hod'],
    ['BU CEO', 'FX004', 'FX001', 'buceo'],
    ['BU CEO of the other group', '100203', '100201', 'buceo'],
    ['BG CEO', 'FX005', 'FX001', 'bgceo'],
  ])('%s', async (_seat, viewer, subject, relation) => {
    const ctx = await session(viewer);
    const got = await withTenant(ctx, async (tx) => (await peopleLink(tx, ctx)).relationTo(loaded.people.get(subject)!.employmentId));
    expect(got).toBe(relation);
  });
});
