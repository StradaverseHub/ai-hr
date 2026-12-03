/**
 * 5bca6164 (Fixed Transaction proration by its own Start Date and End Date) — release step 7, Reprocess Required.
 *
 * After release, a live Fixed Transaction on a pay item with Prorates on pays only the days inside its own Start Date and
 * End Date in the month it starts or ends. A run that was PROCESSED (or is still processing) before release holds the
 * old full-month figure for those employees. This script flags exactly those employees on exactly those runs as
 * Reprocess Required, through the payroll owner's own marker (markRunsAffectedByEmploymentChangeTx, category
 * `fixed_item`, the same category a fixed-item edit records). Closed runs are never marked (the owner refuses them).
 *
 * WHICH ROWS. The candidate block of scripts/count-fixed-transaction-proration-5bca6164.sql, read verbatim, so the count
 * the coordinator ran and the employees marked here are the same set. It is then joined to the processed/processing
 * runs of each affected month that hold a payslip of that employee.
 *
 * ONE SET-BASED CALL PER AFFECTED MONTH. The marker takes one month window for all the employees it is given. One call
 * over the union window would also flag the same employees on runs of months their rows do not touch, so the employees
 * are grouped by pay month and each month is one call (a handful of open months, never one call per employee or run).
 * All calls share one transaction: either every month is marked or none is.
 *
 * DRY RUN BY DEFAULT: reads in a READ ONLY transaction and prints what --apply would mark. Names no person.
 *
 *   cd /opt/ai-hr && set -a && . ./.env.production && set +a \
 *     && node --import tsx scripts/mark-fixed-transaction-proration-5bca6164.ts --tenant <uuid> --actor-user <hr-admin user uuid> [--apply] [--json]
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { and, eq, sql } from 'drizzle-orm';
import { createDb, type SessionContext } from '../db/client';
import { appUser, roleAssignment } from '../db/schema';
import { resolveEntitlementsTx } from '../core/entitlements';
import { markRunsAffectedByEmploymentChangeTx } from '../packs/payroll/service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COUNT_SCRIPT = fileURLToPath(new URL('./count-fixed-transaction-proration-5bca6164.sql', import.meta.url));

export type FixedProrationMarkRow = { batchId: string; companyId: string; payPeriod: string; status: string; employmentIds: string[] };
export type FixedProrationMarkPlan = { tenantId: string; months: { payPeriod: string; employmentIds: string[] }[]; runs: FixedProrationMarkRow[] };

/** The count script's candidate CTEs for `tenantId` (validated UUID, so the literal cannot inject). */
export function fixedProrationCandidateCtes(tenantId: string): string {
  if (!UUID.test(tenantId)) throw new Error('The tenant must be a UUID.');
  const text = readFileSync(COUNT_SCRIPT, 'utf8');
  const begin = text.indexOf('-- BEGIN candidate CTEs'), end = text.indexOf('-- END candidate CTEs');
  if (begin < 0 || end < begin) throw new Error('The count script has no candidate block.');
  const block = text.slice(text.indexOf('\n', begin) + 1, end).trimEnd().replace(/,$/, '');
  return block.replaceAll(":'tenant'", `'${tenantId.toLowerCase()}'`);
}

/** The processed/processing runs and employees to flag. Reads only. */
export async function planFixedProrationMarks(storage: ReturnType<typeof createDb>, tenantId: string): Promise<FixedProrationMarkPlan> {
  const rows = await storage.db.transaction(async (tx) => {
    await tx.execute(sql`set transaction read only`);
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return tx.execute<{ batch_id: string; company_id: string; pay_period: string; status: string; employment_id: string }>(sql.raw(`
${fixedProrationCandidateCtes(tenantId)}
SELECT DISTINCT b.id AS batch_id, b.company_id, b.pay_period, b.status::text AS status, a.employment_id
  FROM affected a
  JOIN payslip s ON s.tenant_id = '${tenantId.toLowerCase()}'::uuid AND s.employment_id = a.employment_id
  JOIN payroll_batch b ON b.id = s.batch_id AND b.tenant_id = s.tenant_id
                      AND b.pay_period = a.pay_period AND b.status IN ('processed', 'processing')
 ORDER BY b.pay_period, b.id, a.employment_id
 LIMIT 20000`));
  });
  const runs = new Map<string, FixedProrationMarkRow>(), months = new Map<string, Set<string>>();
  for (const r of rows) {
    const run = runs.get(r.batch_id) ?? { batchId: r.batch_id, companyId: r.company_id, payPeriod: r.pay_period, status: r.status, employmentIds: [] };
    run.employmentIds.push(r.employment_id);
    runs.set(r.batch_id, run);
    months.set(r.pay_period, (months.get(r.pay_period) ?? new Set<string>()).add(r.employment_id));
  }
  return {
    tenantId,
    months: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([payPeriod, ids]) => ({ payPeriod, employmentIds: [...ids].sort() })),
    runs: [...runs.values()],
  };
}

const nextMonthFirst = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
};

/** Flags the plan's employees, one marker call per pay month, in one transaction as the named HR administrator. */
export async function applyFixedProrationMarks(storage: ReturnType<typeof createDb>, ctx: SessionContext, plan: FixedProrationMarkPlan) {
  if (ctx.tenantId !== plan.tenantId) throw new Error('The plan belongs to another tenant.');
  return storage.withTenant(ctx, async (tx) => {
    const marked: { batchId: string; employmentIds: string[] }[] = [];
    for (const month of plan.months) {
      marked.push(...await markRunsAffectedByEmploymentChangeTx(tx, ctx, {
        employmentIds: month.employmentIds, category: 'fixed_item', from: `${month.payPeriod}-01`, until: nextMonthFirst(month.payPeriod),
      }));
    }
    return marked;
  });
}

/** The named operator's real grants, as the report scripts resolve them; the database re-verifies them. */
export async function operatorContext(storage: ReturnType<typeof createDb>, tenantId: string, actorUserId: string): Promise<SessionContext> {
  const [user] = await storage.db.select({ id: appUser.id, personId: appUser.personId }).from(appUser).where(and(eq(appUser.tenantId, tenantId), eq(appUser.id, actorUserId)));
  if (!user) throw new Error('The named operator is not a user of this tenant.');
  const grants = await storage.db.select({ role: roleAssignment.role, companyId: roleAssignment.companyId }).from(roleAssignment)
    .where(and(eq(roleAssignment.tenantId, tenantId), eq(roleAssignment.appUserId, user.id)));
  const entitlements = await storage.db.transaction((tx) => resolveEntitlementsTx(tx, tenantId));
  return { tenantId, userId: user.id, personId: user.personId, roles: [...new Set(grants.map((g) => g.role))], grants, entitlements };
}

function arg(name: string) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; }

if (process.argv[1]?.endsWith('mark-fixed-transaction-proration-5bca6164.ts')) {
  const url = process.env.MIGRATION_DATABASE_URL, tenantId = arg('--tenant'), actorUserId = arg('--actor-user');
  const apply = process.argv.includes('--apply'), json = process.argv.includes('--json');
  if (!url || !tenantId || !actorUserId || !UUID.test(tenantId) || !UUID.test(actorUserId)) {
    console.error('Usage: MIGRATION_DATABASE_URL=… mark-fixed-transaction-proration-5bca6164.ts --tenant <uuid> --actor-user <hr-admin user uuid> [--apply] [--json]');
    process.exit(1);
  }
  const storage = createDb(url, { max: 1 });
  (async () => {
    const plan = await planFixedProrationMarks(storage, tenantId);
    const marked = apply ? await applyFixedProrationMarks(storage, await operatorContext(storage, tenantId, actorUserId), plan) : null;
    if (json) { console.log(JSON.stringify({ apply, plan, marked }, null, 1)); return; }
    console.log(apply ? 'APPLIED. The runs below are flagged Reprocess Required (category fixed_item).' : 'DRY RUN. Nothing was written. Run again with --apply to flag these runs.');
    for (const run of plan.runs) console.log(`  ${run.payPeriod} · company ${run.companyId} · run ${run.batchId} (${run.status}) · ${run.employmentIds.length} employee(s)`);
    if (!plan.runs.length) console.log('No processed or processing run is affected.');
    if (marked) console.log(`Marked ${marked.reduce((n, m) => n + m.employmentIds.length, 0)} employee-run pair(s) on ${marked.length} run(s).`);
  })().then(() => storage.client.end(), async (e) => { console.error(e); await storage.client.end(); process.exit(1); });
}
