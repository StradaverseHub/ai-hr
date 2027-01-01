/** 274894d1 — replacement public holidays of a roster change: the question before it is saved, and both saved together.
 *
 * QUESTION. The planner of the daily check (core/holiday-replacement-plan.ts) with the unsaved roster rows laid over the saved ones. It
 * reads and locks nothing. Asked about is only what the change itself does: a case that the check would settle the same way without it
 * is not HR's question here, and is settled in the background as before.
 *
 * SAVE. One transaction, in the lock order of every roster writer: Access (shared), leave dependencies, employment, Schedule Groups and
 * shift; then the days and payroll runs of the replacement public holidays, before the first audit event; the same question again; the
 * roster rows with the writers and events they always had; and the cases through their one writer. An answer that is not the confirmed
 * one saves nothing and asks again.
 *
 * A roster day away from every public holiday and every case pays one extra statement (nearHolidaysTx). */
import {and,eq,inArray,sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {employment,person,rosterAssignment} from '../db/schema';
import {rosterUuidSet} from './roster-write-batches';
import type {RosterDayChange,RosterDayChanges} from '../packs/attendance/service';
import {addHolidayDays} from '../lib/holiday-replacement';
import type {RosterReplacementKind,RosterReplacementQuestion,RosterReplacementResult,RosterReplacementRow} from '../lib/roster-replacement';
import {openReplacementPlannerTx,replacementDigest,type ReplacementOutcome,type ReplacementPlan} from './holiday-replacement-plan';
import {reconcileReplacementHolidaysTx,settledReplacementPlanTx} from './holiday-replacements';
import {DutyRosterWriteRefusal,lockDutyRosterScopeTx} from './schedule-group-controls';
import {assertRosterAdmin,assertRosterDatesWritable,assignRosterRow,assignShift,clearRoster,setRestDay} from './roster';
import {isIsoDate} from '../lib/roster-month';

/** The roster days somebody is about to save. `span` is the first and last of them, per employee. */
export type RosterDaysInput={employmentIds:readonly string[];span:ReadonlyMap<string,readonly [string,string]>;changes?:RosterDayChanges};
export const rosterBrushChange=(brush:string):RosterDayChange=>brush==='rest'?{kind:'rest'}:brush==='clear'?{kind:'clear'}:{kind:'shift',shiftId:brush};
/** One brush over these employees and dates. */
export function rosterBrushDays(p:{employmentIds:readonly string[];shiftDates:readonly string[];brush:string}):RosterDaysInput{
 const dates=[...new Set(p.shiftDates)].sort(),on=new Set(dates),change=rosterBrushChange(p.brush),ids=[...new Set(p.employmentIds)];
 return {employmentIds:ids,span:new Map(dates.length?ids.map(id=>[id,[dates[0],dates[dates.length-1]] as const]):[]),
  changes:{shiftIds:change.kind==='shift'?[change.shiftId]:[],on:(_id,date)=>on.has(date)?change:undefined}};
}
/** Single cells, each with its own brush (an uploaded month, a copied window). */
export function rosterCellDays(cells:readonly {employmentId:string;date:string;change:RosterDayChange}[]):RosterDaysInput{
 const by=new Map(cells.map(cell=>[`${cell.employmentId}|${cell.date}`,cell.change])),span=new Map<string,[string,string]>();
 for(const {employmentId,date} of cells){const own=span.get(employmentId);if(!own)span.set(employmentId,[date,date]);else{if(date<own[0])own[0]=date;if(date>own[1])own[1]=date;}}
 return {employmentIds:[...span.keys()],span,changes:{shiftIds:[...new Set(cells.flatMap(cell=>cell.change.kind==='shift'?[cell.change.shiftId]:[]))],on:(employmentId,date)=>by.get(`${employmentId}|${date}`)}};
}
const mondayOf=(date:string)=>addHolidayDays(date,-((new Date(date+'T00:00:00Z').getUTCDay()||7)-1));
const rosterDatesOf=(input:RosterDaysInput)=>new Map<string,readonly string[]>([...input.span]);

/** Can these days change a replacement public holiday at all? Only a public holiday in their week, up to the day itself, or a stored case
 *  whose day lies on or after them, or whose search is still open. One statement; the calendar of the whole organisation answers it,
 *  so it may say yes where the employee's own calendar then says no, never the other way round. */
export async function nearHolidaysTx(tx:Tx,input:RosterDaysInput):Promise<boolean>{
 const spans=[...input.span.values()];if(!spans.length)return false;
 const first=spans.map(s=>s[0]).reduce((a,b)=>a<b?a:b),last=spans.map(s=>s[1]).reduce((a,b)=>a>b?a:b);
 const [row]=await tx.execute(sql`select exists(select 1 from holiday h where h.tenant_id=app.current_tenant_id() and h.holiday_type='public' and h.holiday_date between ${mondayOf(first)}::date and ${last}::date)
  or exists(select 1 from app.replacement_holiday_rows(${`{${[...input.span.keys()].join(',')}}`}::uuid[]) r where r.source_date<=${last}::date
   and (r.replacement_date>=${first}::date or r.replacement_date is null and r.status='review' and r.source_date+366>=${first}::date)) as near`) as unknown as {near:boolean}[];
 return row?.near===true;
}
/** Every employee is one the caller administers. Row security shows a supervisor their team too, and this answer names holidays and days. */
async function assertAdministeredTx(tx:Tx,ids:readonly string[]){
 const [row]=await tx.execute(sql`with a as materialized (select app.employment_admin_maps(true)->'a' as part)
  select count(*)::int as n from employment e cross join a where e.id=any(${`{${ids.join(',')}}`}::uuid[]) and coalesce(jsonb_exists(a.part,'all') or jsonb_exists(a.part->'ids',e.company_id::text),false)`) as unknown as {n:number}[];
 if(Number(row?.n)!==ids.length)throw new DutyRosterWriteRefusal('permission','An employee is unavailable in your company scope.');
}
const changedOf=(plan:ReplacementPlan|undefined)=>plan?.outcomes.filter(outcome=>outcome.changed)??[];
/** What HR is told about: what changes, and why nothing is assigned for a year that has no rule. */
const toldOf=(plan:ReplacementPlan|undefined)=>plan?.outcomes.filter(outcome=>outcome.changed||outcome.unrecorded)??[];
const sameValues=(a:ReplacementOutcome['values'],b:ReplacementOutcome['values'])=>a.status===b.status&&a.replacementDate===b.replacementDate&&a.proposedDate===b.proposedDate&&a.reason===b.reason;
export function replacementChangeKind(outcome:Pick<ReplacementOutcome,'old'|'values'>):RosterReplacementKind|null{
 const from=outcome.old?.replacementDate??null,to=outcome.values.replacementDate;
 return to!==from?(to?from?'move':'assign':'takeBack'):outcome.values.status==='review'?'review':null;
}
type Change=Omit<RosterReplacementRow,'name'|'code'>;
/** What a plan changes, without what the daily check would change all the same (`before`: the plan of the saved roster). */
function changesOf(plan:ReplacementPlan|undefined,before?:ReplacementPlan):Change[]{
 return toldOf(plan).flatMap(outcome=>{
  const kind=replacementChangeKind(outcome),already=before?.outcomes.find(o=>o.source.id===outcome.source.id);
  if(!kind||already&&sameValues(already.values,outcome.values))return [];
  return [{employmentId:plan!.employmentId,holidayId:outcome.source.id,holidayName:outcome.values.sourceName,holidayDate:outcome.values.sourceDate,kind,from:outcome.old?.replacementDate??null,to:outcome.values.replacementDate,
   proposed:outcome.values.proposedDate,reason:outcome.values.reason,skipped:outcome.skipped}];
 });
}
export const replacementAnswerDigest=(rows:readonly Pick<RosterReplacementRow,'employmentId'|'holidayId'|'holidayDate'|'kind'|'from'|'to'>[])=>
 replacementDigest(rows.map(row=>[row.employmentId,row.holidayId,row.holidayDate,row.kind,row.from,row.to].join('|')).sort());
/** The digest of "no public holiday moves". */
export const NO_REPLACEMENT_CHANGE=replacementAnswerDigest([]);
/** One employee of a background roster job: the first and last day it writes for them, and the date the confirmed list gave each public
 *  holiday that changes. The job compares its own answer with it. */
export type ConfirmedReplacements=[employmentId:string,first:string,last:string,dates:[holidayId:string,holidayDate:string,date:string|null][]][];
type Answer={question:RosterReplacementQuestion;confirmed:ConfirmedReplacements;before:Map<string,ReplacementPlan>};

/** `lock`: the transaction holds the roster locks and is about to write this one employee. */
async function answerTx(tx:Tx,input:RosterDaysInput,lock=false):Promise<Answer>{
 const rosterDates=rosterDatesOf(input),planner=await openReplacementPlannerTx(tx,{employmentIds:input.employmentIds,changes:input.changes,rosterDates});
 let plans:Map<string,ReplacementPlan>;
 if(lock){const [id]=input.employmentIds,plan=await settledReplacementPlanTx(tx,planner,id,input.span.get(id));plans=new Map(plan?[[id,plan]]:[]);}
 else plans=await planner.plan();
 const affected=[...plans.values()].filter(plan=>toldOf(plan).length).map(plan=>plan.employmentId);
 // Only for employees something changes for: the same question about the roster as it is saved now.
 const before=affected.length?await (await openReplacementPlannerTx(tx,{employmentIds:affected,rosterDates})).plan():new Map<string,ReplacementPlan>();
 const changes=affected.flatMap(id=>changesOf(plans.get(id),before.get(id))),ids=[...new Set(changes.map(change=>change.employmentId))];
 const names=new Map(ids.length?(await tx.select({id:employment.id,name:person.fullName,code:employment.employeeCode}).from(employment)
  .innerJoin(person,and(eq(person.id,employment.personId),eq(person.tenantId,employment.tenantId))).where(rosterUuidSet(employment.id,ids))).map(row=>[row.id,row]):[]);
 const named=changes.map((change):RosterReplacementRow=>({...change,name:names.get(change.employmentId)?.name??'',code:names.get(change.employmentId)?.code??null}))
  .sort((a,b)=>a.name.localeCompare(b.name)||a.employmentId.localeCompare(b.employmentId)||a.holidayDate.localeCompare(b.holidayDate));
 const rows=named.filter(row=>row.kind!=='review');
 const confirmed=[...input.span].map(([id,[first,last]]):ConfirmedReplacements[number]=>[id,first,last,changedOf(plans.get(id)).map(outcome=>[outcome.source.id,outcome.values.sourceDate,outcome.values.replacementDate])]);
 return {question:{rows,notes:named.filter(row=>row.kind==='review'),digest:replacementAnswerDigest(rows),employees:input.employmentIds.length},confirmed,before};
}
/** The question about many roster days at once, before anything is queued: set-based, without a lock. Null = no public holiday near. */
export function rosterReplacementAnswer(ctx:SessionContext,input:RosterDaysInput):Promise<{question:RosterReplacementQuestion;confirmed:ConfirmedReplacements}|null>{
 assertRosterAdmin(ctx);
 return withTenant(ctx,async tx=>{
  if(!await nearHolidaysTx(tx,input))return null;
  await assertAdministeredTx(tx,input.employmentIds);
  const {question,confirmed}=await answerTx(tx,input);
  return {question,confirmed};
 });
}
/** The posted cells are what the roster already holds: this is the same press arriving a second time. */
async function alreadyStandsTx(tx:Tx,employmentId:string,dates:readonly string[],change:RosterDayChange){
 const rows=await tx.select({date:rosterAssignment.shiftDate,shiftId:rosterAssignment.shiftId,isRestDay:rosterAssignment.isRestDay}).from(rosterAssignment)
  .where(and(eq(rosterAssignment.employmentId,employmentId),inArray(rosterAssignment.shiftDate,[...dates])));
 if(change.kind==='clear')return rows.length===0;
 return rows.length===dates.length&&rows.every(row=>change.kind==='rest'?row.isRestDay:!row.isRestDay&&row.shiftId===change.shiftId);
}
export type RosterSaveAnswer=
 |{kind:'saved';rows:RosterReplacementRow[];notes:RosterReplacementRow[]}
 |{kind:'confirm';question:RosterReplacementQuestion};
const NOTHING:RosterReplacementQuestion={rows:[],notes:[],digest:NO_REPLACEMENT_CHANGE,employees:1};
/** One employee's roster days with one brush: a cell of the grid, or the dates ticked on the Edit screen.
 *
 *  `confirmed` is the digest HR confirmed; without it a change of a replacement public holiday is asked about and nothing is written.
 *  `ask` only asks (a past date, which has a question of its own on the same dialog). */
export async function saveEmployeeRosterDays(ctx:SessionContext,p:{employmentId:string;shiftDates:readonly string[];brush:string;confirmed?:string|null;ask?:boolean}):Promise<RosterSaveAnswer>{
 ctx={...ctx,roles:ctx.roles?.slice(),grants:ctx.grants?.map(grant=>({...grant}))};p={...p};
 const dates=[...new Set(p.shiftDates)].filter(isIsoDate).sort(),{employmentId,brush}=p,change=rosterBrushChange(brush);
 assertRosterAdmin(ctx);
 assertRosterDatesWritable(ctx,dates);
 if(!dates.length)return {kind:'saved',rows:[],notes:[]};
 const input=rosterBrushDays({employmentIds:[employmentId],shiftDates:dates,brush}),confirmed=p.ask?null:p.confirmed??null;
 const writeTx=async(tx:Tx)=>{
  for(const shiftDate of dates){
   if(change.kind==='rest')await setRestDay(ctx,{employmentId,shiftDate},tx);
   else if(change.kind==='clear')await clearRoster(ctx,{employmentId,shiftDate},tx);
   else await assignShift(ctx,{employmentId,shiftDate,shiftId:change.shiftId},tx);
  }
 };
 const answer=await withTenant(ctx,async(tx):Promise<RosterSaveAnswer|null>=>{
  if(!await nearHolidaysTx(tx,input)){
   if(p.ask)return {kind:'confirm',question:NOTHING};
   if(confirmed!==null&&confirmed!==NO_REPLACEMENT_CHANGE&&!await alreadyStandsTx(tx,employmentId,dates,change))return {kind:'confirm',question:{...NOTHING,changed:true}};
   if(dates.length>1)return null;
   await writeTx(tx);
   return {kind:'saved',rows:[],notes:[]};
  }
  await assertAdministeredTx(tx,[employmentId]);
  if(confirmed===null){
   const {question}=await answerTx(tx,input);
   if(p.ask||question.rows.length)return {kind:'confirm',question};
  }
  await lockDutyRosterScopeTx(tx,ctx,[employmentId],change.kind==='shift'?[change.shiftId]:[]);
  const {question,before}=await answerTx(tx,input,true);
  if(question.digest!==(confirmed??NO_REPLACEMENT_CHANGE)){
   if(confirmed!==null&&!question.rows.length&&await alreadyStandsTx(tx,employmentId,dates,change))return {kind:'saved',rows:[],notes:[]};
   return {kind:'confirm',question:confirmed===null?question:{...question,changed:true}};
  }
  await writeTx(tx);
  const {plan}=await reconcileReplacementHolidaysTx(tx,ctx,employmentId,{rosterDates:dates});
  // The rows are stored now, and read again: what was written is what was confirmed, or nothing is.
  if(replacementAnswerDigest(changesOf(plan??undefined,before.get(employmentId)).filter(row=>row.kind!=='review'))!==question.digest)throw new Error('The replacement public holiday could not be confirmed. Nothing was saved. Please try again.');
  return {kind:'saved',rows:question.rows,notes:question.notes};
 });
 if(answer)return answer;
 // Several dates and no public holiday near any of them: one reversible change per date, as always.
 await assignRosterRow(ctx,{employmentId,shiftDates:dates,brush});
 return {kind:'saved',rows:[],notes:[]};
}

/** The roster change waits for an answer: nothing was queued. */
export class RosterReplacementConfirmationNeeded extends Error{constructor(readonly question:RosterReplacementQuestion){super('A replacement public holiday changes with this roster. Confirm it first.');this.name='RosterReplacementConfirmationNeeded';}}
/** Before roster days of several employees are saved: refuse with the question unless exactly this answer was confirmed. `confirmed` is what
 *  a job needs to settle its employees, or nothing when no public holiday changes (the minute check then has nothing to add either). */
export async function confirmRosterReplacements(ctx:SessionContext,input:RosterDaysInput,p:{confirmed?:string|null;ask?:boolean}={}):Promise<{confirmed?:ConfirmedReplacements;rows:RosterReplacementRow[];notes:RosterReplacementRow[]}>{
 const answer=await rosterReplacementAnswer(ctx,input),question=answer?.question??{...NOTHING,employees:input.employmentIds.length},confirmed=p.ask?null:p.confirmed??null;
 if(p.ask||question.digest!==(confirmed??NO_REPLACEMENT_CHANGE))throw new RosterReplacementConfirmationNeeded(confirmed===null?question:{...question,changed:true});
 return {...(answer&&(question.rows.length||question.notes.length)?{confirmed:answer.confirmed}:{}),rows:question.rows,notes:question.notes};
}
/** After a background roster job wrote their days: settle the replacement public holidays of these employees from the stored roster, with
 *  the date that is right now, and name those for whom it is not the confirmed one. One employee's failure is left to the minute check. */
export async function settleRosterReplacementsTx(tx:Tx,ctx:SessionContext,employees:ConfirmedReplacements,isTransient:(error:unknown)=>boolean):Promise<RosterReplacementResult>{
 const out:RosterReplacementResult={saved:0,review:0,differing:[],differingTotal:0,later:0},differing:{id:string;holidayDate:string;confirmed:string|null;saved:string|null}[]=[];
 const plans=await (await openReplacementPlannerTx(tx,{employmentIds:employees.map(([id])=>id),rosterDates:new Map(employees.map(([id,first,last])=>[id,[first,last]]))})).plan();
 for(const [id,first,last,dates] of employees){
  let plan=plans.get(id)??null;
  if(plan?.outcomes.some(outcome=>outcome.changed)){
   try{plan=await tx.transaction(async sp=>(await reconcileReplacementHolidaysTx(sp as unknown as Tx,ctx,id,{rosterDates:[first,last]})).plan);}
   catch(error){if(isTransient(error))throw error;out.later++;continue;}
  }
  const said=new Map(dates.map(([holidayId,holidayDate,date])=>[holidayId,{holidayDate,date}]));
  for(const outcome of plan?.outcomes??[]){
   const asked=said.has(outcome.source.id),saved=outcome.values.replacementDate,kind=outcome.changed?replacementChangeKind(outcome):null;
   if(!asked&&!kind)continue;
   const wanted=asked?said.get(outcome.source.id)!.date:outcome.old?.replacementDate??null;said.delete(outcome.source.id);
   if(outcome.values.status==='review')out.review++;else if(saved===wanted)out.saved++;
   if(saved!==wanted)differing.push({id,holidayDate:outcome.values.sourceDate,confirmed:wanted,saved});
  }
  // A public holiday of the list that is gone from the calendar: nothing was assigned for it.
  for(const {holidayDate,date} of said.values())if(date)differing.push({id,holidayDate,confirmed:date,saved:null});
 }
 if(differing.length){
  const names=new Map((await tx.select({id:employment.id,name:person.fullName,code:employment.employeeCode}).from(employment).innerJoin(person,and(eq(person.id,employment.personId),eq(person.tenantId,employment.tenantId)))
   .where(rosterUuidSet(employment.id,[...new Set(differing.map(row=>row.id))]))).map(row=>[row.id,row]));
  out.differing=differing.map(({id,...row})=>({name:names.get(id)?.name??'',code:names.get(id)?.code??null,...row}));out.differingTotal=differing.length;
 }
 return out;
}
