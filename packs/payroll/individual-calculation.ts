/** Explicit entry pricing. Legacy ledger rows keep their original payroll interpretation. */
import {and,asc,eq,inArray,isNotNull,isNull,not,or,sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../../db/client';
import {actorOf,appendEvent} from '../../db/events';
import {payComponent,payrollIndividualTxn,employment,person} from '../../db/schema';
import {deriveIndividualTxnAmountTx,payCatalogNodesTx,preloadOrpTotalsTx,employeeDailyRateFactsTx,employeeDailyRateKey,isProfileDailyRateCandidate,profileDailyRateDate,TxnQuantityRequiredError,type EmployeeDailyRateFact,type IndividualTxnEntryStyle} from '../../core/pay-components';
import {isEmployeeDailyRateRule,orpPricingStages,payRuleDerivesAmount,payRuleInputUnit,payRuleMayNeedOrpTotal,type PayRuleCatalogNode} from '../../core/pay-rule';
import type {OrpTotalsReader} from '../../core/payroll-orp-totals';
import {isDatabaseError} from '../../lib/db-error';
import {PayFormulaError,PayFormulaAfterLeavingDateError} from '../../lib/pay-formula-model';
import {isTransactionEffectiveDate} from '../../lib/transaction-effective-date';
import {exactPayItemToNearestCent,payItemAmountBeforeSingleRounding} from '../../lib/pay-item-rounding';
import {lockPayComponentCatalogReadTx} from '../../core/pay-component-catalog-lock';
import {assertPayComponentCompaniesTx} from '../../core/pay-component-company';
import type {PayRule} from '../../core/pay-rule';
import {loadSavedFormulaProgramTx} from '../../core/pay-formula';
import {simulatePayFormulaTx} from '../../core/pay-formula-runtime';
import {isPayFormulaQuantityUnit,payFormulaKeyedInput} from '../../lib/pay-formula-input';
import {attendanceDeductionLineSql} from '../../core/attendance-deduction-line';

export type IndividualCalculationMethod='amount'|'formula';
export type IndividualCalculationInput={componentId:string|null;employmentId:string;companyId:string;payPeriod:string;txnDate:string;quantity:number|null;unit:string|null;amount:number;cycleId?:string|null;batchId?:string|null;method:IndividualCalculationMethod;
 /** db45b286 — ledger rows an ORP total must not count: the row being edited, or rows the same submission wrote. */
 exceptTxnIds?:readonly string[]};

export async function priceIndividualTxnInputTx(tx:Tx,ctx:SessionContext,p:IndividualCalculationInput){
 if(!['amount','formula'].includes(p.method))throw new PayFormulaError('Choose a supported transaction input method.');
 if(!p.componentId)throw new PayFormulaError('Choose a Pay Item with an assigned Formula ID.');
 await lockPayComponentCatalogReadTx(tx,ctx);
 const [item]=await tx.execute<{code:string;rule:PayRule|null}>(sql`select code,rule from pay_component where id=${p.componentId}::uuid and tenant_id=${ctx.tenantId}::uuid and archived_at is null`);
 if(!item)throw new PayFormulaError('The selected Pay Item is unavailable.');
 // aac17dd0 — a typed Amount is accepted on both formula kinds: a Pay Formula Builder item (Formula ID) and an inline
 // "Calculated by Formula" item. Method 'formula' stays Formula Builder only; every other rule kind refuses both.
 if(p.method==='amount'&&item.rule?.kind!=='formula'&&item.rule?.kind!=='formula_builder')throw new PayFormulaError('Amount entry is available only on Pay Items that calculate their amount by formula. Reopen the transaction.');
 if(p.method==='formula'&&item.rule?.kind!=='formula_builder')throw new PayFormulaError('The Pay Item no longer has an assigned Formula ID. Reopen the transaction.');
 const [allowed]=await tx.execute<{ok:boolean}>(sql`select app.can_admin_payroll_for(${p.companyId}::uuid) and exists(select 1 from employment where id=${p.employmentId}::uuid and company_id=${p.companyId}::uuid and tenant_id=${ctx.tenantId}::uuid) as ok`);
 if(!allowed?.ok)throw new PayFormulaError('Transaction calculation is unavailable.');
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(p.payPeriod)||!isTransactionEffectiveDate(p.txnDate))throw new PayFormulaError('Choose a valid payroll month and effective date.');
 await assertPayComponentCompaniesTx(tx,ctx,[{componentId:p.componentId,employmentId:p.employmentId,effectiveDate:p.txnDate}]);
 if(p.method==='amount'){
  if(p.unit!=='amount'||p.quantity!=null)throw new PayFormulaError('Amount input must not include a quantity.');
  if(!Number.isFinite(p.amount)||p.amount<=0)throw new PayFormulaError('Enter a positive transaction amount.');
  return {amount:p.amount,calculationMethod:'amount' as const};
 }
 if(!isPayFormulaQuantityUnit(p.unit)||!Number.isFinite(p.quantity)||!(p.quantity!>0))throw new PayFormulaError('Enter a positive quantity, hours, days, units or minutes.');
 if(Number(p.quantity!.toFixed(2))!==p.quantity)throw new PayFormulaError('Enter a quantity with at most two decimal places.');
 const cycleId=await calculationCycleTx(tx,ctx,{companyId:p.companyId,payPeriod:p.payPeriod,cycleId:p.cycleId??null,batchId:p.batchId??null});
 if(item.rule?.kind!=='formula_builder')throw new PayFormulaError('The Pay Item no longer has an assigned Formula ID. Reopen the transaction.');
 // The selected payroll month owns payroll sources; retain an out-of-month work date on the ledger.
 const end=payPeriodEnd(p.payPeriod);
 // ad6ed930 — the work date also goes as itself: it bounds the price at the employee's last day, and a former
 // employee's late claim is priced in the month the work was done (see simulatePayFormulaTx).
 const {result,formula}=await savedFormulaEvaluationTx(tx,ctx,{code:item.code,formulaId:item.rule.formulaId,companyId:p.companyId,employmentId:p.employmentId,payPeriod:p.payPeriod,asOf:p.txnDate.startsWith(p.payPeriod+'-')?p.txnDate:end,workDate:p.txnDate,cycleId,batchId:p.batchId??null,input:payFormulaKeyedInput({amount:p.amount,quantity:p.quantity,unit:p.unit,calculationMethod:'formula'}).value!,exceptTxnIds:p.exceptTxnIds});
 if(!result.passed||result.amount==null)throw new PayFormulaError(result.error??'The saved formula could not calculate this transaction.');
 const amount=Number(result.amount);if(!Number.isFinite(amount)||amount<=0)throw new PayFormulaError('The formula must produce a positive transaction amount.');
 // 80728604 — what a transaction with this calculation was saved as before the Rounding was applied once. It recognises one that is already entered; it is never saved or paid.
 const amountBefore=Number(payItemAmountBeforeSingleRounding(result.nearestCent,result.rounding));
 return {amount,amountBefore,calculationMethod:'formula' as const,formulaId:formula.id,formulaRevisionId:formula.revisionId};
}
const payPeriodEnd=(payPeriod:string)=>new Date(Date.UTC(Number(payPeriod.slice(0,4)),Number(payPeriod.slice(5)),0)).toISOString().slice(0,10);
/** The payroll cycle a Formula Builder price is evaluated in: the run's own cycle, else the one configured cycle of the
 * run's type (or, with no run, the one regular cycle). Shared by entry pricing and overtime posting. */
async function calculationCycleTx(tx:Tx,ctx:SessionContext,p:{companyId:string;payPeriod:string;cycleId:string|null;batchId:string|null}):Promise<string>{
 let cycleId=p.cycleId;
 if(p.batchId){
  const [batch]=await tx.execute<{cycleId:string|null;runType:string}>(sql`select payroll_cycle_id as "cycleId",run_type as "runType" from payroll_batch where id=${p.batchId}::uuid and company_id=${p.companyId}::uuid and tenant_id=${ctx.tenantId}::uuid and pay_period=${p.payPeriod}`);
  if(!batch)throw new PayFormulaError('The selected payroll run is unavailable.');
  if(batch.cycleId&&cycleId&&batch.cycleId!==cycleId)throw new PayFormulaError('The transaction cycle does not match its payroll run.');
  cycleId=batch.cycleId??cycleId;
  if(!cycleId){const cycles=await tx.execute<{id:string}>(sql`select id from payroll_cycle where company_id=${p.companyId}::uuid and tenant_id=${ctx.tenantId}::uuid and archived_at is null and run_type=${batch.runType}`);if(cycles.length!==1)throw new PayFormulaError('Choose the exact configured payroll cycle before calculating.');cycleId=cycles[0].id;}
 }
 if(!cycleId){const cycles=await tx.execute<{id:string}>(sql`select id from payroll_cycle where company_id=${p.companyId}::uuid and tenant_id=${ctx.tenantId}::uuid and archived_at is null and run_type='regular'`);if(cycles.length!==1)throw new PayFormulaError('Choose the configured payroll cycle before calculating.');cycleId=cycles[0].id;}
 return cycleId;
}
/** The one Formula Builder evaluation of a Pay Item's saved formula with `{#Input}` = `input`, shared by entry pricing and
 * overtime posting. Loading refuses an unavailable formula with PayFormulaError; each caller judges the result. */
async function savedFormulaEvaluationTx(tx:Tx,ctx:SessionContext,p:{code:string;formulaId:string;companyId:string;employmentId:string;payPeriod:string;asOf:string;workDate:string;cycleId:string;batchId:string|null;input:string;formula?:Awaited<ReturnType<typeof loadSavedFormulaProgramTx>>;withoutAttendanceLines?:boolean;exceptTxnIds?:readonly string[]}){
 const formula=p.formula??await loadSavedFormulaProgramTx(tx,ctx,p.formulaId,p.companyId);
 const result=await simulatePayFormulaTx(tx,ctx,formula,{companyId:p.companyId,employmentId:p.employmentId,period:p.payPeriod,asOf:p.asOf,cycleId:p.cycleId,currentCode:p.code,input:p.input,...(p.batchId?{batchId:p.batchId}:{})},{workDate:p.workDate,withoutAttendanceLines:p.withoutAttendanceLines,exceptTxnIds:p.exceptTxnIds});
 return {result,formula};
}

/**
 * c6abbfa9 — Overtime Pattern posting to a Pay Formula Builder (Formula ID) Pay Item. One employment's overtime for one
 * Pay Item in one Convert Unit (minutes, hours or days) is priced ONCE, here, with `{#Input}` = the exact group quantity
 * in that unit (never converted; a formula that needs hours from minutes divides by 60 itself) and the run's company,
 * pay month and cycle, exactly as a keyed Formula Builder entry is priced. `workDate` is the group's latest overtime
 * date, which bounds a leaver's price at the last day (simulatePayFormulaTx). Returns the payable amount text (two
 * decimals at most, the Pay Item's Rounding applied once) and, for an item on Exact, the same calculation to the nearest sen
 * (exactPayItemToNearestCent). Refuses with PayFormulaError: a Pay Item that is no longer a Formula ID item, an unavailable formula,
 * a formula that cannot calculate (a zero divisor included) or a negative or non-finite result. Authorization is the
 * formula runtime's own payroll subject check; the caller's transaction owns catalogue and run locking.
 */
export async function priceOvertimeFormulaQuantityTx(tx:Tx,ctx:SessionContext,p:{componentId:string;employmentId:string;batch:{id:string;companyId:string;payPeriod:string};quantity:string;unit:'minutes'|'hours'|'days';workDate:string}):Promise<{amount:string;exactToNearestCent:string|null;formulaId:string;formulaRevisionId:string}>{
 const [item]=await tx.execute<{code:string;rule:PayRule|null}>(sql`select code,rule from pay_component where id=${p.componentId}::uuid and tenant_id=${ctx.tenantId}::uuid and archived_at is null`);
 if(!item||item.rule?.kind!=='formula_builder')throw new PayFormulaError('The Pay Item no longer has an assigned Formula ID.');
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(p.batch.payPeriod)||!isTransactionEffectiveDate(p.workDate))throw new PayFormulaError('Choose a valid payroll month and effective date.');
 if(!isPayFormulaQuantityUnit(p.unit)||!/^\d{1,9}(?:\.\d{1,12})?$/.test(p.quantity)||!(Number(p.quantity)>0))throw new PayFormulaError('Enter a positive quantity, hours, days, units or minutes.');
 const cycleId=await calculationCycleTx(tx,ctx,{companyId:p.batch.companyId,payPeriod:p.batch.payPeriod,cycleId:null,batchId:p.batch.id});
 const {result,formula}=await savedFormulaEvaluationTx(tx,ctx,{code:item.code,formulaId:item.rule.formulaId,companyId:p.batch.companyId,employmentId:p.employmentId,payPeriod:p.batch.payPeriod,asOf:payPeriodEnd(p.batch.payPeriod),workDate:p.workDate,cycleId,batchId:p.batch.id,input:p.quantity});
 if(!result.passed||result.amount==null)throw new PayFormulaError(result.error??'The formula could not calculate this overtime.');
 const amount=String(result.amount),value=Number(amount);if(!Number.isFinite(value)||value<0)throw new PayFormulaError('The formula must produce a payable amount of zero or more.');
 return {amount,exactToNearestCent:exactPayItemToNearestCent(result.nearestCent,result.rounding),formulaId:formula.id,formulaRevisionId:formula.revisionId};
}
/** One attendance deduction line to price: the total of an employee's minutes or days for one Pay Item. */
export type AttendanceDeductionLineInput={componentId:string;employmentId:string;quantity:number;unit:'minutes'|'days';
 /** The last date counted. */
 workDate:string;
 /** The last day of the pay month on which the run's company employed them. */
 asOf:string};
/** `amount` has two decimals and may be '0.00'. `failed` gives the pricing owner's reason, for the log and not for the screen. */
export type AttendanceDeductionPrice={amount:string;calculationMethod:'formula'|null;pricingSource:'saved_formula'|'pay_item_rule';pricingRef:string}|{failed:string}|{negative:true};
/**
 * 9f9e4adb — price the attendance deduction lines of a run, each ONCE on its total, through the two owners that price a keyed
 * transaction: a Formula ID item takes the minutes or days as `{#Input}`, exactly as priceOvertimeFormulaQuantityTx does; any
 * other item takes the days through deriveIndividualTxnAmountTx. The pay items, the cycle and each saved formula are read once
 * for all lines. A formula that names another pay item reads the lines HR entered and no line from attendance, so a second
 * processing asks exactly what the first one asked. An item that cannot price a line answers `failed` or `negative`; the caller
 * stops the run and names it.
 */
export async function priceAttendanceDeductionLinesTx(tx:Tx,ctx:SessionContext,p:{batch:{id:string;companyId:string;payPeriod:string};lines:readonly AttendanceDeductionLineInput[]}):Promise<AttendanceDeductionPrice[]>{
 if(!p.lines.length)return [];
 const items=new Map((await tx.select({id:payComponent.id,code:payComponent.code,rule:payComponent.rule,hash:ruleHashSql}).from(payComponent)
  .where(and(eq(payComponent.tenantId,ctx.tenantId),inArray(payComponent.id,[...new Set(p.lines.map(line=>line.componentId))]),isNull(payComponent.archivedAt)))).map(item=>[item.id,item]));
 const formulas=new Map<string,Awaited<ReturnType<typeof loadSavedFormulaProgramTx>>>(),out:AttendanceDeductionPrice[]=[];let cycleId:string|undefined;
 // db45b286 — the ORP totals of all these employees in one read, without any line written from attendance.
 const orpTotals=await preloadOrpTotalsTx(tx,ctx,{companyId:p.batch.companyId,payPeriod:p.batch.payPeriod,batchId:p.batch.id,attachedOnly:true,withoutAttendanceLines:true,
  rows:p.lines.filter(line=>payRuleMayNeedOrpTotal(items.get(line.componentId)?.rule as PayRule|null|undefined)).map(line=>({componentId:line.componentId,employmentId:line.employmentId,date:line.workDate}))});
 const priced=(value:number,rest:{calculationMethod:'formula'|null;pricingSource:'saved_formula'|'pay_item_rule';pricingRef:string}):AttendanceDeductionPrice=>
  !Number.isFinite(value)?{failed:'The pay item did not produce an amount.'}:value<0?{negative:true}:{amount:ledgerMoney(value),...rest};
 for(const line of p.lines){
  const item=items.get(line.componentId),rule=item?.rule as PayRule|null|undefined;
  if(!item||!rule||!(line.quantity>0)){out.push({failed:'The pay item is unavailable.'});continue;}
  try{
   if(rule.kind==='formula_builder'){
    cycleId??=await calculationCycleTx(tx,ctx,{companyId:p.batch.companyId,payPeriod:p.batch.payPeriod,cycleId:null,batchId:p.batch.id});
    const {result,formula}=await savedFormulaEvaluationTx(tx,ctx,{code:item.code,formulaId:rule.formulaId,companyId:p.batch.companyId,employmentId:line.employmentId,payPeriod:p.batch.payPeriod,
     asOf:line.asOf,workDate:line.workDate,cycleId,batchId:p.batch.id,input:String(line.quantity),formula:formulas.get(rule.formulaId),withoutAttendanceLines:true});
    formulas.set(rule.formulaId,formula);
    out.push(!result.passed||result.amount==null?{failed:result.error??'The formula could not calculate.'}
     :priced(Number(result.amount),{calculationMethod:'formula',pricingSource:'saved_formula',pricingRef:formula.revisionId}));
   }else{
    const price=await deriveIndividualTxnAmountTx(tx,ctx,{componentId:line.componentId,employmentId:line.employmentId,companyId:p.batch.companyId,payPeriod:p.batch.payPeriod,quantity:line.quantity,unit:line.unit,effectiveDate:line.workDate,employedInPeriod:true,batchId:p.batch.id,orpTotals});
    out.push(!price.derived?{failed:'The pay item does not calculate its amount.'}:price.zeroDivisor?{failed:'The formula divides by zero.'}
     :priced(price.amount,{calculationMethod:null,pricingSource:'pay_item_rule',pricingRef:'rule:'+item.hash}));
   }
  }catch(e){
   if(!(e instanceof Error)||isDatabaseError(e))throw e;
   out.push({failed:e.message});
  }
 }
 return out;
}
export function previewIndividualTxnInput(ctx:SessionContext,p:IndividualCalculationInput){return withTenant(ctx,tx=>priceIndividualTxnInputTx(tx,ctx,p));}

// ── 792053e5 — re-pricing a one-off transaction from its saved quantity with the latest saved formula ─────────────
//
// ROOT CAUSE. A one-off row on a Pay Item that works out its own amount is priced ONCE, when it is keyed or imported,
// and the payroll kernel then pays that STORED amount (core/payroll.ts: rule null for anything but a Pay Formula
// Builder row without an input method). Correcting the formula marked the processed run as needing recalculation, but
// reprocessing paid the same stored figure again. The fix: every row whose amount a Pay Item formula produced carries
// a pricing marker (draft migration 9730), and processing or reprocessing an OPEN run re-prices exactly those rows,
// through the same two pricing owners that priced them at entry, before the run reads its ledger. Hand-typed amounts
// and rows of unknown origin carry no marker and are never touched. A closed run is never generated, so its rows,
// payslips and history stay exactly as they were.

const NO_MARKER={pricingSource:null,pricingRef:null,pricedAt:null} as const;
export type IndividualTxnPricingMarker={pricingSource:'pay_item_rule'|'saved_formula'|null;pricingRef:string|null;pricedAt:Date|null};
const ledgerMoney=(v:number)=>Number(v).toFixed(2);
const ruleHashSql=sql<string|null>`encode(sha256(convert_to(${payComponent.rule}::text,'UTF8')),'hex')`;

/**
 * 7fbcc1e0 (plan revision 2) — the marker of a row a daily-paid employee's PROFILE daily rate priced (a pay item with
 * no calculation of its own, keyed in Days). It rides the existing `pay_item_rule` source, whose 5125 check already
 * accepts it (method NULL, a non-null reference, a pricing time), so no migration: `pricing_ref` names the entry style
 * instead of a rule hash, because the one thing re-pricing must know that the ledger does not store is which date the
 * rate is read on (Lump Sum ⇒ the pay month's last day, Day by day ⇒ the line's own date; IndividualTxnEntryStyle).
 * Payroll and `{#Input}` read the source only (lib/pay-formula-input.ts: the amount is a price, the quantity the input),
 * exactly as for every other `pay_item_rule` row.
 */
export const PROFILE_DAILY_RATE_REF={lump:'profile_daily_rate:lump',daily:'profile_daily_rate:daily'} as const satisfies Record<IndividualTxnEntryStyle,string>;
/** The entry style a profile-daily-rate marker records, or null for any other reference. */
export function profileDailyRateEntryOf(pricingRef:string|null|undefined):IndividualTxnEntryStyle|null{
 return pricingRef===PROFILE_DAILY_RATE_REF.lump?'lump':pricingRef===PROFILE_DAILY_RATE_REF.daily?'daily':null;
}

/** The marker a ledger writer stores beside the amount it is about to write. Saved-formula rows carry the formula
 * revision that priced them. A legacy row (no input method) is marked only when its Pay Item rule derives the amount
 * from these exact inputs and produces exactly this amount, so a typed figure is never mistaken for a calculated one.
 * Read-only; `rules` caches each Pay Item's rule for one submission. 7fbcc1e0 — `dailyRates` carries the employee daily
 * rates a bulk writer preloaded (preloadEmployeeDailyRatesTx), so an employee-daily-rate item is not re-read per line. */
export async function individualTxnPricingMarkerTx(tx:Tx,ctx:SessionContext,p:{componentId:string|null;employmentId:string;companyId:string;payPeriod:string;txnDate:string;quantity:number|null;unit:string|null;amount:number;calculationMethod:IndividualCalculationMethod|null;formulaRevisionId?:string|null;
 /** 7fbcc1e0 (plan revision 2) — how the row was keyed; given, a row the profile daily rate priced is marked. */
 entry?:IndividualTxnEntryStyle;
 /** db45b286 — the run or cycle, the totals and the left-out rows the amount was priced with, so it is recognised. */
 batchId?:string|null;cycleId?:string|null;orpTotals?:OrpTotalsReader;exceptTxnIds?:readonly string[]},rules=new Map<string,{rule:PayRule|null;hash:string|null}|null>(),dailyRates?:ReadonlyMap<string,EmployeeDailyRateFact>):Promise<IndividualTxnPricingMarker>{
 if(p.calculationMethod==='formula')return p.formulaRevisionId?{pricingSource:'saved_formula',pricingRef:p.formulaRevisionId,pricedAt:new Date()}:NO_MARKER;
 if(p.calculationMethod!=null||!p.componentId||!(p.amount>0))return NO_MARKER;
 if(!rules.has(p.componentId)){
  const [item]=await tx.select({rule:payComponent.rule,hash:ruleHashSql}).from(payComponent).where(and(eq(payComponent.id,p.componentId),eq(payComponent.tenantId,ctx.tenantId))).limit(1);
  rules.set(p.componentId,item?{rule:item.rule as PayRule|null,hash:item.hash}:null);
 }
 const item=rules.get(p.componentId);
 // 7fbcc1e0 (plan revision 2) — marked only when the profile daily rate produced exactly this amount from these inputs
 // (a monthly-paid employee's typed Days row derives nothing, so it is never marked or re-priced).
 if(item&&p.entry&&isProfileDailyRateCandidate(item.rule,p.unit,p.quantity)){
  // An employee the preloaded facts say is not paid by the day then: typed, as before, with no pricing call.
  const fact=dailyRates?.get(employeeDailyRateKey(p.employmentId,profileDailyRateDate(p.entry,p.payPeriod,p.txnDate)));
  if(fact&&fact.payMode!=='daily')return NO_MARKER;
  try{
   const d=await deriveIndividualTxnAmountTx(tx,ctx,{componentId:p.componentId,employmentId:p.employmentId,companyId:p.companyId,payPeriod:p.payPeriod,quantity:p.quantity,unit:p.unit,effectiveDate:p.txnDate,dailyRates,profileDailyRate:p.entry});
   if(!d.derived||!d.profileDailyRate||ledgerMoney(d.amount)!==ledgerMoney(p.amount))return NO_MARKER;
  }catch{return NO_MARKER;}
  return {pricingSource:'pay_item_rule',pricingRef:PROFILE_DAILY_RATE_REF[p.entry],pricedAt:new Date()};
 }
 if(!item?.hash||!payRuleDerivesAmount(item.rule)||item.rule?.kind==='formula_builder')return NO_MARKER;
 const inputUnit=payRuleInputUnit(item.rule);
 if(inputUnit!=null&&(p.unit!==inputUnit||p.quantity==null||!(p.quantity>0)))return NO_MARKER;
 try{
  const d=await deriveIndividualTxnAmountTx(tx,ctx,{componentId:p.componentId,employmentId:p.employmentId,companyId:p.companyId,payPeriod:p.payPeriod,quantity:p.quantity,unit:p.unit,effectiveDate:p.txnDate,dailyRates,
   batchId:p.batchId,cycleId:p.cycleId,orpTotals:p.orpTotals,exceptTxnIds:p.exceptTxnIds});
  if(!d.derived||d.zeroDivisor||ledgerMoney(d.amount)!==ledgerMoney(p.amount))return NO_MARKER;
 }catch{return NO_MARKER;}
 return {pricingSource:'pay_item_rule',pricingRef:'rule:'+item.hash,pricedAt:new Date()};
}

/** 7fbcc1e0 — ONE read of the Pay Item rules a bulk writer's marker loop will ask about (filling the same `rules` cache
 * individualTxnPricingMarkerTx fills lazily) and, only when one of them is priced at the employee's own daily rate, ONE
 * read of those employees' daily rates on the lines' dates. Returns the rates for the marker's `dailyRates`. */
export async function preloadIndividualTxnPricingTx(tx:Tx,ctx:SessionContext,lines:readonly{componentId:string|null;employmentId:string;txnDate:string;
 /** 7fbcc1e0 (plan revision 2) — a line's Input Type, quantity and the date its profile daily rate is read on
 *  (profileDailyRateDate). Given ⇒ a Days line on a pay item with no calculation of its own is preloaded on it too. */
 unit?:string|null;quantity?:number|null;profileDate?:string}[],rules:Map<string,{rule:PayRule|null;hash:string|null}|null>):Promise<Map<string,EmployeeDailyRateFact>>{
 const ids=[...new Set(lines.map(l=>l.componentId).filter((id):id is string=>!!id&&!rules.has(id)))];
 if(ids.length){
  const items=await tx.select({id:payComponent.id,rule:payComponent.rule,hash:ruleHashSql}).from(payComponent).where(and(inArray(payComponent.id,ids),eq(payComponent.tenantId,ctx.tenantId)));
  const found=new Map(items.map(i=>[i.id,i]));
  for(const id of ids){const i=found.get(id);rules.set(id,i?{rule:i.rule as PayRule|null,hash:i.hash}:null);}
 }
 const pairs:{employmentId:string;date:string}[]=[];
 for(const l of lines){
  const item=l.componentId?rules.get(l.componentId):null;
  if(!item)continue;
  if(isEmployeeDailyRateRule(item.rule))pairs.push({employmentId:l.employmentId,date:l.txnDate});
  else if(l.profileDate&&isProfileDailyRateCandidate(item.rule,l.unit,l.quantity))pairs.push({employmentId:l.employmentId,date:l.profileDate});
 }
 return employeeDailyRateFactsTx(tx,ctx,pairs);
}

// Shared error contract stays dependency-free for job results and presentation.
import {PayItemFormulaRepriceError,type PayItemRepriceReason} from '../../lib/pay-item-reprice-error';
export {PayItemFormulaRepriceError,type PayItemRepriceReason} from '../../lib/pay-item-reprice-error';
export type RepricedPayItem={componentId:string;code:string;name:string;count:number;quantity:number;unit:string|null;before:number;after:number};

/**
 * Re-price the marked one-off rows of these employments on this run, in the caller's generation transaction (the run's
 * catalogue and company/month keys are already held, the run is draft, processing or processed). Rows another run
 * already paid are excluded. Writes only when the amount or the pricing reference changes, with one reference-only
 * `payroll.individual-txn.repriced` event per changed row (ADR-0030 Layer 0). Returns, per employment, the Pay Items
 * whose amount moved; throws PayItemFormulaRepriceError (nothing written: the caller's transaction or savepoint rolls
 * back) when the updated formula cannot price a row. Deterministic pricing owners only.
 */
export async function repriceIndividualLedgerTx(tx:Tx,ctx:SessionContext,p:{batch:{id:string;companyId:string;payPeriod:string;payrollCycleId:string|null};employmentIds:readonly string[];
 /** db45b286 — the run's own reader of the pay item list, so that one generation reads it once at most. */
 catalog?:()=>Promise<PayRuleCatalogNode[]>}):Promise<Map<string,RepricedPayItem[]>>{
 const out=new Map<string,RepricedPayItem[]>();
 if(!p.employmentIds.length)return out;
 const rows=await tx.select({id:payrollIndividualTxn.id,employmentId:payrollIndividualTxn.employmentId,componentId:payrollIndividualTxn.componentId,txnDate:payrollIndividualTxn.txnDate,
  quantity:payrollIndividualTxn.quantity,unit:payrollIndividualTxn.unit,amount:payrollIndividualTxn.amount,pricingSource:payrollIndividualTxn.pricingSource,pricingRef:payrollIndividualTxn.pricingRef,
  intendedCycleId:payrollIndividualTxn.intendedCycleId,code:payComponent.code,name:payComponent.name,rule:payComponent.rule,ruleHash:ruleHashSql})
  .from(payrollIndividualTxn).innerJoin(payComponent,eq(payComponent.id,payrollIndividualTxn.componentId))
  .where(and(eq(payrollIndividualTxn.batchId,p.batch.id),or(isNull(payrollIndividualTxn.consumedBatchId),eq(payrollIndividualTxn.consumedBatchId,p.batch.id)),
   inArray(payrollIndividualTxn.employmentId,[...p.employmentIds]),isNotNull(payrollIndividualTxn.pricingSource),
   // 9f9e4adb — a line payroll wrote from attendance was priced a moment ago, by its writer (attendance-deduction.ts).
   not(attendanceDeductionLineSql(payrollIndividualTxn))))
  .orderBy(asc(payrollIndividualTxn.employmentId),asc(payrollIndividualTxn.txnDate),asc(payrollIndividualTxn.id));
 if(!rows.length)return out;
 type Source=Exclude<IndividualTxnPricingMarker['pricingSource'],null>;
 // 7fbcc1e0 (plan revision 2) — the entry style a row the employee's PROFILE daily rate priced was keyed with (null for
 // every other row), which decides the date its rate is re-read on.
 const profileEntry=(row:typeof rows[number])=>row.pricingSource==='pay_item_rule'?profileDailyRateEntryOf(row.pricingRef):null;
 // 7fbcc1e0 — rows on a Pay Item priced at the employee's own daily rate re-read that rate (on each row's own date) in
 // ONE statement for the run, so a corrected daily rate reaches every such row without a read per row. Revision 2: rows
 // the profile daily rate priced join the same statement, each on its entry style's date.
 const dailyRates=await employeeDailyRateFactsTx(tx,ctx,rows.flatMap(row=>{
  if(row.pricingSource!=='pay_item_rule')return [];
  if(isEmployeeDailyRateRule(row.rule as PayRule|null))return [{employmentId:row.employmentId,date:row.txnDate}];
  const entry=profileEntry(row);
  return entry&&isProfileDailyRateCandidate(row.rule as PayRule|null,row.unit,row.quantity==null?null:Number(row.quantity))
   ?[{employmentId:row.employmentId,date:profileDailyRateDate(entry,p.batch.payPeriod,row.txnDate)}]:[];
 }));
 // db45b286 — AN ORP TOTAL ADDS THE AMOUNTS OF OTHER ENTRIES, so those are priced, and stored, first. Rows that need no
 // total are the first stage, and the only one when no pay item reads a total. The totals of a stage are read once for all
 // of its employees, from the rows this run holds. The pay item list is read only when a row's own rule reads a total or
 // names another pay item; no other row can need a total.
 const stages=rows.some(row=>payRuleMayNeedOrpTotal(row.rule as PayRule|null))?orpPricingStages(await (p.catalog?.()??payCatalogNodesTx(tx,ctx.tenantId)),rows.map(row=>row.code)):new Map<string,number>(),stageOf=(row:typeof rows[number])=>stages.get(row.code.trim().toUpperCase())??0;
 for(const stage of [...new Set(rows.map(stageOf))].sort((x,y)=>x-y)){
  const failures=new Map<string,{row:typeof rows[number];dates:string[];reason:PayItemRepriceReason;detail:string|null;leftOn:string|null}>();
  const changes:{row:typeof rows[number];amount:string;ref:string;source:Source}[]=[];
  const orpTotals=stage?await preloadOrpTotalsTx(tx,ctx,{companyId:p.batch.companyId,payPeriod:p.batch.payPeriod,batchId:p.batch.id,attachedOnly:true,
   rows:rows.filter(row=>stageOf(row)===stage).map(row=>({componentId:row.componentId,employmentId:row.employmentId,date:row.txnDate}))}):undefined;
  for(const row of rows.filter(r=>stageOf(r)===stage)){
   const quantity=row.quantity==null?null:Number(row.quantity);
   const entry=profileEntry(row);
   let priced:{amount:number;ref:string;source:Source}|{reason:PayItemRepriceReason;detail:string|null;leftOn?:string};
   // The Pay Item that priced this legacy row has since been linked to a saved Formula Builder formula. Its stored
   // amount is a price, not an input: re-price it from the keyed Hours, Days or Quantity exactly as entry prices a
   // Formula Builder item, and record what entry records (method 'formula', 'saved_formula', the formula revision).
   const linked=row.pricingSource==='pay_item_rule'&&(row.rule as PayRule|null)?.kind==='formula_builder';
   if(row.pricingSource==='pay_item_rule'&&!linked){
    try{
     // 7fbcc1e0 (plan revision 2) — a profile-daily-rate row is re-priced as it was keyed (its entry style's date), and an
     // employee no longer paid by the day, or with no positive rate, refuses by name (formula_failed with the reason).
     const d=await deriveIndividualTxnAmountTx(tx,ctx,{componentId:row.componentId!,employmentId:row.employmentId,companyId:p.batch.companyId,payPeriod:p.batch.payPeriod,quantity,unit:row.unit,effectiveDate:row.txnDate,dailyRates,batchId:p.batch.id,orpTotals,
      ...(entry?{profileDailyRate:entry,requireProfileDailyRate:true}:{})});
     priced=!d.derived?{reason:'no_longer_calculates',detail:null}:d.zeroDivisor?{reason:'zero_divisor',detail:null}
      :!(Number(ledgerMoney(d.amount))>0)?{reason:'not_positive',detail:null}
      :{amount:d.amount,ref:d.profileDailyRate?PROFILE_DAILY_RATE_REF[d.profileDailyRate.entry]:'rule:'+row.ruleHash,source:'pay_item_rule'};
    }catch(e){
     if(!(e instanceof Error)||isDatabaseError(e))throw e;
     priced=e instanceof TxnQuantityRequiredError?{reason:'input_missing',detail:null}:{reason:'formula_failed',detail:e.message};
    }
   }else if(linked&&payFormulaKeyedInput({amount:row.amount,quantity:row.quantity,unit:row.unit,calculationMethod:null,pricingSource:row.pricingSource}).value==null){
    priced={reason:'input_missing',detail:null};
   }else{
    try{
     const r=await priceIndividualTxnInputTx(tx,ctx,{componentId:row.componentId,employmentId:row.employmentId,companyId:p.batch.companyId,payPeriod:p.batch.payPeriod,txnDate:row.txnDate,
      quantity,unit:row.unit,amount:Number(row.amount),cycleId:p.batch.payrollCycleId??row.intendedCycleId,batchId:p.batch.id,method:'formula'});
     const ref='formulaRevisionId' in r&&r.formulaRevisionId?r.formulaRevisionId:linked?null:row.pricingRef!;
     priced=ref?{amount:r.amount,ref,source:'saved_formula'}:{reason:'formula_failed',detail:null};
    }catch(e){
     if(!(e instanceof PayFormulaError))throw e;
     // ad6ed930 — a row dated after the last day is named as such, with the date, not as a formula fault.
     priced=e instanceof PayFormulaAfterLeavingDateError?{reason:'after_leaving_date',detail:null,leftOn:e.leftOn}:{reason:'formula_failed',detail:e.message};
    }
   }
   if('reason' in priced){
    // Grouped per reason too, so an after-last-day list never names a date that failed for another reason.
    const key=row.employmentId+':'+row.componentId+':'+priced.reason;const f=failures.get(key);
    if(f)f.dates.push(row.txnDate);else failures.set(key,{row,dates:[row.txnDate],reason:priced.reason,detail:priced.detail,leftOn:priced.leftOn??null});
    continue;
   }
   const amount=ledgerMoney(priced.amount);
   if(amount!==ledgerMoney(Number(row.amount))||priced.ref!==row.pricingRef||priced.source!==row.pricingSource)changes.push({row,amount,ref:priced.ref,source:priced.source});
  }
  if(failures.size){
   const f=[...failures.values()][0];
   // Resolve only the refused employee, under this transaction's tenant/company row security.
   const [employee]=await tx.select({name:person.fullName,code:employment.employeeCode}).from(employment)
    .innerJoin(person,eq(person.id,employment.personId)).where(eq(employment.id,f.row.employmentId)).limit(1);
   throw new PayItemFormulaRepriceError(f.row.employmentId,f.row.componentId!,f.row.code,f.row.name,f.dates,f.reason,f.detail,f.leftOn,employee);
  }
  const pricedAt=new Date();
  for(const {row,amount,ref,source} of changes){
   const relinked=source!==row.pricingSource;
   // A relinked row takes entry's Formula Builder marker in the same statement (the marker check pairs
   // 'saved_formula' with method 'formula'); every other row keeps its method and source.
   await tx.update(payrollIndividualTxn).set({amount,pricingRef:ref,pricedAt,...(relinked?{pricingSource:source,calculationMethod:'formula' as const}:{})}).where(eq(payrollIndividualTxn.id,row.id));
   await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'payroll-individual-txn',aggregateId:row.id,eventType:'payroll.individual-txn.repriced',actor:actorOf(ctx),subjectEmploymentId:row.employmentId,
    payload:{batchId:p.batch.id,componentId:row.componentId,pricingSource:source,previousPricingRef:row.pricingRef,pricingRef:ref,
     ...(relinked?{previousPricingSource:row.pricingSource,calculationMethod:'formula',reason:'formula-builder-linked'}:{reason:ref!==row.pricingRef?'formula-updated':'inputs-changed'})}});
   if(amount===ledgerMoney(Number(row.amount)))continue;
   const items=out.get(row.employmentId)??[];out.set(row.employmentId,items);
   let item=items.find(i=>i.componentId===row.componentId);
   if(!item){item={componentId:row.componentId!,code:row.code,name:row.name,count:0,quantity:0,unit:row.unit,before:0,after:0};items.push(item);}
   item.count++;item.quantity=Math.round((item.quantity+Number(row.quantity??0))*100)/100;
   item.before=Math.round((item.before+Number(row.amount))*100)/100;item.after=Math.round((item.after+Number(amount))*100)/100;
   if(item.unit!==row.unit)item.unit=null;
  }
 }
 return out;
}
