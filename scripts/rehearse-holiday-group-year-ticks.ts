/**
 * Board 66b9acc6, stage 2 — READ-ONLY switch rehearsal for migration 10320 (core/holiday-group-year-rehearsal.ts says
 * what it compares and how). Run it BEFORE 10320 is applied: for every employment of every tenant (or one tenant),
 * over every year holding a holiday row, it compares today's holiday calendar with the calendar after the switch and
 * prints counts only (groups by kind, ticks 10320 would insert, employment-years compared and differing). No names,
 * ids or dates are printed.
 *
 *   node --env-file=.env.production --import tsx scripts/rehearse-holiday-group-year-ticks.ts
 *   node --env-file=.env.production --import tsx scripts/rehearse-holiday-group-year-ticks.ts --tenant=<uuid>
 *
 * Needs MIGRATION_DATABASE_URL (the owner role) only to list the tenants, read-only; every comparison runs through the
 * application connection (DATABASE_URL) in one REPEATABLE READ / READ ONLY transaction per tenant
 * (withTenant readOnlySnapshot), under a tenant-wide HR administrator system context, so row security applies exactly
 * as it does to the resolver in the app. Nothing can be written: a write in a READ ONLY transaction is refused.
 *
 * Exit codes: 0 zero difference everywhere · 3 at least one employment-year differs (do not apply 10320) ·
 *             2 bad arguments, or a tenant could not be read.
 */
import { createDb, withTenant, type SessionContext } from '../db/client';
import { formatHolidayGroupYearRehearsal, rehearseHolidayGroupYearTicksTx } from '../core/holiday-group-year-rehearsal';

async function main() {
  const args = process.argv.slice(2);
  const tenant = args.find((a) => a.startsWith('--tenant='))?.slice('--tenant='.length);
  if (args.some((a) => !a.startsWith('--tenant='))) {
    console.error('usage: rehearse-holiday-group-year-ticks.ts [--tenant=<uuid>]');
    process.exit(2);
  }
  if (tenant !== undefined && !/^[0-9a-f-]{36}$/i.test(tenant)) {
    console.error('--tenant must be a tenant id');
    process.exit(2);
  }
  const ownerUrl = process.env.MIGRATION_DATABASE_URL;
  if (!ownerUrl) {
    console.error('rehearse-holiday-group-year-ticks requires MIGRATION_DATABASE_URL to list the tenants.');
    process.exit(2);
  }
  const owner = createDb(ownerUrl, { max: 1 });
  let tenants: string[];
  try {
    // One SELECT; the owner connection is used for nothing else.
    tenants = tenant ? [tenant] : (await owner.client<{ id: string }[]>`select id::text as id from public.tenant order by id`).map((r) => r.id);
  } finally {
    await owner.client.end();
  }

  let differing = 0;
  let failed = 0;
  for (const tenantId of tenants) {
    const ctx: SessionContext = { tenantId, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }], entitlementsExempt: 'sweeps' };
    try {
      const report = await withTenant(ctx, (tx) => rehearseHolidayGroupYearTicksTx(tx, tenantId), { readOnlySnapshot: true });
      for (const line of formatHolidayGroupYearRehearsal(tenantId, report)) console.log(line);
      differing += report.employmentYearsDiffering;
    } catch (error) {
      failed++;
      console.error(`tenant ${tenantId}: could not be rehearsed (${(error as Error).name}: ${(error as Error).message})`);
    }
  }
  console.log(`tenants ${tenants.length}, failed ${failed}, employment-years differing ${differing}`);
  process.exitCode = failed > 0 ? 2 : differing > 0 ? 3 : 0;
}
main()
  .catch((error) => {
    console.error(`rehearse-holiday-group-year-ticks failed: ${(error as Error).name}: ${(error as Error).message}`);
    process.exitCode = 2;
  })
  .finally(() => setTimeout(() => process.exit(), 100).unref());
