/** The timer behind OneHR's email queue: each tenant's due emails, through the tenant's own active relay.
 *
 * NOT installed anywhere (deploy/DEPLOY.md, "OneHR email sweep"). Run every minute under flock in cron, wrapped by deploy/cron-alert.sh
 * like the other sweeps: it exits 1 when a tenant failed or an email could not be sent. Every kind is off until a super admin switches
 * it on, so an installed timer alone sends nothing. The owner's connection reads the tenant list and entitlements and nothing else.
 * Logs hold tenant ids, email kinds and counts only. */
// Only node builtins are imported statically: the parent process exists only to respawn under the server runtime.
import { spawn } from 'node:child_process';

async function main(): Promise<void> {
  const [{ createDb }, { loadSweepScope, describeSkips }, { isModuleEnabled, resolveEntitlementsTx }, { onehrMailSender }, { onehrSenderActor, runOnehrEmailSender }] = await Promise.all([
    import('../db/client'), import('../core/sweep-scope'), import('../core/entitlements'), import('../lib/onehr-mail-ipc'),
    import('../packs/performance/onehr/email-sender')]);
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('Migration database required');
  const owner = createDb(url);
  let failed = 0;
  try {
    const scope = await loadSweepScope(owner.db);
    for (const line of describeSkips(scope)) console.log(line);
    for (const tenant of scope.run) {
      try {
        const entitlements = await owner.db.transaction((tx) => resolveEntitlementsTx(tx, tenant.id));
        const context = { tenantId: tenant.id, entitlements };
        if (!isModuleEnabled(context, 'performance')) continue;
        const userId = await onehrSenderActor(context);
        if (!userId) { console.log(JSON.stringify({ tenantId: tenant.id, blocked: 'no_super_admin' })); continue; }
        const run = await runOnehrEmailSender({ ...context, userId, roles: ['super_admin'], grants: [{ role: 'super_admin', companyId: null }] },
          await onehrMailSender(tenant.id));
        if (run.failed) failed += 1;
        if (run.blocked || run.queued || run.sent || run.dropped || run.failed || run.noHeadFigures || run.noCopy || run.notWritten || run.notBuilt.length) console.log(JSON.stringify({ tenantId: tenant.id, ...run }));
      } catch {
        failed += 1;
        console.error(`OneHR email sweep failed for tenant ${tenant.id}`);
      }
    }
  } finally {
    await owner.client.end();
  }
  process.exit(failed ? 1 : 0);
}

if (!process.execArgv.includes('--conditions=react-server')) {
  const worker = spawn(process.execPath, ['--conditions=react-server', ...process.execArgv, ...process.argv.slice(1)], { stdio: 'inherit', env: process.env });
  worker.once('error', () => { console.error('OneHR email server runtime unavailable.'); process.exitCode = 1; });
  worker.once('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => worker.kill(signal));
} else {
  main().catch(() => { console.error('OneHR email sweep did not run.'); process.exit(1); });
}
