/** Overtime Pattern cash inputs and retained Attendance Formula cash evidence. */
import {allowanceCents} from '../lib/attendance-allowance-rules';
import { and, asc, eq, gte, inArray, isNull, lte, ne, notInArray, sql } from 'drizzle-orm';
import { type SessionContext, type Tx } from '../db/client';
import { attendance, attendanceOvertimeSource, company, compensation, employment, payComponent, payrollBatch, payrollCycle, toilAccrual, type PayrollPolicyConfig } from '../db/schema';
import { daysEnteredByHr } from '../db/toil-accrual-sql';
import { withPayrollTenant } from './module-gate';
import { assertModuleGate } from './module-gate';
import { appendEvent, actorOf } from '../db/events';
import {
  assertOvertimeSettlementAvailableTx, reserveOvertimeSettlementTx, readOvertimeCalculationTx,
  readOvertimeSettlementForDayTx, readOvertimeCashSettlementsTx, listCoveredOvertimeDaysTx,
  readOvertimeCashDefinitionTx, canonicalOvertimePayrollInputTx, attendancePolicyFinancialContract, attendancePolicyStoredPartCount, heldOvertimeRemediesTx, lockOvertimePayrollBatchContextTx,
} from '../packs/attendance/service';
import { parseRecordedOvertimeEvaluation } from '../lib/overtime-pattern-result';
import { evaluateOvertimePattern, validateOvertimeInput } from '../lib/overtime-pattern-evaluate';
import { type OvertimeEvaluation, type OvertimeExact, type OvertimeLine } from '../lib/overtime-pattern-model';
import { compensationEffectiveOn } from './comp';
import { packFor } from '../localization/registry';
import { assertStatutory } from './company-tier';
import { resolveAssignedPolicy } from './payroll-policy';
import { deriveIndividualTxnAmountTx, preloadOrpTotalsTx } from './pay-components';
import { isDatabaseError } from '../lib/db-error';
import { overtimePayPerLine, type OvertimePricedGroup } from '../lib/overtime-minimum-pay';
import { overtimeFormulaAmountCents, overtimeFormulaInputText, overtimeFormulaPostedQuantity, overtimePayItemPricing, overtimePayItemTreatmentMatches, overtimePostedQuantity } from './overtime-pattern-pay-item';
import { priceOvertimeFormulaQuantityTx } from '../packs/payroll/individual-calculation';
import { lockPayComponentCatalogReadTx } from './pay-component-catalog-lock';
import { payComponentAppliesToCompany } from '../lib/pay-component-company';
import type { PayRule } from './pay-rule';
import { applyOvertimeCapsDetailed } from './payroll-policy-config';
import { employedByCompanyDuring, provenCompanyDatesTx } from './employment-company';
import { payrollExcludedDaysTx } from './payroll-exclusion';
import { payrollDaysOutsideTenureTx } from './payroll-employment-eligibility';
import { EXCLUDE_TOIL_BANKED_DAYS, collectableCycleIds, prefillOvertimeFromAttendanceTx, resolveBatchScopeFilter, resolveEmploymentOvertimeWindowTx, resolveEmploymentOvertimeWindowsTx, type BatchScope } from './payroll';
import { applyOvertimeMonthlyLimitsTx, overtimeFloorErrorTx, type OvertimeLineCounting } from '../packs/payroll/overtime-limit';
import type { OvertimeLimitRefusal, OvertimeMonthlyLimitEvidence } from '../lib/overtime-monthly-limit';
import { readOvertimeDeductionFigures, type OvertimeDeductionFigures } from '../lib/overtime-minute-deduction';
import { OVERTIME_HELD_SHOWN, clipHeldName, overtimeHeldMessage, type OvertimeHeld } from '../lib/overtime-held';

/** Shared policy configuration precedes a batch lock; source locking remains the transfer
 * owner's employee/source order, and generation/close retain their no-source-lock read path. */
export async function lockPayrollOvertimeBatchContextTx(tx:Tx,ctx:SessionContext,batchId:string){
 return lockOvertimePayrollBatchContextTx(tx,ctx,batchId);
}

export const OVERTIME_PAYROLL_ERROR_CODES = ['invalid','permission','unavailable','stale','approval','currency','mapping','statutoryFloor','wageIneligible','unsupportedRun','coverage','conflict','unknownHours'] as const;
export type OvertimePayrollErrorCode = typeof OVERTIME_PAYROLL_ERROR_CODES[number];
const SAFE: Record<OvertimePayrollErrorCode,string> = {
 invalid:'Choose a valid overtime day, calculation, draft run and reason.', permission:'Your financial authority does not cover this overtime source or run.',
 unavailable:'The recorded overtime calculation is unavailable. Review the Attendance day.', stale:'Overtime inputs or approval changed. Recalculate Attendance before Payroll.',
 approval:'Overtime must have a ready, approved calculation before cash transfer.', currency:'The overtime currency or precision is incompatible with this Payroll run.',
 mapping:'An overtime earning item is unavailable or has incompatible statutory treatment.', statutoryFloor:'The formula payment is below the country or assigned Payroll policy minimum. Review the formula.',
 wageIneligible:'The period-effective wage basis does not qualify for the country overtime calculation.', unsupportedRun:'Formula overtime can be paid only in a regular Payroll run.',
 coverage:'This overtime day or employee is outside the run scope or overtime cut-off window.', conflict:'This day already has an incompatible Payroll or TOIL settlement.',
 unknownHours:'A monthly overtime hours cap requires evidenced hours for every cash input. Review manual or one-off overtime.',
};
/** `detail` (board 11feba6f): a refusal that names the employee and day it is about; the code, and so every caller's
 * handling, is unchanged. Without it the message is the code's safe sentence, exactly as before. */
/** `held` (board cd72cebb): the days an 'unavailable' refusal is about, for a screen that shows them in its own language. */
/** `limit` (board e51a0471): what a refusal about the monthly overtime limit is about, for a screen that says it in its own language. */
export class OvertimePayrollError extends Error { constructor(readonly code:OvertimePayrollErrorCode,detail?:string,readonly held?:OvertimeHeld,readonly limit?:OvertimeLimitRefusal){super(detail??SAFE[code]);this.name='OvertimePayrollError';} }
function fail(code:OvertimePayrollErrorCode):never{throw new OvertimePayrollError(code);}
const round2=(n:number)=>Math.round((n+Number.EPSILON)*100)/100;
function uuid(v:string){if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))fail('invalid');return v;}
function date(v:string){const parsed=new Date(v+'T00:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==v)fail('invalid');return v;}
function exactNumber(v:OvertimeExact){const n=Number(v.numerator),d=Number(v.denominator);if(!Number.isSafeInteger(n)||!Number.isSafeInteger(d)||n<0||d<=0)fail('unavailable');return n/d;}
function minorNumber(v:string){if(!/^\d{1,16}$/.test(v))fail('unavailable');const n=Number(v);if(!Number.isSafeInteger(n))fail('unavailable');return n;}
function stableJSON(raw:unknown):string {if(Array.isArray(raw))return '['+raw.map(stableJSON).join(',')+']';if(raw&&typeof raw==='object')return '{'+Object.keys(raw).sort().map(k=>JSON.stringify(k)+':'+stableJSON((raw as Record<string,unknown>)[k])).join(',')+'}';return JSON.stringify(raw);}
function record(raw:unknown):Record<string,unknown>|null{return raw&&typeof raw==='object'&&!Array.isArray(raw)?raw as Record<string,unknown>:null;}
function periodEnd(period:string){if(!/^\d{4}-\d{2}$/.test(period))fail('invalid');const [y,m]=period.split('-').map(Number);if(m<1||m>12)fail('invalid');return period+'-'+String(new Date(Date.UTC(y,m,0)).getUTCDate()).padStart(2,'0');}
async function financial(tx:Tx,companyId:string){const rows=await tx.execute(sql`select app.can_admin_payroll_for(${companyId}::uuid) as allowed`) as unknown as {allowed:boolean}[];if(!rows[0]?.allowed)fail('permission');}

/** Board 6c833a14 — generation's check over the formula overtime cash it is about to pay: a line dated on a day a
 * Payroll Exclusion of the run's company covers is refused by name ('coverage'), the transfer's own refusal. One
 * statement for every line; the cash reader itself is unchanged. */
export async function assertNoExcludedOvertimeCashTx(tx:Tx,p:{companyId:string;lines:readonly {employmentId:string;date:string}[]}){
 if(!p.lines.length)return;
 if((await payrollExcludedDaysTx(tx,{companyId:p.companyId,days:p.lines.map(l=>({employmentId:l.employmentId,date:l.date}))})).size)fail('coverage');
}

/** Board 11feba6f (owner approved 2026-12-04) — a formula overtime cash day outside the employment's payroll tenure (after
 * a leaver's pay end, before a joiner's hire date) is never paid: it is refused by code 'coverage', like an excluded day,
 * with a message naming the employee and the day so the administrator knows which overtime to take off the run. One
 * statement for every day. */
export async function assertOvertimeCashInsideTenureTx(tx:Tx,p:{lines:readonly {employmentId:string;date:string}[]}){
 if(!p.lines.length)return;
 const [first]=await payrollDaysOutsideTenureTx(tx,p.lines);
 if(!first)return;
 const who=first.employeeCode?`${first.name} (${first.employeeCode})`:first.name;
 const bound=first.payEnd&&first.date>first.payEnd?`after their last paid day, ${first.payEnd}`:`before their hire date, ${first.hiredOn}`;
 throw new OvertimePayrollError('coverage',`Overtime for ${who} on ${first.date} is ${bound}, so it cannot be paid. Remove it from this payroll run.`);
}

type HeldOvertimeDay={employmentId:string;date:string};
/** Board cd72cebb (review, item 1) — refuse a run because of held overtime days, naming the employees and dates. Whatever
 * holds a day (a request waiting for a decision, a plan made under an earlier setting, incomplete facts, any other recorded
 * refusal), the reader is told whose day it is and, for the days shown, what frees it. The code stays 'unavailable'. Three
 * statements, whatever the number of days. */
export async function assertNoHeldOvertimeDaysTx(tx:Tx,ctx:SessionContext,days:readonly HeldOvertimeDay[]){
 if(!days.length)return;
 // An employee who has since left this employer can be outside the reader's directory: their code stands in for the name,
 // and a day with neither is counted in "more".
 const rows=await tx.execute<{id:string;name:string;code:string|null;date:string}>(sql`
  select e.id,coalesce(p.full_name,e.employee_code) as name,e.employee_code as code,d.day::text as date
  from unnest(${`{${days.map(d=>uuid(d.employmentId)).join(',')}}`}::uuid[],${`{${days.map(d=>date(d.date)).join(',')}}`}::date[]) as d(employment_id,day)
  join employment e on e.id=d.employment_id left join person p on p.id=e.person_id
  where coalesce(p.full_name,e.employee_code) is not null order by d.day,2,3 limit ${OVERTIME_HELD_SHOWN}`);
 const remedies=await heldOvertimeRemediesTx(tx,ctx,Array.from(rows,row=>({employmentId:row.id,date:row.date})));
 const shown=Array.from(rows,row=>{const known=remedies.get(`${row.id}|${row.date}`);return {employeeName:clipHeldName(row.name),employeeCode:row.code,date:row.date,...(known?{remedies:known}:{})};});
 const held:OvertimeHeld={days:shown,more:days.length-shown.length};
 throw new OvertimePayrollError('unavailable',overtimeHeldMessage(held),held);
}

/** 08baa4ba — which of these days have a Replacement Credit whose days HR entered. Such a day pays no overtime, whatever the overtime is,
 * and its attendance cannot change while the credit stands: holding the run for it would leave nothing HR could do. Any other
 * credited day holds the run as it did. One statement, and none where no held day has a credit. */
export async function daysCreditedByHrTx(tx:Tx,days:readonly {employmentId:string;date:string}[]):Promise<Set<string>>{
 if(!days.length)return new Set();
 const rows=await tx.select({employmentId:toilAccrual.employmentId,date:toilAccrual.workedDate}).from(toilAccrual).where(and(
  sql`(${toilAccrual.employmentId},${toilAccrual.workedDate}) in (select * from unnest(${`{${days.map(d=>uuid(d.employmentId)).join(',')}}`}::uuid[],${`{${days.map(d=>date(d.date)).join(',')}}`}::date[]))`,
  notInArray(toilAccrual.status,['lapsed','reversed']),daysEnteredByHr));
 return new Set(rows.map(row=>row.employmentId+'|'+row.date));
}

/** The day's overtime has no usable source: it is never paid as older overtime, and it holds the run unless HR credited the day. */
export function overtimeSourceUnavailable(trace:unknown):boolean{const marker=record(record(trace)?.overtimePattern);return marker?.status==='refused'&&marker.reason==='sourceUnavailable';}

/** All selected formula outcomes exclude legacy payment. Missing source identity is a durable refusal.
 * `refuseUnresolved` refuses the held days inside each employee's own overtime cut-off, by name; 'collect' returns them in
 * `held` instead, for a caller that asks in groups and names them all at once (assertNoHeldOvertimeDaysTx). */
export async function readPayrollOvertimeCoverageTx(tx:Tx,ctx:SessionContext,p:{companyId:string;from:string;to:string;employmentIds?:readonly string[];refuseUnresolved?:boolean|'collect';payPeriod?:string}){
 await financial(tx,p.companyId);
 const days=await tx.select({employmentId:attendance.employmentId,date:attendance.attendanceDate,trace:attendance.calcTrace,minutes:attendance.otMinutes,dayType:attendance.dayType,cashEligible:EXCLUDE_TOIL_BANKED_DAYS}).from(attendance).innerJoin(employment,eq(employment.id,attendance.employmentId)).where(and(employedByCompanyDuring(p.companyId,p.from,p.to),gte(attendance.attendanceDate,p.from),lte(attendance.attendanceDate,p.to),p.employmentIds?inArray(attendance.employmentId,[...p.employmentIds]):undefined)).orderBy(asc(attendance.employmentId),asc(attendance.attendanceDate)).limit(50001);
 if(days.length>50000)fail('unavailable');
 const ids=[...new Set(days.map(r=>r.employmentId))];
 const covered=ids.length?await listCoveredOvertimeDaysTx(tx,ctx,{employmentIds:ids,from:p.from,to:p.to}):[];
 const keys=new Set(covered.filter(r=>r.companyId===p.companyId).map(r=>r.employmentId+'|'+r.date));
 const refused:typeof days=[];
 for(const day of days)if(overtimeSourceUnavailable(day.trace)){keys.add(day.employmentId+'|'+day.date);refused.push(day);}
 const enteredByHr=await daysCreditedByHrTx(tx,refused.filter(day=>!day.cashEligible));
 const unresolved:{employmentId:string;date:string}[]=refused.filter(day=>!enteredByHr.has(day.employmentId+'|'+day.date));
 const held:HeldOvertimeDay[]=[];
 if(p.refuseUnresolved&&unresolved.length){
  const windows=await resolveEmploymentOvertimeWindowsTx(tx,{companyId:p.companyId,employmentIds:unresolved.map(day=>day.employmentId),payPeriod:p.payPeriod??p.to.slice(0,7)});
  for(const day of unresolved){const window=windows.get(day.employmentId)!;if(day.date>=window.start&&day.date<=window.end)held.push({employmentId:day.employmentId,date:day.date});}
  if(p.refuseUnresolved!=='collect')await assertNoHeldOvertimeDaysTx(tx,ctx,held);
 }
 return {keys,days,employmentIds:[...new Set([...covered.filter(r=>r.companyId===p.companyId).map(r=>r.employmentId),...unresolved.map(r=>r.employmentId)])],unresolved,held};
}

export type PayrollOvertimePatternLine={sourceId:string;calculationId:string;formulaBindingId?:string;sourceRevision:number;settlementId:string;employmentId:string;date:string;dayType:'workday'|'rest_day'|'holiday';lineId:string;earningItemId:string;earningItemCode:string;earningItemName:string;treatment:{epf:boolean;socso:boolean;pcb:boolean;hrdf:boolean};floorEvidence:{countryMinimumApplicable:boolean;minimumMinorUnits:string;periodEnd:string};amountMinorUnits:string;payableMinutes:OvertimeExact;
 /** c6abbfa9 — present only on a line posted to a Formula ID (Pay Formula Builder) item: the exact quantity it posted, in the
  * range's own Convert Unit, and the saved formula revision that priced its group. Rate lines never carry it, so they stay
  * byte-identical. The payslip shows the quantity beside the line (core/payroll.ts). */
 posted?:OvertimeFormulaPosting;
 /** e51a0471 — present only on a line cut at the Schedule Group's monthly limit: which part it is, and the recorded line it
  * came from. `evidence` stays that recorded line, whole. */
 monthlyLimit?:{part:'within'|'above';lineId:string};
 evidence:OvertimeLine|{bindingKind:'attendanceFormula';formulaBindingId:string;resultId:string;revisionId:string;mapping:{earningItemId:string;currency:string};quantity:string;unit:string;rate:string|null;sourceHash:string;allocation:{date:string;physicalMinutes:number;countedMinutes:number;amountMinorUnits:string}}};
export type OvertimeFormulaPosting={pricing:'formula_builder';unit:'minutes'|'hours'|'days';numerator:string;denominator:string;formulaId:string;formulaRevisionId:string};
export type PayrollOvertimePatternCash={lines:PayrollOvertimePatternLine[];byEmployment:Map<string,PayrollOvertimePatternLine[]>;
 /** e51a0471 — the split at the monthly limit, per employee under one. Absent when nobody in the run is. */
 monthlyLimits?:Map<string,OvertimeMonthlyLimitEvidence>;
 /** 67038202 — by calculation: what a day's Overtime Minute Deduction took off and the minutes left, as Attendance recorded them. For
  * the run's details only; the payslip keeps the payable minutes, as always. Absent when no day in the run had one. */
 minuteDeductions?:Map<string,OvertimeMinuteDeductionRecord>};
export type OvertimeMinuteDeductionRecord={figures:OvertimeDeductionFigures;payableMinutes:number|null};

/** Board 948d1662 — lines of one calculation before quantity pricing, with the per-date floor checks that run on the
 * priced amount. A quantity line's amountMinorUnits is '0' until priceQuantityLinesTx fills it. `quantities` holds each
 * quantity line's exact quantity in the unit its Pay Item prices (b6acf424: converted when the range unit differs) or,
 * for a Formula ID item (c6abbfa9), in the range's own Convert Unit, never converted. */
export type PostedQuantity={pricing:'rate';unit:'hours'|'days';value:Rational}|{pricing:'formula_builder';unit:'minutes'|'hours'|'days';value:Rational};
export type PreparedOvertimeLines={lines:PayrollOvertimePatternLine[];floors:{keys:string[];minimumMinor:number}[];quantities:Map<string,PostedQuantity>;
 /** e51a0471 — what the monthly limit needs to know of each line; never stored. */
 counting:Map<string,OvertimeLineCounting>};
type Rational={n:bigint;d:bigint};
const rgcd=(a:bigint,b:bigint):bigint=>{while(b){const c=a%b;a=b;b=c;}return a<BigInt(0)?-a:a;};
const rat=(n:bigint,d:bigint):Rational=>{const g=rgcd(n,d)||BigInt(1);return {n:n/g,d:d/g};};
const radd=(a:Rational,b:Rational)=>rat(a.n*b.d+b.n*a.d,a.d*b.d);
/** One line's identity within a run: its claim and its line. */
export const overtimeLineKey=(l:Pick<PayrollOvertimePatternLine,'settlementId'|'lineId'>)=>l.settlementId+':'+l.lineId;
const lineKey=overtimeLineKey;
/** What one group pays, in sen, and for an item on Exact the same calculation to the nearest sen (80728604:
 * lib/overtime-minimum-pay.ts pays it where the cut is below a legal minimum). */
type GroupPrice=Pick<OvertimePricedGroup,'cents'|'exactToNearestCent'>;
/** c6abbfa9 — one Formula ID group (one employment, Pay Item and Convert Unit in this run) priced ONCE by the Formula
 * Builder entry-pricing owner with Input = the exact group quantity (to the formula language's 12 decimals) in the range's
 * own unit. The group's latest overtime date is the work date. Every member line records what it posted and the formula
 * revision that priced it. Refuses 'mapping' for an unavailable formula, a formula that cannot calculate (a zero divisor
 * included) or a negative, non-finite or unrounded amount. */
async function priceFormulaGroupTx(tx:Tx,ctx:SessionContext,batch:typeof payrollBatch.$inferSelect,group:{employmentId:string;earningItemId:string;unit:PostedQuantity['unit'];total:Rational;members:{line:PayrollOvertimePatternLine;value:Rational}[]}):Promise<GroupPrice>{
 const input=overtimeFormulaInputText(group.total);if(!input)fail('mapping');
 const workDate=group.members.reduce((latest,m)=>m.line.date>latest?m.line.date:latest,group.members[0].line.date);
 let priced;
 try{priced=await priceOvertimeFormulaQuantityTx(tx,ctx,{componentId:group.earningItemId,employmentId:group.employmentId,batch:{id:batch.id,companyId:batch.companyId,payPeriod:batch.payPeriod},quantity:input,unit:group.unit,workDate});}
 catch(error){if(isDatabaseError(error))throw error;fail('mapping');}
 const cents=overtimeFormulaAmountCents(priced.amount),exactToNearestCent=overtimeFormulaAmountCents(priced.exactToNearestCent);if(cents===null)fail('mapping');
 for(const {line,value} of group.members)line.posted={pricing:'formula_builder',unit:group.unit,numerator:value.n.toString(),denominator:value.d.toString(),formulaId:priced.formulaId,formulaRevisionId:priced.formulaRevisionId};
 return {cents,exactToNearestCent};
}
/** Price every quantity line once per employee, Pay Item, unit and run: sum the exact quantities, price that sum with the
 * Pay Item's own quantity pricing (deriveIndividualTxnAmountTx, the one-off transaction's owner: per_hour, per_day or a
 * formula reading hours/days, the Pay Item's Rounding applied once; c6abbfa9: a Formula ID item's saved formula through the
 * Formula Builder entry-pricing owner, with the exact group quantity in the range's unit as its Input), then allocate the
 * cents back to the dated lines by largest remainder in stable line order, so small differences never build up day by
 * day (overtimePayPerLine, which also raises an Exact item to the nearest sen where its cut is below a date's floor).
 * Floors then run per date on the amounts paid, exactly as for money lines. Money lines are untouched. */
async function priceQuantityLinesTx(tx:Tx,ctx:SessionContext,batch:typeof payrollBatch.$inferSelect,prepared:PreparedOvertimeLines[]):Promise<PayrollOvertimePatternLine[]>{
 const lines=prepared.flatMap(row=>row.lines),quantities=new Map(prepared.flatMap(row=>[...row.quantities]));
 const groups=new Map<string,{employmentId:string;earningItemId:string;pricing:PostedQuantity['pricing'];unit:PostedQuantity['unit'];total:Rational;members:{line:PayrollOvertimePatternLine;value:Rational}[]}>();
 for(const line of lines){
  if(!('rateId' in line.evidence))continue;
  const priced=quantities.get(lineKey(line));if(!priced)continue;
  const key=[line.employmentId,line.earningItemId,...(priced.pricing==='formula_builder'?['formula']:[]),priced.unit].join('|');
  const group=groups.get(key)??{employmentId:line.employmentId,earningItemId:line.earningItemId,pricing:priced.pricing,unit:priced.unit,total:{n:BigInt(0),d:BigInt(1)},members:[]};
  group.total=radd(group.total,priced.value);group.members.push({line,value:priced.value});groups.set(key,group);
 }
 // db45b286 — the ORP totals of every employee whose overtime is priced at a rate from one, read once. An overtime line of a
 // pattern is never itself part of a total: it is not a Fixed or an Individual Transaction.
 const orpTotals=await preloadOrpTotalsTx(tx,ctx,{companyId:batch.companyId,payPeriod:batch.payPeriod,batchId:batch.id,
  rows:[...groups.values()].filter(group=>group.pricing!=='formula_builder').map(group=>({componentId:group.earningItemId,employmentId:group.employmentId}))});
 const pricedGroups:OvertimePricedGroup[]=[];
 for(const group of [...groups.values()].sort((a,b)=>a.employmentId.localeCompare(b.employmentId)||a.earningItemId.localeCompare(b.earningItemId)||a.unit.localeCompare(b.unit))){
  if(group.total.n<=BigInt(0))continue;
  let price:GroupPrice;
  if(group.pricing==='formula_builder')price=await priceFormulaGroupTx(tx,ctx,batch,group);
  else{
   if(group.unit==='minutes')fail('mapping');
   let priced;
   try{priced=await deriveIndividualTxnAmountTx(tx,ctx,{componentId:group.earningItemId,employmentId:group.employmentId,companyId:batch.companyId,payPeriod:batch.payPeriod,quantity:Number(group.total.n)/Number(group.total.d),unit:group.unit,batchId:batch.id,orpTotals});}
   catch(error){if(isDatabaseError(error))throw error;fail('mapping');}
   if(!priced.derived||priced.zeroDivisor||priced.inputUnit!==group.unit||!Number.isFinite(priced.amount)||priced.amount<0)fail('mapping');
   price={cents:BigInt(Math.round(priced.amount*100)),exactToNearestCent:priced.exactToNearestCent===null?null:BigInt(Math.round(priced.exactToNearestCent*100))};
  }
  // Stable line order (settlement, then line identity) decides equal remainders.
  pricedGroups.push({...price,lines:group.members.map(m=>({key:lineKey(m.line),...m.value})).sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0)});
 }
 const byKey=new Map(lines.map(line=>[lineKey(line),line]));
 const paid=overtimePayPerLine(pricedGroups,prepared.flatMap(row=>row.floors),new Map(lines.map(line=>[lineKey(line),BigInt(minorNumber(line.amountMinorUnits))])));
 for(const group of pricedGroups)for(const {key} of group.lines)byKey.get(key)!.amountMinorUnits=paid.get(key)!.toString();
 for(const {floors}of prepared)for(const floor of floors){
  const amount=floor.keys.reduce((sum,key)=>{const line=byKey.get(key);if(!line)fail('unavailable');return sum+minorNumber(line.amountMinorUnits);},0);
  if(amount<floor.minimumMinor)throw await overtimeFloorErrorTx(tx,floor.keys.map(key=>byKey.get(key)!));
 }
 return lines;
}

type CalculationRead=NonNullable<Awaited<ReturnType<typeof readOvertimeCalculationTx>>>;
/** Verify the original immutable definition against matched canonical inputs; never reprice with today's policy. */
async function boundCalculationTx(tx:Tx,ctx:SessionContext,r:CalculationRead){
 const c=r.calculation,e=r.evidence;
 if(!c||!e||c.id!==r.source.currentCalculationId||c.ordinal!==r.source.revision||c.sourceId!==r.source.id)fail('stale');
 if(c.bindingKind==='attendanceGroupPolicy')return boundPolicyCalculationTx(tx,ctx,r);
 if(!c.versionId||!c.assignmentId)fail('stale');
 const evaluation=parseRecordedOvertimeEvaluation(record(e.evidence)?.evaluation);
 if(!evaluation||evaluation.status!=='ready'||!evaluation.transferable||c.outcome!=='ready'||!c.transferable||!['approved','notRequired'].includes(c.approvalStatus))fail('approval');
 const stored=validateOvertimeInput(e.inputs);
 if(stored.mode!=='actual'||stored.layer!=='raw'||evaluation.source.tenantId!==ctx.tenantId||evaluation.source.employmentId!==r.source.employmentId||evaluation.source.attendanceId!==r.source.attendanceId||evaluation.source.date!==r.source.attendanceDate||evaluation.patternVersionId!==c.versionId||evaluation.assignmentId!==c.assignmentId||evaluation.source.inputDigest!==c.inputDigest||evaluation.source.approvalDigest!==c.approvalDigest||stored.source.inputDigest!==c.inputDigest||stored.source.approvalDigest!==c.approvalDigest||stored.source.tenantId!==ctx.tenantId||stored.source.employmentId!==r.source.employmentId||stored.source.attendanceId!==r.source.attendanceId||stored.source.date!==r.source.attendanceDate||stored.patternVersionId!==c.versionId||stored.assignmentId!==c.assignmentId||stored.approval.status!==c.approvalStatus||c.durationOutcome!=='ready')fail('stale');
 if(e.calculationId!==c.id||e.companyId!==r.source.companyId||e.tenantId!==ctx.tenantId)fail('unavailable');
 const fresh=await canonicalOvertimePayrollInputTx(tx,ctx,{employmentId:r.source.employmentId,date:r.source.attendanceDate});
 if(fresh.attendanceGroupPolicy)fail('stale');
 if(fresh.input.source.inputDigest!==c.inputDigest||fresh.input.source.approvalDigest!==c.approvalDigest||fresh.referenceDigest!==c.referenceDigest||fresh.input.source.attendanceId!==r.source.attendanceId||fresh.input.approval.status!==c.approvalStatus)fail('stale');
 const canonical=validateOvertimeInput({...fresh.input,mode:'actual',patternVersionId:c.versionId,assignmentId:c.assignmentId});
 if(stableJSON(stored)!==stableJSON(canonical))fail('stale');
 const definition=await readOvertimeCashDefinitionTx(tx,ctx,{versionId:c.versionId,assignmentId:c.assignmentId,companyId:r.source.companyId,employmentId:r.source.employmentId,date:r.source.attendanceDate,facts:canonical.facts});
 // Digests establish freshness, not computation authenticity. Verify the entire recorded result
 // with the one shared engine and the EXACT recorded version; mismatch refuses, never rewrites.
 const verified=evaluateOvertimePattern(definition.definition,canonical);
 if(verified.status!=='ready'||!verified.transferable||stableJSON(verified)!==stableJSON(evaluation))fail('stale');
 if(evaluation.currency.code!==c.currency||evaluation.currency.minorScale!==c.minorScale||definition.definition.currency.code!==c.currency||definition.definition.currency.minorScale!==c.minorScale||fresh.input.currency.code!==c.currency||fresh.input.currency.minorScale!==c.minorScale||c.minorScale!==2)fail('currency');
 if(r.lines.length!==evaluation.lines.length)fail('unavailable');
 for(let i=0;i<r.lines.length;i++){const line=r.lines[i],proof=evaluation.lines[i];if(line.tenantId!==ctx.tenantId||line.companyId!==r.source.companyId||line.calculationId!==c.id||line.sequence!==i||line.lineKey!==proof.id||line.componentId!==proof.mapping.earningItemId||line.amountMinorUnits!==proof.amountMinorUnits||stableJSON(line.evidence)!==stableJSON(proof))fail('unavailable');}
 // Duration and cash proofs must agree exactly; the independent persisted duration is not a new payout identity.
 if(evaluation.payableMinutes.numerator!==c.payableNumerator||evaluation.payableMinutes.denominator!==c.payableDenominator)fail('unavailable');
 // b6acf424: the exact recorded version's minutes in one day, for posting a range to a Pay Item priced in the other unit.
 return {kind:'assigned' as const,evaluation,fresh,calculationId:c.id,dayMinutes:definition.definition.dayMinutes??null};
}

/** Policy identity remains distinct from an assignment and from any one dated formula.
 * Rebuild one parent through the existing canonical duration/captured/central money owners. */
async function boundPolicyCalculationTx(tx:Tx,ctx:SessionContext,r:CalculationRead){
 const c=r.calculation,e=r.evidence;
 if(!c||!e||c.bindingKind!=='attendanceGroupPolicy'||c.versionId!==null||c.assignmentId!==null
  ||!c.policyRevisionId||c.outcome!=='ready'||c.durationOutcome!=='ready'||!c.transferable)fail('approval');
 if(e.calculationId!==c.id||e.companyId!==r.source.companyId||e.tenantId!==ctx.tenantId)fail('unavailable');
 const fresh=await canonicalOvertimePayrollInputTx(tx,ctx,{employmentId:r.source.employmentId,date:r.source.attendanceDate});
 const contract=attendancePolicyFinancialContract({tenantId:ctx.tenantId,companyId:r.source.companyId,
  employmentId:r.source.employmentId,sourceId:r.source.id,calculationId:c.id,date:r.source.attendanceDate},fresh);
 if(contract.state!=='prepared'||contract.policyRevisionId!==c.policyRevisionId
  ||contract.inputDigest!==c.inputDigest||contract.approvalDigest!==c.approvalDigest||contract.referenceDigest!==c.referenceDigest
  ||contract.durationDigest!==c.durationInputDigest||String(contract.minutes)!==c.payableNumerator||c.payableDenominator!=='1'
  ||contract.approvalStatus!==c.approvalStatus||contract.parts.length!==c.policyPartCount
  ||stableJSON(contract)!==stableJSON(record(e.evidence)?.policyFinancialContract))fail('stale');
 if(stableJSON(e.inputs)!==stableJSON({...fresh.input,mode:'actual',patternVersionId:null,assignmentId:null}))fail('stale');
 if(contract.currency.code!==c.currency||contract.currency.minorScale!==c.minorScale||c.minorScale!==2)fail('currency');
 const parts='policyParts' in r?r.policyParts:undefined;
 if(!parts||parts.length!==contract.parts.length)fail('unavailable');
 const fields=['sequence','calendarDate','dayClass','moneyDay','versionId','rawMinutes','allocatedPayableMinutes','sourceIntervals','calendarReferences','durationEvidence'] as const;
 for(const [index,part]of parts.entries()){
  if(part.tenantId!==ctx.tenantId||part.companyId!==r.source.companyId||part.calculationId!==c.id||part.inputDigest!==c.inputDigest
   ||stableJSON(Object.fromEntries(fields.map(key=>[key,part[key]])))!==stableJSON(contract.parts[index]))fail('unavailable');
 }
 if(r.lines.length!==contract.lines.length)fail('unavailable');
 for(const [index,row]of r.lines.entries()){
  const expected=contract.lines[index];
  if(row.tenantId!==ctx.tenantId||row.companyId!==r.source.companyId||row.calculationId!==c.id||row.sequence!==index
   ||row.lineKey!==expected.line.id||row.componentId!==expected.line.mapping.earningItemId
   ||row.amountMinorUnits!==expected.line.amountMinorUnits||stableJSON(row.evidence)!==stableJSON(expected))fail('unavailable');
 }
 // 94b2edd0: each date's own pattern says how many minutes one day has, as b6acf424 does for an assigned pattern.
 const formulas=fresh.policyFormulaInput?.state==='known'?fresh.policyFormulaInput.references:[];
 const dayMinutes=contract.parts.map(part=>{
  const own=formulas.find(row=>row.state==='known'&&row.date===part.calendarDate&&row.versionId===part.versionId);
  return own?.state==='known'?own.definition.dayMinutes??null:null;
 });
 return {kind:'policy' as const,contract,fresh,calculationId:c.id,dayMinutes};
}

/** Cutoff admission follows every positive dated allocation of a validated parent.
 * The original Attendance date remains its source identity, not an invented pricing date. */
function calculationDates(r:CalculationRead):string[]{
 if(r.calculation?.bindingKind!=='attendanceGroupPolicy')return [r.source.attendanceDate];
 const parts='policyParts' in r?r.policyParts:undefined;
 if(!parts||parts.length!==r.calculation.policyPartCount)fail('unavailable');
 const dates=parts.filter(part=>(attendancePolicyStoredPartCount(part)??-1)>0).map(part=>part.calendarDate);
 if(!dates.length||dates.length>3||new Set(dates).size!==dates.length)fail('unavailable');
 return dates;
}

async function targetTx(tx:Tx,ctx:SessionContext,p:{batchId:string;employmentId:string;date:string;dates?:readonly string[];companyId:string;status:'draft'|'processing'|'processed'}){
 const [batch]=await tx.select().from(payrollBatch).where(eq(payrollBatch.id,uuid(p.batchId))).limit(1);if(!batch||batch.companyId!==p.companyId)fail('coverage');await financial(tx,batch.companyId);
 if(batch.status!==p.status)fail('stale');if(batch.runType!=='regular')fail('unsupportedRun');
 const scoped=await resolveBatchScopeFilter(tx,batch.scope as BatchScope|null);if(scoped.employmentIds&&!scoped.employmentIds.includes(p.employmentId))fail('coverage');
 const dates=[...new Set(p.dates??[p.date])];if(!dates.length||dates.length>3)fail('coverage');
 const window=await resolveEmploymentOvertimeWindowTx(tx,{companyId:batch.companyId,employmentId:p.employmentId,payPeriod:batch.payPeriod});
 for(const on of dates){date(on);if(on<window.start||on>window.end)fail('coverage');}
 const companies=await provenCompanyDatesTx(tx,dates.map(on=>({employmentId:p.employmentId,date:on})));
 if(dates.some(on=>companies.get(p.employmentId+'|'+on)?.companyId!==batch.companyId))fail('coverage');
 const collectable=await collectableCycleIds(tx,batch);if(!collectable.collectsUnnamed)fail('coverage');
 return batch;
}
async function pricedLinesTx(tx:Tx,ctx:SessionContext,r:CalculationRead,batch:typeof payrollBatch.$inferSelect,settlementId:string):Promise<PayrollOvertimePatternLine[]>{
 return priceQuantityLinesTx(tx,ctx,batch,[await preparedLinesTx(tx,ctx,r,batch,settlementId)]);
}
async function preparedLinesTx(tx:Tx,ctx:SessionContext,r:CalculationRead,batch:typeof payrollBatch.$inferSelect,settlementId:string):Promise<PreparedOvertimeLines>{
 const bound=await boundCalculationTx(tx,ctx,r),calculationId=bound.calculationId;
 type Allocation={sequence:number;date:string;dayType:'workday'|'rest_day'|'holiday';dayClass:OvertimeLineCounting['dayClass'];minutes:OvertimeExact;amountMinorUnits:string;lines:OvertimeLine[];dayMinutes:string|null};
 const allocations:Allocation[]=[];
 const currency=bound.kind==='policy'?bound.contract.currency:bound.evaluation.currency;
 if(bound.kind==='policy'){
  for(const [sequence,part]of bound.contract.parts.entries()){
   const minutes=attendancePolicyStoredPartCount(part);if(minutes===null)fail('unavailable');if(!minutes)continue;
   if(!['workday','rest_day','holiday'].includes(part.moneyDay))fail('unavailable');
   const lines=bound.contract.lines.filter(row=>row.partSequence===sequence).map(row=>row.line);
   allocations.push({sequence,date:part.calendarDate,dayType:part.moneyDay as Allocation['dayType'],dayClass:part.dayClass,
    minutes:{unit:'minutes',numerator:String(minutes),denominator:'1'},
    amountMinorUnits:lines.reduce((n,line)=>n+BigInt(line.amountMinorUnits),BigInt('0')).toString(),lines,dayMinutes:bound.dayMinutes[sequence]});
  }
 }else{
  const day=bound.fresh.input.facts.dayType;
  if(day?.state!=='known'||typeof day.value!=='string'||!['workday','rest_day','holiday'].includes(day.value))fail('unavailable');
  allocations.push({sequence:0,date:r.source.attendanceDate,dayType:day.value as Allocation['dayType'],
   dayClass:day.value==='rest_day'?'rest':day.value==='holiday'?'holiday':null,
   minutes:bound.evaluation.payableMinutes,amountMinorUnits:bound.evaluation.amountMinorUnits,lines:bound.evaluation.lines,dayMinutes:bound.dayMinutes});
 }
 if(!allocations.length)fail('unavailable');
 // The parent is indivisible. Every actual payable date must fit this run's existing cut-off
 // and dated employer scope; a parent source date cannot stand in for its next-day money.
 if(bound.kind==='policy')await targetTx(tx,ctx,{batchId:batch.id,employmentId:r.source.employmentId,date:r.source.attendanceDate,
  companyId:r.source.companyId,status:batch.status==='draft'||batch.status==='processing'?batch.status:'processed',dates:allocations.map(row=>row.date)});
 const [entity]=await tx.select().from(company).where(eq(company.id,batch.companyId)).limit(1);
 if(!entity)fail('permission');assertStatutory(entity.statutoryTier,'Payroll',entity.legalName);
 const pack=packFor(entity.country);if(!pack)fail('unavailable');if(entity.currency!==currency.code)fail('currency');
 const seed=pack.payComponents.defaults.find(row=>row.code===pack.payComponents.backfillCodes.overtime);if(!seed)fail('mapping');
 const exemptionLimits=pack.payroll.pcbExemptionCodesFor('additional');
 const allLines=allocations.flatMap(row=>row.lines),ids=[...new Set(allLines.map(line=>line.mapping.earningItemId))];
 const components=ids.length?await tx.select().from(payComponent).where(and(inArray(payComponent.id,ids),eq(payComponent.tenantId,ctx.tenantId),isNull(payComponent.archivedAt),isNull(payComponent.pendingInputKind))):[];
 const byId=new Map(components.map(row=>[row.id,row]));
 const quantities:PreparedOvertimeLines['quantities']=new Map();
 for(const allocation of allocations)for(const line of allocation.lines){const item=byId.get(line.mapping.earningItemId);
  if(!item||line.mapping.currency!==entity.currency||!overtimePayItemTreatmentMatches(item,seed,exemptionLimits))fail('mapping');
  // 948d1662 — a quantity line needs a Pay Item that prices a quantity (hours or days) for the run's company.
  // b6acf424 — a range in the other unit is converted with the recorded version's minutes in one day.
  // c6abbfa9 — or an Overtime-category Formula ID item: it receives the range's own unit, never converted. Its formula's
  // availability is decided by the Formula Builder pricing owner when the group is priced (an unavailable formula refuses).
  if(line.quantity){
   const pricing=overtimePayItemPricing({...item,rule:item.rule as PayRule|null,formulaAvailable:true});
   if(!pricing||!payComponentAppliesToCompany(item,batch.companyId))fail('mapping');
   if(!/^\d{1,78}$/.test(line.quantity.numerator)||!/^[1-9]\d{0,77}$/.test(line.quantity.denominator))fail('unavailable');
   if(pricing.kind==='formula_builder'){const posted=overtimeFormulaPostedQuantity(line.quantity);if(!posted)fail('mapping');quantities.set(settlementId+':'+line.id,{pricing:'formula_builder',...posted});}
   else{const posted=overtimePostedQuantity(line.quantity,pricing.unit,allocation.dayMinutes);if(!posted)fail('mapping');quantities.set(settlementId+':'+line.id,{pricing:'rate',...posted});}
  }
 }
 const end=periodEnd(batch.payPeriod),comps=await tx.select().from(compensation)
  .where(and(eq(compensation.employmentId,r.source.employmentId),compensationEffectiveOn(end))).limit(2);
 if(comps.length!==1||comps[0].currency!==entity.currency)fail('unavailable');
 const rules=await pack.payroll.loadRuleset(tx,{asOf:end}),cfg=(await resolveAssignedPolicy(tx,r.source.employmentId))?.config??null;
 const result:PayrollOvertimePatternLine[]=[],floors:PreparedOvertimeLines['floors']=[],counting:PreparedOvertimeLines['counting']=new Map();
 for(const allocation of allocations){
  const minimum=pack.payroll.overtimePay({monthlyWages:round2(Number(comps[0].basicSalary)+Number(comps[0].monthlyAllowance??0)),
   days:[{dayType:allocation.dayType,minutes:exactNumber(allocation.minutes)}],wageCeiling:rules.ot.wageCeiling,
   restDayExcessMultiplier:rules.ot.restDayExcessMultiplier,holidayExcessMultiplier:rules.ot.holidayExcessMultiplier});
  // Country and assigned policy floors retain their existing owners, independently for each
  // actual dated part. Above-ceiling contractual money is not replaced by a fabricated floor.
  const floor=minimum.eligible?applyOvertimeCapsDetailed({overtime:{multiplier:cfg?.overtime?.multiplier}},
   {workday:minimum.workday,restDay:minimum.restDay,holiday:minimum.holiday,workedOtHours:0}).capped:0;
  // 948d1662 — checked on the priced amount (after quantity pricing) in priceQuantityLinesTx; a money line's amount is final.
  floors.push({keys:allocation.lines.map(line=>settlementId+':'+line.id),minimumMinor:Math.round(floor*100)});
  for(const [index,line] of allocation.lines.entries())counting.set(settlementId+':'+line.id,{dayClass:allocation.dayClass,sourceDate:r.source.attendanceDate,sequence:allocation.sequence,index,dayMinutes:allocation.dayMinutes});
  for(const line of allocation.lines)result.push({sourceId:r.source.id,calculationId,sourceRevision:r.source.revision,settlementId,
   employmentId:r.source.employmentId,date:allocation.date,dayType:allocation.dayType,lineId:line.id,
   earningItemId:line.mapping.earningItemId,earningItemCode:byId.get(line.mapping.earningItemId)!.code,
   earningItemName:byId.get(line.mapping.earningItemId)!.name,
   treatment:{epf:seed.includedInEpf,socso:seed.includedInSocsoEis,pcb:seed.includedInPcb,hrdf:seed.includedInHrdfBase},
   floorEvidence:{countryMinimumApplicable:minimum.eligible,minimumMinorUnits:String(Math.round(floor*100)),periodEnd:end},
   amountMinorUnits:line.amountMinorUnits,payableMinutes:line.payableMinutes,evidence:line});
 }
 return {lines:result,floors,quantities,counting};
}

/** Retained obligations remain readable after Attendance module removal. No employee/source locks here. */
export async function readPayrollOvertimePatternCashTx(tx:Tx,ctx:SessionContext,p:{batchId:string}):Promise<PayrollOvertimePatternCash>{
 const claims=await readOvertimeCashSettlementsTx(tx,ctx,p);const minuteDeductions=new Map<string,OvertimeMinuteDeductionRecord>();const lines:PayrollOvertimePatternLine[]=[];const pending:PreparedOvertimeLines[]=[];let batchRow:typeof payrollBatch.$inferSelect|undefined;const formulaBindings=new Map<string,Awaited<ReturnType<typeof readAttendanceFormulaOvertimeBindingTx>>>();
 for(const claim of claims){
  if(claim.settlement.formulaBindingId){const bindingId=claim.settlement.formulaBindingId;let proof=formulaBindings.get(bindingId);if(!proof){const [batch]=await tx.select().from(payrollBatch).where(eq(payrollBatch.id,p.batchId));if(!batch)fail('unavailable');proof=await readAttendanceFormulaOvertimeBindingTx(tx,ctx,bindingId,batch);formulaBindings.set(bindingId,proof);}
   const day=proof.days.find(day=>day.sourceId===claim.source.id);if(!day)fail('coverage');
   for(const line of proof.lines.filter(line=>line.sourceId===day.sourceId)){const item=proof.money.components.find(item=>item.id===line.componentId),result=proof.results.find(result=>result.id===line.resultId),floor=proof.money.floors.find(floor=>floor.date===line.date);if(!item||!result||!floor)fail('mapping');
    lines.push({sourceId:day.sourceId,calculationId:day.calculationId,formulaBindingId:bindingId,sourceRevision:day.sourceRevision,settlementId:claim.settlement.id,employmentId:proof.employmentId,date:line.date,dayType:line.dayType,lineId:day.sourceId+':'+line.resultId+':'+line.date,earningItemId:item.id,earningItemCode:item.code,earningItemName:item.name,treatment:proof.money.treatment,floorEvidence:{countryMinimumApplicable:floor.countryMinimumApplicable,minimumMinorUnits:floor.minimumMinorUnits,periodEnd:floor.periodEnd},amountMinorUnits:line.amountMinorUnits,payableMinutes:{unit:'minutes',numerator:String(line.countedMinutes),denominator:'1'},evidence:{bindingKind:'attendanceFormula',formulaBindingId:bindingId,resultId:result.id,revisionId:result.revisionId,mapping:{earningItemId:item.id,currency:'MYR'},quantity:result.quantity,unit:result.unit,rate:result.rate,sourceHash:result.sourceHash,allocation:{date:line.date,physicalMinutes:line.physicalMinutes,countedMinutes:line.countedMinutes,amountMinorUnits:line.amountMinorUnits}}});
   }continue;
  }
  const calculation=claim.calculation;if(!calculation){continue;} // Legacy cash claims protect identity; legacy Payroll still supplies their amount.
  const [b]=await tx.select().from(payrollBatch).where(eq(payrollBatch.id,p.batchId)).limit(1);if(!b)fail('unavailable');
  const evidence=claim.evidence;if(!evidence)fail('stale');
  const contribution:CalculationRead=calculation.bindingKind==='attendanceGroupPolicy'
   ?await readOvertimeCalculationTx(tx,ctx,{employmentId:claim.source.employmentId,date:claim.source.attendanceDate})??fail('stale')
   :{source:claim.source,calculation,evidence,lines:claim.lines};
  if(contribution.calculation?.id!==calculation.id)fail('stale');
  await targetTx(tx,ctx,{batchId:p.batchId,employmentId:claim.source.employmentId,date:claim.source.attendanceDate,
   dates:calculationDates(contribution),companyId:claim.source.companyId,status:b.status==='draft'||b.status==='processing'?b.status:'processed'});
  pending.push(await preparedLinesTx(tx,ctx,contribution,b,claim.settlement.id));batchRow=b;
  const duration=record(record(record(evidence.evidence)?.policyExecutionProposal)?.duration),figures=readOvertimeDeductionFigures(duration?.minuteDeduction);
  if(figures)minuteDeductions.set(calculation.id,{figures,payableMinutes:typeof duration?.payableMinutes==='number'?duration.payableMinutes:null});
 }
 // e51a0471 — the monthly limit cuts the recorded lines before anything is priced, so both parts go through the one pricing below.
 let monthlyLimits:PayrollOvertimePatternCash['monthlyLimits'];
 if(pending.length){monthlyLimits=await applyOvertimeMonthlyLimitsTx(tx,ctx,batchRow!,pending);lines.push(...await priceQuantityLinesTx(tx,ctx,batchRow!,pending));}
 const byEmployment=new Map<string,PayrollOvertimePatternLine[]>();for(const line of lines){const list=byEmployment.get(line.employmentId)??[];list.push(line);byEmployment.set(line.employmentId,list);}return {lines,byEmployment,...(monthlyLimits?.size?{monthlyLimits}:{}),...(minuteDeductions.size?{minuteDeductions}:{})};
}

/** Combined order: legacy policy re-rate/filter; formula filter only; one hours cap then one money cap.
 * Exact minor-unit line allocation uses proportional floors and a residual in stable line order.
 * e51a0471 — where the Schedule Group limits this employee's overtime (`monthlyLimit`), the policy's own monthly hours cap is
 * not applied as well; its day types, multiplier and money cap stay. The split is kept in the evidence the payslip stores. */
export function composePayrollOvertime(p:{config:PayrollPolicyConfig|null;legacy:{workday:number;restDay:number;holiday:number;minutes:number|null};lines:PayrollOvertimePatternLine[];monthlyLimit?:OvertimeMonthlyLimitEvidence}){
 const ot=p.config?.overtime,maxHours=p.monthlyLimit?undefined:ot?.maxHoursPerMonth;
 const legacy=applyOvertimeCapsDetailed({overtime:{multiplier:ot?.multiplier,eligibleDayTypes:ot?.eligibleDayTypes}},{...p.legacy,workedOtHours:0}).capped;
 const eligible=p.lines.filter(l=>!ot?.eligibleDayTypes||ot.eligibleDayTypes.includes(l.dayType));
 const formulaMinor=eligible.reduce((sum,l)=>sum+BigInt(l.amountMinorUnits),BigInt('0'));if(formulaMinor>BigInt(Number.MAX_SAFE_INTEGER))fail('unavailable');
 const formula=Number(formulaMinor)/100;
 if(maxHours&&p.legacy.minutes===null&&(p.legacy.workday+p.legacy.restDay+p.legacy.holiday)>0)fail('unknownHours');
 // Canonical policy filters MONEY but compares ALL evidenced OT hours. Source representation cannot alter this basis.
 const minutes=(p.legacy.minutes??0)+p.lines.reduce((sum,l)=>sum+exactNumber(l.payableMinutes),0);
 const capped=applyOvertimeCapsDetailed({overtime:{maxHoursPerMonth:maxHours,maxAmount:ot?.maxAmount}},{workday:round2(legacy+formula),restDay:0,holiday:0,workedOtHours:minutes/60});
 const preMinor=BigInt(Math.round(capped.preCap*100)),totalMinor=BigInt(Math.round(capped.capped*100));
 const ordered=[{id:'legacy',amount:BigInt(Math.round(legacy*100))},...eligible.map(l=>({id:l.settlementId+':'+l.lineId,amount:BigInt(l.amountMinorUnits)}))];
 const values=ordered.map(l=>preMinor?l.amount*totalMinor/preMinor:BigInt('0'));
 let remaining=totalMinor-values.reduce((sum,value)=>sum+value,BigInt('0'));
 // Stable reverse order preserves the existing residual convention, but only ORIGINAL positive
 // capacity may receive it. Zero-price mappings never become paid merely by being last.
 for(let i=ordered.length-1;i>=0&&remaining>BigInt('0');i--){const capacity=ordered[i].amount-values[i],take=capacity<remaining?capacity:remaining;values[i]+=take;remaining-=take;}
 if(remaining!==BigInt('0')||values.some((value,i)=>value<BigInt('0')||value>ordered[i].amount))fail('unavailable');
 const allocations=ordered.map((l,i)=>({id:l.id,amountMinorUnits:values[i].toString()}));
 return {capped:capped.capped,excess:capped.excess,preCap:capped.preCap,allocations,minutes,evidence:{order:'legacy-policy-then-formula-filter-then-hours-then-amount',allocation:'proportional-minor-floor-stable-capacity-residual',hourBasis:'all-evidenced-ot-minutes-before-day-type-money-filter',sourceLines:p.lines,allocations,...(p.monthlyLimit?{monthlyLimit:p.monthlyLimit}:{})}};
}

/** 08baa4ba — does a Replacement Credit stand on this day? Its days take the place of the day's overtime pay, with or without a reservation
 * (days entered by HR reserve none). The database refuses the cash too (0551); this refuses it in words. */
async function dayHasCreditTx(tx:Tx,p:{employmentId:string;date:string}):Promise<boolean>{
 const [credit]=await tx.select({id:toilAccrual.id}).from(toilAccrual).where(and(eq(toilAccrual.employmentId,p.employmentId),eq(toilAccrual.workedDate,p.date),ne(toilAccrual.status,'reversed'))).limit(1);
 return credit!==undefined;
}
export async function overtimePatternTransferOptions(ctx:SessionContext,p:{employmentId:string;date:string}){
 assertModuleGate(ctx,'attendance');uuid(p.employmentId);date(p.date);
 return withPayrollTenant(ctx,async tx=>{
  const read=await readOvertimeCalculationTx(tx,ctx,p);if(!read)fail('unavailable');const claim=await readOvertimeSettlementForDayTx(tx,ctx,p);const c=read.calculation;
  const [entity]=await tx.select({currency:company.currency}).from(company).where(eq(company.id,read.source.companyId)).limit(1);if(!entity)fail('permission');
  const runs:{id:string;payPeriod:string;runType:string;batchDate:string;cycleName:string|null;status:'draft';transferable:boolean;refusal:OvertimePayrollErrorCode|null}[]=[];
  const result=c?parseRecordedOvertimeEvaluation(record(read.evidence?.evidence)?.evaluation):null;
  const policyFinancial=record(record(read.evidence?.evidence)?.policyFinancialContract);
  const review=(transferable:boolean)=>({companyId:read.source.companyId,currency:entity.currency,...p,calculation:c?{id:c.id,sourceRevision:read.source.revision,status:c.outcome,approvalStatus:c.approvalStatus,transferable,amountMinorUnits:c.bindingKind==='attendanceGroupPolicy'
   ?policyFinancial?.state==='prepared'?String(policyFinancial.amountMinorUnits):null
   :result&&result.status!=='refused'?result.amountMinorUnits:null,minorScale:c.minorScale}:null,runs,settlement:claim?.settlement?{id:claim.settlement.id,mode:claim.settlement.mode,batchId:claim.settlement.payrollBatchId}:null});
  // A recorded refusal has no payment-date authority. Keep its validated history readable
  // so the administrator can explicitly recalculate, without offering any Payroll target.
  if(!c||c.outcome!=='ready'||!c.transferable)return review(false);
  const batches=await tx.select({batch:payrollBatch,cycleName:payrollCycle.name}).from(payrollBatch).leftJoin(payrollCycle,eq(payrollCycle.id,payrollBatch.payrollCycleId)).where(and(eq(payrollBatch.companyId,read.source.companyId),eq(payrollBatch.status,'draft'),eq(payrollBatch.runType,'regular'))).orderBy(asc(payrollBatch.payPeriod),asc(payrollBatch.id)).limit(1001);if(batches.length>1000)fail('unavailable');
  for(const r of batches){try{await targetTx(tx,ctx,{batchId:r.batch.id,...p,dates:calculationDates(read),companyId:read.source.companyId,status:'draft'});runs.push({id:r.batch.id,payPeriod:r.batch.payPeriod,runType:r.batch.runType,batchDate:r.batch.batchDate,cycleName:r.cycleName,status:'draft',transferable:false,refusal:'unavailable'});}catch(error){if(!(error instanceof OvertimePayrollError)||error.code!=='coverage')throw error;}}
  let transferable=false;
  const credited=runs.length>0&&!claim?.settlement&&await dayHasCreditTx(tx,p);
  for(const run of runs){
   if(credited){run.refusal='conflict';continue;}
   if(claim?.settlement&&(claim.settlement.mode==='toil'||claim.settlement.payrollBatchId!==run.id)){run.refusal='conflict';continue;}
   try{
    const candidate=batches.find(r=>r.batch.id===run.id)!.batch;
    await pricedLinesTx(tx,ctx,read,candidate,claim?.settlement?.id??'preview');
    run.transferable=true;run.refusal=null;transferable=true;
   }catch(error){if(!(error instanceof OvertimePayrollError))throw error;run.refusal=error.code;}
  }
  return review(transferable);
 });
}
export async function transferOvertimePatternToPayroll(ctx:SessionContext,p:{employmentId:string;date:string;expectedCalculationId:string;expectedSourceRevision:number;batchId:string;reason:string}){
 assertModuleGate(ctx,'attendance');uuid(p.employmentId);uuid(p.expectedCalculationId);uuid(p.batchId);date(p.date);const reason=p.reason?.trim();if(!reason||reason.length>1000||!Number.isSafeInteger(p.expectedSourceRevision)||p.expectedSourceRevision<1)fail('invalid');
 return withPayrollTenant(ctx,async tx=>{
  // c6abbfa9 — the Pay Item catalogue reader lock first (shared Access, then the shared catalogue key), as payroll
  // generation and close take Access before the batch: pricing a Formula ID item evaluates its saved formula, which reads
  // under the shared Access lock, and must not first ask for it while holding the batch row.
  await lockPayComponentCatalogReadTx(tx,ctx);
  // This owner helper takes employee advisory then existing source; only then may the batch lock be taken.
  const available=await assertOvertimeSettlementAvailableTx(tx,ctx,{employmentId:p.employmentId,date:p.date,mode:'cash'});
  if(available.source.revision!==p.expectedSourceRevision||available.source.currentCalculationId!==p.expectedCalculationId)fail('stale');
  if(!available.existing&&await dayHasCreditTx(tx,p))fail('conflict');
  const read=await readOvertimeCalculationTx(tx,ctx,p);if(!read)fail('unavailable');
  // Employee/source precede the policy epoch; the fresh binding must finish before batch.
  await boundCalculationTx(tx,ctx,read);
  await lockPayrollOvertimeBatchContextTx(tx,ctx,p.batchId);
  const [locked]=await tx.select().from(payrollBatch).where(eq(payrollBatch.id,p.batchId)).limit(1).for('update');if(!locked)fail('coverage');
  const batch=await targetTx(tx,ctx,{...p,dates:calculationDates(read),companyId:available.source.companyId,status:'draft'});
  // 6c833a14 — no transfer of a day a Payroll Exclusion takes out of the run's company pay.
  if((await payrollExcludedDaysTx(tx,{companyId:batch.companyId,days:calculationDates(read).map(date=>({employmentId:p.employmentId,date}))})).size)fail('coverage');
  // 11feba6f — nor a day outside the employee's payroll tenure (after the pay end, before the hire date).
  await assertOvertimeCashInsideTenureTx(tx,{lines:calculationDates(read).map(date=>({employmentId:p.employmentId,date}))});
  await pricedLinesTx(tx,ctx,read,batch,available.existing?.id??'pending');
  if(available.existing&&(available.existing.payrollBatchId!==p.batchId||available.existing.calculationId!==p.expectedCalculationId))fail('conflict');
  const settlement=await reserveOvertimeSettlementTx(tx,ctx,{employmentId:p.employmentId,date:p.date,mode:'cash',calculationId:p.expectedCalculationId,payrollBatchId:p.batchId});
  // Remove the old aggregate for this covered day in the SAME transaction; independent keyed OT and bonus survive.
  await prefillOvertimeFromAttendanceTx(tx,ctx,{batchId:p.batchId,preserveManual:true,employmentId:p.employmentId});
  if(!available.existing)await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'payroll-batch',aggregateId:p.batchId,eventType:'payroll-batch.overtime-pattern-transferred',actor:actorOf(ctx),payload:{sourceId:read.source.id,calculationId:p.expectedCalculationId,settlementId:settlement.id,reason}});
  return {sourceId:read.source.id,calculationId:p.expectedCalculationId,settlementId:settlement.id,batchId:p.batchId,status:available.existing?'unchanged' as const:'transferred' as const};
 });
}

/** The country pack and existing Payroll policy own monetary floors for any proved OT source.
 * Attendance formulas supply neither a statutory rate nor a statutory eligibility decision. */
type FrozenFormulaLine = {
 resultId:string; revisionId:string; sourceId:string; date:string; dayType:PayrollOvertimePatternLine['dayType'];
 componentId:string; amountMinorUnits:string; physicalMinutes:number; countedMinutes:number;
};
type FrozenFormulaDay = {
 sourceId:string; sourceDate:string; sourceRevision:number; calculationId:string; coverage:string;
};
type FrozenFormulaResult = Pick<typeof import('../db/schema').attendanceFormulaResult.$inferSelect,
 'id'|'formulaId'|'revisionId'|'sourceHash'|'payComponentId'|'quantity'|'unit'|'rate'|'amount'>;
type FrozenFormulaProof = {
 version:string; companyId:string; employmentId:string; from:string; to:string; batchId:string; payPeriod:string;
 days:FrozenFormulaDay[]; results:FrozenFormulaResult[]; lines:FrozenFormulaLine[];
 money:{
  treatment:PayrollOvertimePatternLine['treatment'];
  components:{id:string;code:string;name:string}[];
  floors:(PayrollOvertimePatternLine['floorEvidence'] & {date:string})[];
 };
};

/** Posted cash uses the immutable allocation, treatment and rate captured when Payroll accepted it. */
async function readAttendanceFormulaOvertimeBindingTx(
 tx:Tx,ctx:SessionContext,id:string,batch:typeof payrollBatch.$inferSelect,
):Promise<FrozenFormulaProof>{
 const [binding]=await tx.execute<{companyId:string;employmentId:string;from:string;to:string;payload:FrozenFormulaProof}>(sql`
  select company_id as "companyId",employment_id as "employmentId",period_from::text as "from",
   period_to::text as "to",payload
  from attendance_formula_ot_binding
  where id=${id}::uuid and tenant_id=app.current_tenant_id() and batch_id=${batch.id}::uuid
 `);
 if(!binding)fail('unavailable');
 const proof=binding.payload;
 if(proof.version!=='attendance-formula-overtime-1'||proof.companyId!==batch.companyId||
  proof.companyId!==binding.companyId||proof.employmentId!==binding.employmentId||
  proof.from!==binding.from||proof.to!==binding.to||proof.batchId!==batch.id||proof.payPeriod!==batch.payPeriod||
  !Array.isArray(proof.results)||!Array.isArray(proof.days)||!Array.isArray(proof.lines)||
  !Array.isArray(proof.money?.components)||!Array.isArray(proof.money?.floors)||!proof.money.treatment)fail('stale');

 const ids=await tx.execute<{id:string}>(sql`
  select result_id as id from attendance_formula_ot_binding_result
  where binding_id=${id}::uuid and tenant_id=app.current_tenant_id() order by result_id
 `);
 if(!ids.length||ids.length>128||ids.length!==proof.results.length)fail('coverage');
 const {readAttendanceFormulaResultTx,attendanceFormulaResultStateTx}=await import('../packs/attendance/service');
 const totals=new Map<string,bigint>();
 for(const {id:resultId} of ids){
  const result=await readAttendanceFormulaResultTx(tx,ctx,resultId);
  const state=await attendanceFormulaResultStateTx(tx,resultId);
  const frozen=proof.results.find(row=>row.id===resultId);
  const {id,formulaId,revisionId,sourceHash,payComponentId,quantity,unit,rate,amount}=result;
  if(state?.kind!=='posted'||state.batchId!==batch.id||result.companyId!==binding.companyId||
   result.employmentId!==binding.employmentId||result.periodFrom!==binding.from||result.periodTo!==binding.to||
   !frozen||stableJSON(frozen)!==stableJSON({id,formulaId,revisionId,sourceHash,payComponentId,quantity,unit,rate,amount}))fail('stale');
  totals.set(resultId,BigInt(0));
 }

 const days=await tx.execute<{sourceId:string;payload:FrozenFormulaDay;matchesCoverage:boolean}>(sql`
  select d.source_id as "sourceId",d.payload,
   (d.coverage=(d.payload->>'coverage')::int8multirange
    and d.coverage=c.reservation_coverage
    and c.calculation_id is not distinct from (d.payload->>'calculationId')::uuid
    and c.coverage_calculation_id is not distinct from c.calculation_id
    and c.coverage_kind='formulaPhysical'
    and c.coverage_employment_id=d.employment_id
    and o.attendance_date::text=d.payload->>'sourceDate') as "matchesCoverage"
  from attendance_formula_ot_binding_day d
  join overtime_source_settlement c on c.source_id=d.source_id and c.tenant_id=d.tenant_id
   and c.company_id=d.company_id and c.formula_binding_id=d.binding_id and c.payroll_batch_id=${batch.id}::uuid
   and c.mode='cash' and c.released_at is null
  join attendance_overtime_source o on o.id=d.source_id and o.tenant_id=d.tenant_id
  where d.binding_id=${id}::uuid and d.tenant_id=app.current_tenant_id()
 `);
 const [{count}]=await tx.execute<{count:number}>(sql`
  select count(*)::int as count from overtime_source_settlement
  where formula_binding_id=${id}::uuid and tenant_id=app.current_tenant_id()
   and payroll_batch_id=${batch.id}::uuid and released_at is null
 `);
 if(!days.length||days.length!==proof.days.length||days.length!==count)fail('coverage');
 for(const day of days){
  const frozen=proof.days.find(row=>row.sourceId===day.sourceId);
  if(!frozen||!day.matchesCoverage||stableJSON(day.payload)!==stableJSON(frozen))fail('stale');
 }

 const sourceIds=new Set(days.map(day=>day.sourceId));
 const results=new Map(proof.results.map(row=>[row.id,row]));
 for(const line of proof.lines){
  const result=results.get(line.resultId);
  if(!result||result.revisionId!==line.revisionId||result.payComponentId!==line.componentId||
   !sourceIds.has(line.sourceId)||!/^[0-9]+$/.test(line.amountMinorUnits)||
   !Number.isSafeInteger(line.countedMinutes)||line.countedMinutes<0||
   !Number.isSafeInteger(line.physicalMinutes)||line.physicalMinutes<0)fail('stale');
  totals.set(result.id,(totals.get(result.id)??BigInt(0))+BigInt(line.amountMinorUnits));
 }
 if(proof.results.some(row=>totals.get(row.id)!==allowanceCents(row.amount)))fail('stale');
 return proof;
}
