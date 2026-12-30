'use server';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { getOnehrReview } from '@/packs/performance/onehr/service';
import { readKpiSettingForm } from '@/packs/performance/onehr/setting-form-model';
import { checkKpisForPerson, finishKpisForPerson, setKpisForPerson } from '@/packs/performance/onehr/setting27-service';
import { revalidateAssessmentWorkspace } from '../workspace-revalidation';

type Outcome = { ok: true; revision: number } | { ok: false; error: string };

async function run(reviewId: string, write: (session: Awaited<ReturnType<typeof getSession>>) => Promise<unknown>): Promise<Outcome> {
  try {
    const session = await getSession();
    await write(session);
    revalidateAssessmentWorkspace();
    const view = await getOnehrReview(session, reviewId);
    if (!view) return { ok: false, error: 'Assessment not found or access has been removed.' };
    return { ok: true, revision: view.revision };
  } catch (error) { return { ok: false, error: publicErrorMessage(error) }; }
}

export async function setKpisForPersonAction(data: FormData): Promise<Outcome> {
  const reviewId = String(data.get('reviewId'));
  return run(reviewId, async session => {
    const view = await getOnehrReview(session, reviewId);
    if (!view) throw Error('Assessment not found or access has been removed.');
    await setKpisForPerson(session, reviewId, Number(data.get('revision')), readKpiSettingForm(data, view.reviewerEmploymentId));
  });
}

export async function checkKpisForPersonAction(reviewId: string, revision: number): Promise<Outcome> {
  return run(reviewId, session => checkKpisForPerson(session, reviewId, revision));
}

export async function finishKpisForPersonAction(reviewId: string, revision: number, remark: string): Promise<Outcome> {
  return run(reviewId, session => finishKpisForPerson(session, reviewId, revision, remark));
}
