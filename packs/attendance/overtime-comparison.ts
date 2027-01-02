/** Compares recorded overtime with the same days worked out another way (board 94b2edd0).
 *
 * This module does not know why the days are being compared. The caller supplies `propose`, which reads one recorded day
 * through the canonical overtime input owner with the setting under review in place of today's; the minutes and amounts
 * then come from the same duration and money contracts that record a real calculation. There is no second copy of the
 * arithmetic here, and nothing is written. Its first caller is the overtime rules switch-over check
 * (core/overtime-rules-comparison-job.ts); any other setting that must prove "no change in pay" can pass its own reader.
 *
 * "Paid" is the day's current recorded calculation: minutes from its header, money and converted quantities from its lines. An
 * Overtime Pattern can also pay a quantity (hours or days) through a Pay Item that Payroll prices when it runs, with that run's
 * rates; its amount is not on the line and is never taken for zero here: the quantities are compared and shown instead. The money
 * owner refuses such a pattern while a Schedule Group's Overtime Setting holds its own rules (ADR 0123, 948d1662): those minutes
 * were recorded without an amount (`notPriced`). A setting that takes its rules from Overtime Patterns does price them (owner,
 * 22 December 2026), so the proposed quantity is shown beside a paid one that is not known. */
import {randomUUID} from 'node:crypto';
import {and,eq,inArray} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {attendance,attendanceOvertimeCalculation,attendanceOvertimeLine,attendanceOvertimeSource} from '../../db/schema';
import type {AttendancePolicyPatternUnavailable} from '../../lib/attendance-group-policy';
import {OvertimePatternError} from '../../lib/overtime-pattern-model';
import type {OvertimeComparedDay,OvertimeDayUnavailable,OvertimeRulesQuantity} from '../../lib/overtime-rules-comparison';
import {OvertimeOwnerError,type CanonicalOvertimeSnapshot} from './overtime-patterns';
import {attendancePolicyMinuteDeduction} from './policy-duration';
import {attendancePolicyIndependentSource} from './policy-duration-replay';
import {attendancePolicyFinancialContract,attendancePolicyFinancialDurationContract} from './policy-financial-contract';

export type OvertimeDaySubject={employmentId:string;date:string};
export type OvertimeDayReader=(tx:Tx,ctx:SessionContext,day:OvertimeDaySubject)=>Promise<CanonicalOvertimeSnapshot>;
type AmountLine={componentId:string;amountMinorUnits:string;quantityUnit?:string|null;quantityNumerator?:string|null;quantityDenominator?:string|null};
/** `minorUnits` is null when a line is a quantity, whatever its size: Payroll prices it. `quantities` is keyed by pay item and unit. */
type Amount={minorUnits:number|null;signature:string;quantities:ReadonlyMap<string,number>};
export type OvertimeDayFigures={groupId:string|null}&({state:'unavailable';reason:OvertimeDayUnavailable}|{state:'known';minutes:number;amount:Amount|null;/** 67038202 */minutesDeducted?:number});
const ZERO=BigInt('0'),NOTHING:Amount={minorUnits:0,signature:'',quantities:new Map()};
const gcd=(a:bigint,b:bigint):bigint=>b===ZERO?a:gcd(b,a%b);
/** Money and quantities per pay item, whatever order or split the lines came in. Equal totals paid through another pay item
 * are a difference, so the total alone is not compared. */
function amountOf(lines:readonly AmountLine[]):Amount|null{
 const money=new Map<string,bigint>(),quantity=new Map<string,[bigint,bigint]>();let total=ZERO;
 for(const line of lines){
  if(!/^\d{1,78}$/.test(line.amountMinorUnits))return null;
  const amount=BigInt(line.amountMinorUnits);total+=amount;
  money.set(line.componentId,(money.get(line.componentId)??ZERO)+amount);
  if(line.quantityUnit){
   if(!/^\d{1,78}$/.test(line.quantityNumerator??'')||!/^[1-9]\d{0,77}$/.test(line.quantityDenominator??''))return null;
   const key=line.componentId+':'+line.quantityUnit,[n,d]=quantity.get(key)??[ZERO,BigInt('1')];
   const top=n*BigInt(line.quantityDenominator!)+BigInt(line.quantityNumerator!)*d,bottom=d*BigInt(line.quantityDenominator!),by=gcd(top,bottom);
   quantity.set(key,by===ZERO?[ZERO,BigInt('1')]:[top/by,bottom/by]);
  }
 }
 if(total>BigInt(String(Number.MAX_SAFE_INTEGER)))return null;
 return {minorUnits:quantity.size?null:Number(total),quantities:new Map([...quantity].map(([key,[n,d]])=>[key,Number(n)/Number(d)])),
  signature:[...[...money].filter(([,value])=>value!==ZERO).map(([key,value])=>key+'='+value),...[...quantity].filter(([,[n]])=>n!==ZERO).map(([key,[n,d]])=>key+'='+n+'/'+d)].sort().join('|')};
}
function quantitiesOf(paid:Amount|null,proposed:Amount):OvertimeRulesQuantity[]{
 return [...new Set([...paid?.quantities.keys()??[],...proposed.quantities.keys()])].map(key=>{
  const at=key.lastIndexOf(':');
  return {componentId:key.slice(0,at),unit:key.slice(at+1) as OvertimeRulesQuantity['unit'],paid:paid?paid.quantities.get(key)??0:null,proposed:proposed.quantities.get(key)??0};
 });
}
const PATTERN_REASON:Record<AttendancePolicyPatternUnavailable,OvertimeDayUnavailable>={none:'noPattern',notResolved:'noPattern',limit:'patternConflict',assignment:'patternConflict',
 calculationRulesMissing:'rulesMissing',dayTypesUnknown:'rulesMissing',calendarUnavailable:'dayChanged',subjectUnavailable:'dayChanged'};
/** The figures a snapshot would be recorded with. Zero overtime is a known answer; anything unproved is not zero. */
export function overtimeDayFigures(snapshot:CanonicalOvertimeSnapshot,sourceId:string=randomUUID()):OvertimeDayFigures{
 const policy=snapshot.attendanceGroupPolicy,context=snapshot.policyExecutionContext,source=snapshot.input.source;
 // No Schedule Group setting works this day out: none was in force, or an application kept its earlier rules.
 if(!policy)return {groupId:null,state:'unavailable',reason:'noSetting'};
 const groupId=policy.ruleId;
 if(context?.state!=='policy')return {groupId,state:'unavailable',reason:'dayChanged'};
 if(policy.pattern?.state==='unavailable')return {groupId,state:'unavailable',reason:PATTERN_REASON[policy.pattern.detail]};
 const identity={tenantId:source.tenantId,companyId:policy.companyId,employmentId:source.employmentId,sourceId,calculationId:randomUUID(),date:source.date};
 const independent=attendancePolicyIndependentSource(snapshot);
 const duration=independent?attendancePolicyFinancialDurationContract(identity,independent):null;
 // 67038202: the same figures the calculation would record, also for a day the deduction leaves with nothing.
 const proposal=snapshot.policyExecutionProposal,deducted=proposal?.state==='proposed'?attendancePolicyMinuteDeduction(proposal.duration)?.deducted:0;
 const taken=deducted?{minutesDeducted:deducted}:{};
 if(duration?.state==='none')return {groupId,state:'known',minutes:0,amount:NOTHING,...taken};
 if(duration?.state!=='prepared')return {groupId,state:'unavailable',reason:'notRecalculated'};
 const money=attendancePolicyFinancialContract(identity,snapshot);
 return {groupId,state:'known',minutes:duration.minutes,...taken,amount:money.state!=='prepared'?null:amountOf(money.lines.map(({line})=>({componentId:line.mapping.earningItemId,
  amountMinorUnits:line.amountMinorUnits,quantityUnit:line.quantity?.unit,quantityNumerator:line.quantity?.numerator,quantityDenominator:line.quantity?.denominator})))};
}
type Recorded={sourceId?:string;minutes:number;amount:Amount|null};
/** What was recorded and paid for one employee's days, in two reads whatever the number of days. Minutes whose money was refused
 * have no amount: they are not overtime of zero. */
async function recordedOvertimeTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;dates:readonly string[]}):Promise<Map<string,Recorded>>{
 const s=attendanceOvertimeSource,c=attendanceOvertimeCalculation,l=attendanceOvertimeLine;
 const rows=await tx.select({date:s.attendanceDate,sourceId:s.id,calculationId:c.id,outcome:c.outcome,durationOutcome:c.durationOutcome,numerator:c.payableNumerator,denominator:c.payableDenominator})
  .from(s).leftJoin(c,and(eq(c.id,s.currentCalculationId),eq(c.tenantId,ctx.tenantId)))
  .where(and(eq(s.tenantId,ctx.tenantId),eq(s.employmentId,p.employmentId),inArray(s.attendanceDate,[...p.dates])));
 const ids=rows.flatMap(row=>row.calculationId?[row.calculationId]:[]);
 const lines=ids.length?await tx.select({calculationId:l.calculationId,componentId:l.componentId,amountMinorUnits:l.amountMinorUnits,quantityUnit:l.quantityUnit,
  quantityNumerator:l.quantityNumerator,quantityDenominator:l.quantityDenominator}).from(l).where(and(eq(l.tenantId,ctx.tenantId),inArray(l.calculationId,ids))):[];
 return new Map(rows.map(row=>{
  const minutes=row.durationOutcome==='ready'&&row.numerator!==null&&row.denominator!==null?Number(row.numerator)/Number(row.denominator):0;
  return [row.date,{sourceId:row.sourceId,minutes,amount:minutes>0&&row.outcome==='refused'?null:amountOf(lines.filter(line=>line.calculationId===row.calculationId))}];
 }));
}
async function figuresTx(tx:Tx,ctx:SessionContext,read:OvertimeDayReader,day:OvertimeDaySubject,sourceId?:string):Promise<OvertimeDayFigures>{
 try{return overtimeDayFigures(await read(tx,ctx,day),sourceId);}
 catch(error){
  // The owners' own refusals of one day. A database or system failure is not a figure: it stops the comparison.
  if(error instanceof OvertimeOwnerError&&error.code==='unavailable'||error instanceof OvertimePatternError)return {groupId:null,state:'unavailable',reason:'notRecalculated'};
  throw error;
 }
}
/** What the older calculation left on the attendance row of days that no Schedule Group setting works out. Its money is in Payroll. */
async function olderMinutesTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;dates:readonly string[]}):Promise<Map<string,number>>{
 if(!p.dates.length)return new Map();
 const rows=await tx.select({date:attendance.attendanceDate,minutes:attendance.otMinutes}).from(attendance)
  .where(and(eq(attendance.tenantId,ctx.tenantId),eq(attendance.employmentId,p.employmentId),inArray(attendance.attendanceDate,[...p.dates])));
 return new Map(rows.map(row=>[row.date,row.minutes??0]));
}
/** One employee's recorded days, compared one by one. Every day asked about comes back: with the proposed minutes, or with none and
 * the reason. `skipped` holds the days the caller already knows cannot be compared, with that reason; they are not worked out,
 * only returned with what was paid for them. */
export async function compareOvertimeDaysTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;dates:readonly string[];skipped?:ReadonlyMap<string,OvertimeDayUnavailable>},
 propose:OvertimeDayReader):Promise<{days:OvertimeComparedDay[]}>{
 const dates=[...new Set([...p.dates,...p.skipped?.keys()??[]])].sort();if(!dates.length)return {days:[]};
 const recorded=await recordedOvertimeTx(tx,ctx,{employmentId:p.employmentId,dates}),figures=new Map<string,OvertimeDayFigures>();
 for(const date of dates){
  const skipped=p.skipped?.get(date);
  figures.set(date,skipped?{groupId:null,state:'unavailable',reason:skipped}:await figuresTx(tx,ctx,propose,{employmentId:p.employmentId,date},recorded.get(date)?.sourceId));
 }
 const paidOf=(date:string):Recorded=>recorded.get(date)??{minutes:0,amount:NOTHING};
 const noSetting=(date:string)=>{const at=figures.get(date)!,paid=paidOf(date);return at.state==='unavailable'&&at.reason==='noSetting'&&paid.minutes===0&&paid.amount?.signature==='';};
 const older=await olderMinutesTx(tx,ctx,{employmentId:p.employmentId,dates:dates.filter(noSetting)});
 return {days:dates.map((date):OvertimeComparedDay=>{
  const proposed=figures.get(date)!,minutes=older.get(date)??0,paid:Recorded=minutes>0?{minutes,amount:null}:paidOf(date);
  // A side that is not known is not a quantity of zero: without a proposed one there is nothing to show, and a paid one that was
  // recorded without an amount stays unknown.
  const quantities=proposed.state==='known'&&proposed.amount?quantitiesOf(paid.amount,proposed.amount):[];
  const base={date,...(proposed.state==='known'&&proposed.minutesDeducted?{minutesDeducted:proposed.minutesDeducted}:{}),groupId:proposed.groupId,paidMinutes:paid.minutes,paidMinorUnits:paid.amount?.minorUnits??null,...(quantities.length?{quantities}:{})};
  if(proposed.state==='unavailable')return {...base,proposedMinutes:null,proposedMinorUnits:null,amount:'unavailable',reason:proposed.reason};
  if(!proposed.amount||!paid.amount)return {...base,proposedMinutes:proposed.minutes,proposedMinorUnits:proposed.amount?.minorUnits??null,amount:'unavailable',reason:'notPriced'};
  return {...base,proposedMinutes:proposed.minutes,proposedMinorUnits:proposed.amount.minorUnits,amount:proposed.amount.signature===paid.amount.signature?'same':'different'};
 })};
}
