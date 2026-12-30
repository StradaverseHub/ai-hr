import { eq } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';
import { onehrReview } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { loadAccess } from './access-store';
import { anonymousFeedbackReport, type AnonymousFeedbackReport } from './feedback-report';
import type { Statement } from './model';
import { readF360, type F360PanelRow } from './f360-read';

/** `who` carries a rater's name for the super admin and only "Rater N" for everyone else. */
export type F360Note = { who: string; remark: string; comments: Record<string, string> };
export type F360Result = {
  subject: string;
  cycleId: string;
  /** May open one rater's answers. */
  isSuper: boolean;
  panel: F360PanelRow[];
} & (
  | { hidden: string }
  | { hidden: null; report: Pick<AnonymousFeedbackReport, 'principles' | 'statements'>; notes: F360Note[] }
);

/** The admin's 360 result page for one person. */
export async function getF360Result(ctx: SessionContext, reviewId: string): Promise<F360Result> {
  return withPerformanceTenant(ctx, async (tx) => {
    const access = await loadAccess(tx, ctx);
    const [r] = await readF360(tx, access, [reviewId]);
    // Never one's own: the reader leaves it out, the super admin's included.
    if (!r) throw Error('Performance administrator access is required.');
    const [cycle] = await tx.select({ id: onehrReview.cycleId }).from(onehrReview).where(eq(onehrReview.reviewId, reviewId));
    const base = { subject: r.subject, cycleId: cycle.id, isSuper: access.isSuper, panel: r.panel };
    if (r.hidden !== null) return { ...base, hidden: r.hidden };
    return {
      ...base,
      hidden: null,
      report: anonymousFeedbackReport(r.statements, r.raters),
      notes: r.raters.map((n) => ({
        who: n.who ? `Rater ${n.number} · ${n.who.name}` : `Rater ${n.number}`, remark: n.remark, comments: n.comments,
      })),
    };
  });
}

export type F360RaterAnswers = {
  subject: string; number: number; name: string; relationship: string; remark: string;
  comments: Record<string, string>; statements: Statement[]; answers: Record<string, 'yes' | 'no'>;
};

/** One rater's answers: the super admin alone, never on their own record. */
export async function getF360Rater(ctx: SessionContext, reviewId: string, requestId: string): Promise<F360RaterAnswers> {
  return withPerformanceTenant(ctx, async (tx) => {
    const access = await loadAccess(tx, ctx);
    if (!access.isSuper) throw Error('Performance administrator access is required.');
    const [r] = await readF360(tx, access, [reviewId]);
    const rater = r?.raters.find((n) => n.who?.requestId === requestId);
    if (!r || !rater?.who) throw Error('Performance administrator access is required.');
    return {
      subject: r.subject, number: rater.number, name: rater.who.name, relationship: rater.who.relationship,
      remark: rater.remark, comments: rater.comments, statements: r.statements, answers: rater.answers,
    };
  });
}
