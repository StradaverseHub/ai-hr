/** Operator-owned, one-pass maintenance only. Not an agent, app route or provider executor. */
import type {Tx} from '../db/client';
import {createMaintenanceDb,type MaintenanceDatabase} from '../db/maintenance-client';
import { sql } from 'drizzle-orm';
import { retireExpiredAiCustodyTx,expiredAiCustodyQueueSql } from '../core/ai-retention-maintenance';
import {expiredTerasChatQueueSql,retireExpiredTerasChatsTx} from '../core/teras-chat-expiry';
import {expiredChangeReviewQueueSql,retireExpiredChangeReviewsTx} from '../core/checkpoint/expiry';

export async function runAiRetentionTick(owner: MaintenanceDatabase) {
  return owner.db.transaction(async tx => {
    // The maintenance owner first proves physical database ownership and bounds statements. Never
    // run this aggregate with an app principal or bypass the same expired-only RLS policies.
    const result = await retireExpiredAiCustodyTx(tx as unknown as Tx);
    // AI Centre stored chats (migration 0952): expired chats are hard-deleted with their turns and task memory, in this
    // same owner transaction and after the custody tick. Their backlog joins the same signal.
    const chats = await retireExpiredTerasChatsTx(tx as unknown as Tx);
    // AI change review records (migration 9510, ADR 2026-12-14 AI-native rebuild, S3): prepared records past their
    // expiry close as expired and their sealed input goes, in this same owner transaction. Records stay as audit.
    const changeReviews = await retireExpiredChangeReviewsTx(tx as unknown as Tx);
    // The Executive Chairman's talent chats (migration 20300): gone six months after the last message, 500 a pass.
    await tx.execute(sql`select app.onehr_chair_chats_purge()`);
    const [queue] = await tx.execute<{ remaining: boolean; oldest_age_seconds: number | null }>(sql`with oldest as (
      ${expiredAiCustodyQueueSql()}
      union all ${expiredTerasChatQueueSql()}
      union all ${expiredChangeReviewQueueSql()}
    ) select exists(select 1 from oldest) as remaining,
      extract(epoch from now()-min(expires_at))::float8 as oldest_age_seconds from oldest`);
    if (!queue || typeof queue.remaining !== 'boolean' ||
      (queue.oldest_age_seconds !== null && (!Number.isFinite(queue.oldest_age_seconds) || queue.oldest_age_seconds < 0)) ||
      queue.remaining !== (queue.oldest_age_seconds !== null)) throw new Error('AI retention maintenance could not be confirmed.');
    return Object.freeze({ ...result, chats, changeReviews, backlog: queue.remaining, oldestExpiredAgeSeconds: queue.oldest_age_seconds });
  }, { isolationLevel: 'read committed' });
}
async function main() {
  // No DATABASE_URL fallback or synthetic tenant/admin session. Provisioning owns this credential.
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error('AI retention maintenance could not be confirmed.');
  const owner = createMaintenanceDb(url);
  try { console.log(JSON.stringify(await runAiRetentionTick(owner))); }
  finally { await owner.close(); }
}
if (process.argv[1]?.endsWith('ai-retention-runner.ts')) {
  main().catch(() => { console.error('AI retention maintenance could not be confirmed.'); process.exitCode = 1; });
}
