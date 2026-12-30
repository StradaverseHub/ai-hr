import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext,Tx } from '../../../db/client';
import { onehrCycle, onehrPlan, onehrReview, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { getOnehrReviewTx } from './service';
import { ownReleased, personalFeedback, personalPlan, personalTrend } from './personal-record-model';
import { ownReleasedBands } from './yearend-released-host';
import { bandFor, scoreKPI, policySchema, type FrozenResult } from './model';

type Card={performanceReleasedAt:string|null;potentialReleasedAt:string|null;feedbackReleasedAt:string|null;result:Pick<FrozenResult,'performance'|'potential'|'anonymousFeedback'>};

/** The one reader of a person's own record: theirs only, and only what has been released to them. It never projects
 * an overall 360 remark, a rater, a talent status, a remark from above the line manager, or a manager's figure,
 * rating, remark or competency call before the matching result is released. */
export async function getAssessmentPersonalRecord(ctx:SessionContext,reviewId:string,recordId?:string,planYear?:number) {return withPerformanceTenant(ctx,tx=>getAssessmentPersonalRecordTx(tx,ctx,reviewId,recordId,planYear));}
export async function getAssessmentPersonalRecordTx(tx:Tx,ctx:SessionContext,reviewId:string,recordId?:string,planYear?:number) {
 z.uuid().parse(reviewId);if(recordId&&recordId!=='current')z.uuid().parse(recordId);
 if(planYear!==undefined)z.number().int().min(1900).max(2200).parse(planYear);
 const data=await (async()=>{
  const [subject]=await tx.select({employmentId:onehrReview.employmentId}).from(onehrReview).where(and(eq(onehrReview.reviewId,reviewId),sql`exists(select 1 from employment e where e.id=${onehrReview.employmentId} and app.is_self_person(e.person_id))`));
  if(!subject)throw Error('This personal record is not assigned to you.');
  const rows=await tx.select({id:onehrReview.reviewId,name:reviewCycle.name,status:reviewCycle.status,periodEnd:reviewCycle.periodEnd,policy:onehrCycle.policy,card:sql<Card|null>`app.onehr_result_card(${onehrReview.reviewId})`})
   .from(onehrReview).innerJoin(reviewCycle,eq(reviewCycle.id,onehrReview.cycleId)).innerJoin(onehrCycle,eq(onehrCycle.cycleId,onehrReview.cycleId))
   .where(and(eq(onehrReview.employmentId,subject.employmentId),sql`${reviewCycle.status}<>'draft'`)).orderBy(desc(reviewCycle.periodEnd),asc(onehrReview.reviewId));
  const current=rows.find(r=>r.status!=='closed')??null;
  const yearOf=(r:typeof rows[number])=>Number(r.periodEnd.slice(0,4))+(policySchema.parse(r.policy).kind==='year_end'?1:0);
  const activeYear=current?yearOf(current):null;
  const plans=(await tx.select().from(onehrPlan).where(eq(onehrPlan.employmentId,subject.employmentId)).orderBy(desc(onehrPlan.planYear)))
   .map(p=>personalPlan(p,activeYear));
  // Where Year-End holds the cycle, its own release decides the bands; elsewhere the platform's stamps do.
  const yearEnd=await ownReleasedBands(tx,ctx,rows.map(r=>({key:r.id,periodEnd:r.periodEnd,kind:policySchema.parse(r.policy).kind})));
  const shown=(r:typeof rows[number])=>yearEnd.get(r.id)??{performance:r.card?.performanceReleasedAt?r.card.result.performance:null,potential:r.card?.potentialReleasedAt?r.card.result.potential:null};
  const history=rows.filter(r=>r.status==='closed'||(yearEnd.has(r.id)?Object.values(shown(r)).some(Boolean):r.card?.performanceReleasedAt||r.card?.potentialReleasedAt)).map(r=>({
   id:r.id,name:r.name,current:r.status!=='closed',
   ...shown(r),
   report:personalFeedback(r.card?.feedbackReleasedAt?r.card.result.anonymousFeedback??null:null),
   plan:plans.find(p=>p.planYear===yearOf(r))??null,
  }));
  const selection=recordId??(current?'current':history[0]?.id);
  const selected=selection==='current'?null:history.find(r=>r.id===selection)??null;
  if(recordId&&!(recordId==='current'?current:selected))throw Error('This record is not available.');
  const defaultPlan=plans.find(p=>p.planYear===Number(todayInKualaLumpur().slice(0,4)))??plans[0]??null;
  const selectedPlan=planYear===undefined?defaultPlan:plans.find(p=>p.planYear===planYear)??null;
  if(planYear!==undefined&&!selectedPlan)throw Error('This development plan is not available.');
  const currentOut=ownReleased(current?.card,current?yearEnd.get(current.id):undefined);
  return {currentId:current?.id??null,currentOut,selection,selected,history,plans,selectedPlan,trend:personalTrend(history)};
 })();
 const {currentOut:out,...record}=data;
 const v=record.currentId?await getOnehrReviewTx(tx,ctx,record.currentId):null;
 const reviewed=out.potential&&v?.competencyStatus==='reviewed';
 const allLocked=!!v?.kpis.length&&v.kpis.every(k=>k.locked);
 const privateResults=v?.drafts.find(d=>d.kind==='results')?.payload;
 const privateCompetencies=v?.drafts.find(d=>d.kind==='competency_self')?.payload;
 const current=v?{
  id:v.reviewId,name:v.cycle.name,planYear:v.planYear,
  kpis:v.kpis.map(k=>({id:k.id,title:k.title,weightBp:k.weightBp,unit:k.unit,actual:privateResults?.kind==='results'?privateResults.lines.find(l=>l.id===k.id)?.actual??k.actual:k.actual,note:privateResults?.kind==='results'?privateResults.lines.find(l=>l.id===k.id)?.note??k.note:k.note,locked:k.locked,approvedActual:out.performance&&k.locked?k.approvedActual:null,managerRemark:out.performance&&k.locked?k.moderationRemark:'',band:out.performance&&k.locked&&k.approvedActual!==null?bandFor(scoreKPI(k.approvedActual,k.scoring),k.scoring.mechanism==='A'?v.policy.aBands:v.policy.bBands.find(b=>b.companyId===v.companyId)!.minima):null})),
  allLocked,held:{performance:!out.performance,potential:!out.potential},performance:out.performance&&allLocked?v.managerPerformance:null,managerRemark:out.performance&&allLocked?v.managerRemark:'',ownRemark:v.selfRemark,
  competencyStatus:v.competencyStatus==='reviewed'&&!out.potential?'submitted' as const:v.competencyStatus,competencies:v.competencies.map(c=>({id:c.id,text:c.text,title:c.skillTitle??c.text,principle:c.principle,self:privateCompetencies?.kind==='competency_self'?privateCompetencies.answers[c.id]?.answer??c.self:c.self,manager:reviewed?c.manager:null})),
  competencyOwnSections:privateCompetencies?.kind==='competency_self'?privateCompetencies.sections??v.competencySelfSections:v.competencySelfSections,competencyManagerSections:reviewed?v.competencyManagerSections:{},
  competencyOwnRemark:privateCompetencies?.kind==='competency_self'?privateCompetencies.remark:v.competencySelfRemark,competencyManagerRemark:reviewed?v.competencyManagerRemark:'',
  report:personalFeedback(out.feedback?v.anonymousFeedback:null),plan:data.plans.find(p=>p.planYear===v.planYear)??null,
 }:null;
 return {...record,current};
}
