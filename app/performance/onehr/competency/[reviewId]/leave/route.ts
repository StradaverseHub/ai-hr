/**
 * What was still only on the competency card when the person left the page: ticks and remark, saved as they would have
 * been by Save. A page that is closing cannot wait for a server action, so the browser sends this one request by itself.
 * Same-origin only. It never submits.
 */
import { getSession } from '@/lib/session';
import { noticeUploadSameOrigin } from '@/lib/notice-upload-request';
import { saveCompetencyAnswers, saveCompetencyRemark } from '@/packs/performance/onehr/competency-self-service';

const MAX_BYTES = 64_000; // the browser's own limit for a request that outlives its page
const answer = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function POST(request: Request, { params }: { params: Promise<{ reviewId: string }> }) {
  if (!noticeUploadSameOrigin(request)) return answer(403);
  try {
    const ctx = await getSession(), { reviewId } = await params;
    const raw = await request.text();
    if (raw.length > MAX_BYTES) return answer(413);
    const left: unknown = JSON.parse(raw);
    if (typeof left !== 'object' || left === null) return answer(400);
    const { answers, remark } = left as { answers?: unknown; remark?: unknown };
    let kept = true;
    if (remark !== null && remark !== undefined) kept = (await saveCompetencyRemark(ctx, reviewId, remark)).ok;
    if (answers && Object.keys(answers).length) kept = (await saveCompetencyAnswers(ctx, reviewId, answers)).ok && kept;
    return answer(kept ? 204 : 409);
  } catch {
    return answer(400); // nobody is there to read a reason
  }
}
