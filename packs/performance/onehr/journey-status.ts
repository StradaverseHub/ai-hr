/**
 * What the left list and the tabs say about each part: how much is filled in, of how much. One read per
 * table for the whole worklist, never one per person. A draft is private to its author, so only the
 * reader's own reviews are counted.
 */
import { and, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';
import { assessmentDraft, onehrPlan } from '@/db/schema';
import type { SessionContext, Tx } from '@/db/client';
import { assessmentDraftSchema, type AssessmentDraft } from './journey-model';
import type { competencySchema, kpiSchema } from './model';

export type PartCount={answered:number;total:number};
type Kpis=z.infer<typeof kpiSchema>[];
type Competencies=z.infer<typeof competencySchema>[];

/** KPI results: a line counts once HR owns it, it is submitted (not a line added since), checked in, or has a figure in the draft. */
export function kpiCount(kpis:Kpis,submitted:boolean,draft?:AssessmentDraft):PartCount {
  const filled=new Set(draft?.kind==='results'?draft.lines.filter(l=>l.actual!=null).map(l=>l.id):[]);
  return {answered:kpis.filter(k=>k.hrOwned||submitted&&!k.addedOpen||k.checkIn||k.actual!=null||filled.has(k.id)).length,total:kpis.length};
}
/** Competency self-assessment: a statement counts once it is answered, in the draft or for good. */
export function competencyCount(rows:Competencies,draft?:AssessmentDraft):PartCount {
  const answers=draft?.kind==='competency_self'?draft.answers:{};
  return {answered:rows.filter(c=>c.self||answers[c.id]?.answer).length,total:rows.length};
}

export type StatusRow={reviewId:string;employmentId:string;self:boolean;planYear:number|null};
export type WorkspaceStatus={plan(employmentId:string,year:number|null):string|null;draft(reviewId:string,kind:'results'|'competency_self'):AssessmentDraft|undefined};

export async function workspaceStatusTx(tx:Tx,ctx:SessionContext,rows:StatusRow[]):Promise<WorkspaceStatus> {
  const planned=rows.filter(r=>r.planYear!=null),own=rows.filter(r=>r.self).map(r=>r.reviewId);
  const plans=planned.length?await tx.select({employmentId:onehrPlan.employmentId,year:onehrPlan.planYear,status:onehrPlan.status}).from(onehrPlan)
    .where(and(inArray(onehrPlan.employmentId,[...new Set(planned.map(r=>r.employmentId))]),inArray(onehrPlan.planYear,[...new Set(planned.map(r=>r.planYear!))]))):[];
  const drafts=own.length&&ctx.userId?await tx.select({reviewId:assessmentDraft.reviewId,kind:assessmentDraft.kind,payload:assessmentDraft.payload}).from(assessmentDraft)
    .where(and(inArray(assessmentDraft.reviewId,own),eq(assessmentDraft.actorUserId,ctx.userId),inArray(assessmentDraft.kind,['results','competency_self']))):[];
  const planOf=new Map(plans.map(p=>[`${p.employmentId}.${p.year}`,p.status]));
  const draftOf=new Map(drafts.map(d=>[`${d.reviewId}.${d.kind}`,assessmentDraftSchema.safeParse(d.payload).data]));
  return {plan:(id,year)=>planOf.get(`${id}.${year}`)??null,draft:(id,kind)=>draftOf.get(`${id}.${kind}`)};
}
