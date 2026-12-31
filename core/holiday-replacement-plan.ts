/** ADR-0120, addendum 274894d1. What the replacement public holidays of these employees should be, worked out from stored facts.
 *
 * ONE function for the question on screen, the effect of a rule and the writer (core/holiday-replacements.ts): the date a person is
 * shown is the date that is stored, because both come from here. It takes no lock and writes nothing. The writer locks the days and
 * payroll runs a result touches, refreshes the two answers that can change in between, and asks again.
 *
 * Every read is set-based: the statements depend on how far the search has to look, never on the number of employees. The schedule
 * is read for the days the search asks about (the holiday itself, then the days after it), not for a year around them.
 */
import {createHash} from 'node:crypto';
import {Subquery,and,asc,getTableColumns,getTableName,inArray,isNull,or,sql} from 'drizzle-orm';
import type {Tx} from '../db/client';
import {attendance,company,employment,replacementHoliday,replacementHolidayPolicy} from '../db/schema';
import {todayInKualaLumpur} from '../lib/hr-date';
import {addHolidayDays,allocateReplacementHolidays,policyOn,type OriginalHoliday,type ReplacementDayKind,type ReplacementDecision,type ReplacementPolicy,type SkippedReplacementDay} from '../lib/holiday-replacement';
import {rawScheduleDayReaderTx,type RawScheduleDayFact,type RosterDayChanges} from '../packs/attendance/service';
import {attendancePayrollHeldReaderTx} from '../packs/payroll/service';
import {requirePackFor} from '../localization/registry';
import {calendarWindowInputsFrom,calendarWindowSql} from './calendar-window-inputs';
import {companySegmentsForPeriodBulk,provenCompanySegmentsForPeriodBulkTx,type ProvenCompanySegment} from './employment-company';
import {holidayCalendarPeriodsByEmploymentTx,type HolidayCalendarPeriod} from './holiday-calendar-read';
import {effectiveHolidayState,holidayMemoKey,originalHolidayCalendarFor} from './holidays';
import {rosterUuidSet} from './roster-write-batches';

export type ReplacementRow=typeof replacementHoliday.$inferSelect;
type Window={from:string;to:string};
/** One holiday of one employee: what is stored, what it should be, and whether that is a change. */
export type ReplacementOutcome={
 source:OriginalHoliday;sourceCompanyId:string;old:ReplacementRow|null;
 values:Pick<ReplacementRow,'companyId'|'sourceDate'|'sourceName'|'policyId'|'status'|'replacementDate'|'proposedDate'|'reason'>;
 skipped:SkippedReplacementDay[];changed:boolean;
};
export type ReplacementPlan={
 employmentId:string;companyId:string;window:Window;outcomes:ReplacementOutcome[];
 /** Days whose attendance or payroll answer decided a change of date. The writer locks them and asks again. */
 involved:string[];
 /** The original holidays that were read, from window.from. */
 calendar:OriginalHoliday[];
};
/** Reasons after which the search itself was open: a roster change near them can settle the case. */
const OPEN_SEARCH=new Set(['unknown_schedule','historical_schedule_policy_unknown','unknown_weekly_rest','search_exhausted']);
/** Different calendars read by one statement, as payroll reads them. */
const CALENDARS=50;
const maxOf=(a:string,b:string)=>a>b?a:b,minOf=(a:string,b:string)=>a<b?a:b;
const mondayOf=(date:string)=>addHolidayDays(date,-((new Date(date+'T00:00:00Z').getUTCDay()||7)-1));
const key=(employmentId:string,date:string)=>`${employmentId}|${date}`;
export const replacementDigest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** The stored cases of these employees, in calendar order: those the caller administers (app.replacement_holiday_rows, 11180). The table's
 *  own read rules ask a function for every row, which a thousand employees' cases cannot afford. */
export function replacementRowsTx(tx:Tx,employmentIds:readonly string[]):Promise<ReplacementRow[]>{
 const columns=getTableColumns(replacementHoliday),rows=new Subquery(sql`select * from app.replacement_holiday_rows(${'{'+[...new Set(employmentIds)].join(',')+'}'}::uuid[])`,columns,getTableName(replacementHoliday));
 return tx.select(columns).from(rows)
  .orderBy(asc(replacementHoliday.sourceDate),asc(replacementHoliday.sourceHolidayId)) as unknown as Promise<ReplacementRow[]>;
}
export type ReplacementPlanInput={
 employmentIds:readonly string[];
 /** Roster rows that are not saved yet. */
 changes?:RosterDayChanges;
 /** Only the holidays these roster days can move, per employee. Without it: every holiday the daily check covers. */
 rosterDates?:ReadonlyMap<string,readonly string[]>;
 /** Only the holidays inside this window. */
 sourceWindow?:Window;
};
type Person={id:string;companyId:string;hiredOn:string;terminatedOn:string|null;workState:string|null;holidayGroupId:string|null};

export async function openReplacementPlannerTx(tx:Tx,input:ReplacementPlanInput){
 const ids=[...new Set(input.employmentIds)];
 const today=todayInKualaLumpur(),firstYear=`${today.slice(0,4)}-01-01`,lastYear=`${Number(today.slice(0,4))+1}-12-31`;
 const people:Person[]=ids.length?await tx.select({id:employment.id,companyId:employment.companyId,hiredOn:employment.hiredOn,terminatedOn:employment.terminatedOn,workState:employment.workState,holidayGroupId:employment.holidayGroupId}).from(employment).where(rosterUuidSet(employment.id,ids)):[];
 const stored=new Map<string,ReplacementRow[]>();
 if(people.length)for(const row of await replacementRowsTx(tx,people.map(e=>e.id))){
  const own=stored.get(row.employmentId);if(own)own.push(row);else stored.set(row.employmentId,[row]);
 }
 const farthest=[lastYear,input.sourceWindow?.to??'',...[...input.rosterDates?.values()??[]].flat()].reduce(maxOf);
 const segments=await provenCompanySegmentsForPeriodBulkTx(tx,people.map(e=>e.id),'1900-01-01',addHolidayDays(farthest,800));
 const coverageOn=(employmentId:string,date:string):{companyId:string|null;reason:string|null}=>{
  const segment=(segments.get(employmentId)??[]).find((s:ProvenCompanySegment)=>date>=s.from&&date<=s.to);
  return segment?{companyId:segment.companyId,reason:segment.reason}:{companyId:null,reason:'outside_tenure'};
 };
 const companiesOf=(e:Person)=>new Set([e.companyId,...(segments.get(e.id)??[]).flatMap(s=>s.companyId?[s.companyId]:[]),...(stored.get(e.id)??[]).map(row=>row.companyId)]);
 const companyIds=[...new Set(people.flatMap(e=>[...companiesOf(e)]))];
 const storedPolicies:ReplacementPolicy[]=companyIds.length?await tx.select().from(replacementHolidayPolicy).where(or(isNull(replacementHolidayPolicy.companyId),inArray(replacementHolidayPolicy.companyId,companyIds))).orderBy(asc(replacementHolidayPolicy.companyId),asc(replacementHolidayPolicy.effectiveFrom)):[];

 // ── The schedule, read for the days a search asks about.
 const readDays=await rawScheduleDayReaderTx(tx,{employmentIds:people.map(e=>e.id),companyOn:(id,date)=>coverageOn(id,date).companyId,changes:input.changes});
 const facts=new Map<string,RawScheduleDayFact>();
 const loadDays=async(points:readonly {employmentId:string;date:string}[])=>{
  const missing=new Map<string,{employmentId:string;date:string}>();
  for(const point of points)if(!facts.has(key(point.employmentId,point.date)))missing.set(key(point.employmentId,point.date),point);
  for(const [day,fact] of await readDays([...missing.values()]))facts.set(day,fact);
 };

 // ── The original calendar, resolved once per distinct set of determining inputs (holidayMemoKey) and never per employee. Its owner
 //    works each one out from rows read for CALENDARS of them in one statement.
 const calendars=new Map<string,OriginalHoliday[]>();let calendar:Window|null=null,periods=new Map<string,HolidayCalendarPeriod[]>();
 const loadCalendar=async(from:string,to:string)=>{
  if(calendar&&from>=calendar.from&&to<=calendar.to)return;
  const next:Window=calendar?{from:minOf(from,calendar.from),to:maxOf(to,calendar.to)}:{from,to};
  const all=people.map(e=>e.id),byInputs=new Map<string,string[]>();
  const legacy=await companySegmentsForPeriodBulk(tx,all,next.from,next.to,new Map(people.map(e=>[e.id,e.companyId])));
  periods=await holidayCalendarPeriodsByEmploymentTx(tx,all,next.from,next.to);
  for(const e of people){
   // A period that began before the window, or ends after it, is the same calendar inside it: the day it was recorded is no input.
   const within=(periods.get(e.id)??[]).map(period=>({...period,validFrom:maxOf(period.validFrom,next.from),validTo:period.validTo&&period.validTo>next.to?null:period.validTo}));
   const inputs=holidayMemoKey({companyId:e.companyId,workState:e.workState,holidayGroupId:e.holidayGroupId,companySegments:legacy.get(e.id)??[],calendarPeriods:within});
   const same=byInputs.get(inputs);if(same)same.push(e.id);else byInputs.set(inputs,[e.id]);
  }
  const distinct=[...byInputs.values()];
  for(let at=0;at<distinct.length;at+=CALENDARS){
   const group=distinct.slice(at,at+CALENDARS);
   const [read]=await tx.execute<Record<string,Parameters<typeof calendarWindowInputsFrom>[4]>>(sql`select ${sql.join(group.map(([id],n)=>sql`${calendarWindowSql(id,next.from,next.to,{presence:false})} as ${sql.raw(`w${n}`)}`),sql`, `)}`);
   for(const [n,ids] of group.entries()){
    const rows=await originalHolidayCalendarFor(tx,{employmentId:ids[0],startDate:next.from,endDate:next.to},calendarWindowInputsFrom(tx,ids[0],next.from,next.to,read?.[`w${n}`]??null));
    for(const id of ids)calendars.set(id,rows);
   }
  }
  calendar=next;
 };

 // ── Country and state, only for the rules that depend on them.
 type Context={country:string;state:string|null;knownState:boolean};
 const contexts=new Map<string,Context|null>();
 const contextFor=async(e:Person,source:OriginalHoliday):Promise<Context|null>=>{
  const companyId=source.companyId??e.companyId;
  const dated=(periods.get(e.id)??[]).find(period=>period.validFrom<=source.date&&(!period.validTo||source.date<period.validTo));
  const inputs=JSON.stringify([companyId,dated?[dated.kind,dated.workState,dated.holidayGroupId]:['legacy',e.workState,e.holidayGroupId]]);
  if(contexts.has(inputs))return contexts.get(inputs)!;
  const [employer]=await tx.select({id:company.id,country:company.country}).from(company).where(inArray(company.id,[companyId]));
  let value:Context|null=null;
  if(employer){
   const jurisdiction=await effectiveHolidayState(tx,e.id,employer.id,source.date),states=jurisdiction?.states??[];
   let knownStates:readonly string[]=[];try{knownStates=requirePackFor(employer.country).states??[];}catch{/* Unknown jurisdiction stays review-only. */}
   const knownState=states.length>0&&states.every(state=>knownStates.includes(state));
   const regions=new Set(states.map(state=>state==='Sabah'?'Sabah':state==='Sarawak'?'Sarawak':'Peninsular'));
   value={country:employer.country,state:regions.size===1?jurisdiction?.state??null:null,knownState};
  }
  contexts.set(inputs,value);return value;
 };

 // ── The two answers that other work can change while a writer waits: recorded attendance and payroll.
 /** What attendance recorded on the day; null = nothing is recorded. */
 const recorded=new Map<string,{dayType:string|null}|null>();let held:{reader:(employmentId:string,date:string)=>boolean;window:Window}|null=null;
 const loadRecorded=async(points:readonly {employmentId:string;date:string}[])=>{
  const missing=points.filter(point=>!recorded.has(key(point.employmentId,point.date)));if(!missing.length)return;
  const dates=[...new Set(missing.map(point=>point.date))].sort();
  for(const point of missing)recorded.set(key(point.employmentId,point.date),null);
  for(const row of await tx.select({employmentId:attendance.employmentId,date:attendance.attendanceDate,dayType:attendance.dayType}).from(attendance)
   .where(and(rosterUuidSet(attendance.employmentId,[...new Set(missing.map(point=>point.employmentId))]),sql`${attendance.attendanceDate}=any(${'{'+dates.join(',')+'}'}::date[])`)))recorded.set(key(row.employmentId,row.date),{dayType:row.dayType});
 };
 const loadHeld=async(from:string,to:string)=>{
  if(held&&from>=held.window.from&&to<=held.window.to)return;
  const window={from:held?minOf(from,held.window.from):from,to:held?maxOf(to,held.window.to):to};
  held={reader:await attendancePayrollHeldReaderTx(tx,{employmentIds:people.map(e=>e.id),from:window.from,to:window.to}),window};
 };

 /** The holidays this plan answers for one employee, before it is widened by what the search touches. */
 const windowOf=(e:Person,policies:readonly ReplacementPolicy[]):Window|null=>{
  const rows=stored.get(e.id)??[];let from:string,to:string;
  if(input.rosterDates){
   const dates=[...input.rosterDates.get(e.id)??[]].sort();if(!dates.length)return null;
   const first=dates[0];to=dates[dates.length-1];from=mondayOf(first);
   for(const row of rows)if(row.sourceDate<=to&&((row.replacementDate??'')>=first||OPEN_SEARCH.has(row.reason)&&addHolidayDays(row.sourceDate,366)>=first))from=minOf(from,row.sourceDate);
  }else if(input.sourceWindow){from=input.sourceWindow.from;to=input.sourceWindow.to;}
  else{
   from=minOf(firstYear,minOf(rows[0]?.sourceDate??firstYear,startOf(e,policies)??firstYear));to=lastYear;
  }
  from=maxOf(from,e.hiredOn);if(e.terminatedOn)to=minOf(to,e.terminatedOn);
  return to<from?null:{from,to};
 };
 /** The first day any confirmed rule can apply to the employee. Holidays before it, in years that are over, get no case at all. */
 const startOf=(e:Person,policies:readonly ReplacementPolicy[])=>{
  const own=companiesOf(e);
  return policies.filter(p=>p.confirmed&&(!p.companyId||own.has(p.companyId))).map(p=>p.effectiveFrom).sort()[0]??null;
 };

 async function plan(policies:readonly ReplacementPolicy[]=storedPolicies):Promise<Map<string,ReplacementPlan>>{
  const out=new Map<string,ReplacementPlan>();
  type Subject={e:Person;window:Window;rows:ReplacementRow[];decisions:ReplacementDecision[]};
  const subjects=people.flatMap((e):Subject[]=>{const window=windowOf(e,policies);return window?[{e,window,rows:stored.get(e.id)??[],decisions:[]}]:[];});
  if(!subjects.length)return out;
  const from=subjects.map(s=>s.window.from).reduce(minOf);
  await loadCalendar(from,addHolidayDays(subjects.map(s=>s.window.to).reduce(maxOf),62));
  const inWindow=(s:Subject,date:string)=>date>=s.window.from&&date<=s.window.to;
  // A stored date is asked about like a holiday: is it still a working day, was it worked, was it paid. A date before the window
  // cannot be reached by a later holiday, unless its own holiday was moved into the window.
  const near=subjects.flatMap(s=>{const now=new Map(calendars.get(s.e.id)!.map(h=>[h.id,h.date]));
   return s.rows.filter(row=>(row.replacementDate??'')>=s.window.from||inWindow(s,row.sourceDate)||inWindow(s,now.get(row.sourceHolidayId)??'')).map(row=>({employmentId:s.e.id,row}));});
  await loadRecorded(near.flatMap(({employmentId,row})=>row.replacementDate?[{employmentId,date:row.replacementDate}]:[]));
  await loadHeld(near.flatMap(({row})=>[row.sourceDate,...row.replacementDate?[row.replacementDate]:[]]).reduce(minOf,from),calendar!.to);
  await loadDays([...subjects.flatMap(s=>calendars.get(s.e.id)!.filter(h=>h.holidayType==='public'&&inWindow(s,h.date)).map(h=>({employmentId:s.e.id,date:h.date}))),
   ...subjects.flatMap(s=>s.rows.flatMap(row=>row.replacementDate&&inWindow(s,row.sourceDate)?[{employmentId:s.e.id,date:row.replacementDate}]:[]))]);

  let open=subjects,ahead=6;
  while(open.length){
   const asked:{employmentId:string;date:string}[]=[],again:Subject[]=[];
   for(const s of open){
    const {e}=s,missing=new Set<string>(),all=calendars.get(e.id)!;
    const read=(date:string)=>{const fact=facts.get(key(e.id,date));if(!fact)missing.add(date);return fact;};
    const sources=all.filter(h=>inWindow(s,h.date)),reserved=new Set<string>(),retained=new Map<string,string|null>(),existingDates=new Map<string,string>();
    for(const row of s.rows){
     if(row.manual)retained.set(row.sourceHolidayId,row.replacementDate);
     if(!row.replacementDate)continue;
     existingDates.set(row.sourceHolidayId,row.replacementDate);
     if(row.manual||!inWindow(s,row.sourceDate)||recorded.get(key(e.id,row.replacementDate))||held!.reader(e.id,row.replacementDate))reserved.add(row.replacementDate);
    }
    const sourceContexts=new Map<string,Context>();
    for(const source of sources){
     if(facts.get(key(e.id,source.date))?.kind!=='rest')continue;
     const rule=policyOn(policies,source.date,source.companyId??e.companyId);
     if(!rule?.confirmed||rule.regime==='company_confirmed')continue;
     const value=await contextFor(e,source);if(value)sourceContexts.set(source.id,value);
    }
    s.decisions=allocateReplacementHolidays({sources:sources.map(source=>({...source,companyId:source.companyId??e.companyId})),otherHolidays:new Set(all.map(h=>h.date)),policies,reserved,retained,existingDates,sourceContexts,
     days:{get:(date:string)=>read(date)?.kind} as unknown as ReadonlyMap<string,ReplacementDayKind>,
     scheduleUnknownReasons:{get:(date:string)=>facts.get(key(e.id,date))?.reason??undefined} as unknown as ReadonlyMap<string,string>,
     companyCoverage:{get:(date:string)=>coverageOn(e.id,date)} as unknown as ReadonlyMap<string,{companyId:string|null;reason:string|null}>,
     companyCountry:'',state:null,knownState:false,employmentFrom:e.hiredOn,employmentTo:e.terminatedOn});
    if(missing.size){
     for(const date of missing)for(let n=0;n<=(calendars.get(e.id)!.some(h=>h.date===date)&&inWindow(s,date)?0:ahead);n++){const next=addHolidayDays(date,n);if(e.terminatedOn&&next>e.terminatedOn&&n)break;asked.push({employmentId:e.id,date:next});}
     again.push(s);continue;
    }
    // A search can reach the date another holiday holds. Every holiday before the farthest date reached is answered together.
    if(!input.sourceWindow){
     const reached=s.decisions.flatMap(d=>d.date?[d.date]:d.reason==='search_exhausted'?[addHolidayDays(d.source.date,366)]:[]).reduce(maxOf,s.window.to),limit=e.terminatedOn?minOf(reached,e.terminatedOn):reached;
     if(s.rows.some(row=>row.replacementDate&&row.sourceDate>s.window.to&&row.sourceDate<=limit)){s.window={from:s.window.from,to:limit};again.push(s);}
    }
   }
   if(asked.length){
    const last=asked.map(point=>point.date).reduce(maxOf);
    // A day is offered only once it is known whether the calendar has a holiday on it.
    if(last>calendar!.to){await loadCalendar(from,addHolidayDays(last,120));await loadHeld(held!.window.from,calendar!.to);}
    await loadDays(asked);ahead=Math.min(366,ahead*2+1);
   }
   open=again;
  }
  await loadRecorded(subjects.flatMap(s=>s.decisions.flatMap(d=>d.date?[{employmentId:s.e.id,date:d.date}]:[])));
  for(const s of subjects)out.set(s.e.id,settle(s,policies));
  return out;
 }

 /** The allocator's decisions against what is stored: what stays, what changes, and what only HR may decide. */
 function settle(s:{e:Person;window:Window;rows:ReplacementRow[];decisions:ReplacementDecision[]},policies:readonly ReplacementPolicy[]):ReplacementPlan{
  const {e}=s,all=calendars.get(e.id)!,start=startOf(e,policies),bySource=new Map(s.rows.map(row=>[row.sourceHolidayId,row]));
  const holidays=new Set(all.map(h=>h.date)),involved=new Set<string>(),outcomes:ReplacementOutcome[]=[];
  const selected=new Map(s.decisions.map(d=>[d.source.id,d]));
  for(const old of s.rows)if(old.sourceDate>=s.window.from&&old.sourceDate<=s.window.to&&!selected.has(old.sourceHolidayId)){
   // The holiday is in the calendar on a date outside this window: the daily check answers it.
   if((input.rosterDates||input.sourceWindow)&&all.some(h=>h.id===old.sourceHolidayId))continue;
   selected.set(old.sourceHolidayId,{source:{id:old.sourceHolidayId,date:old.sourceDate,name:old.sourceName,companyId:old.companyId,holidayType:'public',tentative:false,active:true},policyId:old.policyId,status:'not_required',date:null,reason:'source_no_longer_applicable'});
  }
  for(const decision of [...selected.values()].sort((a,b)=>a.source.date.localeCompare(b.source.date)||a.source.id.localeCompare(b.source.id))){
   const source=decision.source,sourceCompanyId=source.companyId??e.companyId,old=bySource.get(source.id)??null;
   const keep=(row:ReplacementRow)=>outcomes.push({source,sourceCompanyId,old:row,values:{companyId:row.companyId,sourceDate:row.sourceDate,sourceName:row.sourceName,policyId:row.policyId,status:row.status,replacementDate:row.replacementDate,proposedDate:row.proposedDate,reason:row.reason},skipped:[],changed:false});
   if(old?.manual){keep(old);continue;}
   if(!old&&decision.status==='not_required')continue;
   if(!old&&source.date<firstYear&&!(start&&source.date>=start&&policyOn(policies,source.date,sourceCompanyId)))continue;
   // The rule is off for this date: a day that was given stays, as long as it is still a working day (owner's coordinator, 31 Dec 2026).
   if(old?.status==='allocated'&&old.replacementDate&&decision.reason==='policy_unconfirmed'&&old.sourceDate===source.date&&old.companyId===sourceCompanyId&&!holidays.has(old.replacementDate)
    &&['full','half'].includes(facts.get(key(e.id,old.replacementDate))?.kind??'')){keep(old);continue;}
   let {status,date,reason}=decision,proposedDate:string|null=null,sourceDate=source.date,sourceName=source.name,policyId=decision.policyId;
   if(status==='review'&&old?.replacementDate){proposedDate=date;date=old.replacementDate;}
   const moved=!!old&&old.sourceDate!==source.date,days=[...new Set([source.date,moved?old.sourceDate:null,old?.replacementDate,date].filter((d):d is string=>!!d))];
   let asked=false;
   // The date an employee keeps belongs to the holiday as it was.
   const keepsMoved=()=>{if(moved&&old.replacementDate&&date===old.replacementDate&&status==='review'){reason='source_date_changed';sourceDate=old.sourceDate;sourceName=old.sourceName;policyId=old.policyId;}};
   if(old&&old.companyId!==sourceCompanyId){status='review';reason='employment_company_changed';proposedDate=date;date=old.replacementDate;policyId=old.policyId;}
   else if((old?.replacementDate??null)!==date||moved&&old.replacementDate){
    asked=true;
    const locked=days.some(day=>held!.reader(e.id,day));
    const recordedChange=!!old?.replacementDate&&!!recorded.get(key(e.id,old.replacementDate))||!!date&&!!recorded.get(key(e.id,date))&&recorded.get(key(e.id,date))!.dayType!=='holiday';
    if(locked||recordedChange){
     if(status!=='review')proposedDate=date;
     status='review';reason=locked?'payroll_protected':'recorded_attendance';date=old?.replacementDate??null;
    }
    keepsMoved();
   }
   const values:ReplacementOutcome['values']={companyId:old?.companyId??sourceCompanyId,sourceDate,sourceName,policyId,status,replacementDate:date,proposedDate,reason};
   // What an employee gets, why, and under which rule. A row written by an earlier build is not written again while that stays so.
   const changed=!old||old.status!==status||old.replacementDate!==date||old.proposedDate!==proposedDate||old.reason!==reason||old.sourceDate!==sourceDate||old.sourceName!==sourceName||status==='allocated'&&old.policyId!==policyId;
   if(asked&&changed)for(const day of days)involved.add(day);
   outcomes.push({source,sourceCompanyId,old,values:changed?values:{...values,policyId:old!.policyId},skipped:decision.skipped??[],changed});
  }
  return {employmentId:e.id,companyId:e.companyId,window:s.window,outcomes,involved:[...involved].sort(),calendar:all};
 }

 return {
  policies:storedPolicies,people,plan,
  /** After the writer locked: read recorded attendance and payroll again. */
  refresh(){recorded.clear();held=null;},
 };
}
