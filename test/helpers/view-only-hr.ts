/** HR who may open an employee and may not change them. Shared by the tests that call the pages and the one that opens them
 *  in a browser (there `session.s.userId` is the person to sign in as). Imports no page. */
import { sql } from 'drizzle-orm';
import { expect } from 'vitest';
import { previewAccessConfiguration, saveAccessConfiguration } from '../../core/access-configuration';
import { accessConfigurationStore } from '../../core/access-configuration-store';
import { workforceEmploymentAccess } from '../../core/workforce-access';
import { withTenant, type SessionContext } from '../../db/client';
import { createAppUser, owner, type Base } from '../harness';

/** HR for every company who may see this employee and may not change them, by the installation's own access settings. */
export async function asViewOnlyHr(p: { b: Base; ctx: SessionContext; session: { s: unknown }; employmentId: string; viewerPersonId: string }, work: () => Promise<void>) {
  const { b, ctx, session, employmentId, viewerPersonId: personId } = p;
  const viewOnly: SessionContext = { ...ctx, userId: await createAppUser(b.tenantId, personId, 'hr_admin'), personId, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] };
  const groupAdmin: SessionContext = { ...ctx, grants: [{ role: 'hr_admin', companyId: null }] };
  // Installation-wide catalogue row that survives resetDb: put back whatever happens.
  const [capability] = await owner.db.execute<{ supported: boolean; bindings: unknown }>(sql`select supported, bindings from access_capability where id = 'workforce.maintain'`);
  const before = session.s;
  try {
    await owner.db.execute(sql`update access_capability set supported = true, bindings = '[{"owner":"draft-workforce-consumer-fixture","operation":"maintain"}]'::jsonb where id = 'workforce.maintain'`);
    const current = await withTenant(groupAdmin, (tx) => accessConfigurationStore.loadCurrent(tx, groupAdmin));
    const edit = { expectedRevision: current.snapshot.revision, command: { kind: 'setOverride' as const, userId: viewOnly.userId!, capabilityId: 'workforce.maintain', companyId: b.companyId, effect: 'deny' as const } };
    const preview = await previewAccessConfiguration(groupAdmin, edit, accessConfigurationStore);
    await saveAccessConfiguration(groupAdmin, { ...edit, previewFingerprint: preview.fingerprint }, accessConfigurationStore);
    expect([await workforceEmploymentAccess(viewOnly, employmentId, 'view'), await workforceEmploymentAccess(viewOnly, employmentId, 'maintain')]).toEqual([true, false]);
    session.s = viewOnly;
    await work();
  } finally {
    session.s = before;
    await owner.db.execute(sql`update access_capability set supported = ${capability.supported}, bindings = ${JSON.stringify(capability.bindings)}::jsonb where id = 'workforce.maintain'`);
  }
}
