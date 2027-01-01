/** Whether the person's own part still takes words: one answer for the chat's box, its replies and the typed sign-off. */
import { selfWindow } from './competency-self-world';
import { ownKpiWindow } from './kpi-self-service';
import { assertWindow } from './model';
import type { getOnehrReview } from './service';

/** Why the person's own part in this chat takes no more words, once its date has passed; null while it is open.
 * The writers check the same dates again inside each save. */
export function ownClosed(view: NonNullable<Awaited<ReturnType<typeof getOnehrReview>>>, stage: string): string | null {
  if (!view.self) return null;
  let note: string | null = null;
  if (stage === 'results') note = ownKpiWindow(view)?.note ?? null;
  // Something added after they submitted stays theirs to answer past the date.
  if (stage === 'competency' && view.competencyStatus === 'pending') note = selfWindow(view.policy, new Date())?.note ?? null;
  if (stage === 'career' && view.policy.kind === 'year_end') {
    try { assertWindow(view.policy, 'idp_self'); } catch (error) { note = (error as Error).message; }
  }
  return note ? `${note} You can still look through it.` : null;
}
