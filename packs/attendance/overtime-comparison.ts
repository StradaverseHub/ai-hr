/** Compares recorded overtime with the same days worked out another way (board 94b2edd0).
 *
 * This module does not know why the days are being compared. The caller supplies `propose`, which reads one recorded day
 * through the canonical overtime input owner with the setting under review in place of today's; the minutes and amounts
 * then come from the same duration and money contracts that record a real calculation. There is no second copy of the
 * arithmetic here, and nothing is written. Its first caller is the overtime rules switch-over check
 * (core/overtime-rules-comparison-job.ts); any other setting that must prove "no change in pay" can pass its own reader.
 *
 * "Paid" is the day's current recorded calculation: minutes from its header, money and converted quantities from its lines. */
import {randomUUID} from 'node:crypto';
import {and,eq,inArray} from 'drizzle-orm';
import type {SessionContext,Tx} from '../../db/client';
import {attendanceOvertimeCalculation,attendanceOvertimeLine,attendanceOvertimeSource} from '../../db/schema';
import type {AttendancePolicyPatternUnavailable} from '../../lib/attendance-group-policy';
import {OvertimePatternError} from '../../lib/overtime-pattern-model';
import type {OvertimeComparedDay,OvertimeDayUnavailable} from '../../lib/overtime-rules-comparison';
import {canonicalOvertimeInputTx} from './overtime-input';
import {OvertimeOwnerError,type CanonicalOvertimeSnapshot} from './overtime-patterns';
import {attendancePolicyIndependentSource} from './policy-duration-replay';
import {attendancePolicyFinancialContract,attendancePolicyFinancialDurationContract} from './policy-financial-contract';

export type OvertimeDaySubject={employmentId:string;date:string};
export type OvertimeDayReader=(tx:Tx,ctx:SessionContext,day:OvertimeDaySubject)=>Promise<CanonicalOvertimeSnapshot>;
type AmountLine={componentId:string;amountMinorUnits:string;quantityUnit?:string|null;quantityNumerator?:string|null;quantityDenominator?:string|null};
type Amount={minorUnits:number;signature:string};
export type OvertimeDayFigures=
 /** The day's overtime is not worked out by a Schedule Group setting (none in force, or an application kept its earlier rules). */
 |{state:'outside'}
 |{state:'unavailable';reason:OvertimeDayUnavailable}
 |{state:'known';minutes:number;amount:Amount|null};
const ZERO=BigInt('0'),NOTHING:Amount={minorUnits:0,signature:''};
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
 return {minorUnits:Number(total),signature:[...[...money].filter(([,value])=>value!==ZERO).map(([key,value])=>key+'='+value),
  ...[...quantity].filter(([,[n]])=>n!==ZERO).map(([key,[n,d]])=>key+'='+n+'/'+d)].sort().join('|')};
}
const PATTERN_REASON:Record<AttendancePolicyPatternUnavailable,OvertimeDayUnavailable>={none:'noPattern',notResolved:'noPattern',limit:'patternConflict',assignment:'patternConflict',
 calculationRulesMissing:'rulesMissing',dayTypesUnknown:'rulesMissing',calendarUnavailable:'dayChanged',subjectUnavailable:'dayChanged'};
/** The figures a snapshot would be recorded with. Zero overtime is a known answer; anything unproved is not zero. */
export function overtimeDayFigures(snapshot:CanonicalOvertimeSnapshot,sourceId:string=randomUUID()):OvertimeDayFigures{
 const policy=snapshot.attendanceGroupPolicy,context=snapshot.policyExecutionContext,source=snapshot.input.source;
 if(!policy)return {state:'outside'};
 if(context?.state!=='policy')return {state:'unavailable',reason:'dayChanged'};
 if(policy.pattern?.state==='unavailable')return {state:'unavailable',reason:PATTERN_REASON[policy.pattern.detail]};
 const identity={tenantId:source.tenantId,companyId:policy.companyId,employmentId:source.employmentId,sourceId,calculationId:randomUUID(),date:source.date};
 const independent=attendancePolicyIndependentSource(snapshot);
 const duration=independent?attendancePolicyFinancialDurationContract(identity,independent):null;
 if(duration?.state==='none')return {state:'known',minutes:0,amount:NOTHING};
 if(duration?.state!=='prepared')return {state:'unavailable',reason:'notRecalculated'};
 const money=attendancePolicyFinancialContract(identity,snapshot);
 return {state:'known',minutes:duration.minutes,amount:money.state!=='prepared'?null:amountOf(money.lines.map(({line})=>({componentId:line.mapping.earningItemId,
  amountMinorUnits:line.amountMinorUnits,quantityUnit:line.quantity?.unit,quantityNumerator:line.quantity?.numerator,quantityDenominator:line.quantity?.denominator})))};
}
type Recorded={sourceId:string;minutes:number;amount:Amount|null};
/** What was recorded and paid for one employee's days, in two reads whatever the number of days. */
async function recordedOvertimeTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;dates:readonly string[]}):Promise<Map<string,Recorded>>{
 const s=attendanceOvertimeSource,c=attendanceOvertimeCalculation,l=attendanceOvertimeLine;
 const rows=await tx.select({date:s.attendanceDate,sourceId:s.id,calculationId:c.id,durationOutcome:c.durationOutcome,numerator:c.payableNumerator,denominator:c.payableDenominator})
  .from(s).leftJoin(c,and(eq(c.id,s.currentCalculationId),eq(c.tenantId,ctx.tenantId)))
  .where(and(eq(s.tenantId,ctx.tenantId),eq(s.employmentId,p.employmentId),inArray(s.attendanceDate,[...p.dates])));
 const ids=rows.flatMap(row=>row.calculationId?[row.calculationId]:[]);
 const lines=ids.length?await tx.select({calculationId:l.calculationId,componentId:l.componentId,amountMinorUnits:l.amountMinorUnits,quantityUnit:l.quantityUnit,
  quantityNumerator:l.quantityNumerator,quantityDenominator:l.quantityDenominator}).from(l).where(and(eq(l.tenantId,ctx.tenantId),inArray(l.calculationId,ids))):[];
 return new Map(rows.map(row=>[row.date,{sourceId:row.sourceId,
  minutes:row.durationOutcome==='ready'&&row.numerator!==null&&row.denominator!==null?Number(row.numerator)/Number(row.denominator):0,
  amount:amountOf(lines.filter(line=>line.calculationId===row.calculationId))}]));
}
async function figuresTx(tx:Tx,ctx:SessionContext,read:OvertimeDayReader,day:OvertimeDaySubject,sourceId?:string):Promise<OvertimeDayFigures>{
 try{return overtimeDayFigures(await read(tx,ctx,day),sourceId);}
 catch(error){
  // The owners' own refusals of one day. A database or system failure is not a figure: it stops the comparison.
  if(error instanceof OvertimeOwnerError&&error.code==='unavailable'||error instanceof OvertimePatternError)return {state:'unavailable',reason:'notRecalculated'};
  throw error;
 }
}
/** One employee's recorded days, compared one by one. `outside` counts the days no Schedule Group setting works out.
 * A day neither today's setting nor the proposed one can work out, and for which nothing was paid (an unfinished clocking
 * or an undecided request), is the same either way. */
export async function compareOvertimeDaysTx(tx:Tx,ctx:SessionContext,p:{employmentId:string;dates:readonly string[]},
 propose:OvertimeDayReader):Promise<{days:OvertimeComparedDay[];outside:number}>{
 const dates=[...new Set(p.dates)].sort();if(!dates.length)return {days:[],outside:0};
 const recorded=await recordedOvertimeTx(tx,ctx,{employmentId:p.employmentId,dates});
 const days:OvertimeComparedDay[]=[];let outside=0;
 for(const date of dates){
  const day={employmentId:p.employmentId,date},paid=recorded.get(date)??{sourceId:undefined,minutes:0,amount:NOTHING};
  const proposed=await figuresTx(tx,ctx,propose,day,paid.sourceId);
  if(proposed.state==='outside'){outside++;continue;}
  const base={date,paidMinutes:paid.minutes,paidMinorUnits:paid.amount?.minorUnits??null};
  if(proposed.state==='unavailable'){
   const nothingPaid=paid.minutes===0&&paid.amount?.signature==='';
   const today=nothingPaid?await figuresTx(tx,ctx,canonicalOvertimeInputTx,day,paid.sourceId):null;
   if(today?.state==='unavailable'&&today.reason===proposed.reason)days.push({...base,proposedMinutes:0,proposedMinorUnits:0,amount:'same'});
   else days.push({...base,proposedMinutes:null,proposedMinorUnits:null,amount:'unavailable',reason:proposed.reason});
   continue;
  }
  if(!proposed.amount||!paid.amount)days.push({...base,proposedMinutes:proposed.minutes,proposedMinorUnits:null,amount:'unavailable',reason:'notPriced'});
  else days.push({...base,proposedMinutes:proposed.minutes,proposedMinorUnits:proposed.amount.minorUnits,amount:proposed.amount.signature===paid.amount.signature?'same':'different'});
 }
 return {days,outside};
}
