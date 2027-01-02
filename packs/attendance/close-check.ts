/** Board 77cc26d7, step 2 — what closing attendance would store for some employees, and what stands in the way. Reads only.
 *
 * Nothing here works out pay. The lines are the reader's own (attendancePayResultsTx, before the monthly overtime maximum), and an
 * allowance period is asked from its owner (evaluateAllowancesTx). A figure an owner refuses is an open item, never a zero.
 *
 * The digest of each date is read BEFORE the results. A change that commits in between makes the digest older than the result, so the
 * close finds a difference and leaves the employee open; it can never store an old result under a new digest. */
import {and,asc,eq,gte,isNull,lte,sql,type SQL} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {attendance,attendanceAllowancePolicy,attendanceCorrection,employment} from '../../db/schema';
import {uuidArrayParam} from '../../db/sql-arrays';
import {absentDatesByEmployment} from '../../core/absence-days';
import {clockScheduleForTx,newScheduleMemo} from '../../core/attendance';
import {evaluateAllowancesTx,type AllowanceEvaluationRow} from '../../core/attendance-allowance';
import {companySegmentsForPeriodBulk} from '../../core/employment-company';
import {rosterUuidSet} from '../../core/roster-write-batches';
import {allowancePeriods} from '../../lib/attendance-allowance-rules';
import type {AllowancePeriodMethod} from '../../lib/attendance-allowance-vocabulary';
import {closedDaysOf,onlyMissingClocks,type CheckedAllowance,type CheckedEmployee,type ClosedPayroll,type CloseOpenItem} from '../../lib/attendance-close';
import type {AttendancePayRecordedDay} from '../../lib/attendance-pay-results';
import {isDatabaseError} from '../../lib/db-error';
import {HR_LOCAL_TZ,todayInKualaLumpur} from '../../lib/hr-date';
import {addCalendarDays} from '../../lib/hr-date-calendar';
import {addMonths,datesBetween,weekRangeOf} from '../../lib/roster-month';
import {payrollEmploymentEnd,payrollExclusionWindowCovers,payrollExclusionWindowsByCompanyTx} from '../payroll/service';
import {attendancePayMonthsFor,attendancePayResultsTx} from './pay-results';

const key=(...parts:string[])=>parts.join('|');
const dateArray=(dates:readonly string[])=>sql`${`{${dates.join(',')}}`}::date[]`;
/** One value for each asked employee and date: what the day's result is worked out from (app.attendance_source_digests). */
export async function attendanceSourceDigestsTx(tx:Tx,days:readonly {employmentId:string;date:string}[]):Promise<Map<string,string>>{
 if(!days.length)return new Map();
 const rows=await tx.execute<{employmentId:string;date:string;digest:string}>(sql`select employment_id::text as "employmentId",attendance_date::text as date,digest
  from app.attendance_source_digests(${uuidArrayParam(days.map(day=>day.employmentId))},${dateArray(days.map(day=>day.date))})`);
 return new Map(Array.from(rows,row=>[key(row.employmentId,row.date),row.digest] as const));
}

/** Whether leave changed on a closed date (`close`: the attendance_close row) after the close it has now. */
export const leaveChangedSinceClose=(close:SQL)=>sql`exists(select 1 from attendance_close_event e where e.tenant_id=${close}.tenant_id and e.employment_id=${close}.employment_id and e.attendance_date=${close}.attendance_date and e.kind='leave_changed' and e.job_id=${close}.job_id)`;

type Period={from:string;to:string;month:string};
/** The allowance periods of a method that touch the range and are over. A period belongs to the month of its last day. */
function periodsOver(method:AllowancePeriodMethod,from:string,to:string,today:string):Period[]{
 const last=(method==='weekly'?weekRangeOf(to).to:to).slice(0,7),out:Period[]=[];
 for(let month=from.slice(0,7);month<=last;month=addMonths(month,1))
  for(const period of allowancePeriods(method,month))if(period.from<=to&&period.to>=from&&period.to<today)out.push({from:period.from,to:period.to,month});
 return out;
}
type Candidate={policy:typeof attendanceAllowancePolicy.$inferSelect;period:Period;employmentId:string;companyId:string;dates:string[]};

/** One batch of employees. `today` is never part of the range: the caller refuses it. `heldBy`: asked again by the close itself, for the dates
 * its job has marked and for no others, as if they were open. */
export async function checkAttendanceCloseTx(tx:Tx,ctx:SessionContext,p:{employmentIds:readonly string[];companyIds:readonly string[];from:string;to:string;heldBy?:string}):Promise<CheckedEmployee[]>{
 const ids=[...new Set(p.employmentIds)];
 if(!ids.length||!p.companyIds.length)return [];
 await tx.execute(sql`set local jit=off`);
 const today=todayInKualaLumpur(),yesterday=addCalendarDays(today,-1);
 const policies=await tx.select().from(attendanceAllowancePolicy).where(and(eq(attendanceAllowancePolicy.tenantId,ctx.tenantId),rosterUuidSet(attendanceAllowancePolicy.companyId,p.companyIds),
  eq(attendanceAllowancePolicy.status,'active'),isNull(attendanceAllowancePolicy.archivedAt),lte(attendanceAllowancePolicy.effectiveFrom,p.to))).orderBy(asc(attendanceAllowancePolicy.code),asc(attendanceAllowancePolicy.id));
 const periodsOf=new Map([...new Set(policies.map(policy=>policy.method as AllowancePeriodMethod))].map(method=>[method,periodsOver(method,p.from,p.to,today)] as const));
 const periods=[...periodsOf.values()].flat();
 const windowFrom=periods.reduce((least,period)=>period.from<least?period.from:least,p.from),windowTo=periods.reduce((most,period)=>period.to>most?period.to:most,p.to);

 const employees=await tx.select({id:employment.id,companyId:employment.companyId,payEnd:payrollEmploymentEnd}).from(employment).where(and(eq(employment.tenantId,ctx.tenantId),rosterUuidSet(employment.id,ids))).orderBy(asc(employment.id));
 const segments=await companySegmentsForPeriodBulk(tx,employees.map(row=>row.id),windowFrom,windowTo,new Map(employees.map(row=>[row.id,row.companyId])));
 const companies=new Set(p.companyIds);
 /** The dates on which this company employed the employee. */
 const datesAt=(employmentId:string,companyId:string,from:string,to:string)=>(segments.get(employmentId)??[]).filter(segment=>segment.companyId===companyId&&segment.from<=to&&segment.to>=from)
  .flatMap(segment=>datesBetween(segment.from>from?segment.from:from,segment.to<to?segment.to:to));
 const pairs=employees.flatMap(row=>[...new Set((segments.get(row.id)??[]).map(segment=>segment.companyId))].filter(companyId=>companies.has(companyId)).map(companyId=>({employmentId:row.id,companyId,payEnd:row.payEnd})));
 if(!pairs.length)return [];

 // marked: leave changed since the date was closed. Its result is no longer what attendance says, so no allowance is worked out over it
 // until the date has been unlocked and closed again.
 const stored=await tx.execute<{employmentId:string;date:string;state:string;held:boolean;marked:boolean}>(sql`select c.employment_id::text as "employmentId",c.attendance_date::text as date,c.state,${p.heldBy?sql`c.job_id=${p.heldBy}::uuid`:sql`false`} as held,${leaveChangedSinceClose(sql`c`)} as marked
  from attendance_close c where c.tenant_id=${ctx.tenantId}::uuid and c.employment_id=any(${uuidArrayParam(pairs.map(pair=>pair.employmentId))}) and c.attendance_date between ${windowFrom}::date and ${windowTo}::date and c.state in ('closing','closed')`);
 /** The closed dates: whether an allowance can be worked out over them. */
 const closed=new Map<string,boolean>(),closing=new Set<string>(),held=new Set<string>();
 for(const row of stored){const at=key(row.employmentId,row.date);if(row.state==='closed')closed.set(at,!row.marked);else if(row.held)held.add(at);else closing.add(at);}
 const askedFor=(at:string)=>p.heldBy?held.has(at):!closed.has(at)&&!closing.has(at);

 const asked=new Map<string,string[]>(pairs.map(pair=>[key(pair.employmentId,pair.companyId),datesAt(pair.employmentId,pair.companyId,p.from,p.to).filter(date=>askedFor(key(pair.employmentId,date)))]));
 // An allowance period is complete once every date of it is closed, here or earlier.
 const withAllowance=new Set(policies.length?Array.from(await tx.execute<{k:string}>(sql`select employment_id::text||'|'||policy_id::text||'|'||period_from::text as k from attendance_close_allowance
  where tenant_id=${ctx.tenantId}::uuid and employment_id=any(${uuidArrayParam(pairs.map(pair=>pair.employmentId))}) and period_from between ${windowFrom}::date and ${windowTo}::date and withdrawn_at is null`),row=>row.k):[]);
 const candidates:Candidate[]=[];
 for(const pair of pairs){const own=new Set(asked.get(key(pair.employmentId,pair.companyId)));
  for(const policy of policies)if(policy.companyId===pair.companyId)for(const period of periodsOf.get(policy.method as AllowancePeriodMethod)??[]){
   if(policy.effectiveFrom>period.to||withAllowance.has(key(pair.employmentId,policy.id,period.from)))continue;
   const dates=datesAt(pair.employmentId,pair.companyId,period.from,period.to);
   if(dates.length&&dates.every(date=>own.has(date)||closed.get(key(pair.employmentId,date))===true))candidates.push({policy,period,employmentId:pair.employmentId,companyId:pair.companyId,dates});
  }
 }

 const wanted=new Map<string,{employmentId:string;date:string}>();
 for(const pair of pairs)for(const date of asked.get(key(pair.employmentId,pair.companyId))!)wanted.set(key(pair.employmentId,date),{employmentId:pair.employmentId,date});
 const digests=await attendanceSourceDigestsTx(tx,[...wanted.values()]);

 const busy=pairs.filter(pair=>asked.get(key(pair.employmentId,pair.companyId))!.length),busyIds=[...new Set(busy.map(pair=>pair.employmentId))];
 const open=new Map<string,CloseOpenItem[]>(pairs.map(pair=>[key(pair.employmentId,pair.companyId),[]]));
 const results=Map.groupBy(busyIds.length?await attendancePayResultsTx(tx,ctx,{employmentIds:busyIds,companyIds:p.companyIds,payMonths:attendancePayMonthsFor(p.from,p.to),from:p.from,to:p.to}):[],row=>key(row.employmentId,row.companyId));
 const records=Map.groupBy(busyIds.length?await tx.select({employmentId:attendance.employmentId,date:attendance.attendanceDate,status:attendance.status,lateIn:attendance.lateMinutes,earlyOut:attendance.earlyOutMinutes,
   clockedIn:sql<boolean>`${attendance.checkInAt} is not null`,clockedOut:sql<boolean>`${attendance.checkOutAt} is not null`}).from(attendance)
  .where(and(eq(attendance.tenantId,ctx.tenantId),rosterUuidSet(attendance.employmentId,busyIds),gte(attendance.attendanceDate,p.from),lte(attendance.attendanceDate,p.to))):[],row=>row.employmentId);
 const waiting=Map.groupBy(busyIds.length?await tx.select({employmentId:attendanceCorrection.employmentId,date:attendanceCorrection.attendanceDate,overtime:sql<boolean>`bool_or(${attendanceCorrection.requestedOtMinutes} is not null)`}).from(attendanceCorrection)
  .where(and(eq(attendanceCorrection.tenantId,ctx.tenantId),rosterUuidSet(attendanceCorrection.employmentId,busyIds),eq(attendanceCorrection.status,'pending'),gte(attendanceCorrection.attendanceDate,p.from),lte(attendanceCorrection.attendanceDate,p.to)))
  .groupBy(attendanceCorrection.employmentId,attendanceCorrection.attendanceDate):[],row=>row.employmentId);
 // A clocking made without a connection that HR has not decided.
 const offline=Map.groupBy(busyIds.length?Array.from(await tx.execute<{employmentId:string;date:string}>(sql`select distinct claim.employment_id::text as "employmentId",(claim.claimed_at at time zone ${HR_LOCAL_TZ})::date::text as date from mobile_offline_claim claim
  where claim.tenant_id=${ctx.tenantId}::uuid and claim.employment_id=any(${uuidArrayParam(busyIds)}) and claim.outcome='needs_review' and claim.claimed_at>=${p.from}::date::timestamp at time zone ${HR_LOCAL_TZ} and claim.claimed_at<${addCalendarDays(p.to,1)}::date::timestamp at time zone ${HR_LOCAL_TZ}
   and not exists(select 1 from mobile_offline_claim_resolution done where done.claim_id=claim.id)`)):[],row=>row.employmentId);
 const exclusions=await payrollExclusionWindowsByCompanyTx(tx,{companyIds:p.companyIds,employmentIds:busyIds,from:p.from,to:p.to});

 const payrollOf=(pair:typeof pairs[number],date:string):ClosedPayroll|null=>payrollExclusionWindowCovers(exclusions.get(key(pair.employmentId,pair.companyId)),date)?'excluded'
  :(!pair.payEnd||date<=pair.payEnd)&&(results.get(key(pair.employmentId,pair.companyId))??[]).some(result=>date>=result.periods.attendance.start&&date<=result.periods.attendance.end)?'included':pair.payEnd?'left':null;
 // The reader says nothing of a date that Payroll does not take, so what was recorded there comes from the day itself.
 const outside=busy.filter(pair=>asked.get(key(pair.employmentId,pair.companyId))!.some(date=>payrollOf(pair,date)!=='included')).map(pair=>pair.employmentId);
 const absent=outside.length?await absentDatesByEmployment(tx,p.from,p.to,[...new Set(outside)],{until:yesterday}):new Map<string,string[]>();
 const recordedOutside=(employmentId:string,date:string):AttendancePayRecordedDay=>{const row=records.get(employmentId)?.find(record=>record.date===date),worked=row&&row.status!=='absent';
  return {date,lateIn:worked?row.lateIn??0:0,earlyOut:worked?row.earlyOut??0:0,absent:absent.get(employmentId)?.includes(date)??false};};

 // A shift that passes midnight still belongs to yesterday until it ends.
 const nights=p.to<yesterday?[]:busy.filter(pair=>asked.get(key(pair.employmentId,pair.companyId))!.includes(yesterday));
 if(nights.length){
  const memo=await newScheduleMemo(tx,{employmentIds:nights.map(pair=>pair.employmentId),from:yesterday,to:yesterday}),now=new Date().toLocaleTimeString('en-GB',{timeZone:HR_LOCAL_TZ,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  for(const pair of nights){const schedule=await clockScheduleForTx(tx,pair.employmentId,yesterday,memo);
   if(schedule.crossesMidnight&&schedule.end&&now<schedule.end.slice(0,5))open.get(key(pair.employmentId,pair.companyId))!.push({kind:'not_over',date:yesterday});}
 }
 const checked=pairs.map((pair):CheckedEmployee=>{
  const own=key(pair.employmentId,pair.companyId),dates=asked.get(own)!,mine=new Set(dates),items=open.get(own)!;
  const {days,open:refused}=closedDaysOf({dates,results:results.get(own)??[],payrollOf:date=>payrollOf(pair,date),recorded:date=>recordedOutside(pair.employmentId,date)});
  if(dates.length)items.push(...refused);
  for(const row of waiting.get(pair.employmentId)??[])if(mine.has(row.date))items.push({kind:'request_waiting',date:row.date,overtime:row.overtime});
  for(const row of offline.get(pair.employmentId)??[])if(mine.has(row.date))items.push({kind:'offline_waiting',date:row.date});
  for(const row of records.get(pair.employmentId)??[])if(mine.has(row.date)&&row.status!=='absent'&&row.clockedIn!==row.clockedOut&&!items.some(item=>item.kind==='not_over'&&item.date===row.date))
   items.push({kind:'missing_clock',date:row.date,side:row.clockedIn?'out':'in'});
  if(!p.heldBy)for(const date of datesAt(pair.employmentId,pair.companyId,p.from,p.to))if(closing.has(key(pair.employmentId,date)))items.push({kind:'closing_elsewhere',date});
  items.sort((a,b)=>(a.date??'')<(b.date??'')?-1:(a.date??'')>(b.date??'')?1:a.kind<b.kind?-1:a.kind>b.kind?1:0);
  return {employmentId:pair.employmentId,companyId:pair.companyId,days:days.map(day=>({...day,digest:digests.get(key(pair.employmentId,day.date))!})),allowances:[],openItems:items};
 });
 await addAllowancesTx(tx,ctx,checked,candidates,today);
 return checked.filter(row=>row.days.length||row.allowances.length||row.openItems.length);
}

/** The allowance periods this close completes, asked from their owner for the employees who can be closed. */
async function addAllowancesTx(tx:Tx,ctx:SessionContext,checked:readonly CheckedEmployee[],candidates:readonly Candidate[],today:string){
 const rowOf=new Map(checked.map(row=>[key(row.employmentId,row.companyId),row])),blocked=new Set(checked.filter(row=>!onlyMissingClocks(row.openItems)).map(row=>row.employmentId));
 const ready=candidates.filter(candidate=>!blocked.has(candidate.employmentId));
 for(const group of Map.groupBy(ready,candidate=>key(candidate.policy.id,candidate.period.month)).values()){
  const {policy,period:{month}}=group[0];let rows:AllowanceEvaluationRow[];
  try{rows=(await tx.transaction(async inner=>evaluateAllowancesTx(inner,ctx,{policyId:policy.id,month,today,employmentIds:[...new Set(group.map(candidate=>candidate.employmentId))]}))).rows;}
  catch(error){
   if(isDatabaseError(error)||!(error instanceof Error))throw error;
   for(const candidate of group){const row=rowOf.get(key(candidate.employmentId,candidate.companyId))!;
    if(!row.openItems.some(item=>item.kind==='allowance_refused'&&item.code===policy.code))row.openItems.push({kind:'allowance_refused',date:null,code:policy.code,message:error.message.slice(0,300)});}
   continue;
  }
  const evaluated=new Map(rows.map(row=>[row.employmentId,row]));
  for(const candidate of group){
   const period=evaluated.get(candidate.employmentId)?.periods.find(one=>one.from===candidate.period.from&&one.to===candidate.period.to);
   // The policy does not apply to the employee.
   if(!period)continue;
   const {metrics,criteria,reasons,eligibleDates}=period;
   rowOf.get(key(candidate.employmentId,candidate.companyId))!.allowances.push({policyId:policy.id,policyVersion:policy.version,policyCode:policy.code,policyName:policy.name,payComponentId:policy.payComponentId,
    effect:policy.policyType==='deduction'?'deduction':'earning',from:candidate.period.from,to:candidate.period.to,qualified:period.qualified,amount:period.amount,evidence:{key:period.key,method:policy.method,metrics,criteria,reasons,eligibleDates},
    dates:candidate.dates} satisfies CheckedAllowance);
  }
 }
}
