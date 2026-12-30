/**
 * Load an appraisal form's words and achievement scales from a private JSON file (packs/performance/onehr/form-text-service.ts).
 *
 *   node --env-file=.env.local --import tsx scripts/onehr-form-text.ts --file <private.json> --tenant <id> --actor <app_user id>
 *
 * Keep the file outside this repository. It is taken whole: an unknown or missing key refuses it and nothing is written.
 * Running it again with the same file changes nothing. Prints counts only. `--actor` is the super admin.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { and, eq } from 'drizzle-orm';
import { resolveEntitlementsTx } from '../core/entitlements';
import { createDb, type SessionContext } from '../db/client';
import * as s from '../db/schema';
import { loadFormText } from '../packs/performance/onehr/form-text-service';

function readJson(path: string): unknown {
  const raw = readFileSync(path, 'utf8');
  // The parser's own message can quote the file, so it is not passed on.
  try { return JSON.parse(raw); } catch { throw new Error('The file is not valid JSON.'); }
}

async function main() {
  const { values: a } = parseArgs({ options: { file: { type: 'string' }, tenant: { type: 'string' }, actor: { type: 'string' } } });
  const { file, tenant, actor } = a;
  if (!file || !tenant || !actor) throw new Error('Give --file <private.json> --tenant <id> --actor <app_user id>.');
  const raw = readJson(file);

  const owner = createDb(process.env.MIGRATION_DATABASE_URL!);
  const [user] = await owner.db.select().from(s.appUser).where(and(eq(s.appUser.id, actor), eq(s.appUser.tenantId, tenant)));
  if (!user) throw new Error('No such user in that tenant.');
  const grants = await owner.db.select({ role: s.roleAssignment.role, companyId: s.roleAssignment.companyId }).from(s.roleAssignment)
    .where(and(eq(s.roleAssignment.appUserId, user.id), eq(s.roleAssignment.tenantId, tenant)));
  const ctx = {
    tenantId: tenant, userId: user.id, personId: user.personId, roles: grants.map((g) => g.role), grants,
    entitlements: await owner.db.transaction((tx) => resolveEntitlementsTx(tx, tenant)),
  } as SessionContext;

  const { added, changed, unchanged } = await loadFormText(ctx, raw);
  console.log(`Added ${added}, changed ${changed}, unchanged ${unchanged}.`);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e instanceof Error ? e.message : 'Not loaded.'); process.exit(1); });
