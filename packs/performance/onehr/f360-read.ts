import { and, eq, inArray, isNull, isNotNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { employment, onehrCycle, onehrPanel, onehrReview, peerFeedbackRequest, person, reviewCycle } from '../../../db/schema';
import { F360_HIDDEN_WORDS, f360Hidden } from './access-rules';
import type { loadAccess } from './access-store';
import { currentPrincipleComments } from './framework-model';
import { minimumRaters, type Policy, type Statement } from './model';
import { panelMembers } from './panel-membership';

export type F360PanelRow = {
  requestId: string; name: string; relationship: string; submitted: boolean; resubmit: boolean;
};
export type F360Rater = {
  /** "Rater N": one number for the page and both downloads. */
  number: number;
  answers: Record<string, 'yes' | 'no'>;
  remark: string;
  comments: Record<string, string>;
  /** Who gave it: filled for the super admin and nobody else. */
  who: { requestId: string; name: string; relationship: string; employmentId: string } | null;
};
export type F360Review = {
  reviewId: string; employmentId: string; subject: string; statements: Statement[];
  /** Why what raters gave is not shown, or null. While set, `raters` is empty and was never read. */
  hidden: string | null;
  panel: F360PanelRow[];
  raters: F360Rater[];
};

const uuids = (ids: string[]) => sql`array[${sql.join(ids.map((id) => sql`${id}`), sql`, `)}]::uuid[]`;

/** The one reader of 360 feedback for admins: the result page, the rater page and both downloads.
 *  A review the viewer may not open (their own included) is not returned. */
export async function readF360(
  tx: Tx, access: Awaited<ReturnType<typeof loadAccess>>, reviewIds: string[],
): Promise<F360Review[]> {
  if (!reviewIds.length) return [];
  const rows = (await tx
    .select({
      reviewId: onehrReview.reviewId, employmentId: onehrReview.employmentId, grade: onehrReview.grade,
      statements: onehrReview.statements, policy: onehrCycle.policy, status: reviewCycle.status, subject: person.fullName,
    })
    .from(onehrReview)
    .innerJoin(onehrCycle, eq(onehrCycle.cycleId, onehrReview.cycleId))
    .innerJoin(reviewCycle, eq(reviewCycle.id, onehrReview.cycleId))
    .innerJoin(employment, eq(employment.id, onehrReview.employmentId))
    .innerJoin(person, eq(person.id, employment.personId))
    .where(inArray(onehrReview.reviewId, reviewIds)))
    .filter((r) => access.adminFor(r.employmentId, 'f360.read'));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.reviewId);

  const members = (await tx.select().from(panelMembers(tx, ids))).filter((m) => !m.archivedAt);
  const names = new Map(members.length
    ? (await tx.select({ id: peerFeedbackRequest.id, name: peerFeedbackRequest.peerName })
      .from(peerFeedbackRequest)
      .where(inArray(peerFeedbackRequest.id, members.map((m) => m.requestId)))).map((r) => [r.id, r.name] as const)
    : []);
  const released = new Set(access.isSuper ? ids : (await tx.execute<{ id: string }>(sql`
    select id from unnest(${uuids(ids)}) as id where coalesce(app.onehr_result_360_visible(id), false)`))
    .map((r) => r.id));

  // Grouped once: a download reads a whole cycle.
  const byReview = new Map<string, typeof members>();
  const byRequest = new Map<string, (typeof members)[number]>();
  for (const m of members) {
    byRequest.set(m.requestId, m);
    const group = byReview.get(m.reviewId);
    if (group) group.push(m);
    else byReview.set(m.reviewId, [m]);
  }

  const reviews: F360Review[] = rows.map((row) => {
    const mine = byReview.get(row.reviewId) ?? [];
    const policy = row.policy as Policy;
    const closesAt = policy.windows.f360?.closesAt;
    const hidden = f360Hidden({
      isSuper: access.isSuper,
      cycleActive: row.status === 'open' || row.status === 'calibration',
      windowClosed: !!closesAt && Date.now() >= Date.parse(closesAt),
      liveReopen: mine.some((m) => !!m.resetAt && !m.submittedAt),
      // No late-pass reader here yet: until the result is frozen, anyone still to submit counts as holding one.
      pendingLatePass: !released.has(row.reviewId) && mine.some((m) => !m.submittedAt),
      submitted: mine.filter((m) => !!m.submittedAt).length,
      minimum: minimumRaters(row.grade, policy),
    });
    return {
      reviewId: row.reviewId, employmentId: row.employmentId, subject: row.subject,
      statements: row.statements as Statement[],
      hidden: hidden ? F360_HIDDEN_WORDS[hidden] : null,
      panel: mine
        .map((m) => ({
          requestId: m.requestId, name: names.get(m.requestId) ?? '', relationship: m.relationship,
          submitted: !!m.submittedAt, resubmit: !!m.resetAt && !m.submittedAt,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      raters: [],
    };
  });

  const open = new Map(reviews.filter((r) => !r.hidden).map((r) => [r.reviewId, r]));
  if (!open.size) return reviews;
  const add = (reviewId: string, rater: Omit<F360Rater, 'number'>) => {
    const review = open.get(reviewId);
    review?.raters.push({ number: review.raters.length + 1, ...rater });
  };

  if (access.isSuper) {
    const given = await tx.select().from(onehrPanel)
      .where(and(inArray(onehrPanel.reviewId, [...open.keys()]), isNotNull(onehrPanel.submittedAt), isNull(onehrPanel.archivedAt)))
      .orderBy(onehrPanel.reviewId, onehrPanel.raterRank);
    for (const g of given) {
      const member = byRequest.get(g.requestId);
      if (!member) continue;
      add(g.reviewId, {
        answers: (g.answers ?? {}) as F360Rater['answers'], remark: g.remark.trim(),
        comments: currentPrincipleComments(open.get(g.reviewId)!.statements, g.principleComments),
        who: {
          requestId: g.requestId, name: names.get(g.requestId) ?? '', relationship: member.relationship,
          employmentId: member.peerEmploymentId,
        },
      });
    }
  } else {
    const given = await tx.execute<{ review_id: string; answers: F360Rater['answers']; remark: string; comments: Record<string, string> }>(
      sql`select * from app.onehr_360_raters(${uuids([...open.keys()])})`);
    for (const g of given) add(g.review_id, { answers: g.answers, remark: g.remark, comments: g.comments, who: null });
  }
  return reviews;
}
