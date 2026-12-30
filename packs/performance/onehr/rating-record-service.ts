import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { assessmentRatingRecord, onehrCalibration, onehrCalibrationEntry, onehrCycle, performanceReview, person, reviewCycle } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { onehrEmployment } from './employment-projection';
import { policySchema } from './model';
import { onehrLabel } from './person-labels';
import { ratingRecordSnapshotSchema, withoutFeedback, type RatingRecord } from './rating-record-model';
const filter=z.string().trim().max(300).transform(s=>s||undefined).optional();
const filtersSchema=z.object({company:filter,department:filter,businessGroup:filter});
export type RatingRecordFilters=z.input<typeof filtersSchema>;
async function cycleFor(tx:Tx,cycleId:string){
 z.uuid().parse(cycleId);
 const [cycle]=await tx.select({id:reviewCycle.id,name:reviewCycle.name,status:reviewCycle.status,policy:onehrCycle.policy}).from(reviewCycle).innerJoin(onehrCycle,eq(onehrCycle.cycleId,reviewCycle.id)).where(and(eq(reviewCycle.id,cycleId),sql`app.onehr_cycle_admin(${reviewCycle.id})`));
 if(!cycle)throw Error('Performance administrator access is required.');return cycle;
}
// The app role has no direct read of the record: who is asking decides what each row shows (app.onehr_rating_records, 12140).
const recordsOf=(cycleId:string)=>sql`app.onehr_rating_records(${cycleId}::uuid) rr`;
function scope(filters:ReturnType<typeof filtersSchema.parse>){
 return and(filters.company?sql`rr.snapshot->>'company'=${filters.company}`:undefined,filters.department?sql`rr.snapshot->>'department'=${filters.department}`:undefined,filters.businessGroup?sql`rr.snapshot->>'businessGroup'=${filters.businessGroup}`:undefined);
}
function recordsQuery(tx:Tx,cycleId:string,filters:ReturnType<typeof filtersSchema.parse>){
 return tx.select({reviewId:sql<string>`rr.review_id`,snapshot:sql<unknown>`rr.snapshot`,lastEvent:sql<string>`rr.last_event`,recordedAt:sql<Date|null>`rr.recorded_at`.mapWith(assessmentRatingRecord.recordedAt),frozenAt:sql<Date|null>`rr.frozen_at`.mapWith(assessmentRatingRecord.frozenAt)}).from(recordsOf(cycleId))
  .where(scope(filters)).orderBy(sql`rr.snapshot->>'name'`,sql`rr.review_id`);
}
/**
 * The records as this reader may see them, for the page and the file alike. The database says who reads a record whole
 * (it returns the time to nobody else) and who may open the 360 (app.onehr_result_360_visible); the cycle's own 360
 * window has to be over as well. A band the lock filled in is listed in `defaults`.
 */
async function forReader(tx:Tx,cycle:Awaited<ReturnType<typeof cycleFor>>,rows:Awaited<ReturnType<typeof recordsQuery>>):Promise<RatingRecord[]>{
 if(!rows.length)return [];
 const ids=sql.join(rows.map(r=>sql`${r.reviewId}::uuid`),sql`, `);
 const entries=await tx.select({reviewId:onehrCalibrationEntry.reviewId,tier:onehrCalibration.tier,performance:onehrCalibrationEntry.performance,potential:onehrCalibrationEntry.potential,originalPotential:onehrCalibrationEntry.originalPotential,potentialPinned:onehrCalibrationEntry.potentialPinned,performanceFrom:onehrCalibrationEntry.performancePinSource,potentialFrom:onehrCalibrationEntry.potentialPinSource})
  .from(onehrCalibrationEntry).innerJoin(onehrCalibration,eq(onehrCalibration.id,onehrCalibrationEntry.sessionId)).where(and(eq(onehrCalibration.cycleId,cycle.id),sql`${onehrCalibrationEntry.reviewId} in (${ids})`));
 const visible=new Map((await tx.execute<{id:string;ok:boolean}>(sql`select r.id,app.onehr_result_360_visible(r.id) as ok from unnest(array[${ids}]) r(id)`)).map(r=>[r.id,r.ok]));
 const closesAt=policySchema.parse(cycle.policy).windows.f360?.closesAt,over=!['open','calibration'].includes(cycle.status)||!!closesAt&&Date.now()>=Date.parse(closesAt);
 const moved=new Map<string,Set<string>>(),defaults=new Map<string,string[]>();
 for(const e of entries){
  if(e.potential&&!e.potentialPinned&&e.potential!==e.originalPotential)moved.set(e.reviewId,(moved.get(e.reviewId)??new Set()).add(e.tier));
  const filled=[e.performance&&e.performanceFrom==='default'?`${e.tier}.performance`:null,e.potential&&e.potentialFrom==='default'?`${e.tier}.potential`:null].filter(v=>v!==null);
  if(filled.length)defaults.set(e.reviewId,[...(defaults.get(e.reviewId)??[]),...filled]);
 }
 return rows.map(r=>{
  const snapshot=ratingRecordSnapshotSchema.parse(r.snapshot),whole=r.recordedAt!==null;
  return {...r,lastEvent:whole?r.lastEvent:'',snapshot:whole||over&&visible.get(r.reviewId)===true?snapshot:withoutFeedback(snapshot,moved.get(r.reviewId)??new Set()),defaults:defaults.get(r.reviewId)??[]};
 });
}
async function managersOf(tx:Tx,cycleId:string){
 const rows=await tx.select({reviewId:performanceReview.id,managerId:performanceReview.reviewerEmploymentId,name:sql<string|null>`coalesce(${person.fullName},${onehrLabel.fullName(performanceReview.reviewerEmploymentId)})`,code:onehrEmployment.employeeCode})
  .from(performanceReview).leftJoin(onehrEmployment,eq(onehrEmployment.id,performanceReview.reviewerEmploymentId)).leftJoin(person,eq(person.id,onehrEmployment.personId)).where(eq(performanceReview.cycleId,cycleId));
 return new Map(rows.filter(r=>r.managerId).map(r=>[r.reviewId,{name:r.name??'not available',code:r.code??(r.name?null:'not available')}]));
}
export async function getAssessmentRatingRecords(ctx:SessionContext,cycleId:string,raw:RatingRecordFilters={},page=1){
 const filters=filtersSchema.parse(raw);z.number().int().min(1).max(100000).parse(page);
 return withPerformanceTenant(ctx,async tx=>{
  const cycle=await cycleFor(tx,cycleId);
  const [count]=await tx.select({value:sql<number>`count(*)::integer`}).from(recordsOf(cycleId)).where(scope(filters));
  const currentPage=Math.min(page,Math.max(1,Math.ceil(count.value/50)));
  const rows=await recordsQuery(tx,cycleId,filters).limit(50).offset((currentPage-1)*50);
  const options=await tx.selectDistinct({company:sql<string>`rr.snapshot->>'company'`,department:sql<string|null>`rr.snapshot->>'department'`,businessGroup:sql<string|null>`rr.snapshot->>'businessGroup'`}).from(recordsOf(cycleId));
  const [missing]=await tx.execute<{value:number}>(sql`select count(*)::integer value from performance_onehr_review r join app.onehr_employment e on e.id=r.employment_id and e.tenant_id=r.tenant_id join company co on co.id=e.company_id and co.tenant_id=e.tenant_id left join company bg on bg.id=co.parent_company_id and bg.tenant_id=e.tenant_id
   where r.cycle_id=${cycleId}::uuid and r.tenant_id=app.current_tenant_id() and app.onehr_admin(r.company_id) and app.onehr_admin(e.company_id) and not app.is_self_person(e.person_id)
   and r.review_id not in (select rr.review_id from app.onehr_rating_records(${cycleId}::uuid) rr)
   and r.review_id not in (select p.review_id from app.onehr_panel_party_reviews(${cycleId}::uuid) p)
   and app.assessment_review_participates(r.review_id)
   and (jsonb_array_length(r.kpis)>0 or jsonb_array_length(r.competencies)>0 or r.review_id in (select p.review_id from app.onehr_panel_members() p where p.archived_at is null))
   and (${filters.company??null}::text is null or co.legal_name=${filters.company??null}) and (${filters.businessGroup??null}::text is null or coalesce(bg.legal_name,co.legal_name)=${filters.businessGroup??null})
   and (${filters.department??null}::text is null or exists(select 1 from app.onehr_assignment a join department d on d.id=a.department_id and d.tenant_id=a.tenant_id where a.employment_id=e.id and a.superseded_at is null and a.valid_from<=(now() at time zone 'Asia/Kuala_Lumpur')::date and (a.valid_to is null or a.valid_to>(now() at time zone 'Asia/Kuala_Lumpur')::date) and d.name=${filters.department??null}))`);
  return {cycle:{id:cycle.id,name:cycle.name,status:cycle.status},filters,page:currentPage,total:count.value,missing:missing?.value??0,options,rows:await forReader(tx,cycle,rows)};
 });
}
export async function captureAssessmentRatingRecords(ctx:SessionContext,cycleId:string,raw:RatingRecordFilters={}){
 const f=filtersSchema.parse(raw);
 return withPerformanceTenant(ctx,async tx=>{
  await cycleFor(tx,cycleId);
  const [r]=await tx.execute<{captured:number}>(sql`select app.assessment_rating_records_capture(${cycleId}::uuid,${f.company??null}::text,${f.department??null}::text,${f.businessGroup??null}::text) as captured`);
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'onehr',aggregateId:cycleId,eventType:'onehr.rating-records-captured',actor:actorOf(ctx),payload:{captured:r.captured,filters:f}});
  return r.captured;
 });
}
/** Every record this reader may see, with each person's line manager and the organisation columns their scope makes pointless. */
export async function ratingRecordsTx(tx:Tx,cycleId:string,filters:ReturnType<typeof filtersSchema.parse>=filtersSchema.parse({})){
 const cycle=await cycleFor(tx,cycleId),managers=await managersOf(tx,cycleId),records=(await forReader(tx,cycle,await recordsQuery(tx,cycleId,filters))).map(r=>({...r,manager:managers.get(r.reviewId)??null}));
 const [covers]=await tx.execute<{units:number;groups:number}>(sql`select count(*)::integer as units,count(distinct coalesce(c.parent_company_id,c.id))::integer as groups from company c where c.tenant_id=app.current_tenant_id() and app.onehr_admin(c.id)`);
 const omit=[...(covers&&covers.groups===1?['Business group']:[]),...(covers&&covers.units===1?['Business unit']:[])];
 return {cycle,managers,records,omit};
}
export async function exportAssessmentRatingRecords(ctx:SessionContext,cycleId:string,raw:RatingRecordFilters={}){
 const filters=filtersSchema.parse(raw);
 return withPerformanceTenant(ctx,async tx=>{
  const {cycle,managers,records,omit}=await ratingRecordsTx(tx,cycleId,filters);
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'onehr',aggregateId:cycleId,eventType:'onehr.rating-records-exported',actor:actorOf(ctx),payload:{people:records.length,filters}});
  return {cycle:cycle.name,records,omit,scope:Object.entries(filters).filter(([,v])=>v).map(([k,v])=>`${k}: ${v}`).join('; ')||'All companies within your Performance administration scope',generatedAt:new Date()};
 });
}
