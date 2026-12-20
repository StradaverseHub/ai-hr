// Board b47378d2 — the one-off, separately run move of a cycle's review-by-review Reward Desk access to Organisation &
// route seats (Company CEO, BU CEO) and Access scope grants (PBP, Payroll, BU CEO proxy), with a conflict list for
// Group Rewards. Migration 8110 installs the step; nothing runs at deploy. Dry run by default:
//
//   node --env-file=.env.production --import tsx scripts/rewards-access-backfill.ts --tenant <uuid> --cycle <uuid>
//   node --env-file=.env.production --import tsx scripts/rewards-access-backfill.ts --tenant <uuid> --cycle <uuid> --actor <app_user uuid> --apply
//
// --actor is the administrator recorded on the seats and grants written (an app_user of the tenant). After --apply the
// script re-reads the plan as its verification: nothing may be left to write, and the conflicts are printed again.
// Earlier cycles are never touched. Uses the owner connection (MIGRATION_DATABASE_URL); prints counts and scope names
// only (no pay data).
import { sql } from 'drizzle-orm';
import { createDb, type SessionContext } from '../db/client';

type Plan = { orgSeats: unknown[]; grants: unknown[]; conflicts: { kind: string; seat: string; scopeId: string; people: { name: string }[] }[]; alreadyNamed?: number;
  applied?: boolean; orgSeatsWritten?: number; grantsWritten?: number; projected?: number };
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function main() {
  const tenant = arg('tenant'), cycle = arg('cycle'), actor = arg('actor') ?? null, apply = process.argv.includes('--apply');
  if (!tenant || !uuid.test(tenant) || !cycle || !uuid.test(cycle) || (apply && (!actor || !uuid.test(actor)))) {
    console.error('Usage: --tenant <uuid> --cycle <uuid> [--actor <app_user uuid> --apply]');
    process.exit(2);
  }
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) { console.error('rewards-access-backfill requires MIGRATION_DATABASE_URL (the owner role).'); process.exit(2); }
  const owner = createDb(url);
  const ctx: SessionContext = { tenantId: tenant, roles: ['hr_admin'] };
  const run = (doApply: boolean) => owner.withTenant(ctx, async tx => {
    const [row] = await tx.execute<{ plan: Plan }>(sql`select app.reward_access_backfill(${cycle}::uuid,${actor}::uuid,${doApply}) as plan`);
    return row.plan;
  });
  const summary = (plan: Plan) => ({ orgSeatsToWrite: plan.orgSeats.length, grantsToWrite: plan.grants.length, alreadyNamed: plan.alreadyNamed ?? 0,
    conflicts: plan.conflicts.map(c => `${c.kind} · ${c.seat} · ${c.scopeId} · ${c.people.map(p => p.name).join(', ')}`) });
  const first = await run(apply);
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...summary(first),
    ...(apply ? { orgSeatsWritten: first.orgSeatsWritten, grantsWritten: first.grantsWritten, projected: first.projected } : {}) }, null, 1));
  if (apply) {
    const check = await run(false);
    const ok = check.orgSeats.length === 0 && check.grants.length === 0;
    console.log(JSON.stringify({ verification: ok ? 'PASS' : 'FAIL', ...summary(check) }, null, 1));
    if (!ok) process.exitCode = 1;
  }
  await owner.client.end();
}
main().catch(error => { console.error(error); process.exit(1); });
