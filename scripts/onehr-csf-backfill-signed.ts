/**
 * Live's one-time `backfill_target_signed`: marks the KPI lines of plans frozen before the "signed with a year target" mark existed.
 *
 *   node --import tsx scripts/onehr-csf-backfill-signed.ts --tenant <id> --quick-updated <plan ids|none> [--force] [--apply]
 *
 * Needs MIGRATION_DATABASE_URL (owner role), and DATABASE_URL as every script that loads db/client. Report only unless --apply. Run it only for plans loaded WITHOUT their marks: live has
 * already run its own back-fill, and a mark it left empty means "could not be worked out" and stays locked.
 * --quick-updated names the frozen plans that had a Quick update since signing (the source system's record of them; ai-hr holds none).
 * Their lines can't be worked out. Only frozen plans and empty marks are touched. A plan where any KPI already carries a mark has had its
 * back-fill: it is skipped and counted, its empty marks staying locked. --force works through those plans too. Prints counts only.
 */
import { and, asc, eq, gte, isNotNull, isNull } from 'drizzle-orm';
import { pgTable, integer, jsonb, smallint, text, timestamp, uuid, numeric } from 'drizzle-orm/pg-core';
import { parseArgs } from 'node:util';
import { createDb } from '../db/client';
import { backfillStamp } from '../packs/strategy-scorecard/onehr/csf-target-signed';

// Only the columns read here.
const plan = pgTable('onehr_csf_plan', { tenantId: uuid('tenant_id'), id: integer('id'), status: text('status'), frozenAt: timestamp('frozen_at', { withTimezone: true, mode: 'string' }) });
const kpi = pgTable('onehr_csf_kpi', { tenantId: uuid('tenant_id'), id: integer('id'), planId: integer('plan_id'), target: numeric('target'), targetSigned: smallint('target_signed') });
const change = pgTable('onehr_csf_change', {
  tenantId: uuid('tenant_id'), id: integer('id'), planId: integer('plan_id'), kind: text('kind'), rowId: integer('row_id'),
  changes: jsonb('changes'), planStatus: text('plan_status'), at: timestamp('at', { withTimezone: true, mode: 'string' }),
});

async function main() {
  const { values } = parseArgs({ options: { tenant: { type: 'string' }, 'quick-updated': { type: 'string' }, force: { type: 'boolean', default: false }, apply: { type: 'boolean', default: false } } });
  const url = process.env.MIGRATION_DATABASE_URL;
  const tenant = values.tenant;
  const quick = values['quick-updated'];
  if (!url || !tenant || !quick || !/^(none|\d+(,\d+)*)$/.test(quick)) {
    throw new Error('Needs MIGRATION_DATABASE_URL, --tenant <id> and --quick-updated <plan ids, comma separated | none>.');
  }
  const quickUpdated = new Set(quick === 'none' ? [] : quick.split(',').map(Number));
  const { db, client } = createDb(url);
  try {
    const counts = await db.transaction(async (tx) => {
      const marked = new Set((await tx
        .selectDistinct({ id: kpi.planId })
        .from(kpi)
        .innerJoin(plan, and(eq(plan.tenantId, kpi.tenantId), eq(plan.id, kpi.planId)))
        .where(and(eq(kpi.tenantId, tenant), eq(plan.status, 'frozen'), isNotNull(kpi.targetSigned)))).map((p) => p.id));
      const skipped = new Set<number>();
      const lines = await tx
        .select({ id: kpi.id, planId: kpi.planId, target: kpi.target, frozenAt: plan.frozenAt })
        .from(kpi)
        .innerJoin(plan, and(eq(plan.tenantId, kpi.tenantId), eq(plan.id, kpi.planId)))
        .where(and(eq(kpi.tenantId, tenant), eq(plan.status, 'frozen'), isNull(kpi.targetSigned)))
        .orderBy(asc(kpi.id));
      const plans = new Set<number>();
      let figure = 0;
      let blank = 0;
      let unknown = 0;
      for (const line of lines) {
        if (!values.force && marked.has(line.planId)) {
          skipped.add(line.planId!);
          continue;
        }
        const since = line.frozenAt === null ? [] : await tx
          .select({ changes: change.changes })
          .from(change)
          .where(and(eq(change.tenantId, tenant), eq(change.planId, line.planId!), eq(change.kind, 'kpi'), eq(change.rowId, line.id!),
            eq(change.planStatus, 'frozen'), gte(change.at, line.frozenAt)))
          .orderBy(asc(change.at), asc(change.id));
        const stamp = backfillStamp({
          target: line.target,
          frozenAt: line.frozenAt,
          quickUpdateSince: quickUpdated.has(line.planId!),
          changesSince: since.filter((c) => c.changes !== null).map((c) => JSON.stringify(c.changes)),
        });
        if (stamp === null) {
          unknown += 1;
          continue;
        }
        if (stamp === 1) figure += 1;
        else blank += 1;
        plans.add(line.planId!);
        if (values.apply) await tx.update(kpi).set({ targetSigned: stamp }).where(and(eq(kpi.tenantId, tenant), eq(kpi.id, line.id!), isNull(kpi.targetSigned)));
      }
      return { plans: plans.size, figure, blank, unknown, skipped: skipped.size };
    });
    console.log(`CSF signed-target back-fill (${values.apply ? 'APPLIED' : 'REPORT ONLY'}): ${counts.plans} frozen plan(s), ${counts.figure} KPI line(s) with a target, ${counts.blank} blank, ${counts.unknown} not worked out; ${counts.skipped} plan(s) skipped, already marked`);
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
