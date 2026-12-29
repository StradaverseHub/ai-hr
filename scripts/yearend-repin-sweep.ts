/** Year-End step 8d: the timer behind the re-pin queue. Each tenant's due re-pins, retries included, as the ai_hr_ye_calc login.
 *
 * Run every minute under flock in cron, wrapped by deploy/cron-alert.sh like the other sweeps: it exits 1 when a tenant failed or a re-pin is
 * left to retry. The owner's connection reads the tenant list and nothing else. Logs hold tenant ids and counts only.
 *
 * It writes no job_run row yet: a key there needs a line on /admin/scheduled-actions in every language, which goes with switching Year-End on. */
// Only node builtins are imported statically: the parent process exists only to respawn under the server runtime.
import { spawn } from 'node:child_process';

async function main(): Promise<void> {
  const [{ createDb }, { loadSweepScope, describeSkips }, { assertYearendCalcUrl, closeYearendCalcDb }, { drainYearendRepins, repinSweepFailed, yearendRepinsWaiting }] = await Promise.all([
    import('../db/client'), import('../core/sweep-scope'), import('../db/yearend-calc'), import('../packs/performance/onehr/yearend-repin-drain')]);
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('Migration database required');
  assertYearendCalcUrl(process.env); // one clear refusal rather than one per tenant
  const owner = createDb(url);
  let failed = 0;
  try {
    const scope = await loadSweepScope(owner.db);
    for (const line of describeSkips(scope)) console.log(line);
    for (const tenant of scope.run) {
      try {
        const done = await drainYearendRepins(tenant.id);
        const waiting = await yearendRepinsWaiting(tenant.id);
        if (repinSweepFailed(done, waiting)) failed += 1;
        if (done.people || waiting.rows) console.log(JSON.stringify({ tenantId: tenant.id, ...done, waiting }));
      } catch {
        failed += 1;
        console.error(`Year-End re-pin sweep failed for tenant ${tenant.id}`);
      }
    }
  } finally {
    await closeYearendCalcDb();
    await owner.client.end();
  }
  process.exit(failed ? 1 : 0);
}

if (!process.execArgv.includes('--conditions=react-server')) {
  const worker = spawn(process.execPath, ['--conditions=react-server', ...process.execArgv, ...process.argv.slice(1)], { stdio: 'inherit', env: process.env });
  worker.once('error', () => { console.error('Year-End re-pin server runtime unavailable.'); process.exitCode = 1; });
  worker.once('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => worker.kill(signal));
} else {
  main().catch((error: unknown) => {
    console.error(`Year-End re-pin sweep did not run${error instanceof Error && error.name === 'YearendCalcConnectionError' ? `: ${error.message}` : '.'}`);
    process.exit(1);
  });
}
