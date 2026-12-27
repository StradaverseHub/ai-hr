/** Runs the REAL nightly job (scripts/review-sweep.ts) as its own process against this worker's test database, on a
 * chosen Kuala Lumpur day: the same command, runtime and connection budget as the installed service. */
import { spawn } from 'node:child_process';
import { sql } from 'drizzle-orm';
import { todayInKualaLumpur } from '../../lib/hr-date';
import { FAKE_CLOCK_OFFSET_ENV } from '../fake-clock';
import { owner } from '../harness';

const DAY_MS = 86_400_000;
const utcDay = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
export const plusDays = (day: string, n: number) => new Date(utcDay(day) + n * DAY_MS).toISOString().slice(0, 10);

export type NightlyRun = { code: number | null; out: string; result: Record<string, number>; outcome: string };

export async function runNightlyJob(day: string): Promise<NightlyRun> {
  const clock = new URL('../fake-clock-preload.mjs', import.meta.url).href;
  const offset = Number(process.env[FAKE_CLOCK_OFFSET_ENV] ?? 0) + (utcDay(day) - utcDay(todayInKualaLumpur()));
  const before = await jobRuns();
  const { code, out } = await new Promise<{ code: number | null; out: string }>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/review-sweep.ts'], {
      cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NODE_OPTIONS: `--import=${clock}`, [FAKE_CLOCK_OFFSET_ENV]: String(offset),
        AIHR_DB_PROCESS_ROLE: 'worker', AIHR_DB_POOL_MAX: '2', AUTH_PROVIDER: 'internal' },
    });
    let text = '';
    child.stdout.on('data', (chunk) => { text += String(chunk); });
    child.stderr.on('data', (chunk) => { text += String(chunk); });
    child.once('error', reject);
    child.once('close', (exit) => resolve({ code: exit, out: text }));
  });
  const after = await jobRuns();
  // One new run-log row, or the output says why there is none.
  if (after.length !== before.length + 1) throw new Error(`The nightly job wrote ${after.length - before.length} run-log rows (exit ${code}):\n${out}`);
  return { code, out, result: after[after.length - 1].result, outcome: after[after.length - 1].outcome };
}

async function jobRuns(): Promise<{ result: Record<string, number>; outcome: string }[]> {
  return Array.from(await owner.db.execute<{ result: Record<string, number>; outcome: string }>(
    sql`select result, outcome from job_run where job_key = 'review.sweep' order by ran_at, id`));
}

/** Whole rows of the tenant's tables, so "nothing changed" means no column of no row changed. */
export async function rowsOf(tenantId: string, tables: readonly string[]): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const table of tables) {
    out[table] = Array.from(await owner.db.execute<{ row: unknown }>(
      sql`select to_jsonb(t) as row from ${sql.identifier(table)} t where t.tenant_id = ${tenantId}::uuid order by t.id`)).map((r) => r.row);
  }
  return out;
}
