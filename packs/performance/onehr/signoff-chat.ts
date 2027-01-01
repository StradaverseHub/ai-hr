/**
 * The reply to "confirm & submit" typed in a review chat. It reads what is saved and writes nothing: the page opens the
 * confirmation the part's button opens, and the button's writer, with all its checks, runs on the person's Confirm.
 */
import type { SessionContext } from '../../../db/client';
import { shareBlocker } from './career-plan-model';
import { signOffCheck, type SignOffCheck } from './competency-journey-model';
import { getCompetencySelf } from './competency-self-service';
import { kpiSignOff } from './kpi-journey-model';
import { getKpiSelf } from './kpi-self-service';
import { ownClosed } from './own-closed';
import { feedbackLockedMessage, missingRemarkMessage, remarkReason } from './rater-model';
import type { getOnehrFeedback, getOnehrReview } from './service';
import { SIGN_OFF_SAY, signOffCommand, type SignOffPart } from './signoff-command-model';

export type SignOffTurn = { say: string; open: boolean };
type Review = NonNullable<Awaited<ReturnType<typeof getOnehrReview>>>;
type Feedback = Awaited<ReturnType<typeof getOnehrFeedback>>;

const fromCheck = (check: SignOffCheck): SignOffTurn =>
  check.already ? { say: check.done, open: false } : { say: check.ready ? SIGN_OFF_SAY.open : SIGN_OFF_SAY.check, open: true };

function careerTurn(view: Review): SignOffTurn {
  const plan = view.plans.find((p) => p.planYear === view.planYear);
  if (plan && plan.status !== 'draft') return { say: 'Your Career Plan is already shared with your manager and locked.', open: false };
  if (view.planLocked) return { say: 'Complete your KPI review and competency assessment first. Your development plan opens once those reviews are complete.', open: false };
  if (view.policy.kind !== 'year_end') return { say: "Your development goals open at year-end, so there's no plan to share yet.", open: false };
  const career = view.careerProfile?.career;
  const missing = plan && career ? shareBlocker(plan.goals, career, view.policy) : 'Nothing is saved in your Career Plan yet.';
  return missing ? { say: `${missing} If you have just typed it, choose Save draft first.`, open: false } : { say: SIGN_OFF_SAY.share, open: true };
}

const PARTS: readonly string[] = ['results', 'competency', 'career'] satisfies SignOffPart[];

/** Null when the words are not this person's sign-off command for the part they are on. */
export async function signOffTurn(ctx: SessionContext, view: Review, stage: string, message: string): Promise<SignOffTurn | null> {
  // The quarterly check-in has no sign-off, and a manager's confirmations keep their own words.
  if (!view.self || view.policy.kind === 'quarterly' || !PARTS.includes(stage) || !signOffCommand(message, stage as SignOffPart)) return null;
  // Past the part's date there is nothing to confirm.
  const shut = ownClosed(view, stage);
  if (shut) return { say: shut, open: false };
  if (stage === 'career') return careerTurn(view);
  if (stage === 'competency') {
    const own = await getCompetencySelf(ctx, view.reviewId);
    return own ? fromCheck(signOffCheck({ ...own, partsLeft: [] })) : { say: 'You have no competencies assigned this cycle.', open: false };
  }
  const own = await getKpiSelf(ctx, view.reviewId);
  if (own) return fromCheck(kpiSignOff(own));
  return view.resultsSubmitted ? { say: 'Your KPI results are submitted.', open: false } : { say: SIGN_OFF_SAY.check, open: true };
}

/** The same for one colleague's 360, read from the saved draft (the page saves it before it sends the words). */
export function feedbackSignOffTurn(card: Feedback, draft: { answers: Record<string, 'yes' | 'no'>; remark: string }, midMaxPct: number, message: string): SignOffTurn | null {
  if (!signOffCommand(message, 'feedback', card.subject)) return null;
  if (card.submitted) return { say: feedbackLockedMessage(card.subject), open: false };
  if (card.closed || card.frozen) return { say: `Your feedback on ${card.subject} is closed. You can still look through it.`, open: false };
  const { answers } = draft;
  const open = card.statements.filter((s) => !answers[s.id]).length;
  if (open || !card.statements.length) return { say: open ? `Answer the ${open} behaviour${open === 1 ? '' : 's'} still open for ${card.subject}.` : `Mark each behaviour for ${card.subject} on the card first.`, open: false };
  const reason = remarkReason(card.statements, answers, midMaxPct);
  if (reason && !draft.remark.trim()) {
    const why = missingRemarkMessage(reason, card.subject);
    return { say: `${why[0].toUpperCase()}${why.slice(1)}.`, open: false };
  }
  return { say: SIGN_OFF_SAY.open, open: true };
}
