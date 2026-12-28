/** Board 9f9e4adb — THE writer of the Late In / Early Out and Absent lines of Payroll Transaction Entry. A regular payroll run
 * calls it for the employees it is about to calculate, inside the run's own transaction and under its catalogue, company/month
 * and run locks, before any reader of the ledger.
 *
 * It makes the lines of those employees EQUAL to what attendance says now: one line for each kind and Pay Item, with the total
 * of the period and the dates behind it. A line whose minutes or days are gone, or whose Pay Item changed, is deleted; a line
 * that is still right is not touched; a line HR entered is never read. So processing again, however often, gives the same lines,
 * and closed payroll, which is never generated, keeps its own. A line goes with its payslip: a reset, a deleted draft and an
 * employee taken off a run delete it (releaseIndividualTxnsConsumed in core/payroll.ts), and a discarded job does too.
 *
 * It owns no figure: the days come from Attendance (attendanceDeductionDaysTx) and the amount from the Pay Item, once on the
 * total (priceAttendanceDeductionLinesTx). What cannot be known or priced stops the run by name (AttendanceDeductionError) and
 * nothing of this transaction is kept.
 *
 * NOBODY IS CHARGED TWICE. A date that another line has charged is not counted again, a month has one line of a kind and Pay
 * Item, and both rules are unique keys of the database (migration 10890).
 *
 * The reads and writes are for all employees at once; only the pricing is once a line, as for every other calculated line. */
import {and,asc,eq,gt,gte,inArray,lte,or,sql} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {actorOf,appendEvents} from '../../db/events';
import {payComponent,payrollAttendanceDeductionDay,payrollIndividualTxn} from '../../db/schema';
import {deductAbsentDaysByEmployment} from '../../core/absence-days';
import {companySegmentsForPeriodBulk} from '../../core/employment-company';
import {isModuleEnabled} from '../../core/entitlements';
import {payrollExclusionWindowsTx} from '../../core/payroll-exclusion';
import {rosterUuidSet} from '../../core/roster-write-batches';
import {AttendanceDeductionError,ATTENDANCE_LINE_REF,ATTENDANCE_LINE_UNIT,attendanceLineKind,type AttendanceDeductionKind,type AttendanceDeductionRefusal} from '../../lib/attendance-deduction';
import {payComponentAppliesToCompany} from '../../lib/pay-component-company';
import {monthBoundsOf,paidStretches} from '../../lib/payroll-exclusion-dates';
import {attendanceDeductionDayKey,attendanceDeductionDaysTx,attendanceDeductionEmployeeTx,type AttendanceDeductionPerson,type AttendanceDeductionTotal} from '../attendance/service';
import {attendanceDeductionItemsTx} from './attendance-deduction-items';
import {priceAttendanceDeductionLinesTx} from './individual-calculation';

/** An employee as the run has read them: the employer's last day (payrollEmploymentEnd) and the pay mode it pays them by. */
export type AttendanceDeductionRunEmployee={employmentId:string;hiredOn:string;terminatedOn:string|null;currentCompanyId:string;payMode:string};
export type AttendanceDeductionRun={batch:{id:string;companyId:string;payPeriod:string};employees:readonly AttendanceDeductionRunEmployee[];
 /** Each employee's own attendance cut-off window for this payroll month. */
 windows:ReadonlyMap<string,{start:string;end:string}>};
type Day=AttendanceDeductionTotal['days'][number];
type Line={employmentId:string;kind:AttendanceDeductionKind;componentId:string;quantity:number;txnDate:string;days:Day[]};
const later=(a:string,b:string|null)=>b!==null&&b>a?b:a,earlier=(a:string,b:string|null)=>b!==null&&b<a?b:a;
const lineKey=(row:{employmentId:string;kind:AttendanceDeductionKind;componentId:string|null})=>`${row.employmentId}|${row.kind}|${row.componentId??''}`;
const evidenceOf=(day:Day)=>({attendanceDate:day.date,lateInMinutes:day.lateIn,earlyOutMinutes:day.earlyOut,leaveMinutes:day.leaveMinutes,leaveSession:day.leaveSession,
 overtimeOffsetMinutes:day.overtimeOffset,exempted:day.exempted,counted:day.counted,settingRevisionId:day.revisionId});
type Evidence=ReturnType<typeof evidenceOf>;
const EVIDENCE=['attendanceDate','lateInMinutes','earlyOutMinutes','leaveMinutes','leaveSession','overtimeOffsetMinutes','exempted','counted','settingRevisionId'] as const satisfies readonly (keyof Evidence)[];
const evidenceKey=(rows:readonly Evidence[])=>JSON.stringify([...rows].sort((a,b)=>a.attendanceDate<b.attendanceDate?-1:1).map(row=>EVIDENCE.map(field=>row[field])));

/** The dates this run counts for each employee: the attendance cut-off window, for the days this company employed them, inside
 * their payroll tenure and outside a Payroll Exclusion, as the overtime of the run is taken. D2: somebody paid by the hour gets
 * no line at all; somebody paid by the day, or whose Payroll Policy already deducts absence days, no Absent line. A former
 * employee who is on the run only for an outstanding payment gets none either. */
async function peopleTx(tx:Tx,run:AttendanceDeductionRun){
 const {start:monthStart,end:monthEnd}=monthBoundsOf(run.batch.payPeriod),people:AttendanceDeductionPerson[]=[],asOf=new Map<string,string>();
 const paid=run.employees.filter(row=>row.payMode!=='hourly'&&!(row.terminatedOn&&row.terminatedOn<monthStart)&&run.windows.has(row.employmentId));
 if(!paid.length)return {people,asOf,from:monthStart,to:monthEnd};
 const ids=paid.map(row=>row.employmentId),windows=paid.map(row=>run.windows.get(row.employmentId)!);
 const from=windows.reduce((least,window)=>earlier(least,window.start),monthStart),to=windows.reduce((most,window)=>later(most,window.end),monthEnd);
 const segments=await companySegmentsForPeriodBulk(tx,ids,from,to,new Map(paid.map(row=>[row.employmentId,row.currentCompanyId])));
 const excluded=await payrollExclusionWindowsTx(tx,{companyId:run.batch.companyId,employmentIds:ids,from,to});
 const byPolicy=await deductAbsentDaysByEmployment(tx,ids);
 for(const row of paid){
  const window=run.windows.get(row.employmentId)!,own=(segments.get(row.employmentId)??[]).filter(segment=>segment.companyId===run.batch.companyId);
  // The price is read on the last day of the month that this company employed them.
  const last=own.filter(segment=>segment.from<=monthEnd&&segment.to>=monthStart).at(-1);if(!last)continue;
  asOf.set(row.employmentId,earlier(earlier(monthEnd,last.to),row.terminatedOn));
  const spans=own.flatMap(segment=>{const start=later(later(segment.from,window.start),row.hiredOn),end=earlier(earlier(segment.to,window.end),row.terminatedOn);
   return start<=end?paidStretches(start,end,excluded.get(row.employmentId)??[]):[];});
  if(spans.length)people.push({employmentId:row.employmentId,spans,absent:row.payMode!=='daily'&&!byPolicy.has(row.employmentId)});
 }
 return {people,asOf,from,to};
}

export async function writeAttendanceDeductionLinesTx(tx:Tx,ctx:SessionContext,run:AttendanceDeductionRun):Promise<void>{
 const {batch}=run,ids=run.employees.map(row=>row.employmentId);if(!ids.length)return;
 const month=(await tx.select().from(payrollIndividualTxn).where(and(eq(payrollIndividualTxn.tenantId,ctx.tenantId),eq(payrollIndividualTxn.companyId,batch.companyId),eq(payrollIndividualTxn.payPeriod,batch.payPeriod),
   rosterUuidSet(payrollIndividualTxn.employmentId,ids),eq(payrollIndividualTxn.source,'attendance'),inArray(payrollIndividualTxn.sourceRef,Object.values(ATTENDANCE_LINE_REF))))
  .orderBy(asc(payrollIndividualTxn.id)).for('update')).map(row=>({...row,line:attendanceLineKind(row)!}));
 // Ours: on this run, or waiting with no run. A line another run of the month holds or paid is that run's: it stays, and this
 // run adds none of the same kind for that employee.
 const free=(id:string|null)=>id===null||id===batch.id,own=month.filter(row=>free(row.batchId)&&free(row.consumedBatchId)),ownIds=new Set(own.map(row=>row.id));
 const elsewhere=new Set(month.filter(row=>!ownIds.has(row.id)).map(row=>`${row.employmentId}|${row.line}`));
 // With the Attendance module off nothing is counted, and what an earlier processing wrote goes.
 const {people,asOf,from,to}=isModuleEnabled(ctx,'attendance',batch.companyId)?await peopleTx(tx,run):{people:[],asOf:new Map<string,string>(),from:batch.payPeriod+'-01',to:batch.payPeriod+'-01'};
 if(!own.length&&!people.length)return;
 const saved=await tx.select().from(payrollAttendanceDeductionDay).where(and(eq(payrollAttendanceDeductionDay.tenantId,ctx.tenantId),rosterUuidSet(payrollAttendanceDeductionDay.employmentId,ids),
  or(own.length?rosterUuidSet(payrollAttendanceDeductionDay.txnId,[...ownIds]):undefined,and(gt(payrollAttendanceDeductionDay.counted,0),gte(payrollAttendanceDeductionDay.attendanceDate,from),lte(payrollAttendanceDeductionDay.attendanceDate,to)))));
 const charged=new Set(saved.filter(row=>row.counted>0&&!ownIds.has(row.txnId)).map(row=>attendanceDeductionDayKey(row.kind,row.employmentId,row.attendanceDate)));

 const lines=(await attendanceDeductionDaysTx(tx,ctx,{people,charged})).flatMap((total):Line[]=>{
  const quantity=total.days.reduce((sum,day)=>sum+day.counted,0),last=total.days.findLast(day=>day.counted>0);
  return last&&!elsewhere.has(`${total.employmentId}|${total.kind}`)?[{employmentId:total.employmentId,kind:total.kind,componentId:total.componentId,quantity,txnDate:last.date,days:total.days}]:[];
 }).sort((a,b)=>lineKey(a)<lineKey(b)?-1:1);
 const next=await pricedTx(tx,ctx,batch,lines,asOf);

 const current=new Map<string,typeof own[number]>(),stale:typeof own=[];
 for(const row of own){const key=lineKey({employmentId:row.employmentId,kind:row.line,componentId:row.componentId});if(!next.has(key)||current.has(key))stale.push(row);else current.set(key,row);}
 const evidence=Map.groupBy(saved,row=>row.txnId);
 const fields=(line:Line&{price:Price})=>({txnDate:line.txnDate,amount:line.price.amount,quantity:line.quantity.toFixed(2),unit:ATTENDANCE_LINE_UNIT[line.kind],calculationMethod:line.price.calculationMethod,
  pricingSource:line.price.pricingSource,pricingRef:line.price.pricingRef});
 const changed=[...current].flatMap(([key,row])=>{const line=next.get(key)!,want=fields(line);
  const same=row.batchId===batch.id&&row.kind==='deduction'&&row.txnDate===want.txnDate&&Number(row.amount)===Number(want.amount)&&Number(row.quantity)===line.quantity&&row.unit===want.unit&&row.calculationMethod===want.calculationMethod
   &&row.pricingSource===want.pricingSource&&row.pricingRef===want.pricingRef&&evidenceKey(evidence.get(row.id)??[])===evidenceKey(line.days.map(evidenceOf));
  return same?[]:[{row,line,want}];});
 const added=[...next].filter(([key])=>!current.has(key)).map(([,line])=>line);
 if(!stale.length&&!changed.length&&!added.length)return;

 // What goes first goes first, so that a date can move from one Pay Item's line to another's under the unique keys.
 if(stale.length)await tx.delete(payrollIndividualTxn).where(rosterUuidSet(payrollIndividualTxn.id,stale.map(row=>row.id)));
 if(changed.length){
  await tx.delete(payrollAttendanceDeductionDay).where(rosterUuidSet(payrollAttendanceDeductionDay.txnId,changed.map(({row})=>row.id)));
  await tx.execute(sql`update payroll_individual_txn t set batch_id=${batch.id}::uuid,kind='deduction',txn_date=r.txn_date,amount=r.amount,quantity=r.quantity,unit=r.unit,calculation_method=r.calculation_method,
    pricing_source=r.pricing_source,pricing_ref=r.pricing_ref,priced_at=now(),updated_at=now()
   from jsonb_to_recordset(${JSON.stringify(changed.map(({row,want})=>({id:row.id,txn_date:want.txnDate,amount:want.amount,quantity:want.quantity,unit:want.unit,calculation_method:want.calculationMethod,pricing_source:want.pricingSource,pricing_ref:want.pricingRef})))}::jsonb)
    as r(id uuid,txn_date date,amount numeric,quantity numeric,unit text,calculation_method text,pricing_source text,pricing_ref text) where t.id=r.id`);
 }
 const inserted=new Map(added.length?(await tx.insert(payrollIndividualTxn).values(added.map(line=>({tenantId:ctx.tenantId,batchId:batch.id,companyId:batch.companyId,payPeriod:batch.payPeriod,employmentId:line.employmentId,kind:'deduction' as const,
   componentId:line.componentId,...fields(line),pricedAt:sql`now()`,source:'attendance',sourceRef:ATTENDANCE_LINE_REF[line.kind],intendedCycleId:null})))
  .returning({id:payrollIndividualTxn.id,employmentId:payrollIndividualTxn.employmentId,componentId:payrollIndividualTxn.componentId,source:payrollIndividualTxn.source,sourceRef:payrollIndividualTxn.sourceRef}))
  .map(row=>[lineKey({employmentId:row.employmentId,kind:attendanceLineKind(row)!,componentId:row.componentId}),row.id]):[]);
 const written=[...changed.map(({row,line})=>({id:row.id,line})),...added.map(line=>({id:inserted.get(lineKey(line))!,line}))];
 if(written.length)await tx.execute(sql`insert into payroll_attendance_deduction_day(tenant_id,company_id,employment_id,txn_id,kind,attendance_date,late_in_minutes,early_out_minutes,leave_minutes,leave_session,overtime_offset_minutes,exempted,counted,setting_revision_id)
  select ${ctx.tenantId}::uuid,${batch.companyId}::uuid,r.employment_id,r.txn_id,r.kind,r.attendance_date,r.late_in_minutes,r.early_out_minutes,r.leave_minutes,r.leave_session,r.overtime_offset_minutes,r.exempted,r.counted,r.setting_revision_id
  from jsonb_to_recordset(${JSON.stringify(written.flatMap(({id,line})=>line.days.map(day=>({employment_id:line.employmentId,txn_id:id,kind:line.kind,attendance_date:day.date,late_in_minutes:day.lateIn,early_out_minutes:day.earlyOut,
    leave_minutes:day.leaveMinutes,leave_session:day.leaveSession,overtime_offset_minutes:day.overtimeOffset,exempted:day.exempted,counted:day.counted,setting_revision_id:day.revisionId}))))}::jsonb)
   as r(employment_id uuid,txn_id uuid,kind text,attendance_date date,late_in_minutes int,early_out_minutes int,leave_minutes int,leave_session text,overtime_offset_minutes int,exempted boolean,counted int,setting_revision_id uuid)`);
 // References only, as every event of this ledger (ADR-0030 Layer 0): no amount and no minutes.
 const event=(id:string,employmentId:string,eventType:string,payload:Record<string,unknown>)=>({tenantId:ctx.tenantId,aggregateType:'payroll-individual-txn',aggregateId:id,eventType,actor:actorOf(ctx),subjectEmploymentId:employmentId,payload});
 const origin=(kind:AttendanceDeductionKind)=>({source:'attendance',sourceRef:ATTENDANCE_LINE_REF[kind]});
 await appendEvents(tx,[
  ...stale.map(row=>event(row.id,row.employmentId,'payroll.individual-txn.deleted',{batchId:row.batchId,payPeriod:row.payPeriod,employmentId:row.employmentId,kind:row.kind,...origin(row.line)})),
  ...changed.map(({row,line})=>event(row.id,row.employmentId,'payroll.individual-txn.updated',{batchId:batch.id,...origin(row.line),before:{kind:row.kind,txnDate:row.txnDate,componentId:row.componentId,intendedCycleId:row.intendedCycleId},
   after:{kind:'deduction',txnDate:line.txnDate,componentId:line.componentId,intendedCycleId:row.intendedCycleId}})),
  ...added.map(row=>event(inserted.get(lineKey(row))!,row.employmentId,'payroll.individual-txn.created',{batchId:batch.id,companyId:batch.companyId,payPeriod:batch.payPeriod,employmentId:row.employmentId,kind:'deduction',componentId:row.componentId,
   txnDate:row.txnDate,intendedCycleId:null,...origin(row.kind)})),
 ]);
}

type Price={amount:string;calculationMethod:'formula'|null;pricingSource:'saved_formula'|'pay_item_rule';pricingRef:string};
/** The lines with their amount. D5: a Pay Item that is archived, cannot be used by this company or cannot price a line stops the
 * run and is named with the employee. An amount of exactly zero writes no line. */
async function pricedTx(tx:Tx,ctx:SessionContext,batch:AttendanceDeductionRun['batch'],lines:readonly Line[],asOf:ReadonlyMap<string,string>):Promise<Map<string,Line&{price:Price}>>{
 const out=new Map<string,Line&{price:Price}>();if(!lines.length)return out;
 const items=new Map((await attendanceDeductionItemsTx(tx,ctx,{itemIds:lines.map(line=>line.componentId)})).map(item=>[item.id,item]));
 const stop=async(line:Line,reason:Extract<AttendanceDeductionRefusal,{item:string}>['reason']):Promise<never>=>{
  const item=items.get(line.componentId)??(await tx.select({code:payComponent.code,name:payComponent.name}).from(payComponent).where(eq(payComponent.id,line.componentId)).limit(1))[0];
  throw new AttendanceDeductionError({reason,item:item?`${item.code} · ${item.name}`:line.componentId,employee:await attendanceDeductionEmployeeTx(tx,line.employmentId)},line.employmentId);
 };
 for(const line of lines){
  const item=items.get(line.componentId);
  if(!item||(line.kind==='absent'?item.absent:item.minutes)!==null)return stop(line,'itemUnavailable');
  if(!payComponentAppliesToCompany({appliedCompanyIds:item.companyIds},batch.companyId))return stop(line,'itemCompany');
 }
 const prices=await priceAttendanceDeductionLinesTx(tx,ctx,{batch,lines:lines.map(line=>({componentId:line.componentId,employmentId:line.employmentId,quantity:line.quantity,unit:ATTENDANCE_LINE_UNIT[line.kind],workDate:line.txnDate,asOf:asOf.get(line.employmentId)!}))});
 for(const [at,line] of lines.entries()){
  const price=prices[at];
  if('failed' in price)return stop(line,'itemFormula');
  if('negative' in price)return stop(line,'itemAmount');
  if(Number(price.amount)>0)out.set(lineKey(line),{...line,price});
 }
 return out;
}
