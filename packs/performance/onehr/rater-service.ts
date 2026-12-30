/** The rater's own page: the colleagues they were asked to rate, each one's state, and why writing is off. */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';
import { onehrPanel } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadCycle } from './review-access';
import { getOnehrFeedbackTx, raterEmploymentId } from './service';
import { openedPolicy } from './late-pass-store';
import { relationshipToMe, feedbackClosedMessage, windowDate } from './rater-model';
import type { Statement } from './model';

export type RaterColleague = {
  requestId: string; name: string; relationship: string; answered: number; total: number; submitted: boolean;
};

export async function getRaterPage(ctx: SessionContext, requestId: string) {
  return withPerformanceTenant(ctx, async (tx) => {
    // The card function answers only for the rater's own row; it throws for anyone else.
    const card = await getOnehrFeedbackTx(tx, ctx, requestId);
    const cycle = await loadCycle(tx, card.cycleId);
    const rows = await tx
      .select({
        requestId: onehrPanel.requestId,
        relationship: onehrPanel.relationship,
        value: sql<{ subject: string; statements: Statement[]; answers: Record<string, 'yes' | 'no'> | null; submitted: boolean }>`app.onehr_feedback_card(${onehrPanel.requestId})`,
      })
      .from(onehrPanel)
      .where(and(
        isNull(onehrPanel.archivedAt),
        sql`app.onehr_feedback_card(${onehrPanel.requestId})->>'cycleId' = ${card.cycleId}`,
        sql`exists(select 1 from employment e where e.id=${onehrPanel.peerEmploymentId} and app.is_self_person(e.person_id))`,
      ));
    const colleagues: RaterColleague[] = rows
      .map((r) => ({
        requestId: r.requestId,
        name: r.value.subject,
        relationship: relationshipToMe(r.relationship),
        answered: r.value.statements.filter((s) => r.value.answers?.[s.id]).length,
        total: r.value.statements.length,
        submitted: r.value.submitted,
      }))
      .sort((a, b) => Number(a.submitted) - Number(b.submitted) || a.name.localeCompare(b.name));

    // The 360 dates with the rater's own late pass, as assertFeedbackWindow reads them.
    const rater = await raterEmploymentId(tx, requestId);
    const window = (await openedPolicy(tx, ctx, card.cycleId, cycle.policy, ['f360'], rater ? [rater] : [])).windows.f360;
    const now = Date.now();
    let blocked: string | null = null;
    if (!['open', 'calibration'].includes(cycle.native.status)) blocked = "the review hasn't opened for feedback yet";
    else if (window?.opensAt && now < Date.parse(window.opensAt))
      blocked = `The ${cycle.native.name} review hasn't opened yet — it opens on ${windowDate(window.opensAt)}. Please wait patiently; you'll be able to give feedback then.`;
    else if (window?.closesAt && now >= Date.parse(window.closesAt)) blocked = feedbackClosedMessage(window.closesAt);

    return {
      card,
      relationship: colleagues.find((c) => c.requestId === requestId)?.relationship ?? '',
      colleagues,
      blocked,
      midMaxPct: cycle.policy.midMaxPct,
    };
  });
}
