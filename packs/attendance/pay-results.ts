/** Board 77cc26d7 — THE reader of what attendance gives to Payroll: for many employees at once, each date with its Pay Item,
 * quantity, source and whether Payroll has it. Attendance Payroll Results, the daily table of an employee's Attendance screen and
 * Attendance Breakdown all show this. Reads only, under the reader's own access, and no lock. A fixed number of statements,
 * whatever the number of employees.
 *
 * It owns none of the rules it joins. Each answer comes from the owner that Payroll itself asks:
 *  - which dates: the cut-off period of each type and the days a company pays an employee for (packs/payroll/paid-days.ts);
 *  - pattern overtime, allowances and older formula results: readAttendanceBreakdownFactsTx, the records Payroll takes them from;
 *  - older overtime: the recorded minutes, less the days a pattern covers and the days kept as time off, as the overtime prefill.
 *    Payroll prices it only where it does not pay by Pay Item; elsewhere the result says that it is not paid;
 *  - Late In, Early Out and Absent: attendanceDeductionDaysTx, and for a closed payroll the days it stored;
 *  - absence deducted by the Payroll Policy: absentDatesByEmployment over the leave cut-off;
 *  - shift premium: shiftPremiumAmount, the amount the payroll prefill adds up.
 * Where an owner cannot answer, the result carries the refusal: a missing figure is never shown as zero.
 *
 * The result is plain data (lib/attendance-pay-results.ts), line by line, so that closing can store it and read it back. */
import {and,asc,eq,gt,gte,isNotNull,isNull,lte,or,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {attendance,attendanceCorrection,compensation,employment,payComponent,payrollAttendanceDeductionDay,payrollBatch,payrollIndividualTxn,rosterAssignment,shift} from '../../db/schema';
import {absentDatesByEmployment} from '../../core/absence-days';
import {absentStamp,eligibleDates,overtimeLineOf,readAttendanceBreakdownFactsTx,type LineFact,type PatternFact} from '../../core/attendance-breakdown-read';
import {isModuleEnabled} from '../../core/entitlements';
import {rosterUuidSet} from '../../core/roster-write-batches';
import {uuidArrayParam} from '../../db/sql-arrays';
import type {AttendanceDeductionKind} from '../../lib/attendance-deduction';
import type {AttendancePayAmount,AttendancePayLine,AttendancePayNote,AttendancePayOvertimeDay,AttendancePayPosting,AttendancePayRecordedDay,AttendancePayRefusal,AttendancePayResult} from '../../lib/attendance-pay-results';
import {HR_LOCAL_TZ,todayInKualaLumpur} from '../../lib/hr-date';
import {addCalendarDays} from '../../lib/hr-date-calendar';
import {monthBoundsOf} from '../../lib/payroll-exclusion-dates';
import {addMonths} from '../../lib/roster-month';
import {exactOvertimeMinutesText} from '../../lib/overtime-records';
import {ordinaryHourlyRate,shiftPremiumAmount} from '../../lib/shift-premium';
import {EXCLUDE_TOIL_BANKED_DAYS,attendanceDeductionItemsTx,companyPaidDaysTx,daysCreditedByHrTx,employmentCutOffPeriodsTx,overtimeSourceUnavailable,payrollCompensationEffectiveOn,
 payrollEmploymentEnd,payrollPairKey,type CompanyPaidDays,type PaidDaysEmployee,type PaidPeriod} from '../payroll/service';
import {attendanceDeductionDaysTx,type AttendanceDeductionPerson,type AttendanceDeductionRefused} from './deduction-days';
import {attendanceDeductionPayable} from './deduction-settings';
import {companiesWithOvertimeMonthlyLimitTx} from './overtime-monthly-limit';
import {listCoveredOvertimeDaysTx} from './overtime-patterns';

type Span={from:string;to:string};
/** One result to fill: an employee, the company that pays the dates, and the payroll month. */
type Scope={result:AttendancePayResult;month:{start:string;end:string};overtime:Span[];attendance:Span[];leave:Span[];
 payMode:string|null;hourlyRate:number;terminatedOn:string|null;attendanceOn:boolean};
type Run={status:string;imported:boolean;paid:boolean;absent:{days:number}|null;olderOvertime:boolean;byPayItem:boolean;premium:string|null};
const PAGE_MAX=1000;
const inSpans=(spans:readonly Span[],date:string)=>spans.some(span=>date>=span.from&&date<=span.to);
const narrowed=(spans:readonly Span[],from?:string,to?:string)=>spans.flatMap(span=>{const start=from&&from>span.from?from:span.from,end=to&&to<span.to?to:span.to;return start<=end?[{from:start,to:end}]:[];});
const dayKey=(employmentId:string,date:string)=>`${employmentId}|${date}`;

/** What bounds the payroll days of an employee, for a caller that reads the employees anyway (`employees` below). */
export const paidDaysFields=()=>({currentCompanyId:employment.companyId,hiredOn:employment.hiredOn,terminatedOn:payrollEmploymentEnd,employedUntil:employment.terminatedOn});
/** The first and the last of some dates. */
export const spanOf=(spans:readonly Span[]):Span|null=>spans.length?{from:spans.reduce((least,span)=>span.from<least?span.from:least,spans[0].from),to:spans.reduce((most,span)=>span.to>most?span.to:most,spans[0].to)}:null;
/** The dates of overtime and attendance that one company pays one employee for in a payroll month, inside the dates asked for. */
export const coveredSpans=(days:CompanyPaidDays,own:{overtime:PaidPeriod;attendance:PaidPeriod},from?:string,to?:string)=>({overtime:narrowed(days.within(own.overtime),from,to),attendance:narrowed(days.within(own.attendance),from,to)});

/** One result for each employee, each of these companies that employed them on a day of the month, and each payroll month.
 * `from` and `to` narrow the dates inside the periods of those months. `employees`: the same people, where the caller has just read them. */
export async function attendancePayResultsTx(tx:Tx,ctx:SessionContext,p:{employmentIds:readonly string[];employees?:readonly PaidDaysEmployee[];companyIds:readonly string[];payMonths:readonly string[];from?:string;to?:string}):Promise<AttendancePayResult[]>{
 const ids=[...new Set(p.employmentIds)],months=[...new Set(p.payMonths)].sort();
 if(ids.length>PAGE_MAX)throw new RangeError('Ask for the results of fewer employees at a time.');
 if(!ids.length||!p.companyIds.length||!months.length)return [];
 const employees=p.employees?[...p.employees].sort((a,b)=>a.employmentId<b.employmentId?-1:1):await tx.select({employmentId:employment.id,...paidDaysFields()}).from(employment)
  .where(and(eq(employment.tenantId,ctx.tenantId),rosterUuidSet(employment.id,ids))).orderBy(asc(employment.id));
 const scopes:Scope[]=[],endOf=new Map(employees.map(row=>[row.employmentId,row.terminatedOn]));
 // A list asks for one month; the dates of one employee touch the few months whose cut-off periods hold them.
 for(const payMonth of months){
  const month=monthBoundsOf(payMonth+'-01');
  const paid=[...(await companyPaidDaysTx(tx,{employees,companyIds:p.companyIds,payPeriod:payMonth,from:monthBoundsOf(addMonths(payMonth,-1)+'-01').start,to:monthBoundsOf(addMonths(payMonth,1)+'-01').end})).values()];
  if(!paid.length)continue;
  const periods=await employmentCutOffPeriodsTx(tx,{pairs:paid,payPeriod:payMonth,types:['overtime','attendance','leave']});
  const pay=new Map((await tx.select({employmentId:compensation.employmentId,payMode:compensation.payMode,basic:compensation.basicSalary,allowance:compensation.monthlyAllowance}).from(compensation)
   .innerJoin(employment,eq(employment.id,compensation.employmentId)).where(and(eq(compensation.tenantId,ctx.tenantId),rosterUuidSet(compensation.employmentId,paid.map(row=>row.employmentId)),payrollCompensationEffectiveOn(payMonth))))
   .map(row=>[row.employmentId,row]));
  for(const days of paid){
   const own=periods.get(payrollPairKey(days))!,salary=pay.get(days.employmentId),notes:AttendancePayNote[]=[];
   if([own.overtime,own.attendance,month].some(period=>days.excluded(period)))notes.push({kind:'excluded'});
   const dated=coveredSpans(days,own,p.from,p.to);
   scopes.push({month,payMode:salary?.payMode??null,hourlyRate:salary?ordinaryHourlyRate(salary.basic,salary.allowance):0,terminatedOn:endOf.get(days.employmentId)??null,
    attendanceOn:isModuleEnabled(ctx,'attendance',days.companyId),
    ...dated,leave:narrowed(days.within(own.leave),p.from,p.to),
    result:{employmentId:days.employmentId,companyId:days.companyId,payMonth,periods:{overtime:own.overtime,attendance:own.attendance,leave:own.leave},covered:spanOf([...dated.overtime,...dated.attendance]),amountsVisible:false,lines:[],overtimeDays:[],recordedDays:[],refusals:[],notes}});
  }
 }
 if(!scopes.length)return [];
 const scopeIds=[...new Set(scopes.map(scope=>scope.result.employmentId))],companies=[...new Set(scopes.map(scope=>scope.result.companyId))];
 const spans=scopes.flatMap(scope=>[...scope.overtime,...scope.attendance,...scope.leave]);
 // A weekly allowance of the month can begin or end up to six days outside it.
 const from=[...spans.map(span=>span.from),...scopes.map(scope=>addCalendarDays(scope.month.start,-6))].reduce((least,date)=>date<least?date:least);
 const to=[...spans.map(span=>span.to),...scopes.map(scope=>addCalendarDays(scope.month.end,6))].reduce((most,date)=>date>most?date:most);
 const facts=await readAttendanceBreakdownFactsTx(tx,new Map(scopeIds.map(id=>[id,[]])),from,to,undefined,companies);
 for(const {result} of scopes)result.amountsVisible=facts.amountVisible.get(result.companyId)===true;
 const runs=await runsTx(tx,ctx,{ids:scopeIds,companyIds:companies,months});
 const runOf=(result:AttendancePayResult)=>runs.get(`${result.employmentId}|${result.companyId}|${result.payMonth}`);
 const sent=(result:AttendancePayResult):AttendancePayPosting=>({state:'sent',payMonth:result.payMonth,final:runOf(result)?.status==='closed'});
 const money=(result:AttendancePayResult,amount:string):AttendancePayAmount=>result.amountsVisible?{state:'shown',amount}:{state:'hidden'};
 // Payroll that pays by Pay Item (typed pay items) never reads the older overtime amount: a processed run says how it was paid,
 // and any other month follows the module, as the run will.
 const byPayItem=isModuleEnabled(ctx,'typed_pay_components'),olderHasNoItem=(result:AttendancePayResult)=>{const run=runOf(result);return run?.paid&&!run.imported?run.byPayItem:byPayItem;};
 const scopesOf=Map.groupBy(scopes,scope=>scope.result.employmentId);
 const scopeOn=(employmentId:string,date:string,type:'overtime'|'attendance'|'leave')=>(scopesOf.get(employmentId)??[]).filter(scope=>inSpans(scope[type],date));

 const rows=await tx.select({id:attendance.id,employmentId:attendance.employmentId,date:attendance.attendanceDate,lateIn:attendance.lateMinutes,earlyOut:attendance.earlyOutMinutes,otMinutes:attendance.otMinutes,status:attendance.status,
   marker:sql<unknown>`${attendance.calcTrace}->'overtimePattern'`,cashEligible:sql<boolean>`${EXCLUDE_TOIL_BANKED_DAYS}`}).from(attendance)
  .where(and(eq(attendance.tenantId,ctx.tenantId),rosterUuidSet(attendance.employmentId,scopeIds),gte(attendance.attendanceDate,from),lte(attendance.attendanceDate,to),
   or(gt(attendance.lateMinutes,0),gt(attendance.earlyOutMinutes,0),gt(attendance.otMinutes,0),sql`${attendance.calcTrace}#>>'{overtimePattern,status}'='refused'`)))
  .orderBy(asc(attendance.employmentId),asc(attendance.attendanceDate));
 const recorded=new Map<Scope,Map<string,AttendancePayRecordedDay>>(scopes.map(scope=>[scope,new Map()]));
 const recordedOn=(scope:Scope,date:string)=>{const days=recorded.get(scope)!,day=days.get(date)??{date,lateIn:0,earlyOut:0,absent:false};days.set(date,day);return day;};
 for(const row of rows)if(row.status!=='absent'&&(row.lateIn||row.earlyOut))for(const scope of scopeOn(row.employmentId,row.date,'attendance'))Object.assign(recordedOn(scope,row.date),{lateIn:row.lateIn??0,earlyOut:row.earlyOut??0});

 // ── Overtime ──
 const older=rows.filter(row=>(row.otMinutes??0)>0),withOlder=[...new Set(older.map(row=>row.employmentId))];
 const covered=new Set((withOlder.length?await listCoveredOvertimeDaysTx(tx,ctx,{employmentIds:withOlder,from,to}):[]).map(row=>`${dayKey(row.employmentId,row.date)}|${row.companyId??''}`));
 const held=rows.filter(row=>overtimeSourceUnavailable({overtimePattern:row.marker}));
 const creditedByHr=await daysCreditedByHrTx(tx,held.filter(row=>!row.cashEligible)),heldDays=new Set(held.map(row=>dayKey(row.employmentId,row.date)));
 const linesOf=Map.groupBy(facts.lines,line=>line.calculationId);
 const approvals=await overtimeApprovalsTx(tx,ctx,{days:[...facts.patterns.filter(row=>row.approvalStatus==='approved'),...older].map(row=>({employmentId:row.employmentId,date:row.date}))});
 for(const fact of facts.patterns)for(const {result} of scopeOn(fact.employmentId,fact.date,'overtime')){
  // A retired Attendance Formula paid the day: its own line says so.
  if(fact.companyId!==result.companyId||(!fact.calculationId&&fact.settlementMode==='cash'))continue;
  addPattern(result,fact,fact.calculationId?linesOf.get(fact.calculationId)??[]:[],approvals.get(dayKey(fact.employmentId,fact.date))??null);
 }
 for(const row of rows){const key=dayKey(row.employmentId,row.date);
  for(const {result} of scopeOn(row.employmentId,row.date,'overtime')){
   if(covered.has(`${key}|${result.companyId}`))continue;
   if(heldDays.has(key)){
    if(result.overtimeDays.some(day=>day.date===row.date))continue;
    const state=creditedByHr.has(key)?'time_off' as const:'refused' as const;result.overtimeDays.push({date:row.date,kind:'pattern',minutes:null,state,posting:{state:'not_sent'}});
    if(state==='refused')result.refusals.push({reason:'overtimeRefused',date:row.date});
    continue;
   }
   if(!((row.otMinutes??0)>0))continue;
   const minutes={numerator:String(row.otMinutes),denominator:'1'},run=runOf(result),noItem=olderHasNoItem(result);
   // A closed payroll that took no overtime from attendance reads nothing any more; the note below says so.
   const posting:AttendancePayPosting=noItem?{state:'not_sent'}:run?.paid&&run.olderOvertime?sent(result):run?.paid&&run.status==='closed'?{state:'not_sent'}:{state:'at_processing'};
   if(!row.cashEligible){result.overtimeDays.push({date:row.date,kind:'older',minutes,state:'time_off',posting:{state:'not_sent'}});continue;}
   result.overtimeDays.push({date:row.date,kind:'older',minutes,state:'counted',posting});
   result.lines.push({key:`older|${row.id}`,category:'overtime',date:row.date,periodFrom:row.date,periodTo:row.date,payItem:null,payItemState:noItem?'none':'payroll',effect:'earning',inputType:'quantity',
    quantity:String(row.otMinutes),unit:'minutes',amount:{state:noItem?'not_paid':'priced_at_payroll'},source:{kind:'overtime_older',attendanceId:row.id,approvedOn:approvals.get(key)??null},posting});
  }
 }

 // ── Allowances and older formula results ──
 const inMonthDates=(periodEnd:string)=>(!p.from||periodEnd>=p.from)&&(!p.to||periodEnd<=p.to);
 for(const fact of facts.allowances)for(const {result} of scopesOf.get(fact.employmentId)??[]){
  if(!fact.qualified||fact.companyId!==result.companyId||fact.payMonth!==result.payMonth||!inMonthDates(fact.periodTo))continue;
  result.lines.push({key:`allowance|${fact.id}`,category:'allowance',date:fact.periodFrom===fact.periodTo?fact.periodTo:null,periodFrom:fact.periodFrom,periodTo:fact.periodTo,
   payItem:fact.payItemCode!==null?{id:fact.payItemId,code:fact.payItemCode,name:fact.payItemName??''}:null,payItemState:fact.payItemCode!==null?'known':'hidden',effect:fact.policyType==='deduction'?'deduction':'earning',
   inputType:'amount',quantity:null,unit:null,amount:money(result,fact.amount),source:{kind:'allowance',resultId:fact.id,code:fact.code,name:fact.name,days:[...eligibleDates(fact.evidence)].sort()},
   posting:fact.batchPeriod?{state:'sent',payMonth:fact.batchPeriod,final:fact.batchStatus==='closed'}:{state:'not_sent'}});
 }
 for(const fact of facts.formulas)for(const {result} of scopeOn(fact.employmentId,fact.periodTo,'attendance')){
  if(fact.companyId!==result.companyId)continue;
  const unit=fact.unit==='days'||fact.unit==='hours'||fact.unit==='minutes'?fact.unit:null;
  result.lines.push({key:`formula|${fact.id}`,category:'formula',date:fact.periodFrom===fact.periodTo?fact.periodTo:null,periodFrom:fact.periodFrom,periodTo:fact.periodTo,
   payItem:fact.payItemCode!==null?{id:fact.payItemId,code:fact.payItemCode,name:fact.payItemName??''}:null,payItemState:fact.payItemCode!==null?'known':'hidden',effect:fact.payItemKind==='deduction'?'deduction':'earning',
   inputType:unit?'quantity':'amount',quantity:unit?fact.quantity:null,unit,amount:money(result,fact.amount),source:{kind:'formula',resultId:fact.id,code:fact.code,name:fact.description},
   posting:fact.batchPeriod?{state:'sent',payMonth:fact.batchPeriod,final:fact.batchStatus==='closed'}:{state:'not_sent'}});
 }

 // ── Late In, Early Out and Absent ──
 const payable=attendanceDeductionPayable(ctx),yesterday=addCalendarDays(todayInKualaLumpur(),-1);
 // Every absent date of the periods, read once: the deduction by the Schedule Group, the one by the Payroll Policy and the days shown.
 const absentSpans=scopes.filter(scope=>scope.attendanceOn).flatMap(scope=>[...scope.attendance,...(facts.deducting.has(scope.result.employmentId)?scope.leave:[])]);
 const absentFrom=absentSpans.reduce((least,span)=>span.from<least?span.from:least,absentSpans[0]?.from??''),absentTo=absentSpans.reduce((most,span)=>span.to>most?span.to:most,'');
 const absentDates=absentSpans.length&&absentFrom<=yesterday?await absentDatesByEmployment(tx,absentFrom,absentTo,scopeIds,{until:yesterday}):new Map<string,string[]>();
 const countable=scopes.filter(scope=>payable&&scope.attendanceOn&&scope.payMode!==null&&scope.payMode!=='hourly'&&scope.attendance.length);
 const people=[...Map.groupBy(countable,scope=>scope.result.employmentId)].map(([employmentId,own]):AttendanceDeductionPerson=>({employmentId,spans:own.flatMap(scope=>scope.attendance),
  absent:own.some(scope=>scope.payMode!=='daily')&&!facts.deducting.has(employmentId)}));
 const refused:AttendanceDeductionRefused[]=[],live=await attendanceDeductionDaysTx(tx,ctx,{people,refused,absentDates});
 const stored=await storedDeductionsTx(tx,ctx,{ids:scopeIds,from,to});
 const items=new Map((await attendanceDeductionItemsTx(tx,ctx,{itemIds:[...live.map(total=>total.componentId),...[...stored.values()].map(row=>row.componentId)].filter((id):id is string=>!!id)})).map(item=>[item.id,item]));
 const closed=(result:AttendancePayResult)=>{const run=runOf(result);return run?.status==='closed'&&run.paid;};
 const addDeduction=(result:AttendancePayResult,kind:AttendanceDeductionKind,componentId:string|null,day:{date:string;lateIn:number|null;earlyOut:number|null;leaveMinutes:number;leaveSession:StoredDeduction['leaveSession'];overtimeOffset:number;exempted:boolean;counted:number;
  method:Extract<AttendancePayLine['source'],{kind:'late_early'}>['method'];revisionId:string},posting:AttendancePayPosting)=>{
  const item=componentId?items.get(componentId):undefined;
  result.lines.push({key:`${kind}|${day.date}`,category:kind,date:day.date,periodFrom:day.date,periodTo:day.date,payItem:item?{id:item.id,code:item.code,name:item.name}:null,payItemState:item?'known':'hidden',
   effect:'deduction',inputType:'quantity',quantity:String(day.counted),unit:kind==='absent'?'days':'minutes',amount:{state:'priced_at_payroll'},posting,
   source:kind==='absent'?{kind:'absent',revisionId:day.revisionId}:{kind:'late_early',revisionId:day.revisionId,method:day.method,lateIn:day.lateIn??0,earlyOut:day.earlyOut??0,leaveMinutes:day.leaveMinutes,leaveSession:day.leaveSession,
    overtimeOffset:day.overtimeOffset,exempted:day.exempted}});
 };
 for(const total of live)for(const day of total.days)for(const scope of scopeOn(total.employmentId,day.date,'attendance')){
  const {result}=scope;if(!countable.includes(scope)||closed(result)||(total.kind==='absent'&&scope.payMode==='daily'))continue;
  const before=stored.get(`${total.kind}|${dayKey(total.employmentId,day.date)}`),own=before&&before.companyId===result.companyId&&before.payMonth===result.payMonth;
  if(before&&!own&&before.counted>0){result.notes.push({kind:'chargedEarlier',date:day.date,payMonth:before.payMonth});continue;}
  const same=own&&before.final!==null&&before.counted===day.counted&&before.componentId===total.componentId;
  addDeduction(result,total.kind,total.componentId,day,same?{state:'sent',payMonth:result.payMonth,final:false}:{state:'at_processing'});
 }
 // A closed payroll keeps what it deducted, whatever the settings say now.
 for(const row of stored.values())for(const {result} of scopeOn(row.employmentId,row.date,'attendance'))
  if(closed(result)&&row.companyId===result.companyId&&row.payMonth===result.payMonth)addDeduction(result,row.kind,row.componentId,row,{state:'sent',payMonth:result.payMonth,final:true});
 for(const refusal of refused)for(const scope of refusal.date===null?scopesOf.get(refusal.employmentId)??[]:scopeOn(refusal.employmentId,refusal.date,'attendance')){
  if(!countable.includes(scope)||closed(scope.result))continue;
  if(refusal.date!==null){const before=stored.get(`late_early|${dayKey(refusal.employmentId,refusal.date)}`);if(before&&before.counted>0&&(before.companyId!==scope.result.companyId||before.payMonth!==scope.result.payMonth))continue;}
  scope.result.refusals.push({reason:refusal.reason,date:refusal.date});
 }

 // ── Absent days: what is recorded, and what the Payroll Policy deducts from basic pay ──
 // Leave that the reader cannot see would look like absence, so somebody whose leave is hidden gets no absent day at all.
 const leaveHidden=new Set(refused.filter(row=>row.reason==='leaveHidden').map(row=>row.employmentId));
 for(const [employmentId,dates] of absentDates)for(const date of leaveHidden.has(employmentId)?[]:dates){
  for(const scope of scopeOn(employmentId,date,'attendance'))if(scope.attendanceOn)recordedOn(scope,date).absent=true;
  if(facts.deducting.has(employmentId))for(const scope of scopeOn(employmentId,date,'leave')){
   if(scope.payMode!=='monthly')continue;
   scope.result.lines.push({key:`policy|${date}`,category:'absent',date,periodFrom:date,periodTo:date,payItem:null,payItemState:'policy',effect:'deduction',inputType:'quantity',quantity:'1',unit:'days',amount:{state:'priced_at_payroll'},
    source:{kind:'absent_policy'},posting:{state:'at_processing'}});
  }
 }

 await addShiftPremiumTx(tx,ctx,{scopes,ids:scopeIds,from,to,runOf});

 // ── What the reader of the page must know about a result ──
 const waitingAllowances=await companiesWaitingForAllowancesTx(tx,ctx,{companyIds:companies,months});
 const limited=await companiesWithOvertimeMonthlyLimitTx(tx,ctx,{companyIds:companies,date:to});
 for(const scope of scopes){const {result}=scope,run=runOf(result),{notes}=result;
  result.recordedDays=[...recorded.get(scope)!.values()].sort((a,b)=>a.date<b.date?-1:1);
  if(!facts.deducting.has(result.employmentId)||scope.payMode!=='monthly')result.periods.leave=null;
  if(!scope.attendanceOn)notes.push({kind:'attendanceOff'});
  if(scope.payMode===null){if(result.amountsVisible)notes.push({kind:'noSalary'});else result.refusals.push({reason:'payHidden',date:null});}
  else if(scope.payMode==='hourly'||scope.payMode==='daily')notes.push({kind:scope.payMode});
  if(!payable)notes.push({kind:'deductionsOff'});
  if(run?.imported)notes.push({kind:'imported'});
  if(result.overtimeDays.some(day=>day.kind==='older'&&day.state==='counted')){if(olderHasNoItem(result))notes.push({kind:'olderOvertimeNoItem'});else if(run?.paid&&!run.imported&&!run.olderOvertime)notes.push({kind:'olderOvertimeNotPaid'});}
  if(waitingAllowances.has(`${result.companyId}|${result.payMonth}`))notes.push({kind:'allowanceNotCalculated'});
  if(limited.has(result.companyId)&&result.overtimeDays.some(day=>day.kind==='pattern'&&day.state==='counted'))notes.push({kind:'monthlyLimit'});
  const cutOff=[result.periods.overtime.end,result.periods.attendance.end].reduce((least,date)=>date<least?date:least);
  if(scope.terminatedOn&&scope.terminatedOn<=scope.month.end&&scope.terminatedOn>cutOff)notes.push({kind:'leaverAfterPeriod',date:addCalendarDays(cutOff,1)});
  const policyDays=result.lines.filter(line=>line.payItemState==='policy');
  if(run?.paid&&!run.imported&&result.periods.leave&&!p.from&&!p.to){
   const deducted=run.absent?.days??0;
   if(deducted===policyDays.length)for(const line of policyDays)line.posting=sent(result);
   else notes.push({kind:'absentDiffers',days:deducted});
  }
  // Without payroll rights for the company its Pay Items stay hidden with the amounts, whoever owns the line.
  if(!result.amountsVisible)for(const line of result.lines)if(line.payItem){line.payItem=null;line.payItemState='hidden';}
  const order=['overtime','allowance','shift_premium','late_early','absent','formula'];
  result.lines.sort((a,b)=>a.periodTo===b.periodTo?order.indexOf(a.category)-order.indexOf(b.category)||(a.key<b.key?-1:1):a.periodTo<b.periodTo?-1:1);
  result.overtimeDays.sort((a,b)=>a.date<b.date?-1:1);result.refusals.sort((a,b)=>(a.date??'')<(b.date??'')?-1:1);
 }
 return scopes.map(scope=>scope.result);
}

/** One pattern day: its lines when it counts, or the reason it does not. */
function addPattern(result:AttendancePayResult,fact:PatternFact,lines:readonly LineFact[],approvedOn:string|null){
 const minutes=fact.payableNumerator!==null&&fact.payableDenominator!==null&&fact.durationOutcome!=='refused'?{numerator:fact.payableNumerator,denominator:fact.payableDenominator}:null;
 // The overtime's own record says that it was sent. Its run is read with payroll rights, which somebody does not have who is HR in another
 // company and only manages people in this one. No screen brings such a reader here any more (attendancePayCompaniesTx), and if one ever does,
 // they read that it was sent. (An allowance and a formula result are read by HR of the company alone, who have payroll rights.)
 const posting:AttendancePayPosting=fact.settlementMode!=='cash'?{state:'not_sent'}:fact.batchPeriod?{state:'sent',payMonth:fact.batchPeriod,final:fact.batchStatus==='closed'}:{state:'sent_unseen'};
 const approved=fact.approvalStatus==='approved'||fact.approvalStatus==='notRequired',positive=!!minutes&&/[1-9]/.test(minutes.numerator);
 const state:AttendancePayOvertimeDay['state']=fact.settlementMode==='toil'?'time_off':fact.outcome==='ready'&&approved&&fact.transferable&&minutes?positive?'counted':'ineligible'
  :fact.approvalStatus==='pending'?'waiting':fact.approvalStatus==='rejected'?'rejected':fact.outcome==='ineligible'||(fact.outcome==='ready'&&!approved)?'ineligible':'refused';
 // A calculation that found no overtime at all has nothing to say.
 if(state==='ineligible'&&!positive)return;
 result.overtimeDays.push({date:fact.date,kind:'pattern',minutes,state,posting});
 if(state==='refused'){result.refusals.push({reason:'overtimeRefused',date:fact.date});return;}
 if(state!=='counted')return;
 const base={category:'overtime' as const,date:fact.date,periodFrom:fact.date,periodTo:fact.date,effect:'earning' as const,posting,
  source:{kind:'overtime_pattern' as const,sourceId:fact.sourceId,calculationId:fact.calculationId!,approval:fact.approvalStatus as 'approved'|'notRequired',approvedOn,pattern:fact.patternName}};
 if(!result.amountsVisible||!lines.length){result.lines.push({...base,key:`pattern|${fact.calculationId}`,payItem:null,payItemState:result.amountsVisible?'payroll':'hidden',inputType:'quantity',
  quantity:exactOvertimeMinutesText({unit:'minutes',...minutes!}),unit:'minutes',amount:result.amountsVisible?{state:'priced_at_payroll'}:{state:'hidden'}});return;}
 for(const [at,line] of lines.entries()){const shown=overtimeLineOf(line,fact.minorScale);
  result.lines.push({...base,key:`pattern|${fact.calculationId}|${at}`,payItem:{id:line.componentId,code:line.code,name:line.name},payItemState:'known',inputType:shown.quantity?'quantity':'amount',
   quantity:shown.quantity?.value??null,unit:shown.quantity?.unit??null,amount:shown.amount});}
}

/** The regular payroll of each month for these employees: whether they are on it and what it took from attendance. One statement. */
async function runsTx(tx:Tx,ctx:SessionContext,p:{ids:readonly string[];companyIds:readonly string[];months:readonly string[]}):Promise<Map<string,Run>>{
 const rows=await tx.execute<{employmentId:string;companyId:string;payMonth:string;status:string;imported:boolean;paid:boolean;statutory:unknown;olderOvertime:boolean|null;byPayItem:boolean|null;premium:string|null}>(sql`
  select e.id::text as "employmentId",b.company_id::text as "companyId",b.pay_period as "payMonth",b.status::text as status,b.history_import_attempt_id is not null as imported,s.id is not null as paid,
   jsonb_build_object('absent',s.statutory->'absent') as statutory,(i.ot_source='attendance' and i.overtime_amount>0) as "olderOvertime",(s.statutory#>>'{reportContext,itemization}'='complete') as "byPayItem",premium.amount::text as premium
  from payroll_batch b cross join unnest(${uuidArrayParam(p.ids)}) as e(id)
  left join payslip s on s.batch_id=b.id and s.employment_id=e.id
  left join payroll_input i on i.batch_id=b.id and i.employment_id=e.id
  left join lateral (select bc.amount from payroll_batch_component bc join pay_component c on c.id=bc.component_id where bc.batch_id=b.id and bc.employment_id=e.id and c.code='SHIFT_DIFFERENTIAL' limit 1) premium on true
  where b.tenant_id=${ctx.tenantId}::uuid and b.company_id=any(${uuidArrayParam(p.companyIds)}) and b.pay_period in (select value from jsonb_array_elements_text(${JSON.stringify(p.months)}::jsonb)) and b.run_type='regular'
   and (s.id is not null or (b.history_import_attempt_id is null and (i.id is not null or premium.amount is not null)))
  order by e.id,b.company_id,b.pay_period,(b.history_import_attempt_id is not null),b.run_seq`);
 const out=new Map<string,Run>();
 for(const row of rows){const key=`${row.employmentId}|${row.companyId}|${row.payMonth}`,found=out.get(key);
  // An AIHR payroll speaks for the month; an import speaks where there is none.
  if(found&&row.imported)continue;
  out.set(key,{status:row.status,imported:row.imported,paid:row.paid,absent:absentStamp(row.statutory),olderOvertime:row.olderOvertime===true,byPayItem:row.byPayItem===true,premium:row.premium});}
 return out;
}

type StoredDeduction={kind:AttendanceDeductionKind;employmentId:string;date:string;companyId:string;payMonth:string;componentId:string|null;final:boolean|null;lateIn:number|null;earlyOut:number|null;leaveMinutes:number;
 leaveSession:typeof payrollAttendanceDeductionDay.$inferSelect['leaveSession'];overtimeOffset:number;exempted:boolean;counted:number;method:null;revisionId:string};
/** The days Payroll stored behind its own lines, by kind, employee and date. `final` is null while no processed run has the line. */
async function storedDeductionsTx(tx:Tx,ctx:SessionContext,p:{ids:readonly string[];from:string;to:string}):Promise<Map<string,StoredDeduction>>{
 const day=payrollAttendanceDeductionDay,txn=payrollIndividualTxn;
 const rows=await tx.select({kind:day.kind,employmentId:day.employmentId,date:day.attendanceDate,companyId:txn.companyId,payMonth:txn.payPeriod,componentId:txn.componentId,status:payrollBatch.status,lateIn:day.lateInMinutes,earlyOut:day.earlyOutMinutes,
   leaveMinutes:day.leaveMinutes,leaveSession:day.leaveSession,overtimeOffset:day.overtimeOffsetMinutes,exempted:day.exempted,counted:day.counted,revisionId:day.settingRevisionId})
  .from(day).innerJoin(txn,eq(txn.id,day.txnId)).leftJoin(payrollBatch,eq(payrollBatch.id,txn.batchId))
  .where(and(eq(day.tenantId,ctx.tenantId),rosterUuidSet(day.employmentId,p.ids),gte(day.attendanceDate,p.from),lte(day.attendanceDate,p.to))).orderBy(asc(day.employmentId),asc(day.attendanceDate),asc(day.counted));
 return new Map(rows.flatMap(({status,companyId,payMonth,...row})=>companyId&&payMonth?[[`${row.kind}|${dayKey(row.employmentId,row.date)}`,{...row,companyId,payMonth,method:null,final:status==='closed'?true:status==='processed'?false:null}] as const]:[]));
}

/** The date the overtime request of each day was approved. One statement. */
async function overtimeApprovalsTx(tx:Tx,ctx:SessionContext,p:{days:readonly {employmentId:string;date:string}[]}):Promise<Map<string,string>>{
 if(!p.days.length)return new Map();
 const rows=await tx.selectDistinctOn([attendanceCorrection.employmentId,attendanceCorrection.attendanceDate],{employmentId:attendanceCorrection.employmentId,date:attendanceCorrection.attendanceDate,
   on:sql<string|null>`(${attendanceCorrection.decidedAt} at time zone ${HR_LOCAL_TZ})::date::text`}).from(attendanceCorrection)
  .where(and(eq(attendanceCorrection.tenantId,ctx.tenantId),eq(attendanceCorrection.status,'approved'),isNull(attendanceCorrection.cancelledAt),isNotNull(attendanceCorrection.requestedOtMinutes),isNotNull(attendanceCorrection.decidedAt),
   sql`(${attendanceCorrection.employmentId},${attendanceCorrection.attendanceDate}) in (select d.employment_id,d.day from unnest(${uuidArrayParam(p.days.map(day=>day.employmentId))},${`{${p.days.map(day=>day.date).join(',')}}`}::date[]) as d(employment_id,day))`))
  .orderBy(asc(attendanceCorrection.employmentId),asc(attendanceCorrection.attendanceDate),sql`${attendanceCorrection.decidedAt} desc`);
 return new Map(rows.flatMap(row=>row.on?[[dayKey(row.employmentId,row.date),row.on] as const]:[]));
}

/** The worked shifts that carry a premium, with the amount Payroll adds up for them. Two statements, one where nobody has any. */
async function addShiftPremiumTx(tx:Tx,ctx:SessionContext,p:{scopes:readonly Scope[];ids:readonly string[];from:string;to:string;runOf:(result:AttendancePayResult)=>Run|undefined}){
 if(!isModuleEnabled(ctx,'typed_pay_components'))return;
 const rows=await tx.select({employmentId:attendance.employmentId,date:attendance.attendanceDate,minutes:attendance.workedMinutes,premium:shift.differential,code:shift.code,name:shift.name}).from(attendance)
  .innerJoin(rosterAssignment,and(eq(rosterAssignment.employmentId,attendance.employmentId),eq(rosterAssignment.shiftDate,attendance.attendanceDate))).innerJoin(shift,eq(shift.id,rosterAssignment.shiftId))
  .where(and(eq(attendance.tenantId,ctx.tenantId),rosterUuidSet(attendance.employmentId,p.ids),gte(attendance.attendanceDate,p.from),lte(attendance.attendanceDate,p.to),gt(attendance.workedMinutes,0),isNotNull(shift.differential)))
  .orderBy(asc(attendance.employmentId),asc(attendance.attendanceDate));
 if(!rows.length)return;
 const [item]=await tx.select({id:payComponent.id,code:payComponent.code,name:payComponent.name}).from(payComponent).where(and(eq(payComponent.tenantId,ctx.tenantId),eq(payComponent.code,'SHIFT_DIFFERENTIAL'))).limit(1);
 for(const scope of p.scopes){const {result}=scope,lines:AttendancePayLine[]=[];
  for(const row of rows){
   if(row.employmentId!==result.employmentId||!row.premium||!inSpans(scope.attendance,row.date))continue;
   const amount=shiftPremiumAmount(row.premium,row.minutes??0,scope.hourlyRate);if(amount<=0)continue;
   lines.push({key:`premium|${row.date}`,category:'shift_premium',date:row.date,periodFrom:row.date,periodTo:row.date,payItem:item??null,payItemState:item?'known':'hidden',effect:'earning',inputType:'amount',quantity:null,unit:null,
    amount:result.amountsVisible?{state:'shown',amount:(Math.round(amount*100)/100).toFixed(2)}:{state:'hidden'},...(result.amountsVisible?{unrounded:amount}:{}),
    // Only the payroll holds the amount that was sent, so without payroll rights nobody can say "not sent". As above, for no screen of today.
    source:{kind:'shift_premium',shift:row.code??row.name,minutes:row.minutes??0},posting:{state:result.amountsVisible?'not_sent':'no_access'}});
  }
  if(!lines.length)continue;
  // HR sends the premium with a button, as one amount: the days are in Payroll only while that amount is still theirs.
  const run=p.runOf(result),sum=Math.round(lines.reduce((total,line)=>total+(line.unrounded??0),0)*100);
  if(run?.premium&&Math.round(Number(run.premium)*100)===sum)for(const line of lines)line.posting={state:'sent',payMonth:result.payMonth,final:run.status==='closed'};
  result.lines.push(...lines);
 }
}

/** Companies with an allowance policy in force in the month for which no allowance was worked out yet, as `company|month`. */
async function companiesWaitingForAllowancesTx(tx:Tx,ctx:SessionContext,p:{companyIds:readonly string[];months:readonly string[]}):Promise<Set<string>>{
 const rows=await tx.execute<{key:string}>(sql`select distinct policy.company_id::text||'|'||m.month as key from attendance_allowance_policy policy cross join jsonb_array_elements_text(${JSON.stringify(p.months)}::jsonb) as m(month)
  where policy.tenant_id=${ctx.tenantId}::uuid and policy.company_id=any(${uuidArrayParam(p.companyIds)}) and policy.status='active' and policy.archived_at is null
   and policy.effective_from<=((m.month||'-01')::date+interval '1 month'-interval '1 day')::date
   and not exists(select 1 from attendance_allowance_result r where r.tenant_id=policy.tenant_id and r.company_id=policy.company_id and r.pay_month=m.month)`);
 return new Set(Array.from(rows,row=>row.key));
}

/** The results of one employee that touch the dates from..to: each date belongs to the payroll month whose cut-off holds it. */
export function attendancePayMonthsFor(from:string,to:string):string[]{
 const months:string[]=[];for(let month=from.slice(0,7);month<=addMonths(to.slice(0,7),1);month=addMonths(month,1))months.push(month);
 return months;
}
