/**
 * Link OneHR's people to ai-hr's staff records (packs/performance/onehr/people-link-load.ts).
 *
 *   node --env-file=.env.local --import tsx scripts/onehr-people-link.ts --onehr <copy.db> --tenant <id> --actor <app_user id>
 *   ... --apply --fingerprint <from the dry run>
 *
 * A dry run (the default) writes nothing and prints counts only. `--list` adds the held, kept and differing IDs.
 * `--units <map.json>` maps a OneHR unit name to its ai-hr legal name, only where they differ.
 * Run it on a COPY of OneHR's file; `--actor` is a group-wide HR administrator.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { and, eq } from 'drizzle-orm';
import { resolveEntitlementsTx } from '../core/entitlements';
import { createDb, type SessionContext } from '../db/client';
import * as s from '../db/schema';
import { runPeopleLink } from '../packs/performance/onehr/people-link-load';
import { linkCounts } from '../packs/performance/onehr/people-link-plan';
import { openOnehrCopy, readOnehrPeople } from '../packs/performance/onehr/people-link-source';

async function main() {
  const { values: a } = parseArgs({ options: {
    onehr: { type: 'string' }, tenant: { type: 'string' }, actor: { type: 'string' }, units: { type: 'string' },
    apply: { type: 'boolean', default: false }, fingerprint: { type: 'string' }, list: { type: 'boolean', default: false },
  } });
  if (!a.onehr || !a.tenant || !a.actor) throw Error('Give --onehr <copy.db> --tenant <id> --actor <app_user id>.');
  const db = openOnehrCopy(a.onehr);
  let source;
  try { source = readOnehrPeople(db); } finally { db.close(); }

  const owner = createDb(process.env.MIGRATION_DATABASE_URL!);
  const [user] = await owner.db.select().from(s.appUser).where(and(eq(s.appUser.id, a.actor), eq(s.appUser.tenantId, a.tenant)));
  if (!user) throw Error('No such user in that tenant.');
  const grants = await owner.db.select({ role: s.roleAssignment.role, companyId: s.roleAssignment.companyId }).from(s.roleAssignment)
    .where(and(eq(s.roleAssignment.appUserId, user.id), eq(s.roleAssignment.tenantId, a.tenant)));
  const ctx = {
    tenantId: a.tenant, userId: user.id, personId: user.personId, roles: grants.map((g) => g.role), grants,
    entitlements: await owner.db.transaction((tx) => resolveEntitlementsTx(tx, a.tenant!)),
  } as SessionContext;

  const units = a.units ? (JSON.parse(readFileSync(a.units, 'utf8')) as Record<string, string>) : undefined;
  const run = await runPeopleLink(ctx, source, { apply: a.apply, fingerprint: a.fingerprint, units });
  console.log(linkCounts(run.plan));
  if (a.list) console.log(JSON.stringify({ held: run.plan.held, keptFromAiHr: run.plan.keptFromAiHr, managerDifferences: run.plan.managerDifferences }, null, 2));
  console.log(run.applied ? 'Applied.' : `Dry run: nothing written. Warnings: ${run.warnings}. Fingerprint: ${run.fingerprint}`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
