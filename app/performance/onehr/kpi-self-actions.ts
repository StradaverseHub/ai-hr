'use server';
import { addPerformanceAttachment } from '@/core/performance';
import { getSession } from '@/lib/session';
import { askKpiAgent, type KpiAgentReply } from '@/packs/performance/onehr/kpi-self-chat';
import { publicErrorMessage } from '@/lib/public-error';
import {
  getKpiSelf, saveKpiSelf, submitKpiSelf,
  type KpiGuard, type KpiInput, type KpiKept, type Refused,
} from '@/packs/performance/onehr/kpi-self-service';
import { removeAssessmentEvidenceFile } from '@/packs/performance/onehr/service';
import { revalidateAssessmentWorkspace } from '../workspace-revalidation';

const refused = (error: unknown): Refused => ({ ok: false, error: publicErrorMessage(error) });

/** What is saved now, after a file is added or taken off. */
async function current(reviewId: string): Promise<KpiKept> {
  const data = await getKpiSelf(await getSession(), reviewId);
  return data ? { ok: true, data } : { ok: false, error: 'Assessment not found or access has been removed.' };
}

export async function saveKpiSelfAction(reviewId: string, guard: KpiGuard, input: KpiInput): Promise<KpiKept> {
  try { return await saveKpiSelf(await getSession(), reviewId, guard, input); } catch (error) { return refused(error); }
}

/** The person's own Confirm & submit. Nothing else calls it. */
export async function submitKpiSelfAction(reviewId: string, guard: KpiGuard): Promise<KpiKept> {
  try {
    const done = await submitKpiSelf(await getSession(), reviewId, guard);
    if (done.ok) revalidateAssessmentWorkspace();
    return done;
  } catch (error) { return refused(error); }
}

/** The same upload path and checks as the review page's form; no redirect, so what is typed stays. */
export async function addKpiFileAction(form: FormData): Promise<KpiKept> {
  try {
    const reviewId = String(form.get('reviewId') ?? ''), kpiId = String(form.get('kpiId') ?? ''), file = form.get('file');
    if (!(file instanceof File) || !kpiId) return { ok: false, error: 'Choose a file to attach.' };
    await addPerformanceAttachment(await getSession(), {
      reviewId, kpiId, stageKind: null, fileName: file.name, mimeType: file.type || 'application/octet-stream',
      content: Buffer.from(await file.arrayBuffer()),
    });
    return await current(reviewId);
  } catch (error) { return refused(error); }
}

export async function removeKpiFileAction(reviewId: string, attachmentId: string): Promise<KpiKept> {
  try {
    await removeAssessmentEvidenceFile(await getSession(), reviewId, attachmentId);
    return await current(reviewId);
  } catch (error) { return refused(error); }
}

/** Words typed to the agent on the KPI part. It never submits. */
export async function askKpiAgentAction(reviewId: string, revision: number | null, words: string): Promise<KpiAgentReply> {
  try { return await askKpiAgent(await getSession(), reviewId, revision, words); } catch (error) { return refused(error); }
}
