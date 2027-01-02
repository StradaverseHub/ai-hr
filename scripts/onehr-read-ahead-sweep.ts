/** The timer behind OneHR's AI readings worked out ahead (packs/performance/onehr/read-ahead.ts).
 *
 * NOT installed anywhere (deploy/DEPLOY.md, "OneHR read-ahead sweep"). Off unless ONEHR_READ_AHEAD=1, the reading's provider data
 * review is approved and preparing it ahead is approved: with any one missing it ends before any database connection. The owner's connection reads the tenant list and keeps
 * the job list; each reading is made on the application's connection as its reader. Logs hold tenant ids and counts only. */
// Runs under the plain server runtime, as review-sweep.ts does: the reading's page wording does not load under `react-server`.
async function main(): Promise<void> {
  const { readAheadOn } = await import('../db/onehr-read-ahead-switch');
  if (!readAheadOn()) process.exit(0);
  const [{ createDb }, { loadSweepScope }, { runReadAhead }] = await Promise.all([
    import('../db/client'), import('../core/sweep-scope'), import('../packs/performance/onehr/read-ahead')]);
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('Migration database required');
  const owner = createDb(url);
  try {
    const scope = await loadSweepScope(owner.db);
    for (const skipped of scope.skipped) console.log(`Tenant ${skipped.tenant.id} skipped: ${skipped.reason}`);
    const run = await runReadAhead(url, () => ({ db: owner.db, close: async () => {} }), scope.run.map((tenant) => tenant.id));
    if (run.done || run.skipped || run.retried || run.held) console.log(JSON.stringify(run));
  } finally {
    await owner.client.end();
  }
  process.exit(0);
}

main().catch(() => { console.error('OneHR read-ahead sweep did not run.'); process.exit(1); });
