'use server';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import {
  getCompetencySelf, saveCompetencyAnswers, saveCompetencyRemark, submitCompetencySelf,
  type AnswersKept, type CompetencySelf, type Refused,
} from '@/packs/performance/onehr/competency-self-service';
import { askCompetencyAgent, type AgentReply } from '@/packs/performance/onehr/competency-self-chat';
import { revalidateAssessmentWorkspace } from '../workspace-revalidation';

const refused = (error: unknown): Refused => ({ ok: false, error: publicErrorMessage(error) });

export async function saveCompetencyAnswersAction(reviewId: string, answers: Record<string, 'yes' | 'no'>): Promise<AnswersKept> {
  try { return await saveCompetencyAnswers(await getSession(), reviewId, answers); } catch (error) { return refused(error); }
}

export async function saveCompetencyRemarkAction(reviewId: string, text: string): Promise<{ ok: true } | Refused> {
  try { return await saveCompetencyRemark(await getSession(), reviewId, text); } catch (error) { return refused(error); }
}

/** What is saved now: the pop-up checks this, never the page's own copy. */
export async function readCompetencySelfAction(reviewId: string): Promise<{ ok: true; journey: CompetencySelf | null } | Refused> {
  try { return { ok: true, journey: await getCompetencySelf(await getSession(), reviewId) }; } catch (error) { return refused(error); }
}

/** The person's own Confirm & submit. Nothing else calls it. */
export async function submitCompetencySelfAction(reviewId: string): Promise<{ ok: true } | Refused> {
  try {
    const done = await submitCompetencySelf(await getSession(), reviewId);
    if (done.ok) revalidateAssessmentWorkspace();
    return done;
  } catch (error) { return refused(error); }
}

export async function askCompetencyAgentAction(reviewId: string, revision: number | null, words: string): Promise<AgentReply> {
  try { return await askCompetencyAgent(await getSession(), reviewId, revision, words); } catch (error) { return refused(error); }
}
