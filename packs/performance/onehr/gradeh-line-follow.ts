/** A change of someone's HOD reaches the Grade H list in the same transaction. The rule is app.onehr_gradeh_hod_follow. */
import { sql } from 'drizzle-orm';
import { appendEvent, actorOf } from '../../../db/events';
import type { SessionContext, Tx } from '../../../db/client';

interface Followed { id: string; cycleId: string; employmentId: string; action: 'kept' | 'followed'; before: unknown; after: unknown }
export async function followGradehHods(tx: Tx, ctx: SessionContext,
  rows: ReadonlyArray<{ subjectEmploymentId: string; currentHodEmploymentId: string | null; nextHodEmploymentId: string | null }>): Promise<void> {
  const changes = rows.map((r) => ({ subject: r.subjectEmploymentId, old: r.currentHodEmploymentId, new: r.nextHodEmploymentId }));
  const [res] = [...await tx.execute<{ answer: Followed[] }>(sql`SELECT app.onehr_gradeh_hod_follow(${JSON.stringify(changes)}::text::jsonb) AS answer`)];
  for (const { id, ...payload } of res!.answer) {
    await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: id, eventType: 'onehr.gradeh_hod_followed', actor: actorOf(ctx), payload });
  }
}
