/** Employee projection only. This reader never resolves schedules or allocates another holiday. */
import {and,eq,gte,inArray,isNotNull,lte,asc,or,sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {sharedReadWindow,sharedSnapshotValue} from '../db/shared-read';
import {provenCompanyDatesTx} from './employment-company';
import {sharedCalendarWindowInputs,stagedHomeReads,type CalendarWindowInputs} from './calendar-window-inputs';
import {replacementHoliday,replacementHolidayRevision,replacementHolidayQueue,employment,person,holiday} from '../db/schema';
type HolidayProjection=Pick<typeof replacementHoliday.$inferSelect,'id'|'employmentId'|'companyId'|'sourceHolidayId'|'sourceDate'|'replacementDate'>;
export type ReplacementHolidayCalendarProjection=Omit<HolidayProjection,'replacementDate'>&{replacementDate:string};
/** One proof for both calendar overlays and HR review; a retained ledger date is not permission to
 * attach it to a different company or extend employment tenure. No history is changed by this read. */
export async function replacementHolidayProjectionCoverageTx(tx:Tx,rows:readonly Omit<HolidayProjection,'sourceHolidayId'>[]){
 return replacementCoverageFrom(rows,await provenCompanyDatesTx(tx,replacementProofPoints(rows)));
}
/** The dated company proof points the coverage reads: each retained row's source and replacement date. */
function replacementProofPoints(rows:readonly Omit<HolidayProjection,'sourceHolidayId'>[]){
 return rows.filter(row=>row.replacementDate).flatMap(row=>[row.sourceDate,row.replacementDate!].map(date=>({employmentId:row.employmentId,date})));
}
/** The coverage decision over a proof already read (by provenCompanyDatesTx, or by the bundled calendar window). */
function replacementCoverageFrom(rows:readonly Omit<HolidayProjection,'sourceHolidayId'>[],proof:ReadonlyMap<string,{companyId:string|null;reason:string|null}>){
 return new Map(rows.map(row=>{
  let reason:string|null=null;
  if(row.replacementDate)for(const date of [row.sourceDate,row.replacementDate]){const coverage=proof.get(`${row.employmentId}|${date}`);reason=coverage?.reason??(coverage?.companyId===row.companyId?null:'assignment_company_changed');if(reason)break;}
  return [row.id,reason] as const;
 }));
}
/** The same retained, company-covered projection used by the calendar, with its evidence identities: the replacement dates inside the
 * window. No schedules or replacement allocation are evaluated by this reader. */
export async function replacementHolidayCalendarProjectionsTx(tx:Tx,p:{employmentIds:readonly string[];startDate:string;endDate:string},pre?:CalendarWindowInputs|null):Promise<ReplacementHolidayCalendarProjection[]>{
 return (await replacementHolidayMovesTx(tx,p,pre)).filter(row=>row.replacementDate>=p.startDate&&row.replacementDate<=p.endDate);
}
/** 274894d1 — those, and the public holidays inside the window that were given a date outside it: what decides whether a rest day or the
 * public holiday on it counts (lib/day-type.ts). The same one statement and proof, for every reader of either. */
export async function replacementHolidayMovesTx(tx:Tx,p:{employmentIds:readonly string[];startDate:string;endDate:string},pre?:CalendarWindowInputs|null):Promise<ReplacementHolidayCalendarProjection[]>{
 if(!p.employmentIds.length)return [];
 // Rows already read for this transaction, employment and a window around this one (core/calendar-window-inputs.ts):
 // this reader's own predicate and order over them, and its own coverage over their own proof.
 const own=p.employmentIds.length===1?p.employmentIds[0]:null;
 const answered=own&&pre?.answers(tx,own,p.startDate,p.endDate)?preloadedReplacementProjections(pre,p.startDate,p.endDate):null;
 if(answered)return answered;
 // Each row's inclusion and coverage depend on that row alone: inside a shared snapshot with a declared wider window
 // for this one employment (db/shared-read.ts), read the window once and slice it, keeping the order.
 const wide=p.employmentIds.length===1?sharedReadWindow(tx,p.employmentIds[0],p.startDate,p.endDate):null;
 if(wide){
  const employmentId=p.employmentIds[0];
  if(!stagedHomeReads()){
   const inputs=await sharedCalendarWindowInputs(tx,employmentId,wide).catch(()=>null);
   const shared=inputs?.answers(tx,employmentId,p.startDate,p.endDate)?preloadedReplacementProjections(inputs,p.startDate,p.endDate):null;
   if(shared)return shared;
  }
  const all=await sharedSnapshotValue(tx,'replacementHolidayCalendar|'+employmentId+'|'+wide.from+'|'+wide.to,
   ()=>replacementHolidayCalendarProjectionsForWindowTx(tx,{employmentIds:[employmentId],startDate:wide.from,endDate:wide.to})).catch(()=>null);
  if(all)return structuredClone(all.filter(row=>touches(row,p.startDate,p.endDate)));
 }
 return replacementHolidayCalendarProjectionsForWindowTx(tx,p);
}
/** replacementHolidayCalendarProjectionsForWindowTx over one window's rows: the same rows (its predicate on the window's
 *  ordered rows), the same coverage over the same proof points. Null when a point's proof is missing, where the live
 *  proof read would refuse: that request reads live. */
function preloadedReplacementProjections(w:CalendarWindowInputs,startDate:string,endDate:string):ReplacementHolidayCalendarProjection[]|null{
 const rows=w.replacements.filter(row=>touches(row,startDate,endDate)).map(row=>({...row}));
 const points=replacementProofPoints(rows);
 if(!points.every(point=>w.proofs.has(`${point.employmentId}|${point.date}`)))return null;
 const coverage=replacementCoverageFrom(rows,w.proofs);
 return rows.flatMap(row=>!coverage.get(row.id)&&row.replacementDate?[{...row,replacementDate:row.replacementDate}]:[]);
}
const touches=(row:{sourceDate:string;replacementDate:string|null},from:string,to:string)=>row.replacementDate!==null&&(row.replacementDate>=from&&row.replacementDate<=to||row.sourceDate>=from&&row.sourceDate<=to);
async function replacementHolidayCalendarProjectionsForWindowTx(tx:Tx,p:{employmentIds:readonly string[];startDate:string;endDate:string}):Promise<ReplacementHolidayCalendarProjection[]>{
 const rows=await tx.select({id:replacementHoliday.id,employmentId:replacementHoliday.employmentId,companyId:replacementHoliday.companyId,sourceHolidayId:replacementHoliday.sourceHolidayId,sourceDate:replacementHoliday.sourceDate,replacementDate:replacementHoliday.replacementDate}).from(replacementHoliday).where(and(inArray(replacementHoliday.employmentId,[...p.employmentIds]),isNotNull(replacementHoliday.replacementDate),
  or(and(gte(replacementHoliday.replacementDate,p.startDate),lte(replacementHoliday.replacementDate,p.endDate)),and(gte(replacementHoliday.sourceDate,p.startDate),lte(replacementHoliday.sourceDate,p.endDate))))).orderBy(asc(replacementHoliday.employmentId),asc(replacementHoliday.replacementDate),asc(replacementHoliday.id));
 const coverage=await replacementHolidayProjectionCoverageTx(tx,rows);
 return rows.flatMap(row=>!coverage.get(row.id)&&row.replacementDate?[{...row,replacementDate:row.replacementDate}]:[]);
}
export async function replacementHolidayDatesByEmployment(tx:Tx,p:{employmentIds:readonly string[];startDate:string;endDate:string},pre?:CalendarWindowInputs|null){
 const out=new Map<string,Set<string>>();
 for(const row of await replacementHolidayCalendarProjectionsTx(tx,p,pre)){
  const dates=out.get(row.employmentId)??new Set<string>();dates.add(row.replacementDate);out.set(row.employmentId,dates);
 }
 return out;
}
export function listReplacementHolidays(ctx:SessionContext,p:{companyIds?:readonly string[];employmentId?:string;from?:string;to?:string}={}){
 return withTenant(ctx,tx=>tx.select().from(replacementHoliday).where(and(p.companyIds?inArray(replacementHoliday.companyId,[...p.companyIds]):undefined,p.employmentId?eq(replacementHoliday.employmentId,p.employmentId):undefined,p.from?gte(replacementHoliday.sourceDate,p.from):undefined,p.to?lte(replacementHoliday.sourceDate,p.to):undefined)).orderBy(asc(replacementHoliday.sourceDate),asc(replacementHoliday.employmentId),asc(replacementHoliday.id)));
}
export function replacementHolidayHistory(ctx:SessionContext,id:string){return withTenant(ctx,tx=>tx.select().from(replacementHolidayRevision).where(eq(replacementHolidayRevision.allocationId,id)).orderBy(asc(replacementHolidayRevision.createdAt),asc(replacementHolidayRevision.id)));}
export function replacementHolidayCalendarNotes(ctx:SessionContext,p:{employmentId:string;from:string;to:string}){
 return withTenant(ctx,async tx=>{const rows=await tx.select().from(replacementHoliday).where(and(eq(replacementHoliday.employmentId,p.employmentId),isNotNull(replacementHoliday.replacementDate),gte(replacementHoliday.replacementDate,p.from),lte(replacementHoliday.replacementDate,p.to))).orderBy(asc(replacementHoliday.replacementDate),asc(replacementHoliday.id));const coverage=await replacementHolidayProjectionCoverageTx(tx,rows);return rows.filter(row=>!coverage.get(row.id));});
}

export function replacementHolidayReviewRows(ctx:SessionContext,companyId:string){
 return withTenant(ctx,async tx=>{
  const rows=await tx.select({allocation:replacementHoliday,name:person.fullName,employeeCode:employment.employeeCode,currentSourceDate:holiday.holidayDate}).from(replacementHoliday).innerJoin(employment,eq(employment.id,replacementHoliday.employmentId)).innerJoin(person,eq(person.id,employment.personId)).innerJoin(holiday,eq(holiday.id,replacementHoliday.sourceHolidayId)).where(eq(replacementHoliday.companyId,companyId)).orderBy(asc(replacementHoliday.sourceDate),asc(person.fullName),asc(replacementHoliday.id));
  const failures=await tx.select({employmentId:employment.id,name:person.fullName,error:replacementHolidayQueue.lastError,calendarConflicts:replacementHolidayQueue.calendarConflicts}).from(replacementHolidayQueue).innerJoin(employment,eq(employment.id,replacementHolidayQueue.employmentId)).innerJoin(person,eq(person.id,employment.personId)).where(and(eq(employment.companyId,companyId),or(isNotNull(replacementHolidayQueue.lastError),sql`jsonb_array_length(${replacementHolidayQueue.calendarConflicts})>0`))).orderBy(asc(person.fullName),asc(employment.id));
  const coverage=await replacementHolidayProjectionCoverageTx(tx,rows.map(row=>row.allocation));
  return {rows:rows.map(row=>({...row,coverageReason:coverage.get(row.allocation.id)??null})),failures};
 });
}
/** Read context, including refused coverage, without treating an invalid retained date as a holiday. */
export function replacementHolidayCalendarContext(ctx:SessionContext,p:{employmentId:string;from:string;to:string}) {
 return withTenant(ctx,async tx=>{
  const rows=await tx.select().from(replacementHoliday).where(and(eq(replacementHoliday.employmentId,p.employmentId),or(and(gte(replacementHoliday.sourceDate,p.from),lte(replacementHoliday.sourceDate,p.to)),and(gte(replacementHoliday.replacementDate,p.from),lte(replacementHoliday.replacementDate,p.to))))).orderBy(asc(replacementHoliday.sourceDate),asc(replacementHoliday.id));
  const coverage=await replacementHolidayProjectionCoverageTx(tx,rows);
  return rows.map(row=>({...row,coverageReason:coverage.get(row.id)??null}));
 });
}
