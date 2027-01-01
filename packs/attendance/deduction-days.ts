/** Board 9f9e4adb — THE reader of what attendance adds to the Late In / Early Out and Absent payroll deductions: for many
 * employees at once, day by day, with the setting that decided each day. Reads only, and no amount: Payroll prices the totals
 * (packs/payroll/attendance-deduction.ts). A fixed number of statements, whatever the number of employees or days.
 *
 * It owns none of the facts it joins:
 *  - the Schedule Group of a day: scheduleGroupLookupTx, the chain the schedule itself uses;
 *  - Late In and Early Out: the minutes attendance recorded, after the grace of the group;
 *  - Exception Setting: exceptionLookupTx;
 *  - approved leave: the Leave pack's approvedLeaveMeasurementsTx;
 *  - late minutes already taken from overtime: the day's recorded overtime calculation, wherever its rule is kept;
 *  - an absent day: absentDatesByEmployment, the count the Payroll Policy deducts with.
 * What it cannot know it refuses, naming the employee and the date (AttendanceDeductionError). */
import {and,asc,eq,gt,gte,lte,ne,or,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {attendance,attendanceDeductionRevision,employment,person} from '../../db/schema';
import {absentDatesByEmployment} from '../../core/absence-days';
import {isAttendanceTrace} from '../../core/attendance-trace';
import {rosterUuidSet} from '../../core/roster-write-batches';
import {exceptionLookupTx,scheduleGroupLookupTx} from '../../core/schedule-group-controls';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {addCalendarDays} from '../../lib/hr-date-calendar';
import {AttendanceDeductionError,attendanceDeductionSettingOn,type AttendanceDeductionDay,type AttendanceDeductionKind,type AttendanceDeductionSetting} from '../../lib/attendance-deduction';
import {approvedLeaveMeasurementsTx} from '../leave/service';
import {countDeductionMinutes} from './deduction-minutes';

/** One employee and the dates this payroll counts for them. */
export type AttendanceDeductionPerson={employmentId:string;spans:readonly {from:string;to:string}[];
 /** false: no Absent line for this employee (paid by the day, or their Payroll Policy already deducts absence days). */
 absent:boolean};
/** The days of one kind for one Pay Item, in date order. A day that counts nothing is kept, with the reason. */
export type AttendanceDeductionTotal={employmentId:string;kind:AttendanceDeductionKind;componentId:string;days:(AttendanceDeductionDay&{revisionId:string})[]};
/** A day, or a whole employee (no date), that cannot be counted, and why. */
export type AttendanceDeductionRefused={employmentId:string;reason:'leaveUnknown'|'overtimeUnsettled'|'leaveHidden';date:string|null};
/** A date another payroll line already charged: `${kind}|${employmentId}|${date}`. It is not counted again. */
export const attendanceDeductionDayKey=(kind:AttendanceDeductionKind,employmentId:string,date:string)=>`${kind}|${employmentId}|${date}`;

export async function attendanceDeductionRevisionsTx(tx:Tx,ctx:Pick<SessionContext,'tenantId'>,ruleId?:string):Promise<AttendanceDeductionSetting[]>{
 return tx.select({id:attendanceDeductionRevision.id,ruleId:attendanceDeductionRevision.ruleId,ordinal:attendanceDeductionRevision.ordinal,effectiveFrom:attendanceDeductionRevision.effectiveFrom,
   savedOn:attendanceDeductionRevision.savedOn,minutesComponentId:attendanceDeductionRevision.minutesComponentId,minutesMethod:attendanceDeductionRevision.minutesMethod,absentComponentId:attendanceDeductionRevision.absentComponentId})
  .from(attendanceDeductionRevision).where(and(eq(attendanceDeductionRevision.tenantId,ctx.tenantId),ruleId?eq(attendanceDeductionRevision.ruleId,ruleId):undefined))
  .orderBy(asc(attendanceDeductionRevision.ruleId),asc(attendanceDeductionRevision.ordinal));
}
/** How a refusal names an employee: name and employee code. Read only when something is refused. */
export async function attendanceDeductionEmployeeTx(tx:Tx,employmentId:string):Promise<string>{
 const [row]=await tx.select({name:person.fullName,code:employment.employeeCode}).from(employment).innerJoin(person,eq(person.id,employment.personId)).where(eq(employment.id,employmentId)).limit(1);
 return row?row.code?`${row.name} (${row.code})`:row.name:employmentId;
}
const datesOf=(spans:AttendanceDeductionPerson['spans'])=>{const out:string[]=[];
 for(const span of spans)for(let at=Date.parse(span.from+'T00:00:00Z');at<=Date.parse(span.to+'T00:00:00Z');at+=86_400_000)out.push(new Date(at).toISOString().slice(0,10));
 return out;};

/** `refused`: a screen passes a list and gets every refusal in it, with the days that could not be counted left out; the payroll run
 * passes none and stops at the first refusal, by name (AttendanceDeductionError). The days counted are the same either way.
 * `absentDates`: what absentDatesByEmployment answered for these employees over at least these dates, up to yesterday, from a caller
 * that needs every absent date itself: the same days are then not read twice. */
export async function attendanceDeductionDaysTx(tx:Tx,ctx:SessionContext,p:{people:readonly AttendanceDeductionPerson[];charged?:ReadonlySet<string>;refused?:AttendanceDeductionRefused[];absentDates?:ReadonlyMap<string,readonly string[]>}):Promise<AttendanceDeductionTotal[]>{
 const today=todayInKualaLumpur();let people=p.people.map(row=>({...row,spans:row.spans.filter(span=>span.from<=span.to&&span.from<=today)})).filter(row=>row.spans.length);
 if(!people.length)return [];
 const bounds=people.flatMap(row=>row.spans),from=bounds.reduce((least,span)=>span.from<least?span.from:least,bounds[0].from),last=bounds.reduce((most,span)=>span.to>most?span.to:most,bounds[0].to),to=last>today?today:last;
 const revisions=await attendanceDeductionRevisionsTx(tx,ctx);
 if(!revisions.some(row=>row.effectiveFrom<=to&&(row.minutesComponentId||row.absentComponentId)))return [];
 const settingOn=attendanceDeductionSettingOn(revisions),ids=people.map(row=>row.employmentId);
 // The dates of each employee, with the setting in force on them.
 const groupOn=await scheduleGroupLookupTx(tx,ids,from,to);
 const datesByEmployee=new Map(people.map(row=>[row.employmentId,datesOf(row.spans).filter(date=>date<=to)]));
 const settings=new Map(people.map(row=>[row.employmentId,new Map((datesByEmployee.get(row.employmentId)??[]).flatMap(date=>{const setting=settingOn(groupOn(row.employmentId,date),date);
  return setting&&(setting.minutesComponentId||setting.absentComponentId)?[[date,setting] as const]:[];}))]));
 const hidden=await leaveHiddenTx(tx,ctx,{ids,from,to,settings,settingOn,all:!!p.refused});
 if(hidden.length){
  if(!p.refused)throw new AttendanceDeductionError({reason:'leaveHidden',employee:await attendanceDeductionEmployeeTx(tx,hidden[0])},hidden[0]);
  p.refused.push(...hidden.map(employmentId=>({employmentId,reason:'leaveHidden' as const,date:null})));people=people.filter(row=>!hidden.includes(row.employmentId));
 }
 const stop=async(employmentId:string,reason:'leaveUnknown'|'overtimeUnsettled',date:string):Promise<void>=>{if(p.refused){p.refused.push({employmentId,reason,date});return;}
  throw new AttendanceDeductionError({reason,date,employee:await attendanceDeductionEmployeeTx(tx,employmentId)},employmentId);};
 const charged=(kind:AttendanceDeductionKind,employmentId:string,date:string)=>p.charged?.has(attendanceDeductionDayKey(kind,employmentId,date))===true;
 const totals=new Map<string,AttendanceDeductionTotal>();
 const add=(employmentId:string,kind:AttendanceDeductionKind,componentId:string,day:AttendanceDeductionTotal['days'][number])=>{const key=`${employmentId}|${kind}|${componentId}`,total=totals.get(key)??{employmentId,kind,componentId,days:[]};total.days.push(day);totals.set(key,total);};

 const late=people.filter(row=>[...settings.get(row.employmentId)!.values()].some(setting=>setting.minutesComponentId)).map(row=>row.employmentId);
 if(late.length){
  const rows=await tx.select({employmentId:attendance.employmentId,date:attendance.attendanceDate,lateIn:attendance.lateMinutes,earlyOut:attendance.earlyOutMinutes,trace:attendance.calcTrace,
    // null: the overtime of the day is not settled, so nobody knows yet how many late minutes it will take. Either its calculation
    // was refused, or the group takes late minutes from overtime that somebody must approve (not the Actual Hours method) and a
    // request for the day still waits: a day counted before the request was filed keeps its calculation without it until then.
    // No overtime calculation, one that offsets nothing, and a day nobody asked overtime for took 0 minutes.
    overtimeOffset:sql<number|null>`(case when ${attendance.calcTrace}->'overtimePattern' is null then 0 when ${attendance.calcTrace}#>>'{overtimePattern,status}'='recorded' then (
      select case when e.evidence#>>'{attendanceGroupPolicy,policy,overtime,enabled}'='true' and e.evidence#>>'{attendanceGroupPolicy,policy,overtime,offsetLateness}'='true' and (
         e.evidence#>>'{policyExecutionProposal,duration,status}' is distinct from 'calculated'
         or (e.evidence#>>'{attendanceGroupPolicy,policy,overtime,approval}'='manual' or e.evidence#>>'{attendanceGroupPolicy,policy,overtime,autoMethod}'<>'actual')
          and exists(select 1 from attendance_correction c where c.employment_id=attendance.employment_id and c.attendance_date=attendance.attendance_date
           and c.requested_ot_minutes is not null and c.cancelled_at is null and c.status='pending')) then null
        else coalesce((e.evidence#>>'{policyExecutionProposal,duration,lateOffsetMinutes}')::numeric,0) end from attendance_overtime_calculation_evidence e
      where e.calculation_id=(${attendance.calcTrace}#>>'{overtimePattern,calculationId}')::uuid and e.tenant_id=attendance.tenant_id) end)::float8`})
   .from(attendance).where(and(eq(attendance.tenantId,ctx.tenantId),rosterUuidSet(attendance.employmentId,late),gte(attendance.attendanceDate,from),lte(attendance.attendanceDate,to),
    ne(attendance.status,'absent'),or(gt(attendance.lateMinutes,0),gt(attendance.earlyOutMinutes,0))))
   .orderBy(asc(attendance.employmentId),asc(attendance.attendanceDate));
  const days=rows.flatMap(row=>{const setting=settings.get(row.employmentId)?.get(row.date);if(!setting?.minutesComponentId||charged('late_early',row.employmentId,row.date))return [];
   const minutes=(setting.minutesMethod==='early_out'?0:row.lateIn??0)+(setting.minutesMethod==='late_in'?0:row.earlyOut??0);return minutes>0?[{...row,setting}]:[];});
  if(days.length){
   const leaveOn=await approvedLeaveMeasurementsTx(tx,{employmentIds:[...new Set(days.map(row=>row.employmentId))],from,to,today}),exceptionOn=await exceptionLookupTx(tx);
   for(const {setting,...row} of days){
    const exempted=exceptionOn(setting.ruleId,row.date).enabled,leave=leaveOn.get(row.employmentId+':'+row.date);
    const result=countDeductionMinutes({lateIn:row.lateIn,earlyOut:row.earlyOut,trace:isAttendanceTrace(row.trace)?row.trace:null,leave:leave?leave.leave:[],overtimeOffset:row.overtimeOffset,exempted},setting.minutesMethod!);
    if(result.state==='unknown'){await stop(row.employmentId,result.reason,row.date);continue;}
    add(row.employmentId,'late_early',setting.minutesComponentId!,{date:row.date,lateIn:row.lateIn,earlyOut:row.earlyOut,leaveMinutes:result.leaveMinutes,leaveSession:result.leaveSession,overtimeOffset:result.overtimeOffset,
     exempted:result.exempted,counted:result.counted,method:setting.minutesMethod,revisionId:setting.id});
   }
  }
 }

 // An absent day is a day that is over: somebody who has not clocked in yet today is not absent.
 const absent=people.filter(row=>row.absent&&[...settings.get(row.employmentId)!.values()].some(setting=>setting.absentComponentId)).map(row=>row.employmentId),until=addCalendarDays(today,-1);
 if(absent.length&&from<=until){
  const counted=new Set(absent);
  for(const [employmentId,dates] of p.absentDates??await absentDatesByEmployment(tx,from,to,absent,{until}))for(const date of counted.has(employmentId)?dates:[]){
   const setting=settings.get(employmentId)?.get(date);if(!setting?.absentComponentId||charged('absent',employmentId,date))continue;
   add(employmentId,'absent',setting.absentComponentId,{date,lateIn:null,earlyOut:null,leaveMinutes:0,leaveSession:null,overtimeOffset:0,exempted:false,counted:1,method:null,revisionId:setting.id});
  }
 }
 return [...totals.values()];
}

/** Payroll rights alone show attendance, but not leave or the roster. Without them approved leave would look like lateness or
 * absence, so an employee with a setting and hidden leave stops the payroll instead of being charged. The group is the one the
 * reader can see, or the one recorded with the attendance. One statement; a second only when somebody is hidden. Returns those
 * employees, those with a setting the reader can see first; with `all` every one of them, else at least the first. */
async function leaveHiddenTx(tx:Tx,ctx:SessionContext,p:{ids:readonly string[];from:string;to:string;settings:ReadonlyMap<string,ReadonlyMap<string,AttendanceDeductionSetting>>;
 settingOn:ReturnType<typeof attendanceDeductionSettingOn>;all:boolean}):Promise<string[]>{
 // Who may read leave: HR of the employee's company (7760) or somebody related to the employee (7240), each answered once.
 const hidden=Array.from(await tx.execute<{id:string}>(sql`with administered as materialized (select app.employment_admin_maps(true)->'a' as companies)
  select ${employment.id} as id from ${employment}, administered where ${employment.tenantId}=${ctx.tenantId}::uuid and ${rosterUuidSet(employment.id,p.ids)}
   and administered.companies->'all' is null and administered.companies->'ids'->${employment.companyId}::text is null
   and not (${employment.id}=any((select app.access_visible_employment_ids())::uuid[])) order by 1`));
 if(!hidden.length)return [];
 const seen=hidden.filter(row=>p.settings.get(row.id)?.size).map(row=>row.id),others=hidden.filter(row=>!seen.includes(row.id)).map(row=>row.id);
 if(!others.length||!p.all&&seen.length)return seen;
 const recorded=await tx.selectDistinct({employmentId:attendance.employmentId,ruleId:sql<string|null>`${attendance.calcTrace}#>>'{schedule,ruleId}'`,date:attendance.attendanceDate}).from(attendance)
  .where(and(eq(attendance.tenantId,ctx.tenantId),rosterUuidSet(attendance.employmentId,others),gte(attendance.attendanceDate,p.from),lte(attendance.attendanceDate,p.to)))
  .orderBy(asc(attendance.employmentId),asc(attendance.attendanceDate));
 return [...new Set([...seen,...recorded.filter(row=>{const setting=p.settingOn(row.ruleId,row.date);return !!setting&&!!(setting.minutesComponentId||setting.absentComponentId);}).map(row=>row.employmentId)])];
}
