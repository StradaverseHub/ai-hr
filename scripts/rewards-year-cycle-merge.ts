// Board 3ce28eef — the one-off, separately run step that brings a reward year's older per-company cycles (one per
// Review Plans group, created before migration 8170) into the year's one cycle, so Organisation & route and Cycle
// readiness list every company of the year together. Migration 8170 installs the step (app.reward_year_cycle_merge);
// nothing runs at deploy. Dry run by default:
//
//   node --env-file=.env.production --import tsx scripts/rewards-year-cycle-merge.ts --tenant <uuid> --year 2026
//   node --env-file=.env.production --import tsx scripts/rewards-year-cycle-merge.ts --tenant <uuid> --year 2026 --apply
//
// The step refuses, listing each conflict instead of choosing, when the cycles hold different settings, Company CEO /
// BU CEO / PBP names or route dates for the same scope, sign-offs, an opened cycle, or rows in any other table that
// references reward_cycle; Group Rewards resolves those first. After --apply the script re-reads the plan as its
// verification: no other cycle of the year may still hold a live review. Uses the owner connection
// (MIGRATION_DATABASE_URL); prints ids and counts only (no pay data).
import { sql } from 'drizzle-orm';
import { createDb, type SessionContext } from '../db/client';

type Plan = { year: number; keep: string | null; others: string[]; refusals: { cycleId?: string; reason: string; detail?: unknown; rows?: number }[]; applied: boolean; units?: number; changeId?: string };
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function main() {
  const tenant = arg('tenant'), year = Number(arg('year')), apply = process.argv.includes('--apply');
  if (!tenant || !uuid.test(tenant) || !Number.isInteger(year) || year < 2000 || year > 2200) {
    console.error('Usage: --tenant <uuid> --year <yyyy> [--apply]');
    process.exit(2);
  }
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) { console.error('rewards-year-cycle-merge requires MIGRATION_DATABASE_URL (the owner role).'); process.exit(2); }
  const owner = createDb(url);
  const ctx: SessionContext = { tenantId: tenant, roles: ['hr_admin'] };
  const run = (doApply: boolean) => owner.withTenant(ctx, async tx => {
    const [row] = await tx.execute<{ plan: Plan }>(sql`select app.reward_year_cycle_merge(${year}::integer,${doApply}) as plan`);
    return row.plan;
  });
  const first = await run(apply);
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ...first }, null, 1));
  if (apply && first.applied) {
    const check = await run(false);
    const ok = check.others.length === 0 && check.refusals.length === 0 && check.keep === first.keep;
    console.log(JSON.stringify({ verification: ok ? 'PASS' : 'FAIL', ...check }, null, 1));
    if (!ok) process.exitCode = 1;
  } else if (apply) process.exitCode = 1;
  await owner.client.end();
}
main().catch(error => { console.error(error); process.exit(1); });
