/** Board e51a0471 — Limitation of Overtime Work, applied where overtime is posted to payroll.
 *
 * A Schedule Group may limit the working-day overtime an employee is paid at its own pay item in one overtime cut-off period;
 * the time above the limit is paid under the pay item chosen in the group's Overtime Setting. This owner takes the recorded
 * overtime lines of one run, before a quantity is priced, and cuts them at the limit (lib/overtime-monthly-limit.ts):
 *  - only working days count: off, rest and holiday overtime is untouched, and so is overtime that is not a cash claim of this
 *    run (turned into replacement leave, typed by hand);
 *  - the days are those of the employee's own cut-off period (resolveEmploymentOvertimeWindowsTx, the one window owner), from
 *    their first day at this employer. What an earlier run has already taken from the same period counts first;
 *  - a line cut at the limit keeps its own item for the first part, with its money or quantity in proportion, and the rest
 *    becomes a second line under the chosen item, priced by that item. Together they are the recorded minutes, exactly;
 *  - each day's legal-minimum check covers both lines.
 * Attendance records are never written. Without a limit nothing here changes a line, and the run pays one extra statement. */
import type {SessionContext,Tx} from '../../db/client';
import {and,eq,inArray,sql} from 'drizzle-orm';
import {employment,person,type payrollBatch} from '../../db/schema';
import {NO_OVERTIME_MINUTES,addOvertimeMinutes,overtimeLimitMinutes,overtimeLineHours,overtimeMinutes,overtimeMinutesOf,overtimeMinutesText,overtimeLimitRefusalMessage,splitOvertimeAtMonthlyLimit,
 type OvertimeLimitDayClass,type OvertimeLimitItem,type OvertimeLimitRefusal,type OvertimeMinutes,type OvertimeMonthlyLimitEvidence} from '../../lib/overtime-monthly-limit';
import {hasOvertimeMonthlyLimitTx,offDayOvertimeSourcesTx,overtimeMonthlyLimitRulesTx,postedWorkingDayOvertimeTx} from '../attendance/service';
import {clipHeldName} from '../../lib/overtime-held';
import {provenCompanySegmentsForPeriodBulkTx} from '../../core/employment-company';
import {overtimeExcessPayItemsTx,type OvertimeExcessPayItem} from './overtime-excess-pay-items';
import {overtimePostedQuantity} from '../../core/overtime-pattern-pay-item';
import {resolveEmploymentOvertimeWindowsTx} from '../../core/payroll';
import {nativePayrollPayslip} from '../../core/payroll-history-native-baseline';
import {OvertimePayrollError,overtimeLineKey,type PayrollOvertimePatternCash,type PayrollOvertimePatternLine,type PostedQuantity,type PreparedOvertimeLines} from '../../core/payroll-overtime-pattern';

/** Where a prepared line stands: its order within the day, its class, and the pattern's minutes in one day. A null class is a
 * working day of an individually assigned pattern, which may still be an Off Day (offDayOvertimeSourcesTx). */
export type OvertimeLineCounting={dayClass:OvertimeLimitDayClass|null;sourceDate:string;sequence:number;index:number;dayMinutes:string|null};

/** Few and short enough that a refusal still fits the address it travels in. */
const NAMES_SHOWN=5;
const NOT_COUNTED:readonly Exclude<OvertimeLimitDayClass,'normal'>[]=['off','rest','publicHoliday','replacementHoliday','holiday'];
const itemOf=(line:PayrollOvertimePatternLine):OvertimeLimitItem=>({id:line.earningItemId,code:line.earningItemCode,name:line.earningItemName});
const distinct=(items:readonly OvertimeLimitItem[])=>[...new Map(items.map(item=>[item.id,item])).values()];
const itemLabel=(item:{code:string;name:string})=>[item.code,item.name].filter(Boolean).join(' · ').slice(0,160);
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
/** `value` in the proportion part:whole, exactly. */
const share=(value:OvertimeMinutes,part:OvertimeMinutes,whole:OvertimeMinutes)=>overtimeMinutes(value.n*part.n*whole.d,value.d*part.d*whole.n);
/** Cents in the proportion part:whole, half a cent up. */
function centsShare(cents:string,part:OvertimeMinutes,whole:OvertimeMinutes):string{
 const exact=share(overtimeMinutes(BigInt(cents)),part,whole);
 return ((exact.n*BigInt(2)+exact.d)/(exact.d*BigInt(2))).toString();
}
/** A refusal the screens can say in the reader's language; the code, and so every caller's handling, is the existing one. */
const refusal=(code:'mapping'|'statutoryFloor'|'stale',limit:OvertimeLimitRefusal)=>new OvertimePayrollError(code,overtimeLimitRefusalMessage(limit),undefined,limit);
/** The time above the limit as the quantity its item prices: hours or days for a rate; hours, as the formula's Input, for a Formula ID. */
function excessQuantity(item:OvertimeExcessPayItem,above:OvertimeMinutes,dayMinutes:string|null):PostedQuantity{
 if(!item.pricing||item.unfitCompanyIds.length)throw refusal('mapping',{reason:'item',item:itemLabel(item)});
 const minutes={unit:'minutes' as const,...overtimeMinutesText(above)};
 if(item.pricing.kind==='formula_builder'){const hours=overtimePostedQuantity(minutes,'hours',null);if(!hours)throw new OvertimePayrollError('unavailable');return {pricing:'formula_builder',...hours};}
 const posted=overtimePostedQuantity(minutes,item.pricing.unit,dayMinutes);
 if(!posted)throw refusal('mapping',{reason:'dayLength',item:itemLabel(item)});
 return {pricing:'rate',...posted};
}

/** Cuts the prepared lines of one regular run in place and returns, per employee under a limit, the record their payslip
 * keeps. The rules, the earlier runs and the pay items are read for the whole run at once. */
export async function applyOvertimeMonthlyLimitsTx(tx:Tx,ctx:SessionContext,batch:typeof payrollBatch.$inferSelect,prepared:readonly PreparedOvertimeLines[]):Promise<Map<string,OvertimeMonthlyLimitEvidence>>{
 const out=new Map<string,OvertimeMonthlyLimitEvidence>(),lines=prepared.flatMap(row=>row.lines);
 if(!lines.length)return out;
 // A rule starts on or before the first day counted, and so on or before every line.
 const lastDate=lines.reduce((latest,line)=>line.date>latest?line.date:latest,lines[0].date);
 if(!await hasOvertimeMonthlyLimitTx(tx,ctx,{companyId:batch.companyId,date:lastDate}))return out;

 const employmentIds=[...new Set(lines.map(line=>line.employmentId))].sort();
 const windows=await resolveEmploymentOvertimeWindowsTx(tx,{companyId:batch.companyId,employmentIds,payPeriod:batch.payPeriod});
 const starts=[...windows.values()].map(row=>row.start).sort(),ends=[...windows.values()].map(row=>row.end).sort();
 const segments=await provenCompanySegmentsForPeriodBulkTx(tx,employmentIds,starts[0],ends[ends.length-1]);
 const periods=employmentIds.map(employmentId=>{
  const window=windows.get(employmentId)!,joined=segments.get(employmentId)?.find(row=>row.companyId===batch.companyId&&row.to>=window.start&&row.from<=window.end);
  return {employmentId,from:joined&&joined.from>window.start?joined.from:window.start,to:window.end};
 });
 const rules=await overtimeMonthlyLimitRulesTx(tx,ctx,{companyId:batch.companyId,periods});
 if(!rules.size)return out;
 const governed=periods.filter(row=>rules.has(row.employmentId)),linesOf=Map.groupBy(lines,line=>line.employmentId);
 const counting=new Map(prepared.flatMap(row=>[...row.counting]));
 const unclassed=[...new Set(lines.filter(line=>rules.has(line.employmentId)&&counting.get(overtimeLineKey(line))!.dayClass===null).map(line=>line.sourceId))];
 const offDays=await offDayOvertimeSourcesTx(tx,ctx,{sourceIds:unclassed});
 const earlier=await postedWorkingDayOvertimeTx(tx,ctx,{companyId:batch.companyId,payPeriod:batch.payPeriod,periods:governed});
 const items=new Map((await overtimeExcessPayItemsTx(tx,ctx,{companyIds:[batch.companyId],itemIds:[...new Set([...rules.values()].map(rule=>rule.limit.excessPayItemId))]})).map(item=>[item.id,item]));

 const classOf=(line:PayrollOvertimePatternLine)=>counting.get(overtimeLineKey(line))!.dayClass??(offDays.has(line.sourceId)?'off':'normal');
 const minutesOf=(line:PayrollOvertimePatternLine)=>overtimeMinutesOf(line.payableMinutes)??(()=>{throw new OvertimePayrollError('unavailable');})();
 const parts=new Map<string,{within:OvertimeMinutes;above:OvertimeMinutes;item:OvertimeExcessPayItem|undefined}>();
 for(const {employmentId,from} of governed){
  const {limit,revisionId,ruleId}=rules.get(employmentId)!,item=items.get(limit.excessPayItemId),posted=earlier.get(employmentId),window=windows.get(employmentId)!;
  const own=linesOf.get(employmentId)??[],counted=own.filter(line=>classOf(line)==='normal').sort((a,b)=>{
   const x=counting.get(overtimeLineKey(a))!,y=counting.get(overtimeLineKey(b))!;
   return compare(a.date,b.date)||compare(x.sourceDate,y.sourceDate)||x.sequence-y.sequence||x.index-y.index||compare(overtimeLineKey(a),overtimeLineKey(b));});
  const split=splitOvertimeAtMonthlyLimit({maximum:overtimeLimitMinutes(limit.maximumMinutes),earlier:posted?.minutes??NO_OVERTIME_MINUTES,
   entries:counted.map(line=>({key:overtimeLineKey(line),date:line.date,minutes:minutesOf(line)}))});
  for(const [key,part] of split.parts)parts.set(key,{...part,item});
  const text=overtimeMinutesText;
  out.set(employmentId,{v:1,maximumMinutes:limit.maximumMinutes,excessItem:{id:limit.excessPayItemId,code:item?.code??'',name:item?.name??''},revisionId,ruleId,
   window:{from:window.start,to:window.end},countedFrom:from,earlier:posted?{minutes:text(posted.minutes),payPeriods:posted.payPeriods}:null,
   worked:text(split.worked),within:text(split.within),above:text(split.above),withinItems:distinct(counted.filter(line=>split.parts.get(overtimeLineKey(line))!.within.n>BigInt(0)).map(itemOf)),
   days:split.days.map(day=>({date:day.date,worked:text(day.worked),total:text(day.total),within:text(day.within),above:text(day.above)})),
   notCounted:NOT_COUNTED.flatMap(dayClass=>{const other=own.filter(line=>classOf(line)===dayClass);
    return other.length?[{dayClass,minutes:text(other.reduce((sum,line)=>addOvertimeMinutes(sum,minutesOf(line)),NO_OVERTIME_MINUTES)),items:distinct(other.map(itemOf))}]:[];})});
 }

 for(const row of prepared){
  const next:PayrollOvertimePatternLine[]=[],keysOf=new Map<string,string[]>();
  for(const line of row.lines){
   const key=overtimeLineKey(line),part=parts.get(key);
   if(!part||part.above.n===BigInt(0)){next.push(line);continue;}
   const whole=minutesOf(line),quantity=row.quantities.get(key),keys:string[]=[];
   if(part.within.n>BigInt(0)){
    next.push({...line,payableMinutes:{unit:'minutes',...overtimeMinutesText(part.within)},amountMinorUnits:centsShare(line.amountMinorUnits,part.within,whole),monthlyLimit:{part:'within',lineId:line.lineId}});
    if(quantity)row.quantities.set(key,{...quantity,value:share(quantity.value,part.within,whole)});
    keys.push(key);
   }else row.quantities.delete(key);
   const item=part.item;if(!item)throw new OvertimePayrollError('mapping');
   const above:PayrollOvertimePatternLine={...line,lineId:line.lineId+'/above-limit',earningItemId:item.id,earningItemCode:item.code,earningItemName:item.name,amountMinorUnits:'0',
    payableMinutes:{unit:'minutes',...overtimeMinutesText(part.above)},monthlyLimit:{part:'above',lineId:line.lineId}};
   next.push(above);
   row.quantities.set(overtimeLineKey(above),excessQuantity(item,part.above,row.counting.get(key)!.dayMinutes));
   keysOf.set(key,[...keys,overtimeLineKey(above)]);
  }
  row.lines=next;
  row.floors=row.floors.map(floor=>({...floor,keys:floor.keys.flatMap(key=>keysOf.get(key)??[key])}));
 }
 return out;
}

/** People of a run as a refusal names them, by employment. The run's own reader already sees them; a hidden name is left out. */
async function namesTx(tx:Tx,ids:readonly string[]):Promise<string[]>{
 const rows=await tx.select({name:person.fullName,code:employment.employeeCode}).from(employment).leftJoin(person,eq(person.id,employment.personId)).where(inArray(employment.id,[...ids])).orderBy(employment.employeeCode).limit(NAMES_SHOWN);
 return rows.map(row=>clipHeldName(row.name?row.code?`${row.name} (${row.code})`:row.name:row.code??''));
}
/** The refusal for a day below the legal minimum: with a part above the limit it names the employee, the day and the chosen item. */
export async function overtimeFloorErrorTx(tx:Tx,lines:readonly PayrollOvertimePatternLine[]):Promise<OvertimePayrollError>{
 const above=lines.find(line=>line.monthlyLimit?.part==='above');
 if(!above)return new OvertimePayrollError('statutoryFloor');
 return refusal('statutoryFloor',{reason:'floor',item:itemLabel({code:above.earningItemCode,name:above.earningItemName}),date:above.date,employee:(await namesTx(tx,[above.employmentId]))[0]??''});
}

/** Closing pays what the payslips say. Where a limit governs, the split worked out now must be the one each payslip recorded: it
 * differs only when an earlier run of the same cut-off period changed after this run was processed. One statement, and none
 * for a run without a limit. */
export async function assertOvertimeLimitSplitUnchangedTx(tx:Tx,p:{batchId:string;monthlyLimits:PayrollOvertimePatternCash['monthlyLimits']}):Promise<void>{
 if(!p.monthlyLimits?.size)return;
 const slips=await tx.select({employmentId:nativePayrollPayslip.employmentId,cash:sql<{monthlyLimit?:OvertimeMonthlyLimitEvidence}|null>`${nativePayrollPayslip.statutory}->'overtimePatternCash'`}).from(nativePayrollPayslip)
  .where(and(eq(nativePayrollPayslip.batchId,p.batchId),inArray(nativePayrollPayslip.employmentId,[...p.monthlyLimits.keys()])));
 const paid=(row:OvertimeMonthlyLimitEvidence|undefined)=>row?JSON.stringify([row.maximumMinutes,row.excessItem.id,row.within.numerator,row.within.denominator,row.above.numerator,row.above.denominator]):null;
 // A payslip without this overtime (somebody whose pay had already ended) has nothing to compare.
 const changed=slips.filter(slip=>slip.cash&&paid(slip.cash.monthlyLimit)!==paid(p.monthlyLimits!.get(slip.employmentId))).map(slip=>slip.employmentId);
 if(!changed.length)return;
 const names=await namesTx(tx,changed),more=changed.length-names.length;
 throw refusal('stale',{reason:'changed',n:changed.length,names:names.join(', ').slice(0,300)+(more>0?` (+${more})`:'')});
}

/** The hours to print beside each overtime line of an employee under a limit. An item whose lines are not all paid in full (a
 * policy money cap, a day type the policy does not pay, a line without money) shows no hours, so a quantity never stands beside
 * an amount it does not explain. A line posted to a Formula ID already shows its own quantity. */
export function overtimeLimitPayslipHours(lines:readonly PayrollOvertimePatternLine[],allocated:ReadonlyMap<string,number>):Map<PayrollOvertimePatternLine,number>{
 const rows=lines.filter(line=>!line.posted),partly=new Set(rows.filter(line=>!(Number(line.amountMinorUnits)>0)||allocated.get(overtimeLineKey(line))!==Number(line.amountMinorUnits)/100).map(line=>line.earningItemId));
 return overtimeLineHours(rows.filter(line=>!partly.has(line.earningItemId)).map(line=>({line,item:line.earningItemId,minutes:line.payableMinutes})));
}
